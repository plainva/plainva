import { quadtree, type Quadtree } from "d3-quadtree";
import { getGraphThemeTokens, subscribeGraphThemeTokens, toRgba, type GraphThemeTokens } from "./themeTokens";
import type { NodePointerEvent, SceneEdge, SceneNode, SceneTransform } from "./graphTypes";
import { drawLucideIcon, isLucideIconRef, lucideIconPaths, lucideIconSvg } from "../components/lucideIconDraw";
import { isRenderableDocIcon, parseDocIcon } from "../components/DocIcon";
import { motionReduced } from "../lib/motion";

/**
 * Canvas-2D graph scene — one instance per view, living OUTSIDE React (the
 * editorSession pattern: the host component passes changing callbacks through
 * a per-render updated deps ref, the engine itself is created exactly once).
 *
 * Painting rules: every color comes from the theme tokens; emphasis and
 * de-emphasis use ctx.globalAlpha only (designLint forbids color literals in
 * components/). Nothing animates at rest — transitions lerp once per data or
 * focus change and honor the motion setting (`motionReduced`, lib/motion.ts),
 * which follows the system's "reduce motion" under "System".
 */

export interface GraphEngineDeps {
  onNodeClick?(id: string, ev: NodePointerEvent): void;
  onNodeDoubleClick?(id: string): void;
  onNodeContext?(id: string, clientX: number, clientY: number): void;
  onEdgeContext?(id: string, clientX: number, clientY: number): void;
  onEdgeClick?(id: string, clientX: number, clientY: number): void;
  onNodeHover?(id: string | null): void;
  onEdgeHover?(id: string | null, clientX?: number, clientY?: number): void;
  onCanvasContext?(clientX: number, clientY: number, worldX: number, worldY: number): void;
  onBackgroundClick?(): void;
  /** Single node drag finished on empty space -> new (pinned) position. */
  onNodeDragEnd?(id: string, x: number, y: number): void;
  /** A multi-node group drag finished -> new positions for all moved nodes. */
  onNodesDragEnd?(moves: { id: string; x: number; y: number }[]): void;
  /** Node drag finished ON another node -> connect gesture (P6). */
  onNodeDropOnNode?(sourceId: string, targetId: string): void;
  onLassoSelect?(ids: string[], additive: boolean): void;
  /** Keyboard: Enter on the focused node. */
  onNodeActivate?(id: string): void;
  onFocusChange?(id: string | null): void;
  onZoomChange?(k: number): void;
  /**
   * Whether to leave motion out. Defaults to the device's motion setting
   * (`motionReduced`), so every graph view of both shells follows it without
   * wiring; a view or a test passes its own only to override it.
   */
  reducedMotion?(): boolean;
}

export interface GraphEngineOptions {
  /**
   * When true, a left-drag starting on empty space draws a selection lasso and
   * panning moves to the middle button or Ctrl/Cmd+drag (the vault map). When
   * false (default) an empty left-drag pans — the views without multi-selection
   * (base graph, context graph) keep that behavior.
   *
   * A FUNCTION is read at pointer-down rather than at creation, so a shell
   * without a modifier key — a phone — can offer selection as a mode without
   * rebuilding the scene (and losing the viewport) every time it flips.
   */
  lassoOnEmptyDrag?: boolean | (() => boolean);
  /**
   * When true, Alt+drag on a node moves it together with its directly connected
   * neighbors (adjacency, depth 1). Enabled on the vault map; the moved set is
   * pinned via onNodesDragEnd exactly like a lasso group move.
   */
  linkedDrag?: boolean;
}

interface RenderNode extends SceneNode {
  /** Animated current position (lerps toward x/y). */
  cx: number;
  cy: number;
  /** 0..1 fade-in on first appearance; new nodes ease from transparent. Only
   *  affects alpha, never position or hit-testing. */
  appear: number;
  /**
   * Target radius. `size` (inherited) is the ANIMATED radius the whole draw
   * and hit-test path reads — container circles grow/shrink smoothly toward
   * tsize instead of snapping when their content reflows.
   */
  tsize: number;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
/** Labels appear when a node's apparent radius crosses this many px. */
const LABEL_APPARENT_RADIUS = 9;
/** Icons appear a bit earlier than labels. */
const ICON_APPARENT_RADIUS = 6;
const EDGE_HIT_TOLERANCE = 6;
/** Containers hit-test on their RIM only, this many screen px wide. */
const RIM_HIT_TOLERANCE = 10;

export interface GraphScene {
  setData(nodes: SceneNode[], edges: SceneEdge[], opts?: { animate?: boolean }): void;
  patchNode(id: string, patch: Partial<SceneNode>): void;
  getTransform(): SceneTransform;
  setTransform(t: SceneTransform): void;
  zoomToFit(paddingPx?: number): void;
  setSelection(ids: Iterable<string>): void;
  getSelection(): string[];
  setKeyboardFocus(id: string | null): void;
  getKeyboardFocus(): string | null;
  /** Arrow-key navigation to the angularly best neighbor. */
  moveFocus(direction: "up" | "down" | "left" | "right"): void;
  getNodePositions(): Map<string, { x: number; y: number }>;
  /**
   * Centers the viewport on a node's TARGET position and zooms out just far
   * enough for its circle to fit (never zooms in — the user's zoom level is
   * context). Instant like zoomToFit, no camera tween: the position animation
   * glides the content into the frame instead. Unfold/collapse camera-follow.
   */
  revealNode(id: string, paddingPx?: number): void;
  nodeAtClient(clientX: number, clientY: number): string | null;
  clientToWorld(clientX: number, clientY: number): { x: number; y: number };
  requestRender(): void;
  resize(): void;
  toSVG(): string;
  destroy(): void;
}

export function createGraphScene(
  canvas: HTMLCanvasElement,
  depsRef: { current: GraphEngineDeps },
  options: GraphEngineOptions = {}
): GraphScene {
  const ctx = canvas.getContext("2d");
  let nodes: RenderNode[] = [];
  let edges: SceneEdge[] = [];
  let nodeById = new Map<string, RenderNode>();
  let adjacency = new Map<string, Set<string>>();
  let edgeLane = new Map<string, number>();
  let tree: Quadtree<RenderNode> | null = null;
  /** Visible container circles, ascending by radius (innermost rim wins). */
  let containerRims: RenderNode[] = [];
  /** Container id -> ids of every node inside it (transitive, via parent). */
  let containerMembers = new Map<string, string[]>();
  let transform: SceneTransform = { x: 0, y: 0, k: 1 };
  const selection = new Set<string>();
  let keyboardFocus: string | null = null;
  let hoverNode: string | null = null;
  let hoverEdge: string | null = null;
  // Announce pulse: a brief expanding ring drawn when a node becomes hovered.
  let pulseNode: string | null = null;
  let pulseStart = 0;
  let destroyed = false;
  let frame = 0;
  let animFrame = 0;
  // zoomToFit called while the canvas has no layout size yet (collapsed
  // sidebar section, first mount before paint) is deferred and re-run by
  // resize() once a real size arrives — otherwise the transform clamps to
  // MIN_ZOOM and the scene "renders" invisibly off-screen (report #1).
  let pendingFitPadding: number | null = null;
  let tokens: GraphThemeTokens = getGraphThemeTokens();
  /** Dome-shading colors derived ONCE per theme change (never per frame):
   *  the folder bubbles/containers get a light-from-top-left plastic touch. */
  const buildShade = (t: GraphThemeTokens) => ({
    light: toRgba(t.accentOn, 0.2),
    lightOff: toRgba(t.accentOn, 0),
    rimLight: toRgba(t.accentOn, 0.4),
    innerShadow: toRgba(t.textMain, 0.2),
  });
  let shade = buildShade(tokens);
  const unsubscribeTheme = subscribeGraphThemeTokens(() => {
    tokens = getGraphThemeTokens();
    shade = buildShade(tokens);
    requestRender();
  });

  // ---- geometry ------------------------------------------------------------

  function cssSize(): { w: number; h: number } {
    // Raw CSS pixels. A hidden canvas (display:none) honestly reports 0 so
    // zoomToFit defers instead of fitting to the <canvas> default of 300×150
    // (the old `|| canvas.width` fallback mixed device pixels in and made a
    // hidden canvas look sized — the context-graph-blank-until-toggle bug).
    const rect = canvas.getBoundingClientRect();
    return { w: rect.width, h: rect.height };
  }

  /** Syncs the canvas backing store to the current CSS size. Returns true when
   *  it actually changed — used by zoomToFit so a canvas that JUST became
   *  visible (display:none → block) draws at full size without waiting for a
   *  ResizeObserver tick (which, in the sidebar, may not fire before paint). */
  function syncBackingStore(): boolean {
    const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const { w, h } = cssSize();
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
      return true;
    }
    return false;
  }

  function resize(): void {
    syncBackingStore();
    const { w, h } = cssSize();
    if (pendingFitPadding !== null && w > 4 && h > 4) {
      const padding = pendingFitPadding;
      pendingFitPadding = null;
      scene.zoomToFit(padding);
      return;
    }
    requestRender();
  }

  function clientToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    return { x: (px - transform.x) / transform.k, y: (py - transform.y) / transform.k };
  }

  function rebuildIndex(): void {
    // Containers stay OUT of the quadtree: their interior must never win a hit
    // over the children inside, only the rim is a target (tested separately).
    tree = quadtree<RenderNode>()
      .x((d) => d.cx)
      .y((d) => d.cy)
      .addAll(nodes.filter((n) => !n.hidden && !n.container));
    containerRims = nodes.filter((n) => n.container && !n.hidden).sort((a, b) => a.size - b.size);
    containerMembers = new Map();
    for (const n of nodes) {
      let parent = n.parent;
      let guard = 0;
      while (parent && guard++ < 100) {
        const list = containerMembers.get(parent) ?? [];
        list.push(n.id);
        containerMembers.set(parent, list);
        parent = nodeById.get(parent)?.parent;
      }
    }
    adjacency = new Map();
    edgeLane = new Map();
    const pairSeen = new Map<string, number>();
    // NUL separator (paths never contain it), built at runtime so no raw control
    // byte lands in the source file.
    const sep = String.fromCharCode(0);
    for (const e of edges) {
      if (!adjacency.has(e.source)) adjacency.set(e.source, new Set());
      if (!adjacency.has(e.target)) adjacency.set(e.target, new Set());
      adjacency.get(e.source)!.add(e.target);
      adjacency.get(e.target)!.add(e.source);
      // Lane index within an unordered node pair — fans parallel edges apart.
      const pk = e.source < e.target ? e.source + sep + e.target : e.target + sep + e.source;
      const lane = pairSeen.get(pk) ?? 0;
      edgeLane.set(e.id, lane);
      pairSeen.set(pk, lane + 1);
    }
  }

  function nodeAt(worldX: number, worldY: number): RenderNode | null {
    // Innermost wins: regular nodes (children) first, then container RIMS from
    // the smallest circle outward — a click inside a container hits the child
    // under it or nothing, never the container's interior. Views without
    // containers (context/base graph) take the exact pre-A4 path.
    if (tree) {
      // Search radius grows with zoom-out so hover stays usable on a wide view
      // (64 world units shrink below the hit tolerance at small k).
      const candidate = tree.find(worldX, worldY, 64 + 8 / transform.k);
      if (candidate && !candidate.hidden) {
        const dx = candidate.cx - worldX;
        const dy = candidate.cy - worldY;
        const hitRadius = candidate.size + 4 / transform.k;
        if (dx * dx + dy * dy <= hitRadius * hitRadius) return candidate;
      }
    }
    const rimTol = RIM_HIT_TOLERANCE / transform.k;
    for (const c of containerRims) {
      const dist = Math.hypot(c.cx - worldX, c.cy - worldY);
      if (Math.abs(dist - c.size) <= rimTol) return c;
    }
    return null;
  }

  function edgeAt(worldX: number, worldY: number): SceneEdge | null {
    const tol = EDGE_HIT_TOLERANCE / transform.k;
    let best: SceneEdge | null = null;
    let bestDist = tol;
    for (const e of edges) {
      if (e.hidden) continue;
      const a = nodeById.get(e.source);
      const b = nodeById.get(e.target);
      if (!a || !b || a.hidden || b.hidden) continue;
      const dist = pointSegmentDistance(worldX, worldY, a.cx, a.cy, b.cx, b.cy);
      if (dist < bestDist) {
        bestDist = dist;
        best = e;
      }
    }
    return best;
  }

  // ---- animation -----------------------------------------------------------

  function motionIsReduced(): boolean {
    return (depsRef.current.reducedMotion ?? motionReduced)() === true;
  }

  function animatePositions(): void {
    cancelAnimationFrame(animFrame);
    const reduced = motionIsReduced();
    if (reduced) {
      for (const n of nodes) {
        n.cx = n.x;
        n.cy = n.y;
        n.appear = 1;
        n.size = n.tsize;
      }
      rebuildIndex();
      requestRender();
      return;
    }
    const duration = tokens.durationMs;
    const starts = nodes.map((n) => ({ n, sx: n.cx, sy: n.cy, sa: n.appear ?? 1, ss: n.size }));
    const t0 = performance.now();
    const step = (now: number) => {
      if (destroyed) return;
      const t = Math.min(1, (now - t0) / duration);
      const ease = 1 - (1 - t) * (1 - t);
      for (const { n, sx, sy, sa, ss } of starts) {
        n.cx = sx + (n.x - sx) * ease;
        n.cy = sy + (n.y - sy) * ease;
        n.appear = sa + (1 - sa) * ease;
        n.size = ss + (n.tsize - ss) * ease;
      }
      rebuildIndex();
      draw();
      if (t < 1) animFrame = requestAnimationFrame(step);
    };
    animFrame = requestAnimationFrame(step);
  }

  // ---- painting ------------------------------------------------------------

  function requestRender(): void {
    if (destroyed) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }

  /** Saturated node color: chip FG tone, icon tint, else the theme accent —
   *  the graph visibly wears the active theme (maintainer report #11). */
  function nodeColor(n: SceneNode): string {
    if (n.color) return n.color;
    if (n.colorToken != null && tokens.chips[n.colorToken % tokens.chips.length]) {
      return tokens.chips[n.colorToken % tokens.chips.length].fg;
    }
    return tokens.accent;
  }

  function edgeStroke(e: SceneEdge): string {
    if (e.style === "property") return tokens.accent;
    if (e.style === "suggestion" || e.style === "embed" || e.style === "structure") return tokens.textFaint;
    return tokens.textMuted;
  }

  /** Dash pattern per edge style (report #8): relations are SOLID accent,
   *  plain links DASHED neutral — tell them apart at a glance. */
  function edgeDash(e: SceneEdge): number[] {
    if (e.style === "link") return [5 / transform.k, 4 / transform.k];
    if (e.style === "embed") return [1.5 / transform.k, 3 / transform.k];
    if (e.style === "suggestion") return [8 / transform.k, 6 / transform.k];
    return [];
  }

  /** Quadratic control point for a curved edge — bends perpendicular to the line
   *  by the theme's edgeCurvature, with parallel edges fanning to either side so
   *  a link + a relation between the same two notes no longer coincide. */
  function edgeControl(a: RenderNode, b: RenderNode, id: string): { mx: number; my: number } {
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const lane = edgeLane.get(id) ?? 0;
    const laneOffset = lane === 0 ? 0.6 : (lane % 2 === 1 ? -1 : 1) * (0.6 + Math.ceil(lane / 2) * 0.9);
    const bend = tokens.edgeCurvature * dist * laneOffset;
    return { mx: (a.cx + b.cx) / 2 + nx * bend, my: (a.cy + b.cy) / 2 + ny * bend };
  }

  /** Subtle dot grid gives the canvas depth and inherits the theme. */
  function drawDotGrid(w: number, h: number): void {
    if (!ctx || transform.k < 0.2) return;
    // Fade the grid in/out across the zoom threshold instead of a hard cutoff.
    const gridFade = Math.min(1, (transform.k - 0.2) / 0.2);
    const spacing = 28;
    const left = -transform.x / transform.k;
    const top = -transform.y / transform.k;
    const startX = Math.floor(left / spacing) * spacing;
    const startY = Math.floor(top / spacing) * spacing;
    const cols = Math.ceil(w / transform.k / spacing) + 1;
    const rows = Math.ceil(h / transform.k / spacing) + 1;
    if (cols * rows > 20000) return;
    ctx.globalAlpha = 0.18 * gridFade;
    ctx.fillStyle = tokens.textFaint;
    const r = 1 / transform.k;
    for (let i = 0; i <= cols; i++) {
      for (let j = 0; j <= rows; j++) {
        ctx.beginPath();
        ctx.arc(startX + i * spacing, startY + j * spacing, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Soft accent halo behind a node — full for interaction states, subtle for
   *  well-connected hubs. Gated on the theme's glowIntensity (0 = flat themes). */
  function drawNodeAura(n: RenderNode, strength: number): void {
    if (!ctx || tokens.glowIntensity <= 0 || strength <= 0.01) return;
    const r = n.size * 2.1;
    const g = ctx.createRadialGradient(n.cx, n.cy, n.size * 0.5, n.cx, n.cy, r);
    g.addColorStop(0, tokens.accentGlowStrong);
    g.addColorStop(1, tokens.accentGlowSoft);
    ctx.globalAlpha = Math.min(1, strength * tokens.glowIntensity);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(n.cx, n.cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function draw(): void {
    if (!ctx || destroyed) return;
    const dpr = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const { w, h } = cssSize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // Screen-space vignette — very subtle depth toward the edges (flat themes off).
    if (tokens.glowIntensity > 0) {
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
      vg.addColorStop(0, tokens.accentGlowSoft);
      vg.addColorStop(1, tokens.vignetteTint);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.setTransform(dpr * transform.k, 0, 0, dpr * transform.k, dpr * transform.x, dpr * transform.y);

    const viewLeft = -transform.x / transform.k;
    const viewTop = -transform.y / transform.k;
    const viewRight = viewLeft + w / transform.k;
    const viewBottom = viewTop + h / transform.k;
    const margin = 80 / transform.k;
    const inView = (x: number, y: number, r: number) =>
      x + r > viewLeft - margin && x - r < viewRight + margin && y + r > viewTop - margin && y - r < viewBottom + margin;

    // Focus bloom (report 2026-07-14): hovering a node fades everything outside
    // its neighborhood so the local structure stands out. Uses the adjacency
    // index the engine already maintains; hover only (keyboard focus keeps its
    // ring). Nodes/edges outside the bloom are drawn at reduced alpha, still
    // fully hit-testable.
    // Bloom anchor: the hovered node, else (so the highlight PERSISTS after the
    // mouse leaves) the keyboard-focused or single-selected node — click a node
    // and its neighborhood stays lit for navigation (maintainer request
    // 2026-07-14).
    const anchorCandidate = hoverNode ?? keyboardFocus ?? (selection.size === 1 ? [...selection][0] : null);
    // Containers never anchor the bloom: they have no edges, so anchoring one
    // would dim the whole scene for a mere rim hover/selection.
    const anchorNode = anchorCandidate ? nodeById.get(anchorCandidate) : undefined;
    const bloomAnchor = anchorNode && !anchorNode.container ? anchorCandidate : null;
    const bloomSet = bloomAnchor ? adjacency.get(bloomAnchor) ?? null : null;
    const nodeBloom = (id: string): number =>
      !bloomAnchor || id === bloomAnchor || (bloomSet ? bloomSet.has(id) : false) ? 1 : 0.35;
    const edgeBloom = (e: SceneEdge): number =>
      !bloomAnchor || e.source === bloomAnchor || e.target === bloomAnchor ? 1 : 0.18;

    // Edge crowd damping (maintainer report 2026-07-14): in a dense hairball each
    // resting edge is drawn fainter the more edges are visible (and fainter still
    // when zoomed out) so overlapping edges don't smear into solid bands — the
    // cluster shape stays legible. Hover/selection (bloom) restores the relevant
    // edges to full strength.
    let visibleEdgeCount = 0;
    for (const e of edges) if (!e.hidden) visibleEdgeCount++;
    const densityFade = Math.max(0.3, Math.min(1, 1000 / Math.max(1, visibleEdgeCount)));
    const zoomFade = Math.max(0.5, Math.min(1, transform.k / 0.5));
    const edgeCrowdFactor = densityFade * zoomFade;

    drawDotGrid(w, h);

    // ---- container circles (behind everything, outermost first) ----
    // Unfolded folders wrap their content: thin rim + translucent tint + the
    // name at the inner top edge (labels pass). Edges intentionally run OVER
    // the tint (direct note-to-note lines, plan A4); flat themes (Win95, high
    // contrast: glowIntensity 0) draw the plain rim without the tint.
    const containersSorted = nodes
      .filter((n) => n.container && !n.hidden && inView(n.cx, n.cy, n.size))
      .sort((a, b) => b.size - a.size);
    for (const c of containersSorted) {
      const selected = selection.has(c.id);
      const focused = keyboardFocus === c.id;
      const hovered = hoverNode === c.id;
      const a0 = (c.dimmed ? 0.15 : 1) * (c.appear ?? 1);
      if (c.heat != null && c.heat > 0 && !c.dimmed) {
        ctx.globalAlpha = a0 * (0.05 + c.heat * 0.08);
        ctx.fillStyle = tokens.accent;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.size, 0, Math.PI * 2);
        ctx.fill();
      }
      if (tokens.glowIntensity > 0) {
        // Glass-dome tint: transparent center densifying toward the rim, plus
        // a light arc at the top left and an inner shadow at the bottom right
        // — the plastic depth cue (flat themes keep the plain rim only).
        const dome = ctx.createRadialGradient(c.cx, c.cy, c.size * 0.5, c.cx, c.cy, c.size);
        dome.addColorStop(0, tokens.accentGlowSoft);
        dome.addColorStop(0.78, tokens.accentGlowSoft);
        dome.addColorStop(1, tokens.accentGlowStrong);
        ctx.globalAlpha = a0 * 0.75;
        ctx.fillStyle = dome;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.size, 0, Math.PI * 2);
        ctx.fill();
        const arcWidth = Math.max(1.6 / transform.k, c.size * 0.02);
        ctx.lineCap = "round";
        ctx.globalAlpha = a0 * 0.9;
        ctx.strokeStyle = shade.rimLight;
        ctx.lineWidth = arcWidth;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.size - arcWidth * 0.8, Math.PI * 1.08, Math.PI * 1.62);
        ctx.stroke();
        ctx.globalAlpha = a0 * 0.55;
        ctx.strokeStyle = shade.innerShadow;
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.size - arcWidth * 0.8, Math.PI * 0.08, Math.PI * 0.62);
        ctx.stroke();
        ctx.lineCap = "butt";
      }
      ctx.globalAlpha = a0 * (selected || focused || hovered ? 0.95 : 0.45);
      ctx.strokeStyle = tokens.accent;
      ctx.lineWidth = (selected || focused ? 2.2 : hovered ? 1.8 : 1.2) / transform.k;
      ctx.beginPath();
      ctx.arc(c.cx, c.cy, c.size, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // ---- edges (below nodes) ----
    for (const e of edges) {
      if (e.hidden) continue;
      const a = nodeById.get(e.source);
      const b = nodeById.get(e.target);
      if (!a || !b || a.hidden || b.hidden) continue;
      if (!inView(Math.min(a.cx, b.cx), Math.min(a.cy, b.cy), Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy))) continue;
      const emphasized = hoverEdge === e.id;
      ctx.globalAlpha = e.dimmed
        ? 0.06
        : e.style === "structure"
          ? 0.25
          : e.style === "property"
            ? 0.8
            : e.style === "suggestion"
              ? 0.55
              : 0.45;
      if (emphasized) ctx.globalAlpha = 1;
      else {
        ctx.globalAlpha *= edgeBloom(e);
        // Only thin the resting hairball; a focused node's bloomed neighborhood
        // must stay crisp.
        if (!bloomAnchor) ctx.globalAlpha *= edgeCrowdFactor;
      }
      const ctrl = edgeControl(a, b, e.id);
      // Trim the curve to the node rims so it never runs under (and, on the
      // translucent folder bubbles, THROUGH) the discs, and so an arrowhead sits
      // on the rim with no line poking past it (maintainer report 2026-07-14).
      const sdx = ctrl.mx - a.cx;
      const sdy = ctrl.my - a.cy;
      const sl = Math.hypot(sdx, sdy) || 1;
      const startX = a.cx + (sdx / sl) * a.size;
      const startY = a.cy + (sdy / sl) * a.size;
      const edx = b.cx - ctrl.mx;
      const edy = b.cy - ctrl.my;
      const el = Math.hypot(edx, edy) || 1;
      const eux = edx / el;
      const euy = edy / el;
      const arrowed = e.style === "property" && transform.k > 0.35;
      const ah = 8 / transform.k;
      // Leave room for the arrowhead so the line stops before it, not under it.
      const endGap = b.size + (arrowed ? ah * 0.85 : 0);
      const endX = b.cx - eux * endGap;
      const endY = b.cy - euy * endGap;

      // Relation edges get a source->target color gradient; others a single tone.
      if (e.style === "property" && !emphasized && !e.dimmed) {
        const grad = ctx.createLinearGradient(startX, startY, endX, endY);
        grad.addColorStop(0, nodeColor(a));
        grad.addColorStop(1, nodeColor(b));
        ctx.strokeStyle = grad;
      } else {
        ctx.strokeStyle = emphasized ? tokens.accent : edgeStroke(e);
      }
      const base = e.style === "structure" ? 0.7 : e.style === "property" ? 1.4 : 1.1;
      const weightBonus = Math.min(3.5, 0.9 * Math.log2(Math.max(1, e.width)));
      ctx.lineWidth = (base + weightBonus + (emphasized ? 0.7 : 0)) / transform.k;
      ctx.setLineDash(edgeDash(e));
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(ctrl.mx, ctrl.my, endX, endY);
      ctx.stroke();
      ctx.setLineDash([]);
      // Directional arrowhead for relations, sitting on the target rim — drawn
      // larger, near-opaque and in the target node's color so it reads clearly.
      if (arrowed) {
        const tipX = b.cx - eux * (b.size + 0.5 / transform.k);
        const tipY = b.cy - euy * (b.size + 0.5 / transform.k);
        ctx.globalAlpha = Math.min(1, ctx.globalAlpha * 1.7 + 0.3);
        ctx.fillStyle = emphasized ? tokens.accent : nodeColor(b);
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX - eux * ah - euy * ah * 0.55, tipY - euy * ah + eux * ah * 0.55);
        ctx.lineTo(tipX - eux * ah + euy * ah * 0.55, tipY - euy * ah - eux * ah * 0.55);
        ctx.closePath();
        ctx.fill();
      }

      if (e.label && (emphasized || transform.k > 0.9)) {
        const mx = 0.25 * a.cx + 0.5 * ctrl.mx + 0.25 * b.cx;
        const my = 0.25 * a.cy + 0.5 * ctrl.my + 0.25 * b.cy;
        const fontPx = 10 / transform.k;
        ctx.font = `${fontPx}px ${tokens.fontUi}`;
        const tw = ctx.measureText(e.label).width;
        ctx.globalAlpha = e.dimmed ? 0.2 : 0.92;
        // Chip behind the label so it stays readable over grid/edges.
        ctx.fillStyle = tokens.bgPrimary;
        ctx.beginPath();
        const padX = 4 / transform.k;
        const chipH = fontPx * 1.5;
        ctx.roundRect(mx - tw / 2 - padX, my - chipH / 2, tw + padX * 2, chipH, chipH / 2);
        ctx.fill();
        ctx.fillStyle = e.style === "property" ? tokens.accent : tokens.textMuted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(e.label, mx, my);
      }
    }

    // ---- node shapes (pass 1; containers already painted behind) ----
    const visibleSorted: RenderNode[] = [];
    for (const n of nodes) {
      if (n.hidden || n.container || !inView(n.cx, n.cy, n.size)) continue;
      visibleSorted.push(n);
    }
    for (const n of visibleSorted) {
      const selected = selection.has(n.id);
      const focused = keyboardFocus === n.id;
      const hovered = hoverNode === n.id;
      const color = nodeColor(n);
      const bloomMul = nodeBloom(n.id);
      const a0 = (n.dimmed ? 0.15 : bloomMul) * (n.appear ?? 1);
      ctx.globalAlpha = a0;

      // Aura: full for interaction states, subtle for well-connected hubs.
      const interactive = selected || focused || hovered;
      const hubStrength = n.shape !== "folder" && n.size > 11 && !n.dimmed ? Math.min(1, (n.size - 11) / 4) * 0.4 : 0;
      drawNodeAura(n, interactive ? 0.9 : hubStrength * bloomMul);
      ctx.globalAlpha = a0;

      // Heat halo behind the node (heatmap overlay).
      if (n.heat != null && n.heat > 0 && !n.dimmed) {
        ctx.globalAlpha = (0.12 + n.heat * 0.28) * bloomMul;
        ctx.fillStyle = tokens.accent;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size * (1.4 + n.heat * 0.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = a0;
      }

      if (n.shape === "folder") {
        // Folder bubble: soft accent-tinted disc, name centered inside. With
        // glow, a dome gradient (light from the top left) plus a lower-right
        // inner shadow arc give it the same plastic depth as the note discs.
        ctx.globalAlpha = (a0) * 0.09;
        ctx.fillStyle = tokens.accent;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size, 0, Math.PI * 2);
        ctx.fill();
        if (tokens.glowIntensity > 0) {
          // Saturation dome: the tint thins toward the top-left light core and
          // densifies toward the lower right — reads as curvature in light AND
          // dark themes (a white highlight alone vanishes on light surfaces).
          const dome = ctx.createRadialGradient(
            n.cx - n.size * 0.35,
            n.cy - n.size * 0.38,
            n.size * 0.15,
            n.cx,
            n.cy,
            n.size * 1.05
          );
          dome.addColorStop(0, tokens.accentGlowSoft);
          dome.addColorStop(1, tokens.accentGlowStrong);
          ctx.globalAlpha = a0 * 0.6;
          ctx.fillStyle = dome;
          ctx.beginPath();
          ctx.arc(n.cx, n.cy, n.size, 0, Math.PI * 2);
          ctx.fill();
          // Small specular sheen (as on note discs) + a thin lower shade arc.
          ctx.globalAlpha = a0 * 0.14;
          ctx.fillStyle = tokens.accentOn;
          ctx.beginPath();
          ctx.arc(n.cx - n.size * 0.32, n.cy - n.size * 0.35, n.size * 0.36, 0, Math.PI * 2);
          ctx.fill();
          const arcWidth = Math.max(1 / transform.k, n.size * 0.035);
          ctx.lineCap = "round";
          ctx.globalAlpha = a0 * 0.3;
          ctx.strokeStyle = shade.innerShadow;
          ctx.lineWidth = arcWidth;
          ctx.beginPath();
          ctx.arc(n.cx, n.cy, n.size - arcWidth, Math.PI * 0.16, Math.PI * 0.58);
          ctx.stroke();
          ctx.lineCap = "butt";
        }
        ctx.globalAlpha = (n.dimmed ? 0.2 : 0.5) * bloomMul;
        ctx.strokeStyle = selected || focused || hovered ? tokens.accent : tokens.accent;
        if (selected || focused || hovered) ctx.globalAlpha = 0.95;
        ctx.lineWidth = (selected || focused ? 2.2 : hovered ? 1.8 : 1.3) / transform.k;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      // Note node: saturated disc; with an icon it becomes a light carrier disc
      // with a colored ring so the icon stays legible. An icon-set reference is
      // STROKED from its shapes — painting it as text drew the raw string
      // "lucide:…" across the map (report 2026-07-29). An icon we cannot draw
      // falls through to the plain disc.
      // Drawable means: an emoji, or an icon-set name this build knows AND can
      // turn into paths. An unknown name is NOT drawable — printing it was the bug.
      const drawableIcon =
        !!n.icon && isRenderableDocIcon(n.icon) && (!isLucideIconRef(n.icon) || lucideIconPaths(n.icon) !== null);
      const hasIcon = drawableIcon && n.size * transform.k >= ICON_APPARENT_RADIUS;
      if (hasIcon) {
        ctx.fillStyle = tokens.bgSecondary;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = selected || focused || hovered ? tokens.accent : color;
        ctx.lineWidth = (selected || focused ? 2.4 : hovered ? 2 : 1.5) / transform.k;
        ctx.stroke();
        // The tint the surface uses for this note, so the graph matches the tree.
        if (!drawLucideIcon(ctx, n.icon!, n.cx, n.cy, n.size * 1.25, color)) {
          ctx.fillStyle = tokens.textMain;
          ctx.font = `${n.size * 1.1}px ${tokens.fontUi}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(n.icon!, n.cx, n.cy + n.size * 0.05);
        }
      } else {
        ctx.globalAlpha = (a0) * 0.9;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size, 0, Math.PI * 2);
        ctx.fill();
        // Specular highlight (top-left) for a touch of depth.
        if (tokens.glowIntensity > 0 && n.size * transform.k > 5) {
          ctx.globalAlpha = a0 * 0.16;
          ctx.fillStyle = tokens.accentOn;
          ctx.beginPath();
          ctx.arc(n.cx - n.size * 0.3, n.cy - n.size * 0.32, n.size * 0.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = a0;
        if (selected || focused || hovered) {
          ctx.strokeStyle = tokens.accent;
          ctx.lineWidth = (selected || focused ? 2.6 : 2) / transform.k;
          ctx.beginPath();
          ctx.arc(n.cx, n.cy, n.size + 2 / transform.k, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      if (n.flag) {
        ctx.strokeStyle = n.flag === "broken" ? tokens.statusError : n.flag === "trail" ? tokens.accent : tokens.statusWarning;
        ctx.lineWidth = 2 / transform.k;
        ctx.beginPath();
        ctx.arc(n.cx, n.cy, n.size + 4 / transform.k, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (n.pinned) {
        ctx.fillStyle = tokens.bgPrimary;
        ctx.beginPath();
        ctx.arc(n.cx + n.size * 0.8, n.cy - n.size * 0.8, Math.max(2.4, n.size * 0.22), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tokens.accent;
        ctx.beginPath();
        ctx.arc(n.cx + n.size * 0.8, n.cy - n.size * 0.8, Math.max(1.5, n.size * 0.14), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Announce pulse: a brief expanding ring when a node becomes hovered.
    // Fires once on hover-enter, self-terminates, gated by reduced motion + glow.
    if (
      pulseNode &&
      tokens.glowIntensity > 0 &&
      !motionIsReduced()
    ) {
      const pn = nodeById.get(pulseNode);
      const elapsed = performance.now() - pulseStart;
      const PULSE_DURATION = 260;
      if (pn && elapsed < PULSE_DURATION) {
        const p = elapsed / PULSE_DURATION;
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.5;
        ctx.strokeStyle = tokens.accent;
        ctx.lineWidth = 1.5 / transform.k;
        ctx.beginPath();
        ctx.arc(pn.cx, pn.cy, pn.size + (4 + p * 12) / transform.k, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        requestRender();
      } else {
        pulseNode = null;
      }
    }

    // ---- labels (pass 2, decluttered) ----
    // Priority: interaction states first, then bigger nodes; a label is skipped
    // when its box would overlap an already placed one (report #2: no more
    // label soup — hover always reveals). Containers label at their inner top
    // edge (the center belongs to their content).
    const labelOrder = [...visibleSorted, ...containersSorted].sort((a, b) => {
      const sa = selection.has(a.id) || keyboardFocus === a.id || hoverNode === a.id ? 1 : 0;
      const sb = selection.has(b.id) || keyboardFocus === b.id || hoverNode === b.id ? 1 : 0;
      if (sa !== sb) return sb - sa;
      return b.size - a.size;
    });
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    let labelBudget = 90;
    for (const n of labelOrder) {
      const selected = selection.has(n.id);
      const focused = keyboardFocus === n.id;
      const hovered = hoverNode === n.id;
      const stateShown = selected || focused || hovered;
      const apparent = n.size * transform.k;
      const isFolder = n.shape === "folder";
      if (!stateShown && !isFolder && apparent < LABEL_APPARENT_RADIUS) continue;
      if (labelBudget <= 0 && !stateShown) continue;

      const fontPx = isFolder
        ? Math.min(15 / transform.k, Math.max(10 / transform.k, n.size * 0.32))
        : Math.min(13 / transform.k, Math.max(9 / transform.k, n.size * 0.55));
      ctx.font = `${isFolder ? "600 " : ""}${fontPx}px ${tokens.fontUi}`;
      const text = n.label;
      const tw = ctx.measureText(text).width;
      const lx = n.cx - tw / 2;
      // Containers anchor their label just inside the top of the circle.
      const anchorY = n.container ? n.cy - n.size + fontPx * 1.4 : n.cy;
      const ly = isFolder ? anchorY - fontPx * 0.8 : n.cy + n.size + 3 / transform.k;
      const box = { x: lx - 2, y: ly - 1, w: tw + 4, h: fontPx * (isFolder ? 2.4 : 1.3) + 2 };
      const overlaps = placed.some((p) => box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y);
      if (overlaps && !stateShown) continue;
      placed.push(box);
      labelBudget--;

      ctx.globalAlpha = n.dimmed ? 0.25 : 1;
      ctx.textAlign = "center";
      if (isFolder) {
        ctx.fillStyle = tokens.textMain;
        ctx.textBaseline = "middle";
        ctx.fillText(text, n.cx, anchorY - fontPx * 0.35);
        if (n.badge != null) {
          ctx.fillStyle = tokens.textMuted;
          ctx.font = `${fontPx * 0.85}px ${tokens.fontUi}`;
          ctx.fillText(String(n.badge), n.cx, anchorY + fontPx * 0.85);
        }
      } else {
        // Pill behind highlighted labels so they stay readable over edges/grid.
        if (stateShown) {
          ctx.globalAlpha = (n.dimmed ? 0.25 : 1) * 0.9;
          ctx.fillStyle = tokens.bgPrimary;
          ctx.beginPath();
          ctx.roundRect(lx - 4 / transform.k, ly - 2 / transform.k, tw + 8 / transform.k, fontPx * 1.3 + 3 / transform.k, 5 / transform.k);
          ctx.fill();
          ctx.globalAlpha = n.dimmed ? 0.25 : 1;
        }
        ctx.fillStyle = stateShown ? tokens.textMain : tokens.textMuted;
        ctx.textBaseline = "top";
        ctx.fillText(text, n.cx, ly);
      }
    }

    // Lasso rectangle.
    if (lasso) {
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = tokens.accent;
      ctx.fillRect(
        Math.min(lasso.x0, lasso.x1),
        Math.min(lasso.y0, lasso.y1),
        Math.abs(lasso.x1 - lasso.x0),
        Math.abs(lasso.y1 - lasso.y0)
      );
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = tokens.accent;
      ctx.lineWidth = 1 / transform.k;
      ctx.strokeRect(
        Math.min(lasso.x0, lasso.x1),
        Math.min(lasso.y0, lasso.y1),
        Math.abs(lasso.x1 - lasso.x0),
        Math.abs(lasso.y1 - lasso.y0)
      );
    }

    // Connect gesture line.
    if (drag && drag.mode === "node" && drag.moved && drag.overNode && drag.overNode !== drag.nodeId) {
      const a = nodeById.get(drag.nodeId!);
      const b = nodeById.get(drag.overNode);
      if (a && b) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = tokens.accent;
        ctx.lineWidth = 1.6 / transform.k;
        ctx.setLineDash([6 / transform.k, 4 / transform.k]);
        ctx.beginPath();
        ctx.moveTo(a.cx, a.cy);
        ctx.lineTo(b.cx, b.cy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.globalAlpha = 1;
  }

  // ---- interaction ---------------------------------------------------------

  interface DragState {
    pointerId: number;
    mode: "pan" | "node" | "lasso";
    startClientX: number;
    startClientY: number;
    startTransformX: number;
    startTransformY: number;
    nodeId?: string;
    nodeStartX?: number;
    nodeStartY?: number;
    /** Group drag: start positions of every selected node (incl. nodeId). */
    groupStart?: Map<string, { x: number; y: number }>;
    moved: boolean;
    overNode?: string | null;
    additive?: boolean;
    /** Group move with a "move" cursor: Alt+drag neighbors or container+content. */
    linked?: boolean;
  }
  let drag: DragState | null = null;
  let lasso: { x0: number; y0: number; x1: number; y1: number } | null = null;
  let lastClick = 0;
  let lastClickNode: string | null = null;

  function onPointerDown(ev: PointerEvent): void {
    if (ev.button !== 0 && ev.button !== 1) return;
    canvas.setPointerCapture?.(ev.pointerId);
    const world = clientToWorld(ev.clientX, ev.clientY);
    const hit = nodeAt(world.x, world.y);
    const panModifier = ev.ctrlKey || ev.metaKey;
    const common = {
      pointerId: ev.pointerId,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      startTransformX: transform.x,
      startTransformY: transform.y,
      moved: false,
    };
    if (ev.button === 1 || (panModifier && ev.button === 0)) {
      // Pan: middle button or Ctrl/Cmd+left — always, even over a node. A
      // Ctrl/Cmd click WITHOUT movement keeps its click semantics (see up).
      drag = { ...common, mode: "pan", nodeId: hit?.id };
    } else if (hit && ev.button === 0) {
      // Node drag. A container (grabbed at its rim) moves together with its
      // whole content; Alt+drag (where enabled) moves the node together with
      // its directly connected neighbors; otherwise, a node inside a
      // multi-selection moves the whole selection. Start positions are pinned
      // so the delta is exact.
      const linked = options.linkedDrag === true && ev.altKey && !hit.container;
      const groupIds = hit.container
        ? [hit.id, ...(containerMembers.get(hit.id) ?? [])]
        : linked
          ? [hit.id, ...(adjacency.get(hit.id) ?? [])]
          : selection.has(hit.id) && selection.size > 1
            ? [...selection]
            : null;
      const groupStart = groupIds
        ? new Map(
            groupIds.map((id) => {
              const n = nodeById.get(id);
              return [id, { x: n ? n.x : hit.x, y: n ? n.y : hit.y }] as const;
            })
          )
        : undefined;
      drag = { ...common, mode: "node", nodeId: hit.id, nodeStartX: hit.x, nodeStartY: hit.y, groupStart, overNode: null, linked: linked || hit.container === true };
    } else if (
      !hit &&
      ev.button === 0 &&
      (typeof options.lassoOnEmptyDrag === "function" ? options.lassoOnEmptyDrag() : options.lassoOnEmptyDrag)
    ) {
      // Empty-area left-drag = lasso selection (views with multi-selection).
      drag = { ...common, mode: "lasso", additive: ev.shiftKey };
      lasso = { x0: world.x, y0: world.y, x1: world.x, y1: world.y };
    } else {
      // Empty-area drag without the lasso opt-in = pan.
      drag = { ...common, mode: "pan", nodeId: hit?.id };
    }
    canvas.style.cursor =
      drag.mode === "pan" ? "grabbing" : drag.mode === "lasso" ? "crosshair" : drag.linked ? "move" : "";
  }

  function onPointerMove(ev: PointerEvent): void {
    const world = clientToWorld(ev.clientX, ev.clientY);
    if (!drag) {
      const hit = nodeAt(world.x, world.y);
      const hitId = hit?.id ?? null;
      if (hitId !== hoverNode) {
        hoverNode = hitId;
        if (hitId && !hit?.container) {
          pulseNode = hitId;
          pulseStart = performance.now();
        }
        depsRef.current.onNodeHover?.(hitId);
        requestRender();
      }
      if (!hit) {
        const e = edgeAt(world.x, world.y);
        const edgeId = e?.id ?? null;
        if (edgeId !== hoverEdge) {
          hoverEdge = edgeId;
          depsRef.current.onEdgeHover?.(edgeId, ev.clientX, ev.clientY);
          requestRender();
        }
      } else if (hoverEdge) {
        hoverEdge = null;
        depsRef.current.onEdgeHover?.(null);
        requestRender();
      }
      return;
    }
    const dx = ev.clientX - drag.startClientX;
    const dy = ev.clientY - drag.startClientY;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;

    if (drag.mode === "pan") {
      transform = { ...transform, x: drag.startTransformX + dx, y: drag.startTransformY + dy };
      requestRender();
    } else if (drag.mode === "node" && drag.moved) {
      const dxWorld = dx / transform.k;
      const dyWorld = dy / transform.k;
      if (drag.groupStart) {
        // Group move: shift every selected node by the same world delta; no
        // connect gesture while moving a group.
        for (const [id, start] of drag.groupStart) {
          const gn = nodeById.get(id);
          if (!gn) continue;
          gn.x = start.x + dxWorld;
          gn.y = start.y + dyWorld;
          gn.cx = gn.x;
          gn.cy = gn.y;
        }
        drag.overNode = null;
        requestRender();
      } else {
        const n = nodeById.get(drag.nodeId!);
        if (n) {
          n.x = drag.nodeStartX! + dxWorld;
          n.y = drag.nodeStartY! + dyWorld;
          n.cx = n.x;
          n.cy = n.y;
          // Container rims are not connect targets — dropping a dragged note
          // on one must keep the plain move (pin), not restore its position.
          const over = nodeAt(world.x, world.y);
          drag.overNode = over && over.id !== n.id && !over.container ? over.id : null;
          requestRender();
        }
      }
    } else if (drag.mode === "lasso" && lasso) {
      lasso.x1 = world.x;
      lasso.y1 = world.y;
      requestRender();
    }
  }

  function onPointerUp(ev: PointerEvent): void {
    const d = drag;
    drag = null;
    if (!d) return;
    canvas.releasePointerCapture?.(ev.pointerId);
    canvas.style.cursor = "";

    if (d.mode === "lasso" && lasso) {
      if (!d.moved) {
        // A plain click on empty space clears selection/popovers rather than
        // running a zero-area lasso.
        lasso = null;
        requestRender();
        depsRef.current.onBackgroundClick?.();
        return;
      }
      const [minX, maxX] = [Math.min(lasso.x0, lasso.x1), Math.max(lasso.x0, lasso.x1)];
      const [minY, maxY] = [Math.min(lasso.y0, lasso.y1), Math.max(lasso.y0, lasso.y1)];
      const ids = nodes
        .filter((n) => !n.hidden && n.cx >= minX && n.cx <= maxX && n.cy >= minY && n.cy <= maxY)
        .map((n) => n.id);
      lasso = null;
      requestRender();
      depsRef.current.onLassoSelect?.(ids, d.additive === true);
      return;
    }

    if (d.mode === "node") {
      const n = nodeById.get(d.nodeId!);
      if (!n) return;
      if (!d.moved) {
        const now = performance.now();
        const isDouble = now - lastClick < 350 && lastClickNode === n.id;
        lastClick = now;
        lastClickNode = n.id;
        if (isDouble) {
          depsRef.current.onNodeDoubleClick?.(n.id);
        } else {
          depsRef.current.onNodeClick?.(n.id, {
            ctrl: ev.ctrlKey || ev.metaKey,
            shift: ev.shiftKey,
            middle: ev.button === 1,
            clientX: ev.clientX,
            clientY: ev.clientY,
          });
        }
        rebuildIndex();
        return;
      }
      if (d.groupStart) {
        // Group move finished — report every moved node's new position.
        rebuildIndex();
        const moves: { id: string; x: number; y: number }[] = [];
        for (const id of d.groupStart.keys()) {
          const gn = nodeById.get(id);
          if (gn) moves.push({ id, x: gn.x, y: gn.y });
        }
        depsRef.current.onNodesDragEnd?.(moves);
        return;
      }
      if (d.overNode && d.overNode !== n.id) {
        // Connect gesture: restore the dragged node's original spot.
        n.x = d.nodeStartX!;
        n.y = d.nodeStartY!;
        n.cx = n.x;
        n.cy = n.y;
        rebuildIndex();
        requestRender();
        depsRef.current.onNodeDropOnNode?.(n.id, d.overNode);
      } else {
        rebuildIndex();
        depsRef.current.onNodeDragEnd?.(n.id, n.x, n.y);
      }
      return;
    }

    // Pan without movement = click.
    if (d.mode === "pan" && !d.moved) {
      if (d.nodeId && (ev.button === 1 || ev.ctrlKey || ev.metaKey)) {
        // Middle-click / Ctrl+Cmd-click on a node keeps its click semantics
        // (new tab, open in split) even though those start a pan gesture.
        depsRef.current.onNodeClick?.(d.nodeId, {
          ctrl: ev.ctrlKey || ev.metaKey,
          shift: ev.shiftKey,
          middle: ev.button === 1,
          clientX: ev.clientX,
          clientY: ev.clientY,
        });
      } else if (!d.nodeId) {
        const world = clientToWorld(ev.clientX, ev.clientY);
        const e = edgeAt(world.x, world.y);
        if (e) depsRef.current.onEdgeClick?.(e.id, ev.clientX, ev.clientY);
        else depsRef.current.onBackgroundClick?.();
      }
    }
  }

  /**
   * Zooms to `nextK` while holding the world point under (px, py) — canvas
   * coordinates — in place. Both zoom gestures go through here, so the wheel
   * and a two-finger pinch cannot drift apart in their limits or their anchor.
   */
  function zoomAround(px: number, py: number, nextK: number): void {
    const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextK));
    if (k === transform.k) return;
    const wx = (px - transform.x) / transform.k;
    const wy = (py - transform.y) / transform.k;
    transform = { k, x: px - wx * k, y: py - wy * k };
    depsRef.current.onZoomChange?.(k);
    requestRender();
  }

  function onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAround(ev.clientX - rect.left, ev.clientY - rect.top, transform.k * Math.exp(-ev.deltaY * 0.0015));
  }

  // Two-finger pinch. Both mobile screens carried a byte-identical copy of this
  // that clamped at 0.1/4 instead of the engine's own limits and never told
  // anyone the zoom had changed — a copy, not a decision (C12/S20).
  let pinchStart: { dist: number; k: number } | null = null;
  const pinchDistance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  function onTouchStart(ev: TouchEvent): void {
    if (ev.touches.length !== 2) return;
    pinchStart = { dist: pinchDistance(ev.touches), k: transform.k };
  }

  function onTouchMove(ev: TouchEvent): void {
    if (!pinchStart || ev.touches.length !== 2) return;
    ev.preventDefault(); // the browser would otherwise page-zoom instead
    const rect = canvas.getBoundingClientRect();
    const cx = (ev.touches[0].clientX + ev.touches[1].clientX) / 2 - rect.left;
    const cy = (ev.touches[0].clientY + ev.touches[1].clientY) / 2 - rect.top;
    zoomAround(cx, cy, pinchStart.k * (pinchDistance(ev.touches) / pinchStart.dist));
  }

  function onTouchEnd(ev: TouchEvent): void {
    if (ev.touches.length < 2) pinchStart = null;
  }

  function onContextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    const world = clientToWorld(ev.clientX, ev.clientY);
    const hit = nodeAt(world.x, world.y);
    if (hit) {
      depsRef.current.onNodeContext?.(hit.id, ev.clientX, ev.clientY);
      return;
    }
    const e = edgeAt(world.x, world.y);
    if (e) {
      depsRef.current.onEdgeContext?.(e.id, ev.clientX, ev.clientY);
      return;
    }
    depsRef.current.onCanvasContext?.(ev.clientX, ev.clientY, world.x, world.y);
  }

  function onKeyDown(ev: KeyboardEvent): void {
    if (ev.key === "Enter" && keyboardFocus) {
      ev.preventDefault();
      depsRef.current.onNodeActivate?.(keyboardFocus);
      return;
    }
    if (ev.key === "ContextMenu" && keyboardFocus) {
      const n = nodeById.get(keyboardFocus);
      if (n) {
        ev.preventDefault();
        const rect = canvas.getBoundingClientRect();
        depsRef.current.onNodeContext?.(
          keyboardFocus,
          rect.left + n.cx * transform.k + transform.x,
          rect.top + n.cy * transform.k + transform.y
        );
      }
      return;
    }
    const dirs: Record<string, "up" | "down" | "left" | "right"> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };
    const dir = dirs[ev.key];
    if (dir) {
      ev.preventDefault();
      moveFocus(dir);
    }
  }

  function moveFocus(direction: "up" | "down" | "left" | "right"): void {
    // Containers are excluded from arrow-key navigation: their center belongs
    // to their content, jumping "onto" one would feel like a dead stop.
    const visible = nodes.filter((n) => !n.hidden && !n.container);
    if (visible.length === 0) return;
    if (!keyboardFocus || !nodeById.get(keyboardFocus)) {
      setKeyboardFocus(visible[0].id);
      return;
    }
    const from = nodeById.get(keyboardFocus)!;
    const targetAngle =
      direction === "right" ? 0 : direction === "down" ? Math.PI / 2 : direction === "left" ? Math.PI : -Math.PI / 2;
    // Prefer graph neighbors; fall back to any visible node in that direction.
    const neighborIds = adjacency.get(from.id);
    const pools: RenderNode[][] = [];
    if (neighborIds && neighborIds.size > 0) {
      pools.push(visible.filter((n) => neighborIds.has(n.id)));
    }
    pools.push(visible.filter((n) => n.id !== from.id));
    for (const pool of pools) {
      let best: RenderNode | null = null;
      let bestScore = Infinity;
      for (const n of pool) {
        const dx = n.cx - from.cx;
        const dy = n.cy - from.cy;
        const dist = Math.hypot(dx, dy);
        if (dist === 0) continue;
        let angleDiff = Math.abs(Math.atan2(dy, dx) - targetAngle);
        if (angleDiff > Math.PI) angleDiff = 2 * Math.PI - angleDiff;
        if (angleDiff > Math.PI / 2.5) continue; // must roughly point that way
        const score = dist * (1 + angleDiff * 2);
        if (score < bestScore) {
          bestScore = score;
          best = n;
        }
      }
      if (best) {
        setKeyboardFocus(best.id);
        return;
      }
    }
  }

  function setKeyboardFocus(id: string | null): void {
    keyboardFocus = id;
    depsRef.current.onFocusChange?.(id);
    requestRender();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("touchstart", onTouchStart, { passive: true });
  canvas.addEventListener("touchmove", onTouchMove, { passive: false });
  canvas.addEventListener("touchend", onTouchEnd, { passive: true });
  canvas.addEventListener("contextmenu", onContextMenu);
  canvas.addEventListener("keydown", onKeyDown);

  const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
  resizeObserver?.observe(canvas);

  // ---- public API ----------------------------------------------------------

  const scene: GraphScene = {
    setData(nextNodes, nextEdges, opts) {
      const previous = nodeById;
      nodes = nextNodes.map((n) => {
        const prev = previous.get(n.id);
        return {
          ...n,
          tsize: n.size,
          // Surviving nodes keep their animated radius and lerp toward tsize.
          size: prev ? prev.size : n.size,
          cx: prev ? prev.cx : n.x,
          cy: prev ? prev.cy : n.y,
          appear: prev ? prev.appear : opts?.animate ? 0 : 1,
        };
      });
      nodeById = new Map(nodes.map((n) => [n.id, n]));
      edges = nextEdges.slice();
      if (keyboardFocus && !nodeById.has(keyboardFocus)) keyboardFocus = null;
      for (const id of [...selection]) if (!nodeById.has(id)) selection.delete(id);
      rebuildIndex();
      if (opts?.animate) animatePositions();
      else {
        for (const n of nodes) {
          n.cx = n.x;
          n.cy = n.y;
          n.appear = 1;
          n.size = n.tsize;
        }
        rebuildIndex();
        requestRender();
      }
    },
    patchNode(id, patch) {
      const n = nodeById.get(id);
      if (!n) return;
      Object.assign(n, patch);
      if (patch.x != null) n.cx = patch.x;
      if (patch.y != null) n.cy = patch.y;
      if (patch.size != null) n.tsize = patch.size;
      rebuildIndex();
      requestRender();
    },
    getTransform: () => ({ ...transform }),
    setTransform(t) {
      transform = { ...t };
      requestRender();
    },
    zoomToFit(paddingPx = 40) {
      const visible = nodes.filter((n) => !n.hidden);
      if (visible.length === 0) return;
      const size = cssSize();
      if (size.w <= 4 || size.h <= 4) {
        pendingFitPadding = paddingPx;
        return;
      }
      // The canvas may have just become visible without a resize tick — sync
      // the backing store to the real size, otherwise the fit is computed for
      // the right dimensions but drawn onto a stale 1×1 buffer (report:
      // context graph stays blank until a manual collapse/expand).
      syncBackingStore();
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of visible) {
        // Fit the TARGET geometry (x/y/tsize) so a fit during an animation
        // frames where the scene is heading, not a transient in-between state.
        minX = Math.min(minX, n.x - n.tsize);
        minY = Math.min(minY, n.y - n.tsize);
        maxX = Math.max(maxX, n.x + n.tsize);
        maxY = Math.max(maxY, n.y + n.tsize);
      }
      const { w, h } = cssSize();
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min((w - paddingPx * 2) / spanX, (h - paddingPx * 2) / spanY)));
      transform = {
        k,
        x: (w - spanX * k) / 2 - minX * k,
        y: (h - spanY * k) / 2 - minY * k,
      };
      depsRef.current.onZoomChange?.(k);
      requestRender();
    },
    revealNode(id, paddingPx = 60) {
      const n = nodeById.get(id);
      if (!n || n.hidden) return;
      const { w, h } = cssSize();
      if (w <= 4 || h <= 4) return;
      // Target geometry: the camera lands where the node is HEADING, and the
      // position/radius animation glides the content into the frame.
      const r = Math.max(1, n.tsize);
      const fitK = Math.min((w - paddingPx * 2) / (2 * r), (h - paddingPx * 2) / (2 * r));
      const k = Math.min(transform.k, Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, fitK)));
      transform = { k, x: w / 2 - n.x * k, y: h / 2 - n.y * k };
      depsRef.current.onZoomChange?.(k);
      requestRender();
    },
    setSelection(ids) {
      selection.clear();
      for (const id of ids) selection.add(id);
      requestRender();
    },
    getSelection: () => [...selection],
    setKeyboardFocus,
    getKeyboardFocus: () => keyboardFocus,
    moveFocus,
    getNodePositions() {
      const out = new Map<string, { x: number; y: number }>();
      for (const n of nodes) out.set(n.id, { x: n.x, y: n.y });
      return out;
    },
    nodeAtClient(clientX, clientY) {
      const world = clientToWorld(clientX, clientY);
      return nodeAt(world.x, world.y)?.id ?? null;
    },
    clientToWorld,
    requestRender,
    resize,
    toSVG() {
      return sceneToSVG(nodes, edges, nodeById, tokens);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(animFrame);
      unsubscribeTheme();
      resizeObserver?.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("keydown", onKeyDown);
    },
  };

  resize();
  return scene;
}

function pointSegmentDistance(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Serializes the CURRENT scene as standalone SVG (same tokens, no live DOM). */
function sceneToSVG(
  nodes: (SceneNode & { cx: number; cy: number })[],
  edges: SceneEdge[],
  nodeById: Map<string, SceneNode & { cx: number; cy: number }>,
  tokens: GraphThemeTokens
): string {
  const visible = nodes.filter((n) => !n.hidden);
  if (visible.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>`;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of visible) {
    minX = Math.min(minX, n.cx - n.size - 60);
    minY = Math.min(minY, n.cy - n.size - 60);
    maxX = Math.max(maxX, n.cx + n.size + 60);
    maxY = Math.max(maxY, n.cy + n.size + 60);
  }
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}" font-family="${escapeXml(
      tokens.fontUi
    )}">`
  );
  parts.push(`<rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" fill="${tokens.bgPrimary}"/>`);
  // Container circles behind everything (outermost first), rim only.
  for (const n of [...visible].filter((x) => x.container).sort((a, b) => b.size - a.size)) {
    parts.push(
      `<circle cx="${n.cx}" cy="${n.cy}" r="${n.size}" fill="none" stroke="${tokens.accent}" stroke-opacity="0.5" opacity="${n.dimmed ? 0.15 : 1}"/>`
    );
    parts.push(
      `<text x="${n.cx}" y="${n.cy - n.size + Math.max(10, n.size * 0.1)}" font-size="${Math.max(10, n.size * 0.08)}" text-anchor="middle" fill="${tokens.textMain}" opacity="${n.dimmed ? 0.25 : 1}">${escapeXml(n.label)}</text>`
    );
  }
  for (const e of edges) {
    if (e.hidden) continue;
    const a = nodeById.get(e.source);
    const b = nodeById.get(e.target);
    if (!a || !b || a.hidden || b.hidden) continue;
    const stroke = e.style === "property" ? tokens.accent : e.style === "suggestion" ? tokens.textFaint : tokens.textMuted;
    const dash = e.style === "embed" ? ` stroke-dasharray="2 3"` : e.style === "suggestion" ? ` stroke-dasharray="5 4"` : "";
    const opacity = e.dimmed ? 0.06 : e.style === "structure" ? 0.25 : 0.6;
    parts.push(
      `<line x1="${a.cx}" y1="${a.cy}" x2="${b.cx}" y2="${b.cy}" stroke="${stroke}" stroke-width="${
        0.8 + Math.min(4, e.width - 1) * 0.6
      }" opacity="${opacity}"${dash}/>`
    );
  }
  for (const n of visible) {
    if (n.container) continue; // rims already painted behind the edges
    const chip = n.colorToken != null ? tokens.chips[n.colorToken % tokens.chips.length] : null;
    const fill = n.color ?? chip?.bg ?? tokens.bgSecondary;
    const stroke = chip?.fg ?? tokens.border;
    const opacity = n.dimmed ? 0.15 : 1;
    parts.push(`<circle cx="${n.cx}" cy="${n.cy}" r="${n.size}" fill="${fill}" stroke="${stroke}" opacity="${opacity}"/>`);
    if (n.icon) {
      // Same rule as the canvas: an icon-set reference becomes its shapes, an
      // emoji stays text. Exporting the raw "lucide:…" string put it in the file
      // as a giant label (report 2026-07-29).
      const shapes = lucideIconSvg(n.icon, n.cx, n.cy, n.size * 1.25, n.color ?? stroke, opacity);
      if (shapes) parts.push(shapes);
      else if (parseDocIcon(n.icon).kind === "emoji") {
        // Emoji only: an unknown icon-set name leaves the circle plain rather
        // than writing "lucide:<name>" into the file — also while the document icons' set is still loading.
        parts.push(
          `<text x="${n.cx}" y="${n.cy}" font-size="${n.size * 1.05}" text-anchor="middle" dominant-baseline="central" opacity="${opacity}">${escapeXml(
            n.icon
          )}</text>`
        );
      }
    }
    parts.push(
      `<text x="${n.cx}" y="${n.cy + n.size + 4}" font-size="${Math.max(9, n.size * 0.5)}" text-anchor="middle" dominant-baseline="hanging" fill="${
        tokens.textMuted
      }" opacity="${opacity}">${escapeXml(n.label)}</text>`
    );
  }
  parts.push(`</svg>`);
  return parts.join("");
}
