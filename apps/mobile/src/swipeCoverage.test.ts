import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, enclosing, Facts } from "../../desktop/src/test-sourceFacts";

/** A file of the phone and its own parts (stability plan R18: questions to the syntax tree, see apps/desktop/src/test-sourceFacts.ts). */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The facts of one node of a file the facts were read from. */
function sub(f: Facts, node: ts.Node): Facts {
  const root = f.roots.find((r) => r.file === node.getSourceFile()) ?? f.roots[0];
  return new Facts([{ rel: root.rel, file: root.file, node }]);
}
/** The nearest SwipeRow element around a node, if any. */
const swipeAround = (node: ts.Node) =>
  enclosing(node.parent, (n) => (ts.isJsxElement(n) && n.openingElement.tagName.getText() === "SwipeRow") || (ts.isJsxSelfClosingElement(n) && n.tagName.getText() === "SwipeRow")) as ts.JsxElement | undefined;
/** The value of a SwipeRow's `actions`, as an expression. */
const actionsOf = (row: ts.JsxElement | ts.JsxSelfClosingElement): ts.Expression | undefined => {
  const opening = ts.isJsxElement(row) ? row.openingElement : row;
  const a = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === "actions") as ts.JsxAttribute | undefined;
  return a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : undefined;
};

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
  if (here.callsOf("mailRowActions").some((c) => { const o = c.args[1]; return !!o && ts.isObjectLiteralExpression(o) && o.properties.length > 0 && o.properties.every((p) => p.name?.getText() === "delete"); })) return true;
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
    const decl = d.at.node as ts.VariableDeclaration;
    if (!ts.isObjectBindingPattern(decl.name) || !(d.init.calls(hook) || f.bindings(hook).includes(d.init.text))) continue;
    for (const el of decl.name.elements) {
      if (ts.isIdentifier(el.name) && el.name.text === callee) return el.propertyName ? el.propertyName.getText(d.at.file) : el.name.text;
    }
  }
  return undefined;
}

/** Every call a row hook's field makes from this file: `kit.field(…)` or a destructured local. */
function hookFieldCalls(f: Facts, hook: string, field: string) {
  const names = new Set<string>(f.bindings(hook, field));
  for (const kit of f.bindings(hook)) {
    names.add(`${kit}.${field}`);
    for (const d of f.declarations()) {
      const decl = d.at.node as ts.VariableDeclaration;
      if (d.init.text !== kit || !ts.isObjectBindingPattern(decl.name)) continue;
      for (const el of decl.name.elements) if ((el.propertyName ?? el.name).getText() === field && ts.isIdentifier(el.name)) names.add(el.name.text);
    }
  }
  return f.callsOf(/./).filter((c) => names.has(c.callee));
}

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
    expect(rows.length, "the three conversation branches are gone").toBeGreaterThanOrEqual(3);
    for (const id of ["mail-thread-row", "mail-thread-message"]) {
      expect(rows.some((r) => r.has("data-testid", id)), `${id}: anchor gone`).toBe(true);
    }
    const bare = rows.filter((r) => !swipeAround(r.node)).map((r) => `${r.rel}:${r.line}`);
    expect(bare, "a branch renders a bare row — it is not swipeable").toEqual([]);
  });

  it("means the WHOLE conversation on a conversation row (E3b)", () => {
    const mail = M("screens/MailListScreen.tsx");
    const row = mail.elementsWith({ "data-testid": "mail-thread-row" })[0];
    expect(row, "the conversation row is gone").toBeTruthy();
    const swipe = swipeAround(row.node)!;
    const acts = actionsOf(swipe);
    expect(acts, "the conversation row has no swipe list").toBeTruthy();
    // Its delete acts on the conversation's messages, through a step of the screen…
    const deletes = sub(mail, acts!).propertiesOf("delete").flatMap((p) => p.inside().callsOf(/./)).filter((c) => sub(mail, c.node).uses("messages"));
    expect(deletes.length, "a swipe on a conversation acts on one message").toBeGreaterThan(0);
    const step = mail.declarations().find((d) => d.name === deletes[0].callee);
    expect(step, "the conversation's delete is a step of the screen").toBeTruthy();
    // …which goes through the single-message path per message rather than
    // restating the trash rules a second time: it awaits the function a single
    // row's `delete` calls.
    const single = mail
      .propertiesOf("delete")
      .filter((p) => !(acts!.pos <= p.node.pos && p.node.end <= acts!.end))
      .flatMap((p) => p.inside().callsOf(/./).map((c) => c.callee));
    const awaited = step!.init.callsOf(/./).filter((c) => ts.isAwaitExpression(c.node.parent));
    expect(awaited.some((c) => single.includes(c.callee))).toBe(true);
  });

  it("covers folder and database rows in the file list", () => {
    const browse = M("screens/BrowseScreen.tsx");
    // Per LIST, not per row: a row may be built into a variable first and
    // wrapped afterwards (that is how the note rows are written). Each kind's
    // swipe asks the shared row hook for that kind, inside the list's map.
    for (const kind of ["folder", "base"]) {
      const swipes = hookFieldCalls(browse, "useFileRowSheet", "swipeFor").filter((c) => c.argsMatch(undefined, kind));
      const inList = swipes.filter((c) => !!swipeAround(c.node) && !!enclosing(c.node, (n) => ts.isCallExpression(n) && n.expression.getText().endsWith(".map")));
      expect(inList.length, `the ${kind} row is not swipeable`).toBeGreaterThan(0);
    }
  });

  it("covers the rows of the home screen's full lists (E8, 2026-10-24)", () => {
    // "Recent" and "Bookmarks" open lists of the file list's own rows: the
    // swipe there is the one `swipeFor` of the shared row hook.
    for (const file of ["screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = M(file);
      const rows = screen.elementsOf("SwipeRow");
      expect(rows.length, `${file}: the rows are not swipeable`).toBeGreaterThan(0);
      const viaHook = hookFieldCalls(screen, "useFileRowSheet", "swipeFor").filter((c) => c.args.length === 2 && rows.some((r) => r.node.pos <= c.node.pos && c.node.end <= r.node.end));
      expect(viaHook.length, `${file}: the swipe is not the shared row grammar`).toBeGreaterThan(0);
    }
  });

  it("covers both kinds of task row (S23)", () => {
    // Held back on purpose until S22 gave the row a sheet: a swipe without one
    // would have been a second definition of what the row can do rather than a
    // second route to the first. Now both come from `rowActions`.
    const tasks = M("screens/TasksScreen.tsx");
    expect(tasks.calls("useTaskRowActions")).toBe(true);
    // The two lists of "All" (database tasks, note tasks): a map whose rows
    // swipe the `swipe` part of their sheet's list — the hook's swipe list.
    // Until 24.10. it took the whole list — six slots, wider than the row,
    // which pushed the row off the screen with nothing left to swipe back
    // (TestFlight, build 139).
    const swipeCalls = hookFieldCalls(tasks, "useTaskRowActions", "swipeActions");
    const lists = tasks.callsOf("map").filter((m) => swipeCalls.some((c) => m.node.pos <= c.node.pos && c.node.end <= m.node.end && !!swipeAround(c.node)));
    expect(lists.length, "the database task and the note task rows are not swipeable").toBeGreaterThanOrEqual(2);
    // No row swipes its whole sheet: every swipe row of the screen is handed a swipe list.
    const whole = tasks.elementsOf("SwipeRow").filter((r) => { const a = actionsOf(r.node); return !a || !isSwipeList(tasks, a); });
    expect(whole.map((r) => `${r.rel}:${r.line}`), "a task row swipes its whole sheet").toEqual([]);
    // One definition: both lists come from `taskRowActions`, the swipe keeps
    // what is marked `swipe`, the sheet is the whole list plus "open" — in
    // the hook every task list of the phone reads (E1, 2026-10-24).
    const kit = M("components/useTaskRowActions.tsx", true);
    // What the hook hands out as `swipeActions` (its contract), whatever the local is called.
    const swipeDef = kit.returned("swipeActions")[0];
    expect(swipeDef, "the hook hands out a swipe list").toBeTruthy();
    expect(swipeDef!.calls("taskRowActions")).toBe(true);
    expect(isSwipeList(kit, swipeDef!.roots[0].node, 0)).toBe(true);
    // The sheet spreads the WHOLE row list (a local built on taskRowActions) after "open".
    const wholeLists = kit.declarations().filter((d) => d.name !== "swipeActions" && d.init.calls("taskRowActions") && !isSwipeList(kit, d.init.roots[0].node, 0)).map((d) => d.name);
    const sheetSpreads = kit.elementsOf("RowActionSheet").flatMap((e) => {
      const a = e.attr("actions")?.initializer;
      const expr = a && ts.isJsxExpression(a) ? a.expression : undefined;
      return expr && ts.isArrayLiteralExpression(expr) ? expr.elements.filter(ts.isSpreadElement) : [];
    });
    expect(sheetSpreads.some((sp) => wholeLists.some((w) => sub(kit, sp).calls(w)))).toBe(true);
  });

  it("covers a task under Today → Due, with the tasks tab's own list (E1)", () => {
    const today = M("screens/TodayScreen.tsx");
    expect(today.calls("useTaskRowActions")).toBe(true);
    const row = today.elementsWith({ "data-testid": "today-task-row" })[0];
    expect(row, "the Due row is gone").toBeTruthy();
    const swipe = swipeAround(row.node);
    expect(swipe, "the Due row is not swipeable").toBeTruthy();
    // It swipes the hook's swipe list, for the caps the hook computes for the row.
    const call = hookFieldCalls(today, "useTaskRowActions", "swipeActions").find((c) => swipe!.pos <= c.node.pos && c.node.end <= swipe!.end);
    expect(call, "the Due row swipes another list").toBeTruthy();
    const arg = call!.args[0];
    const caps = hookFieldCalls(today, "useTaskRowActions", "capsOf");
    const fromCaps = ts.isIdentifier(arg)
      ? today.declarations().some((d) => d.name === arg.text && caps.some((c) => d.init.roots[0].node === c.node))
      : caps.some((c) => c.node === arg);
    expect(fromCaps).toBe(true);
  });

  it("hands every swipe row a swipe list, never a whole sheet", () => {
    // A row's sheet may grow; its swipe strip may not. Every caller passes a
    // list that is filtered for `swipe`, picked by name, or built for the swipe.
    // The conversation row builds its list for the swipe alone: the only
    // capability it hands over is deleting the whole conversation.
    let seen = 0;
    // The home screen's full lists (E8, 2026-10-24) swipe their rows like the file list.
    for (const file of ["screens/TasksScreen.tsx", "screens/TodayScreen.tsx", "screens/BrowseScreen.tsx", "screens/JournalScreen.tsx", "screens/MailListScreen.tsx", "screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = M(file, true);
      for (const row of screen.elementsOf("SwipeRow")) {
        const acts = actionsOf(row.node);
        seen++;
        expect(!!acts && isSwipeList(screen, acts), `${file}:${row.line}: a swipe row takes an unfiltered list: ${acts?.getText().slice(0, 80)}`).toBe(true);
      }
    }
    expect(seen, "the swipe rows were not found").toBeGreaterThanOrEqual(12);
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
