// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import type { PimEventRow, TaskRecord } from "@plainva/core";
import type { MobileVault } from "../services/vaultService";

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
}));

vi.mock("../hooks/usePimTick", () => ({ usePimTick: () => 0 }));
vi.mock("../hooks/useCheckboxReminders", () => ({ useCheckboxReminders: () => false }));
vi.mock("../components/TaskDueSheet", () => ({ TaskDueSheet: () => null }));
vi.mock("../services/taskDueAction", () => ({ announceTaskDue: vi.fn(), moveTaskDueOnPhone: vi.fn() }));
vi.mock("../services/pim/pimService", () => ({ listShownPimEvents: vi.fn(async () => state.events), pimSyncNow: vi.fn() }));
vi.mock("../services/mobileSettings", () => ({
  getMobileSettings: () => ({ dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD", dailyTemplate: "", taskDatabase: state.taskDatabase }),
}));
// The lifted loader runs for real (review of c5, round 1, M-6): `loadPhoneDueTasks` → `loadDayDueTasks`, with the
// phone's settings, its reads and its index. Only the writes and the syncs behind a tick stand in.
vi.mock("../services/vaultService", () => ({
  vaultOps: {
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
vi.mock("../components/RowActionSheet", () => ({ RowActionSheet: () => null }));
vi.mock("../components/SwipeRow", () => ({ SwipeRow: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../components/useTaskRowActions", () => ({
  useTaskRowActions: () => ({
    capsOf: () => ({ done: false }),
    swipeActions: () => [],
    rowPress: { clicked: () => true, clear: () => undefined },
    startRowPress: () => undefined,
    setTaskSheet: () => undefined,
    element: null,
  }),
}));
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
vi.mock("../components/useEventEditor", () => ({
  useEventEditor: () => ({ openEvent: vi.fn(), openCreate: vi.fn(), openCreateWith: vi.fn(), element: null, writableCount: 1, ready: true, idle: true }),
}));
vi.mock("../components/TodayJournalSection", () => ({ TodayJournalSection: ({ dayKey }: { dayKey: string }) => <section data-testid="journal-stub">{dayKey}</section> }));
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
    root.render(<TodayScreen vault={vault()} onOpenDate={() => undefined} onOpenNote={() => undefined} onOpenTasks={() => undefined} onOpenJournal={() => undefined} />);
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
  host.querySelectorAll(".pv-card h4, .pv-grouplabel, [data-testid='pim-event'], [data-testid='today-task-row'], .m-hint, [data-testid='journal-stub'], [data-testid^='today-daily-']").forEach((el) => {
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
    expect(lines).toEqual([
      "h4: Daily note · November 11, 2026",
      "today-daily-open: Open",
      "journal-stub: 2026-11-11",
      "pv-grouplabel: Appointments3",
      "pim-event: ConferenceAll day",
      "pim-event: Standup09:00 AMRoom 2",
      "pim-event: Review02:00 PM",
      "pv-grouplabel: Due2",
      "today-task-row: Late thingdue November 9, 2026Plan",
      "today-task-row: Send draftdue November 11, 2026Plan",
      "pv-grouplabel: Edited on this day",
    ]);
    // The edit log: the daily note left out (it has its card), the other day's note too.
    const edited = [...host.querySelectorAll(".pv-grouprow")].map((r) => r.textContent ?? "").filter((t) => /Roadmap|Ideas|Old|2026-11-11/.test(t));
    expect(edited.some((t) => t.includes("Roadmap"))).toBe(true);
    expect(edited.some((t) => t.includes("Ideas"))).toBe(true);
    expect(edited.some((t) => t.includes("Old"))).toBe(false);
    // The day's own daily note has its card; the log does not list it a second time.
    expect(edited.some((t) => t.includes("2026-11-11"))).toBe(false);
    expect(host.querySelector("[data-overdue='true']")?.textContent).toContain("Late thing");
  });

  it("says so for an empty day without a daily note", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.existing = new Set();
    const host = await render();
    expect(readScreen(host)).toEqual([
      "h4: Daily note · November 11, 2026",
      "today-daily-create: Create",
      "journal-stub: 2026-11-11",
      "pv-grouplabel: Appointments",
      "m-hint: No appointments on this day.",
      "pv-grouplabel: Due",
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
      expect(readScreen(host)[0]).toBe("h4: Daily note · November 12, 2026");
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
