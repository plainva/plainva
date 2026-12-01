import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, enclosing, Facts, styles, type ElementFact } from "../../desktop/src/test-sourceFacts";

/**
 * Mobile design-language ratchet (UI 2.0 plan phase 3 deliverable, delivered
 * with the Mobile M3E plan, package A2) — the mobile twin of the desktop
 * `designLint.test.ts`. Scans the mobile sources for raw values the shared
 * token system forbids in NEW code.
 *
 * Since S7 it runs the DESKTOP rule set, not a subset of it: mobile used to be
 * watched by seven of the fifteen rules, so a mobile file could carry a native
 * `title=` tooltip, a literal shadow recipe, a JS hover mutation, a raw lucide
 * size or a naked <select> and nothing would say so. CSS additionally gets the
 * millisecond rule — every duration must come from the shared duration tokens
 * (--dur-1..3, --m-spin-dur) so reduced-motion and theme motion schemes can
 * collapse them.
 *
 * BUDGET freezes today's counts per file. The suite fails when a file EXCEEDS
 * its budget (a regression) and — since N0.3 — whenever a budget sits ABOVE
 * the real count. That second rule is the important one: headroom is exactly
 * how the drift got legitimised. The font-size count grew from 27 to 51 UNDER
 * this ratchet, the budget was then written to 51, and it has fallen once
 * since, by one; 42 real values sat under a budget of 50. The old check only
 * fired when a rule reached zero and could not see any of that.
 *
 * The leading :root token block of mobile.css is NOT scanned — token
 * definitions are made of literals by nature (same rule as the desktop
 * ratchet's tokens.css exclusion).
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));

/**
 * What a file of the phone — together with its own parts — DOES, read from its
 * syntax tree (stability plan R18, finding S17). The wiring rules below ask
 * these questions instead of matching the file's text: which shared function
 * is called, which element is drawn with which attribute, which member an
 * object is written with. A line break, props in another order, a renamed
 * local or a part moved into a file of its own leave them green; dropping the
 * rule does not. See apps/desktop/src/test-sourceFacts.ts.
 */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The same for a file of the shared UI package. */
const U = (rel: string, alone = false): Facts => code(`packages/ui/src/${rel}`, { alone });
/** The phone's stylesheet as selectors and their declarations, however they are grouped and laid out. */
const mobileCss = () => styles("apps/mobile/src/mobile.css");

/* The desktop rule set, verbatim (S7). Mobile used to run seven of the fifteen
 * rules the desktop runs — so a mobile file could carry a `title=` tooltip, a
 * literal shadow recipe, a JS hover mutation or a raw lucide size and nothing
 * would say so. A ratchet that watches one shell is half a ratchet; the rules
 * describe the design language, and the design language is one.
 * Kept in sync with apps/desktop/src/designLint.test.ts RULES. */
const CODE_RULES: Record<string, RegExp> = {
  // 50%/percentage circles are legitimate geometry — exempted via lookahead.
  radiusPx: /border-?[rR]adius:\s*["'`]?\d+(?!\d*%)/g,
  hex: /#[0-9a-fA-F]{3,8}\b/g,
  rgba: /rgba?\(/g,
  fixedOverlay: /position:\s*["']fixed["']/g,
  // Design sweep 2026-07-19: chrome font sizes come from the shared type
  // scale (em stays content-relative), z layers from --z-m-*.
  fontSizeRaw: /font-?[sS]ize:\s*["'`]?\d+(?:\.\d+)?(?:px|rem)/g,
  fontSizeBare: /fontSize:\s*\d/g,
  zIndexRaw: /z-?[iI]ndex:\s*["'`]?\d/g,
  shadowRaw: /box-?[sS]hadow:[^;\n]*(?:rgba\(|#[0-9a-fA-F]{3})/g,
  durationRaw: /(?:transition|animation)[^;\n]*?\d+(?:\.\d+)?m?s\b/g,
  titleAttr: /\stitle=(?:\{|")/g,
  legacyClass: /pv-btn-primary|pv-btn-secondary|pv-icon-btn\b|pv-modal-card|pv-modal-overlay|pv-modal-head\b|pv-modal-title\b|pv-input\b|pv-date-display|pv-select-trigger\b|pv-add-btn/g,
  jsHover: /onMouseOver=\{|onMouseOut=\{/g,
  iconLiteral: /\bsize=\{\d+\}/g,
  nakedSelect: /<select(?!(?:=>|[^>])*pv-field--select)/g,

  /**
   * Spacing and size (rework N0.3, decision E5). Until now the ratchet watched
   * radii, colors, font sizes, z-index, shadows, durations, tooltips and icons
   * — and NOT a single rule for padding, margin, gap, width or height, the very
   * values that had drifted furthest: 279 raw ones in mobile.css, 21 different
   * paddings, 13 different gaps, more than half of them off the 4-px grid the
   * file declares for itself. Without a container to belong to, every element
   * negotiated its own inset, which is how one screen came to have ten
   * different left edges.
   *
   * `0` is deliberately not a finding — zero needs no token. `%`, `auto`,
   * `dvh` and `calc()` over tokens pass too; only literal px/rem lengths (and,
   * in TSX, bare numbers) count.
   *
   * The `*Bare` variants are TSX-ONLY and are dropped from the CSS scan: in
   * CSS they would double-count the same declaration their `*Raw` sibling
   * already caught.
   */
  spacingRaw: /(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block))?:\s*[^;{}\n]*?\d+(?:\.\d+)?(?:px|rem)/g,
  spacingBare: /(?:padding|margin)(?:Top|Right|Bottom|Left|Inline|Block)?:\s*[1-9]/g,
  gapRaw: /(?:^|[;{\s])(?:row-|column-)?gap:\s*[^;{}\n]*?\d+(?:\.\d+)?(?:px|rem)/g,
  gapBare: /\bgap:\s*[1-9]/g,
  sizeRaw: /(?:^|[;{\s])(?:min-|max-)?(?:width|height):\s*[^;{}\n]*?\d+(?:\.\d+)?(?:px|rem)/g,
  sizeBare: /\b(?:min|max)?(?:Width|Height|width|height):\s*[1-9]/g,
};

// CSS-only: literal durations on animation/transition shorthand or *-duration.
const CSS_MS_RULE = /(?:animation|transition)[^;{}]*?[\s,(]\d+(?:\.\d+)?m?s\b/g;

type Counts = Record<string, number>;

/** Measured from the tree (2026-07-12; spacing and size added 2026-08-06).
 * Lower or remove entries as files are migrated; never raise one — and never
 * leave one above the real count, which now fails too. */
const BUDGET: Record<string, Counts> = {
  // Boot-error overlay: renders BEFORE themes/tokens load by design (the iOS
  // black-screen debug net) — hard colors AND the raw z are the point.
  "main.tsx": { hex: 2, zIndexRaw: 1, spacingRaw: 1, spacingBare: 1 },
  // The notification tint. This one colour leaves the WebView entirely: the
  // OS paints the small icon in the status bar, where no stylesheet and no CSS
  // variable exists, so the plugin takes a literal string. Reading the accent
  // token at runtime would still need a literal fallback AND would make the
  // status-bar glyph change colour with the theme, which is the opposite of
  // what a brand mark should do (plan Mobile-Feedback, P1).
  "services/reminderScheduler.ts": { hex: 1 },
  /**
   * mobile.css. The font-size count is the REAL one (42) since N0.3 — it stood
   * at 50 with 42 in the tree, i.e. eight free slots for new raw values; N5.1
   * takes it to zero. The spacing and size counts enter the ratchet here for
   * the first time (E5); they are the drift § 3.2 measured and N5.2 works off.
   * The one z literal is the .m-header local stack (bars above scrolling
   * content, documented inline).
   */
  "mobile.css": { zIndexRaw: 1, spacingRaw: 79, gapRaw: 35, sizeRaw: 59 },
  /**
   * Inline spacing in JSX (E5, entering the ratchet with N0.3). PinboardView
   * was the worst of them and has no entry any more: N3.6 took its 29 inline
   * styles into `mobile.css`, and the values it genuinely owns (masonry gap,
   * card clamp) are named custom properties there rather than repeated.
   */
  "components/CloudFolderPickerSheet.tsx": { gapBare: 1 },
  "components/NoteContextSheet.tsx": { spacingBare: 1 },
  "screens/PimCalendarScreen.tsx": { spacingRaw: 1, sizeBare: 1 },
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

/** The native tooltip attribute lives on a LOWERCASE DOM tag; `title` on a
 * capitalised tag is a component PROP (EmptyState, AreaHeader, TabHead, Row)
 * and shows no tooltip. All other rules run on the raw source (lucide icons
 * ARE capitalised components, so size={N} must be counted un-stripped). */
function countNativeTitleAttrs(source: string): number {
  // Walk the tag HEADERS. An attribute belongs to the header it stands in, and
  // a header can hold a whole element inside a prop — `<Row icon={<span />}
  // title={…}>` has three tags before the attribute and only one owner. The
  // stack restores the outer header when a nested one ends, which is the case
  // a "nearest tag opening" rule and a strip-the-tags regex both get wrong.
  const stack: { name: string; brace: number }[] = [];
  let head: { name: string; brace: number } | null = null;
  let count = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (head === null) {
      if (ch === "<" && /[A-Za-z]/.test(source[i + 1] ?? "")) {
        const name = /^[A-Za-z][A-Za-z0-9.]*/.exec(source.slice(i + 1))![0];
        head = { name, brace: 0 };
        i += name.length;
      }
      continue;
    }
    if (ch === "{") head.brace += 1;
    else if (ch === "}") head.brace -= 1;
    else if (ch === "<" && head.brace > 0 && /[A-Za-z]/.test(source[i + 1] ?? "")) {
      const name = /^[A-Za-z][A-Za-z0-9.]*/.exec(source.slice(i + 1))![0];
      stack.push(head);
      head = { name, brace: 0 };
      i += name.length;
    } else if (ch === ">" && head.brace === 0) {
      head = stack.pop() ?? null;
    } else if (
      head.brace === 0 &&
      ch === "t" &&
      /^\stitle=(?:\{|")/.test(source.slice(i - 1, i + 8)) &&
      // An iframe title is an accessibility requirement, not a tooltip.
      head.name !== "iframe" &&
      head.name[0] === head.name[0].toLowerCase()
    ) {
      count += 1;
    }
  }
  return count;
}

/** Prose is not markup: a comment that NAMES a native <select> (the mobile
 * dialog module opens by explaining that it replaces the OS dropdowns) is not
 * one. Only the markup rule strips comments — the value rules deliberately
 * count literals wherever they stand. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function countMatches(source: string, rules: Record<string, RegExp>): Counts {
  const markupSource = stripComments(source);
  const counts: Counts = {};
  // Spacing rules read the comment-free text: prose like "padding: the sticky
  // bar sits flush" is not a raw value, and counting it would put noise into a
  // budget that is supposed to be a measurement.
  const SPACING_RULES = new Set(["spacingRaw", "spacingBare", "gapRaw", "gapBare", "sizeRaw", "sizeBare"]);
  for (const [rule, re] of Object.entries(rules)) {
    const n =
      rule === "titleAttr"
        ? countNativeTitleAttrs(source)
        : ((rule === "nakedSelect" || SPACING_RULES.has(rule) ? markupSource : source).match(re) || []).length;
    if (n > 0) counts[rule] = n;
  }
  return counts;
}

function scan(): Record<string, Counts> {
  const actual: Record<string, Counts> = {};
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).replace(/\\/g, "/");
    const counts = countMatches(readFileSync(file, "utf8"), CODE_RULES);
    if (Object.keys(counts).length) actual[rel] = counts;
  }
  const css = readFileSync(join(SRC, "mobile.css"), "utf8");
  // Skip the leading :root role/token block: definitions are literal by design.
  const rootStart = css.indexOf(":root");
  const rootEnd = css.indexOf("}", rootStart);
  const scannable = css.slice(0, Math.max(rootStart, 0)) + css.slice(rootEnd + 1);
  const cssCounts = countMatches(scannable, { ...CODE_RULES, hardMs: CSS_MS_RULE });
  delete cssCounts.fixedOverlay; // CSS position: fixed has no quotes; TSX-only rule.
  // The bare-number spacing rules describe JSX style objects. In CSS they
  // would count the same declaration their *Raw sibling already caught.
  for (const rule of ["spacingBare", "gapBare", "sizeBare"]) delete cssCounts[rule];
  if (Object.keys(cssCounts).length) actual["mobile.css"] = cssCounts;
  return actual;
}

describe("mobile design language ratchet", () => {
  const actual = scan();

  it("no file exceeds its frozen budget (use the shared tokens instead)", () => {
    const regressions: string[] = [];
    for (const [file, counts] of Object.entries(actual)) {
      for (const [rule, n] of Object.entries(counts)) {
        const allowed = BUDGET[file]?.[rule] ?? 0;
        if (n > allowed) regressions.push(`${file}: ${rule} ${n} > budget ${allowed}`);
      }
    }
    expect(regressions, regressions.join("\n")).toEqual([]);
  });

  /**
   * A budget ABOVE the actual count is headroom for new raw values, and
   * headroom is how the drift got legitimised in the first place: the font-size
   * count grew from 27 to 51 UNDER this ratchet, the budget was then written
   * to 51, and it has fallen exactly once since — by one. Today's 42 real
   * values sat under a budget of 50, i.e. eight free slots. The old check only
   * fired when a rule reached zero, so it could not see any of that.
   *
   * Now every gap between budget and reality is a failure with the number to
   * write instead (decision E5). Budgets only ever fall.
   */
  it("no budget sits above the real count (headroom is how drift gets legitimised)", () => {
    const stale: string[] = [];
    for (const [file, counts] of Object.entries(BUDGET)) {
      const found = actual[file];
      if (!found) {
        stale.push(`${file}: fully clean — remove the entry`);
        continue;
      }
      for (const [rule, allowed] of Object.entries(counts)) {
        const n = found[rule] ?? 0;
        if (n < allowed) stale.push(`${file}: ${rule} budget ${allowed} > actual ${n} — lower it to ${n}`);
      }
    }
    expect(stale, stale.join("\n")).toEqual([]);
  });
});

/**
 * One app bar (S11). The phone had two header families with different metrics
 * — 26 screens rendered one, a single screen the other — so every step inward
 * changed title size, weight, edge and elevation at once. These two rules keep
 * it at one: a surface asks the component, and the component is the only place
 * that knows what a header looks like.
 */
describe("the app bar is the only header", () => {
  const screens = [...walk(SRC)].filter((f) => /\.tsx$/.test(f));

  it("no surface builds its own header", () => {
    const offenders: string[] = [];
    for (const file of screens) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      // The component itself is the one place a <header> may be written.
      if (rel === "components/AppBar.tsx") continue;
      const surface = M(rel, true);
      if (surface.elementsOf("header").length) offenders.push(`${rel}: writes its own <header>`);
      if (surface.elementsWith({ className: /(^|\s)m-(header|topbar)/ }).length) offenders.push(`${rel}: uses a retired header class`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("no three-dot menu opens the app settings", () => {
    // Redesign rule 4: "a ⋮ always means the same thing — actions on the object
    // that is open. App settings do not live behind it." Two surfaces broke it,
    // and both were tab roots, where the ⋮ is most visible.
    // A ⋮ is an IconButton drawing MoreVertical; what it opens is its press
    // handler — written inline or as a local function of the surface.
    const opensSettings = (f: Facts) =>
      f.property("kind", "settings") || f.uses("onOpenSettings") || f.translates("settings.title") || f.uses("sectionSettings");
    const offenders: string[] = [];
    for (const file of screens) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      const surface = M(rel, true);
      for (const button of surface.elementsOf("IconButton")) {
        if (!button.inside().renders("MoreVertical")) continue;
        const press = button.attr("onClick")?.initializer;
        const handlers = [button.inside()];
        if (press && ts.isJsxExpression(press) && press.expression && ts.isIdentifier(press.expression)) {
          const local = (press.expression as ts.Identifier).text;
          handlers.push(...surface.declarations().filter((d) => d.name === local).map((d) => d.init));
        }
        if (handlers.some(opensSettings)) offenders.push(`${rel}:${button.line}: a ⋮ carries the app settings`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

/**
 * One gesture, one meaning (S12, redesign rule 1). Holding used to answer after
 * 350 ms on a board card, 450 ms on the navigation bar and 500 ms on a list row
 * — one movement, three durations, and a different result under each finger.
 * The number now has exactly one home; these rules keep it there.
 */
describe("gestures mean one thing", () => {
  const files = [...walk(SRC)].filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));

  it("no surface invents its own hold duration", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel === "lib/useLongPress.ts") continue;
      const surface = M(rel, true);
      // Only timers a finger starts: a poll interval, a debounce or a settle
      // animation is not a hold, and flagging those would make the rule noise.
      // A finger starts what runs in a pointer-down handler — an
      // `onPointerDown` prop or a `pointerdown` listener, inline or a local
      // function (one step deep).
      const handlers: ts.Node[] = [];
      const take = (n: ts.Node | undefined) => {
        if (!n) return;
        if (ts.isJsxExpression(n)) return take(n.expression);
        handlers.push(n);
        if (ts.isIdentifier(n)) for (const d of surface.declarations()) if (d.name === n.text) handlers.push(d.init.roots[0].node);
      };
      for (const e of surface.elementsWith({ onPointerDown: true })) take(e.attr("onPointerDown")!.initializer);
      for (const c of surface.callsOf("addEventListener")) if (c.argsMatch("pointerdown")) take(c.args[1]);
      // …and the local functions such a handler calls (a `start()` the hold begins with).
      for (const h of [...handlers]) {
        ts.forEachChild(h, function visit(n: ts.Node): void {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
            const name = n.expression.text;
            for (const d of surface.declarations()) if (d.name === name) handlers.push(d.init.roots[0].node);
          }
          ts.forEachChild(n, visit);
        });
      }
      const inHandler = (n: ts.Node) => handlers.some((h) => h.pos <= n.pos && n.end <= h.end);
      for (const timer of surface.callsOf("setTimeout").filter((c) => inHandler(c.node))) {
        const delay = timer.args[1];
        const ms = delay && ts.isNumericLiteral(delay) ? Number(delay.text) : NaN;
        if (ms >= 300 && ms <= 800) offenders.push(`${rel}:${timer.line}: hold timer of ${ms}ms — use LONG_PRESS_MS`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the hold duration is the one the rules name", () => {
    const hook = M("lib/useLongPress.ts", true);
    expect(hook.constant("LONG_PRESS_MS")).toBe(500);
    // …and it is the hook's export, the one name every surface imports.
    expect(hook.text).toMatch(/export const LONG_PRESS_MS\b/);
  });
});

/**
 * A sheet is navigation state (S12, redesign rule 2): the system back button
 * closes the topmost open sheet instead of walking past it and popping the
 * screen underneath. `SheetGrip` registers it, so no sheet has to remember to.
 */
describe("the page owns its edge", () => {
  /**
   * `.m-page` already pads the surface with `--m-edge`. An element inside it
   * that adds a horizontal margin of its own therefore stands NEXT to its own
   * section heading and is that much narrower than the surface — which is what
   * "Heute nutzt die Breite nicht" was (round 3, finding 5): the heading sat at
   * 14px and its card at 28, the daily card at 30 because it used a raw 16.
   *
   * Two rules, because there were two ways in: through the token and around it.
   *
   * The opt-out used to be the NAME: any selector containing `--inset` was
   * skipped, "because those exist for sheets and popovers". That is how
   * `.m-hint--inset` — a page-level hint, on the page, with the page's padding
   * already applied — walked straight past a rule written to catch exactly it,
   * and became the second of three left edges (feedback round 2026-08-15). A
   * guard whose exemption is a naming coincidence is not a guard; this is the
   * fourth time in this project that a ratchet cemented the defect it was
   * pointed at. So the opt-out is a NAMED list now: a new one costs a line and
   * a reason.
   */
  const EDGE_EXEMPT: Record<string, string> = {
    ".m-sectionlabel--inset":
      "config SHEET heading — a sheet has no page padding to inherit, so it applies the edge itself",
  };
  /**
   * Every class selector with the declarations of its rule — one entry per
   * selector of a grouped rule, inside a media query or not (the stylesheet
   * read as rules, not as text: a selector moved into a group, a declaration
   * moved up or a rule split in two stays the same rule).
   */
  function rules(): { selector: string; decls: ReadonlyArray<readonly [string, string]>; line: number }[] {
    return mobileCss().rules.flatMap((r) =>
      r.selectors.filter((sel) => sel.startsWith(".")).map((selector) => ({ selector, decls: r.decls, line: r.line })),
    );
  }
  /** The value of a property for a selector, the last declaration winning (any media query). */
  const declOf = (selector: string, prop: string) => mobileCss().decl(selector, prop, null);
  /**
   * The block-start or block-end margin of a selector, however it is spelled:
   * the longhand, `margin-block`, or the `margin` shorthand.
   */
  function blockMargin(selector: string, side: "top" | "bottom"): string | undefined {
    let value: string | undefined;
    for (const r of mobileCss().rulesFor(selector, null)) {
      for (const [p, v] of r.decls) {
        const parts = v.split(/\s+/);
        if (p === `margin-${side}`) value = v;
        else if (p === "margin-block") value = side === "top" ? parts[0] : (parts[1] ?? parts[0]);
        else if (p === "margin") value = side === "top" ? parts[0] : (parts[2] ?? parts[0]);
      }
    }
    return value;
  }
  const isZero = (v: string | undefined) => v !== undefined && /^0(px|rem|em)?$/.test(v);

  it("nothing re-applies the page edge as a margin", () => {
    const offenders: string[] = [];
    for (const { selector, decls, line } of rules()) {
      if (EDGE_EXEMPT[selector]) continue;
      for (const [prop, value] of decls) {
        if (!/^margin(-left|-right|-inline[a-z-]*)?$/.test(prop)) continue;
        if (!value.includes("--m-edge")) continue;
        // A NEGATIVE one breaks OUT of the padding, which is the opposite move.
        if (/-\s*1\s*\*|calc\(\s*-/.test(value)) continue;
        offenders.push(`mobile.css:${line} ${selector}: re-applies --m-edge as a margin`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("a card carries no horizontal margin at all", () => {
    // The daily-note card did not use the token — it used a raw 16px, which is
    // how it ended up 2px further out than everything else it sat beside.
    const offenders: string[] = [];
    for (const { selector, decls, line } of rules()) {
      if (!/^\.m-[a-z-]*card$/.test(selector)) continue;
      for (const [prop, value] of decls) {
        const parts = value.split(/\s+/);
        const horizontal =
          prop === "margin" ? (parts.length >= 2 ? [parts[1], parts[3] ?? parts[1]] : [parts[0], parts[0]])
          : /^margin-(left|right|inline(-start|-end)?)$/.test(prop) ? parts
          : [];
        if (horizontal.some((v) => v !== "0" && v !== "0px" && v !== "auto")) {
          offenders.push(`mobile.css:${line} ${selector}: ${prop} ${value} — the page already holds the edge`);
        }
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  /**
   * The settings page grammar (2026-08-15) allows exactly TWO left edges: the
   * page edge, and the ROW edge for text inside a card. `.m-sliderrow` was the
   * third — a hand-picked 18px that put its caption 32px in, wider than
   * anything else on the surface. Pinning the token here is what stops it
   * drifting back: the number is not the point, having ONE source for it is.
   */
  it("a text row inside a card sits on the row edge, not on a hand-picked one", () => {
    const offenders: string[] = [];
    for (const { selector, decls, line } of rules()) {
      if (selector !== ".m-sliderrow") continue;
      for (const [prop, value] of decls) {
        const parts = value.split(/\s+/);
        const horizontal =
          prop === "padding" ? (parts.length >= 2 ? parts[1] : parts[0])
          : /^padding-(left|right|inline(-start|-end)?)$/.test(prop) ? value
          : null;
        if (horizontal === null) continue;
        if (!horizontal.includes("--pv-row-pad-x")) {
          offenders.push(
            `mobile.css:${line} ${selector}: horizontal padding ${horizontal} — a row inside a card sits on var(--pv-row-pad-x)`,
          );
        }
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  /**
   * The other half of the grammar: the RHYTHM belongs to the page. Without this
   * the spacing is the sum of the children's own margins, and a field followed
   * by a card produced exactly zero — the missing gap under the templates
   * folder that started this round.
   */
  it("the settings surface carries the rhythm and cancels its children's margins", () => {
    expect(mobileCss().has(".m-settings"), ".m-settings must exist — it is the settings rhythm").toBe(true);
    expect(declOf(".m-settings", "flex-direction"), ".m-settings must be a flex column").toBe("column");
    expect(declOf(".m-settings", "gap") ?? declOf(".m-settings", "row-gap"), ".m-settings must carry the gap itself").toMatch(/^var\(--space-/);

    expect(mobileCss().has(".m-settings > *"), ".m-settings > * must cancel child margins").toBe(true);
    expect(isZero(blockMargin(".m-settings > *", "top"))).toBe(true);
    expect(isZero(blockMargin(".m-settings > *", "bottom"))).toBe(true);
  });

  /**
   * A sheet is the other container that stacks arbitrary blocks, and it had no
   * rhythm at all: `.m-hint` carries only a BOTTOM margin, so an explanation
   * under an input sat flush against it — the hailing sheet, in the same
   * feedback round that found the page version (point 7).
   */
  it("the sheet carries a rhythm too, without squeezing what scrolls in it", () => {
    expect(mobileCss().has(".m-sheet"), ".m-sheet must exist").toBe(true);
    expect(declOf(".m-sheet", "flex-direction"), ".m-sheet must be a flex column").toBe("column");
    expect(declOf(".m-sheet", "gap") ?? declOf(".m-sheet", "row-gap"), ".m-sheet must carry the gap itself").toMatch(/^var\(--space-/);

    expect(mobileCss().has(".m-sheet > *"), ".m-sheet > * must cancel child margins").toBe(true);
    expect(isZero(blockMargin(".m-sheet > *", "top"))).toBe(true);
    expect(isZero(blockMargin(".m-sheet > *", "bottom"))).toBe(true);
    // A scrolling flex column shrinks its children unless told not to; without
    // this a long sheet would be squeezed instead of scrolled.
    const shrink = declOf(".m-sheet > *", "flex-shrink") ?? declOf(".m-sheet > *", "flex")?.split(/\s+/)[1];
    expect(shrink, ".m-sheet children must keep their intrinsic height").toBe("0");
  });
});

describe("an indent needs siblings", () => {
  const files = [...walk(SRC)].filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f));

  /**
   * `Row indent` says "this belongs to the row above". It can only say that
   * where the eye has something to compare against — a LIST of children under
   * a parent, repeated on the surface. Where a single pair of rows carries the
   * only indent on a screen, it does not read as belonging; it reads as a
   * mistake, and that is exactly what the maintainer reported for the two
   * backup rows in the vault detail (round 3, finding 2). Those two are gone;
   * every remaining indent sits inside a `.map(` — tag children, an account's
   * services, its calendars, its task lists — and each of those appears many
   * times over.
   *
   * So the rule is not "no indents", it is "no LONE indent": an indented row
   * must be produced by a list. Dependency that is not a list has other means
   * — the two backup rows already exist only while their switch is on.
   */
  /** Whether an element is drawn by the callback of a `.map(…)` (an argument of it, at any depth). */
  function insideAMap(node: ts.Node): boolean {
    for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map" && n.arguments.some((a) => a.pos <= node.pos && node.end <= a.end)) return true;
    }
    return false;
  }

  it("no indented row stands alone on its surface", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (!readFileSync(file, "utf8").includes("indent")) continue;
      for (const row of M(rel, true).elementsWith({ indent: true })) {
        if (!insideAMap(row.node)) {
          offenders.push(
            `${rel}:${row.line}: a lone indent — it has no sibling to be read against. ` +
              "Show the dependency by rendering the rows only while their switch is on.",
          );
        }
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

describe("sheets are navigation state", () => {
  it("the back handler asks the sheet stack first", () => {
    // The handler registered for the system back button — inline or as a
    // local function of the shell, whatever it is called.
    const app = M("App.tsx");
    const handlers = app.callsOf("addListener").filter((c) => c.argsMatch("backButton")).flatMap((c) => {
      const h = c.args[1];
      if (!h) return [];
      if (ts.isIdentifier(h)) return app.declarations().filter((d) => d.name === h.text).map((d) => d.init);
      return [new Facts([{ rel: c.rel, file: c.file, node: h }])];
    });
    expect(handlers.length, "the back button must have a handler").toBeGreaterThan(0);
    for (const back of handlers) {
      const closeAt = back.callsOf("closeTopSheet").map((c) => c.node.pos);
      const stepAt = back.callsOf("backStep").map((c) => c.node.pos);
      expect(closeAt.length, "the back handler must consult the sheet stack").toBeGreaterThan(0);
      expect(Math.min(...closeAt), "the sheet stack must be asked before a screen is popped").toBeLessThan(Math.min(...stepAt));
    }
  });

  it("every dismissable sheet registers through the grip", () => {
    expect(M("components/SheetGrip.tsx").calls("registerSheet")).toBe(true);
  });
});

/**
 * The adaptive shell (S13). A tablet used to render a blown-up phone; the
 * window class is the layer that ends that. These rules keep it a layer rather
 * than a set of ad-hoc media queries scattered through the stylesheet.
 */
describe("the shell adapts by window class", () => {
  it("no surface invents its own breakpoint", () => {
    const offenders: string[] = [];
    const queries = new Set(mobileCss().rules.flatMap((r) => r.at).filter((a) => a.startsWith("@media")));
    for (const query of queries) {
      for (const m of query.matchAll(/\((?:min|max)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/g)) {
        const px = Number(m[1]);
        // Anything in the region the window classes govern belongs to them.
        if (px >= 400 && px <= 1200) offenders.push(`media query at ${px}px — use [data-window]`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the rail and the split are keyed on the published class", () => {
    // Selectors, with the attribute value's quotes as optional as CSS has them.
    const selectors = mobileCss().rules.flatMap((r) => r.selectors).map((sel) => sel.replace(/["']/g, ""));
    expect(selectors.some((sel) => sel.includes("[data-window=medium]"))).toBe(true);
    expect(selectors.some((sel) => sel.includes("[data-window=expanded]"))).toBe(true);
    expect(selectors.some((sel) => /\.m-tabbar--rail(?![\w-])/.test(sel))).toBe(true);
  });
});

/**
 * The retreating bar cannot move the page (rework N1.1).
 *
 * The shake at the bottom of long pages was a closed loop, not a rendering
 * quirk: the bar was a flex sibling of the scrolling surface inside a 100dvh
 * shell, `is-away` took ~21px off its height, that grew the scroll container,
 * the browser corrected `scrollTop` by the same ~21px at the very bottom, and
 * the resulting scroll event — larger than the 6px dead zone — flipped the
 * state straight back.
 *
 * The invariant these rules hold is the one that ends it: an `is-away` change
 * must not be able to alter the scroll height. It is checked structurally
 * rather than by measuring one viewport — as long as EVERY `is-away` effect
 * lands inside an out-of-flow bar, no viewport can reproduce the loop.
 */
describe("the retreating bar cannot move the page", () => {
  /** Rules (as parsed, any media query) with a selector that mentions the retreat state. */
  const awayRules = mobileCss().rules
    .filter((r) => r.selectors.some((sel) => /\.is-away(?![\w-])/.test(sel)))
    .map((r) => ({ selectors: r.selectors, decls: r.decls }));
  const declOf = (selector: string, prop: string) => mobileCss().decl(selector, prop, null);

  it("the phone bar is out of the flow", () => {
    expect(mobileCss().has(".m-tabbar:not(.m-tabbar--rail)"), "the phone bar rule not found").toBe(true);
    expect(declOf(".m-tabbar:not(.m-tabbar--rail)", "position"), "the bar must float, or its height reaches the scroll container").toBe("fixed");
  });

  it("every retreat effect stays inside that bar", () => {
    expect(awayRules.length, "no .is-away rules found — did the state get renamed?").toBeGreaterThan(0);
    const escapes = awayRules
      .flatMap((r) => r.selectors)
      .filter((sel) => ![".m-tabbar", ".m-note-chrome", ".m-note-pencil"].some((prefix) => sel.startsWith(prefix)));
    expect(
      escapes,
      `these retreat rules reach outside the floating bar and can move the page:\n${escapes.join("\n")}`,
    ).toEqual([]);
  });

  it("the scrolling surface reserves a constant strip", () => {
    expect(mobileCss().has(".m-page"), ".m-page rule not found").toBe(true);
    // The reservation is a token, not a value derived from the bar's current
    // height: a reservation that followed the shrinking would BE the shake.
    const reserve = mobileCss().rulesFor(".m-page").flatMap((r) => r.decls).filter(([p]) => /^padding(-bottom|-block(-end)?)?$/.test(p));
    expect(reserve.some(([, v]) => v.includes("var(--m-bar-space)"))).toBe(true);
    const touchesPage = awayRules.some((r) => r.selectors.some((sel) => sel.includes("m-page")));
    expect(touchesPage, "no retreat rule may resize the scrolling surface").toBe(false);
  });

  it("the dead zone is wider than the shift the retreat used to cause", () => {
    const zone = M("services/chromeScroll.ts", true).constant("CHROME_SCROLL_DEAD_ZONE");
    expect(typeof zone, "dead zone constant not found").toBe("number");
    // ~21px was the measured collapse (6px padding + the label's 1.4em). The
    // structural fix already removes the loop; this is the second lock, so a
    // later change that puts a resizing element back into the flow cannot
    // restart the oscillation from a single correction.
    expect(zone as number).toBeGreaterThanOrEqual(21);
  });

  it("the retreat animates monotonically", () => {
    // An overshoot carries a shrinking bar past its target and back, which
    // reads as a wobble rather than as momentum (§ 3.8).
    // Both carry the retreat: the bar's padding and the label's height.
    for (const name of [".m-tabbar", ".m-tab-label"]) {
      expect(mobileCss().has(name), `${name} rule not found`).toBe(true);
      const timing = mobileCss().rulesFor(name, null).flatMap((r) => r.decls).filter(([p]) => p === "transition" || p === "transition-timing-function");
      expect(timing.filter(([, v]) => v.includes("--ease-spatial")), `${name}: the retreat must not use the overshooting spring`).toEqual([]);
    }
  });
});

/**
 * Pull-to-refresh hangs BELOW the bar (finding 2026-08-21, § 3b).
 *
 * The indicator is an ordinary flow element that grows from zero, so wherever
 * it is rendered is where it pushes. As the page's FIRST child it pushed the
 * sticky app bar down and drew itself in the strip the bar reserves for the
 * status area — on an edge-to-edge Android that strip is the camera, which is
 * exactly what the maintainer photographed: a spinner behind the lens and a
 * bar shoved 48 px down the screen.
 *
 * Under the bar it pushes only the content, which is what a refresh gesture
 * means. Three surfaces already did it that way (navigator, mail, calendar);
 * seven did not, and nothing said which was right.
 */
/**
 * Nothing makes the page wider than the window (finding 2026-08-21).
 *
 * On a 10" tablet the maintainer could scroll every screen sideways. The cause
 * was a flex default, not a stray width: an item's automatic minimum size is
 * its content, so once the rail, the navigator and the context column had taken
 * their share, the work surface simply refused to shrink and the document grew
 * past the viewport — bar and all.
 *
 * Two rules end it, and they are checked here because both are invisible until
 * a wide window exists: the surface may go below its content, and the shell
 * refuses the horizontal axis outright.
 */
describe("the page never outgrows the window", () => {
  // Both levels, because the fix at one of them is invisible at the other: the
  // shell hands a width DOWN, so a page that may shrink inside a shell that may
  // not still renders at the content width. The screenshot matrix found this
  // the hard way — the page rule alone measured green and the tablet still
  // scrolled.
  for (const [selector, why] of [
    [".m-screen", "beside the rail the shell is a flex item; without this it takes its content width"],
    [".m-page", "without min-width the surface keeps its content width"],
  ] as const) {
    it(`${selector} may shrink below its content`, () => {
      expect(mobileCss().has(selector), `${selector} rule not found`).toBe(true);
      expect(mobileCss().decl(selector, "min-width", null), why).toMatch(/^0(px)?$/);
    });
  }

  it("the shell refuses to scroll sideways at all", () => {
    expect(mobileCss().has("#root"), "#root rule not found").toBe(true);
    // `clip`, not `hidden`: hidden would still be a scroll container.
    const x = mobileCss().decl("#root", "overflow-x", null) ?? mobileCss().decl("#root", "overflow", null)?.split(/\s+/)[0];
    expect(x).toBe("clip");
  });
});

describe("the refresh indicator hangs below the bar", () => {
  const screens = [...walk(SRC)].filter((f) => /\.tsx$/.test(f));
  const rel = (f: string) => relative(SRC, f).replace(/\\/g, "/");
  const callers = screens
    .filter((f) => !/usePullToRefresh\.tsx$/.test(f) && readFileSync(f, "utf8").includes("usePullToRefresh"))
    .map(rel)
    .filter((r) => M(r, true).calls("usePullToRefresh"));
  /** Where a surface draws what the hook handed it: `{indicator}` as a child, whatever the local is called. */
  const drawnIndicators = (r: string) => {
    const surface = M(r, true);
    return surface.bindings("usePullToRefresh").flatMap((name) =>
      surface.usesOf(name).filter((u) => ts.isJsxExpression(u.node.parent) && (ts.isJsxElement(u.node.parent.parent) || ts.isJsxFragment(u.node.parent.parent))),
    );
  };

  it("every caller renders what the hook hands it", () => {
    expect(callers.length, "no caller found - did the hook get renamed?").toBeGreaterThan(5);
    const silent = callers.filter((r) => drawnIndicators(r).length === 0);
    expect(silent, `these wire the gesture but never draw it: ${silent.join(", ")}`).toEqual([]);
  });

  it("no page makes it its first child", () => {
    // The page opens, and the very next thing is the indicator - that and only
    // that is the shape which puts it above the bar. Anything in between (the
    // bar itself, or a body fragment that starts with it) is fine.
    const offenders: string[] = [];
    for (const r of callers) {
      for (const use of drawnIndicators(r)) {
        const holder = use.node.parent.parent;
        if (!ts.isJsxElement(holder)) continue;
        const className = holder.openingElement.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText(use.file) === "className");
        if (!className || !/\bm-page\b/.test(className.getText(use.file))) continue;
        const first = holder.children.find((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
        if (first === use.node.parent) offenders.push(`${r}:${use.line}: the indicator precedes the app bar`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

/**
 * The context surface is ONE implementation (S14). It arrives over the work on
 * a phone and stands beside it on a wide window — the same six sections either
 * way. A second component for the docked case would drift within a release.
 */
describe("the context surface has one implementation", () => {
  /** The default a component gives a prop in its parameter list (`{ docked = false }`), as written. */
  function propDefault(f: Facts, prop: string): string | undefined {
    for (const root of f.roots) {
      let found: string | undefined;
      const visit = (n: ts.Node) => {
        if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === prop && !n.propertyName && n.initializer && ts.isObjectBindingPattern(n.parent) && ts.isParameter(n.parent.parent)) found = n.initializer.getText(root.file);
        ts.forEachChild(n, visit);
      };
      visit(root.node);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  it("docks rather than being rebuilt", () => {
    const sheet = M("components/NoteContextSheet.tsx");
    expect(propDefault(sheet, "docked")).toBe("false");
    // Docked means: no backdrop, no grip, no dismiss.
    const onDocked = sheet.conditionals().filter((c) => c.test.text === "docked");
    expect(onDocked.some((c) => c.then.saysExactly("m-col m-col--context") && !!c.else?.saysExactly("m-sheet-backdrop"))).toBe(true);
    expect(sheet.conditionals().some((c) => c.test.text === "!docked" && c.then.renders("SheetGrip"))).toBe(true);
  });

  it("the third column reuses that component", () => {
    const screen = M("screens/NoteScreen.tsx");
    // Whatever order its props stand in: the third column IS this component and IS docked.
    expect(screen.renders("NoteContextSheet", { docked: true })).toBe(true);
    expect(screen.mentions(/(^|\s)m-worksplit(\s|$)/)).toBe(true);
  });

  it("docking takes a wide window AND a decision", () => {
    // Two conditions, because either alone produced a defect: the class alone
    // gave an 840 px tablet three squeezed columns, and a preference alone
    // would put a column into a phone (finding 2026-08-21).
    const screen = M("screens/NoteScreen.tsx");
    expect(screen.uses("getCanDock"), "the width side of the gate is gone").toBe(true);
    expect(screen.uses("contextPanelDocked"), "the remembered choice is gone").toBe(true);
    // What the layout is docked by: a local that is the conjunction of the
    // window class and the remembered choice (followed through whatever locals
    // carry them), and that decides the layout — a test the screen branches on.
    const needsBoth = screen.declarations().filter((d) => {
      const b = d.init.roots[0].node;
      if (!ts.isBinaryExpression(b) || b.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return false;
      return (screen.dependsOn(b.left, "getCanDock") && screen.dependsOn(b.right, "contextPanelDocked")) || (screen.dependsOn(b.right, "getCanDock") && screen.dependsOn(b.left, "contextPanelDocked"));
    });
    const decides = needsBoth.filter((d) => screen.conditionals().some((c) => c.test.uses(d.name)));
    expect(decides.length, "docking must need both").toBeGreaterThan(0);
    // ONE button: it docks where a column fits and opens the sheet where it
    // does not - never a second control that exists on one size only.
    const sheetState = screen.gatesOf("NoteContextSheet").map((g) => g.setter);
    expect(
      screen.conditionals().some((c) =>
        c.test.roots.some((r) => screen.dependsOn(r.node, "getCanDock")) &&
        c.then.uses("contextPanelDocked") &&
        !!c.else && sheetState.some((setter) => c.else!.calls(setter)),
      ),
    ).toBe(true);
  });
});

/**
 * The navigator column folds away (2026-08-23).
 *
 * The desktop has been able to collapse its left sidebar since it had one; the
 * tablet's navigator was a fixed 280-380 px with no way out, which is right
 * while you are picking a note and wrong while you are writing one.
 *
 * Two things are worth holding structurally. The switch lives in the RAIL and
 * nowhere else — an app bar is per-route, so a route can forget it, and then
 * the fold exists on some surfaces and not others. And the shell answers "is
 * there a second column" exactly once: the rail is handed the callback or it
 * is not, rather than re-deriving the window class and eventually disagreeing
 * with the layout it sits next to (the mistake `isRailClass` was written to
 * end).
 */
describe("the tablet navigator can be folded away", () => {
  it("the shell offers the switch on the same condition as it renders the column", () => {
    // The one claim a behaviour test cannot make: `adaptiveSplit.test.tsx`
    // drives the hook directly and never sees App.tsx, so it cannot notice a
    // shell that hands the rail a switch for a column it is not rendering.
    // What the derivation itself DOES is asserted there, not here — a second
    // copy of it in source text would break on every rewording and prove
    // nothing the run does not already prove.
    const app = M("App.tsx");
    // The shell's answer to "is there a second column", whatever it is called locally.
    const possible = app.bindings("useAdaptiveSplit", "splitPossible");
    expect(possible.length, "the shell reads the split from useAdaptiveSplit").toBeGreaterThan(0);
    const handed = app.elementsWith({ onToggleNav: true }).map((e) => (e.attr("onToggleNav")!.initializer as ts.JsxExpression).expression!);
    expect(handed.length).toBeGreaterThan(0);
    for (const value of handed) {
      expect(
        ts.isConditionalExpression(value) && possible.includes(value.condition.getText()) && value.whenFalse.getText() === "undefined",
        "the rail must be handed the switch only when a column exists",
      ).toBe(true);
    }
  });

  it("the switch is in the rail, and only there", () => {
    const nav = M("components/NavBar.tsx");
    const toggles = nav.elementsWith({ "data-testid": "rail-nav-toggle" });
    expect(toggles.length).toBeGreaterThan(0);
    // A tool, not a destination: no `m-tab`, so no label to clip at 76px.
    expect(toggles.every((e) => e.has("className", "m-railtool"))).toBe(true);
    // Its accessible name is the desktop's own wording — one phrase per act.
    expect(toggles.some((e) => e.inside().translates("titlebar.toggleLeftSidebar"))).toBe(true);

    // Nowhere else. An app bar carrying the same switch is per-route, and the
    // route that forgets it is the defect this rule exists to prevent.
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (!/\.tsx?$/.test(file) || /\.test\./.test(file)) continue;
      // The definition, the shell that holds the state, and the rail that
      // offers it. Anything else reading this flag is a second switch.
      if (
        file.endsWith(join("services", "mobileSettings.ts")) ||
        file.endsWith(join("hooks", "useAdaptiveSplit.ts")) ||
        file.endsWith(join("components", "NavBar.tsx"))
      ) continue;
      if (readFileSync(file, "utf8").includes("navSidebarCollapsed") && M(relative(SRC, file).replace(/\\/g, "/"), true).uses("navSidebarCollapsed")) offenders.push(file);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

/**
 * Every row-shaped view marks its rows (S20). The entry menu hangs on ONE
 * delegated hold listener that finds its target through `data-row-path`; a view
 * whose rows carry no marker simply has no menu, and nothing else would notice.
 * That is exactly how a database ends up offering its actions in four views out
 * of six.
 */
describe("every view of a database offers its entry actions", () => {
  const screen = () => M("screens/base/BaseScreen.tsx");
  /** The state that opens the entry sheet, by whatever local names it has. */
  const rowMenu = () => screen().gatesOf("RowActionSheet");
  /** The row selection the screen holds, by its local name. */
  const selection = () => screen().bindings("useRowSelection");

  it("marks the rows of every row-shaped view", () => {
    const marks = screen().elementsWith({ "data-row-path": true });
    // table, list, cards, board card, timeline (dated + undated), the calendar
    // day sheet — the board also reads the marker for its drag.
    expect(marks.length).toBeGreaterThanOrEqual(7);
  });

  it("finds the target through the marker, not through a per-view handler", () => {
    // ONE delegated listener looks the row up by its marker…
    const lookups = screen().callsOf("closest").filter((c) => c.argsMatch("[data-row-path]"));
    expect(lookups.length).toBeGreaterThan(0);
    // …and the function that does it opens the entry sheet.
    const setters = rowMenu().map((g) => g.setter);
    expect(setters.length, "the entry sheet is opened by a state of the screen").toBeGreaterThan(0);
    const holders = screen().functionsWhere((f) => f.calls("closest", "[data-row-path]") && setters.some((s) => f.calls(s)));
    expect(holders.length).toBeGreaterThan(0);
  });

  /**
   * Plan Mehrfachauswahl (2026-08-19). On a phone the tap is taken twice over:
   * it opens the note in the title column and the cell editor everywhere else.
   * So a selection has to TAKE the tap while it exists — otherwise picking a
   * second row opens a note and drops the person out of what they were
   * building. Read from the syntax tree, because these handlers live in a
   * screen that pulls in Capacitor, the dialog host and the sync service.
   */
  it("a tap belongs to the selection while one exists", () => {
    const t = screen();
    const [sel] = selection();
    expect(sel, "the screen holds a row selection").toBeTruthy();
    const whileSelecting = t.conditionals().filter((c) => c.test.text === `${sel}.active` && c.then.calls(`${sel}.toggle`) && !!c.else);
    // The rule itself: one helper, not a condition copied into every view —
    // a local function that toggles while selecting and opens the note otherwise…
    const helpers = t.declarations().filter((d) => whileSelecting.some((c) => c.else!.calls("onOpenNote") && d.init.roots[0].node.pos <= c.at.node.pos && c.at.node.end <= d.init.roots[0].node.end));
    expect(helpers.length, "one helper decides between selecting and opening").toBeGreaterThan(0);
    // …and every row-shaped view routes through it rather than calling onOpenNote.
    expect(Math.max(...helpers.map((h) => t.callCount(h.name)))).toBeGreaterThanOrEqual(3);
    // A cell tap must not open the editor mid-selection either: the other
    // branch opens the cell's editor sheet, not the note.
    const cellEditor = t.declarations().filter((d) => d.init.roots[0].node.kind === ts.SyntaxKind.ArrowFunction && t.gatesOf(/./).some((g) => d.init.calls(g.setter)) && !d.init.calls("onOpenNote"));
    expect(whileSelecting.some((c) => cellEditor.some((d) => c.else!.calls(d.name)) && !c.else!.calls("onOpenNote"))).toBe(true);
  });

  it("select-several is a NAMED entry in the sheet, not just a gesture", () => {
    // The rule from 2026-08-13: a gesture nobody can see is not a feature. And
    // it is FIRST, because it changes what the list does, not what the row does.
    // The entry sheet: the one that offers opening the entry.
    const entrySheets = screen().elementsOf("RowActionSheet").map((e) => e.inside()).filter((f) => f.translates("database.entryOpen"));
    expect(entrySheets.length).toBeGreaterThan(0);
    for (const sheet of entrySheets) {
      const selectAt = sheet.translations().filter((c) => c.argsMatch("mobile.selectMany")).map((c) => c.node.pos);
      const openAt = sheet.translations().filter((c) => c.argsMatch("database.entryOpen")).map((c) => c.node.pos);
      expect(selectAt.length).toBeGreaterThan(0);
      expect(Math.min(...selectAt)).toBeLessThan(Math.min(...openAt));
    }
  });

  it("the board keeps its own hold — the selection does not steal the drag", () => {
    const t = screen();
    // The board and the pinboard arm a DRAG on hold; the delegated listener is
    // scoped to the row container so the two gestures never compete (S20):
    // it hangs on an element the screen holds a ref to, never on the document.
    const holds = t.callsOf("addEventListener").filter((c) => c.argsMatch("pointerdown"));
    const receivers = holds.map((c) => (c.node.expression as ts.PropertyAccessExpression).expression.getText(c.file));
    expect(receivers.length).toBeGreaterThan(0);
    expect(receivers.filter((r) => /^(window|document)\b/.test(r))).toEqual([]);
    const refs = t.bindings("useRef");
    expect(refs.some((r) => t.elementsWith({ ref: r, className: /(^|\s)m-baserows(\s|$)/ }).length > 0), "the row container carries the listener's ref").toBe(true);
    // The board's own hold still ends in the same sheet, not in a selection:
    // the sheet's state is set with the dragged entry's path and title.
    const setters = rowMenu().map((g) => g.setter);
    const opened = t.callsOf(/./).filter((c) => setters.some((s) => c.callee === s) && c.args[0] && ts.isObjectLiteralExpression(c.args[0]));
    expect(opened.some((c) => /\bpath: \w+\.path\b/.test(c.text) && /\btitle: \w+\.title\b/.test(c.text))).toBe(true);
  });

  it("the peek reads the position from the loaded rows", () => {
    // A second query would be a second truth: the sheet must show the position
    // in the view the user is looking at — the rows the view already holds.
    const peeks = screen().callsOf("buildEntryPeek");
    expect(peeks.length).toBeGreaterThan(0);
    for (const p of peeks) expect(ts.isIdentifier(p.args[0]), `${p.rel}:${p.line} reads its rows from somewhere else`).toBe(true);
  });
});

/**
 * A relation touches TWO files (S21): the owning base gets the target and the
 * cardinality, the target base gets the computed column pointing back. Which
 * file is written, in which order, and the self-relation case where both are
 * the same file — that decision is shared. A second implementation here would
 * produce a `.base` the desktop reads differently, and Obsidian a third way.
 */
describe("relations are written once, for both shells", () => {
  it("goes through the shared orchestration", () => {
    const ops = M("services/baseOps.ts");
    expect(ops.calls("applyRelationWrite")).toBe(true);
    // The two config mutations belong to that orchestration, not to us.
    expect(ops.uses("addReverseColumnToConfig") || ops.uses("removeReverseColumnFromConfig")).toBe(false);
  });

  it("derives the reverse intent rather than deciding it locally", () => {
    const sheet = M("screens/base/PropertyEditSheet.tsx");
    expect(sheet.calls("reverseIntentFor")).toBe(true);
    expect(sheet.calls("reverseColumnState")).toBe(true);
  });
});

/**
 * The view types are the shared catalog (S22). The phone carried its own list
 * of seven, which is exactly how `graph` ended up being a type it could RENDER
 * but never CHOOSE — the renderer knew it, the picker did not. A hand-kept
 * second list drifts the moment a type is added.
 */
describe("a database offers the view types it can render", () => {
  const sheet = () => M("screens/base/BaseConfigSheet.tsx");

  it("takes the types and their labels from the catalog", () => {
    // Through the shared filter of the .base switch (Sammelplan § 3.169 Nr. 3).
    expect(sheet().calls("offeredViewTypes")).toBe(true);
    // A type's label is the catalog's label key for it.
    expect(sheet().callsOf("baseViewTypeMeta").some((c) => ts.isPropertyAccessExpression(c.node.parent) && c.node.parent.name.text === "labelKey")).toBe(true);
  });

  it("nests through the shared tree rather than its own", () => {
    // The cycle guard and the "parent outside the result set" rule are the kind
    // of detail two implementations get subtly different.
    expect(M("screens/base/BaseScreen.tsx").calls("buildSubItemsTree")).toBe(true);
    expect(sheet().calls("enableSubItemsConfig")).toBe(true);
  });
});

/**
 * An embedded database shows ITS rows for THIS note (S23) — the project note
 * listing its tasks. Which rows those are is the shared embedScope: automatic
 * when the two bases are related, plus any explicit "this note" filter. It
 * decides what a reader sees, so it is one reading for both shells.
 */
describe("an embedded database scopes to its host note", () => {
  it("uses the shared scope rather than a local guess", () => {
    const ops = M("services/baseOps.ts");
    expect(ops.calls("detectEmbedScopeRelations")).toBe(true);
    expect(ops.calls("computeContextScope")).toBe(true);
    expect(ops.calls("getContextFilters")).toBe(true);
  });

  it("offers the note-side answer where the sidebar is", () => {
    // "Which database does this note belong to?" is a context section, not a
    // new surface — the sheet IS the desktop's right sidebar.
    expect(M("components/NoteContextSheet.tsx").property("value", "databases")).toBe(true);
    const section = M("components/NoteDatabasesSection.tsx");
    expect(section.calls("buildNoteDatabaseContext")).toBe(true);
    // Same deps as the cascade deletion: both must agree on "belongs to".
    expect(section.calls("buildMobilePlanDeps")).toBe(true);
  });
});

/**
 * What opening an appointment means lives in one place since N1.3, so the
 * guarantees below read it there rather than in the calendar screen.
 */
const editor = () => M("components/useEventEditor.tsx");

/**
 * Writing a calendar event goes through the shared rules (S24). The provider
 * calls are the easy part; the three rules around them are not — a move is a
 * create plus a delete, a remote that moved first means re-pull rather than an
 * error, and a written event has to show before the next pull. Guessing at
 * those a second time produces duplicates and lost edits on a real calendar.
 */
describe("the calendar can be written into", () => {
  const svc = () => M("services/pim/pimService.ts");

  it("uses the shared write rules", () => {
    expect(svc().calls("createCalendarEvent")).toBe(true);
    // Updating and deleting go through the shared blocker rule since K3 (plan
    // Befunde 2026-10-06), which calls `updateCalendarEvent` and
    // `deleteCalendarEvent` itself and passes the change on to the blockers —
    // one layer further up, the same rules underneath.
    expect(svc().calls("updateEventWithBlockers")).toBe(true);
    expect(svc().calls("deleteEventWithBlockers")).toBe(true);
    expect(svc().calls("updateCalendarEvent") || svc().calls("deleteCalendarEvent")).toBe(false);
  });

  it("does not call the provider targets directly for events", () => {
    // A direct provider call (`target.createEvent(…)`, whatever the target is
    // called here) would bypass every rule above.
    const direct = svc().callsOf(/\.(createEvent|updateEvent|deleteEvent)$/);
    expect(direct.map((c) => `${c.rel}:${c.line} ${c.callee}`)).toEqual([]);
  });

  it("offers creating from the grid and from the bar", () => {
    // The agenda has no grid to tap; without the action it stayed read-only.
    expect(M("screens/PimCalendarScreen.tsx").calls("openCreate")).toBe(true);
    // The form itself moved into the shared editor with N1.3, so that both the
    // calendar and Today open an appointment through the same one.
    expect(editor().renders("EventEditSheet")).toBe(true);
  });
});

/**
 * The event form is the shared one (S25). Its touched guards are the reason an
 * edit of the time does not reset who answered an invitation, and does not
 * overwrite a recurrence Plainva could only read half of. A phone form written
 * from scratch would clear somebody's RSVPs eventually.
 */
describe("editing an event keeps what it did not touch", () => {
  const sheet = () => M("components/EventEditSheet.tsx");

  it("builds on the shared form values", () => {
    expect(sheet().calls("eventFormFromEvent")).toBe(true);
    expect(sheet().calls("eventFormToDraft")).toBe(true);
    expect(sheet().calls("emptyEventForm")).toBe(true);
  });

  it("marks the repeat rule and the attendees as touched when they are used", () => {
    expect(sheet().property("repeatTouched", "true")).toBe(true);
    expect(sheet().property("attendeesTouched", "true")).toBe(true);
  });

  it("asks which occurrences before touching a series", () => {
    expect(editor().uses("seriesMaster")).toBe(true);
    expect(editor().calls("pimSeriesMaster")).toBe(true);
    expect(editor().translates("pim.seriesThis")).toBe(true);
  });
});

/**
 * The first day of the week is ONE setting (S26). A second key would mean a
 * vault whose week starts on Sunday on the desktop and on Monday on the phone
 * — for the same person, in the same calendar.
 */
describe("the week starts on the same day everywhere", () => {
  it("reads the shared setting rather than assuming Monday", () => {
    // Since the date jump (plan Kalender 2026-09-10, P1) the setting and its
    // change event live in ONE hook, `useWeekStartDay`, so a surface cannot
    // read the value and forget the listener.
    expect(M("screens/PimCalendarScreen.tsx").calls("useWeekStartDay")).toBe(true);
    expect(M("screens/base/BaseScreen.tsx").calls("useWeekStartDay")).toBe(true);
    // The template engine had the same gap: `{{weekday:…}}` fell back to Monday.
    // The phone's pipeline is the shared one, which reads the setting for every
    // template — asked or not (Sammelplan § 3.97).
    expect(M("services/templateInteractive.ts").calls("runTemplateInteractive")).toBe(true);
    // …the shared context, which reads the stored setting for every template.
    const shared = U("lib/templateContext.ts");
    expect(shared.callsOf("weekStartDayOf").some((c) => c.inside().calls("getWeekStartSetting"))).toBe(true);
  });

  it("names the day a column stands for, and shows what lasts all of it", () => {
    /**
     * The grid answered "at what time" and left "on what date" to the period
     * label above it — readable for one day, not for three (device report
     * 2026-08-15, point 2). The desktop has carried a header row and an
     * all-day strip since it was built; only the phone was missing both, and
     * a whole-day appointment was therefore invisible in this view.
     *
     * Asserted as intent, not as markup: this surface needs a calendar
     * account, so the screenshot harness cannot reach it.
     */
    const screen = M("screens/PimCalendarScreen.tsx");
    const grids = screen.elementsWith({ "data-testid": "pim-timegrid" });
    expect(grids.length, "the time grid is gone").toBeGreaterThan(0);
    // The day column names its date: a weekday and a day-of-month format.
    const dated = screen.propertiesOf("weekday").some((p) => /^"short"$/.test(p.value.getText(p.file)) && ts.isObjectLiteralExpression(p.node.parent) && p.node.parent.properties.some((q) => q.name?.getText(p.file) === "day" && /"numeric"/.test(q.getText(p.file))));
    expect(dated, "a day column with no date on it").toBe(true);
    expect(screen.uses("allDay"), "no place for an all-day event").toBe(true);
    expect(screen.elementsWith({ "data-testid": "pim-allday-strip" }).length).toBeGreaterThan(0);
    // Pinned with the header and held to the desktop's five rows (wish
    // 2026-10-19): the shared plan, not a second rule.
    expect(screen.calls("planAllDayRows")).toBe(true);
    expect(screen.elementsWith({ "data-testid": "pim-timegrid-head" }).length).toBeGreaterThan(0);
  });

  it("offers the week and the month the desktop has", () => {
    const screen = M("screens/PimCalendarScreen.tsx");
    expect(screen.calls("buildWeekCells")).toBe(true);
    expect(screen.calls("buildMonthCells")).toBe(true);
    // A month steps by months; stepping by 30 days skips February: somewhere a
    // month is computed as the current month plus a step.
    const monthStep = screen.callsOf("getMonth").some((c) => ts.isBinaryExpression(c.node.parent) && c.node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken);
    expect(monthStep).toBe(true);
  });
});

/**
 * A meeting note is a normal note whose `plainva.pim` anchor points at an
 * event; stage 3 reconciles against exactly that anchor (S27). A phone-local
 * builder writing a slightly different one would silently break the link
 * between an event and its note on the very devices meant to share a vault.
 */
describe("a meeting note is created the same way everywhere", () => {
  it("resolves through the shared builder rather than writing its own note", () => {
    const svc = M("services/pim/pimService.ts");
    expect(svc.calls("resolveOrCreateMeetingNote")).toBe(true);
    // Not a hand-rolled name/anchor next to it: no `plainva: { pim: … }` written here.
    const anchors = svc.propertiesOf("plainva").filter((p) => ts.isObjectLiteralExpression(p.value) && p.value.properties.some((q) => q.name?.getText(p.file) === "pim"));
    expect(anchors.map((p) => `${p.rel}:${p.line}`)).toEqual([]);
  });

  it("offers the meeting note from the event menu", () => {
    expect(editor().translates("pim.meetingNote")).toBe(true);
    expect(editor().calls("openMeetingNoteFor")).toBe(true);
  });

  it("starts a new event in the configured calendar, not simply the first one", () => {
    expect(editor().calls("resolveDefaultCalendarKey")).toBe(true);
    // The old "whatever is first" pre-selection must be gone: no calendar key
    // taken as the first element of a list.
    const first = editor().propertiesOf("calendarKey").filter((p) => /\[0\](\.\w+)?$/.test(p.value.getText(p.file)));
    expect(first.map((p) => `${p.rel}:${p.line}`)).toEqual([]);
  });
});
/*
 * Questions of the mail, shell and vault rules below that need the syntax tree
 * itself (stability plan R18, S17). Each one finds what it looks for by what
 * it DOES — the state that draws a sheet, the function that builds a list —
 * never by the name a file happens to give it.
 */
/** Whether `inner` lies inside `outer` (same file). */
const liesIn = (inner: ts.Node, outer: ts.Node) => inner.pos >= outer.pos && inner.end <= outer.end;
/** The nearest ancestor that answers the test. */
function ancestorOf(node: ts.Node, test: (n: ts.Node) => boolean): ts.Node | undefined {
  for (let n = node.parent; n; n = n.parent) if (test(n)) return n;
  return undefined;
}
/** Whether a call is awaited (through parentheses). */
function awaited(call: { node: ts.Node }): boolean {
  let p = call.node.parent;
  while (p && ts.isParenthesizedExpression(p)) p = p.parent;
  return !!p && ts.isAwaitExpression(p);
}
/** The names a file binds to functions whose body calls `fn` — the local builder of a shared list, whatever it is called. */
function buildersCalling(f: Facts, fn: string): string[] {
  return f
    .declarations()
    .filter((d) => {
      const init = d.init.roots[0].node;
      return (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && d.init.calls(fn);
    })
    .map((d) => d.name);
}
/** The names a file binds to the result of a call of `fn` (`const x = fn(…)` or `const x = await fn(…)`). */
function resultsOf(f: Facts, fn: string): string[] {
  return f
    .declarations()
    .filter((d) => {
      let init = d.init.roots[0].node;
      if (ts.isAwaitExpression(init)) init = init.expression;
      return d.init.callsOf(fn).some((c) => c.node === init);
    })
    .map((d) => d.name);
}
/** The [value, setter] pairs of every `useState` in a file. */
function statePairs(f: Facts): Array<{ value: string; setter: string; init: Facts }> {
  return f
    .declarations()
    .filter((d) => d.init.callsOf("useState").some((c) => c.node === d.init.roots[0].node))
    .map((d) => ({ m: /^\[(\w+), (\w+)\]$/.exec(d.name), init: d.init }))
    .filter((p): p is { m: RegExpExecArray; init: Facts } => p.m !== null)
    .map((p) => ({ value: p.m[1], setter: p.m[2], init: p.init }));
}
/** The setters of the state that, once set, makes the file draw `tag`. */
function settersDrawing(f: Facts, tag: string): string[] {
  const conds = f.conditionals();
  return statePairs(f)
    .filter((p) => conds.some((c) => c.test.uses(p.value) && c.then.renders(tag)))
    .map((p) => p.setter);
}
/** The facts of the function a file declares under that name (declaration, method, or `const name = (…) =>`). */
function functionNamed(f: Facts, name: string): Facts {
  const hits = f.functionsWhere((fn) => {
    const n = fn.roots[0].node;
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && n.name.getText() === name) return true;
    const p = n.parent;
    return !!p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && p.name.getText() === name && p.initializer === n;
  });
  expect(hits.length, `${f.files[0]} declares ${name}`).toBeGreaterThan(0);
  return hits[0];
}
/** Whether a normalized expression negates the name (`!name`, not `!name.x`). */
const negates = (text: string, name: string) => new RegExp(`(^|[^\\w.])!${name}\\b(?![.(])`).test(text);
/** The loops of a file whose body writes (a call of a write, an update or the text-replace core): a hand-rolled loop over notes. */
function writingLoops(f: Facts): string[] {
  const writes = /^(update|write\w*|save\w*|replaceAllInText|renameTag\w*)$/;
  const out: string[] = [];
  for (const { rel, file, node: root } of f.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isForOfStatement(n) || ts.isForStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n)) {
        let hit = false;
        const look = (m: ts.Node) => {
          if (ts.isCallExpression(m)) {
            const callee = m.expression;
            const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
            if (writes.test(name)) hit = true;
          }
          ts.forEachChild(m, look);
        };
        look(n.statement);
        if (hit) out.push(`${rel}:${file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
  }
  return out;
}

/**
 * Answering a thread and passing a message on (S28). All three rules were
 * already shared and already tested — the phone simply never called them, so a
 * thread answered from the phone dropped everyone but the sender, a message
 * could not be passed on at all, and a message that needed a file with it
 * could not be written here. The gap was the surface, never the capability.
 */
describe("mail can answer everyone, pass on, and carry a file", () => {
  it("uses the shared recipient and quoting rules", () => {
    const screen = M("screens/MailMessageScreen.tsx");
    expect(screen.calls("replyAllRecipients")).toBe(true);
    expect(screen.calls("buildForwardBody")).toBe(true);
    // One draft builder for reply and reply-all: the quoting must not diverge.
    // Every reply the screen hands on is made by the same local builder, and
    // reply-all hands it the shared recipients.
    const replies = screen.callsOf("onReply").map((c) => c.args[0]).filter((a): a is ts.CallExpression => !!a && ts.isCallExpression(a));
    const builders = new Set(replies.map((a) => a.expression.getText()));
    expect(builders.size, "reply and reply-all go through one draft builder").toBe(1);
    expect(replies.length).toBeGreaterThanOrEqual(2);
    expect(replies.some((a) => a.arguments.some((x) => ts.isCallExpression(x) && x.expression.getText() === "replyAllRecipients"))).toBe(true);
  });

  it("actually sends the attachments instead of an empty array", () => {
    const screen = M("screens/MailComposeScreen.tsx");
    // What goes out is ONE list: the files of a forwarded original that have
    // arrived, then the files attached by hand — sending and filing a draft
    // both take it, so neither can leave one kind behind.
    const carried = resultsOf(screen, "useCarriedFiles");
    expect(carried.length, "the composer carries the files of a forward").toBe(1);
    const outgoing = screen
      .declarations()
      .filter((d) => {
        const init = d.init.roots[0].node;
        if (!ts.isArrayLiteralExpression(init) || init.elements.length !== 2) return false;
        const [first, second] = init.elements;
        return ts.isSpreadElement(first) && first.expression.getText() === `${carried[0]}.attachments` && ts.isSpreadElement(second) && /\.filter\(/.test(second.expression.getText());
      })
      .map((d) => d.name);
    expect(outgoing.length, "one list of the carried files, then the attached ones").toBe(1);
    const takes = (fn: string) => screen.callsOf(fn).some((c) => c.args.some((a) => ts.isIdentifier(a) && a.text === outgoing[0]));
    expect(takes("sendMail"), "sending takes the one list").toBe(true);
    expect(takes("appendDraft"), "filing a draft takes the one list").toBe(true);
    // The hard-coded empty array is what made the whole pipeline unreachable.
    expect(screen.callsOf("sendMail").some((c) => c.args.some((a) => ts.isArrayLiteralExpression(a) && a.elements.length === 0))).toBe(false);
  });

  it("forwards the files of the original by reference, and loads them by the shared rule", () => {
    // A forward carried the text and none of the files (finding 2026-10-09).
    // The message screen names the message; the composer fetches. The bytes
    // must not ride in the draft — it is its own nav path.
    expect(M("screens/MailMessageScreen.tsx").property("forward", /^forwardSource\(/)).toBe(true);
    const compose = M("screens/MailComposeScreen.tsx");
    expect(compose.callsOf("useCarriedFiles").some((c) => c.inside().property("source", /\.forward$/))).toBe(true);
    expect(M("screens/mail/mailNavRefs.ts").calls("readForwardSource", /\.forward$/)).toBe(true);
  });

  it("saves a received attachment by the rule the desktop reads too", () => {
    const message = M("screens/MailMessageScreen.tsx");
    // Into the folder the shared setting names.
    expect(message.calls("saveMailAttachment", undefined, /\.mailFolder$/)).toBe(true);
    // Not a second copy of where it goes and what it is called.
    expect(message.mentions("/Attachments")).toBe(false);
    expect(message.calls("safeFileStem")).toBe(false);
  });

  it("asks the shared guess for an attachment's type", () => {
    const screen = M("screens/MailComposeScreen.tsx");
    expect(screen.calls("guessAttachmentMime")).toBe(true);
    // Not a second extension table next to the shared one.
    expect(screen.mentions("application/pdf")).toBe(false);
  });
});

/**
 * Drafts and the two filters (S29). Same shape as S28: the shared core could
 * do all of it, the phone had no way in. A message begun on a phone and
 * finished at a desk needs a way out of the composer other than "send now" or
 * "lose it", and a mailbox with three hundred messages needs a way to see only
 * what is unread or starred.
 */
describe("mail can file a draft and narrow the list", () => {
  it("files the draft through the shared mailbox decision", () => {
    const screen = M("screens/MailComposeScreen.tsx");
    expect(screen.calls("appendDraft")).toBe(true);
    expect(screen.calls("resolveDraftsMailbox")).toBe(true);
    // Never a literal folder name: Graph localizes its drafts folder.
    expect(screen.saysExactly("Drafts")).toBe(false);
  });

  it("asks the server for flagged, and only filters unread locally", () => {
    const screen = M("screens/MailListScreen.tsx");
    expect(screen.calls("listFlaggedEnvelopes")).toBe(true);
    // The list view filters unread itself.
    expect(screen.property("unreadOnly")).toBe(true);
    // The flagged query names one mailbox — it has no cross-account answer, so
    // its switch is not offered in "All inboxes" (the state the remembered
    // merged view starts from).
    const unified = statePairs(screen).filter((p) => p.init.calls("rememberedUnified")).map((p) => p.value);
    expect(unified.length, "the merged view is a state of the screen").toBeGreaterThan(0);
    expect(screen.conditionals().some((c) => unified.some((u) => negates(c.test.text, u)) && c.then.elementsWith({ "data-testid": "mail-filter-flagged" }).length > 0)).toBe(true);
  });

  it("lets the empty state tell 'nothing unread' from 'nothing here'", () => {
    expect(M("screens/mail/mailListView.ts").uses("isEmptyByFilter")).toBe(true);
    const screen = M("screens/MailListScreen.tsx");
    expect(
      screen.conditionals().some((c) => c.test.uses("isEmptyByFilter") && c.then.translations().length > 0 && c.then.saysExactly("mail.noUnread") && c.then.saysExactly("mail.noAttachmentMatches")),
    ).toBe(true);
  });

  it("offers the sign-in where the missing password empties the list", () => {
    const screen = M("screens/MailListScreen.tsx");
    // The card has existed since P7 and the calendar renders it; mail printed
    // the raw `missing mail credentials` instead, so the one surface that could
    // offer the fix did not. A component that exists but is never rendered is
    // precisely what a source guard catches — a test against mocks would have
    // asserted its own mocks.
    // Named AND wired: asserting the name alone passes while the branch that
    // renders it is switched off — the first version of this guard did exactly
    // that and had to be caught by its own red check. So the card has to be
    // drawn in the branch of a state that is not "active" — and its action has
    // to reach the screen that holds the password field.
    expect(
      screen.conditionals().some((c) => /!== "active"$/.test(c.test.text) && c.then.renders("DeviceSignInCard", { onSignIn: "onOpenAccounts" })),
    ).toBe(true);
    // And the decision stays the shared rule rather than a match on the message:
    // wording changes, and an unreachable server must keep its own words.
    expect(screen.calls("accountRowState")).toBe(true);
    expect(screen.saysExactly("missing mail credentials")).toBe(false);
  });
});

/**
 * Whether an account can send (finding 2026-10-08). The decision is the shared
 * one the transport itself reads — a Microsoft mailbox sends through Graph and
 * carries no SMTP host, a mailbox connected for reading only cannot send at
 * all. The desktop asked the SMTP host instead and locked Microsoft out; the
 * phone asked nothing, so a message for a read-only mailbox was written, the
 * screen closed, and the refusal came seconds later with the text already gone.
 */
describe("the composer offers Send by the shared decision", () => {
  const screen = () => M("screens/MailComposeScreen.tsx");
  /** The name the composer gives the shared answer. */
  const canSend = () => {
    const names = resultsOf(screen(), "mailAccountCanSend");
    expect(names.length, "the composer asks mailAccountCanSend once").toBe(1);
    return names[0];
  };
  /** Whether a `disabled` value waits for the files of a forwarded original (`carried.loading`, however it is named). */
  const waitsForFiles = (value: string) => {
    const carried = resultsOf(screen(), "useCarriedFiles")[0];
    const aliases = screen()
      .declarations()
      .filter((d) => d.init.text === `${carried}.loading`)
      .map((d) => d.name);
    return [`${carried}.loading`, ...aliases].some((n) => new RegExp(`(^|[^\\w.])${n.replace(".", "\\.")}\\b`).test(value));
  };

  it("asks the shared decision, never the SMTP host itself", () => {
    canSend();
    // A second rule next to the shared one is how the desktop went wrong.
    expect(screen().uses("smtpHost")).toBe(false);
    const comparesMicrosoft = screen()
      .stringsWhere(/^microsoft$/)
      .some((s) => {
        const p = s.node.parent;
        return !!p && ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind);
      });
    expect(comparesMicrosoft).toBe(false);
  });

  it("closes both ways to send, and says what is missing", () => {
    // The bar's icon and the button under the body: one without the other
    // leaves a Send that can only fail. Both also wait while a file of a
    // forwarded original is on its way.
    const name = canSend();
    const closed = screen().elementsWith({ disabled: (v) => negates(v, name) && waitsForFiles(v) });
    expect(closed.map((e) => e.tag).sort()).toEqual(["Button", "IconButton"]);
    // The hint says why, in a branch of its own…
    const hints = screen().conditionals().filter((c) => negates(c.test.text, name) && c.then.elementsWith({ className: /\bm-hint\b/ }).some((e) => e.inside().translates("mail.noSmtpHint")));
    expect(hints.length).toBeGreaterThan(0);
    // …and only once the accounts are read: before that "cannot send" is not
    // known yet, and the hint would flash up on every opening. The branch also
    // waits for a flag of the screen that starts false and is set true once the
    // accounts are loaded — whatever it is called.
    const loadedFlags = screen()
      .declarations()
      .filter((d) => {
        const decl = d.at.node as ts.VariableDeclaration;
        if (!ts.isArrayBindingPattern(decl.name) || !/^useState(<[^>]*>)?\(false\)$/.test(d.init.text)) return false;
        const setter = decl.name.elements[1];
        return !!setter && ts.isBindingElement(setter) && ts.isIdentifier(setter.name) && screen().calls(setter.name.text, "true");
      })
      .map((d) => ((d.at.node as ts.VariableDeclaration).name as ts.ArrayBindingPattern).elements[0])
      .flatMap((e) => (ts.isBindingElement(e) && ts.isIdentifier(e.name) ? [e.name.text] : []));
    expect(hints.some((c) => loadedFlags.some((flag) => c.test.uses(flag))), "the hint waits until the accounts are loaded").toBe(true);
  });

  it("leaves saving a draft open — that needs no way to send", () => {
    // Open to a mailbox that cannot send; it waits for files on their way like
    // Send does, because a draft filed without them would have lost them.
    const name = canSend();
    const savers = buildersCalling(screen(), "appendDraft");
    expect(savers.length, "the composer has a step that files the draft").toBeGreaterThan(0);
    const button = screen()
      .elementsOf("Button")
      .filter((e) => e.has("variant", "ghost") && e.has("onClick", (v) => savers.some((s) => new RegExp(`\\b${s}\\(`).test(v))));
    expect(button.length).toBe(1);
    expect(button[0].has("disabled", (v) => waitsForFiles(v) && !negates(v, name))).toBe(true);
  });
});

/**
 * Leaving the composer asks, and by the shared measure (finding 2026-10-09).
 * The desktop composer asks the same question since then. Arming the guard is
 * the composer's half; who asks it is pinned in the block below this one.
 */
describe("the composer asks before a changed draft is left", () => {
  const screen = () => M("screens/MailComposeScreen.tsx");

  it("arms the leave guard, which every step that takes it off the screen asks", () => {
    expect(screen().calls("useLeaveGuard", "mail-compose")).toBe(true);
  });

  it("measures by the rule both shells share, not by an expression of its own", () => {
    // Two measures are how the shells came apart: the phone counted the
    // signature as typing while the desktop did not ask at all. What the guard
    // is armed with IS the shared measure — no expression of its own beside it.
    const guards = screen().callsOf("useLeaveGuard").filter((c) => c.argsMatch("mail-compose"));
    expect(guards.length).toBe(1);
    const measure = guards[0].args[1];
    expect(!!measure && ts.isCallExpression(measure) && measure.expression.getText() === "composeChanged").toBe(true);
  });
});

/**
 * Who asks the guard (finding 2026-10-09).
 *
 * Only the screen on top is rendered, so whatever is put over a screen takes
 * its state in that moment. The bar tap, the back arrow and Android back asked
 * first; every other step the shell can start over a surface with unsaved
 * input did not, and a message being written went without a word — with the
 * share inbox's "Choose vault" the vault after it, which is where this was
 * found. They go through `leaveThen` now. What it does is behaviour
 * (services/leaveQuestion.test.ts, services/besideNav.test.ts, and the built
 * app in e2e-prod/compose-leave.spec.ts); pinned here is that the shell's own
 * steps are WIRED to it, because the shell cannot be rendered in a unit test
 * and one forgotten prop is exactly how this hole came to be.
 */
describe("what the shell puts over a surface asks first", () => {
  const app = () => M("App.tsx", true);
  /** The handler the shell gives a prop of an element it renders, normalized. */
  const prop = (tag: string, name: string): string => {
    const els = app().elementsOf(tag);
    expect(els.length, `the shell renders <${tag}>`).toBeGreaterThan(0);
    const a = els.map((e) => e.attr(name)).find((x) => x?.initializer);
    expect(a, `${tag}.${name} is wired`).toBeTruthy();
    const init = a!.initializer!;
    const value = ts.isJsxExpression(init) && init.expression ? init.expression : init;
    return value.getText().replace(/\s+/g, " ");
  };
  /** Whether every call of `fn` happens inside the callback of a `wrapper` call, and how many there are. */
  const onlyInside = (f: Facts, fn: string, wrapper: string) => {
    const all = f.callsOf(fn);
    const wrapped = all.filter((c) => f.callsOf(wrapper).some((w) => w.node !== c.node && liesIn(c.node, w.node)));
    return { all: all.length, wrapped: wrapped.length };
  };
  /** A handler that asks first and does nothing before the question: `(…) => leaveThen(…)`. */
  const asksFirst = (v: string) => /^\([^)]*\) => leaveThen\(/.test(v) || /^\w+ => leaveThen\(/.test(v);

  it("the share inbox: choosing a vault, unlocking and the filed note", () => {
    // The inbox asks itself, and closes only once the step is taken: "cancel"
    // leaves the screen underneath and the sheet as they are.
    const inbox = M("components/ShareInbox.tsx");
    for (const step of ["onChooseVault", "onUnlock", "onImported"]) {
      // And no second way on beside the asking one: one call, inside the question.
      expect(onlyInside(inbox, step, "leaveThen"), step).toEqual({ all: 1, wrapped: 1 });
    }
    // The two buttons do nothing before the question — closing the sheet is part of the step.
    for (const step of ["onChooseVault", "onUnlock"]) {
      const buttons = inbox.elementsWith({ onClick: (v) => new RegExp(`\\b${step}\\(`).test(v) });
      expect(buttons.length, step).toBe(1);
      expect(buttons[0].has("onClick", asksFirst), step).toBe(true);
    }
  });

  it("the rail's settings and the areas sheet", () => {
    expect(asksFirst(prop("NavBar", "onOpenSettings"))).toBe(true);
    expect(prop("AreasSheet", "onArrange")).toMatch(/\bleaveThen\(/);
    expect(prop("AreasSheet", "onPick")).toMatch(/\bleaveThen\(/);
  });

  it("what arrives from outside the app: a launcher shortcut, a reminder, a widget row", () => {
    for (const name of ["onCapture", "onOpenCalendar", "onOpenNote", "onOpenToday"]) {
      expect(asksFirst(prop("PendingIntentRunner", name)), `${name} navigates over whatever is on top`).toBe(true);
    }
    // These two ask already, or open a sheet that covers nothing.
    // (Read from the attribute's normalized code: a call of the shared step, however the handler is wrapped.)
    expect(prop("PendingIntentRunner", "onNewTask")).toMatch(/\bnewInTab\("task", "tasks", /);
    const journal = prop("PendingIntentRunner", "onJournal");
    expect(journal).not.toMatch(/\bleaveThen\(/);
    const opensJournal = settersDrawing(app(), "JournalCaptureSheet");
    expect(opensJournal.some((s) => new RegExp(`\\b${s}\\(`).test(journal)), "it opens the journal sheet").toBe(true);
  });

  it("a new task or event from elsewhere: the request is parked only once the step is agreed to", () => {
    // "New task" and "New event" open their area and leave a request for the
    // screen that mounts there. Parked a line BEFORE the bar step asked, the
    // request outlived a "Cancel" and opened the capture sheet on the next
    // visit to the area (finding 2026-10-12). The shell parks nothing itself
    // any more: all four ways go through `newInTab`, which asks first.
    expect(app().calls("requestNew"), "the shell parks a request itself").toBe(false);
    expect(app().callCount("newInTab"), "the intent, the two catalog entries and the journal sheet").toBe(4);
    expect(app().property("event", /^\(\) => void newInTab\("event", "today", /)).toBe(true);
    expect(app().property("task", /^\(\) => void newInTab\("task", "tasks", /)).toBe(true);
    // The journal sheet keeps what was typed until the task capture has it:
    // it closes, and says so, only after the step was taken.
    const closesJournal = settersDrawing(app(), "JournalCaptureSheet");
    const sheet = app().elementsOf("JournalCaptureSheet");
    expect(sheet.length).toBe(1);
    const handed = sheet[0]
      .inside()
      .callsOf("then")
      .filter((c) => /^newInTab\("task", "tasks", .+\)\.then$/.test(c.callee));
    expect(handed.length, "the typed text is handed to the task capture").toBe(1);
    expect(
      handed[0].inside().conditionals().some((c) => closesJournal.some((s) => c.then.calls(s, "null"))),
      "the sheet closes only in the branch where the step went",
    ).toBe(true);

    const tap = M("services/tabTap.ts", true);
    const tapped = functionNamed(tap, "tabTapped");
    const fn = tapped.roots[0].node as ts.FunctionLikeDeclaration;
    const agreed = fn.parameters[2]?.name.getText();
    expect(agreed, "tabTapped takes the step's own part").toBeTruthy();
    const ask = tapped.callsOf("askBeforeLeaving")[0];
    const runs = tapped.callsOf(agreed!)[0];
    const moves = tapped.callsOf("tapTab")[0];
    expect(ask, "the leave question is gone").toBeTruthy();
    expect(runs, "what the step brings along is never run").toBeTruthy();
    expect(runs.node.pos, "what the step brings along runs before the question").toBeGreaterThan(ask.node.pos);
    expect(runs.node.pos).toBeLessThan(moves.node.pos);
    // `newInTab` parks its request as that part of the step.
    const inTab = functionNamed(tap, "newInTab");
    expect(inTab.callsOf("tabTapped").some((c) => !!c.args[2] && inTab.callsOf("requestNew").some((r) => liesIn(r.node, c.args[2])))).toBe(true);
  });

  it("a notice's button, a remark's notification and a file revealed from a sheet", () => {
    const links = M("hooks/useDeepLinkNav.ts", true);
    // Two events, and the way back of a message the mail server refused.
    expect(links.callsOf("leaveThen").filter((c) => c.inside().calls("pushEntry")).length, "all three notice routes").toBe(3);
    expect(links.calls("askBeforeLeaving")).toBe(false);
    expect(app().callsOf("useCommentShell").some((c) => c.inside().calls("leaveThen"))).toBe(true);
    expect(app().callsOf("leaveThen").some((c) => c.inside().callsOf("pushEntry").some((p) => p.inside().property("kind", "folder")))).toBe(true);
  });

  it("the assistant's ways to another screen: a note, the search, the settings, the composer, its own screen", () => {
    // One element, its routes from one helper (components/MobileAiEntry.tsx, which loads with the start), and no second way beside it.
    const shells = app().elementsOf("MobileAiShell");
    expect(shells).toHaveLength(1);
    expect(shells[0].inside().callsOf("aiShellRoutes").some((c) => c.inside().property("aiInBar"))).toBe(true);
    const routes = functionNamed(M("components/MobileAiEntry.tsx", true), "aiShellRoutes");
    // A local wrapper that asks (`(step) => () => leaveThen(step)`) counts as asking.
    const asking = buildersCalling(routes, "leaveThen");
    const routeAsks = (name: string) =>
      routes.propertiesOf(name).some((p) => {
        const v = p.inside();
        return v.calls("leaveThen") || asking.some((a) => v.calls(a));
      });
    for (const name of ["openNote", "openSearch", "openSettings", "openMailDraft", "onOpenScreen"]) expect(routeAsks(name), name).toBe(true);
    // A note link the assistant names: the shared resolver, opening through the question.
    expect(routes.propertiesOf("onOpenNote").some((p) => p.inside().callsOf("openAiNoteTarget").some((c) => c.inside().calls("leaveThen")))).toBe(true);
    // The event editor's way is the bar's, which asks itself; the sheet closes once the step was agreed to.
    expect(routes.propertiesOf("openEventEditor").some((p) => p.inside().callsOf("tabTapped").some((c) => c.argsMatch("today") && !!c.args[2]))).toBe(true);
    // What the behaviour is: components/aiShellRoutes.test.ts.
  });

  it("the navigator column of a wide window, which stands beside the work", () => {
    const layout = M("components/AdaptiveLayout.tsx", true);
    expect(layout.calls("TAB_ROUTES.notes", /^besideContext\(/)).toBe(true);
    // The surface on top keeps the plain context: its steps are its own.
    expect(layout.calls("renderRoute", undefined, undefined, /^\w+$/)).toBe(true);
  });

  it("leaves a surface's own steps alone", () => {
    // `push`, `replace` and `done` are a surface moving on by its own decision
    // (a wizard to its next page, a composer that has sent). Asking there is
    // the fault `done` was made for.
    const nav = M("services/navActions.ts", true);
    expect(nav.calls("leaveThen")).toBe(false);
    expect(nav.uses("leaveThen")).toBe(false);
    expect(nav.propertiesOf("push").some((p) => p.inside().calls("pushEntry"))).toBe(true);
  });
});

/**
 * Who may switch the vault (finding 2026-10-12).
 *
 * `switchVault` drops every stack, and it cannot ask: every connect flow ends
 * through it, with the guard of its own form still armed. So the question has
 * to be put by whoever CALLS it. A tap on a vault is the top screen's own
 * step. A connection is not: a sign-in that returns, a folder pick and an
 * interrupted connect run went BACK to a vault by themselves, and every file
 * connection ends by opening the vault it has just made — whatever was on
 * screen by then. They come to `services/flowVault.ts` for their vault now,
 * which offers the switch while someone else's unsaved input is on screen.
 * What that does is behaviour (services/flowVault.test.ts,
 * services/flowVaultReturn.test.ts, hooks/useConnectRun.test.tsx,
 * services/accountVaultTransfer.test.ts); pinned here is who goes which way,
 * so that another flow cannot quietly take the direct one.
 */
describe("a vault switch the program starts is offered, not taken", () => {
  /**
   * Every shipped file of the phone that calls the function or defines it (its
   * own module), read from its syntax tree, relative to src.
   */
  const callers = (fn: string) =>
    walk(SRC)
      .map((file) => relative(SRC, file).replace(/\\/g, "/"))
      .filter((rel) => {
        if (!readFileSync(join(SRC, rel), "utf8").includes(fn)) return false;
        const f = M(rel, true);
        return f.calls(fn) || f.functionsWhere((x) => {
          const n = x.roots[0].node;
          return (ts.isFunctionDeclaration(n) && n.name?.text === fn) || (!!n.parent && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === fn);
        }).length > 0;
      })
      .sort();

  it("the flows that go back to their vault ask for it", () => {
    for (const file of ["services/oauthService.ts", "services/pim/pimOAuth.ts", "hooks/useConnectRun.ts"]) {
      const flow = M(file, true);
      expect(flow.uses("switchVault"), `${file} switches the vault itself`).toBe(false);
      expect(flow.callsOf("enterFlowVault").some(awaited), `${file} asks for its vault`).toBe(true);
    }
  });

  it("a file connection ends in the vault it made the same way", () => {
    const sync = M("services/syncService.ts", true);
    expect(sync.uses("switchVault"), "the connect service switches the vault itself").toBe(false);
    // An existing folder connected, and a new vault created in the cloud — whose
    // template settings are written into it before it is opened or offered, so
    // nothing of it waits in memory for the person.
    const enters = sync.callsOf("enterMadeVault");
    expect(enters).toHaveLength(2);
    const fnOf = (n: ts.Node) => ancestorOf(n, (a) => ts.isFunctionDeclaration(a) || ts.isArrowFunction(a) || ts.isFunctionExpression(a) || ts.isMethodDeclaration(a));
    const listed = sync.callsOf("adoptAndList").filter((c) => awaited(c) && c.inside().calls("addVault"));
    const templated = sync.callsOf("applyTemplateSettingsTo").filter(awaited);
    for (const e of enters) {
      expect(awaited(e), "the vault is entered once the step is done").toBe(true);
      const fn = fnOf(e.node)!;
      expect(listed.some((l) => liesIn(l.node, fn) && l.node.pos < e.node.pos), "the vault is listed before it is entered").toBe(true);
    }
    // The cloud-made vault takes its template settings before it is entered.
    expect(enters.some((e) => templated.some((tp) => liesIn(tp.node, fnOf(e.node)!) && tp.node.pos < e.node.pos))).toBe(true);
  });

  it("every direct switch is the person's own step, or is made where it is decided", () => {
    expect(callers("switchVault")).toEqual([
      // "Use this vault" on a vault's page.
      "VaultDetailScreen.tsx",
      // The way out of a vault that does not open: back, another vault, or again (issue 143).
      "components/VaultBootSurface.tsx",
      // The import wizard's "Done": the vault it has just made.
      "screens/ImportWizardScreen.tsx",
      // A tap on a row of the vault list.
      "screens/VaultsScreen.tsx",
      // The files step of a run: the vault it copied into. Marked and decided, see below.
      "services/accountVaultTransfer.ts",
      // The one place a flow's way to its vault is decided.
      "services/flowVault.ts",
      // A note link to another vault (F2): only after the person said "Switch", and unsaved input asked first.
      "services/noteLinkRoute.ts",
      // The switch itself; a vault made in a chain of dialogs, and the one left behind by a delete.
      "services/vaultService.ts",
    ]);
  });

  it("and so is every indirect one: who makes, deletes or reloads a vault", () => {
    // Each of these ends in a switch, or drops every stack like one. A flow
    // that called them would take the vault past `flowVault.ts`.
    // "Create a vault" in the vault list.
    expect(callers("createLocalVault")).toEqual(["App.tsx", "services/vaultService.ts"]);
    // A picked folder, inside the dialogs that pick it.
    expect(callers("createExternalVault")).toEqual(["services/vaultService.ts"]);
    // "Delete" on a vault's page.
    expect(callers("deleteVault")).toEqual(["VaultDetailScreen.tsx", "services/vaultService.ts"]);
    // A button of the screen on top (retry, the security steps, the rebuilt index); a step's own reload goes through
    // its frame (`withRuntimeStep`, for the runtime the step went on with).
    expect(callers("reloadActiveMobileVault")).toEqual([
      "AddVaultScreen.tsx",
      "VaultDetailScreen.tsx",
      "screens/SearchScreen.tsx",
      "screens/SecurityAreaScreen.tsx",
      "screens/base/BaseScreen.tsx",
      "services/syncService.ts",
      "services/vaultService.ts",
    ]);
  });

  it("knows the connect form by the guard that form arms", () => {
    // The id is the form's (`leaveGuardCoverage.test.ts` pins it there); the
    // two have to agree, or every connection would offer its vault over its
    // own form.
    const id = M("services/flowVault.ts", true).constant("CONNECT_FORM_GUARD");
    expect(typeof id === "string" && id.length > 0, "flowVault.ts names no connect form").toBe(true);
    const form = M("AddVaultScreen.tsx");
    expect(form.calls("useLeaveGuard", id as string) || form.calls("useLeaveGuard", "CONNECT_FORM_GUARD")).toBe(true);
  });

  it("the files step marks the stretch in which it activates its vault, and does not switch under someone else's input", () => {
    // Between the committed result and the switch the run looks interrupted to
    // `useConnectRun`. Unmarked, that hook would offer a switch that is about
    // to happen — over the flow's own form. And the copy can outlive that
    // form: then the run is left as it is, and the hook's way back offers it.
    const transfer = M("services/accountVaultTransfer.ts", true);
    const switches = transfer.callsOf("switchVault");
    expect(switches, "one switch, the guarded one").toHaveLength(1);
    const sw = switches[0];
    // Inside the marked stretch, after the run is finished…
    const stretch = transfer.callsOf("whileEntering").filter((w) => awaited(w) && liesIn(sw.node, w.node));
    expect(stretch, "the switch happens inside whileEntering").toHaveLength(1);
    expect(stretch[0].inside().callsOf("finishConnectVault").some((f) => awaited(f) && f.node.pos < sw.node.pos)).toBe(true);
    // …and only while no one else's input is on screen.
    expect(
      transfer.conditionals().some((c) => c.test.text === "!foreignInputOnScreen(CONNECT_FORM_GUARD)" && c.then.callsOf("switchVault").some((x) => x.node === sw.node && awaited(x))),
    ).toBe(true);
  });
});

/**
 * Capturing, one status line, and a delete you can take back (S30).
 */
describe("mail files, says and deletes carefully", () => {
  it("captures a task the same way every other task is created", () => {
    const screen = M("screens/MailMessageScreen.tsx");
    expect(screen.calls("createTaskInDatabase")).toBe(true);
    // The raw copy through the one rule both shells call (open-items plan 3.77).
    expect(screen.calls("addEmlToMailNote")).toBe(true);
    // The raw copy costs a second fetch of the whole message — only on demand.
    //
    // This used to read `mode === "eml" && res.created`, which pinned a DEFECT
    // rather than the intent (S20): capturing the same message a second time
    // skipped the .eml without a word, and the toast said only that the note
    // existed. The rule is that the fetch is gated on the MODE; whether the
    // note happens to be new decides nothing. The fetch is handed to the shared
    // rule as a function: it runs only where the note links no raw copy yet.
    const emlBranches = screen.conditionals().filter((c) => /=== "eml"$/.test(c.test.text));
    const adds = screen.callsOf("addEmlToMailNote");
    expect(
      adds.every((a) => emlBranches.some((b) => b.then.callsOf("addEmlToMailNote").some((x) => x.node === a.node) && awaited(a))),
      "the raw fetch must stay inside the eml branch",
    ).toBe(true);
    expect(
      adds.every((a) =>
        a.inside().propertiesOf("fetchRaw").some((p) => (ts.isArrowFunction(p.value) || ts.isFunctionExpression(p.value)) && p.inside().calls("fetchRawMessage")),
      ),
      "the raw message is fetched by a function the shared rule calls, not before",
    ).toBe(true);
  });

  it("says one thing at a time instead of stacking banners", () => {
    const list = M("screens/MailListScreen.tsx");
    expect(list.calls("mailStatus")).toBe(true);
    // The per-account banner loop is what filled the first screenful.
    expect(list.callsOf("map").filter((c) => c.inside().renders("Banner")).map((c) => `${c.rel}:${c.line}`)).toEqual([]);
  });

  it("offers undo for the reversible delete and a question for the other", () => {
    const screen = M("screens/MailMessageScreen.tsx");
    expect(screen.calls("undoMoveToTrash")).toBe(true);
    // Deleting FROM Trash cannot be taken back, so it still asks.
    expect(screen.translates("mail.deleteForeverConfirm")).toBe(true);
    // Delete left the header: a destructive action beside the back arrow is a
    // mis-tap waiting to happen.
    expect(screen.elementsWith({ "data-testid": "mail-message-menu" }).length).toBeGreaterThan(0);
  });

  /*
   * All THREE routes, not two. The catalog carried `note-to-mail` as a gap
   * until 2026-08-24 on the grounds that only the attachment was desktop-only
   * — while the phone had grown it on 2026-08-20 (draft field, composer, send
   * path) and this assertion, pinning the other two, never noticed. The entry
   * is gone; what keeps the capability from quietly leaving is this line.
   *
   * It pins that the menu OFFERS the three routes, and no more than that: it
   * stayed green from 2026-08-21 to 2026-10-09 while the third one opened the
   * composer without the attachment, because the file was lost two modules
   * further on. That it ARRIVES is held where it can be seen —
   * mailRoutes.test.ts (through the route tables) and mailComposeDraft.test.tsx
   * (on screen and in the send call).
   */
  it("offers the note itself as mail — handoff, body and attachment", () => {
    const note = M("screens/NoteScreen.tsx");
    expect(note.calls("buildMailtoUrl")).toBe(true);
    expect(note.calls("onComposeMail")).toBe(true);
    // The note as a FILE on the draft, so the composer needs no second trip
    // through the picker.
    expect(note.translates("mail.sendNoteAsAttachment")).toBe(true);
    expect(note.callsOf("onComposeMail").some((c) => c.inside().property("attachments", /^\[.+\]$/))).toBe(true);
  });
});

/**
 * The task filters (S31). `filterTasks` has taken folder, tag, dueOnly and
 * includeHidden since it was written; the phone passed two of the six. On a
 * phone they matter MORE than on a desktop, not less: the list is the same
 * length and the screen is a fifth of the size.
 */
describe("tasks can be narrowed the same way on both shells", () => {
  const screen = () => M("screens/TasksScreen.tsx");

  it("passes every filter the shared helper accepts", () => {
    const calls = screen().callsOf("filterTasks");
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      const opts = c.inside();
      for (const key of ["status", "text", "folder", "tag", "dueOnly"]) expect(opts.property(key), `filterTasks without ${key}`).toBe(true);
      expect(opts.property("includeHidden", "true")).toBe(true);
    }
    // The database section takes only what means anything there.
    const db = screen().callsOf("filterTaskDbRows");
    expect(db.length).toBeGreaterThan(0);
    for (const c of db) {
      const opts = c.inside();
      for (const key of ["status", "text", "dueOnly"]) expect(opts.property(key), `filterTaskDbRows without ${key}`).toBe(true);
      for (const key of ["folder", "tag", "includeHidden"]) expect(opts.property(key), `filterTaskDbRows with ${key}`).toBe(false);
    }
  });

  it("writes the hidden marker through the one shared rule", () => {
    expect(screen().calls("setNoteTaskExclusion")).toBe(true);
    // Not a second hand-written frontmatter path: unhiding must DELETE the key.
    expect(screen().text).not.toMatch(/\["plainva", "tasks"\]/);
  });

  it("can hide and unhide a single note, not only the template folder", () => {
    // Otherwise "show hidden" is a dead end: you see them and cannot act.
    expect(screen().elementsWith({ "data-testid": "task-note-hide" }).length).toBeGreaterThan(0);
  });

  it("lets a promotion choose its database", () => {
    // Promotion is the task-row hook's since E1 (2026-10-24); the tab wires its chip to it.
    expect(screen().calls("promotePress.start")).toBe(true);
    // The hold of the hook leads to a step that lists the databases to choose from.
    const hook = M("components/useTaskRowActions.tsx");
    const choosers = buildersCalling(hook, "listBases");
    expect(choosers.length, "a promotion step asks for the databases").toBeGreaterThan(0);
    expect(hook.callsOf("useLongPress").some((c) => choosers.some((n) => c.inside().calls(n)))).toBe(true);
  });
});

/**
 * Today as a day, and tags that can be corrected (S32).
 *
 * "Today" showed the daily note and the notes edited that day — half the
 * question. Where you have to be and what you owe are the other half, and both
 * were already in the caches the phone reads for other surfaces.
 */
describe("today answers the whole day", () => {
  const screen = () => M("screens/TodayScreen.tsx");

  it("merges events and due tasks through the shared rule", () => {
    expect(screen().calls("buildDayAgenda")).toBe(true);
    // The SHOWN events: the cache with the writes that are on their way laid
    // over it, so an event made on Today is on Today at once (issue 119).
    expect(screen().calls("listShownPimEvents")).toBe(true);
    // Not a second ordering: the sort lives in @plainva/ui, not here.
    expect(screen().calls("sort")).toBe(false);
  });

  it("runs the strip in both directions, around the DIARY's today", () => {
    // `journalToday()`, not `new Date()` (plan Journal-Erweiterungen, X1): this
    // screen carries the daily note and the journal section, and with a day
    // boundary set they are still yesterday's at 01:30.
    // A day picked past the strip in the jump sheet (issue 153) becomes its centre;
    // until then, and after "Today", the centre is the diary's today.
    const strips = screen().callsOf("buildDayStrip");
    expect(strips.length).toBe(1);
    const [center, , ahead] = strips[0].args;
    expect(ts.isConditionalExpression(center) && center.whenFalse.getText() === "journalToday()", "the centre falls back to the diary's today").toBe(true);
    expect(screen().renders("DateJumpPicker")).toBe(true);
    // A day view whose future is one day long cannot answer "what does next
    // week look like" — the old strip ran -27..+1.
    expect(ts.isNumericLiteral(ahead) ? Number(ahead.text) : 0).toBeGreaterThan(1);
  });
});

describe("a tag can be corrected everywhere at once", () => {
  it("renames vault-wide through the shared rule", () => {
    const screen = M("TagsScreen.tsx");
    expect(screen.calls("renameTagAcrossVault")).toBe(true);
    expect(screen.calls("normalizeRenameTarget")).toBe(true);
    // No hand-rolled loop over the notes: that is exactly what drifted.
    expect(writingLoops(screen)).toEqual([]);
  });
});

/**
 * The map's three tools (S33).
 *
 * `buildVaultMapScene` has always taken `pins`, `focus` and `overlay`. The
 * phone passed `{}`, `null` and `"normal"` — a map you could not pin, narrow
 * or read by age, on the device where a thousand-node hairball is least
 * readable.
 */
/**
 * Vault-wide find & replace on the phone (P5).
 *
 * The rule this protects is a data-safety one: every note is re-read from disk
 * immediately before it is written, so a preview that has gone stale cannot
 * clobber newer content. It lives in `runVaultReplace` (packages/ui) precisely
 * so both shells obey the same copy — a second, hand-rolled loop here is how
 * the two would drift apart, and the drift would be silent.
 */
describe("find & replace writes through the shared rule", () => {
  it("uses runVaultReplace instead of its own loop", () => {
    const screen = M("screens/FindReplaceScreen.tsx");
    expect(screen.calls("runVaultReplace")).toBe(true);
    // The two shapes a re-implementation would take.
    expect(screen.calls("replaceAllInText")).toBe(false);
    expect(writingLoops(screen)).toEqual([]);
  });
});

/**
 * A Plainva-managed overview stays read-only until the reader opts out (P6).
 *
 * Without the gate the next auto-update run silently overwrites whatever was
 * typed into it — the exact failure the managed marker exists to prevent, and
 * one that leaves no trace because the file simply looks regenerated. The
 * assertion reads the code rather than rendering: proving it through the
 * screen would mean standing up CodeMirror, the share sheet and the workspace
 * policy for a single boolean.
 */
describe("a managed overview cannot be edited by accident", () => {
  it("gates the editor, the pencil and nothing else on the marker", () => {
    const screen = M("screens/NoteScreen.tsx");
    // The name the screen gives "this is a managed overview", whatever it is.
    const managed = screen
      .declarations()
      .filter((d) => d.init.calls("isPlainvaManagedIndex"))
      .map((d) => d.name);
    expect(managed.length, "the screen reads the marker").toBe(1);
    const gated = (v: string) => negates(v, managed[0]);
    // The suggestion mode (V5) edits a copy, so it opens the editor without the
    // write right - but never on a managed overview: its menu entry is gated too.
    expect(screen.elementsWith({ editable: gated }).length, "the editor opens for writing only off a managed overview").toBe(1);
    const suggest = screen
      .declarations()
      .filter((d) => d.init.calls("includes", "comment.suggest"))
      .map((d) => d.name);
    expect(suggest.length, "suggesting needs the suggest capability").toBe(1);
    const suggestGates = screen.conditionals().filter((c) => (ts.isConditionalExpression(c.at.node) || ts.isIfStatement(c.at.node)) && new RegExp(`(^|[^\\w.])${suggest[0]}\\b`).test(c.test.text) && !/^\w+$/.test(c.test.text));
    expect(suggestGates.length).toBeGreaterThan(0);
    expect(suggestGates.every((c) => gated(c.test.text)), "every suggestion entry is off on a managed overview").toBe(true);
    // The pencil.
    expect(screen.conditionals().some((c) => gated(c.test.text) && c.then.elementsWith({ "data-testid": "note-edit" }).length > 0)).toBe(true);
    // The way out exists and removes the marker rather than just unlocking.
    expect(screen.calls("stripPlainvaIndexMarker")).toBe(true);
  });
});

/**
 * The folder sheet offers nothing where the overview is the user's own (P6).
 *
 * Adoption stays a NAMED decision in the overviews list. Offering it here
 * would make overwriting a hand-written note the side effect of a tap on a
 * row that says "refresh".
 */
describe("the folder sheet leaves a hand-written overview alone", () => {
  it("hides the row for a manual index.md and names its effect otherwise", () => {
    // The folder sheet is the shared row hook's since E8 (2026-10-24).
    const sheet = M("lib/useFileRowSheet.tsx");
    // The entry itself lives in the shared row list since the Design-Runde
    // (E2); the screen decides WHEN it exists and whether it refreshes.
    const folderLists = sheet.callsOf("fileRowActions").filter((c) => c.inside().property("overview"));
    expect(folderLists.length).toBeGreaterThan(0);
    for (const c of folderLists) {
      const opts = c.inside();
      expect(opts.propertiesOf("overview").every((p) => /!== null\b/.test(p.text) && /!== "manual"/.test(p.text)), "no overview entry for an unknown or hand-written index").toBe(true);
      expect(opts.property("overviewExists", /=== "managed"$/)).toBe(true);
    }
    expect(U("lib/rowActions.ts", true).conditionals().some((c) => c.test.uses("overviewExists") && c.then.translates("indexMd.refreshOverview"))).toBe(true);
  });
});

/**
 * Holding means ONE thing on the phone (Design-Runde E1, 2026-09-04): show
 * what this row can do. The mail list was the last surface where a hold
 * selected instead; now its sheet names "select several" first, like the
 * database and the file list, and its actions come from the shared list.
 */
describe("a hold on a mail row opens its sheet, and the sheet names selecting", () => {
  const screen = () => M("screens/MailListScreen.tsx");
  /** The screen's local builder of a row's actions from the shared mail list. */
  const builder = () => {
    const names = buildersCalling(screen(), "mailRowActions");
    expect(names.length, "the screen builds a row's actions from mailRowActions").toBeGreaterThan(0);
    return names;
  };

  it("the hold opens the row sheet, not a selection", () => {
    // The hold does exactly one thing: it sets the state that draws the row sheet.
    const opens = settersDrawing(screen(), "RowActionSheet");
    expect(opens.length, "a state draws the row sheet").toBeGreaterThan(0);
    const holds = screen().callsOf("useLongPress");
    expect(holds.length).toBeGreaterThan(0);
    for (const h of holds) {
      const inner = h.args[0] ? h.inside().callsOf(/.*/).filter((c) => c.node !== h.node) : [];
      expect(inner.map((c) => c.callee), "the hold opens the sheet and nothing else").toHaveLength(1);
      expect(opens).toContain(inner[0].callee);
    }
  });

  it("select-several is the sheet's first entry, before the row's own actions", () => {
    const names = builder();
    const select = screen().translations().filter((c) => c.argsMatch("mobile.selectMany"));
    expect(select.length).toBeGreaterThan(0);
    const list = ancestorOf(select[0].node, ts.isArrayLiteralExpression) as ts.ArrayLiteralExpression | undefined;
    expect(list, "select-several is an entry of the sheet's list").toBeTruthy();
    const at = (pred: (e: ts.Expression) => boolean) => list!.elements.findIndex(pred);
    const selectAt = at((e) => liesIn(select[0].node, e));
    const actionsAt = at((e) => ts.isSpreadElement(e) && names.some((n) => new RegExp(`^${n}\\(`).test(e.expression.getText())));
    expect(selectAt).toBeGreaterThan(-1);
    expect(actionsAt, "the row's own actions are spread into the same list").toBeGreaterThan(-1);
    expect(selectAt).toBeLessThan(actionsAt);
    // The list is the row sheet's.
    const fn = ancestorOf(list!, (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));
    expect(screen().elementsOf("RowActionSheet").some((e) => !!fn && liesIn(e.node, fn))).toBe(true);
  });

  it("sheet and swipe read the ONE list — the swipe is its marked subset", () => {
    const names = builder();
    expect(screen().calls("mailRowActions", undefined, /^\{/)).toBe(true);
    expect(
      screen().callsOf("filter").some((c) => names.some((n) => new RegExp(`^${n}\\(.*\\)\\.filter$`).test(c.callee.replace(/\s+/g, ""))) && c.inside().uses("swipe")),
    ).toBe(true);
    // No swipe row defines its own actions any more.
    expect(screen().elementsOf("SwipeRow").filter((e) => e.has("actions", /^\[/)).map((e) => `${e.rel}:${e.line}`)).toEqual([]);
  });
});

/**
 * The phone's file operations name themselves (P6).
 *
 * The desktop says what happened at ~30 call sites; the phone funnels every
 * mutation through vaultOps, which is why the same contract fits in one file —
 * and why a new mutation that forgets to report is easy to miss. Without the
 * report a managed overview drifts out of date until a desktop opens the
 * vault, which is precisely the gap this package closed.
 */
describe("vault operations report themselves to the overview updater", () => {
  const svc = () => M("services/vaultService.ts", true);
  /** Whether a vault operation reports a change of that type (and with that folder flag) with the right fields. */
  const reports = (op: string, type: "move" | "delete" | "create", folder: boolean) =>
    functionNamed(svc(), op)
      .callsOf("notifyFileOps")
      .some((c) => {
        const o = c.inside();
        const fields = type === "move" ? o.property("from") && o.property("to") : o.property("path");
        return o.property("type", type) && fields && (folder ? o.property("isFolder", "true") : !o.property("isFolder"));
      });

  it("names every structural change", () => {
    expect(reports("renameReport", "move", false) || reports("followNoteMove", "move", false), "rename").toBe(true);
    expect(reports("remove", "delete", false), "remove").toBe(true);
    expect(reports("createFolder", "create", true), "createFolder").toBe(true);
    expect(reports("moveFolder", "move", true), "renameFolder").toBe(true);
    expect(reports("removeFolder", "delete", true), "removeFolder").toBe(true);
    expect(reports("moveNote", "move", false), "moveNote").toBe(true);
    // Every creation path reports; the count guards against a new one slipping
    // in without a report (raise it deliberately, with the site next to it).
    // Six since the daily note is created in ONE place — the shared
    // `ensureDailyNote` of packages/ui (plan Journal, J2); the template branch
    // and the skeleton branch used to report separately. Five since the unused
    // `vaultOps.ensureNote` is gone (2026-10-21): it took the type of the note
    // from its caller, which no creation path may do any more. Six with
    // `createNoteWithContent`: an AI answer kept as a note (plan KI-Harness
    // P4-6) is a new note like any other.
    // A creation report is a note report of type "create" — directly or
    // through the file's one-line helper for it, whatever that is called.
    const creates = svc().callsOf("notifyFileOps").filter((c) => c.inside().property("type", "create") && !c.inside().property("isFolder"));
    const helpers = svc()
      .declarations()
      .filter((d) => creates.some((c) => liesIn(c.node, d.init.roots[0].node)))
      .map((d) => d.name);
    const direct = creates.filter((c) => !svc().declarations().some((d) => helpers.includes(d.name) && liesIn(c.node, d.init.roots[0].node)));
    expect(helpers.reduce((n, h) => n + svc().callCount(h), 0) + direct.length).toBe(6);
  });

  it("does not report from the indexer's callbacks", () => {
    // Tempting, because it catches every path — and wrong: the same callback
    // fires for every file of a cold full pass, so a fresh install would
    // rewrite every overview it has and queue a sync push for each one.
    const hooks = svc().propertiesOf("onNewLocalFile");
    expect(hooks.length).toBeGreaterThan(0);
    const creates = svc().callsOf("notifyFileOps").filter((c) => c.inside().property("type", "create"));
    const helpers = svc()
      .declarations()
      .filter((d) => creates.some((c) => liesIn(c.node, d.init.roots[0].node)))
      .map((d) => d.name);
    for (const h of hooks) expect(["notifyFileOps", ...helpers].some((n) => h.inside().calls(n))).toBe(false);
  });
});

describe("the vault map can be pinned, narrowed and read by age", () => {
  const screen = () => M("screens/GraphScreen.tsx");

  it("passes the three scene arguments instead of empty ones", () => {
    const scenes = screen().callsOf("buildVaultMapScene");
    expect(scenes.length).toBeGreaterThan(0);
    for (const c of scenes) {
      const o = c.inside();
      for (const key of ["pins", "focus", "overlay"]) {
        expect(o.property(key), `buildVaultMapScene without ${key}`).toBe(true);
        // Not the placeholders the phone used to pass.
        expect(o.property(key, /^(\{\}|null|\{ mode: "normal" \})$/), `${key} passed empty`).toBe(false);
      }
    }
  });

  it("remembers a dragged node through the shared store", () => {
    expect(registers(screen(), "onNodeDragEnd")).toBe(true);
    expect(screen().calls("getGraphState")).toBe(true);
    // And flushes before leaving, or a pin set a moment earlier is lost.
    expect(screen().calls("flush")).toBe(true);
  });

  it("pins the heatmap's idea of 'now' instead of reading it per render", () => {
    // Otherwise the tint drifts while the map is open.
    const heat = screen().propertiesOf("mode").filter((p) => /^"heatmap"$/.test(p.value.getText()));
    expect(heat.length).toBeGreaterThan(0);
    const nows = screen().propertiesOf("now");
    expect(nows.length).toBeGreaterThan(0);
    for (const p of nows) {
      expect(p.inside().calls("now") || p.inside().calls("Date"), "'now' read per render").toBe(false);
      expect(ts.isNumericLiteral(p.value), "'now' must be the pinned moment").toBe(false);
    }
  });
});

/** Whether a file hands the engine a hook: `x.name = …`, `{ name: … }` or `name={…}`. */
function registers(f: Facts, name: string): boolean {
  return f.usesOf(name).some((u) => {
    const p = u.node.parent;
    if (!p) return false;
    if (ts.isPropertyAccessExpression(p) && p.name === u.node) {
      const b = p.parent;
      return !!b && ts.isBinaryExpression(b) && b.left === p && b.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    }
    return (ts.isPropertyAssignment(p) && p.name === u.node) || (ts.isJsxAttribute(p) && p.name === u.node);
  });
}

/**
 * Acting ON the map, not just reading it (S34).
 *
 * Every hook used here already existed on the engine — node and edge context,
 * drop-on-node, lasso, toSVG. The phone registered none of them, so the map
 * was a picture: you could look at it and change nothing.
 */
describe("the vault map can be acted on", () => {
  const screen = () => M("screens/GraphScreen.tsx");

  it("registers the menu, connect and lasso hooks", () => {
    for (const hook of ["onNodeContext", "onEdgeContext", "onNodeDropOnNode", "onLassoSelect"]) expect(registers(screen(), hook), hook).toBe(true);
  });

  it("offers the shared relation options rather than its own", () => {
    expect(screen().calls("loadRelationCatalog")).toBe(true);
    expect(screen().calls("findRelationOptions")).toBe(true);
    expect(screen().calls("writeRelationLink")).toBe(true);
    // And warns before replacing a single-value relation, as the desktop does.
    expect(screen().translates("graph.connectLimitTitle")).toBe(true);
  });

  it("makes selection a mode, because a phone has no modifier key", () => {
    // A constant true would turn the pan gesture into a lasso permanently.
    const lasso = screen().propertiesOf("lassoOnEmptyDrag");
    expect(lasso.length).toBeGreaterThan(0);
    expect(lasso.every((p) => ts.isArrowFunction(p.value) || ts.isFunctionExpression(p.value))).toBe(true);
  });

  it("sends a bulk delete through the same cascade dialog as one note", () => {
    // Ten selected must not be easier to destroy than one.
    expect(screen().calls("confirmDeleteFile")).toBe(true);
  });
});

/**
 * Cleaning up, and the `.base` graph brought level (S35).
 *
 * The three cleanup questions — what is unreachable, what points nowhere,
 * where a note is mentioned without being linked — were answered by
 * `GraphService` long before the phone had a screen for them. The map could
 * show the problem and offer nothing to do about it.
 *
 * The `.base` graph, meanwhile, had the shared engine but none of the map's
 * grammar: no persisted pins, no zoom, no legend, and a `zoomToFit` on every
 * rebuild that moved the camera each time a node was placed.
 */
describe("the cleanup worklist", () => {
  const screen = () => M("screens/CleanupScreen.tsx");

  it("asks the shared service all three questions", () => {
    expect(screen().calls("getOrphans")).toBe(true);
    expect(screen().calls("getBrokenLinks")).toBe(true);
    expect(screen().calls("findUnlinkedMentions")).toBe(true);
  });

  it("keeps the mention scan on demand and abortable", () => {
    // It reads every note in the vault; starting that because someone opened
    // a screen would be a poor trade on a phone.
    expect(screen().calls("AbortController")).toBe(true);
    const scans = screen().callsOf("findUnlinkedMentions");
    expect(scans.some((c) => c.inside().property("signal", /\.signal$/) && c.inside().property("onProgress"))).toBe(true);
  });

  it("deletes an orphan through the same cascade dialog as any other note", () => {
    // An orphan is not a lesser file because a graph called it unreachable.
    expect(screen().calls("confirmDeleteFile")).toBe(true);
  });

  it("places a mention link at the passage and remembers a rejection", () => {
    expect(screen().calls("applyMentionLink")).toBe(true);
    expect(screen().calls("dismissSuggestion", /^suggestionKey\(/)).toBe(true);
    // A rejected mention must not return with the next scan.
    expect(screen().calls("isDismissed", /^suggestionKey\(/)).toBe(true);
    // The write is debounced: leaving without a flush loses the rejection.
    expect(screen().calls("flush")).toBe(true);
  });
});
/*
 * Helpers of the sections from "the context graph" to "managing shares"
 * (stability plan R18). Each answers a question by the syntax tree, so a rule
 * that is about ORDER, a VALUE's origin or a SECTION of a page names no local
 * variable of the file it reads.
 */

/** Where a fact starts in its file — to compare the order of two facts of ONE file, where the order is the rule. */
const startOf = (f: { node: ts.Node; file: ts.SourceFile }): number => f.node.getStart(f.file);

/** The first start of a call that answers the name and arguments, or -1. */
function firstCall(scope: Facts, name: string | RegExp, ...args: Array<string | RegExp | true | undefined>): number {
  const at = scope.callsOf(name).filter((c) => c.argsMatch(...args)).map(startOf);
  return at.length ? Math.min(...at) : -1;
}

/** The facts of one node of a fact's file. */
const factsOf = (f: { rel: string; file: ts.SourceFile }, node: ts.Node): Facts => new Facts([{ rel: f.rel, file: f.file, node }]);

/** The facts of an attribute's value, or null when the element has no such attribute (or no value). */
function attrValue(e: ElementFact, name: string): Facts | null {
  const a = e.attr(name);
  return a?.initializer ? factsOf(e, a.initializer) : null;
}

const declsCache = new WeakMap<Facts, Array<{ name: string; init: Facts }>>();
/**
 * Whether a value answers the test — itself, or a local it is built from,
 * followed through the declarations of the scope. "The subtitle is built from
 * the edge count" holds whether the count is written into the attribute or
 * into a const two steps away, and whatever that const is called.
 */
function fedBy(scope: Facts, part: Facts, test: (f: Facts) => boolean, depth = 4): boolean {
  if (test(part)) return true;
  if (depth === 0) return false;
  let decls = declsCache.get(scope);
  if (!decls) {
    decls = scope.declarations().map((d) => ({ name: d.name, init: d.init }));
    declsCache.set(scope, decls);
  }
  return decls.some((d) => part.uses(d.name) && d.init !== part && fedBy(scope, d.init, test, depth - 1));
}

/** The innermost functions that answer the test — a handler, not the component around it. */
function innermost(scope: Facts, test: (f: Facts) => boolean): Facts[] {
  const all = scope.functionsWhere(test);
  const holds = (outer: Facts, inner: Facts) => {
    const a = outer.roots[0];
    const b = inner.roots[0];
    return a !== b && a.rel === b.rel && b.node.pos >= a.node.pos && b.node.end <= a.node.end;
  };
  return all.filter((f) => !all.some((g) => g !== f && holds(f, g)));
}

/** The function a module declares under that name (a declaration, or a const holding a function) — for an exported name, which is a contract. */
function fnNamed(scope: Facts, name: string): Facts | null {
  for (const { rel, file, node: root } of scope.roots) {
    let hit: ts.Node | null = null;
    const visit = (n: ts.Node) => {
      if (hit) return;
      if (ts.isFunctionDeclaration(n) && n.name?.text === name) hit = n;
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) hit = n.initializer;
      else ts.forEachChild(n, visit);
    };
    visit(root);
    if (hit) return new Facts([{ rel, file, node: hit }]);
  }
  return null;
}

/** The name a function node is declared under (a declaration, or the const holding it). */
function nameOfFn(f: Facts): string | undefined {
  const n = f.roots[0].node;
  if (ts.isFunctionDeclaration(n)) return n.name?.text;
  if (n.parent && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) return n.parent.name.text;
  return undefined;
}

/** Whether the module exports that name (a function, a const, a class). */
function exportsName(scope: Facts, name: string): boolean {
  return scope.roots.some(({ file }) =>
    file.statements.some((s) => {
      const exported = ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (!exported) return false;
      if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === name) return true;
      return ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name);
    }),
  );
}

/** Every read of a property path by its tail (`Directory.Documents`, `publicIdentity.deviceId`), with where it stands. */
function readsOf(scope: Facts, tail: string): Array<{ rel: string; node: ts.Node; file: ts.SourceFile }> {
  const out: Array<{ rel: string; node: ts.Node; file: ts.SourceFile }> = [];
  for (const { rel, file, node: root } of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAccessExpression(n)) {
        const text = n.getText(file).replace(/\s+/g, "").replace(/\?\./g, ".").replace(/!/g, "");
        if (text === tail || text.endsWith(`.${tail}`)) out.push({ rel, node: n, file });
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
  }
  return out;
}

/** Whether an element shows that translation as its own text: a child `{t(key)}`. */
function showsKey(e: ElementFact, key: string): boolean {
  return ts.isJsxElement(e.node) && e.node.children.some((c) => ts.isJsxExpression(c) && !!c.expression && factsOf(e, c.expression).translates(key) && ts.isCallExpression(c.expression));
}

/** Whether an element carries that class (a literal class list, or an expression naming it). */
const hasClass = (cls: string) => (v: string) => new RegExp(`(^|[\\s"'\`])${cls.replace(/[-.]/g, "\\$&")}($|[\\s"'\`])`).test(v);
/** The elements that carry that class. */
const withClass = (scope: Facts, cls: string): ElementFact[] => scope.elementsWith({ className: hasClass(cls) });
/** A className that IS the bare row (`m-row`, or `m-row …`), not a part of one (`m-row-note`). */
const BARE_ROW = /^`?m-row(\s|`|$)/;

/** The object literals that hold all these members (a route entry, a request). */
function objectsWith(scope: Facts, members: Record<string, string | RegExp | true>): Facts[] {
  const [first] = Object.keys(members);
  const out: Facts[] = [];
  for (const p of scope.propertiesOf(first)) {
    const obj = p.node.parent;
    if (!ts.isObjectLiteralExpression(obj)) continue;
    const ok = Object.entries(members).every(([k, v]) =>
      obj.properties.some((m) => (ts.isPropertyAssignment(m) || ts.isShorthandPropertyAssignment(m)) && factsOf(p, m).property(k, v) && (m.name as ts.Identifier).text === k),
    );
    if (ok) out.push(factsOf(p, obj));
  }
  return out;
}

/** The siblings that follow a heading inside its parent, up to the next element of the heading's kind. */
function sectionAfter(heading: ElementFact): Facts {
  const parent = heading.node.parent;
  const kids: readonly ts.Node[] = ts.isJsxElement(parent) || ts.isJsxFragment(parent) ? parent.children : [];
  const at = kids.indexOf(heading.node);
  const nodes: ts.Node[] = [];
  for (const kid of kids.slice(at + 1)) {
    if (factsOf(heading, kid).renders(heading.tag)) break;
    nodes.push(kid);
  }
  return new Facts(nodes.map((node) => ({ rel: heading.rel, file: heading.file, node })));
}

const UI_CSS = "packages/ui/src/styles/ui.css";
/** A stylesheet's declaration, for every rule that names the selector (whitespace-insensitive), wherever it stands. */
const declOf = (sheet: string, selector: string, prop: string): string | undefined => styles(sheet).decl(selector, prop);

describe("the context graph writes where the text is", () => {
  it("links the passage rather than appending to the end", () => {
    const cg = M("components/ContextGraph.tsx");
    expect(cg.calls("applyInlineLink")).toBe(true);
    // The append stays as the fallback for a suggestion with no passage.
    expect(cg.calls("appendWikiLink")).toBe(true);
  });

  it("persists a dismissal instead of forgetting it on remount", () => {
    const cg = M("components/ContextGraph.tsx");
    expect(cg.calls("dismissSuggestion")).toBe(true);
    expect(cg.calls("isDismissed")).toBe(true);
    expect(cg.calls("flush")).toBe(true);
  });
});

describe("the .base graph is level with the vault map", () => {
  it("persists pins under the desktop's context key", () => {
    const g = M("screens/base/MobileBaseGraph.tsx");
    expect(g.calls("getGraphState")).toBe(true);
    expect(g.uses("onNodeDragEnd")).toBe(true);
    // `pins: {}` was hard-coded: an arrangement nobody could keep.
    expect(g.property("pins", "{}")).toBe(false);
    // The key: the .base path, then the view's name — the desktop's.
    expect(M("screens/base/BaseScreen.tsx").renders("MobileBaseGraph", { seed: /^`base:\$\{.+\}#\$\{.*\bname\b.*\}`$/ })).toBe(true);
  });

  it("fits the viewport only on a context change", () => {
    // A pin write rebuilds the scene; re-fitting there moves the map out from
    // under the finger that just placed a node. Every fit the component makes
    // by itself stands behind a comparison with the context key (`seed`, the
    // component's prop); the zoom-to-fit button is the person's own press.
    const g = M("screens/base/MobileBaseGraph.tsx");
    const fits = g.callsOf("zoomToFit").filter((c) => !enclosing(c.node, ts.isJsxAttribute));
    expect(fits.length).toBeGreaterThan(0);
    for (const fit of fits) {
      const gate = enclosing(fit.node, (n) => ts.isIfStatement(n) && /!==?/.test(n.expression.getText(fit.file)) && factsOf(fit, n.expression).uses("seed"));
      expect(gate, `${fit.rel}:${fit.line} fits without asking whether the context changed`).toBeTruthy();
    }
  });

  it("has the map's zoom controls and legend", () => {
    const g = M("screens/base/MobileBaseGraph.tsx");
    expect(withClass(g, "m-zoomers").length).toBeGreaterThan(0);
    expect(withClass(g, "m-glegend").length).toBeGreaterThan(0);
    expect(g.translates("graph.zoomFit")).toBe(true);
  });
});

/**
 * Vault detail: state first, groups, danger last (S36).
 *
 * The screen used to end in up to nine identical full-width buttons, with
 * "restore deleted files" in the same row as "delete vault" — the two most
 * different actions on the surface, rendered alike. And the one question
 * someone opens it with, "is it running?", took three separate readings.
 */
describe("the vault detail screen", () => {
  const detail = () => M("VaultDetailScreen.tsx");

  it("answers the state question in one card, and leads with the state", () => {
    const screen = detail();
    expect(withClass(screen, "m-statcard").length).toBeGreaterThan(0);
    // Which cloud, last run, waiting operations and cadence in ONE line, not
    // four places: a meta line of the card is built from both readings…
    const metas = withClass(screen, "m-statcard-meta");
    expect(
      metas.some((m) => fedBy(screen, m.inside(), (f) => f.translates("mobile.lastSync")) && fedBy(screen, m.inside(), (f) => f.translates("mobile.pendingCount"))),
      "the last run and the waiting count are not one line of the card",
    ).toBe(true);
    // …and the HEADLINE is the state (N4.3), not the provider, which is the
    // answer to the question this screen is opened with.
    const heads = withClass(screen, "m-statcard-head");
    expect(heads.length).toBeGreaterThan(0);
    expect(heads.some((h) => fedBy(screen, h.inside(), (f) => f.calls("syncStateLabel")))).toBe(true);
    for (const h of heads) expect(fedBy(screen, h.inside(), (f) => f.uses("PROVIDER_LABELS")), `${h.rel}:${h.line} heads with the provider`).toBe(false);
    // The reading appeared twice: once inside the line, once as a loose hint.
    expect(screen.translations("mobile.lastSync").length).toBe(1);
  });

  it("gives the chain and the report their own destinations", () => {
    const screen = detail();
    const chain = M("screens/SyncChainScreen.tsx");
    const diagnostics = M("screens/SyncDiagnosticsScreen.tsx");
    // Some 280 lines of stepper and report stood open on a screen someone
    // opens to ask one question (E3). Both are rows with a chevron now.
    expect(screen.mentions("vault-sync-chain")).toBe(true);
    expect(screen.mentions("vault-sync-diagnostics")).toBe(true);
    expect(withClass(screen, "m-chain-step").length + screen.translations("settingsSync.diagLastCheck").length).toBe(0);
    expect(withClass(chain, "m-chain-step").length).toBeGreaterThan(0);
    expect(diagnostics.translates("settingsSync.diagLastCheck")).toBe(true);
    // The waiting queue is a list of operations: it belongs with the report.
    expect(screen.renders("QueuePeek")).toBe(false);
    expect(diagnostics.renders("QueuePeek")).toBe(true);
    expect(fnNamed(diagnostics, "QueuePeek")).not.toBeNull();
  });

  it("groups the actions and keeps the destructive ones apart", () => {
    const screen = detail();
    expect(screen.translates("mobile.vaultGroupConnection")).toBe(true);
    // The vault's own rows (rename, export, its sync) since the settings plan
    // of 2026-10-29 (E11): the archive went to Backup & versioning.
    expect(screen.translates("settings.sectionVault")).toBe(true);
    // Deleting the vault belongs to the danger group, not to the row that also
    // offers restoring files.
    const danger = screen.elementsOf("GroupCard").filter((g) => g.has("tone", "danger"));
    expect(danger.some((g) => g.inside().translates("mobile.vaultDelete"))).toBe(true);
  });

  it("carries its actions as rows, not as a stack of full-width buttons", () => {
    const screen = detail();
    // Nine identical buttons ended this screen, seven of them visible at once
    // for a cloud vault. What is left is the call to action a state asks for:
    // "use this vault" and "resume sync", and never both. The chain and the
    // diagnostics block of the sync page carry their own buttons — N4 answers
    // those, so the count is taken from the page this step owns: the one that
    // offers "use this vault".
    const uses = screen.translations().filter((c) => c.argsMatch("mobile.vaultUse"));
    expect(uses.length).toBeGreaterThan(0);
    for (const use of uses) {
      const page = enclosing(use.node, ts.isReturnStatement);
      expect(page, "the vault page returns its markup").toBeTruthy();
      expect(
        factsOf(use, page!).elementsOf("Button").length,
        "an action that leads somewhere is a row; a button remains only where something is triggered",
      ).toBeLessThanOrEqual(2);
    }
    expect(screen.renders("GroupCard", { tone: "danger" })).toBe(true);
    expect(screen.renders("SectionLabel", { className: "m-danger" })).toBe(true);
    // The destructive rows have to READ destructive, which was the finding:
    // "Sync trennen" was tonal and optically identical to "Umbenennen".
    const dangerous = screen.elementsOf("GroupCard").filter((g) => g.has("tone", "danger")).map((g) => withClass(g.inside(), "m-danger"));
    for (const key of ["cloudAccounts.pauseSync", "mobile.vaultDelete"]) {
      expect(dangerous.some((els) => els.some((e) => showsKey(e, key))), `${key} does not read destructive`).toBe(true);
    }
  });

  it("no longer claims the buttons were replaced while they stood there", () => {
    // The old comment described a grouping that had never happened, directly
    // above the nine buttons it claimed to have replaced. This is a rule about
    // a COMMENT, so the text is what it reads. (Its positive twin — that the
    // new comment names the chevron grammar — pinned one phrasing of a correct
    // comment and protected no behaviour; it went with R18.)
    const raw = readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8");
    expect(raw).not.toMatch(/Grouped by what they are FOR/);
  });
});

describe("the tag list and the folder list", () => {
  it("gives a nested row the same height as its parent, only indented", () => {
    const screen = M("TagsScreen.tsx");
    // A root tag stood 56px tall and its child 44 in the SAME list. The class
    // that made the difference existed for nothing else.
    expect(mobileCss().rules.filter((r) => r.selectors.some((s) => s.includes(".m-row--nested")))).toEqual([]);
    expect(withClass(screen, "m-row--nested").length + screen.stringsWhere("m-row--nested").length).toBe(0);
    expect(screen.elementsWith({ indent: "1" }).length).toBeGreaterThan(0);
  });

  it("carries both lists in groups", () => {
    for (const file of ["TagsScreen.tsx", "screens/BrowseScreen.tsx"]) {
      const screen = M(file);
      // Only the LIST: the browse screen's selection bar is a different
      // container — and neither surface builds a bare row anywhere.
      const bare = screen.elementsWith({ className: BARE_ROW }).filter((e) => !enclosing(e.node, (n) => n !== e.node && (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && factsOf(e, n).elementsWith({ className: hasClass("m-selectbar") }).some((s) => s.node === n)));
      expect(bare.map((e) => `${e.rel}:${e.line}`), `${file} still builds its own row`).toEqual([]);
      expect(screen.renders("GroupCard"), `${file} has rows outside a group`).toBe(true);
    }
  });

  it("draws the hairline between the list's children, so a wrapped row keeps it", () => {
    // The one swipeable row in the folder list lives inside its gesture
    // container. A rule on the row itself would draw after the last row and
    // miss the one before it.
    expect(declOf(UI_CSS, ".pv-grouprows > * + *", "border-top")).toBeTruthy();
    expect(declOf(UI_CSS, ".pv-grouprow", "border-bottom")).toBeUndefined();
  });

  it("draws that hairline in the card's own outline colour (E4, 2026-10-24)", () => {
    // On --border-color-light the line all but vanished against the card's
    // fill: a tester could not tell where one task ended. Both shells, every
    // grouped list; LCARS and Win95 keep their own divider.
    expect(declOf(UI_CSS, ".pv-grouprows > * + *", "border-top")).toBe("1px solid var(--border-color)");
    // A swipe row is a child of the list too; its container's own rounding must
    // not bend the line above it at both ends.
    expect(mobileCss().decl(".pv-grouprows > .m-swipe", "border-radius")).toBe("initial");
  });
});

describe("the graph surface", () => {
  const screen = () => M("screens/GraphScreen.tsx");

  it("carries three facets, not twelve chips", () => {
    // Twelve chips in a row with a hidden scrollbar: three were visible on a
    // phone and nine lay off to the right with nothing saying so.
    const bars = withClass(screen(), "m-gfilters");
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) expect(bar.inside().elementsOf("Chip").length).toBe(3);
    expect(screen().mentions("graph-facet-edges")).toBe(true);
  });

  it("names the tools instead of hiding them in chips", () => {
    const sheets = screen().elementsWith({ "data-testid": "graph-tools-sheet" });
    expect(sheets.length).toBeGreaterThan(0);
    const sheet = sheets[0].inside();
    // A chip can be selected; it cannot say "Focus, depth 2".
    for (const key of ["graph.focusO", "graph.replay", "graph.heatmap", "graph.selectMode", "graph.cleanupTitle", "graph.exportSvg"]) {
      expect(sheet.mentions(key), `${key} is not a named row`).toBe(true);
    }
    expect(sheet.renders("Row")).toBe(true);
  });

  it("says what the map holds, and calls it what the target picture calls it", () => {
    const s = screen();
    const subtitles = s.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(subtitles.some((v) => fedBy(s, v, (f) => f.translates("graph.edgeCount")))).toBe(true);
  });

  it("carries ONE magnifier over the filter field", () => {
    // The field draws its own; the one that stood beside it was the second
    // lens. (The old pin read the `.m-sheet-inputrow` the field sat in; the
    // field left that row in N9.5, and the pin then read nothing at all.)
    const s = screen();
    expect(s.renders("SearchField")).toBe(true);
    expect(s.renders("Search")).toBe(false);
  });

  it("offers something in its empty state", () => {
    expect(screen().mentions("graph-empty-retry")).toBe(true);
  });
});

describe("the databases hub", () => {
  it("is a group, like every other run of related rows", () => {
    // Found by the FIRST full capture (Z1): `base-pinboard` reaches its .base
    // by clicking a row HERE, so when N3 gave the navigator's rows their new
    // shape and missed this list, the pinboard went dark in all five themes —
    // and nothing said so, because nobody had run every surface at once.
    const hub = M("screens/DatabasesScreen.tsx");
    expect(hub.renders("GroupCard")).toBe(true);
    expect(hub.renders("RowList")).toBe(true);
    expect(hub.elementsWith({ className: "m-row" }).length, "a loose .m-row is the shape this replaced").toBe(0);
  });
});

describe("empty states", () => {
  const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");

  it("never claims a shipped feature does not exist", () => {
    // Search, databases and sync are all shipped; what the three surfaces were
    // missing is the search index, and all three said "coming in a later
    // step". The key that said it is gone, so it cannot come back by copy.
    for (const lang of ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"]) {
      const dict = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as Record<string, Record<string, string>>;
      expect(dict.mobile.comingSoon, `${lang} still carries the promise`).toBeUndefined();
      expect(dict.mobile.needsIndex, `${lang} has no honest sentence`).toBeTruthy();
    }
    for (const [file, testId] of [
      ["screens/SearchScreen.tsx", "search-needs-index-retry"],
      ["screens/base/BaseScreen.tsx", "base-needs-index-retry"],
      ["AddVaultScreen.tsx", "addvault-needs-index-retry"],
    ] as const) {
      const surface = M(file);
      expect(surface.mentions("mobile.comingSoon"), `${file} still promises later`).toBe(false);
      expect(surface.mentions(testId), `${file} has no retry`).toBe(true);
      expect(surface.translates("mobile.needsIndex")).toBe(true);
    }
  });

  it("offers the one action the surface can keep", () => {
    // 17 of 22 — every state whose surface CAN be filled from where it stands.
    const expected: Array<[string, string]> = [
      ["screens/TasksScreen.tsx", "tasks-empty-new"],
      ["screens/DatabasesScreen.tsx", "databases-empty-new"],
      ["screens/base/BaseScreen.tsx", "base-empty-new"],
      ["screens/NoteScreen.tsx", "note-missing-back"],
      ["screens/SearchScreen.tsx", "search-instead"],
      ["screens/MailListScreen.tsx", "mail-error-retry"],
      ["screens/MailListScreen.tsx", "mail-empty-showall"],
      ["screens/MailMessageScreen.tsx", "mail-message-retry"],
      ["screens/CleanupScreen.tsx", "cleanup-mentions-scan"],
      ["components/SplitPlaceholder.tsx", "split-empty-new"],
    ];
    for (const [file, testId] of expected) {
      expect(M(file).mentions(testId), `${file} lacks ${testId}`).toBe(true);
    }
  });

  it("keeps a success state actionless and says why", () => {
    // "No orphans found" is the answer, not a gap: an action there would have
    // to invent work. The two cleanup successes and the version log are the
    // named exceptions; they must stay bare so the rule keeps its meaning.
    for (const [file, key] of [
      ["screens/CleanupScreen.tsx", "graph.cleanupNoOrphans"],
      ["components/VersionsPanel.tsx", "versions.empty"],
    ] as const) {
      const states = M(file).elementsOf("EmptyState").filter((e) => e.inside().translates(key));
      expect(states.length, `${file}: the empty state saying ${key} is gone`).toBeGreaterThan(0);
      for (const s of states) expect(s.has("action"), `${s.rel}:${s.line} offers an action on a success`).toBe(false);
    }
  });

  it("names the gesture where no button can make one", () => {
    // A bookmark is set ON a note, a tag written IN one — neither surface that
    // LISTS them can produce one, so both explain instead of offering.
    const de = JSON.parse(readFileSync(join(LOCALES, "de.json"), "utf8")) as Record<string, Record<string, string>>;
    expect(de.mobile.noBookmarks).toMatch(/Lesezeichen-Symbol/);
    expect(de.mobile.noTags).toMatch(/#/);
    // And the desktop's own sidebar strings stay what they were.
    expect(de.sidebar.noBookmarks).not.toMatch(/tippe/i);
  });

  it("says where you are and in what state, where nothing else can", () => {
    // N5.1 put the subtitle where the target picture has it; these three are
    // the surfaces that were still carrying the finding.
    const tasks = M("screens/TasksScreen.tsx");
    const taskSubtitles = tasks.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(taskSubtitles.some((v) => fedBy(tasks, v, (f) => f.translates("tasks.openCount")) && fedBy(tasks, v, (f) => f.translates("tasks.dueCount")))).toBe(true);

    // The calendar's period is a BUTTON (the date jump, plan Kalender
    // 2026-09-10, P3) BETWEEN the arrows that move it (feedback 2026-10-29).
    // It once left the toolbar because five controls beside it cut a German
    // weekday date to "Sonnt…"; sync moved up next to search and the accounts
    // shortcut went, which is the room it has now.
    const cal = M("screens/PimCalendarScreen.tsx");
    const periods = withClass(cal, "m-pimbar-period");
    expect(periods.length).toBeGreaterThan(0);
    expect(periods.every((p) => p.tag === "button" || p.tag === "Button"), "the period is a button").toBe(true);
    // In the bar, in this order: back, the period (written in place or held
    // in a local), forward. The order IS the rule.
    const bars = withClass(cal, "m-pimbar").filter((b) => ts.isJsxElement(b.node));
    const between = bars.some((bar) => {
      const kids = (bar.node as ts.JsxElement).children.map((k) => factsOf(bar, k));
      const holdsPeriod = (k: Facts) => withClass(k, "m-pimbar-period").length > 0 || fedBy(cal, k, (f) => withClass(f, "m-pimbar-period").length > 0, 1);
      const left = kids.findIndex((k) => k.renders("ChevronLeft"));
      const period = kids.findIndex(holdsPeriod);
      const right = kids.findIndex((k) => k.renders("ChevronRight"));
      return left > -1 && left < period && period < right;
    });
    expect(between, "the period does not stand between the arrows").toBe(true);
    const calSubtitles = cal.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(calSubtitles.some((v) => fedBy(cal, v, (f) => withClass(f, "m-pimbar-period").length > 0)), "the period is the app bar's subtitle again").toBe(false);
    expect(cal.uses("CalendarCog"), "a toolbar shortcut into the settings").toBe(false);

    expect(M("screens/ImportWizardScreen.tsx").translates("mobile.stepOf")).toBe(true);
  });

  it("counts in every plural category the language has", () => {
    // A missing category is silent: i18next falls through to `_other` and the
    // sentence is merely wrong, never loud. fr/es/it/pt-BR need `many` for
    // large numbers, pl needs few AND many.
    const CATS: Record<string, string[]> = {
      en: ["one", "other"], de: ["one", "other"], nl: ["one", "other"],
      fr: ["one", "many", "other"], es: ["one", "many", "other"],
      it: ["one", "many", "other"], "pt-BR": ["one", "many", "other"],
      pl: ["one", "few", "many", "other"], ja: ["other"], "zh-CN": ["other"],
    };
    for (const [lang, cats] of Object.entries(CATS)) {
      const dict = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as Record<string, Record<string, string>>;
      for (const key of ["openCount", "dueCount"]) {
        for (const cat of cats) {
          expect(dict.tasks[`${key}_${cat}`], `${lang} lacks ${key}_${cat}`).toBeTruthy();
        }
      }
      expect(dict.mobile.stepOf).toMatch(/\{\{n\}\}/);
      expect(dict.mobile.stepOf).toMatch(/\{\{total\}\}/);
    }
  });

  it("sits on the card surface rather than loose on the page", () => {
    const css = mobileCss();
    expect(css.decl(".m-page .pv-empty", "border")).toBeTruthy();
    expect(css.decl(".m-page .pv-empty", "border-radius")).toBe("var(--radius-lg)");
    expect(css.decl(".m-page .pv-empty", "background")).toBe("var(--surface-container)");
  });
});

describe("the navigation capsule and the FAB", () => {
  const theme = (name: string) => styles(`packages/ui/src/themes/${name}.css`);
  /** All declarations of a selector, merged (wherever its rules stand at the top level). */
  const decls = (selector: string) => mobileCss().rulesFor(selector).flatMap((r) => r.decls);

  it("gives the capsule the material that makes it read as floating", () => {
    // N1.1 took the bar out of the flow; without glass, an edge and one
    // elevation step it stayed an opaque slab hovering over content, which
    // reads as a lid rather than as something above the page.
    const css = mobileCss();
    const capsule = ".m-tabbar:not(.m-tabbar--rail)";
    expect(css.decl(capsule, "background")).toBe("var(--surface-glass)");
    expect(css.decl(capsule, "backdrop-filter")).toBe("blur(var(--glass-blur))");
    expect(css.decl(capsule, "border")).toBe("1px solid var(--border-color-light)");
    expect(css.decl(capsule, "box-shadow")).toBe("var(--shadow-2)");
    // The rail is a column of the layout, not a floating thing.
    expect(decls(".m-tabbar--rail").filter(([p, v]) => p === "backdrop-filter" || v.includes("--surface-glass"))).toEqual([]);
  });

  it("keeps the rail out from under the status bar", () => {
    // The capsule never needed a top inset — it floats at the BOTTOM. A rail
    // runs the full height, so without this its first icon sits under the
    // status bar, and on a notched tablet under the camera (finding 2).
    // The inset is read through the one token since 2026-10-06 (see the
    // safe-area guard at the end of this file), no longer from the environment.
    const padding = decls(".m-tabbar--rail").filter(([p]) => /^padding(-|$)/.test(p)).map(([, v]) => v).join(" ");
    expect(padding).toMatch(/var\(--m-safe-top\)/);
    expect(padding).toMatch(/env\(safe-area-inset-bottom\)/);
  });

  it("lets a theme whose material is opaque win the cascade", () => {
    // mobile.css loads AFTER the themes, so a theme rule at the same
    // specificity would silently lose its material to the capsule's. Both flat
    // themes therefore carry the same :not() qualifier — and pin the token.
    for (const name of ["lcars", "win95"]) {
      const rules = theme(name).rules;
      const all = rules.flatMap((r) => r.decls);
      expect(all.some(([p]) => p === "--surface-glass"), `${name} does not pin the glass`).toBe(true);
      expect(all.some(([p, v]) => p === "--glass-blur" && v === "0px"), `${name} keeps a blur`).toBe(true);
      expect(rules.some((r) => r.selectors.some((s) => s.includes(".m-tabbar:not(.m-tabbar--rail)"))), `${name}'s bar rule would lose the cascade`).toBe(true);
    }
  });

  it("pairs the active pill's fill with its own text tone", () => {
    // The design language's rule, and the target picture's: the container fill
    // and --on-accent-container are a PAIR. The raw accent on the container is
    // what makes Win95's solid navy swallow its own label.
    expect(mobileCss().decl(".m-tab.is-active .m-tab-pill", "color")).toBe("var(--on-accent-container)");
  });

  it("lifts the FLOATING fab without moving the desktop's", () => {
    expect(mobileCss().decl(".m-fab-float", "box-shadow")).toBe("var(--shadow-2)");
    // The shared primitive keeps the resting step: the desktop's fab sits in a
    // pane, and this package is not allowed to move it.
    expect(declOf(UI_CSS, ".pv-fab", "box-shadow")).toBe("var(--shadow-1)");
  });
});

describe("touch targets", () => {
  /** The classes the audit measured under the platform floor (44 px iOS HIG /
   *  48 dp Material). A finger does not get smaller because a control looks
   *  tidy at 30. */
  const FLOOR = [
    ".m-cattab",
    ".m-colorgrid-free",
    ".m-cal-today",
    ".m-cal-day",
    ".m-mboxline",
    ".m-hail-toggle",
  ];
  const heightOf = (selector: string) =>
    mobileCss()
      .rulesFor(selector)
      .flatMap((r) => r.decls)
      .filter(([p]) => p === "height" || p === "min-height")
      .map(([, v]) => v);

  it("gives every measured target the platform floor", () => {
    for (const cls of FLOOR) {
      expect(mobileCss().has(cls), `${cls} is gone`).toBe(true);
      expect(heightOf(cls), `${cls} is below the touch floor`).toContain("var(--touch-sm)");
    }
  });

  it("keeps one row height per kind of list", () => {
    // The audit counted nine row heights: 76 / 56 / 56 / 52 / 48 / 44 / 40 / 26
    // / 0. What is left is one token per KIND — a list row, a sheet row, a mail
    // row — and no spelled-out twin of any of them.
    for (const cls of [".m-row", ".m-row-main"]) {
      expect(mobileCss().decl(cls, "min-height"), `${cls} spells its own height`).toBe("var(--touch-row)");
    }
  });

  it("takes the floor from the token, never from a number", () => {
    // 44 spelled out is the same value until the density changes it, and then
    // it is the one control that did not move.
    const spelled = mobileCss()
      .rules.flatMap((r) => r.decls.filter(([p, v]) => /height$/.test(p) && /^4[48]px\b/.test(v)).map(([p, v]) => `${r.selectors.join(", ")} { ${p}: ${v} }`));
    expect(spelled).toEqual([]);
  });
});

describe("the type scale", () => {
  it("leaves no font size off the scale", () => {
    // 42 raw sizes in 19 steps bypassed the touch typography, which raises the
    // chrome one notch for a phone's reading distance — so those texts stayed
    // at desktop size on a phone. The budget entry is gone, not lowered.
    const raw = mobileCss()
      .rules.flatMap((r) => r.decls.filter(([p, v]) => p === "font-size" && /^[0-9.]+(?:px|rem)\b/.test(v)).map(([, v]) => `${r.selectors.join(", ")}: ${v}`));
    expect(raw).toEqual([]);
  });

  it("changes ONE property between a root bar and a pushed one", () => {
    // Size, weight, tracking and line height all changed at once — the very
    // fault the redesign held against the old header pair. The tracking rides
    // with the size because it is optical compensation, not a decision.
    const large = mobileCss().rules.filter((r) => r.at.length === 0 && r.selectors.some((s) => s.includes(".m-appbar--lg") && s.includes(".m-appbar-ttl h1")));
    expect(large.length).toBeGreaterThan(0);
    const props = large.flatMap((r) => r.decls.map(([p]) => p));
    expect(props).toContain("--m-title");
    expect(props).toContain("--m-title-track");
    expect(props.filter((p) => p === "font-weight" || p === "line-height")).toEqual([]);
  });

  it("names the glyph sizes instead of bending them onto the text scale", () => {
    // An emoji, a document icon and a close cross are pictograms: how large
    // they are drawn is not a typographic step.
    const declared = new Set(mobileCss().rules.flatMap((r) => r.decls.map(([p]) => p)));
    for (const name of ["--m-glyph-emoji", "--m-glyph-doc", "--m-glyph-close"]) {
      expect(declared.has(name), `${name} missing`).toBe(true);
    }
  });

  it("gives the app bar a subtitle where the screen already knows the answer", () => {
    // The target picture uses it on 23 of 42 bars ("where am I, in what
    // state"); the app used it on 1 of 34.
    const subtitlesOf = (rel: string) => {
      const s = M(rel);
      return { s, values: s.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null) };
    };
    const nav = subtitlesOf("screens/NavigatorScreen.tsx");
    expect(nav.values.some((v) => fedBy(nav.s, v, (f) => f.calls("useSyncSubtitle"))), "NavigatorScreen: the sync state").toBe(true);
    // Today: the day it shows, as the button into the date jump.
    const today = subtitlesOf("screens/TodayScreen.tsx");
    expect(today.values.some((v) => v.renders("button") && fedBy(today.s, v, (f) => f.callsOf("DateTimeFormat").length > 0)), "TodayScreen: the date").toBe(true);
    // A note: the folder it lives in, read from its path.
    const note = subtitlesOf("screens/NoteScreen.tsx");
    expect(note.values.some((v) => fedBy(note.s, v, (f) => f.calls("split", "/"))), "NoteScreen: the folder").toBe(true);
    // The vault: its cloud, by the shared family name.
    const vault = subtitlesOf("VaultDetailScreen.tsx");
    expect(vault.values.some((v) => fedBy(vault.s, v, (f) => f.calls("familyLabel"))), "VaultDetailScreen: the provider").toBe(true);
  });

  it("spells a cloud provider once, in the shared table", () => {
    // The vault detail carried its own provider map, which is how the phone
    // ended up with two spellings of the same cloud on two surfaces.
    const detail = M("VaultDetailScreen.tsx");
    expect(detail.propertiesOf("webdav").filter((p) => /^["'`]WebDAV/.test(p.value.getText(p.file)))).toEqual([]);
    for (const f of [detail, M("components/syncSubtitle.ts")]) {
      expect(f.calls("familyLabel", /^familyOfSyncProvider\(/), f.files[0]).toBe(true);
    }
  });
});

describe("the cloud accounts screen", () => {
  const screen = () => M("screens/CloudAccountsScreen.tsx");

  it("groups by account, not by service", () => {
    const s = screen();
    // Three stores, one row each, titled with the service — a Google account
    // with files, calendar and mail stood there three times and never said
    // "Google". The fold is the shared identity rule, and the service names
    // move to their own line. It lives in ONE place because the overview and
    // the destination behind its chevron must agree on what an account is.
    expect(M("services/cloudAccountCards.ts").uses("identityKey")).toBe(true);
    expect(s.calls("loadAccountCards")).toBe(true);
    // The subtitle NAMES THE PROVIDER — by intent since 2026-08-19, when the
    // files card gained the vault name as a second part.
    expect(s.elementsWith({ subtitle: true }).some((e) => attrValue(e, "subtitle")!.calls("familyLabel", /\.family$/))).toBe(true);
    // The services of the account on their own, indented line.
    expect(s.elementsOf("Row").some((r) => r.has("indent", "1") && !!attrValue(r, "title") && withClass(attrValue(r, "title")!, "m-acctsub").length > 0)).toBe(true);
    expect(s.elementsWith({ className: BARE_ROW }).length, "still builds its own row").toBe(0);
    expect(s.renders("GroupCard")).toBe(true);
  });

  it("names the provider from the shared table, not from a second copy", () => {
    expect(exportsName(U("lib/cloudAccountsLabels.ts", true), "familyLabel")).toBe(true);
    expect(screen().uses("familyLabel")).toBe(true);
    // The desktop owned the family names, so the phone had none at all.
    const desktopShared = code("apps/desktop/src/components/settings/cloudAccountsShared.tsx", { alone: true });
    expect(desktopShared.text).not.toMatch(/case ["'`]microsoft["'`]:/);
  });

  it("shows each account's ONE state and leaves its action to the account page", () => {
    const s = screen();
    // Plan "Verbinden", V2: a row names the state of the account's own sign-in;
    // the button that fixes it is the head of the account page - one place,
    // the same in both shells.
    expect(withClass(s, "pv-acct-state").length).toBeGreaterThan(0);
    expect(s.calls("accountStateOf", /\.signIn$/)).toBe(true);
    expect(s.mentions("cloudacct-signin-again") || s.uses("beginMobileSignIn")).toBe(false);
  });

  it("leads into the account, not into the list of a service", () => {
    const s = screen();
    const detail = M("screens/CloudAccountDetailScreen.tsx");
    const routes = M("routes.tsx");
    // The chevron promised THIS account and opened every calendar account
    // there is (E4). The detail names the services and hands each one on to
    // the screen that owns it.
    expect(s.calls("onOpenAccount", /\.key$/)).toBe(true);
    expect(s.uses("onOpenCalendarAccounts") || s.uses("onOpenMailAccounts")).toBe(false);
    expect(objectsWith(routes, { kind: "cloudaccount", path: true }).length).toBeGreaterThan(0);
    expect(detail.calls("loadAccountCards")).toBe(true);
    expect(detail.elementsWith({ "data-testid": /^`cloudacct-service-\$\{.+\}`$/ }).length).toBeGreaterThan(0);
    // ...and each service of THIS account leads to this account's page of it (plan "Verbinden", V3).
    expect(detail.calls("onOpenService", true, /\.service$/)).toBe(true);
    expect(objectsWith(routes, { kind: "accountservice", path: /^`\$\{.+\}:\$\{.+\.key\}`$/ }).length).toBeGreaterThan(0);
  });

  it("lets the wizard step out of the way once it has handed over", () => {
    // Back from the connect form returned to a provider list the user was
    // done with, two screens away from the account they had just made.
    //
    // This test used to demand `c.pop();` — the MECHANISM rather than the
    // outcome — and that mechanism was broken: `pop` asks about unsaved input
    // first and therefore lands after the `push` on the next line, so the tap
    // opened the form and immediately closed it again. Tapping "Files",
    // "Calendar" or "Mail" did nothing on either platform (#47), and this
    // guard held the fault in place. It now asks for the result: one atomic
    // replace, and no pop in this handler at all.
    const wizard = M("routes.tsx").propertiesOf("cloudconnect").map((p) => p.inside());
    expect(wizard.length).toBeGreaterThan(0);
    for (const w of wizard) {
      expect(w.callsOf("replace").some((c) => !!c.args[0] && ts.isObjectLiteralExpression(c.args[0]))).toBe(true);
      expect(w.calls("pop")).toBe(false);
    }
  });

  it("puts adding an account in the app bar", () => {
    expect(screen().elementsOf("AppBar").some((b) => b.inside().mentions("cloudacct-connect"))).toBe(true);
  });
});

describe("the settings surfaces", () => {
  const FILES = [
    "SettingsScreen.tsx",
    "screens/SettingsAreaScreens.tsx",
    "screens/JournalAreaScreen.tsx",
    "screens/AppearanceScreen.tsx",
    "screens/BehaviorAreaScreen.tsx",
    "screens/MaintenanceAreaScreen.tsx",
    "screens/SecurityAreaScreen.tsx",
    // AI & automation in both worlds (plan KI-Harness §19.1).
    "screens/AiSettingsScreen.tsx",
    "screens/AiPolicyScreen.tsx",
    "screens/SyncChainScreen.tsx",
    "screens/SyncDiagnosticsScreen.tsx",
    "screens/MailAccountsScreen.tsx",
    "screens/PimAccountsScreen.tsx",
    "components/TemplateRules.tsx",
    // A vault, a cloud account and a mail rule are settings surfaces too: they
    // are reached from the same place and read as the same page.
    "screens/VaultsScreen.tsx",
    "screens/CloudAccountsScreen.tsx",
    "screens/CloudAccountDetailScreen.tsx",
    "screens/CloudConnectScreen.tsx",
    "screens/MailRuleScreen.tsx",
  ];

  // The bare-row and field rules read the PAGE itself: a sheet the page opens
  // (a deleted-files list, a hailing form) is a surface of its own with the
  // sheet grammar, not a block of this page.
  it("carry their rows in groups, with one heading dialect", () => {
    for (const file of FILES) {
      const screen = M(file, true);
      // The class itself, not a prefix — `m-row-note` is a label inside a row.
      expect(screen.elementsWith({ className: BARE_ROW }).map((e) => `${e.rel}:${e.line}`), `${file} still builds its own row`).toEqual([]);
      expect(screen.elementsWith({ className: "m-sectionlabel" }).map((e) => `${e.rel}:${e.line}`), `${file} still has the old heading`).toEqual([]);
      expect(screen.renders("GroupCard"), `${file} has rows outside a group`).toBe(true);
    }
  });

  /**
   * The two rules the 2026-08-15 feedback round measured, as guards.
   *
   * A settings page had up to three left text edges at once, because a field
   * (`.m-field`) and a hint (`.m-hint--inset`) each carried an edge of their
   * own beside the card's. And the spacing between blocks was whatever margins
   * the blocks happened to bring, which is how the templates folder ended up
   * flush against the card below it.
   */
  it("carries one rhythm, owned by the page rather than by its children", () => {
    for (const file of FILES) {
      // A component contributes rows to a page that already has the container.
      if (file.startsWith("components/")) continue;
      expect(withClass(M(file), "m-settings").length, `${file} stacks its blocks on their own margins`).toBeGreaterThan(0);
    }
  });

  it("puts a typed setting IN the card instead of on an edge of its own", () => {
    for (const file of FILES) {
      expect(M(file, true).elementsWith({ className: "m-field" }).map((e) => `${e.rel}:${e.line}`), `${file} still has a free-standing field`).toEqual([]);
    }
  });

  it("says what maintenance DOES rather than restating it underneath", () => {
    const screen = M("screens/MaintenanceAreaScreen.tsx");
    // Three cards each carried a bold line, a sentence and a full-width button.
    // The sentences restated their own titles and truncated mid-word in a row —
    // a row's second line is a short STATE, not prose.
    // Since 2026-10-29 what a row DOES may stand behind its info button — never
    // as its second line.
    const subtitles = screen.elementsWith({ subtitle: true }).map((e) => attrValue(e, "subtitle")!);
    for (const key of ["settings.rebuildIndexDesc", "settings.deletedFilesDesc"]) {
      expect(subtitles.some((v) => v.translates(key)), `${key} is a second line`).toBe(false);
    }
    expect(screen.uses("step3Hint") || screen.mentions("step3Hint")).toBe(false);
    expect(screen.elementsWith({ title: true }).some((e) => attrValue(e, "title")!.translates("settings.rebuildIndexAction"))).toBe(true);
    // The one thing the second line is good for here: that it is running.
    expect(
      screen.elementsWith({ subtitle: true }).some((e) => {
        const v = e.attr("subtitle")!.initializer;
        const x = v && ts.isJsxExpression(v) ? v.expression : undefined;
        return !!x && ts.isConditionalExpression(x) && factsOf(e, x.whenTrue).translates("settings.rebuildIndexRunning");
      }),
    ).toBe(true);
  });
});

describe("the security area", () => {
  it("carries its runs as grouped rows, not as loose lines under a heading", () => {
    // The page itself; the publish sheet it opens is a sheet with its own rows.
    const screen = M("screens/SecurityAreaScreen.tsx", true);
    // Eleven static lines and seven buttons stood directly on the page: a
    // heading, then rows with nothing around them, so nothing said where one
    // group ended and the next began.
    expect(screen.elementsWith({ className: /^`?m-row/ }).map((e) => `${e.rel}:${e.line}`)).toEqual([]);
    expect(screen.elementsWith({ className: "m-sectionlabel" }).length).toBe(0);
    expect(screen.elementsOf("GroupCard").length).toBeGreaterThanOrEqual(8);
    // Quarantined artefacts are the one run that argues rather than informs.
    // They live in their own list now (finding 2026-09-03): groups with
    // actions, the desktop card's twin, warn-toned while a group is open.
    expect(screen.renders("QuarantineList")).toBe(true);
    expect(M("components/QuarantineList.tsx").renders("GroupCard", { tone: /\? "warn" : undefined$/ })).toBe(true);
    // Unlocking is part of the STATUS, so it sits with it and above the area
    // switch rather than below it. The order on the page is the rule.
    const page = M("screens/SecurityAreaScreen.tsx", true);
    const statusAt = page.translations("workspaceSecurity.currentStatus").map(startOf);
    expect(statusAt.length, "the page shows its status").toBeGreaterThan(0);
    const status = Math.min(...statusAt);
    const after = (xs: number[]) => xs.filter((x) => x > status).sort((a, b) => a - b)[0] ?? -1;
    const unlock = after(page.translations().filter((c) => c.argsMatch("workspaceSecurity.unlock")).map(startOf));
    // The way into the second level (settings plan 2026-10-29, E12) replaced the tab strip.
    const areaSwitch = after(page.stringsWhere(/^security-open-/).map(startOf));
    expect(unlock).toBeGreaterThan(-1);
    expect(areaSwitch).toBeGreaterThan(-1);
    expect(unlock).toBeLessThan(areaSwitch);
  });
});

describe("the scheduled vault archive", () => {
  const svc = () => M("services/vaultBackup.ts");
  /** Names the module imports from a package (static imports). */
  const importedFrom = (rel: string, pkg: string): string[] =>
    M(rel, true).roots[0].file.statements.flatMap((s) =>
      ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === pkg && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)
        ? s.importClause.namedBindings.elements.map((e) => (e.propertyName ?? e.name).text)
        : [],
    );

  it("prunes and names by the shared rules, not its own", () => {
    const shared = importedFrom("services/vaultBackup.ts", "@plainva/ui");
    for (const rule of ["selectZipsToDelete", "availableZipFileName", "shouldRunZip"]) {
      expect(shared, `${rule} is not the shared one`).toContain(rule);
      expect(svc().calls(rule), rule).toBe(true);
    }
  });

  it("writes where the OS will not delete it", () => {
    // Directory.Cache is emptied by the system; an archive the system may
    // remove is not an archive.
    expect(readsOf(svc(), "Directory.Documents").length).toBeGreaterThan(0);
    expect(readsOf(svc(), "Directory.Cache").length).toBe(0);
  });

  it("prunes only after the new archive exists", () => {
    // Deleting first leaves a window where a failed write means one backup
    // fewer than promised. Measured inside the function that does both, not
    // from the file start — the import line names the pruner long before it
    // is used. The archive is published (renamed into place) before anything
    // old goes; the order of the three calls is the rule.
    const runs = innermost(svc(), (f) => f.calls("streamVaultZip") && f.calls("selectZipsToDelete"));
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      const written = firstCall(run, "streamVaultZip");
      const published = firstCall(run, "Filesystem.rename");
      const pruned = firstCall(run, "selectZipsToDelete");
      expect(written).toBeGreaterThan(-1);
      expect(published).toBeGreaterThan(written);
      expect(published).toBeLessThan(pruned);
    }
  });

  it("packs the same contents as the manual export", () => {
    expect(svc().calls("streamVaultZip")).toBe(true);
    const exp = M("services/vaultExport.ts");
    expect(exportsName(exp, "streamVaultZip")).toBe(true);
    // …and the manual export itself streams through it.
    const others = exp.functionsWhere((f) => f.calls("streamVaultZip")).filter((f) => nameOfFn(f) !== "streamVaultZip");
    expect(others.length).toBeGreaterThan(0);
  });

  it("is a catch-up, not a clock", () => {
    // A phone gets no background timer; the check runs when the app is in
    // front, and the shell must not carry that feature block itself.
    expect(M("services/useBackupSchedule.ts").mentions("m-backup-due")).toBe(true);
    const app = M("App.tsx");
    expect(app.calls("useBackupSchedule")).toBe(true);
    expect(M("App.tsx", true).calls("backupIfDue")).toBe(false);
  });
});

/**
 * The two security wizards (S37).
 *
 * Both hold key material that exists only in memory until the last step, and
 * both destroy it when they are left. Until now they answered that differently:
 * the workspace wizard asked before leaving, the settings-sync wizard did not —
 * and it lived in a bottom sheet, which the plan reserves for a single decision,
 * never for a multi-step flow with the highest stakes in the app.
 */
describe("the security wizards", () => {
  const shell = () => M("screens/SecurityWizardScreen.tsx");

  it("run as their own destination, so the bar cannot swallow a draft", () => {
    const nav = M("navigation.ts", true);
    const kinds = nav.declarations().filter((d) => d.name === "INPUT_KINDS");
    expect(kinds.length).toBe(1);
    expect(kinds[0].init.saysExactly("securitywizard")).toBe(true);
  });

  it("both ask before they throw the key away", () => {
    const src = shell();
    expect(src.calls("useLeaveGuard")).toBe(true);
    // The draft must be zeroed on the way out, not merely forgotten.
    expect(src.callsOf(/(^|\.)discardPrepared\w*$/).length).toBeGreaterThan(0);
  });

  it("is one wizard shell, not two shapes for the same job", () => {
    const src = shell();
    // Identity/recovery/activate for the workspace, passphrase/recovery/activate
    // for the settings key: same three beats, one component.
    expect(withClass(src, "m-setupsteps").length).toBeGreaterThan(0);
    expect(src.saysExactly("workspace")).toBe(true);
    expect(src.saysExactly("encryption")).toBe(true);
    // The sheet it replaces is gone; a wizard in a sheet is the pattern the
    // plan forbids.
    expect(existsSync(join(SRC, "components/EncryptionSetupSheet.tsx"))).toBe(false);
  });

  it("shows the sweep it can measure and admits the one it cannot", () => {
    const src = shell();
    // The workspace activation re-encrypts every file and reports counts; the
    // settings key is two writes and has nothing to count. A fake percentage
    // for the second would be a lie told by a progress bar.
    expect(src.uses("onProgress")).toBe(true);
    expect(withClass(src, "m-progress").length).toBeGreaterThan(0);
  });
});

/**
 * Managing shares from the phone (S38, decision E8).
 *
 * The security area could LIST members, groups, slices and publications and
 * then said, in as many words, "manage on the desktop app". Every operation it
 * was missing already existed in the shared core — the phone simply never
 * called it. The three the plan once held back (rekey, ownership transfer,
 * decommission) have since shipped on mobile as well, so what these assertions
 * guard is no longer their ABSENCE but their shape: decommission stays behind a
 * typed confirmation. Comment corrected 2026-08-20 — it still described the old
 * boundary while the test below already checked the new one.
 */
describe("managing shares from the phone", () => {
  const svc = () => M("services/mobileWorkspaceSecurity.ts");
  const screen = () => M("screens/SecurityAreaScreen.tsx");
  /** The functions that publish, apply and persist a policy change — in that order (whatever they are called). */
  const committers = () =>
    innermost(svc(), (f) => f.calls("publishWorkspaceGovernanceUpdate") && f.calls("applyWorkspaceGovernanceUpdate") && f.calls("persistMobileWorkspaceRuntime")).filter((f) => {
      const published = firstCall(f, "publishWorkspaceGovernanceUpdate");
      const applied = firstCall(f, "applyWorkspaceGovernanceUpdate");
      const persisted = firstCall(f, "persistMobileWorkspaceRuntime");
      return published < applied && applied < persisted;
    });
  const committerNames = () => committers().map(nameOfFn).filter((n): n is string => !!n);

  it("uses the shared governance calls rather than a second implementation", () => {
    const s = svc();
    for (const call of ["inviteWorkspaceMember", "createWorkspaceGroup", "createWorkspaceSlice", "assignWorkspaceRole"]) {
      expect(s.calls(call), call).toBe(true);
    }
  });

  it("publishes, applies and persists — in that order, through ONE committer", () => {
    // A policy change that is applied locally but never published leaves this
    // device believing something the workspace does not know; one that is
    // published but never persisted is lost on the next start. Four copies of
    // that sequence would be four chances to get it wrong, so there is one —
    // and every operation has to go through it.
    const names = committerNames();
    expect(names.length, "no function publishes, applies and persists in that order").toBeGreaterThan(0);
    for (const fn of ["inviteMobileWorkspaceMember", "createMobileWorkspaceGroup", "createMobileWorkspaceSlice", "assignMobileWorkspaceRole"]) {
      expect(exportsName(svc(), fn), fn).toBe(true);
      const body = fnNamed(svc(), fn)!;
      expect(names.some((n) => body.calls(n)), `${fn} does not go through the committer`).toBe(true);
      // …and none of them may publish on their own path around it.
      expect(body.calls("publishWorkspaceGovernanceUpdate"), fn).toBe(false);
    }
  });

  it("only lets the phone decommission behind a typed confirmation", () => {
    // Two of the three exceptions are still desktop-only (E8); S10 and S11 move
    // them. Decommission arrived with S9 — the simplest of the three, and the
    // only one that comes up in ordinary use — so the guard changed from "this
    // call must not appear" to "it appears, and only behind a confirmation".
    expect(exportsName(svc(), "decommissionMobileWorkspace")).toBe(true);

    const handlers = innermost(screen(), (f) => f.calls("leaveWorkspaceStep", undefined, "decommission"));
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) {
      // The question carries the cloud-copy sentence AND the vault's name: both
      // are things people read too late if they stand under the row instead.
      expect(h.translates("workspaceSecurity.decommissionConfirm")).toBe(true);
      expect(h.translates("workspaceSecurity.decommissionTypeName")).toBe(true);
      const asked = firstCall(h, "mPrompt");
      const done = firstCall(h, "leaveWorkspaceStep", undefined, "decommission");
      expect(asked).toBeGreaterThan(-1);
      expect(done).toBeGreaterThan(asked);
      // …and between them there is a way out that the typed NAME decides, so a
      // mis-tap cannot reach the call: a comparison with what was typed, ending
      // in a return.
      const answers = h.bindings("mPrompt");
      const exits = h.conditionals().filter((c) => {
        const at = startOf(c.at);
        const node = c.at.node;
        return at > asked && at < done && ts.isIfStatement(node) && /[!=]==?/.test(c.test.text) && answers.some((a) => c.test.uses(a)) && factsOf(c.at, node.thenStatement).text.includes("return");
      });
      expect(exits.length, "no exit that the typed name decides").toBeGreaterThan(0);
    }
  });

  it("hands ownership over only after the new recovery set left the app", () => {
    // S10: ownership and the RECOVERY set move together. If the replacement
    // package is published after the switch, a workspace whose new owner later
    // loses their devices cannot be recovered by anyone — so the order here is
    // the property, not the call.
    const prepare = fnNamed(svc(), "prepareMobileWorkspaceOwnerTransfer");
    expect(prepare).not.toBeNull();
    // Prepare BUILDS, it must not publish — until activation this device owns
    // the workspace and an abandoned attempt has to leave no trace.
    expect(prepare!.calls("transferWorkspaceOwnership")).toBe(true);
    expect(prepare!.property("replacement")).toBe(true);
    expect(prepare!.callsOf(/(^|\.)publishWorkspace\w*$/).length).toBe(0);

    const handlers = innermost(screen(), (f) => f.calls("activateMobileWorkspaceOwnerTransfer"));
    expect(handlers.length).toBeGreaterThan(0);
    for (const h of handlers) {
      const asked = firstCall(h, "mConfirm");
      const shares = [firstCall(h, "navigator.share"), firstCall(h, "click")].filter((x) => x > -1);
      const shared = shares.length ? Math.min(...shares) : -1;
      const activated = firstCall(h, "activateMobileWorkspaceOwnerTransfer");
      expect(asked).toBeGreaterThan(-1);
      expect(shared).toBeGreaterThan(asked);
      expect(activated).toBeGreaterThan(shared);
    }
  });

  it("revokes first and queues the rewrite second", () => {
    // S11: the two are deliberately not one call. The policy that revokes is
    // committed FIRST, so the removed device or member loses new keys even if
    // everything after it fails — an interrupted rewrite must never mean the
    // revocation did not happen.
    const s = svc();
    const names = committerNames();
    const rekeyers = innermost(s, (f) => f.calls("startWorkspaceRekey") && names.some((n) => f.calls(n)));
    expect(rekeyers.length).toBeGreaterThan(0);
    for (const r of rekeyers) {
      const committed = Math.min(...names.map((n) => firstCall(r, n)).filter((x) => x > -1));
      expect(firstCall(r, "startWorkspaceRekey")).toBeGreaterThan(committed);
    }
    const rekeyerNames = rekeyers.map(nameOfFn).filter((n): n is string => !!n);

    // Neither entry point may let this device revoke itself: on a phone that
    // is the difference between removing a lost device and locking yourself
    // out of your own workspace. The check comes before the revocation.
    for (const [fn, guard] of [
      ["revokeMobileWorkspaceDevice", "publicIdentity.deviceId"],
      ["revokeMobileWorkspaceMember", "runtime.memberId"],
    ] as const) {
      const body = fnNamed(s, fn);
      expect(body, fn).not.toBeNull();
      const checks = readsOf(body!, guard).map(startOf);
      expect(checks.length, fn).toBeGreaterThan(0);
      const revoked = Math.min(...rekeyerNames.map((n) => firstCall(body!, n)).filter((x) => x > -1));
      expect(Math.min(...checks), fn).toBeLessThan(revoked);
    }

    // The rewrite itself belongs to the worker: the screen starts it and reads
    // the number, so a phone that loses focus mid-job picks it back up.
    expect(exportsName(s, "getMobileWorkspaceRekey")).toBe(true);
    expect(s.uses("resumeWorkspaceRekey"), "resume is the worker's job").toBe(false);

    // And the screen asks before it takes access away. Removing someone is the
    // one thing on this surface that another device cannot undo — a stray tap
    // in a list must not be enough (S12).
    const revokers = innermost(screen(), (f) => f.callsOf(/(^|\.)revokeMobileWorkspace(Device|Member)$/).length > 0);
    expect(revokers.length, "revoke handler not found").toBeGreaterThan(0);
    for (const h of revokers) {
      const asks = h.callsOf("mConfirm").filter((c) => c.inside().property("danger", "true"));
      expect(asks.length, "the question is not marked dangerous").toBeGreaterThan(0);
      const revoked = Math.min(...h.callsOf(/(^|\.)revokeMobileWorkspace(Device|Member)$/).map(startOf));
      expect(Math.min(...asks.map(startOf)), "the question comes before the act").toBeLessThan(revoked);
    }
  });

  it("no longer sends people to the desktop for what it can do here", () => {
    const s = screen();
    expect(s.mentions("mobileManageOnDesktop") || s.uses("mobileManageOnDesktop")).toBe(false);
    // The rows became actionable: a list you can only read is what this step
    // exists to end.
    expect(s.calls("inviteMobileWorkspaceMember")).toBe(true);
    // Publications are the other half of that sentence, and this assertion used
    // to stop before it. That is how a publications list that could only be
    // read, under a banner pointing at the desktop, sat here through a whole
    // stage without anything going red: the guard reassured without guarding.
    // So it now names what this surface has to be able to do.
    expect(s.mentions("publicationDesktopOnly") || s.uses("publicationDesktopOnly"), "the publication surface still sends people to the desktop").toBe(false);
    expect(s.calls("createMobilePublication") || s.renders("PublishSliceSheet"), "no way to publish a slice from the phone").toBe(true);
    // Bounded by the section — from its heading to the next heading — not a
    // character window: the publish affordance may well sit above this block,
    // and a window would answer for rows that still do nothing.
    const headings = s.elementsOf("SectionLabel").filter((h) => h.inside().translates("workspaceSecurity.publications"));
    expect(headings.length, "publication section not found").toBeGreaterThan(0);
    expect(
      headings.some((h) => sectionAfter(h).elementsWith({ onClick: true }).length > 0),
      "a publication list you can only read",
    ).toBe(true);
  });
});
/**
 * "Today" answers a day, and a day has two kinds of thing on it (N1.3).
 *
 * The appointment row was a plain `<div className="m-row">` — no `onClick`, no
 * `role`, no keyboard handling — so an appointment could be READ there and
 * never opened, and there was no way from Today to an appointment at all.
 * Next to it the task row was already a `<button>`, which is what made the
 * difference invisible: the surface looked interactive.
 *
 * The other two: both kinds sat in ONE list under one heading, so "two
 * appointments and three things due" read as "five somethings"; and the whole
 * block was gated on `agenda.length > 0`, so an empty day showed nothing at
 * all rather than saying it was empty.
 */
describe("a day surface answers the day", () => {
  const today = () => M("screens/TodayScreen.tsx");

  it("makes the appointment row a control that opens the appointment", () => {
    // The row that carries an agenda event must ACT. Since R5 it is the shared
    // `Row`, which renders a button when it has an `onClick` and a plain div
    // when it does not — so the thing to insist on is the handler, not the tag.
    const rows = today().elementsOf("Row").filter((e) => e.has("key", /\.event\.uid$/));
    expect(rows.length, "no appointment row").toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.has("onClick"), "the appointment row is not a control").toBe(true);
      // …and that handler is the one that opens the appointment.
      expect(row.inside().calls("openEvent"), "tapping an appointment does not open it").toBe(true);
    }
  });

  it("opens it through the shared editor rather than its own copy", () => {
    // The series question, the delete confirmation, the meeting note and the
    // RSVPs are decided once; a second copy here would drift from the calendar.
    expect(today().calls("useEventEditor")).toBe(true);
    for (const own of ["updatePimEvent", "deletePimEvent", "pimSeriesMaster"]) expect(today().calls(own), own).toBe(false);
  });

  it("shows two named sections with counters instead of one mixed list", () => {
    // Each section's heading carries its own counter.
    for (const key of ["mobile.todayEvents", "mobile.todayDue"]) {
      const heads = today().elementsOf("SectionLabel").filter((e) => e.inside().translates(key));
      expect(heads.length, `no section headed ${key}`).toBeGreaterThan(0);
      expect(heads.every((e) => e.has("end")), `${key} has no counter`).toBe(true);
    }
    // The single mixed heading must be gone, here and from every locale.
    expect(today().mentions("mobile.todayAgenda")).toBe(false);
  });

  it("keeps the section standing when the day is empty", () => {
    // Not gated on there being anything: an empty day is an answer. Whatever
    // the list is called, the appointments' heading stands behind no
    // condition about how long a list is.
    const heads = today().elementsOf("SectionLabel").filter((e) => e.inside().translates("mobile.todayEvents"));
    const gatedOnLength = heads.filter((h) =>
      today()
        .conditionals()
        .some((c) => /\.length\b/.test(c.test.text) && c.then.roots.some((r) => r.node.pos <= h.node.pos && h.node.end <= r.node.end && r.rel === h.rel)),
    );
    expect(gatedOnLength.map((h) => `${h.rel}:${h.line}`)).toEqual([]);
    expect(today().translates("mobile.todayNoEvents")).toBe(true);
    expect(today().translates("mobile.todayNoDue")).toBe(true);
  });

  it("offers creating an appointment from an empty day, when one can be created", () => {
    // Offered only where a calendar can be written: the creation sits behind
    // the editor's count of writable calendars.
    expect(
      today()
        .conditionals()
        .some((c) => /\.writableCount > 0$/.test(c.test.text) && c.then.calls("openCreate")),
    ).toBe(true);
  });
});

/**
 * Home leads home (N1.4, Gesamtplan § 3.7).
 *
 * Two causes, both of which looked deliberate. The bar tap kept the target
 * tab's stack, so Home was wherever Home was left; and the navigator remembers
 * per vault which of its three sections was last open, so with Tags remembered
 * "Home" showed neither the file tree nor anything the tap had asked for.
 *
 * The remembering itself is right — coming back from a note should land where
 * you were. Only the explicit tap on the bar clears it, which is why the reset
 * sits in the bar handler and nowhere else.
 */
describe("a tap on Home leads home", () => {
  // What a bar tap does lives in one module since N1.4, rather than as four
  // unrelated lines in an inline handler.
  const tap = () => M("services/tabTap.ts", true);
  const firstCall = (name: string) => {
    const calls = tap().callsOf(name);
    return calls.length ? Math.min(...calls.map((c) => c.node.getStart(c.file))) : -1;
  };

  it("clears the remembered navigator section on an explicit Home tap", () => {
    expect(
      tap()
        .conditionals()
        .some((c) => c.test.saysExactly("notes") && c.then.calls("forgetNavigatorSection")),
    ).toBe(true);
  });

  it("asks about unsaved work BEFORE anything a tap changes", () => {
    // The order IS the rule here: ask, then reset, then navigate.
    const ask = firstCall("askBeforeLeaving");
    const reset = firstCall("forgetNavigatorSection");
    const nav = firstCall("tapTab");
    expect(ask, "the leave question is gone").toBeGreaterThan(-1);
    expect(ask, "the tap changes something before asking").toBeLessThan(reset);
    expect(reset).toBeLessThan(nav);
  });

  it("clears it ONLY there — not on back, and not on a note's return path", () => {
    // Read over the whole phone, not only the shell: the definition and the
    // bar tap are the two places that may name the reset.
    const offenders = walk(SRC)
      .map((f) => relative(SRC, f).replace(/\\/g, "/"))
      .filter((rel) => rel !== "services/tabTap.ts" && rel !== "services/navigatorPlace.ts")
      .filter((rel) => M(rel, true).uses("forgetNavigatorSection"));
    expect(offenders, "the section is reset outside the bar tap: coming back from a note would forget it too").toEqual([]);
  });

  it("lets the navigator follow a reset it did not make itself", () => {
    // It reads the stored section once, on mount. In the two-column layout it
    // never unmounts, so without following the setting the reset is invisible:
    // the effect that listens for the settings change reads the section again.
    const nav = M("screens/NavigatorScreen.tsx");
    const listeners = nav.functionsWhere((f) => f.calls("addEventListener", "m-settings-changed"));
    expect(listeners.length, "the navigator does not listen for the settings change").toBeGreaterThan(0);
    expect(listeners.some((f) => f.calls("getNavigatorTab"))).toBe(true);
  });
});

/**
 * Settings are one tap from every root (N1.5, E7).
 *
 * They used to be a row at the FOOT of the navigator: reachable only from
 * Home, and only after scrolling to the end of it. They now sit in the leading
 * slot of the app bar as a gear (a hamburger until finding X8) — the slot M3
 * reserves for navigation,
 * which a pushed surface still uses for its back arrow.
 *
 * The list below is the point of this test. Threading a prop through six
 * screens is six chances to forget it, and a root that quietly shipped without
 * the entry would be the old problem again on one surface.
 */
describe("settings are reachable from every root", () => {
  it("gives the app bar the settings gear when there is nothing to go back to", () => {
    const bar = M("components/AppBar.tsx");
    expect(bar.uses("onMenu")).toBe(true);
    const gear = bar.elementsWith({ "data-testid": "nav-settings" });
    expect(gear.length).toBeGreaterThan(0);
    // A gear, not ☰: the button opens the settings, and there is no drawer
    // for a hamburger to promise (finding X8, review 2026-11-10).
    expect(gear.some((g) => g.inside().renders("Settings", { size: "ICON.touch" }))).toBe(true);
    expect(bar.elementsOf("Menu").filter((e) => e.has("size")).length).toBe(0);
    // The back arrow keeps the slot when both are given — M3's definition of it:
    // a conditional on `onBack` whose other branch is the gear.
    expect(
      bar.conditionals().some((c) => c.test.text === "onBack" && c.else !== null && c.else.elementsWith({ "data-testid": "nav-settings" }).length > 0),
    ).toBe(true);
  });

  it("passes it from EVERY tab root", () => {
    const table = M("routes.tsx", true)
      .declarations()
      .find((d) => d.name === "TAB_ROUTES");
    expect(table, "the tab route table is gone").toBeDefined();
    let object: ts.Node = table!.init.roots[0].node;
    while (ts.isAsExpression(object) || ts.isSatisfiesExpression(object) || ts.isParenthesizedExpression(object)) object = object.expression;
    expect(ts.isObjectLiteralExpression(object), "the tab route table changed shape").toBe(true);
    const roots = (object as ts.ObjectLiteralExpression).properties.filter(ts.isPropertyAssignment);
    expect(roots.length, "the tab route table changed shape").toBeGreaterThanOrEqual(6);
    const file = table!.init.roots[0].file;
    const missing = roots
      .filter((p) => !new Facts([{ rel: "apps/mobile/src/routes.tsx", file, node: p.initializer }]).elementsWith({ onMenu: true }).length)
      .map((p) => p.name.getText(file));
    expect(missing, "these roots cannot reach the settings from their app bar").toEqual([]);
  });

  it("no longer keeps a settings row at the foot of the navigator", () => {
    expect(M("screens/NavigatorScreen.tsx").mentions("m-row--foot")).toBe(false);
    // And the class it used went with it, rather than lingering as dead CSS.
    expect(mobileCss().rules.some((r) => r.selectors.some((s) => /\.m-row--foot(?![\w-])/.test(s)))).toBe(false);
  });
});

/**
 * One edge, one heading (N2.2).
 *
 * Ten different left edges were possible on a single surface — 8 for the
 * app-bar title, 16 for the page, 18 for a section heading, 32 for a card, 48
 * for a row inside one, 56 for a nested row — and two screens mixed two of
 * them. The target design has exactly one. Six uppercase micro-label dialects
 * described the same heading six ways, one of them (`.m-section-label`) dead
 * next to the live `.m-sectionlabel` it duplicated.
 *
 * NOTE on the plan's third "dead" rule: `.m-danger` is NOT dead. It carries
 * the destructive colour on eight surfaces (row action sheets, table menu,
 * colour picker). It stays, and this test says so, so that a later reading of
 * the plan does not remove it on the strength of the list.
 */
describe("one page edge and one heading dialect", () => {
  /** Whether a selector of the sheet names the class (not a longer class that starts with it). */
  const names = (sheet: ReturnType<typeof mobileCss>, cls: string) =>
    sheet.rules.some((r) => r.selectors.some((s) => new RegExp(`${cls.replace(/[.-]/g, "\\$&")}(?![\\w-])`).test(s)));

  it("routes every page-level edge through the one token", () => {
    // `.m-card` was on this list until round 3 and should never have been: it
    // sits INSIDE `.m-page`, so stating the edge again — through the token or
    // not — put a card 14px next to its own heading. This guard said "one edge,
    // one token" and, by naming a nested element, froze a second one. The
    // sibling test below now insists the card states NO horizontal margin.
    //
    // `.m-hint--inset` left the list for exactly the same reason on 2026-08-15:
    // it too sat inside `.m-page`, and requiring it to state the edge was this
    // guard REQUIRING the second left edge the feedback round then measured.
    // The list is for surfaces that own an edge — the page and the app bar —
    // plus the sheet heading, which has no page padding to inherit.
    for (const selector of [".m-page", ".m-appbar", ".m-sectionlabel--inset"]) {
      const rules = mobileCss().rulesFor(selector);
      expect(rules.length, `${selector} is gone`).toBeGreaterThan(0);
      expect(
        rules.some((r) => r.decls.some(([, v]) => v.includes("--m-edge"))),
        `${selector} still states its own edge`,
      ).toBe(true);
    }
  });

  it("declares that edge exactly once", () => {
    const declared = mobileCss().rules.flatMap((r) => r.decls.filter(([p]) => p === "--m-edge"));
    expect(declared).toHaveLength(1);
  });

  it("leaves the heading to the shared rule rather than restating it", () => {
    // The three that are genuinely headings above a group now ride on the
    // shared .pv-grouplabel; a local declaration would be a seventh dialect.
    for (const cls of [".m-sectionlabel", ".m-suggest-eyebrow", ".m-codefield-label"]) {
      expect(mobileCss().rulesFor(cls, null).length, `${cls} declares the heading a second time`).toBe(0);
    }
    const shared = styles("packages/ui/src/styles/ui.css");
    expect(names(shared, ".m-sectionlabel")).toBe(true);
    expect(names(shared, ".m-suggest-eyebrow")).toBe(true);
  });

  it("has removed the rules that nothing rendered", () => {
    expect(names(mobileCss(), ".m-page--home")).toBe(false);
    expect(names(mobileCss(), ".m-section-label")).toBe(false);
  });

  it("has KEPT .m-danger, which the plan lists as dead but eight surfaces use", () => {
    expect(names(mobileCss(), ".m-danger")).toBe(true);
  });
});

/**
 * A chip's icon belongs in its SLOT (round 3, S3 → found again in Z1).
 *
 * `Chip` wraps ALL its children in one ellipsis span, so an icon passed as a
 * child sits at zero distance from the text and is clipped with it. S3 gave the
 * primitive an `icon` prop and a `gap` — and moved exactly ONE caller, because
 * the count was taken from the round-2 notes instead of from the code. The full
 * screenshot matrix then showed two task chips still reading "⇄Wiederholung".
 *
 * A guard, not a fix: the next caller that reaches for the old shape fails here
 * rather than in a picture nobody takes.
 */
describe("a chip's icon uses the slot", () => {
  it("never passes an icon as a child", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (!file.endsWith(".tsx")) continue;
      const rel = relative(SRC, file).replace(/\\/g, "/");
      for (const chip of M(rel, true).elementsOf("Chip")) {
        if (!ts.isJsxElement(chip.node)) continue; // self-closing: no children
        // Only the CHILDREN — an icon in the `icon` prop is the slot.
        const kids = new Facts(chip.node.children.map((node) => ({ rel: chip.rel, file: chip.file, node })));
        if (kids.elementsOf(/^[A-Z]/).some((e) => e.has("size", /^ICON\./))) offenders.push(`${rel}:${chip.line}`);
      }
    }
    expect(offenders, "an icon inside a Chip's children sticks to the text — use `icon={…}`").toEqual([]);
  });
});

/**
 * The picked provider family reaches the form it was picked for (S0a).
 *
 * The bug this guards: `CloudConnectScreen` asks provider-first and hands
 * `(service, family)` to the router — but the router's handler read `(service)`
 * and the family fell on the floor. Every destination then used its own
 * default, so picking Google and tapping "Dateien" opened a WebDAV form
 * (`useState<ProviderId>("webdav")`), and arriving from the Microsoft tile
 * pre-selected Google in the calendar form, which is the same break without
 * anything looking wrong.
 *
 * Read from the syntax tree rather than rendered, on purpose: the defect was a
 * missing PARAMETER, and a test with mocked screens would have asserted against
 * its own mocks. `familyTarget.test.ts` covers what the mapping decides; this
 * covers that the decision is asked for at all.
 */
describe("a picked provider family survives the hand-over (S0a)", () => {
  const routes = () => M("routes.tsx", true);
  /**
   * The `onOpenStep` handler the router hands the connect wizard. Since the
   * settings plan of 2026-10-29 the screen starts the run itself (a Dropbox
   * run starts before its sign-in, a run with credentials after the one form)
   * and hands the router its first step and the family.
   */
  const handler = () => {
    const attrs = routes()
      .elementsWith({ onOpenStep: true })
      .map((e) => e.attr("onOpenStep")!.initializer)
      .map((i) => (i && ts.isJsxExpression(i) ? i.expression : undefined))
      .filter((x): x is ts.ArrowFunction | ts.FunctionExpression => !!x && (ts.isArrowFunction(x) || ts.isFunctionExpression(x)));
    expect(attrs.length, "the connect wizard must hand its pick to the router").toBe(1);
    const fn = attrs[0];
    const file = fn.getSourceFile();
    return { fn, file, facts: new Facts([{ rel: "apps/mobile/src/routes.tsx", file, node: fn }]), params: fn.parameters.map((p) => p.name.getText(file)) };
  };

  it("takes the family from the wizard instead of dropping it", () => {
    const { facts, params } = handler();
    expect(params.length, "onOpenStep must accept the family, not only the first step").toBeGreaterThanOrEqual(2);
    // …and put it into the entry it replaces the top with.
    const family = params[1];
    expect(
      facts.callsOf("replace").some((c) => c.inside().property("family", family)),
      "the family belongs in the nav entry",
    ).toBe(true);
  });

  /**
   * Since S0b1 several services can be ticked at once, and each still signs in
   * on its own screen. Two things then tear the navigation stack apart
   * mid-run — the OAuth browser round trip and, for files, `switchVault`, whose
   * handler resets the whole nav state. So the rest of the run cannot ride in
   * the stack; it has to be persisted. This guards that the router actually
   * starts that queue instead of opening one service and forgetting the others.
   */
  /**
   * Advancing the run cannot live in the screens, and that is a structural
   * claim rather than a preference: connecting FILES calls `switchVault`, whose
   * handler resets the whole navigation state. A callback inside the files form
   * would be talking to a stack that no longer exists. So App listens for the
   * three account-changed events instead — and it has to listen for all three,
   * or one service silently ends the run.
   */
  it("advances the run outside screens through saved service outcomes", () => {
    const hook = M("hooks/useConnectRun.ts");
    expect(M("App.tsx", true).calls("useConnectRun"), "the shell must run the hook").toBe(true);
    expect(hook.uses("advanceOnAccountsChanged"), "the run advances through the queue").toBe(true);
    expect(hook.calls("addEventListener", "CONNECT_RUN_EVENT")).toBe(true);
    expect(hook.calls("addEventListener", "m-vault-switched")).toBe(true);
    expect(hook.uses("MAIL_CHANGED_EVENT")).toBe(false);
  });

  /**
   * The widened consent is only worth anything if the token it brings home
   * actually lands in the ACCOUNT slot and the services after it stop asking.
   * Both halves are read from the syntax tree, because both are a matter of
   * which call is made — a test with mocked screens would assert against its
   * own mocks.
   */
  it("asks one consent for the run and hands its token to the account", () => {
    const add = M("AddVaultScreen.tsx");
    expect(add.calls("runConsentScope"), "the first consent must be widened for the whole run").toBe(true);
    // Whatever the widened scope is called — a binding of the call, or a state
    // its setter is handed the call — it is what the consent is asked with.
    const widened = new Set(add.bindings("runConsentScope"));
    for (const d of add.declarations()) {
      const m = /^\[\s*(\w+)\s*,\s*(\w+)\s*\]$/.exec(d.name);
      if (m && d.init.calls("useState") && add.callsOf(m[2]).some((c) => c.inside().calls("runConsentScope"))) widened.add(m[1]);
    }
    expect(
      add.propertiesOf("scope").some((p) => {
        const value = new Facts([{ rel: p.rel, file: p.file, node: p.value }]);
        return value.calls("runConsentScope") || [...widened].some((w) => value.uses(w));
      }),
      "the widened scope must reach the consent",
    ).toBe(true);

    const oauth = M("services/oauthService.ts");
    // The scope a run asked for (a member of the request's extras, whatever the parameter is called).
    expect(oauth.property("scope", /^\w+\.scope$/), "the consent page must carry the scope").toBe(true);
    // Microsoft issues for the scope asked at the EXCHANGE, not the one on the
    // consent page — redeeming with the default would silently narrow again.
    expect(oauth.property("scope", /^\w+\.extras\.scope$/), "the exchange must redeem the same scope").toBe(true);

    expect(M("services/accountVaultTransfer.ts").calls("bindRunTokenToAccount"), "the prepared destination must bind its token before activation").toBe(true);

    const pim = M("screens/PimAccountsScreen.tsx");
    // A step of the screen (whatever it is called) that checks the run's account
    // token covers the calendar, takes it, and adds the account with it.
    expect(
      pim.functionsWhere((f) => f.calls("accountTokenCovers") && f.calls("getAccountToken") && f.calls("addPimAccount")).length,
      "a covered calendar must connect without a second consent",
    ).toBeGreaterThan(0);
    expect(pim.property("refreshToken", ""), "the shared calendar credential carries no token of its own").toBe(true);
  });

  it("shows the run's progress on every surface it opens", () => {
    for (const file of ["AddVaultScreen.tsx", "screens/PimAccountsScreen.tsx", "screens/MailAccountsScreen.tsx"]) {
      const screen = M(file);
      // The setup's frame (plan "Verbinden-Assistent", 2026-10-28): the steps and the step's question, and a way to skip it.
      expect(screen.renders("ConnectRunFrame", { service: /^(files|calendar|mail)$/ }), `${file} must say where the run stands`).toBe(true);
      expect(screen.renders("ConnectRunFooter", { service: /^(files|calendar|mail)$/ }), `${file} must let the step be skipped`).toBe(true);
    }
  });

  it("starts a persisted run rather than opening one service and forgetting the rest", () => {
    // The family and the picked services both go into the queue.
    expect(M("screens/CloudConnectScreen.tsx").callsOf("startConnectQueue").some((c) => c.args.length >= 2), "the picked services must go into the queue").toBe(true);
    // The queue's first step decides which screen opens first.
    const { facts, params } = handler();
    expect(facts.calls("screenForService", params[0]), "the queue decides which screen opens first").toBe(true);
  });

  it("hands it to all three destination forms", () => {
    const pushed = routes();
    for (const [route, screen] of [
      ["sync", "AddVaultScreen"],
      ["pimaccounts", "PimAccountsScreen"],
      ["mailaccounts", "MailAccountsScreen"],
    ] as const) {
      const entries = pushed.propertiesOf(route);
      expect(entries.length, route).toBeGreaterThan(0);
      expect(
        entries.some((p) => new Facts([{ rel: p.rel, file: p.file, node: p.value }]).renders(screen, { family: /\.family$/ })),
        `${screen} needs the family to bind the right provider`,
      ).toBe(true);
    }
  });

  it("stops the destinations from choosing a provider once one was picked", () => {
    // Since the settings plan of 2026-10-29 (E7) every way in - "Connect with
    // cloud", "Add account…", "Add mailbox" - is the connect assistant, which
    // asks for the provider once. The destinations are steps of its run and
    // have no provider chooser left that could ask a second time.
    const add = M("AddVaultScreen.tsx");
    expect(add.calls("filesTargetForFamily"), "the files step takes the provider from the family").toBe(true);
    expect(add.uses("PROVIDER_OPTIONS") || add.calls("mSelect"), "the files step must not offer a provider choice").toBe(false);

    expect(M("screens/PimAccountsScreen.tsx").renders("Segmented"), "the calendar form must not offer a provider switch").toBe(false);

    expect(M("screens/MailAccountsScreen.tsx").mentions("mail.backend"), "the mail form must not offer a backend switch").toBe(false);
  });
});

/**
 * C15 (S14). A text file on the phone gets the same plain profile as on the
 * desktop — and the phone has one thing the desktop does not: the docked
 * markdown toolbar above the keyboard. Bold, heading, wiki link and the slash
 * menu on a `.py` write markdown into a file that is not markdown, and the
 * toolbar is the most reachable control on the screen.
 *
 * The guard follows the CHAIN from the shared rule to the tag: whatever gates
 * `<DockedToolbar` is either the negated flag itself or a binding derived from
 * it. It used to demand `!flag &&` in the 40 characters before the tag — the
 * mechanism rather than the intent — and broke on 2026-08-24 the moment one
 * flag started driving both the bar and the space it needs, though a text file
 * still got no toolbar. Twice before in this project a ratchet written that way
 * pinned a defect in place (the `.eml` guard, the `c.pop()` guard). Since R18
 * the chain is followed through the syntax tree, so the bindings may be named
 * and laid out any way.
 */
describe("plain text files do not get the note toolbar", () => {
  const host = () => M("EditorHost.tsx", true);
  /** The bindings of the host, by name: what each is initialized from. */
  const bindings = () => new Map(host().declarations().map((d) => [d.name, d.init] as const));
  /** The flags that ARE the shared rule's text case. */
  const textFlags = () => host().declarations().filter((d) => d.init.calls("resolveOpenAction") && /=== "text"$/.test(d.init.text)).map((d) => d.name);
  /** Whether an expression carries `!flag` for a text flag, directly or through the bindings it reads. */
  function negatesTextFlag(expr: string, seen = new Set<string>()): boolean {
    if (textFlags().some((f) => new RegExp(`!\\s*${f}\\b`).test(expr))) return true;
    for (const id of expr.match(/[A-Za-z_$][\w$]*/g) ?? []) {
      const init = bindings().get(id);
      if (!init || seen.has(id)) continue;
      seen.add(id);
      if (negatesTextFlag(init.text, seen)) return true;
    }
    return false;
  }
  /** The condition the `<DockedToolbar` tag renders behind. */
  function toolbarGate(): string {
    const bars = host().elementsOf("DockedToolbar");
    expect(bars.length, "the docked toolbar moved — re-point this guard").toBeGreaterThan(0);
    const gates = bars.map((bar) => {
      let n: ts.Node = bar.node;
      while (n.parent && !(ts.isBinaryExpression(n.parent) && n.parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && n.parent.right === n)) {
        if (ts.isJsxExpression(n.parent) || ts.isSourceFile(n.parent)) return null;
        n = n.parent;
      }
      return n.parent ? (n.parent as ts.BinaryExpression).left.getText(bar.file) : null;
    });
    expect(gates.every((g) => g !== null), "the docked toolbar is no longer rendered behind a condition").toBe(true);
    return gates[0]!;
  }

  it("branches the docked toolbar on the shared open rule", () => {
    expect(textFlags().length, "EditorHost no longer asks resolveOpenAction for the text case").toBeGreaterThan(0);
    // An indirection is fine as long as it carries the rule: the binding the
    // tag reads has to be derived from the negated flag.
    expect(negatesTextFlag(toolbarGate()), "the toolbar's gate must be derived from the negated text flag").toBe(true);
  });

  it("lets the same flag decide the bar AND the space it needs", () => {
    // The editor ends above the fixed bar through `.m-editor.is-docked`. When
    // that class and the bar are decided separately they drift, and the reserve
    // survives in read mode as a dead strip under the note — half of what the
    // maintainer saw cut off at the bottom on 2026-08-24.
    const gate = toolbarGate().replace(/^!\s*/, "");
    const editors = host().elementsWith({ className: (v) => /m-editor/.test(v) && /is-docked/.test(v) });
    expect(editors.length, "the editor container no longer builds its class from a flag").toBeGreaterThan(0);
    for (const e of editors) {
      const value = e.attr("className")!.initializer!;
      expect(new Facts([{ rel: e.rel, file: e.file, node: value }]).conditionals().some((c) => c.test.text === gate && c.then.mentions("is-docked")), "the docked reserve must hang off the flag that renders the bar").toBe(true);
    }
  });

  it("hands the file name to the session so the grammar can be resolved", () => {
    expect(host().property("plainTextFile", /^resolveOpenAction\((\w+)\) === "text" \? \1 : undefined$/)).toBe(true);
  });

  /**
   * The ⋮ menu is the sharper end of the same rule. "Change icon" and "change
   * colour" WRITE `plainva` frontmatter into the file — on a `.csv` the OKF
   * header would land in the first data row, which is damage and not a
   * preference. "Markdown source" would be a control that does nothing. All
   * three are gated; the file actions (rename, move, share, delete…) stay.
   */
  it("keeps the frontmatter-writing menu entries away from a text file", () => {
    const gates = M("screens/NoteScreen.tsx", true)
      .conditionals()
      .filter((c) => c.test.calls("resolveOpenAction") && /=== "text"$/.test(c.test.text) && c.then.text === "[]" && c.else !== null);
    expect(gates.length, "the ⋮ menu no longer gates the note-only entries").toBeGreaterThan(0);
    for (const key of ["docHeader.changeIcon", "docHeader.changeColor", "editor.sourceMode"]) {
      expect(gates.some((g) => g.else!.mentions(key)), `${key} must sit INSIDE the gate`).toBe(true);
    }
    // …and the file actions must not have been swept in with them.
    for (const key of ["common.rename", "common.delete", "mobile.share"]) {
      expect(gates.some((g) => g.else!.mentions(key)), `${key} is a file action and belongs outside the gate`).toBe(false);
    }
  });
});

/**
 * C4/S17 — a task created on the phone reaches the provider list its database
 * names, and it does so through the SAME rule the desktop uses.
 *
 * The interesting property is not that it works once, but that no way of
 * creating a task can quietly skip it: the phone has three, exactly like the
 * desktop, and a fourth added later would look correct at every glance because
 * the note is written either way.
 */
describe("tasks created on the phone reach the provider list", () => {
  const service = () => M("services/pim/taskToProvider.ts", true);
  // The tasks tab and its row hook (promotion lives there since E1, 2026-10-24).
  const tasks = () => code(["apps/mobile/src/screens/TasksScreen.tsx", "apps/mobile/src/components/useTaskRowActions.tsx"]);
  const mail = () => M("screens/MailMessageScreen.tsx");
  const note = () => M("screens/NoteScreen.tsx");
  const sheet = () => M("screens/base/BaseConfigSheet.tsx");
  /** Reads of a `.taskList` member — not the two forms that WRITE it (an assignment, a `delete`). */
  const taskListReads = (facts: Facts) =>
    facts.usesOf("taskList").filter(({ node }) => {
      const access = node.parent;
      if (!ts.isPropertyAccessExpression(access) || access.name !== node) return false;
      const up = access.parent;
      if (ts.isBinaryExpression(up) && up.left === access && up.operatorToken.kind === ts.SyntaxKind.EqualsToken) return false;
      if (ts.isDeleteExpression(up)) return false;
      return true;
    });

  it("uses the shared rule rather than deciding on its own", () => {
    // The phone hands over runtime access; the decisions live in @plainva/ui,
    // or the two shells would be free to drift on the same database.
    expect(service().uses("sendTaskToProviderList")).toBe(true);
    expect(service().uses("resolveTaskListTarget"), "the phone must not resolve the target itself").toBe(false);
    // Writing the key is the config sheet's job — that is where the choice is
    // made. READING it to decide anything is not: that is the shared rule's,
    // and a second reader is how the two shells start to disagree. Any
    // reading of the member counts, whatever the object is called.
    for (const [name, facts] of [["TasksScreen", tasks()], ["MailMessageScreen", mail()], ["BaseConfigSheet", sheet()]] as const) {
      expect(taskListReads(facts).map((r) => `${r.rel}:${r.line}`), `${name} must not read the stored key directly`).toEqual([]);
    }
  });

  it("routes all three ways of creating a task through it", () => {
    // "+ New task", a promoted checkbox, a mail captured as a task.
    expect(tasks().callCount("sendTaskToProviderList")).toBeGreaterThanOrEqual(2);
    expect(mail().calls("sendTaskToProviderList")).toBe(true);
  });

  /** Whether a call was made with an object literal as its first argument (the creation form). */
  const withObject = (c: { args: readonly ts.Expression[] }) => !!c.args[0] && ts.isObjectLiteralExpression(c.args[0]);

  it("writes the note first and asks the provider after", () => {
    for (const [name, facts, creators] of [
      ["TasksScreen", tasks(), ["createTaskInDatabase", "promoteTask"]],
      ["MailMessageScreen", mail(), ["createTaskInDatabase"]],
      // D11: a comment that became work. The reply that names the task is part
      // of the deliverable too, so the provider call comes after both.
      ["NoteScreen", note(), ["createTaskInDatabase"]],
    ] as const) {
      const notes = creators.flatMap((c) => facts.callsOf(c).filter(withObject));
      // Awaited or fired behind the word to the person (K4, 2026-09-03: the
      // NoteScreen no longer waits for the provider before it says "task
      // created") - either way the note comes first: inside the same function,
      // a creation stands before the send.
      const sends = facts.callsOf("sendTaskToProviderList").filter((c) => ts.isAwaitExpression(c.node.parent) || ts.isVoidExpression(c.node.parent) || ts.isPropertyAccessExpression(c.node.parent));
      expect(notes.length, `${name}: the note creation moved — re-point this guard`).toBeGreaterThan(0);
      expect(sends.length, `${name}: the provider call moved — re-point this guard`).toBeGreaterThan(0);
      for (const send of sends) {
        const before = notes.some((n) => {
          if (n.rel !== send.rel || n.node.getStart(n.file) >= send.node.getStart(send.file)) return false;
          // The two share an enclosing function.
          for (let f: ts.Node | undefined = send.node.parent; f; f = f.parent) {
            if (ts.isFunctionLike(f) && n.node.pos >= f.pos && n.node.end <= f.end) return true;
          }
          return false;
        });
        expect(before, `${name}: the note is the deliverable and must exist first (${send.rel}:${send.line})`).toBe(true);
      }
    }
  });

  it("leaves no way of creating a task that skips the provider", () => {
    // The drift guard: a fourth call site added without this route would
    // create tasks that never reach the list, and it would look fine.
    const creators = walk(join(SRC, "screens"))
      .map((f) => relative(SRC, f).replace(/\\/g, "/"))
      .filter((rel) => {
        const facts = M(rel, true);
        return facts.callsOf("createTaskInDatabase").some(withObject) || facts.callsOf("promoteTask").some(withObject);
      });
    expect(creators.length, "no creation call site found — re-point this guard").toBeGreaterThan(0);
    for (const rel of creators) {
      expect(M(rel).calls("sendTaskToProviderList"), `${rel} creates tasks without sending them to the provider list`).toBe(true);
    }
  });

  it("asks before sending, and only when there is something to ask about", () => {
    // Since the quick capture (plan Aufgaben-Oberfläche, B2) the question is a
    // chip in the capture sheet rather than a checkbox in a title prompt. The
    // rule is unchanged: it appears only when the database names a reachable
    // list, and it starts ON — choosing a list already is the decision; the
    // chip exists so a single task can stay in the vault.
    const capture = M("components/TaskCaptureSheet.tsx");
    expect(tasks().calls("providerListLabel")).toBe(true);
    // The chip stands behind the sheet's `providerList` prop.
    expect(capture.conditionals().some((c) => c.test.text === "providerList" && c.then.elementsOf(/./).length > 0)).toBe(true);
    // A state that starts ON…
    const onStates = capture
      .declarations()
      .filter((d) => /^\[\s*\w+\s*,\s*\w+\s*\]$/.test(d.name) && d.init.calls("useState", "true"))
      .map((d) => /^\[\s*(\w+)/.exec(d.name)![1]);
    expect(onStates.length, "the chip's state no longer starts on").toBeGreaterThan(0);
    // …is what the sheet submits, and only where a list exists.
    expect(
      capture.callsOf("onSubmit").some((c) => c.args[1] !== undefined && onStates.some((s) => new RegExp(`^providerList !== null && ${s}$`).test(c.args[1].getText(c.file).replace(/\s+/g, " ")))),
    ).toBe(true);
    // Sent, but never awaited before the task shows (issue 119): the note is
    // the task, the provider's answer only adds the link. The capture path
    // sends behind the sheet's answer and does not wait for it.
    const screen = M("screens/TasksScreen.tsx", true);
    const sends = screen.callsOf("sendTaskToProviderList");
    expect(sends.length).toBeGreaterThan(0);
    expect(sends.every((c) => !ts.isAwaitExpression(c.node.parent)), "the capture path waits for the provider").toBe(true);
    expect(screen.conditionals().some((c) => c.then.callsOf("sendTaskToProviderList").some((s) => ts.isVoidExpression(s.node.parent) || ts.isPropertyAccessExpression(s.node.parent)))).toBe(true);
  });

  it("lets the phone SET the list, not only read it", () => {
    // Without this row the choice would be desktop-only, and a phone-created
    // database could never send anything anywhere: a row whose tap runs the
    // shared list picker.
    const s = sheet();
    const pickers = s.declarations().filter((d) => d.init.calls("taskListPickerOptions")).map((d) => d.name);
    expect(pickers.length, "the sheet no longer offers the task lists to pick from").toBeGreaterThan(0);
    expect(s.elementsWith({ onClick: (v) => pickers.includes(v) }).length, "no row opens the list picker").toBeGreaterThan(0);
    expect(s.calls("resolveTaskListName")).toBe(true);
    // Same gate as the desktop: a task list belongs to a TASK database.
    expect(s.calls("resolveTaskCompletionModel")).toBe(true);
  });
});

describe("desktop rules the phone had never been given (finding 2026-08-19)", () => {
  const read = (rel: string) => M(rel.replace(/^src\//, ""));

  // A systematic sweep after P1 turned up several fixes that carry a dated
  // reason on the desktop and no counterpart here. These pin the ones that were
  // pure wiring, so the gap cannot silently reopen.

  it("counts the file connection as a usable binding when repairing accounts", () => {
    // Without it the merge never finds a candidate that HOLDS the files
    // service, so it is free to hand that service to a record this device
    // cannot open.
    const repair = read("src/services/accountRepair.ts");
    expect(repair.calls("accountRepairBindingKey", "files")).toBe(true);
    expect(repair.uses("resolveMobileFileAccess"), "asks the shared rule, not a second copy").toBe(true);
  });

  it("does not call a legacy cleanup done when the shared document was never read", () => {
    // "Nothing to remove" and "nothing could be looked at" are different
    // answers; conflating them cleared a warning that had proven nothing.
    const sync = read("src/services/mobileSettingsSync.ts");
    expect(
      sync.conditionals().some((c) => /^!\s*[\w.]*\bdocumentRead$/.test(c.test.text) && c.then.mentions("legacyEntriesCleanupUnread")),
    ).toBe(true);
    expect(sync.calls("clearLegacyClient"), "and only then drops the finding").toBe(true);
  });

  it("clears the mailbox token when one sign-in takes over the account", () => {
    // Otherwise the mail token is exactly the second copy that keeps
    // refreshing on the side — the arrangement stage B exists to end.
    const login = read("src/services/accountSignIn.ts");
    expect(login.callsOf("forgetGraphMailRuntime").some((c) => c.args.length === 2)).toBe(true);
    expect(
      login.callsOf("replaceProtectedSlot").some(
        (c) =>
          c.argsMatch("accountCredentialStore") &&
          c.args[1] !== undefined &&
          new Facts([{ rel: c.rel, file: c.file, node: c.args[1] }]).calls("mailSecretKey") &&
          new Facts([{ rel: c.rel, file: c.file, node: c.args[1] }]).calls("legacyMailSecretKey") &&
          c.args[3] !== undefined &&
          new Facts([{ rel: c.rel, file: c.file, node: c.args[3] }]).property("refreshToken", ""),
      ),
    ).toBe(true);
  });

  it("says whether restoring a mass deletion worked", () => {
    // The user chose "restore" — going quiet means believing the files are
    // back while the deletions still stand.
    // One question for both workers since release 0.9.0 (A4): the sync
    // service hands the plain and the workspace worker to it — each worker's
    // hook asks the shared question about that same worker.
    const sync = read("src/services/syncService.ts");
    const handed: string[] = [];
    for (const root of sync.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "onMassDeletionPending") {
          const worker = n.left.expression.getText(root.file);
          const asks = new Facts([{ rel: root.rel, file: root.file, node: n.right }]).callsOf("askMassDeletion");
          if (asks.some((c) => c.args[0]?.getText(root.file) === worker)) handed.push(worker);
        }
        ts.forEachChild(n, visit);
      };
      visit(root.node);
    }
    expect(new Set(handed).size, "both workers must hand a pending mass deletion to the one question").toBeGreaterThanOrEqual(2);
    const shared = U("lib/massDeletionQuestion.ts");
    expect(shared.mentions("massDeleteRestored")).toBe(true);
    expect(shared.mentions("massDeleteRestoreFailed")).toBe(true);
  });

  it("tells a configured-but-unreachable file provider apart from no sync", () => {
    // The decision moved into one pure rule (review of plan "Verbinden", finding 3), which the start asks.
    expect(read("src/services/syncService.ts").calls("mobileSyncStart")).toBe(true);
    const access = read("src/services/fileSyncAccess.ts");
    expect(access.uses("filesNoAccess") || access.mentions("filesNoAccess")).toBe(true);
    expect(read("src/services/cloudAccountCards.ts").uses("resolveMobileFileAccess"), "and the card stops claiming a connection").toBe(true);
  });
});

/**
 * The native transport must never out-decide the app (finding 2026-08-21).
 *
 * Both bridges bound the time between two bytes: a live transfer never trips
 * that, but a server that THINKS does — a slow PROPFIND over a large folder
 * sits silent. Both sat at 60 s while the app waits 120, so the native side
 * decided and the user got a raw "request failed" instead of Plainva's own
 * answer, classified and counted.
 *
 * Three numbers in three languages cannot be kept in step by hand, and only
 * one of them is reachable from a test at runtime — so this reads all three
 * from source. The rule is a relation, not a value: native >= app. The app's
 * number is read from the syntax tree; Java and Swift have none here, so their
 * two values are read as text, as loosely as the call allows (any spacing).
 */
describe("the request timeout hierarchy", () => {
  const appMs = (() => {
    const value = M("services/syncService.ts", true).constant("MOBILE_REQUEST_TIMEOUT_MS");
    expect(value, "MOBILE_REQUEST_TIMEOUT_MS not found").toBeDefined();
    // A literal, or a product of literals (`2 * 60_000`).
    const n = typeof value === "number" ? value : String(value).split("*").reduce((acc, part) => acc * Number(part.trim().replace(/_/g, "")), 1);
    expect(Number.isFinite(n), `MOBILE_REQUEST_TIMEOUT_MS is not a number: ${String(value)}`).toBe(true);
    return n;
  })();
  const java = () => readFileSync(join(SRC, "..", "android", "app", "src", "main", "java", "com", "plainva", "app", "WebDavHttpPlugin.java"), "utf8");
  const swift = () => readFileSync(join(SRC, "..", "ios", "App", "App", "WebDavHttpPlugin.swift"), "utf8");
  const androidRead = () => /\.readTimeout\(\s*(\d+)\s*,\s*TimeUnit\.SECONDS\s*\)/.exec(java());
  const iosRequest = () => /timeoutIntervalForRequest\s*=\s*(\d+)/.exec(swift());

  it("has an app-side bound at all", () => {
    expect(appMs).toBeGreaterThan(0);
  });

  it("gives Android at least as long as the app waits", () => {
    const m = androidRead();
    expect(m, "readTimeout not found").not.toBeNull();
    expect(
      Number(m![1]) * 1000,
      "Android would abort while the app is still waiting; the user then sees the transport's words, not ours",
    ).toBeGreaterThanOrEqual(appMs);
  });

  it("gives iOS at least as long as the app waits", () => {
    const m = iosRequest();
    expect(m, "timeoutIntervalForRequest not found").not.toBeNull();
    expect(
      Number(m![1]) * 1000,
      "iOS would abort while the app is still waiting; the user then sees the transport's words, not ours",
    ).toBeGreaterThanOrEqual(appMs);
  });

  it("bounds abandoned native calls beyond their per-read timeout on both platforms", () => {
    const android = /\.callTimeout\(\s*(\d+)\s*,\s*TimeUnit\.MINUTES\s*\)/.exec(java());
    const ios = /timeoutIntervalForResource\s*=\s*(\d+)/.exec(swift());
    expect(android, "OkHttp defaults to an unbounded call without an explicit total timeout").not.toBeNull();
    expect(ios, "the native operation must finish even after JavaScript discards its result").not.toBeNull();
    expect(Number(android![1]) * 60_000).toBeGreaterThan(appMs);
    expect(Number(ios![1]) * 1000).toBeGreaterThan(appMs);
    expect(Number(android![1]) * 60).toBe(Number(ios![1]));
  });

  it("keeps both shells on the same number", () => {
    // The plan named only iOS. Android carried the identical 60 s, and fixing
    // one shell alone is exactly the asymmetry the parity rule exists to stop.
    expect(Number(androidRead()![1])).toBe(Number(iosRequest()![1]));
  });
});

/**
 * Nothing stands between the note's chrome and its editor (finding
 * 2026-09-19, suggestion mode on the phone).
 *
 * In read mode the chrome floats over the note and the editor is inset by the
 * chrome's MEASURED height. A hint rendered between the two is in nobody's
 * measure: the parked-copy offer lay under the status bar when the bar had
 * retreated, and hid behind the bar — pushing the text down by its own height
 * — when it had not. The overlay condition listed three hints by name and had
 * forgotten two; a list like that is forgotten again with the next hint. So
 * the rule is structural: every hint lives INSIDE `.m-note-chrome`, and the
 * chrome's closing tag is followed by the editor and nothing else.
 */
describe("the note screen keeps its hints inside the chrome", () => {
  const screen = () => M("screens/NoteScreen.tsx", true);
  /** The chrome, the page it stands in, and the page's children around it. */
  const layout = () => {
    const chromes = screen().elementsWith({ className: /\bm-note-chrome\b/ });
    expect(chromes.length, "the note chrome is gone").toBe(1);
    const chrome = chromes[0];
    const page = chrome.node.parent;
    expect(ts.isJsxElement(page), "the chrome no longer stands in the page").toBe(true);
    const children = (page as ts.JsxElement).children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
    const at = children.indexOf(chrome.node as ts.JsxChild);
    return { chrome, children, at, file: chrome.file };
  };
  const one = (node: ts.Node) => new Facts([{ rel: "apps/mobile/src/screens/NoteScreen.tsx", file: layout().file, node }]);
  /** The `x && …` conditions that render something, among a list of JSX children. */
  const conditionTests = (nodes: readonly ts.Node[]) =>
    nodes
      .filter((c): c is ts.JsxExpression => ts.isJsxExpression(c) && !!c.expression && ts.isBinaryExpression(c.expression) && c.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      .map((c) => {
        // The guard of `a && b && <X/>` is everything left of the element.
        let e: ts.Expression = c.expression!;
        while (ts.isBinaryExpression(e) && ts.isBinaryExpression(e.left) && e.left.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && !ts.isJsxElement(e.right) && !ts.isParenthesizedExpression(e.right)) e = e.left;
        return (e as ts.BinaryExpression).left.getText(layout().file).replace(/\s+/g, " ");
      });

  it("the chrome closes directly before the editor", () => {
    const { children, at } = layout();
    expect(at).toBeGreaterThan(-1);
    const next = children[at + 1];
    expect(next, "nothing follows the chrome").toBeDefined();
    expect(one(next).renders("EditorHost"), "the chrome must be followed by the editor and nothing else").toBe(true);
  });

  it("every hint above the text is inside it", () => {
    const { chrome, children, at } = layout();
    const inside = chrome.inside();
    expect(inside.renders("CommentOperationStatus"), "the comment status must render inside .m-note-chrome").toBe(true);
    // The hints the reader overlay steps aside for are named in the condition
    // handed to the chrome hook; each one that is drawn on the page is drawn
    // inside the chrome.
    const overlay = screen().callsOf("useReaderChrome")[0];
    expect(overlay, "the reader chrome hook is gone").toBeDefined();
    const overlayArg = overlay.args[2]?.getText(overlay.file) ?? "";
    const overlayDecl = screen().declarations().find((d) => d.name === overlayArg);
    const named = new Set([...(overlayDecl?.init.text ?? overlayArg).matchAll(/!\s*(\w+)/g)].map((m) => m[1]));
    const chromeTests = conditionTests(ts.isJsxElement(chrome.node) ? chrome.node.children : []);
    const outsideBefore = conditionTests(children.slice(0, at)).filter((t) => named.has(t.split(/[\s&!.]/)[0]));
    expect(outsideBefore, "a hint above the text renders outside .m-note-chrome").toEqual([]);
    expect(chromeTests.filter((t) => named.has(t.split(/[\s&!.]/)[0])).length, "the hints left the chrome").toBeGreaterThanOrEqual(4);
    // …and none of them a second time after it, outside the sheet that repeats the status on purpose.
    const after = conditionTests(children.slice(at + 1));
    expect(after.filter((t) => chromeTests.includes(t))).toEqual([]);
  });

  it("the chrome has a ground of its own, so a rounded hint does not let the note through", () => {
    expect(mobileCss().decl(".m-note-chrome", "background")).toBe("var(--surface)");
  });
});

describe("a name the phone invents follows the app's language (issue 105)", () => {
  // The desktop ASKS for a name; the phone invents one, and for a year it
  // invented "Notiz 1" in every language. A German file name in an English
  // vault is not a cosmetic slip: it is the file, forever, on disk.
  const services = () =>
    readdirSync(join(SRC, "services"))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => [f, M(`services/${f}`, true)] as const);

  it("the new note takes its name from the catalog", () => {
    expect(M("services/vaultService.ts", true).translates("mobile.newNoteName")).toBe(true);
  });

  it("no service builds a user-visible name out of a German word", () => {
    // Only names that BECOME something — a file, a title, a folder: a template
    // that starts with the word. A German `defaultValue:` is a fallback for a
    // missing key and stays legitimate.
    const offenders: string[] = [];
    for (const [file, facts] of services()) {
      for (const at of facts.stringsWhere(/^(?:Notiz|Ordner|Neue[rs]?|Unbenannt|Aufgabe|Datenbank|Vorlage)[ _]$/)) {
        if (ts.isTemplateHead(at.node)) offenders.push(`${file}:${at.line}`);
      }
    }
    expect(
      offenders,
      `these invent a German name in every language — use a catalog key: ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});

describe("the system's assistant reaches the app on the phone (AI harness P4.7)", () => {
  const service = () => M("services/intentService.ts", true);
  /** A function declared in the file by its (exported) name. */
  const fn = (facts: Facts, name: string): Facts | undefined => {
    for (const root of facts.roots) {
      let hit: ts.Node | undefined;
      const visit = (n: ts.Node) => {
        if (!hit && ts.isFunctionDeclaration(n) && n.name?.text === name) hit = n;
        ts.forEachChild(n, visit);
      };
      visit(root.node);
      if (hit) return new Facts([{ rel: root.rel, file: root.file, node: hit }]);
    }
    return undefined;
  };
  /** Whether the facts load the module (a dynamic import of it) and call the export on what it brings. */
  const loadsAndCalls = (facts: Facts | undefined, module: RegExp, exported: string) =>
    !!facts && facts.mentions(module) && facts.calls(exported);

  // @parity-mobile ai-system-intents
  it("is started with the app, caught up on every return and written as the app leaves", () => {
    // Started with the app, from a chunk of its own after the start (performance plan L5).
    // The import is bounded (`loadPart`, package B1b); what matters is that the service starts with the app.
    expect(loadsAndCalls(M("main.tsx", true), /^\.\/services\/intentService$/, "initIntentService")).toBe(true);
    const lifecycle = M("services/appLifecycle.ts", true);
    // Redeem and write on return; write — not debounced — on the way out, because the list is read while the app is closed.
    expect(loadsAndCalls(fn(lifecycle, "onAppForeground"), /^\.\/intentService$/, "catchUpIntents")).toBe(true);
    expect(loadsAndCalls(fn(lifecycle, "onAppBackground"), /^\.\/intentService$/, "refreshIntentDirectory")).toBe(true);
    // Catching up redeems the orders first and writes the directory after, waiting for each.
    const catchUp = fn(service(), "catchUpIntents");
    expect(catchUp, "catchUpIntents is gone").toBeDefined();
    const redeem = catchUp!.callsOf("redeemIntentOrders").filter((c) => ts.isAwaitExpression(c.node.parent));
    const write = catchUp!.callsOf("refreshIntentDirectory").filter((c) => ts.isAwaitExpression(c.node.parent));
    expect(redeem.length > 0 && write.length > 0).toBe(true);
    expect(redeem[0].node.getStart(redeem[0].file)).toBeLessThan(write[0].node.getStart(write[0].file));
  });

  it("hears a saved note by the event the save raises", () => {
    // The listener names the event as a string, so that the service does not pull the vault in at startup.
    expect(M("services/vaultService.ts", true).constant("NOTE_INDEXED_EVENT")).toBe("m-note-indexed");
    expect(service().saysExactly("m-note-indexed")).toBe(true);
    // …and the folder rules by the event their screen raises after saving them.
    const policy = M("screens/AiPolicyScreen.tsx");
    expect(policy.callsOf("dispatchEvent").some((c) => c.inside().calls("CustomEvent", "m-ai-policy-changed"))).toBe(true);
    expect(service().saysExactly("m-ai-policy-changed")).toBe(true);
  });

  it("asks the privacy gate with the assistant as a cloud that may use the internet", () => {
    const s = service();
    // The recipient: a cloud named "system-assistant", without a model…
    const recipients = s.propertiesOf("provider").filter((p) => p.value.getText(p.file) === '"system-assistant"');
    expect(recipients.length).toBeGreaterThan(0);
    const recipient = recipients[0].node.parent as ts.ObjectLiteralExpression;
    const member = (o: ts.ObjectLiteralExpression, name: string) =>
      o.properties.filter(ts.isPropertyAssignment).find((p) => p.name.getText(recipients[0].file) === name)?.initializer.getText(recipients[0].file);
    expect(member(recipient, "kind")).toBe('"cloud"');
    expect(member(recipient, "model")).toBe('""');
    // …and the run it is asked in may use the web tools.
    expect(s.propertiesOf("webTools").some((p) => p.value.getText(p.file) === "true" && (p.node.parent as ts.ObjectLiteralExpression).properties.some((q) => q.name?.getText(p.file) === "recipient"))).toBe(true);
    // One gate: the directory asks the core's rules, it does not read a rule itself.
    expect(s.callsOf("gateDecision").some((c) => c.args[0] !== undefined && ts.isCallExpression(c.args[0]) && s.callsOf("effectivePolicy").some((e) => e.node === c.args[0]) && s.callsOf("notePolicyFrom").some((n) => c.args[0].pos <= n.node.pos && n.node.end <= c.args[0].end))).toBe(true);
  });

  it("writes what was dictated through the paths the app's own surfaces use", () => {
    const s = service();
    // The journal's planned entry (idempotent), the task database's creator, the provider's list after the note.
    expect(s.callsOf("appendPlannedJournalEntry").some((c) => c.args[1] !== undefined && ts.isObjectLiteralExpression(c.args[1]))).toBe(true);
    const created = s.callsOf("createTaskInDatabase");
    const sent = s.callsOf("sendTaskToProviderList");
    expect(created.length).toBeGreaterThan(0);
    expect(sent.length).toBeGreaterThan(0);
    const firstCreated = Math.min(...created.map((c) => c.node.getStart(c.file)));
    expect(sent.every((c) => c.node.getStart(c.file) > firstCreated), "the note is the deliverable and must exist first").toBe(true);
    // No write of its own into the vault: every change goes through one of the two.
    expect(s.calls("files.writeTextFile")).toBe(false);
  });

  it("offers its one switch only where the platform has such an assistant", () => {
    const section = M("components/MobileSystemAssistantSection.tsx", true);
    expect(section.conditionals().some((c) => c.test.text === "!systemIntentsAvailable()" && /^return null;?$/.test(c.then.text))).toBe(true);
    expect(
      M("screens/AiSettingsScreen.tsx", true)
        .conditionals()
        .some((c) => /\.enabled$/.test(c.test.text) && c.then.renders("MobileSystemAssistantSection", { session: true })),
    ).toBe(true);
    expect(
      M("platform/intentBridge.ts", true)
        .conditionals()
        .some((c) => /^Capacitor\.getPlatform\(\) === "ios"$/.test(c.test.text) && c.else?.text === "null"),
    ).toBe(true);
  });
});

/**
 * Opening and going back slide the column (F5), on the spatial duration since
 * TestFlight 2026-11-02 ("too quick to follow"). "Animations off" and the
 * system's reduced motion stay the way out: the duration is a token, and both
 * switches collapse that token in tokens.css.
 */
describe("the page change runs on a motion token that the motion switches collapse", () => {
  const tokens = () => styles("packages/ui/src/styles/tokens.css");

  it("push and pop animate on --dur-3", () => {
    for (const kind of ["push-0", "push-1", "pop-0", "pop-1"]) {
      expect(mobileCss().decl(`.m-col.is-nav-${kind}`, "animation", null), kind).toBe(`m-nav-${kind} var(--dur-3) var(--ease-spatial)`);
    }
  });

  it("\"Animations off\" and reduced motion collapse --dur-3", () => {
    expect(tokens().rulesFor(':root[data-motion="off"]').length, "the motion-off block").toBeGreaterThan(0);
    expect(tokens().decl(':root[data-motion="off"]', "--dur-3")).toBe("0.01ms");
    expect(tokens().rulesFor(':root:not([data-motion="on"])', /prefers-reduced-motion:\s*reduce/).length, "the reduced-motion block").toBeGreaterThan(0);
    expect(tokens().decl(':root:not([data-motion="on"])', "--dur-3", /prefers-reduced-motion:\s*reduce/)).toBe("0.01ms");
  });
});

/**
 * The strip the system draws over the top of the screen has ONE name
 * (TestFlight 2026-09-27: the note's find panel under the Dynamic Island).
 * Every rule that keeps clear of it reads `--m-safe-top`; the environment
 * value is read once, where the token is defined. That is what lets
 * `e2e-prod/safe-top.spec.ts` give a browser a notch and walk the screens -
 * a rule that read the environment itself would stay at 0 there and look fine.
 */
describe("the top safe area is one token", () => {
  /** Every declaration of the sheet, wherever it stands. */
  const decls = () => mobileCss().rules.flatMap((r) => r.decls.map(([p, v]) => ({ selectors: r.selectors, p, v, at: r.at })));

  it("reads the environment value exactly once, in the token", () => {
    const uses = decls().filter((d) => d.v.includes("env(safe-area-inset-top"));
    expect(uses.map((d) => `${d.p}: ${d.v}`)).toEqual(["--m-safe-top: env(safe-area-inset-top, 0px)"]);
    // Not in a condition either (an `@supports`/`@media` that reads it).
    expect(mobileCss().rules.some((r) => r.at.some((a) => a.includes("safe-area-inset-top")))).toBe(false);
  });

  it("a note bar tucked away for writing keeps the inset as a spacer (TestFlight 2026-11-03)", () => {
    expect(mobileCss().rulesFor(".m-note-chrome.is-tucked", null).length, "the tucked chrome rule").toBeGreaterThan(0);
    // The block itself never leaves the flow: only its content does.
    expect(mobileCss().decl(".m-note-chrome.is-tucked", "display", null)).not.toBe("none");
    expect(mobileCss().decl(".m-note-chrome.is-tucked", "padding-top", null)).toBe("var(--m-header-safe-top, var(--m-safe-top))");
    expect(mobileCss().decl(".m-note-chrome.is-tucked > *", "display", null)).toBe("none");
  });

  it("is what the app bar, the rail and the share notice keep clear of", () => {
    expect(decls().some((d) => d.p === "--m-header-safe-top" && d.v === "var(--m-safe-top)")).toBe(true);
    for (const selector of [".m-share-notice", ".m-tabbar--rail"]) {
      expect(
        mobileCss().rulesFor(selector, null).some((r) => r.decls.some(([, v]) => v.includes("var(--m-safe-top)"))),
        selector,
      ).toBe(true);
    }
  });

  it("no screen sets the inset inline either", () => {
    // A lint over every file of the phone, not a pin on one: the environment
    // name appears in no TypeScript at all.
    const offenders: string[] = [];
    const walkAll = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walkAll(full);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && readFileSync(full, "utf8").includes("safe-area-inset-top")) offenders.push(name);
      }
    };
    walkAll(SRC);
    expect(offenders).toEqual([]);
  });

  it("the find panel takes the note out of the floating-bar mode", () => {
    const screen = M("screens/NoteScreen.tsx", true);
    // The state the editor's find panel reports into…
    const setters = screen.elementsWith({ onFindPanelChange: true }).map((e) => e.attr("onFindPanelChange")!.initializer!.getText(e.file).replace(/^\{|\}$/g, "").trim());
    expect(setters.length, "the editor no longer reports its find panel").toBeGreaterThan(0);
    const states = screen
      .declarations()
      .map((d) => /^\[\s*(\w+)\s*,\s*(\w+)\s*\]$/.exec(d.name))
      .filter((m): m is RegExpExecArray => !!m && setters.includes(m[2]))
      .map((m) => m[1]);
    expect(states.length, "the find panel's state is gone").toBeGreaterThan(0);
    // …is one of the conditions the floating-bar mode (the reader chrome's overlay) steps aside for.
    const overlay = screen.callsOf("useReaderChrome")[0];
    expect(overlay, "the reader chrome hook is gone").toBeDefined();
    const overlayArg = overlay.args[2]?.getText(overlay.file) ?? "";
    const overlayDecl = screen.declarations().find((d) => d.name === overlayArg);
    const condition = overlayDecl?.init.text ?? overlayArg;
    expect(states.some((s) => new RegExp(`&& !${s}\\b|^!${s}\\b`).test(condition))).toBe(true);
  });
});
