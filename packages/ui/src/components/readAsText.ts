import type { BoundedRange } from "@plainva/core";
import { ChangeSet, StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Transaction } from "@codemirror/state";
import { noteScanner, scanHere, type NoteScanner, type ReadAsTextState } from "./readAsTextScan";
import { EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/**
 * The stretches of the note the parse budget reads as text (`inlineParseBudget.ts`
 * in core: a paragraph or table over its own budget, the heaviest blocks of a
 * note over the note's budget), for the editor (L14, Gesamtplan Leistung § 3a.2).
 * There the live preview draws no widget and no formatting but the source, as
 * the reading view shows it: one decision for every reader of the note.
 *
 * The scan reads the whole note. It runs when the note opens, and after an
 * edit once the typing pauses (`SCAN_PAUSE_MS`), not at every keystroke; in
 * between, the stretches move with the text. It runs on a thread of its own
 * where one can be had (`readAsTextScan.ts`), the scan of the opened note too:
 * it held the editor's thread for most of a second at every pause at a journal
 * of 300 KB with the phone's budget, and as long when the note opened (review
 * of L14, rounds eight and nine). Until its first stretches arrive, the opened
 * note has none — the editor draws it as `main` does; where no thread can be
 * had, the note is scanned as it opens. The stretches move with the edits made
 * while a scan ran. A scan after an edit hands the
 * stretches it replaces along (`readAsTextParts` with `previous`): the blocks
 * read as text stay text within a tenth under the note's budget, so that the
 * typing at the threshold turns no block back and forth.
 */

export type { ReadAsTextState } from "./readAsTextScan";

/** New stretches, from a scan of the whole note. */
const setReadAsText = StateEffect.define<ReadAsTextState>();

/** How long the typing pauses before the note is scanned again. */
export const SCAN_PAUSE_MS = 400;

const moved = (ranges: readonly BoundedRange[], changes: ChangeDesc): readonly BoundedRange[] =>
  ranges.map((range) => ({ ...range, from: changes.mapPos(range.from, 1), to: changes.mapPos(range.to, -1) })).filter((range) => range.to > range.from);

/** The stretches of a note opened while its first scan runs on its thread: none yet. */
const NOT_YET: ReadAsTextState = Object.freeze({ ranges: [], unread: [] });

export const readAsTextField = StateField.define<ReadAsTextState>({
  create: (state) => scanHere(state.doc.toString()),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setReadAsText)) return effect.value;
    if (!tr.docChanged || value.ranges.length === 0) return value;
    return { ranges: moved(value.ranges, tr.changes), unread: moved(value.unread, tr.changes) };
  },
});

/** Whether the scan of the note gave new stretches in `tr`: every drawing that asks `readAsTextTouches` decides anew. */
export function readAsTextChanged(tr: Transaction): boolean {
  return tr.effects.some((effect) => effect.is(setReadAsText));
}

/** Whether `[from, to)` meets a stretch read as text (false where the field is not installed). */
export function readAsTextTouches(state: EditorState, from: number, to: number): boolean {
  const ranges = state.field(readAsTextField, false)?.ranges;
  if (!ranges || ranges.length === 0) return false;
  let lo = 0;
  let hi = ranges.length;
  // The first stretch that ends after `from`.
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].to <= from) lo = mid + 1;
    else hi = mid;
  }
  return lo < ranges.length && ranges[lo].from < Math.max(to, from + 1);
}

/** `set` without the decorations that meet a stretch read as text. */
export function withoutReadAsText(state: EditorState, set: DecorationSet): DecorationSet {
  const ranges = state.field(readAsTextField, false)?.ranges;
  if (!ranges || ranges.length === 0) return set;
  return set.update({ filter: (from, to) => !readAsTextTouches(state, from, to) });
}

const sameRanges = (a: readonly BoundedRange[], b: readonly BoundedRange[]): boolean =>
  a.length === b.length && a.every((range, i) => range.from === b[i].from && range.to === b[i].to && !!range.table === !!b[i].table && !!range.block === !!b[i].block);

const rescan = (onChange?: (state: ReadAsTextState) => void, scanner: () => NoteScanner = noteScanner) =>
  ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | null = null;
      private readonly scanner = scanner();
      /** The edits since the scan asked last began, while it runs on its thread: its stretches move with them. */
      private since: ChangeSet | null = null;
      private asked = 0;
      private gone = false;
      constructor(private readonly view: EditorView) {
        onChange?.(view.state.field(readAsTextField));
        // Opened without a scan (`deferOpen`): the first one is asked at once, on its thread.
        if (view.state.field(readAsTextField) === NOT_YET) this.timer = setTimeout(() => this.ask(), 0);
      }
      update(update: ViewUpdate) {
        if (update.transactions.some(readAsTextChanged)) onChange?.(update.state.field(readAsTextField));
        if (!update.docChanged) return;
        if (this.since) this.since = this.since.compose(update.changes);
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.ask(), SCAN_PAUSE_MS);
      }
      private ask() {
        this.timer = null;
        const current = this.view.state.field(readAsTextField);
        // The stretches read as text so far, moved with the edits: within a tenth under the budget they stay.
        const result = this.scanner.scan(this.view.state.doc.toString(), current === NOT_YET ? undefined : current.ranges);
        if (!(result instanceof Promise)) {
          this.take(result);
          return;
        }
        // On its own thread (review of L14, round eight: the scan held the editor's thread for most of a second at
        // every pause in typing). The edits made meanwhile move its stretches; a scan asked later replaces it.
        const ask = ++this.asked;
        this.since = ChangeSet.empty(this.view.state.doc.length);
        void result.then((next) => {
          if (this.gone || ask !== this.asked || !next) return;
          const since = this.since;
          this.since = null;
          this.take(since ? { ranges: moved(next.ranges, since), unread: moved(next.unread, since) } : next);
        });
      }
      private take(next: ReadAsTextState) {
        const current = this.view.state.field(readAsTextField);
        if (current === NOT_YET || !sameRanges(next.ranges, current.ranges) || !sameRanges(next.unread, current.unread)) this.view.dispatch({ effects: setReadAsText.of(next) });
      }
      destroy() {
        this.gone = true;
        if (this.timer) clearTimeout(this.timer);
        this.scanner.dispose();
      }
    },
  );

/**
 * The stretches read as text, kept for the note in the editor; `onChange`
 * hears them when the editor opens and at every new scan — the note's notice
 * (`ReadAsTextNotice`) reads the editor's decision, not one of its own.
 * `deferOpen`: the opened note is scanned on the scanner's thread, not as it
 * opens — where a worker can be had at all.
 */
export function readAsText(onChange?: (state: ReadAsTextState) => void, scanner?: () => NoteScanner, deferOpen = typeof Worker !== "undefined"): Extension {
  return [deferOpen ? readAsTextField.init(() => NOT_YET) : readAsTextField, rescan(onChange, scanner)];
}
