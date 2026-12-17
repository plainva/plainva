// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import type { PimEventRow, TaskRecord } from "@plainva/core";
import type { MobileVault } from "../services/vaultService";
import { setDayBoundary } from "@plainva/ui";

/**
 * The phone's Today screen, rendered (plan C5): the desktop's Today view is
 * built from the blocks this screen used to hold alone, and lifting them must
 * not change what the phone shows. The fixture day is the test clock's
 * Wednesday, 2026-11-11 (Europe/Berlin): an all-day event, two timed ones out
 * of order, a task late from Monday, one due today with a time, one due
 * tomorrow, one finished today, and three notes edited today — the daily note
 * among them.
 */

vi.mock("react-i18next", async () => {
  const catalogue = (await import("../../../../packages/ui/src/locales/en.json")).default as Record<string, unknown>;
  const lookup = (key: string): string | undefined => {
    const value = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogue);
    return typeof value === "string" ? value : undefined;
  };
  return {
    initReactI18next: { type: "3rdParty", init: () => {} },
    useTranslation: () => ({
      i18n: { language: "en" },
      t: (key: string, vars?: Record<string, unknown>) => {
        const count = vars?.count;
        const value = (typeof count === "number" ? lookup(`${key}_${count === 1 ? "one" : "other"}`) : undefined) ?? lookup(key) ?? (typeof vars?.defaultValue === "string" ? vars.defaultValue : key);
        return vars
          ? Object.entries(vars).reduce((out, [name, v]) => (name === "defaultValue" ? out : out.split(`{{${name}}}`).join(String(v))), value)
          : value;
      },
    }),
  };
});

const day = (iso: string, hh: number, mm = 0) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};
const event = (uid: string, title: string, start: number, allDay = false, location?: string): PimEventRow =>
  ({
    accountId: "acc",
    calendarId: "cal",
    uid,
    title,
    allDay,
    start: { ts: start },
    end: { ts: start + 60 * 60_000 },
    location,
  }) as unknown as PimEventRow;

const checkbox = (id: string, text: string, state: TaskRecord["state"], due: string | null, path = "Projects/Plan.md"): TaskRecord =>
  ({
    path,
    title: "Plan",
    line: 3,
    ordinal: Number(id),
    text,
    state,
    done: state === "done",
    due,
    priority: 0,
    tags: [],
    excluded: false,
    ...(state === "done" ? { completed: "2026-11-11" } : {}),
  }) as unknown as TaskRecord;

const state = vi.hoisted(() => ({
  events: [] as unknown[],
  tasks: [] as unknown[],
  edited: [] as Array<{ path: string; title: string; editedAt: number }>,
  existing: new Set<string>(),
  taskDatabase: "",
  files: new Map<string, string>(),
  dbRows: [] as Array<Record<string, unknown>>,
  journalUnread: false,
  openedDates: [] as string[],
}));

vi.mock("../hooks/usePimTick", () => ({ usePimTick: () => 0 }));
vi.mock("../hooks/useCheckboxReminders", () => ({ useCheckboxReminders: () => false }));
// The sheets say what they were opened with, so a test sees that a tap reached them (review, round 2, M19 and M22).
vi.mock("../components/TaskDueSheet", () => ({ TaskDueSheet: ({ value, time }: { value: string | null; time: string | null }) => <div data-testid="due-sheet">{`${value ?? ""} ${time ?? ""}`.trim()}</div> }));
vi.mock("../services/taskDueAction", () => ({ announceTaskDue: vi.fn(), moveTaskDueOnPhone: vi.fn() }));
vi.mock("../services/pim/pimService", () => ({ listShownPimEvents: vi.fn(async () => state.events), pimSyncNow: vi.fn() }));
vi.mock("../services/mobileSettings", () => ({
  getMobileSettings: () => ({ dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD", dailyTemplate: "", taskDatabase: state.taskDatabase }),
}));
// The lifted loader runs for real (review of c5, round 1, M-6): `loadPhoneDueTasks` → `loadDayDueTasks`, with the
// phone's settings, its reads and its index. Only the writes and the syncs behind a tick stand in.
// What a tick writes and what a tap opens, so a test sees which of the two a touch reached (review of follow-up 5, M3).
const touched = vi.hoisted(() => ({ updated: [] as string[], opened: [] as string[] }));
vi.mock("../services/vaultService", () => ({
  vaultOps: {
    update: async (_vault: unknown, path: string) => {
      touched.updated.push(path);
      return { changed: true };
    },
    read: async (_vault: unknown, path: string) => {
      const text = state.files.get(path);
      if (text === undefined) throw new Error(`missing ${path}`);
      return text;
    },
  },
}));
vi.mock("../services/syncService", () => ({ syncSoon: vi.fn() }));
vi.mock("../services/taskCompletionAction", () => ({ setTaskDone: vi.fn() }));
vi.mock("../lib/usePullToRefresh", () => ({ usePullToRefresh: () => null, refreshVaultAction: vi.fn() }));
vi.mock("../lib/useLinkTargetLookup", () => ({ useLinkTargetLookup: () => () => true }));
vi.mock("../components/RowActionSheet", () => ({ RowActionSheet: ({ detail }: { detail?: React.ReactNode }) => <div data-testid="row-sheet">{detail}</div> }));
vi.mock("../components/SwipeRow", () => ({ SwipeRow: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
// The task sheet as the screen fills it: the real rules of `plannerRowCaps` with the handlers this screen hands in
// (its tick, its open, its date sheet), so a test can run what the sheet would offer.
const taskSheet = vi.hoisted(() => ({ caps: null as unknown }));
vi.mock("../components/useTaskRowActions", async () => {
  const ui = await import("@plainva/ui");
  return {
    useTaskRowActions: (o: { open: (r: unknown) => void; toggle: (r: unknown) => void; due: (r: unknown) => void; abilities: Parameters<typeof ui.plannerRowCaps>[2] }) => ({
      capsOf: (row: Parameters<typeof ui.plannerRowCaps>[0]) => ui.plannerRowCaps(row, { open: o.open, toggle: o.toggle, due: o.due }, o.abilities),
      swipeActions: () => [],
      rowPress: { clicked: () => true, clear: () => undefined },
      startRowPress: () => undefined,
      setTaskSheet: (caps: unknown) => { taskSheet.caps = caps; },
      element: null,
    }),
  };
});
vi.mock("../services/openLink", () => ({ openLink: vi.fn() }));
vi.mock("../lib/deleteFile", () => ({ confirmDeleteFile: vi.fn() }));
vi.mock("../components/AppBar", () => ({
  AppBar: ({ title, subtitle }: { title: string; subtitle?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {subtitle}
    </header>
  ),
}));
const editorCalls = vi.hoisted(() => ({ openEvent: vi.fn(), openCreate: vi.fn() }));
vi.mock("../components/useEventEditor", () => ({
  useEventEditor: () => ({ openEvent: editorCalls.openEvent, openCreate: editorCalls.openCreate, openCreateWith: vi.fn(), element: null, writableCount: 1, ready: true, idle: true }),
}));
// The journal's own reading and sheets are tried in TodayJournalSection.test.tsx; here it marks its day and hands the
// screen an empty journal, so the stream draws the day's appointments and tasks (plan "Heute als Tagesstrom", T1).
vi.mock("../components/TodayJournalSection", () => ({
  TodayJournalSection: ({ dayKey, children }: { dayKey: string; children: (journal: unknown) => React.ReactNode }) => (
    <>
      <section data-testid="journal-stub">{dayKey}</section>
      {children({ day: { key: dayKey, date: new Date(), path: `Journal/${dayKey}.md`, entries: [], ...(state.journalUnread ? { unread: true } : {}) }, row: () => ({ node: null, title: "", spoken: "", testId: "journal-entry" }), openCapture: () => undefined })}
    </>
  ),
}));
vi.mock("../components/SheetGrip", () => ({ SheetGrip: () => null }));

// jsdom has no layout: the strip scrolls to the selected day with it.
Element.prototype.scrollIntoView = () => undefined;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { TodayScreen } = await import("./TodayScreen");

function vault(): MobileVault {
  return {
    vaultId: "v1",
    files: { exists: vi.fn(async (p: string) => state.existing.has(p)) },
    queryService: {
      listTasks: vi.fn(async () => state.tasks),
      queryDatabaseFiles: vi.fn(async () => state.dbRows),
      getDocumentIcons: vi.fn(async () => new Map()),
      listNotesModifiedBetween: vi.fn(async (start: number, end: number) => state.edited.filter((n) => n.editedAt >= start && n.editedAt < end)),
    },
  } as unknown as MobileVault;
}

let unmount: (() => void) | null = null;
afterEach(() => {
  unmount?.();
  unmount = null;
});

async function render(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<TodayScreen vault={vault()} onOpenDate={(iso: string) => { state.openedDates.push(iso); }} onOpenNote={(path: string) => { touched.opened.push(path); }} onOpenTasks={() => undefined} onOpenJournal={() => undefined} />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  unmount = () => act(() => { root.unmount(); host.remove(); });
  return host;
}

/** What the screen says, section by section, row by row — the comparison of before and after. */
function readScreen(host: HTMLElement): string[] {
  const out: string[] = [];
  host.querySelectorAll(".pv-grouplabel, [data-testid='pim-event'], [data-testid='today-task-row'], .m-hint, [data-testid='journal-stub'], [data-testid='today-daily'], [data-testid^='today-daily-']:not([data-testid='today-daily-sec']), [data-testid='today-edited'], [data-testid='day-stream-now'], [data-testid='day-stream-write']").forEach((el) => {
    out.push(`${el.getAttribute("data-testid") ?? (el.className.split(" ")[0] || el.tagName.toLowerCase())}: ${(el.textContent ?? "").replace(/\s+/g, " ").trim()}`);
  });
  return out;
}

describe("the phone's Today screen", () => {
  it("shows a full day in the agreed order: all-day, then by the clock; late, then due; the edit log without the daily note", async () => {
    state.events = [
      event("b", "Review", day("2026-11-11", 14)),
      event("a", "Standup", day("2026-11-11", 9), false, "Room 2"),
      event("c", "Conference", day("2026-11-11", 0), true),
    ];
    state.tasks = [
      checkbox("1", "Send draft 📅 2026-11-11", "open", "2026-11-11"),
      checkbox("2", "Late thing 📅 2026-11-09", "open", "2026-11-09"),
      checkbox("3", "Tomorrow thing 📅 2026-11-12", "open", "2026-11-12"),
      checkbox("4", "Finished thing 📅 2026-11-11", "done", "2026-11-11"),
    ];
    state.edited = [
      { path: "Journal/2026-11-11.md", title: "2026-11-11", editedAt: day("2026-11-11", 8) },
      { path: "Projects/Roadmap.md", title: "Roadmap", editedAt: day("2026-11-11", 9, 15) },
      { path: "Ideas.md", title: "Ideas", editedAt: day("2026-11-11", 7) },
      { path: "Old.md", title: "Old", editedAt: day("2026-11-10", 23) },
    ];
    state.existing = new Set(["Journal/2026-11-11.md"]);
    const host = await render();
    const lines = readScreen(host);
    // T1 (plan "Heute als Tagesstrom"): the daily note on top, then the day as one stream — all day first, then the
    // clock, the place of now at 10:30 with the way to write —, then what has no time (late first), then the edits.
    expect(lines).toEqual([
      "journal-stub: 2026-11-11",
      "today-daily: Daily note",
      "today-daily-open: Open",
      "today-daily-excerpt: ",
      "pv-grouplabel: The day",
      "pim-event: All dayConference",
      "pim-event: 09:00Standupuntil 10:00 · Room 2",
      "day-stream-now: 10:30What is on your mind?",
      "pim-event: 14:00Reviewuntil 15:00",
      "pv-grouplabel: No set time2",
      // T1 and the desktop: box, title, and only when late the day since — no note chip, no date on a task due today.
      "today-task-row: Late thingsince Nov 9",
      "today-task-row: Send draft",
      "pv-grouplabel: Edited on this day",
      "today-edited: Roadmap",
      "today-edited: Ideas",
    ]);
    // The edit log (chips): the daily note left out (it has its card), the other day's note too; folder and time as the
    // chip's tip, as the old row said them.
    const edited = [...host.querySelectorAll("[data-testid='today-edited']")];
    expect(edited.map((c) => c.getAttribute("data-tip"))).toEqual([expect.stringContaining("Projects ·"), expect.stringContaining("·")]);
    expect(host.querySelector("[data-overdue='true']")?.textContent).toContain("Late thing");
  });

  it("opens an appointment of the stream with a tap, and offers New event on a day without one (review, round 1, rules 6 and 10)", async () => {
    editorCalls.openEvent.mockClear();
    editorCalls.openCreate.mockClear();
    state.events = [event("a", "Standup", day("2026-11-11", 9), false, "Room 2")];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    let host = await render();
    const appointment = host.querySelector<HTMLElement>("[data-testid='pim-event']")!;
    await act(async () => { appointment.click(); });
    expect(editorCalls.openEvent).toHaveBeenCalledTimes(1);
    expect((editorCalls.openEvent.mock.calls[0]![0] as { uid: string }).uid).toBe("a");
    // A day with an appointment needs no button under the stream; the FAB and the palette still make one.
    expect(host.querySelector("[data-testid='today-new-event']")).toBeNull();
    // A day without one — even with other lines in the stream — offers it under the stream, as main did.
    state.events = [];
    state.tasks = [checkbox("1", "Send draft 📅 2026-11-11 12:00", "open", "2026-11-11")];
    (state.tasks[0] as { dueTime?: string }).dueTime = "12:00";
    unmount?.();
    unmount = null;
    host = await render();
    const create = host.querySelector<HTMLElement>("[data-testid='today-new-event']");
    expect(create).not.toBeNull();
    await act(async () => { create!.click(); });
    expect(editorCalls.openCreate).toHaveBeenCalledTimes(1);
  });

  it("opens the date sheet from a timed task's date chip in the stream (review of the day stream, round 2, M19)", async () => {
    state.events = [];
    state.tasks = [checkbox("1", "Send draft 📅 2026-11-11 12:00", "open", "2026-11-11")];
    (state.tasks[0] as { dueTime?: string }).dueTime = "12:00";
    state.edited = [];
    state.existing = new Set();
    const host = await render();
    const chips = [...host.querySelectorAll<HTMLElement>("[data-testid='today-task-due']")];
    // The task stands in the stream at 12:00 with its date chip, and nowhere else.
    expect(chips).toHaveLength(1);
    expect(chips[0]!.closest("ol")).not.toBeNull();
    expect(host.querySelector("[data-testid='due-sheet']")).toBeNull();
    await act(async () => { chips[0]!.click(); });
    expect(host.querySelector("[data-testid='due-sheet']")?.textContent).toBe("2026-11-11 12:00");
  });

  it("names folder and time of the edit in an edited note's hold sheet (review of the day stream, round 1, rule 7; round 2, M22)", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [{ path: "Projects/Roadmap.md", title: "Roadmap", editedAt: day("2026-11-11", 9, 15) }];
    state.existing = new Set();
    const host = await render();
    const chip = host.querySelector<HTMLElement>("[data-testid='today-edited']")!;
    expect(host.querySelector("[data-testid='row-sheet']")).toBeNull();
    // The hold's twin for a mouse and the menu key opens the same sheet.
    await act(async () => { chip.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const where = host.querySelector("[data-testid='row-sheet'] [data-testid='today-edited-where']");
    expect(where?.textContent).toMatch(/^Projects · \S*9.?15/);
  });

  it("opens the date sheet from a late task's \"since\" and, for a task due on the day, from its sheet (follow-up 5, T1)", async () => {
    state.events = [];
    state.tasks = [checkbox("2", "Late thing 📅 2026-11-09", "open", "2026-11-09"), checkbox("1", "Send draft 📅 2026-11-11", "open", "2026-11-11")];
    state.edited = [];
    state.existing = new Set();
    const host = await render();
    const rows = [...host.querySelectorAll<HTMLElement>("[data-testid='today-task-row']")];
    expect(rows.map((r) => r.textContent)).toEqual(["Late thingsince Nov 9", "Send draft"]);
    // The late one: its "since" is a control of its own.
    const since = rows[0]!.querySelector<HTMLElement>("[data-testid='today-task-due']")!;
    expect(since.tagName).toBe("BUTTON");
    await act(async () => { since.click(); });
    expect(host.querySelector("[data-testid='due-sheet']")?.textContent).toBe("2026-11-09");
    // The one due on the day has no date on its line; holding it (here its menu twin) opens its sheet, whose "Change
    // due date" opens the same date sheet. (The swipe offers done, database and block time — not the date.)
    expect(rows[1]!.querySelector("[data-testid='today-task-due']")).toBeNull();
    await act(async () => { rows[1]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const { taskRowActions } = await import("@plainva/ui");
    const due = taskRowActions((k: string) => k, taskSheet.caps as Parameters<typeof taskRowActions>[1]).find((a) => a.id === "due");
    expect(due).toBeDefined();
    await act(async () => { due!.run(); });
    expect(host.querySelector("[data-testid='due-sheet']")?.textContent).toBe("2026-11-11");
  });

  it("a tap on a late task's \"since\" opens the date sheet and not the task; a tap on its box ticks it and opens nothing (review of follow-up 5, F4 and F5)", async () => {
    state.events = [];
    state.tasks = [checkbox("2", "Late thing 📅 2026-11-09", "open", "2026-11-09"), checkbox("1", "Send draft 📅 2026-11-11", "open", "2026-11-11")];
    state.edited = [];
    state.existing = new Set();
    touched.updated = [];
    touched.opened = [];
    const host = await render();
    const rows = () => [...host.querySelectorAll<HTMLElement>("[data-testid='today-untimed'] [data-testid='today-task-row']")];
    await act(async () => { rows()[0]!.querySelector<HTMLElement>("[data-testid='today-task-due']")!.click(); });
    expect(host.querySelector("[data-testid='due-sheet']")?.textContent).toBe("2026-11-09");
    expect(touched.opened).toEqual([]);
    expect(touched.updated).toEqual([]);
    // The box under "No set time" ticks the task — it writes its note — and opens nothing.
    await act(async () => { rows()[1]!.querySelector<HTMLElement>("[data-testid='today-task-toggle']")!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(touched.updated).toEqual(["Projects/Plan.md"]);
    expect(touched.opened).toEqual([]);
    // A tap on the line itself opens the task, and writes nothing.
    await act(async () => { rows()[1]!.querySelector<HTMLElement>(".pv-dayline-title")!.click(); });
    expect(touched.opened).toEqual(["Projects/Plan.md"]);
    expect(touched.updated).toEqual(["Projects/Plan.md"]);
  });

  it("says \"since\" only of what is late: before the day boundary the calendar's today is due, not late (review of follow-up 5, F1)", async () => {
    state.events = [];
    // At 02:00 on the 12th with a boundary at 04:00 the screen shows the 11th; what is due on the 12th is due today.
    state.tasks = [checkbox("1", "Due on the 12th 📅 2026-11-12", "open", "2026-11-12"), checkbox("2", "Due on the 11th 📅 2026-11-11", "open", "2026-11-11"), checkbox("3", "Late thing 📅 2026-11-09", "open", "2026-11-09")];
    state.edited = [];
    state.existing = new Set();
    vi.useFakeTimers({ toFake: ["Date"] });
    setDayBoundary(240);
    try {
      vi.setSystemTime(new Date(2026, 10, 12, 2, 0));
      const host = await render();
      expect(host.querySelector("[data-testid='journal-stub']")?.textContent).toBe("2026-11-11");
      const rows = [...host.querySelectorAll<HTMLElement>("[data-testid='today-untimed'] [data-testid='today-task-row']")];
      expect(rows.map((r) => r.textContent)).toEqual(["Late thingsince Nov 9", "Due on the 11th", "Due on the 12th"]);
      expect(rows.map((r) => r.querySelectorAll("[data-testid='today-task-due']").length)).toEqual([1, 0, 0]);
      // A tag is never quiet here: what is late wears the warning.
      expect(host.querySelectorAll(".pv-dayline-tag--quiet")).toHaveLength(0);
    } finally {
      setDayBoundary(0);
      vi.useRealTimers();
    }
  });

  it("says so for an empty day without a daily note", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    const host = await render();
    expect(readScreen(host)).toEqual([
      "journal-stub: 2026-11-11",
      "today-daily: Daily note",
      "today-daily-create: Create",
      "today-daily-excerpt: No daily note for this day yet.",
      "today-daily-source: Folder Journal/",
      "pv-grouplabel: The day",
      "m-hint: Nothing with a time on this day.",
      "day-stream-now: 10:30What is on your mind?",
      "pv-grouplabel: No set time",
      "m-hint: Nothing due on this day.",
      "pv-grouplabel: Edited on this day",
      "m-hint: Nothing was edited on this day.",
    ]);
  });

  it("reads the task database the phone's settings name, through the lifted loader", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    state.taskDatabase = "Tasks.base";
    state.files = new Map([["Tasks.base", ["columns:", "  due:", "    input: date", "  done:", "    input: checkbox", "views:", "  - type: table", "    name: All"].join("\n")]]);
    state.dbRows = [{ "file.path": "Tasks/Call.md", "file.name": "Call", due: "2026-11-11", done: false }];
    try {
      const host = await render();
      expect([...host.querySelectorAll("[data-testid='today-task-row']")].map((r) => (r.textContent ?? "").replace(/\s+/g, " ").trim())).toEqual([expect.stringContaining("Call")]);
    } finally {
      state.taskDatabase = "";
      state.files = new Map();
      state.dbRows = [];
    }
  });

  it("follows the diary's day over midnight while no day is picked, as the desktop's Today does", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 11, 23, 59));
      const host = await render();
      expect(host.querySelector("[data-testid='journal-stub']")?.textContent).toBe("2026-11-11");
      vi.setSystemTime(new Date(2026, 10, 12, 0, 1));
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(host.querySelector("[data-testid='journal-stub']")?.textContent).toBe("2026-11-12");
      // The card and the strip follow; the place of now stands on the new day.
      expect(host.querySelector('button[aria-pressed="true"]')?.textContent).toContain("12");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a tap on today in the strip picks no day: the screen still follows midnight", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 10, 11, 23, 59));
      const host = await render();
      const today = host.querySelector<HTMLElement>('button[aria-pressed="true"]')!;
      await act(async () => { today.click(); });
      vi.setSystemTime(new Date(2026, 10, 12, 0, 1));
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      expect(host.querySelector("[data-testid='journal-stub']")?.textContent).toBe("2026-11-12");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a daily note whose journal could not be read for certain (finding journal-eintrag-sehr-gross, 2026-12-15)", () => {
  afterEach(() => {
    state.journalUnread = false;
    state.openedDates = [];
  });

  it("says why the day shows no entry, above the stream, and opens the daily note from there — as the desktop's Today", async () => {
    expect.hasAssertions();
    state.journalUnread = true;
    const host = await render();
    const notice = [...host.querySelectorAll<HTMLElement>("[data-testid='today-journal-unread']")];
    expect(notice.map((el) => el.querySelector(".pv-banner-msg")?.textContent)).toEqual(["The journal of this very large daily note cannot be read for certain here. Open the note in the editor."]);
    await act(async () => { host.querySelector<HTMLElement>("[data-testid='today-journal-unread-open']")!.click(); });
    expect(state.openedDates).toHaveLength(1);
  });

  it("says nothing of the kind where the journal is read", async () => {
    expect.hasAssertions();
    const host = await render();
    expect(host.querySelectorAll("[data-testid='today-journal-unread']")).toHaveLength(0);
  });
});
