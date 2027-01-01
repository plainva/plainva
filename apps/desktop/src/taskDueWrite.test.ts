import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@plainva/ui/i18n";
import { buildVaultChain, scanTasks, setChecklistTaskDue, SyncQueue, updateVaultText, VaultFileNotFoundError } from "@plainva/core";
import { MemoryVaultAdapter } from "../../../packages/core/test/helpers/memoryVault";
import { realSqlite } from "../../../packages/core/test/helpers/realSqlite";
import {
  announceTaskDue, applyTaskDueChanges, buildPlanner, provenTaskOrdinal, taskProofMemo, formatPickedDay, overdueToDayChanges, plannerRowsFromDb, plannerRowsFromTasks, taskDueFailureText, taskDueKeptText, taskDueMovedText, taskLineChange, toast, withDueDay, withDueDayAndTime,
  type PlannerRow, type TaskDueChange, type TaskDueDeps, type TaskDueOutcome,
} from "@plainva/ui";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

/**
 * Moving a task's due day (plan Befunde 2026-10-06, W2/W3): a tap on a task's
 * date opens the date picker, "All to today" moves the Overdue section, and
 * every move can be undone. Both shells call this one function; what is pinned
 * here is what the desktop popover and the phone's sheet write.
 */

const DB_NOTE = "---\ntype: task\nstatus: Open\ndue: 2026-10-01T14:00\n---\n# Offer\n";
const DAY_NOTE = "---\ntype: task\ndue: 2026-09-28\n---\n# Report\n";
const LIST = "# Shopping\n\n- [ ] Milk 📅 2026-10-02 #home\n- [ ] Bread\n- [x] Eggs 📅 2026-09-30\n- [ ] Tea ⏫ 📅 2026-10-03 🔁 every week\n";

function vault(files: Record<string, string>) {
  const store = new Map(Object.entries(files));
  const writes: string[] = [];
  // What a shell hands in: its entry for a change of a note where it lies.
  const update = async (path: string, change: (text: string) => string | null) => {
    const before = store.get(path);
    // What the vault's adapters throw for a file that is not there.
    if (before === undefined) throw new VaultFileNotFoundError(path);
    const next = change(before);
    if (next !== null && next !== before) { writes.push(path); store.set(path, next); }
    return { before, text: store.get(path)! };
  };
  const deps: TaskDueDeps = { updateNoteText: update, writeDbNote: update, dueKey: "due" };
  return { deps, store, writes };
}

const line = (path: string, content: string, ordinal: number): TaskDueChange & { source: "note" } => {
  const task = scanTasks(content)[ordinal];
  return { source: "note", path, task: { ordinal, text: task.text }, day: "2026-10-06" };
};

describe("withDueDay", () => {
  it("changes the day and keeps the time of day as written", () => {
    expect(withDueDay("2026-10-01T14:00", "2026-10-06")).toBe("2026-10-06T14:00");
    expect(withDueDay("2026-10-01 09:30:00", "2026-10-06")).toBe("2026-10-06 09:30:00");
    expect(withDueDay("2026-10-01", "2026-10-06")).toBe("2026-10-06");
  });

  it("writes a plain day where there was no date to keep anything of", () => {
    expect(withDueDay(undefined, "2026-10-06")).toBe("2026-10-06");
    expect(withDueDay("soon", "2026-10-06")).toBe("2026-10-06");
  });
});

describe("applyTaskDueChanges", () => {
  it("moves a database entry in its date column and leaves the clock alone", async () => {
    const { deps, store } = vault({ "Tasks/Offer.md": DB_NOTE });
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Offer.md", day: "2026-10-06" }]);
    expect(outcome).toMatchObject({ moved: 1, skipped: 0 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE.replace("2026-10-01T14:00", "2026-10-06T14:00"));
    // Undo writes back the whole value as it stood — day and clock.
    expect(outcome.undo).toEqual([{ source: "database", path: "Tasks/Offer.md", day: "2026-10-01", exact: "2026-10-01T14:00" }]);
  });

  it("moves a checkbox by its 📅 field and nothing else on the line", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST });
    const outcome = await applyTaskDueChanges(deps, [line("Shopping.md", LIST, 3)]);
    expect(outcome.moved).toBe(1);
    expect(store.get("Shopping.md")).toBe(LIST.replace("📅 2026-10-03", "📅 2026-10-06"));
    expect(outcome.lines).toEqual([{ path: "Shopping.md", ordinal: 3, text: "Tea ⏫ 📅 2026-10-06 🔁 every week", day: "2026-10-06", time: null }]);
  });

  it("gives a task without a date one — and undo takes it away again, byte for byte", async () => {
    const bare = "---\ntype: task\nstatus: Open\n---\n# Idea\n";
    const { deps, store } = vault({ "Shopping.md": LIST, "Tasks/Idea.md": bare });
    const outcome = await applyTaskDueChanges(deps, [line("Shopping.md", LIST, 1), { source: "database", path: "Tasks/Idea.md", day: "2026-10-06" }]);
    expect(outcome.moved).toBe(2);
    expect(store.get("Shopping.md")).toContain("- [ ] Bread 📅 2026-10-06\n");
    expect(store.get("Tasks/Idea.md")).toContain("due: 2026-10-06");
    // There was no day to go back to: undo is "no date".
    expect(outcome.undo.map((change) => change.day)).toEqual([null, null]);
    const back = await applyTaskDueChanges(deps, outcome.undo);
    expect(back).toMatchObject({ moved: 2, skipped: 0 });
    expect(store.get("Shopping.md")).toBe(LIST);
    expect(store.get("Tasks/Idea.md")).toBe(bare);
  });

  it("offers no undo where the column held something that was not a date", async () => {
    const odd = "---\ndue: soon\n---\n# Odd\n";
    const { deps, store } = vault({ "Tasks/Odd.md": odd });
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Odd.md", day: "2026-10-06" }]);
    expect(outcome).toMatchObject({ moved: 1, undo: [] });
    expect(store.get("Tasks/Odd.md")).toContain("due: 2026-10-06");
  });

  it("writes a note once however many of its tasks move", async () => {
    const { deps, store, writes } = vault({ "Shopping.md": LIST });
    const outcome = await applyTaskDueChanges(deps, [line("Shopping.md", LIST, 0), line("Shopping.md", LIST, 3)]);
    expect(outcome.moved).toBe(2);
    expect(writes).toEqual(["Shopping.md"]);
    expect(outcome.notePaths).toEqual(["Shopping.md"]);
    expect(scanTasks(store.get("Shopping.md")!).map((task) => task.due)).toEqual(["2026-10-06", null, "2026-09-30", "2026-10-06"]);
  });

  it("undo puts every task back on the day it had", async () => {
    const { deps, store } = vault({ "Tasks/Offer.md": DB_NOTE, "Tasks/Report.md": DAY_NOTE, "Shopping.md": LIST });
    const outcome = await applyTaskDueChanges(deps, [
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-06" },
      { source: "database", path: "Tasks/Report.md", day: "2026-10-06" },
      line("Shopping.md", LIST, 0),
      line("Shopping.md", LIST, 3),
    ]);
    expect(outcome.moved).toBe(4);
    const back = await applyTaskDueChanges(deps, outcome.undo);
    expect(back).toMatchObject({ moved: 4, skipped: 0 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE);
    expect(store.get("Tasks/Report.md")).toBe(DAY_NOTE);
    expect(store.get("Shopping.md")).toBe(LIST);
  });

  it("leaves a task alone that changed since it was listed, and says so", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST.replace("Milk", "Oat milk") });
    const outcome = await applyTaskDueChanges(deps, [line("Shopping.md", LIST, 0), line("Shopping.md", LIST, 3)]);
    expect(outcome).toMatchObject({ moved: 1, skipped: 1 });
    expect(store.get("Shopping.md")).toContain("Oat milk 📅 2026-10-02");
  });

  it("counts an unreadable note and a database without a date column as skipped, and goes on", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST, "Tasks/Offer.md": DB_NOTE });
    const outcome = await applyTaskDueChanges({ ...deps, dueKey: null }, [
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-06" },
      { source: "note", path: "Gone.md", task: { ordinal: 0, text: "x" }, day: "2026-10-06" },
      line("Shopping.md", LIST, 0),
    ]);
    expect(outcome).toMatchObject({ moved: 1, skipped: 2 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE);
  });

  it.each([
    ["a YAML list", "---\n- a\n- list\n---\n# Offer\n", /cannot be read as properties/],
    ["YAML that cannot be parsed", "---\ndue: [unclosed\n---\nSecret line of the note\n", /cannot be read as properties/],
  ])("a database entry whose note refuses the date is failed, not skipped — and the reason is said: %s", async (_label, note, reason) => {
    // "Not moved because they changed in the meantime" is the sentence for
    // skipped tasks. A note that could not be written was counted among them
    // (finding 2026-10-12).
    const { deps, store, writes } = vault({ "Tasks/Offer.md": note });
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Offer.md", day: "2026-10-06" }]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 0, undo: [] });
    expect(outcome.failed.map((f) => f.path)).toEqual(["Tasks/Offer.md"]);
    expect(writes).toEqual([]);
    expect(store.get("Tasks/Offer.md")).toBe(note);
    const said = taskDueFailureText(outcome)!;
    expect(said).toMatch(/^Property could not be saved: /);
    expect(said).toMatch(reason);
    expect(said).not.toContain("unclosed");
    expect(said).not.toContain("Secret");
  });

  it("a section moved at once says one count for the notes it could not write", async () => {
    const refused = "---\n- a\n- list\n---\n# Offer\n";
    const { deps, store } = vault({ "Tasks/Offer.md": refused, "Tasks/Report.md": DAY_NOTE, "Shopping.md": LIST });
    // The checkbox note is read, and the vault refuses its write.
    const failing: TaskDueDeps = {
      ...deps,
      updateNoteText: async (path, change) => {
        change(store.get(path)!);
        throw new Error("Operation not permitted (os error 1)");
      },
    };
    const outcome = await applyTaskDueChanges(failing, [
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-06" },
      { source: "database", path: "Tasks/Report.md", day: "2026-10-06" },
      // Gone since it was listed: skipped, as it was — not failed.
      { source: "database", path: "Tasks/Gone.md", day: "2026-10-06" },
      line("Shopping.md", LIST, 0),
      line("Shopping.md", LIST, 3),
    ]);
    expect(outcome).toMatchObject({ moved: 1, skipped: 1 });
    // One entry per note, with how many of its tasks were to move.
    expect(outcome.failed).toEqual([
      { path: "Tasks/Offer.md", message: "Frontmatter is not a YAML map", tasks: 1 },
      { path: "Shopping.md", message: "Operation not permitted (os error 1)", tasks: 2 },
    ]);
    expect(outcome.lines).toEqual([]);
    expect(store.get("Shopping.md")).toBe(LIST);
    // Tasks on both sides: one moved, three did not.
    expect(taskDueFailureText(outcome)).toBe("1 changed, 3 failed.");
  });

  it("a note that is there and cannot be read is failed with its reason, not \"changed in the meantime\"", async () => {
    // Another program holds the file: nothing was read, and nothing about the
    // note changed. Only a note that is gone is skipped.
    const held = "The process cannot access the file because it is being used by another process. (os error 32)";
    const { deps } = vault({ "Tasks/Report.md": DAY_NOTE, "Shopping.md": LIST });
    const holding: TaskDueDeps = {
      ...deps,
      writeDbNote: async () => { throw new Error(held); },
      updateNoteText: async () => { throw new Error(held); },
    };
    const outcome = await applyTaskDueChanges(holding, [
      { source: "database", path: "Tasks/Report.md", day: "2026-10-06" },
      line("Shopping.md", LIST, 0),
    ]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 0 });
    expect(outcome.failed).toEqual([
      { path: "Tasks/Report.md", message: held, tasks: 1 },
      { path: "Shopping.md", message: held, tasks: 1 },
    ]);
  });

  it("says nothing of failures where there are none", async () => {
    const { deps } = vault({ "Tasks/Report.md": DAY_NOTE });
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Report.md", day: "2026-10-06" }]);
    expect(outcome.failed).toEqual([]);
    expect(taskDueFailureText(outcome)).toBeNull();
  });

  it("writes nothing for a day that is not one, and nothing when the day is already there", async () => {
    const { deps, writes } = vault({ "Tasks/Report.md": DAY_NOTE });
    const outcome = await applyTaskDueChanges(deps, [
      { source: "database", path: "Tasks/Report.md", day: "tomorrow" },
      { source: "database", path: "Tasks/Report.md", day: "2026-09-28" },
    ]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 1, undo: [] });
    expect(writes).toEqual([]);
  });
});

describe("all overdue to today", () => {
  const tasks = scanTasks(LIST).map((task) => ({ ...task, path: "Shopping.md", title: "Shopping", excluded: false }));
  const rows: PlannerRow[] = [
    ...plannerRowsFromDb([
      { path: "Tasks/Offer.md", title: "Offer", status: "Open", done: false, due: "2026-10-01", dueMinutes: 840 },
      { path: "Tasks/Done.md", title: "Done", status: "Done", done: true, due: "2026-09-20" },
      { path: "Tasks/Later.md", title: "Later", status: "Open", done: false, due: "2026-10-09" },
    ], () => undefined),
    ...plannerRowsFromTasks(tasks as never),
  ];

  it("takes exactly the open rows the planner lists as overdue", () => {
    const overdue = buildPlanner(rows, "2026-10-06").sections("today").find((section) => section.kind === "overdue")!.rows;
    const changes = overdueToDayChanges(overdue, "2026-10-06", (row) => tasks.find((task) => task.ordinal === row.ordinal));
    expect(changes.map((change) => [change.source, change.path, change.source === "note" ? change.task.ordinal : null, change.day])).toEqual([
      ["database", "Tasks/Offer.md", null, "2026-10-06"],
      ["note", "Shopping.md", 0, "2026-10-06"],
      ["note", "Shopping.md", 3, "2026-10-06"],
    ]);
  });

  it("drops a checkbox row whose line is not known any more instead of guessing", () => {
    const overdue = buildPlanner(rows, "2026-10-06").sections("today").find((section) => section.kind === "overdue")!.rows;
    expect(overdueToDayChanges(overdue, "2026-10-06", () => undefined).map((change) => change.source)).toEqual(["database"]);
  });
});

/**
 * "Change due date" with a time (wishes 2026-10-24, E2). A database entry
 * holds its time in the due value and gets it written in the value's own
 * spelling; a checkbox's `📅` holds a day only, so a time never reaches it.
 */
describe("withDueDayAndTime", () => {
  it("without a word about the time, behaves like a plain move", () => {
    expect(withDueDayAndTime("2026-10-01T14:00", "2026-10-06", undefined)).toBe("2026-10-06T14:00");
    expect(withDueDayAndTime("2026-10-01", "2026-10-06", undefined)).toBe("2026-10-06");
  });

  it("writes a time as YYYY-MM-DDTHH:MM where there was none", () => {
    expect(withDueDayAndTime("2026-10-01", "2026-10-26", "10:00")).toBe("2026-10-26T10:00");
    expect(withDueDayAndTime(undefined, "2026-10-26", "10:00")).toBe("2026-10-26T10:00");
    expect(withDueDayAndTime("soon", "2026-10-26", "10:00")).toBe("2026-10-26T10:00");
  });

  it("changes a written time in its own spelling: the separator, seconds and a zone stay", () => {
    expect(withDueDayAndTime("2026-10-01T14:00", "2026-10-26", "10:00")).toBe("2026-10-26T10:00");
    expect(withDueDayAndTime("2026-10-01 14:00", "2026-10-26", "09:30")).toBe("2026-10-26 09:30");
    expect(withDueDayAndTime("2026-10-01T14:00:00+02:00", "2026-10-26", "10:00")).toBe("2026-10-26T10:00:00+02:00");
  });

  it("all day drops a time — and keeps what the reader already takes as all-day", () => {
    expect(withDueDayAndTime("2026-10-01T14:00", "2026-10-26", null)).toBe("2026-10-26");
    expect(withDueDayAndTime("2026-10-01 14:00:00Z", "2026-10-26", null)).toBe("2026-10-26");
    // A bare day, and a tool's stamp of midnight, are all-day already: nothing is reformatted.
    expect(withDueDayAndTime("2026-10-01", "2026-10-26", null)).toBe("2026-10-26");
    expect(withDueDayAndTime("2026-10-01T00:00", "2026-10-26", null)).toBe("2026-10-26T00:00");
  });
});

describe("applyTaskDueChanges with a time of day", () => {
  it("writes day and time into a database entry, and undo brings back the value as it stood", async () => {
    const { deps, store } = vault({ "Tasks/Offer.md": DB_NOTE, "Tasks/Report.md": DAY_NOTE });
    const outcome = await applyTaskDueChanges(deps, [
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-26", time: "10:00" },
      { source: "database", path: "Tasks/Report.md", day: "2026-10-26", time: "10:00" },
    ]);
    expect(outcome).toMatchObject({ moved: 2, skipped: 0 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE.replace("due: 2026-10-01T14:00", "due: 2026-10-26T10:00"));
    expect(store.get("Tasks/Report.md")).toBe(DAY_NOTE.replace("due: 2026-09-28", "due: 2026-10-26T10:00"));
    const back = await applyTaskDueChanges(deps, outcome.undo);
    expect(back).toMatchObject({ moved: 2, skipped: 0 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE);
    expect(store.get("Tasks/Report.md")).toBe(DAY_NOTE);
  });

  it("makes a timed entry all-day on request, and leaves an unchanged pick unwritten", async () => {
    const { deps, store, writes } = vault({ "Tasks/Offer.md": DB_NOTE });
    const same = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Offer.md", day: "2026-10-01", time: "14:00" }]);
    expect(same).toMatchObject({ moved: 0, skipped: 0, undo: [] });
    expect(writes).toEqual([]);
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Offer.md", day: "2026-10-01", time: null }]);
    expect(outcome.moved).toBe(1);
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE.replace("due: 2026-10-01T14:00", "due: 2026-10-01"));
  });

  it("taking the date away from a timed entry and undoing it brings back the time too", async () => {
    // Undo used to carry the day only, and the 14:00 was gone for good.
    const { deps, store } = vault({ "Tasks/Offer.md": DB_NOTE });
    const outcome = await applyTaskDueChanges(deps, [{ source: "database", path: "Tasks/Offer.md", day: null }]);
    expect(store.get("Tasks/Offer.md")).not.toContain("due:");
    await applyTaskDueChanges(deps, outcome.undo);
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE);
  });

  it("skips a time that is not a time of day, and an undo value that does not match its day", async () => {
    const { deps, store } = vault({ "Tasks/Offer.md": DB_NOTE });
    const outcome = await applyTaskDueChanges(deps, [
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-26", time: "25:00" },
      { source: "database", path: "Tasks/Offer.md", day: "2026-10-26", exact: "2026-10-27T10:00" },
    ]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 2 });
    expect(store.get("Tasks/Offer.md")).toBe(DB_NOTE);
  });

  it("writes a time after a checkbox's 📅 date, nothing else on the line, and undo takes it back (plan Rückmeldungen 2026-11-05, E3)", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST });
    const outcome = await applyTaskDueChanges(deps, [{ ...line("Shopping.md", LIST, 3), day: "2026-10-26", time: "10:00" }]);
    expect(outcome.moved).toBe(1);
    expect(store.get("Shopping.md")).toBe(LIST.replace("Tea ⏫ 📅 2026-10-03 🔁 every week", "Tea ⏫ 📅 2026-10-26 10:00 🔁 every week"));
    expect(outcome.lines[0]).toMatchObject({ day: "2026-10-26", time: "10:00", text: "Tea ⏫ 📅 2026-10-26 10:00 🔁 every week" });
    await applyTaskDueChanges(deps, outcome.undo);
    expect(store.get("Shopping.md")).toBe(LIST);
  });

  it("changes a checkbox's time, keeps it on a plain move, and takes it away with no time", async () => {
    const timed = LIST.replace("Milk 📅 2026-10-02", "Milk 📅 2026-10-02 09:00");
    const { deps, store } = vault({ "Shopping.md": timed });
    const first = line("Shopping.md", timed, 0);
    await applyTaskDueChanges(deps, [{ ...first, day: "2026-10-02", time: "17:30" }]);
    expect(store.get("Shopping.md")).toBe(LIST.replace("Milk 📅 2026-10-02", "Milk 📅 2026-10-02 17:30"));
    // "All to today" and the like name no time: the time stays.
    const moved = await applyTaskDueChanges(deps, [{ ...line("Shopping.md", store.get("Shopping.md")!, 0), day: "2026-10-06" }]);
    expect(store.get("Shopping.md")).toBe(LIST.replace("Milk 📅 2026-10-02", "Milk 📅 2026-10-06 17:30"));
    expect(moved.undo).toEqual([expect.not.objectContaining({ time: expect.anything() })]);
    const cleared = await applyTaskDueChanges(deps, [{ ...line("Shopping.md", store.get("Shopping.md")!, 0), day: "2026-10-06", time: null }]);
    expect(store.get("Shopping.md")).toBe(LIST.replace("Milk 📅 2026-10-02", "Milk 📅 2026-10-06"));
    await applyTaskDueChanges(deps, cleared.undo);
    expect(store.get("Shopping.md")).toBe(LIST.replace("Milk 📅 2026-10-02", "Milk 📅 2026-10-06 17:30"));
  });

  it("gives a checkbox without a date its date and time, and taking the date takes the time — undo brings both back", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST });
    await applyTaskDueChanges(deps, [{ ...line("Shopping.md", LIST, 1), day: "2026-10-26", time: "08:15" }]);
    expect(store.get("Shopping.md")).toBe(LIST.replace("- [ ] Bread\n", "- [ ] Bread 📅 2026-10-26 08:15\n"));
    const dated = store.get("Shopping.md")!;
    const gone = await applyTaskDueChanges(deps, [{ ...line("Shopping.md", dated, 1), day: null }]);
    expect(store.get("Shopping.md")).toBe(LIST);
    await applyTaskDueChanges(deps, gone.undo);
    expect(store.get("Shopping.md")).toBe(dated);
  });

  it("skips a checkbox time that is not a time of day", async () => {
    const { deps, store } = vault({ "Shopping.md": LIST });
    const outcome = await applyTaskDueChanges(deps, [{ ...line("Shopping.md", LIST, 0), day: "2026-10-26", time: "25:00" }]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("Shopping.md")).toBe(LIST);
  });

  it("names the day and the time in the notice, or that the date is gone", async () => {
    await i18n.changeLanguage("en");
    expect(taskDueMovedText({ day: "2026-10-26", time: null })).toMatch(/^New due date: Mon, 10\/26(\/2026)?$/);
    expect(taskDueMovedText({ day: "2026-10-26", time: "10:00" })).toMatch(/^New due date: Mon, 10\/26(\/2026)?, 10:00$/);
    expect(taskDueMovedText({ day: null, time: null })).toBe("Due date removed");
    await i18n.changeLanguage("de");
    expect(taskDueMovedText({ day: "2026-10-26", time: "10:00" })).toMatch(/^Neue Fälligkeit: Mo\., 26\.10\.(2026)?, 10:00$/);
  });
});

describe("the day a confirmation names", () => {
  it("carries the weekday, and the year only when it is another one", () => {
    const today = new Date(2026, 9, 6);
    expect(formatPickedDay("2026-10-09", "en", today)).toBe("Fri, 10/09");
    expect(formatPickedDay("2026-10-09", "de", today)).toBe("Fr., 09.10.");
    expect(formatPickedDay("2027-01-04", "en", today)).toBe("Mon, 01/04/2027");
    expect(formatPickedDay("soon", "en", today)).toBe("soon");
  });
});

describe("remove a due date, then Undo or a new day: no date of the words is lost (review 2, H3)", () => {
  const listed = (content: string): TaskDueChange & { source: "note" } => ({ source: "note", path: "N.md", task: { ordinal: 0, text: scanTasks(content)[0].text }, day: null });
  for (const line of ["📅 2026-01-08 Report, the field first", "Frist 🗓 2026-01-10 beachten 📅 2026-01-08", "Treffen 📆 2026-02-28 vorbereiten 📅 2026-02-20 14:30", "⌛ 2026-01-04 Puffer ⏳ 2026-01-02 📅 2026-01-08", "Report 📆 2026-01-08", "Report 🗓️ 2026-01-08 14:30 #work", "Frist 🗓 2026-01-10 beachten"]) {
    it(`Undo writes the line back byte for byte: ${line}`, async () => {
      expect.hasAssertions();
      const start = `- [ ] ${line}\n`;
      const { deps, store } = vault({ "N.md": start });
      const removed = await applyTaskDueChanges(deps, [listed(start)]);
      if (scanTasks(start)[0].due === null) {
        expect(removed).toMatchObject({ moved: 0, kept: 0 });
        return;
      }
      expect(removed).toMatchObject({ moved: 1, kept: 0 });
      expect(scanTasks(store.get("N.md")!)[0].due).toBeNull();
      const undone = await applyTaskDueChanges(deps, removed.undo);
      expect(undone.moved).toBe(1);
      expect(store.get("N.md")).toBe(start);
      // And a new day instead of Undo: written as a field, every date of the words stays.
      store.set("N.md", start);
      await applyTaskDueChanges(deps, [listed(start)]);
      await applyTaskDueChanges(deps, [{ ...listed(store.get("N.md")!), day: "2026-03-01" }]);
      const after = store.get("N.md")!;
      expect(scanTasks(after)[0].due).toBe("2026-03-01");
      const dates = (text: string) => text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
      for (const date of dates(line).filter((date) => date !== scanTasks(start)[0].due)) expect(dates(after), date).toContain(date);
    });
  }
  it("Undo of a task changed since, found by its 🆔, moves it to the day it had", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08 🆔 r1\n";
    const { deps, store } = vault({ "N.md": start });
    const task = scanTasks(start)[0];
    const removed = await applyTaskDueChanges(deps, [{ source: "note", path: "N.md", task: { ordinal: 0, text: task.text, taskId: "r1" }, day: null }]);
    store.set("N.md", "- [ ] Report today 🆔 r1\n");
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 1, skipped: 0 });
    expect(store.get("N.md")).toBe("- [ ] Report today 🆔 r1 📅 2026-01-08\n");
  });
  it("a due date that would make a second one the due date stays, and is said as such", async () => {
    expect.hasAssertions();
    const start = "- [ ] Two 📅 2026-01-05 📆 2026-01-06\n";
    const { deps, store, writes } = vault({ "N.md": start });
    const outcome = await applyTaskDueChanges(deps, [listed(start)]);
    expect(outcome).toMatchObject({ moved: 0, skipped: 0, kept: 1, undo: [] });
    expect(writes).toEqual([]);
    expect(store.get("N.md")).toBe(start);
    expect(taskDueKeptText(outcome)).toBe("Due date not removed: the task ends with a second due date. Change it in the note.");
    expect(taskDueKeptText({ ...outcome, kept: 0 })).toBeNull();
  });
  it("two kept due dates are counted in the words (review 3, F4)", () => {
    expect.hasAssertions();
    expect(taskDueKeptText({ kept: 2 })).toBe("2 due dates not removed: each of these tasks ends with a second due date. Change it in the note.");
  });
});

describe("Undo writes only into the line it came from (review 3, F7)", () => {
  const at = (content: string, ordinal: number, day: string | null = null): TaskDueChange & { source: "note" } => ({ source: "note", path: "N.md", task: { ordinal, text: scanTasks(content)[ordinal].text }, day });
  it("the line was deleted and its twin moved up: Undo leaves the twin alone", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n- [ ] Report\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0)]);
    expect(store.get("N.md")).toBe("- [ ] Report\n- [ ] Report\n");
    store.set("N.md", "- [ ] Report\n");
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe("- [ ] Report\n");
  });
  it("two equal lines swapped since: Undo writes into neither", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n- [ ] Report 📅 2026-02-01\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0)]);
    store.set("N.md", "- [ ] Report 📅 2026-02-01\n- [ ] Report\n");
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe("- [ ] Report 📅 2026-02-01\n- [ ] Report\n");
  });
  it("the line wandered: without a 🆔 Undo leaves the note alone, with one it follows", async () => {
    expect.hasAssertions();
    for (const [id, expected] of [["", "- [ ] Other\n- [ ] Report\n"], [" 🆔 w1", "- [ ] Other\n- [ ] Report 📅 2026-01-08 🆔 w1\n"]] as const) {
      const start = `- [ ] Report 📅 2026-01-08${id}\n- [ ] Other\n`;
      const { deps, store } = vault({ "N.md": start });
      const task = scanTasks(start)[0];
      const removed = await applyTaskDueChanges(deps, [{ source: "note", path: "N.md", task: { ordinal: 0, text: task.text, ...(task.taskId ? { taskId: task.taskId } : {}) }, day: null }]);
      const [first, second] = store.get("N.md")!.split("\n");
      store.set("N.md", `${second}\n${first}\n`);
      await applyTaskDueChanges(deps, removed.undo);
      expect(store.get("N.md"), id || "no id").toBe(expected);
    }
  });
  it("Undo of the first move after a second move of the same task: the second stays", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n";
    const { deps, store } = vault({ "N.md": start });
    const first = await applyTaskDueChanges(deps, [at(start, 0)]);
    const now = store.get("N.md")!;
    await applyTaskDueChanges(deps, [at(now, 0, "2026-03-01")]);
    expect(store.get("N.md")).toBe("- [ ] Report 📅 2026-03-01\n");
    const back = await applyTaskDueChanges(deps, first.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe("- [ ] Report 📅 2026-03-01\n");
  });
  it("an unchanged note: Undo and Undo of Undo give the lines back, also two at once", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n- [ ] Report 📆 2026-01-09\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0), at(start, 1)]);
    expect(removed.moved).toBe(2);
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back.moved).toBe(2);
    expect(store.get("N.md")).toBe(start);
    await applyTaskDueChanges(deps, back.undo);
    expect(store.get("N.md")).toBe("- [ ] Report\n- [ ] Report\n");
  });
});

describe("Undo in a note changed elsewhere: only where the line is proven (follow-up review 1, F-A and F-E)", () => {
  const at = (content: string, ordinal: number, day: string | null = null, taskId?: string): TaskDueChange & { source: "note" } => ({ source: "note", path: "N.md", task: { ordinal, text: scanTasks(content)[ordinal].text, ...(taskId ? { taskId } : {}) }, day });
  it("another line typed in, added above or below: Undo finds its line among the lines that stayed", async () => {
    expect.hasAssertions();
    const start = "- [ ] Bins\n- [ ] Report 📅 2026-01-08\n- [ ] Call Anna\n";
    for (const [name, change] of [
      ["typed below", (text: string) => text.replace("Call Anna", "Call Anna x")],
      ["typed above", (text: string) => text.replace("Bins", "Bins x")],
      ["added above", (text: string) => `# Day\n${text}`],
      ["added below", (text: string) => `${text}- 10:00 Entry\n`],
    ] as const) {
      const { deps, store } = vault({ "N.md": start });
      const removed = await applyTaskDueChanges(deps, [at(start, 1)]);
      const changed = change(store.get("N.md")!);
      store.set("N.md", changed);
      const back = await applyTaskDueChanges(deps, removed.undo);
      expect(back, name).toMatchObject({ moved: 1, skipped: 0 });
      expect(store.get("N.md"), name).toBe(changed.replace("- [ ] Report\n", "- [ ] Report 📅 2026-01-08\n"));
    }
  });
  it("its line deleted and a task of the same words with another lead in its place: Undo leaves it alone", async () => {
    expect.hasAssertions();
    // A run of equal characters ends inside the new line, behind its indent or its quote: the two
    // forms the review's measurement found for the rule R4.
    for (const [start, ordinal, since] of [
      ["- [ ] Bins\n- [ ] Report 📅 2026-01-08\n- [ ] Report 🆔 c3\n", 1, "- [ ] Bins\n  - [ ] Report\n- [ ] Report 🆔 c3\n"],
      ["> - [ ] Bins 📅 2026-01-08\n- [ ] Bins 📅 2026-01-09\n- [ ] End\n", 1, "> - [ ] Bins\n- [ ] End\n"],
    ] as const) {
      const { deps, store } = vault({ "N.md": start });
      const removed = await applyTaskDueChanges(deps, [at(start, ordinal)]);
      expect(removed.moved).toBe(1);
      store.set("N.md", since);
      const back = await applyTaskDueChanges(deps, removed.undo);
      expect(back, since).toMatchObject({ moved: 0, skipped: 1 });
      expect(store.get("N.md"), since).toBe(since);
    }
  });
  it("its words on a second task now or then: Undo leaves the note alone", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n- [ ] Other\n";
    for (const since of ["- [ ] Report\n- [ ] Other x\n- [ ] Report\n", "> - [ ] Report\n- [ ] Report\n- [ ] Other x\n"]) {
      const { deps, store } = vault({ "N.md": start });
      const removed = await applyTaskDueChanges(deps, [at(start, 0)]);
      store.set("N.md", since);
      const back = await applyTaskDueChanges(deps, removed.undo);
      expect(back, since).toMatchObject({ moved: 0, skipped: 1 });
      expect(store.get("N.md"), since).toBe(since);
    }
  });
  it("its words on a second task when the write left the note, that one deleted since: Undo still leaves the note alone", async () => {
    expect.hasAssertions();
    // The words are unique now, and the line stands among the leading lines that stayed; but the
    // note the write left held them twice, so which of the two was deleted is not proven.
    const start = "- [ ] Report 📅 2026-01-08\n- [ ] Other\n- [ ] Report\n";
    const since = "- [ ] Report\n- [ ] Other\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0)]);
    expect(removed.moved).toBe(1);
    store.set("N.md", since);
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe(since);
  });
  it("a task with a 🆔 moved again since: Undo of the first move keeps the newer date, and says skipped", async () => {
    expect.hasAssertions();
    for (const [start, firstDay] of [["- [ ] Report 📅 2026-01-08 🆔 r1\n", null], ["- [ ] Report 🆔 r1\n", "2026-02-01"]] as const) {
      const { deps, store } = vault({ "N.md": start });
      const first = await applyTaskDueChanges(deps, [at(start, 0, firstDay, "r1")]);
      await applyTaskDueChanges(deps, [at(store.get("N.md")!, 0, "2026-03-01", "r1")]);
      const second = store.get("N.md")!;
      expect(second, start).toContain("📅 2026-03-01");
      const back = await applyTaskDueChanges(deps, first.undo);
      expect(back, start).toMatchObject({ moved: 0, skipped: 1, kept: 0 });
      expect(store.get("N.md"), start).toBe(second);
    }
  });
  it("a task with a 🆔 moved again to the same day at another time: Undo of the first move keeps the newer time", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08 🆔 r1\n";
    const { deps, store } = vault({ "N.md": start });
    const first = await applyTaskDueChanges(deps, [{ ...at(start, 0, "2026-03-01", "r1"), time: "10:00" }]);
    await applyTaskDueChanges(deps, [{ ...at(store.get("N.md")!, 0, "2026-03-01", "r1"), time: "11:00" }]);
    const second = store.get("N.md")!;
    expect(second).toContain("11:00");
    const back = await applyTaskDueChanges(deps, first.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1, kept: 0 });
    expect(store.get("N.md")).toBe(second);
  });
  it("a second task of the same words moved to the same day, its own line deleted: Undo does not give that one the old date (review 1, Q3c)", async () => {
    expect.hasAssertions();
    // The note left is byte for byte the one where only the lines above were deleted; but the line
    // that stands there now is the second task, a place further up, so nothing is proven.
    const start = "- [ ] Bins\n- [ ] Report 📅 2026-01-09\n- [ ] Report 📅 2026-01-08\n";
    const { deps, store } = vault({ "N.md": start });
    const first = await applyTaskDueChanges(deps, [at(start, 2, "2026-03-01")]);
    expect(first.moved).toBe(1);
    await applyTaskDueChanges(deps, [at(store.get("N.md")!, 1, "2026-03-01")]);
    expect(store.get("N.md")).toBe("- [ ] Bins\n- [ ] Report 📅 2026-03-01\n- [ ] Report 📅 2026-03-01\n");
    store.set("N.md", "- [ ] Report 📅 2026-03-01\n");
    const back = await applyTaskDueChanges(deps, first.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe("- [ ] Report 📅 2026-03-01\n");
  });
  it("its line duplicated and words typed into the upper one: Undo leaves the note alone, which of the two is its own is not proven", async () => {
    expect.hasAssertions();
    const start = "- [ ] Report 📅 2026-01-08\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0, "2026-03-01")]);
    const since = "- [ ] Report 📅 2026-03-01 more\n- [ ] Report 📅 2026-03-01\n";
    store.set("N.md", since);
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe(since);
  });
  it("its line now inside an open code block, a quoted task of the same words above: Undo leaves the quoted line alone (review 1, Q6)", async () => {
    expect.hasAssertions();
    // The trailing lines map its line where it stands; the one task with its words is the quoted
    // line, at the same count, but on another line.
    const start = "y\n- [ ] Report 📅 2026-01-08\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 0, "2026-03-01")]);
    const since = "> - [ ] Report 📅 2026-03-01\n```\n- [ ] Report 📅 2026-03-01\n";
    expect(scanTasks(since).map((task) => task.line)).toEqual([0]);
    store.set("N.md", since);
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe(since);
  });
  it("two texts the write left, one that proves the line and one that proves nothing: the one that proves it is enough", async () => {
    expect.hasAssertions();
    const start = "- [ ] Bins\n- [ ] Report 📅 2026-01-08\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 1)]);
    const left = store.get("N.md")!;
    const since = `${left}- [ ] Call Anna\n`;
    store.set("N.md", since);
    // A second text, as a conflict copy leaves one: its words at its count, but between lines that
    // differ from the note now on both sides, so it proves nothing, and it is asked first.
    const undo = removed.undo.map((back) => (back.source === "note" ? { ...back, noteAfter: ["- [ ] Zed\n- [ ] Report\n- [ ] Q\n", ...back.noteAfter!] } : back));
    const back = await applyTaskDueChanges(deps, undo);
    expect(back).toMatchObject({ moved: 1, skipped: 0 });
    expect(store.get("N.md")).toBe(`${start}- [ ] Call Anna\n`);
  });
});

describe("Undo through the vault's chain: the note as the chain left it (follow-up review 1, F-B and F-C)", () => {
  async function chained(text: string) {
    const storage = new MemoryVaultAdapter(1_000);
    const db = await realSqlite();
    const chain = buildVaultChain({ storage, deviceId: "device-a", index: { db, queue: new SyncQueue(db) }, kind: "external-folder" });
    await chain.files.writeTextFile("N.md", text);
    const deps: TaskDueDeps = { updateNoteText: (path, change) => updateVaultText(chain.files, path, change), writeDbNote: (path, change) => updateVaultText(chain.files, path, change), dueKey: "due" };
    return { storage, files: chain.files, deps };
  }
  const first = (content: string, day: string | null): TaskDueChange => ({ source: "note", path: "N.md", task: { ordinal: 0, text: scanTasks(content)[0].text }, day });

  it("a note with carriage returns of their own: the first write turns its line ends, and Undo still takes the line back", async () => {
    const start = "- [ ] Report 📅 2026-01-08\r- [ ] Other\r";
    const { storage, deps } = await chained(start);
    const moved = await applyTaskDueChanges(deps, [first(start, null)]);
    expect(moved.moved).toBe(1);
    const left = await storage.readTextFile("N.md");
    expect(left).not.toContain("\r- [ ]");
    const back = await applyTaskDueChanges(deps, moved.undo);
    expect(back).toMatchObject({ moved: 1, skipped: 0 });
    expect(await storage.readTextFile("N.md")).toBe(left.replace("- [ ] Report", "- [ ] Report 📅 2026-01-08"));
  });

  it("a note with an open conflict: Undo takes the line back in the file and in the user's own version", async () => {
    const synced = "- [ ] Report 📅 2026-01-08\n- [ ] Other\n";
    const theirs = "- [ ] Report 📅 2026-01-08\n- [ ] Other\n- [ ] Theirs\n";
    const mine = "- [ ] Report 📅 2026-01-08\n- [ ] Other typed here\n";
    const { storage, files, deps } = await chained(synced);
    await storage.writeTextFile("N.md", theirs);
    await files.writeEditorText("N.md", mine, synced);
    const copy = (await files.getConflictSession("N.md"))!.workingCopyPath;
    const moved = await applyTaskDueChanges(deps, [first(theirs, null)]);
    expect(await storage.readTextFile("N.md")).toBe(theirs.replace(" 📅 2026-01-08", ""));
    expect(await storage.readTextFile(copy)).toBe(mine.replace(" 📅 2026-01-08", ""));
    const back = await applyTaskDueChanges(deps, moved.undo);
    expect(back).toMatchObject({ moved: 1, skipped: 0 });
    expect(await storage.readTextFile("N.md")).toBe(theirs);
    expect(await storage.readTextFile(copy)).toBe(mine);
  });
});

describe("what a move of due dates says: one function for every view of both shells (review 3, F10)", () => {
  it("a query block's line change says a kept due date, and only then (follow-up review 1, F-F)", () => {
    const text = "- [ ] Two 📅 2026-01-08 📆 2026-01-09\n";
    const line = { ordinal: 0, text: scanTasks(text)[0].text };
    const keep = taskLineChange(line, (note, ordinal) => setChecklistTaskDue(note, ordinal, null));
    expect(keep.keptText()).toBeNull();
    expect(keep.apply(text)).toBeNull();
    expect(keep.keptText()).toBe(i18n.t("tasks.dueKeptSecondDate", { count: 1 }));
    const move = taskLineChange(line, (note, ordinal) => setChecklistTaskDue(note, ordinal, "2026-02-01"));
    expect(move.apply(text)).toBe("- [ ] Two 📅 2026-02-01 📆 2026-01-09\n");
    expect(move.keptText()).toBeNull();
    // A line that is not there any more is changed since, not kept.
    const gone = taskLineChange(line, (note, ordinal) => setChecklistTaskDue(note, ordinal, null));
    expect(gone.apply("- [ ] Other\n")).toBeNull();
    expect(gone.keptText()).toBeNull();
  });

  const words = { moved: "moved", skipped: (count: number) => `skipped ${count}`, undo: "Undo" };
  const outcome = (over: Partial<TaskDueOutcome>): TaskDueOutcome => ({ moved: 0, skipped: 0, kept: 0, failed: [], undo: [], notePaths: [], lines: [], ...over });
  it("says what was kept, skipped and moved, and hands Undo the way back", () => {
    expect.hasAssertions();
    const warning = vi.spyOn(toast, "warning").mockImplementation((() => undefined) as never);
    const success = vi.spyOn(toast, "success").mockImplementation((() => undefined) as never);
    const back: TaskDueChange[] = [{ source: "note", path: "N.md", task: { ordinal: 0, text: "Report" }, day: "2026-01-08" }];
    const undone: (readonly TaskDueChange[])[] = [];
    announceTaskDue(outcome({ kept: 1, skipped: 2, moved: 1, undo: back }), words, (changes) => undone.push(changes));
    expect(warning.mock.calls.map((call) => call[0])).toEqual(["skipped 2", "Due date not removed: the task ends with a second due date. Change it in the note."]);
    expect(success).toHaveBeenCalledTimes(1);
    const [text, action] = success.mock.calls[0] as unknown as [string, { label: string; run: () => void }];
    expect(text).toBe("moved");
    action.run();
    expect(undone).toEqual([back]);
    warning.mockRestore();
    success.mockRestore();
  });
  it("an Undo says what it could not put back, and no success of its own (review 3, F8)", () => {
    expect.hasAssertions();
    const warning = vi.spyOn(toast, "warning").mockImplementation((() => undefined) as never);
    const success = vi.spyOn(toast, "success").mockImplementation((() => undefined) as never);
    announceTaskDue(outcome({ skipped: 1 }), { ...words, moved: null }, () => undefined);
    announceTaskDue(outcome({ moved: 1, undo: [{ source: "note", path: "N.md", task: { ordinal: 0, text: "Report" }, day: null }] }), { ...words, moved: null }, () => undefined);
    expect(warning.mock.calls.map((call) => call[0])).toEqual(["skipped 1"]);
    expect(success).not.toHaveBeenCalled();
    warning.mockRestore();
    success.mockRestore();
  });
  it("a kept due date alone is a warning, never a success", () => {
    expect.hasAssertions();
    const warning = vi.spyOn(toast, "warning").mockImplementation((() => undefined) as never);
    const success = vi.spyOn(toast, "success").mockImplementation((() => undefined) as never);
    announceTaskDue(outcome({ kept: 1 }), words, () => undefined);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(success).not.toHaveBeenCalled();
    warning.mockRestore();
    success.mockRestore();
  });
  it("every view that moves due dates says so through announceTaskDue, and nowhere on its own", () => {
    expect.hasAssertions();
    const views = [
      "src/components/tasks/TasksView.tsx",
      "src/components/today/TodayView.tsx",
      "../mobile/src/screens/TasksScreen.tsx",
      "../mobile/src/screens/TodayScreen.tsx",
    ];
    for (const view of views) {
      const source = readFileSync(new URL(`../${view}`, import.meta.url), "utf8");
      expect(source.match(/announceTaskDue\(/g)?.length ?? 0, view).toBeGreaterThan(0);
      // The kept, failed and skipped words are said by the shared function only.
      expect(source, view).not.toMatch(/taskDueKeptText\(|taskDueFailureText\(|count: outcome\.skipped/);
      // Undo is said through it too, without a success of its own (F8).
      // An Undo of its own says its words with `moved: null` and its own skipped sentence
      // (`tasks.dueUndoSkipped`), and the move hands that Undo on with the move's (`tasks.dueSkipped`).
      expect(source, view).toMatch(/const undoDue = [\s\S]{0,400}?announceTaskDue\(again, \{ \.\.\.(?:words|dueWords\(\)), skipped: \(count: number\) => t\("tasks\.dueUndoSkipped", \{ count \}\), moved: null \}, \(\) => undefined\)/s);
      expect(source, view).toMatch(/(?:const words|const dueWords) = [^\n]*skipped: \(count: number\) => t\("tasks\.dueSkipped", \{ count \}\)/);
      expect(source.match(/tasks\.dueUndoSkipped/g)?.length ?? 0, view).toBe(1);
      expect(source, view).toMatch(/announceTaskDue\(outcome, \{ \.\.\.(?:words|dueWords\(\)), moved: (?:announce\(outcome\)|taskDueMovedText\(pick\)) \}, undoDue\)/);
    }
    // The query blocks write one line each and say a kept due date themselves.
    for (const block of ["src/components/tasks/TasksQueryView.tsx", "../mobile/src/components/PhoneTasksQuery.tsx"]) {
      const source = readFileSync(new URL(`../${block}`, import.meta.url), "utf8");
      expect(source, block).toMatch(/const \{ apply, keptText \} = taskLineChange\(/);
      expect(source.match(/toast\.warning\(said\)/g)?.length ?? 0, block).toBe(2);
    }
  });
});

describe("Undo in a note changed since: the two forms of the review's F1 stay unproven (review of wiederholung-rueckgaengig-enger)", () => {
  const at = (content: string, ordinal: number, day: string | null = null): TaskDueChange & { source: "note" } => ({ source: "note", path: "N.md", task: { ordinal, text: scanTasks(content)[ordinal].text }, day });
  // Both forms would bring back more, but each also wrote into lines of another task at the
  // review's generator: a copy of the line put beside it and the line taken away leave the same text.
  it("the whole note given other line ends since: Undo leaves the note alone and says skipped", async () => {
    expect.hasAssertions();
    const start = "- [ ] Bins\n- [ ] Report 📅 2026-01-08\n- [ ] Call Anna\n";
    for (const eol of ["\r\n", "\r"]) {
      const { deps, store } = vault({ "N.md": start });
      const removed = await applyTaskDueChanges(deps, [at(start, 1)]);
      const since = store.get("N.md")!.split("\n").join(eol);
      store.set("N.md", since);
      const back = await applyTaskDueChanges(deps, removed.undo);
      expect(back, JSON.stringify(eol)).toMatchObject({ moved: 0, skipped: 1 });
      expect(store.get("N.md"), JSON.stringify(eol)).toBe(since);
    }
  });
  it("changed above and below the line: Undo leaves the note alone and says skipped", async () => {
    expect.hasAssertions();
    const start = "- [ ] Bins\nSome words\n- [ ] Report 📅 2026-01-08\nMore words\n- [ ] Call Anna\n";
    const { deps, store } = vault({ "N.md": start });
    const removed = await applyTaskDueChanges(deps, [at(start, 1)]);
    const since = store.get("N.md")!.replace("Bins", "Bins x").replace("Call Anna", "Call Anna x");
    store.set("N.md", since);
    const back = await applyTaskDueChanges(deps, removed.undo);
    expect(back).toMatchObject({ moved: 0, skipped: 1 });
    expect(store.get("N.md")).toBe(since);
  });
  it("an Undo of many tasks of one changed note writes what one Undo a task writes (F5: each reading worked out once)", async () => {
    expect.hasAssertions();
    const start = Array.from({ length: 30 }, (_, i) => `- [ ] Task ${i} 📅 2026-01-${String((i % 28) + 1).padStart(2, "0")}\nWords ${i}\n`).join("");
    const picks = [0, 3, 4, 10, 17, 18, 29];
    for (const [since, restores] of [[(text: string) => `${text}- 10:00 Entry\n`, true], [(text: string) => `# Day\n${text}`, true], [(text: string) => text.replace("Words 12", "Words 12 x"), false]] as const) {
      const together = vault({ "N.md": start });
      const moved = await applyTaskDueChanges(together.deps, picks.map((i) => at(start, i, "2026-03-01")));
      expect(moved.moved).toBe(picks.length);
      const changed = since(together.store.get("N.md")!);
      together.store.set("N.md", changed);
      // Each line as a fresh proof finds it, and as one that shares what it worked out for the reading.
      const memo = taskProofMemo(changed);
      for (const undo of moved.undo) {
        if (undo.source !== "note") continue;
        expect(provenTaskOrdinal(undo.noteAfter!, changed, changed, undo.task, memo)).toBe(provenTaskOrdinal(undo.noteAfter!, changed, changed, undo.task));
      }
      // A memo of another reading is not taken for this one.
      const other = taskProofMemo(start);
      for (const undo of moved.undo) if (undo.source === "note") expect(provenTaskOrdinal(undo.noteAfter!, changed, changed, undo.task, other)).toBe(provenTaskOrdinal(undo.noteAfter!, changed, changed, undo.task));
      const back = await applyTaskDueChanges(together.deps, moved.undo);
      // Typed between the tasks: those above the edit lie among the leading lines, those below among the trailing ones.
      if (restores) expect(together.store.get("N.md")).toBe(since(start));
      else expect(back.moved).toBe(picks.length);
    }
  });
});
