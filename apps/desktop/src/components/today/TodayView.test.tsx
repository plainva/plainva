// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PimEventRow, TaskRecord } from "@plainva/core";

/**
 * The desktop's Today view (plan C5, mockup M10), rendered against a vault of
 * its own: the same day the phone's Today screen shows (`TodayScreen.test.tsx`
 * pins that one with the same fixture), laid out in the mockup's two columns.
 * The clock is the test clock's Wednesday, 2026-11-11, 10:30, Europe/Berlin.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", async () => {
  const data = (await import("../../../../../packages/ui/src/locales/en.json")).default;
  const lookup = (key: string): unknown => key.split(".").reduce<unknown>((obj, k) => (obj as Record<string, unknown>)?.[k], data);
  return {
    initReactI18next: { type: "3rdParty", init() {} },
    useTranslation: () => ({
      i18n: { language: "en" },
      t: (key: string, vars?: Record<string, unknown>) => {
        const plural = typeof vars?.count === "number" ? lookup(`${key}_${vars.count === 1 ? "one" : "other"}`) : undefined;
        const value = plural ?? lookup(key) ?? (typeof vars?.defaultValue === "string" ? vars.defaultValue : undefined);
        return Object.entries(vars ?? {}).reduce((text, [k, v]) => (k === "defaultValue" ? text : text.split(`{{${k}}}`).join(String(v))), typeof value === "string" ? value : key);
      },
    }),
  };
});

const at = (iso: string, hh: number, mm = 0) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};
const event = (uid: string, title: string, start: number, allDay = false, location?: string): PimEventRow =>
  ({ accountId: "acc", calendarId: "cal", uid, title, allDay, start: { ts: start }, end: { ts: start + 3_600_000 }, location }) as unknown as PimEventRow;
const checkbox = (ordinal: number, text: string, due: string | null, state: TaskRecord["state"] = "open"): TaskRecord =>
  ({ path: "Projects/Plan.md", title: "Plan", line: ordinal + 2, ordinal, text, state, done: state === "done", due, tags: [], excluded: false, ...(state === "done" ? { completed: "2026-11-11" } : {}) }) as unknown as TaskRecord;

const state = vi.hoisted(() => ({
  events: [] as unknown[],
  tasks: [] as unknown[],
  edited: [] as Array<{ path: string; title: string; editedAt: number }>,
  files: new Map<string, string>(),
  written: [] as Array<{ path: string; text: string }>,
}));

const vault = vi.hoisted(() => ({
  vaultPath: "/vaults/one",
  fileTreeVersion: 0,
  indexer: null,
  triggerFileTreeUpdate: () => undefined,
  vaultAdapter: {
    exists: async (p: string) => state.files.has(p),
    readTextFile: async (p: string) => {
      const text = state.files.get(p);
      if (text === undefined) throw new Error(`missing ${p}`);
      return text;
    },
    writeTextFile: async (p: string, text: string) => { state.files.set(p, text); state.written.push({ path: p, text }); },
  },
  queryService: {
    listNotesModifiedBetween: async (start: number, end: number) => state.edited.filter((n) => n.editedAt >= start && n.editedAt < end),
    getDocumentIcons: async () => new Map(),
    listTasks: async () => state.tasks,
    queryDatabaseFiles: async () => [],
    listNotes: async () => [],
  },
  pimRuntime: {
    cache: {
      listEvents: async (start: number, end: number) => (state.events as PimEventRow[]).filter((e) => e.start.ts < end && e.end.ts > start),
      listAccounts: async () => [{ id: "acc", enabled: true }],
      listCalendars: async () => [{ accountId: "acc", id: "cal", selected: true }],
    },
    worker: { triggerImmediate: async () => undefined },
  },
}));

vi.mock("../../contexts/VaultContext", () => ({ useVault: () => vault }));
vi.mock("../../services/dailyNotes", () => ({ readDailyNoteConfig: async () => ({ folder: "Journal", format: "YYYY-MM-DD", template: "", templateFolder: "Templates", noteType: "" }) }));
vi.mock("../../services/taskDatabase", () => ({ getTaskDatabasePath: async () => null }));
vi.mock("../../hooks/useJournal", () => ({
  readJournalHeading: async () => "Journal",
  useJournalFiles: () => null,
  journalFailureKey: () => "journal.failed",
}));
vi.mock("../../hooks/useCheckboxReminders", () => ({ useCheckboxReminders: () => null }));
vi.mock("../../hooks/useWikiResolver", () => ({ useWikiResolver: () => () => true }));
vi.mock("../../services/fileActions", () => ({ applyIndexChanges: async () => ({ leftBehind: [] }) }));
vi.mock("../../services/openExternal", () => ({ openExternalUrl: async () => undefined }));
vi.mock("../../services/openLink", () => ({ openLink: async () => undefined }));
vi.mock("../journal/JournalCaptureDialog", () => ({
  JournalCaptureDialog: ({ date }: { date: Date }) => <div data-testid="capture-stub">{date.toDateString()}</div>,
}));

const { TodayView } = await import("./TodayView");

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
  state.written = [];
});
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });

async function mount(props: Partial<Parameters<typeof TodayView>[0]> = {}) {
  const handlers = {
    onOpenPath: vi.fn(),
    onOpenDaily: vi.fn(),
    onOpenEvent: vi.fn(),
    onOpenJournal: vi.fn(),
    onOpenTasks: vi.fn(),
    onNewTask: vi.fn(),
    onNewEvent: vi.fn(),
    ...props,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(<TodayView {...handlers} />); });
  await settle();
  return { host, handlers };
}
const all = (host: HTMLElement, testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });

function fullDay() {
  state.events = [
    event("b", "Review", at("2026-11-11", 14)),
    event("a", "Standup", at("2026-11-11", 9), false, "Room 2"),
    event("c", "Conference", at("2026-11-11", 0), true),
    event("d", "Fair", at("2026-11-10", 0), true),
  ];
  // The fair runs three days: the cache returns it for the 11th as well.
  (state.events[3] as { end: { ts: number } }).end = { ts: at("2026-11-13", 0) };
  state.tasks = [
    checkbox(0, "Send draft 📅 2026-11-11", "2026-11-11"),
    checkbox(1, "Late thing 📅 2026-11-09", "2026-11-09"),
    checkbox(2, "Tomorrow thing 📅 2026-11-12", "2026-11-12"),
    checkbox(3, "Finished thing 📅 2026-11-11", "2026-11-11", "done"),
  ];
  state.edited = [
    { path: "Journal/2026-11-11.md", title: "2026-11-11", editedAt: at("2026-11-11", 8) },
    { path: "Projects/Roadmap.md", title: "Roadmap", editedAt: at("2026-11-11", 9, 15) },
    { path: "Old.md", title: "Old", editedAt: at("2026-11-10", 23) },
  ];
  state.files = new Map([
    ["Journal/2026-11-11.md", "# Wednesday\n\n## Journal\n\n- 08:40 Checked the offer\n- 10:15 Sorted screenshots\n"],
    ["Projects/Plan.md", "# Plan\n\n- [ ] Send draft 📅 2026-11-11\n- [ ] Late thing 📅 2026-11-09\n- [ ] Tomorrow thing 📅 2026-11-12\n- [x] Finished thing 📅 2026-11-11 ✅ 2026-11-11\n"],
  ]);
}

describe("the desktop's Today view", () => {
  it("lays the day out as M10 does: the day on the left, what is written about it on the right", async () => {
    fullDay();
    const { host } = await mount();
    expect(text(host.querySelector(".pv-today-title"))).toBe("Today");
    expect(text(all(host, "today-date")[0])).toBe("Wednesday, November 11");
    const left = all(host, "today-col-day")[0]!;
    const right = all(host, "today-col-notes")[0]!;
    expect([...left.querySelectorAll(".pv-grouplabel")].map(text)).toEqual(["Appointments4", "Due2", "Edited on this day"]);
    expect(all(left, "today-event").map(text)).toEqual(["ConferenceAll day", "FairAll day", "Standup09:00 AMRoom 2", "Review02:00 PM"]);
    expect(all(left, "today-task-row").map((r) => `${r.dataset.overdue ?? "-"} ${text(r)}`)).toEqual([
      "true Late thingdue November 9, 2026Plan",
      "- Send draftdue November 11, 2026Plan",
    ]);
    // The edit log leaves the day's own daily note out, and another day's notes.
    expect(all(left, "today-edited").map(text)).toEqual([expect.stringContaining("Roadmap")]);
    // Right: the journal of the day, then its daily note.
    expect(all(right, "journal-entry").map(text)).toEqual([expect.stringContaining("Sorted screenshots"), expect.stringContaining("Checked the offer")]);
    expect(text(all(right, "today-daily")[0])).toContain("Journal/2026-11-11");
    expect(all(right, "today-daily-open")).toHaveLength(1);
  });

  it("says so for an empty day without a daily note, section by section", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.files = new Map();
    const { host } = await mount();
    expect(text(all(host, "today-events-empty")[0])).toBe("No appointments on this day.New event");
    expect(text(all(host, "today-due-empty")[0])).toBe("Nothing due on this day.");
    expect(text(all(host, "today-edited-empty")[0])).toBe("Nothing was edited on this day.");
    expect(all(host, "today-daily-create")).toHaveLength(1);
  });

  it("moves through the days with the arrows; late tasks stay on today", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await click(all(host, "today-next")[0]!);
    await settle();
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-12");
    expect(text(all(host, "today-date")[0])).toBe("Thursday, November 12");
    expect(all(host, "today-task-row").map(text)).toEqual([expect.stringContaining("Tomorrow thing")]);
    expect(all(host, "today-event").map(text)).toEqual([expect.stringContaining("Fair")]);
    // An appointment opens on the day the view shows, not on today.
    await click(all(host, "today-event")[0]!);
    expect(handlers.onOpenEvent).toHaveBeenCalledWith("2026-11-12", expect.objectContaining({ uid: "d" }));
    expect(all(host, "today-daily-create")).toHaveLength(1);
    await click(all(host, "today-prev")[0]!);
    await click(all(host, "today-prev")[0]!);
    await settle();
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-10");
    expect(all(host, "today-task-row")).toHaveLength(0);
  });

  it("ticks a checkbox in its note, opens a task at its line, and hands an appointment to the calendar", async () => {
    fullDay();
    const { host, handlers } = await mount();
    const send = all(host, "today-task-row").find((r) => text(r).startsWith("Send draft"))!;
    await click(send.querySelector('[data-testid="today-task-toggle"]')!);
    await settle();
    expect(state.files.get("Projects/Plan.md")).toMatch(/- \[x\] Send draft 📅 2026-11-11 ✅ 2026-11-11/);
    await click(send);
    expect(handlers.onOpenPath).toHaveBeenCalledWith("Projects/Plan.md", false);
    await click(all(host, "today-event").find((r) => text(r).startsWith("Standup"))!);
    expect(handlers.onOpenEvent).toHaveBeenCalledWith("2026-11-11", expect.objectContaining({ uid: "a", start: { ts: at("2026-11-11", 9) } }));
  });

  it("offers each row's menu by right click and by keyboard, built from the shared row actions", async () => {
    fullDay();
    const { host } = await mount();
    const late = all(host, "today-task-row").find((r) => text(r).startsWith("Late thing"))!;
    await act(async () => { late.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 })); });
    const ids = [...document.querySelectorAll<HTMLElement>('[data-testid^="today-ctx-"]')].map((el) => el.dataset.testid);
    expect(ids).toEqual(["today-ctx-open", "today-ctx-toggle", "today-ctx-due", "today-ctx-priority", "today-ctx-state"]);
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-ctx-state"]')!.click(); });
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-state-progress"]')!.click(); });
    await settle();
    expect(state.files.get("Projects/Plan.md")).toContain("- [/] Late thing");
  });

  it("makes new things for the day it shows, from the one catalog", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await click(all(host, "today-next")[0]!);
    await click(all(host, "today-new")[0]!);
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map(text);
    expect(labels).toEqual(["Journal entry", "Daily Note", "+ New task", "New event"]);
    await act(async () => { ([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => text(el) === "New event")!).click(); });
    expect(handlers.onNewEvent).toHaveBeenCalledWith("2026-11-12");
  });
});
