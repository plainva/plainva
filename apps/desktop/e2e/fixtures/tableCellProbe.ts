import { EditorState } from "@codemirror/state";
import { EditorView, drawSelection, keymap } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { markdownDecorationPlugin, tableField } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { leaveAllTableCells } from "../../../../packages/ui/src/components/tableCellsOwed";
import { getDiagnostics } from "../../../../packages/ui/src/services/diagnosticsLog";
import { editorTheme, markdownTheme } from "../../../../packages/ui/src/components/MarkdownTheme";
import { heldFieldBlur, installSystemMenuFocusGuard, releaseHeldFieldBlur } from "../../../../packages/ui/src/lib/systemMenuFocus";
import "../../../../packages/ui/src/styles/base-colors.css";
import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import "../../../../packages/ui/src/themes/index.css";
import "../../src/App.css";

/**
 * A Markdown table in the live preview, mounted bare (issue #118): the
 * WebKit job is the engine of the Linux shell, the Chromium suite the
 * engine of Android, and both are where a click into an open cell field
 * could not place the caret.
 */
export const TABLE_DOC = [
  "Text above the table",
  "",
  "| Topic | Note |",
  "| --- | --- |",
  "| short | A cell with enough words to place the caret somewhere in its middle |",
  "",
  "Text below the table",
].join("\n");

const extensions = () => [
  markdown({ base: markdownLanguage }), editorTheme, markdownTheme(), EditorView.lineWrapping, drawSelection(), keymap.of(defaultKeymap),
  markdownDecorationPlugin(true), tableField(true),
];

function createProbe() {
  let view: EditorView;
  // As both shells do at start (webviewHardening.ts, the phone's main.tsx).
  installSystemMenuFocusGuard();
  return {
    mount() {
      view?.destroy();
      const host = document.getElementById("host")!;
      host.replaceChildren();
      document.documentElement.dataset.theme = "light";
      document.documentElement.dataset.themeName = "petrol";
      // The caret parks on the first line, so the table shows as its widget.
      view = new EditorView({ parent: host, state: EditorState.create({ doc: TABLE_DOC, selection: { anchor: 0 }, extensions: extensions() }) });
    },
    doc() {
      return view.state.doc.toString();
    },
    /** Whether a blur waits behind the system's menu (lib/systemMenuFocus.ts). */
    held() {
      return heldFieldBlur() !== null;
    },
    /**
     * The same note changed from outside above the table, as a sync takes it
     * in (a minimal change at the start): the table is drawn anew.
     */
    writeAbove(text: string) {
      view.dispatch({ changes: { from: 0, insert: text } });
    },
    /** Another note in the same editor, as a tab switch gives it (`setState`, no update). */
    switchTo(text: string) {
      view.setState(EditorState.create({ doc: text, selection: { anchor: 0 }, extensions: extensions() }));
    },
    /** What the app does before it goes (beforeLeaving.ts). */
    leave() {
      releaseHeldFieldBlur();
    },
    /** What the app does before it goes for the cells of a table, without the blur (beforeLeaving.ts, the phone's appLifecycle.ts). */
    leaveCells() {
      leaveAllTableCells();
    },
    /**
     * A long note: `paragraphs` lines of prose, then the table of
     * `TABLE_DOC` and a line below, scrolled so the table is in view (the
     * caret stays on the first line, so the table shows as its widget).
     */
    showLongNote(paragraphs: number) {
      const prose = Array.from({ length: paragraphs }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
      this.switchTo(`${prose}\n\n${TABLE_DOC}\n`);
      const at = view.state.doc.toString().indexOf("| Topic |");
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "center" }) });
    },
    /**
     * The whole note replaced from outside, every line above the table
     * different, as a sync of a note edited on another device can bring it:
     * the parse has to read it all again before it reaches the table.
     */
    replaceAboveTheTable() {
      const text = view.state.doc.toString();
      view.dispatch({ changes: { from: 0, to: text.length, insert: text.replaceAll("Zeile ", "Line ") } });
    },
    /** The ways the carrying over of a cell went, as the diagnostics log names them (never the text). */
    carryLog() {
      return getDiagnostics().map((d) => d.message).filter((m) => m.startsWith("table cell carr"));
    },
  };
}

export type TableCellProbeWindow = Window & { tableCellProbe: ReturnType<typeof createProbe> };
(window as unknown as TableCellProbeWindow).tableCellProbe = createProbe();
