import { chai, describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, enclosing, escapeRegExp, Facts, literalOf, normalize, styles, valueOf, type ElementFact } from "@plainva/ui/testing/sourceFacts";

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
 * What a file of the phone DOES, read from its syntax tree (stability plan
 * R18, finding S17). The wiring rules below ask these questions instead of
 * matching the file's text: which shared function is called, which element is
 * drawn with which attribute, which member an object is written with. A line
 * break, props in another order, a renamed local or other quotes leave them
 * green; dropping the rule does not. Each question is asked of the file alone
 * (`code(file)`), and where a rule held a PLACE inside a file — the time
 * grid's head, the entry sheet, the back handler — that place is found first
 * by its contract (a test id, the call it makes) and asked `inside()`, so the
 * same form elsewhere in the file cannot answer for it (review R18-1, S-1).
 * See packages/ui/src/testing/test-sourceFacts.ts.
 */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The same for a file of the shared UI package. */
const U = (rel: string, alone = false): Facts => code(`packages/ui/src/${rel}`, { alone });
/** The phone's stylesheet as selectors and their declarations, however they are grouped and laid out. */
const mobileCss = () => styles("apps/mobile/src/mobile.css");
/** `apps/mobile/src/mobile.css:<line>` of the last rule for a selector (any media query), for messages. */
const mobileCssWhere = (selector: string) => {
  const rules = mobileCss().rulesFor(selector, null);
  return `apps/mobile/src/mobile.css:${rules.length ? rules[rules.length - 1].line : "?"}`;
};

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
  // The frozen copy of main's planner that reminderAwaitedRuntime.test.ts compares with: the same
  // notification tint as above, never drawn by the app (review c1-2, rule 1).
  "__fixtures__/reminderSchedulerMain.ts": { hex: 1 },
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

describe("a red guard says where", () => {
  it("prints a list of product places in full, not as [ Array(1) ] (vite.config.ts chaiConfig)", () => {
    expect(chai.config.truncateThreshold, "the mobile test config prints values in full (chaiConfig.truncateThreshold: 0)").toBe(0);
  });
});

describe("mobile design language ratchet", () => {
  const actual = scan();

  it("no file exceeds its frozen budget (use the shared tokens instead)", () => {
    const regressions: string[] = [];
    for (const [file, counts] of Object.entries(actual)) {
      for (const [rule, n] of Object.entries(counts)) {
        const allowed = BUDGET[file]?.[rule] ?? 0;
        if (n > allowed) regressions.push(`apps/mobile/src/${file}: ${rule} ${n} > budget ${allowed}`);
      }
    }
    expect(regressions, "no file exceeds its frozen budget of raw style values — use the shared tokens").toEqual([]);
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
    expect(stale, "no budget sits above the real count — lower it to what the file holds").toEqual([]);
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
      for (const e of surface.elementsOf("header")) offenders.push(`${e.where}: writes its own <header>`);
      for (const e of surface.elementsWith({ className: /(^|\s)m-(header|topbar)/ })) offenders.push(`${e.where}: uses a retired header class`);
    }
    expect(offenders, "a surface asks AppBar for its header — it writes no <header> and no m-header/m-topbar of its own").toEqual([]);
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
        if (handlers.some(opensSettings)) offenders.push(`${button.where}: a ⋮ carries the app settings`);
      }
    }
    expect(offenders, "a ⋮ means actions on the open object — it never opens the app settings").toEqual([]);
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
        // The value, however it is written (`500`, a same-file constant).
        const lit = literalOf(delay, timer.file);
        const ms = typeof lit === "number" ? lit : NaN;
        if (ms >= 300 && ms <= 800) offenders.push(`${timer.where}: hold timer of ${ms}ms — use LONG_PRESS_MS`);
      }
    }
    expect(offenders, "a hold is timed by LONG_PRESS_MS only — no surface starts its own hold timer from a pointer-down").toEqual([]);
  });

  it("the hold duration is the one the rules name", () => {
    const hook = M("lib/useLongPress.ts", true);
    const decl = hook.declarations().find((d) => d.name === "LONG_PRESS_MS");
    expect(decl, `${hook.where}: the hold duration LONG_PRESS_MS is declared in the hook`).toBeTruthy();
    expect(hook.constant("LONG_PRESS_MS"), `the hold lasts 500 ms — ${decl!.at.where}`).toBe(500);
    // …and it is the hook's export, the one name every surface imports.
    const statement = enclosing(decl!.at.node, ts.isVariableStatement) as ts.VariableStatement | undefined;
    const exported = !!statement?.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    expect(exported, `LONG_PRESS_MS is the hook's export, the one name every surface imports — ${decl!.at.where}`).toBe(true);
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
        offenders.push(`apps/mobile/src/mobile.css:${line} ${selector}: re-applies --m-edge as a margin`);
      }
    }
    expect(offenders, "the page holds the edge — nothing inside it re-applies --m-edge as a margin").toEqual([]);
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
          offenders.push(`apps/mobile/src/mobile.css:${line} ${selector}: ${prop} ${value} — the page already holds the edge`);
        }
      }
    }
    expect(offenders, "a card carries no horizontal margin — the page already holds the edge").toEqual([]);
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
            `apps/mobile/src/mobile.css:${line} ${selector}: horizontal padding ${horizontal}`,
          );
        }
      }
    }
    expect(offenders, "a text row inside a card sits on var(--pv-row-pad-x), the row edge").toEqual([]);
  });

  /**
   * The other half of the grammar: the RHYTHM belongs to the page. Without this
   * the spacing is the sum of the children's own margins, and a field followed
   * by a card produced exactly zero — the missing gap under the templates
   * folder that started this round.
   */
  it("the settings surface carries the rhythm and cancels its children's margins", () => {
    expect(mobileCss().has(".m-settings"), ".m-settings must exist — it is the settings rhythm").toBe(true);
    expect(declOf(".m-settings", "flex-direction"), `.m-settings must be a flex column — ${mobileCssWhere(".m-settings")}`).toBe("column");
    expect(declOf(".m-settings", "gap") ?? declOf(".m-settings", "row-gap"), `.m-settings must carry the gap itself, from a spacing token — ${mobileCssWhere(".m-settings")}`).toMatch(/^var\(--space-/);

    expect(mobileCss().has(".m-settings > *"), ".m-settings > * must cancel child margins").toBe(true);
    expect(isZero(blockMargin(".m-settings > *", "top")), `.m-settings cancels its children's top margin — ${mobileCssWhere(".m-settings > *")}`).toBe(true);
    expect(isZero(blockMargin(".m-settings > *", "bottom")), `.m-settings cancels its children's bottom margin — ${mobileCssWhere(".m-settings > *")}`).toBe(true);
  });

  /**
   * A sheet is the other container that stacks arbitrary blocks, and it had no
   * rhythm at all: `.m-hint` carries only a BOTTOM margin, so an explanation
   * under an input sat flush against it — the hailing sheet, in the same
   * feedback round that found the page version (point 7).
   */
  it("the sheet carries a rhythm too, without squeezing what scrolls in it", () => {
    expect(mobileCss().has(".m-sheet"), ".m-sheet must exist").toBe(true);
    expect(declOf(".m-sheet", "flex-direction"), `.m-sheet must be a flex column — ${mobileCssWhere(".m-sheet")}`).toBe("column");
    expect(declOf(".m-sheet", "gap") ?? declOf(".m-sheet", "row-gap"), `.m-sheet must carry the gap itself, from a spacing token — ${mobileCssWhere(".m-sheet")}`).toMatch(/^var\(--space-/);

    expect(mobileCss().has(".m-sheet > *"), ".m-sheet > * must cancel child margins").toBe(true);
    expect(isZero(blockMargin(".m-sheet > *", "top")), `.m-sheet cancels its children's top margin — ${mobileCssWhere(".m-sheet > *")}`).toBe(true);
    expect(isZero(blockMargin(".m-sheet > *", "bottom")), `.m-sheet cancels its children's bottom margin — ${mobileCssWhere(".m-sheet > *")}`).toBe(true);
    // A scrolling flex column shrinks its children unless told not to; without
    // this a long sheet would be squeezed instead of scrolled.
    const shrink = declOf(".m-sheet > *", "flex-shrink") ?? declOf(".m-sheet > *", "flex")?.split(/\s+/)[1];
    expect(shrink, `.m-sheet children must keep their intrinsic height (flex-shrink 0) — ${mobileCssWhere(".m-sheet > *")}`).toBe("0");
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
          offenders.push(`${row.where}: a lone indent — it has no sibling to be read against`);
        }
      }
    }
    expect(
      offenders,
      "an indented row is drawn by a list (.map) — a lone indent does not read as belonging; show a dependency by rendering the rows only while their switch is on",
    ).toEqual([]);
  });
});

describe("sheets are navigation state", () => {
  it("the back handler asks the sheet stack first", () => {
    // The handler registered for the system back button — inline or as a
    // local function of the shell, whatever it is called.
    const app = M("App.tsx");
    const registrations = app.callsOf("addListener").filter((c) => c.argsMatch("backButton"));
    const handlers = registrations.flatMap((c) => {
      const h = c.args[1];
      if (!h) return [];
      if (ts.isIdentifier(h)) return app.declarations().filter((d) => d.name === h.text).map((d) => d.init);
      return [new Facts([{ rel: c.rel, file: c.file, node: h }])];
    });
    expect(handlers.length, `${app.where}: the system back button must have a handler (addListener("backButton", …))`).toBeGreaterThan(0);
    for (const back of handlers) {
      const closes = back.callsOf("closeTopSheet");
      const steps = back.callsOf("backStep");
      expect(closes.length, `the back handler consults the sheet stack (closeTopSheet) — ${back.where}`).toBeGreaterThan(0);
      expect(steps.length, `the back handler pops a screen through backStep — ${back.where}`).toBeGreaterThan(0);
      for (const step of steps) {
        expect(Math.min(...closes.map((c) => c.node.pos)) < step.node.pos, `the sheet stack is asked before a screen is popped — ${step.where}`).toBe(true);
        // …and a closed sheet ends the press: the screen is popped only where
        // closing a sheet answered "nothing was open".
        const stopsAtSheet = back.conditionsOf(step).some((c) => c.holds === false && c.test.calls("closeTopSheet"));
        expect(stopsAtSheet, `back closes the topmost sheet and stops there — backStep runs only when closeTopSheet() closed nothing — ${step.where}`).toBe(true);
      }
    }
  });

  it("every dismissable sheet registers through the grip", () => {
    const grip = M("components/SheetGrip.tsx");
    expect(grip.calls("registerSheet"), `the grip registers its sheet with the back stack (registerSheet) — ${grip.where}`).toBe(true);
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
        const line = mobileCss().rules.find((r) => r.at.includes(query))?.line ?? "?";
        if (px >= 400 && px <= 1200) offenders.push(`apps/mobile/src/mobile.css:${line}: media query at ${px}px`);
      }
    }
    expect(offenders, "the window classes govern 400–1200 px — a surface keys on [data-window], never on its own media query").toEqual([]);
  });

  it("the rail and the split are keyed on the published class", () => {
    // Selectors, with the attribute value's quotes as optional as CSS has them.
    const selectors = mobileCss().rules.flatMap((r) => r.selectors).map((sel) => sel.replace(/["']/g, ""));
    expect(selectors.some((sel) => sel.includes("[data-window=medium]")), "apps/mobile/src/mobile.css: the split is keyed on [data-window=medium]").toBe(true);
    expect(selectors.some((sel) => sel.includes("[data-window=expanded]")), "apps/mobile/src/mobile.css: the split is keyed on [data-window=expanded]").toBe(true);
    expect(selectors.some((sel) => /\.m-tabbar--rail(?![\w-])/.test(sel)), "apps/mobile/src/mobile.css: the rail is a class of the bar (.m-tabbar--rail)").toBe(true);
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
    .map((r) => ({ selectors: r.selectors, decls: r.decls, line: r.line }));
  const declOf = (selector: string, prop: string) => mobileCss().decl(selector, prop, null);

  it("the phone bar is out of the flow", () => {
    expect(mobileCss().has(".m-tabbar:not(.m-tabbar--rail)"), "apps/mobile/src/mobile.css: the phone bar rule .m-tabbar:not(.m-tabbar--rail) not found").toBe(true);
    expect(
      declOf(".m-tabbar:not(.m-tabbar--rail)", "position"),
      `the phone bar floats (position: fixed), or its height reaches the scroll container — ${mobileCssWhere(".m-tabbar:not(.m-tabbar--rail)")}`,
    ).toBe("fixed");
  });

  it("every retreat effect stays inside that bar", () => {
    expect(awayRules.length, "apps/mobile/src/mobile.css: no .is-away rules found — did the state get renamed?").toBeGreaterThan(0);
    const escapes = awayRules
      .flatMap((r) => r.selectors.map((sel) => ({ sel, line: r.line })))
      .filter(({ sel }) => ![".m-tabbar", ".m-note-chrome", ".m-note-pencil"].some((prefix) => sel.startsWith(prefix)))
      .map(({ sel, line }) => `apps/mobile/src/mobile.css:${line}: ${sel}`);
    expect(escapes, "every retreat (.is-away) effect lands inside the floating bar — anything outside it can move the page").toEqual([]);
  });

  it("the scrolling surface reserves a constant strip", () => {
    expect(mobileCss().has(".m-page"), "apps/mobile/src/mobile.css: .m-page rule not found").toBe(true);
    // The reservation is a token, not a value derived from the bar's current
    // height: a reservation that followed the shrinking would BE the shake.
    const reserve = mobileCss().rulesFor(".m-page").flatMap((r) => r.decls).filter(([p]) => /^padding(-bottom|-block(-end)?)?$/.test(p));
    expect(reserve.some(([, v]) => v.includes("var(--m-bar-space)")), `the page reserves the bar's strip as a token (var(--m-bar-space)) — ${mobileCssWhere(".m-page")}`).toBe(true);
    const touching = awayRules.filter((r) => r.selectors.some((sel) => sel.includes("m-page"))).map((r) => `apps/mobile/src/mobile.css:${r.line}`);
    expect(touching, "no retreat rule may resize the scrolling surface").toEqual([]);
  });

  it("the dead zone is wider than the shift the retreat used to cause", () => {
    const scroll = M("services/chromeScroll.ts", true);
    const zone = scroll.constant("CHROME_SCROLL_DEAD_ZONE");
    const at = scroll.declarations().find((d) => d.name === "CHROME_SCROLL_DEAD_ZONE")?.at.where ?? scroll.where;
    expect(typeof zone, `the dead zone CHROME_SCROLL_DEAD_ZONE is a number — ${at}`).toBe("number");
    // ~21px was the measured collapse (6px padding + the label's 1.4em). The
    // structural fix already removes the loop; this is the second lock, so a
    // later change that puts a resizing element back into the flow cannot
    // restart the oscillation from a single correction.
    expect(zone as number, `the dead zone is wider than the ~21 px the retreat used to shift — ${at}`).toBeGreaterThanOrEqual(21);
  });

  it("the retreat animates monotonically", () => {
    // An overshoot carries a shrinking bar past its target and back, which
    // reads as a wobble rather than as momentum (§ 3.8).
    // Both carry the retreat: the bar's padding and the label's height.
    for (const name of [".m-tabbar", ".m-tab-label"]) {
      expect(mobileCss().has(name), `apps/mobile/src/mobile.css: ${name} rule not found`).toBe(true);
      const timing = mobileCss()
        .rulesFor(name, null)
        .flatMap((r) => r.decls.map(([p, v]) => ({ p, v, line: r.line })))
        .filter(({ p }) => p === "transition" || p === "transition-timing-function");
      const springs = timing.filter(({ v }) => v.includes("--ease-spatial")).map(({ p, v, line }) => `apps/mobile/src/mobile.css:${line} ${name}: ${p}: ${v}`);
      expect(springs, `${name}: the retreat animates monotonically — never on the overshooting spring (--ease-spatial)`).toEqual([]);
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
      expect(mobileCss().has(selector), `apps/mobile/src/mobile.css: ${selector} rule not found`).toBe(true);
      expect(mobileCss().decl(selector, "min-width", null), `${selector} may shrink below its content (min-width: 0): ${why} — ${mobileCssWhere(selector)}`).toMatch(/^0(px)?$/);
    });
  }

  it("the shell refuses to scroll sideways at all", () => {
    expect(mobileCss().has("#root"), "apps/mobile/src/mobile.css: #root rule not found").toBe(true);
    // `clip`, not `hidden`: hidden would still be a scroll container.
    const x = mobileCss().decl("#root", "overflow-x", null) ?? mobileCss().decl("#root", "overflow", null)?.split(/\s+/)[0];
    expect(x, `the shell refuses the horizontal axis (#root overflow-x: clip) — ${mobileCssWhere("#root")}`).toBe("clip");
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
    expect(callers.length, "apps/mobile/src: fewer than six callers of usePullToRefresh — did the hook get renamed?").toBeGreaterThan(5);
    const silent = callers.filter((r) => drawnIndicators(r).length === 0).map((r) => M(r, true).callsOf("usePullToRefresh")[0]?.where ?? r);
    expect(silent, "a surface that wires pull-to-refresh draws the indicator the hook hands it — a gesture without it is a defect").toEqual([]);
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
        // The holder's class, by its value (whatever its quotes or braces).
        const className = holder.openingElement.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && ts.isIdentifier(a.name) && a.name.text === "className");
        if (!className?.initializer || !/m-page/.test(String(valueOf(className.initializer, use.file)))) continue;
        const first = holder.children.find((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
        if (first === use.node.parent) offenders.push(`${use.where}: the indicator is the page's first child`);
      }
    }
    expect(offenders, "the refresh indicator hangs below the app bar — it is never the first child of an m-page").toEqual([]);
  });
});

/**
 * The context surface is ONE implementation (S14). It arrives over the work on
 * a phone and stands beside it on a wide window — the same six sections either
 * way. A second component for the docked case would drift within a release.
 */
describe("the context surface has one implementation", () => {
  /** The default a component gives a prop in its parameter list (`{ docked = false }`), by value, with where it stands. */
  function propDefault(f: Facts, prop: string): { value: string | number | boolean; where: string } | undefined {
    for (const root of f.roots) {
      let found: { value: string | number | boolean; where: string } | undefined;
      const visit = (n: ts.Node) => {
        if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === prop && !n.propertyName && n.initializer && ts.isObjectBindingPattern(n.parent) && ts.isParameter(n.parent.parent)) {
          found = { value: valueOf(n.initializer, root.file), where: `${root.rel}:${root.file.getLineAndCharacterOfPosition(n.getStart(root.file)).line + 1}` };
        }
        ts.forEachChild(n, visit);
      };
      visit(root.node);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  /** Whether a node runs only where the `docked` prop is (`holds`) true or false — through `?:`, `&&`, `if`, an early return, a local helper or variable. */
  const underDocked = (f: Facts, at: { rel: string; file: ts.SourceFile; node: ts.Node }, holds: boolean) =>
    f.conditionsOf(at).some((c) => {
      const test = c.test.roots[0].node;
      const isProp = (ts.isIdentifier(test) && test.text === "docked") || (ts.isPropertyAccessExpression(test) && test.name.text === "docked");
      return isProp && c.holds === holds;
    });

  it("docks rather than being rebuilt", () => {
    const sheet = M("components/NoteContextSheet.tsx");
    const fallback = propDefault(sheet, "docked");
    expect(fallback?.value, `the sheet takes a \`docked\` prop that defaults to false (an overlay unless asked) — ${fallback?.where ?? sheet.where}`).toBe(false);
    // Docked means: a column, not a backdrop — the classes chosen on the prop.
    for (const [cls, holds] of [["m-col m-col--context", true], ["m-sheet-backdrop", false]] as const) {
      const at = sheet.stringsWhere(cls).filter((s) => valueOf(s.node, s.file) === cls);
      expect(at.length, `${sheet.where}: the sheet names its ${holds ? "docked column" : "overlay backdrop"} class "${cls}"`).toBeGreaterThan(0);
      expect(at.every((s) => underDocked(sheet, s, holds)), `"${cls}" is chosen only where docked is ${holds} — ${at.map((s) => s.where).join(", ")}`).toBe(true);
    }
    // …and no grip: every grip the sheet draws is drawn only while it is not docked.
    const grips = sheet.elementsOf("SheetGrip");
    expect(grips.length, `${sheet.where}: the overlay sheet draws a grip (SheetGrip)`).toBeGreaterThan(0);
    const loose = grips.filter((g) => !underDocked(sheet, g, false)).map((g) => g.where);
    expect(loose, "a docked context column carries no grip — every SheetGrip is drawn only while docked is false").toEqual([]);
  });

  it("the third column reuses that component", () => {
    const screen = M("screens/NoteScreen.tsx");
    // Whatever order its props stand in: the third column IS this component and IS docked.
    expect(screen.renders("NoteContextSheet", { docked: true }), `${screen.where}: the third column is NoteContextSheet, drawn docked`).toBe(true);
    expect(screen.mentions(/(^|\s)m-worksplit(\s|$)/), `${screen.where}: the note screen lays the columns out in an m-worksplit`).toBe(true);
  });

  it("docking takes a wide window AND a decision", () => {
    // Two conditions, because either alone produced a defect: the class alone
    // gave an 840 px tablet three squeezed columns, and a preference alone
    // would put a column into a phone (finding 2026-08-21).
    const screen = M("screens/NoteScreen.tsx");
    expect(screen.uses("getCanDock"), `${screen.where}: the width side of the gate (getCanDock) is gone`).toBe(true);
    expect(screen.uses("contextPanelDocked"), `${screen.where}: the remembered choice (contextPanelDocked) is gone`).toBe(true);
    // What the layout is docked by: a local that is the conjunction of the
    // window class and the remembered choice (followed through whatever locals
    // carry them), and that decides the layout — a test the screen branches on.
    const needsBoth = screen.declarations().filter((d) => {
      const b = d.init.roots[0].node;
      if (!ts.isBinaryExpression(b) || b.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) return false;
      return (screen.dependsOn(b.left, "getCanDock") && screen.dependsOn(b.right, "contextPanelDocked")) || (screen.dependsOn(b.right, "getCanDock") && screen.dependsOn(b.left, "contextPanelDocked"));
    });
    const decides = needsBoth.filter((d) => screen.conditionals().some((c) => c.test.uses(d.name)));
    expect(decides.length, `${screen.where}: docking needs both a wide window (getCanDock) AND the remembered choice (contextPanelDocked), and the layout branches on that`).toBeGreaterThan(0);
    // ONE button: it docks where a column fits and opens the sheet where it
    // does not - never a second control that exists on one size only.
    const sheetState = screen.gatesOf("NoteContextSheet").map((g) => g.setter);
    expect(sheetState.length, `${screen.where}: the sheet is opened by a state of the screen`).toBeGreaterThan(0);
    expect(
      screen.conditionals().some((c) =>
        c.test.roots.some((r) => screen.dependsOn(r.node, "getCanDock")) &&
        c.then.uses("contextPanelDocked") &&
        !!c.else && sheetState.some((setter) => c.else!.calls(setter)),
      ),
      `${screen.where}: one button docks where a column fits (contextPanelDocked) and otherwise opens the sheet — never a control on one size only`,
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
    const possible = app.fieldNames("useAdaptiveSplit", "splitPossible");
    expect(possible.length, `${app.where}: the shell reads splitPossible from useAdaptiveSplit`).toBeGreaterThan(0);
    const handed = app.elementsWith({ onToggleNav: true });
    expect(handed.length, `${app.where}: the shell hands the rail its switch (onToggleNav)`).toBeGreaterThan(0);
    for (const e of handed) {
      const init = e.attr("onToggleNav")!.initializer;
      let value: ts.Node | undefined = init && ts.isJsxExpression(init) ? init.expression : init;
      while (value && ts.isParenthesizedExpression(value)) value = value.expression;
      const ok =
        !!value &&
        ts.isConditionalExpression(value) &&
        possible.includes(normalize(value.condition, e.file)) &&
        normalize(value.whenFalse, e.file) === "undefined";
      expect(ok, `the rail is handed the switch only when a column exists (onToggleNav = splitPossible ? … : undefined) — ${e.where}`).toBe(true);
    }
  });

  it("the switch is in the rail, and only there", () => {
    const nav = M("components/NavBar.tsx");
    const toggles = nav.elementsWith({ "data-testid": "rail-nav-toggle" });
    expect(toggles.length, `${nav.where}: the rail draws the switch (data-testid rail-nav-toggle)`).toBeGreaterThan(0);
    for (const e of toggles) {
      // A tool, not a destination: no `m-tab`, so no label to clip at 76px.
      expect(e.has("className", "m-railtool"), `the switch is a rail tool (class m-railtool), not a tab — ${e.where}`).toBe(true);
      // Its accessible name is the desktop's own wording — one phrase per act.
      expect(e.inside().translates("titlebar.toggleLeftSidebar"), `the switch is named by the desktop's titlebar.toggleLeftSidebar — ${e.where}`).toBe(true);
    }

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
      // Every spelling counts: `s.navSidebarCollapsed`, `s["navSidebarCollapsed"]`,
      // a destructured binding, an object key; a form the tree cannot read throws.
      if (!readFileSync(file, "utf8").includes("navSidebarCollapsed")) continue;
      for (const u of M(relative(SRC, file).replace(/\\/g, "/"), true).usesOf("navSidebarCollapsed")) offenders.push(u.where);
    }
    expect(offenders, "the navigator switch lives in the rail only — no other surface reads navSidebarCollapsed").toEqual([]);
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
    expect(marks.length, `${screen().where}: every row-shaped view marks its rows with data-row-path (seven views; found ${marks.map((m) => m.where).join(", ")})`).toBeGreaterThanOrEqual(7);
  });

  it("finds the target through the marker, not through a per-view handler", () => {
    // ONE delegated listener looks the row up by its marker…
    const lookups = screen().callsOf("closest").filter((c) => c.argsMatch("[data-row-path]"));
    expect(lookups.length, `${screen().where}: the row is found through its marker (closest("[data-row-path]"))`).toBeGreaterThan(0);
    // …and the function that does it opens the entry sheet.
    const setters = rowMenu().map((g) => g.setter);
    expect(setters.length, `${screen().where}: the entry sheet (RowActionSheet) is opened by a state of the screen`).toBeGreaterThan(0);
    const holders = screen().functionsWhere((f) => f.calls("closest", "[data-row-path]") && setters.some((s) => f.calls(s)));
    expect(holders.length, `the function that finds the row by its marker opens the entry sheet — ${lookups.map((c) => c.where).join(", ")}`).toBeGreaterThan(0);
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
    expect(sel, `${t.where}: the screen holds a row selection (useRowSelection)`).toBeTruthy();
    const whileSelecting = t.conditionals().filter((c) => c.test.text === `${sel}.active` && c.then.calls(`${sel}.toggle`) && !!c.else);
    // Read with its direction: no tap toggles the selection on the side where none is active.
    expect(
      t.conditionals().filter((c) => c.test.text === `${sel}.active` && !!c.else?.calls(`${sel}.toggle`)).map((c) => c.at.where),
      `a tap toggles the selection only while one is active (${sel}.active holds), never in the other branch`,
    ).toEqual([]);
    // The rule itself: one helper, not a condition copied into every view —
    // a local function (arrow or declaration) that toggles while selecting and
    // opens the note otherwise…
    const isFunction = (n: ts.Node) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
    const helpers = t.declarations().filter((d) => isFunction(d.init.roots[0].node) && whileSelecting.some((c) => c.else!.calls("onOpenNote") && d.init.roots[0].node.pos <= c.at.node.pos && c.at.node.end <= d.init.roots[0].node.end));
    expect(helpers.length, `${t.where}: one helper decides between selecting (${sel}.toggle) and opening (onOpenNote)`).toBeGreaterThan(0);
    // …and every row-shaped view routes through it rather than calling onOpenNote.
    const routed = Math.max(...helpers.map((h) => t.callCount(h.name)));
    expect(routed, `every row-shaped view taps through that helper (three or more) — ${helpers.map((h) => h.at.where).join(", ")}`).toBeGreaterThanOrEqual(3);
    // A cell tap must not open the editor mid-selection either: the other
    // branch opens the cell's editor sheet, not the note.
    const sheetSetters = t.gatesOf(/./).map((g) => g.setter);
    const cellEditor = t.declarations().filter((d) => isFunction(d.init.roots[0].node) && sheetSetters.some((s) => d.init.calls(s)) && !d.init.calls("onOpenNote"));
    expect(
      whileSelecting.some((c) => cellEditor.some((d) => c.else!.calls(d.name)) && !c.else!.calls("onOpenNote")),
      `${t.where}: a cell tap toggles while selecting and otherwise opens the cell's editor sheet, never the note`,
    ).toBe(true);
  });

  it("select-several is a NAMED entry in the sheet, not just a gesture", () => {
    // The rule from 2026-08-13: a gesture nobody can see is not a feature. And
    // it is FIRST, because it changes what the list does, not what the row does.
    // The entry sheet: the one that offers opening the entry.
    // Its entries: the element itself, and the list it is handed when that
    // list is kept in a local of the screen.
    const t = screen();
    const entriesOf = (e: ElementFact): Facts => {
      const init = e.attr("actions")?.initializer;
      const value = init && ts.isJsxExpression(init) ? init.expression : undefined;
      if (value && ts.isIdentifier(value)) {
        const d = t.declarations().find((x) => x.name === value.text);
        if (d) return t.within([e, d.init.roots[0]]);
      }
      return e.inside();
    };
    const entrySheets = t.elementsOf("RowActionSheet").filter((e) => entriesOf(e).translates("database.entryOpen"));
    expect(entrySheets.length, `${t.where}: the entry sheet (a RowActionSheet offering database.entryOpen) is drawn`).toBeGreaterThan(0);
    for (const e of entrySheets) {
      const sheet = entriesOf(e);
      const selectAt = sheet.translations("mobile.selectMany").map((c) => c.node.pos);
      const openAt = sheet.translations("database.entryOpen").map((c) => c.node.pos);
      expect(selectAt.length, `the entry sheet names select-several (mobile.selectMany) — ${e.where}`).toBeGreaterThan(0);
      expect(Math.min(...selectAt) < Math.min(...openAt), `select-several is the FIRST entry, before opening the entry — ${e.where}`).toBe(true);
    }
  });

  it("the board keeps its own hold — the selection does not steal the drag", () => {
    const t = screen();
    // The board and the pinboard arm a DRAG on hold; the delegated listener is
    // scoped to the row container so the two gestures never compete (S20):
    // it hangs on an element the screen holds a ref to, never on the document.
    const holds = t.callsOf("addEventListener").filter((c) => c.argsMatch("pointerdown"));
    expect(holds.length, `${t.where}: the screen listens for pointerdown on its rows`).toBeGreaterThan(0);
    const receiverOf = (c: (typeof holds)[number]) => {
      const target = c.target;
      return ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target) ? normalize(target.expression, c.file) : "";
    };
    const global = holds.filter((c) => /^(window|document|globalThis)\b/.test(receiverOf(c))).map((c) => c.where);
    expect(global, "the delegated hold listener hangs on the row container, never on the window or the document").toEqual([]);
    const refs = t.bindings("useRef");
    expect(
      refs.some((r) => t.elementsWith({ ref: r, className: /(^|\s)m-baserows(\s|$)/ }).length > 0),
      `${t.where}: the row container (m-baserows) carries the ref of the hold listener`,
    ).toBe(true);
    // The board's own hold still ends in the same sheet, not in a selection:
    // the sheet's state is set with the dragged entry's path and title.
    const setters = rowMenu().map((g) => g.setter);
    const opened = t.callsOf(/./).filter((c) => setters.some((s) => c.callee === s) && c.args[0] && ts.isObjectLiteralExpression(c.args[0]));
    /** Whether the object's member reads the same-named field of something (`path: drag.path`). */
    const fromField = (c: (typeof opened)[number], field: string) =>
      new Facts([{ rel: c.rel, file: c.file, node: c.args[0] }]).propertiesOf(field).some((p) => {
        const v = p.value;
        return p.node.parent === c.args[0] && (ts.isPropertyAccessExpression(v) ? v.name.text === field : ts.isElementAccessExpression(v) && literalOf(v.argumentExpression, c.file) === field);
      });
    expect(
      opened.some((c) => fromField(c, "path") && fromField(c, "title")),
      `${t.where}: the board's hold opens the entry sheet with the dragged entry's path and title — not a selection`,
    ).toBe(true);
  });

  it("the peek reads the position from the loaded rows", () => {
    // A second query would be a second truth: the sheet must show the position
    // in the view the user is looking at — the rows the view already holds.
    const peeks = screen().callsOf("buildEntryPeek");
    expect(peeks.length, `${screen().where}: the peek is built by the shared buildEntryPeek`).toBeGreaterThan(0);
    for (const p of peeks) expect(!!p.args[0] && ts.isIdentifier(p.args[0]), `the peek reads its position from the rows the view already holds, not a second query — ${p.where}`).toBe(true);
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
    expect(ops.calls("applyRelationWrite"), `${ops.where}: a relation is written through the shared applyRelationWrite`).toBe(true);
    // The two config mutations belong to that orchestration, not to us.
    const own = [...ops.usesOf("addReverseColumnToConfig"), ...ops.usesOf("removeReverseColumnFromConfig")].map((u) => u.where);
    expect(own, "the reverse column is the shared orchestration's business — the phone never edits it itself").toEqual([]);
  });

  it("derives the reverse intent rather than deciding it locally", () => {
    const sheet = M("screens/base/PropertyEditSheet.tsx");
    expect(sheet.calls("reverseIntentFor"), `${sheet.where}: the reverse intent comes from the shared reverseIntentFor`).toBe(true);
    expect(sheet.calls("reverseColumnState"), `${sheet.where}: the reverse column's state comes from the shared reverseColumnState`).toBe(true);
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
    expect(sheet().calls("offeredViewTypes"), `${sheet().where}: the offered types come from the shared offeredViewTypes`).toBe(true);
    // A type's label is the catalog's label key for it.
    expect(
      sheet().callsOf("baseViewTypeMeta").some((c) => ts.isPropertyAccessExpression(c.node.parent) && c.node.parent.name.text === "labelKey"),
      `${sheet().where}: a type's label is the catalog's baseViewTypeMeta(…).labelKey`,
    ).toBe(true);
  });

  it("nests through the shared tree rather than its own", () => {
    // The cycle guard and the "parent outside the result set" rule are the kind
    // of detail two implementations get subtly different.
    expect(M("screens/base/BaseScreen.tsx").calls("buildSubItemsTree"), "apps/mobile/src/screens/base/BaseScreen.tsx: sub-items nest through the shared buildSubItemsTree").toBe(true);
    expect(sheet().calls("enableSubItemsConfig"), `${sheet().where}: sub-items are switched on through the shared enableSubItemsConfig`).toBe(true);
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
    for (const fn of ["detectEmbedScopeRelations", "computeContextScope", "getContextFilters"]) {
      expect(ops.calls(fn), `${ops.where}: an embedded database scopes through the shared ${fn}`).toBe(true);
    }
  });

  it("offers the note-side answer where the sidebar is", () => {
    // "Which database does this note belong to?" is a context section, not a
    // new surface — the sheet IS the desktop's right sidebar.
    expect(M("components/NoteContextSheet.tsx").property("value", "databases"), "apps/mobile/src/components/NoteContextSheet.tsx: the context sheet has a databases section").toBe(true);
    const section = M("components/NoteDatabasesSection.tsx");
    expect(section.calls("buildNoteDatabaseContext"), `${section.where}: the section reads the shared buildNoteDatabaseContext`).toBe(true);
    // Same deps as the cascade deletion: both must agree on "belongs to".
    expect(section.calls("buildMobilePlanDeps"), `${section.where}: the section builds on buildMobilePlanDeps, like the cascade deletion`).toBe(true);
  });
});

/**
 * The date formats a place of a surface asks for, each as its members and
 * their values: an options object written there (`{ weekday: "short", … }`),
 * or a named style handed to the shared date formatter (`"weekdayDay"`), read
 * from that formatter's style table when the module exists. Neither the
 * formatter (`Intl.DateTimeFormat` or the shared one) nor the quotes matter.
 */
function dateShapesIn(place: Facts): Array<Map<string, string | number | boolean>> {
  const out: Array<Map<string, string | number | boolean>> = [];
  const take = (obj: ts.ObjectLiteralExpression, file: ts.SourceFile) => {
    const members = new Map<string, string | number | boolean>();
    for (const p of obj.properties) {
      if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) members.set(p.name.text, valueOf(p.initializer, file));
    }
    if (members.size) out.push(members);
  };
  for (const r of place.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isObjectLiteralExpression(n)) take(n, r.file);
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  const table = "packages/ui/src/lib/dateTimeFormat.ts";
  if (existsSync(join(SRC, "../../..", table))) {
    const decl = code(table).declarations().find((d) => d.name === "DATE_STYLES");
    let styles = decl?.init.roots[0].node;
    while (styles && (ts.isAsExpression(styles) || ts.isSatisfiesExpression(styles) || ts.isParenthesizedExpression(styles))) styles = styles.expression;
    if (decl && styles && ts.isObjectLiteralExpression(styles)) {
      const named = place.stringsWhere(/^\w+$/).map((s) => valueOf(s.node, s.file));
      for (const p of styles.properties) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && named.includes(p.name.text) && ts.isObjectLiteralExpression(p.initializer)) take(p.initializer, decl.at.file);
      }
    }
  }
  return out;
}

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
    expect(svc().calls("createCalendarEvent"), `${svc().where}: a new event is written through the shared createCalendarEvent`).toBe(true);
    // Updating and deleting go through the shared blocker rule since K3 (plan
    // Befunde 2026-10-06), which calls `updateCalendarEvent` and
    // `deleteCalendarEvent` itself and passes the change on to the blockers —
    // one layer further up, the same rules underneath.
    expect(svc().calls("updateEventWithBlockers"), `${svc().where}: an edit goes through the shared blocker rule (updateEventWithBlockers)`).toBe(true);
    expect(svc().calls("deleteEventWithBlockers"), `${svc().where}: a deletion goes through the shared blocker rule (deleteEventWithBlockers)`).toBe(true);
    const bypass = [...svc().callsOf("updateCalendarEvent"), ...svc().callsOf("deleteCalendarEvent")].map((c) => c.where);
    expect(bypass, "editing and deleting go through the blocker rule, never straight to updateCalendarEvent/deleteCalendarEvent").toEqual([]);
  });

  it("does not call the provider targets directly for events", () => {
    // A direct provider call (`target.createEvent(…)`, `target["createEvent"](…)`,
    // `.call`, a destructured alias — whatever the target is called here)
    // would bypass every rule above. The provider's method names are the
    // contract; no shared function of the phone goes by them.
    const direct = ["createEvent", "updateEvent", "deleteEvent"].flatMap((m) => svc().callsOf(m)).map((c) => `${c.where} ${c.callee}`);
    expect(direct, "the calendar is written through the shared rules — never by calling a provider target's createEvent/updateEvent/deleteEvent").toEqual([]);
  });

  it("offers creating from the grid and from the bar", () => {
    // The agenda has no grid to tap; without the action it stayed read-only.
    expect(M("screens/PimCalendarScreen.tsx").calls("openCreate"), "apps/mobile/src/screens/PimCalendarScreen.tsx: the calendar offers creating (openCreate)").toBe(true);
    // The form itself moved into the shared editor with N1.3, so that both the
    // calendar and Today open an appointment through the same one.
    expect(editor().renders("EventEditSheet"), `${editor().where}: the shared editor draws the event form (EventEditSheet)`).toBe(true);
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
    for (const fn of ["eventFormFromEvent", "eventFormToDraft", "emptyEventForm"]) {
      expect(sheet().calls(fn), `${sheet().where}: the event form builds on the shared ${fn}`).toBe(true);
    }
  });

  it("marks the repeat rule and the attendees as touched when they are used", () => {
    expect(sheet().property("repeatTouched", "true"), `${sheet().where}: using the repeat rule marks it touched (repeatTouched: true)`).toBe(true);
    expect(sheet().property("attendeesTouched", "true"), `${sheet().where}: using the attendees marks them touched (attendeesTouched: true)`).toBe(true);
  });

  it("asks which occurrences before touching a series", () => {
    expect(editor().uses("seriesMaster"), `${editor().where}: the editor knows the series master (seriesMaster)`).toBe(true);
    expect(editor().calls("pimSeriesMaster"), `${editor().where}: the series master comes from the shared pimSeriesMaster`).toBe(true);
    expect(editor().translates("pim.seriesThis"), `${editor().where}: the editor asks "only this one" (pim.seriesThis) before touching a series`).toBe(true);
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
    for (const rel of ["screens/PimCalendarScreen.tsx", "screens/base/BaseScreen.tsx"]) {
      expect(M(rel).calls("useWeekStartDay"), `apps/mobile/src/${rel}: the week starts on the shared setting (useWeekStartDay)`).toBe(true);
    }
    // The template engine had the same gap: `{{weekday:…}}` fell back to Monday.
    // The phone's pipeline is the shared one, which reads the setting for every
    // template — asked or not (Sammelplan § 3.97).
    expect(M("services/templateInteractive.ts").calls("runTemplateInteractive"), "apps/mobile/src/services/templateInteractive.ts: templates run through the shared runTemplateInteractive").toBe(true);
    // …the shared context, which reads the stored setting for every template.
    const shared = U("lib/templateContext.ts");
    expect(shared.callsOf("weekStartDayOf").some((c) => c.inside().calls("getWeekStartSetting")), `${shared.where}: a template's week start is weekStartDayOf(the stored setting)`).toBe(true);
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
    // The place: the time grid, found by its test id — the head and the
    // all-day strip are asked INSIDE it, so a head or a format elsewhere in the
    // screen (the day view's label, the agenda's headings) cannot answer for it.
    const grid = screen.element({ "data-testid": "pim-timegrid" });
    const heads = grid.inside().elementsWith({ "data-testid": "pim-timegrid-head" });
    expect(heads.length, `the time grid carries its pinned head (pim-timegrid-head) — ${grid.where}`).toBeGreaterThan(0);
    // The day column names its date: the head formats a short weekday AND the
    // day of the month — however the format is written (an options object, or
    // a named style of the shared date formatter).
    for (const head of heads) {
      const shapes = dateShapesIn(head.inside());
      expect(
        shapes.some((o) => o.get("weekday") === "short" && o.get("day") === "numeric"),
        `each day column of the time grid names its weekday AND its day of the month ({ weekday: "short", day: "numeric" }) — ${head.where} (formats there: ${shapes.map((o) => `{ ${[...o].map(([k, v]) => `${k}: ${v}`).join(", ")} }`).join("; ") || "none"})`,
      ).toBe(true);
    }
    expect(screen.uses("allDay"), `${screen.where}: the screen reads an event's allDay — no place for an all-day event otherwise`).toBe(true);
    expect(grid.inside().elementsWith({ "data-testid": "pim-allday-strip" }).length, `the time grid carries the all-day strip (pim-allday-strip) — ${grid.where}`).toBeGreaterThan(0);
    // Pinned with the header and held to the desktop's five rows (wish
    // 2026-10-19): the shared plan, not a second rule.
    expect(screen.calls("planAllDayRows"), `${screen.where}: the all-day rows follow the shared planAllDayRows`).toBe(true);
  });

  it("offers the week and the month the desktop has", () => {
    const screen = M("screens/PimCalendarScreen.tsx");
    expect(screen.calls("buildWeekCells"), `${screen.where}: the week comes from the shared buildWeekCells`).toBe(true);
    expect(screen.calls("buildMonthCells"), `${screen.where}: the month comes from the shared buildMonthCells`).toBe(true);
    // A month steps by months; stepping by 30 days skips February: somewhere a
    // month is computed as the current month plus a step.
    const monthStep = screen.callsOf("getMonth").some((c) => ts.isBinaryExpression(c.node.parent) && c.node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken);
    expect(monthStep, `${screen.where}: the month view steps by months (getMonth() + step), not by days`).toBe(true);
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
    expect(svc.calls("resolveOrCreateMeetingNote"), `${svc.where}: a meeting note is made by the shared resolveOrCreateMeetingNote`).toBe(true);
    // Not a hand-rolled name/anchor next to it: no `plainva: { pim: … }` written here.
    const anchors = svc
      .propertiesOf("plainva")
      .filter((p) => ts.isObjectLiteralExpression(p.value) && new Facts([{ rel: p.rel, file: p.file, node: p.value }]).propertiesOf("pim").some((q) => q.node.parent === p.value))
      .map((p) => p.where);
    expect(anchors, "the meeting-note anchor (plainva.pim) is written by the shared builder only, never by hand here").toEqual([]);
  });

  it("offers the meeting note from the event menu", () => {
    // The menu is the event's peek sheet; its entry is the contract between
    // the two files: the sheet names the act and calls `onMeetingNote`, the
    // shared editor hands it a step that opens the note through the shared
    // `openMeetingNoteFor` (inline or through a local function it calls).
    const peek = M("components/EventPeekSheet.tsx");
    const entry = peek.element({ "data-testid": "event-peek-note" });
    expect(entry.inside().translates("pim.meetingNote"), `the event menu names the meeting note (pim.meetingNote) — ${entry.where}`).toBe(true);
    const press = entry.attr("onClick")?.initializer;
    expect(!!press && new Facts([{ rel: entry.rel, file: entry.file, node: press }]).uses("onMeetingNote"), `the entry's press is the menu's onMeetingNote — ${entry.where}`).toBe(true);
    const ed = editor();
    const sheets = ed.elementsOf("EventPeekSheet");
    expect(sheets.length, `${ed.where}: the shared editor draws the event menu (EventPeekSheet)`).toBeGreaterThan(0);
    for (const sheet of sheets) {
      const handed = sheet.attr("onMeetingNote")?.initializer;
      expect(handed, `the editor hands the menu its meeting-note step (onMeetingNote) — ${sheet.where}`).toBeTruthy();
      const step = new Facts([{ rel: sheet.rel, file: sheet.file, node: handed! }]);
      // The step itself, and the local functions it calls (one level).
      const locals = ed.declarations().filter((d) => step.calls(d.name) || step.uses(d.name));
      const opens = step.calls("openMeetingNoteFor") || locals.some((d) => d.init.calls("openMeetingNoteFor"));
      expect(opens, `the menu's meeting-note step opens the note through the shared openMeetingNoteFor — ${sheet.where}`).toBe(true);
    }
  });

  it("starts a new event in the configured calendar, not simply the first one", () => {
    expect(editor().calls("resolveDefaultCalendarKey"), `${editor().where}: a new event starts in the calendar the shared resolveDefaultCalendarKey names`).toBe(true);
    // The old "whatever is first" pre-selection must be gone: no calendar key
    // taken as the first element of a list.
    const first = editor()
      .propertiesOf("calendarKey")
      .filter((p) => /\[0\](\.\w+)?$|\.at\(0\)(\.\w+)?$/.test(normalize(p.value, p.file)))
      .map((p) => p.where);
    expect(first, "a new event never takes the first calendar of a list as its calendar").toEqual([]);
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
/** The names a file binds to functions whose body calls `fn` — the local builder of a shared list, whatever it is called (arrow, function expression or declaration). */
function buildersCalling(f: Facts, fn: string): string[] {
  return f
    .declarations()
    .filter((d) => {
      const init = d.init.roots[0].node;
      return (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isFunctionDeclaration(init)) && d.init.calls(fn);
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
    const named = (x: ts.Node | undefined) => !!x && (ts.isIdentifier(x) || ts.isStringLiteral(x)) && x.text === name;
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && named(n.name)) return true;
    const p = n.parent;
    return !!p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && named(p.name) && p.initializer === n;
  });
  expect(hits.length, `${f.where}: declares the function ${name}`).toBeGreaterThan(0);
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
    expect(screen.calls("replyAllRecipients"), `${screen.where}: reply-all asks the shared replyAllRecipients`).toBe(true);
    expect(screen.calls("buildForwardBody"), `${screen.where}: a forward is quoted by the shared buildForwardBody`).toBe(true);
    // One draft builder for reply and reply-all: the quoting must not diverge.
    // Every reply the screen hands on is made by the same local builder, and
    // reply-all hands it the shared recipients.
    const handed = screen.callsOf("onReply");
    const replies = handed.map((c) => c.args[0]).filter((a): a is ts.CallExpression => !!a && ts.isCallExpression(a));
    const builders = new Set(replies.map((a) => normalize(a.expression, a.getSourceFile())));
    expect(replies.length, `${screen.where}: reply and reply-all both hand on a built draft (onReply(builder(…)), twice or more)`).toBeGreaterThanOrEqual(2);
    expect([...builders], `reply and reply-all go through ONE draft builder — ${handed.map((c) => c.where).join(", ")}`).toHaveLength(1);
    expect(
      replies.some((a) => a.arguments.some((x) => new Facts([{ rel: screen.files[0], file: a.getSourceFile(), node: x }]).callsOf("replyAllRecipients").some((c) => c.node === x))),
      `reply-all hands the builder the shared recipients (replyAllRecipients(…)) — ${handed.map((c) => c.where).join(", ")}`,
    ).toBe(true);
  });

  it("actually sends the attachments instead of an empty array", () => {
    const screen = M("screens/MailComposeScreen.tsx");
    // What goes out is ONE list: the files of a forwarded original that have
    // arrived, then the files attached by hand — sending and filing a draft
    // both take it, so neither can leave one kind behind.
    const carried = resultsOf(screen, "useCarriedFiles");
    expect(carried.length, `${screen.where}: the composer carries the files of a forward (one useCarriedFiles result)`).toBe(1);
    const outgoing = screen
      .declarations()
      .filter((d) => {
        const init = d.init.roots[0].node;
        if (!ts.isArrayLiteralExpression(init) || init.elements.length !== 2) return false;
        const [first, second] = init.elements;
        if (!ts.isSpreadElement(first) || !ts.isSpreadElement(second)) return false;
        const attached = second.expression;
        return (
          normalize(first.expression, d.at.file) === `${carried[0]}.attachments` &&
          // the attached files, filtered (and perhaps mapped after that)
          new Facts([{ rel: d.at.rel, file: d.at.file, node: attached }]).callsOf("filter").length > 0
        );
      })
      .map((d) => d.name);
    expect(outgoing.length, `${screen.where}: ONE list goes out — the carried files, then the attached ones ([...carried.attachments, ...attached.filter(…)])`).toBe(1);
    const takes = (fn: string) => screen.callsOf(fn).some((c) => c.args.some((a) => ts.isIdentifier(a) && a.text === outgoing[0]));
    expect(takes("sendMail"), `${screen.where}: sending (sendMail) takes the one list`).toBe(true);
    expect(takes("appendDraft"), `${screen.where}: filing a draft (appendDraft) takes the one list`).toBe(true);
    // The hard-coded empty array is what made the whole pipeline unreachable.
    const empty = screen.callsOf("sendMail").filter((c) => c.args.some((a) => ts.isArrayLiteralExpression(a) && a.elements.length === 0)).map((c) => c.where);
    expect(empty, "sendMail never gets a hard-coded empty attachment list").toEqual([]);
  });

  it("forwards the files of the original by reference, and loads them by the shared rule", () => {
    // A forward carried the text and none of the files (finding 2026-10-09).
    // The message screen names the message; the composer fetches. The bytes
    // must not ride in the draft — it is its own nav path.
    const message = M("screens/MailMessageScreen.tsx");
    const named = message.propertiesOf("forward").filter((p) => new Facts([{ rel: p.rel, file: p.file, node: p.value }]).callsOf("forwardSource").some((c) => c.node === p.value));
    expect(named.length, `${message.where}: a forward names its original by reference (forward: forwardSource(…))`).toBeGreaterThan(0);
    const compose = M("screens/MailComposeScreen.tsx");
    expect(
      compose.callsOf("useCarriedFiles").some((c) => c.inside().property("source", /\.forward$/)),
      `${compose.where}: the composer loads the forwarded files through useCarriedFiles({ source: ….forward })`,
    ).toBe(true);
    const codec = M("screens/mail/mailNavRefs.ts");
    expect(codec.calls("readForwardSource", /\.forward$/), `${codec.where}: the forward reference is read by the shared readForwardSource`).toBe(true);
  });

  it("saves a received attachment by the rule the desktop reads too", () => {
    const message = M("screens/MailMessageScreen.tsx");
    // Into the folder the shared setting names.
    expect(message.calls("saveMailAttachment", undefined, /\.mailFolder$/), `${message.where}: an attachment is saved by the shared saveMailAttachment into the set mail folder (….mailFolder)`).toBe(true);
    // Not a second copy of where it goes and what it is called.
    expect(message.stringsWhere("/Attachments").map((s) => s.where), "where an attachment goes is the shared rule's — no /Attachments path here").toEqual([]);
    expect(message.callsOf("safeFileStem").map((c) => c.where), "what an attachment is called is the shared rule's — no safeFileStem here").toEqual([]);
  });

  it("asks the shared guess for an attachment's type", () => {
    const screen = M("screens/MailComposeScreen.tsx");
    expect(screen.calls("guessAttachmentMime"), `${screen.where}: an attachment's type comes from the shared guessAttachmentMime`).toBe(true);
    // Not a second extension table next to the shared one.
    expect(screen.stringsWhere("application/pdf").map((s) => s.where), "no second extension table next to the shared guess").toEqual([]);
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
    expect(screen.calls("appendDraft"), `${screen.where}: a draft is filed through the shared appendDraft`).toBe(true);
    expect(screen.calls("resolveDraftsMailbox"), `${screen.where}: the drafts mailbox comes from the shared resolveDraftsMailbox`).toBe(true);
    // Never a literal folder name: Graph localizes its drafts folder.
    expect(screen.stringsWhere(/^Drafts$/).map((s) => s.where), "the drafts mailbox is never a literal \"Drafts\" — Graph localizes it").toEqual([]);
  });

  it("asks the server for flagged, and only filters unread locally", () => {
    const screen = M("screens/MailListScreen.tsx");
    expect(screen.calls("listFlaggedEnvelopes"), `${screen.where}: flagged comes from the server (listFlaggedEnvelopes)`).toBe(true);
    // The list view filters unread itself.
    expect(screen.property("unreadOnly"), `${screen.where}: unread is the list view's own filter (unreadOnly)`).toBe(true);
    // The flagged query names one mailbox — it has no cross-account answer, so
    // its switch is not offered in "All inboxes" (the state the remembered
    // merged view starts from).
    const unified = statePairs(screen).filter((p) => p.init.calls("rememberedUnified")).map((p) => p.value);
    expect(unified.length, `${screen.where}: the merged view is a state of the screen (started from rememberedUnified)`).toBeGreaterThan(0);
    const flagged = screen.element({ "data-testid": "mail-filter-flagged" });
    expect(
      screen.conditionsOf(flagged).some((c) => c.holds === false && unified.some((u) => c.test.text === u)),
      `the flagged switch is offered only outside "All inboxes" (drawn under !merged view) — ${flagged.where}`,
    ).toBe(true);
  });

  it("lets the empty state tell 'nothing unread' from 'nothing here'", () => {
    expect(M("screens/mail/mailListView.ts").uses("isEmptyByFilter"), "apps/mobile/src/screens/mail/mailListView.ts: the list view tells a filtered-empty list apart (isEmptyByFilter)").toBe(true);
    const screen = M("screens/MailListScreen.tsx");
    expect(
      screen.conditionals().some((c) => c.test.uses("isEmptyByFilter") && c.then.translations().length > 0 && c.then.saysExactly("mail.noUnread") && c.then.saysExactly("mail.noAttachmentMatches")),
      `${screen.where}: where the filter empties the list, the empty state says so (mail.noUnread / mail.noAttachmentMatches), not "nothing here"`,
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
    /** Whether a condition says "the state is not active" where the node runs (`x !== "active"`, or `x === "active"` not holding), by value. */
    const notActive = (c: { test: Facts; holds: boolean }) => {
      const b = c.test.roots[0].node;
      if (!ts.isBinaryExpression(b)) return false;
      const op = b.operatorToken.kind;
      const names = valueOf(b.right, c.test.roots[0].file) === "active" || valueOf(b.left, c.test.roots[0].file) === "active";
      if (!names) return false;
      const differs = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
      const equals = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
      return (differs && c.holds) || (equals && !c.holds);
    };
    const cards = screen.elementsOf("DeviceSignInCard");
    expect(cards.length, `${screen.where}: the mail list draws the sign-in card (DeviceSignInCard)`).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card.has("onSignIn", "onOpenAccounts"), `the sign-in card leads to the accounts screen (onSignIn={onOpenAccounts}) — ${card.where}`).toBe(true);
      expect(screen.conditionsOf(card).some(notActive), `the sign-in card is drawn in the branch of a sign-in state that is not "active" — ${card.where}`).toBe(true);
    }
    // And the decision stays the shared rule rather than a match on the message:
    // wording changes, and an unreachable server must keep its own words.
    expect(screen.calls("accountRowState"), `${screen.where}: the sign-in state comes from the shared accountRowState`).toBe(true);
    expect(screen.stringsWhere(/^missing mail credentials$/).map((s) => s.where), "the decision is the shared rule, never a match on the message text").toEqual([]);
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
    expect(names.length, `${screen().where}: the composer asks the shared mailAccountCanSend once and keeps the answer`).toBe(1);
    return names[0];
  };
  /** Whether a `disabled` value waits for the files of a forwarded original (`carried.loading`, however it is named). */
  const waitsForFiles = (value: string) => {
    const carried = resultsOf(screen(), "useCarriedFiles")[0];
    const aliases = screen()
      .declarations()
      .filter((d) => d.init.text === `${carried}.loading`)
      .map((d) => d.name);
    return [`${carried}.loading`, ...aliases].some((n) => new RegExp(`(^|[^\\w.])${escapeRegExp(n)}\\b`).test(value));
  };

  it("asks the shared decision, never the SMTP host itself", () => {
    canSend();
    // A second rule next to the shared one is how the desktop went wrong —
    // under any spelling (`a.smtpHost`, `a["smtpHost"]`, a destructured field).
    expect(screen().usesOf("smtpHost").map((u) => u.where), "the composer decides Send by the shared mailAccountCanSend, never by the SMTP host").toEqual([]);
    const comparesMicrosoft = screen()
      .stringsWhere(/^microsoft$/)
      .filter((s) => {
        const p = s.node.parent;
        return !!p && ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind);
      })
      .map((s) => s.where);
    expect(comparesMicrosoft, "the composer does not single out the Microsoft provider — the shared decision knows it sends through Graph").toEqual([]);
  });

  it("closes both ways to send, and says what is missing", () => {
    // The bar's icon and the button under the body: one without the other
    // leaves a Send that can only fail. Both also wait while a file of a
    // forwarded original is on its way.
    const name = canSend();
    const closed = screen().elementsWith({ disabled: (v) => negates(v, name) && waitsForFiles(v) });
    expect(
      closed.map((e) => e.tag).sort(),
      `both ways to send (the bar's IconButton and the Button) are disabled while the account cannot send (!${name}) and while files are on their way — closed: ${closed.map((e) => e.where).join(", ") || "none"}`,
    ).toEqual(["Button", "IconButton"]);
    // The hint says why, in a branch of its own…
    const hints = screen().conditionals().filter((c) => negates(c.test.text, name) && c.then.elementsWith({ className: /\bm-hint\b/ }).some((e) => e.inside().translates("mail.noSmtpHint")));
    expect(hints.length, `${screen().where}: a hint (m-hint, mail.noSmtpHint) says why Send is closed, in a branch of !${name}`).toBeGreaterThan(0);
    // …and only once the accounts are read: before that "cannot send" is not
    // known yet, and the hint would flash up on every opening. The branch also
    // waits for a flag of the screen that starts false and is set true once the
    // accounts are loaded — whatever it is called.
    const loadedFlags = screen()
      .declarations()
      .filter((d) => {
        const decl = d.at.node;
        if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name)) return false;
        // `useState(false)`, `useState<boolean>(false)`: a state that starts false.
        const starts = d.init.callsOf("useState").some((c) => c.node === d.init.roots[0].node && literalOf(c.args[0], c.file) === false);
        if (!starts) return false;
        const setter = decl.name.elements[1];
        return !!setter && ts.isBindingElement(setter) && ts.isIdentifier(setter.name) && screen().calls(setter.name.text, "true");
      })
      .map((d) => ((d.at.node as ts.VariableDeclaration).name as ts.ArrayBindingPattern).elements[0])
      .flatMap((e) => (ts.isBindingElement(e) && ts.isIdentifier(e.name) ? [e.name.text] : []));
    expect(hints.some((c) => loadedFlags.some((flag) => c.test.uses(flag))), `the hint waits until the accounts are loaded (a flag that starts false and is set true) — ${hints.map((c) => c.at.where).join(", ")}`).toBe(true);
  });

  it("leaves saving a draft open — that needs no way to send", () => {
    // Open to a mailbox that cannot send; it waits for files on their way like
    // Send does, because a draft filed without them would have lost them.
    const name = canSend();
    const savers = buildersCalling(screen(), "appendDraft");
    expect(savers.length, `${screen().where}: the composer has a step that files the draft (a local function calling appendDraft)`).toBeGreaterThan(0);
    const button = screen()
      .elementsOf("Button")
      .filter((e) => {
        const press = e.attr("onClick")?.initializer;
        return e.has("variant", "ghost") && !!press && savers.some((s) => new Facts([{ rel: e.rel, file: e.file, node: press }]).calls(s));
      });
    expect(button.map((b) => b.where), `${screen().where}: exactly one ghost Button files the draft`).toHaveLength(1);
    expect(
      button[0].has("disabled", (v) => waitsForFiles(v) && !negates(v, name)),
      `saving a draft waits for files on their way but stays open to an account that cannot send — ${button[0].where}`,
    ).toBe(true);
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
    const s = screen();
    expect(s.calls("useLeaveGuard", "mail-compose"), `the composer arms the leave guard "mail-compose" — ${s.where}`).toBe(true);
  });

  it("measures by the rule both shells share, not by an expression of its own", () => {
    // Two measures are how the shells came apart: the phone counted the
    // signature as typing while the desktop did not ask at all. What the guard
    // is armed with IS the shared measure — no expression of its own beside it.
    const s = screen();
    const guards = s.callsOf("useLeaveGuard").filter((c) => c.argsMatch("mail-compose"));
    expect(guards.map((g) => g.where), `the composer arms the "mail-compose" guard exactly once — ${s.where}`).toHaveLength(1);
    const g = guards[0];
    expect(g2IsCallOf(g, g.args[1], "composeChanged"), `the guard's measure IS the shared composeChanged(…), no expression of its own — ${g.where}`).toBe(true);
  });
});

/*
 * Helpers of the sections from "the composer asks" to "the type scale"
 * (stability plan R18, review round 1). They read a VALUE or a SHAPE of the
 * syntax tree — whatever its quotes, its line breaks or the names a file
 * gives its locals — never the text of a node. Prefixed `g2` so they cannot
 * collide with the helpers of the other sections.
 */
type G2At = { rel: string; file: ts.SourceFile };
/** An expression without the wrappers that change nothing about what it is: parentheses, `as`, `!`, `satisfies`. */
function g2Plain(n: ts.Node): ts.Node {
  let x = n;
  while (ts.isJsxExpression(x) || ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) {
    if (!x.expression) break;
    x = x.expression;
  }
  return x;
}
/** The same, and through `void` and `await` too — for "is this a call of …", where neither changes the call. */
function g2Bare(n: ts.Node): ts.Node {
  let x = g2Plain(n);
  while (ts.isVoidExpression(x) || ts.isAwaitExpression(x)) x = g2Plain(x.expression);
  return x;
}
/** The value of a node: a literal's value (string whatever its quotes, number, boolean, null), following a same-file constant; else undefined. */
function g2Value(at: G2At, node: ts.Node | undefined, depth = 3): string | number | boolean | null | undefined {
  if (!node) return undefined;
  const n = g2Plain(node);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (n.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isIdentifier(n) && depth > 0) {
    const d = code(at.rel)
      .declarations()
      .find((x) => x.name === n.text && ts.isVariableDeclaration(x.at.node));
    return d ? g2Value(d.at, d.init.roots[0].node, depth - 1) : undefined;
  }
  return undefined;
}
/** Whether a node IS a call of that function (by its name, through the file's aliases; `void`/`await` in front change nothing). */
function g2IsCallOf(at: G2At, node: ts.Node | undefined, name: string): boolean {
  if (!node) return false;
  const n = g2Bare(node);
  return factsOf(at, n).callsOf(name).some((c) => c.node === n);
}
/** Whether a node is a function written in place (an arrow or a function expression). */
const g2IsFn = (node: ts.Node | undefined): node is ts.ArrowFunction | ts.FunctionExpression => !!node && (ts.isArrowFunction(g2Plain(node)) || ts.isFunctionExpression(g2Plain(node)));
/** The function a handler is: written in place, or a same-file local it names (followed once). */
function g2HandlerFn(at: G2At, node: ts.Node | undefined): ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | undefined {
  if (!node) return undefined;
  const n = g2Plain(node);
  if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) return n;
  if (ts.isIdentifier(n)) {
    const d = code(at.rel).declarations().find((x) => x.name === n.text);
    if (!d) return undefined;
    if (ts.isFunctionDeclaration(d.at.node)) return d.at.node;
    const init = g2Plain(d.init.roots[0].node);
    // `useCallback(fn, deps)` keeps the function it is given.
    if (ts.isCallExpression(init) && init.arguments[0] && g2IsFn(init.arguments[0])) return g2Plain(init.arguments[0]) as ts.ArrowFunction;
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
  }
  return undefined;
}
/** Whether a handler asks first and does nothing before the question: its first step is `leaveThen(…)`. */
function g2AsksFirst(at: G2At, node: ts.Node | undefined): boolean {
  const fn = g2HandlerFn(at, node);
  if (!fn || !fn.body) return false;
  if (!ts.isBlock(fn.body)) return g2IsCallOf(at, fn.body, "leaveThen");
  const first = fn.body.statements[0];
  if (!first) return false;
  if (ts.isExpressionStatement(first)) return g2IsCallOf(at, first.expression, "leaveThen");
  return ts.isReturnStatement(first) && g2IsCallOf(at, first.expression, "leaveThen");
}
/** Whether the code negates the name somewhere: `!name` (not `!name.x`, not `!name()`). */
function g2Negates(f: Facts, name: string): boolean {
  return f.usesOf(name).some((u) => {
    if (!ts.isIdentifier(u.node)) return false;
    let p = u.node.parent;
    while (p && ts.isParenthesizedExpression(p)) p = p.parent;
    return !!p && ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken;
  });
}
/** Every comparison `a OP b` in the facts one side of which has that value (`null` for the null literal). */
function g2Comparisons(f: Facts, ops: readonly ts.SyntaxKind[], value: string | number | boolean | null): ts.BinaryExpression[] {
  const out: ts.BinaryExpression[] = [];
  for (const r of f.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isBinaryExpression(n) && ops.includes(n.operatorToken.kind) && [n.left, n.right].some((side) => g2Value(r, side) === value && (value !== null || g2Plain(side).kind === ts.SyntaxKind.NullKeyword))) out.push(n);
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return out;
}
const G2_EQ = [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken];
const G2_NE = [ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken];
/** Whether a node IS a comparison (`===`/`==` or `!==`/`!=`) with that value on one side. */
function g2IsComparison(at: G2At, node: ts.Node | undefined, ops: readonly ts.SyntaxKind[], value: string | number | boolean | null): boolean {
  if (!node) return false;
  const n = g2Plain(node);
  return g2Comparisons(factsOf(at, n), ops, value).includes(n as ts.BinaryExpression);
}
/** The values of each attribute `name` of every `<tag>` the file draws, with where it stands. */
function g2AttrValues(f: Facts, tag: string, name: string): Array<{ at: ElementFact; node: ts.Node; facts: Facts; where: string }> {
  return f.elementsOf(tag).flatMap((e) => {
    const a = e.attr(name);
    if (!a?.initializer) return [];
    const node = g2Plain(a.initializer);
    return [{ at: e, node, facts: factsOf(e, node), where: e.where }];
  });
}
/** Every array literal in the facts whose items are these values, in this order (at its start). */
function g2ArraysStartingWith(f: Facts, values: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of f.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isArrayLiteralExpression(n) && values.every((v, i) => !!n.elements[i] && g2Value(r, n.elements[i]) === v)) out.push(`${r.rel}:${r.file.getLineAndCharacterOfPosition(n.getStart(r.file)).line + 1}`);
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return out;
}
/** `rel:line` of a node, for messages. */
const g2Where = (at: G2At, node: ts.Node) => `${at.rel}:${at.file.getLineAndCharacterOfPosition(node.getStart(at.file)).line + 1}`;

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
  /** The handlers the shell gives a prop of an element it renders: one per element of that tag that carries it. */
  const props = (tag: string, name: string) => {
    const a = app();
    const values = g2AttrValues(a, tag, name);
    expect(values.length, `the shell renders <${tag}> with ${name} wired — ${a.where}`).toBeGreaterThan(0);
    return values;
  };
  /** Whether every call of `fn` happens inside the callback of a `wrapper` call, and how many there are. */
  const onlyInside = (f: Facts, fn: string, wrapper: string) => {
    const all = f.callsOf(fn);
    const wrapped = all.filter((c) => f.callsOf(wrapper).some((w) => w.node !== c.node && liesIn(c.node, w.node)));
    return { all: all.length, wrapped: wrapped.length, where: all.map((c) => c.where) };
  };

  it("the share inbox: choosing a vault, unlocking and the filed note", () => {
    // The inbox asks itself, and closes only once the step is taken: "cancel"
    // leaves the screen underneath and the sheet as they are.
    const inbox = M("components/ShareInbox.tsx");
    for (const step of ["onChooseVault", "onUnlock", "onImported"]) {
      // And no second way on beside the asking one: one call, inside the question.
      const r = onlyInside(inbox, step, "leaveThen");
      expect({ all: r.all, wrapped: r.wrapped }, `${step} is called once, and only inside leaveThen — ${r.where.join(", ") || inbox.where}`).toEqual({ all: 1, wrapped: 1 });
    }
    // The two buttons do nothing before the question — closing the sheet is part of the step.
    for (const step of ["onChooseVault", "onUnlock"]) {
      const buttons = inbox.elementsOf(/./).filter((e) => attrValue(e, "onClick")?.calls(step));
      expect(buttons.map((b) => b.where), `one button takes the inbox to ${step} — ${inbox.where}`).toHaveLength(1);
      expect(g2AsksFirst(buttons[0], buttons[0].attr("onClick")?.initializer), `the ${step} button asks first and does nothing before the question — ${buttons[0].where}`).toBe(true);
    }
  });

  it("the rail's settings and the areas sheet", () => {
    for (const v of props("NavBar", "onOpenSettings")) expect(g2AsksFirst(v.at, v.node), `the rail's settings ask first — ${v.where}`).toBe(true);
    for (const name of ["onArrange", "onPick"]) {
      for (const v of props("AreasSheet", name)) expect(v.facts.calls("leaveThen"), `the areas sheet's ${name} goes through leaveThen — ${v.where}`).toBe(true);
    }
  });

  it("what arrives from outside the app: a launcher shortcut, a reminder, a widget row", () => {
    for (const name of ["onCapture", "onOpenCalendar", "onOpenNote", "onOpenToday"]) {
      for (const v of props("PendingIntentRunner", name)) expect(g2AsksFirst(v.at, v.node), `${name} navigates over whatever is on top, so it asks first — ${v.where}`).toBe(true);
    }
    // These two ask already, or open a sheet that covers nothing.
    for (const v of props("PendingIntentRunner", "onNewTask")) {
      expect(v.facts.calls("newInTab", "task", "tasks"), `a new task from outside goes through newInTab("task", "tasks", …), which asks itself — ${v.where}`).toBe(true);
    }
    const opensJournal = settersDrawing(app(), "JournalCaptureSheet");
    for (const v of props("PendingIntentRunner", "onJournal")) {
      expect(v.facts.calls("leaveThen"), `the journal entry covers nothing, so it does not ask — ${v.where}`).toBe(false);
      expect(opensJournal.some((s) => v.facts.calls(s)), `the journal entry opens the journal sheet — ${v.where}`).toBe(true);
    }
  });

  it("a new task or event from elsewhere: the request is parked only once the step is agreed to", () => {
    // "New task" and "New event" open their area and leave a request for the
    // screen that mounts there. Parked a line BEFORE the bar step asked, the
    // request outlived a "Cancel" and opened the capture sheet on the next
    // visit to the area (finding 2026-10-12). The shell parks nothing itself
    // any more: all four ways go through `newInTab`, which asks first.
    const a = app();
    expect(a.callsOf("requestNew").map((c) => c.where), "the shell parks no request itself").toEqual([]);
    expect(a.callsOf("newInTab").map((c) => c.where), "four ways to a new item: the intent, the two catalog entries and the journal sheet").toHaveLength(4);
    for (const [kind, tab] of [["event", "today"], ["task", "tasks"]] as const) {
      const entries = a.propertiesOf(kind).filter((p) => g2IsFn(p.value));
      expect(entries.some((p) => factsOf(p, p.value).calls("newInTab", kind, tab)), `the catalog's "${kind}" entry goes through newInTab("${kind}", "${tab}", …) — ${a.where}`).toBe(true);
    }
    // The journal sheet keeps what was typed until the task capture has it:
    // it closes, and says so, only after the step was taken.
    const closesJournal = settersDrawing(a, "JournalCaptureSheet");
    const sheet = a.elementsOf("JournalCaptureSheet");
    expect(sheet.map((s) => s.where), `the shell draws one journal sheet — ${a.where}`).toHaveLength(1);
    const handed = sheet[0]
      .inside()
      .callsOf("then")
      .filter((c) => {
        const on = ts.isPropertyAccessExpression(c.target) ? g2Bare(c.target.expression) : undefined;
        return !!on && factsOf(c, on).callsOf("newInTab").some((n) => n.node === on && n.argsMatch("task", "tasks"));
      });
    expect(handed.map((h) => h.where), `the typed text is handed to the task capture, newInTab("task", "tasks", …).then(…) — ${sheet[0].where}`).toHaveLength(1);
    expect(
      handed[0].inside().conditionals().some((c) => closesJournal.some((s) => c.then.calls(s, "null"))),
      `the sheet closes only in the branch where the step went — ${handed[0].where}`,
    ).toBe(true);

    const tap = M("services/tabTap.ts", true);
    const tapped = functionNamed(tap, "tabTapped");
    const fn = tapped.roots[0].node as ts.FunctionLikeDeclaration;
    const third = fn.parameters[2]?.name;
    const agreed = third && ts.isIdentifier(third) ? third.text : undefined;
    expect(agreed, `tabTapped takes the step's own part as its third parameter — ${tapped.where}`).toBeTruthy();
    const ask = tapped.callsOf("askBeforeLeaving")[0];
    const runs = tapped.callsOf(agreed!)[0];
    const moves = tapped.callsOf("tapTab")[0];
    expect(!!ask, `tabTapped asks the leave question — ${tapped.where}`).toBe(true);
    expect(!!runs, `tabTapped runs what the step brings along — ${tapped.where}`).toBe(true);
    expect(!!moves, `tabTapped moves the tab — ${tapped.where}`).toBe(true);
    expect(startOf(runs) > startOf(ask) && startOf(runs) < startOf(moves), `what the step brings along runs after the question and before the move — ${runs.where}`).toBe(true);
    // `newInTab` parks its request as that part of the step.
    const inTab = functionNamed(tap, "newInTab");
    expect(
      inTab.callsOf("tabTapped").some((c) => !!c.args[2] && inTab.callsOf("requestNew").some((r) => liesIn(r.node, c.args[2]))),
      `newInTab parks the request only as the step's own part of tabTapped — ${inTab.where}`,
    ).toBe(true);
  });

  it("a notice's button, a remark's notification and a file revealed from a sheet", () => {
    const links = M("hooks/useDeepLinkNav.ts", true);
    // Two events, and the way back of a message the mail server refused.
    expect(links.callsOf("leaveThen").filter((c) => c.inside().calls("pushEntry")).map((c) => c.where), `all three notice routes go through leaveThen — ${links.where}`).toHaveLength(3);
    expect(links.callsOf("askBeforeLeaving").map((c) => c.where), "the notice routes ask through leaveThen, not on their own").toEqual([]);
    const a = app();
    expect(a.callsOf("useCommentShell").some((c) => c.inside().calls("leaveThen")), `a remark's notification opens through leaveThen — ${a.where}`).toBe(true);
    expect(
      a.callsOf("leaveThen").some((c) => c.inside().callsOf("pushEntry").some((p) => p.inside().property("kind", "folder"))),
      `a file revealed from a sheet opens its folder through leaveThen — ${a.where}`,
    ).toBe(true);
  });

  it("the assistant's ways to another screen: a note, the search, the settings, the composer, its own screen", () => {
    // One element, its routes from one helper (components/MobileAiEntry.tsx, which loads with the start), and no second way beside it.
    const a = app();
    const shells = a.elementsOf("MobileAiShell");
    expect(shells.map((s) => s.where), `the shell draws the assistant once — ${a.where}`).toHaveLength(1);
    expect(
      shells[0].inside().callsOf("aiShellRoutes").some((c) => c.inside().propertiesOf("aiInBar").some((p) => new Facts([{ rel: p.rel, file: p.file, node: p.value }]).calls(/(^|\.)includes$/, "ai"))),
      `the assistant takes its routes from aiShellRoutes({ …, aiInBar: <the bar's slots>.includes("ai") }) — ${shells[0].where}`,
    ).toBe(true);
    const routes = functionNamed(M("components/MobileAiEntry.tsx", true), "aiShellRoutes");
    // A local wrapper that asks (`(step) => () => leaveThen(step)`) counts as asking.
    const asking = buildersCalling(routes, "leaveThen");
    const routeAsks = (name: string) =>
      routes.propertiesOf(name).some((p) => {
        const v = p.inside();
        return v.calls("leaveThen") || asking.some((x) => v.calls(x));
      });
    for (const name of ["openNote", "openSearch", "openSettings", "openMailDraft", "onOpenScreen"]) expect(routeAsks(name), `the assistant's ${name} asks before it leaves — ${routes.where}`).toBe(true);
    // A note link the assistant names: the shared resolver, opening through the question.
    expect(
      routes.propertiesOf("onOpenNote").some((p) => p.inside().callsOf("openAiNoteTarget").some((c) => c.inside().calls("leaveThen"))),
      `a note link the assistant names opens through openAiNoteTarget and leaveThen — ${routes.where}`,
    ).toBe(true);
    // The event editor's way is the bar's, which asks itself; the sheet closes once the step was agreed to.
    expect(
      routes.propertiesOf("openEventEditor").some((p) => p.inside().callsOf("tabTapped").some((c) => c.argsMatch("today") && !!c.args[2])),
      `the event editor goes the bar's way, tabTapped("today", …, step) — ${routes.where}`,
    ).toBe(true);
    // What the behaviour is: components/aiShellRoutes.test.ts.
  });

  it("the navigator column of a wide window, which stands beside the work", () => {
    const layout = M("components/AdaptiveLayout.tsx", true);
    expect(
      layout.callsOf("TAB_ROUTES.notes").some((c) => g2IsCallOf(c, c.args[0], "besideContext")),
      `the navigator column gets the "beside" context, TAB_ROUTES.notes(besideContext(…)) — ${layout.where}`,
    ).toBe(true);
    // The surface on top keeps the plain context: its steps are its own.
    expect(
      layout.callsOf("renderRoute").some((c) => !!c.args[2] && ts.isIdentifier(g2Plain(c.args[2]))),
      `the surface on top is rendered with the plain context, not a wrapped one — ${layout.where}`,
    ).toBe(true);
  });

  it("leaves a surface's own steps alone", () => {
    // `push`, `replace` and `done` are a surface moving on by its own decision
    // (a wizard to its next page, a composer that has sent). Asking there is
    // the fault `done` was made for.
    const nav = M("services/navActions.ts", true);
    expect(nav.usesOf("leaveThen").map((u) => u.where), "a surface's own steps never ask the leave question").toEqual([]);
    expect(nav.propertiesOf("push").some((p) => p.inside().calls("pushEntry")), `push moves on through pushEntry — ${nav.where}`).toBe(true);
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
          const holder = n.parent && ts.isVariableDeclaration(n.parent) ? n.parent.name : undefined;
          return (ts.isFunctionDeclaration(n) && n.name?.text === fn) || (!!holder && ts.isIdentifier(holder) && holder.text === fn);
        }).length > 0;
      })
      .sort();

  it("the flows that go back to their vault ask for it", () => {
    for (const file of ["services/oauthService.ts", "services/pim/pimOAuth.ts", "hooks/useConnectRun.ts"]) {
      const flow = M(file, true);
      expect(flow.usesOf("switchVault").map((u) => u.where), `a flow that goes back to its vault never switches it itself (${file})`).toEqual([]);
      expect(flow.callsOf("enterFlowVault").some(awaited), `the flow asks flowVault for its vault, await enterFlowVault(…) — ${flow.where}`).toBe(true);
    }
  });

  it("a file connection ends in the vault it made the same way", () => {
    const sync = M("services/syncService.ts", true);
    expect(sync.usesOf("switchVault").map((u) => u.where), "the connect service never switches the vault itself").toEqual([]);
    // An existing folder connected, and a new vault created in the cloud — whose
    // template settings are written into it before it is opened or offered, so
    // nothing of it waits in memory for the person.
    const enters = sync.callsOf("enterMadeVault");
    expect(enters.map((e) => e.where), `a file connection enters its vault in two places: a folder connected, a vault made in the cloud — ${sync.where}`).toHaveLength(2);
    const fnOf = (n: ts.Node) => ancestorOf(n, (a) => ts.isFunctionDeclaration(a) || ts.isArrowFunction(a) || ts.isFunctionExpression(a) || ts.isMethodDeclaration(a));
    const listed = sync.callsOf("adoptAndList").filter((c) => awaited(c) && c.inside().calls("addVault"));
    const templated = sync.callsOf("applyTemplateSettingsTo").filter(awaited);
    for (const e of enters) {
      expect(awaited(e), `the vault is entered once the step is done (awaited) — ${e.where}`).toBe(true);
      const fn = fnOf(e.node);
      expect(!!fn && listed.some((l) => liesIn(l.node, fn) && l.node.pos < e.node.pos), `the vault is listed (await adoptAndList(…, addVault)) before it is entered — ${e.where}`).toBe(true);
    }
    // The cloud-made vault takes its template settings before it is entered.
    expect(
      enters.some((e) => templated.some((tp) => { const fn = fnOf(e.node); return !!fn && liesIn(tp.node, fn) && tp.node.pos < e.node.pos; })),
      `the vault made in the cloud takes its template settings before it is entered — ${enters.map((e) => e.where).join(", ")}`,
    ).toBe(true);
  });

  it("every direct switch is the person's own step, or is made where it is decided", () => {
    expect(callers("switchVault"), "a new direct switchVault caller takes the vault past flowVault.ts").toEqual([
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
    expect(callers("createLocalVault"), "a new createLocalVault caller takes the vault past flowVault.ts").toEqual(["App.tsx", "services/vaultService.ts"]);
    // A picked folder, inside the dialogs that pick it.
    expect(callers("createExternalVault"), "a new createExternalVault caller takes the vault past flowVault.ts").toEqual(["services/vaultService.ts"]);
    // "Delete" on a vault's page.
    expect(callers("deleteVault"), "a new deleteVault caller takes the vault past flowVault.ts").toEqual(["VaultDetailScreen.tsx", "services/vaultService.ts"]);
    // A button of the screen on top (retry, the security steps, the rebuilt index); a step's own reload goes through
    // its frame (`withRuntimeStep`, for the runtime the step went on with).
    expect(callers("reloadActiveMobileVault"), "a new reloadActiveMobileVault caller drops every stack past flowVault.ts").toEqual([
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
    const flow = M("services/flowVault.ts", true);
    const id = flow.constant("CONNECT_FORM_GUARD");
    expect(typeof id === "string" && id.length > 0, `flowVault.ts names the connect form, CONNECT_FORM_GUARD — ${flow.where}`).toBe(true);
    const form = M("AddVaultScreen.tsx");
    expect(
      form.calls("useLeaveGuard", id as string) || form.calls("useLeaveGuard", "CONNECT_FORM_GUARD"),
      `the connect form arms the guard flowVault.ts knows it by ("${String(id)}") — ${form.where}`,
    ).toBe(true);
  });

  it("the files step marks the stretch in which it activates its vault, and does not switch under someone else's input", () => {
    // Between the committed result and the switch the run looks interrupted to
    // `useConnectRun`. Unmarked, that hook would offer a switch that is about
    // to happen — over the flow's own form. And the copy can outlive that
    // form: then the run is left as it is, and the hook's way back offers it.
    const transfer = M("services/accountVaultTransfer.ts", true);
    const switches = transfer.callsOf("switchVault");
    expect(switches.map((s) => s.where), `the files step switches once, the guarded way — ${transfer.where}`).toHaveLength(1);
    const sw = switches[0];
    expect(awaited(sw), `the switch is awaited — ${sw.where}`).toBe(true);
    // Inside the marked stretch, after the run is finished…
    const stretch = transfer.callsOf("whileEntering").filter((w) => awaited(w) && liesIn(sw.node, w.node));
    expect(stretch.map((s) => s.where), `the switch happens inside an awaited whileEntering — ${sw.where}`).toHaveLength(1);
    expect(
      stretch[0].inside().callsOf("finishConnectVault").some((f) => awaited(f) && f.node.pos < sw.node.pos),
      `the run is finished (await finishConnectVault) before the switch — ${sw.where}`,
    ).toBe(true);
    // …and only while no one else's input is on screen.
    const id = M("services/flowVault.ts", true).constant("CONNECT_FORM_GUARD");
    expect(
      transfer
        .conditionsOf(sw)
        .some((c) => !c.holds && c.test.callsOf("foreignInputOnScreen").some((x) => x.node === g2Bare(c.test.roots[0].node) && (x.argsMatch(id as string) || x.argsMatch("CONNECT_FORM_GUARD")))),
      `the switch runs only where foreignInputOnScreen(the connect form) is false — ${sw.where}`,
    ).toBe(true);
  });
});

/**
 * Capturing, one status line, and a delete you can take back (S30).
 */
describe("mail files, says and deletes carefully", () => {
  it("captures a task the same way every other task is created", () => {
    const screen = M("screens/MailMessageScreen.tsx");
    expect(screen.calls("createTaskInDatabase"), `a task from a mail is created through createTaskInDatabase — ${screen.where}`).toBe(true);
    // The raw copy through the one rule both shells call (open-items plan 3.77).
    const adds = screen.callsOf("addEmlToMailNote");
    expect(adds.length, `the raw copy goes through the shared addEmlToMailNote — ${screen.where}`).toBeGreaterThan(0);
    // The raw copy costs a second fetch of the whole message — only on demand.
    //
    // This used to read `mode === "eml" && res.created`, which pinned a DEFECT
    // rather than the intent (S20): capturing the same message a second time
    // skipped the .eml without a word, and the toast said only that the note
    // existed. The rule is that the fetch is gated on the MODE; whether the
    // note happens to be new decides nothing. The fetch is handed to the shared
    // rule as a function: it runs only where the note links no raw copy yet.
    for (const a of adds) {
      expect(awaited(a), `the raw copy is awaited — ${a.where}`).toBe(true);
      expect(
        screen.conditionsOf(a).some((c) => c.holds && g2IsComparison(c.at, c.test.roots[0].node, G2_EQ, "eml")),
        `the raw fetch stays inside the branch of the "eml" mode — ${a.where}`,
      ).toBe(true);
      expect(
        a.inside().propertiesOf("fetchRaw").some((p) => g2IsFn(p.value) && factsOf(p, p.value).calls("fetchRawMessage")),
        `the raw message is fetched by a function the shared rule calls, not before — ${a.where}`,
      ).toBe(true);
    }
  });

  it("says one thing at a time instead of stacking banners", () => {
    const list = M("screens/MailListScreen.tsx");
    expect(list.calls("mailStatus"), `the mail list says its state through the one mailStatus line — ${list.where}`).toBe(true);
    // The per-account banner loop is what filled the first screenful.
    expect(list.callsOf("map").filter((c) => c.inside().renders("Banner")).map((c) => c.where), "the mail list draws no banner per account").toEqual([]);
  });

  it("offers undo for the reversible delete and a question for the other", () => {
    const screen = M("screens/MailMessageScreen.tsx");
    expect(screen.calls("undoMoveToTrash"), `a delete into Trash can be taken back — ${screen.where}`).toBe(true);
    // Deleting FROM Trash cannot be taken back, so it still asks.
    expect(screen.translates("mail.deleteForeverConfirm"), `deleting from Trash asks first — ${screen.where}`).toBe(true);
    // Delete left the header: a destructive action beside the back arrow is a
    // mis-tap waiting to happen.
    expect(screen.elementsWith({ "data-testid": "mail-message-menu" }).length, `the message's actions sit in its menu, not beside the back arrow — ${screen.where}`).toBeGreaterThan(0);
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
    expect(note.calls("buildMailtoUrl"), `a note hands itself to a mail app — ${note.where}`).toBe(true);
    expect(note.calls("onComposeMail"), `a note opens the composer with its body — ${note.where}`).toBe(true);
    // The note as a FILE on the draft, so the composer needs no second trip
    // through the picker.
    expect(note.translates("mail.sendNoteAsAttachment"), `a note offers itself as an attachment — ${note.where}`).toBe(true);
    expect(
      note.callsOf("onComposeMail").some((c) => c.inside().propertiesOf("attachments").some((p) => { const v = g2Plain(p.value); return ts.isArrayLiteralExpression(v) && v.elements.length > 0; })),
      `one way into the composer carries the note as a file, attachments: [ … ] — ${note.where}`,
    ).toBe(true);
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
    const s = screen();
    const calls = s.callsOf("filterTasks");
    expect(calls.length, `the tasks tab filters through filterTasks — ${s.where}`).toBeGreaterThan(0);
    for (const c of calls) {
      const opts = c.inside();
      for (const key of ["status", "text", "folder", "tag", "dueOnly"]) expect(opts.property(key), `filterTasks gets the ${key} filter — ${c.where}`).toBe(true);
      expect(opts.property("includeHidden", "true"), `filterTasks gets includeHidden: true — ${c.where}`).toBe(true);
    }
    // The list itself filters by what the person set: for each filter, some call
    // hands the screen's own value, not a constant (the old pin held the list
    // call's shorthand names; the planner may ask for status "all").
    const constant = (p: { value: ts.Node }) => literalOf(p.value) !== undefined || (ts.isIdentifier(p.value) && p.value.text === "undefined");
    const setByPerson = (cs: typeof calls, key: string) => cs.some((c) => c.inside().propertiesOf(key).some((p) => !constant(p)));
    for (const key of ["status", "text", "folder", "tag", "dueOnly"]) expect(setByPerson(calls, key), `filterTasks gets the ${key} the person set somewhere, not only a constant — ${calls.map((c) => c.where).join(", ")}`).toBe(true);
    // The database section takes only what means anything there.
    const db = s.callsOf("filterTaskDbRows");
    expect(db.length, `the database section filters through filterTaskDbRows — ${s.where}`).toBeGreaterThan(0);
    for (const c of db) {
      const opts = c.inside();
      for (const key of ["status", "text", "dueOnly"]) expect(opts.property(key), `filterTaskDbRows gets the ${key} filter — ${c.where}`).toBe(true);
      for (const key of ["folder", "tag", "includeHidden"]) expect(opts.property(key), `filterTaskDbRows gets no ${key}, which means nothing there — ${c.where}`).toBe(false);
    }
    for (const key of ["status", "text", "dueOnly"]) expect(setByPerson(db, key), `filterTaskDbRows gets the ${key} the person set somewhere, not only a constant — ${db.map((c) => c.where).join(", ")}`).toBe(true);
  });

  it("writes the hidden marker through the one shared rule", () => {
    const s = screen();
    expect(s.calls("setNoteTaskExclusion"), `the hidden marker is written by setNoteTaskExclusion — ${s.where}`).toBe(true);
    // Not a second hand-written frontmatter path: unhiding must DELETE the key.
    expect(g2ArraysStartingWith(s, ["plainva", "tasks"]), "no hand-written frontmatter path [\"plainva\", \"tasks\"] beside the shared rule").toEqual([]);
  });

  it("can hide and unhide a single note, not only the template folder", () => {
    // Otherwise "show hidden" is a dead end: you see them and cannot act.
    const s = screen();
    expect(s.elementsWith({ "data-testid": "task-note-hide" }).length, `a single note can be hidden and shown again — ${s.where}`).toBeGreaterThan(0);
  });

  it("lets a promotion choose its database", () => {
    // Promotion is the task-row hook's since E1 (2026-10-24); the tab wires its chip to it.
    const s = screen();
    expect(s.calls("promotePress.start"), `the tab's chip starts the hook's promotion hold — ${s.where}`).toBe(true);
    // The hold of the hook leads to a step that lists the databases to choose from.
    const hook = M("components/useTaskRowActions.tsx");
    const choosers = buildersCalling(hook, "listBases");
    expect(choosers.length, `a promotion step asks for the databases — ${hook.where}`).toBeGreaterThan(0);
    expect(hook.callsOf("useLongPress").some((c) => choosers.some((n) => c.inside().calls(n))), `the promotion hold leads to the step that lists the databases — ${hook.where}`).toBe(true);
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
    const s = screen();
    expect(s.calls("buildDayAgenda"), `Today merges its day through buildDayAgenda — ${s.where}`).toBe(true);
    // The SHOWN events: the cache with the writes that are on their way laid
    // over it, so an event made on Today is on Today at once (issue 119).
    expect(s.calls("listShownPimEvents"), `Today reads the shown events, writes on their way included — ${s.where}`).toBe(true);
    // Not a second ordering: the sort lives in @plainva/ui, not here.
    expect(s.callsOf("sort").map((c) => c.where), "Today sorts nothing itself: the order is the shared rule's").toEqual([]);
  });

  it("runs the strip in both directions, around the DIARY's today", () => {
    // `journalToday()`, not `new Date()` (plan Journal-Erweiterungen, X1): this
    // screen carries the daily note and the journal section, and with a day
    // boundary set they are still yesterday's at 01:30.
    // A day picked past the strip in the jump sheet (issue 153) becomes its centre;
    // until then, and after "Today", the centre is the diary's today.
    const s = screen();
    const strips = s.callsOf("buildDayStrip");
    expect(strips.map((c) => c.where), `Today builds one day strip — ${s.where}`).toHaveLength(1);
    const strip = strips[0];
    const [center, , ahead] = strip.args;
    const c = center ? g2Plain(center) : undefined;
    expect(!!c && ts.isConditionalExpression(c), `the centre is decided by whether a day is picked (a ?: ) — ${strip.where}`).toBe(true);
    // `picked ? <day of>(picked) : journalToday()`, or the same negated: the branch taken while the test holds.
    // The conversion is asked by what it is handed (the picked key itself), not by its name (c5 renamed it).
    const cond = c as ts.ConditionalExpression;
    let negated = false;
    let test: ts.Node = g2Plain(cond.condition);
    while (ts.isPrefixUnaryExpression(test) && test.operator === ts.SyntaxKind.ExclamationToken) {
      negated = !negated;
      test = g2Plain(test.operand);
    }
    const [picked, fallback] = negated ? [cond.whenFalse, cond.whenTrue] : [cond.whenTrue, cond.whenFalse];
    const p = g2Plain(picked);
    const convertsPicked = ts.isCallExpression(p) && p.arguments.length >= 1 && normalize(g2Plain(p.arguments[0]), strip.file) === normalize(test, strip.file);
    expect(convertsPicked, `the centre is the picked day (a conversion of the picked key, e.g. dateOfDayKey(…)) while one is picked — ${strip.where}`).toBe(true);
    expect(g2IsCallOf(strip, fallback, "journalToday"), `the centre falls back to the diary's today, journalToday() — ${strip.where}`).toBe(true);
    expect(s.renders("DateJumpPicker"), `Today offers the date jump — ${s.where}`).toBe(true);
    // A day view whose future is one day long cannot answer "what does next
    // week look like" — the old strip ran -27..+1.
    const days = g2Value(strip, ahead);
    expect(typeof days === "number" && days > 1, `the strip runs more than one day ahead — ${strip.where}`).toBe(true);
  });
});

describe("a tag can be corrected everywhere at once", () => {
  it("renames vault-wide through the shared rule", () => {
    const screen = M("TagsScreen.tsx");
    expect(screen.calls("renameTagAcrossVault"), `a tag is renamed vault-wide through renameTagAcrossVault — ${screen.where}`).toBe(true);
    expect(screen.calls("normalizeRenameTarget"), `the new name goes through normalizeRenameTarget — ${screen.where}`).toBe(true);
    // No hand-rolled loop over the notes: that is exactly what drifted.
    expect(writingLoops(screen), "no hand-rolled loop that writes the notes").toEqual([]);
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
    expect(screen.calls("runVaultReplace"), `find & replace writes through runVaultReplace — ${screen.where}`).toBe(true);
    // The two shapes a re-implementation would take.
    expect(screen.callsOf("replaceAllInText").map((c) => c.where), "find & replace does not replace on its own").toEqual([]);
    expect(writingLoops(screen), "no hand-rolled loop that writes the notes").toEqual([]);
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
    /** The locals a value is kept in (not the functions around it) whose initializer is this call. */
    const localsOf = (test: (init: Facts) => boolean) =>
      screen
        .declarations()
        .filter((d) => ts.isVariableDeclaration(d.at.node) && ts.isIdentifier(d.at.node.name) && !g2IsFn(d.init.roots[0].node) && test(d.init))
        .map((d) => d.name);
    // The name the screen gives "this is a managed overview", whatever it is.
    const managed = localsOf((i) => i.calls("isPlainvaManagedIndex"));
    expect(managed, `the screen reads the marker into one local — ${screen.where}`).toHaveLength(1);
    const gated = (f: Facts) => g2Negates(f, managed[0]);
    // The suggestion mode (V5) edits a copy, so it opens the editor without the
    // write right - but never on a managed overview: its menu entry is gated too.
    const editors = screen.elementsWith({ editable: true });
    expect(editors.map((e) => e.where), `one editor takes the write right — ${screen.where}`).toHaveLength(1);
    expect(!!attrValue(editors[0], "editable") && gated(attrValue(editors[0], "editable")!), `the editor opens for writing only off a managed overview (!${managed[0]}) — ${editors[0].where}`).toBe(true);
    const suggest = localsOf((i) => i.calls("includes", "comment.suggest"));
    expect(suggest, `suggesting needs the suggest capability, read into one local — ${screen.where}`).toHaveLength(1);
    const suggestGates = screen.conditionals().filter((c) => (ts.isConditionalExpression(c.at.node) || ts.isIfStatement(c.at.node)) && c.test.uses(suggest[0]) && !ts.isIdentifier(g2Plain(c.test.roots[0].node)));
    expect(suggestGates.length, `the suggestion entries are drawn under a condition — ${screen.where}`).toBeGreaterThan(0);
    for (const c of suggestGates) expect(gated(c.test), `a suggestion entry is off on a managed overview (!${managed[0]}) — ${c.at.where}`).toBe(true);
    // The pencil.
    const pencil = screen.element({ "data-testid": "note-edit" });
    expect(
      screen.conditionsOf(pencil).some((c) => (c.holds && gated(c.test)) || (!c.holds && ts.isIdentifier(g2Plain(c.test.roots[0].node)) && c.test.uses(managed[0]))),
      `the pencil is drawn only off a managed overview (!${managed[0]}) — ${pencil.where}`,
    ).toBe(true);
    // The way out exists and removes the marker rather than just unlocking.
    expect(screen.calls("stripPlainvaIndexMarker"), `the way out removes the marker, stripPlainvaIndexMarker — ${screen.where}`).toBe(true);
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
    expect(folderLists.length, `the folder sheet hands the shared list an overview entry — ${sheet.where}`).toBeGreaterThan(0);
    for (const c of folderLists) {
      const opts = c.inside();
      for (const p of opts.propertiesOf("overview")) {
        const v = factsOf(p, p.value);
        expect(g2Comparisons(v, G2_NE, null).length > 0 && g2Comparisons(v, G2_NE, "manual").length > 0, `no overview entry for an unknown or a hand-written index (!== null, !== "manual") — ${p.where}`).toBe(true);
      }
      expect(opts.propertiesOf("overviewExists").some((p) => g2IsComparison(p, p.value, G2_EQ, "managed")), `"refresh" only where the overview is managed (=== "managed") — ${c.where}`).toBe(true);
    }
    const rows = U("lib/rowActions.ts", true);
    expect(rows.conditionals().some((c) => c.test.uses("overviewExists") && c.then.translates("indexMd.refreshOverview")), `the shared list says "refresh" only where the overview exists — ${rows.where}`).toBe(true);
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
    const s = screen();
    const names = buildersCalling(s, "mailRowActions");
    expect(names.length, `the screen builds a row's actions from mailRowActions — ${s.where}`).toBeGreaterThan(0);
    return names;
  };

  it("the hold opens the row sheet, not a selection", () => {
    // The hold does exactly one thing: it sets the state that draws the row sheet.
    const s = screen();
    const opens = settersDrawing(s, "RowActionSheet");
    expect(opens.length, `a state draws the row sheet — ${s.where}`).toBeGreaterThan(0);
    const holds = s.callsOf("useLongPress");
    expect(holds.length, `a mail row can be held — ${s.where}`).toBeGreaterThan(0);
    for (const h of holds) {
      const inner = h.args[0] ? factsOf(h, h.args[0]).callsOf(/.*/) : [];
      expect(inner.map((c) => c.callee), `the hold does one thing — ${h.where}`).toHaveLength(1);
      expect(opens.includes(inner[0].callee), `the hold opens the row sheet, not a selection — ${h.where}`).toBe(true);
    }
  });

  it("select-several is the sheet's first entry, before the row's own actions", () => {
    const s = screen();
    const names = builder();
    const select = s.translations("mobile.selectMany");
    expect(select.length, `the sheet names "select several" — ${s.where}`).toBeGreaterThan(0);
    const list = ancestorOf(select[0].node, ts.isArrayLiteralExpression) as ts.ArrayLiteralExpression | undefined;
    expect(!!list, `"select several" is an entry of the sheet's list — ${select[0].where}`).toBe(true);
    const at = (pred: (e: ts.Expression) => boolean) => list!.elements.findIndex(pred);
    const selectAt = at((e) => liesIn(select[0].node, e));
    const actionsAt = at((e) => ts.isSpreadElement(e) && names.some((n) => factsOf(select[0], e).calls(n)));
    expect(actionsAt, `the row's own actions are spread into the same list — ${g2Where(select[0], list!)}`).toBeGreaterThan(-1);
    expect(selectAt > -1 && selectAt < actionsAt, `"select several" comes before the row's own actions — ${g2Where(select[0], list!)}`).toBe(true);
    // The list is the row sheet's.
    const fn = ancestorOf(list!, (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));
    expect(s.elementsOf("RowActionSheet").some((e) => !!fn && liesIn(e.node, fn)), `the list is the one the row sheet shows — ${g2Where(select[0], list!)}`).toBe(true);
  });

  it("sheet and swipe read the ONE list — the swipe is its marked subset", () => {
    const s = screen();
    const names = builder();
    expect(s.callsOf("mailRowActions").some((c) => !!c.args[1] && ts.isObjectLiteralExpression(g2Plain(c.args[1]))), `the row's actions come from mailRowActions(t, { … }) — ${s.where}`).toBe(true);
    expect(
      s.callsOf("filter").some((c) => {
        const on = ts.isPropertyAccessExpression(c.target) ? g2Bare(c.target.expression) : undefined;
        return !!on && names.some((n) => g2IsCallOf(c, on, n)) && !!c.args[0] && factsOf(c, c.args[0]).uses("swipe");
      }),
      `the swipe takes the marked subset of the same list, builder(…).filter(… swipe …) — ${s.where}`,
    ).toBe(true);
    // No swipe row defines its own actions any more.
    expect(
      s.elementsOf("SwipeRow").filter((e) => { const v = attrValue(e, "actions"); return !!v && ts.isArrayLiteralExpression(g2Plain(v.roots[0].node)); }).map((e) => e.where),
      "no swipe row writes its own list of actions",
    ).toEqual([]);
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
  /**
   * The one-line helpers that report a created note: a function (declaration
   * or const) whose body is nothing but that report. Found by what it does,
   * whatever it is called.
   */
  const createHelpers = (s: Facts) =>
    s
      .declarations()
      .filter((d) => {
        const n = d.at.node;
        const fn = ts.isFunctionDeclaration(n) ? n : g2IsFn(d.init.roots[0].node) ? (g2Plain(d.init.roots[0].node) as ts.ArrowFunction) : undefined;
        if (!fn?.body) return false;
        const only = ts.isBlock(fn.body) ? (fn.body.statements.length === 1 && ts.isExpressionStatement(fn.body.statements[0]) ? fn.body.statements[0].expression : undefined) : fn.body;
        return !!only && g2IsCallOf(d.at, only, "notifyFileOps") && factsOf(d.at, only).property("type", "create") && !factsOf(d.at, only).property("isFolder");
      })
      .map((d) => d.name);

  it("names every structural change", () => {
    const s = svc();
    expect(reports("renameReport", "move", false) || reports("followNoteMove", "move", false), `a rename reports a move with from and to — ${s.where}`).toBe(true);
    expect(reports("remove", "delete", false), `remove reports a delete with its path — ${functionNamed(s, "remove").where}`).toBe(true);
    expect(reports("createFolder", "create", true), `createFolder reports a folder created — ${functionNamed(s, "createFolder").where}`).toBe(true);
    expect(reports("moveFolder", "move", true), `renaming a folder (moveFolder) reports a folder moved — ${functionNamed(s, "moveFolder").where}`).toBe(true);
    expect(reports("removeFolder", "delete", true), `removeFolder reports a folder deleted — ${functionNamed(s, "removeFolder").where}`).toBe(true);
    expect(reports("moveNote", "move", false), `moveNote reports a move with from and to — ${functionNamed(s, "moveNote").where}`).toBe(true);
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
    const helpers = createHelpers(s);
    const inHelper = (n: ts.Node) => s.declarations().some((d) => helpers.includes(d.name) && liesIn(n, d.at.node));
    const direct = s.callsOf("notifyFileOps").filter((c) => c.inside().property("type", "create") && !c.inside().property("isFolder") && !inHelper(c.node));
    const sites = [...helpers.flatMap((h) => s.callsOf(h)), ...direct].map((c) => c.where);
    expect(sites, "six ways create a note, and each reports it (raise the count deliberately, with the site)").toHaveLength(6);
  });

  it("does not report from the indexer's callbacks", () => {
    // Tempting, because it catches every path — and wrong: the same callback
    // fires for every file of a cold full pass, so a fresh install would
    // rewrite every overview it has and queue a sync push for each one.
    const s = svc();
    const hooks = s.propertiesOf("onNewLocalFile");
    expect(hooks.length, `the indexer gets an onNewLocalFile callback — ${s.where}`).toBeGreaterThan(0);
    const helpers = createHelpers(s);
    for (const h of hooks) expect(["notifyFileOps", ...helpers].some((n) => h.inside().calls(n)), `the indexer's callback reports nothing to the overview updater — ${h.where}`).toBe(false);
  });
});

describe("the vault map can be pinned, narrowed and read by age", () => {
  const screen = () => M("screens/GraphScreen.tsx");

  it("passes the three scene arguments instead of empty ones", () => {
    const s = screen();
    const scenes = s.callsOf("buildVaultMapScene");
    expect(scenes.length, `the map builds its scene through buildVaultMapScene — ${s.where}`).toBeGreaterThan(0);
    /** The placeholders the phone used to pass: `{}`, `null`, `{ mode: "normal" }`. */
    const empty = (at: G2At, v: ts.Node) => {
      const n = g2Plain(v);
      if (n.kind === ts.SyntaxKind.NullKeyword) return true;
      if (!ts.isObjectLiteralExpression(n)) return false;
      if (n.properties.length === 0) return true;
      const o = factsOf(at, n);
      return n.properties.length === 1 && o.propertiesOf("mode").some((p) => p.node.parent === n && g2Value(p, p.value) === "normal");
    };
    for (const c of scenes) {
      const o = c.inside();
      for (const key of ["pins", "focus", "overlay"]) {
        const given = o.propertiesOf(key);
        expect(given.length, `buildVaultMapScene gets ${key} — ${c.where}`).toBeGreaterThan(0);
        // Not the placeholders the phone used to pass.
        for (const p of given) expect(empty(p, p.value), `${key} is passed for real, not as an empty placeholder — ${p.where}`).toBe(false);
      }
    }
  });

  it("remembers a dragged node through the shared store", () => {
    const s = screen();
    expect(registers(s, "onNodeDragEnd"), `the map hands the engine onNodeDragEnd — ${s.where}`).toBe(true);
    expect(s.calls("getGraphState"), `a dragged node is kept in the shared graph store, getGraphState — ${s.where}`).toBe(true);
    // And flushes before leaving, or a pin set a moment earlier is lost.
    expect(s.calls("flush"), `the store is flushed before the map is left — ${s.where}`).toBe(true);
  });

  it("pins the heatmap's idea of 'now' instead of reading it per render", () => {
    // Otherwise the tint drifts while the map is open. Asked of the heatmap
    // overlay itself: its own `now`, whatever another object of the file holds.
    const s = screen();
    const heat = s.propertiesOf("mode").filter((p) => g2Value(p, p.value) === "heatmap" && ts.isObjectLiteralExpression(p.node.parent));
    expect(heat.length, `the map has a heatmap overlay, { mode: "heatmap", … } — ${s.where}`).toBeGreaterThan(0);
    for (const h of heat) {
      const obj = h.node.parent as ts.ObjectLiteralExpression;
      const nows = factsOf(h, obj).propertiesOf("now").filter((p) => p.node.parent === obj);
      expect(nows.length, `the heatmap overlay says when "now" is — ${h.where}`).toBe(1);
      const v = nows[0].value;
      const clock = factsOf(nows[0], v).calls("now") || factsOf(nows[0], v).calls("Date");
      expect(clock, `the heatmap's "now" is not read per render (Date.now(), new Date()) — ${nows[0].where}`).toBe(false);
      expect(typeof g2Value(nows[0], v) === "number", `the heatmap's "now" is the pinned moment, not a number written in — ${nows[0].where}`).toBe(false);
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
    const s = screen();
    for (const hook of ["onNodeContext", "onEdgeContext", "onNodeDropOnNode", "onLassoSelect"]) expect(registers(s, hook), `the map hands the engine ${hook} — ${s.where}`).toBe(true);
  });

  it("offers the shared relation options rather than its own", () => {
    const s = screen();
    for (const fn of ["loadRelationCatalog", "findRelationOptions", "writeRelationLink"]) expect(s.calls(fn), `a connection on the map goes through the shared ${fn} — ${s.where}`).toBe(true);
    // And warns before replacing a single-value relation, as the desktop does.
    expect(s.translates("graph.connectLimitTitle"), `the map warns before it replaces a single-value relation — ${s.where}`).toBe(true);
  });

  it("makes selection a mode, because a phone has no modifier key", () => {
    // A constant true would turn the pan gesture into a lasso permanently.
    const s = screen();
    const lasso = s.propertiesOf("lassoOnEmptyDrag");
    expect(lasso.length, `the map tells the engine when an empty drag is a lasso — ${s.where}`).toBeGreaterThan(0);
    for (const p of lasso) expect(g2IsFn(p.value), `lassoOnEmptyDrag asks the mode each time, it is no constant — ${p.where}`).toBe(true);
  });

  it("sends a bulk delete through the same cascade dialog as one note", () => {
    // Ten selected must not be easier to destroy than one.
    const s = screen();
    expect(s.calls("confirmDeleteFile"), `a delete on the map asks through confirmDeleteFile — ${s.where}`).toBe(true);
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
    const s = screen();
    for (const fn of ["getOrphans", "getBrokenLinks", "findUnlinkedMentions"]) expect(s.calls(fn), `the worklist asks the shared service ${fn} — ${s.where}`).toBe(true);
  });

  it("keeps the mention scan on demand and abortable", () => {
    // It reads every note in the vault; starting that because someone opened
    // a screen would be a poor trade on a phone.
    const s = screen();
    expect(s.calls("AbortController"), `the scan can be stopped, new AbortController — ${s.where}`).toBe(true);
    const scans = s.callsOf("findUnlinkedMentions");
    const signalled = (p: { rel: string; file: ts.SourceFile; value: ts.Node }) => {
      const v = g2Plain(p.value);
      return (ts.isPropertyAccessExpression(v) && v.name.text === "signal") || (ts.isElementAccessExpression(v) && g2Value(p, v.argumentExpression) === "signal");
    };
    expect(
      scans.some((c) => c.inside().propertiesOf("signal").some((p) => signalled(p)) && c.inside().property("onProgress")),
      `the scan takes a controller's signal and reports its progress — ${s.where}`,
    ).toBe(true);
  });

  it("deletes an orphan through the same cascade dialog as any other note", () => {
    // An orphan is not a lesser file because a graph called it unreachable.
    const s = screen();
    expect(s.calls("confirmDeleteFile"), `an orphan is deleted through confirmDeleteFile — ${s.where}`).toBe(true);
  });

  it("places a mention link at the passage and remembers a rejection", () => {
    const s = screen();
    expect(s.calls("applyMentionLink"), `a mention is linked at its passage, applyMentionLink — ${s.where}`).toBe(true);
    const keyed = (fn: string) => s.callsOf(fn).some((c) => g2IsCallOf(c, c.args[0], "suggestionKey"));
    expect(keyed("dismissSuggestion"), `a rejection is kept under the shared suggestionKey(…) — ${s.where}`).toBe(true);
    // A rejected mention must not return with the next scan.
    expect(keyed("isDismissed"), `a rejected mention is looked up by suggestionKey(…) — ${s.where}`).toBe(true);
    // The write is debounced: leaving without a flush loses the rejection.
    expect(s.calls("flush"), `the rejections are flushed before the screen is left — ${s.where}`).toBe(true);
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
const hasClass = (cls: string) => (v: string) => new RegExp(`(^|[\\s"'\`])${escapeRegExp(cls)}($|[\\s"'\`])`).test(v);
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
    expect(cg.calls("applyInlineLink"), `the context graph links at the passage — ${cg.where}`).toBe(true);
    // The append stays as the fallback for a suggestion with no passage.
    expect(cg.calls("appendWikiLink"), `the append stays as the fallback — ${cg.where}`).toBe(true);
  });

  it("persists a dismissal instead of forgetting it on remount", () => {
    const cg = M("components/ContextGraph.tsx");
    for (const fn of ["dismissSuggestion", "isDismissed", "flush"]) expect(cg.calls(fn), `a dismissal survives a remount: ${fn} — ${cg.where}`).toBe(true);
  });
});

describe("the .base graph is level with the vault map", () => {
  it("persists pins under the desktop's context key", () => {
    const g = M("screens/base/MobileBaseGraph.tsx");
    expect(g.calls("getGraphState"), `the .base graph keeps its pins in the shared store — ${g.where}`).toBe(true);
    expect(g.uses("onNodeDragEnd"), `the .base graph hears a dragged node — ${g.where}`).toBe(true);
    // `pins: {}` was hard-coded: an arrangement nobody could keep.
    expect(
      g.propertiesOf("pins").filter((p) => { const v = g2Plain(p.value); return ts.isObjectLiteralExpression(v) && v.properties.length === 0; }).map((p) => p.where),
      "the .base graph passes its kept pins, not an empty object",
    ).toEqual([]);
    // The key: the .base path, then the view's name — the desktop's.
    const base = M("screens/base/BaseScreen.tsx");
    const seeds = g2AttrValues(base, "MobileBaseGraph", "seed");
    expect(seeds.length, `the .base screen gives its graph a context key — ${base.where}`).toBeGreaterThan(0);
    for (const sd of seeds) {
      const n = sd.node;
      const ok = ts.isTemplateExpression(n) && n.head.text === "base:" && n.templateSpans.length === 2 && n.templateSpans[0].literal.text === "#" && factsOf(sd.at, n.templateSpans[1].expression).uses("name");
      expect(ok, `the key is the desktop's, \`base:<path>#<view name>\` — ${sd.where}`).toBe(true);
    }
  });

  it("fits the viewport only on a context change", () => {
    // A pin write rebuilds the scene; re-fitting there moves the map out from
    // under the finger that just placed a node. Every fit the component makes
    // by itself stands behind a comparison with the context key (`seed`, the
    // component's prop); the zoom-to-fit button is the person's own press.
    const g = M("screens/base/MobileBaseGraph.tsx");
    const fits = g.callsOf("zoomToFit").filter((c) => !enclosing(c.node, ts.isJsxAttribute));
    expect(fits.length, `the .base graph fits its viewport by itself somewhere — ${g.where}`).toBeGreaterThan(0);
    for (const fit of fits) {
      const asks = g.conditionsOf(fit).some((c) => {
        const t = g2Plain(c.test.roots[0].node);
        return c.holds && ts.isBinaryExpression(t) && G2_NE.includes(t.operatorToken.kind) && [t.left, t.right].some((side) => factsOf(fit, side).uses("seed"));
      });
      expect(asks, `the viewport is fitted only where the context key (seed) changed — ${fit.where}`).toBe(true);
    }
  });

  it("has the map's zoom controls and legend", () => {
    const g = M("screens/base/MobileBaseGraph.tsx");
    expect(withClass(g, "m-zoomers").length, `the .base graph has the map's zoom controls — ${g.where}`).toBeGreaterThan(0);
    expect(withClass(g, "m-glegend").length, `the .base graph has the map's legend — ${g.where}`).toBeGreaterThan(0);
    expect(g.translates("graph.zoomFit"), `the zoom-to-fit control is named — ${g.where}`).toBe(true);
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
    expect(withClass(screen, "m-statcard").length, `the vault page answers its state in one card — ${screen.where}`).toBeGreaterThan(0);
    // Which cloud, last run, waiting operations and cadence in ONE line, not
    // four places: a meta line of the card is built from both readings…
    const metas = withClass(screen, "m-statcard-meta");
    expect(
      metas.some((m) => fedBy(screen, m.inside(), (f) => f.translates("mobile.lastSync")) && fedBy(screen, m.inside(), (f) => f.translates("mobile.pendingCount"))),
      `the last run and the waiting count are one line of the card — ${metas.map((m) => m.where).join(", ") || screen.where}`,
    ).toBe(true);
    // …and the HEADLINE is the state (N4.3), not the provider, which is the
    // answer to the question this screen is opened with.
    const heads = withClass(screen, "m-statcard-head");
    expect(heads.length, `the card has a headline — ${screen.where}`).toBeGreaterThan(0);
    expect(heads.some((h) => fedBy(screen, h.inside(), (f) => f.calls("syncStateLabel"))), `the card's headline is the sync state, syncStateLabel — ${heads.map((h) => h.where).join(", ")}`).toBe(true);
    for (const h of heads) expect(fedBy(screen, h.inside(), (f) => f.uses("PROVIDER_LABELS")), `the card's headline is not the provider — ${h.where}`).toBe(false);
    // The reading appeared twice: once inside the line, once as a loose hint.
    expect(screen.translations("mobile.lastSync").map((c) => c.where), "the last run is said once, inside the card's line").toHaveLength(1);
  });

  it("gives the chain and the report their own destinations", () => {
    const screen = detail();
    const chain = M("screens/SyncChainScreen.tsx");
    const diagnostics = M("screens/SyncDiagnosticsScreen.tsx");
    // Some 280 lines of stepper and report stood open on a screen someone
    // opens to ask one question (E3). Both are rows with a chevron now.
    expect(screen.mentions("vault-sync-chain"), `the chain is a row of its own — ${screen.where}`).toBe(true);
    expect(screen.mentions("vault-sync-diagnostics"), `the report is a row of its own — ${screen.where}`).toBe(true);
    expect(
      [...withClass(screen, "m-chain-step").map((e) => e.where), ...screen.translations("settingsSync.diagLastCheck").map((c) => c.where)],
      "the vault page carries neither the chain's steps nor the report",
    ).toEqual([]);
    expect(withClass(chain, "m-chain-step").length, `the chain has a screen of its own — ${chain.where}`).toBeGreaterThan(0);
    expect(diagnostics.translates("settingsSync.diagLastCheck"), `the report has a screen of its own — ${diagnostics.where}`).toBe(true);
    // The waiting queue is a list of operations: it belongs with the report.
    expect(screen.elementsOf("QueuePeek").map((e) => e.where), "the waiting queue is not on the vault page").toEqual([]);
    expect(diagnostics.renders("QueuePeek"), `the waiting queue is part of the report — ${diagnostics.where}`).toBe(true);
    expect(fnNamed(diagnostics, "QueuePeek") !== null, `the report declares the waiting queue it draws — ${diagnostics.where}`).toBe(true);
  });

  it("groups the actions and keeps the destructive ones apart", () => {
    const screen = detail();
    expect(screen.translates("mobile.vaultGroupConnection"), `the connection rows form a group — ${screen.where}`).toBe(true);
    // The vault's own rows (rename, export, its sync) since the settings plan
    // of 2026-10-29 (E11): the archive went to Backup & versioning.
    expect(screen.translates("settings.sectionVault"), `the vault's own rows form a group — ${screen.where}`).toBe(true);
    // Deleting the vault belongs to the danger group, not to the row that also
    // offers restoring files.
    const danger = screen.elementsOf("GroupCard").filter((g) => g.has("tone", "danger"));
    expect(danger.some((g) => g.inside().translates("mobile.vaultDelete")), `deleting the vault stands in the danger group — ${danger.map((d) => d.where).join(", ") || screen.where}`).toBe(true);
  });

  it("carries its actions as rows, not as a stack of full-width buttons", () => {
    const screen = detail();
    // Nine identical buttons ended this screen, seven of them visible at once
    // for a cloud vault. What is left is the call to action a state asks for:
    // "use this vault" and "resume sync", and never both. The chain and the
    // diagnostics block of the sync page carry their own buttons — N4 answers
    // those, so the count is taken from the page this step owns: the one that
    // offers "use this vault".
    const uses = screen.translations("mobile.vaultUse");
    expect(uses.length, `the vault page offers "use this vault" — ${screen.where}`).toBeGreaterThan(0);
    for (const use of uses) {
      const page = enclosing(use.node, ts.isReturnStatement);
      expect(!!page, `the vault page returns its markup — ${use.where}`).toBe(true);
      const buttons = factsOf(use, page!).elementsOf("Button");
      expect(
        buttons.length,
        `an action that leads somewhere is a row; a button remains only where something is triggered (two at most): ${buttons.map((x) => x.where).join(", ")} — ${g2Where(use, page!)}`,
      ).toBeLessThanOrEqual(2);
    }
    expect(screen.renders("GroupCard", { tone: "danger" }), `the destructive rows stand in a danger group — ${screen.where}`).toBe(true);
    expect(screen.renders("SectionLabel", { className: "m-danger" }), `the danger group's label reads destructive — ${screen.where}`).toBe(true);
    // The destructive rows have to READ destructive, which was the finding:
    // "Sync trennen" was tonal and optically identical to "Umbenennen".
    const groups = screen.elementsOf("GroupCard").filter((g) => g.has("tone", "danger"));
    const dangerous = groups.map((g) => withClass(g.inside(), "m-danger"));
    for (const key of ["cloudAccounts.pauseSync", "mobile.vaultDelete"]) {
      expect(dangerous.some((els) => els.some((e) => showsKey(e, key))), `${key} reads destructive in the danger group — ${groups.map((g) => g.where).join(", ") || screen.where}`).toBe(true);
    }
  });

  it("no longer claims the buttons were replaced while they stood there", () => {
    // The old comment described a grouping that had never happened, directly
    // above the nine buttons it claimed to have replaced. This is a rule about
    // a COMMENT, so the text is what it reads. (Its positive twin — that the
    // new comment names the chevron grammar — pinned one phrasing of a correct
    // comment and protected no behaviour; it went with R18.)
    const raw = readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8");
    expect(raw, "VaultDetailScreen.tsx: no comment claims the buttons were grouped").not.toMatch(/Grouped by what they are FOR/);
  });
});

describe("the tag list and the folder list", () => {
  /** `sheet:line` of each rule that names the selector, for messages. */
  const cssWhere = (sheet: string, selector: string) => styles(sheet).rulesFor(selector, null).map((r) => `${sheet}:${r.line}`).join(", ") || sheet;

  it("gives a nested row the same height as its parent, only indented", () => {
    const screen = M("TagsScreen.tsx");
    // A root tag stood 56px tall and its child 44 in the SAME list. The class
    // that made the difference existed for nothing else.
    expect(
      mobileCss().rules.filter((r) => r.selectors.some((s) => s.includes(".m-row--nested"))).map((r) => `apps/mobile/src/mobile.css:${r.line}`),
      "no rule makes a nested row a size of its own",
    ).toEqual([]);
    expect([...withClass(screen, "m-row--nested").map((e) => e.where), ...screen.stringsWhere("m-row--nested").map((s) => s.where)], "the tag list uses no nested-row class").toEqual([]);
    expect(screen.elementsWith({ indent: "1" }).length, `a nested tag is indented, indent={1} — ${screen.where}`).toBeGreaterThan(0);
  });

  it("carries both lists in groups", () => {
    for (const file of ["TagsScreen.tsx", "screens/BrowseScreen.tsx"]) {
      const screen = M(file);
      // Only the LIST: the browse screen's selection bar is a different
      // container — and neither surface builds a bare row anywhere.
      const bare = screen.elementsWith({ className: BARE_ROW }).filter((e) => !enclosing(e.node, (n) => n !== e.node && (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && factsOf(e, n).elementsWith({ className: hasClass("m-selectbar") }).some((s) => s.node === n)));
      expect(bare.map((e) => e.where), `${file} builds no row of its own outside the selection bar`).toEqual([]);
      expect(screen.renders("GroupCard"), `${file} carries its rows in a group — ${screen.where}`).toBe(true);
    }
  });

  it("draws the hairline between the list's children, so a wrapped row keeps it", () => {
    // The one swipeable row in the folder list lives inside its gesture
    // container. A rule on the row itself would draw after the last row and
    // miss the one before it.
    expect(declOf(UI_CSS, ".pv-grouprows > * + *", "border-top"), `the hairline is drawn between the list's children — ${cssWhere(UI_CSS, ".pv-grouprows > * + *")}`).toBeTruthy();
    expect(declOf(UI_CSS, ".pv-grouprow", "border-bottom"), `no row draws its own bottom line — ${cssWhere(UI_CSS, ".pv-grouprow")}`).toBeUndefined();
  });

  it("draws that hairline in the card's own outline colour (E4, 2026-10-24)", () => {
    // On --border-color-light the line all but vanished against the card's
    // fill: a tester could not tell where one task ended. Both shells, every
    // grouped list; LCARS and Win95 keep their own divider.
    expect(declOf(UI_CSS, ".pv-grouprows > * + *", "border-top"), `the hairline takes the card's outline colour — ${cssWhere(UI_CSS, ".pv-grouprows > * + *")}`).toBe("1px solid var(--border-color)");
    // A swipe row is a child of the list too; its container's own rounding must
    // not bend the line above it at both ends.
    expect(mobileCss().decl(".pv-grouprows > .m-swipe", "border-radius"), `a swipe row in a list does not round the line above it — ${cssWhere("apps/mobile/src/mobile.css", ".pv-grouprows > .m-swipe")}`).toBe("initial");
  });
});

describe("the graph surface", () => {
  const screen = () => M("screens/GraphScreen.tsx");

  it("carries three facets, not twelve chips", () => {
    // Twelve chips in a row with a hidden scrollbar: three were visible on a
    // phone and nine lay off to the right with nothing saying so.
    const s = screen();
    const bars = withClass(s, "m-gfilters");
    expect(bars.length, `the map has a facet bar — ${s.where}`).toBeGreaterThan(0);
    for (const bar of bars) expect(bar.inside().elementsOf("Chip").map((c) => c.where), `the facet bar carries three chips — ${bar.where}`).toHaveLength(3);
    expect(s.mentions("graph-facet-edges"), `the edges are a facet of their own — ${s.where}`).toBe(true);
  });

  it("names the tools instead of hiding them in chips", () => {
    const s = screen();
    const sheet = s.element({ "data-testid": "graph-tools-sheet" });
    const tools = sheet.inside();
    // A chip can be selected; it cannot say "Focus, depth 2".
    for (const key of ["graph.focusO", "graph.replay", "graph.heatmap", "graph.selectMode", "graph.cleanupTitle", "graph.exportSvg"]) {
      expect(tools.mentions(key), `${key} is a named row of the tools sheet — ${sheet.where}`).toBe(true);
    }
    expect(tools.renders("Row"), `the tools sheet is made of rows — ${sheet.where}`).toBe(true);
  });

  it("says what the map holds, and calls it what the target picture calls it", () => {
    const s = screen();
    const subtitles = s.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(subtitles.some((v) => fedBy(s, v, (f) => f.translates("graph.edgeCount"))), `the map's app bar says what it holds, graph.edgeCount — ${s.where}`).toBe(true);
  });

  it("carries ONE magnifier over the filter field", () => {
    // The field draws its own; the one that stood beside it was the second
    // lens. (The old pin read the `.m-sheet-inputrow` the field sat in; the
    // field left that row in N9.5, and the pin then read nothing at all.)
    const s = screen();
    expect(s.renders("SearchField"), `the filter is a SearchField, which draws its own lens — ${s.where}`).toBe(true);
    expect(s.elementsOf("Search").map((e) => e.where), "no second magnifier beside the filter field").toEqual([]);
  });

  it("offers something in its empty state", () => {
    const s = screen();
    expect(s.mentions("graph-empty-retry"), `the empty map offers a retry — ${s.where}`).toBe(true);
  });
});

describe("the databases hub", () => {
  it("is a group, like every other run of related rows", () => {
    // Found by the FIRST full capture (Z1): `base-pinboard` reaches its .base
    // by clicking a row HERE, so when N3 gave the navigator's rows their new
    // shape and missed this list, the pinboard went dark in all five themes —
    // and nothing said so, because nobody had run every surface at once.
    const hub = M("screens/DatabasesScreen.tsx");
    expect(hub.renders("GroupCard"), `the databases hub is a group — ${hub.where}`).toBe(true);
    expect(hub.renders("RowList"), `the databases hub lists rows — ${hub.where}`).toBe(true);
    expect(hub.elementsWith({ className: "m-row" }).map((e) => e.where), "a loose .m-row is the shape this replaced").toEqual([]);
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
      expect(dict.mobile.comingSoon, `${lang}.json still carries the promise mobile.comingSoon`).toBeUndefined();
      expect(dict.mobile.needsIndex, `${lang}.json has no honest sentence mobile.needsIndex`).toBeTruthy();
    }
    for (const [file, testId] of [
      ["screens/SearchScreen.tsx", "search-needs-index-retry"],
      ["screens/base/BaseScreen.tsx", "base-needs-index-retry"],
      ["AddVaultScreen.tsx", "addvault-needs-index-retry"],
    ] as const) {
      const surface = M(file);
      expect(surface.stringsWhere("mobile.comingSoon").map((s) => s.where), `${file} promises nothing for later`).toEqual([]);
      expect(surface.mentions(testId), `${file} offers a retry, ${testId} — ${surface.where}`).toBe(true);
      expect(surface.translates("mobile.needsIndex"), `${file} says what is missing, mobile.needsIndex — ${surface.where}`).toBe(true);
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
      const f = M(file);
      expect(f.mentions(testId), `the empty state offers its one action, ${testId} — ${f.where}`).toBe(true);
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
      const f = M(file);
      const states = f.elementsOf("EmptyState").filter((e) => e.inside().translates(key));
      expect(states.length, `the empty state saying ${key} is there — ${f.where}`).toBeGreaterThan(0);
      for (const s of states) expect(s.has("action"), `a success state offers no action — ${s.where}`).toBe(false);
    }
  });

  it("names the gesture where no button can make one", () => {
    // A bookmark is set ON a note, a tag written IN one — neither surface that
    // LISTS them can produce one, so both explain instead of offering.
    const de = JSON.parse(readFileSync(join(LOCALES, "de.json"), "utf8")) as Record<string, Record<string, string>>;
    expect(de.mobile.noBookmarks, "de.json mobile.noBookmarks names the bookmark symbol").toMatch(/Lesezeichen-Symbol/);
    expect(de.mobile.noTags, "de.json mobile.noTags names the # a tag is written with").toMatch(/#/);
    // And the desktop's own sidebar strings stay what they were.
    expect(de.sidebar.noBookmarks, "de.json sidebar.noBookmarks speaks of no tap").not.toMatch(/tippe/i);
  });

  it("says where you are and in what state, where nothing else can", () => {
    // N5.1 put the subtitle where the target picture has it; these three are
    // the surfaces that were still carrying the finding.
    const tasks = M("screens/TasksScreen.tsx");
    const taskSubtitles = tasks.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(
      taskSubtitles.some((v) => fedBy(tasks, v, (f) => f.translates("tasks.openCount")) && fedBy(tasks, v, (f) => f.translates("tasks.dueCount"))),
      `the tasks bar says how many are open and due — ${tasks.where}`,
    ).toBe(true);

    // The calendar's period is a BUTTON (the date jump, plan Kalender
    // 2026-09-10, P3) BETWEEN the arrows that move it (feedback 2026-10-29).
    // It once left the toolbar because five controls beside it cut a German
    // weekday date to "Sonnt…"; sync moved up next to search and the accounts
    // shortcut went, which is the room it has now.
    const cal = M("screens/PimCalendarScreen.tsx");
    const periods = withClass(cal, "m-pimbar-period");
    expect(periods.length, `the calendar names its period — ${cal.where}`).toBeGreaterThan(0);
    for (const p of periods) expect(p.tag === "button" || p.tag === "Button", `the period is a button, the date jump — ${p.where}`).toBe(true);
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
    expect(between, `the period stands between the arrows that move it — ${bars.map((b) => b.where).join(", ") || cal.where}`).toBe(true);
    const calSubtitles = cal.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null);
    expect(calSubtitles.filter((v) => fedBy(cal, v, (f) => withClass(f, "m-pimbar-period").length > 0)).map((v) => v.where), "the period is not the app bar's subtitle again").toEqual([]);
    expect(cal.usesOf("CalendarCog").map((u) => u.where), "no toolbar shortcut into the settings").toEqual([]);

    const wizard = M("screens/ImportWizardScreen.tsx");
    expect(wizard.translates("mobile.stepOf"), `the import wizard says which step it is on — ${wizard.where}`).toBe(true);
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
          expect(dict.tasks[`${key}_${cat}`], `${lang}.json lacks tasks.${key}_${cat}`).toBeTruthy();
        }
      }
      expect(dict.mobile.stepOf, `${lang}.json mobile.stepOf names the step, {{n}}`).toMatch(/\{\{n\}\}/);
      expect(dict.mobile.stepOf, `${lang}.json mobile.stepOf names the total, {{total}}`).toMatch(/\{\{total\}\}/);
    }
  });

  it("sits on the card surface rather than loose on the page", () => {
    const css = mobileCss();
    const where = css.rulesFor(".m-page .pv-empty").map((r) => `apps/mobile/src/mobile.css:${r.line}`).join(", ") || "apps/mobile/src/mobile.css";
    expect(css.decl(".m-page .pv-empty", "border"), `an empty state on a page has the card's edge — ${where}`).toBeTruthy();
    expect(css.decl(".m-page .pv-empty", "border-radius"), `an empty state on a page has the card's radius — ${where}`).toBe("var(--radius-lg)");
    expect(css.decl(".m-page .pv-empty", "background"), `an empty state on a page has the card's fill — ${where}`).toBe("var(--surface-container)");
  });
});

describe("the navigation capsule and the FAB", () => {
  const theme = (name: string) => styles(`packages/ui/src/themes/${name}.css`);
  /** All declarations of a selector, merged (wherever its rules stand at the top level). */
  const decls = (selector: string) => mobileCss().rulesFor(selector).flatMap((r) => r.decls);
  /** `mobile.css:line` of each top-level rule of the selector, for messages. */
  const at = (selector: string) => mobileCss().rulesFor(selector).map((r) => `apps/mobile/src/mobile.css:${r.line}`).join(", ") || "apps/mobile/src/mobile.css";

  it("gives the capsule the material that makes it read as floating", () => {
    // N1.1 took the bar out of the flow; without glass, an edge and one
    // elevation step it stayed an opaque slab hovering over content, which
    // reads as a lid rather than as something above the page.
    const css = mobileCss();
    const capsule = ".m-tabbar:not(.m-tabbar--rail)";
    expect(css.decl(capsule, "background"), `the capsule is glass — ${at(capsule)}`).toBe("var(--surface-glass)");
    expect(css.decl(capsule, "backdrop-filter"), `the capsule blurs what lies under it — ${at(capsule)}`).toBe("blur(var(--glass-blur))");
    expect(css.decl(capsule, "border"), `the capsule has an edge — ${at(capsule)}`).toBe("1px solid var(--border-color-light)");
    expect(css.decl(capsule, "box-shadow"), `the capsule floats one elevation step up — ${at(capsule)}`).toBe("var(--shadow-2)");
    // The rail is a column of the layout, not a floating thing.
    expect(decls(".m-tabbar--rail").filter(([p, v]) => p === "backdrop-filter" || v.includes("--surface-glass")), `the rail is no glass — ${at(".m-tabbar--rail")}`).toEqual([]);
  });

  it("keeps the rail out from under the status bar", () => {
    // The capsule never needed a top inset — it floats at the BOTTOM. A rail
    // runs the full height, so without this its first icon sits under the
    // status bar, and on a notched tablet under the camera (finding 2).
    // The inset is read through the one token since 2026-10-06 (see the
    // safe-area guard at the end of this file), no longer from the environment.
    const padding = decls(".m-tabbar--rail").filter(([p]) => /^padding(-|$)/.test(p)).map(([, v]) => v).join(" ");
    expect(padding, `the rail keeps the top inset, var(--m-safe-top) — ${at(".m-tabbar--rail")}`).toMatch(/var\(--m-safe-top\)/);
    expect(padding, `the rail keeps the bottom inset — ${at(".m-tabbar--rail")}`).toMatch(/env\(safe-area-inset-bottom\)/);
  });

  it("lets a theme whose material is opaque win the cascade", () => {
    // mobile.css loads AFTER the themes, so a theme rule at the same
    // specificity would silently lose its material to the capsule's. Both flat
    // themes therefore carry the same :not() qualifier — and pin the token.
    for (const name of ["lcars", "win95"]) {
      const sheet = `packages/ui/src/themes/${name}.css`;
      const rules = theme(name).rules;
      const all = rules.flatMap((r) => r.decls);
      expect(all.some(([p]) => p === "--surface-glass"), `${sheet} pins the glass token`).toBe(true);
      expect(all.some(([p, v]) => p === "--glass-blur" && v === "0px"), `${sheet} turns the blur off, --glass-blur: 0px`).toBe(true);
      expect(rules.some((r) => r.selectors.some((s) => s.includes(".m-tabbar:not(.m-tabbar--rail)"))), `${sheet} qualifies its bar rule like the capsule's, or it loses the cascade`).toBe(true);
    }
  });

  it("pairs the active pill's fill with its own text tone", () => {
    // The design language's rule, and the target picture's: the container fill
    // and --on-accent-container are a PAIR. The raw accent on the container is
    // what makes Win95's solid navy swallow its own label.
    expect(mobileCss().decl(".m-tab.is-active .m-tab-pill", "color"), `the active pill's text is the container's pair tone — ${at(".m-tab.is-active .m-tab-pill")}`).toBe("var(--on-accent-container)");
  });

  it("lifts the FLOATING fab without moving the desktop's", () => {
    expect(mobileCss().decl(".m-fab-float", "box-shadow"), `the floating fab is lifted one step — ${at(".m-fab-float")}`).toBe("var(--shadow-2)");
    // The shared primitive keeps the resting step: the desktop's fab sits in a
    // pane, and this package is not allowed to move it.
    const shared = styles(UI_CSS).rulesFor(".pv-fab").map((r) => `${UI_CSS}:${r.line}`).join(", ") || UI_CSS;
    expect(declOf(UI_CSS, ".pv-fab", "box-shadow"), `the shared fab keeps its resting step — ${shared}`).toBe("var(--shadow-1)");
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
  const at = (selector: string) => mobileCss().rulesFor(selector).map((r) => `apps/mobile/src/mobile.css:${r.line}`).join(", ") || "apps/mobile/src/mobile.css";

  it("gives every measured target the platform floor", () => {
    for (const cls of FLOOR) {
      expect(mobileCss().has(cls), `${cls} is still defined in apps/mobile/src/mobile.css`).toBe(true);
      expect(heightOf(cls), `${cls} reaches the touch floor, var(--touch-sm) — ${at(cls)}`).toContain("var(--touch-sm)");
    }
  });

  it("keeps one row height per kind of list", () => {
    // The audit counted nine row heights: 76 / 56 / 56 / 52 / 48 / 44 / 40 / 26
    // / 0. What is left is one token per KIND — a list row, a sheet row, a mail
    // row — and no spelled-out twin of any of them.
    for (const cls of [".m-row", ".m-row-main"]) {
      expect(mobileCss().decl(cls, "min-height"), `${cls} takes the list row's height token — ${at(cls)}`).toBe("var(--touch-row)");
    }
  });

  it("takes the floor from the token, never from a number", () => {
    // 44 spelled out is the same value until the density changes it, and then
    // it is the one control that did not move.
    const spelled = mobileCss()
      .rules.flatMap((r) => r.decls.filter(([p, v]) => /height$/.test(p) && /^4[48]px\b/.test(v)).map(([p, v]) => `apps/mobile/src/mobile.css:${r.line}: ${r.selectors.join(", ")} { ${p}: ${v} }`));
    expect(spelled, "a touch floor comes from its token, never from 44px or 48px written out").toEqual([]);
  });
});

describe("the type scale", () => {
  it("leaves no font size off the scale", () => {
    // 42 raw sizes in 19 steps bypassed the touch typography, which raises the
    // chrome one notch for a phone's reading distance — so those texts stayed
    // at desktop size on a phone. The budget entry is gone, not lowered.
    const raw = mobileCss()
      .rules.flatMap((r) => r.decls.filter(([p, v]) => p === "font-size" && /^[0-9.]+(?:px|rem)\b/.test(v)).map(([, v]) => `apps/mobile/src/mobile.css:${r.line}: ${r.selectors.join(", ")}: ${v}`));
    expect(raw, "every font size of the phone comes from the type scale").toEqual([]);
  });

  it("changes ONE property between a root bar and a pushed one", () => {
    // Size, weight, tracking and line height all changed at once — the very
    // fault the redesign held against the old header pair. The tracking rides
    // with the size because it is optical compensation, not a decision.
    const large = mobileCss().rules.filter((r) => r.at.length === 0 && r.selectors.some((s) => s.includes(".m-appbar--lg") && s.includes(".m-appbar-ttl h1")));
    const where = large.map((r) => `apps/mobile/src/mobile.css:${r.line}`).join(", ") || "apps/mobile/src/mobile.css";
    expect(large.length, `the large app bar has its own title rule — ${where}`).toBeGreaterThan(0);
    const props = large.flatMap((r) => r.decls.map(([p]) => p));
    expect(props, `the large title changes its size, --m-title — ${where}`).toContain("--m-title");
    expect(props, `the large title's tracking rides with its size, --m-title-track — ${where}`).toContain("--m-title-track");
    expect(props.filter((p) => p === "font-weight" || p === "line-height"), `the large title changes neither weight nor line height — ${where}`).toEqual([]);
  });

  it("names the glyph sizes instead of bending them onto the text scale", () => {
    // An emoji, a document icon and a close cross are pictograms: how large
    // they are drawn is not a typographic step.
    const declared = new Set(mobileCss().rules.flatMap((r) => r.decls.map(([p]) => p)));
    for (const name of ["--m-glyph-emoji", "--m-glyph-doc", "--m-glyph-close"]) {
      expect(declared.has(name), `apps/mobile/src/mobile.css names the glyph size ${name}`).toBe(true);
    }
  });

  it("gives the app bar a subtitle where the screen already knows the answer", () => {
    // The target picture uses it on 23 of 42 bars ("where am I, in what
    // state"); the app used it on 1 of 34.
    const subtitlesOf = (rel: string) => {
      const s = M(rel);
      return { s, values: s.elementsOf("AppBar").map((b) => attrValue(b, "subtitle")).filter((v): v is Facts => v !== null) };
    };
    const places = (x: { s: Facts; values: Facts[] }) => x.values.map((v) => v.where).join(", ") || x.s.where;
    const nav = subtitlesOf("screens/NavigatorScreen.tsx");
    expect(nav.values.some((v) => fedBy(nav.s, v, (f) => f.calls("useSyncSubtitle"))), `the navigator's subtitle says the sync state — ${places(nav)}`).toBe(true);
    // Today: the day it shows, as the button into the date jump. "The day it
    // shows" is the day the screen builds its agenda for — whatever that state
    // is called and whichever formatter turns it into words; the button SHOWS
    // it (a child), an aria-label alone is no subtitle.
    const today = subtitlesOf("screens/TodayScreen.tsx");
    const agendaDays = today.s.callsOf("buildDayAgenda").flatMap((c) => (c.args[0] && ts.isIdentifier(c.args[0]) ? [c.args[0].text] : []));
    expect(agendaDays.length, `Today builds its agenda for a day of its own — ${today.s.where}`).toBeGreaterThan(0);
    const showsTheDay = (v: Facts) =>
      v.elementsOf("button").some((b) => ts.isJsxElement(b.node) && b.node.children.some((k) => ts.isJsxExpression(k) && !!k.expression && agendaDays.some((d) => today.s.dependsOn(k.expression!, d))));
    expect(today.values.some(showsTheDay), `Today's subtitle is a button that shows the day the screen answers — ${places(today)}`).toBe(true);
    // A note: the folder it lives in, read from its path.
    const note = subtitlesOf("screens/NoteScreen.tsx");
    expect(note.values.some((v) => fedBy(note.s, v, (f) => f.calls("split", "/"))), `a note's subtitle is the folder it lives in — ${places(note)}`).toBe(true);
    // The vault: its cloud, by the shared family name.
    const vault = subtitlesOf("VaultDetailScreen.tsx");
    expect(vault.values.some((v) => fedBy(vault.s, v, (f) => f.calls("familyLabel"))), `a vault's subtitle names its provider by the shared family name — ${places(vault)}`).toBe(true);
  });

  it("spells a cloud provider once, in the shared table", () => {
    // The vault detail carried its own provider map, which is how the phone
    // ended up with two spellings of the same cloud on two surfaces.
    const detail = M("VaultDetailScreen.tsx");
    expect(
      detail.propertiesOf("webdav").filter((p) => { const v = g2Value(p, p.value); return typeof v === "string" && v.startsWith("WebDAV"); }).map((p) => p.where),
      "the vault page spells no provider of its own",
    ).toEqual([]);
    for (const f of [detail, M("components/syncSubtitle.ts")]) {
      expect(f.callsOf("familyLabel").some((c) => g2IsCallOf(c, c.args[0], "familyOfSyncProvider")), `the provider is named by the shared table, familyLabel(familyOfSyncProvider(…)) — ${f.where}`).toBe(true);
    }
  });
});

/*
 * Helpers of the sections from "the cloud accounts screen" to the end (R18,
 * round 2). A rule compares VALUES, never a spelling of them (the quotes, the
 * layout, a local's name), and every failing assertion names its rule and the
 * place in the product it read.
 */

/** `x`, `(x)`, `x as T`, `x!`, `x satisfies T`, `{x}` (a JSX expression) → x. */
function g3Bare(node: ts.Node): ts.Node {
  let n = node;
  for (;;) {
    if (ts.isJsxExpression(n) && n.expression) n = n.expression;
    else if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) n = n.expression;
    else return n;
  }
}

/** `rel:line` of a node, for messages. */
const g3At = (rel: string, file: ts.SourceFile, node: ts.Node): string => `${rel}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;

/** The facts of one node. */
const g3Facts = (rel: string, file: ts.SourceFile, node: ts.Node): Facts => new Facts([{ rel, file, node }]);

/** The one declaration of a name in a file (`const x = …`, `function x() {}`), else undefined. */
function g3Declared(file: ts.SourceFile, name: string): ts.Node | undefined {
  const hits: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name && n.initializer) hits.push(n.initializer);
    ts.forEachChild(n, visit);
  };
  visit(file);
  return hits.length === 1 ? hits[0] : undefined;
}

/** A node followed through a same-file constant it names (up to three steps). */
function g3Resolved(node: ts.Node, file: ts.SourceFile): ts.Node {
  let n = g3Bare(node);
  for (let i = 0; i < 3 && ts.isIdentifier(n); i++) {
    const init = g3Declared(file, n.text);
    if (!init) break;
    n = g3Bare(init);
  }
  return n;
}

const G3_NONE = Symbol("no literal");
/** A node's literal value (string whatever its quotes, number, boolean, null, undefined), a same-file constant followed; else G3_NONE. */
function g3Value(node: ts.Node | undefined, file: ts.SourceFile): string | number | boolean | null | undefined | typeof G3_NONE {
  if (!node) return G3_NONE;
  const n = g3Resolved(node, file);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (n.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isIdentifier(n) && n.text === "undefined") return undefined;
  if (ts.isVoidExpression(n)) return undefined;
  return G3_NONE;
}

/** Whether a node's value is exactly that literal. */
const g3Is = (node: ts.Node | undefined, file: ts.SourceFile, value: string | number | boolean | null | undefined): boolean => g3Value(node, file) === value;

/** The members of an object literal by name (`a: v`, `"a": v`, `["a"]: v`, `{ a }`), the literal followed through a same-file constant. */
function g3Members(node: ts.Node, file: ts.SourceFile): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  const o = g3Resolved(node, file);
  if (!ts.isObjectLiteralExpression(o)) return out;
  for (const p of o.properties) {
    if (ts.isShorthandPropertyAssignment(p)) out.set(p.name.text, p.name);
    else if (ts.isPropertyAssignment(p)) {
      const name = ts.isComputedPropertyName(p.name) ? g3Value(p.name.expression, file) : ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name) ? p.name.text : G3_NONE;
      if (typeof name === "string") out.set(name, p.initializer);
    }
  }
  return out;
}

/** `resolveOpenAction(x) === "text"` (either side, `==` too, any quotes): the shared rule's text case. Returns the call, or undefined. */
function g3TextCase(node: ts.Node, file: ts.SourceFile): ts.CallExpression | undefined {
  const n = g3Bare(node);
  if (!ts.isBinaryExpression(n) || ![ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(n.operatorToken.kind)) return undefined;
  for (const [call, lit] of [[n.left, n.right], [n.right, n.left]] as const) {
    const c = g3Bare(call);
    if (ts.isCallExpression(c) && g3Facts("", file, c).callsOf("resolveOpenAction").some((x) => x.node === c) && g3Is(lit, file, "text")) return c;
  }
  return undefined;
}

/**
 * Whether a test, holding as given, guarantees that `flagged(x)` does NOT
 * hold: `!flag`, `!flag && more`, `!(flag || more)`, and a local of the scope
 * whose initializer guarantees it — whatever the locals are called.
 */
function g3Excludes(scope: Facts, file: ts.SourceFile, test: ts.Node, holds: boolean, flagged: (n: ts.Node) => boolean, depth = 4): boolean {
  const t = g3Bare(test);
  if (ts.isPrefixUnaryExpression(t) && t.operator === ts.SyntaxKind.ExclamationToken) return g3Excludes(scope, file, t.operand, !holds, flagged, depth);
  if (flagged(t)) return holds === false;
  if (ts.isBinaryExpression(t)) {
    const op = t.operatorToken.kind;
    if (holds && op === ts.SyntaxKind.AmpersandAmpersandToken) return g3Excludes(scope, file, t.left, true, flagged, depth) || g3Excludes(scope, file, t.right, true, flagged, depth);
    if (!holds && op === ts.SyntaxKind.BarBarToken) return g3Excludes(scope, file, t.left, false, flagged, depth) || g3Excludes(scope, file, t.right, false, flagged, depth);
  }
  if (ts.isIdentifier(t) && depth > 0) {
    const init = g3Declared(file, t.text);
    if (init) return g3Excludes(scope, file, init, holds, flagged, depth - 1);
  }
  return false;
}

/** The names a condition requires to be false: every `!name` that is a conjunct of it (a same-file local followed). */
function g3Negated(node: ts.Node, file: ts.SourceFile, depth = 2): Set<string> {
  const out = new Set<string>();
  const visit = (n: ts.Node, d: number) => {
    const t = g3Bare(n);
    if (ts.isBinaryExpression(t) && t.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      visit(t.left, d);
      visit(t.right, d);
    } else if (ts.isPrefixUnaryExpression(t) && t.operator === ts.SyntaxKind.ExclamationToken && ts.isIdentifier(g3Bare(t.operand))) out.add((g3Bare(t.operand) as ts.Identifier).text);
    else if (ts.isIdentifier(t) && d > 0) {
      const init = g3Declared(file, t.text);
      if (init) visit(init, d - 1);
    }
  };
  visit(node, depth);
  return out;
}

/** Every read of `owner.member` (`owner.member`, `owner["member"]`, `x.owner.member`), by the member's value, with where it stands. */
function g3MemberReads(scope: Facts, owner: string, member: string): Array<{ rel: string; file: ts.SourceFile; node: ts.Node; where: string }> {
  return scope
    .usesOf(member)
    .filter(({ node }) => {
      const p = node.parent;
      if (ts.isPropertyAccessExpression(p) && p.name === node) return g3Facts("", node.getSourceFile(), p.expression).text.split(/[.?]+/).pop() === owner;
      if (ts.isElementAccessExpression(p) && p.argumentExpression === node) return g3Facts("", node.getSourceFile(), p.expression).text.split(/[.?]+/).pop() === owner;
      return false;
    })
    .map((u) => ({ rel: u.rel, file: u.file, node: u.node, where: u.where }));
}

/** The case labels of every `switch` in the facts, as values, with where they stand. */
function g3CaseLabels(scope: Facts): Array<{ value: unknown; where: string }> {
  const out: Array<{ value: unknown; where: string }> = [];
  for (const { rel, file, node: root } of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isCaseClause(n)) out.push({ value: g3Value(n.expression, file), where: g3At(rel, file, n) });
      ts.forEachChild(n, visit);
    };
    visit(root);
  }
  return out;
}

/** Whether a statement leaves its block (`return`, `throw`, or a block that ends in one). */
function g3Exits(s: ts.Node): boolean {
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s)) return true;
  if (ts.isBlock(s)) return s.statements.length > 0 && g3Exits(s.statements[s.statements.length - 1]);
  return false;
}

/** The dynamic imports (`import("…")`, any loader around it) in the facts whose module is that path. */
function g3DynamicImports(scope: Facts, module: string): Array<{ rel: string; file: ts.SourceFile; node: ts.CallExpression }> {
  const out: Array<{ rel: string; file: ts.SourceFile; node: ts.CallExpression }> = [];
  for (const { rel, file, node: root } of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && g3Is(n.arguments[0], file, module)) out.push({ rel, file, node: n });
      ts.forEachChild(n, visit);
    };
    visit(root);
  }
  return out;
}

/** The statement a node stands in (the nearest ancestor that is a statement). */
const g3Statement = (node: ts.Node): ts.Node => enclosing(node, (n) => ts.isExpressionStatement(n) || ts.isVariableStatement(n) || ts.isReturnStatement(n)) ?? node;

describe("the cloud accounts screen", () => {
  const screen = () => M("screens/CloudAccountsScreen.tsx");

  it("groups by account, not by service", () => {
    const s = screen();
    // Three stores, one row each, titled with the service — a Google account
    // with files, calendar and mail stood there three times and never said
    // "Google". The fold is the shared identity rule, and the service names
    // move to their own line. It lives in ONE place because the overview and
    // the destination behind its chevron must agree on what an account is.
    const fold = M("services/cloudAccountCards.ts");
    expect(fold.uses("identityKey"), `the account fold uses the shared identity rule — ${fold.where}`).toBe(true);
    expect(s.calls("loadAccountCards"), `the overview reads the one account fold — ${s.where}`).toBe(true);
    // The subtitle NAMES THE PROVIDER — by intent since 2026-08-19, when the
    // files card gained the vault name as a second part.
    const subtitles = s.elementsWith({ subtitle: true });
    expect(
      subtitles.some((e) => attrValue(e, "subtitle")!.calls("familyLabel", /\.family$/)),
      `an account row's subtitle names the provider by its family — ${subtitles.map((e) => e.where).join(", ") || s.where}`,
    ).toBe(true);
    // The services of the account on their own, indented line.
    const indented = s.elementsOf("Row").filter((r) => r.has("indent", 1));
    expect(
      indented.some((r) => !!attrValue(r, "title") && withClass(attrValue(r, "title")!, "m-acctsub").length > 0),
      `the account's services stand on their own indented row — ${indented.map((r) => r.where).join(", ") || s.where}`,
    ).toBe(true);
    expect(s.elementsWith({ className: BARE_ROW }).map((e) => e.where), "a settings surface draws its rows through Row, not a bare m-row").toEqual([]);
    expect(s.renders("GroupCard"), `the accounts stand in groups — ${s.where}`).toBe(true);
  });

  it("names the provider from the shared table, not from a second copy", () => {
    const table = U("lib/cloudAccountsLabels.ts");
    expect(exportsName(table, "familyLabel"), `the shared UI exports the one provider table — ${table.where}`).toBe(true);
    expect(screen().uses("familyLabel"), `the phone names providers from the shared table — ${screen().where}`).toBe(true);
    // The desktop owned the family names, so the phone had none at all: no
    // switch of the desktop's own spells a family out.
    const desktopShared = code("apps/desktop/src/components/settings/cloudAccountsShared.tsx");
    expect(
      g3CaseLabels(desktopShared)
        .filter((c) => c.value === "microsoft")
        .map((c) => c.where),
      "the desktop keeps no second provider table of its own",
    ).toEqual([]);
  });

  it("shows each account's ONE state and leaves its action to the account page", () => {
    const s = screen();
    // Plan "Verbinden", V2: a row names the state of the account's own sign-in;
    // the button that fixes it is the head of the account page - one place,
    // the same in both shells.
    expect(withClass(s, "pv-acct-state").length, `a row shows the account's state — ${s.where}`).toBeGreaterThan(0);
    expect(s.calls("accountStateOf", /\.signIn$/), `the state is the account's own sign-in — ${s.where}`).toBe(true);
    expect(
      [...s.stringsWhere("cloudacct-signin-again"), ...s.usesOf("beginMobileSignIn")].map((x) => x.where),
      "the overview leaves signing in again to the account page",
    ).toEqual([]);
  });

  it("leads into the account, not into the list of a service", () => {
    const s = screen();
    const detail = M("screens/CloudAccountDetailScreen.tsx");
    const routes = M("routes.tsx");
    // The chevron promised THIS account and opened every calendar account
    // there is (E4). The detail names the services and hands each one on to
    // the screen that owns it.
    expect(s.calls("onOpenAccount", /\.key$/), `the chevron opens this account by its key — ${s.where}`).toBe(true);
    expect(
      [...s.usesOf("onOpenCalendarAccounts"), ...s.usesOf("onOpenMailAccounts")].map((x) => x.where),
      "the overview does not open the list of one service",
    ).toEqual([]);
    expect(objectsWith(routes, { kind: "cloudaccount", path: true }).length, `the router has the account's own page — ${routes.where}`).toBeGreaterThan(0);
    expect(detail.calls("loadAccountCards"), `the account page reads the same fold — ${detail.where}`).toBe(true);
    const serviceRows = detail.elementsWith({ "data-testid": true }).filter((e) => {
      const id = attrValue(e, "data-testid")!;
      return id.mentions(/^cloudacct-service-$/) && readsOf(id, "service").length > 0;
    });
    expect(serviceRows.length, `the account page names each of its services — ${detail.where}`).toBeGreaterThan(0);
    // ...and each service of THIS account leads to this account's page of it (plan "Verbinden", V3).
    expect(detail.calls("onOpenService", true, /\.service$/), `a service row opens this account's page of it — ${detail.where}`).toBe(true);
    const servicePages = objectsWith(routes, { kind: "accountservice", path: true }).filter((o) =>
      o.propertiesOf("path").some((p) => p.node.parent === o.roots[0].node && readsOf(g3Facts(p.rel, p.file, p.value), "key").length > 0),
    );
    expect(servicePages.length, `the service page's path carries the account's key — ${routes.where}`).toBeGreaterThan(0);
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
    const routes = M("routes.tsx");
    const wizard = routes.propertiesOf("cloudconnect");
    expect(wizard.length, `the router has the connect wizard's route — ${routes.where}`).toBeGreaterThan(0);
    for (const w of wizard) {
      const inside = w.inside();
      expect(inside.callsOf("replace").some((c) => !!c.args[0] && ts.isObjectLiteralExpression(g3Bare(c.args[0]))), `the wizard hands over with one atomic replace — ${w.where}`).toBe(true);
      expect(inside.callsOf("pop").map((c) => c.where), "the wizard's hand-over pops nothing").toEqual([]);
    }
  });

  it("puts adding an account in the app bar", () => {
    const bars = screen().elementsOf("AppBar");
    expect(bars.some((b) => b.inside().mentions("cloudacct-connect")), `the app bar carries "add account" — ${bars.map((b) => b.where).join(", ") || screen().where}`).toBe(true);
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
      const screen = M(file);
      // The class itself, not a prefix — `m-row-note` is a label inside a row.
      expect(screen.elementsWith({ className: BARE_ROW }).map((e) => e.where), `${file}: a settings page draws its rows through Row, not a bare m-row`).toEqual([]);
      expect(screen.elementsWith({ className: "m-sectionlabel" }).map((e) => e.where), `${file}: a settings page has one heading dialect, not the old m-sectionlabel`).toEqual([]);
      expect(screen.renders("GroupCard"), `a settings page carries its rows in groups — ${screen.where}`).toBe(true);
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
      const screen = M(file);
      expect(withClass(screen, "m-settings").length, `the page owns the rhythm through m-settings, not its blocks' margins — ${screen.where}`).toBeGreaterThan(0);
    }
  });

  it("puts a typed setting IN the card instead of on an edge of its own", () => {
    for (const file of FILES) {
      expect(M(file).elementsWith({ className: "m-field" }).map((e) => e.where), `${file}: a typed setting sits in the card, not in a free-standing m-field`).toEqual([]);
    }
  });

  it("says what maintenance DOES rather than restating it underneath", () => {
    const screen = M("screens/MaintenanceAreaScreen.tsx");
    // Three cards each carried a bold line, a sentence and a full-width button.
    // The sentences restated their own titles and truncated mid-word in a row —
    // a row's second line is a short STATE, not prose.
    // Since 2026-10-29 what a row DOES may stand behind its info button — never
    // as its second line.
    const subtitled = screen.elementsWith({ subtitle: true });
    for (const key of ["settings.rebuildIndexDesc", "settings.deletedFilesDesc"]) {
      expect(subtitled.filter((e) => attrValue(e, "subtitle")!.translates(key)).map((e) => e.where), `${key}: what a row does is no second line`).toEqual([]);
    }
    expect([...screen.usesOf("step3Hint"), ...screen.stringsWhere("step3Hint")].map((x) => x.where), "the old step hint is gone from maintenance").toEqual([]);
    const titled = screen.elementsWith({ title: true });
    expect(titled.some((e) => attrValue(e, "title")!.translates("settings.rebuildIndexAction")), `the rebuild row is titled by what it does — ${screen.where}`).toBe(true);
    // The one thing the second line is good for here: that it is running.
    expect(
      subtitled.some((e) => {
        const x = g3Bare(e.attr("subtitle")!.initializer!);
        return ts.isConditionalExpression(x) && factsOf(e, x.whenTrue).translates("settings.rebuildIndexRunning");
      }),
      `the rebuild row's second line says that it is running — ${subtitled.map((e) => e.where).join(", ") || screen.where}`,
    ).toBe(true);
  });
});

describe("the security area", () => {
  it("carries its runs as grouped rows, not as loose lines under a heading", () => {
    // The page itself; the publish sheet it opens is a sheet with its own rows.
    const page = M("screens/SecurityAreaScreen.tsx");
    // Eleven static lines and seven buttons stood directly on the page: a
    // heading, then rows with nothing around them, so nothing said where one
    // group ended and the next began.
    expect(page.elementsWith({ className: /^`?m-row/ }).map((e) => e.where), "the security area draws no loose m-row lines").toEqual([]);
    expect(page.elementsWith({ className: "m-sectionlabel" }).map((e) => e.where), "the security area has no old heading dialect").toEqual([]);
    expect(page.elementsOf("GroupCard").length, `the security area's runs stand in groups — ${page.where}`).toBeGreaterThanOrEqual(8);
    // Quarantined artefacts are the one run that argues rather than informs.
    // They live in their own list now (finding 2026-09-03): groups with
    // actions, the desktop card's twin, warn-toned while a group is open.
    expect(page.renders("QuarantineList"), `the quarantine is its own list — ${page.where}`).toBe(true);
    const list = M("components/QuarantineList.tsx");
    const groups = list.elementsOf("GroupCard");
    expect(
      groups.some((g) => {
        const tone = g.attr("tone")?.initializer;
        const x = tone ? g3Bare(tone) : undefined;
        return !!x && ts.isConditionalExpression(x) && g3Is(x.whenTrue, g.file, "warn") && g3Is(x.whenFalse, g.file, undefined);
      }),
      `a quarantined group is warn-toned while it is open, and toneless otherwise — ${groups.map((g) => g.where).join(", ") || list.where}`,
    ).toBe(true);
    // Unlocking is part of the STATUS, so it sits with it and above the area
    // switch rather than below it. The order on the page is the rule.
    const statusAt = page.translations("workspaceSecurity.currentStatus").map(startOf);
    expect(statusAt.length, `the page shows its status — ${page.where}`).toBeGreaterThan(0);
    const status = Math.min(...statusAt);
    const after = (xs: number[]) => xs.filter((x) => x > status).sort((a, b) => a - b)[0] ?? -1;
    const unlocks = page.translations("workspaceSecurity.unlock");
    const unlock = after(unlocks.map(startOf));
    // The way into the second level (settings plan 2026-10-29, E12) replaced the tab strip.
    const switches = page.stringsWhere(/^security-open-/);
    const areaSwitch = after(switches.map(startOf));
    expect(unlock, `unlocking stands with the status — ${unlocks.map((u) => u.where).join(", ") || page.where}`).toBeGreaterThan(-1);
    expect(areaSwitch, `the way into the second level follows the status — ${switches.map((u) => u.where).join(", ") || page.where}`).toBeGreaterThan(-1);
    expect(unlock, `unlocking sits above the way into the second level — ${unlocks.map((u) => u.where).join(", ")}`).toBeLessThan(areaSwitch);
  });
});

describe("the scheduled vault archive", () => {
  const svc = () => M("services/vaultBackup.ts");
  /** Names the module imports from a package (static imports), with where they stand. */
  const importedFrom = (scope: Facts, pkg: string): string[] =>
    scope.roots[0].file.statements.flatMap((s) =>
      ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === pkg && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings)
        ? s.importClause.namedBindings.elements.map((e) => (e.propertyName ?? e.name).text)
        : [],
    );

  it("prunes and names by the shared rules, not its own", () => {
    const s = svc();
    const shared = importedFrom(s, "@plainva/ui");
    for (const rule of ["selectZipsToDelete", "availableZipFileName", "shouldRunZip"]) {
      expect(shared, `${rule}: the archive uses the shared rule, imported from @plainva/ui — ${s.where}`).toContain(rule);
      expect(s.calls(rule), `${rule}: the archive asks the shared rule — ${s.where}`).toBe(true);
    }
  });

  it("writes where the OS will not delete it", () => {
    // Directory.Cache is emptied by the system; an archive the system may
    // remove is not an archive.
    const s = svc();
    expect(g3MemberReads(s, "Directory", "Documents").length, `the archive is written to Directory.Documents — ${s.where}`).toBeGreaterThan(0);
    expect(g3MemberReads(s, "Directory", "Cache").map((r) => r.where), "an archive never goes to Directory.Cache, which the system empties").toEqual([]);
  });

  it("prunes only after the new archive exists", () => {
    // Deleting first leaves a window where a failed write means one backup
    // fewer than promised. Measured inside the function that does both, not
    // from the file start — the import line names the pruner long before it
    // is used. The archive is published (renamed into place) before anything
    // old goes; the order of the three calls is the rule.
    const runs = innermost(svc(), (f) => f.calls("streamVaultZip") && f.calls("selectZipsToDelete"));
    expect(runs.length, `a function writes the archive and prunes the old ones — ${svc().where}`).toBeGreaterThan(0);
    for (const run of runs) {
      const written = firstCall(run, "streamVaultZip");
      const published = firstCall(run, "Filesystem.rename");
      const pruned = firstCall(run, "selectZipsToDelete");
      expect(written, `the run writes the archive — ${run.where}`).toBeGreaterThan(-1);
      expect(published, `the archive is renamed into place after it is written — ${run.where}`).toBeGreaterThan(written);
      expect(published, `old archives are pruned only after the new one is in place — ${run.where}`).toBeLessThan(pruned);
    }
  });

  it("packs the same contents as the manual export", () => {
    expect(svc().calls("streamVaultZip"), `the scheduled archive streams through the export's packer — ${svc().where}`).toBe(true);
    const exp = M("services/vaultExport.ts");
    expect(exportsName(exp, "streamVaultZip"), `the export module exports its packer — ${exp.where}`).toBe(true);
    // …and the manual export itself streams through it.
    const others = exp.functionsWhere((f) => f.calls("streamVaultZip")).filter((f) => nameOfFn(f) !== "streamVaultZip");
    expect(others.length, `the manual export packs through the same function — ${exp.where}`).toBeGreaterThan(0);
  });

  it("is a catch-up, not a clock", () => {
    // A phone gets no background timer; the check runs when the app is in
    // front, and the shell must not carry that feature block itself. The
    // shell ITSELF runs the hook: a screen that runs it would only catch up
    // while that screen is open.
    const hook = M("services/useBackupSchedule.ts");
    expect(hook.mentions("m-backup-due"), `the catch-up raises the due event — ${hook.where}`).toBe(true);
    const app = M("App.tsx");
    expect(app.calls("useBackupSchedule"), `the shell itself runs the backup catch-up — ${app.where}`).toBe(true);
    expect(app.callsOf("backupIfDue").map((c) => c.where), "the shell does not carry the backup block itself").toEqual([]);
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
    const nav = M("navigation.ts");
    const kinds = nav.declarations().filter((d) => d.name === "INPUT_KINDS");
    expect(kinds.length, `navigation declares its input destinations once — ${nav.where}`).toBe(1);
    expect(kinds[0].init.saysExactly("securitywizard"), `the security wizard is an input destination — ${kinds[0].at.where}`).toBe(true);
  });

  it("both ask before they throw the key away", () => {
    const src = shell();
    expect(src.calls("useLeaveGuard"), `the wizard asks before it is left — ${src.where}`).toBe(true);
    // The draft must be zeroed on the way out, not merely forgotten.
    expect(src.callsOf(/(^|\.)discardPrepared\w*$/).length, `the wizard zeroes the prepared key on the way out — ${src.where}`).toBeGreaterThan(0);
  });

  it("is one wizard shell, not two shapes for the same job", () => {
    const src = shell();
    // Identity/recovery/activate for the workspace, passphrase/recovery/activate
    // for the settings key: same three beats, one component.
    expect(withClass(src, "m-setupsteps").length, `the wizard shows its steps — ${src.where}`).toBeGreaterThan(0);
    expect(src.saysExactly("workspace"), `the one shell runs the workspace wizard — ${src.where}`).toBe(true);
    expect(src.saysExactly("encryption"), `the one shell runs the settings-key wizard — ${src.where}`).toBe(true);
    // The sheet it replaces is gone; a wizard in a sheet is the pattern the
    // plan forbids.
    expect(existsSync(join(SRC, "components/EncryptionSetupSheet.tsx")), "apps/mobile/src/components/EncryptionSetupSheet.tsx: a wizard does not live in a sheet").toBe(false);
  });

  it("shows the sweep it can measure and admits the one it cannot", () => {
    const src = shell();
    // The workspace activation re-encrypts every file and reports counts; the
    // settings key is two writes and has nothing to count. A fake percentage
    // for the second would be a lie told by a progress bar.
    expect(src.uses("onProgress"), `the wizard hears the sweep's counts — ${src.where}`).toBe(true);
    expect(withClass(src, "m-progress").length, `the wizard shows the sweep's progress — ${src.where}`).toBeGreaterThan(0);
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
      expect(s.calls(call), `${call}: the phone governs through the shared core — ${s.where}`).toBe(true);
    }
  });

  it("publishes, applies and persists — in that order, through ONE committer", () => {
    // A policy change that is applied locally but never published leaves this
    // device believing something the workspace does not know; one that is
    // published but never persisted is lost on the next start. Four copies of
    // that sequence would be four chances to get it wrong, so there is one —
    // and every operation has to go through it.
    const names = committerNames();
    expect(names.length, `a function publishes, applies and persists a policy change in that order — ${svc().where}`).toBeGreaterThan(0);
    for (const fn of ["inviteMobileWorkspaceMember", "createMobileWorkspaceGroup", "createMobileWorkspaceSlice", "assignMobileWorkspaceRole"]) {
      expect(exportsName(svc(), fn), `${fn}: the service exports the operation — ${svc().where}`).toBe(true);
      const body = fnNamed(svc(), fn)!;
      expect(names.some((n) => body.calls(n)), `${fn}: every operation goes through the one committer — ${body.where}`).toBe(true);
      // …and none of them may publish on their own path around it.
      expect(body.callsOf("publishWorkspaceGovernanceUpdate").map((c) => c.where), `${fn}: no operation publishes around the committer`).toEqual([]);
    }
  });

  it("only lets the phone decommission behind a typed confirmation", () => {
    // Two of the three exceptions are still desktop-only (E8); S10 and S11 move
    // them. Decommission arrived with S9 — the simplest of the three, and the
    // only one that comes up in ordinary use — so the guard changed from "this
    // call must not appear" to "it appears, and only behind a confirmation".
    expect(exportsName(svc(), "decommissionMobileWorkspace"), `the service exports decommissioning — ${svc().where}`).toBe(true);

    const handlers = innermost(screen(), (f) => f.calls("leaveWorkspaceStep", undefined, "decommission"));
    expect(handlers.length, `the security area has a decommission handler — ${screen().where}`).toBeGreaterThan(0);
    for (const h of handlers) {
      // The question carries the cloud-copy sentence AND the vault's name: both
      // are things people read too late if they stand under the row instead.
      expect(h.translates("workspaceSecurity.decommissionConfirm"), `the question says what happens to the cloud copy — ${h.where}`).toBe(true);
      expect(h.translates("workspaceSecurity.decommissionTypeName"), `the question asks for the vault's name — ${h.where}`).toBe(true);
      const asked = firstCall(h, "mPrompt");
      const done = firstCall(h, "leaveWorkspaceStep", undefined, "decommission");
      expect(asked, `decommissioning asks a typed question — ${h.where}`).toBeGreaterThan(-1);
      expect(done, `decommissioning happens only after the question — ${h.where}`).toBeGreaterThan(asked);
      // …and between them there is a way out that the typed NAME decides, so a
      // mis-tap cannot reach the call: a comparison with what was typed, ending
      // in a return.
      const answers = h.bindings("mPrompt");
      const exits = h.conditionals().filter((c) => {
        const at = startOf(c.at);
        const node = c.at.node;
        if (at <= asked || at >= done || !ts.isIfStatement(node) || !g3Exits(node.thenStatement)) return false;
        const test = g3Bare(node.expression);
        const compares = (t: ts.Node): boolean => {
          const b = g3Bare(t);
          if (ts.isPrefixUnaryExpression(b) && b.operator === ts.SyntaxKind.ExclamationToken) return compares(b.operand);
          if (!ts.isBinaryExpression(b)) return false;
          const op = b.operatorToken.kind;
          if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken) return compares(b.left) || compares(b.right);
          return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(op) && answers.some((a) => factsOf(c.at, b).uses(a));
        };
        return compares(test);
      });
      expect(exits.length, `a comparison with the typed name returns before the decommission — ${h.where}`).toBeGreaterThan(0);
    }
  });

  it("hands ownership over only after the new recovery set left the app", () => {
    // S10: ownership and the RECOVERY set move together. If the replacement
    // package is published after the switch, a workspace whose new owner later
    // loses their devices cannot be recovered by anyone — so the order here is
    // the property, not the call.
    const prepare = fnNamed(svc(), "prepareMobileWorkspaceOwnerTransfer");
    expect(prepare, `the service has the transfer's preparation — ${svc().where}`).not.toBeNull();
    // Prepare BUILDS, it must not publish — until activation this device owns
    // the workspace and an abandoned attempt has to leave no trace.
    expect(prepare!.calls("transferWorkspaceOwnership"), `the preparation builds the transfer — ${prepare!.where}`).toBe(true);
    expect(prepare!.property("replacement"), `the preparation builds the replacement recovery set — ${prepare!.where}`).toBe(true);
    expect(prepare!.callsOf(/(^|\.)publishWorkspace\w*$/).map((c) => c.where), "the preparation publishes nothing").toEqual([]);

    const handlers = innermost(screen(), (f) => f.calls("activateMobileWorkspaceOwnerTransfer"));
    expect(handlers.length, `the security area activates a transfer — ${screen().where}`).toBeGreaterThan(0);
    for (const h of handlers) {
      const asked = firstCall(h, "mConfirm");
      const shares = [firstCall(h, "navigator.share"), firstCall(h, "click")].filter((x) => x > -1);
      const shared = shares.length ? Math.min(...shares) : -1;
      const activated = firstCall(h, "activateMobileWorkspaceOwnerTransfer");
      expect(asked, `the transfer asks first — ${h.where}`).toBeGreaterThan(-1);
      expect(shared, `the new recovery set leaves the app after the question — ${h.where}`).toBeGreaterThan(asked);
      expect(activated, `ownership moves only after the recovery set left the app — ${h.where}`).toBeGreaterThan(shared);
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
    expect(rekeyers.length, `a function commits a revocation and starts the rewrite — ${s.where}`).toBeGreaterThan(0);
    for (const r of rekeyers) {
      const committed = Math.min(...names.map((n) => firstCall(r, n)).filter((x) => x > -1));
      expect(firstCall(r, "startWorkspaceRekey"), `the rewrite starts only after the revocation is committed — ${r.where}`).toBeGreaterThan(committed);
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
      expect(body, `${fn}: the service has the entry point — ${s.where}`).not.toBeNull();
      const checks = readsOf(body!, guard).map(startOf);
      expect(checks.length, `${fn}: the entry point checks ${guard} — ${body!.where}`).toBeGreaterThan(0);
      const revoked = Math.min(...rekeyerNames.map((n) => firstCall(body!, n)).filter((x) => x > -1));
      expect(revoked, `${fn}: the entry point revokes through the committing rewrite — ${body!.where}`).toBeLessThan(Infinity);
      expect(Math.min(...checks), `${fn}: this device cannot revoke itself — the check comes before the revocation — ${body!.where}`).toBeLessThan(revoked);
    }

    // The rewrite itself belongs to the worker: the screen starts it and reads
    // the number, so a phone that loses focus mid-job picks it back up.
    expect(exportsName(s, "getMobileWorkspaceRekey"), `the service hands the screen the rewrite's state — ${s.where}`).toBe(true);
    expect(s.usesOf("resumeWorkspaceRekey").map((u) => u.where), "resuming the rewrite is the worker's job").toEqual([]);

    // And the screen asks before it takes access away. Removing someone is the
    // one thing on this surface that another device cannot undo — a stray tap
    // in a list must not be enough (S12).
    const revokers = innermost(screen(), (f) => f.callsOf(/(^|\.)revokeMobileWorkspace(Device|Member)$/).length > 0);
    expect(revokers.length, `the security area has a revoke handler — ${screen().where}`).toBeGreaterThan(0);
    for (const h of revokers) {
      const asks = h.callsOf("mConfirm").filter((c) => c.inside().property("danger", "true"));
      expect(asks.length, `the revoke question is marked dangerous — ${h.where}`).toBeGreaterThan(0);
      const revoked = Math.min(...h.callsOf(/(^|\.)revokeMobileWorkspace(Device|Member)$/).map(startOf));
      expect(Math.min(...asks.map(startOf)), `the question comes before the act — ${h.where}`).toBeLessThan(revoked);
    }
  });

  it("no longer sends people to the desktop for what it can do here", () => {
    const s = screen();
    expect([...s.stringsWhere("mobileManageOnDesktop"), ...s.usesOf("mobileManageOnDesktop")].map((x) => x.where), "the phone no longer sends people to the desktop to manage shares").toEqual([]);
    // The rows became actionable: a list you can only read is what this step
    // exists to end.
    expect(s.calls("inviteMobileWorkspaceMember"), `the phone invites members itself — ${s.where}`).toBe(true);
    // Publications are the other half of that sentence, and this assertion used
    // to stop before it. That is how a publications list that could only be
    // read, under a banner pointing at the desktop, sat here through a whole
    // stage without anything going red: the guard reassured without guarding.
    // So it now names what this surface has to be able to do.
    expect([...s.stringsWhere("publicationDesktopOnly"), ...s.usesOf("publicationDesktopOnly")].map((x) => x.where), "the publication surface no longer sends people to the desktop").toEqual([]);
    expect(s.calls("createMobilePublication") || s.renders("PublishSliceSheet"), `the phone can publish a slice — ${s.where}`).toBe(true);
    // Bounded by the section — from its heading to the next heading — not a
    // character window: the publish affordance may well sit above this block,
    // and a window would answer for rows that still do nothing.
    const headings = s.elementsOf("SectionLabel").filter((h) => h.inside().translates("workspaceSecurity.publications"));
    expect(headings.length, `the security area has a publications section — ${s.where}`).toBeGreaterThan(0);
    expect(
      headings.some((h) => sectionAfter(h).elementsWith({ onClick: true }).length > 0),
      `the publication list does something when tapped — ${headings.map((h) => h.where).join(", ")}`,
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
    // Since the day stream (plan "Heute als Tagesstrom", T1, maintainer 2026-12-07) an appointment is a line of the
    // stream: the screen hands `PhoneDayStream` how an appointment's line acts, and that line must ACT — it opens the
    // appointment through the shared editor.
    const streams = today().elementsOf("PhoneDayStream").filter((e) => e.has("eventRow"));
    expect(streams.length, `Today draws its appointments in the day stream — ${today().where}`).toBeGreaterThan(0);
    for (const stream of streams) {
      // The appointment's line ACTS: its view carries `onActivate`, and that handler is the one that opens the
      // appointment — as strict as main's rule on the row's `onClick` (review of the day stream, round 1, rule 10).
      const acts = stream.inside().propertiesOf("onActivate");
      expect(acts.length, `the appointment's line is a control — ${stream.where}`).toBeGreaterThan(0);
      expect(acts.some((p) => p.inside().calls("openEvent")), `tapping an appointment opens it — ${stream.where}`).toBe(true);
    }
    // …and the stream hands that view to the line it draws for an appointment.
    const phoneStream = today().functionsWhere((f) => f.elementsOf("DayStreamList").length > 0);
    expect(phoneStream.length, `the phone's stream draws DayStreamList — ${today().where}`).toBeGreaterThan(0);
    expect(phoneStream.some((f) => f.calls("eventRow")), `the stream asks the screen how an appointment's line acts — ${today().where}`).toBe(true);
  });

  it("opens it through the shared editor rather than its own copy", () => {
    // The series question, the delete confirmation, the meeting note and the
    // RSVPs are decided once; a second copy here would drift from the calendar.
    expect(today().calls("useEventEditor"), `Today opens appointments through the shared editor — ${today().where}`).toBe(true);
    for (const own of ["updatePimEvent", "deletePimEvent", "pimSeriesMaster"]) {
      expect(today().callsOf(own).map((c) => c.where), `${own}: Today keeps no copy of the editor's decisions`).toEqual([]);
    }
  });

  it("shows the day as one named stream and what has no time under its own counted heading", () => {
    // T1 (maintainer 2026-12-07): appointments, tasks at a time and journal entries are ONE stream under "The day" —
    // in the order they happen, which is what the two old lists could not say. What has no time stands under its own
    // heading, and that heading carries its counter, so "nothing late" and "three late" never read alike — as its `end`
    // or, as mockup T1 and the desktop (D) draw it, as the pill right after the heading (`pv-today-count`).
    expect(today().elementsOf("SectionLabel").filter((e) => e.inside().translates("today.dayStream")).length, `Today heads the stream — ${today().where}`).toBeGreaterThan(0);
    const untimed = today().elementsOf("SectionLabel").filter((e) => e.inside().translates("today.noTime"));
    expect(untimed.length, `Today heads what has no time — ${today().where}`).toBeGreaterThan(0);
    expect(untimed.filter((e) => !e.has("end") && withClass(e.inside(), "pv-today-count").length === 0).map((e) => e.where), "the heading of what has no time carries its counter").toEqual([]);
    // The single mixed heading must be gone, here and from every locale.
    expect(today().stringsWhere("mobile.todayAgenda").map((s) => s.where), "the one mixed agenda heading is gone").toEqual([]);
  });

  it("keeps the sections standing when the day is empty", () => {
    // Not gated on there being anything: an empty day is an answer. The stream's heading and the heading of what has
    // no time stand behind no condition about how long a list is, and each says it is empty.
    for (const key of ["today.dayStream", "today.noTime"]) {
      const heads = today().elementsOf("SectionLabel").filter((e) => e.inside().translates(key));
      expect(heads.length, `${key}: Today has this heading — ${today().where}`).toBeGreaterThan(0);
      const gatedOnLength = heads.filter((h) =>
        today()
          .conditionsOf(h)
          .some((c) => c.test.usesOf("length").some((u) => ts.isPropertyAccessExpression(u.node.parent) && u.node.parent.name === u.node)),
      );
      expect(gatedOnLength.map((h) => h.where), `${key}: the heading stands even on an empty day`).toEqual([]);
    }
    expect(today().translates("today.streamEmpty"), `an empty day says it has nothing with a time — ${today().where}`).toBe(true);
    expect(today().translates("mobile.todayNoDue"), `an empty day says nothing is due — ${today().where}`).toBe(true);
  });

  it("offers creating an appointment from an empty day, when one can be created", () => {
    // Offered only where a calendar can be written: the creation sits behind
    // the editor's count of writable calendars.
    const creates = today().callsOf("openCreate");
    expect(creates.length, `Today offers creating an appointment — ${today().where}`).toBeGreaterThan(0);
    expect(
      creates.some((c) =>
        today()
          .conditionsOf(c)
          .some((k) => k.holds && k.test.usesOf("writableCount").length > 0),
      ),
      `creating an appointment is offered only while a calendar is writable — ${creates.map((c) => c.where).join(", ")}`,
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
  const tap = () => M("services/tabTap.ts");
  const firstIn = (name: string) => firstCall(tap(), name);

  it("clears the remembered navigator section on an explicit Home tap", () => {
    const resets = tap().callsOf("forgetNavigatorSection");
    expect(resets.length, `the bar tap resets the navigator's section — ${tap().where}`).toBeGreaterThan(0);
    expect(
      resets.every((r) =>
        tap()
          .conditionsOf(r)
          .some((c) => c.holds && c.test.saysExactly("notes")),
      ),
      `the reset happens only on a tap on Home — ${resets.map((r) => r.where).join(", ")}`,
    ).toBe(true);
  });

  it("asks about unsaved work BEFORE anything a tap changes", () => {
    // The order IS the rule here: ask, then reset, then navigate.
    const ask = firstIn("askBeforeLeaving");
    const reset = firstIn("forgetNavigatorSection");
    const nav = firstIn("tapTab");
    expect(ask, `the bar tap asks about unsaved work — ${tap().where}`).toBeGreaterThan(-1);
    expect(ask, `the tap asks before it changes anything — ${tap().where}`).toBeLessThan(reset);
    expect(reset, `the section is reset before the tab changes — ${tap().where}`).toBeLessThan(nav);
  });

  it("clears it ONLY there — not on back, and not on a note's return path", () => {
    // Read over the whole phone, not only the shell: the definition and the
    // bar tap are the two places that may name the reset.
    const offenders = walk(SRC)
      .map((f) => relative(SRC, f).replace(/\\/g, "/"))
      .filter((rel) => rel !== "services/tabTap.ts" && rel !== "services/navigatorPlace.ts")
      .flatMap((rel) => M(rel).usesOf("forgetNavigatorSection").map((u) => u.where));
    expect(offenders, "the section is reset only by the bar tap: coming back from a note must not forget it").toEqual([]);
  });

  it("lets the navigator follow a reset it did not make itself", () => {
    // It reads the stored section once, on mount. In the two-column layout it
    // never unmounts, so without following the setting the reset is invisible:
    // the effect that listens for the settings change reads the section again.
    const nav = M("screens/NavigatorScreen.tsx");
    const listeners = nav.functionsWhere((f) => f.calls("addEventListener", "m-settings-changed"));
    expect(listeners.length, `the navigator listens for the settings change — ${nav.where}`).toBeGreaterThan(0);
    expect(listeners.some((f) => f.calls("getNavigatorTab")), `on a settings change the navigator reads its section again — ${listeners.map((f) => f.where).join(", ")}`).toBe(true);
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
    expect(bar.uses("onMenu"), `the app bar takes the settings entry — ${bar.where}`).toBe(true);
    const gear = bar.elementsWith({ "data-testid": "nav-settings" });
    expect(gear.length, `the app bar draws the settings entry — ${bar.where}`).toBeGreaterThan(0);
    // A gear, not ☰: the button opens the settings, and there is no drawer
    // for a hamburger to promise (finding X8, review 2026-11-10).
    expect(gear.some((g) => g.inside().renders("Settings", { size: "ICON.touch" })), `the settings entry is a gear at touch size — ${gear.map((g) => g.where).join(", ")}`).toBe(true);
    expect(bar.elementsOf("Menu").filter((e) => e.has("size")).map((e) => e.where), "the app bar promises no drawer with a hamburger").toEqual([]);
    // The back arrow keeps the slot when both are given — M3's definition of it:
    // a gear that is drawn only where there is no way back.
    expect(
      gear.every((g) =>
        bar
          .conditionsOf(g)
          .some((c) => !c.holds && c.test.uses("onBack")),
      ),
      `the gear stands in the slot only when there is nothing to go back to — ${gear.map((g) => g.where).join(", ")}`,
    ).toBe(true);
  });

  it("passes it from EVERY tab root", () => {
    const routes = M("routes.tsx");
    const table = routes.declarations().find((d) => d.name === "TAB_ROUTES");
    expect(table, `the router declares its tab roots — ${routes.where}`).toBeDefined();
    const object = g3Bare(table!.init.roots[0].node);
    expect(ts.isObjectLiteralExpression(object), `the tab route table is an object of roots — ${table!.at.where}`).toBe(true);
    const file = table!.init.roots[0].file;
    const roots = (object as ts.ObjectLiteralExpression).properties.filter(ts.isPropertyAssignment);
    expect(roots.length, `the tab route table names every root — ${table!.at.where}`).toBeGreaterThanOrEqual(6);
    const missing = roots.filter((p) => !g3Facts(table!.at.rel, file, p.initializer).elementsWith({ onMenu: true }).length).map((p) => g3At(table!.at.rel, file, p));
    expect(missing, "every tab root hands its app bar the settings entry").toEqual([]);
  });

  it("no longer keeps a settings row at the foot of the navigator", () => {
    const nav = M("screens/NavigatorScreen.tsx");
    expect(nav.stringsWhere("m-row--foot").map((s) => s.where), "the navigator keeps no settings row at its foot").toEqual([]);
    // And the class it used went with it, rather than lingering as dead CSS.
    expect(
      mobileCss()
        .rules.filter((r) => r.selectors.some((s) => /\.m-row--foot(?![\w-])/.test(s)))
        .map((r) => `apps/mobile/src/mobile.css:${r.line}`),
      "the foot row's class left the stylesheet with it",
    ).toEqual([]);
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
  const MOBILE_CSS = "apps/mobile/src/mobile.css";
  /** The rules of a sheet whose selector names the class (not a longer class that starts with it), with where they stand. */
  const naming = (sheet: ReturnType<typeof mobileCss>, rel: string, cls: string) =>
    sheet.rules.filter((r) => r.selectors.some((s) => new RegExp(`${escapeRegExp(cls)}(?![\\w-])`).test(s))).map((r) => `${rel}:${r.line}`);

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
      expect(rules.length, `${selector}: the surface that owns an edge still has its rule — ${MOBILE_CSS}`).toBeGreaterThan(0);
      expect(
        rules.some((r) => r.decls.some(([, v]) => v.includes("--m-edge"))),
        `${selector}: a page-level edge comes from the one token — ${rules.map((r) => `${MOBILE_CSS}:${r.line}`).join(", ")}`,
      ).toBe(true);
    }
  });

  it("declares that edge exactly once", () => {
    const declared = mobileCss().rules.filter((r) => r.decls.some(([p]) => p === "--m-edge"));
    expect(declared.flatMap((r) => r.decls.filter(([p]) => p === "--m-edge").map(() => `${MOBILE_CSS}:${r.line}`)), "the page edge is declared exactly once").toHaveLength(1);
  });

  it("leaves the heading to the shared rule rather than restating it", () => {
    // The three that are genuinely headings above a group now ride on the
    // shared .pv-grouplabel; a local declaration would be a seventh dialect.
    for (const cls of [".m-sectionlabel", ".m-suggest-eyebrow", ".m-codefield-label"]) {
      expect(mobileCss().rulesFor(cls, null).map((r) => `${MOBILE_CSS}:${r.line}`), `${cls}: the heading is declared once, in the shared rule`).toEqual([]);
    }
    const shared = styles("packages/ui/src/styles/ui.css");
    expect(naming(shared, "packages/ui/src/styles/ui.css", ".m-sectionlabel").length, "the shared rule styles .m-sectionlabel — packages/ui/src/styles/ui.css").toBeGreaterThan(0);
    expect(naming(shared, "packages/ui/src/styles/ui.css", ".m-suggest-eyebrow").length, "the shared rule styles .m-suggest-eyebrow — packages/ui/src/styles/ui.css").toBeGreaterThan(0);
  });

  it("has removed the rules that nothing rendered", () => {
    expect(naming(mobileCss(), MOBILE_CSS, ".m-page--home"), "the unrendered .m-page--home rule is gone").toEqual([]);
    expect(naming(mobileCss(), MOBILE_CSS, ".m-section-label"), "the dead .m-section-label dialect is gone").toEqual([]);
  });

  it("has KEPT .m-danger, which the plan lists as dead but eight surfaces use", () => {
    expect(naming(mobileCss(), MOBILE_CSS, ".m-danger").length, `.m-danger carries the destructive colour on eight surfaces — ${MOBILE_CSS}`).toBeGreaterThan(0);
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
      for (const chip of M(rel).elementsOf("Chip")) {
        if (!ts.isJsxElement(chip.node)) continue; // self-closing: no children
        // Only the CHILDREN — an icon in the `icon` prop is the slot.
        const kids = new Facts(chip.node.children.map((node) => ({ rel: chip.rel, file: chip.file, node })));
        if (kids.elementsOf(/^[A-Z]/).some((e) => e.has("size", /^ICON\./))) offenders.push(chip.where);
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
  const routes = () => M("routes.tsx");
  /**
   * The `onOpenStep` handler the router hands the connect wizard. Since the
   * settings plan of 2026-10-29 the screen starts the run itself (a Dropbox
   * run starts before its sign-in, a run with credentials after the one form)
   * and hands the router its first step and the family.
   */
  const handler = () => {
    const wizards = routes().elementsWith({ onOpenStep: true });
    const attrs = wizards
      .map((e) => g3Bare(e.attr("onOpenStep")!.initializer!))
      .filter((x): x is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(x) || ts.isFunctionExpression(x));
    expect(attrs.length, `the connect wizard hands its pick to the router, in one handler — ${wizards.map((e) => e.where).join(", ") || routes().where}`).toBe(1);
    const fn = attrs[0];
    const file = fn.getSourceFile();
    return { fn, file, facts: g3Facts("apps/mobile/src/routes.tsx", file, fn), where: g3At("apps/mobile/src/routes.tsx", file, fn), params: fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : "")) };
  };

  it("takes the family from the wizard instead of dropping it", () => {
    const { facts, params, where } = handler();
    expect(params.length, `onOpenStep accepts the family, not only the first step — ${where}`).toBeGreaterThanOrEqual(2);
    // …and put it into the entry it replaces the top with.
    const family = params[1];
    expect(
      !!family && facts.callsOf("replace").some((c) => c.args.some((a) => g3Members(a, c.file).has("family") && g3Facts(c.rel, c.file, g3Members(a, c.file).get("family")!).text === family)),
      `the family the wizard hands over is the family of the nav entry — ${where}`,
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
    const app = M("App.tsx");
    expect(app.calls("useConnectRun"), `the shell itself runs the connect run — ${app.where}`).toBe(true);
    expect(hook.uses("advanceOnAccountsChanged"), `the run advances through the saved queue — ${hook.where}`).toBe(true);
    expect(hook.calls("addEventListener", "CONNECT_RUN_EVENT"), `the run hears its own event — ${hook.where}`).toBe(true);
    expect(hook.calls("addEventListener", "m-vault-switched"), `the run hears the vault switch a files step makes — ${hook.where}`).toBe(true);
    expect(hook.usesOf("MAIL_CHANGED_EVENT").map((u) => u.where), "the run does not advance on a mail change of its own").toEqual([]);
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
    expect(add.calls("runConsentScope"), `the first consent is widened for the whole run — ${add.where}`).toBe(true);
    // Whatever the widened scope is called — a binding of the call, or a state
    // its setter is handed the call — it is what the consent is asked with.
    const widened = new Set(add.bindings("runConsentScope"));
    for (const d of add.declarations()) {
      const decl = d.at.node;
      if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState")) continue;
      const [v, s] = decl.name.elements;
      if (!v || !s || !ts.isBindingElement(v) || !ts.isBindingElement(s) || !ts.isIdentifier(v.name) || !ts.isIdentifier(s.name)) continue;
      const setter = s.name.text;
      if (add.callsOf(setter).some((c) => c.inside().calls("runConsentScope"))) widened.add(v.name.text);
    }
    const scopes = add.propertiesOf("scope");
    expect(
      scopes.some((p) => {
        const value = g3Facts(p.rel, p.file, p.value);
        return value.calls("runConsentScope") || [...widened].some((w) => value.uses(w));
      }),
      `the widened scope reaches the consent — ${scopes.map((p) => p.where).join(", ") || add.where}`,
    ).toBe(true);

    const oauth = M("services/oauthService.ts");
    // The scope a run asked for (a member of the request's extras, whatever the parameter is called).
    expect(oauth.property("scope", /^\w+\.scope$/), `the consent page carries the run's scope — ${oauth.where}`).toBe(true);
    // Microsoft issues for the scope asked at the EXCHANGE, not the one on the
    // consent page — redeeming with the default would silently narrow again.
    expect(oauth.property("scope", /^\w+\.extras\.scope$/), `the exchange redeems the same scope — ${oauth.where}`).toBe(true);

    const transfer = M("services/accountVaultTransfer.ts");
    expect(transfer.calls("bindRunTokenToAccount"), `the prepared destination binds its token before activation — ${transfer.where}`).toBe(true);

    const pim = M("screens/PimAccountsScreen.tsx");
    // A step of the screen (whatever it is called) that checks the run's account
    // token covers the calendar, takes it, and adds the account with it.
    expect(
      pim.functionsWhere((f) => f.calls("accountTokenCovers") && f.calls("getAccountToken") && f.calls("addPimAccount")).length,
      `a covered calendar connects without a second consent — ${pim.where}`,
    ).toBeGreaterThan(0);
    expect(pim.property("refreshToken", ""), `the shared calendar credential carries no token of its own — ${pim.where}`).toBe(true);
  });

  it("shows the run's progress on every surface it opens", () => {
    for (const file of ["AddVaultScreen.tsx", "screens/PimAccountsScreen.tsx", "screens/MailAccountsScreen.tsx"]) {
      const screen = M(file);
      // The setup's frame (plan "Verbinden-Assistent", 2026-10-28): the steps and the step's question, and a way to skip it.
      expect(screen.renders("ConnectRunFrame", { service: /^(files|calendar|mail)$/ }), `a step of the run says where the run stands — ${screen.where}`).toBe(true);
      expect(screen.renders("ConnectRunFooter", { service: /^(files|calendar|mail)$/ }), `a step of the run can be skipped — ${screen.where}`).toBe(true);
    }
  });

  it("starts a persisted run rather than opening one service and forgetting the rest", () => {
    // The family and the picked services both go into the queue: the family
    // the step is then opened with, and the services the run was asked for
    // (what the function that starts it is handed).
    const connect = M("screens/CloudConnectScreen.tsx");
    const starts = connect.callsOf("startConnectQueue");
    expect(starts.length, `the connect screen starts a persisted run — ${connect.where}`).toBeGreaterThan(0);
    const right = starts.filter((c) => {
      const fn = enclosing(c.node, (n) => ts.isFunctionLike(n));
      if (!fn || !c.args[0] || !c.args[1]) return false;
      const own = g3Facts(c.rel, c.file, fn);
      const family = g3Facts(c.rel, c.file, c.args[0]).text;
      const opensWithIt = own.callsOf("onOpenStep").some((o) => !!o.args[1] && g3Facts(o.rel, o.file, o.args[1]).text === family);
      const services = g3Bare(c.args[1]);
      const handedIn = ts.isIdentifier(services) && (fn as ts.SignatureDeclaration).parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === services.text);
      return opensWithIt && handedIn;
    });
    expect(right.length, `the queue gets the family the step opens with and the services the run was asked for — ${starts.map((c) => c.where).join(", ")}`).toBeGreaterThan(0);
    // The queue's first step decides which screen opens first.
    const { facts, params, where } = handler();
    expect(facts.calls("screenForService", params[0]), `the queue's first step decides which screen opens first — ${where}`).toBe(true);
  });

  it("hands it to all three destination forms", () => {
    const pushed = routes();
    for (const [route, screen] of [
      ["sync", "AddVaultScreen"],
      ["pimaccounts", "PimAccountsScreen"],
      ["mailaccounts", "MailAccountsScreen"],
    ] as const) {
      const entries = pushed.propertiesOf(route);
      expect(entries.length, `${route}: the router has the destination — ${pushed.where}`).toBeGreaterThan(0);
      expect(
        entries.some((p) => g3Facts(p.rel, p.file, p.value).renders(screen, { family: /\.family$/ })),
        `${screen} gets the family to bind the right provider — ${entries.map((p) => p.where).join(", ")}`,
      ).toBe(true);
    }
  });

  it("stops the destinations from choosing a provider once one was picked", () => {
    // Since the settings plan of 2026-10-29 (E7) every way in - "Connect with
    // cloud", "Add account…", "Add mailbox" - is the connect assistant, which
    // asks for the provider once. The destinations are steps of its run and
    // have no provider chooser left that could ask a second time.
    const add = M("AddVaultScreen.tsx");
    expect(add.calls("filesTargetForFamily"), `the files step takes the provider from the family — ${add.where}`).toBe(true);
    expect([...add.usesOf("PROVIDER_OPTIONS"), ...add.callsOf("mSelect")].map((x) => x.where), "the files step offers no provider choice").toEqual([]);

    const pim = M("screens/PimAccountsScreen.tsx");
    expect(pim.elementsOf("Segmented").map((e) => e.where), "the calendar form offers no provider switch").toEqual([]);

    const mail = M("screens/MailAccountsScreen.tsx");
    expect(mail.stringsWhere("mail.backend").map((s) => s.where), "the mail form offers no backend switch").toEqual([]);
  });
});

/**
 * C15 (S14). A text file on the phone gets the same plain profile as on the
 * desktop — and the phone has one thing the desktop does not: the docked
 * markdown toolbar above the keyboard. Bold, heading, wiki link and the slash
 * menu on a `.py` write markdown into a file that is not markdown, and the
 * toolbar is the most reachable control on the screen.
 *
 * The guard follows the CHAIN from the shared rule to the tag: whatever
 * condition the `<DockedToolbar` is drawn under has to exclude the text case —
 * the negated flag itself, or a binding derived from it, under `&&`, `?:`, an
 * `if` or an early return. It used to demand `!flag &&` in the 40 characters
 * before the tag — the mechanism rather than the intent — and broke on
 * 2026-08-24 the moment one flag started driving both the bar and the space it
 * needs, though a text file still got no toolbar. Twice before in this project
 * a ratchet written that way pinned a defect in place (the `.eml` guard, the
 * `c.pop()` guard). Since R18 the chain is followed through the syntax tree,
 * so the bindings may be named and laid out any way.
 */
describe("plain text files do not get the note toolbar", () => {
  const host = () => M("EditorHost.tsx");
  /** Whether a node is the shared rule's text case, or a local of the host that holds it. */
  const isTextCase = (n: ts.Node): boolean => {
    const b = g3Bare(n);
    if (g3TextCase(b, b.getSourceFile())) return true;
    if (!ts.isIdentifier(b)) return false;
    const init = g3Declared(b.getSourceFile(), b.text);
    return !!init && !!g3TextCase(init, b.getSourceFile());
  };
  /** The conditions the docked toolbar is drawn under that exclude the text case. */
  const excluding = () => {
    const h = host();
    const bars = h.elementsOf("DockedToolbar");
    expect(bars.length, `EditorHost draws the docked toolbar — ${h.where}`).toBeGreaterThan(0);
    return bars.map((bar) => ({ bar, conditions: h.conditionsOf(bar).filter((c) => g3Excludes(h, bar.file, c.test.roots[0].node, c.holds, isTextCase)) }));
  };

  it("branches the docked toolbar on the shared open rule", () => {
    const h = host();
    expect(
      h.declarations().some((d) => g3TextCase(d.init.roots[0].node, d.at.file)),
      `EditorHost asks the shared open rule for the text case — ${h.where}`,
    ).toBe(true);
    // An indirection is fine as long as it carries the rule: the condition the
    // tag is drawn under has to exclude the text case.
    expect(
      excluding()
        .filter((x) => x.conditions.length === 0)
        .map((x) => x.bar.where),
      "the docked toolbar is drawn only where the shared rule says the file is not a text file",
    ).toEqual([]);
  });

  it("lets the same flag decide the bar AND the space it needs", () => {
    // The editor ends above the fixed bar through `.m-editor.is-docked`. When
    // that class and the bar are decided separately they drift, and the reserve
    // survives in read mode as a dead strip under the note — half of what the
    // maintainer saw cut off at the bottom on 2026-08-24.
    const gates = excluding().flatMap((x) => x.conditions);
    expect(gates.length, `the docked toolbar's condition excludes a text file — ${host().where}`).toBeGreaterThan(0);
    const editors = host().elementsWith({ className: (v) => /m-editor/.test(v) && /is-docked/.test(v) });
    expect(editors.length, `the editor container builds its class from a flag — ${host().where}`).toBeGreaterThan(0);
    for (const e of editors) {
      const value = g3Facts(e.rel, e.file, e.attr("className")!.initializer!);
      expect(
        value.conditionals().some((c) => gates.some((g) => c.test.text === g.test.text && (g.holds ? c.then : c.else)?.mentions("is-docked"))),
        `the docked reserve hangs off the condition that draws the bar — ${e.where}`,
      ).toBe(true);
    }
  });

  it("hands the file name to the session so the grammar can be resolved", () => {
    const h = host();
    const named = h.propertiesOf("plainTextFile");
    expect(
      named.some((p) => {
        const v = g3Bare(p.value);
        if (!ts.isConditionalExpression(v)) return false;
        const rule = g3TextCase(v.condition, p.file);
        return !!rule && !!rule.arguments[0] && g3Facts(p.rel, p.file, v.whenTrue).text === g3Facts(p.rel, p.file, rule.arguments[0]).text && g3Is(v.whenFalse, p.file, undefined);
      }),
      `the session gets the file's path when the shared rule calls it a text file, nothing otherwise — ${named.map((p) => p.where).join(", ") || h.where}`,
    ).toBe(true);
  });

  /**
   * The ⋮ menu is the sharper end of the same rule. "Change icon" and "change
   * colour" WRITE `plainva` frontmatter into the file — on a `.csv` the OKF
   * header would land in the first data row, which is damage and not a
   * preference. "Markdown source" would be a control that does nothing. All
   * three are gated; the file actions (rename, move, share, delete…) stay.
   */
  it("keeps the frontmatter-writing menu entries away from a text file", () => {
    const screen = M("screens/NoteScreen.tsx");
    const gates = screen.conditionals().filter((c) => {
      const node = c.at.node;
      if (!ts.isConditionalExpression(node) || !g3TextCase(node.condition, c.at.file)) return false;
      const empty = g3Bare(node.whenTrue);
      return ts.isArrayLiteralExpression(empty) && empty.elements.length === 0;
    });
    expect(gates.length, `the ⋮ menu gates the note-only entries on the shared rule — ${screen.where}`).toBeGreaterThan(0);
    for (const key of ["docHeader.changeIcon", "docHeader.changeColor", "editor.sourceMode"]) {
      expect(gates.some((g) => g.else!.mentions(key)), `${key} writes frontmatter and sits inside the gate — ${gates.map((g) => g.at.where).join(", ")}`).toBe(true);
    }
    // …and the file actions must not have been swept in with them.
    for (const key of ["common.rename", "common.delete", "mobile.share"]) {
      expect(gates.filter((g) => g.else!.mentions(key)).map((g) => g.at.where), `${key} is a file action and belongs outside the gate`).toEqual([]);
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
  const service = () => M("services/pim/taskToProvider.ts");
  // The tasks tab and its row hook (promotion lives there since E1, 2026-10-24).
  const tasks = () => code(["apps/mobile/src/screens/TasksScreen.tsx", "apps/mobile/src/components/useTaskRowActions.tsx"]);
  const mail = () => M("screens/MailMessageScreen.tsx");
  const note = () => M("screens/NoteScreen.tsx");
  const sheet = () => M("screens/base/BaseConfigSheet.tsx");
  /** Reads of a `.taskList` member — not the two forms that WRITE it (an assignment, a `delete`). */
  const taskListReads = (facts: Facts) =>
    facts.usesOf("taskList").filter(({ node }) => {
      const access = node.parent;
      if (!((ts.isPropertyAccessExpression(access) && access.name === node) || (ts.isElementAccessExpression(access) && access.argumentExpression === node))) return false;
      const up = access.parent;
      if (ts.isBinaryExpression(up) && up.left === access && up.operatorToken.kind === ts.SyntaxKind.EqualsToken) return false;
      if (ts.isDeleteExpression(up)) return false;
      return true;
    });

  it("uses the shared rule rather than deciding on its own", () => {
    // The phone hands over runtime access; the decisions live in @plainva/ui,
    // or the two shells would be free to drift on the same database.
    expect(service().uses("sendTaskToProviderList"), `the phone hands tasks to the shared rule — ${service().where}`).toBe(true);
    expect(service().usesOf("resolveTaskListTarget").map((u) => u.where), "the phone does not resolve the target itself").toEqual([]);
    // Writing the key is the config sheet's job — that is where the choice is
    // made. READING it to decide anything is not: that is the shared rule's,
    // and a second reader is how the two shells start to disagree. Any
    // reading of the member counts, whatever the object is called.
    for (const [name, facts] of [["TasksScreen", tasks()], ["MailMessageScreen", mail()], ["BaseConfigSheet", sheet()]] as const) {
      expect(taskListReads(facts).map((r) => r.where), `${name}: only the shared rule reads the stored task list`).toEqual([]);
    }
  });

  it("routes all three ways of creating a task through it", () => {
    // "+ New task", a promoted checkbox, a mail captured as a task.
    expect(tasks().callCount("sendTaskToProviderList"), `the tasks tab sends both its new and its promoted tasks — ${tasks().where}`).toBeGreaterThanOrEqual(2);
    expect(mail().calls("sendTaskToProviderList"), `a mail captured as a task is sent too — ${mail().where}`).toBe(true);
  });

  /** Whether a call was made with an object literal as its first argument (the creation form). */
  const withObject = (c: { args: readonly ts.Expression[] }) => !!c.args[0] && ts.isObjectLiteralExpression(g3Bare(c.args[0]));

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
      expect(notes.length, `${name}: the screen creates the task's note — ${facts.where}`).toBeGreaterThan(0);
      expect(sends.length, `${name}: the screen sends the task to the provider — ${facts.where}`).toBeGreaterThan(0);
      for (const send of sends) {
        const before = notes.some((n) => {
          if (n.rel !== send.rel || n.node.getStart(n.file) >= send.node.getStart(send.file)) return false;
          // The two share an enclosing function.
          for (let f: ts.Node | undefined = send.node.parent; f; f = f.parent) {
            if (ts.isFunctionLike(f) && n.node.pos >= f.pos && n.node.end <= f.end) return true;
          }
          return false;
        });
        expect(before, `${name}: the note is the deliverable and exists before the provider is asked — ${send.where}`).toBe(true);
      }
    }
  });

  it("leaves no way of creating a task that skips the provider", () => {
    // The drift guard: a fourth call site added without this route would
    // create tasks that never reach the list, and it would look fine.
    const creators = walk(join(SRC, "screens"))
      .map((f) => relative(SRC, f).replace(/\\/g, "/"))
      .filter((rel) => {
        const facts = M(rel);
        return facts.callsOf("createTaskInDatabase").some(withObject) || facts.callsOf("promoteTask").some(withObject);
      });
    expect(creators.length, "the screens create tasks somewhere — apps/mobile/src/screens").toBeGreaterThan(0);
    for (const rel of creators) {
      const facts = M(rel);
      expect(facts.calls("sendTaskToProviderList"), `a screen that creates tasks sends them to the provider list — ${facts.where}`).toBe(true);
    }
  });

  it("asks before sending, and only when there is something to ask about", () => {
    // Since the quick capture (plan Aufgaben-Oberfläche, B2) the question is a
    // chip in the capture sheet rather than a checkbox in a title prompt. The
    // rule is unchanged: it appears only when the database names a reachable
    // list, and it starts ON — choosing a list already is the decision; the
    // chip exists so a single task can stay in the vault.
    const capture = M("components/TaskCaptureSheet.tsx");
    expect(tasks().calls("providerListLabel"), `the tasks tab names the provider list it would send to — ${tasks().where}`).toBe(true);
    // The chip stands behind the sheet's `providerList` prop.
    expect(
      capture.conditionals().some((c) => c.test.text === "providerList" && c.then.elementsOf(/./).length > 0),
      `the chip is drawn only when the database names a list — ${capture.where}`,
    ).toBe(true);
    // A state that starts ON…
    const onStates = capture.declarations().flatMap((d) => {
      const decl = d.at.node;
      if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState", "true")) return [];
      const v = decl.name.elements[0];
      return v && ts.isBindingElement(v) && ts.isIdentifier(v.name) ? [v.name.text] : [];
    });
    expect(onStates.length, `the chip's state starts on — ${capture.where}`).toBeGreaterThan(0);
    // …is what the sheet submits, and only where a list exists: `providerList
    // !== null && <state>`, in either order.
    const listExists = (n: ts.Node): boolean => {
      const b = g3Bare(n);
      return (
        ts.isBinaryExpression(b) &&
        [ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(b.operatorToken.kind) &&
        ((ts.isIdentifier(g3Bare(b.left)) && (g3Bare(b.left) as ts.Identifier).text === "providerList" && g3Is(b.right, b.getSourceFile(), null)) ||
          (ts.isIdentifier(g3Bare(b.right)) && (g3Bare(b.right) as ts.Identifier).text === "providerList" && g3Is(b.left, b.getSourceFile(), null)))
      );
    };
    const isOnState = (n: ts.Node) => ts.isIdentifier(g3Bare(n)) && onStates.includes((g3Bare(n) as ts.Identifier).text);
    const submits = capture.callsOf("onSubmit");
    expect(
      submits.some((c) => {
        const a = c.args[1] ? g3Bare(c.args[1]) : undefined;
        return !!a && ts.isBinaryExpression(a) && a.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && ((listExists(a.left) && isOnState(a.right)) || (listExists(a.right) && isOnState(a.left)));
      }),
      `the sheet submits the chip's state, and only where a list exists — ${submits.map((c) => c.where).join(", ") || capture.where}`,
    ).toBe(true);
    // Sent, but never awaited before the task shows (issue 119): the note is
    // the task, the provider's answer only adds the link. The capture path
    // sends behind the sheet's answer and does not wait for it.
    const screen = M("screens/TasksScreen.tsx");
    const sends = screen.callsOf("sendTaskToProviderList");
    expect(sends.length, `the tasks tab sends a captured task — ${screen.where}`).toBeGreaterThan(0);
    expect(sends.filter((c) => ts.isAwaitExpression(c.node.parent)).map((c) => c.where), "the capture path does not wait for the provider").toEqual([]);
    expect(
      screen.conditionals().some((c) => c.then.callsOf("sendTaskToProviderList").some((s) => ts.isVoidExpression(s.node.parent) || ts.isPropertyAccessExpression(s.node.parent))),
      `the tasks tab sends behind the sheet's answer, without waiting — ${sends.map((c) => c.where).join(", ")}`,
    ).toBe(true);
  });

  it("lets the phone SET the list, not only read it", () => {
    // Without this row the choice would be desktop-only, and a phone-created
    // database could never send anything anywhere: a row whose tap runs the
    // shared list picker.
    const s = sheet();
    const pickers = s.declarations().filter((d) => d.init.calls("taskListPickerOptions")).map((d) => d.name);
    expect(pickers.length, `the config sheet offers the task lists to pick from — ${s.where}`).toBeGreaterThan(0);
    expect(s.elementsWith({ onClick: (v) => pickers.includes(v) }).length, `a row of the config sheet opens the list picker — ${s.where}`).toBeGreaterThan(0);
    expect(s.calls("resolveTaskListName"), `the config sheet names the chosen list by the shared rule — ${s.where}`).toBe(true);
    // Same gate as the desktop: a task list belongs to a TASK database.
    expect(s.calls("resolveTaskCompletionModel"), `a task list is offered only for a task database — ${s.where}`).toBe(true);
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
    expect(repair.calls("accountRepairBindingKey", "files"), `the repair counts the files binding — ${repair.where}`).toBe(true);
    expect(repair.uses("resolveMobileFileAccess"), `the repair asks the shared rule, not a second copy — ${repair.where}`).toBe(true);
  });

  it("does not call a legacy cleanup done when the shared document was never read", () => {
    // "Nothing to remove" and "nothing could be looked at" are different
    // answers; conflating them cleared a warning that had proven nothing.
    const sync = read("src/services/mobileSettingsSync.ts");
    const unread = sync.stringsWhere("legacyEntriesCleanupUnread");
    expect(
      unread.some((u) =>
        sync
          .conditionsOf(u)
          .some((c) => !c.holds && c.test.usesOf("documentRead").length > 0),
      ),
      `the cleanup is reported as unread when the shared document was not read — ${unread.map((u) => u.where).join(", ") || sync.where}`,
    ).toBe(true);
    expect(sync.calls("clearLegacyClient"), `and only then drops the finding — ${sync.where}`).toBe(true);
  });

  it("clears the mailbox token when one sign-in takes over the account", () => {
    // Otherwise the mail token is exactly the second copy that keeps
    // refreshing on the side — the arrangement stage B exists to end.
    const login = read("src/services/accountSignIn.ts");
    expect(login.callsOf("forgetGraphMailRuntime").some((c) => c.args.length === 2), `the sign-in forgets the mailbox's own runtime — ${login.where}`).toBe(true);
    const swaps = login.callsOf("replaceProtectedSlot");
    expect(
      swaps.some((c) => {
        if (!c.argsMatch("accountCredentialStore") || !c.args[1] || !c.args[2] || !c.args[3]) return false;
        const keys = g3Facts(c.rel, c.file, c.args[1]);
        const next = g3Bare(c.args[3]);
        // The new value is the one it replaces, without its token.
        const base = ts.isObjectLiteralExpression(next) ? next.properties.filter(ts.isSpreadAssignment).map((s) => g3Facts(c.rel, c.file, s.expression).text) : [];
        return (
          keys.calls("mailSecretKey") &&
          keys.calls("legacyMailSecretKey") &&
          g3Facts(c.rel, c.file, c.args[3]).property("refreshToken", "") &&
          base.some((b) => g3Facts(c.rel, c.file, c.args[2]).text.split(/[^\w$.]+/).includes(b))
        );
      }),
      `the sign-in replaces both mailbox keys' slot with the old value minus its token — ${swaps.map((c) => c.where).join(", ") || login.where}`,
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
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && (ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left))) {
          const member = ts.isPropertyAccessExpression(n.left) ? n.left.name.text : g3Value(n.left.argumentExpression, root.file);
          if (member === "onMassDeletionPending") {
            const worker = g3Facts(root.rel, root.file, n.left.expression).text;
            const asks = g3Facts(root.rel, root.file, n.right).callsOf("askMassDeletion");
            if (asks.some((c) => !!c.args[0] && g3Facts(root.rel, root.file, c.args[0]).text === worker)) handed.push(worker);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(root.node);
    }
    expect(new Set(handed).size, `both workers hand a pending mass deletion to the one question about themselves — ${sync.where}`).toBeGreaterThanOrEqual(2);
    const shared = U("lib/massDeletionQuestion.ts");
    expect(shared.mentions("massDeleteRestored"), `the question says when the restore worked — ${shared.where}`).toBe(true);
    expect(shared.mentions("massDeleteRestoreFailed"), `the question says when the restore failed — ${shared.where}`).toBe(true);
  });

  it("tells a configured-but-unreachable file provider apart from no sync", () => {
    // The decision moved into one pure rule (review of plan "Verbinden", finding 3), which the start asks.
    const sync = read("src/services/syncService.ts");
    expect(sync.calls("mobileSyncStart"), `the sync start asks the one rule — ${sync.where}`).toBe(true);
    const access = read("src/services/fileSyncAccess.ts");
    expect(access.uses("filesNoAccess") || access.mentions("filesNoAccess"), `the rule knows an unreachable provider — ${access.where}`).toBe(true);
    const cards = read("src/services/cloudAccountCards.ts");
    expect(cards.uses("resolveMobileFileAccess"), `the account card stops claiming a connection it cannot reach — ${cards.where}`).toBe(true);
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
  const SYNC = "apps/mobile/src/services/syncService.ts";
  const JAVA = "apps/mobile/android/app/src/main/java/com/plainva/app/WebDavHttpPlugin.java";
  const SWIFT = "apps/mobile/ios/App/App/WebDavHttpPlugin.swift";
  const appMs = (() => {
    const value = M("services/syncService.ts").constant("MOBILE_REQUEST_TIMEOUT_MS");
    expect(value, `the app bounds a request — MOBILE_REQUEST_TIMEOUT_MS in ${SYNC}`).toBeDefined();
    // A literal, or a product of literals (`2 * 60_000`).
    const n = typeof value === "number" ? value : String(value).split("*").reduce((acc, part) => acc * Number(part.trim().replace(/_/g, "")), 1);
    expect(Number.isFinite(n), `MOBILE_REQUEST_TIMEOUT_MS is a number, not ${String(value)} — ${SYNC}`).toBe(true);
    return n;
  })();
  const java = () => readFileSync(join(SRC, "..", "android", "app", "src", "main", "java", "com", "plainva", "app", "WebDavHttpPlugin.java"), "utf8");
  const swift = () => readFileSync(join(SRC, "..", "ios", "App", "App", "WebDavHttpPlugin.swift"), "utf8");
  /** A pattern's first match in a native file, with `file:line`. */
  const find = (text: string, rel: string, pattern: RegExp) => {
    const m = pattern.exec(text);
    return m ? { value: Number(m[1]), where: `${rel}:${text.slice(0, m.index).split("\n").length}` } : null;
  };
  const androidRead = () => find(java(), JAVA, /\.readTimeout\(\s*(\d+)\s*,\s*TimeUnit\.SECONDS\s*\)/);
  const iosRequest = () => find(swift(), SWIFT, /timeoutIntervalForRequest\s*=\s*(\d+)/);

  it("has an app-side bound at all", () => {
    expect(appMs, `the app's request bound is positive — ${SYNC}`).toBeGreaterThan(0);
  });

  it("gives Android at least as long as the app waits", () => {
    const m = androidRead();
    expect(m, `Android bounds a read — readTimeout in ${JAVA}`).not.toBeNull();
    expect(m!.value * 1000, `Android would abort while the app is still waiting; the user then sees the transport's words, not ours — ${m!.where}`).toBeGreaterThanOrEqual(appMs);
  });

  it("gives iOS at least as long as the app waits", () => {
    const m = iosRequest();
    expect(m, `iOS bounds a request — timeoutIntervalForRequest in ${SWIFT}`).not.toBeNull();
    expect(m!.value * 1000, `iOS would abort while the app is still waiting; the user then sees the transport's words, not ours — ${m!.where}`).toBeGreaterThanOrEqual(appMs);
  });

  it("bounds abandoned native calls beyond their per-read timeout on both platforms", () => {
    const android = find(java(), JAVA, /\.callTimeout\(\s*(\d+)\s*,\s*TimeUnit\.MINUTES\s*\)/);
    const ios = find(swift(), SWIFT, /timeoutIntervalForResource\s*=\s*(\d+)/);
    expect(android, `OkHttp defaults to an unbounded call without an explicit total timeout — callTimeout in ${JAVA}`).not.toBeNull();
    expect(ios, `the native operation must finish even after JavaScript discards its result — timeoutIntervalForResource in ${SWIFT}`).not.toBeNull();
    expect(android!.value * 60_000, `Android's total bound outlasts the app's — ${android!.where}`).toBeGreaterThan(appMs);
    expect(ios!.value * 1000, `iOS's total bound outlasts the app's — ${ios!.where}`).toBeGreaterThan(appMs);
    expect(android!.value * 60, `both platforms bound a whole call alike — ${android!.where}, ${ios!.where}`).toBe(ios!.value);
  });

  it("keeps both shells on the same number", () => {
    // The plan named only iOS. Android carried the identical 60 s, and fixing
    // one shell alone is exactly the asymmetry the parity rule exists to stop.
    const a = androidRead();
    const i = iosRequest();
    expect(a && i, `both platforms bound a read — ${JAVA}, ${SWIFT}`).toBeTruthy();
    expect(a!.value, `both shells wait the same time between two bytes — ${a!.where}, ${i!.where}`).toBe(i!.value);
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
  const REL = "apps/mobile/src/screens/NoteScreen.tsx";
  const screen = () => M("screens/NoteScreen.tsx");
  /** The chrome, the page it stands in, and the page's children around it. */
  const layout = () => {
    const chromes = screen().elementsWith({ className: /\bm-note-chrome\b/ });
    expect(chromes.map((c) => c.where), `the note screen has one chrome — ${screen().where}`).toHaveLength(1);
    const chrome = chromes[0];
    const page = chrome.node.parent;
    expect(ts.isJsxElement(page), `the chrome stands in the page — ${chrome.where}`).toBe(true);
    const children = (page as ts.JsxElement).children.filter((c) => !(ts.isJsxText(c) && !c.text.trim()));
    const at = children.indexOf(chrome.node as ts.JsxChild);
    return { chrome, children, at, file: chrome.file };
  };
  const one = (node: ts.Node) => g3Facts(REL, layout().file, node);
  /** The guards of the `x && …` children that draw something: the guard of `a && b && <X/>` is everything left of the element. */
  const guards = (nodes: readonly ts.Node[]) =>
    nodes
      .filter((c): c is ts.JsxExpression => ts.isJsxExpression(c) && !!c.expression && ts.isBinaryExpression(c.expression) && c.expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      .map((c) => {
        let e: ts.Expression = c.expression!;
        while (ts.isBinaryExpression(e) && ts.isBinaryExpression(e.left) && e.left.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && !ts.isJsxElement(e.right) && !ts.isParenthesizedExpression(e.right)) e = e.left;
        const guard = (e as ts.BinaryExpression).left;
        return { facts: one(guard), where: g3At(REL, layout().file, c) };
      });
  /** The hints the reader overlay steps aside for: the names its condition (the third argument of the chrome hook) requires to be false. */
  const overlayNames = () => {
    const overlay = screen().callsOf("useReaderChrome")[0];
    expect(overlay, `the note screen runs the reader chrome hook — ${screen().where}`).toBeDefined();
    expect(overlay.args[2], `the reader chrome hook gets the overlay's condition — ${overlay.where}`).toBeDefined();
    return { names: g3Negated(overlay.args[2], overlay.file), where: overlay.where };
  };

  it("the chrome closes directly before the editor", () => {
    const { chrome, children, at } = layout();
    expect(at, `the chrome is a child of the page — ${chrome.where}`).toBeGreaterThan(-1);
    const next = children[at + 1];
    expect(next, `something follows the chrome — ${chrome.where}`).toBeDefined();
    expect(one(next).renders("EditorHost"), `the chrome is followed by the editor and nothing else — ${g3At(REL, layout().file, next)}`).toBe(true);
  });

  it("every hint above the text is inside it", () => {
    const { chrome, children, at } = layout();
    const inside = chrome.inside();
    expect(inside.renders("CommentOperationStatus"), `the comment status renders inside .m-note-chrome — ${chrome.where}`).toBe(true);
    // The hints the reader overlay steps aside for are named in the condition
    // handed to the chrome hook; each one that is drawn on the page is drawn
    // inside the chrome.
    const { names, where } = overlayNames();
    expect(names.size, `the overlay steps aside for named hints — ${where}`).toBeGreaterThan(0);
    const isHint = (g: { facts: Facts }) => [...names].some((n) => g.facts.uses(n));
    const inChrome = guards(ts.isJsxElement(chrome.node) ? chrome.node.children : []).filter(isHint);
    expect(guards(children.slice(0, at)).filter(isHint).map((g) => g.where), "a hint above the text renders inside .m-note-chrome, not before it").toEqual([]);
    expect(inChrome.length, `the hints stand inside the chrome — ${chrome.where}`).toBeGreaterThanOrEqual(4);
    // …and none of them a second time after it, outside the sheet that repeats the status on purpose.
    const chromeGuards = new Set(inChrome.map((g) => g.facts.text));
    expect(guards(children.slice(at + 1)).filter((g) => chromeGuards.has(g.facts.text)).map((g) => g.where), "a hint of the chrome is not drawn a second time after it").toEqual([]);
  });

  it("the chrome has a ground of its own, so a rounded hint does not let the note through", () => {
    expect(mobileCss().decl(".m-note-chrome", "background"), `the note chrome has the surface as its ground — ${mobileCss().where(".m-note-chrome", "background")}`).toBe("var(--surface)");
  });
});

describe("a name the phone invents follows the app's language (issue 105)", () => {
  // The desktop ASKS for a name; the phone invents one, and for a year it
  // invented "Notiz 1" in every language. A German file name in an English
  // vault is not a cosmetic slip: it is the file, forever, on disk.
  const services = () =>
    readdirSync(join(SRC, "services"))
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .map((f) => [f, M(`services/${f}`)] as const);

  it("the new note takes its name from the catalog", () => {
    const vault = M("services/vaultService.ts");
    expect(vault.translates("mobile.newNoteName"), `a new note is named from the catalog — ${vault.where}`).toBe(true);
  });

  it("no service builds a user-visible name out of a German word", () => {
    // Only names that BECOME something — a file, a title, a folder: a template
    // that starts with the word. A German `defaultValue:` is a fallback for a
    // missing key and stays legitimate.
    const offenders: string[] = [];
    for (const [, facts] of services()) {
      for (const at of facts.stringsWhere(/^(?:Notiz|Ordner|Neue[rs]?|Unbenannt|Aufgabe|Datenbank|Vorlage)[ _]$/)) {
        if (ts.isTemplateHead(at.node)) offenders.push(at.where);
      }
    }
    expect(offenders, "a name the phone invents comes from the catalog, never from a German word").toEqual([]);
  });
});

describe("the system's assistant reaches the app on the phone (AI harness P4.7)", () => {
  const service = () => M("services/intentService.ts");
  /** A function declared in the file by its (exported) name. */
  const fn = (facts: Facts, name: string): Facts | undefined => fnNamed(facts, name) ?? undefined;
  /**
   * Whether the facts load the module (a dynamic import of it, any loader
   * around it) and, in the same statement, call the export on what it brings.
   */
  const loadsAndCalls = (facts: Facts | undefined, module: string, exported: string) =>
    !!facts && g3DynamicImports(facts, module).some((i) => g3Facts(i.rel, i.file, g3Statement(i.node)).calls(exported));

  // @parity-mobile ai-system-intents
  it("is started with the app, caught up on every return and written as the app leaves", () => {
    // Started with the app, from a chunk of its own after the start (performance plan L5).
    // The import is bounded (`loadPart`, package B1b); what matters is that the service starts with the app.
    const main = M("main.tsx");
    expect(loadsAndCalls(main, "./services/intentService", "initIntentService"), `the app loads the intent service and starts it, in one statement — ${main.where}`).toBe(true);
    const lifecycle = M("services/appLifecycle.ts");
    // Redeem and write on return; write — not debounced — on the way out, because the list is read while the app is closed.
    const front = fn(lifecycle, "onAppForeground");
    const back = fn(lifecycle, "onAppBackground");
    expect(loadsAndCalls(front, "./intentService", "catchUpIntents"), `returning to the app catches up the intents — ${front?.where ?? lifecycle.where}`).toBe(true);
    expect(loadsAndCalls(back, "./intentService", "refreshIntentDirectory"), `leaving the app writes the directory — ${back?.where ?? lifecycle.where}`).toBe(true);
    // Catching up redeems the orders first and writes the directory after, waiting for each.
    const catchUp = fn(service(), "catchUpIntents");
    expect(catchUp, `the service catches up — ${service().where}`).toBeDefined();
    const redeem = catchUp!.callsOf("redeemIntentOrders").filter((c) => ts.isAwaitExpression(c.node.parent));
    const write = catchUp!.callsOf("refreshIntentDirectory").filter((c) => ts.isAwaitExpression(c.node.parent));
    expect(redeem.length > 0 && write.length > 0, `catching up awaits redeeming and writing — ${catchUp!.where}`).toBe(true);
    expect(startOf(redeem[0]), `the orders are redeemed before the directory is written — ${redeem[0].where}`).toBeLessThan(startOf(write[0]));
  });

  it("hears a saved note by the event the save raises", () => {
    // The listener names the event as a string, so that the service does not pull the vault in at startup.
    const vault = M("services/vaultService.ts");
    expect(vault.constant("NOTE_INDEXED_EVENT"), `the save raises m-note-indexed — ${vault.where}`).toBe("m-note-indexed");
    expect(service().saysExactly("m-note-indexed"), `the service hears m-note-indexed by name — ${service().where}`).toBe(true);
    // …and the folder rules by the event their screen raises after saving them.
    const policy = M("screens/AiPolicyScreen.tsx");
    expect(policy.callsOf("dispatchEvent").some((c) => c.inside().calls("CustomEvent", "m-ai-policy-changed")), `the folder rules raise m-ai-policy-changed — ${policy.where}`).toBe(true);
    expect(service().saysExactly("m-ai-policy-changed"), `the service hears m-ai-policy-changed by name — ${service().where}`).toBe(true);
  });

  it("asks the privacy gate with the assistant as a cloud that may use the internet", () => {
    const s = service();
    // One gate: the directory asks the core's rules, it does not read a rule itself…
    const gates = s.callsOf("gateDecision").filter((c) => {
      const policy = c.args[0] ? g3Bare(c.args[0]) : undefined;
      return !!policy && ts.isCallExpression(policy) && s.callsOf("effectivePolicy").some((e) => e.node === policy) && g3Facts(c.rel, c.file, policy).calls("notePolicyFrom");
    });
    expect(gates.length, `the directory asks the one gate with the core's effective policy — ${s.where}`).toBeGreaterThan(0);
    // …about a run that may use the web tools, whose recipient is a cloud
    // named "system-assistant", without a model.
    const asked = gates.filter((c) => {
      if (!c.args[1]) return false;
      const run = g3Members(c.args[1], c.file);
      const recipient = run.get("recipient");
      if (!recipient || !g3Is(run.get("webTools"), c.file, true)) return false;
      const r = g3Members(recipient, c.file);
      return g3Is(r.get("kind"), c.file, "cloud") && g3Is(r.get("provider"), c.file, "system-assistant") && g3Is(r.get("model"), c.file, "");
    });
    expect(asked.length, `the gate is asked for the system assistant as a cloud that may use the internet — ${gates.map((c) => c.where).join(", ")}`).toBeGreaterThan(0);
  });

  it("writes what was dictated through the paths the app's own surfaces use", () => {
    const s = service();
    // The journal's planned entry (idempotent), the task database's creator, the provider's list after the note.
    expect(s.callsOf("appendPlannedJournalEntry").some((c) => !!c.args[1] && ts.isObjectLiteralExpression(g3Bare(c.args[1]))), `a dictated entry goes through the journal's planned entry — ${s.where}`).toBe(true);
    const created = s.callsOf("createTaskInDatabase");
    const sent = s.callsOf("sendTaskToProviderList");
    expect(created.length, `a dictated task is created in its database — ${s.where}`).toBeGreaterThan(0);
    expect(sent.length, `a dictated task is sent to the provider list — ${s.where}`).toBeGreaterThan(0);
    const firstCreated = Math.min(...created.map(startOf));
    expect(sent.filter((c) => startOf(c) < firstCreated).map((c) => c.where), "the note is the deliverable and exists before the provider is asked").toEqual([]);
    // No write of its own into the vault: every change goes through one of the two.
    expect(s.callsOf("files.writeTextFile").map((c) => c.where), "the service writes nothing into the vault on its own").toEqual([]);
  });

  it("offers its one switch only where the platform has such an assistant", () => {
    const section = M("components/MobileSystemAssistantSection.tsx");
    const nulls = section.conditionals().filter((c) => {
      const node = c.at.node;
      return ts.isIfStatement(node) && ts.isReturnStatement(node.thenStatement) && g3Is(node.thenStatement.expression, c.at.file, null);
    });
    // Read with its direction: the `return null` runs where systemIntentsAvailable() does NOT hold.
    expect(
      nulls.some((c) => c.negated && c.test.calls("systemIntentsAvailable")),
      `the section draws nothing where the platform has no system assistant — ${section.where}`,
    ).toBe(true);
    const settings = M("screens/AiSettingsScreen.tsx");
    const drawn = settings.elementsOf("MobileSystemAssistantSection").filter((e) => e.has("session"));
    expect(
      drawn.some((e) =>
        settings
          .conditionsOf(e)
          .some((c) => c.holds && c.test.usesOf("enabled").length > 0),
      ),
      `the switch is offered only while the assistant is on — ${drawn.map((e) => e.where).join(", ") || settings.where}`,
    ).toBe(true);
    const bridge = M("platform/intentBridge.ts");
    expect(
      bridge.conditionals().some((c) => {
        const node = c.at.node;
        if (!ts.isConditionalExpression(node) || !g3Is(node.whenFalse, c.at.file, null)) return false;
        const t = g3Bare(node.condition);
        return (
          ts.isBinaryExpression(t) &&
          [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(t.operatorToken.kind) &&
          ((g3Facts(c.at.rel, c.at.file, t.left).calls("getPlatform") && g3Is(t.right, c.at.file, "ios")) || (g3Facts(c.at.rel, c.at.file, t.right).calls("getPlatform") && g3Is(t.left, c.at.file, "ios")))
        );
      }),
      `the native bridge exists on iOS only — ${bridge.where}`,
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

  it("push and pop animate on --dur-nav-open", () => {
    for (const kind of ["push-0", "push-1", "pop-0", "pop-1"]) {
      expect(mobileCss().decl(`.m-col.is-nav-${kind}`, "animation", null), `.m-col.is-nav-${kind} slides on the nav motion token — apps/mobile/src/mobile.css`).toBe(`m-nav-${kind} var(--dur-nav-open) var(--ease-spatial)`);
    }
  });

  it("\"Animations off\" and reduced motion collapse --dur-nav-open and --dur-3", () => {
    const TOKENS = "packages/ui/src/styles/tokens.css";
    expect(tokens().rulesFor(':root[data-motion="off"]').length, `"Animations off" has its block — ${TOKENS}`).toBeGreaterThan(0);
    expect(tokens().decl(':root[data-motion="off"]', "--dur-nav-open"), `"Animations off" collapses --dur-nav-open — ${TOKENS}`).toBe("0.01ms");
    expect(tokens().decl(':root[data-motion="off"]', "--dur-3"), `"Animations off" collapses --dur-3 — ${TOKENS}`).toBe("0.01ms");
    expect(tokens().rulesFor(':root:not([data-motion="on"])', /prefers-reduced-motion:\s*reduce/).length, `reduced motion has its block — ${TOKENS}`).toBeGreaterThan(0);
    expect(tokens().decl(':root:not([data-motion="on"])', "--dur-nav-open", /prefers-reduced-motion:\s*reduce/), `reduced motion collapses --dur-nav-open — ${TOKENS}`).toBe("0.01ms");
    expect(tokens().decl(':root:not([data-motion="on"])', "--dur-3", /prefers-reduced-motion:\s*reduce/), `reduced motion collapses --dur-3 — ${TOKENS}`).toBe("0.01ms");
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
  const CSS = "apps/mobile/src/mobile.css";
  /** Every declaration of the sheet, wherever it stands. */
  const decls = () => mobileCss().rules.flatMap((r) => r.decls.map(([p, v]) => ({ selectors: r.selectors, p, v, at: r.at, where: `${CSS}:${r.line}` })));

  it("reads the environment value exactly once, in the token", () => {
    const uses = decls().filter((d) => d.v.includes("env(safe-area-inset-top"));
    expect(uses.map((d) => `${d.p}: ${d.v}`), `the environment's top inset is read once, in the token — ${uses.map((d) => d.where).join(", ") || CSS}`).toEqual(["--m-safe-top: env(safe-area-inset-top, 0px)"]);
    // Not in a condition either (an `@supports`/`@media` that reads it).
    expect(
      mobileCss()
        .rules.filter((r) => r.at.some((a) => a.includes("safe-area-inset-top")))
        .map((r) => `${CSS}:${r.line}`),
      "no condition reads the environment's top inset",
    ).toEqual([]);
  });

  it("a note bar tucked away for writing keeps the inset as a spacer (TestFlight 2026-11-03)", () => {
    const rules = mobileCss().rulesFor(".m-note-chrome.is-tucked", null);
    expect(rules.length, `the tucked chrome has its rule — ${CSS}`).toBeGreaterThan(0);
    const at = rules.map((r) => `${CSS}:${r.line}`).join(", ");
    // The block itself never leaves the flow: only its content does.
    expect(mobileCss().decl(".m-note-chrome.is-tucked", "display", null), `the tucked chrome stays in the flow — ${at}`).not.toBe("none");
    expect(mobileCss().decl(".m-note-chrome.is-tucked", "padding-top", null), `the tucked chrome keeps the top inset as a spacer — ${at}`).toBe("var(--m-header-safe-top, var(--m-safe-top))");
    expect(mobileCss().decl(".m-note-chrome.is-tucked > *", "display", null), `the tucked chrome's content leaves the flow — ${CSS}`).toBe("none");
  });

  it("is what the app bar, the rail and the share notice keep clear of", () => {
    expect(decls().some((d) => d.p === "--m-header-safe-top" && d.v === "var(--m-safe-top)"), `the app bar's inset is the one token — ${CSS}`).toBe(true);
    for (const selector of [".m-share-notice", ".m-tabbar--rail"]) {
      const rules = mobileCss().rulesFor(selector, null);
      expect(
        rules.some((r) => r.decls.some(([, v]) => v.includes("var(--m-safe-top)"))),
        `${selector} keeps clear of the top strip through the one token — ${rules.map((r) => `${CSS}:${r.line}`).join(", ") || CSS}`,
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
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const text = readFileSync(full, "utf8");
          const at = text.indexOf("safe-area-inset-top");
          if (at >= 0) offenders.push(`${relative(join(SRC, "..", "..", ".."), full).replace(/\\/g, "/")}:${text.slice(0, at).split("\n").length}`);
        }
      }
    };
    walkAll(SRC);
    expect(offenders, "no screen reads the environment's top inset itself").toEqual([]);
  });

  it("the find panel takes the note out of the floating-bar mode", () => {
    const screen = M("screens/NoteScreen.tsx");
    const overlay = screen.callsOf("useReaderChrome")[0];
    expect(overlay?.args[2], `the reader chrome hook gets the overlay's condition — ${overlay?.where ?? screen.where}`).toBeDefined();
    const stepsAside = g3Negated(overlay.args[2], overlay.file);
    // The find panel and the notice that part of the note is read as text (L14: the floating controls covered it) each
    // report into a state of their own, and the floating-bar mode (the reader chrome's overlay) steps aside for both.
    for (const prop of ["onFindPanelChange", "onReadAsTextChange"]) {
      const reporters = screen.elementsWith({ [prop]: true });
      const setters = reporters.map((e) => g3Bare(e.attr(prop)!.initializer!)).filter(ts.isIdentifier).map((x) => x.text);
      expect(setters.length, `the editor reports ${prop} to a state — ${reporters.map((e) => e.where).join(", ") || screen.where}`).toBeGreaterThan(0);
      const states = screen.declarations().flatMap((d) => {
        const decl = d.at.node;
        if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name)) return [];
        const [v, s] = decl.name.elements;
        return v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) && setters.includes(s.name.text) ? [v.name.text] : [];
      });
      expect(states.length, `${prop} has a state of its own — ${screen.where}`).toBeGreaterThan(0);
      expect(states.some((st) => stepsAside.has(st)), `the floating bar steps aside for ${prop} — ${overlay.where}`).toBe(true);
    }
  });
});
