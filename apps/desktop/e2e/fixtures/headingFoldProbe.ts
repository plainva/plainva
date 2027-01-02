import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { foldedRanges } from "@codemirror/language";
import { markdownFolding } from "../../../../packages/ui/src/components/foldingExtension";
import { headingFoldExtension } from "../../../../packages/ui/src/components/headingFold";
import { markdownDecorationPlugin } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { jumpToLineTop } from "../../../../packages/ui/src/components/lineJump";
import { editorTheme, markdownTheme } from "../../../../packages/ui/src/components/MarkdownTheme";
import "../../../../packages/ui/src/styles/base-colors.css";
import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import "../../../../packages/ui/src/themes/index.css";
import "../../src/App.css";
import "../../../mobile/src/mobile.css";

/** A live-preview editor with the heading fold arrows (#242), as both shells mount it. */
export const HEADING_FOLD_DOC = [
  "# Project",
  "Intro line of the project.",
  "",
  "## Plan",
  "```sh",
  "# not a heading",
  "```",
  "Hidden plan line",
  "",
  "## Notes",
  "Notes line",
  "",
  "## Empty",
  "## Last",
  "Last line",
  "",
  "# Archive",
  "Archive line",
].join("\n");

function createProbe() {
  let view: EditorView | null = null;
  return {
    mount(shell: "mobile" | "desktop") {
      view?.destroy();
      const host = document.getElementById("host")!;
      host.replaceChildren();
      host.className = shell === "mobile" ? "m-editor" : "";
      document.documentElement.dataset.theme = "light";
      document.documentElement.dataset.themeName = "petrol";
      if (shell === "mobile") document.documentElement.dataset.density = "touch";
      else delete document.documentElement.dataset.density;
      view = new EditorView({ parent: host, state: EditorState.create({ doc: HEADING_FOLD_DOC, extensions: [
        markdown(), editorTheme, markdownTheme(), EditorView.lineWrapping, markdownDecorationPlugin(true), markdownFolding(), headingFoldExtension(),
        history(), keymap.of([...defaultKeymap, ...historyKeymap]),
        // as the editor session: the desktop draws its selection, the touch profile leaves it to the platform
        shell === "desktop" ? drawSelection() : [],
      ] }) });
    },
    text() { return view!.state.doc.toString(); },
    folds() {
      const out: Array<[number, number]> = [];
      foldedRanges(view!.state).between(0, view!.state.doc.length, (a, b) => { out.push([a, b]); });
      return out;
    },
    jump(line: number) { jumpToLineTop(view!, line); },
    head() { return view!.state.selection.main.head; },
    lineFrom(n: number) { return view!.state.doc.line(n).from; },
    caretTo(pos: number) { view!.dispatch({ selection: { anchor: pos } }); view!.focus(); },
  };
}
export type HeadingFoldProbeWindow = Window & { headingFoldProbe: ReturnType<typeof createProbe> };
(window as HeadingFoldProbeWindow).headingFoldProbe = createProbe();
