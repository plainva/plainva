import { codeSpanRanges } from "../textScan.js";
/** Obsidian Tasks emoji fields. Reading never reformats the source line. */
export interface TasksRepeatRule { unit: "day" | "week" | "month" | "year"; interval: number; whenDone: boolean }
export interface TasksMetadata {
  created: string | null; completed: string | null; due: string | null;
  scheduled: string | null; start: string | null; taskId: string | null;
  /** The day a task was cancelled (`❌`), as the Tasks plugin writes it. */
  cancelled: string | null;
  recurrence: string | null; repeatRule: TasksRepeatRule | null;
  unsafeRecurrence: boolean;
  /**
   * A time of day written right after the due date, `📅 2026-11-02 14:30`
   * (24-hour `HH:MM`): the time a checkbox is due at, which is what its
   * reminder plans from (Sammelplan § 3.145 Nr. 1). The Tasks plugin knows no
   * time; Plainva reads this one spelling and never writes it on its own.
   */
  dueTime: string | null;
}
type Field = "created" | "completed" | "due" | "scheduled" | "start" | "cancelled" | "taskId" | "recurrence";
interface Token {
  field: Field; from: number; to: number; value: string;
  /** The sign as written, with its variation selector if it has one (`🗓️`): a changed value keeps it. */
  mark: string;
  /** Due date only: the time of day after it, and where that ends. */
  time?: string; timeTo?: number;
}
const symbols: Record<string, Field> = { "➕": "created", "✅": "completed", "📅": "due", "⏳": "scheduled", "🛫": "start", "❌": "cancelled", "🆔": "taskId", "🔁": "recurrence" };
/**
 * The second spellings the Tasks plugin reads for a due date (`📆`, `🗓`) and
 * a scheduled one (`⌛`), each with or without a variation selector after it
 * (its `dueDateRegex` and `scheduledDateRegex`, DefaultTaskSerializer.ts).
 * Read as the field; a new field is written with the first sign, as the
 * plugin writes it.
 *
 * A second sign is a field only when the plugin's loop takes it off the end
 * of the line as a date field (`pluginDateFieldStarts`, where and how the
 * plugin reads its fields; a sign another field swallowed is words), a valid
 * date follows it, and the line carries no other sign of the same field
 * outside code (neither the first sign nor another second one). Otherwise
 * every second sign of that field is text, as it was before Plainva read
 * them: `🗓` and `⌛` are common as decoration and in sentences
 * (`🗓 Wochenplanung`, `Frist 🗓 2026-01-10 beachten`), and a decoration must
 * neither stop a recurrence (it is no unknown directive), nor count as a
 * second due date (which reads as none), nor become the due date once Plainva
 * takes another one away. The first sign `📅` is read anywhere in the line,
 * as before.
 */
const ALIASES: Record<string, Field> = { "📆": "due", "🗓": "due", "⌛": "scheduled" };
const fieldOf = (sign: string): Field => symbols[sign] ?? ALIASES[sign];
const markers = /(?:^|(?<=\s))(➕|✅|📅|📆|🗓|⏳|⌛|🛫|❌|🆔|🔁)\uFE0F?\s*/gu;
/** `HH:MM` right after the due date, standing on its own (not `14:30h`, not `14:305`). */
const dueTimeAfter = /^[ \t]+([01]\d|2[0-3]):([0-5]\d)(?=\s|$)/;
/**
 * Where the value of a recurrence (`🔁 every week`) ends: before the next
 * field, a tag or a block id. A field Plainva does not know ends it too —
 * any pictograph after a space, such as the `⏰ 2027-01-05 07:00` of the
 * Reminder plugin. Without that, the rule read as `every week ⏰ …`, was no
 * rule, and ticking the box made no next task. The Tasks plugin allows only
 * `[a-zA-Z0-9, !]` in the value, so no rule it reads holds a pictograph, and
 * none is cut short by this.
 *
 * Two named limits. A pictograph ends the rule also where it is words: in
 * `🔁 every day ⚠️ except sunday` the rule reads `every day`, and a next task
 * comes daily, Sundays too (before, the line read as no rule and made none).
 * And the next task carries an unknown field as it stands: the `⏰` of the
 * Reminder plugin keeps the old time in it, because Plainva does not know
 * what that field means and never rewrites what it does not know.
 */
const boundary = /\s(?=[➕✅📅📆🗓⏳⌛🛫🆔🔁⛔🏁🔺⏫🔼🔽⏬❌]|\p{Extended_Pictographic}|#[\p{L}\p{N}]|\^[\w-]+(?:\s|$))/u;

/** Civil calendar days, validated without interpreting the device timezone. */
export function tasksDayNumber(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const stamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value ? stamp / 86_400_000 : null;
}
const dayKey = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);
function outsideCode(text: string, offset: number, ranges: ReturnType<typeof codeSpanRanges>): boolean {
  let low = 0, high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ranges[mid].to <= offset) low = mid + 1; else high = mid;
  }
  return !(low < ranges.length && ranges[low].from <= offset) && (offset === 0 || text[offset - 1] !== "\\");
}
/**
 * The fields the Tasks plugin takes from the end of a line, in the order it
 * tries them (`DefaultTaskSerializer.deserialize` and `DEFAULT_SYMBOLS` in
 * obsidian-tasks, src/TaskSerializer/DefaultTaskSerializer.ts, read at commit
 * 6d8e41cf; the tag pattern is `hashTagsFromEnd`, src/Task/TaskRegularExpressions.ts).
 * Written without the `u` flag, as the plugin writes them. One addition of
 * Plainva's own: a due date with the time of day Plainva writes after it
 * (`📅 2026-01-05 14:30`), so that time does not end the block it is part of.
 * A named limit that follows from it: `Two 📅 2026-01-05 🗓 2026-01-06 09:15`
 * reads its `🗓` with that time as a second due date, where the plugin sees
 * words, so taking the `📅` away is refused there (`setTasksField`) though the
 * plugin would read no due date afterwards. Refused, nothing is lost; let
 * through, Plainva itself would read `🗓` as the due date at once.
 */
const PLUGIN_FIELDS_FROM_END: readonly RegExp[] = [
  /(🔺|⏫|🔼|🔽|⏬)\uFE0F?$/,
  /✅\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  /❌\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  /(?:📅|📆|🗓)\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  /(?:📅|📆|🗓)\uFE0F? *(\d{4}-\d{2}-\d{2})[ \t]+(?:[01]\d|2[0-3]):[0-5]\d$/,
  /(?:⏳|⌛)\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  /🛫\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  /➕\uFE0F? *(\d{4}-\d{2}-\d{2})$/,
  // The plugin writes ` *([a-zA-Z0-9, !]+)`; the class holds the blank, so ` *` adds nothing, and
  // without it the pattern cannot backtrack over a long line.
  /🔁\uFE0F?[a-zA-Z0-9, !]+$/,
  /🏁\uFE0F? *([a-zA-Z]+)$/,
  /(^|\s)#[^ !@#$%^&*(),.?":{}|<>]+$/,
  /🆔\uFE0F? *([a-zA-Z0-9-_]+)$/,
  // The plugin writes ` *(id( *, *id *)*)`; on the trimmed body (no blank at its end) that is the
  // same set of lines as ` *id( *, *id)*`, which cannot backtrack.
  /⛔\uFE0F? *[a-zA-Z0-9_-]+(?: *, *[a-zA-Z0-9_-]+)*$/,
];
/** The plugin's block link, taken off the body before the fields (`Task.parseTaskSignifiers`). */
const PLUGIN_BLOCK_LINK = / \^[a-zA-Z0-9-]+$/;
const isBlank = (char: string) => /\s/.test(char);
/**
 * Where the field block at the end of the line starts: the plugin's loop,
 * run on offsets of the text instead of on a copy, so a sign can be asked
 * whether it stands in it. The body is trimmed and its block link taken off,
 * then every field pattern is tried in turn and its match cut away (and the
 * rest trimmed), round after round while one matched, at most 21 rounds.
 * What stays is the description; everything after it is the block.
 */
/** The patterns of `PLUGIN_FIELDS_FROM_END` that take a due or a scheduled date off the line. */
const PLUGIN_DATE_FIELDS: ReadonlySet<RegExp> = new Set(PLUGIN_FIELDS_FROM_END.filter((pattern) => /^\(\?:(?:📅|⏳)/u.test(pattern.source)));

/**
 * Where the loop of the Tasks plugin took a due or a scheduled date off the
 * end of the line: the index of each such field's sign. Only these are the
 * fields the plugin reads; a sign that the block reaches but some other field
 * swallowed (a tag runs on over a tab: `#work\t🗓\t2026-01-06`) is words to
 * the plugin, and so to Plainva (review 3, F5).
 */
function pluginDateFieldStarts(text: string): Set<number> {
  const starts = new Set<number>();
  let from = 0, to = text.length;
  const trim = () => {
    while (from < to && isBlank(text[from])) from++;
    while (to > from && isBlank(text[to - 1])) to--;
  };
  trim();
  const link = PLUGIN_BLOCK_LINK.exec(text.slice(from, to));
  if (link) { to = from + link.index; trim(); }
  let runs = 0, matched: boolean;
  do {
    matched = false;
    for (const pattern of PLUGIN_FIELDS_FROM_END) {
      const match = pattern.exec(text.slice(from, to));
      if (match) {
        if (PLUGIN_DATE_FIELDS.has(pattern)) starts.add(from + match.index);
        to = from + match.index;
        trim();
        matched = true;
      }
    }
    runs++;
  } while (matched && runs <= 20);
  return starts;
}
/**
 * The signs of a line that are fields, outside code: every first sign, and a
 * second sign only as `ALIASES` describes (in the field block at the end, a
 * valid date after it, no other sign of its field on the line). Everything
 * that reads a line reads these.
 */
function fieldMarks(text: string, ranges: ReturnType<typeof codeSpanRanges>): RegExpExecArray[] {
  const marks = [...text.matchAll(markers)].filter((match) => outsideCode(text, match.index, ranges));
  if (!marks.some((match) => match[1] in ALIASES)) return marks;
  const signsOf = new Map<Field, number>();
  for (const match of marks) signsOf.set(fieldOf(match[1]), (signsOf.get(fieldOf(match[1])) ?? 0) + 1);
  const taken = pluginDateFieldStarts(text);
  return marks.filter((match) => !(match[1] in ALIASES) || (taken.has(match.index) && signsOf.get(ALIASES[match[1]]) === 1 && tasksDayNumber(text.slice(match.index + match[0].length).match(/^\S+/)?.[0] ?? "") !== null));
}
function tokens(text: string, ranges = codeSpanRanges(text)): Token[] {
  const out: Token[] = [];
  for (const match of fieldMarks(text, ranges)) {
    const from = match.index, start = from + match[0].length;
    const field = fieldOf(match[1]), tail = text.slice(start), mark = match[0].trimEnd();
    const raw = field === "recurrence" ? tail.split(boundary, 1)[0].trimEnd() : tail.match(/^\S+/)?.[0] ?? "";
    if (field === "recurrence" || (field === "taskId" ? /^[A-Za-z0-9_-]{1,256}$/.test(raw) : tasksDayNumber(raw) !== null)) {
      const to = start + raw.length;
      const time = field === "due" ? dueTimeAfter.exec(text.slice(to)) : null;
      out.push(time ? { field, from, to, value: raw, mark, time: `${time[1]}:${time[2]}`, timeTo: to + time[0].length } : { field, from, to, value: raw, mark });
    }
  }
  return out;
}
export function readTasksMetadata(text: string): TasksMetadata {
  const result: TasksMetadata = { created: null, completed: null, due: null, scheduled: null, start: null, cancelled: null, taskId: null, recurrence: null, repeatRule: null, unsafeRecurrence: false, dueTime: null };
  const ranges = codeSpanRanges(text), found = tokens(text, ranges), counts = new Map<Field, number>();
  for (const token of found) counts.set(token.field, (counts.get(token.field) ?? 0) + 1);
  for (const token of found) {
    if (counts.get(token.field) !== 1) { result.unsafeRecurrence = true; continue; }
    result[token.field] = token.value;
    if (token.field === "due" && token.time) result.dueTime = token.time;
  }
  // Unsupported directives and malformed/duplicated dates remain verbatim.
  const validOffsets = new Set(found.map(token => token.from));
  for (const match of fieldMarks(text, ranges)) if (!validOffsets.has(match.index)) result.unsafeRecurrence = true;
  // `⛔` and `🏁` are Tasks fields Plainva cannot carry over to a successor.
  // A `^id` was distrusted with them because a successor copied the whole
  // line, and two lines with one block id are a link that leads nowhere. The
  // id at the END of the line is a block id and nothing else (F2): the
  // successor is written without it (`setChecklistTaskDone`), so the original
  // keeps the place links point to — as the Tasks plugin does. A `^word`
  // inside the text still counts as unknown.
  if (/(?:^|\s)(?:⛔|🏁)/.test(text) || /(?:^|\s)\^[A-Za-z0-9_-]+(?:\s|$)/.test(withoutBlockId(text))) result.unsafeRecurrence = true;
  const rule = result.recurrence?.match(/^every(?: ([1-9]\d{0,2}))? (day|week|month|year)s?( when done)?$/i);
  if (rule && !result.unsafeRecurrence) result.repeatRule = { unit: rule[2].toLowerCase() as TasksRepeatRule["unit"], interval: Number(rule[1] ?? 1), whenDone: !!rule[3] };
  return result;
}
/** The dated fields of a task line, by the names the Tasks plugin's queries use. */
export type TasksDateField = "created" | "done" | "due" | "scheduled" | "start" | "cancelled";
const DATE_FIELD_OF: Partial<Record<Field, TasksDateField>> = { created: "created", completed: "done", due: "due", scheduled: "scheduled", start: "start", cancelled: "cancelled" };

/**
 * The dated fields whose value has the shape of a day but is none, such as
 * `📅 2026-02-30`. The Tasks plugin keeps such a date as "Invalid date" (its
 * `due date is invalid` finds it); `readTasksMetadata` drops it, so a query
 * asks here. Only marks outside code count, as everywhere else.
 */
export function readTasksInvalidDates(text: string): TasksDateField[] {
  if (!/\d{4}-\d{2}-\d{2}/.test(text)) return [];
  const ranges = codeSpanRanges(text);
  const out: TasksDateField[] = [];
  for (const match of fieldMarks(text, ranges)) {
    const field = DATE_FIELD_OF[fieldOf(match[1])];
    if (!field) continue;
    const raw = /^\d{4}-\d{2}-\d{2}(?!\d)/.exec(text.slice(match.index + match[0].length))?.[0];
    if (raw && tasksDayNumber(raw) === null && !out.includes(field)) out.push(field);
  }
  return out;
}

/**
 * A block id at the end of a task line (`… ^k3x9qa`), F2 / ADR 0037 — THE
 * definition every task reader and writer uses: letters, digits and `-`, as
 * the note reader (`analyzeNoteSource`) and Obsidian take a block id. Any
 * other `^token` (`^my_id`, one in the middle) is no block id and stays
 * distrusted by the recurrence check, as before.
 */
const TRAILING_BLOCK_ID = /(?:^|[ \t])\^[A-Za-z0-9][A-Za-z0-9-]*[ \t]*$/;

/** The task text without the block id at its end — the id is an address, not words of the task. */
export function withoutBlockId(text: string): string {
  return text.replace(TRAILING_BLOCK_ID, "").trimEnd();
}

/** Remove only unambiguous fields displayed separately in the metadata row (and a trailing block id). */
export function tasksDescription(text: string): string {
  const found = tokens(text), counts = new Map<Field, number>();
  for (const token of found) counts.set(token.field, (counts.get(token.field) ?? 0) + 1);
  let result = text;
  const block = TRAILING_BLOCK_ID.exec(result);
  if (block) result = result.slice(0, block.index);
  // A due date's time goes with it: it is part of the field, not of the words.
  for (const token of found.reverse()) if (counts.get(token.field) === 1) result = result.slice(0, token.from) + result.slice(token.timeTo ?? token.to);
  return result.replace(/\s{2,}/g, " ").trim();
}
/**
 * The text without the due date that is read as its field — that one, at its
 * place, never a pattern over the line and never one in code; a time after
 * the date stays (a promoted task keeps it in its title, the date column takes
 * only the day). Unchanged when the line has no due date Plainva reads, so a
 * date it reads as text is never taken out of the words.
 */
export function withoutTasksDueDate(text: string): string {
  const found = tokens(text).filter((token) => token.field === "due");
  return found.length === 1 ? text.slice(0, found[0].from) + text.slice(found[0].to) : text;
}
/**
 * Surgical replacement leaves unknown fields and surrounding Markdown alone.
 * A new due date keeps the time written after the old one (a task due at 14:30
 * moved to Friday is due Friday at 14:30); taking the date away takes its time
 * along, which would otherwise stand in the text as a bare `14:30`.
 *
 * Taking a field away never makes another sign of it the field: where a
 * second sign of the field would be read once the first is gone
 * (`Two 📅 2026-01-05 📆 2026-01-06`, both in the block at the end), the line
 * stays as it is. The date after it is text the task carries, and writing to
 * it next (Undo, a new date) would overwrite what was typed there. This holds
 * for the same field only, by decision: a removal that brings a sign of
 * ANOTHER field into the block (`Warte ⌛ 2026-01-10 ^x 📅 2026-01-08` loses
 * its `📅`, and `⌛` is then scheduled) goes through. Nothing is written over
 * there, the plugin reads the result the same way, and a refusal would keep a
 * due date the user took away while saying nothing true of why.
 */
export function setTasksField(text: string, field: Field, value: string | null): string {
  const found = tokens(text).filter(t => t.field === field);
  if (found.length > 1) return text;
  const symbol = Object.entries(symbols).find(([, name]) => name === field)![0];
  if (found.length) {
    const token = found[0];
    const start = value === null && token.from > 0 && text[token.from - 1] === " " ? token.from - 1 : token.from;
    const next = text.slice(0, start) + (value === null ? "" : token.mark + " " + value) + text.slice(value === null ? token.timeTo ?? token.to : token.to);
    return value === null && tokens(next).some((other) => other.field === field) ? text : next;
  }
  if (value === null) return text;
  const tail = text.trimEnd(), block = TRAILING_BLOCK_ID.exec(tail);
  const at = block && block.index > 0 ? tail.slice(0, block.index).trimEnd().length : tail.length;
  return text.slice(0, at) + " " + symbol + " " + value + text.slice(at);
}
const DUE_CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Sets the due date of a task line together with its time of day (plan
 * Rückmeldungen 2026-11-05, E3): `📅 YYYY-MM-DD HH:MM`, the one spelling
 * Plainva reads. `time` undefined keeps a time already written (a plain move),
 * `null` takes it away, a `HH:MM` writes it right after the date. Only the
 * field changes; every other mark and word of the line stays where it is. A
 * line with two due dates is left alone, as `setTasksField` does.
 */
export function setTasksDue(text: string, day: string | null, time?: string | null): string {
  if (day === null || time === undefined) return setTasksField(text, "due", day);
  if (time !== null && !DUE_CLOCK.test(time)) throw new Error("invalid_task_due_time");
  const value = time === null ? day : `${day} ${time}`;
  const found = tokens(text).filter((token) => token.field === "due");
  if (found.length > 1) return text;
  if (found.length === 0) return setTasksField(text, "due", value);
  const token = found[0];
  return text.slice(0, token.from) + token.mark + " " + value + text.slice(token.timeTo ?? token.to);
}

/**
 * Priority marks of the Tasks plugin. READ in three ranks — 🔺 and ⏫ as high,
 * 🔼 as medium, 🔽 and ⏬ as low — because a to-do list has room for three and
 * a vault written elsewhere must not lose its "highest". Plainva writes one mark
 * per rank and only when somebody changes the priority here.
 */
const PRIORITY_RANK: Record<string, 1 | 2 | 3> = { "🔺": 1, "⏫": 1, "🔼": 2, "🔽": 3, "⏬": 3 };
const PRIORITY_MARK: Record<1 | 2 | 3, string> = { 1: "⏫", 2: "🔼", 3: "🔽" };
const priorityMarks = /(?:^|(?<=\s))(🔺|⏫|🔼|🔽|⏬)\uFE0F?(?=\s|$)/gu;

/**
 * The six priorities of the Tasks plugin, highest first. `none` is a level of
 * its own between medium and low: a task without a mark ranks above a low one.
 */
export type TasksPriorityLevel = "highest" | "high" | "medium" | "none" | "low" | "lowest";
export const TASKS_PRIORITY_LEVELS: readonly TasksPriorityLevel[] = ["highest", "high", "medium", "none", "low", "lowest"];
const PRIORITY_LEVEL: Record<string, TasksPriorityLevel> = { "🔺": "highest", "⏫": "high", "🔼": "medium", "🔽": "low", "⏬": "lowest" };

/**
 * The priority in the six levels of the Tasks plugin, for its queries; the
 * Tasks tab keeps its three ranks ({@link readTasksPriority}). Same rule: the
 * first mark outside code counts.
 */
export function readTasksPriorityLevel(text: string): TasksPriorityLevel {
  const ranges = codeSpanRanges(text);
  for (const match of text.matchAll(priorityMarks)) {
    if (outsideCode(text, match.index, ranges)) return PRIORITY_LEVEL[match[1]];
  }
  return "none";
}

/** 1 = high … 3 = low, 0 = none. The first mark outside code counts. */
export function readTasksPriority(text: string): 0 | 1 | 2 | 3 {
  const ranges = codeSpanRanges(text);
  for (const match of text.matchAll(priorityMarks)) {
    if (outsideCode(text, match.index, ranges)) return PRIORITY_RANK[match[1]];
  }
  return 0;
}

/** The task text without its priority marks — for a view that draws a flag instead. */
export function stripTasksPriority(text: string): string {
  const ranges = codeSpanRanges(text);
  let out = "";
  let at = 0;
  for (const match of text.matchAll(priorityMarks)) {
    if (!outsideCode(text, match.index, ranges)) continue;
    out += text.slice(at, match.index);
    at = match.index + match[0].length;
  }
  return (out + text.slice(at)).replace(/\s{2,}/g, " ").trim();
}

/**
 * Sets the priority of a task line: every mark outside code goes, and the one
 * mark of the new rank is put in front of the first dated field (where the
 * Tasks plugin writes it) or at the end. Rank 0 only removes.
 */
export function setTasksPriority(text: string, rank: 0 | 1 | 2 | 3): string {
  const bare = stripTasksPriority(text);
  if (rank === 0) return bare;
  const first = tokens(bare)[0];
  const block = TRAILING_BLOCK_ID.exec(bare);
  const at = first ? first.from : block && block.index > 0 ? block.index + 1 : bare.length;
  const head = bare.slice(0, at).trimEnd();
  const tail = bare.slice(at).trimStart();
  return [head, PRIORITY_MARK[rank], tail].filter((part) => part.length > 0).join(" ");
}

/** Tasks advances one occurrence from its reference, including overdue ones.
 * The native Plainva generator deliberately skips missed dates instead. */
export function nextTasksDates(meta: TasksMetadata, today: string): Pick<TasksMetadata, "due" | "scheduled" | "start"> | null {
  const rule = meta.repeatRule;
  if (!rule || tasksDayNumber(today) === null) return null;
  const reference = meta.due ?? meta.scheduled ?? meta.start ?? today, origin = rule.whenDone ? today : reference;
  let next: string;
  if (rule.unit === "day" || rule.unit === "week") next = dayKey(tasksDayNumber(origin)! + rule.interval * (rule.unit === "week" ? 7 : 1));
  else {
    const [y, m, d] = origin.split("-").map(Number), count = rule.interval * (rule.unit === "year" ? 12 : 1);
    const date = new Date(0); date.setUTCFullYear(y, m - 1 + count, 1);
    const last = new Date(date); last.setUTCMonth(last.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(d, last.getUTCDate())); next = date.toISOString().slice(0, 10);
  }
  if (tasksDayNumber(next) === null) return null;
  const delta = tasksDayNumber(next)! - tasksDayNumber(reference)!;
  const move = (day: string | null) => day === null ? null : dayKey(tasksDayNumber(day)! + delta);
  const dates = { due: move(meta.due), scheduled: move(meta.scheduled), start: move(meta.start) };
  return Object.values(dates).some(value => value !== null && tasksDayNumber(value) === null) ? null : dates;
}
