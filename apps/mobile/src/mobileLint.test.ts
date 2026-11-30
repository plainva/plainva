import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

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
      const src = stripComments(readFileSync(file, "utf8"));
      const rel = relative(SRC, file).replace(/\\/g, "/");
      // The component itself is the one place a <header> may be written.
      if (rel === "components/AppBar.tsx") continue;
      if (/<header\b/.test(src)) offenders.push(`${rel}: writes its own <header>`);
      if (/className="m-(header|topbar)/.test(src)) offenders.push(`${rel}: uses a retired header class`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("no three-dot menu opens the app settings", () => {
    // Redesign rule 4: "a ⋮ always means the same thing — actions on the object
    // that is open. App settings do not live behind it." Two surfaces broke it,
    // and both were tab roots, where the ⋮ is most visible.
    const offenders: string[] = [];
    for (const file of screens) {
      const src = stripComments(readFileSync(file, "utf8"));
      const rel = relative(SRC, file).replace(/\\/g, "/");
      for (const m of src.matchAll(/<IconButton[^>]*>[\s\S]{0,120}?<MoreVertical/g)) {
        const open = src.slice(m.index ?? 0, (m.index ?? 0) + 260);
        if (/kind: "settings"|onOpenSettings|t\("settings\.title"\)|sectionSettings/.test(open)) {
          offenders.push(`${rel}: a ⋮ carries the app settings`);
        }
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
      const src = stripComments(readFileSync(file, "utf8"));
      const rel = relative(SRC, file).replace(/\\/g, "/");
      if (rel === "lib/useLongPress.ts") continue;
      // Only timers a finger starts: a poll interval or a settle animation is
      // not a hold, and flagging those would make the rule noise.
      if (!/onPointerDown|pointerdown/.test(src)) continue;
      for (const m of src.matchAll(/setTimeout\([\s\S]{0,200}?,\s*(\d{3,4})\s*\)/g)) {
        const ms = Number(m[1]);
        if (ms >= 300 && ms <= 800) offenders.push(`${rel}: hold timer of ${ms}ms — use LONG_PRESS_MS`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the hold duration is the one the rules name", () => {
    const src = readFileSync(join(SRC, "lib/useLongPress.ts"), "utf8");
    expect(src).toMatch(/export const LONG_PRESS_MS = 500;/);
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
  const css = readFileSync(join(SRC, "mobile.css"), "utf8");

  /** Rule bodies, keyed by the selector they belong to. */
  function rules(source: string): { selector: string; body: string; line: number }[] {
    const out: { selector: string; body: string; line: number }[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    for (const m of source.matchAll(re)) {
      const selector = m[1].trim().split("\n").pop()!.trim();
      if (!selector.startsWith(".")) continue;
      out.push({ selector, body: m[2], line: source.slice(0, m.index).split("\n").length });
    }
    return out;
  }

  it("nothing re-applies the page edge as a margin", () => {
    const offenders: string[] = [];
    for (const { selector, body, line } of rules(stripComments(css))) {
      if (EDGE_EXEMPT[selector]) continue;
      for (const decl of body.split(";")) {
        if (!/^\s*margin(-left|-right|-inline[a-z-]*)?\s*:/.test(decl)) continue;
        if (!decl.includes("--m-edge")) continue;
        // A NEGATIVE one breaks OUT of the padding, which is the opposite move.
        if (/-\s*1\s*\*|calc\(\s*-/.test(decl)) continue;
        offenders.push(`mobile.css:${line} ${selector}: re-applies --m-edge as a margin`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("a card carries no horizontal margin at all", () => {
    // The daily-note card did not use the token — it used a raw 16px, which is
    // how it ended up 2px further out than everything else it sat beside.
    const offenders: string[] = [];
    for (const { selector, body, line } of rules(stripComments(css))) {
      if (!/^\.m-[a-z-]*card$/.test(selector)) continue;
      for (const decl of body.split(";")) {
        const m = /^\s*margin\s*:(.+)$/.exec(decl);
        if (!m) continue;
        const parts = m[1].trim().split(/\s+/);
        const horizontal = parts.length >= 2 ? [parts[1], parts[3] ?? parts[1]] : [parts[0], parts[0]];
        if (horizontal.some((v) => v !== "0" && v !== "0px" && v !== "auto")) {
          offenders.push(`mobile.css:${line} ${selector}: margin ${m[1].trim()} — the page already holds the edge`);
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
    for (const { selector, body, line } of rules(stripComments(css))) {
      if (selector !== ".m-sliderrow") continue;
      for (const decl of body.split(";")) {
        const m = /^\s*padding\s*:(.+)$/.exec(decl);
        if (!m) continue;
        const parts = m[1].trim().split(/\s+/);
        const horizontal = parts.length >= 2 ? parts[1] : parts[0];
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
    const all = rules(stripComments(css));
    const container = all.find((r) => r.selector === ".m-settings");
    expect(container, ".m-settings must exist — it is the settings rhythm").toBeTruthy();
    expect(container!.body, ".m-settings must be a flex column").toMatch(/flex-direction:\s*column/);
    expect(container!.body, ".m-settings must carry the gap itself").toMatch(/gap:\s*var\(--space-/);

    const children = all.find((r) => r.selector === ".m-settings > *");
    expect(children, ".m-settings > * must cancel child margins").toBeTruthy();
    expect(children!.body).toMatch(/margin-top:\s*0/);
    expect(children!.body).toMatch(/margin-bottom:\s*0/);
  });

  /**
   * A sheet is the other container that stacks arbitrary blocks, and it had no
   * rhythm at all: `.m-hint` carries only a BOTTOM margin, so an explanation
   * under an input sat flush against it — the hailing sheet, in the same
   * feedback round that found the page version (point 7).
   */
  it("the sheet carries a rhythm too, without squeezing what scrolls in it", () => {
    const all = rules(stripComments(css));
    const sheet = all.find((r) => r.selector === ".m-sheet");
    expect(sheet, ".m-sheet must exist").toBeTruthy();
    expect(sheet!.body, ".m-sheet must be a flex column").toMatch(/flex-direction:\s*column/);
    expect(sheet!.body, ".m-sheet must carry the gap itself").toMatch(/gap:\s*var\(--space-/);

    const children = all.find((r) => r.selector === ".m-sheet > *");
    expect(children, ".m-sheet > * must cancel child margins").toBeTruthy();
    expect(children!.body).toMatch(/margin-top:\s*0/);
    expect(children!.body).toMatch(/margin-bottom:\s*0/);
    // A scrolling flex column shrinks its children unless told not to; without
    // this a long sheet would be squeezed instead of scrolled.
    expect(children!.body, ".m-sheet children must keep their intrinsic height").toMatch(
      /flex-shrink:\s*0/,
    );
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
  function insideAMap(source: string, at: number): boolean {
    let depth = 0;
    for (let i = at - 1; i >= 0; i -= 1) {
      const ch = source[i];
      if (ch === ")") depth += 1;
      else if (ch === "(") {
        // An unmatched opening paren: we are an argument of THIS call.
        if (depth === 0) {
          if (/\.map\s*$/.test(source.slice(Math.max(0, i - 12), i))) return true;
          // Not a map — step outside it and keep looking further out.
        } else depth -= 1;
      }
    }
    return false;
  }

  it("no indented row stands alone on its surface", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = stripComments(readFileSync(file, "utf8"));
      const rel = relative(SRC, file).replace(/\\/g, "/");
      for (const m of src.matchAll(/indent=\{/g)) {
        if (!insideAMap(src, m.index!)) {
          const line = src.slice(0, m.index).split("\n").length;
          offenders.push(
            `${rel}:${line}: a lone indent — it has no sibling to be read against. ` +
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
    const src = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
    const back = src.slice(src.indexOf('addListener("backButton"'));
    const closeAt = back.indexOf("closeTopSheet()");
    const stepAt = back.indexOf("backStep(");
    expect(closeAt, "the back handler must consult the sheet stack").toBeGreaterThan(-1);
    expect(closeAt, "the sheet stack must be asked before a screen is popped").toBeLessThan(stepAt);
  });

  it("every dismissable sheet registers through the grip", () => {
    const src = stripComments(readFileSync(join(SRC, "components/SheetGrip.tsx"), "utf8"));
    expect(src).toMatch(/registerSheet\(/);
  });
});

/**
 * The adaptive shell (S13). A tablet used to render a blown-up phone; the
 * window class is the layer that ends that. These rules keep it a layer rather
 * than a set of ad-hoc media queries scattered through the stylesheet.
 */
describe("the shell adapts by window class", () => {
  it("no surface invents its own breakpoint", () => {
    const css = readFileSync(join(SRC, "mobile.css"), "utf8");
    const offenders: string[] = [];
    for (const m of css.matchAll(/@media[^{]*\((?:min|max)-width:\s*(\d+)px\)/g)) {
      const px = Number(m[1]);
      // Anything in the region the window classes govern belongs to them.
      if (px >= 400 && px <= 1200) offenders.push(`media query at ${px}px — use [data-window]`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the rail and the split are keyed on the published class", () => {
    const css = readFileSync(join(SRC, "mobile.css"), "utf8");
    expect(css).toMatch(/\[data-window="medium"\]/);
    expect(css).toMatch(/\[data-window="expanded"\]/);
    expect(css).toMatch(/\.m-tabbar--rail/);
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
  // Comment-free: a rule's selector starts after the previous block, and the
  // prose in between would otherwise be read as part of it.
  const css = stripComments(readFileSync(join(SRC, "mobile.css"), "utf8"));
  /** Rule blocks whose selector mentions the retreat state. */
  const awayRules = [...css.matchAll(/([^{}]*\.is-away[^{}]*)\{([^}]*)\}/g)].map((m) => ({
    selector: m[1].trim().replace(/\s+/g, " "),
    body: m[2],
  }));

  it("the phone bar is out of the flow", () => {
    const bar = /\.m-tabbar:not\(\.m-tabbar--rail\)\s*\{([^}]*)\}/.exec(css);
    expect(bar, "the phone bar rule not found").not.toBeNull();
    expect(bar![1], "the bar must float, or its height reaches the scroll container").toMatch(
      /position:\s*fixed/,
    );
  });

  it("every retreat effect stays inside that bar", () => {
    expect(awayRules.length, "no .is-away rules found — did the state get renamed?").toBeGreaterThan(0);
    const escapes = awayRules
      .filter((r) => !r.selector.split(",").every((s) => [".m-tabbar", ".m-note-chrome", ".m-note-pencil"].some((prefix) => s.trim().startsWith(prefix))))
      .map((r) => r.selector);
    expect(
      escapes,
      `these retreat rules reach outside the floating bar and can move the page:\n${escapes.join("\n")}`,
    ).toEqual([]);
  });

  it("the scrolling surface reserves a constant strip", () => {
    const page = /\.m-page\s*\{([^}]*)\}/.exec(css);
    expect(page, ".m-page rule not found").not.toBeNull();
    // The reservation is a token, not a value derived from the bar's current
    // height: a reservation that followed the shrinking would BE the shake.
    expect(page![1]).toMatch(/padding:[^;]*var\(--m-bar-space\)/);
    const touchesPage = awayRules.some((r) => r.selector.includes("m-page"));
    expect(touchesPage, "no retreat rule may resize the scrolling surface").toBe(false);
  });

  it("the dead zone is wider than the shift the retreat used to cause", () => {
    const src = readFileSync(join(SRC, "services/chromeScroll.ts"), "utf8");
    const m = /CHROME_SCROLL_DEAD_ZONE\s*=\s*(\d+)/.exec(src);
    expect(m, "dead zone constant not found").not.toBeNull();
    // ~21px was the measured collapse (6px padding + the label's 1.4em). The
    // structural fix already removes the loop; this is the second lock, so a
    // later change that puts a resizing element back into the flow cannot
    // restart the oscillation from a single correction.
    expect(Number(m![1])).toBeGreaterThanOrEqual(21);
  });

  it("the retreat animates monotonically", () => {
    // An overshoot carries a shrinking bar past its target and back, which
    // reads as a wobble rather than as momentum (§ 3.8).
    const bar = /\.m-tabbar\s*\{([^}]*)\}/.exec(css)![1];
    const label = /\.m-tab-label\s*\{([^}]*)\}/.exec(css)![1];
    // Both carry the retreat: the bar's padding and the label's height.
    for (const [name, body] of [["m-tabbar", bar], ["m-tab-label", label]] as const) {
      expect(body, `${name}: the retreat must not use the overshooting spring`).not.toMatch(
        /transition:[^;]*--ease-spatial/s,
      );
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
  const css = stripComments(readFileSync(join(SRC, "mobile.css"), "utf8"));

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
      const rule = new RegExp("\\" + selector + "\\s*\\{([^}]*)\\}").exec(css);
      expect(rule, `${selector} rule not found`).not.toBeNull();
      expect(rule![1], why).toMatch(/min-width:\s*0/);
    });
  }

  it("the shell refuses to scroll sideways at all", () => {
    const root = /#root\s*\{([^}]*)\}/.exec(css);
    expect(root, "#root rule not found").not.toBeNull();
    // `clip`, not `hidden`: hidden would still be a scroll container.
    expect(root![1]).toMatch(/overflow-x:\s*clip/);
  });
});

describe("the refresh indicator hangs below the bar", () => {
  const screens = [...walk(SRC)].filter((f) => /\.tsx$/.test(f));
  const callers = screens.filter(
    (f) => !/usePullToRefresh\.tsx$/.test(f) && readFileSync(f, "utf8").includes("usePullToRefresh("),
  );
  const rel = (f: string) => relative(SRC, f).replace(/\\/g, "/");

  it("every caller renders what the hook hands it", () => {
    expect(callers.length, "no caller found - did the hook get renamed?").toBeGreaterThan(5);
    const silent = callers.filter((f) => !readFileSync(f, "utf8").includes("{ptrIndicator}")).map(rel);
    expect(silent, `these wire the gesture but never draw it: ${silent.join(", ")}`).toEqual([]);
  });

  it("no page makes it its first child", () => {
    // The page opens, and the very next thing is the indicator - that and only
    // that is the shape which puts it above the bar. Anything in between (the
    // bar itself, or a body fragment that starts with it) is fine.
    const firstChild = /<div[^>]*className=\{?[`"][^`"]*m-page[^`"]*[`"][^>]*>\s*\{ptrIndicator\}/;
    const offenders = callers
      .filter((f) => firstChild.test(readFileSync(f, "utf8")))
      .map((f) => `${rel(f)}: the indicator precedes the app bar`);
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

/**
 * The context surface is ONE implementation (S14). It arrives over the work on
 * a phone and stands beside it on a wide window — the same six sections either
 * way. A second component for the docked case would drift within a release.
 */
describe("the context surface has one implementation", () => {
  it("docks rather than being rebuilt", () => {
    const src = stripComments(readFileSync(join(SRC, "components/NoteContextSheet.tsx"), "utf8"));
    expect(src).toMatch(/docked\s*=\s*false/);
    // Docked means: no backdrop, no grip, no dismiss.
    expect(src).toMatch(/docked \? "m-col m-col--context" : "m-sheet-backdrop"/);
    expect(src).toMatch(/\{!docked && <SheetGrip/);
  });

  it("the third column reuses that component", () => {
    const src = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
    // Props are alphabetical, so `docked` need not be the first one — what
    // matters is that the third column IS this component and IS docked.
    expect(src).toMatch(/<NoteContextSheet\b[^>]*\bdocked\b/s);
    expect(src).toMatch(/m-worksplit/);
  });

  it("docking takes a wide window AND a decision", () => {
    // Two conditions, because either alone produced a defect: the class alone
    // gave an 840 px tablet three squeezed columns, and a preference alone
    // would put a column into a phone (finding 2026-08-21).
    const src = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
    expect(src, "the width side of the gate is gone").toMatch(/getCanDock/);
    expect(src, "the remembered choice is gone").toMatch(/contextPanelDocked/);
    expect(src, "docking must need both").toMatch(/const docked = canDock && dockPref/);
    // ONE button: it docks where a column fits and opens the sheet where it
    // does not - never a second control that exists on one size only.
    expect(src).toMatch(/if \(canDock\)[^;]*contextPanelDocked[\s\S]{0,120}else setInfo/);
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
    const src = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
    expect(src, "the rail must be handed the switch only when a column exists")
      .toMatch(/onToggleNav=\{\s*splitPossible[\s\S]{0,160}: undefined/);
  });

  it("the switch is in the rail, and only there", () => {
    const nav = stripComments(readFileSync(join(SRC, "components/NavBar.tsx"), "utf8"));
    expect(nav).toMatch(/data-testid="rail-nav-toggle"/);
    // A tool, not a destination: no `m-tab`, so no label to clip at 76px.
    expect(nav).toMatch(/className="m-railtool"/);
    // Its accessible name is the desktop's own wording — one phrase per act.
    expect(nav).toMatch(/titlebar\.toggleLeftSidebar/);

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
      if (/navSidebarCollapsed/.test(readFileSync(file, "utf8"))) offenders.push(file);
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
  const src = () => stripComments(readFileSync(join(SRC, "screens/base/BaseScreen.tsx"), "utf8"));

  it("marks the rows of every row-shaped view", () => {
    const marks = src().match(/data-row-path=/g) ?? [];
    // table, list, cards, board card, timeline (dated + undated), the calendar
    // day sheet — the board also reads the marker for its drag.
    expect(marks.length).toBeGreaterThanOrEqual(7);
  });

  it("finds the target through the marker, not through a per-view handler", () => {
    expect(src()).toMatch(/closest<HTMLElement>\("\[data-row-path\]"\)/);
    expect(src()).toMatch(/setRowMenu\(/);
  });

  /**
   * Plan Mehrfachauswahl (2026-08-19). On a phone the tap is taken twice over:
   * it opens the note in the title column and the cell editor everywhere else.
   * So a selection has to TAKE the tap while it exists — otherwise picking a
   * second row opens a note and drops the person out of what they were
   * building. Read from source, because these handlers live in a screen that
   * pulls in Capacitor, the dialog host and the sync service.
   */
  it("a tap belongs to the selection while one exists", () => {
    const t = src();
    // The rule itself: one helper, not a condition copied into every view.
    expect(t).toMatch(/const openOrSelect = \(p: string\) => \{\s*if \(rowSel\.active\) rowSel\.toggle\(p\);\s*else onOpenNote\(p\);/);
    // Every row-shaped view routes through it rather than calling onOpenNote.
    expect((t.match(/openOrSelect\(rowPath\(r\)\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
    // A cell tap must not open the editor mid-selection either.
    expect(t).toMatch(/rowSel\.active \? rowSel\.toggle\(rowPath\(r\)\) : openCellEditor\(r, c\)/);
  });

  it("select-several is a NAMED entry in the sheet, not just a gesture", () => {
    const t = src();
    // The rule from 2026-08-13: a gesture nobody can see is not a feature. And
    // it is FIRST, because it changes what the list does, not what the row does.
    const actions = t.slice(t.indexOf("<RowActionSheet"));
    const selectAt = actions.indexOf('t("mobile.selectMany")');
    const openAt = actions.indexOf('t("database.entryOpen")');
    expect(selectAt).toBeGreaterThan(-1);
    expect(selectAt).toBeLessThan(openAt);
  });

  it("the board keeps its own hold — the selection does not steal the drag", () => {
    const t = src();
    // The board and the pinboard arm a DRAG on hold; the delegated listener is
    // scoped to the row container so the two gestures never compete (S20).
    expect(t).toMatch(/const rowsRef = useRef<HTMLDivElement>\(null\)/);
    expect(t).toMatch(/el\.addEventListener\("pointerdown", onDown\)/);
    // The board's own hold still ends in the same sheet, not in a selection.
    expect(t).toMatch(/setRowMenu\(\{ path: drag\.path, title: drag\.title \}\)/);
  });

  it("the peek reads the position from the loaded rows", () => {
    // A second query would be a second truth: the sheet must show the position
    // in the view the user is looking at.
    expect(src()).toMatch(/buildEntryPeek\(rows, orderedColumns, peekPath\)/);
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
    const src = stripComments(readFileSync(join(SRC, "services/baseOps.ts"), "utf8"));
    expect(src).toMatch(/applyRelationWrite\(/);
    // The two config mutations belong to that orchestration, not to us.
    expect(src).not.toMatch(/addReverseColumnToConfig|removeReverseColumnFromConfig/);
  });

  it("derives the reverse intent rather than deciding it locally", () => {
    const src = stripComments(readFileSync(join(SRC, "screens/base/PropertyEditSheet.tsx"), "utf8"));
    expect(src).toMatch(/reverseIntentFor\(/);
    expect(src).toMatch(/reverseColumnState\(/);
  });
});

/**
 * The view types are the shared catalog (S22). The phone carried its own list
 * of seven, which is exactly how `graph` ended up being a type it could RENDER
 * but never CHOOSE — the renderer knew it, the picker did not. A hand-kept
 * second list drifts the moment a type is added.
 */
describe("a database offers the view types it can render", () => {
  const src = () => stripComments(readFileSync(join(SRC, "screens/base/BaseConfigSheet.tsx"), "utf8"));

  it("takes the types and their labels from the catalog", () => {
    // Through the shared filter of the .base switch (Sammelplan § 3.169 Nr. 3).
    expect(src()).toMatch(/offeredViewTypes\(/);
    expect(src()).toMatch(/baseViewTypeMeta\(type\)\.labelKey/);
  });

  it("nests through the shared tree rather than its own", () => {
    // The cycle guard and the "parent outside the result set" rule are the kind
    // of detail two implementations get subtly different.
    expect(stripComments(readFileSync(join(SRC, "screens/base/BaseScreen.tsx"), "utf8"))).toMatch(/buildSubItemsTree\(/);
    expect(src()).toMatch(/enableSubItemsConfig\(/);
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
    const src = stripComments(readFileSync(join(SRC, "services/baseOps.ts"), "utf8"));
    expect(src).toMatch(/detectEmbedScopeRelations\(/);
    expect(src).toMatch(/computeContextScope\(/);
    expect(src).toMatch(/getContextFilters\(/);
  });

  it("offers the note-side answer where the sidebar is", () => {
    // "Which database does this note belong to?" is a context section, not a
    // new surface — the sheet IS the desktop's right sidebar.
    const sheet = stripComments(readFileSync(join(SRC, "components/NoteContextSheet.tsx"), "utf8"));
    expect(sheet).toMatch(/value: "databases"/);
    const section = stripComments(readFileSync(join(SRC, "components/NoteDatabasesSection.tsx"), "utf8"));
    expect(section).toMatch(/buildNoteDatabaseContext\(/);
    // Same deps as the cascade deletion: both must agree on "belongs to".
    expect(section).toMatch(/buildMobilePlanDeps\(/);
  });
});

/**
 * What opening an appointment means lives in one place since N1.3, so the
 * guarantees below read it there rather than in the calendar screen.
 */
const editor = () => stripComments(readFileSync(join(SRC, "components/useEventEditor.tsx"), "utf8"));

/**
 * Writing a calendar event goes through the shared rules (S24). The provider
 * calls are the easy part; the three rules around them are not — a move is a
 * create plus a delete, a remote that moved first means re-pull rather than an
 * error, and a written event has to show before the next pull. Guessing at
 * those a second time produces duplicates and lost edits on a real calendar.
 */
describe("the calendar can be written into", () => {
  const src = () => stripComments(readFileSync(join(SRC, "services/pim/pimService.ts"), "utf8"));

  it("uses the shared write rules", () => {
    expect(src()).toMatch(/createCalendarEvent\(/);
    // Updating and deleting go through the shared blocker rule since K3 (plan
    // Befunde 2026-10-06), which calls `updateCalendarEvent` and
    // `deleteCalendarEvent` itself and passes the change on to the blockers —
    // one layer further up, the same rules underneath.
    expect(src()).toMatch(/updateEventWithBlockers\(/);
    expect(src()).toMatch(/deleteEventWithBlockers\(/);
    expect(src()).not.toMatch(/updateCalendarEvent\(|deleteCalendarEvent\(/);
  });

  it("does not call the provider targets directly for events", () => {
    // A direct target.createEvent here would bypass every rule above.
    expect(src()).not.toMatch(/target\.(createEvent|updateEvent|deleteEvent)\(/);
  });

  it("offers creating from the grid and from the bar", () => {
    // The agenda has no grid to tap; without the action it stayed read-only.
    const screen = stripComments(readFileSync(join(SRC, "screens/PimCalendarScreen.tsx"), "utf8"));
    expect(screen).toMatch(/openCreate\(/);
    // The form itself moved into the shared editor with N1.3, so that both the
    // calendar and Today open an appointment through the same one.
    expect(editor()).toMatch(/<EventEditSheet/);
  });
});

/**
 * The event form is the shared one (S25). Its touched guards are the reason an
 * edit of the time does not reset who answered an invitation, and does not
 * overwrite a recurrence Plainva could only read half of. A phone form written
 * from scratch would clear somebody's RSVPs eventually.
 */
describe("editing an event keeps what it did not touch", () => {
  const sheet = () => stripComments(readFileSync(join(SRC, "components/EventEditSheet.tsx"), "utf8"));

  it("builds on the shared form values", () => {
    expect(sheet()).toMatch(/eventFormFromEvent\(/);
    expect(sheet()).toMatch(/eventFormToDraft\(/);
    expect(sheet()).toMatch(/emptyEventForm\(/);
  });

  it("marks the repeat rule and the attendees as touched when they are used", () => {
    expect(sheet()).toMatch(/repeatTouched: true/);
    expect(sheet()).toMatch(/attendeesTouched: true/);
  });

  it("asks which occurrences before touching a series", () => {
    expect(editor()).toMatch(/seriesMaster/);
    expect(editor()).toMatch(/pimSeriesMaster\(/);
    expect(editor()).toMatch(/pim\.seriesThis/);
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
    const screen = stripComments(readFileSync(join(SRC, "screens/PimCalendarScreen.tsx"), "utf8"));
    expect(screen).toMatch(/const weekStart = useWeekStartDay\(\)/);
    expect(stripComments(readFileSync(join(SRC, "screens/base/BaseScreen.tsx"), "utf8"))).toMatch(/const weekStart = useWeekStartDay\(\)/);
    // The template engine had the same gap: `{{weekday:…}}` fell back to Monday.
    // The phone's pipeline is the shared one, which reads the setting for every
    // template — asked or not (Sammelplan § 3.97).
    const tpl = stripComments(readFileSync(join(SRC, "services/templateInteractive.ts"), "utf8"));
    expect(tpl).toMatch(/runTemplateInteractive\(/);
    const shared = stripComments(readFileSync(join(SRC, "../../../packages/ui/src/lib/templateContext.ts"), "utf8"));
    expect(shared).toMatch(/weekStart = weekStartDayOf\(await getWeekStartSetting\(\)\)/);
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
    const screen = stripComments(readFileSync(join(SRC, "screens/PimCalendarScreen.tsx"), "utf8"));
    const grid = screen.slice(screen.indexOf('data-testid="pim-timegrid"'));
    expect(grid, "a day column with no date on it").toMatch(/weekday: "short", day: "numeric"/);
    expect(screen, "no place for an all-day event").toMatch(/e\.allDay/);
    expect(grid).toMatch(/data-testid="pim-allday-strip"/);
    // Pinned with the header and held to the desktop's five rows (wish
    // 2026-10-19): the shared plan, not a second rule.
    expect(screen).toMatch(/planAllDayRows\(/);
    expect(grid).toMatch(/data-testid="pim-timegrid-head"/);
  });

  it("offers the week and the month the desktop has", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/PimCalendarScreen.tsx"), "utf8"));
    expect(screen).toMatch(/buildWeekCells\(/);
    expect(screen).toMatch(/buildMonthCells\(/);
    // A month steps by months; stepping by 30 days skips February.
    expect(screen).toMatch(/d\.getMonth\(\) \+ dir/);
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
    const svc = stripComments(readFileSync(join(SRC, "services/pim/pimService.ts"), "utf8"));
    expect(svc).toMatch(/resolveOrCreateMeetingNote\(/);
    // Not a hand-rolled name/anchor next to it.
    expect(svc).not.toMatch(/plainva:\s*\{\s*pim/);
  });

  it("offers the meeting note from the event menu", () => {
    expect(editor()).toMatch(/pim\.meetingNote/);
    expect(editor()).toMatch(/openMeetingNoteFor\(/);
  });

  it("starts a new event in the configured calendar, not simply the first one", () => {
    expect(editor()).toMatch(/resolveDefaultCalendarKey\(/);
    // The old "whatever is first" pre-selection must be gone.
    expect(editor()).not.toMatch(/calendarKey: calendars\[0\]/);
  });
});

/**
 * Answering a thread and passing a message on (S28). All three rules were
 * already shared and already tested — the phone simply never called them, so a
 * thread answered from the phone dropped everyone but the sender, a message
 * could not be passed on at all, and a message that needed a file with it
 * could not be written here. The gap was the surface, never the capability.
 */
describe("mail can answer everyone, pass on, and carry a file", () => {
  it("uses the shared recipient and quoting rules", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
    expect(screen).toMatch(/replyAllRecipients\(/);
    expect(screen).toMatch(/buildForwardBody\(/);
    // One draft builder for reply and reply-all: the quoting must not diverge.
    expect(screen).toMatch(/const replyDraft = /);
  });

  it("actually sends the attachments instead of an empty array", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));
    // What goes out is ONE list: the files of a forwarded original that have
    // arrived, then the files attached by hand — sending and filing a draft
    // both take it, so neither can leave one kind behind.
    expect(screen).toMatch(/const outgoing = \[\.\.\.carried\.attachments, \.\.\.attach\.filter\(/);
    expect(screen).toMatch(/sendMail\(.*\bbody,\s*outgoing\s*,/);
    expect(screen).toMatch(/appendDraft\(.*\bbody,\s*outgoing\s*,/);
    // The hard-coded empty array is what made the whole pipeline unreachable.
    expect(screen).not.toMatch(/sendMail\(.*\bbody,\s*\[\]\s*,/);
  });

  it("forwards the files of the original by reference, and loads them by the shared rule", () => {
    // A forward carried the text and none of the files (finding 2026-10-09).
    // The message screen names the message; the composer fetches. The bytes
    // must not ride in the draft — it is its own nav path.
    const message = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
    expect(message).toMatch(/forward: forwardSource\(accountId, mailbox, message\)/);
    const compose = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));
    expect(compose).toMatch(/useCarriedFiles\(\{/);
    expect(compose).toMatch(/source: draft\.forward,/);
    const codec = stripComments(readFileSync(join(SRC, "screens/mail/mailNavRefs.ts"), "utf8"));
    expect(codec).toMatch(/readForwardSource\(d\.forward\)/);
  });

  it("saves a received attachment by the rule the desktop reads too", () => {
    const message = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
    expect(message).toMatch(/saveMailAttachment\(vault\.files, getMobileSettings\(\)\.mailFolder, name, base64, mime\)/);
    // Not a second copy of where it goes and what it is called.
    expect(message).not.toMatch(/\/Attachments/);
    expect(message).not.toMatch(/safeFileStem\(/);
  });

  it("asks the shared guess for an attachment's type", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));
    expect(screen).toMatch(/guessAttachmentMime\(/);
    // Not a second extension table next to the shared one.
    expect(screen).not.toMatch(/application\/pdf/);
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
    const screen = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));
    expect(screen).toMatch(/appendDraft\(/);
    expect(screen).toMatch(/resolveDraftsMailbox\(/);
    // Never a literal folder name: Graph localizes its drafts folder.
    expect(screen).not.toMatch(/"Drafts"/);
  });

  it("asks the server for flagged, and only filters unread locally", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailListScreen.tsx"), "utf8"));
    expect(screen).toMatch(/listFlaggedEnvelopes\(/);
    expect(screen).toMatch(/unreadOnly/);
    // The flagged query names one mailbox — it has no cross-account answer.
    expect(screen).toMatch(/\{!unified && \(/);
  });

  it("lets the empty state tell 'nothing unread' from 'nothing here'", () => {
    const view = stripComments(readFileSync(join(SRC, "screens/mail/mailListView.ts"), "utf8"));
    expect(view).toMatch(/isEmptyByFilter/);
    const screen = stripComments(readFileSync(join(SRC, "screens/MailListScreen.tsx"), "utf8"));
    expect(screen).toMatch(/view\.isEmptyByFilter \? t\(attachmentsOnly \? "mail\.noAttachmentMatches" : "mail\.noUnread"\)/);
  });

  it("offers the sign-in where the missing password empties the list", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailListScreen.tsx"), "utf8"));
    // The card has existed since P7 and the calendar renders it; mail printed
    // the raw `missing mail credentials` instead, so the one surface that could
    // offer the fix did not. A component that exists but is never rendered is
    // precisely what a source guard catches — a test against mocks would have
    // asserted its own mocks.
    // Named AND wired: asserting the name alone passes while the branch that
    // renders it is switched off — the first version of this guard did exactly
    // that and had to be caught by its own red check.
    expect(screen).toMatch(/signInState !== "active" \? \(/);
    expect(screen).toMatch(/<DeviceSignInCard/);
    // The action has to reach the screen that holds the password field.
    expect(screen).toMatch(/onSignIn=\{onOpenAccounts\}/);
    // And the decision stays the shared rule rather than a match on the message:
    // wording changes, and an unreachable server must keep its own words.
    expect(screen).toMatch(/accountRowState\(/);
    expect(screen).not.toMatch(/"missing mail credentials"/);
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
  const screen = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));

  it("asks the shared decision, never the SMTP host itself", () => {
    expect(screen).toMatch(/const canSend = mailAccountCanSend\(/);
    // A second rule next to the shared one is how the desktop went wrong.
    expect(screen).not.toMatch(/smtpHost/);
    expect(screen).not.toMatch(/=== "microsoft"/);
  });

  it("closes both ways to send, and says what is missing", () => {
    // The bar's icon and the button under the body: one without the other
    // leaves a Send that can only fail. Both also wait while a file of a
    // forwarded original is on its way (`waiting`).
    expect(screen.match(/disabled=\{busy \|\| !canSend \|\| waiting\}/g)).toHaveLength(2);
    expect(screen).toMatch(/accountsLoaded && !canSend && <p className="m-hint"[^>]*>\{t\("mail\.noSmtpHint"\)\}/);
  });

  it("leaves saving a draft open — that needs no way to send", () => {
    // Open to a mailbox that cannot send; it waits for files on their way like
    // Send does, because a draft filed without them would have lost them.
    expect(screen).toMatch(/<Button variant="ghost" disabled=\{busy \|\| waiting\}[^>]*onClick=\{\(\) => void saveDraft\(\)\}>/);
  });
});

/**
 * Leaving the composer asks, and by the shared measure (finding 2026-10-09).
 * The desktop composer asks the same question since then. Arming the guard is
 * the composer's half; who asks it is pinned in the block below this one.
 */
describe("the composer asks before a changed draft is left", () => {
  const screen = stripComments(readFileSync(join(SRC, "screens/MailComposeScreen.tsx"), "utf8"));

  it("arms the leave guard, which every step that takes it off the screen asks", () => {
    expect(screen).toMatch(/useLeaveGuard\(\s*"mail-compose",/);
  });

  it("measures by the rule both shells share, not by an expression of its own", () => {
    // Two measures are how the shells came apart: the phone counted the
    // signature as typing while the desktop did not ask at all.
    expect(screen).toMatch(/useLeaveGuard\(\s*"mail-compose",\s*composeChanged\(/);
    expect(screen).not.toMatch(/!==\s*untouchedBody/);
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
  const app = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
  /** The JSX opening tag of a component the shell renders, props and all. */
  const tag = (name: string) => {
    const at = app.indexOf(`<${name}`);
    expect(at, `the shell renders <${name}>`).toBeGreaterThan(-1);
    // The tag ends at the first "/>" on a line of its own indentation or at the
    // end of a one-line tag; 1800 characters cover the longest of them.
    const rest = app.slice(at, at + 1800);
    const end = rest.search(/\n\s*\/>|\s\/>\s*\n/);
    return end < 0 ? rest : rest.slice(0, end);
  };
  /** The handler a prop is given, up to the next prop of the same tag. */
  const prop = (source: string, name: string) => {
    const at = source.indexOf(`${name}={`);
    expect(at, `${name} is wired`).toBeGreaterThan(-1);
    const next = source.slice(at + name.length + 2).search(/\s[a-zA-Z]+=\{/);
    return next < 0 ? source.slice(at) : source.slice(at, at + name.length + 2 + next);
  };

  it("the share inbox: choosing a vault, unlocking and the filed note", () => {
    // The inbox asks itself, and closes only once the step is taken: "cancel"
    // leaves the screen underneath and the sheet as they are.
    const inbox = stripComments(readFileSync(join(SRC, "components/ShareInbox.tsx"), "utf8"));
    expect(inbox).toMatch(/onClick=\{\(\) => leaveThen\(\(\) => \{ close\(\); onChooseVault\(\); \}\)\}/);
    expect(inbox).toMatch(/onClick=\{\(\) => leaveThen\(\(\) => \{ close\(\); onUnlock\(\); \}\)\}/);
    expect(inbox).toMatch(/leaveThen\(\(\) => onImported\(path\)\)/);
    // And no second way on beside the asking one.
    expect(inbox.match(/onChooseVault\(\);/g), "one call, the one above").toHaveLength(1);
    expect(inbox.match(/onUnlock\(\);/g), "one call, the one above").toHaveLength(1);
    expect(inbox.match(/onImported\(path\)/g), "one call, the one above").toHaveLength(1);
  });

  it("the rail's settings and the areas sheet", () => {
    expect(prop(tag("NavBar"), "onOpenSettings")).toMatch(/=>\s*leaveThen\(/);
    const sheet = tag("AreasSheet");
    expect(prop(sheet, "onArrange")).toMatch(/leaveThen\(/);
    expect(prop(sheet, "onPick")).toMatch(/leaveThen\(/);
  });

  it("what arrives from outside the app: a launcher shortcut, a reminder, a widget row", () => {
    const runner = tag("PendingIntentRunner");
    for (const name of ["onCapture", "onOpenCalendar", "onOpenNote", "onOpenToday"]) {
      expect(prop(runner, name), `${name} navigates over whatever is on top`).toMatch(/=>\s*leaveThen\(/);
    }
    // These two ask already, or open a sheet that covers nothing.
    expect(prop(runner, "onNewTask")).toMatch(/=>\s*void newInTab\("task", "tasks", setNav\)/);
    expect(prop(runner, "onJournal")).toMatch(/setJournalCapture\(/);
  });

  it("a new task or event from elsewhere: the request is parked only once the step is agreed to", () => {
    // "New task" and "New event" open their area and leave a request for the
    // screen that mounts there. Parked a line BEFORE the bar step asked, the
    // request outlived a "Cancel" and opened the capture sheet on the next
    // visit to the area (finding 2026-10-12). The shell parks nothing itself
    // any more: all four ways go through `newInTab`, which asks first.
    expect(app, "the shell parks a request itself").not.toMatch(/requestNew\(/);
    expect(app.match(/newInTab\(/g), "the intent, the two catalog entries and the journal sheet").toHaveLength(4);
    expect(app).toMatch(/event: \(\) => void newInTab\("event", "today", setNav\),/);
    expect(app).toMatch(/task: \(\) => void newInTab\("task", "tasks", setNav\),/);
    // The journal sheet keeps what was typed until the task capture has it:
    // it closes, and says so, only after the step was taken.
    const journal = prop(tag("JournalCaptureSheet"), "onSwitchToTask");
    expect(journal).toMatch(/newInTab\("task", "tasks", setNav, text\)\.then\(\(went\) => \{ if \(went\) \{ setJournalCapture\(null\);/);
    expect(journal.indexOf("newInTab(")).toBeLessThan(journal.indexOf("setJournalCapture(null)"));

    const tap = stripComments(readFileSync(join(SRC, "services/tabTap.ts"), "utf8"));
    const ask = tap.indexOf("askBeforeLeaving(");
    const agreed = tap.indexOf("agreed?.()");
    expect(ask, "the leave question is gone").toBeGreaterThan(-1);
    expect(agreed, "what the step brings along runs before the question").toBeGreaterThan(ask);
    expect(agreed).toBeLessThan(tap.indexOf("tapTab("));
    expect(tap).toMatch(/return tabTapped\(tab, setNav, \(\) => requestNew\(item, text\)\);/);
  });

  it("a notice's button, a remark's notification and a file revealed from a sheet", () => {
    const links = stripComments(readFileSync(join(SRC, "hooks/useDeepLinkNav.ts"), "utf8"));
    // Two events, and the way back of a message the mail server refused.
    expect(links.match(/=>\s*leaveThen\(\(\) => setNav\(/g), "all three notice routes").toHaveLength(3);
    expect(links).not.toMatch(/askBeforeLeaving/);
    expect(app).toMatch(/useCommentShell\(vault, useCallback\(\(entry\) => leaveThen\(/);
    expect(app).toMatch(/leaveThen\(\(\) => setNav\(st => pushEntry\(st, \{ kind: "folder"/);
  });

  it("the assistant's ways to another screen: a note, the search, the settings, the composer, its own screen", () => {
    // One element, its routes from one helper (components/MobileAiEntry.tsx, which loads with the start), and no second way beside it.
    expect(app).toMatch(/<MobileAiShell ai=\{ai\} \{\.\.\.aiShellRoutes\(\{ ai, vault, openNote, push, setNav, commands, aiInBar: slots\.includes\("ai"\) \}\)\} \/>/);
    expect(app.match(/<MobileAiShell\b/g)).toHaveLength(1);
    const shell = stripComments(readFileSync(join(SRC, "components/MobileAiEntry.tsx"), "utf8"));
    const routes = shell.slice(shell.indexOf("export function aiShellRoutes"), shell.indexOf("function useIntentNavigation"));
    expect(routes).toMatch(/openNote: \(path\) => leaveThen\(\(\) => openNote\(path\)\)/);
    expect(routes).toMatch(/openSearch: asked\(/);
    expect(routes).toMatch(/openSettings: asked\(/);
    expect(routes).toMatch(/openMailDraft: \(mail\) =>\s*leaveThen\(/);
    expect(routes).toMatch(/onOpenScreen: asked\(/);
    expect(routes).toMatch(/onOpenNote: \(target, kind\) => openAiNoteTarget\(vault, target, \(path\) => leaveThen\(\(\) => openNote\(path\)\), kind\)/);
    // The event editor's way is the bar's, which asks itself; the sheet closes once the step was agreed to.
    expect(routes).toMatch(/openEventEditor: \(\) => void tabTapped\("today", setNav, \(\) => ai\.closeSheet\(\)\)/);
    // What the behaviour is: components/aiShellRoutes.test.ts.
  });

  it("the navigator column of a wide window, which stands beside the work", () => {
    const layout = stripComments(readFileSync(join(SRC, "components/AdaptiveLayout.tsx"), "utf8"));
    expect(layout).toMatch(/TAB_ROUTES\.notes\(besideContext\(ctx\)\)/);
    // The surface on top keeps the plain context: its steps are its own.
    expect(layout).toMatch(/renderRoute\(top, activeTab, ctx\)/);
  });

  it("leaves a surface's own steps alone", () => {
    // `push`, `replace` and `done` are a surface moving on by its own decision
    // (a wizard to its next page, a composer that has sent). Asking there is
    // the fault `done` was made for.
    const nav = stripComments(readFileSync(join(SRC, "services/navActions.ts"), "utf8"));
    expect(nav).not.toMatch(/leaveThen/);
    expect(nav).toMatch(/push: \(entry\) => setNav\(\(s\) => pushEntry\(s, entry\)\)/);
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
  const read = (file: string) => stripComments(readFileSync(join(SRC, file), "utf8"));

  it("the flows that go back to their vault ask for it", () => {
    for (const file of ["services/oauthService.ts", "services/pim/pimOAuth.ts", "hooks/useConnectRun.ts"]) {
      const src = read(file);
      expect(src, `${file} switches the vault itself`).not.toMatch(/switchVault/);
      expect(src, `${file} asks for its vault`).toMatch(/await enterFlowVault\(/);
    }
  });

  it("a file connection ends in the vault it made the same way", () => {
    const sync = read("services/syncService.ts");
    expect(sync, "the connect service switches the vault itself").not.toMatch(/switchVault/);
    // An existing folder connected, and a new vault created in the cloud — whose
    // template settings are written into it before it is opened or offered, so
    // nothing of it waits in memory for the person.
    expect(sync).toMatch(/await adoptAndList\(id, adopt, \(\) => addVault\(\{ id, name: providerVaultName\(p\), provider: p\.provider \}\)\);\s*await enterMadeVault\(id\);/);
    expect(sync).toMatch(/await applyTemplateSettingsTo\(id, opts\.template\?\.settings\);\s*await enterMadeVault\(id\);/);
    expect(sync.match(/enterMadeVault\(/g)).toHaveLength(2);
  });

  it("every direct switch is the person's own step, or is made where it is decided", () => {
    const direct = walk(SRC)
      .filter((file) => /\bswitchVault\(/.test(stripComments(readFileSync(file, "utf8"))))
      .map((file) => relative(SRC, file).replace(/\\/g, "/"))
      .sort();
    expect(direct).toEqual([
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
    const callers = (fn: string) =>
      walk(SRC)
        .filter((file) => new RegExp(`\\b${fn}\\(`).test(stripComments(readFileSync(file, "utf8"))))
        .map((file) => relative(SRC, file).replace(/\\/g, "/"))
        .sort();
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
    const id = /export const CONNECT_FORM_GUARD = "([^"]+)";/.exec(read("services/flowVault.ts"))?.[1];
    expect(id, "flowVault.ts names no connect form").toBeTruthy();
    expect(read("AddVaultScreen.tsx")).toMatch(new RegExp(`useLeaveGuard\\(\\s*"${id}",`));
  });

  it("the files step marks the stretch in which it activates its vault, and does not switch under someone else's input", () => {
    // Between the committed result and the switch the run looks interrupted to
    // `useConnectRun`. Unmarked, that hook would offer a switch that is about
    // to happen — over the flow's own form. And the copy can outlive that
    // form: then the run is left as it is, and the hook's way back offers it.
    const transfer = read("services/accountVaultTransfer.ts");
    expect(transfer).toMatch(/await whileEntering\(id, async \(\) => \{\s*await finishConnectVault\(context, id, accountId\);\s*if \(!foreignInputOnScreen\(CONNECT_FORM_GUARD\)\) await switchVault\(id\);\s*\}\);/);
    expect(transfer.match(/switchVault\(/g), "one switch, the guarded one").toHaveLength(1);
  });
});

/**
 * Capturing, one status line, and a delete you can take back (S30).
 */
describe("mail files, says and deletes carefully", () => {
  it("captures a task the same way every other task is created", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
    expect(screen).toMatch(/createTaskInDatabase\(/);
    // The raw copy through the one rule both shells call (open-items plan 3.77).
    expect(screen).toMatch(/addEmlToMailNote\(/);
    // The raw copy costs a second fetch of the whole message — only on demand.
    //
    // This used to read `mode === "eml" && res.created`, which pinned a DEFECT
    // rather than the intent (S20): capturing the same message a second time
    // skipped the .eml without a word, and the toast said only that the note
    // existed. The rule is that the fetch is gated on the MODE; whether the
    // note happens to be new decides nothing. The fetch is handed to the shared
    // rule as a function: it runs only where the note links no raw copy yet.
    expect(screen, "the raw fetch must stay inside the eml branch").toMatch(
      /mode === "eml"\s*\?\s*await addEmlToMailNote\(\{[^}]*fetchRaw: \(\) => fetchRawMessage\(/,
    );
  });

  it("says one thing at a time instead of stacking banners", () => {
    const list = stripComments(readFileSync(join(SRC, "screens/MailListScreen.tsx"), "utf8"));
    expect(list).toMatch(/mailStatus\(/);
    // The per-account banner loop is what filled the first screenful.
    expect(list).not.toMatch(/unifiedErrors\.map\(/);
  });

  it("offers undo for the reversible delete and a question for the other", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
    expect(screen).toMatch(/undoMoveToTrash\(/);
    // Deleting FROM Trash cannot be taken back, so it still asks.
    expect(screen).toMatch(/deleteForeverConfirm/);
    // Delete left the header: a destructive action beside the back arrow is a
    // mis-tap waiting to happen.
    expect(screen).toMatch(/data-testid="mail-message-menu"/);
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
    const note = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
    expect(note).toMatch(/buildMailtoUrl\(/);
    expect(note).toMatch(/onComposeMail\?\.\(/);
    // The note as a FILE on the draft, so the composer needs no second trip
    // through the picker.
    expect(note).toMatch(/mail\.sendNoteAsAttachment/);
    expect(note).toMatch(/attachments: \[a\]/);
  });
});

/**
 * The task filters (S31). `filterTasks` has taken folder, tag, dueOnly and
 * includeHidden since it was written; the phone passed two of the six. On a
 * phone they matter MORE than on a desktop, not less: the list is the same
 * length and the screen is a fifth of the size.
 */
describe("tasks can be narrowed the same way on both shells", () => {
  it("passes every filter the shared helper accepts", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/TasksScreen.tsx"), "utf8"));
    expect(screen).toMatch(/filterTasks\(visibleTasks, \{ status, text, folder, tag, dueOnly, includeHidden: true \}\)/);
    // The database section takes only what means anything there.
    expect(screen).toMatch(/filterTaskDbRows\(dbRows \?\? \[\], \{ status, text, dueOnly \}\)/);
  });

  it("writes the hidden marker through the one shared rule", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/TasksScreen.tsx"), "utf8"));
    expect(screen).toMatch(/setNoteTaskExclusion\(/);
    // Not a second hand-written frontmatter path: unhiding must DELETE the key.
    expect(screen).not.toMatch(/\["plainva", "tasks"\]/);
  });

  it("can hide and unhide a single note, not only the template folder", () => {
    // Otherwise "show hidden" is a dead end: you see them and cannot act.
    const screen = stripComments(readFileSync(join(SRC, "screens/TasksScreen.tsx"), "utf8"));
    expect(screen).toMatch(/data-testid="task-note-hide"/);
  });

  it("lets a promotion choose its database", () => {
    // Promotion is the task-row hook's since E1 (2026-10-24); the tab wires its chip to it.
    const screen = stripComments(readFileSync(join(SRC, "components/useTaskRowActions.tsx"), "utf8"));
    expect(stripComments(readFileSync(join(SRC, "screens/TasksScreen.tsx"), "utf8"))).toMatch(/promotePress\.start\(/);
    expect(screen).toMatch(/promoteInto\(/);
    expect(screen).toMatch(/listBases\(\)/);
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
  it("merges events and due tasks through the shared rule", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/TodayScreen.tsx"), "utf8"));
    expect(screen).toMatch(/buildDayAgenda\(/);
    // The SHOWN events: the cache with the writes that are on their way laid
    // over it, so an event made on Today is on Today at once (issue 119).
    expect(screen).toMatch(/listShownPimEvents\(/);
    // Not a second ordering: the sort lives in @plainva/ui, not here.
    expect(screen).not.toMatch(/\.sort\(/);
  });

  it("runs the strip in both directions, around the DIARY's today", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/TodayScreen.tsx"), "utf8"));
    // `journalToday()`, not `new Date()` (plan Journal-Erweiterungen, X1): this
    // screen carries the daily note and the journal section, and with a day
    // boundary set they are still yesterday's at 01:30.
    // A day picked past the strip in the jump sheet (issue 153) becomes its centre;
    // until then, and after "Today", the centre is the diary's today.
    expect(screen).toMatch(/buildDayStrip\(stripCenter \? dateOfKey\(stripCenter\) : journalToday\(\), \d+, \d+\)/);
    expect(screen).toMatch(/<DateJumpPicker/);
    // A day view whose future is one day long cannot answer "what does next
    // week look like" — the old strip ran -27..+1.
    const m = /buildDayStrip\(stripCenter \? dateOfKey\(stripCenter\) : journalToday\(\), \d+, (\d+)\)/.exec(screen);
    expect(Number(m?.[1] ?? 0)).toBeGreaterThan(1);
  });
});

describe("a tag can be corrected everywhere at once", () => {
  it("renames vault-wide through the shared rule", () => {
    const screen = stripComments(readFileSync(join(SRC, "TagsScreen.tsx"), "utf8"));
    expect(screen).toMatch(/renameTagAcrossVault\(/);
    expect(screen).toMatch(/normalizeRenameTarget\(/);
    // No hand-rolled loop over the notes: that is exactly what drifted.
    expect(screen).not.toMatch(/for \(const path of/);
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
    const screen = stripComments(readFileSync(join(SRC, "screens/FindReplaceScreen.tsx"), "utf8"));
    expect(screen).toMatch(/runVaultReplace\(/);
    // The two shapes a re-implementation would take.
    expect(screen).not.toMatch(/replaceAllInText\(/);
    expect(screen).not.toMatch(/for \(const .* of results/);
  });
});

/**
 * A Plainva-managed overview stays read-only until the reader opts out (P6).
 *
 * Without the gate the next auto-update run silently overwrites whatever was
 * typed into it — the exact failure the managed marker exists to prevent, and
 * one that leaves no trace because the file simply looks regenerated. The
 * assertion reads the source rather than rendering: proving it through the
 * screen would mean standing up CodeMirror, the share sheet and the workspace
 * policy for a single boolean.
 */
describe("a managed overview cannot be edited by accident", () => {
  it("gates the editor, the pencil and nothing else on the marker", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
    expect(screen).toMatch(/isPlainvaManagedIndex\(doc\)/);
    // The suggestion mode (V5) edits a copy, so it opens the editor without the
    // write right - but never on a managed overview: its menu entry is gated too.
    expect(screen).toMatch(/editable=\{\(editing && workspaceCanWrite && !managedIndex\) \|\| suggesting\}/);
    expect(screen).toContain('const canSuggest = canComment && commentCaps.includes("comment.suggest")');
    expect(screen).toMatch(/canSuggest && resolveOpenAction\(path\) !== "text" && !managedIndex && !suggesting/);
    expect(screen).toMatch(/!editing && workspaceCanWrite && !managedIndex &&/);
    // The way out exists and removes the marker rather than just unlocking.
    expect(screen).toMatch(/stripPlainvaIndexMarker\(doc\)/);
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
    const screen = stripComments(readFileSync(join(SRC, "lib/useFileRowSheet.tsx"), "utf8"));
    // The entry itself lives in the shared row list since the Design-Runde
    // (E2); the screen decides WHEN it exists and whether it refreshes.
    expect(screen).toMatch(/overview: index !== null && index !== "manual"/);
    expect(screen).toMatch(/overviewExists: index === "managed"/);
    const shared = stripComments(readFileSync(join(SRC, "../../../packages/ui/src/lib/rowActions.ts"), "utf8"));
    expect(shared).toMatch(/c\.overviewExists\s*\? t\("indexMd\.refreshOverview"/);
  });
});

/**
 * Holding means ONE thing on the phone (Design-Runde E1, 2026-09-04): show
 * what this row can do. The mail list was the last surface where a hold
 * selected instead; now its sheet names "select several" first, like the
 * database and the file list, and its actions come from the shared list.
 */
describe("a hold on a mail row opens its sheet, and the sheet names selecting", () => {
  const screen = () => stripComments(readFileSync(join(SRC, "screens/MailListScreen.tsx"), "utf8"));

  it("the hold opens the row sheet, not a selection", () => {
    expect(screen()).toMatch(/useLongPress<string>\(\(id\) => setRowSheet\(id\)\)/);
    expect(screen()).not.toMatch(/useLongPress<string>\(\(id\) => \{\s*if \(!unified\) setSelection/);
  });

  it("select-several is the sheet's first entry, before the row's own actions", () => {
    const t = screen();
    const sheetAt = t.indexOf("<RowActionSheet");
    expect(sheetAt).toBeGreaterThan(-1);
    const selectAt = t.indexOf('t("mobile.selectMany"');
    const actionsAt = t.indexOf("rowActionsFor(m).map(");
    expect(selectAt).toBeGreaterThan(-1);
    expect(selectAt).toBeLessThan(actionsAt);
  });

  it("sheet and swipe read the ONE list — the swipe is its marked subset", () => {
    const t = screen();
    expect(t).toMatch(/mailRowActions\(t, \{/);
    expect(t).toMatch(/rowActionsFor\(m\)\s*\.filter\(\(a\) => a\.swipe\)/);
    // No swipe row defines its own actions any more.
    expect(t).not.toMatch(/<SwipeRow\s+actions=\{\[/);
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
  it("names every structural change", () => {
    const svc = stripComments(readFileSync(join(SRC, "services/vaultService.ts"), "utf8"));
    for (const shape of [
      /notifyFileOps\(\[\{ type: "move", from: oldPath, to: newPath \}\]\)/, // rename
      /notifyFileOps\(\[\{ type: "delete", path \}\]\)/, // remove
      /notifyFileOps\(\[\{ type: "create", path, isFolder: true \}\]\)/, // createFolder
      /notifyFileOps\(\[\{ type: "move", from: oldPath, to: newPath, isFolder: true \}\]\)/, // renameFolder
      /notifyFileOps\(\[\{ type: "delete", path, isFolder: true \}\]\)/, // removeFolder
      /notifyFileOps\(\[\{ type: "move", from: path, to: newPath \}\]\)/, // moveNote
    ]) {
      expect(svc).toMatch(shape);
    }
    // Every creation path reports; the count guards against a new one slipping
    // in without a report (raise it deliberately, with the site next to it).
    // Six since the daily note is created in ONE place — the shared
    // `ensureDailyNote` of packages/ui (plan Journal, J2); the template branch
    // and the skeleton branch used to report separately. Five since the unused
    // `vaultOps.ensureNote` is gone (2026-10-21): it took the type of the note
    // from its caller, which no creation path may do any more. Six with
    // `createNoteWithContent`: an AI answer kept as a note (plan KI-Harness
    // P4-6) is a new note like any other.
    expect(svc.match(/reportCreated\(/g)?.length).toBe(6);
  });

  it("does not report from the indexer's callbacks", () => {
    // Tempting, because it catches every path — and wrong: the same callback
    // fires for every file of a cold full pass, so a fresh install would
    // rewrite every overview it has and queue a sync push for each one.
    const svc = stripComments(readFileSync(join(SRC, "services/vaultService.ts"), "utf8"));
    const onNew = svc.slice(svc.indexOf("onNewLocalFile:"), svc.indexOf("onLocalFileDeleted:"));
    expect(onNew).not.toMatch(/notifyFileOps|reportCreated/);
  });
});

describe("the vault map can be pinned, narrowed and read by age", () => {
  it("passes the three scene arguments instead of empty ones", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/pins,/);
    expect(screen).toMatch(/focus,/);
    expect(screen).toMatch(/overlay,/);
    expect(screen).not.toMatch(/pins: \{\}/);
    expect(screen).not.toMatch(/overlay: \{ mode: "normal" \}/);
  });

  it("remembers a dragged node through the shared store", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/onNodeDragEnd/);
    expect(screen).toMatch(/getGraphState\(/);
    // And flushes before leaving, or a pin set a moment earlier is lost.
    expect(screen).toMatch(/\.flush\(\)/);
  });

  it("pins the heatmap's idea of 'now' instead of reading it per render", () => {
    // Otherwise the tint drifts while the map is open.
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/now: heatmapNow/);
  });
});

/**
 * Acting ON the map, not just reading it (S34).
 *
 * Every hook used here already existed on the engine — node and edge context,
 * drop-on-node, lasso, toSVG. The phone registered none of them, so the map
 * was a picture: you could look at it and change nothing.
 */
describe("the vault map can be acted on", () => {
  it("registers the menu, connect and lasso hooks", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/onNodeContext\s*=/);
    expect(screen).toMatch(/onEdgeContext\s*=/);
    expect(screen).toMatch(/onNodeDropOnNode\s*=/);
    expect(screen).toMatch(/onLassoSelect\s*=/);
  });

  it("offers the shared relation options rather than its own", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/loadRelationCatalog\(/);
    expect(screen).toMatch(/findRelationOptions\(/);
    expect(screen).toMatch(/writeRelationLink\(/);
    // And warns before replacing a single-value relation, as the desktop does.
    expect(screen).toMatch(/connectLimitTitle/);
  });

  it("makes selection a mode, because a phone has no modifier key", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    // A constant true would turn the pan gesture into a lasso permanently.
    expect(screen).toMatch(/lassoOnEmptyDrag: \(\) =>/);
  });

  it("sends a bulk delete through the same cascade dialog as one note", () => {
    // Ten selected must not be easier to destroy than one.
    const screen = stripComments(readFileSync(join(SRC, "screens/GraphScreen.tsx"), "utf8"));
    expect(screen).toMatch(/confirmDeleteFile\(/);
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
  it("asks the shared service all three questions", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/CleanupScreen.tsx"), "utf8"));
    expect(screen).toMatch(/getOrphans\(/);
    expect(screen).toMatch(/getBrokenLinks\(/);
    expect(screen).toMatch(/findUnlinkedMentions\(/);
  });

  it("keeps the mention scan on demand and abortable", () => {
    // It reads every note in the vault; starting that because someone opened
    // a screen would be a poor trade on a phone.
    const screen = stripComments(readFileSync(join(SRC, "screens/CleanupScreen.tsx"), "utf8"));
    expect(screen).toMatch(/AbortController/);
    expect(screen).toMatch(/signal: controller\.signal/);
    expect(screen).toMatch(/onProgress:/);
  });

  it("deletes an orphan through the same cascade dialog as any other note", () => {
    // An orphan is not a lesser file because a graph called it unreachable.
    const screen = stripComments(readFileSync(join(SRC, "screens/CleanupScreen.tsx"), "utf8"));
    expect(screen).toMatch(/confirmDeleteFile\(/);
  });

  it("places a mention link at the passage and remembers a rejection", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/CleanupScreen.tsx"), "utf8"));
    expect(screen).toMatch(/applyMentionLink\(/);
    expect(screen).toMatch(/dismissSuggestion\(suggestionKey\(/);
    // A rejected mention must not return with the next scan.
    expect(screen).toMatch(/isDismissed\(suggestionKey\(/);
    // The write is debounced: leaving without a flush loses the rejection.
    expect(screen).toMatch(/\.flush\(\)/);
  });
});

describe("the context graph writes where the text is", () => {
  it("links the passage rather than appending to the end", () => {
    const cg = stripComments(readFileSync(join(SRC, "components/ContextGraph.tsx"), "utf8"));
    expect(cg).toMatch(/applyInlineLink\(/);
    // The append stays as the fallback for a suggestion with no passage.
    expect(cg).toMatch(/appendWikiLink\(/);
  });

  it("persists a dismissal instead of forgetting it on remount", () => {
    const cg = stripComments(readFileSync(join(SRC, "components/ContextGraph.tsx"), "utf8"));
    expect(cg).toMatch(/dismissSuggestion\(/);
    expect(cg).toMatch(/isDismissed\(/);
    expect(cg).toMatch(/\.flush\(\)/);
  });
});

describe("the .base graph is level with the vault map", () => {
  it("persists pins under the desktop's context key", () => {
    const g = stripComments(readFileSync(join(SRC, "screens/base/MobileBaseGraph.tsx"), "utf8"));
    expect(g).toMatch(/getGraphState\(/);
    expect(g).toMatch(/onNodeDragEnd/);
    expect(g).not.toMatch(/pins: \{\}/);
    const base = stripComments(readFileSync(join(SRC, "screens/base/BaseScreen.tsx"), "utf8"));
    expect(base).toMatch(/seed=\{`base:\$\{path\}#\$\{view\?\.name \?\? ""\}`\}/);
  });

  it("fits the viewport only on a context change", () => {
    // A pin write rebuilds the scene; re-fitting there moves the map out from
    // under the finger that just placed a node.
    const g = stripComments(readFileSync(join(SRC, "screens/base/MobileBaseGraph.tsx"), "utf8"));
    expect(g).toMatch(/fitKeyRef\.current !== seed/);
  });

  it("has the map's zoom controls and legend", () => {
    const g = stripComments(readFileSync(join(SRC, "screens/base/MobileBaseGraph.tsx"), "utf8"));
    expect(g).toMatch(/m-zoomers/);
    expect(g).toMatch(/m-glegend/);
    expect(g).toMatch(/graph\.zoomFit/);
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
  it("answers the state question in one card, and leads with the state", () => {
    const screen = stripComments(readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8"));
    expect(screen).toMatch(/m-statcard/);
    // Which cloud, last run, waiting operations and cadence in ONE line, not
    // four places — and the HEADLINE is the state (N4.3), not the provider,
    // which is the answer to the question this screen is opened with.
    expect(screen).toMatch(/const providerLine =/);
    expect(screen).toMatch(/mobile\.pendingCount/);
    const head = screen.slice(screen.indexOf('className="m-statcard-head"'), screen.indexOf("m-statcard-meta"));
    expect(head).toMatch(/statusLabel/);
    expect(head).not.toMatch(/PROVIDER_LABELS/);
    // The reading appeared twice: once inside the line, once as a loose hint.
    expect(screen.match(/mobile\.lastSync/g) ?? []).toHaveLength(1);
  });

  it("gives the chain and the report their own destinations", () => {
    const screen = stripComments(readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8"));
    const chain = readFileSync(join(SRC, "screens", "SyncChainScreen.tsx"), "utf8");
    const diagnostics = readFileSync(join(SRC, "screens", "SyncDiagnosticsScreen.tsx"), "utf8");
    // Some 280 lines of stepper and report stood open on a screen someone
    // opens to ask one question (E3). Both are rows with a chevron now.
    expect(screen).toMatch(/vault-sync-chain/);
    expect(screen).toMatch(/vault-sync-diagnostics/);
    expect(screen).not.toMatch(/m-chain-step|settingsSync\.diagLastCheck/);
    expect(chain).toMatch(/m-chain-step/);
    expect(diagnostics).toMatch(/settingsSync\.diagLastCheck/);
    // The waiting queue is a list of operations: it belongs with the report.
    expect(screen).not.toMatch(/QueuePeek/);
    expect(diagnostics).toMatch(/function QueuePeek/);
  });

  it("groups the actions and keeps the destructive ones apart", () => {
    const screen = stripComments(readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8"));
    expect(screen).toMatch(/mobile\.vaultGroupConnection/);
    // The vault's own rows (rename, export, its sync) since the settings plan
    // of 2026-10-29 (E11): the archive went to Backup & versioning.
    expect(screen).toMatch(/settings\.sectionVault/);
    // Deleting the vault belongs to the danger group, not to the row that also
    // offers restoring files.
    const danger = screen.slice(screen.indexOf('tone="danger"'));
    expect(danger).toMatch(/mobile\.vaultDelete/);
  });

  it("carries its actions as rows, not as a stack of full-width buttons", () => {
    const screen = stripComments(readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8"));
    // Nine identical buttons ended this screen, seven of them visible at once
    // for a cloud vault. What is left is the call to action a state asks for:
    // "use this vault" and "resume sync", and never both. The chain and the
    // diagnostics block above still carry their own buttons — N4 answers those,
    // so the count is taken from the action region this step owns.
    const actions = screen.slice(screen.indexOf("mobile.vaultUse"));
    const buttons = actions.match(/<Button\b/g) ?? [];
    expect(
      buttons.length,
      "an action that leads somewhere is a row; a button remains only where something is triggered",
    ).toBeLessThanOrEqual(2);
    expect(screen).toMatch(/<GroupCard tone="danger">/);
    expect(screen).toMatch(/<SectionLabel className="m-danger">/);
    // The destructive rows have to READ destructive, which was the finding:
    // "Sync trennen" was tonal and optically identical to "Umbenennen".
    const danger = screen.slice(screen.indexOf('tone="danger"'));
    expect(danger).toMatch(/m-danger">\{t\("cloudAccounts\.pauseSync"\)/);
    expect(danger).toMatch(/m-danger">\{t\("mobile\.vaultDelete"\)/);
  });

  it("no longer claims the buttons were replaced while they stood there", () => {
    const raw = readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8");
    // The old comment described a grouping that had never happened, directly
    // above the nine buttons it claimed to have replaced.
    expect(raw).not.toMatch(/Grouped by what they are FOR/);
    expect(raw).toMatch(/a chevron means the row LEADS/);
  });
});

describe("the tag list and the folder list", () => {
  it("gives a nested row the same height as its parent, only indented", () => {
    const screen = stripComments(readFileSync(join(SRC, "TagsScreen.tsx"), "utf8"));
    const css = readFileSync(join(SRC, "mobile.css"), "utf8");
    // A root tag stood 56px tall and its child 44 in the SAME list. The class
    // that made the difference existed for nothing else.
    expect(css).not.toMatch(/^\.m-row--nested/m);
    expect(screen).not.toMatch(/m-row--nested/);
    expect(screen).toMatch(/indent=\{1\}/);
  });

  it("carries both lists in groups", () => {
    for (const file of ["TagsScreen.tsx", "screens/BrowseScreen.tsx"]) {
      const screen = stripComments(readFileSync(join(SRC, file), "utf8"));
      // Only the LIST: the action sheets below it are a different container,
      // and the browse screen ends its listing at the selection bar.
      const list = screen.slice(0, screen.indexOf("m-selectbar") >= 0 ? screen.indexOf("m-selectbar") : screen.length);
      expect(list, `${file} still builds its own row`).not.toMatch(/className="m-row["\s]/);
      expect(screen, `${file} has rows outside a group`).toMatch(/<GroupCard/);
    }
  });

  it("draws the hairline between the list's children, so a wrapped row keeps it", () => {
    const css = readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "styles", "ui.css"), "utf8");
    // The one swipeable row in the folder list lives inside its gesture
    // container. A rule on the row itself would draw after the last row and
    // miss the one before it.
    expect(css).toMatch(/\.pv-grouprows > \* \+ \* \{\n\s*border-top:/);
    const row = css.slice(css.indexOf(".pv-grouprow {"), css.indexOf("}", css.indexOf(".pv-grouprow {")));
    expect(row).not.toMatch(/border-bottom/);
  });

  it("draws that hairline in the card's own outline colour (E4, 2026-10-24)", () => {
    // On --border-color-light the line all but vanished against the card's
    // fill: a tester could not tell where one task ended. Both shells, every
    // grouped list; LCARS and Win95 keep their own divider.
    const css = readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "styles", "ui.css"), "utf8");
    expect(css).toMatch(/\.pv-grouprows > \* \+ \* \{\n\s*border-top: 1px solid var\(--border-color\);/);
    // A swipe row is a child of the list too; its container's own rounding must
    // not bend the line above it at both ends.
    const mobile = readFileSync(join(SRC, "mobile.css"), "utf8");
    expect(mobile).toMatch(/\.pv-grouprows > \.m-swipe \{\s*border-radius: initial;/);
  });
});

describe("the graph surface", () => {
  const read = () => stripComments(readFileSync(join(SRC, "screens", "GraphScreen.tsx"), "utf8"));

  it("carries three facets, not twelve chips", () => {
    const screen = read();
    const bar = screen.slice(screen.indexOf('className="m-gfilters"'), screen.indexOf("m-sheet-backdrop"));
    // Twelve chips in a row with a hidden scrollbar: three were visible on a
    // phone and nine lay off to the right with nothing saying so.
    expect((bar.match(/<Chip/g) ?? []).length).toBe(3);
    expect(screen).toMatch(/graph-facet-edges/);
  });

  it("names the tools instead of hiding them in chips", () => {
    const screen = read();
    const sheet = screen.slice(screen.indexOf("graph-tools-sheet"), screen.indexOf('{selection.length > 0'));
    // A chip can be selected; it cannot say "Focus, depth 2".
    for (const key of ["graph.focusO", "graph.replay", "graph.heatmap", "graph.selectMode", "graph.cleanupTitle", "graph.exportSvg"]) {
      expect(sheet, `${key} is not a named row`).toMatch(new RegExp(key.replace(".", "\\.")));
    }
    expect(sheet).toMatch(/<Row/);
  });

  it("says what the map holds, and calls it what the target picture calls it", () => {
    const screen = read();
    expect(screen).toMatch(/const mapSummary/);
    expect(screen).toMatch(/graph\.edgeCount/);
    expect(screen).toMatch(/subtitle=\{mapSummary\}/);
  });

  it("carries ONE magnifier over the filter field", () => {
    const screen = read();
    const row = screen.slice(screen.indexOf('className="m-sheet-inputrow"'), screen.indexOf("</div>", screen.indexOf('className="m-sheet-inputrow"')));
    // The field draws its own; the one beside it was the second lens.
    expect(row).not.toMatch(/<Search\b/);
  });

  it("offers something in its empty state", () => {
    expect(read()).toMatch(/graph-empty-retry/);
  });
});

describe("the databases hub", () => {
  it("is a group, like every other run of related rows", () => {
    // Found by the FIRST full capture (Z1): `base-pinboard` reaches its .base
    // by clicking a row HERE, so when N3 gave the navigator's rows their new
    // shape and missed this list, the pinboard went dark in all five themes —
    // and nothing said so, because nobody had run every surface at once.
    const src = stripComments(readFileSync(join(SRC, "screens", "DatabasesScreen.tsx"), "utf8"));
    expect(src).toMatch(/<GroupCard>/);
    expect(src).toMatch(/<RowList>/);
    expect(src, "a loose .m-row is the shape this replaced").not.toMatch(/className="m-row"/);
  });
});

describe("empty states", () => {
  const src = (...parts: string[]) => stripComments(readFileSync(join(SRC, ...parts), "utf8"));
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
      [join(SRC, "screens", "SearchScreen.tsx"), "search-needs-index-retry"],
      [join(SRC, "screens", "base", "BaseScreen.tsx"), "base-needs-index-retry"],
      [join(SRC, "AddVaultScreen.tsx"), "addvault-needs-index-retry"],
    ] as const) {
      const text = stripComments(readFileSync(file, "utf8"));
      expect(text, `${file} still promises later`).not.toMatch(/mobile\.comingSoon/);
      expect(text, `${file} has no retry`).toMatch(new RegExp(testId));
      expect(text).toMatch(/mobile\.needsIndex/);
    }
  });

  it("offers the one action the surface can keep", () => {
    // 17 of 22 — every state whose surface CAN be filled from where it stands.
    const expected: Array<[string[], string]> = [
      [["screens", "TasksScreen.tsx"], "tasks-empty-new"],
      [["screens", "DatabasesScreen.tsx"], "databases-empty-new"],
      [["screens", "base", "BaseScreen.tsx"], "base-empty-new"],
      [["screens", "NoteScreen.tsx"], "note-missing-back"],
      [["screens", "SearchScreen.tsx"], "search-instead"],
      [["screens", "MailListScreen.tsx"], "mail-error-retry"],
      [["screens", "MailListScreen.tsx"], "mail-empty-showall"],
      [["screens", "MailMessageScreen.tsx"], "mail-message-retry"],
      [["screens", "CleanupScreen.tsx"], "cleanup-mentions-scan"],
      [["components", "SplitPlaceholder.tsx"], "split-empty-new"],
    ];
    for (const [parts, testId] of expected) {
      expect(src(...parts), `${parts.join("/")} lacks ${testId}`).toMatch(new RegExp(testId));
    }
  });

  it("keeps a success state actionless and says why", () => {
    // "No orphans found" is the answer, not a gap: an action there would have
    // to invent work. The two cleanup successes and the version log are the
    // named exceptions; they must stay bare so the rule keeps its meaning.
    const cleanup = src("screens", "CleanupScreen.tsx");
    const orphans = cleanup.slice(cleanup.indexOf("cleanupNoOrphans") - 400, cleanup.indexOf("cleanupNoOrphans"));
    expect(orphans).not.toMatch(/action=/);
    const versions = src("components", "VersionsPanel.tsx");
    const empty = versions.slice(versions.indexOf("versions.empty") - 300, versions.indexOf("versions.empty"));
    expect(empty).not.toMatch(/action=/);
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
    const tasks = src("screens", "TasksScreen.tsx");
    expect(tasks).toMatch(/const barSummary/);
    expect(tasks).toMatch(/tasks\.openCount/);
    expect(tasks).toMatch(/tasks\.dueCount/);
    expect(tasks).toMatch(/subtitle=\{barSummary\}/);

    // The calendar's period is a BUTTON (the date jump, plan Kalender
    // 2026-09-10, P3) BETWEEN the arrows that move it (feedback 2026-10-29).
    // It once left the toolbar because five controls beside it cut a German
    // weekday date to "Sonnt…"; sync moved up next to search and the accounts
    // shortcut went, which is the room it has now.
    const cal = src("screens", "PimCalendarScreen.tsx");
    expect(cal).toMatch(/const periodNode = \([\s\S]*?className="m-pimbar-period"[\s\S]*?\{periodTitle\(\)\}/);
    expect(cal).toMatch(/<ChevronLeft[\s\S]*?\{periodNode\}[\s\S]*?<ChevronRight/);
    expect(cal, "the period is the app bar's subtitle again").not.toMatch(/subtitle=\{periodNode\}/);
    expect(cal, "a toolbar shortcut into the settings").not.toMatch(/CalendarCog/);

    expect(src("screens", "ImportWizardScreen.tsx")).toMatch(/mobile\.stepOf/);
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
    const css = readFileSync(join(SRC, "mobile.css"), "utf8");
    const rule = css.slice(css.indexOf(".m-page .pv-empty {"), css.indexOf("}", css.indexOf(".m-page .pv-empty {")));
    expect(rule).toMatch(/border:/);
    expect(rule).toMatch(/border-radius: var\(--radius-lg\)/);
    expect(rule).toMatch(/background: var\(--surface-container\)/);
  });
});

describe("the navigation capsule and the FAB", () => {
  const css = () => readFileSync(join(SRC, "mobile.css"), "utf8");
  const theme = (name: string) =>
    readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "themes", `${name}.css`), "utf8");
  /** The block for a selector that starts its own line — `.m-fab-float {` also
   *  occurs as the TAIL of `.m-app.is-keyboard-open .m-fab-float {`, and a
   *  plain indexOf reads that one instead. */
  const rule = (text: string, selector: string) => {
    const at = text.indexOf(`\n${selector}`);
    expect(at, `${selector} is not defined at the start of a line`).toBeGreaterThan(-1);
    return text.slice(at, text.indexOf("}", at));
  };

  it("gives the capsule the material that makes it read as floating", () => {
    // N1.1 took the bar out of the flow; without glass, an edge and one
    // elevation step it stayed an opaque slab hovering over content, which
    // reads as a lid rather than as something above the page.
    const capsule = rule(css(), ".m-tabbar:not(.m-tabbar--rail) {");
    expect(capsule).toMatch(/background: var\(--surface-glass\)/);
    expect(capsule).toMatch(/backdrop-filter: blur\(var\(--glass-blur\)\)/);
    expect(capsule).toMatch(/border: 1px solid var\(--border-color-light\)/);
    expect(capsule).toMatch(/box-shadow: var\(--shadow-2\)/);
    // The rail is a column of the layout, not a floating thing.
    const rail = rule(css(), ".m-tabbar--rail {");
    expect(rail).not.toMatch(/backdrop-filter|--surface-glass/);
  });

  it("keeps the rail out from under the status bar", () => {
    // The capsule never needed a top inset — it floats at the BOTTOM. A rail
    // runs the full height, so without this its first icon sits under the
    // status bar, and on a notched tablet under the camera (finding 2).
    const rail = rule(css(), ".m-tabbar--rail {");
    // The inset is read through the one token since 2026-10-06 (see the
    // safe-area guard at the end of this file), no longer from the environment.
    expect(rail).toMatch(/padding:[^;]*var\(--m-safe-top\)/s);
    expect(rail).toMatch(/padding:[^;]*env\(safe-area-inset-bottom\)/s);
  });

  it("lets a theme whose material is opaque win the cascade", () => {
    // mobile.css loads AFTER the themes, so a theme rule at the same
    // specificity would silently lose its material to the capsule's. Both flat
    // themes therefore carry the same :not() qualifier — and pin the token.
    for (const name of ["lcars", "win95"]) {
      const text = theme(name);
      expect(text, `${name} does not pin the glass`).toMatch(/--surface-glass:/);
      expect(text, `${name} keeps a blur`).toMatch(/--glass-blur: 0px/);
      expect(text, `${name}'s bar rule would lose the cascade`).toMatch(
        /\.m-tabbar:not\(\.m-tabbar--rail\)/,
      );
    }
  });

  it("pairs the active pill's fill with its own text tone", () => {
    // The design language's rule, and the target picture's: the container fill
    // and --on-accent-container are a PAIR. The raw accent on the container is
    // what makes Win95's solid navy swallow its own label.
    const pill = rule(css(), ".m-tab.is-active .m-tab-pill {");
    expect(pill).toMatch(/color: var\(--on-accent-container\)/);
    expect(pill).not.toMatch(/color: var\(--accent-color\)/);
  });

  it("lifts the FLOATING fab without moving the desktop's", () => {
    const fab = rule(css(), ".m-fab-float {");
    expect(fab).toMatch(/box-shadow: var\(--shadow-2\)/);
    // The shared primitive keeps the resting step: the desktop's fab sits in a
    // pane, and this package is not allowed to move it.
    const shared = readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "styles", "ui.css"), "utf8");
    expect(rule(shared, ".pv-fab {")).toMatch(/box-shadow: var\(--shadow-1\)/);
  });
});

describe("touch targets", () => {
  const css = () => readFileSync(join(SRC, "mobile.css"), "utf8");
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

  it("gives every measured target the platform floor", () => {
    const text = css();
    for (const cls of FLOOR) {
      const start = text.indexOf(`\n${cls} {`);
      expect(start, `${cls} is gone`).toBeGreaterThan(-1);
      const rule = text.slice(start, text.indexOf("}", start));
      expect(rule, `${cls} is below the touch floor`).toMatch(/(min-)?height:\s*var\(--touch-sm\)/);
    }
  });

  it("keeps one row height per kind of list", () => {
    const text = readFileSync(join(SRC, "mobile.css"), "utf8");
    // The audit counted nine row heights: 76 / 56 / 56 / 52 / 48 / 44 / 40 / 26
    // / 0. What is left is one token per KIND — a list row, a sheet row, a mail
    // row — and no spelled-out twin of any of them.
    for (const cls of [".m-row", ".m-row-main"]) {
      const start = text.indexOf(`\n${cls} {`);
      const rule = text.slice(start, text.indexOf("}", start));
      expect(rule, `${cls} spells its own height`).toMatch(/min-height:\s*var\(--touch-row\)/);
    }
  });

  it("takes the floor from the token, never from a number", () => {
    // 44 spelled out is the same value until the density changes it, and then
    // it is the one control that did not move.
    expect(css()).not.toMatch(/(min-)?height:\s*4[48]px/);
  });
});

describe("the type scale", () => {
  const css = () => readFileSync(join(SRC, "mobile.css"), "utf8");

  it("leaves no font size off the scale", () => {
    // 42 raw sizes in 19 steps bypassed the touch typography, which raises the
    // chrome one notch for a phone's reading distance — so those texts stayed
    // at desktop size on a phone. The budget entry is gone, not lowered.
    expect(css()).not.toMatch(/font-size:\s*[0-9.]+(?:px|rem)/);
  });

  it("changes ONE property between a root bar and a pushed one", () => {
    const bar = css().slice(css().indexOf(".m-appbar-ttl h1 {"), css().indexOf(".m-appbar-sub"));
    const large = bar.slice(bar.indexOf(".m-appbar--lg"));
    // Size, weight, tracking and line height all changed at once — the very
    // fault the redesign held against the old header pair. The tracking rides
    // with the size because it is optical compensation, not a decision.
    expect(large).toMatch(/--m-title:/);
    expect(large).toMatch(/--m-title-track:/);
    expect(large).not.toMatch(/font-weight|line-height/);
  });

  it("names the glyph sizes instead of bending them onto the text scale", () => {
    // An emoji, a document icon and a close cross are pictograms: how large
    // they are drawn is not a typographic step.
    for (const name of ["--m-glyph-emoji", "--m-glyph-doc", "--m-glyph-close"]) {
      expect(css(), `${name} missing`).toMatch(new RegExp(name));
    }
  });

  it("gives the app bar a subtitle where the screen already knows the answer", () => {
    // The target picture uses it on 23 of 42 bars ("where am I, in what
    // state"); the app used it on 1 of 34.
    const bars = [
      ["screens/NavigatorScreen.tsx", /subtitle=\{syncSubtitle\}/],
      ["screens/TodayScreen.tsx", /subtitle=\{\s*<button[\s\S]*?\{barDate\}/],
      ["screens/NoteScreen.tsx", /subtitle=\{folder\}/],
      ["VaultDetailScreen.tsx", /subtitle=\{entry\.provider/],
    ] as const;
    for (const [file, pattern] of bars) {
      expect(stripComments(readFileSync(join(SRC, file), "utf8")), `${file} has no subtitle`).toMatch(pattern);
    }
  });

  it("spells a cloud provider once, in the shared table", () => {
    const detail = readFileSync(join(SRC, "VaultDetailScreen.tsx"), "utf8");
    const subtitle = readFileSync(join(SRC, "components", "syncSubtitle.ts"), "utf8");
    // The vault detail carried its own provider map, which is how the phone
    // ended up with two spellings of the same cloud on two surfaces.
    expect(detail).not.toMatch(/webdav: "WebDAV/);
    expect(detail).toMatch(/familyLabel\(familyOfSyncProvider/);
    expect(subtitle).toMatch(/familyLabel\(familyOfSyncProvider/);
  });
});

describe("the cloud accounts screen", () => {
  const read = () => stripComments(readFileSync(join(SRC, "screens", "CloudAccountsScreen.tsx"), "utf8"));

  it("groups by account, not by service", () => {
    const screen = read();
    const fold = readFileSync(join(SRC, "services", "cloudAccountCards.ts"), "utf8");
    // Three stores, one row each, titled with the service — a Google account
    // with files, calendar and mail stood there three times and never said
    // "Google". The fold is the shared identity rule, and the service names
    // move to their own line. It lives in ONE place because the overview and
    // the destination behind its chevron must agree on what an account is.
    expect(fold).toMatch(/identityKey/);
    expect(screen).toMatch(/loadAccountCards/);
    // The subtitle NAMES THE PROVIDER — pinned by intent since 2026-08-19,
    // when the files card gained the vault name as a second part. Pinning the
    // exact expression would have made that an error rather than the addition
    // it is.
    expect(screen).toMatch(/subtitle=\{[^}]*familyLabel\(card\.family\)/);
    expect(screen).toMatch(/<Row indent=\{1\} title=\{<span className="m-acctsub">\{serviceNames/);
    expect(screen, "still builds its own row").not.toMatch(/className="m-row["\s]/);
    expect(screen).toMatch(/<GroupCard/);
  });

  it("names the provider from the shared table, not from a second copy", () => {
    const screen = read();
    const shared = readFileSync(
      join(SRC, "..", "..", "..", "packages", "ui", "src", "lib", "cloudAccountsLabels.ts"),
      "utf8",
    );
    expect(shared).toMatch(/export function familyLabel/);
    expect(screen).toMatch(/familyLabel/);
    // The desktop owned the family names, so the phone had none at all.
    const desktopShared = readFileSync(
      join(SRC, "..", "..", "desktop", "src", "components", "settings", "cloudAccountsShared.tsx"),
      "utf8",
    );
    expect(desktopShared).not.toMatch(/case "microsoft":/);
  });

  it("shows each account's ONE state and leaves its action to the account page", () => {
    const screen = read();
    // Plan "Verbinden", V2: a row names the state of the account's own sign-in;
    // the button that fixes it is the head of the account page - one place,
    // the same in both shells.
    expect(screen).toMatch(/pv-acct-state/);
    expect(screen).toMatch(/accountStateOf\(card\.signIn\)/);
    expect(screen).not.toMatch(/cloudacct-signin-again|beginMobileSignIn/);
  });

  it("leads into the account, not into the list of a service", () => {
    const screen = read();
    const detail = stripComments(readFileSync(join(SRC, "screens", "CloudAccountDetailScreen.tsx"), "utf8"));
    const routes = stripComments(readFileSync(join(SRC, "routes.tsx"), "utf8"));
    // The chevron promised THIS account and opened every calendar account
    // there is (E4). The detail names the services and hands each one on to
    // the screen that owns it.
    expect(screen).toMatch(/onOpenAccount\(card\.key\)/);
    expect(screen).not.toMatch(/onOpenCalendarAccounts|onOpenMailAccounts/);
    expect(routes).toMatch(/kind: "cloudaccount", path: key/);
    expect(detail).toMatch(/loadAccountCards/);
    expect(detail).toMatch(/cloudacct-service-\$\{row\.service\}/);
    // ...and each service of THIS account leads to this account's page of it (plan "Verbinden", V3).
    expect(detail).toMatch(/onOpenService\(card, row\.service\)/);
    expect(routes).toMatch(/kind: "accountservice", path: `\$\{service\}:\$\{card\.key\}`/);
  });

  it("lets the wizard step out of the way once it has handed over", () => {
    const routes = stripComments(readFileSync(join(SRC, "routes.tsx"), "utf8"));
    const wizard = routes.slice(routes.indexOf("cloudconnect:"), routes.indexOf("sync:"));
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
    expect(wizard).toMatch(/c\.replace\(\{/);
    expect(wizard).not.toMatch(/c\.pop\(\)/);
  });

  it("puts adding an account in the app bar", () => {
    const screen = read();
    const bar = screen.slice(screen.indexOf("<AppBar"), screen.indexOf("</AppBar>") >= 0 ? screen.indexOf("</AppBar>") : screen.indexOf("m-hint"));
    expect(bar).toMatch(/cloudacct-connect/);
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

  it("carry their rows in groups, with one heading dialect", () => {
    for (const file of FILES) {
      const screen = stripComments(readFileSync(join(SRC, file), "utf8"));
      // The class itself, not a prefix — `m-row-note` is a label inside a row.
      expect(screen, `${file} still builds its own row`).not.toMatch(/className="m-row["\s]/);
      expect(screen, `${file} still has the old heading`).not.toMatch(/className="m-sectionlabel"/);
      expect(screen, `${file} has rows outside a group`).toMatch(/<GroupCard/);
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
      const screen = stripComments(readFileSync(join(SRC, file), "utf8"));
      expect(screen, `${file} stacks its blocks on their own margins`).toMatch(
        /className="m-settings"/,
      );
    }
  });

  it("puts a typed setting IN the card instead of on an edge of its own", () => {
    for (const file of FILES) {
      const screen = stripComments(readFileSync(join(SRC, file), "utf8"));
      expect(screen, `${file} still has a free-standing field`).not.toMatch(/className="m-field"/);
    }
  });

  it("says what maintenance DOES rather than restating it underneath", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/MaintenanceAreaScreen.tsx"), "utf8"));
    // Three cards each carried a bold line, a sentence and a full-width button.
    // The sentences restated their own titles and truncated mid-word in a row —
    // a row's second line is a short STATE, not prose.
    // Since 2026-10-29 what a row DOES may stand behind its info button — never
    // as its second line.
    expect(screen).not.toMatch(/subtitle=\{t\("settings\.(rebuildIndexDesc|deletedFilesDesc)|step3Hint/);
    expect(screen).toMatch(/title=\{t\("settings\.rebuildIndexAction"\)\}/);
    // The one thing the second line is good for here: that it is running.
    expect(screen).toMatch(/subtitle=\{busy \? t\("settings\.rebuildIndexRunning"\)/);
  });
});

describe("the security area", () => {
  it("carries its runs as grouped rows, not as loose lines under a heading", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/SecurityAreaScreen.tsx"), "utf8"));
    // Eleven static lines and seven buttons stood directly on the page: a
    // heading, then rows with nothing around them, so nothing said where one
    // group ended and the next began.
    expect(screen).not.toMatch(/className="m-row/);
    expect(screen).not.toMatch(/className="m-sectionlabel"/);
    const groups = screen.match(/<GroupCard/g) ?? [];
    expect(groups.length).toBeGreaterThanOrEqual(8);
    // Quarantined artefacts are the one run that argues rather than informs.
    // They live in their own list now (finding 2026-09-03): groups with
    // actions, the desktop card's twin, warn-toned while a group is open.
    expect(screen).toMatch(/<QuarantineList/);
    const list = stripComments(readFileSync(join(SRC, "components/QuarantineList.tsx"), "utf8"));
    expect(list).toMatch(/<GroupCard key=\{group\.key\} tone=\{open \? "warn" : undefined\}>/);
    // Unlocking is part of the STATUS, so it sits with it and above the area
    // switch rather than below it.
    const status = screen.slice(screen.indexOf("workspaceSecurity.currentStatus"));
    // The way into the second level (settings plan 2026-10-29, E12) replaced the tab strip.
    expect(status.indexOf("workspaceSecurity.unlock")).toBeLessThan(status.indexOf("security-open-"));
  });
});

describe("the scheduled vault archive", () => {
  it("prunes and names by the shared rules, not its own", () => {
    const svc = stripComments(readFileSync(join(SRC, "services/vaultBackup.ts"), "utf8"));
    expect(svc).toMatch(/from "@plainva\/ui"/);
    expect(svc).toMatch(/selectZipsToDelete\(/);
    expect(svc).toMatch(/availableZipFileName\(/);
    expect(svc).toMatch(/shouldRunZip\(/);
  });

  it("writes where the OS will not delete it", () => {
    // Directory.Cache is emptied by the system; an archive the system may
    // remove is not an archive.
    const svc = stripComments(readFileSync(join(SRC, "services/vaultBackup.ts"), "utf8"));
    expect(svc).toMatch(/Directory\.Documents/);
    expect(svc).not.toMatch(/Directory\.Cache/);
  });

  it("prunes only after the new archive exists", () => {
    // Deleting first leaves a window where a failed write means one backup
    // fewer than promised.
    const svc = readFileSync(join(SRC, "services/vaultBackup.ts"), "utf8");
    // Measured inside the function, not from the file start — the import line
    // names the pruner long before it is used.
    // The try itself lives in runOnce; runVaultBackup only holds the lock per vault.
    const body = svc.slice(svc.indexOf("async function runOnce("));
    // The archive is published (renamed into place) before anything old goes.
    expect(body.indexOf("streamVaultZip(")).toBeGreaterThan(-1);
    expect(body.indexOf("Filesystem.rename(")).toBeGreaterThan(body.indexOf("streamVaultZip("));
    expect(body.indexOf("Filesystem.rename(")).toBeLessThan(body.indexOf("selectZipsToDelete"));
  });

  it("packs the same contents as the manual export", () => {
    const svc = stripComments(readFileSync(join(SRC, "services/vaultBackup.ts"), "utf8"));
    expect(svc).toMatch(/streamVaultZip\(/);
    const exp = stripComments(readFileSync(join(SRC, "services/vaultExport.ts"), "utf8"));
    expect(exp).toMatch(/export async function streamVaultZip\(/);
    expect(exp).toMatch(/await streamVaultZip\(v, sink\)/);
  });

  it("is a catch-up, not a clock", () => {
    // A phone gets no background timer; the check runs when the app is in
    // front, and the shell must not carry that feature block itself.
    const hook = stripComments(readFileSync(join(SRC, "services/useBackupSchedule.ts"), "utf8"));
    expect(hook).toMatch(/m-backup-due/);
    const app = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
    expect(app).toMatch(/useBackupSchedule\(/);
    expect(app).not.toMatch(/backupIfDue\(/);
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
  it("run as their own destination, so the bar cannot swallow a draft", () => {
    const nav = stripComments(readFileSync(join(SRC, "navigation.ts"), "utf8"));
    const kinds = nav.slice(nav.indexOf("const INPUT_KINDS"), nav.indexOf("const INPUT_KINDS") + 200);
    expect(kinds).toMatch(/securitywizard/);
  });

  it("both ask before they throw the key away", () => {
    for (const file of ["screens/SecurityWizardScreen.tsx"]) {
      const src = stripComments(readFileSync(join(SRC, file), "utf8"));
      expect(src, file).toMatch(/useLeaveGuard\(/);
      // The draft must be zeroed on the way out, not merely forgotten.
      expect(src, file).toMatch(/discardPrepared/);
    }
  });

  it("is one wizard shell, not two shapes for the same job", () => {
    const shell = stripComments(readFileSync(join(SRC, "screens/SecurityWizardScreen.tsx"), "utf8"));
    // Identity/recovery/activate for the workspace, passphrase/recovery/activate
    // for the settings key: same three beats, one component.
    expect(shell).toMatch(/m-setupsteps/);
    expect(shell).toMatch(/workspace/);
    expect(shell).toMatch(/encryption/);
    // The sheet it replaces is gone; a wizard in a sheet is the pattern the
    // plan forbids.
    expect(existsSync(join(SRC, "components/EncryptionSetupSheet.tsx"))).toBe(false);
  });

  it("shows the sweep it can measure and admits the one it cannot", () => {
    const shell = stripComments(readFileSync(join(SRC, "screens/SecurityWizardScreen.tsx"), "utf8"));
    // The workspace activation re-encrypts every file and reports counts; the
    // settings key is two writes and has nothing to count. A fake percentage
    // for the second would be a lie told by a progress bar.
    expect(shell).toMatch(/onProgress/);
    expect(shell).toMatch(/m-progress/);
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
  it("uses the shared governance calls rather than a second implementation", () => {
    const svc = stripComments(readFileSync(join(SRC, "services/mobileWorkspaceSecurity.ts"), "utf8"));
    for (const call of ["inviteWorkspaceMember", "createWorkspaceGroup", "createWorkspaceSlice", "assignWorkspaceRole"]) {
      expect(svc, call).toMatch(new RegExp(call));
    }
  });

  it("publishes, applies and persists — in that order, through ONE committer", () => {
    // A policy change that is applied locally but never published leaves this
    // device believing something the workspace does not know; one that is
    // published but never persisted is lost on the next start. Four copies of
    // that sequence would be four chances to get it wrong, so there is one —
    // and every operation has to go through it.
    const svc = readFileSync(join(SRC, "services/mobileWorkspaceSecurity.ts"), "utf8");
    const commit = svc.slice(svc.indexOf("async function commitGovernance"), svc.indexOf("export async function inviteMobileWorkspaceMember"));
    expect(commit.indexOf("publishWorkspaceGovernanceUpdate")).toBeGreaterThan(-1);
    expect(commit.indexOf("applyWorkspaceGovernanceUpdate")).toBeGreaterThan(commit.indexOf("publishWorkspaceGovernanceUpdate"));
    expect(commit.indexOf("persistMobileWorkspaceRuntime")).toBeGreaterThan(commit.indexOf("applyWorkspaceGovernanceUpdate"));

    for (const fn of ["inviteMobileWorkspaceMember", "createMobileWorkspaceGroup", "createMobileWorkspaceSlice", "assignMobileWorkspaceRole"]) {
      const start = svc.indexOf(`export async function ${fn}`);
      expect(start, fn).toBeGreaterThan(-1);
      const body = svc.slice(start, svc.indexOf("\nexport ", start + 10));
      expect(body, fn).toMatch(/commitGovernance\(/);
      // …and none of them may publish on their own path around it.
      expect(body, fn).not.toMatch(/publishWorkspaceGovernanceUpdate\(/);
    }
  });

  it("only lets the phone decommission behind a typed confirmation", () => {
    // Two of the three exceptions are still desktop-only (E8); S10 and S11 move
    // them. Decommission arrived with S9 — the simplest of the three, and the
    // only one that comes up in ordinary use — so the guard changed from "this
    // call must not appear" to "it appears, and only behind a confirmation".
    const svc = stripComments(readFileSync(join(SRC, "services/mobileWorkspaceSecurity.ts"), "utf8"));
    expect(svc).toMatch(/export async function decommissionMobileWorkspace/);

    const screen = stripComments(readFileSync(join(SRC, "screens/SecurityAreaScreen.tsx"), "utf8"));
    const start = screen.indexOf("const decommission = async ()");
    expect(start).toBeGreaterThan(-1);
    const body = screen.slice(start, screen.indexOf("\n  const ", start + 10));
    // The question carries the cloud-copy sentence AND the vault's name: both
    // are things people read too late if they stand under the row instead.
    expect(body).toMatch(/decommissionConfirm/);
    expect(body).toMatch(/decommissionTypeName/);
    const asked = body.indexOf("mPrompt(");
    const done = body.indexOf('leaveWorkspaceStep(vault, "decommission"');
    expect(asked).toBeGreaterThan(-1);
    expect(done).toBeGreaterThan(asked);
    // …and between them there is a way out that the NAME decides, so a mis-tap
    // cannot reach the call.
    const between = body.slice(asked, done);
    expect(between).toMatch(/\breturn\b/);
    expect(between).toMatch(/\bname\b/);
  });

  it("hands ownership over only after the new recovery set left the app", () => {
    // S10: ownership and the RECOVERY set move together. If the replacement
    // package is published after the switch, a workspace whose new owner later
    // loses their devices cannot be recovered by anyone — so the order here is
    // the property, not the call.
    const svc = stripComments(readFileSync(join(SRC, "services/mobileWorkspaceSecurity.ts"), "utf8"));
    const prepare = svc.slice(svc.indexOf("export async function prepareMobileWorkspaceOwnerTransfer"));
    const prepareBody = prepare.slice(0, prepare.indexOf("\nexport "));
    // Prepare BUILDS, it must not publish — until activation this device owns
    // the workspace and an abandoned attempt has to leave no trace.
    expect(prepareBody).toMatch(/transferWorkspaceOwnership\(/);
    expect(prepareBody).toMatch(/replacement:/);
    expect(prepareBody).not.toMatch(/publishWorkspace/);

    const screen = stripComments(readFileSync(join(SRC, "screens/SecurityAreaScreen.tsx"), "utf8"));
    const start = screen.indexOf("const transferOwnership = async (");
    expect(start).toBeGreaterThan(-1);
    const body = screen.slice(start, screen.indexOf("\n  /**", start + 10));
    const asked = body.indexOf("mConfirm(");
    const shared = body.search(/navigator\.share\(|link\.click\(\)/);
    const activated = body.indexOf("activateMobileWorkspaceOwnerTransfer(");
    expect(asked).toBeGreaterThan(-1);
    expect(shared).toBeGreaterThan(asked);
    expect(activated).toBeGreaterThan(shared);
  });

  it("revokes first and queues the rewrite second", () => {
    // S11: the two are deliberately not one call. The policy that revokes is
    // committed FIRST, so the removed device or member loses new keys even if
    // everything after it fails — an interrupted rewrite must never mean the
    // revocation did not happen.
    const svc = stripComments(readFileSync(join(SRC, "services/mobileWorkspaceSecurity.ts"), "utf8"));
    const start = svc.indexOf("async function revokeAndRekey");
    expect(start).toBeGreaterThan(-1);
    const body = svc.slice(start, svc.indexOf("\nexport ", start));
    expect(body.indexOf("commitGovernance(")).toBeGreaterThan(-1);
    expect(body.indexOf("startWorkspaceRekey(")).toBeGreaterThan(body.indexOf("commitGovernance("));

    // Neither entry point may let this device revoke itself: on a phone that
    // is the difference between removing a lost device and locking yourself
    // out of your own workspace.
    for (const [fn, guard] of [
      ["revokeMobileWorkspaceDevice", /publicIdentity\.deviceId/],
      ["revokeMobileWorkspaceMember", /runtime\.memberId/],
    ] as const) {
      const at = svc.indexOf(`export async function ${fn}`);
      expect(at, fn).toBeGreaterThan(-1);
      const fnBody = svc.slice(at, svc.indexOf("\nexport ", at + 10));
      expect(fnBody, fn).toMatch(guard);
      expect(fnBody.search(guard), fn).toBeLessThan(fnBody.indexOf("revokeAndRekey("));
    }

    // The rewrite itself belongs to the worker: the screen starts it and reads
    // the number, so a phone that loses focus mid-job picks it back up.
    expect(svc).toMatch(/export async function getMobileWorkspaceRekey/);
    expect(svc, "resume is the worker's job").not.toMatch(/resumeWorkspaceRekey/);

    // And the screen asks before it takes access away. Removing someone is the
    // one thing on this surface that another device cannot undo — a stray tap
    // in a list must not be enough (S12).
    const screen = stripComments(readFileSync(join(SRC, "screens/SecurityAreaScreen.tsx"), "utf8"));
    const revoke = screen.slice(screen.indexOf("const revoke = async"), screen.indexOf("const transferOwnership"));
    expect(revoke.length, "revoke handler not found").toBeGreaterThan(0);
    expect(revoke).toMatch(/mConfirm\(/);
    expect(revoke).toMatch(/danger:\s*true/);
    expect(revoke.indexOf("mConfirm("), "the question comes before the act").toBeLessThan(revoke.indexOf("revokeMobileWorkspace"));
  });

  it("no longer sends people to the desktop for what it can do here", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/SecurityAreaScreen.tsx"), "utf8"));
    expect(screen).not.toMatch(/mobileManageOnDesktop/);
    // The rows became actionable: a list you can only read is what this step
    // exists to end.
    expect(screen).toMatch(/onInviteMember|inviteMember/);
    // Publications are the other half of that sentence, and this assertion used
    // to stop before it. That is how a publications list that could only be
    // read, under a banner pointing at the desktop, sat here through a whole
    // stage without anything going red: the guard reassured without guarding.
    // So it now names what this surface has to be able to do.
    expect(screen, "the publication surface still sends people to the desktop").not.toMatch(
      /publicationDesktopOnly/,
    );
    expect(screen, "no way to publish a slice from the phone").toMatch(
      /publishSlice|createPublication/,
    );
    const at = screen.indexOf('"workspaceSecurity.publications"');
    expect(at, "publication section not found").toBeGreaterThan(0);
    // Bounded by the section, not a character window: the publish affordance
    // may well sit above this block, and a window would answer for rows that
    // still do nothing.
    const next = screen.indexOf("<SectionLabel", at);
    const section = screen.slice(at, next > at ? next : screen.length);
    expect(section, "a publication list you can only read").toMatch(/onClick=/);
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
  const today = () => stripComments(readFileSync(join(SRC, "screens/TodayScreen.tsx"), "utf8"));

  it("makes the appointment row a control that opens the appointment", () => {
    const src = today();
    // The row that carries an agenda event must ACT. Since R5 it is the shared
    // `Row`, which renders a button when it has an `onClick` and a plain div
    // when it does not — so the thing to insist on is the handler, not the tag.
    // Props can themselves contain elements (`icon={<CalendarDays />}`), so the
    // block is taken around the key rather than by matching a self-closing tag.
    const at = src.indexOf("key={item.event.uid}");
    expect(at, "no appointment row").toBeGreaterThan(-1);
    const row = src.slice(src.lastIndexOf("<Row", at), at + 600);
    expect(row, "the appointment row is not a control").toMatch(/onClick=/);
    expect(src, "tapping an appointment does not open it").toMatch(/editor\.openEvent\(/);
  });

  it("opens it through the shared editor rather than its own copy", () => {
    // The series question, the delete confirmation, the meeting note and the
    // RSVPs are decided once; a second copy here would drift from the calendar.
    expect(today()).toMatch(/useEventEditor\(/);
    expect(today()).not.toMatch(/updatePimEvent\(|deletePimEvent\(|pimSeriesMaster\(/);
  });

  it("shows two named sections with counters instead of one mixed list", () => {
    const src = today();
    expect(src).toMatch(/mobile\.todayEvents/);
    expect(src).toMatch(/mobile\.todayDue/);
    expect(src).toMatch(/dayEvents\.length/);
    expect(src).toMatch(/dayTasks\.length/);
    // The single mixed heading must be gone, here and from every locale.
    expect(src).not.toMatch(/mobile\.todayAgenda/);
  });

  it("keeps the section standing when the day is empty", () => {
    const src = today();
    // Not gated on there being anything: an empty day is an answer.
    expect(src).not.toMatch(/\{agenda\.length > 0 && \(/);
    expect(src).toMatch(/mobile\.todayNoEvents/);
    expect(src).toMatch(/mobile\.todayNoDue/);
  });

  it("offers creating an appointment from an empty day, when one can be created", () => {
    const src = today();
    expect(src).toMatch(/editor\.writableCount > 0/);
    expect(src).toMatch(/editor\.openCreate\(/);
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
  const tap = () => stripComments(readFileSync(join(SRC, "services/tabTap.ts"), "utf8"));

  it("clears the remembered navigator section on an explicit Home tap", () => {
    expect(tap()).toMatch(/if \(id === "notes"\) forgetNavigatorSection\(\)/);
  });

  it("asks about unsaved work BEFORE anything a tap changes", () => {
    const src = tap();
    const ask = src.indexOf("askBeforeLeaving(");
    const reset = src.indexOf("forgetNavigatorSection()");
    const nav = src.indexOf("tapTab(");
    expect(ask, "the leave question is gone").toBeGreaterThan(-1);
    expect(ask, "the tap changes something before asking").toBeLessThan(reset);
    expect(reset).toBeLessThan(nav);
  });

  it("clears it ONLY there — not on back, and not on a note's return path", () => {
    const src = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
    expect(
      src.includes("forgetNavigatorSection"),
      "the shell resets the section outside the bar tap: coming back from a note would forget it too",
    ).toBe(false);
  });

  it("lets the navigator follow a reset it did not make itself", () => {
    // It reads the stored section once, on mount. In the two-column layout it
    // never unmounts, so without following the setting the reset is invisible.
    const nav = stripComments(readFileSync(join(SRC, "screens/NavigatorScreen.tsx"), "utf8"));
    expect(nav).toMatch(/m-settings-changed/);
    expect(nav).toMatch(/setTab\(getNavigatorTab\(\)\)/);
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
  const routes = () => stripComments(readFileSync(join(SRC, "routes.tsx"), "utf8"));

  it("gives the app bar the settings gear when there is nothing to go back to", () => {
    const bar = stripComments(readFileSync(join(SRC, "components/AppBar.tsx"), "utf8"));
    expect(bar).toMatch(/onMenu/);
    expect(bar).toMatch(/data-testid="nav-settings"/);
    // A gear, not ☰: the button opens the settings, and there is no drawer
    // for a hamburger to promise (finding X8, review 2026-11-10).
    expect(bar).toMatch(/<Settings size=\{ICON\.touch\} \/>/);
    expect(bar).not.toMatch(/<Menu size=/);
    // The back arrow keeps the slot when both are given — M3's definition of it.
    expect(bar).toMatch(/\{onBack \? \(/);
  });

  it("passes it from EVERY tab root", () => {
    const src = routes();
    const start = src.indexOf("export const TAB_ROUTES");
    const table = src.slice(start, src.indexOf("\n};", start));
    const roots = [...table.matchAll(/\n {2}([a-z][a-zA-Z]*): \(c\) =>/g)].map((m) => m[1]);
    expect(roots.length, "the tab route table changed shape").toBeGreaterThanOrEqual(6);
    const missing = roots.filter((name) => {
      const at = table.indexOf(`\n  ${name}: (c) =>`);
      const rest = table.slice(at + 1);
      const next = rest.search(/\n {2}[a-z][a-zA-Z]*: \(c\) =>/);
      const body = next === -1 ? rest : rest.slice(0, next);
      return !body.includes("onMenu=");
    });
    expect(missing, "these roots cannot reach the settings from their app bar").toEqual([]);
  });

  it("no longer keeps a settings row at the foot of the navigator", () => {
    const nav = stripComments(readFileSync(join(SRC, "screens/NavigatorScreen.tsx"), "utf8"));
    expect(nav).not.toMatch(/m-row--foot/);
    // And the class it used went with it, rather than lingering as dead CSS.
    expect(stripComments(readFileSync(join(SRC, "mobile.css"), "utf8"))).not.toMatch(/\.m-row--foot/);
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
  const css = () => stripComments(readFileSync(join(SRC, "mobile.css"), "utf8"));

  it("routes every page-level edge through the one token", () => {
    const src = css();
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
    for (const rule of [".m-page {", ".m-appbar {", ".m-sectionlabel--inset {"]) {
      const at = src.indexOf(rule);
      expect(at, `${rule} is gone`).toBeGreaterThan(-1);
      const body = src.slice(at, src.indexOf("}", at));
      expect(body, `${rule} still states its own edge`).toContain("--m-edge");
    }
  });

  it("declares that edge exactly once", () => {
    expect([...css().matchAll(/--m-edge:\s/g)]).toHaveLength(1);
  });

  it("leaves the heading to the shared rule rather than restating it", () => {
    const src = css();
    // The three that are genuinely headings above a group now ride on the
    // shared .pv-grouplabel; a local declaration would be a seventh dialect.
    for (const cls of [".m-sectionlabel {", ".m-suggest-eyebrow {", ".m-codefield-label {"]) {
      expect(src, `${cls} declares the heading a second time`).not.toContain(cls);
    }
    const shared = stripComments(
      readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "styles", "ui.css"), "utf8"),
    );
    expect(shared).toContain(".m-sectionlabel");
    expect(shared).toContain(".m-suggest-eyebrow");
  });

  it("has removed the rules that nothing rendered", () => {
    const src = css();
    expect(src).not.toContain(".m-page--home");
    expect(src).not.toContain(".m-section-label");
  });

  it("has KEPT .m-danger, which the plan lists as dead but eight surfaces use", () => {
    expect(css()).toContain(".m-danger");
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
  const CHIP_OPEN = /<Chip\b/g;

  it("never passes an icon as a child", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      if (!file.endsWith(".tsx")) continue;
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(CHIP_OPEN)) {
        // Walk to the end of the opening tag, ignoring `>` inside JSX braces.
        let i = m.index! + m[0].length;
        let depth = 0;
        while (i < src.length) {
          const c = src[i];
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === ">" && depth === 0) break;
          i++;
        }
        if (i >= src.length || src[i - 1] === "/") continue; // self-closing
        const end = src.indexOf("</Chip>", i);
        const kids = end > 0 ? src.slice(i + 1, end) : "";
        if (/<[A-Z]\w*\s+size=\{ICON\./.test(kids)) {
          offenders.push(`${file.slice(SRC.length)}:${src.slice(0, m.index).split("\n").length}`);
        }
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
 * Read from the source rather than rendered, on purpose: the defect was a
 * missing PARAMETER, and a test with mocked screens would have asserted against
 * its own mocks. `familyTarget.test.ts` covers what the mapping decides; this
 * covers that the decision is asked for at all.
 */
describe("a picked provider family survives the hand-over (S0a)", () => {
  const routes = stripComments(readFileSync(join(SRC, "routes.tsx"), "utf8"));
  /**
   * The `onOpenStep` handler, from the prop to the end of its `c.replace(…)`.
   * Since the settings plan of 2026-10-29 the screen starts the run itself
   * (a Dropbox run starts before its sign-in, a run with credentials after
   * the one form) and hands the router its first step and the family.
   */
  const handler = (() => {
    const from = routes.indexOf("onOpenStep=");
    expect(from, "the connect wizard must hand its pick to the router").toBeGreaterThan(0);
    const rest = routes.slice(from);
    return rest.slice(0, rest.indexOf("})", rest.indexOf("c.replace(")) + 2);
  })();

  it("takes the family from the wizard instead of dropping it", () => {
    expect(
      handler.slice(0, handler.indexOf("=>")),
      "onOpenStep must accept the family, not only the first step",
    ).toMatch(/first\s*,\s*family/);
    // …and put it into the entry it replaces the top with.
    expect(handler, "the family belongs in the nav entry").toMatch(/c\.replace\(\{[\s\S]*\bfamily\b/);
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
    const hook = stripComments(readFileSync(join(SRC, "hooks/useConnectRun.ts"), "utf8"));
    const app = stripComments(readFileSync(join(SRC, "App.tsx"), "utf8"));
    expect(app, "the shell must run the hook").toMatch(/useConnectRun\(setNav\)/);
    expect(hook, "the run advances through the queue").toMatch(/advanceOnAccountsChanged/);
    expect(hook).toContain("addEventListener(CONNECT_RUN_EVENT");
    expect(hook).toContain('addEventListener("m-vault-switched"');
    expect(hook).not.toContain("MAIL_CHANGED_EVENT");
  });

  /**
   * The widened consent is only worth anything if the token it brings home
   * actually lands in the ACCOUNT slot and the services after it stop asking.
   * Both halves are source-read, because both are a matter of which call is
   * made — a test with mocked screens would assert against its own mocks.
   */
  it("asks one consent for the run and hands its token to the account", () => {
    const add = stripComments(readFileSync(join(SRC, "AddVaultScreen.tsx"), "utf8"));
    expect(add, "the first consent must be widened for the whole run").toMatch(/runConsentScope\(/);
    expect(add, "the widened scope must reach the consent").toMatch(/scope: runScope/);

    const oauth = stripComments(readFileSync(join(SRC, "services/oauthService.ts"), "utf8"));
    expect(oauth, "the consent page must carry the scope").toMatch(/scope: extras\.scope/);
    // Microsoft issues for the scope asked at the EXCHANGE, not the one on the
    // consent page — redeeming with the default would silently narrow again.
    expect(oauth, "the exchange must redeem the same scope").toMatch(/flow\.extras\.scope/);

    const transfer = stripComments(readFileSync(join(SRC, "services/accountVaultTransfer.ts"), "utf8"));
    expect(transfer, "the prepared destination must bind its token before activation").toMatch(/bindRunTokenToAccount\(/);

    const pim = stripComments(readFileSync(join(SRC, "screens/PimAccountsScreen.tsx"), "utf8"));
    expect(pim, "a covered calendar must connect without a second consent").toMatch(/addViaAccountToken\(/);
    expect(pim, "the shared calendar credential carries no token of its own").toMatch(/refreshToken: ""/);
  });

  it("shows the run's progress on every surface it opens", () => {
    for (const file of ["AddVaultScreen.tsx", "screens/PimAccountsScreen.tsx", "screens/MailAccountsScreen.tsx"]) {
      const src = stripComments(readFileSync(join(SRC, file), "utf8"));
      // The setup's frame (plan "Verbinden-Assistent", 2026-10-28): the steps and the step's question, and a way to skip it.
      expect(src, `${file} must say where the run stands`).toMatch(/<ConnectRunFrame[\s\S]*?service="(files|calendar|mail)"[\s\S]*?\/?>/);
      expect(src, `${file} must let the step be skipped`).toMatch(/<ConnectRunFooter[\s\S]*?service="(files|calendar|mail)"/);
    }
  });

  it("starts a persisted run rather than opening one service and forgetting the rest", () => {
    const screen = stripComments(readFileSync(join(SRC, "screens/CloudConnectScreen.tsx"), "utf8"));
    expect(screen, "the picked services must go into the queue").toMatch(/startConnectQueue\(\s*family!\s*,\s*services/);
    expect(handler, "the queue decides which screen opens first").toMatch(/screenForService\(\s*first\s*\)/);
  });

  it("hands it to all three destination forms", () => {
    for (const [route, screen] of [
      ["sync:", "AddVaultScreen"],
      ["pimaccounts:", "PimAccountsScreen"],
      ["mailaccounts:", "MailAccountsScreen"],
    ] as const) {
      const at = routes.indexOf(`\n  ${route}`);
      expect(at, route).toBeGreaterThan(0);
      const body = routes.slice(at, routes.indexOf("\n  ", at + 40));
      expect(body, `${screen} needs the family to bind the right provider`).toMatch(/family=\{e\.family\}/);
    }
  });

  it("stops the destinations from choosing a provider once one was picked", () => {
    // Since the settings plan of 2026-10-29 (E7) every way in - "Connect with
    // cloud", "Add account…", "Add mailbox" - is the connect assistant, which
    // asks for the provider once. The destinations are steps of its run and
    // have no provider chooser left that could ask a second time.
    const add = stripComments(readFileSync(join(SRC, "AddVaultScreen.tsx"), "utf8"));
    expect(add, "the files step takes the provider from the family").toMatch(/filesTargetForFamily\(family\)/);
    expect(add, "the files step must not offer a provider choice").not.toMatch(/PROVIDER_OPTIONS|mSelect\(/);

    const pim = stripComments(readFileSync(join(SRC, "screens/PimAccountsScreen.tsx"), "utf8"));
    expect(pim, "the calendar form must not offer a provider switch").not.toMatch(/<Segmented/);

    const mail = stripComments(readFileSync(join(SRC, "screens/MailAccountsScreen.tsx"), "utf8"));
    expect(mail, "the mail form must not offer a backend switch").not.toMatch(/mail\.backend/);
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
 * pinned a defect in place (the `.eml` guard, the `c.pop()` guard).
 */
describe("plain text files do not get the note toolbar", () => {
  /** The condition the `<DockedToolbar` tag renders behind. */
  function toolbarGate(src: string): string {
    const toolbar = src.indexOf("<DockedToolbar");
    expect(toolbar, "the docked toolbar moved — re-point this guard").toBeGreaterThan(0);
    const cond = /\{\s*([A-Za-z0-9_!.]+)\s*&&\s*$/.exec(src.slice(Math.max(0, toolbar - 120), toolbar));
    expect(cond, "the docked toolbar is no longer rendered behind a condition").not.toBeNull();
    return cond![1];
  }

  it("branches the docked toolbar on the shared open rule", () => {
    const src = stripComments(readFileSync(join(SRC, "EditorHost.tsx"), "utf8"));
    const flag = /const (\w+) = resolveOpenAction\(path\) === "text"/.exec(src);
    expect(flag, "EditorHost no longer asks resolveOpenAction for the text case").not.toBeNull();
    const name = flag![1];
    const gate = toolbarGate(src);
    if (gate !== `!${name}`) {
      // An indirection is fine as long as it carries the rule: the binding the
      // tag reads has to be defined from the negated flag. Read as text, not as
      // a regex — a guard about escaping should not itself hinge on a backslash.
      const decl = src.split("\n").find((l) => l.includes(`const ${gate}`) && l.includes("="));
      expect(decl, `${gate} gates the toolbar but has no visible definition`).toBeTruthy();
      expect(decl!, `${gate} must be derived from !${name}`).toContain(`!${name}`);
    }
  });

  it("lets the same flag decide the bar AND the space it needs", () => {
    // The editor ends above the fixed bar through `.m-editor.is-docked`. When
    // that class and the bar are decided separately they drift, and the reserve
    // survives in read mode as a dead strip under the note — half of what the
    // maintainer saw cut off at the bottom on 2026-08-24.
    const src = stripComments(readFileSync(join(SRC, "EditorHost.tsx"), "utf8"));
    const gate = toolbarGate(src).replace("!", "");
    const editor = /className=\{`m-editor\$\{([^}]+)\}`\}/.exec(src);
    expect(editor, "the editor container no longer builds its class from a flag").not.toBeNull();
    expect(editor![1], "the docked reserve must hang off the flag that renders the bar").toContain(gate);
    expect(editor![1]).toContain("is-docked");
  });

  it("hands the file name to the session so the grammar can be resolved", () => {
    const src = stripComments(readFileSync(join(SRC, "EditorHost.tsx"), "utf8"));
    expect(src).toMatch(/plainTextFile:\s*resolveOpenAction\(path\) === "text" \? path : undefined/);
  });

  /**
   * The ⋮ menu is the sharper end of the same rule. "Change icon" and "change
   * colour" WRITE `plainva` frontmatter into the file — on a `.csv` the OKF
   * header would land in the first data row, which is damage and not a
   * preference. "Markdown source" would be a control that does nothing. All
   * three are gated; the file actions (rename, move, share, delete…) stay.
   */
  it("keeps the frontmatter-writing menu entries away from a text file", () => {
    const src = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
    const gate = src.indexOf('...(resolveOpenAction(path) === "text" ? [] : [');
    expect(gate, "the ⋮ menu no longer gates the note-only entries").toBeGreaterThan(0);
    const close = src.indexOf("]),", gate);
    expect(close, "the gate is not closed").toBeGreaterThan(gate);
    const gated = src.slice(gate, close);
    for (const key of ["docHeader.changeIcon", "docHeader.changeColor", "editor.sourceMode"]) {
      expect(gated, `${key} must sit INSIDE the gate`).toContain(key);
    }
    // …and the file actions must not have been swept in with them.
    for (const key of ["common.rename", "common.delete", "mobile.share"]) {
      expect(gated, `${key} is a file action and belongs outside the gate`).not.toContain(key);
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
  const service = stripComments(readFileSync(join(SRC, "services/pim/taskToProvider.ts"), "utf8"));
  // The tasks tab and its row hook (promotion lives there since E1, 2026-10-24).
  const tasks = stripComments(readFileSync(join(SRC, "screens/TasksScreen.tsx"), "utf8")) + stripComments(readFileSync(join(SRC, "components/useTaskRowActions.tsx"), "utf8"));
  const mail = stripComments(readFileSync(join(SRC, "screens/MailMessageScreen.tsx"), "utf8"));
  const note = stripComments(readFileSync(join(SRC, "screens/NoteScreen.tsx"), "utf8"));
  const sheet = stripComments(readFileSync(join(SRC, "screens/base/BaseConfigSheet.tsx"), "utf8"));

  it("uses the shared rule rather than deciding on its own", () => {
    // The phone hands over runtime access; the decisions live in @plainva/ui,
    // or the two shells would be free to drift on the same database.
    expect(service).toMatch(/sendTaskToProviderList as sendShared/);
    expect(service, "the phone must not resolve the target itself").not.toMatch(/resolveTaskListTarget/);
    // Writing the key is the config sheet's job — that is where the choice is
    // made. READING it to decide anything is not: that is the shared rule's,
    // and a second reader is how the two shells start to disagree.
    for (const [name, src] of [["TasksScreen", tasks], ["MailMessageScreen", mail], ["BaseConfigSheet", sheet]] as const) {
      // Strip the two WRITING forms, then nothing may touch the key at all —
      // checking for a variable called `config` would let a second reader in
      // under any other name.
      const reads = src.replace(/\w+\??\.taskList\s*=/g, "").replace(/delete\s+\w+\??\.taskList/g, "");
      expect(reads, `${name} must not read the stored key directly`).not.toMatch(/\.taskList\b/);
    }
  });

  it("routes all three ways of creating a task through it", () => {
    // "+ New task", a promoted checkbox, a mail captured as a task.
    expect(tasks.match(/sendTaskToProviderList\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(mail).toMatch(/sendTaskToProviderList\(/);
  });

  it("writes the note first and asks the provider after", () => {
    for (const [name, src, creator] of [
      ["TasksScreen", tasks, /createTaskInDatabase\(\{|promoteTask\(\{/g],
      ["MailMessageScreen", mail, /createTaskInDatabase\(\{/g],
      // D11: a comment that became work. The reply that names the task is part
      // of the deliverable too, so the provider call comes after both.
      ["NoteScreen", note, /createTaskInDatabase\(\{/g],
    ] as const) {
      const notes = [...src.matchAll(creator)].map((m) => m.index ?? -1);
      // Awaited or fired behind the word to the person (K4, 2026-09-03: the
      // NoteScreen no longer waits for the provider before it says "task
      // created") - either way the note comes first.
      const sends = [...src.matchAll(/(?:await|void) sendTaskToProviderList\(/g)].map((m) => m.index ?? -1);
      expect(notes.length, `${name}: the note creation moved — re-point this guard`).toBeGreaterThan(0);
      expect(sends.length, `${name}: the provider call moved — re-point this guard`).toBeGreaterThan(0);
      for (const at of sends) {
        const preceding = notes.filter((n) => n < at && at - n < 3000);
        expect(preceding.length, `${name}: the note is the deliverable and must exist first`).toBeGreaterThan(0);
      }
    }
  });

  it("leaves no way of creating a task that skips the provider", () => {
    // The drift guard: a fourth call site added without this route would
    // create tasks that never reach the list, and it would look fine.
    const creators = walk(join(SRC, "screens")).filter((f) => {
      const src = stripComments(readFileSync(f, "utf8"));
      return /createTaskInDatabase\(\{|promoteTask\(\{/.test(src);
    });
    expect(creators.length, "no creation call site found — re-point this guard").toBeGreaterThan(0);
    for (const f of creators) {
      expect(
        stripComments(readFileSync(f, "utf8")),
        `${f.slice(f.indexOf("screens"))} creates tasks without sending them to the provider list`
      ).toMatch(/sendTaskToProviderList\(/);
    }
  });

  it("asks before sending, and only when there is something to ask about", () => {
    // Since the quick capture (plan Aufgaben-Oberfläche, B2) the question is a
    // chip in the capture sheet rather than a checkbox in a title prompt. The
    // rule is unchanged: it appears only when the database names a reachable
    // list, and it starts ON — choosing a list already is the decision; the
    // chip exists so a single task can stay in the vault.
    const capture = stripComments(readFileSync(join(SRC, "components/TaskCaptureSheet.tsx"), "utf8"));
    expect(tasks).toMatch(/providerListLabel\(promotionAdapter, taskDb\)/);
    expect(capture).toMatch(/\{providerList && \(/);
    expect(capture).toMatch(/const \[atProvider, setAtProvider\] = useState\(true\)/);
    expect(capture).toMatch(/onSubmit\(result, providerList !== null && atProvider\)/);
    // Sent, but never awaited before the task shows (issue 119): the note is
    // the task, the provider's answer only adds the link.
    expect(tasks).toMatch(/if \(alsoAtProvider\) \{\s*void sendTaskToProviderList\(/);
    expect(tasks).not.toMatch(/await sendTaskToProviderList\(promotionAdapter, taskDb, res\.notePath, result\.title/);
  });

  it("lets the phone SET the list, not only read it", () => {
    // Without this row the choice would be desktop-only, and a phone-created
    // database could never send anything anywhere.
    expect(sheet).toMatch(/onClick=\{pickTaskList\}/);
    expect(sheet).toMatch(/resolveTaskListName\(config, usable\)/);
    // Same gate as the desktop: a task list belongs to a TASK database.
    expect(sheet).toMatch(/resolveTaskCompletionModel\(config\)/);
  });
});

describe("desktop rules the phone had never been given (finding 2026-08-19)", () => {
  const read = (rel: string) => stripComments(readFileSync(join(SRC, ...rel.replace("src/", "").split("/")), "utf8"));

  // A systematic sweep after P1 turned up several fixes that carry a dated
  // reason on the desktop and no counterpart here. These pin the ones that were
  // pure wiring, so the gap cannot silently reopen.

  it("counts the file connection as a usable binding when repairing accounts", () => {
    // Without it the merge never finds a candidate that HOLDS the files
    // service, so it is free to hand that service to a record this device
    // cannot open.
    const repair = read("src/services/accountRepair.ts");
    expect(repair).toMatch(/accountRepairBindingKey\("files"/);
    expect(repair, "asks the shared rule, not a second copy").toMatch(/resolveMobileFileAccess/);
  });

  it("does not call a legacy cleanup done when the shared document was never read", () => {
    // "Nothing to remove" and "nothing could be looked at" are different
    // answers; conflating them cleared a warning that had proven nothing.
    const sync = read("src/services/mobileSettingsSync.ts");
    expect(sync).toMatch(/if \(!result\.documentRead\)/);
    expect(sync).toMatch(/legacyEntriesCleanupUnread/);
    expect(sync, "and only then drops the finding").toMatch(/clearLegacyClient/);
  });

  it("clears the mailbox token when one sign-in takes over the account", () => {
    // Otherwise the mail token is exactly the second copy that keeps
    // refreshing on the side — the arrangement stage B exists to end.
    const login = read("src/services/accountSignIn.ts");
    expect(login).toMatch(/forgetGraphMailRuntime\(vaultId, existing\)/);
    expect(login).toMatch(/replaceProtectedSlot\(accountCredentialStore, \[mailSecretKey\(vaultId, existing\), legacyMailSecretKey\(vaultId, existing\)\], previous \?\? null, \{ \.\.\.previous, refreshToken: "" \}\)/);
  });

  it("says whether restoring a mass deletion worked", () => {
    // The user chose "restore" — going quiet means believing the files are
    // back while the deletions still stand.
    // One question for both workers since release 0.9.0 (A4): the sync
    // service hands the plain and the workspace worker to it.
    const sync = read("src/services/syncService.ts");
    expect(sync).toMatch(/w\.onMassDeletionPending = \(info\) => askMassDeletion\(w, info\)/);
    expect(sync).toMatch(/encrypted\.onMassDeletionPending = \(info\) => askMassDeletion\(encrypted, info\)/);
    const shared = stripComments(readFileSync(join(SRC, "../../../packages/ui/src/lib/massDeletionQuestion.ts"), "utf8"));
    expect(shared).toMatch(/massDeleteRestored/);
    expect(shared).toMatch(/massDeleteRestoreFailed/);
  });

  it("tells a configured-but-unreachable file provider apart from no sync", () => {
    // The decision moved into one pure rule (review of plan "Verbinden", finding 3), which the start asks.
    expect(read("src/services/syncService.ts")).toMatch(/mobileSyncStart\(/);
    expect(read("src/services/fileSyncAccess.ts")).toMatch(/filesNoAccess/);
    const cards = read("src/services/cloudAccountCards.ts");
    expect(cards, "and the card stops claiming a connection").toMatch(/resolveMobileFileAccess/);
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
 * from source. The rule is a relation, not a value: native >= app.
 */
describe("the request timeout hierarchy", () => {
  const appMs = (() => {
    const src = readFileSync(join(SRC, "services", "syncService.ts"), "utf8");
    const m = /MOBILE_REQUEST_TIMEOUT_MS\s*=\s*([\d_]+)/.exec(src);
    expect(m, "MOBILE_REQUEST_TIMEOUT_MS not found").not.toBeNull();
    return Number(m![1].replace(/_/g, ""));
  })();

  it("has an app-side bound at all", () => {
    expect(appMs).toBeGreaterThan(0);
  });

  it("gives Android at least as long as the app waits", () => {
    const java = readFileSync(
      join(SRC, "..", "android", "app", "src", "main", "java", "com", "plainva", "app", "WebDavHttpPlugin.java"),
      "utf8",
    );
    const m = /\.readTimeout\((\d+),\s*TimeUnit\.SECONDS\)/.exec(java);
    expect(m, "readTimeout not found").not.toBeNull();
    expect(
      Number(m![1]) * 1000,
      "Android would abort while the app is still waiting; the user then sees the transport's words, not ours",
    ).toBeGreaterThanOrEqual(appMs);
  });

  it("gives iOS at least as long as the app waits", () => {
    const swift = readFileSync(join(SRC, "..", "ios", "App", "App", "WebDavHttpPlugin.swift"), "utf8");
    const m = /timeoutIntervalForRequest\s*=\s*(\d+)/.exec(swift);
    expect(m, "timeoutIntervalForRequest not found").not.toBeNull();
    expect(
      Number(m![1]) * 1000,
      "iOS would abort while the app is still waiting; the user then sees the transport's words, not ours",
    ).toBeGreaterThanOrEqual(appMs);
  });

  it("bounds abandoned native calls beyond their per-read timeout on both platforms", () => {
    const java = readFileSync(join(SRC, "..", "android", "app", "src", "main", "java", "com", "plainva", "app", "WebDavHttpPlugin.java"), "utf8");
    const swift = readFileSync(join(SRC, "..", "ios", "App", "App", "WebDavHttpPlugin.swift"), "utf8");
    const android = /\.callTimeout\((\d+),\s*TimeUnit\.MINUTES\)/.exec(java);
    const ios = /timeoutIntervalForResource\s*=\s*(\d+)/.exec(swift);
    expect(android, "OkHttp defaults to an unbounded call without an explicit total timeout").not.toBeNull();
    expect(ios, "the native operation must finish even after JavaScript discards its result").not.toBeNull();
    expect(Number(android![1]) * 60_000).toBeGreaterThan(appMs);
    expect(Number(ios![1]) * 1000).toBeGreaterThan(appMs);
    expect(Number(android![1]) * 60).toBe(Number(ios![1]));
  });

  it("keeps both shells on the same number", () => {
    // The plan named only iOS. Android carried the identical 60 s, and fixing
    // one shell alone is exactly the asymmetry the parity rule exists to stop.
    const java = readFileSync(
      join(SRC, "..", "android", "app", "src", "main", "java", "com", "plainva", "app", "WebDavHttpPlugin.java"),
      "utf8",
    );
    const swift = readFileSync(join(SRC, "..", "ios", "App", "App", "WebDavHttpPlugin.swift"), "utf8");
    const android = Number(/\.readTimeout\((\d+),\s*TimeUnit\.SECONDS\)/.exec(java)![1]);
    const ios = Number(/timeoutIntervalForRequest\s*=\s*(\d+)/.exec(swift)![1]);
    expect(android).toBe(ios);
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
  const screen = readFileSync(join(SRC, "screens", "NoteScreen.tsx"), "utf8");
  const chromeStart = screen.indexOf('className={`m-note-chrome');
  const editorStart = screen.indexOf("<EditorHost", chromeStart);

  it("the chrome closes directly before the editor", () => {
    expect(chromeStart).toBeGreaterThan(-1);
    expect(editorStart).toBeGreaterThan(chromeStart);
    expect(screen.slice(chromeStart, editorStart)).toMatch(/<\/div>\s*\{doc !== null && \(\s*$/);
  });

  it("every hint above the text is inside it", () => {
    const chrome = screen.slice(chromeStart, editorStart);
    for (const hint of ["<CommentOperationStatus", "{draft && (", "{managedIndex && (", "{staleSince && (", "{parked && !suggesting", "{suggesting && ("]) {
      expect(chrome, `${hint} must render inside .m-note-chrome`).toContain(hint);
    }
    // …and none of them a second time after it, outside the sheet that repeats the status on purpose.
    expect(screen.slice(editorStart)).not.toMatch(/\{parked && !suggesting/);
  });

  it("the chrome has a ground of its own, so a rounded hint does not let the note through", () => {
    const css = readFileSync(join(SRC, "mobile.css"), "utf8");
    expect(css).toMatch(/\.m-note-chrome \{[^}]*background: var\(--surface\);/);
  });
});

describe("a name the phone invents follows the app's language (issue 105)", () => {
  // The desktop ASKS for a name; the phone invents one, and for a year it
  // invented "Notiz 1" in every language. A German file name in an English
  // vault is not a cosmetic slip: it is the file, forever, on disk.
  const services = readdirSync(join(SRC, "services"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => [f, stripComments(readFileSync(join(SRC, "services", f), "utf8"))] as const);

  it("the new note takes its name from the catalog", () => {
    const vault = services.find(([f]) => f === "vaultService.ts")![1];
    expect(vault).toContain('i18n.t("mobile.newNoteName"');
  });

  it("no service builds a user-visible name out of a German word", () => {
    // Only names that BECOME something — a file, a title, a folder. A German
    // `defaultValue:` is a fallback for a missing key and stays legitimate.
    const offenders: string[] = [];
    for (const [file, source] of services) {
      for (const [line] of source.matchAll(/`(?:Notiz|Ordner|Neue[rs]?|Unbenannt|Aufgabe|Datenbank|Vorlage)[ _]\$\{[^}]*\}`/g)) {
        offenders.push(`${file}: ${line}`);
      }
    }
    expect(
      offenders,
      `these invent a German name in every language — use a catalog key: ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});

describe("the system's assistant reaches the app on the phone (AI harness P4.7)", () => {
  const read = (...rel: string[]) => stripComments(readFileSync(join(SRC, ...rel), "utf8"));
  const service = read("services", "intentService.ts");

  // @parity-mobile ai-system-intents
  it("is started with the app, caught up on every return and written as the app leaves", () => {
    // Started with the app, from a chunk of its own after the start (performance plan L5).
    // The import is bounded (`loadPart`, package B1b); what matters is that the service starts with the app.
    expect(read("main.tsx")).toMatch(/(?:loadPart\(\(\) => )?import\("\.\/services\/intentService"\)\)?\.then\(\(\{ initIntentService \}\) => initIntentService\(\)/);
    const lifecycle = read("services", "appLifecycle.ts");
    const front = lifecycle.slice(lifecycle.indexOf("export function onAppForeground"), lifecycle.indexOf("export function onAppBackground"));
    const back = lifecycle.slice(lifecycle.indexOf("export function onAppBackground"));
    // Redeem and write on return; write — not debounced — on the way out, because the list is read while the app is closed.
    expect(front).toMatch(/(?:loadPart\(\(\) => )?import\("\.\/intentService"\)\)?\.then\(\(m\) => m\.catchUpIntents\(\)\)/);
    expect(back).toMatch(/(?:loadPart\(\(\) => )?import\("\.\/intentService"\)\)?\.then\(\(m\) => m\.refreshIntentDirectory\(\)\)/);
    expect(service).toMatch(/await redeemIntentOrders\(\);\s*await refreshIntentDirectory\(\);/);
  });

  it("hears a saved note by the event the save raises", () => {
    // The listener names the event as a string, so that the service does not pull the vault in at startup.
    expect(read("services", "vaultService.ts")).toMatch(/export const NOTE_INDEXED_EVENT = "m-note-indexed";/);
    expect(service).toContain('"m-note-indexed"');
    // …and the folder rules by the event their screen raises after saving them.
    expect(read("screens", "AiPolicyScreen.tsx")).toMatch(/dispatchEvent\(new CustomEvent\("m-ai-policy-changed"\)\)/);
    expect(service).toContain('"m-ai-policy-changed"');
  });

  it("asks the privacy gate with the assistant as a cloud that may use the internet", () => {
    expect(service).toMatch(/SYSTEM_ASSISTANT: EgressRecipient = \{ kind: "cloud", provider: "system-assistant", model: "" \}/);
    expect(service).toMatch(/SYSTEM_ASSISTANT_RUN = \{ recipient: SYSTEM_ASSISTANT, webTools: true \}/);
    // One gate: the directory asks the core's rules, it does not read a rule itself.
    expect(service).toMatch(/gateDecision\(effectivePolicy\(path, notePolicyFrom\(/);
  });

  it("writes what was dictated through the paths the app's own surfaces use", () => {
    // The journal's planned entry (idempotent), the task database's creator, the provider's list after the note.
    expect(service).toMatch(/appendPlannedJournalEntry\(vault, \{/);
    const created = service.indexOf("createTaskInDatabase({");
    const sent = service.indexOf("sendTaskToProviderList(");
    expect(created).toBeGreaterThan(-1);
    expect(sent, "the note is the deliverable and must exist first").toBeGreaterThan(created);
    // No write of its own into the vault: every change goes through one of the two.
    expect(service).not.toMatch(/files\.writeTextFile\(/);
  });

  it("offers its one switch only where the platform has such an assistant", () => {
    const section = read("components", "MobileSystemAssistantSection.tsx");
    expect(section).toMatch(/if \(!systemIntentsAvailable\(\)\) return null;/);
    expect(read("screens", "AiSettingsScreen.tsx")).toMatch(/\{settings\.enabled && <MobileSystemAssistantSection session=\{session\} \/>\}/);
    expect(read("platform", "intentBridge.ts")).toMatch(/Capacitor\.getPlatform\(\) === "ios" \? nativeBridge : null/);
  });
});

/**
 * Opening and going back slide the column (F5), on the spatial duration since
 * TestFlight 2026-11-02 ("too quick to follow"). "Animations off" and the
 * system's reduced motion stay the way out: the duration is a token, and both
 * switches collapse that token in tokens.css.
 */
describe("the page change runs on a motion token that the motion switches collapse", () => {
  const css = stripComments(readFileSync(join(SRC, "mobile.css"), "utf8"));
  const tokens = stripComments(readFileSync(join(SRC, "..", "..", "..", "packages", "ui", "src", "styles", "tokens.css"), "utf8"));

  it("push and pop animate on --dur-3", () => {
    for (const kind of ["push-0", "push-1", "pop-0", "pop-1"]) {
      expect(css).toMatch(new RegExp(`\\.m-col\\.is-nav-${kind} \\{ animation: m-nav-${kind} var\\(--dur-3\\) var\\(--ease-spatial\\); \\}`));
    }
  });

  it("\"Animations off\" and reduced motion collapse --dur-3", () => {
    const off = /:root\[data-motion="off"\] \{([^}]*)\}/.exec(tokens);
    expect(off, "the motion-off block").not.toBeNull();
    expect(off![1]).toMatch(/--dur-3: 0\.01ms;/);
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="on"\]\) \{([^}]*)\}/.exec(tokens);
    expect(reduced, "the reduced-motion block").not.toBeNull();
    expect(reduced![1]).toMatch(/--dur-3: 0\.01ms;/);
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
  const css = readFileSync(join(SRC, "mobile.css"), "utf8");

  it("reads the environment value exactly once, in the token", () => {
    const uses = css.split("\n").filter((line) => line.includes("env(safe-area-inset-top"));
    expect(uses.map((line) => line.trim())).toEqual(["--m-safe-top: env(safe-area-inset-top, 0px);"]);
  });

  it("a note bar tucked away for writing keeps the inset as a spacer (TestFlight 2026-11-03)", () => {
    const rules = [...stripComments(css).matchAll(/([^{}]*\.m-note-chrome\.is-tucked[^{}]*)\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
    const own = rules.find((r) => r.selector === ".m-note-chrome.is-tucked");
    expect(own, "the tucked chrome rule").toBeDefined();
    // The block itself never leaves the flow: only its content does.
    expect(own!.body).not.toMatch(/display:\s*none/);
    expect(own!.body).toMatch(/padding-top:\s*var\(--m-header-safe-top, var\(--m-safe-top\)\)/);
    expect(rules.some((r) => r.selector === ".m-note-chrome.is-tucked > *" && /display:\s*none/.test(r.body))).toBe(true);
  });

  it("is what the app bar, the rail and the share notice keep clear of", () => {
    expect(css).toMatch(/--m-header-safe-top: var\(--m-safe-top\);/);
    expect(css).toMatch(/\.m-share-notice \{[^}]*var\(--m-safe-top\)/);
    expect(css).toMatch(/\.m-tabbar--rail \{[^}]*var\(--m-safe-top\)/s);
  });

  it("no screen sets the inset inline either", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && readFileSync(full, "utf8").includes("safe-area-inset-top")) offenders.push(name);
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });

  it("the find panel takes the note out of the floating-bar mode", () => {
    const screen = readFileSync(join(SRC, "screens", "NoteScreen.tsx"), "utf8");
    expect(screen).toMatch(/const readerOverlay = [^;]*&& !finding;/);
    expect(screen).toContain("onFindPanelChange={setFinding}");
    // So does the notice that part of the note is read as text (L14): the floating controls covered it.
    expect(screen).toMatch(/const readerOverlay = [^;]*&& !readAsText &&/);
    expect(screen).toContain("onReadAsTextChange={setReadAsText}");
  });
});
