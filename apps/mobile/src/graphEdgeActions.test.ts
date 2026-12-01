import ts from "typescript";
import { describe, expect, it } from "vitest";
import { code, Facts } from "../../desktop/src/test-sourceFacts";

/**
 * Parity `graph-edge-actions`: the desktop's edge menu takes a text link or one
 * relation entry out of its note; the phone's edge sheet only opened the two
 * notes. The sheet now offers the same two removals — each behind a
 * confirmation, each saying what it did or why it failed.
 *
 * Asked of the screen's syntax tree (stability plan R18): the step that calls a
 * shared helper is found by that call, not by its local name, and the order of
 * its parts is read from positions inside that one function.
 */
const screen = () => code("apps/mobile/src/screens/GraphScreen.tsx");

/** The innermost local function that calls `shared`, with its declared name. */
function stepCalling(shared: string): { name: string; fn: Facts; params: string[] } {
  const f = screen();
  const hits = f.declarations().filter((d) => {
    const init = d.init.roots[0].node;
    return (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && d.init.calls(shared);
  });
  expect(hits.length, `no local step calls ${shared}`).toBeGreaterThan(0);
  // The innermost: the one no other hit lies inside.
  const inner = hits.filter((h) => !hits.some((o) => o !== h && h.init.roots[0].node.pos <= o.init.roots[0].node.pos && o.init.roots[0].node.end <= h.init.roots[0].node.end));
  const step = inner[0];
  const node = step.init.roots[0].node as ts.ArrowFunction | ts.FunctionExpression;
  return { name: step.name, fn: step.init, params: node.parameters.map((p) => p.name.getText()) };
}

/**
 * Whether a part of the screen shows a translation key. The translate function
 * is recognised by where it comes from (`useTranslation()`), so it is looked up
 * in the whole file and then narrowed to the part.
 */
const translatesIn = (part: Facts, key: string) => {
  const span = part.roots[0].node;
  return screen().translations(key).some((c) => c.rel === part.roots[0].rel && span.pos <= c.node.pos && c.node.end <= span.end);
};

/** First position of a call (by callee name) inside a step, or -1. */
const at = (f: Facts, name: string | RegExp, ...args: Array<string | RegExp | undefined>) =>
  Math.min(...f.callsOf(name).filter((c) => c.argsMatch(...args)).map((c) => c.node.getStart(c.file)), Infinity);

/** Setters of the screen's state (`const [x, setX] = useState(…)`), by their local names. */
function stateSetters(): string[] {
  return screen()
    .declarations()
    .flatMap((d) => {
      const decl = d.at.node as ts.VariableDeclaration;
      if (!ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState")) return [];
      const s = decl.name.elements[1];
      return s && ts.isBindingElement(s) && ts.isIdentifier(s.name) ? [s.name.text] : [];
    });
}

/** The common tail of both removals: reindex the source note, sync, then redraw. */
function reindexesThenRedraws(step: { fn: Facts; params: string[] }) {
  const [source] = step.params;
  const reindex = step.fn.callsOf("reindexPaths").filter((c) => c.args[0] && ts.isArrayLiteralExpression(c.args[0]) && c.args[0].elements.some((e) => e.getText() === source));
  expect(reindex.length, "the source note is reindexed").toBeGreaterThan(0);
  expect(step.fn.calls("syncSoon")).toBe(true);
  const redraws = step.fn.callsOf(/./).filter((c) => stateSetters().includes(c.callee));
  expect(redraws.length, "the graph is drawn again").toBeGreaterThan(0);
  expect(Math.min(...reindex.map((c) => c.node.getStart(c.file)))).toBeLessThan(Math.max(...redraws.map((c) => c.node.getStart(c.file))));
}

describe("the graph edge sheet removes links as the desktop's edge menu does", () => {
  it("asks first, then removes the text links through the shared helper", () => {
    const step = stepCalling("removeLinksTo");
    expect(at(step.fn, "mConfirm")).toBeLessThan(Infinity);
    expect(at(step.fn, "mConfirm")).toBeLessThan(at(step.fn, "removeLinksTo"));
    expect(translatesIn(step.fn, "graph.edgeNothingRemoved")).toBe(true);
    expect(translatesIn(step.fn, "graph.cleanupActionFailed")).toBe(true);
    reindexesThenRedraws(step);
  });

  it("asks first, then removes a relation entry through the shared helper, and says why a write failed", () => {
    const step = stepCalling("removeRelationLink");
    expect(at(step.fn, "mConfirm")).toBeLessThan(Infinity);
    expect(at(step.fn, "mConfirm")).toBeLessThan(at(step.fn, "removeRelationLink"));
    reindexesThenRedraws(step);
    // A relation is a property of the source note: the sentence a property write gets, with the reason.
    const said = step.fn.callsOf("toast.error").some((c) => translatesIn(c.inside(), "mobile.propertyWriteFailed") && c.inside().calls("errorText"));
    expect(said).toBe(true);
  });

  it("lists one removal per entry of the edge, a relation by its property", () => {
    const links = stepCalling("removeLinksTo").name;
    const relation = stepCalling("removeRelationLink").name;
    // The sheet's list: the local step that offers both removals (innermost of those declared).
    const lists = screen().declarations().filter((d) => d.init.calls(links) && d.init.calls(relation));
    expect(lists.length).toBeGreaterThan(0);
    const list = lists[lists.length - 1].init;
    // As many as the desktop's menu lists: the first five entries.
    expect(list.callsOf("slice").some((c) => c.argsMatch("0", "5") || (c.args[0]?.getText() === "0" && c.args[1]?.getText() === "5"))).toBe(true);
    expect(list.uses("propertyKey")).toBe(true);
    // Each removal gets the entry's own ends; the relation also its property.
    const byEnds = (c: { args: readonly ts.Expression[] }) => /\.source$/.test(c.args[0]?.getText() ?? "") && /\.target$/.test(c.args[1]?.getText() ?? "");
    expect(list.callsOf(relation).some((c) => byEnds(c) && c.args.length === 3)).toBe(true);
    expect(list.callsOf(links).some((c) => byEnds(c))).toBe(true);
    expect(list.property("danger", "true")).toBe(true);
  });
});
