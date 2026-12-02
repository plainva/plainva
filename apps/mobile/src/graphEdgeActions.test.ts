import ts from "typescript";
import { describe, expect, it } from "vitest";
import { code, Facts, literalOf, valueOf } from "@plainva/ui/testing/sourceFacts";

/**
 * Parity `graph-edge-actions`: the desktop's edge menu takes a text link or one
 * relation entry out of its note; the phone's edge sheet only opened the two
 * notes. The sheet now offers the same two removals — each behind a
 * confirmation, each saying what it did or why it failed.
 *
 * Asked of the screen's syntax tree (stability plan R18): the step that calls a
 * shared helper is found by that call, not by its local name, and the order of
 * its parts is read from positions inside that one function. Values are
 * compared by value (`valueOf`), never by their spelling.
 */
const screen = () => code("apps/mobile/src/screens/GraphScreen.tsx");

type FnNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;
const isFn = (n: ts.Node): n is FnNode => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);

/** The declarations that answer the test, without those another hit lies inside (the innermost). */
function innermost<T extends { init: Facts }>(hits: T[]): T[] {
  const span = (h: T) => h.init.roots[0].node;
  return hits.filter((h) => !hits.some((o) => o !== h && span(h).pos <= span(o).pos && span(o).end <= span(h).end));
}

/** The innermost local function (arrow, function expression or declaration) that calls `shared`, with its name and parameters. */
function stepCalling(shared: string): { name: string; fn: Facts; params: string[]; where: string } {
  const f = screen();
  const hits = innermost(f.declarations().filter((d) => isFn(d.init.roots[0].node) && d.init.calls(shared)));
  expect(hits.length, `the removal is a local step of the screen that calls ${shared} — ${f.where}`).toBeGreaterThan(0);
  const step = hits[0];
  const node = step.init.roots[0].node as FnNode;
  return { name: step.name, fn: step.init, params: node.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : "")), where: step.at.where };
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

/** First position of a call (by callee name) inside a step, or Infinity. */
const at = (f: Facts, name: string | RegExp) => Math.min(...f.callsOf(name).map((c) => c.node.getStart(c.file)), Infinity);

/** Setters of the screen's state (`const [x, setX] = useState(…)`), by their local names. */
const stateSetters = () => screen().bindings("useState", 1);

/** The common tail of both removals: reindex the source note, sync, then redraw. */
function reindexesThenRedraws(step: { fn: Facts; params: string[]; where: string }) {
  const [source] = step.params;
  const reindex = step.fn.callsOf("reindexPaths").filter((c) => c.args[0] && ts.isArrayLiteralExpression(c.args[0]) && c.args[0].elements.some((e) => valueOf(e) === source));
  expect(reindex.length, `the removal reindexes its source note (its first parameter) — ${step.where}`).toBeGreaterThan(0);
  expect(step.fn.calls("syncSoon"), `the removal hands the change to the sync — ${step.where}`).toBe(true);
  const redraws = step.fn.callsOf(/./).filter((c) => stateSetters().includes(c.callee));
  expect(redraws.length, `the removal draws the graph again through a state of the screen — ${step.where}`).toBeGreaterThan(0);
  expect(
    Math.min(...reindex.map((c) => c.node.getStart(c.file))) < Math.max(...redraws.map((c) => c.node.getStart(c.file))),
    `the graph is drawn again after the source note was reindexed — ${reindex[0].where}`,
  ).toBe(true);
}

describe("the graph edge sheet removes links as the desktop's edge menu does", () => {
  it("asks first, then removes the text links through the shared helper", () => {
    const step = stepCalling("removeLinksTo");
    expect(at(step.fn, "mConfirm") < Infinity, `the text-link removal asks first (mConfirm) — ${step.where}`).toBe(true);
    expect(at(step.fn, "mConfirm") < at(step.fn, "removeLinksTo"), `the question comes before removeLinksTo — ${step.where}`).toBe(true);
    expect(translatesIn(step.fn, "graph.edgeNothingRemoved"), `a removal that found nothing says so (graph.edgeNothingRemoved) — ${step.where}`).toBe(true);
    expect(translatesIn(step.fn, "graph.cleanupActionFailed"), `a failed removal says so (graph.cleanupActionFailed) — ${step.where}`).toBe(true);
    reindexesThenRedraws(step);
  });

  it("asks first, then removes a relation entry through the shared helper, and says why a write failed", () => {
    const step = stepCalling("removeRelationLink");
    expect(at(step.fn, "mConfirm") < Infinity, `the relation removal asks first (mConfirm) — ${step.where}`).toBe(true);
    expect(at(step.fn, "mConfirm") < at(step.fn, "removeRelationLink"), `the question comes before removeRelationLink — ${step.where}`).toBe(true);
    reindexesThenRedraws(step);
    // A relation is a property of the source note: the sentence a property write gets, with the reason.
    const said = step.fn.callsOf("toast.error").some((c) => translatesIn(c.inside(), "mobile.propertyWriteFailed") && c.inside().calls("errorText"));
    expect(said, `a failed relation write says why (toast.error with mobile.propertyWriteFailed and errorText) — ${step.where}`).toBe(true);
  });

  it("lists one removal per entry of the edge, a relation by its property", () => {
    const links = stepCalling("removeLinksTo").name;
    const relation = stepCalling("removeRelationLink").name;
    // The sheet's list: the innermost local step that offers both removals.
    const lists = innermost(screen().declarations().filter((d) => d.init.calls(links) && d.init.calls(relation)));
    expect(lists.length, `a local step lists both removals (${links}, ${relation}) — ${screen().where}`).toBeGreaterThan(0);
    const list = lists[0].init;
    const where = lists[0].at.where;
    // As many as the desktop's menu lists: the first five entries.
    expect(list.calls("slice", 0, 5), `the sheet lists the first five entries, as the desktop's menu does (slice(0, 5)) — ${where}`).toBe(true);
    expect(list.uses("propertyKey"), `a relation entry is listed by its property (propertyKey) — ${where}`).toBe(true);
    // Each removal gets the entry's own ends; the relation also its property.
    const member = (n: ts.Node | undefined, name: string) =>
      !!n && ((ts.isPropertyAccessExpression(n) && n.name.text === name) || (ts.isElementAccessExpression(n) && literalOf(n.argumentExpression) === name));
    const byEnds = (c: { args: readonly ts.Expression[] }) => member(c.args[0], "source") && member(c.args[1], "target");
    expect(list.callsOf(relation).some((c) => byEnds(c) && c.args.length === 3), `the relation removal gets the entry's source, target and property — ${where}`).toBe(true);
    expect(list.callsOf(links).some((c) => byEnds(c)), `the text-link removal gets the entry's source and target — ${where}`).toBe(true);
    expect(list.propertiesOf("danger").some((p) => valueOf(p.value) === true), `each removal is marked danger: true — ${where}`).toBe(true);
  });
});
