import { describe, expect, it } from "vitest";
import { readTasksMetadata, nextTasksDates, readTasksInvalidDates, setTasksDue, setTasksField, tasksDescription, withoutTasksDueDate } from "../src/vault/taskMetadata.js";
import { tasksQueryDescription } from "../src/tasksQuery/evaluate.js";
import { scanTasks } from "../src/vault/taskScan.js";
import { resolveTaskOrdinal, setChecklistTaskDone, setChecklistTaskDue } from "../src/vault/taskMutation.js";

const options = { today: "2026-09-14", newId: () => "test-origin" };
describe("Tasks emoji metadata and source edits", () => {
  it("matches complete backtick runs and ignores metadata inside code spans", () => {
    const raw = "`` ` 📅 2026-01-01 ` `` 📅 2026-09-17";
    expect(readTasksMetadata(raw).due).toBe("2026-09-17");
    expect(tasksDescription(raw)).toBe("`` ` 📅 2026-01-01 ` ``");
    expect(readTasksMetadata("`unclosed 📅 2026-09-17").due).toBe("2026-09-17");
  });
  it("reads dates and explicit identity while preserving unknown content", () => {
    const text = "Überprüfung 😀 ➕ 2026-08-01 📅 2026-09-15 ✅ 2026-09-14 🆔 review-1 🔁 every 2 weeks 🧭 custom";
    const task = scanTasks("- [x] " + text)[0];
    // The rule ends before `🧭`, a field Plainva does not know: `every 2 weeks` is a rule it repeats.
    expect(task).toMatchObject({ created: "2026-08-01", completed: "2026-09-14", due: "2026-09-15", taskId: "review-1", recurrence: "every 2 weeks", recurrenceSupported: true });
    expect(task.text).toBe(text); expect(tasksDescription(text)).toContain("Überprüfung 😀");
  });
  it("keeps invalid dates, duplicated fields, escaped emoji and inline code literal", () => {
    const text = "`📅 2026-01-01` \\➕ 2026-01-02 📅 2026-02-30 🆔 one 🆔 two 🔁 every week";
    expect(readTasksMetadata(text)).toMatchObject({ due: null, created: null, taskId: null, repeatRule: null });
    expect(tasksDescription(text)).toContain("📅 2026-02-30"); expect(tasksDescription(text)).toContain("🆔 one 🆔 two");
  });
  it("writes and removes completion dates without changing an existing ID", () => {
    const raw = "- [ ] Send report ➕ 2026-08-03 📅 2026-09-15 🆔 fixed-id 🧭 unknown\r\n";
    const done = setChecklistTaskDone(raw, 0, true, options);
    expect(done.content).toContain("✅ 2026-09-14\r\n"); expect(done.content).toContain("🆔 fixed-id 🧭 unknown");
    expect(setChecklistTaskDone(done.content, 0, false, options).content).toBe(raw);
    expect(setChecklistTaskDone(done.content, 0, true, options)).toEqual({ content: done.content, changed: false });
  });
  it("does not add metadata to ordinary checkboxes and keeps empty CRLF lines", () => {
    expect(setChecklistTaskDone("- [ ]\r\n- [ ] plain\r\n", 0, true, options).content).toBe("- [x]\r\n- [ ] plain\r\n");
  });
  it("resolves moved tasks by ID, never by their dates or identical descriptions", () => {
    const before = scanTasks("- [ ] Same 📅 2026-09-14 🆔 one\n- [ ] Same 📅 2026-09-14 🆔 two");
    const after = "- [ ] Same 📅 2026-10-01 🆔 two\n- [ ] Changed 📅 2026-10-02 🆔 one";
    expect(resolveTaskOrdinal(after, before[0])).toBe(1); expect(resolveTaskOrdinal(after, before[1])).toBe(0);
    expect(resolveTaskOrdinal(after + "\n- [ ] Duplicate 🆔 one", before[0])).toBe(-1);
  });
  it("creates exactly one successor and keeps the completed original ID", () => {
    const raw = "- [ ] Review 🆔 review-1 ➕ 2026-08-01 🔁 every week 📅 2026-09-01\r\n";
    const first = setChecklistTaskDone(raw, 0, true, options), tasks = scanTasks(first.content);
    expect(tasks).toHaveLength(2); expect(tasks[0]).toMatchObject({ done: false, due: "2026-09-08", created: "2026-09-14" });
    expect(tasks[1]).toMatchObject({ taskId: "review-1", done: true, due: "2026-09-01", completed: "2026-09-14" });
    expect(tasks[0].taskId).not.toBe("review-1"); expect(first.content.match(/\r\n/g)).toHaveLength(2);
    const undone = setChecklistTaskDone(first.content, 1, false, options);
    expect(scanTasks(setChecklistTaskDone(undone.content, 1, true, options).content)).toHaveLength(2);
  });
  it("keeps relative date distances when repeating from the completion day", () => {
    const meta = readTasksMetadata("🔁 every 2 weeks when done 🛫 2026-08-28 ⏳ 2026-08-30 📅 2026-09-01");
    expect(nextTasksDates(meta, "2026-09-14")).toEqual({ due: "2026-09-28", scheduled: "2026-09-26", start: "2026-09-24" });
  });
  it("does not emit out-of-range relative dates", () => {
    expect(nextTasksDates(readTasksMetadata("📅 9999-01-01 ⏳ 9999-12-31 🔁 every day"), options.today)).toBeNull();
  });
  it("does not duplicate a parent with children after a blank line", () => {
    const raw = "- [ ] Parent 🔁 every week\n\n  - [ ] Child";
    expect(scanTasks(raw)[0].recurrenceSupported).toBe(false);
    expect(scanTasks(setChecklistTaskDone(raw, 0, true, options).content)).toHaveLength(2);
  });
  it.each([["2026-01-31", "every month", "2026-02-28"], ["2024-02-29", "every year", "2025-02-28"], ["2026-12-31", "every 2 days", "2027-01-02"]])("handles %s with %s", (day, rule, next) => {
    expect(nextTasksDates(readTasksMetadata(`📅 ${day} 🔁 ${rule}`), options.today)?.due).toBe(next);
  });
  it.each(["every Monday", "every month on the last", "jeden Montag", "every week 🏁 delete", "every week ⛔ another", "every week 📅 2026-02-30"])("preserves unsupported rule %s without a guessed successor", rule => {
    const raw = `- [ ] Review 🔁 ${rule}`;
    const next = setChecklistTaskDone(raw, 0, true, options);
    expect(scanTasks(next.content)).toHaveLength(1); expect(next.content).toContain(`🔁 ${rule}`);
  });
  it("leaves nested content and native/provider recurrence to their existing owner", () => {
    for (const raw of ["- [ ] Parent 🔁 every week\n  - [ ] child", "---\nplainva:\n  repeat:\n    freq: weekly\n---\n- [ ] Item 🔁 every week", "---\nplainva:\n  pim:\n    uid: provider-id\n---\n- [ ] Item 🔁 every week"]) {
      expect(scanTasks(raw)[0].recurrenceSupported).toBe(false);
      expect(scanTasks(setChecklistTaskDone(raw, 0, true, options).content)).toHaveLength(scanTasks(raw).length);
    }
  });
});

describe("the cancelled date and invalid dates (plan Tasks-Abfragen, T1)", () => {
  it("reads ❌ as a field: kept in the source, left out of the description", () => {
    const text = "Dropped 📅 2026-10-20 ❌ 2026-10-24";
    expect(readTasksMetadata(text)).toMatchObject({ due: "2026-10-20", cancelled: "2026-10-24" });
    expect(tasksDescription(text)).toBe("Dropped");
    expect(setTasksField(text, "cancelled", null)).toBe("Dropped 📅 2026-10-20");
  });
  it("names the dated fields whose value is no day", () => {
    expect(readTasksInvalidDates("a 📅 2026-02-30 ⏳ 2026-02-28 ✅ 2026-13-01")).toEqual(["due", "done"]);
    expect(readTasksInvalidDates("a `📅 2026-02-30` 📅 2026-02-27")).toEqual([]);
    expect(readTasksInvalidDates("a 📅 tomorrow")).toEqual([]);
    expect(readTasksInvalidDates("a ❌ 2026-02-31 🛫 2026-04-31 ➕ 2025-02-29")).toEqual(["cancelled", "start", "created"]);
  });
  it("a recurring successor carries no cancelled date, and a cancelled task with fields gets its done date", () => {
    const done = setChecklistTaskDone("- [ ] Water 📅 2026-09-14 🔁 every week ❌ 2026-09-01\n", 0, true, options);
    expect(done.content).toBe("- [ ] Water 📅 2026-09-21 🔁 every week 🆔 pv-" + done.content.split("🆔 pv-")[1].split("\n")[0] + "\n- [x] Water 📅 2026-09-14 🔁 every week ❌ 2026-09-01 🆔 test-origin ✅ 2026-09-14\n");
  });
});

describe("a due time after the due date (Sammelplan § 3.145 Nr. 1, E3)", () => {
  it("reads `📅 YYYY-MM-DD HH:MM` as the day and the time the checkbox is due at", () => {
    expect(readTasksMetadata("Call Bob 📅 2026-11-02 14:30")).toMatchObject({ due: "2026-11-02", dueTime: "14:30" });
    expect(readTasksMetadata("Call Bob 📅 2026-11-02 09:05 #work 🔁 every week")).toMatchObject({ due: "2026-11-02", dueTime: "09:05" });
    expect(scanTasks("- [ ] Call Bob 📅 2026-11-02 14:30")[0]).toMatchObject({ due: "2026-11-02", dueTime: "14:30" });
  });
  it("reads nothing that is not a clock standing right after the date", () => {
    for (const text of ["Call 📅 2026-11-02", "Call 📅 2026-11-02 24:00", "Call 📅 2026-11-02 9:30", "Call 📅 2026-11-02 14:30h", "Call 📅 2026-11-02 14:305", "Call 14:30 📅 2026-11-02", "Call 📅 2026-11-02, 14:30", "Call `📅 2026-11-02 14:30`"]) {
      expect(readTasksMetadata(text).dueTime).toBeNull();
    }
    expect(scanTasks("- [ ] Call 📅 2026-11-02")[0]).not.toHaveProperty("dueTime");
    // A time beside a date that is no day is no time either.
    expect(readTasksMetadata("Call 📅 2026-02-30 14:30")).toMatchObject({ due: null, dueTime: null });
  });
  it("the time is part of the field: left out of the description, kept when the day moves, gone with the date", () => {
    const text = "Call Bob 📅 2026-11-02 14:30 #work";
    expect(tasksDescription(text)).toBe("Call Bob #work");
    expect(setTasksField(text, "due", "2026-11-06")).toBe("Call Bob 📅 2026-11-06 14:30 #work");
    expect(setTasksField(text, "due", null)).toBe("Call Bob #work");
    // Done and its successor keep the time: a weekly call at 14:30 stays at 14:30.
    const done = setChecklistTaskDone("- [ ] Call 📅 2026-09-14 10:00 🔁 every week\n", 0, true, options);
    expect(scanTasks(done.content).map((task) => [task.due, task.dueTime, task.done])).toEqual([
      ["2026-09-21", "10:00", false],
      ["2026-09-14", "10:00", true],
    ]);
  });
});

describe("a recurrence ends at a field Plainva does not know (the Reminder plugin's `⏰`, rückmeldungen 2026-12-28)", () => {
  const today = { today: "2026-09-14", newId: () => "test-origin" };
  it("reads the rule up to the field, and the field stays in the words of the task", () => {
    expect.hasAssertions();
    const text = "Take out the bins 🔁 every week ⏰ 2026-09-14 07:00 📅 2026-09-14";
    expect(readTasksMetadata(text)).toMatchObject({ recurrence: "every week", repeatRule: { unit: "week", interval: 1, whenDone: false }, due: "2026-09-14" });
    expect(tasksDescription(text)).toBe("Take out the bins ⏰ 2026-09-14 07:00");
    expect(scanTasks("- [ ] " + text)[0]).toMatchObject({ recurrence: "every week", recurrenceSupported: true });
  });
  it("ticking the box makes the next task again; the line keeps every character, the field goes along unchanged", () => {
    expect.hasAssertions();
    const raw = "- [ ] Take out the bins 🔁 every week ⏰ 2026-09-14 07:00 📅 2026-09-14\n";
    const done = setChecklistTaskDone(raw, 0, true, today);
    const [next, ticked] = done.content.split("\n");
    expect(next).toMatch(/^- \[ \] Take out the bins 🔁 every week ⏰ 2026-09-14 07:00 📅 2026-09-21 🆔 pv-[0-9a-f]{32}$/);
    expect(ticked).toBe("- [x] Take out the bins 🔁 every week ⏰ 2026-09-14 07:00 📅 2026-09-14 🆔 test-origin ✅ 2026-09-14");
  });
  it("ends at any pictograph after a space, at the end of the line too, and never inside a word, code or after an escape", () => {
    expect.hasAssertions();
    const rule = (text: string) => readTasksMetadata(text).recurrence;
    expect(rule("Water 🔁 every 2 days when done 🌱 balcony")).toBe("every 2 days when done");
    expect(rule("Call 🔁 every week ❤️ mum")).toBe("every week");
    expect(rule("Note 🔁 every month ©")).toBe("every month");
    // Not a pictograph after a space: these stay part of the value, as before (no rule of the Tasks plugin either).
    expect(rule("Word 🔁 every week⏰ 07:00")).toBe("every week⏰ 07:00");
    expect(rule("Code 🔁 every week `⏰ 07:00`")).toBe("every week `⏰ 07:00`");
    expect(rule("Part 🔁 every 3 weeks 1️⃣ first")).toBe("every 3 weeks 1️⃣ first");
    // A flag is two regional indicators, which Unicode does not count as pictographs.
    expect(rule("Off 🔁 every week 🇩🇪 holiday")).toBe("every week 🇩🇪 holiday");
    expect(rule("Escaped 🔁 every week \\⏰ 07:00")).toBe("every week \\⏰ 07:00");
    // Words and punctuation of a rule are never cut.
    expect(rule("Run 🔁 every day!")).toBe("every day!");
    expect(rule("Meet 🔁 every week on Monday, Friday")).toBe("every week on Monday, Friday");
    // A tag and a block id end it too, as before; a `#` that starts no tag does not.
    expect(rule("Report 🔁 every week #work")).toBe("every week");
    expect(readTasksMetadata("Report 🔁 every week #work").repeatRule).toEqual({ unit: "week", interval: 1, whenDone: false });
    expect(rule("Report 🔁 every week # notes")).toBe("every week # notes");
    expect(rule("Report 🔁 every week ^k3x9qa")).toBe("every week");
    // Named limit: a pictograph ends the rule also where it is words.
    expect(rule("Pills 🔁 every day ⚠️ except sunday")).toBe("every day");
  });
});

describe("the second signs of the Tasks plugin: `📆` and `🗓` for due, `⌛` for scheduled (its dueDateRegex and scheduledDateRegex)", () => {
  const today = { today: "2026-09-14", newId: () => "test-origin" };
  it("reads them as the field, with or without a variation selector, and the time after a due date", () => {
    expect.hasAssertions();
    expect(readTasksMetadata("Report 📆 2026-09-15")).toMatchObject({ due: "2026-09-15", dueTime: null });
    expect(readTasksMetadata("Report 🗓️ 2026-09-15 14:30")).toMatchObject({ due: "2026-09-15", dueTime: "14:30" });
    expect(readTasksMetadata("Report 🗓 2026-09-15")).toMatchObject({ due: "2026-09-15" });
    expect(readTasksMetadata("Report ⌛ 2026-09-12 ⌛️ 2026-09-13").scheduled).toBeNull(); // two of one field: neither, as with ⏳
    expect(readTasksMetadata("Report ⌛️ 2026-09-12")).toMatchObject({ scheduled: "2026-09-12" });
    // Next to another sign of its field a second sign is text, as before Plainva read it: the 📅 stays the due date.
    expect(readTasksMetadata("Report 📅 2026-09-15 📆 2026-09-16")).toMatchObject({ due: "2026-09-15", unsafeRecurrence: false });
    expect(scanTasks("- [ ] Report 🗓️ 2026-09-15 14:30")[0]).toMatchObject({ due: "2026-09-15", dueTime: "14:30" });
    expect(tasksDescription("Report 🗓️ 2026-09-15 14:30 ⌛ 2026-09-12")).toBe("Report");
    // Without a valid date a second sign is text: no invalid date, and it stays in the words a query searches.
    expect(readTasksInvalidDates("Report 📆 2026-02-30 ⌛ 2026-13-01")).toEqual([]);
    expect(tasksQueryDescription("Report 📆 2026-02-30")).toBe("Report 📆 2026-02-30");
    expect(readTasksInvalidDates("Report 📅 2026-02-30")).toEqual(["due"]);
    // In code, after an escape, or inside a word: no field, as for 📅.
    expect(readTasksMetadata("`📆 2026-09-15`").due).toBeNull();
    expect(readTasksMetadata("\\📆 2026-09-15").due).toBeNull();
    expect(readTasksMetadata("x📆 2026-09-15").due).toBeNull();
  });
  it("is a field only with a valid date and alone in its field; otherwise it is text, as before (review 1, H1 and H2)", () => {
    expect.hasAssertions();
    // Decoration without a date: the recurrence still makes its next task.
    for (const line of ["🗓 Wochenplanung 🔁 every week 📅 2026-01-05", "⌛ warten auf Antwort 🔁 every week 📅 2026-01-05", "Termin 🗓 mit Anna 🔁 every week 📅 2026-01-05", "Plan 📆️ 🔁 every week"]) {
      const read = readTasksMetadata(line);
      expect(read.unsafeRecurrence, line).toBe(false);
      expect(read.repeatRule, line).toEqual({ unit: "week", interval: 1, whenDone: false });
    }
    const [next] = setChecklistTaskDone("- [ ] 🗓 Wochenplanung 🔁 every week 📅 2026-01-05\n", 0, true, today).content.split("\n");
    expect(next).toMatch(/^- \[ \] 🗓 Wochenplanung 🔁 every week 📅 2026-01-12 🆔 pv-/);
    // A dated second sign next to the first sign of its field: the first sign is the field, the other is words.
    const frist = "Frist 🗓 2026-01-10 beachten 📅 2026-01-08";
    expect(readTasksMetadata(frist)).toMatchObject({ due: "2026-01-08", unsafeRecurrence: false });
    expect(tasksDescription(frist)).toBe("Frist 🗓 2026-01-10 beachten");
    expect(setTasksField(frist, "due", "2026-01-09")).toBe("Frist 🗓 2026-01-10 beachten 📅 2026-01-09");
    expect(withoutTasksDueDate(frist)).toBe("Frist 🗓 2026-01-10 beachten ");
    // Two second signs of one field, dated or not: both are words, nothing is read and nothing flags the line.
    expect(readTasksMetadata("🗓 Plan 🗓 2026-01-10 🔁 every day")).toMatchObject({ due: null, unsafeRecurrence: false, repeatRule: { unit: "day" } });
    // A second sign in code counts for nothing, so the dated one outside is the field.
    expect(readTasksMetadata("Code `🗓` review 📆 2026-01-10").due).toBe("2026-01-10");
    // Removing a due date touches only the one read as the field, never a date in code.
    expect(withoutTasksDueDate("Code `📆 2026-01-10` review")).toBe("Code `📆 2026-01-10` review");
    expect(withoutTasksDueDate("Two 📅 2026-01-05 📅 2026-01-06")).toBe("Two 📅 2026-01-05 📅 2026-01-06");
    expect(withoutTasksDueDate("Report 🗓️ 2026-08-01 14:30")).toBe("Report  14:30");
  });
  it("is a field only in the field block at the end of the line, where the Tasks plugin reads it (review 2, H3)", () => {
    expect.hasAssertions();
    // In a sentence a dated second sign is words: the plugin reads no due date there, and neither does Plainva.
    expect(readTasksMetadata("Frist 🗓 2026-01-10 beachten")).toMatchObject({ due: null, unsafeRecurrence: false });
    expect(readTasksMetadata("Meeting 🗓️ 2026-03-31 14:30 Raum 2").due).toBeNull();
    expect(readTasksMetadata("⌛ 2026-01-04 Puffer").scheduled).toBeNull();
    // At the end, behind it only what the plugin takes off the end too: fields, priorities, tags, the block link.
    expect(readTasksMetadata("Report 🗓 2026-01-10 #work ^abc-1").due).toBe("2026-01-10");
    expect(readTasksMetadata("Report 📆 2026-01-10 ⏫ 🔁 every week ➕ 2026-01-01").due).toBe("2026-01-10");
    expect(readTasksMetadata("Report ⌛ 2026-01-04 🆔 abc ⛔ def, ghi").scheduled).toBe("2026-01-04");
    // Plainva's time after a due date is part of the block, as Plainva writes it.
    expect(readTasksMetadata("Report 🗓 2026-01-10 14:30 ⌛ 2026-01-04")).toMatchObject({ due: "2026-01-10", dueTime: "14:30", scheduled: "2026-01-04" });
    // A field the plugin does not know ends the block, as in the plugin: the Reminder plugin's ⏰ behind it.
    expect(readTasksMetadata("Report 🗓 2026-01-10 ⏰ 2026-01-10 07:00").due).toBeNull();
    // The first sign is read anywhere in the line, as before.
    expect(readTasksMetadata("Frist 📅 2026-01-10 beachten").due).toBe("2026-01-10");
  });
  it("taking a due date away never makes another sign the due date; the date in the words stays as typed (review 2, H3)", () => {
    expect.hasAssertions();
    // The H2 form: removing 📅 leaves the words, and they read no due date.
    const frist = "Frist 🗓 2026-01-10 beachten 📅 2026-01-08";
    expect(setTasksField(frist, "due", null)).toBe("Frist 🗓 2026-01-10 beachten");
    expect(readTasksMetadata(setTasksField(frist, "due", null)).due).toBeNull();
    // A new date after that is written behind the words; the typed date stays.
    expect(setTasksDue("Frist 🗓 2026-01-10 beachten", "2026-03-01")).toBe("Frist 🗓 2026-01-10 beachten 📅 2026-03-01");
    // Remove, then put the day back (with its time): the line it started as.
    for (const [line, day, time] of [[frist, "2026-01-08", null], ["Treffen 📆 2026-02-28 vorbereiten 📅 2026-02-20 14:30", "2026-02-20", "14:30"], ["Report 📅 2026-01-08", "2026-01-08", null]] as const) {
      const removed = setChecklistTaskDue(`- [ ] ${line}\n`, 0, null);
      expect(removed.changed, line).toBe(true);
      expect(scanTasks(removed.content)[0].due, line).toBeNull();
      expect(setChecklistTaskDue(removed.content, 0, day, time).content, line).toBe(`- [ ] ${line}\n`);
    }
    // Where a second sign of the field would be read once the first is gone, the line stays as it is.
    for (const line of ["Two 📅 2026-01-05 📆 2026-01-06", "Two 📆 2026-01-06 📅 2026-01-05", "Frist 🗓 2026-01-10 📅 2026-01-08", "Two ⏳ 2026-01-05 ⌛ 2026-01-06"]) {
      const field = line.includes("⏳") ? "scheduled" : "due";
      expect(setTasksField(line, field, null), line).toBe(line);
    }
    expect(setChecklistTaskDue("- [ ] Two 📅 2026-01-05 📆 2026-01-06\n", 0, null)).toEqual({ content: "- [ ] Two 📅 2026-01-05 📆 2026-01-06\n", changed: false, kept: true });
    // A line that is left alone for another reason is not one that was kept: setting the day it has,
    expect(setChecklistTaskDue("- [ ] Report 📅 2026-01-05\n", 0, "2026-01-05")).toEqual({ content: "- [ ] Report 📅 2026-01-05\n", changed: false });
    // a line without a date, a task that is not there.
    expect(setChecklistTaskDue("- [ ] Report\n", 0, null)).toEqual({ content: "- [ ] Report\n", changed: false });
    expect(setChecklistTaskDue("- [ ] Two 📅 2026-01-05 📆 2026-01-06\n", 3, null).kept).toBeUndefined();
    // A first sign alone is taken away as before.
    expect(setTasksField("Report 📅 2026-01-05 📅 2026-02-30", "due", null)).toBe("Report 📅 2026-02-30");
  });
  it("a line of fields only that starts with a second sign: the sign is the field (review 3, F9)", () => {
    expect.hasAssertions();
    // The block starts where the sign stands (index 0), and the plugin reads the due date there.
    expect(readTasksMetadata("📆 2026-01-08").due).toBe("2026-01-08");
    expect(readTasksMetadata("⌛ 2026-01-08 #work").scheduled).toBe("2026-01-08");
    expect(scanTasks("- [ ] 📆 2026-01-08\n")[0].due).toBe("2026-01-08");
    // And taking it away leaves the box and nothing that reads a date.
    const removed = setChecklistTaskDue("- [ ] 📆 2026-01-08\n", 0, null);
    expect(removed.changed).toBe(true);
    expect(scanTasks(removed.content)[0].due).toBeNull();
  });
  it("a sign that another field of the plugin swallowed is words, not a field (review 3, F5)", () => {
    expect.hasAssertions();
    // The plugin's tag pattern runs on over a tab, so the tag takes `🗓` and its date with it.
    expect(readTasksMetadata("Puffer #work/home\t🗓\t2026-01-06\t#ärger").due).toBeNull();
    expect(readTasksMetadata("Puffer #work\t⌛\t2026-01-06").scheduled).toBeNull();
    // With a blank the tag ends there, and the sign is taken off as a date field again.
    expect(readTasksMetadata("Puffer #work/home 🗓 2026-01-06 #ärger").due).toBe("2026-01-06");
    expect(readTasksMetadata("Puffer #work ⌛ 2026-01-06").scheduled).toBe("2026-01-06");
    // The first sign is read as before.
    expect(readTasksMetadata("Puffer #work/home\t📅\t2026-01-06\t#ärger").due).toBe("2026-01-06");
    // A tag runs on over any blank but the ASCII space: a no-break or an em space swallows the sign as well.
    expect(readTasksMetadata("Puffer #work\u00a0🗓\u00a02026-01-06").due).toBeNull();
    // With an ASCII space before the date, the date field at the end is taken off before the tag.
    expect(readTasksMetadata("Puffer #work\u00a0🗓 2026-01-06").due).toBe("2026-01-06");
    expect(readTasksMetadata("Puffer #work\u2003📆\u20032026-01-06").due).toBeNull();
    // Blanks before the description (two spaces after the box) do not move where the fields are.
    expect(readTasksMetadata("  Report 📆 2026-01-08").due).toBe("2026-01-08");
    expect(setTasksDue("  Report 📆 2026-01-08", null)).toBe("  Report");
    // A date field taken off before it does not make the swallowed sign a field.
    expect(readTasksMetadata("Puffer ⌛ 2026-01-04 #work\t🗓\t2026-01-06")).toMatchObject({ due: null, scheduled: "2026-01-04" });
  });
  it("taking a due date away may bring a sign of ANOTHER field into the block: that goes through (review 3, S2)", () => {
    expect.hasAssertions();
    // The block link in the middle of the line: once 📅 is gone, `^x` ends the line and ⌛ is in the block.
    const line = "Warte ⌛ 2026-01-10 ^x 📅 2026-01-08";
    expect(readTasksMetadata(line).scheduled).toBeNull();
    const removed = setTasksField(line, "due", null);
    expect(removed).toBe("Warte ⌛ 2026-01-10 ^x");
    // Read as the Tasks plugin reads it then; no byte of the words was written over.
    expect(readTasksMetadata(removed)).toMatchObject({ due: null, scheduled: "2026-01-10" });
    const result = setChecklistTaskDue(`- [ ] ${line}\n`, 0, null);
    expect(result).toEqual({ content: "- [ ] Warte ⌛ 2026-01-10 ^x\n", changed: true });
  });
  it("a changed value keeps the sign it was written with; nothing else on the line moves", () => {
    expect.hasAssertions();
    expect(setTasksField("Report 📆 2026-09-15 #work", "due", "2026-09-18")).toBe("Report 📆 2026-09-18 #work");
    expect(setTasksDue("Report 🗓️ 2026-09-15 14:30 #work", "2026-09-18", "09:00")).toBe("Report 🗓️ 2026-09-18 09:00 #work");
    expect(setTasksDue("Report 🗓️ 2026-09-15 14:30", "2026-09-18")).toBe("Report 🗓️ 2026-09-18 14:30");
    expect(setTasksField("Report ⌛ 2026-09-12", "scheduled", "2026-09-13")).toBe("Report ⌛ 2026-09-13");
    expect(setTasksField("Report 📆 2026-09-15 14:30 #work", "due", null)).toBe("Report #work");
    // A field the line does not have is written with the first sign, as the Tasks plugin writes it.
    expect(setTasksField("Report ⌛ 2026-09-12", "due", "2026-09-18")).toBe("Report ⌛ 2026-09-12 📅 2026-09-18");
  });
  it("ticking a recurring task: the next one moves the date under its own sign, the done one keeps every byte but the box and ✅", () => {
    expect.hasAssertions();
    const raw = "- [ ] Water 🔁 every week 🗓️ 2026-09-14 ⌛ 2026-09-13\n";
    const [next, ticked] = setChecklistTaskDone(raw, 0, true, today).content.split("\n");
    expect(next).toMatch(/^- \[ \] Water 🔁 every week 🗓️ 2026-09-21 ⌛ 2026-09-20 🆔 pv-[0-9a-f]{32}$/);
    expect(ticked).toBe("- [x] Water 🔁 every week 🗓️ 2026-09-14 ⌛ 2026-09-13 🆔 test-origin ✅ 2026-09-14");
  });
});
