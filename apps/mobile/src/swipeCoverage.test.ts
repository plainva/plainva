import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, enclosing, Facts, literalOf, type ElementFact } from "@plainva/ui/testing/sourceFacts";

/** A file of the phone (stability plan R18: questions to the syntax tree, see packages/ui/src/testing/test-sourceFacts.ts). */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The facts of one node of a file the facts were read from. */
function sub(f: Facts, node: ts.Node): Facts {
  const root = f.roots.find((r) => r.file === node.getSourceFile()) ?? f.roots[0];
  return new Facts([{ rel: root.rel, file: root.file, node }]);
}
/** The nearest SwipeRow element (JSX or createElement) around a node, if any. */
const swipeAround = (f: Facts, node: ts.Node): ElementFact | undefined =>
  f
    .elementsOf("SwipeRow")
    .filter((s) => s.node !== node && s.node.pos <= node.pos && node.end <= s.node.end)
    .sort((x, y) => y.node.pos - x.node.pos)[0];
/** The value of a SwipeRow's `actions`, as an expression. */
const actionsOf = (row: ElementFact): ts.Expression | undefined => {
  const init = row.attr("actions")?.initializer;
  if (!init) return undefined;
  return ts.isJsxExpression(init) ? init.expression : (init as ts.Expression);
};
/** A property name by value (`a`, `"a"`, `["a"]`). */
const nameKey = (n: ts.PropertyName | undefined): string | undefined => {
  if (!n) return undefined;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isComputedPropertyName(n)) { const v = literalOf(n.expression); return typeof v === "string" ? v : undefined; }
  return undefined;
};
/** The key of an object member, by value. */
const keyOf = (p: ts.ObjectLiteralElementLike) => nameKey(p.name);
/** Whether a call is a `.map(…)` (`xs.map`, `xs?.map`, `xs["map"]`). */
const isMap = (n: ts.Node) => ts.isCallExpression(n) && ((ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "map") || (ts.isElementAccessExpression(n.expression) && literalOf(n.expression.argumentExpression) === "map"));

/** The modules whose row hooks hand out swipe lists, by hook name. */
const ROW_HOOKS: Record<string, string> = { useFileRowSheet: "lib/useFileRowSheet.tsx", useTaskRowActions: "components/useTaskRowActions.tsx" };

/**
 * Whether an expression hands a swipe row a SWIPE list: filtered for `swipe`,
 * picked by name, or a mail list built with nothing but `delete` — followed
 * through local functions and through the functions a row hook hands out
 * (whatever the screen calls them locally), both branches of a `?:`.
 */
function isSwipeList(f: Facts, expr: ts.Node, depth = 3): boolean {
  if (ts.isParenthesizedExpression(expr)) return isSwipeList(f, expr.expression, depth);
  if (ts.isConditionalExpression(expr)) return isSwipeList(f, expr.whenTrue, depth) && isSwipeList(f, expr.whenFalse, depth);
  const here = sub(f, expr);
  if (here.callsOf("filter").some((c) => c.args[0] !== undefined && sub(f, c.args[0]).uses("swipe"))) return true;
  if (here.calls("pickRowActions")) return true;
  if (here.callsOf("mailRowActions").some((c) => { const o = c.args[1]; return !!o && ts.isObjectLiteralExpression(o) && o.properties.length > 0 && o.properties.every((p) => keyOf(p) === "delete"); })) return true;
  if (depth === 0) return false;
  // Follow the functions it calls: local ones, and those a row hook hands out.
  const hooks = Object.entries(ROW_HOOKS).filter(([hook]) => f.calls(hook));
  for (const call of here.callsOf(/./)) {
    const name = call.callee.split(".").pop()!;
    for (const d of f.declarations().filter((x) => x.name === name)) if (isSwipeList(f, d.init.roots[0].node, depth - 1)) return true;
    for (const [hookName, rel] of hooks) {
      const hook = M(rel, true);
      // The field of the hook this call reaches (`kit.swipeActions(…)` or a
      // destructured local), followed to what the hook hands out under it.
      const field = fieldOfCall(f, hookName, call.callee);
      if (field && hook.returned(field).some((v) => isSwipeList(hook, v.roots[0].node, depth - 1))) return true;
    }
  }
  return false;
}

/** Which field of a hook's result a callee is, by the caller's own bindings (`kit.field`, `{ field: local }`). */
function fieldOfCall(f: Facts, hook: string, callee: string): string | undefined {
  for (const kit of f.bindings(hook)) if (callee.startsWith(`${kit}.`)) return callee.slice(kit.length + 1);
  for (const d of f.declarations()) {
    const decl = d.at.node;
    if (!ts.isVariableDeclaration(decl) || !ts.isObjectBindingPattern(decl.name) || !(d.init.calls(hook) || f.bindings(hook).includes(d.init.text))) continue;
    for (const el of decl.name.elements) {
      if (ts.isIdentifier(el.name) && el.name.text === callee) return el.propertyName ? nameKey(el.propertyName) : el.name.text;
    }
  }
  return undefined;
}

/** Every call a row hook's field makes from this file: `kit.field(…)` or a destructured local (the tool's `fieldCalls`). */
const hookFieldCalls = (f: Facts, hook: string, field: string) => f.fieldCalls(hook, field);

/**
 * Every list row that has a row action can be swiped (round 3, R1.2).
 *
 * `SwipeRow` was built complete in S12 — axis detection, dead zone, haptics,
 * destructive action last — and then wired to exactly TWO places: note rows and
 * the FLAT mail branch. The conversation branch rendered bare buttons, so a
 * reader who uses conversations had no swipeable row in the entire mailbox;
 * folders, databases and tasks never got one at all. The maintainer reported
 * the whole feature as missing, and he was right to.
 *
 * These pin the coverage so it cannot quietly shrink again. Actions come from
 * the row's action sheet (E3) — one definition, two ways to reach it.
 */
describe("a row with an action can be swiped", () => {
  it("covers all three branches of the conversation view", () => {
    const mail = M("screens/MailListScreen.tsx");
    // Every mail row of the conversation view says whether it is picked; the
    // three shapes are the one-message conversation, the conversation row and
    // the message inside a conversation. Each must stand inside a SwipeRow —
    // however long the action list above it grows.
    const rows = mail.elementsWith({ "aria-selected": true });
    expect(rows.length, `the three conversation branches each draw a row with aria-selected — ${mail.where}`).toBeGreaterThanOrEqual(3);
    for (const id of ["mail-thread-row", "mail-thread-message"]) {
      expect(rows.some((r) => r.has("data-testid", id)), `the conversation branch ${id} is still drawn — ${mail.where}`).toBe(true);
    }
    const bare = rows.filter((r) => !swipeAround(mail, r.node)).map((r) => `${r.where}: a row outside a SwipeRow`);
    expect(bare, "every branch of the conversation view stands in a SwipeRow — a bare row is not swipeable").toEqual([]);
  });

  it("means the WHOLE conversation on a conversation row (E3b)", () => {
    const mail = M("screens/MailListScreen.tsx");
    const row = mail.element({ "data-testid": "mail-thread-row" });
    const swipe = swipeAround(mail, row.node);
    expect(swipe, `the conversation row stands in a SwipeRow — ${row.where}`).toBeTruthy();
    const acts = actionsOf(swipe!);
    expect(acts, `the conversation row's SwipeRow has a swipe list — ${swipe!.where}`).toBeTruthy();
    // Its delete acts on the conversation's messages, through a step of the screen…
    const deletes = sub(mail, acts!).propertiesOf("delete").flatMap((p) => p.inside().callsOf(/./)).filter((c) => sub(mail, c.node).uses("messages"));
    expect(deletes.length, `the conversation's swipe delete acts on all its messages — ${swipe!.where}`).toBeGreaterThan(0);
    const step = mail.declarations().find((d) => d.name === deletes[0].callee);
    expect(step, `the conversation's delete is a step of the screen (${deletes[0].callee}) — ${deletes[0].where}`).toBeTruthy();
    // …which goes through the single-message path per message rather than
    // restating the trash rules a second time: it awaits the function a single
    // row's `delete` calls.
    const single = mail
      .propertiesOf("delete")
      .filter((p) => !(acts!.pos <= p.node.pos && p.node.end <= acts!.end))
      .flatMap((p) => p.inside().callsOf(/./).map((c) => c.callee));
    const awaited = step!.init.callsOf(/./).filter((c) => ts.isAwaitExpression(c.node.parent));
    expect(awaited.some((c) => single.includes(c.callee)), `the conversation's delete awaits the single-message delete for each message — ${step!.at.where}`).toBe(true);
  });

  it("covers folder and database rows in the file list", () => {
    const browse = M("screens/BrowseScreen.tsx");
    // Per LIST, not per row: a row may be built into a variable first and
    // wrapped afterwards (that is how the note rows are written). Each kind's
    // swipe asks the shared row hook for that kind, inside the list's map.
    for (const kind of ["folder", "base"]) {
      const swipes = hookFieldCalls(browse, "useFileRowSheet", "swipeFor").filter((c) => c.argsMatch(undefined, kind));
      const inList = swipes.filter((c) => !!swipeAround(browse, c.node) && !!enclosing(c.node, isMap));
      expect(inList.length, `the ${kind} rows of the file list swipe the shared row hook's swipeFor(…, "${kind}") inside the list's map — ${browse.where}`).toBeGreaterThan(0);
    }
  });

  it("covers the rows of the home screen's full lists (E8, 2026-10-24)", () => {
    // "Recent" and "Bookmarks" open lists of the file list's own rows: the
    // swipe there is the one `swipeFor` of the shared row hook.
    for (const file of ["screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = M(file);
      const rows = screen.elementsOf("SwipeRow");
      expect(rows.length, `the rows of ${file} are swipeable — ${screen.where}`).toBeGreaterThan(0);
      const viaHook = hookFieldCalls(screen, "useFileRowSheet", "swipeFor").filter((c) => c.args.length === 2 && rows.some((r) => r.node.pos <= c.node.pos && c.node.end <= r.node.end));
      expect(viaHook.length, `the swipe of ${file} is the shared row hook's swipeFor(target, kind) — ${rows[0].where}`).toBeGreaterThan(0);
    }
  });

  it("covers both kinds of task row (S23)", () => {
    // Held back on purpose until S22 gave the row a sheet: a swipe without one
    // would have been a second definition of what the row can do rather than a
    // second route to the first. Now both come from `rowActions`.
    const tasks = M("screens/TasksScreen.tsx");
    expect(tasks.calls("useTaskRowActions"), `the tasks tab takes its rows' actions from useTaskRowActions — ${tasks.where}`).toBe(true);
    // The two lists of "All" (database tasks, note tasks): a map whose rows
    // swipe the `swipe` part of their sheet's list — the hook's swipe list.
    // Until 24.10. it took the whole list — six slots, wider than the row,
    // which pushed the row off the screen with nothing left to swipe back
    // (TestFlight, build 139).
    const swipeCalls = hookFieldCalls(tasks, "useTaskRowActions", "swipeActions");
    const lists = tasks.callsOf("map").filter((m) =>
      swipeCalls.some((c) => {
        const row = swipeAround(tasks, c.node);
        return m.node.pos <= c.node.pos && c.node.end <= m.node.end && !!row && actionsOf(row) === c.node;
      }),
    );
    expect(lists.length, `the database task and the note task rows each swipe the hook's swipeActions inside their map — ${tasks.where}`).toBeGreaterThanOrEqual(2);
    // No row swipes its whole sheet: every swipe row of the screen is handed a swipe list.
    const whole = tasks.elementsOf("SwipeRow").filter((r) => { const a = actionsOf(r); return !a || !isSwipeList(tasks, a); });
    expect(whole.map((r) => `${r.where}: ${actionsOf(r) ? sub(tasks, actionsOf(r)!).text.slice(0, 80) : "no actions"}`), "a task row swipes the swipe part of its sheet's list, never the whole sheet").toEqual([]);
    // One definition: both lists come from `taskRowActions`, the swipe keeps
    // what is marked `swipe`, the sheet is the whole list plus "open" — in
    // the hook every task list of the phone reads (E1, 2026-10-24).
    const kit = M("components/useTaskRowActions.tsx", true);
    // What the hook hands out as `swipeActions` (its contract), whatever the local is called.
    const swipeDef = kit.returned("swipeActions")[0];
    expect(swipeDef, `the hook hands out a swipe list as swipeActions — ${kit.where}`).toBeTruthy();
    expect(swipeDef!.calls("taskRowActions"), `the hook's swipe list is built on taskRowActions — ${swipeDef!.where}`).toBe(true);
    expect(isSwipeList(kit, swipeDef!.roots[0].node, 0), `the hook's swipe list keeps only what is marked swipe — ${swipeDef!.where}`).toBe(true);
    // The sheet spreads the WHOLE row list (a local built on taskRowActions) after "open".
    const swipeNode = swipeDef!.roots[0].node;
    const wholeLists = kit.declarations().filter((d) => d.init.roots[0].node !== swipeNode && d.init.calls("taskRowActions") && !isSwipeList(kit, d.init.roots[0].node, 0)).map((d) => d.name);
    const sheetSpreads = kit.elementsOf("RowActionSheet").flatMap((e) => {
      const a = e.attr("actions")?.initializer;
      const expr = a && ts.isJsxExpression(a) ? a.expression : undefined;
      return expr && ts.isArrayLiteralExpression(expr) ? expr.elements.filter(ts.isSpreadElement) : [];
    });
    expect(sheetSpreads.some((sp) => wholeLists.some((w) => sub(kit, sp).calls(w))), `the row sheet spreads the whole list built on taskRowActions — ${kit.where}`).toBe(true);
  });

  it("covers a task under Today → Due, with the tasks tab's own list (E1)", () => {
    const today = M("screens/TodayScreen.tsx");
    expect(today.calls("useTaskRowActions"), `Today takes its Due rows' actions from useTaskRowActions — ${today.where}`).toBe(true);
    const row = today.element({ "data-testid": "today-task-row" });
    const swipe = swipeAround(today, row.node);
    expect(swipe, `the Due row stands in a SwipeRow — ${row.where}`).toBeTruthy();
    // Its SwipeRow's actions ARE the hook's swipe list, for the caps the hook computes for the row.
    const acts = actionsOf(swipe!);
    const call = hookFieldCalls(today, "useTaskRowActions", "swipeActions").find((c) => c.node === acts);
    expect(call, `the Due row's SwipeRow swipes the hook's swipeActions(…) — ${swipe!.where}`).toBeTruthy();
    const arg = call!.args[0];
    const caps = hookFieldCalls(today, "useTaskRowActions", "capsOf");
    const fromCaps = !!arg && (ts.isIdentifier(arg)
      ? today.declarations().some((d) => d.name === arg.text && caps.some((c) => d.init.roots[0].node === c.node))
      : caps.some((c) => c.node === arg));
    expect(fromCaps, `the Due row's swipe list is built from the hook's capsOf(row) — ${call!.where}`).toBe(true);
  });

  it("hands every swipe row a swipe list, never a whole sheet", () => {
    // A row's sheet may grow; its swipe strip may not. Every caller passes a
    // list that is filtered for `swipe`, picked by name, or built for the swipe.
    // The conversation row builds its list for the swipe alone: the only
    // capability it hands over is deleting the whole conversation.
    let seen = 0;
    const bad: string[] = [];
    // The home screen's full lists (E8, 2026-10-24) swipe their rows like the file list.
    for (const file of ["screens/TasksScreen.tsx", "screens/TodayScreen.tsx", "screens/BrowseScreen.tsx", "screens/JournalScreen.tsx", "screens/MailListScreen.tsx", "screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = M(file, true);
      for (const row of screen.elementsOf("SwipeRow")) {
        const acts = actionsOf(row);
        seen++;
        if (!acts || !isSwipeList(screen, acts)) bad.push(`${row.where}: ${acts ? sub(screen, acts).text.slice(0, 80) : "no actions"}`);
      }
    }
    expect(bad, "every swipe row takes a swipe list (filtered for swipe, picked by name, or built for the swipe), never a whole sheet").toEqual([]);
    expect(seen, "the swipe rows of the seven list screens are found (at least twelve)").toBeGreaterThanOrEqual(12);
  });

  it("keeps the destructive action last and within three slots", async () => {
    // The slot metric is 66px; four of them leave nothing of the row to read.
    // Until 2026-11-10 this read `actions={[ … ]}` literals out of two screens;
    // both had long since moved to the row-action catalog (`swipeFor`), the
    // pattern matched nothing, and the test asserted nothing. The rule is the
    // catalog's, so it is checked there: every builder, with every capability
    // present (the most a swipe can ever be handed).
    const catalog = await import("../../../packages/ui/src/lib/rowActions");
    const t = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;
    const everything = new Proxy({}, { get: (_target, key) => (key === "then" ? undefined : () => undefined) });
    const builders = Object.entries(catalog).filter(([name, value]) => /RowActions$/.test(name) && name !== "pickRowActions" && typeof value === "function") as Array<[string, (t: unknown, c: unknown) => Array<{ id: string; swipe?: boolean; danger?: boolean }>]>;
    expect(builders.map(([name]) => name).sort()).toEqual(expect.arrayContaining(["fileRowActions", "journalRowActions", "mailRowActions", "taskRowActions"]));
    for (const [name, build] of builders) {
      const swipe = build(t, everything).filter((a) => a.swipe);
      expect(swipe.length, `${name}: more than three swipe slots`).toBeLessThanOrEqual(3);
      const dangerAt = swipe.findIndex((a) => a.danger);
      expect(dangerAt === -1 || dangerAt === swipe.length - 1, `${name}: the destructive action is not last (${swipe.map((a) => a.id).join(", ")})`).toBe(true);
    }
  });
});
