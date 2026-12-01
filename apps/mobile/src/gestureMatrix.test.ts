import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, Facts, styles } from "../../desktop/src/test-sourceFacts";

/**
 * One gesture, one meaning — actually (S22).
 *
 * "Holding starts multi-select" was the stated rule, and inside ONE list it was
 * broken: holding a note began a selection while holding a folder or a database
 * opened that row's sheet. Which of the two you got depended on what happened
 * to be under the finger. Holding now opens what the row can do, everywhere,
 * and selecting several is the first NAMED entry of that sheet.
 *
 * Read from the syntax tree on purpose: this is about which handler a row is
 * wired to. A test with mocked rows would assert against its own wiring. The
 * questions name contracts — the hooks, the fields they hand out, test ids,
 * translation keys — never the locals of the file under test (stability plan
 * R18), so a renamed variable, a line break or props in another order leave
 * them green. See apps/desktop/src/test-sourceFacts.ts.
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));
const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
const read = (...p: string[]) => readFileSync(join(SRC, ...p), "utf8");
/** A file of the phone and its own parts. */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });

/** The facts of one node of a file the facts were read from. */
function sub(f: Facts, node: ts.Node): Facts {
  const root = f.roots.find((r) => r.file === node.getSourceFile()) ?? f.roots[0];
  return new Facts([{ rel: root.rel, file: root.file, node }]);
}

/** Whether the file draws `{name}` (a hook's element, say) as a child somewhere. */
function draws(f: Facts, names: string[]): boolean {
  return f.roots.some((r) => {
    let hit = false;
    const visit = (n: ts.Node) => {
      if (ts.isJsxExpression(n) && n.expression && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent)) && names.includes(n.expression.getText(r.file).replace(/\s+/g, ""))) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(r.node);
    return hit;
  });
}

/**
 * How a file reaches a field a hook hands out, whatever its locals are called:
 * `kit.field` for `const kit = hook(…)`, and the local of `const { field: x } = kit`
 * or `const { field } = hook(…)`.
 */
function hookField(f: Facts, hook: string, field: string): string[] {
  const out = new Set<string>(f.bindings(hook, field));
  for (const kit of f.bindings(hook)) {
    out.add(`${kit}.${field}`);
    for (const d of f.declarations()) {
      const decl = d.at.node as ts.VariableDeclaration;
      if (d.init.text !== kit || !ts.isObjectBindingPattern(decl.name)) continue;
      for (const el of decl.name.elements) {
        const key = el.propertyName ? el.propertyName.getText(d.at.file) : el.name.getText(d.at.file);
        if (key === field && ts.isIdentifier(el.name)) out.add(el.name.text);
      }
    }
  }
  return [...out];
}

/** The code a handler attribute runs: inline, or the local function it names. */
function handlerOf(f: Facts, value: ts.Node | undefined): Facts[] {
  if (!value) return [];
  const expr = ts.isJsxExpression(value) ? value.expression : value;
  if (!expr) return [];
  if (ts.isIdentifier(expr)) return f.declarations().filter((d) => d.name === expr.text).map((d) => d.init);
  return [sub(f, expr)];
}

describe("holding a row means the same on every kind of row", () => {
  // The row grammar of vault rows lives in one hook since the home screen's
  // full lists reuse it (plan Rückmeldungen 2026-10-24, E8); the file list
  // owns only the selection it names.
  const browse = M("lib/useFileRowSheet.tsx");
  const list = M("screens/BrowseScreen.tsx");
  /** The state that shows the row sheet (the one its grip closes). */
  const sheetSetters = () => browse.gatesOf("SheetGrip").map((g) => g.setter);

  it("a note row opens its sheet, like a folder and a database already did", () => {
    const holds = browse.callsOf("useLongPress");
    expect(holds.length, "the rows are held through useLongPress").toBeGreaterThan(0);
    for (const hold of holds) {
      const done = hold.args[0] ? sub(browse, hold.args[0]) : null;
      expect(!!done && sheetSetters().some((s) => done.calls(s)), `${hold.rel}:${hold.line}: the press must open the sheet`).toBe(true);
      // Holding must not silently begin a selection any more.
      expect(done!.calls("onSelectMany"), "holding must not silently begin a selection any more").toBe(false);
    }
  });

  it("selecting several is the sheet's first entry, and it is named", () => {
    // The sheet: what the state behind the grip shows.
    const gate = browse.gatesOf("SheetGrip")[0];
    expect(gate, "the row sheet is shown by a state of the hook").toBeTruthy();
    const sheets = browse.conditionals().filter((c) => c.test.text === gate.value && c.then.renders("SheetGrip")).map((c) => c.then);
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) {
      const many = sheet.elementsWith({ "data-testid": "sheet-select-many" });
      expect(many.length, "the entry must exist").toBeGreaterThan(0);
      const openAt = sheet.translations("mobile.sheetOpen").map((c) => c.node.pos);
      expect(Math.min(...many.map((m) => m.node.pos)), "and it must come before opening the row").toBeLessThan(Math.min(...openAt));
      expect(many.some((m) => m.inside().translates("mobile.selectMany"))).toBe(true);
      expect(many.some((m) => m.inside().calls("onSelectMany")), "it must actually start the selection").toBe(true);
    }
    // The file list hands its selection to the sheet: `onSelectMany` sets a state of the list.
    const setters = list.bindings("useState", 1);
    const handed = list.propertiesOf("onSelectMany").filter((p) => setters.some((s) => p.inside().calls(s)));
    expect(handed.length, "the file list hands its selection to the sheet").toBeGreaterThan(0);
  });

  it("is named in every language", () => {
    for (const lang of ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"]) {
      const d = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as {
        mobile?: Record<string, string>;
      };
      expect(d.mobile?.selectMany, `${lang} lacks mobile.selectMany`).toBeTruthy();
    }
  });
});

describe("a task row can be held too", () => {
  const tasks = M("screens/TasksScreen.tsx");
  // The sheet, the hold and the swipe list of a task row live in one hook since
  // the tasks tab and Today → Due both show tasks (E1, 2026-10-24).
  const kit = M("components/useTaskRowActions.tsx");
  const HOOK = "useTaskRowActions";
  /** Whether a press handler starts the hook's row press and shows the hook's sheet. */
  const pressesForSheet = (f: Facts, handler: Facts) =>
    hookField(f, HOOK, "startRowPress").some((start) => handler.callsOf(start).some((c) => hookField(f, HOOK, "setTaskSheet").some((set) => c.inside().calls(set))));

  it("both kinds of task row open the same sheet", () => {
    // The row's actions sat visibly ON it, so it deliberately had no sheet —
    // which left one list where holding did nothing.
    expect(kit.gatesOf("RowActionSheet").length, "the hook holds the sheet's state").toBeGreaterThan(0);
    const rows = tasks.elementsWith({ onPointerDown: true }).filter((e) => handlerOf(tasks, e.attr("onPointerDown")!.initializer).some((h) => pressesForSheet(tasks, h)));
    expect(rows.length, "the note-derived rows and the database rows").toBe(2);
    expect(kit.renders("RowActionSheet")).toBe(true);
    // The screen draws what the hook built.
    expect(draws(tasks, hookField(tasks, HOOK, "element"))).toBe(true);
  });

  it("a press that starts on the row's own controls is left alone", () => {
    // Same test the row itself uses to decide whether a tap was meant for it —
    // otherwise holding the promote chip would open the sheet behind it.
    const leftAlone = kit
      .conditionals()
      .filter((c) => c.test.calls("closest", "button,a,input,select,textarea,label"))
      .some((c) => ts.isReturnStatement(c.then.roots[0].node) || /^\{?\s*return;?\s*\}?$/.test(c.then.text));
    expect(leftAlone).toBe(true);
  });

  it("a task under Today → Due opens the same sheet and the same swipe (E1)", () => {
    const today = M("screens/TodayScreen.tsx");
    expect(today.calls(HOOK)).toBe(true);
    const rows = today.elementsWith({ onPointerDown: true }).filter((e) => handlerOf(today, e.attr("onPointerDown")!.initializer).some((h) => pressesForSheet(today, h)));
    expect(rows.length).toBeGreaterThan(0);
    // A tap opens, unless the hold already consumed the gesture.
    const clicked = hookField(today, HOOK, "rowPress").map((r) => `${r}.clicked`);
    expect(today.conditionals().some((c) => clicked.some((k) => c.test.calls(k)) && c.then.callsOf(/./).length > 0)).toBe(true);
    expect(draws(today, hookField(today, HOOK, "element"))).toBe(true);
  });

  it("a tap still opens, and is not swallowed by the hold", () => {
    const clicked = hookField(tasks, HOOK, "rowPress").map((r) => `${r}.clicked`);
    expect(
      tasks.conditionals().filter((c) => clicked.some((k) => c.test.calls(k))).length,
      "the two rows of 'All' and the planner row must check whether the hold already consumed the gesture",
    ).toBe(3);
  });

  it("a planner row is held and swiped like the rows of 'All'", () => {
    // The planner lists (B1) draw their rows through the shared TaskPlannerList;
    // the hold and the swipe are handed in, so Today and Inbox do not become
    // the one place where a row can only be tapped.
    const planners = tasks.elementsOf("TaskPlannerList");
    expect(planners.length).toBeGreaterThan(0);
    for (const planner of planners) {
      const props = handlerOf(tasks, planner.attr("rowProps")?.initializer);
      const held = props.flatMap((p) => p.propertiesOf("onPointerDown")).some((p) => pressesForSheet(tasks, p.inside()));
      expect(held, "the planner row is held into the same sheet").toBe(true);
      // The swipe takes the `swipe` part of the sheet's list (24.10.), not all of it.
      const wrap = handlerOf(tasks, planner.attr("wrapRow")?.initializer);
      const swipes = hookField(tasks, HOOK, "swipeActions");
      expect(wrap.some((w) => w.elementsOf("SwipeRow").some((s) => s.has("actions", (v) => swipes.some((name) => v.startsWith(`${name}(`))))), "the planner row swipes the swipe list").toBe(true);
    }
  });
});

describe("the written rule matches the code", () => {
  // Prose on purpose: these two pin what the comment and the design language
  // SAY, which is text by nature (stays text under R18).
  it("the swipe component no longer claims that holding selects", () => {
    const swipe = read("components", "SwipeRow.tsx");
    expect(swipe).toMatch(/holding opens the row's sheet/);
    expect(swipe, "the old rule must not stand unqualified").not.toMatch(
      /opens, swiping performs the row action, holding starts multi-select/,
    );
  });

  it("the design language says a sheet comes before a swipe", () => {
    // The doc used to state that a row carrying its own controls gets NO swipe
    // at all. That was the conclusion drawn from having no sheet — which is a
    // reason to build one, not to forgo the gesture.
    const dl = readFileSync(join(SRC, "..", "..", "..", "docs", "engineering", "Design_Language.md"), "utf8");
    expect(dl).toMatch(/needs its SHEET first/);
  });
});

/**
 * A horizontal drag on a calendar page means PAGING (plan Kalender,
 * Anker-Links, Dependabot 2026-09-10, P4) — the first page gesture of the
 * app, and it must mean the same on every calendar page and nothing else in
 * the calendar. Read from the syntax tree, like the rules above: the defect
 * this guards is a surface that wires the drag to something other than the
 * step its arrows take, or one that forgets the `touch-action` that lets the
 * WebView hand the drag over at all.
 */
describe("a horizontal drag on a calendar page means paging", () => {
  const cal = M("screens/PimCalendarScreen.tsx");
  const base = M("screens/base/BaseScreen.tsx");
  const css = () => styles("apps/mobile/src/mobile.css");
  const pager = (f: Facts) => f.elementsWith({ className: /(^|[\s`"'])m-pager(?![\w-])/ });

  it("the calendar area pages through the same step as its arrows", () => {
    const swipes = cal.callsOf("usePageSwipe");
    expect(swipes.length).toBeGreaterThan(0);
    for (const s of swipes) {
      const step = s.args[0];
      expect(!!step && ts.isIdentifier(step), "the page swipe takes the arrows' step function").toBe(true);
      // The arrows call that very step.
      for (const icon of ["ChevronLeft", "ChevronRight"]) {
        const arrows = cal.elementsWith({ onClick: true }).filter((e) => e.inside().renders(icon));
        expect(arrows.some((a) => a.has("onClick", (v) => v.includes(`${(step as ts.Identifier).text}(`))), `the ${icon} arrow takes the same step`).toBe(true);
      }
    }
    expect(pager(cal).length).toBeGreaterThan(0);
  });

  it("the database calendar pages through the same step as its head", () => {
    const swipes = base.callsOf("usePageSwipe");
    expect(swipes.length).toBeGreaterThan(0);
    expect(swipes.every((s) => !!s.args[0] && sub(base, s.args[0]).calls("stepCursor"))).toBe(true);
    // The head's arrows step with the same shared rule.
    expect(base.elementsWith({ onClick: (v) => /\bstepCursor\(/.test(v) }).length).toBeGreaterThanOrEqual(2);
    expect(pager(base).length).toBeGreaterThan(0);
  });

  it("the paging surface hands the vertical axis to the scroller", () => {
    expect(css().decl(".m-pager", "touch-action")).toBe("pan-y");
  });

  it("…and so does every scroller INSIDE it (finding 2026-09-19)", () => {
    // A scroll container re-enables panning for its content, so the pager's own
    // `pan-y` does not reach a drag that starts in the time grid. Zero
    // specificity on purpose: a handle's `touch-action: none` must still win.
    expect(css().decl(":where(.m-pager *)", "touch-action")).toBe("pan-y");
    expect(css().decl(".m-pager [data-no-page-swipe]", "touch-action")).toBe("auto");
    expect(css().decl(".m-pager [data-no-page-swipe] *", "touch-action")).toBe("auto");
  });

  it("a cancel is not a release, and the end reads no coordinates", () => {
    const hook = M("lib/usePageSwipe.ts", true);
    // The handlers the hook hands out: a cancel ends WITHOUT paging, a release with.
    // By the field names the hook hands them out under (its contract), whatever its locals are called.
    const handler = (name: string) => { const v = hook.returned(name)[0]; return v ? { init: v } : undefined; };
    const cancel = handler("onPointerCancel");
    const up = handler("onPointerUp");
    expect(cancel && up, "the hook hands out both handlers").toBeTruthy();
    const endsWith = (f: Facts, flag: "true" | "false") => f.callsOf(/./).filter((c) => c.callee !== "useCallback" && c.args.length === 1 && c.args[0].getText() === flag);
    const cancelEnds = endsWith(cancel!.init, "false");
    const upEnds = endsWith(up!.init, "true");
    expect(cancelEnds.length).toBeGreaterThan(0);
    expect(upEnds.length).toBeGreaterThan(0);
    // Both end through the same function…
    const finisher = cancelEnds[0].callee;
    expect(upEnds.some((c) => c.callee === finisher)).toBe(true);
    // …and the distance is the last MOVE's; an end event's clientX is zero on a cancel.
    const finish = hook.declarations().find((d) => d.name === finisher);
    expect(finish, "the end is a function of the hook").toBeTruthy();
    expect(finish!.init.uses("clientX")).toBe(false);
  });

  it("one gesture engine: the page swipe and the swipe row share the dead zone", () => {
    /** Whether a file imports that name from the shared gesture constants. */
    const importsSlop = (rel: string) => {
      const file = ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      return file.statements.some(
        (s) =>
          ts.isImportDeclaration(s) &&
          ts.isStringLiteral(s.moduleSpecifier) &&
          /(^|\/)gestureConstants$/.test(s.moduleSpecifier.text) &&
          !!s.importClause?.namedBindings &&
          ts.isNamedImports(s.importClause.namedBindings) &&
          s.importClause.namedBindings.elements.some((e) => (e.propertyName ?? e.name).text === "SWIPE_SLOP"),
      );
    };
    expect(importsSlop("lib/usePageSwipe.ts")).toBe(true);
    expect(importsSlop("components/SwipeRow.tsx")).toBe(true);
  });
});
