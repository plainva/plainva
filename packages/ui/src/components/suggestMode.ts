import { Compartment, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { loadPart } from "../lib/partLoad";
import { docChangeTo } from "./replaceDocument";

/**
 * The suggestion mode inside the editor (plan Vorschlagsmodus, V2; word-level
 * since the maintainer's test of 2026-09-03).
 *
 * The person types in a COPY of the note while the file stays the base. The
 * mode draws every change Word-style, INSIDE the paragraph: the words that
 * went away struck through where they stood, the words that came marked -
 * so a changed clause reads as a changed clause, not as a paragraph that was
 * deleted and written again. The host never saves while the mode is on.
 * Sending turns the changes between base and copy into proposal records, one
 * per change; discarding puts the base back. Both leave the file as it was.
 *
 * The change list is `presentableDiff` from the merge package: a
 * character diff aligned to word boundaries, which is exactly the grain a
 * reader decides on. The merge package's own unified view worked in lines,
 * and a one-word edit became a whole paragraph in red and a whole paragraph
 * in green (finding 2026-09-03).
 *
 * The merge package loads with the mode, not with the editor (performance plan L5): `start` sets the base at once and
 * asks for the package; until it is there — the first moments of the mode — the change list is the one stretch
 * between the common start and the common end of the two texts, and the marks follow when it arrives.
 */
export interface SuggestionChunk {
  /** Range in the BASE document that goes away (empty for a pure insertion). */
  fromA: number;
  toA: number;
  /** What replaces it, taken from the copy. Empty for a pure deletion. */
  replacement: string;
}

/** The base the mode started from; null outside the mode. */
const baseField = StateField.define<string | null>({
  create: () => null,
  update: (value) => value,
});

/** The struck words, drawn where they stood. */
class DeletedWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: DeletedWidget): boolean {
    return other.text === this.text;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("del");
    el.className = "cm-suggest-del";
    el.textContent = this.text;
    return el;
  }
  ignoreEvent(): boolean {
    return false;
  }
}

interface DiffChange {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}
type Diff = (a: string, b: string) => readonly DiffChange[];

let diff: Diff | null = null;
let loading: Promise<void> | null = null;

/** The waits between the tries of one load: at once, after 250 ms, after 1 s. */
const DIFF_RETRY_MS = [250, 1000] as const;

/**
 * Loads the word diff of the merge package; resolves at once once it is there. A load that fails is tried again a
 * few times, and a load that gave up is not kept: the next ask tries anew (review of L5, 2026-11-25).
 */
export function loadSuggestionDiff(load: () => Promise<{ presentableDiff: Diff }> = () => loadPart(() => import("@codemirror/merge"))): Promise<void> {
  if (diff) return Promise.resolve();
  loading ??= (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        // Each try has an end (`loadPart`): a load that hangs fails like one that failed, and the send says so.
        diff = (await loadPart(load)).presentableDiff;
        return;
      } catch (error) {
        if (attempt >= DIFF_RETRY_MS.length) {
          loading = null;
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, DIFF_RETRY_MS[attempt]));
      }
    }
  })();
  return loading;
}

/**
 * The changes between the two texts for the DRAWING only: the word diff, or until it has loaded the one stretch
 * between the common start and the common end. What is written — the chunks a proposal is made of — never comes from
 * this stretch: `suggestionChunks` asks the word diff and nothing else.
 */
function drawnChanges(a: string, b: string): readonly DiffChange[] {
  if (diff) return diff(a, b);
  if (a === b) return [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [{ fromA: start, toA: a.length - end, fromB: start, toB: b.length - end }];
}

/** The word diff arrived: draw the marks again. */
const diffLoaded = StateEffect.define<null>();

const insertedMark = Decoration.mark({ class: "cm-suggest-ins" });

function buildDecorations(state: EditorState): DecorationSet {
  const base = state.field(baseField, false) ?? null;
  if (base === null) return Decoration.none;
  const current = state.doc.toString();
  const ranges = [];
  for (const change of drawnChanges(base, current)) {
    const gone = base.slice(change.fromA, change.toA);
    if (gone.length > 0) ranges.push(Decoration.widget({ widget: new DeletedWidget(gone), side: -1 }).range(change.fromB));
    if (change.toB > change.fromB) ranges.push(insertedMark.range(change.fromB, change.toB));
  }
  return Decoration.set(ranges, true);
}

const decorationField = StateField.define<DecorationSet>({
  create: buildDecorations,
  update: (deco, tr) => (tr.docChanged || tr.effects.some((e) => e.is(diffLoaded)) ? buildDecorations(tr.state) : deco),
  provide: (field) => EditorView.decorations.from(field),
});

const suggestTheme = EditorView.baseTheme({
  // The app's two tones - the same the cards and the reader use (K5).
  ".cm-suggest-del": {
    backgroundColor: "var(--error-bg)",
    color: "var(--error-text)",
    textDecoration: "line-through",
    textDecorationThickness: "1px",
    borderRadius: "var(--radius-xs)",
    padding: "0 var(--space-1)",
  },
  ".cm-suggest-ins": {
    backgroundColor: "var(--success-bg)",
    color: "var(--success-text)",
    borderBottom: "2px solid var(--success-border)",
    borderRadius: "var(--radius-xs)",
  },
});

export function createSuggestMode() {
  const comp = new Compartment();
  return {
    /** Off by default: the compartment holds nothing until the mode starts. */
    extension: comp.of([]) as Extension,
    start(view: EditorView, onChunks?: (count: number) => void): void {
      const original = view.state.doc.toString();
      view.dispatch({
        effects: comp.reconfigure([
          baseField.init(() => original),
          decorationField,
          suggestTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && onChunks) onChunks(drawnChunkCount(update.state));
          }),
        ]),
      });
      onChunks?.(0);
      if (!diff) {
        // A load that fails here is asked again by the send (`suggestionChunksReady`); the drawing stays coarse.
        void loadSuggestionDiff().then(
          () => {
            if (suggestionBase(view.state) === null) return;
            view.dispatch({ effects: diffLoaded.of(null) });
            onChunks?.(drawnChunkCount(view.state));
          },
          () => undefined,
        );
      }
    },
    /** Leaves the mode and puts the base back; the copy's edits are gone. */
    stop(view: EditorView): void {
      const original = suggestionBase(view.state);
      // Only the stretch that differs: replaced whole, the view jumped to the
      // top of the note (finding 2026-12-20, `replaceDocument`).
      view.dispatch({
        changes: (original !== null ? docChangeTo(view.state, original) : null) ?? undefined,
        effects: comp.reconfigure([]),
      });
    },
  };
}

/** The base text the mode started from, or null outside the mode. */
export function suggestionBase(state: EditorState): string | null {
  return state.field(baseField, false) ?? null;
}

/** How many changes the count beside the mode shows: drawing only, coarse until the word diff is there. */
function drawnChunkCount(state: EditorState): number {
  const original = suggestionBase(state);
  return original === null ? 0 : drawnChanges(original, state.doc.toString()).length;
}

/** The word diff is not loaded: a proposal is never made of anything else (review of L5, 2026-11-25). */
export class SuggestionDiffNotLoaded extends Error {
  constructor() {
    super("suggestion-diff-not-loaded");
    this.name = "SuggestionDiffNotLoaded";
  }
}

/**
 * The changes between base and copy, as the shell writes them - base order,
 * front to back, one per changed clause rather than one per paragraph. Only
 * from the word diff: before it is loaded this throws, and a shell asks
 * `suggestionChunksReady`, which waits for it.
 */
export function suggestionChunks(state: EditorState): SuggestionChunk[] {
  const original = suggestionBase(state);
  if (original === null) return [];
  if (!diff) throw new SuggestionDiffNotLoaded();
  const current = state.doc.toString();
  return diff(original, current).map((change) => ({
    fromA: change.fromA,
    toA: change.toA,
    replacement: current.slice(change.fromB, change.toB),
  }));
}

/** The chunks of this state once the word diff is loaded (loading it, and trying again, where it is not). */
export async function suggestionChunksReady(state: EditorState): Promise<SuggestionChunk[]> {
  if (suggestionBase(state) === null) return [];
  await loadSuggestionDiff();
  return suggestionChunks(state);
}
