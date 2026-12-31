/**
 * The checklist of a note as a card sees it (issue #83, plan Issue-Durchsicht
 * 2026-09-06, P4/E5).
 *
 * A sub-task of a database entry is a GFM checkbox line in the note's own
 * body — plain Markdown, readable in Obsidian, no schema. The index already
 * counts those lines (`file.tasks`, "done/total"); the card shows that count
 * as a progress bar and, unfolded, the lines themselves with a checkbox that
 * flips exactly its own line through `toggleTaskAtIndex`. Ordinals therefore
 * are the task scan's (`scanTasks`): list items, nested, inside quotes — never
 * inside fenced code and never in the properties block.
 *
 * Adding a sub-task appends a line after the last checkbox of the note, in
 * the same list style, or at the end when the note has none. Editing the
 * wording is what the note is for.
 */
import { editInShape, scanTasks, type TaskBoxState } from "@plainva/core";
import { TASK_LINE_RE } from "./taskToggle";

export interface TaskProgress {
  done: number;
  total: number;
}

/** The index value of `file.tasks` ("3/5") as numbers; null when the note has
 * no checklist (empty string) or the value is not one. */
export function parseTaskProgress(value: unknown): TaskProgress | null {
  if (typeof value !== "string") return null;
  const m = /^(\d+)\/(\d+)$/.exec(value.trim());
  if (!m) return null;
  const total = Number(m[2]);
  if (total <= 0) return null;
  return { done: Math.min(Number(m[1]), total), total };
}

export interface TaskLine {
  /** 0-based checkbox index in document order — what `toggleTaskAtIndex` takes. */
  ordinal: number;
  /** 0-based line index in the content. */
  line: number;
  done: boolean;
  /** What the box holds — `[/]` in progress and `[-]` cancelled are tasks too (E12). */
  state: TaskBoxState;
  /** The text after the marker, trimmed. */
  text: string;
}

export function listTaskLines(content: string): TaskLine[] {
  // The task scan's own tasks, so that an ordinal here is the one a tick is
  // written by: a count of its own also counted the box lines of the
  // properties block, which are no tasks (`aufgaben-im-eigenschaftenblock`).
  return scanTasks(content).map((task) => ({ ordinal: task.ordinal, line: task.line, done: task.done, state: task.state, text: task.text }));
}

/**
 * Appends a new open checkbox line. After the last checkbox of the note, with
 * that line's own indentation and list marker (so a nested list stays one);
 * otherwise at the end of the note, as a plain `- [ ]` item on its own line.
 * The text is one line: line breaks would turn the rest into ordinary text.
 * The note keeps its own line ends (`editInShape`): the new line used to end
 * with `\n` whatever the note had (finding 2026-10-09).
 */
export function appendTaskLine(content: string, text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ").trim();
  if (!clean) return content;
  return editInShape(content, (body) => {
    const lines = body.split("\n");
    // The last task as the task scan reads them: never a box line of the
    // properties block, which is YAML (`aufgaben-im-eigenschaftenblock`).
    // The editor's text ends a line at `\n` alone, so its lines are the scan's.
    const tasks = scanTasks(body);
    const last = tasks.length > 0 ? tasks[tasks.length - 1].line : -1;
    if (last >= 0) {
      const prefix = lines[last].match(TASK_LINE_RE)![1].slice(0, -1);
      lines.splice(last + 1, 0, `${prefix}[ ] ${clean}`);
      return lines.join("\n");
    }
    const trailing = body.endsWith("\n") ? body : body.length > 0 ? `${body}\n` : "";
    return `${trailing}- [ ] ${clean}\n`;
  });
}
