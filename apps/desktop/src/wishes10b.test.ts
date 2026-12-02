// @vitest-environment jsdom
import ts from "typescript";
import { code, styles, type Facts } from "@plainva/ui/testing/sourceFacts";
import { afterEach, describe, expect, it } from "vitest";
import {
  fillAllDayRoom,
  forgetFreshNote,
  getShowWeekNumbers,
  isFreshNote,
  isoWeekLabel,
  markFreshNote,
  parkTemplateCaret,
  consumePendingTemplateCaret,
  planAllDayRows,
  resetFreshNotesForTests,
  setShowWeekNumbers,
  SHOW_WEEK_NUMBERS_KEY,
  weekNumbersShown,
  WIKI_LINK_HOVER_STYLE,
  WIKI_LINK_STYLE,
  WIKI_LINK_UNRESOLVED_STYLE,
} from "@plainva/ui";

/**
 * The wishes package (plan Wiederaufnahme, step 10b, 2026-10-19): the shared
 * building blocks both shells draw from. Each rule lives once in the ui
 * package; these tests hold what it answers.
 */

const UI = "packages/ui/src/";
const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** The declarations the stylesheet gives a selector at top level, later ones winning (inside an at-rule such as the hover media query when `at` says which). */
function cssBlock(file: string, selector: string, at?: RegExp): Record<string, string> {
  const rules = styles(file).rulesFor(selector, at);
  expect(rules.length, `no rule for ${selector} in ${file}`).toBeGreaterThan(0);
  return Object.fromEntries(rules.flatMap((r) => r.decls.map(([p, v]) => [p, v] as const)));
}
/** Whether any rule of the stylesheet declares the property with the value. */
const declares = (file: string, prop: string, value: string): boolean => styles(file).rules.some((r) => r.decls.some(([p, v]) => p === prop && v === value));
/** The facts of an attribute's value (a style object kept in a same-file constant is followed). */
function attrFacts(f: Facts, el: ReturnType<Facts["element"]>, name: string): Facts {
  const init = el.attr(name)?.initializer;
  expect(init, `${el.where}: ${name} is set`).toBeDefined();
  let node: ts.Node = init!;
  if (ts.isJsxExpression(node) && node.expression) node = node.expression;
  if (ts.isIdentifier(node)) {
    const named = f.declarations().find((d) => d.name === (node as ts.Identifier).text);
    if (named) return named.init;
  }
  return f.within([{ rel: el.rel, file: el.file, node }]);
}
const asCss = (style: Record<string, string>) => Object.fromEntries(Object.entries(style).map(([k, v]) => [kebab(k), v]));

describe("links: one look per device choice (wish 1, then the maintainer's setting of 2026-10-23)", () => {
  const ui = `${UI}styles/ui.css`;

  it("draws the reading views' link with the editor's values", () => {
    // The maintainer asked that the live-preview link look the same as in
    // reading mode: ui.css carries the same declarations as the editor theme.
    expect(cssBlock(ui, ".pv-wiki-link")).toEqual(asCss(WIKI_LINK_STYLE));
    expect(cssBlock(ui, ".pv-wiki-link:hover", /hover: hover/)).toEqual(asCss(WIKI_LINK_HOVER_STYLE));
    expect(cssBlock(ui, ".pv-wiki-link--unresolved")).toEqual(asCss(WIKI_LINK_UNRESOLVED_STYLE));
    expect(cssBlock(ui, ".pv-wiki-link--unresolved:hover", /hover: hover/)).toEqual(asCss(WIKI_LINK_UNRESOLVED_STYLE));
  });

  it("is underlined by default, as up to 0.8.5, and the tint is one choice of four", () => {
    expect(WIKI_LINK_STYLE.textDecoration).toBe("var(--wiki-link-decoration)");
    expect(WIKI_LINK_HOVER_STYLE.textDecoration).toBe("underline");
    expect(WIKI_LINK_UNRESOLVED_STYLE.textDecoration).toBe("underline dashed");
    const colors = `${UI}styles/base-colors.css`;
    for (const [prop, value] of [["--wiki-link-bg", "transparent"], ["--wiki-link-weight", "inherit"], ["--wiki-link-decoration", "underline"], ["--web-link-decoration", "underline"]]) {
      expect(declares(colors, prop, value), `base-colors.css declares ${prop}: ${value}`).toBe(true);
    }
    // Each choice only moves tokens, and never in high contrast.
    for (const choice of ['[data-link-note="tint"]', '[data-link-note="color"]', '[data-link-note="subtle"]', '[data-link-web="color"]']) {
      expect(styles(ui).has(`html:not([data-theme-name="high-contrast"])${choice}`), `ui.css has the rule of the link choice ${choice}`).toBe(true);
    }
    expect(cssBlock(ui, 'html:not([data-theme-name="high-contrast"])[data-link-note="tint"]')["--wiki-link-decoration"]).toBe("none");
    const hc = `${UI}themes/high-contrast.css`;
    expect(declares(hc, "--wiki-link-bg", "transparent"), "high contrast keeps the link background transparent").toBe(true);
    expect(declares(hc, "--wiki-link-decoration", "underline"), "high contrast keeps links underlined").toBe(true);
  });

  it("gives every surface that draws a wiki link the one look", () => {
    const reader = code("apps/desktop/src/components/MarkdownReader.tsx");
    expect(reader.stringsWhere("pv-wiki-link--unresolved").length, `the reader marks an unresolved link — ${reader.where}`).toBeGreaterThan(0);
    expect(reader.stringsWhere(/(^| )pv-wiki-link( |$)/).length, `the reader draws a link with the one look — ${reader.where}`).toBeGreaterThan(0);
    const card = code(`${UI}components/NoteCardBody.tsx`);
    expect(card.elementsWith({ className: "pv-wiki-link" }).length, `a note card draws a wiki link with the one look — ${card.where}`).toBeGreaterThan(0);
    expect(code(`${UI}components/MarkdownTheme.ts`).property(".cm-md-cell-link.pv-wiki-link", "WIKI_LINK_STYLE"), "a table cell's link takes the one look (MarkdownTheme)").toBe(true);
    expect(code(`${UI}components/WikiLinkPlugin.ts`).property(".cm-wiki-link.cm-wiki-link--note", "WIKI_LINK_STYLE"), "the editor's note link takes the one look (WikiLinkPlugin)").toBe(true);
  });
});

describe("wish 2: week numbers, one switch for every calendar", () => {
  afterEach(() => localStorage.clear());

  it("names the ISO week of a run of days", () => {
    // Monday 19 October 2026 is in week 43.
    const days = (from: number, n: number) => Array.from({ length: n }, (_, i) => new Date(2026, 9, from + i));
    expect(isoWeekLabel(days(19, 7), "Wk")).toBe("Wk 43");
    expect(isoWeekLabel(days(21, 1), "KW")).toBe("KW 43");
    // Three days across a Monday name both weeks.
    expect(isoWeekLabel(days(24, 3), "KW")).toBe("KW 43–44");
    // The year's edge: 31 December 2026 is a Thursday, still week 53.
    expect(isoWeekLabel([new Date(2026, 11, 31)], "Wk")).toBe("Wk 53");
    expect(isoWeekLabel([], "Wk")).toBe("");
  });

  it("is the sidebar calendar's old choice, kept under its old key", () => {
    expect(SHOW_WEEK_NUMBERS_KEY).toBe("plainva-calendar-show-weeks");
    localStorage.setItem(SHOW_WEEK_NUMBERS_KEY, "true");
    expect(getShowWeekNumbers()).toBe(true);
    let heard = 0;
    const listener = () => { heard += 1; };
    window.addEventListener("plainva-show-week-numbers-changed", listener);
    setShowWeekNumbers(false);
    window.removeEventListener("plainva-show-week-numbers-changed", listener);
    expect(getShowWeekNumbers()).toBe(false);
    expect(localStorage.getItem(SHOW_WEEK_NUMBERS_KEY)).toBe("false");
    expect(heard).toBe(1);
  });

  it("shows ISO weeks only where the week starts on Monday", () => {
    expect(weekNumbersShown(true, 1)).toBe(true);
    expect(weekNumbersShown(true, 0)).toBe(false);
    expect(weekNumbersShown(true, 6)).toBe(false);
    expect(weekNumbersShown(false, 1)).toBe(false);
  });

  it("is read by the sidebar calendar, the calendar tab and the phone's calendar", () => {
    for (const file of [
      "apps/desktop/src/components/CalendarWidget.tsx",
      "apps/desktop/src/components/pimcal/CalendarView.tsx",
      "apps/mobile/src/screens/PimCalendarScreen.tsx",
    ]) {
      const f = code(file);
      expect(f.calls("useShowWeekNumbers"), `${file} reads the one week-number switch — ${f.where}`).toBe(true);
      expect(f.renders("WeekNumbersToggle", { weekStart: true }), `${file} offers the toggle for a week that starts on a given day — ${f.where}`).toBe(true);
    }
    const widget = code("apps/desktop/src/components/CalendarWidget.tsx");
    expect(widget.uses("localStorage"), `the sidebar calendar keeps no switch of its own — ${widget.where}`).toBe(false);
  });
});

describe("wish 3: the all-day row, the same rule on both shells", () => {
  it("fills a day's room group by group, in the order the row draws them", () => {
    const status = ["away"];
    const appointments = ["fair", "lunch", "call"];
    const tasks = ["stamps"];
    expect(fillAllDayRoom([status, appointments, tasks], 3)).toEqual([["away"], ["fair", "lunch"], []]);
    expect(fillAllDayRoom([status, appointments, tasks], 9)).toEqual([status, appointments, tasks]);
    expect(fillAllDayRoom([status, appointments, tasks], 0)).toEqual([[], [], []]);
  });

  it("gives a phone day of seven entries four rows and a count", () => {
    // The phone draws no bars: its days only have their own entries.
    const plan = planAllDayRows({ laneCount: 0, bars: [], itemCounts: [7, 2, 1], expanded: false });
    expect(plan.days[0]).toEqual({ visibleItems: 4, hidden: 3 });
    const [status, appointments, tasks, overlay] = fillAllDayRoom([["home"], ["fair", "lunch"], ["a"], ["entry", "b", "c"]], plan.days[0].visibleItems);
    expect([status, appointments, tasks, overlay]).toEqual([["home"], ["fair", "lunch"], ["a"], []]);
  });

  it("is pinned on the phone and closed in the parity catalog", () => {
    const screen = code("apps/mobile/src/screens/PimCalendarScreen.tsx");
    const head = screen.element({ "data-testid": "pim-timegrid-head" });
    const style = attrFacts(screen, head, "style");
    for (const [prop, value] of [["position", "sticky"], ["top", 0], ["zIndex", "var(--z-m-bar)"], ["background", "var(--bg-primary)"]] as const) {
      expect(style.property(prop, value), `the grid's head stays pinned: ${prop} is ${value} — ${head.where}`).toBe(true);
    }
    expect(screen.elementsWith({ "data-testid": "pim-allday-more" }).length, `the all-day row has its "more" control — ${screen.where}`).toBeGreaterThan(0);
    expect(code(`${UI}lib/featureParity.ts`).saysExactly("calendar-all-day-row-limit"), "the all-day row limit is no open gap in the parity catalog").toBe(false);
  });
});

describe("wish 4: a note just created opens to be written in", () => {
  afterEach(() => resetFreshNotesForTests());

  it("is marked by every note that parks its caret, with or without a cursor marker", () => {
    parkTemplateCaret("Inbox/Note 1.md", "# Note 1\n", null);
    expect(isFreshNote("Inbox/Note 1.md")).toBe(true);
    expect(consumePendingTemplateCaret("Inbox/Note 1.md")).toBeNull();
    parkTemplateCaret("Inbox/Note 2.md", "# Note 2\n\n", 10);
    expect(isFreshNote("Inbox/Note 2.md")).toBe(true);
    expect(consumePendingTemplateCaret("Inbox/Note 2.md")).toEqual({ path: "Inbox/Note 2.md", offset: 10 });
  });

  it("lasts until it is forgotten, and only for that note", () => {
    markFreshNote("A.md");
    expect(isFreshNote("A.md")).toBe(true);
    expect(isFreshNote("B.md")).toBe(false);
    expect(isFreshNote(null)).toBe(false);
    forgetFreshNote("A.md");
    expect(isFreshNote("A.md")).toBe(false);
  });

  it("is asked by both shells, and marked where a note is built without a template", () => {
    const viewMode = code("apps/desktop/src/services/viewModeDefault.ts");
    const [fresh] = viewMode.callsOf("isFreshNote");
    expect(fresh, `the desktop asks isFreshNote when it picks a note's mode — ${viewMode.where}`).toBeDefined();
    // "live" is answered where isFreshNote HOLDS (read with its direction: `!`,
    // `&&` parts, an early return) — not merely somewhere near the call.
    const lives = viewMode.stringsWhere(/^live$/);
    expect(
      lives.filter((l) => viewMode.conditionsOf(l).some((c) => c.holds && c.test.calls("isFreshNote"))).map((l) => l.where),
      `a fresh note overrides the reading default and opens live — ${fresh.where}`,
    ).not.toHaveLength(0);
    const note = code("apps/mobile/src/screens/NoteScreen.tsx");
    const [phoneFresh] = note.callsOf("isFreshNote");
    expect(phoneFresh, `the phone asks isFreshNote when a note opens — ${note.where}`).toBeDefined();
    expect(note.functionsWhere((x) => x.calls("isFreshNote") && x.uses("defaultView")).length, `a fresh note opens to write, as the phone's default view "edit" does — ${phoneFresh.where}`).toBeGreaterThan(0);
    for (const file of ["apps/desktop/src/services/createNoteFromLink.ts", "apps/mobile/src/services/vaultService.ts"]) {
      const f = code(file);
      expect(f.calls("markFreshNote"), `${file} marks a note it builds without a template — ${f.where}`).toBe(true);
    }
    const shell = code("apps/desktop/src/AppShell.tsx");
    expect(shell.callCount("markFreshNote"), `the shell marks the two notes it builds without a template — ${shell.where}`).toBe(2);
  });
});

describe("wish 5: task boxes for a finger, and dates from the calendar", () => {
  it("grows the boxes only in the touch density", () => {
    const tokens = styles(`${UI}styles/tokens.css`);
    const TOUCH = '[data-density="touch"]';
    expect(tokens.decl(":root", "--md-task-size"), `the text box stays natural with a pointer — ${tokens.where(":root", "--md-task-size")}`).toBe("auto");
    expect(tokens.decl(":root", "--md-task-hit"), `the text box has no extra hit area with a pointer — ${tokens.where(":root", "--md-task-hit")}`).toBe("0px");
    expect(tokens.decl(":root", "--journal-taskbox-size"), `the journal's box is 15px with a pointer — ${tokens.where(":root", "--journal-taskbox-size")}`).toBe("15px");
    expect(tokens.decl(TOUCH, "--md-task-size"), `the text box grows under a finger — ${tokens.where(TOUCH, "--md-task-size")}`).toBe("22px");
    expect(tokens.decl(TOUCH, "--md-task-hit"), `the text box's hit area fills the touch size — ${tokens.where(TOUCH, "--md-task-hit")}`).toBe("calc((var(--touch-sm) - var(--md-task-size)) / 2)");
    expect(tokens.decl(TOUCH, "--journal-taskbox-size"), `the journal's box is 22px under a finger — ${tokens.where(TOUCH, "--journal-taskbox-size")}`).toBe("22px");
  });

  it("picks the day of a new task and of a date cell from the shared calendar on the phone", () => {
    const nativeDates = (f: Facts) =>
      f.elementsWith({ type: true }).filter((el) => {
        const init = el.attr("type")?.initializer;
        return !!init && f.within([{ rel: el.rel, file: el.file, node: init }]).stringsWhere(/^(date|datetime-local)$/).length > 0;
      }).map((el) => el.where);
    const capture = code("apps/mobile/src/components/TaskCaptureSheet.tsx");
    expect(capture.elementsWith({ testId: "task-capture-date" }).length, `a new task picks its day from the shared calendar — ${capture.where}`).toBeGreaterThan(0);
    expect(nativeDates(capture), "a new task has no native date input").toEqual([]);
    const cell = code("apps/mobile/src/screens/base/CellEditSheet.tsx");
    expect(cell.elementsWith({ testId: "cell-date" }).length, `a date cell picks its day from the shared calendar — ${cell.where}`).toBeGreaterThan(0);
    expect(nativeDates(cell), "a date cell has no native date input").toEqual([]);
  });
});
