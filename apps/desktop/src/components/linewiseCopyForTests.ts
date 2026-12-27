import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * CodeMirror remembers its last line-wise copy for the whole module (`lastLinewiseCopy` in @codemirror/view): a
 * paste of the same text without a selection then goes in above the caret's line. Tests with several views in one
 * run forget it between them, or one test's copy decides how the next one's paste lands (review 4 of issue #209,
 * F-F; twice an artefact of the review's probes). CodeMirror forgets it at its own copy of a selection: one runs here.
 */
export function forgetCodeMirrorLinewiseCopy(): void {
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({ parent, doc: "x" });
  try {
    view.focus();
    view.dispatch({ selection: EditorSelection.single(0, 1) });
    const event = new Event("copy", { bubbles: true, cancelable: true });
    const items = new Map<string, string>();
    Object.defineProperty(event, "clipboardData", {
      value: { setData: (t: string, v: string) => items.set(t, v), getData: (t: string) => items.get(t) ?? "", clearData: () => items.clear(), get types() { return [...items.keys()]; } },
    });
    view.contentDOM.dispatchEvent(event);
  } finally {
    view.destroy();
    parent.remove();
  }
}
