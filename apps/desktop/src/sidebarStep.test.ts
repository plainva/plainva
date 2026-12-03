import { describe, it, expect } from "vitest";
import { code, styles } from "@plainva/ui/testing/sourceFacts";
import {
  clampPeekSideWidth, columnWidth, PEEK_SIDE_DEFAULT, PEEK_SIDE_MIN, readPeekSideWidth, RIGHT_SIDEBAR_DEFAULT,
  RIGHT_SIDEBAR_LEGACY_DEFAULT, rightSidebarWidthFrom, sidebarStepFor, SIDEBAR_STEP_COMPACT, SIDEBAR_STEP_MINIMAL, writePeekSideWidth,
} from "./lib/sidebarStep";

const APP_CSS = "apps/desktop/src/App.css";
/** Whether the winning `overflow-y` of a rule is `scroll`, written longhand or as the second value of `overflow`. */
const scrollsY = (value: string | undefined) => value === "scroll" || /^overflow: (scroll|\S+ scroll)$/.test(value ?? "");

/**
 * The step is the COLUMN's (finding 2026-10-06).
 *
 * The same note showed two layouts — name beside the value, name above it —
 * and the difference was the scrollbar: the step was read from the content
 * box, which a classic scrollbar narrows by its 11 px, so a section that
 * opened and made the panel scroll tipped a 285-px column from "comfortable"
 * into "compact". These tests pin the three halves of the fix: what is
 * measured, that nothing reads the content box, and that the room for the
 * scrollbar is always there.
 */
describe("the step follows the column, not its content", () => {
  it("reads the border box: a scrollbar inside the panel does not change the width that counts", () => {
    // A 285-px column. With a scrollbar its CONTENT is 274 px wide — below the
    // threshold. The column itself is not.
    const column = { getBoundingClientRect: () => ({ width: 285 }) as DOMRect };
    expect(sidebarStepFor(columnWidth(column))).toBe("comfortable");
    expect(sidebarStepFor(285 - 11), "what the old measurement saw").toBe("compact");
  });

  it("no measurement of the step reads a content box", () => {
    // Asked of the step's own file: a word in a comment is no read.
    const step = code("apps/desktop/src/lib/sidebarStep.ts");
    for (const name of ["contentRect", "contentBoxSize", "clientWidth"]) {
      expect(step.usesOf(name).map((u) => u.where), `the step is measured on the border box: ${name} is the content box, which a scrollbar narrows`).toEqual([]);
    }
  });

  it("the right panel and the peek column reserve their scrollbar's room at all times", () => {
    const css = styles(APP_CSS);
    for (const selector of [".pv-side-right", ".pv-peek-side-scroll"]) {
      const at = css.rulesFor(selector).map((r) => `${APP_CSS}:${r.line}`).join(", ") || "no rule";
      expect(scrollsY(css.decl(selector, "overflow-y")), `${selector} scrolls on y at all times, so the scrollbar's room is always there (${at})`).toBe(true);
    }
    // ... and the component does not take it back with an inline `auto`.
    const panel = code("apps/desktop/src/components/RightSidebar.tsx");
    expect(panel.usesOf("overflowY").map((u) => u.where), "the right sidebar does not set an overflowY of its own: it would take the reserved room back").toEqual([]);
  });

  it("one mechanism: no container query answers the question a second time", () => {
    // A rule at 220 px stacked the rows on its own terms beside the step.
    const css = styles(APP_CSS);
    const where = css.rulesFor(".pv-props", null).map((r) => `${APP_CSS}:${r.line}`).join(", ") || "no rule";
    expect(css.decl(".pv-props", "container-type", null), `.pv-props is no container: the step decides the stacking, not a container query (${where})`).toBeUndefined();
    const at220 = css.rules.filter((r) => r.at.some((a) => /@container[^(]*\(\s*max-width:\s*220px\s*\)/.test(a)));
    expect(at220.map((r) => `${APP_CSS}:${r.line} ${r.selectors[0]}`), "no @container (max-width: 220px) rule stacks the rows beside the step").toEqual([]);
  });

  it("no rule insets 'the last child of a section' — collapsed, that is the head", () => {
    const css = styles(APP_CSS);
    const rules = css.rules.filter((r) => r.selectors.some((s) => /\.pv-side-section\s*>\s*div:last-child/.test(s)));
    expect(rules.map((r) => `${APP_CSS}:${r.line} ${r.selectors.join(", ")}`), "no rule insets the last child of a section: collapsed, that child is the head").toEqual([]);
  });
});

/**
 * The default width (decision E2, 2026-10-06): 300 px instead of 250 — the
 * comfortable step. "A chosen width is kept" needs a way to tell a choice from
 * the old default, which the panel wrote back on every start.
 */
describe("the right panel's width for a window", () => {
  const MIN = 200;
  const MAX = 600;

  it("a window without a stored width opens at the new default, in the comfortable step", () => {
    expect(rightSidebarWidthFrom(null, false, MIN, MAX)).toBe(RIGHT_SIDEBAR_DEFAULT);
    expect(RIGHT_SIDEBAR_DEFAULT).toBe(300);
    expect(sidebarStepFor(RIGHT_SIDEBAR_DEFAULT)).toBe("comfortable");
  });

  it("a stored old default nobody chose follows to the new one", () => {
    expect(rightSidebarWidthFrom(String(RIGHT_SIDEBAR_LEGACY_DEFAULT), false, MIN, MAX)).toBe(RIGHT_SIDEBAR_DEFAULT);
  });

  it("a width somebody dragged is kept — the old default included, once it is marked as a choice", () => {
    expect(rightSidebarWidthFrom("250", true, MIN, MAX)).toBe(250);
    expect(rightSidebarWidthFrom("412", false, MIN, MAX)).toBe(412);
    expect(rightSidebarWidthFrom("210", false, MIN, MAX)).toBe(210);
  });

  it("garbage and widths outside the limits fall back to the default", () => {
    for (const stored of ["", "nope", "50", "9000", "NaN"]) {
      expect(rightSidebarWidthFrom(stored, true, MIN, MAX), stored).toBe(RIGHT_SIDEBAR_DEFAULT);
    }
  });
});

/**
 * The three named steps of the right sidebar (plan P3). Naming them is the
 * point: every surface degrades at the SAME two widths, so the result can be
 * described in one table instead of "it depends on the section".
 */
describe("sidebarStepFor", () => {
  it("keeps the comfortable layout at and above 280 px", () => {
    expect(sidebarStepFor(600)).toBe("comfortable");
    expect(sidebarStepFor(SIDEBAR_STEP_COMPACT)).toBe("comfortable");
  });

  it("switches to compact just below 280 px", () => {
    expect(sidebarStepFor(SIDEBAR_STEP_COMPACT - 1)).toBe("compact");
    expect(sidebarStepFor(SIDEBAR_STEP_MINIMAL)).toBe("compact");
  });

  it("switches to minimal below 232 px", () => {
    expect(sidebarStepFor(SIDEBAR_STEP_MINIMAL - 1)).toBe("minimal");
    // The panel cannot be dragged below 200 px, so this is the floor in practice.
    expect(sidebarStepFor(200)).toBe("minimal");
  });

  it("has no gap and no overlap between the steps", () => {
    const seen = new Set<string>();
    for (let w = 150; w <= 600; w++) seen.add(sidebarStepFor(w));
    expect([...seen].sort()).toEqual(["comfortable", "compact", "minimal"]);
  });
});

describe("peek window properties column (2026-09-04)", () => {
  it("never drops below the minimal step and never takes more than half the window body", () => {
    expect(clampPeekSideWidth(100, 1000)).toBe(PEEK_SIDE_MIN);
    expect(clampPeekSideWidth(300, 1000)).toBe(300);
    expect(clampPeekSideWidth(900, 1000)).toBe(500);
    // A tiny window still leaves the column its floor — the note pane yields.
    expect(clampPeekSideWidth(300, 400)).toBe(PEEK_SIDE_MIN);
  });

  it("remembers the width and falls back to the default for garbage", () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(readPeekSideWidth(storage)).toBe(PEEK_SIDE_DEFAULT);
    writePeekSideWidth(333.6, storage);
    expect(readPeekSideWidth(storage)).toBe(334);
    m.set("plainva-peek-side-width", "nope");
    expect(readPeekSideWidth(storage)).toBe(PEEK_SIDE_DEFAULT);
    m.set("plainva-peek-side-width", "50");
    expect(readPeekSideWidth(storage)).toBe(PEEK_SIDE_DEFAULT);
  });
});
