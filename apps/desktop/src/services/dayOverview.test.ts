import { describe, it, expect, vi } from "vitest";
import type { PimEventRow, TaskRecord } from "@plainva/core";
import {
  buildDayAgenda,
  dateOfDayKey,
  dayAgendaEvents,
  dayWindow,
  loadDayDueTasks,
  NO_DAY_DUE_TASKS,
  notesEditedOnDay,
  shiftDayKey,
  taskJumpTerm,
  type PlannerRow,
} from "@plainva/ui";

/**
 * The day overview both shells build "Today" from (plan C5): the phone's Today
 * screen and the desktop's Today view read a day through these, so a day is
 * the same day on both. The test clock is Wednesday 2026-11-11, 10:30,
 * Europe/Berlin; the zone has its autumn change on 2026-10-25.
 */

const at = (iso: string, hh: number, mm = 0) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};
const row = (uid: string, title: string, start: number, allDay = false, extra: Partial<PimEventRow> = {}): PimEventRow =>
  ({ accountId: "acc", calendarId: "cal", uid, title, allDay, start: { ts: start }, end: { ts: start + 3_600_000 }, ...extra }) as unknown as PimEventRow;
const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const checkbox = (ordinal: number, text: string, due: string | null, state: TaskRecord["state"] = "open", extra: Partial<TaskRecord> = {}): TaskRecord =>
  ({ path: "Plan.md", title: "Plan", line: ordinal, ordinal, text, state, done: state === "done", due, tags: [], excluded: false, ...extra }) as unknown as TaskRecord;

describe("loadDayDueTasks", () => {
  const dbText = [
    "columns:",
    "  due:",
    "    input: date",
    "  done:",
    "    input: checkbox",
    "views:",
    "  - type: table",
    "    name: All",
  ].join("\n");

  it("reads both sources: the task database's entries and the checkboxes in notes", async () => {
    const tasks = await loadDayDueTasks({
      taskDatabase: "Tasks.base",
      readTextFile: async () => dbText,
      query: {
        queryDatabaseFiles: async () => [{ "file.path": "Tasks/Call.md", "file.name": "Call", due: "2026-11-11", done: false }],
        listTasks: async () => [checkbox(0, "Send draft 📅 2026-11-11", "2026-11-11")],
      },
    });
    expect(tasks.rows.map((r) => `${r.source}:${r.path}`).sort()).toEqual(["database:Tasks/Call.md", "note:Plan.md"]);
    expect(tasks.database).toBe(true);
    expect(tasks.dueKey).toBe("due");
    expect(tasks.databaseTickable).toBe(true);
    expect(tasks.completion).not.toBeNull();
  });

  it("keeps each entry's repeat, mirror and provider marks with ITS path, not its name (two notes of one name)", async () => {
    const tasks = await loadDayDueTasks({
      taskDatabase: "Tasks.base",
      readTextFile: async () => dbText,
      query: {
        queryDatabaseFiles: async () => [
          { "file.path": "Work/Pay.md", "file.name": "Pay", due: "2026-11-11", done: false, plainva: JSON.stringify({ repeat: { freq: "weekly" } }) },
          { "file.path": "Home/Pay.md", "file.name": "Pay", due: "2026-11-11", done: false, plainva: { pim: { uid: "p1", recurring: true } } },
          { "file.path": "Home/Call.md", "file.name": "Call", due: "2026-11-11", done: false },
        ],
        listTasks: async () => [],
      },
    });
    const byPath = new Map(tasks.rows.map((r) => [r.path, r]));
    expect(byPath.get("Work/Pay.md")).toMatchObject({ repeats: true, mirrored: false });
    expect(byPath.get("Home/Pay.md")).toMatchObject({ repeats: false, mirrored: true, repeatsAtProvider: true });
    expect(byPath.get("Home/Call.md")).toMatchObject({ repeats: false, mirrored: false });
  });

  it("keeps the checkboxes when the database cannot be read, and says a database is set", async () => {
    const tasks = await loadDayDueTasks({
      taskDatabase: "Tasks.base",
      readTextFile: async () => { throw new Error("gone"); },
      query: { queryDatabaseFiles: async () => [], listTasks: async () => [checkbox(0, "Send draft", "2026-11-11")] },
    });
    expect(tasks.rows.map((r) => r.source)).toEqual(["note"]);
    expect(tasks.database).toBe(true);
    expect(tasks.databaseTickable).toBe(false);
    expect(tasks.completion).toBeNull();
  });

  it("keeps the database's rows when the checkboxes cannot be listed", async () => {
    const tasks = await loadDayDueTasks({
      taskDatabase: "Tasks.base",
      readTextFile: async () => dbText,
      query: { queryDatabaseFiles: async () => [{ "file.path": "Tasks/Call.md", due: "2026-11-11", done: false }], listTasks: async () => { throw new Error("no index"); } },
    });
    expect(tasks.rows.map((r) => r.source)).toEqual(["database"]);
  });

  it("leaves out a note that opts out of task aggregation, as the planner does", async () => {
    const tasks = await loadDayDueTasks({
      taskDatabase: "",
      readTextFile: vi.fn(),
      query: { queryDatabaseFiles: vi.fn(), listTasks: async () => [checkbox(0, "Hidden", "2026-11-11", "open", { excluded: true }), checkbox(1, "Shown", "2026-11-11")] },
    });
    expect(tasks.rows.map((r) => r.title)).toEqual(["Shown"]);
    expect(tasks.database).toBe(false);
  });

  it("answers with nothing, and no read, while the vault has no index yet", async () => {
    const readTextFile = vi.fn();
    const tasks = await loadDayDueTasks({ taskDatabase: " Tasks.base ", readTextFile, query: null });
    expect(tasks).toEqual({ ...NO_DAY_DUE_TASKS, database: true });
    expect(readTextFile).not.toHaveBeenCalled();
  });
});

describe("dayAgendaEvents", () => {
  it("keys each occurrence by its start, so two of one series on a day stay apart", () => {
    const { events, rowByUid } = dayAgendaEvents(
      [row("series", "Standup", at("2026-11-11", 9)), row("series", "Standup", at("2026-11-11", 17))],
      hhmm,
    );
    expect(new Set(events.map((e) => e.uid)).size).toBe(2);
    expect(events.map((e) => e.timeLabel)).toEqual(["09:00", "17:00"]);
    expect(rowByUid.get(events[1]!.uid)?.start.ts).toBe(at("2026-11-11", 17));
  });

  it("gives an all-day entry no clock label and keeps the place", () => {
    const { events } = dayAgendaEvents([row("a", "Trip", at("2026-11-11", 0), true, { location: "Lisbon" } as Partial<PimEventRow>)], hhmm);
    expect(events[0]).toMatchObject({ allDay: true, timeLabel: "", location: "Lisbon" });
  });
});

describe("a day, put together", () => {
  const task = (title: string, due: string | null, state: PlannerRow["state"] = "open", dueMinutes: number | null = null): PlannerRow => ({
    id: `db:${title}.md`, source: "database", path: `${title}.md`, title, due, dueMinutes, state, priority: 0, tags: [],
  });
  const titles = (items: ReturnType<typeof buildDayAgenda>) => items.map((i) => (i.kind === "event" ? `E ${i.event.title}` : `${i.overdue ? "late " : ""}T ${i.task.title}`));

  it("today: a multi-day event the cache returns for the day, the clock, then late before due", () => {
    const { events } = dayAgendaEvents(
      [row("m", "Fair (day 2 of 3)", at("2026-11-10", 0), true), row("b", "Review", at("2026-11-11", 14)), row("a", "Standup", at("2026-11-11", 9))],
      hhmm,
    );
    const items = buildDayAgenda("2026-11-11", events, [task("Tomorrow", "2026-11-12"), task("Due", "2026-11-11", "open", 12 * 60), task("Late", "2026-11-09"), task("Finished", "2026-11-11", "done")], { today: "2026-11-11", diaryToday: "2026-11-11" });
    expect(titles(items)).toEqual(["E Fair (day 2 of 3)", "E Standup", "E Review", "late T Late", "T Due"]);
  });

  it("another day: what is late stays on today, and only that day's tasks show", () => {
    const items = buildDayAgenda("2026-11-13", [], [task("Late", "2026-11-09"), task("Friday", "2026-11-13")], { today: "2026-11-11", diaryToday: "2026-11-11" });
    expect(titles(items)).toEqual(["T Friday"]);
  });

  it("an empty day is an empty list, not an error", () => {
    expect(buildDayAgenda("2026-11-14", [], [], { today: "2026-11-11" })).toEqual([]);
  });

  it("before the day boundary the diary's today also lists the calendar's today", () => {
    // 01:30 on Thursday with a 04:00 boundary: the diary is still on Wednesday.
    const items = buildDayAgenda("2026-11-11", [], [task("Wednesday", "2026-11-11"), task("Thursday", "2026-11-12")], { today: "2026-11-12", diaryToday: "2026-11-11" });
    expect(titles(items).sort()).toEqual(["T Thursday", "T Wednesday"]);
  });
});

describe("the day's keys", () => {
  it("moves by calendar days across the change of the clock", () => {
    expect(shiftDayKey("2026-10-25", -1)).toBe("2026-10-24");
    expect(shiftDayKey("2026-10-24", 1)).toBe("2026-10-25");
    expect(shiftDayKey("2026-10-25", 1)).toBe("2026-10-26");
    expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("reads a key as its local midnight, and the day's window is 25 hours on the long day", () => {
    expect(dateOfDayKey("2026-11-11").getTime()).toBe(at("2026-11-11", 0));
    const { start, end } = dayWindow("2026-10-25");
    expect(start).toBe(at("2026-10-25", 0));
    expect(end).toBe(at("2026-10-26", 0));
    expect(end - start).toBe(25 * 3_600_000);
  });
});

describe("the edit log", () => {
  it("leaves the day's own daily note out — it has its place — and keeps the rest in order", () => {
    const rows = [
      { path: "Journal/2026-11-11.md", title: "2026-11-11", editedAt: 3 },
      { path: "Roadmap.md", title: "Roadmap", editedAt: 2 },
      { path: "Ideas.md", title: "Ideas", editedAt: 1 },
    ];
    expect(notesEditedOnDay(rows, "Journal/2026-11-11.md").map((r) => r.title)).toEqual(["Roadmap", "Ideas"]);
    expect(notesEditedOnDay(rows, "Journal/2026-11-12.md")).toHaveLength(3);
  });
});

describe("taskJumpTerm", () => {
  it("lands a checkbox at its line by the line's own text, and a database entry nowhere in particular", () => {
    const note: PlannerRow = { id: "n", source: "note", path: "Plan.md", title: "Send", due: null, dueMinutes: null, state: "open", priority: 0, tags: [], line: { ordinal: 0, text: "Send #draft 📅 2026-11-11" } };
    expect(taskJumpTerm(note)).toContain("Send");
    // The line's own text, not the title: a tag in the middle stays in the term, so the jump finds the line as it stands.
    const middle: PlannerRow = { ...note, title: "Call Anke back", line: { ordinal: 1, text: "Call #work Anke back 📅 2026-11-11" } };
    expect(taskJumpTerm(middle)).toContain("Call #work Anke");
    expect(taskJumpTerm({ ...note, source: "database", line: undefined })).toBeNull();
    expect(taskJumpTerm({ ...note, line: undefined })).toBeNull();
  });
});
