import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, type Facts } from "./test-sourceFacts";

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
 * plan R18): names in the questions are the props, the shared calls and the
 * test ids — never the locals that carry them.
 */
/** A desktop file (and its own parts) as syntax-tree facts. */
const at = (rel: string) => code(`apps/desktop/src/${rel}`);

/** The type member a component declares for a prop, with its parameters as written. */
function propSignature(f: Facts, name: string): string[] | undefined {
  for (const root of f.roots) {
    let found: string[] | undefined;
    const visit = (n: ts.Node) => {
      if (ts.isPropertySignature(n) && n.name.getText(root.file) === name && n.type && ts.isFunctionTypeNode(n.type)) {
        found = n.type.parameters.map((p) => `${p.name.getText(root.file)}${p.questionToken ? "?" : ""}: ${p.type?.getText(root.file) ?? ""}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(root.node);
    if (found) return found;
  }
  return undefined;
}

/** Whether a handler (an attribute's value) stops the event and calls `prop` with that many arguments. */
const stopsAndCalls = (handler: string, prop: string, args: number) =>
  /\.stopPropagation\(\)/.test(handler) && new RegExp(`\\b${prop}(\\?\\.)?\\(${Array(args).fill("[^,()]+").join(", ")}\\)`).test(handler);

describe("a database opens and starts property comments", () => {
  const viewer = () => at("components/BaseViewer.tsx");
  const cells = () => at("components/base/useBaseCells.tsx");
  const editor = () => at("components/Editor.tsx");

  it("makes the cell's dot a button that hands its column to the host", () => {
    expect(propSignature(cells(), "onOpenPropertyComments")?.map((p) => p.replace(/^\w+/, "_"))).toEqual(["_: string", "_: string"]);
    expect(cells().elementsOf("button").some((b) => b.has("onClick", (v) => stopsAndCalls(v, "onOpenPropertyComments", 2)))).toBe(true);
    // Without a handler it stays the span it was - an embedded base has
    // nowhere to open an entry.
    expect(
      cells().conditionals().some((c) => c.test.text === "onOpenPropertyComments" && c.then.renders("button") && !!c.else?.renders("span")),
    ).toBe(true);
  });

  it("tells the row menu which column was right-clicked", () => {
    expect(propSignature(cells(), "onRowContextMenu")?.map((p) => p.replace(/^\w+/, "_"))).toEqual(["_: string", "_: React.MouseEvent", "_?: string"]);
    expect(cells().elementsWith({ onContextMenu: (v) => stopsAndCalls(v, "onRowContextMenu", 3) }).length).toBeGreaterThan(0);
  });

  it("offers the remark only where this device may write one", () => {
    const v = viewer();
    expect(v.calls("getWorkspaceCapabilities")).toBe(true);
    // A member the menu state is written with from the device's capability…
    const fromCapability = v.callsOf("includes").filter((c) => c.argsMatch("comment.create"));
    expect(fromCapability.length).toBeGreaterThan(0);
    const members = new Set<string>();
    for (const c of fromCapability) {
      for (let n: ts.Node | undefined = c.node; n; n = n.parent) {
        if (ts.isPropertyAssignment(n)) {
          members.add(n.name.getText(c.file));
          break;
        }
      }
    }
    // …gates the entry, together with the column that was clicked.
    const entries = v.elementsWith({ "data-testid": "base-comment-property" });
    expect(entries.length).toBeGreaterThan(0);
    const gated = v.conditionals().filter((c) => [...members].some((m) => new RegExp(`\\.${m}\\b`).test(c.test.text)) && /\.col\b/.test(c.test.text));
    expect(entries.every((e) => gated.some((c) => c.then.roots[0].node.pos <= e.node.pos && e.node.end <= c.then.roots[0].node.end))).toBe(true);
    expect(entries.some((e) => e.inside().translates("comments.commentOnProperty"))).toBe(true);
  });

  it("routes both ways through the shared jump, and opens the entry", () => {
    // "Opens the entry": calls the viewer's own opener — the local function that
    // hands a path to `onOpenEntry` (the host's prop), whatever it is called.
    const openers = viewer().declarations().filter((d) => d.init.calls("onOpenEntry")).map((d) => d.name);
    expect(openers.length, "the viewer opens an entry through onOpenEntry").toBeGreaterThan(0);
    const ways = viewer().functionsWhere((f) => f.calls("requestCommentJump") && openers.some((o) => f.calls(o)));
    expect(ways.length).toBeGreaterThanOrEqual(2);
    // The dot: an existing thread is jumped to, otherwise the property's composer.
    const dot = ways.filter((f) => f.calls("findPropertyCommentThread"));
    expect(
      dot.some((f) => f.callsOf("requestCommentJump").some((c) => c.args[0] && ts.isConditionalExpression(c.args[0]) && /\bcommentId\b/.test(c.args[0].whenTrue.getText(c.file)) && /\bproperty:/.test(c.args[0].whenFalse.getText(c.file)))),
    ).toBe(true);
    // The menu: always the composer on the property.
    expect(ways.some((f) => !f.calls("findPropertyCommentThread") && f.callsOf("requestCommentJump").some((c) => /\bproperty:/.test(c.text)))).toBe(true);
    expect(ways.every((f) => openers.some((o) => f.callCount(o) >= 1))).toBe(true);
  });

  it("lets the editor answer a jump that names a property instead of a card", () => {
    const e = editor();
    // A jump that names a card selects it and stops there.
    expect(e.conditionals().some((c) => /\.commentId$/.test(c.test.text) && /\breturn\b/.test(c.then.text))).toBe(true);
    // One that names a property is parked in a state of the editor…
    const parked = e
      .conditionals()
      .filter((c) => /\.property$/.test(c.test.text))
      .flatMap((c) => c.then.callsOf(/^set\w+$/).map((s) => s.callee));
    const pairs = e.declarations().filter((d) => d.init.calls("useState")).map((d) => (d.at.node as ts.VariableDeclaration).name).filter(ts.isArrayBindingPattern);
    const parkedValues = pairs
      .filter((b) => { const s = b.elements[1]; return !!s && ts.isBindingElement(s) && parked.includes(s.name.getText()); })
      .map((b) => (b.elements[0] as ts.BindingElement).name.getText());
    expect(parkedValues.length, "a property jump is parked").toBeGreaterThan(0);
    // …and handed to the composer the property comment store asks — once the
    // note's text is here, because the composer quotes the value.
    const composers = e.callsOf("registerRequest").flatMap((c) => (c.args[0] && ts.isIdentifier(c.args[0]) ? [c.args[0].text] : []));
    expect(composers.length).toBeGreaterThan(0);
    const effects = e.functionsWhere((f) => composers.some((n) => f.calls(n)) && parkedValues.some((v) => f.uses(v)));
    expect(
      effects.some((f) => f.conditionals().some((c) => parkedValues.some((v) => c.test.text.includes(`!${v}`)) && /\.length === 0/.test(c.test.text) && /\breturn\b/.test(c.then.text))),
    ).toBe(true);
  });
});
