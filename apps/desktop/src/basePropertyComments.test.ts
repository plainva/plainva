import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, Facts, valueOf, type Located } from "@plainva/ui/testing/sourceFacts";

/**
 * The two ways from a database into a remark (finding 2026-09-04).
 *
 * The dot on a cell counted and did nothing, and there was no way at all to
 * start a remark on a property from the table - you had to open the entry and
 * find the property in its panel. Both ways now end in the shared jump the
 * overview and the notifications already use, which is the point: no third
 * mechanism, and the editor stays the only surface that composes a comment.
 *
 * SOURCE assertions, like the phone's wiring test above them: every piece is
 * covered by its own test (the jump, the thread lookup, the composer) and each
 * of them stayed green while the table offered nothing - the fault would live
 * in the four lines that connect them. Asked of the syntax tree (stability
 * plan R18): each question first finds its place by its contract — the prop a
 * component declares, the test id of the menu entry, the function the viewer
 * hands as `onOpenPropertyComments`, the function that takes the shared jump —
 * and then asks only there. Names in the questions are the props, the shared
 * calls and the test ids, never the locals that carry them; values are
 * compared as values, never as the quotes they are written in.
 */
/** A desktop file by itself, as syntax-tree facts. */
const at = (rel: string) => code(`apps/desktop/src/${rel}`);
/** The facts of one node. */
const of = (l: Pick<Located, "rel" | "file">, node: ts.Node) => new Facts([{ rel: l.rel, file: l.file, node }]);
const whereOf = (l: Pick<Located, "rel" | "file">, node: ts.Node) => `${l.rel}:${l.file.getLineAndCharacterOfPosition(node.getStart(l.file)).line + 1}`;

const bare = (n: ts.Node): ts.Node => {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
};
const nameOf = (n: ts.PropertyName | ts.BindingName): string | undefined =>
  ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : undefined;
/** A type as a name: `string`, `React.MouseEvent`. */
const typeName = (t: ts.TypeNode | undefined): string | undefined => {
  if (!t) return undefined;
  if (t.kind === ts.SyntaxKind.StringKeyword) return "string";
  if (t.kind === ts.SyntaxKind.NumberKeyword) return "number";
  if (ts.isTypeReferenceNode(t)) {
    const entity = (e: ts.EntityName): string => (ts.isIdentifier(e) ? e.text : `${entity(e.left)}.${e.right.text}`);
    return entity(t.typeName);
  }
  return undefined;
};

/** The type member a component declares for a prop: its parameter types (names free), `?` for an optional one. */
function propSignature(f: Facts, name: string): { params: string[]; where: string } | undefined {
  for (const root of f.roots) {
    let found: { params: string[]; where: string } | undefined;
    const visit = (n: ts.Node) => {
      if (!found && ts.isPropertySignature(n) && nameOf(n.name) === name && n.type && ts.isFunctionTypeNode(n.type)) {
        found = { params: n.type.parameters.map((p) => `${typeName(p.type) ?? "?"}${p.questionToken ? "?" : ""}`), where: whereOf(root, n) };
      }
      ts.forEachChild(n, visit);
    };
    visit(root.node);
    if (found) return found;
  }
  return undefined;
}

/**
 * Whether an attribute's handler stops the event and THEN calls `prop` with
 * that many arguments — read from the tree, so the parameter's name, the line
 * breaks and `onX?.(…)` are free.
 */
function stopsThenCalls(handler: Facts, prop: string, args: number): boolean {
  const stop = handler.callsOf("stopPropagation")[0];
  if (!stop) return false;
  return handler.callsOf(prop).some((c) => c.args.length === args && c.node.pos > stop.node.pos);
}

/** The `&&` parts of a test, `!` included as written. */
function conjuncts(e: ts.Node): ts.Node[] {
  const n = bare(e);
  return ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? [...conjuncts(n.left), ...conjuncts(n.right)] : [n];
}
/** The `||` parts of a test. */
function disjuncts(e: ts.Node): ts.Node[] {
  const n = bare(e);
  return ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.BarBarToken ? [...disjuncts(n.left), ...disjuncts(n.right)] : [n];
}
/**
 * What a node needs to be true to run, as plain facts: each test that holds
 * (split at `&&`) and the negation of each that does not (split at `||`).
 * `[expr, true]` = expr is truthy there, `[expr, false]` = expr is falsy.
 */
function needs(f: Facts, l: Located): Array<[ts.Node, boolean]> {
  const out: Array<[ts.Node, boolean]> = [];
  for (const c of f.conditionsOf(l)) {
    const node = c.test.roots[0].node;
    if (c.holds) for (const part of conjuncts(node)) out.push([part, true]);
    else for (const part of disjuncts(node)) out.push([part, false]);
  }
  // `!x` truthy is x falsy, and the other way round.
  return out.map(([n, h]) => {
    let x = bare(n);
    let holds = h;
    while (ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.ExclamationToken) {
      x = bare(x.operand);
      holds = !holds;
    }
    return [x, holds];
  });
}

/** The local function a name stands for in these facts (`const f = (…) => …`, `function f() {}`). */
const functionNamed = (f: Facts, name: string): Facts | undefined => f.declarations().find((d) => d.name === name)?.init;
/** The useState pair whose value is `value`: its setter's local name. */
function setterOf(f: Facts, value: string): string | undefined {
  for (const d of f.declarations()) {
    const node = d.at.node;
    if (!ts.isVariableDeclaration(node) || !ts.isArrayBindingPattern(node.name) || !d.init.calls("useState")) continue;
    const [v, s] = node.name.elements;
    if (v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) && v.name.text === value) return s.name.text;
  }
  return undefined;
}

describe("a database opens and starts property comments", () => {
  const viewer = () => at("components/BaseViewer.tsx");
  const cells = () => at("components/base/useBaseCells.tsx");
  const editor = () => at("components/Editor.tsx");

  it("makes the cell's dot a button that hands its column to the host", () => {
    const sig = propSignature(cells(), "onOpenPropertyComments");
    expect(sig?.params, `the cells declare onOpenPropertyComments(path: string, column: string) — ${sig?.where ?? "apps/desktop/src/components/base/useBaseCells.tsx: no such prop"}`).toEqual(["string", "string"]);
    // The button whose click stops the event and hands the cell's path and column on…
    const buttons = cells()
      .elementsOf("button")
      .filter((b) => {
        const h = b.attr("onClick")?.initializer;
        return !!h && stopsThenCalls(of(b, h), "onOpenPropertyComments", 2);
      });
    expect(buttons.map((b) => b.where), "the dot is a button whose click stops the event, then calls onOpenPropertyComments(path, column) — apps/desktop/src/components/base/useBaseCells.tsx").not.toEqual([]);
    // …is drawn only with a handler; without one it stays the span it was —
    // an embedded base has nowhere to open an entry.
    for (const b of buttons) {
      const asks = needs(cells(), b).some(([n, h]) => h && ts.isIdentifier(n) && n.text === "onOpenPropertyComments");
      expect(asks, `the dot is a button only where onOpenPropertyComments is given — ${b.where}`).toBe(true);
    }
    const spans = cells()
      .elementsOf("span")
      .filter((s) => needs(cells(), s).some(([n, h]) => !h && ts.isIdentifier(n) && n.text === "onOpenPropertyComments"));
    expect(spans.map((s) => s.where), "without onOpenPropertyComments the dot stays a span — apps/desktop/src/components/base/useBaseCells.tsx").not.toEqual([]);
  });

  it("tells the row menu which column was right-clicked", () => {
    const sig = propSignature(cells(), "onRowContextMenu");
    expect(sig?.params, `the cells declare onRowContextMenu(path: string, event: React.MouseEvent, column?: string) — ${sig?.where ?? "apps/desktop/src/components/base/useBaseCells.tsx: no such prop"}`).toEqual([
      "string",
      "React.MouseEvent",
      "string?",
    ]);
    const handing = cells()
      .elementsWith({ onContextMenu: true })
      .filter((e) => stopsThenCalls(of(e, e.attr("onContextMenu")!.initializer!), "onRowContextMenu", 3));
    expect(handing.map((e) => e.where), "a cell's right-click stops the event, then calls onRowContextMenu(path, event, column) — apps/desktop/src/components/base/useBaseCells.tsx").not.toEqual([]);
  });

  it("offers the remark only where this device may write one", () => {
    const v = viewer();
    // The place: the row menu's entry, found by its test id.
    const entry = v.element({ "data-testid": "base-comment-property" });
    expect(entry.inside().translates("comments.commentOnProperty"), `the entry says comments.commentOnProperty — ${entry.where}`).toBe(true);
    // What it is drawn under: a menu state's column AND one more member of it.
    const truthy = needs(v, entry).filter(([, h]) => h).map(([n]) => n).filter(ts.isPropertyAccessExpression);
    const states = truthy.filter((n) => n.name.text === "col" && ts.isIdentifier(n.expression)).map((n) => (n.expression as ts.Identifier).text);
    expect(states, `the entry is drawn only for a clicked column (<menu>.col) — ${entry.where}`).not.toEqual([]);
    const gates = truthy
      .filter((n) => n.name.text !== "col" && ts.isIdentifier(n.expression) && states.includes(n.expression.text))
      .map((n) => ({ state: (n.expression as ts.Identifier).text, member: n.name.text }));
    expect(gates, `the entry is drawn only under a second member of the same menu state — ${entry.where}`).not.toEqual([]);
    // That member is written from the device's capability — through the menu
    // state's own setter, in the answer of getWorkspaceCapabilities, and from
    // `comment.create`. (Another menu with a member of the same name does not answer.)
    const written = gates.some(({ state, member }) => {
      const setter = setterOf(v, state);
      if (!setter) return false;
      return v
        .callsOf("then")
        .filter((t) => {
          const target = bare(t.node.expression);
          return ts.isPropertyAccessExpression(target) && of(t, target.expression).calls("getWorkspaceCapabilities");
        })
        .some((t) =>
          t
            .inside()
            .callsOf(setter)
            .some((s) => s.inside().propertiesOf(member).some((p) => of(p, p.value).callsOf("includes").some((c) => c.args.length === 1 && valueOf(c.args[0]) === "comment.create"))),
        );
    });
    expect(written, `the row menu's ${gates.map((g) => `${g.state}.${g.member}`).join("/")} is written from getWorkspaceCapabilities(…).includes("comment.create") through its own setter — ${entry.where}`).toBe(true);
  });

  it("routes both ways through the shared jump, and opens the entry", () => {
    const v = viewer();
    // "Opens the entry": the viewer's own opener — the local function that
    // hands a path to `onOpenEntry` (the host's prop), whatever it is called.
    const openers = v.declarations().filter((d) => d.init.calls("onOpenEntry")).map((d) => d.name);
    expect(openers, "the viewer opens an entry through a local that calls onOpenEntry — apps/desktop/src/components/BaseViewer.tsx").not.toEqual([]);
    const opens = (f: Facts) => openers.some((o) => f.calls(o));
    /** A jump argument that is an object literal with that member. */
    const objectWith = (n: ts.Node, member: string) => {
      const x = bare(n);
      return ts.isObjectLiteralExpression(x) && x.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && nameOf(p.name) === member);
    };

    // The dot: the function the viewer hands to the cells as `onOpenPropertyComments`.
    const handed = [
      ...v.propertiesOf("onOpenPropertyComments").map((p) => ({ l: p as Located, value: ts.isShorthandPropertyAssignment(p.node) ? p.node.name : bare(p.value) })),
      ...v.elementsWith({ onOpenPropertyComments: true }).map((e) => ({ l: e as Located, value: bare((e.attr("onOpenPropertyComments")!.initializer as ts.JsxExpression).expression!) })),
    ];
    expect(handed.map((h) => h.l.where), "the viewer hands the cells an onOpenPropertyComments — apps/desktop/src/components/BaseViewer.tsx").not.toEqual([]);
    for (const { l, value } of handed) {
      const dot = ts.isIdentifier(value) ? functionNamed(v, value.text) : of(l, value);
      expect(dot, `onOpenPropertyComments is a function of the viewer — ${l.where}`).toBeDefined();
      // An existing thread is jumped to, otherwise the property's composer.
      expect(dot!.calls("findPropertyCommentThread"), `the dot looks for the property's thread — ${dot!.where}`).toBe(true);
      const jumps = dot!.callsOf("requestCommentJump");
      expect(
        jumps.some((c) => {
          const a = c.args[0] && bare(c.args[0]);
          return !!a && ts.isConditionalExpression(a) && objectWith(a.whenTrue, "commentId") && objectWith(a.whenFalse, "property");
        }),
        `the dot jumps to the thread when there is one, else to the property's composer — ${dot!.where}`,
      ).toBe(true);
      expect(opens(dot!), `the dot opens the entry — ${dot!.where}`).toBe(true);
    }

    // The menu: what the entry's onSelect calls — always the composer on the property.
    const entry = v.element({ "data-testid": "base-comment-property" });
    const select = entry.attr("onSelect")?.initializer;
    expect(select, `the entry has an onSelect — ${entry.where}`).toBeDefined();
    const selectFacts = of(entry, select!);
    const called = [selectFacts, ...selectFacts.callsOf(/^\w+$/).flatMap((c) => (ts.isIdentifier(c.target) ? [functionNamed(v, c.target.text)] : [])).filter((x): x is Facts => !!x)];
    const menuWay = called.find((f) => f.calls("requestCommentJump"));
    expect(menuWay, `the entry's onSelect reaches requestCommentJump — ${entry.where}`).toBeDefined();
    expect(menuWay!.calls("findPropertyCommentThread"), `the menu always composes, it does not look for a thread — ${menuWay!.where}`).toBe(false);
    expect(menuWay!.callsOf("requestCommentJump").some((c) => !!c.args[0] && objectWith(c.args[0], "property")), `the menu jumps to the property's composer — ${menuWay!.where}`).toBe(true);
    expect(called.some(opens), `the menu opens the entry — ${menuWay!.where}`).toBe(true);
  });

  it("lets the editor answer a jump that names a property instead of a card", () => {
    const e = editor();
    // The place: the function that takes the shared jump.
    const takers = e.functionsWhere((f) => f.calls("takeCommentJump"));
    expect(takers.map((f) => f.where), "the editor takes the shared jump (takeCommentJump) — apps/desktop/src/components/Editor.tsx").not.toEqual([]);
    const taker = e.within(takers.flatMap((f) => f.roots));
    // A jump that names a card selects it and stops there.
    const selects = taker.callsOf("setActiveCommentId").filter((c) =>
      needs(e, c).some(([n, h]) => h && ts.isPropertyAccessExpression(n) && n.name.text === "commentId"),
    );
    expect(selects.map((c) => c.where), `a jump with a commentId selects that card — ${taker.where}`).not.toEqual([]);
    const stops = selects.some((c) => {
      const block = c.node.parent && ts.isExpressionStatement(c.node.parent) ? c.node.parent.parent : undefined;
      if (!block || !ts.isBlock(block)) return false;
      const after = block.statements.slice(block.statements.indexOf(c.node.parent as ts.Statement) + 1);
      return after.some((s) => ts.isReturnStatement(s));
    });
    expect(stops, `selecting the card ends the jump (no property request after it) — ${taker.where}`).toBe(true);
    // One that names a property is parked in a state of the editor…
    const parked = taker
      .callsOf(/^\w+$/)
      .filter((c) => needs(e, c).some(([n, h]) => h && ts.isPropertyAccessExpression(n) && n.name.text === "property"))
      .flatMap((c) => (ts.isIdentifier(c.target) ? [c.target.text] : []));
    const parkedValues = e
      .declarations()
      .filter((d) => d.init.calls("useState"))
      .flatMap((d) => {
        const node = d.at.node as ts.VariableDeclaration;
        if (!ts.isArrayBindingPattern(node.name)) return [];
        const [v, s] = node.name.elements;
        return v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) && parked.includes(s.name.text) ? [v.name.text] : [];
      });
    expect(parkedValues, `a property jump is parked in a useState of the editor — ${taker.where}`).not.toEqual([]);
    // …and handed to the composer the property comment store asks — once the
    // note's text is here, because the composer quotes the value.
    const composers = e.callsOf("registerRequest").flatMap((c) => (c.args[0] && ts.isIdentifier(c.args[0]) ? [c.args[0].text] : []));
    expect(composers, "the editor registers a composer with the property comment store — apps/desktop/src/components/Editor.tsx").not.toEqual([]);
    const handOver = e.callsOf(/^\w+$/).filter((c) => ts.isIdentifier(c.target) && composers.includes(c.target.text) && c.args.some((a) => ts.isIdentifier(a) && parkedValues.includes(a.text)));
    expect(handOver.map((c) => c.where), "the parked property is handed to the registered composer — apps/desktop/src/components/Editor.tsx").not.toEqual([]);
    for (const c of handOver) {
      const need = needs(e, c);
      const parkedSet = need.some(([n, h]) => h && ts.isIdentifier(n) && parkedValues.includes(n.text));
      const textHere = need.some(([n, h]) => {
        if (!ts.isBinaryExpression(n)) return h && ts.isPropertyAccessExpression(n) && n.name.text === "length";
        const lengthOf = ts.isPropertyAccessExpression(bare(n.left)) && (bare(n.left) as ts.PropertyAccessExpression).name.text === "length";
        const zero = valueOf(n.right) === 0;
        const op = n.operatorToken.kind;
        if (!lengthOf || !zero) return false;
        if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return !h;
        return h && (op === ts.SyntaxKind.GreaterThanToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken);
      });
      expect(parkedSet && textHere, `the parked property reaches the composer only while it is set and the note's text has length — ${c.where}`).toBe(true);
    }
  });
});
