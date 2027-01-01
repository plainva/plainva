import { deleteFrontmatterPath, readFrontmatterPath, readTasksMetadata, resolveTaskOrdinal, rewriteChecklistTaskText, scanTasks, setFrontmatterPath, setTasksDue, sourceLinesOf, tasksDayNumber, type ChecklistMutationResult, type ScannedTask, type TextChange } from "@plainva/core";
import i18n from "i18next";
import { parseDueValue } from "../pim/dueTime";
import { formatPickedDay } from "./dueLabel";
import { DUE_TIME, type DuePick } from "./dueQuickChoices";
import { errorText } from "./errorText";
import { toast } from "../services/toastStore";
import { isFileNotFound } from "./movedNote";
import { isOpenState, type PlannerRow } from "./taskPlanner";
import { formatMinuteOfDay } from "./dateTimeFormat";

/**
 * Moving a task's due day (plan Befunde 2026-10-06, W2/W3), shared by both
 * shells: a tap on a task's date opens the date picker, and "all overdue to
 * today" moves a whole section at once.
 *
 * Both task sources are written the way they are stored. A database entry
 * keeps its due value in the database's date column; a move changes the DAY
 * there, so a task due at 14:00 stays due at 14:00 — unless the change names a
 * time of day too (wishes 2026-10-24, E2: "Change due date" with a time). A
 * checkbox carries the Tasks plugin's `📅` field on its line, and its time
 * right after the date (`📅 2026-11-06 14:30`, plan Rückmeldungen 2026-11-05,
 * E3) — the one spelling Plainva reads and reminds of.
 *
 * Every write answers with what it would take to put things back — the same
 * kind of change, pointing at the day that was there — so "Undo" is this
 * function called again, not a second code path. A task that had NO date is put
 * back by taking the date away again: that is what `day: null` is for. A
 * checkbox's Undo carries the line as it was, too (`exact`): while the line is
 * still the one this write left, Undo writes it back byte for byte, the
 * field's sign, its place and everything around it; a line changed since is
 * moved to the day it had, as before.
 */

/** What a checkbox line is found by; `text` is the line as the index listed it. */
export interface TaskDueLineRef {
  ordinal: number;
  text: string;
  taskId?: string;
}

/**
 * `day: null` takes the date away (and a checkbox's time with it).
 *
 * A database entry may name a time of day as well (`time`, 24-hour `HH:MM`):
 * absent — the time that is written stays as it is (a plain move, "All to
 * today"); `null` — the task is due all day, a time written there goes; a
 * time — it is written in the value's own spelling (`T` or a space, seconds and
 * a zone after it stay), or as `YYYY-MM-DDTHH:MM` where there was none, the
 * form a captured task gets. `exact` is what Undo carries: the whole value as
 * it stood, written back verbatim.
 *
 * A checkbox's `time` follows the same three meanings: absent keeps a time
 * written after the date, `null` removes it, a time writes `📅 YYYY-MM-DD HH:MM`.
 *
 * `noteAfter` is what a checkbox's Undo carries besides: the note as the write
 * left it — the file as the chain put it on disk (in its shape's line ends), and
 * the working copy of an open conflict as the change left it (review 1 of the
 * follow-up, F-B and F-C). While the note is still exactly one of these, Undo finds its line where the
 * write left it. Once anything in the note changed, it finds the line only where
 * that is proven (`provenTaskOrdinal`): by the task's `🆔`, or, without one,
 * where the line stands among the leading or trailing lines that stayed exactly
 * as the write left them, whole lines with their ends, and its text stands on
 * no other task, then or now. Anywhere else Undo leaves the note alone (counted
 * as skipped): a line's place or its text alone does not prove it, a deleted
 * line's twin moves up to both (review 3, F7), and a run of equal characters
 * can end inside a line whose lead (indent, quote) is another's (F-A). Once the
 * note changed, Undo also leaves a line alone whose due date (day and time) is
 * no longer the one the write left (`exact.written`): a task moved again since
 * keeps its newer date (F-E), while words typed into the line do not stop it.
 */
export type TaskDueChange =
  | { source: "database"; path: string; day: string | null; time?: string | null; exact?: string }
  | { source: "note"; path: string; task: TaskDueLineRef; day: string | null; time?: string | null; exact?: TaskLineBack; noteAfter?: readonly string[] };

/**
 * What Undo of a checkbox write carries: the text behind the box this write
 * left (`written`) and the one that stood there before (`was`), both as they
 * are in the note.
 */
export interface TaskLineBack {
  written: string;
  was: string;
}

/**
 * Both writes are the shell's entry for a change of a note where it lies
 * (`updateTextFile` of the vault's chain): the change gets the note's text as
 * it is at that moment and answers the new one — more than once where the
 * note has an open conflict, so it keeps nothing on the way. They resolve with
 * the text the note had, and what moved is read from that.
 */
export interface TaskDueDeps {
  /** The shell's change of a note that holds checkboxes; `null` leaves the note alone. */
  updateNoteText(path: string, change: TextChange): Promise<{ before: string; text: string }>;
  /** The shell's task-note write path (index, sync queue, the nudge to the provider). */
  writeDbNote(path: string, mutate: (raw: string) => string): Promise<{ before: string }>;
  /** The database's date column (`taskDbDueKey`); null: its entries cannot carry a date. */
  dueKey: string | null;
}

export interface TaskDueOutcome {
  /** How many tasks now carry their new day. */
  moved: number;
  /** Tasks that were left alone: gone or changed since they were listed. */
  skipped: number;
  /**
   * Checkboxes whose due date was not taken away because a second due date
   * stands on the line and would become its due date (`setTasksField`): the
   * line stays as it is, and the shells say so (`taskDueKeptText`).
   */
  kept: number;
  /**
   * Notes that are there and could not be read or written, with the reason
   * and how many of their tasks were to move: a properties block the writer
   * refuses, a file another program holds, an error of the vault. They used to
   * be counted as skipped, and the shells said of them that they had "changed
   * in the meantime" (finding 2026-10-12). One entry per note.
   */
  failed: Array<{ path: string; message: string; tasks: number }>;
  /** The same changes pointing back at the day each task had — hand it to `applyTaskDueChanges` to undo. */
  undo: TaskDueChange[];
  /** Notes with checkboxes that were rewritten, for the shell's index update. */
  notePaths: string[];
  /** The checkbox lines that moved, with the text they carry now — what a view shows until the index catches up. */
  lines: Array<{ path: string; ordinal: number; text: string; day: string | null; time?: string | null }>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_PREFIX = /^(\d{4}-\d{2}-\d{2})/;

/**
 * A stored due value with another day. What follows the day — a time of day,
 * seconds, a zone — is kept as written; a value that is not a date is replaced.
 */
export function withDueDay(raw: unknown, day: string): string {
  const text = raw == null ? "" : String(raw).trim();
  const head = DAY_PREFIX.exec(text);
  return head ? day + text.slice(head[1].length) : day;
}

/**
 * A stored due value with another day and, where `time` says so, another
 * time of day (see `TaskDueChange`). `time: null` makes the task all-day; a
 * value the reader already takes as all-day — a bare day, or a tool's stamp
 * of midnight — keeps what follows its day, so nothing is reformatted that
 * did not change.
 */
export function withDueDayAndTime(raw: unknown, day: string, time: string | null | undefined): string {
  if (time === undefined) return withDueDay(raw, day);
  const text = raw == null ? "" : String(raw).trim();
  if (time === null) return parseDueValue(text)?.minutes === undefined ? withDueDay(text, day) : day;
  const clock = /^\d{4}-\d{2}-\d{2}([T ])\d{2}:\d{2}/.exec(text);
  return clock ? day + clock[1] + time + text.slice(clock[0].length) : `${day}T${time}`;
}

function storedDay(raw: unknown): string | null {
  const head = DAY_PREFIX.exec(raw == null ? "" : String(raw).trim());
  return head ? head[1] : null;
}

/** Whether two texts behind a box carry the same due date, day and time. */
function sameDue(a: string, b: string): boolean {
  const x = readTasksMetadata(a), y = readTasksMetadata(b);
  return x.due === y.due && x.dueTime === y.dueTime;
}

/** `resolveTaskOrdinal` on a scan already at hand. */
function ordinalIn(tasks: readonly ScannedTask[], reference: TaskDueLineRef): number {
  if (reference.taskId) {
    const matches = tasks.filter((task) => task.taskId === reference.taskId);
    return matches.length === 1 ? matches[0].ordinal : -1;
  }
  return tasks[reference.ordinal]?.text === reference.text ? reference.ordinal : -1;
}

/**
 * What one reading of a note is compared by, worked out once for all the tasks
 * of one write (review of `wiederholung-rueckgaengig-enger`, F5): the lines of
 * the note read, and for each text the write left its lines, its tasks and the
 * lines the two have in common. Only the working copy (`content`) changes from
 * one task to the next; its scan is kept until it does.
 */
export interface TaskProofMemo {
  read: string;
  readLines: string[];
  afters: Map<string, AfterProof>;
  scan: { content: string; tasks: ScannedTask[] } | null;
}
interface AfterProof {
  tasks: ScannedTask[];
  /** How many tasks carry each text. */
  count: Map<string, number>;
  lines: string[];
  /** Leading lines the same in both, taken after the trailing ones, and the other way round (see `provenTaskOrdinal`). */
  leadAfterTrail: number;
  trailAfterLead: number;
}

export function taskProofMemo(read: string): TaskProofMemo {
  return { read, readLines: sourceLinesOf(read).map((line) => line.text + line.eol), afters: new Map(), scan: null };
}

/** `scanTasks(content)`, scanned once while `content` stays the same. */
export function scannedTasks(memo: TaskProofMemo, content: string): ScannedTask[] {
  if (memo.scan?.content !== content) memo.scan = { content, tasks: scanTasks(content) };
  return memo.scan.tasks;
}

function afterProof(memo: TaskProofMemo, after: string): AfterProof {
  const known = memo.afters.get(after);
  if (known) return known;
  const A = sourceLinesOf(after).map((line) => line.text + line.eol), B = memo.readLines, min = Math.min(A.length, B.length);
  let leadFirst = 0; while (leadFirst < min && A[leadFirst] === B[leadFirst]) leadFirst++;
  let trailAfterLead = 0; while (trailAfterLead < min - leadFirst && A[A.length - 1 - trailAfterLead] === B[B.length - 1 - trailAfterLead]) trailAfterLead++;
  let trailFirst = 0; while (trailFirst < min && A[A.length - 1 - trailFirst] === B[B.length - 1 - trailFirst]) trailFirst++;
  let leadAfterTrail = 0; while (leadAfterTrail < min - trailFirst && A[leadAfterTrail] === B[leadAfterTrail]) leadAfterTrail++;
  const tasks = scanTasks(after);
  const count = new Map<string, number>();
  for (const task of tasks) count.set(task.text, (count.get(task.text) ?? 0) + 1);
  const proof: AfterProof = { tasks, count, lines: A, leadAfterTrail, trailAfterLead };
  memo.afters.set(after, proof);
  return proof;
}

/**
 * Where an Undo's line is now, in a note that is none of the texts its write
 * left (`noteAfter`): by the task's `🆔` alone, where it has one; otherwise
 * only where that is proven, else -1.
 *
 * Proven means: the line the write left is a task whose text stands on no
 * other task, in the note as the write left it and in the note now; it is
 * still the same task by count (its ordinal), so that a task of the same words
 * from further down cannot take its place (review 1, Q3c); and the line lies
 * among the leading or the trailing lines that are the same in both, compared
 * as whole lines with their ends. The common lines are taken both ways round
 * (leading first, trailing first), and the line has to lie in them either way,
 * so that two edits apart cannot slide one into the other. A run of equal
 * characters is not enough: it can end inside a line, and the line found then
 * has another's lead, an indent or a quote (review of the follow-up, F-A).
 *
 * Not proven, though they are common (review of `wiederholung-rueckgaengig-enger`,
 * F1): a note whose line ends were changed, and one changed above and below the
 * line. Taken as proven, each brought lines of another task that this rule
 * does not write into (at the review's generator, 9 and 13 in 65 002 chains):
 * a copy of the line put beside it and the line then taken away leave there
 * the same text as a note in which nothing happened to the line.
 *
 * `read` is the note this Undo reads; `content` is that note with this Undo's
 * earlier changes applied, which keep its lines where they are. Every text the
 * write left is asked; one that proves the line is enough, and one that proves
 * nothing does not count against it. Two cannot prove different lines: what
 * they prove is always the one task that carries the words now.
 */
export function provenTaskOrdinal(noteAfter: readonly string[], read: string, content: string, ref: TaskDueLineRef, memo: TaskProofMemo = taskProofMemo(read)): number {
  if (memo.read !== read) memo = taskProofMemo(read);
  if (ref.taskId) return ordinalIn(scannedTasks(memo, content), ref);
  const now = scannedTasks(memo, content);
  let task: ScannedTask | undefined;
  for (const candidate of now) {
    if (candidate.text !== ref.text) continue;
    if (task) return -1;
    task = candidate;
  }
  if (!task || task.ordinal !== ref.ordinal) return -1;
  const B = memo.readLines;
  for (const after of noteAfter) {
    const proof = afterProof(memo, after);
    const was = proof.tasks[ref.ordinal];
    if (!was || was.text !== ref.text || proof.count.get(ref.text) !== 1) continue;
    const A = proof.lines;
    let at: number;
    if (was.line < proof.leadAfterTrail) at = was.line;
    else if (was.line >= A.length - proof.trailAfterLead) at = was.line + (B.length - A.length);
    else continue;
    // The one task with the words now has to stand on the line the common lines map it to:
    // otherwise it is another line of the same words, one with a quote or an indent (Q6).
    if (task.line === at) return task.ordinal;
  }
  return -1;
}

/**
 * Applies the changes. One file is written once however many of its tasks
 * move; a task that cannot be found any more is counted, not guessed at.
 */
export async function applyTaskDueChanges(deps: TaskDueDeps, changes: readonly TaskDueChange[]): Promise<TaskDueOutcome> {
  const out: TaskDueOutcome = { moved: 0, skipped: 0, kept: 0, failed: [], undo: [], notePaths: [], lines: [] };
  const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  const byNote = new Map<string, Array<Extract<TaskDueChange, { source: "note" }>>>();

  for (const change of changes) {
    if (change.day !== null && !DAY.test(change.day)) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "database" && ((change.time != null && !DUE_TIME.test(change.time)) || (change.exact !== undefined && (change.day === null || storedDay(change.exact) !== change.day)))) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "note" && change.time != null && !DUE_TIME.test(change.time)) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "note") {
      const list = byNote.get(change.path);
      if (list) list.push(change);
      else byNote.set(change.path, [change]);
      continue;
    }
    const key = deps.dueKey;
    if (!key) {
      out.skipped += 1;
      continue;
    }
    try {
      const { day, time, exact } = change;
      const moved = (raw: string): { previous: string | null; stored: string; empty: boolean; written: boolean; next: string } => {
        const current = readFrontmatterPath(raw, [key]);
        const previous = storedDay(current);
        const stored = current == null ? "" : String(current).trim();
        const empty = stored === "";
        if (day === null) return empty ? { previous, stored, empty, written: false, next: raw } : { previous, stored, empty, written: true, next: deleteFrontmatterPath(raw, [key]) };
        const next = exact ?? withDueDayAndTime(current, day, time);
        if (!empty && stored === next) return { previous, stored, empty, written: false, next: raw };
        return { previous, stored, empty, written: true, next: setFrontmatterPath(raw, [key], next) };
      };
      // What moved is read from the note as it was changed, not from inside the change.
      const seen = moved((await deps.writeDbNote(change.path, (raw) => moved(raw).next)).before);
      if (!seen.written) continue;
      out.moved += 1;
      // Back to the value that was there — day and time as written — or to no
      // date at all. A value that was there but was not a date cannot be
      // brought back, so nothing is offered.
      if (seen.previous) out.undo.push({ source: "database", path: change.path, day: seen.previous, exact: seen.stored });
      else if (seen.empty) out.undo.push({ source: "database", path: change.path, day: null });
    } catch (e) {
      // A note that is gone since it was listed is left alone; one that is
      // there and could not be read or written failed, with its reason.
      if (isFileNotFound(e)) out.skipped += 1;
      else out.failed.push({ path: change.path, message: reasonOf(e), tasks: 1 });
    }
  }

  for (const [path, list] of byNote) {
    try {
      const movedIn = (read: string): { content: string; undo: TaskDueChange[]; lines: TaskDueOutcome["lines"]; skipped: number; kept: number } => {
        let content = read;
        const undo: TaskDueChange[] = [];
        const lines: TaskDueOutcome["lines"] = [];
        let skipped = 0, kept = 0;
        // What this reading is compared by, once for all its tasks (F5).
        const memo = taskProofMemo(read);
        for (const change of list) {
          // The ordinal comes from a listing; the note may have changed since. An Undo whose note
          // is no longer the one its write left finds its line only where that is proven.
          const changedSince = change.noteAfter !== undefined && !change.noteAfter.includes(read);
          const ordinal = changedSince ? provenTaskOrdinal(change.noteAfter!, read, content, change.task, memo) : ordinalIn(scannedTasks(memo, content), change.task);
          const time = change.day === null ? undefined : change.time;
          let was = "", written = "", restored = false, movedSince = false;
          const next = ordinal < 0 ? null : rewriteChecklistTaskText(content, ordinal, (body) => {
            // As `setChecklistTaskDue` did: a day that has the shape of one but is none is refused.
            if (change.day !== null && tasksDayNumber(change.day) === null) throw new Error("invalid_task_due_day");
            // In a note changed since, a line whose due date is no longer the one the write left was
            // moved again since: it keeps the newer date (F-E). Words typed into it are no move.
            if (changedSince && change.exact !== undefined && !sameDue(body, change.exact.written)) { movedSince = true; return body; }
            was = body;
            restored = change.exact !== undefined && body === change.exact.written;
            written = restored ? change.exact!.was : setTasksDue(body, change.day, time);
            return written;
          }, scannedTasks(memo, content));
          if (!next || !next.changed) {
            // A due date that stays because taking it would make a second one the due date is said as such.
            if (next && !movedSince && change.day === null && readTasksMetadata(scannedTasks(memo, content)[ordinal]?.text ?? "").due !== null) kept += 1;
            else skipped += 1;
            continue;
          }
          content = next.content;
          // The line as the scan reads it now: what Undo finds it by (a field at the start of the
          // line leaves a blank that the scan does not count, and a text worked out from the listed
          // one would never be found again).
          const text = scannedTasks(memo, content)[ordinal].text;
          lines.push({ path, ordinal, text, day: change.day, time: readTasksMetadata(text).dueTime });
          // Back to the day it had — and, where this change named a time or took the date, to the time it had (or none);
          // while the line stays as this write left it, back to the line itself.
          const had = readTasksMetadata(change.task.text);
          undo.push({ source: "note", path, task: { ordinal, text, ...(change.task.taskId ? { taskId: change.task.taskId } : {}) }, day: had.due, ...(time !== undefined || change.day === null ? { time: had.due ? had.dueTime : null } : {}), exact: { written, was } });
        }
        return { content, undo, lines, skipped, kept };
      };
      // What the change left, once for the file and once for the working copy of an open conflict.
      const left: string[] = [];
      const { before, text } = await deps.updateNoteText(path, (read) => {
        const result = movedIn(read);
        if (result.lines.length === 0) return null;
        left.push(result.content);
        return result.content;
      });
      // Which lines moved is read from the note as it was changed.
      const { undo, lines, skipped, kept } = movedIn(before);
      // Every Undo of this note carries the note as all of these writes left it: the
      // file as it lies on disk now, and each text the change made.
      const noteAfter = [...new Set([text, ...left])];
      for (const back of undo) if (back.source === "note") back.noteAfter = noteAfter;
      if (lines.length > 0) {
        out.notePaths.push(path);
        out.moved += lines.length;
        out.undo.push(...undo);
        out.lines.push(...lines);
      }
      out.skipped += skipped;
      out.kept += kept;
    } catch (e) {
      if (isFileNotFound(e)) out.skipped += list.length;
      else out.failed.push({ path, message: reasonOf(e), tasks: list.length });
    }
  }
  return out;
}

/**
 * The notice after a pick in the due picker, the same in both shells: the new
 * day with its time — "New due date: Mon, 10/26, 10:00" — or that the date is
 * gone.
 */
export function taskDueMovedText(pick: DuePick): string {
  if (pick.day === null) return i18n.t("tasks.dueRemoved");
  const lang = i18n.language || "en";
  let date = formatPickedDay(pick.day, lang);
  if (pick.time !== null && DUE_TIME.test(pick.time)) {
    const [h, m] = pick.time.split(":").map(Number);
    date += ", " + formatMinuteOfDay(h * 60 + m, { language: lang });
  }
  return i18n.t("tasks.dueMoved", { date });
}

/**
 * What to say of the notes a move could not write, or null when there is none:
 * the sentence a property write gets, with its reason, where one note failed
 * and nothing else happened — and one count where a section was moved. Both
 * shells say this; "not moved because they changed in the meantime"
 * (`tasks.dueSkipped`) is the sentence for `skipped`, and it was said of
 * these too.
 */
export function taskDueFailureText(outcome: TaskDueOutcome): string | null {
  if (outcome.failed.length === 0) return null;
  if (outcome.failed.length === 1 && outcome.moved === 0 && outcome.skipped === 0) {
    return i18n.t("mobile.propertyWriteFailed", { message: errorText(outcome.failed[0].message) });
  }
  // Tasks on both sides: `moved` counts tasks, and so does this.
  const failed = outcome.failed.reduce((sum, note) => sum + note.tasks, 0);
  return i18n.t("database.bulkSetPartial", { done: outcome.moved, failed });
}

/**
 * What to say of due dates that were not taken away because a second due
 * date stands on the line (`TaskDueOutcome.kept`), or null when there is none.
 * Said by `announceTaskDue` next to `tasks.dueSkipped`, and by the query
 * blocks of both shells for one line (`kept: 1`).
 */
export function taskDueKeptText(outcome: Pick<TaskDueOutcome, "kept">): string | null {
  return outcome.kept > 0 ? i18n.t("tasks.dueKeptSecondDate", { count: outcome.kept }) : null;
}

/**
 * One change to a task's line in a query block of either shell, found again
 * in the note as it is now: `apply` is the note's change (`null` leaves it
 * alone), and `keptText` says afterwards whether the line stayed because a
 * second due date would have become its due date — a warning then, not
 * "changed since" (review 3, F3; follow-up review 1, F-F).
 */
export function taskLineChange(
  line: Parameters<typeof resolveTaskOrdinal>[1],
  change: (text: string, ordinal: number) => ChecklistMutationResult,
): { apply: (text: string) => string | null; keptText: () => string | null } {
  let kept = false;
  return {
    apply: (text) => {
      const ordinal = resolveTaskOrdinal(text, line);
      if (ordinal < 0) return null;
      const result = change(text, ordinal);
      kept = result.kept === true;
      return result.changed ? result.content : null;
    },
    keptText: () => taskDueKeptText({ kept: kept ? 1 : 0 }),
  };
}

/**
 * Says what a move of due dates did, the same in every view of both shells:
 * what could not be moved and what was kept as warnings, a note that could not
 * be written as an error, and what moved as a notice that carries Undo — the
 * same write, pointed back at what was there (`outcome.undo`). An Undo itself
 * is said with `moved: null`: what it could not put back is said as for any
 * move, what it did put back shows in the row that comes back (review 3, F8).
 */
export function announceTaskDue(
  outcome: TaskDueOutcome,
  words: { moved: string | null; skipped: (count: number) => string; undo: string },
  undo: (changes: readonly TaskDueChange[]) => void,
): void {
  if (outcome.skipped > 0) toast.warning(words.skipped(outcome.skipped));
  // A due date kept because a second one stands on the line is said as such.
  const kept = taskDueKeptText(outcome);
  if (kept) toast.warning(kept);
  // A note that could not be written is not one that "changed in the
  // meantime" (finding 2026-10-12): one task says why, a section counts.
  const failed = taskDueFailureText(outcome);
  if (failed) toast.error(failed);
  if (outcome.moved === 0 || words.moved === null) return;
  const back = outcome.undo;
  toast.success(words.moved, back.length > 0 ? { label: words.undo, run: () => undo(back) } : undefined);
}

/**
 * The changes that bring every open, overdue row of a planner section to `day`
 * (W3). `lineOf` hands in the listed checkbox line of a note row; a row whose
 * line is not known any more is simply not part of the move.
 */
export function overdueToDayChanges(rows: readonly PlannerRow[], day: string, lineOf: (row: PlannerRow) => TaskDueLineRef | undefined): TaskDueChange[] {
  const out: TaskDueChange[] = [];
  for (const row of rows) {
    if (!isOpenState(row.state) || !row.due || row.due >= day) continue;
    if (row.source === "database") out.push({ source: "database", path: row.path, day });
    else {
      const task = lineOf(row);
      if (task) out.push({ source: "note", path: row.path, task, day });
    }
  }
  return out;
}
