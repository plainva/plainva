import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, enclosing, Facts, valueOf } from "@plainva/ui/testing/sourceFacts";
import { HOLD_MOVE_SLOP_PX, holdGestureEnd, holdMoved } from "./lib/holdGesture";
import { folderNameOf } from "./components/CloudFolderPickerSheet";

/**
 * One gesture, one meaning (TestFlight 2026-09-25: on the board "menu and
 * moving collide"). A hold on a card ends as the menu OR as a move, and which
 * one is decided by movement alone - never by where the finger happens to be
 * when it lifts.
 */
const SRC = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

describe("what a hold on a card means when the finger lifts", () => {
  it("is nothing of this gesture's business before the hold has armed", () => {
    expect(holdGestureEnd({ armed: false, moved: false, cancelled: false })).toBe("tap");
    expect(holdGestureEnd({ armed: false, moved: true, cancelled: false })).toBe("tap");
  });

  it("is the menu when the finger rested, and a move when it did not", () => {
    expect(holdGestureEnd({ armed: true, moved: false, cancelled: false })).toBe("menu");
    expect(holdGestureEnd({ armed: true, moved: true, cancelled: false })).toBe("move");
  });

  it("is neither when the system took the gesture back", () => {
    expect(holdGestureEnd({ armed: true, moved: false, cancelled: true })).toBe("none");
    expect(holdGestureEnd({ armed: true, moved: true, cancelled: true })).toBe("none");
  });

  it("lets a finger tremble inside the slop circle", () => {
    expect(holdMoved(100, 100, 100 + HOLD_MOVE_SLOP_PX, 100)).toBe(false);
    expect(holdMoved(100, 100, 100 + HOLD_MOVE_SLOP_PX + 1, 100)).toBe(true);
    expect(holdMoved(100, 100, 106, 106)).toBe(true);
  });
});

/**
 * The two surfaces that carry a card (the board and the pinboard) read from the
 * syntax tree, by the contracts they keep: the hold-gesture rule they call, the
 * listener names the browser gives them, the ghost's class. A renamed local, a
 * line break or props in another order leave these green; a card whose meaning
 * is read from where it lands, or a listener that shares pointerup's ending, do
 * not (stability plan R18, review R18-1: S-1 asks each place by its contract).
 */
const BOARD = "apps/mobile/src/screens/base/BaseScreen.tsx";
const PINBOARD = "apps/mobile/src/screens/base/PinboardView.tsx";

/** The smallest of several functions' facts: the one that does the thing itself, not the component around it. */
/** The value handed to `holdGestureEnd` for a field of its options object (shorthand: the name itself), unwrapped. */
function fieldOf(end: { args: readonly ts.Expression[] }, field: string): ts.Expression | undefined {
  let obj: ts.Node | undefined = end.args[0];
  while (obj && (ts.isParenthesizedExpression(obj) || ts.isAsExpression(obj) || ts.isSatisfiesExpression(obj))) obj = obj.expression;
  if (!obj || !ts.isObjectLiteralExpression(obj)) return undefined;
  for (const p of obj.properties) {
    const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
    if (name !== field) continue;
    if (ts.isShorthandPropertyAssignment(p)) return p.name;
    if (ts.isPropertyAssignment(p)) {
      let v: ts.Expression = p.initializer;
      while (ts.isParenthesizedExpression(v) || ts.isNonNullExpression(v) || ts.isAsExpression(v)) v = v.expression;
      return v;
    }
  }
  return undefined;
}

/** `armed` and `moved` are read from the gesture's own state: the same-named field of one object (`d.armed`, `d.moved`). */
function readsGestureState(end: { args: readonly ts.Expression[] }): string | undefined {
  const armed = fieldOf(end, "armed");
  const moved = fieldOf(end, "moved");
  if (!armed || !moved || !ts.isPropertyAccessExpression(armed) || !ts.isPropertyAccessExpression(moved)) return undefined;
  if (armed.name.text !== "armed" || moved.name.text !== "moved") return undefined;
  const owner = armed.expression.getText();
  return owner === moved.expression.getText() ? owner : undefined;
}

const smallest = (xs: Facts[]): Facts => xs.reduce((a, b) => (b.roots[0].node.getEnd() - b.roots[0].node.getStart() < a.roots[0].node.getEnd() - a.roots[0].node.getStart() ? b : a));

/** The effect that owns one hold gesture: the smallest function that ends it through the rule AND listens for pointercancel. */
function gestureOf(f: Facts): Facts {
  const hits = f.functionsWhere((x) => x.calls("holdGestureEnd") && x.calls("addEventListener", "pointercancel"));
  expect(hits.length, `no function ends a hold gesture through holdGestureEnd and listens for pointercancel — ${f.where}`).toBeGreaterThan(0);
  return smallest(hits);
}

describe("the board decides through the one rule", () => {
  const file = code(BOARD);
  const gesture = gestureOf(file);
  const [end] = gesture.callsOf("holdGestureEnd");

  it("reads the meaning from armed, moved and cancelled — never from where the card was dropped", () => {
    expect(gesture.callCount("holdGestureEnd"), `the board's gesture asks holdGestureEnd once — ${gesture.where}`).toBe(1);
    const inputs = end.inside();
    for (const field of ["armed", "moved", "cancelled"]) expect(inputs.property(field), `holdGestureEnd gets ${field} — ${end.where}`).toBe(true);
    // The values, not just the fields: armed and moved from the gesture's own
    // state, and cancelled as the ending the caller says it is (a parameter of
    // the function pointerup and pointercancel both call), never a literal or
    // another field of the state.
    expect(readsGestureState(end), `armed and moved are the gesture's own (d.armed, d.moved) — ${end.where}`).toBeTruthy();
    const cancelled = fieldOf(end, "cancelled");
    const fn = enclosing(end.node, ts.isFunctionLike);
    const isParam = !!cancelled && ts.isIdentifier(cancelled) && !!fn && (fn as ts.SignatureDeclaration).parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === cancelled.text);
    expect(isParam, `cancelled is the ending the caller names (a parameter of the function that ends the gesture) — ${end.where}`).toBe(true);
    expect(inputs.uses("overKey"), `the column under the finger is no input of the hold's meaning — ${end.where}`).toBe(false);
  });

  it("opens the menu on the rule's answer alone, and no column under the finger gates it", () => {
    // The old rule: "armed and over no column" opened the menu - which is also
    // what a card carried into a gap or past the edge was.
    const [outcome] = gesture.bindings("holdGestureEnd");
    expect(outcome, `the rule's answer is kept in a local — ${end.where}`).toBeTruthy();
    const menus = gesture.callsOf("setRowMenu");
    expect(menus.length, `the board's gesture opens the entry menu — ${gesture.where}`).toBeGreaterThan(0);
    for (const menu of menus) {
      const conds = file.conditionsOf(menu);
      expect(conds.some((c) => c.holds && c.test.uses(outcome)), `the menu opens only where the rule said so — ${menu.where}`).toBe(true);
      expect(conds.filter((c) => c.holds && c.test.uses("overKey")).map((c) => c.at.where), `the menu is not decided by the column under the finger — ${menu.where}`).toEqual([]);
    }
  });

  it("gives a cancelled gesture an ending of its own instead of pointerup's", () => {
    const listeners = (type: string) => gesture.callsOf("addEventListener").filter((c) => c.argsMatch(type));
    const [up] = listeners("pointerup");
    const [cancel] = listeners("pointercancel");
    expect(up && cancel, `the gesture listens for pointerup and pointercancel — ${gesture.where}`).toBeTruthy();
    expect(valueOf(cancel.args[1]), `pointercancel has a handler of its own — ${cancel.where}`).not.toBe(valueOf(up.args[1]));
    const cancelled = end.inside().propertiesOf("cancelled")[0];
    expect(typeof valueOf(cancelled.value), `cancelled is the gesture's state, not a constant — ${cancelled.where}`).not.toBe("boolean");
  });

  it("leaves a board card to the board: the row listener skips what an owner holds", () => {
    // Two timers on one hold were the collision: the rows' opened the menu
    // under the finger while the board's armed the move.
    const owner = file.element({ "data-hold-owner": "board" });
    const ref = owner.attr("ref")?.initializer;
    const refName = ref && ts.isJsxExpression(ref) && ref.expression && ts.isIdentifier(ref.expression) ? ref.expression.text : undefined;
    expect(refName, `the owner is the element the gesture listens on, by ref — ${owner.where}`).toBeTruthy();
    expect(gesture.uses(refName!), `the board's gesture reads the owner's ref — ${gesture.where}`).toBe(true);
    const skips = file.callsOf("closest").filter((c) => c.argsMatch("[data-hold-owner]"));
    expect(skips.length, `a row listener asks closest("[data-hold-owner]") — ${file.where}`).toBeGreaterThan(0);
    for (const skip of skips) {
      const around = file.functionsWhere((x) => x.calls("closest", "[data-row-path]") && x.calls("setRowMenu")).filter((x) => x.callsOf("closest").some((c) => c.node === skip.node));
      expect(around.length, `the check stands in the row listener that opens the menu — ${skip.where}`).toBeGreaterThan(0);
      for (const menu of smallest(around).callsOf("setRowMenu")) {
        expect(file.conditionsOf(menu).some((c) => !c.holds && c.test.calls("closest", "[data-hold-owner]")), `a row inside an owner never opens the row menu — ${menu.where}`).toBe(true);
      }
    }
  });

  it("draws the ghost for the move, not for the hold", () => {
    expect(ghostMovesOnly(file), `the ghost is drawn only once the card has moved — ${file.where}`).toBe(true);
  });
});

/** Whether the one ghost the surface draws stands under a condition on the gesture having moved. */
function ghostMovesOnly(f: Facts): boolean {
  const ghost = f.element({ className: "m-board-ghost" });
  return f.conditionsOf(ghost).some((c) => c.holds && c.test.uses("moved"));
}

describe("the pinboard decides through the one rule", () => {
  const file = code(PINBOARD);
  const gesture = gestureOf(file);
  const [end] = gesture.callsOf("holdGestureEnd");

  it("asks the rule with armed, moved and a gesture that was not cancelled", () => {
    for (const field of ["armed", "moved", "cancelled"]) expect(end.inside().property(field), `holdGestureEnd gets ${field} — ${end.where}`).toBe(true);
    expect(end.inside().property("cancelled", false), `the pinboard's pointerup is never a cancel — ${end.where}`).toBe(true);
    expect(readsGestureState(end), `armed and moved are the gesture's own (d.armed, d.moved) — ${end.where}`).toBeTruthy();
  });

  it("records movement before asking whether the board can be reordered", () => {
    // On a sorted board there is nothing to carry, but a finger that left its
    // place still did not ask for the menu.
    const marks: ts.BinaryExpression[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "moved" && n.right.kind === ts.SyntaxKind.TrueKeyword) marks.push(n);
      ts.forEachChild(n, visit);
    };
    visit(gesture.roots[0].node);
    expect(marks.length, `the move handler records that the finger moved — ${gesture.where}`).toBeGreaterThan(0);
    for (const mark of marks) {
      const around = gesture.functionsWhere((x) => x.calls("holdMoved")).filter((x) => x.roots[0].node.pos <= mark.pos && mark.end <= x.roots[0].node.end);
      expect(around.length, `the mark stands in the move handler — ${mark.getSourceFile().fileName}`).toBeGreaterThan(0);
      const handler = smallest(around);
      const returns: ts.ReturnStatement[] = [];
      const collect = (n: ts.Node) => {
        if (ts.isReturnStatement(n) && n.pos < mark.pos) returns.push(n);
        if (n !== handler.roots[0].node && ts.isFunctionLike(n)) return;
        ts.forEachChild(n, collect);
      };
      collect(handler.roots[0].node);
      for (const early of returns) {
        const at = { rel: handler.roots[0].rel, file: handler.roots[0].file, node: early };
        const where = `${at.rel}:${at.file.getLineAndCharacterOfPosition(early.getStart(at.file)).line + 1}`;
        // The test of the `if` the return stands in — not the conditions that
        // got the code to this point (those include the arm check above it).
        const own = enclosing(early, ts.isIfStatement) as ts.IfStatement | undefined;
        const test = own ? file.within([{ rel: at.rel, file: at.file, node: own.expression }]) : undefined;
        expect(!!test && (test.uses("armed") || test.uses("moved") || test.calls("holdMoved")), `a return before the movement is recorded may only be about the arm or a trembling finger — ${where}`).toBe(true);
      }
    }
  });

  it("draws the ghost for the move, not for the hold", () => {
    expect(ghostMovesOnly(file), `the ghost is drawn only once the card has moved — ${file.where}`).toBe(true);
  });
});

describe("the name of a new cloud folder", () => {
  it("drops slashes when the name is used, not while it is typed", () => {
    expect(folderNameOf("  Notes/2026\\draft ")).toBe("Notes2026draft");
    expect(folderNameOf(" / ")).toBe("");
    const sheet = read("components/CloudFolderPickerSheet.tsx");
    // Rewriting the value on every key press is what loses a composition.
    expect(sheet).toContain("setNewName(e.target.value);");
    expect(sheet).not.toMatch(/setNewName\(e\.target\.value\.replace/);
  });
});
