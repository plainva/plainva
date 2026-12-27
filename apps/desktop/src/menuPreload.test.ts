// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { copyFromEditable, findEditable, preloadEditorMenu } from "@plainva/ui";

/**
 * The menu's copy runs inside its click once an editor stands (review 4 of issue #209): the desktop loads the menu's
 * way into an editor with the editor, so a pick waits for nothing, and a web view that asks for the person's action
 * (WebKit) still sees it. Its own file: the part must not be loaded by another test before this one.
 */
describe("the menu's part loads with the editor (review 4 of #209)", () => {
  const realExec = (document as unknown as { execCommand?: unknown }).execCommand;
  afterEach(() => {
    (document as unknown as { execCommand?: unknown }).execCommand = realExec;
    document.body.innerHTML = "";
  });

  it("once loaded, the menu's copy runs its command before its first wait", async () => {
    const calls: string[] = [];
    (document as unknown as { execCommand: (c: string) => boolean }).execCommand = (c) => { calls.push(c); return false; };
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({ parent, doc: "one two three" });
    view.dispatch({ selection: EditorSelection.single(0, 3) });
    view.focus();
    await preloadEditorMenu();
    void copyFromEditable(findEditable(view.contentDOM)!, false).catch(() => undefined);
    expect(calls).toEqual(["copy"]);
    view.destroy();
  });

  it("the desktop's editor loads it as soon as it stands", () => {
    const host = readFileSync(join(__dirname, "components", "Editor.tsx"), "utf8");
    expect(host).toMatch(/void preloadEditorMenu\(\)[^;]*;\s*const session = createEditorSession\(/);
  });
});
