/**
 * The journal's write path — ONE for both shells (plan Journal, J2).
 *
 * Every change to a journal is the same steps: resolve the daily note (creating
 * it on the way, headless — decision E4), then read it, transform the text with
 * the pure functions of `@plainva/core` and write it as ONE step
 * (`updateVaultText`): the vault's chain reads the note inside the gate it
 * holds for it, so a sync pull, the open editor's autosave and a second capture
 * cannot land between the read and the write, and a lost update is not
 * possible. Where the note has an open conflict, the same change goes into the
 * person's own version as well — the pure functions find an entry by its
 * spelling. A window that reaches the chain over a bus redoes a change that
 * lost against another writer; when the note never holds still it gives up.
 *
 * The step goes through whatever the shell hands in — the desktop's vault
 * adapter, the phone's `vaultOps.update` — so own-write marking, backups, the
 * index and an encrypted workspace are the shell's one way, not a second.
 *
 * An OPEN editor of the note is part of the path, the way it is for every shared
 * write (graph actions, mention linking): its pending save is flushed BEFORE the
 * note is read — otherwise that save would overwrite the entry a second later,
 * or the two would meet as a conflict — and the shell's write tells the editor
 * afterwards, so the clean buffer adopts the line. What was typed is on disk by
 * then and stays.
 */
import {
  insertJournalEntry,
  journalTimeOf,
  parseJournal,
  removeJournalEntry,
  replaceJournalEntry,
  restoreJournalEntry,
  setJournalEntryTask,
  toggleJournalTask,
  updateVaultText,
  TextFileChangedError,
  type JournalEditFailure,
  type JournalEntry,
  type JournalEntryRef,
  type TaskBoxState,
  type TextUpdateFiles,
} from "@plainva/core";
import { flushPendingSave } from "../platform/services";

/**
 * The shell's files: its read, its write and its entry for a change of a note
 * that exists — own-write marking, index update and change notice included.
 */
export interface JournalFiles extends TextUpdateFiles {
  /** The daily note for a day, created without questions when it is missing; `null` = it cannot be created. */
  ensureDailyNote(date: Date): Promise<{ path: string; created: boolean } | null>;
}

/**
 * What it takes to take a change back. While the note still reads `after`, the
 * undo is exact — `before` goes back byte for byte. Once it has moved on, the
 * entry is taken out (or put back) by its spelling instead.
 */
export interface JournalUndo {
  path: string;
  before: string;
  after: string;
  kind: "insert" | "remove";
  entry: JournalEntry;
}

/**
 * `handed-over`: the writer no longer owns the entry (`JournalCapture.owns`), so nothing was written — another window
 * took it over and writes or offers it itself. Never said to the person; the caller drops its copy.
 */
export type JournalWriteFailure = JournalEditFailure | "no-note" | "changed" | "handed-over";
export type JournalWriteResult =
  | { ok: true; path: string; entry: JournalEntry; createdNote: boolean; undo: JournalUndo | null }
  | { ok: false; reason: JournalWriteFailure };

type Transform = (raw: string) => { ok: true; content: string; entry: JournalEntry } | { ok: false; reason: JournalEditFailure };

async function changeNote(
  files: TextUpdateFiles,
  path: string,
  transform: Transform,
): Promise<{ ok: true; before: string; after: string; entry: JournalEntry } | { ok: false; reason: JournalWriteFailure }> {
  // Unsaved typing in an open editor goes to disk first (see the head of this file).
  await flushPendingSave(path);
  let before: string, after: string;
  try {
    ({ before, text: after } = await updateVaultText(files, path, (raw) => {
      const edit = transform(raw);
      return edit.ok ? edit.content : null;
    }));
  } catch (error) {
    if (error instanceof TextFileChangedError) return { ok: false, reason: "changed" };
    throw error;
  }
  // What the change did, read from the note as it was changed. `after` is the
  // text that was written, not this second run's: ticking a repeating task
  // gives its successor a fresh id each time the transform runs.
  const edit = transform(before);
  if (!edit.ok) return edit;
  return { ok: true, before, after, entry: edit.entry };
}

export interface JournalCapture {
  /** The day the entry belongs to — today, unless a view captures into another day. */
  date: Date;
  text: string;
  /** The vault's journal heading (setting, default "Journal"). */
  heading: string;
  /** Capture as a task entry (`- [ ] 14:05 …`). */
  task?: boolean;
  /** The moment of capture; the entry is stamped with its local time. */
  now?: Date;
  /**
   * A time that was decided earlier (`HH:mm`) and wins over `now` — a share that
   * was planned before it was written keeps its time across a retry, which is
   * what lets the retry find its own entry instead of writing a second one.
   */
  time?: string;
  /**
   * Write it only if the day's note does not hold it yet — the same minute, the same text as the writer spells it, a
   * task only as a task (`standingJournalEntry`) — and answer the entry that stands there otherwise. For an entry that
   * may have been written already: one offered again in the capture dialog, a planned share retried after a crash.
   * Decided in the gate of the vault's chain, on the text the write replaces: nothing lands between the look and the
   * write (follow-up review of the day stream, nachzug-5a, rule 3).
   */
  once?: boolean;
  /**
   * Whether this writer still owns the entry, asked in the same gate right before the write. When it does not —
   * another window took the entry over — nothing is written and the answer is `handed-over` (rule 1 of nachzug-5a).
   */
  owns?: () => boolean;
}

/** One thought into the journal of its day. The daily note is created on the way when it is missing. */
export async function appendJournalEntry(files: JournalFiles, capture: JournalCapture): Promise<JournalWriteResult> {
  // The minute is the one it was captured at, read before anything is waited for: creating the day's note (or a write
  // ahead of this one) must not move it (review of the day stream follow-up, N2).
  const moment = capture.now ?? new Date();
  if (!capture.text.trim()) return { ok: false, reason: "empty" };
  const time = capture.time ?? journalTimeOf(moment);
  const spec = { heading: capture.heading, time, text: capture.text, task: capture.task ? ("open" as const) : null };
  // A text the journal cannot take is refused before a note is made for it.
  const probe = insertJournalEntry("", spec);
  if (!probe.ok) return probe;
  const note = await files.ensureDailyNote(capture.date);
  if (!note) return { ok: false, reason: "no-note" };
  // Decided in the gate, on the text the write replaces. The change is asked more than once: a chain over a bus asks
  // again when another writer came first, and a note with an open conflict is asked for the file and then for the
  // user's own version (`changeOf`). What is answered is the decision on the FILE's text as it stood when the write was
  // applied (`before`), never the last one asked: the working copy may hold the entry where the file does not, or the
  // other way round (second review of nachzug-5a, rule 4).
  type Decision =
    | { kind: "insert"; content: string; entry: JournalEntry }
    | { kind: "standing"; entry: JournalEntry }
    | { kind: "handed-over" }
    | { kind: "refused"; reason: JournalEditFailure };
  const decided = new Map<string, Decision>();
  const decide = (raw: string): Decision => {
    if (capture.owns && !capture.owns()) return { kind: "handed-over" };
    if (capture.once) {
      const standing = standingJournalEntry(raw, { heading: capture.heading, time, text: capture.text, task: capture.task === true });
      if (standing) return { kind: "standing", entry: standing };
    }
    const edit = insertJournalEntry(raw, spec);
    return edit.ok ? { kind: "insert", content: edit.content, entry: edit.entry } : { kind: "refused", reason: edit.reason };
  };
  // Unsaved typing in an open editor goes to disk first (see the head of this file).
  await flushPendingSave(note.path);
  let before: string, after: string;
  try {
    ({ before, text: after } = await updateVaultText(files, note.path, (raw) => {
      const decision = decide(raw);
      decided.set(raw, decision);
      return decision.kind === "insert" ? decision.content : null;
    }));
  } catch (error) {
    if (error instanceof TextFileChangedError) return { ok: false, reason: "changed" };
    throw error;
  }
  const done = decided.get(before);
  // Nothing was decided on the text the files say they changed: nothing of this entry was written there.
  if (!done) return { ok: false, reason: "changed" };
  switch (done.kind) {
    case "handed-over": return { ok: false, reason: "handed-over" };
    case "refused": return { ok: false, reason: done.reason };
    case "standing": return { ok: true, path: note.path, entry: done.entry, createdNote: note.created, undo: null };
    case "insert":
      return {
        ok: true, path: note.path, entry: done.entry, createdNote: note.created,
        undo: { path: note.path, before, after, kind: "insert", entry: done.entry },
      };
  }
}

/**
 * Writes an entry once (`JournalCapture.once`): when the day's note already holds it, nothing is written and that
 * entry is answered. For an entry of Today's capture line offered again in the capture dialog (follow-up review of
 * the day stream, nachzug-5), so that saving it there never writes it a second time. `now` is the moment it was first
 * captured: its minute stays the one it was typed at.
 */
export function appendJournalEntryOnce(files: JournalFiles, capture: JournalCapture & { now: Date }): Promise<JournalWriteResult> {
  return appendJournalEntry(files, { ...capture, once: true });
}

/**
 * The entry of `raw`'s journal that is this one — the same minute, the same text as the writer spells it, a task only
 * as a task —, or `null`. What a write with `once` asks in the gate (`appendJournalEntryOnce`, `appendPlannedJournalEntry`),
 * and what the capture dialog's window asks before it offers an entry again.
 */
export function standingJournalEntry(raw: string, entry: { heading: string; time: string; text: string; task: boolean }): JournalEntry | null {
  const probe = insertJournalEntry("", { heading: entry.heading, time: entry.time, text: entry.text, task: entry.task ? "open" : null });
  if (!probe.ok) return null;
  return parseJournal(raw, { heading: entry.heading }).entries.find(
    (e) => e.time === probe.entry.time && e.text === probe.entry.text && (e.task !== null) === entry.task,
  ) ?? null;
}

/** An entry whose day, time and text were fixed BEFORE it is written — the share target plans its import durably. */
export interface PlannedJournalEntry {
  /** Local day `YYYY-MM-DD`. */
  date: string;
  /** `HH:mm`. */
  time: string;
  heading: string;
  text: string;
  /**
   * The entry is a task with an open box — what somebody asked to have noted
   * as a task where no task database takes it (AI harness P4.7). Additive: a
   * plan made without it is a plain entry.
   */
  task?: boolean;
}

/**
 * Writes a planned entry and resolves with the note it went to — or `null` when
 * it cannot be written. IDEMPOTENT: a retry after a crash finds the entry a
 * finished attempt left behind (same time, same text as the writer spells it)
 * and writes nothing. A planned task is found only in a task and a plain entry
 * only in a plain one: the same words in the same minute, once as a task and
 * once as a note, are two things somebody said.
 */
export async function appendPlannedJournalEntry(files: JournalFiles, planned: PlannedJournalEntry): Promise<string | null> {
  const [year, month, day] = planned.date.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  // The look for a finished attempt and the write are one step in the gate (`once`), as for the capture dialog: a
  // second writer landing between them can no longer make it two (review of nachzug-5a, B2; both shells).
  const result = await appendJournalEntry(files, { date, text: planned.text, heading: planned.heading, time: planned.time, once: true, ...(planned.task ? { task: true } : {}) });
  return result.ok ? result.path : null;
}

export interface JournalTarget { path: string; entry: JournalEntryRef; heading: string }

/** New text (and optionally a new time) for an entry, in place. */
export async function editJournalEntry(files: JournalFiles, target: JournalTarget, change: { text: string; time?: string }): Promise<JournalWriteResult> {
  const changed = await changeNote(files, target.path, (raw) => replaceJournalEntry(raw, target.entry, change, { heading: target.heading }));
  return changed.ok ? { ok: true, path: target.path, entry: changed.entry, createdNote: false, undo: null } : changed;
}

/** Turns an entry into a checkbox task the task view knows (decision E8) — or, with `null`, back into a plain entry. */
export async function setJournalEntryTaskState(files: JournalFiles, target: JournalTarget, task: TaskBoxState | null): Promise<JournalWriteResult> {
  const changed = await changeNote(files, target.path, (raw) => setJournalEntryTask(raw, target.entry, task, { heading: target.heading }));
  return changed.ok ? { ok: true, path: target.path, entry: changed.entry, createdNote: false, undo: null } : changed;
}

/** A tap on the box of a task entry: open ↔ done, with the completion date the task view writes. */
export async function toggleJournalEntryTask(files: JournalFiles, target: JournalTarget, options: { today?: string } = {}): Promise<JournalWriteResult> {
  const changed = await changeNote(files, target.path, (raw) => toggleJournalTask(raw, target.entry, { heading: target.heading, ...options }));
  return changed.ok ? { ok: true, path: target.path, entry: changed.entry, createdNote: false, undo: null } : changed;
}

/** Removes an entry. The result carries what it takes to put it back. */
export async function deleteJournalEntry(files: JournalFiles, target: JournalTarget): Promise<JournalWriteResult> {
  const changed = await changeNote(files, target.path, (raw) => {
    const removal = removeJournalEntry(raw, target.entry, { heading: target.heading });
    return removal.ok ? { ok: true, content: removal.content, entry: removal.removed } : removal;
  });
  if (!changed.ok) return changed;
  return {
    ok: true, path: target.path, entry: changed.entry, createdNote: false,
    undo: { path: target.path, before: changed.before, after: changed.after, kind: "remove", entry: changed.entry },
  };
}

/**
 * Takes a capture or a deletion back. Exact while nothing else touched the note;
 * afterwards by the entry's spelling — never by overwriting what somebody else
 * wrote in the meantime.
 */
export async function undoJournalChange(files: TextUpdateFiles, undo: JournalUndo, heading: string): Promise<boolean> {
  const undone = (raw: string): string | null => {
    if (raw === undo.after) return undo.before;
    if (undo.kind === "insert") {
      const removal = removeJournalEntry(raw, undo.entry, { heading });
      return removal.ok ? removal.content : null;
    }
    const restored = restoreJournalEntry(raw, undo.entry, { heading });
    return restored.ok ? restored.content : null;
  };
  await flushPendingSave(undo.path);
  try {
    const { before } = await updateVaultText(files, undo.path, undone);
    return undone(before) !== null;
  } catch (error) {
    if (error instanceof TextFileChangedError) return false;
    throw error;
  }
}
