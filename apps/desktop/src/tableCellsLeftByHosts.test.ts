import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { REPO } from "./test-sourceTree";

/**
 * Both shells' editor hosts write what a table cell still holds before they
 * read the text they save, and while their bindings still point at the note
 * being left (strand zelle-offen-beim-zerstoeren, review 1, F4 and F5). The
 * hosts mount the whole app around the editor, so this reads their source:
 * the cleanup that destroys the session, and where `leaveTableCells` runs.
 */
const parse = (rel: string) => ts.createSourceFile(rel, readFileSync(join(REPO, rel), "utf8"), ts.ScriptTarget.Latest, true);

/** Every `useEffect`/`useLayoutEffect` call with the cleanup it returns and its deps. */
function effects(file: ts.SourceFile) {
  const out: { hook: string; cleanup: string; deps: string; start: number }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use(Layout)?Effect$/.test(node.expression.text)) {
      const [body, deps] = node.arguments;
      let cleanup = "";
      if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body))) {
        if (ts.isBlock(body.body)) {
          for (const st of body.body.statements) if (ts.isReturnStatement(st) && st.expression) cleanup = st.expression.getText(file);
        } else cleanup = body.body.getText(file);
      }
      out.push({ hook: node.expression.text, cleanup, deps: deps?.getText(file).replace(/\s+/g, "") ?? "", start: node.getStart(file) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

describe("editor hosts leave the table cells before the note goes", () => {
  it("desktop: the layout cleanup that destroys the session leaves the cells before it reads the text", () => {
    const sessionEnd = effects(parse("apps/desktop/src/components/Editor.tsx")).filter((e) => e.cleanup.includes("session.destroy()"));
    expect(sessionEnd).toHaveLength(1);
    const [e] = sessionEnd;
    expect(e.hook).toBe("useLayoutEffect");
    const leave = e.cleanup.indexOf("session.leaveTableCells()");
    const read = e.cleanup.indexOf("session.view.state.doc.toString()");
    expect(leave).toBeGreaterThan(-1);
    expect(read).toBeGreaterThan(leave);
  });

  it("phone: a layout cleanup with the session's keys leaves the cells, before the bindings of the next note come in", () => {
    const all = effects(parse("apps/mobile/src/EditorHost.tsx"));
    const sessionEnd = all.filter((e) => e.cleanup.includes("session.destroy()"));
    expect(sessionEnd).toHaveLength(1);
    const leaving = all.filter((e) => e.cleanup.includes("leaveTableCells()"));
    expect(leaving).toHaveLength(1);
    expect(leaving[0].hook).toBe("useLayoutEffect");
    expect(leaving[0].deps).toBe(sessionEnd[0].deps);
    // The bindings are set in a layout effect too: its set-up runs after every
    // layout cleanup, the passive session cleanup after it (React's commit order).
    const bindings = all.filter((e) => e.hook === "useLayoutEffect" && /depsRef\.current\s*=/.test(readFileSync(join(REPO, "apps/mobile/src/EditorHost.tsx"), "utf8").slice(e.start, e.start + 200)));
    expect(bindings).toHaveLength(1);
    expect(sessionEnd[0].cleanup.includes("leaveTableCells")).toBe(false);
  });
});
