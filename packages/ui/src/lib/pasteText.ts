import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Pastes a text into a CodeMirror editor the way CodeMirror's own paste of a text does (`doPaste` in
 * @codemirror/view 6.43): through the editor's input filters (`EditorView.clipboardInputFilter`), and where the text
 * has as many lines as the editor has selections, one line into each (review of issue 214, F7: the whole text went
 * into every selection); otherwise the text replaces every selection. One step in the history, `input.paste`,
 * scrolled into view. Used where Plainva pastes a text itself: the menu's paste and a paste with HTML and no text.
 * Not CodeMirror's line-wise paste of its own copy of whole lines: that remembers its last copy, which only its own
 * paste sees.
 */
export function pasteTextIntoView(view: EditorView, input: string): void {
  let text = input;
  for (const filter of view.state.facet(EditorView.clipboardInputFilter)) text = filter(text, view.state);
  const { state } = view;
  const lines = state.toText(text);
  const ranges = state.selection.ranges;
  if (ranges.length > 1 && lines.lines === ranges.length) {
    let i = 1;
    view.dispatch(
      state.changeByRange((range) => {
        const line = lines.line(i++);
        return { changes: { from: range.from, to: range.to, insert: line.text }, range: EditorSelection.cursor(range.from + line.length, -1) };
      }),
      { userEvent: "input.paste", scrollIntoView: true },
    );
    return;
  }
  view.dispatch(state.replaceSelection(lines), { userEvent: "input.paste", scrollIntoView: true });
}
