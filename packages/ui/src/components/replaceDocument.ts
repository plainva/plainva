import type { EditorState, TransactionSpec } from "@codemirror/state";
import { minimalDocChange } from "../lib/textDiff";

/**
 * Turning the editor's document into another text without the view jumping
 * (finding 2026-12-20, strand `e2e-wackler-entwurf-wiederherstellen`).
 *
 * A change from 0 to the end of the document moves every position CodeMirror
 * maps through it to 0. Its scroll anchor too: unless the view stood exactly
 * at the bottom, it jumped to the top of the note (restoring a draft, a
 * property, a comment's edit, a parked suggestion). Here only the stretch that
 * differs is replaced; the common start and the common end stay where they
 * are, and with them the view, the selection and every mark outside.
 *
 * The document that results is the one a change of the whole document gives,
 * character for character: the text is read with the state's own line breaks
 * first (`toText`), as CodeMirror reads an inserted text, so a `\r\n` the
 * caller hands in is no lone `\r` against the document's `\n`.
 *
 * That holds for CodeMirror's default line separator only, which every
 * editor state of the app uses. A state with its own `lineSeparator` (say
 * `"\r\n"`) can split a stretch between a `\r` and a `\n` of the document,
 * and the partial change then gives another document than the whole one
 * (review of 2026-12-21, F1): whoever sets `lineSeparator` makes this compare
 * whole lines first.
 *
 * A text equal to the document still makes a change, as the change of the
 * whole document did: the last character replaced by itself (the selection
 * maps through that unchanged, see the tests). Whoever listens for a changed document (dirty state, the draft
 * journal, the save, the history) hears what it heard before. Only an empty
 * document stays without a change, as before.
 */
export function replaceDocument(state: EditorState, text: string, spec: Omit<TransactionSpec, "changes"> = {}): TransactionSpec {
  const current = state.doc.toString();
  const change = docChangeTo(state, text);
  if (change) return { ...spec, changes: change };
  const end = current.length;
  if (end === 0) return { ...spec };
  const pair = end >= 2 && isLow(current.charCodeAt(end - 1)) && isHigh(current.charCodeAt(end - 2));
  const from = pair ? end - 2 : end - 1;
  return { ...spec, changes: { from, to: end, insert: current.slice(from) } };
}

/**
 * Filling an empty note with `text` (the properties of a note that had none):
 * the document becomes `text`, the caret goes to its end, counted as the
 * editor counts it (`toText`, so a `\r\n` is one position).
 */
export function fillEmptyDocument(state: EditorState, text: string): TransactionSpec {
  return replaceDocument(state, text, { selection: { anchor: state.toText(text).length } });
}

/**
 * The one stretch that differs between the document and `text`, read with the
 * state's line breaks, or null when they are the same.
 */
export function docChangeTo(state: EditorState, text: string): { from: number; to: number; insert: string } | null {
  return minimalDocChange(state.doc.toString(), state.toText(text).toString());
}

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
