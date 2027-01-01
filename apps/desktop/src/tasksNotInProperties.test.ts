import { describe, expect, it } from "vitest";
import { frontmatterSpan, resolveTaskOrdinal, scanTasks, setChecklistTaskDone, sourceLinesOf, TASK_READING, type TaskRecord } from "@plainva/core";
import {
  appendTaskLine, CARD_TEXT_LIMIT, checkboxReminderSources, parsedPinboardCard, PinboardCache, taskOrdinalsBeforeCut, dueTaskRows, listTaskLines, noteTaskTick, parseNoteCard, promoteTask, relocateReminderLine,
  replaceCheckboxWithLink, taskLineChange, type PromoteTaskOptions,
} from "@plainva/ui";
import { buildTaskDbFile } from "./services/taskDatabase";

/**
 * Every holder of a task's ordinal after `scanTasks` stopped reading box lines
 * of the properties block (`aufgaben-im-eigenschaftenblock`, 2026-12-30). In a
 * note that had such lines every task of the text moves up by their count. A
 * holder from before — a widget tap waiting in storage, a reminder already in
 * the phone's tray — carries the old number; one made after carries the new.
 * Neither may write into the block, nor into a task of other words.
 *
 * What a holder without a 🆔 can do: find the one task of its words where its
 * number stands, or refuse. With a 🆔 it finds the meant one wherever it is.
 * Where a task of the block and one of the text have the same words, an old
 * number can land on the one of the text — the twin of the same words, which
 * is what every holder has done since the words decide (a line inserted above
 * does the same); never a task of other words.
 *
 * Note: two tasks in the block, three in the text. Invented data only.
 */
const PATH = "Notes/Plan.md";
const NOTE = [
  "---",
  "notes: |",
  "  - [ ] Alpha 📅 2026-01-05",
  "  - [ ] Beta",
  "---",
  "- [ ] Alpha 📅 2026-01-05",
  "- [ ] Gamma 📅 2026-01-06 🆔 g1",
  "- [ ] Delta 📅 2026-01-07",
  "",
].join("\n");
const BLOCK = NOTE.slice(0, frontmatterSpan(NOTE)!.end);

/** What `scanTasks` read before (the block's boxes counted as tasks 0 and 1), and now. */
const OLD = [
  { ordinal: 0, text: "Alpha 📅 2026-01-05", line: 2 },
  { ordinal: 1, text: "Beta", line: 3 },
  { ordinal: 2, text: "Alpha 📅 2026-01-05", line: 5 },
  { ordinal: 3, text: "Gamma 📅 2026-01-06 🆔 g1", taskId: "g1", line: 6 },
  { ordinal: 4, text: "Delta 📅 2026-01-07", line: 7 },
];
const NEW = [
  { ordinal: 0, text: "Alpha 📅 2026-01-05", line: 5 },
  { ordinal: 1, text: "Gamma 📅 2026-01-06 🆔 g1", taskId: "g1", line: 6 },
  { ordinal: 2, text: "Delta 📅 2026-01-07", line: 7 },
];
const refOf = ({ ordinal, text, taskId }: { ordinal: number; text: string; taskId?: string }) => ({ ordinal, text, ...(taskId ? { taskId } : {}) });

/** The one line a write changed, or null; the block must be byte-equal either way. */
function changedLine(after: string | null): number | null {
  if (after === null || after === NOTE) return null;
  expect(after.slice(0, BLOCK.length)).toBe(BLOCK);
  const before = NOTE.split("\n"), now = after.split("\n");
  const changed = now.map((line, i) => (line !== before[i] ? i : -1)).filter((i) => i >= 0);
  expect(changed).toHaveLength(1);
  return changed[0];
}

/**
 * What a holder may do with a reference: refuse, or write the task it meant —
 * by its 🆔, or one of the same words. The line of the text a reference may
 * land on: with a 🆔 the one that carries it, else the text's tasks of the
 * same words.
 */
function allowedLines(ref: { text: string; taskId?: string }): number[] {
  return NEW.filter((task) => (ref.taskId ? task.taskId === ref.taskId : task.text === ref.text)).map((task) => task.line);
}

describe("the note of the tests", () => {
  it("reads three tasks now, where it read five", () => {
    expect.hasAssertions();
    expect(scanTasks(NOTE).map((t) => ({ ordinal: t.ordinal, text: t.text, line: t.line, ...(t.taskId ? { taskId: t.taskId } : {}) }))).toEqual(NEW);
  });
});

describe("every holder, with a number from before and one from after", () => {
  // The task views of both shells (TasksView, TasksScreen, TodayView, useTaskRowActions) resolve the line inline,
  // `resolveTaskOrdinal(fresh, task)`, and write through the checklist mutation.
  it("resolveTaskOrdinal (task list, Today, the row actions of both shells)", () => {
    expect.hasAssertions();
    for (const ref of [...OLD, ...NEW]) {
      const ordinal = resolveTaskOrdinal(NOTE, refOf(ref));
      const line = ordinal < 0 ? null : changedLine(setChecklistTaskDone(NOTE, ordinal, true, { today: "2026-12-30" }).content);
      if (line !== null) expect(allowedLines(ref), JSON.stringify(ref)).toContain(line);
    }
    // A number from after always finds its own line.
    for (const ref of NEW) expect(resolveTaskOrdinal(NOTE, refOf(ref))).toBe(ref.ordinal);
    // A box of the block is never found: its words are found in the text, or nothing.
    expect(resolveTaskOrdinal(NOTE, refOf(OLD[1]))).toBe(-1);
    // With a 🆔 the old number does not matter.
    expect(resolveTaskOrdinal(NOTE, refOf(OLD[3]))).toBe(1);
  });

  it("taskLineChange (Tasks queries in both shells)", () => {
    expect.hasAssertions();
    for (const ref of [...OLD, ...NEW]) {
      const line = changedLine(taskLineChange(refOf(ref), (text, ordinal) => setChecklistTaskDone(text, ordinal, true, { today: "2026-12-30" })).apply(NOTE));
      if (line !== null) expect(allowedLines(ref), JSON.stringify(ref)).toContain(line);
    }
  });

  // noteTaskTick: the phone's reminder "Done", the home-screen widgets (their refs wait in storage across an app
  // start), the checklist of a card, the pinboard, the calendar's due tasks.
  it("noteTaskTick (reminders, widgets, cards, pinboard, calendar)", () => {
    expect.hasAssertions();
    for (const ref of [...OLD, ...NEW]) {
      const line = changedLine(noteTaskTick(refOf(ref), true)(NOTE));
      if (line !== null) expect(allowedLines(ref), JSON.stringify(ref)).toContain(line);
    }
    // After the update every number of the text names its own line.
    for (const ref of NEW) expect(changedLine(noteTaskTick(refOf(ref), true)(NOTE))).toBe(ref.line);
  });

  it("the checklist of a card counts as the scan counts, and appends behind the last task of the text", () => {
    expect.hasAssertions();
    expect(listTaskLines(NOTE).map((t) => ({ ordinal: t.ordinal, text: t.text, line: t.line }))).toEqual(NEW.map(({ ordinal, text, line }) => ({ ordinal, text, line })));
    for (const task of listTaskLines(NOTE)) expect(changedLine(noteTaskTick(task, true)(NOTE))).toBe(task.line);
    expect(appendTaskLine(NOTE, "Epsilon")).toBe(NOTE.replace("- [ ] Delta 📅 2026-01-07\n", "- [ ] Delta 📅 2026-01-07\n- [ ] Epsilon\n"));
    // Where the only boxes stand in the block, the new one goes where a note without a task gets it: at its end.
    const onlyBlock = "---\nnotes: |\n  - [ ] Beta\n---\nSome text\n";
    expect(appendTaskLine(onlyBlock, "Epsilon")).toBe(`${onlyBlock}- [ ] Epsilon\n`);
    expect(appendTaskLine("---\ntodo:\n  - [ ]\n---", "Epsilon")).toBe("---\ntodo:\n  - [ ]\n---\n- [ ] Epsilon\n");
  });

  it("replaceCheckboxWithLink writes the line the scan names", () => {
    expect.hasAssertions();
    for (const ref of NEW) {
      const result = replaceCheckboxWithLink(NOTE, ref.ordinal, "Tasks/X");
      expect(changedLine(result.content)).toBe(ref.line);
      expect(result.content.split("\n")[ref.line]).toBe("- [[Tasks/X]]");
    }
    expect(replaceCheckboxWithLink(NOTE, 3, "Tasks/X")).toEqual({ content: NOTE, changed: false });
  });

  it("promoteTask, with a number from before and one from after", async () => {
    expect.hasAssertions();
    const db = buildTaskDbFile("Aufgaben", { viewTable: "Tabelle", viewBoard: "Board", viewTimeline: "Zeitleiste", doneKey: "erledigt", dueKey: "frist", statusOptions: ["Offen", "In Arbeit", "Erledigt"] });
    for (const ref of [...OLD, ...NEW]) {
      const files = new Map<string, string>([["Aufgaben.base", db.content], [PATH, NOTE]]);
      const adapter = {
        readTextFile: async (p: string) => { const c = files.get(p); if (c === undefined) throw new Error(`not found: ${p}`); return c; },
        writeTextFile: async (p: string, c: string) => { files.set(p, c); },
        exists: async (p: string) => files.has(p),
      } as unknown as PromoteTaskOptions["adapter"];
      const result = await promoteTask({
        adapter, sourcePath: PATH, dbPath: "Aufgaben.base", noteType: "Task", allNotePaths: [PATH], fallbackTitle: "Aufgabe",
        task: { ordinal: ref.ordinal, text: ref.text, tags: [], due: null, done: false },
      });
      const after = files.get(PATH)!;
      const line = changedLine(after);
      if (line !== null) expect(allowedLines(ref), JSON.stringify(ref)).toContain(line);
      if (!result.ok) expect(after).toBe(NOTE);
    }
  });
});

describe("reminders on the phone: a named limit (relocateReminderLine)", () => {
  const records: TaskRecord[] = scanTasks(NOTE).map((task) => ({ ...task, path: PATH, title: "Plan", excluded: false }));

  it("finds at most a task of the same words, never one of other words; with a 🆔 the meant one", () => {
    expect.hasAssertions();
    for (const ref of [...OLD, ...NEW]) {
      const found = relocateReminderLine(records, { path: PATH, ...refOf(ref) });
      if (found === null) continue;
      if (ref.taskId) expect(found.taskId).toBe(ref.taskId);
      else expect(found.text).toBe(ref.text);
      expect(changedLine(noteTaskTick(found, true)(NOTE))).toBe(NEW[found.ordinal].line);
    }
    // The box of the block ("Beta") has no task of its words any more: nothing to tick.
    expect(relocateReminderLine(records, { path: PATH, ...refOf(OLD[1]) })).toBeNull();
    // The old number of the text's "Alpha" lands on the text's "Alpha", the one task of those words.
    expect(relocateReminderLine(records, { path: PATH, ...refOf(OLD[2]) })).toMatchObject({ ordinal: 0, text: "Alpha 📅 2026-01-05" });
  });

  it("the key of a reminder counts its twins without the block", () => {
    expect.hasAssertions();
    // A reminder needs a time behind the date.
    const timed = NOTE.replace(/📅 (\d{4}-\d{2}-\d{2})/g, "📅 $1 10:00");
    const notes: TaskRecord[] = scanTasks(timed).map((task) => ({ ...task, path: PATH, title: "Plan", excluded: false }));
    const keys = checkboxReminderSources(dueTaskRows({ notes })).map((source) => source.key);
    // Before, the block's "Alpha" was the first of two and the text's "Alpha" got `~2`; now it is the only one.
    expect(keys).toEqual([`checkbox:${PATH}#Alpha 📅 2026-01-05 10:00`, `checkbox:${PATH}#id:g1`, `checkbox:${PATH}#Delta 📅 2026-01-07 10:00`]);
  });
});

/**
 * The card (pinboard of both shells, `NoteCardBody`) reads its head wider than
 * the block on purpose (ADR 0009 addendum, point 6): `splitFrontmatter` closes
 * at `...` or an indented `---`, where `frontmatterSpan` goes on to the next
 * `---`. A box between the two is drawn, but the scan knows no task there. The
 * card takes each box's number from the scan by its line; a box the scan does
 * not know carries none and cannot be ticked. First review round, H1.
 */
describe("the card ticks the line it shows", () => {
  /** The card's drawn boxes, in order, with the line each stands on (no quotes in these forms). */
  function drawn(note: string): Array<{ line: number; ordinal: number | null; text: string; done: boolean }> {
    const lines = sourceLinesOf(note).map((l) => l.text);
    const boxes = parseNoteCard(note, { maxBlocks: 10_000 }).blocks.flatMap((b) => (b.kind === "task" ? [b] : []));
    const taskLines = lines.map((text, i) => (/^\s*[-*+] \[.\]/.test(text) ? i : -1)).filter((i) => i >= 0);
    // The card draws the last boxes of the note: its head hides the first ones.
    const shown = taskLines.slice(taskLines.length - boxes.length);
    return boxes.map((b, k) => ({ line: shown[k], ordinal: b.ordinal, text: b.text, done: b.done }));
  }
  /** The one line a tick changed, or null. */
  function tickedLine(note: string, box: { ordinal: number | null; text: string; done: boolean }): number | null {
    if (box.ordinal === null) return null;
    const after = noteTaskTick({ ordinal: box.ordinal, text: box.text }, !box.done)(note);
    if (after === null || after === note) return null;
    const before = note.split(/\r?\n/), now = after.split(/\r?\n/);
    const changed = now.map((line, i) => (line !== before[i] ? i : -1)).filter((i) => i >= 0);
    expect(changed).toHaveLength(1);
    return changed[0];
  }

  const FORMS: Array<{ name: string; note: string; ticks: Array<number | null> }> = [
    // The smallest forms of the review: the first A lies in the block (not tickable), the second is the scan's task 0.
    { name: "`...` closes the card's head", note: "---\ntitle: x\n...\n- [ ] A\n---\n- [ ] A\n", ticks: [null, 5] },
    { name: "an indented `---` closes the card's head", note: "---\ntitle: x\n  ---\n- [ ] A\n---\n- [ ] A\n", ticks: [null, 5] },
    { name: "two boxes in between", note: "---\ntitle: x\n...\n- [ ] A\n- [ ] B\n---\n- [ ] C\n", ticks: [null, null, 6] },
    {
      name: "CRLF, `----` and an indented `---` in the head, a twin below",
      note: "---\r\nkey: '- [ ] in a string'\r\n  - [ ] Alpha\r\n----\r\n- [x] Done\r\n  ---\r\n- [-] Canc\r\n---\r\n| x | y |\r\n- [ ] Alpha\r\n  - [ ] Alpha\r\n",
      ticks: [null, 9, 10],
    },
    // Without a wider head, every box is the scan's and ticks its own line.
    { name: "a plain block", note: "---\ntitle: x\n---\n- [ ] A\n- [ ] A\n", ticks: [3, 4] },
    { name: "no block", note: "- [ ] A\n---\n- [ ] A\n", ticks: [0, 2] },
  ];

  for (const form of FORMS) {
    it(form.name, () => {
      expect.hasAssertions();
      const boxes = drawn(form.note);
      expect(boxes.map((box) => tickedLine(form.note, box))).toEqual(form.ticks);
      // A tickable box ticks the line it is drawn on, never another.
      for (const box of boxes) if (box.ordinal !== null) expect(tickedLine(form.note, box)).toBe(box.line);
      // The card's numbers are the scan's.
      const byLine = new Map(scanTasks(form.note).map((task) => [task.line, task.ordinal]));
      for (const box of boxes) expect(box.ordinal).toBe(byLine.get(box.line) ?? null);
    });
  }
});

/**
 * A reminder delivered before the update can name a box line of the block. It
 * is no task now; relocating it must not turn it into the task of the same
 * words in another note (first review round, F1): only a note that is gone is
 * looked for elsewhere.
 */
describe("a reminder whose note exists stays in its note", () => {
  const OTHER = "Notes/Other.md";
  const blockOnly = "---\nnotes: |\n  - [ ] Beta 📅 2026-01-05 10:00\n---\nText.\n";
  const other = "- [ ] Beta 📅 2026-01-05 10:00\n";
  const recordsOf = (notes: Record<string, string>): TaskRecord[] =>
    Object.entries(notes).flatMap(([path, text]) => scanTasks(text).map((task) => ({ ...task, path, title: path, excluded: false })));
  const line = { path: PATH, ordinal: 0, text: "Beta 📅 2026-01-05 10:00" };

  it("a note without a task row, but existing, is not left", () => {
    expect.hasAssertions();
    const records = recordsOf({ [PATH]: blockOnly, [OTHER]: other });
    expect(relocateReminderLine(records, line, true)).toBeNull();
    // The tick then goes to its own note and finds nothing there.
    expect(noteTaskTick(line, true)(blockOnly)).toBeNull();
  });

  it("a note with other tasks is known to exist from its rows alone", () => {
    expect.hasAssertions();
    const withBody = `${blockOnly}- [ ] Gamma\n`;
    const records = recordsOf({ [PATH]: withBody, [OTHER]: other });
    expect(relocateReminderLine(records, line)).toBeNull();
    expect(relocateReminderLine(records, line, true)).toBeNull();
  });

  it("a note that is gone is still found again where it was moved", () => {
    expect.hasAssertions();
    const records = recordsOf({ [OTHER]: other });
    const current = { ...line, reading: TASK_READING };
    expect(relocateReminderLine(records, current, false)).toEqual({ ...current, path: OTHER });
    expect(relocateReminderLine(records, current)).toEqual({ ...current, path: OTHER });
  });

  // Third review round, F1': a reminder from before the update whose note was
  // renamed since. Its line may be a box line of the block; the one other note
  // holding its words is not where it went.
  it("a line of an older reading is never looked for in another note", () => {
    expect.hasAssertions();
    const records = recordsOf({ [OTHER]: other });
    expect(relocateReminderLine(records, line, false)).toBeNull();
    expect(relocateReminderLine(records, { ...line, reading: TASK_READING - 1 }, false)).toBeNull();
    // In its own note it is still found by its words, and keeps the current reading from then on.
    const own = recordsOf({ [PATH]: "- [ ] x\n- [ ] Beta 📅 2026-01-05 10:00\n", [OTHER]: other });
    expect(relocateReminderLine(own, line, true)).toEqual({ ...line, ordinal: 1, reading: TASK_READING });
  });

  it("a reminder is planned with the current reading", () => {
    expect.hasAssertions();
    const notes = recordsOf({ [OTHER]: other });
    const [source] = checkboxReminderSources(dueTaskRows({ notes }));
    expect(source.reminderLine).toMatchObject({ path: OTHER, ordinal: 0, reading: TASK_READING });
  });
});

/**
 * Second review round, H1: the pinboard keeps 200 000 characters of a note,
 * the tick reads the whole note. Whether a line before the cut is a task can
 * hang on text behind it - the properties block closes there - so the card
 * takes its ordinals from the whole note before it cuts (`cardOf`). Driven
 * through the real `PinboardCache` and `parsedPinboardCard`, the way both
 * shells draw a card. Invented data only.
 */
describe("a card cut by the pinboard ticks the line it shows", () => {
  const CUT = CARD_TEXT_LIMIT;
  async function cardFor(full: string) {
    const cache = new PinboardCache();
    const row = { "file.path": "Long.md", "file.revision": "1" };
    await cache.load({ getCardData: async () => ({ "Long.md": { content: full, tags: [], ctime: null } }) }, [row]);
    const data = cache.get(row)!;
    return { shown: data.content, card: parsedPinboardCard(data) };
  }
  const boxesOf = (card: ReturnType<typeof parseNoteCard>) =>
    card.blocks.filter((b): b is Extract<typeof b, { kind: "task" }> => b.kind === "task");
  function changedLine(before: string, after: string | null): number | null {
    if (after === null || after === before) return null;
    const a = sourceLinesOf(before), b = sourceLinesOf(after);
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i]?.text !== b[i]?.text) return i;
    return null;
  }

  it("a box in a block that closes behind the cut cannot be ticked, twin or not (cutInBlockTwin, cutInBlockNoTwin)", async () => {
    expect.hasAssertions();
    for (const behind of ["- [ ] A", "- [ ] B"]) {
      const full = `---\ntitle: x\n- [ ] A\nlong: ${"y".repeat(CUT)}\n---\n${behind}\n`;
      const { shown, card } = await cardFor(full);
      expect(shown.length).toBe(CUT);
      const boxes = boxesOf(card);
      expect(boxes.map((b) => [b.text, b.ordinal])).toEqual([["A", null]]);
      // Drawn from the cut alone, the box took the number of the twin behind the block.
      const fromCut = boxesOf(parseNoteCard(shown, { dropLeadingH1: true }));
      expect(fromCut[0].ordinal).toBe(0);
      if (behind === "- [ ] A") expect(changedLine(full, noteTaskTick({ ordinal: 0, text: "A" }, true)(full))).toBe(5);
    }
  });

  it("a box before a cut through the text still ticks its own line, and a box cut through has no number", async () => {
    const pad = "y".repeat(CUT);
    const full = `---\ntitle: x\n- [ ] A\n---\n- [ ] A\n- [ ] B\n${pad}\n- [ ] C\n`;
    const { card } = await cardFor(full);
    const boxes = boxesOf(card);
    expect(boxes.map((b) => [b.text, b.ordinal])).toEqual([["A", 0], ["B", 1]]);
    expect(changedLine(full, noteTaskTick({ ordinal: 0, text: "A" }, true)(full))).toBe(4);
    const head = `- [ ] A\n${"z".repeat(CUT - 20)}\n`;
    const through = `${head}- [ ] ${"w".repeat(40)}\n`;
    const cutThrough = boxesOf((await cardFor(through)).card);
    expect(cutThrough.map((b) => b.ordinal)).toEqual([0, null]);
  });

  it("a whole box line the cut ends behind ticks its line, before its line end too (F10)", async () => {
    for (const eol of ["\n", "\r\n"]) {
      const head = `- [ ] Z${eol}`;
      const box = "- [ ] Alpha";
      const full = head + "y".repeat(CUT - head.length - eol.length - box.length) + eol + box + eol + `- [ ] Alpha${eol}`;
      const { shown, card } = await cardFor(full);
      expect(shown.endsWith(box)).toBe(true);
      const boxes = boxesOf(card);
      expect(boxes.map((b) => [b.text, b.ordinal])).toEqual([["Z", 0], ["Alpha", 1]]);
      expect(changedLine(full, noteTaskTick({ ordinal: 1, text: "Alpha" }, true)(full))).toBe(2);
    }
    // One or two characters short of the line's end, the line is cut through: no number.
    for (const short of [1, 2]) {
      const head = "- [ ] Z\n";
      const box = "- [ ] Alpha";
      const full = head + "y".repeat(CUT - head.length - 1 - box.length + short) + "\n" + box + "\n- [ ] Beta\n";
      const { shown, card } = await cardFor(full);
      expect(shown.endsWith(box.slice(0, -short))).toBe(true);
      expect(boxesOf(card).map((b) => [b.text, b.ordinal])).toEqual([["Z", 0], [`Alpha`.slice(0, -short), null]]);
    }
  });

  it("a cut behind X\\r\\r of an \\r\\r\\n numbers no line behind the cut (F11)", () => {
    const head = "- [ ] Z\r\r\n";
    const filler = "y".repeat(CUT - head.length - 2);
    const full = `${head}${filler}\r\r\n- [ ] B\r\r\n`;
    const cut = full.slice(0, CUT);
    expect(cut.endsWith("\r\r")).toBe(true);
    // Line 2 of the cut is an empty line the cut makes up; in the note it is "- [ ] B".
    expect([...taskOrdinalsBeforeCut(full, cut)]).toEqual([[0, 0]]);
  });

  it("numbers by the cut's own scan only where the block ends alike in the cut and in the note (F12)", () => {
    // The cut ends in `---` of a `----` line: a closing fence to the cut, none to
    // the note, whose first `---` nothing closes (no block there).
    const head = "---\n- [ ] A\n";
    const full = `${head}${"y".repeat(CUT - head.length - 4)}\n----\n- [ ] B\n`;
    const cut = full.slice(0, CUT);
    expect(cut.endsWith("\n---")).toBe(true);
    expect([...taskOrdinalsBeforeCut(full, cut)]).toEqual([[1, 0]]);
    // A block of the note that closes behind the cut: every line of the cut is in it.
    const inBlock = `---\n- [ ] A\nlong: ${"y".repeat(CUT)}\n---\n- [ ] A\n`;
    expect([...taskOrdinalsBeforeCut(inBlock, inBlock.slice(0, CUT))]).toEqual([]);
    // A block closed before the cut: the cut's scan, the same ordinals as the note's.
    const closed = `---\n- [ ] A\n---\n- [ ] B\n- [x] C\n${"y".repeat(CUT)}\n- [ ] D\n`;
    expect([...taskOrdinalsBeforeCut(closed, closed.slice(0, CUT))]).toEqual([[3, 0], [4, 1]]);
  });

  it("a card as long as the cut that did not come from cardOf ticks nothing; one of exactly that length from the cache does (F9)", async () => {
    const full = `- [ ] A\n${"y".repeat(CUT)}\n- [ ] B\n`;
    const cache = new PinboardCache();
    const row = { "file.path": "Long.md", "file.revision": "1" };
    await cache.load({ getCardData: async () => ({ "Long.md": { content: full, tags: [], ctime: null } }) }, [row]);
    // A copy of the cut card: the cache's numbers do not go with it.
    expect(boxesOf(parsedPinboardCard(cache.get(row)!)).map((b) => b.ordinal)).toEqual([0]);
    const copy = { ...cache.get(row)! };
    expect(boxesOf(parsedPinboardCard(copy)).map((b) => b.ordinal)).toEqual([null]);
    // The same for a card cut by hand somewhere else.
    const cutByHand = { content: `- [ ] A\n${"y".repeat(CUT)}`.slice(0, CUT), tags: [], ctime: null };
    expect(boxesOf(parsedPinboardCard(cutByHand)).map((b) => b.ordinal)).toEqual([null]);
    // A note of exactly the limit is not cut, and its boxes tick.
    const exact = `- [ ] A\n${"y".repeat(CUT - 16)}\n- [ ] B`;
    expect(exact.length).toBe(CUT);
    const { card } = await cardFor(exact);
    expect(boxesOf(card).map((b) => b.ordinal)).toEqual([0, 1]);
  });

  /**
   * The oracle: notes over the cut whose block, fence or comment opens before
   * the cut and closes behind it, with twins of the boxes behind it and the cut
   * at a line start or through a box or a filler line. Every box the
   * card lets tick must change exactly the line it is drawn from.
   */
  it("oracle: no click on a cut card changes another line than the one shown", async () => {
    let seed = 20261231;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const counts = { notes: 0, clickable: 0, locked: 0, wrong: 0, wrongFromCut: 0 };
    for (let n = 0; n < 90; n++) {
      const eol = rnd(3) === 0 ? "\r\n" : "\n";
      const kind = ["block", "blockDots", "blockIndented", "fence", "comment", "html", "plain"][n % 7];
      let id = 0;
      const box = () => `${rnd(2) ? "  " : ""}- [${rnd(4) ? " " : "x"}] T${n}-${id++}`;
      const pre: string[] = [];
      const twins: string[] = [];
      let close: string;
      let padHead: string;
      if (kind.startsWith("block")) {
        pre.push("---", "title: x", box());
        if (kind === "blockDots") pre.push("...", box());
        if (kind === "blockIndented") pre.push("  ---", box());
        pre.push(box());
        close = "---"; padHead = "long: ";
      } else {
        if (rnd(2)) pre.push("---", "title: x", "---");
        pre.push(box(), "Text");
        const [open, shut] = kind === "fence" ? ["```", "```"] : kind === "comment" ? ["%%", "%%"] : kind === "html" ? ["<!--", "-->"] : ["", ""];
        if (open) pre.push(open);
        pre.push(box(), box());
        close = shut; padHead = "";
      }
      for (const line of pre) if (line.includes("[")) twins.push(line.trim());
      // The line the cut lands in (or at whose start it lands): a box or filler,
      // long enough that the cut never reaches the close or the twins.
      const spanning = rnd(2) === 0 ? `${box()} ${"w".repeat(80)}` : `${padHead}${"z".repeat(100)}`;
      const offset = rnd(5) === 0 ? 0 : rnd(60);
      const prefix = pre.join(eol) + eol;
      const padLen = Math.max(1, CUT - offset - prefix.length - padHead.length - eol.length);
      const tail = [...(close ? [close] : []), ...twins, box()];
      const full = prefix + padHead + "y".repeat(padLen) + eol + spanning + eol + tail.join(eol) + eol;
      counts.notes++;
      const { shown, card } = await cardFor(full);
      const shownLines = sourceLinesOf(shown).map((l) => l.text);
      const check = (boxes: ReturnType<typeof boxesOf>, key: "wrong" | "wrongFromCut") => {
        for (const b of boxes) {
          if (b.ordinal === null) { if (key === "wrong") counts.locked++; continue; }
          if (key === "wrong") counts.clickable++;
          const at = shownLines.findIndex((t) => /^\s*[-*+] \[.\] /.test(t) && t.replace(/^\s*[-*+] \[.\] /, "") === b.text);
          const wrote = changedLine(full, noteTaskTick({ ordinal: b.ordinal, text: b.text }, !b.done)(full));
          if (wrote !== at) counts[key]++;
        }
      };
      check(boxesOf(card), "wrong");
      check(boxesOf(parseNoteCard(shown, { dropLeadingH1: true })), "wrongFromCut");
    }
    expect(counts.wrong).toBe(0);
    // The oracle bites: from the cut alone the card ticks other lines.
    expect(counts.wrongFromCut).toBeGreaterThan(0);
    expect(counts.clickable).toBeGreaterThan(100);
    expect(counts.locked).toBeGreaterThan(20);
  });
});
