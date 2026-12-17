// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PimEventRow, TaskRecord } from "@plainva/core";
import { NOTE_BUDGET, setNoteBudget } from "@plainva/core";
import { pendingEventWrites, setDayBoundary, setPlaceProvider, setPlaceStampEnabled } from "@plainva/ui";

/**
 * The desktop's Today view (plan C5), built after mockup M10 (maintainer, 2026-12-01): rendered against a vault of
 * its own. The clock is the test clock's Wednesday, 2026-11-11, 10:30, Europe/Berlin.
 *
 * What the user guide says the view does has a test here, each possibility on its own (review of c5, round 1); and
 * every action and section is tried on a day that is NOT today, checking that exactly that day arrives.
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
  captured: [] as Array<{ text: string; task: boolean; date?: Date; at?: Date }>,
  captureHold: null as Promise<void> | null,
  captureFails: false,
  deleted: [] as string[][],
  taskDatabase: null as string | null,
  dbRows: [] as Array<Record<string, unknown>>,
  toggled: [] as unknown[],
  editsAsked: [] as Array<[number, number]>,
  colors: {} as Record<string, string>,
}));

function makeVault(name: string) {
  return {
    vaultPath: `/vaults/${name}`,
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
      writeTextFile: async (p: string, text: string) => {
        state.files.set(p, text);
        // The index follows the note: a ticked checkbox is done.
        state.tasks = (state.tasks as TaskRecord[]).map((t) => (t.path === p && text.includes(`- [x] ${t.text}`) ? ({ ...t, state: "done", done: true } as TaskRecord) : t));
      },
    },
    queryService: {
      listNotesModifiedBetween: async (start: number, end: number) => {
        state.editsAsked.push([start, end]);
        return state.edited.filter((n) => n.editedAt >= start && n.editedAt < end);
      },
      getDocumentIcons: async () => new Map(),
      listTasks: async () => state.tasks,
      queryDatabaseFiles: async () => state.dbRows,
      listNotes: async () => [],
    },
    pimRuntime: {
      cache: {
        listEvents: async (start: number, end: number) => (state.events as PimEventRow[]).filter((e) => e.start.ts < end && e.end.ts > start),
        listAccounts: async () => [{ id: "acc", enabled: true }],
        listCalendars: async () => [{ accountId: "acc", id: "cal", selected: true, color: "#2a9d8f" }],
      },
      worker: { triggerImmediate: async () => undefined },
    },
  };
}
const vaultRef = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("../../contexts/VaultContext", () => ({ useVault: () => vaultRef.current, attachmentFolderKey: (v: string) => `attachments_${v}` }));
vi.mock("../../services/dailyNotes", () => ({ readDailyNoteConfig: async () => ({ folder: "Journal", format: "YYYY-MM-DD", template: "", templateFolder: "Templates", noteType: "" }) }));
vi.mock("../../services/taskDatabase", () => ({ getTaskDatabasePath: async () => state.taskDatabase }));
vi.mock("../../services/pim/calendarColors", () => ({ loadCalendarColors: async () => state.colors }));
vi.mock("../../services/settingsStore", () => ({ getSettingsStore: async () => ({ get: async () => null }) }));
vi.mock("../../services/cascadeDelete", () => ({ requestCascadeDelete: async (req: { paths: string[] }) => { state.deleted.push(req.paths); return true; } }));
vi.mock("../../services/taskCompletion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/taskCompletion")>();
  return {
    ...actual,
    toggleTaskDone: async (deps: unknown, path: string, done: boolean) => { state.toggled.push({ deps, path, done }); return {}; },
  };
});
vi.mock("../../hooks/useJournal", () => ({
  readJournalHeading: async () => "Journal",
  useJournalFiles: () => null,
  journalFailureKey: () => "journal.failed",
  useJournalCapture: () => fakeCapture,
  // Today's line binds its capture at Enter (N7); here the same played write, bound to the test's vault.
  useJournalCaptureHere: () => () => ({ vaultPath: "/vaults/one", capture: fakeCapture }),
}));
async function fakeCapture(input: { text: string; task: boolean; date?: Date; at?: Date }) {
  state.captured.push(input);
  // A write can be held on its way (`captureHold`) and can fail (`captureFails`: nothing was written).
  if (state.captureHold) await state.captureHold;
  return state.captureFails ? null : { path: "x", entry: {} };
}
vi.mock("../../hooks/useCheckboxReminders", () => ({ useCheckboxReminders: () => null }));
vi.mock("../../hooks/useWikiResolver", () => ({ useWikiResolver: () => () => true }));
vi.mock("../../services/fileActions", () => ({ applyIndexChanges: async () => ({ leftBehind: [] }) }));
vi.mock("../../services/openExternal", () => ({ openExternalUrl: async () => undefined }));
vi.mock("../../services/openLink", () => ({ openLink: async () => undefined }));

const { TodayView } = await import("./TodayView");

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
beforeEach(() => {
  vaultRef.current = makeVault("one");
  state.captured = [];
  state.captureHold = null;
  state.captureFails = false;
  state.deleted = [];
  state.toggled = [];
  state.editsAsked = [];
  state.taskDatabase = null;
  state.dbRows = [];
  state.colors = {};
});
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
  pendingEventWrites.clear();
  vi.useRealTimers();
});
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });

async function mount(props: Partial<Parameters<typeof TodayView>[0]> = {}) {
  const handlers = {
    onOpenPath: vi.fn(),
    onOpenInSplit: vi.fn(),
    onOpenDaily: vi.fn(),
    onOpenEvent: vi.fn(),
    onOpenJournal: vi.fn(),
    onNewEvent: vi.fn(),
    onHandoverTask: vi.fn(),
    ...props,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const render = () => act(async () => { root.render(<TodayView {...handlers} />); });
  await render();
  await settle();
  return { host, handlers, render };
}
const all = (host: ParentNode, testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const menu = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 })); });
const menuIds = (prefix: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid^="${prefix}"]`)].map((el) => el.dataset.testid);
async function type(input: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (input: HTMLElement) => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
async function goToNextDay(host: HTMLElement) {
  await click(all(host, "today-next")[0]!);
  await settle();
}

function fullDay() {
  state.events = [
    event("b", "Review", at("2026-11-11", 14)),
    event("a", "Standup", at("2026-11-11", 9), false, "Room 2"),
    event("c", "Conference", at("2026-11-11", 0), true),
    event("d", "Fair", at("2026-11-10", 0), true),
    // Two occurrences of one series on the 12th.
    event("s", "Series", at("2026-11-12", 18)),
    event("s", "Series", at("2026-11-12", 20)),
  ];
  // The fair runs three days: the cache returns it for the 11th and 12th as well.
  (state.events[3] as { end: { ts: number } }).end = { ts: at("2026-11-13", 0) };
  state.tasks = [
    checkbox(0, "Send draft 📅 2026-11-11", "2026-11-11"),
    checkbox(1, "Late thing 📅 2026-11-09", "2026-11-09"),
    checkbox(2, "Tomorrow thing 📅 2026-11-12", "2026-11-12"),
    checkbox(3, "Finished thing 📅 2026-11-11", "2026-11-11", "done"),
  ];
  (state.tasks[0] as { dueTime?: string }).dueTime = "12:00";
  state.edited = [
    { path: "Journal/2026-11-11.md", title: "2026-11-11", editedAt: at("2026-11-11", 8) },
    { path: "Projects/Roadmap.md", title: "Roadmap", editedAt: at("2026-11-11", 9, 15) },
    { path: "Ideas.md", title: "Ideas", editedAt: at("2026-11-11", 9, 0) },
    { path: "Old.md", title: "Old", editedAt: at("2026-11-10", 23) },
    { path: "Next.md", title: "Next", editedAt: at("2026-11-12", 10) },
  ];
  state.files = new Map([
    ["Journal/2026-11-11.md", "# Wednesday\n\n## Journal\n\n- 10:15 Sorted screenshots\n- 08:40 Checked the offer\n"],
    ["Journal/2026-11-12.md", "# Thursday\n\n## Journal\n\n- 07:30 Train was late\n"],
    ["Projects/Plan.md", "# Plan\n\n- [ ] Send draft 📅 2026-11-11\n- [ ] Late thing 📅 2026-11-09\n- [ ] Tomorrow thing 📅 2026-11-12\n- [x] Finished thing 📅 2026-11-11 ✅ 2026-11-11\n"],
  ]);
}

describe("the desktop's Today view, as mockup D draws it (plan \"Heute als Tagesstrom\")", () => {
  it("draws the day as one stream, what has no time beside it, the daily note and the edited notes", async () => {
    fullDay();
    const { host } = await mount();
    expect(text(host.querySelector(".pv-today-kicker"))).toBe("Today");
    expect(text(all(host, "today-date")[0])).toBe("Wednesday, November 11");
    expect(text(all(host, "today-new")[0])).toBe("Entry");
    // The week of the day: seven days, the shown one pressed.
    const week = [...all(host, "today-week")[0]!.querySelectorAll<HTMLButtonElement>("button")];
    expect(week).toHaveLength(7);
    expect(week.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.day)).toEqual(["2026-11-11"]);
    // A dot under exactly the days that have a daily note (the fixture has the 11th and the 12th).
    await settle();
    expect(week.filter((b) => !b.querySelector(".pv-weekbar-dot")!.classList.contains("pv-weekbar-dot--off")).map((b) => b.dataset.day)).toEqual(["2026-11-11", "2026-11-12"]);
    // The stream: all day first, then the clock; at 10:30 the place of now stands after what began before it.
    const list = all(host, "today-stream-list-list")[0]!;
    const rows = [...list.children] as HTMLElement[];
    expect(rows.map((r) => r.dataset.testid)).toEqual(["today-event", "today-event", "journal-entry", "today-event", "journal-entry", "day-stream-now", "today-task-row", "today-event"]);
    expect(all(list, "today-event").map(text)).toEqual(["All dayConference", "All dayFair", "09:00Standupuntil 10:00 · Room 2", "14:00Reviewuntil 15:00"]);
    expect(all(list, "journal-entry").map(text)).toEqual(["08:40Checked the offer", "10:15Sorted screenshots"]);
    expect(all(list, "today-task-row").map(text)).toEqual(["12:00Send draftTask · due"]);
    expect(rows.map((r) => r.dataset.phase ?? "-")).toEqual(["allDay", "allDay", "past", "past", "past", "-", "upcoming", "upcoming"]);
    // The calendar's colour tints the appointment's node.
    expect(all(list, "today-event")[2]!.querySelector<HTMLElement>(".pv-daystream-dot")!.style.getPropertyValue("--evt-color")).toBe("#2a9d8f");
    // At the place of now: the clock and the capture line.
    const now = all(list, "day-stream-now")[0]!;
    expect(text(now.querySelector(".pv-daystream-time"))).toBe("10:30");
    expect(all(now, "today-capture-input")).toHaveLength(1);
    expect(all(host, "today-capture-input")).toHaveLength(1);
    // Spoken as "time, kind: title" with its state.
    expect(all(list, "journal-entry")[0]!.querySelector(".pv-daystream-body")!.getAttribute("aria-label")).toBe("08:40, Journal entry: Checked the offer, past");
    // Beside it: what has no time — here only what is late, with its date as a warning tag and the count.
    const side = all(host, "today-side")[0]!;
    expect(text(side.querySelector(".pv-grouplabel"))).toBe("No set time1");
    const late = all(side, "today-task-row");
    expect(late.map((r) => `${r.dataset.overdue ?? "-"} ${text(r)}`)).toEqual(["true Late thingsince Nov 9"]);
    expect(late[0]!.querySelector(".pv-dayline-tag--warning")).not.toBeNull();
    // The daily note's card: its name, "Open", and what the note says beyond its journal (here: nothing yet).
    expect(text(all(side, "today-daily")[0])).toBe("Daily note");
    expect(all(side, "today-daily-open")).toHaveLength(1);
    await settle();
    expect(text(all(side, "today-daily-excerpt")[0])).toBe("The daily note is still empty.");
    // Edited: chips, without the day's own daily note and without another day's notes.
    expect(all(side, "today-edited").map(text)).toEqual(["Roadmap", "Ideas"]);
  });

  it("says so for an empty day without a daily note, every zone on its own", async () => {
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.files = new Map();
    const { host } = await mount();
    expect(text(all(host, "today-stream-empty")[0])).toBe("Nothing with a time on this day.");
    expect(text(all(host, "today-due-empty")[0])).toBe("Nothing due on this day.");
    expect(text(all(host, "today-edited-empty")[0])).toBe("Nothing was edited on this day.");
    expect(text(all(host, "today-daily-excerpt")[0])).toBe("No daily note for this day yet.");
    expect(all(host, "today-daily-create")).toHaveLength(1);
    // The capture line still stands at the place of now.
    expect(all(all(host, "day-stream-now")[0]!, "today-capture-input")).toHaveLength(1);
  });

  it("puts the capture line under the last line on another day, without a place of now", async () => {
    fullDay();
    const { host } = await mount();
    await goToNextDay(host);
    // Over the date the day in a word the app already has, on the day after today; over any other day none.
    expect(text(all(host, "today-kicker")[0])).toBe("Tomorrow");
    expect(all(host, "day-stream-now")).toHaveLength(0);
    const list = all(host, "today-stream-list-list")[0]!;
    const last = list.lastElementChild as HTMLElement;
    expect(last.dataset.testid).toBe("day-stream-write");
    expect(all(last, "today-capture-input")).toHaveLength(1);
    expect([...list.children].every((r) => (r as HTMLElement).dataset.phase === undefined || (r as HTMLElement).dataset.phase === "plain" || (r as HTMLElement).dataset.phase === "allDay")).toBe(true);
    await goToNextDay(host);
    expect(all(host, "today-kicker")).toHaveLength(0);
    expect(text(host.querySelector("h2"))).toBe("Today");
  });
});

describe("the capture line, at rest and open (M10)", () => {
  const parts = (host: HTMLElement) => ["today-capture-time", "today-capture-target", "today-capture-task", "voice-memo", "today-capture-handover"].filter((id) => all(host, id).length > 0);

  it("is only the field at rest, and the whole capture form while it has the focus", async () => {
    fullDay();
    const { host } = await mount();
    const line = () => all(host, "today-capture")[0]!;
    expect(line().dataset.resting).toBe("true");
    expect(parts(host)).toEqual([]);
    expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).placeholder).toBe("What is on your mind?");
    // Nothing behind the field can be reached at rest: the field is the line's only control.
    expect(all(host, "today-capture-line")[0]!.querySelectorAll("button, [tabindex], textarea, input").length).toBe(1);
    await act(async () => { (all(host, "today-capture-input")[0] as HTMLTextAreaElement).focus(); });
    expect(line().dataset.resting).toBeUndefined();
    expect(parts(host)).toEqual(["today-capture-time", "today-capture-target", "today-capture-task", "voice-memo", "today-capture-handover"]);
    // The focus moving on to a part of the line keeps it open; leaving the line with nothing in it folds it.
    await act(async () => { all(host, "today-capture-task")[0]!.focus(); });
    expect(line().dataset.resting).toBeUndefined();
    await act(async () => { all(host, "today-prev")[0]!.focus(); });
    expect(line().dataset.resting).toBe("true");
  });

  it("stays open while it holds text or the task chip, without the focus", async () => {
    fullDay();
    const { host } = await mount();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await click(all(host, "today-capture-task")[0]!);
    await act(async () => { all(host, "today-prev")[0]!.focus(); });
    expect(all(host, "today-capture")[0]!.dataset.resting).toBeUndefined();
    await click(all(host, "today-capture-task")[0]!);
    await act(async () => { input.focus(); });
    await type(input, "Half a thought");
    await act(async () => { all(host, "today-prev")[0]!.focus(); });
    expect(all(host, "today-capture")[0]!.dataset.resting).toBeUndefined();
    expect(parts(host)).toContain("today-capture-target");
  });

  it("\"Entry\" puts the focus into the field and so opens the line", async () => {
    fullDay();
    const { host } = await mount();
    await click(all(host, "today-new")[0]!);
    expect(document.activeElement).toBe(all(host, "today-capture-input")[0]);
    expect(all(host, "today-capture")[0]!.dataset.resting).toBeUndefined();
  });
});

describe("typed text never goes unasked (c5 review, round 2, S-3)", () => {
  it("holds the line's text and a changed edit for the Today tab — the chip alone and whitespace hold nothing", async () => {
    fullDay();
    const { holdsWorkAt } = await import("../../services/windowCloseGuard");
    const { host } = await mount();
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Half a thought");
    expect(holdsWorkAt(["plainva://today"])).toBe(true);
    await type(input, "");
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    // Only spaces lose nothing (round 3, O13); the chip without text loses nothing typed (round 3, H-1).
    await type(input, "   ");
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    await type(input, "");
    await click(all(host, "today-capture-task")[0]!);
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    await click(all(host, "today-capture-task")[0]!);
    // An entry opened for editing holds nothing until it is changed.
    await menu(all(host, "journal-entry")[0]!);
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="journal-ctx-edit"]')!.click(); });
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    const edit = all(host, "journal-edit-input")[0] as HTMLTextAreaElement;
    const original = edit.value;
    // Whitespace around the text is trimmed by the save: no change (round 3, rule 3).
    await type(edit, `${original}  `);
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    await type(edit, original);
    // In an edit, the chip IS a change: the entry would be written differently (round 3, O20).
    await click(all(host, "journal-edit-task")[0]!);
    expect(holdsWorkAt(["plainva://today"])).toBe(true);
    await click(all(host, "journal-edit-task")[0]!);
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    await type(edit, "Checked the offer twice");
    expect(holdsWorkAt(["plainva://today"])).toBe(true);
  });

  it("a place being stamped keeps the line open, and the place takes the day as typing does", async () => {
    fullDay();
    let answerPlace: (p: { latitude: number; longitude: number }) => void = () => undefined;
    setPlaceStampEnabled(true);
    setPlaceProvider(() => new Promise((resolve) => { answerPlace = resolve; }));
    try {
      const { host } = await mount();
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      await click(all(host, "place-stamp-add")[0]!);
      await act(async () => { all(host, "today-prev")[0]!.focus(); });
      // Nothing typed yet, the focus gone: the stamp still running holds the line open (round 3, O24).
      expect(all(host, "today-capture")[0]!.dataset.resting).toBeUndefined();
      await act(async () => { answerPlace({ latitude: 52.52, longitude: 13.405 }); });
      await settle();
      expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).value).toContain("📍");
      // The place began the text on Wednesday: moving on keeps it there and says so (round 3, O15).
      await goToNextDay(host);
      expect(text(all(host, "today-capture-elsewhere")[0])).toContain("2026-11-11");
    } finally {
      setPlaceProvider(null);
      setPlaceStampEnabled(false);
    }
  });

  it("describes the field by its hint at rest too, for a screen reader", async () => {
    fullDay();
    const { host } = await mount();
    expect(all(host, "today-capture")[0]!.dataset.resting).toBe("true");
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    const id = input.getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id!)?.textContent?.trim()).toBeTruthy();
  });
});

describe("the capture line while a write is on its way (review of the day stream, round 2)", () => {
  const gate = () => {
    let open!: () => void;
    state.captureHold = new Promise<void>((resolve) => { open = resolve; });
    return () => act(async () => { open(); await new Promise((r) => setTimeout(r, 0)); });
  };

  it("writes entries one after the other, in the order they were typed", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    for (const text of ["Eins", "Zwei", "Drei"]) {
      await type(input, text);
      await enter(input);
    }
    // The first is on its way; the others wait in the line's chain and have not started.
    expect(state.captured.map((c) => c.text)).toEqual(["Eins"]);
    expect(input.value).toBe("");
    await release();
    await settle();
    expect(state.captured.map((c) => c.text)).toEqual(["Eins", "Zwei", "Drei"]);
  });

  it("hands each entry the moment of its Enter, however long it waits in the chain (follow-up review, N2)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Eins");
    await enter(input);
    await type(input, "Zwei");
    const before = Date.now();
    await enter(input);
    const after = Date.now();
    // The second waits behind the first; its write starts only after a while.
    await new Promise((r) => setTimeout(r, 40));
    const released = Date.now();
    await release();
    await settle();
    const second = state.captured.find((c) => c.text === "Zwei")!;
    expect(second.at!.getTime()).toBeGreaterThanOrEqual(before);
    expect(second.at!.getTime()).toBeLessThanOrEqual(after);
    expect(second.at!.getTime()).toBeLessThan(released);
  });

  it("is waited for when the window or the app goes, as every write still to come, up to the deadline (follow-up review, N8)", async () => {
    fullDay();
    const { settleBeforeLeaving } = await import("../../services/beforeLeaving");
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    for (const text of ["Eins", "Zwei"]) {
      await type(input, text);
      await enter(input);
    }
    // A write that does not come back within the deadline: the way out goes, and says it was cut short.
    let first: string | undefined;
    await act(async () => { first = await settleBeforeLeaving(150); });
    expect(first).toBe("cut");
    // Writes that come back in time are all waited for, the one on its way and the one behind it.
    let second: string | undefined;
    await act(async () => {
      const settled = settleBeforeLeaving(3_000);
      setTimeout(() => void release(), 30);
      second = await settled;
    });
    expect(second).toBe("settled");
    expect(state.captured.map((c) => c.text)).toEqual(["Eins", "Zwei"]);
  });

  it("joins the way out for each entry while it is on its way, and leaves it once written or failed (follow-up review 2, F3)", async () => {
    fullDay();
    const { BEFORE_LEAVING_EVENT } = await import("../../services/beforeLeaving");
    let joined = 0;
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    const added = vi.spyOn(window, "addEventListener").mockImplementation((type: string, ...rest: unknown[]) => {
      if (type === BEFORE_LEAVING_EVENT) joined++;
      return (add as (...a: unknown[]) => void)(type, ...rest);
    });
    const removed = vi.spyOn(window, "removeEventListener").mockImplementation((type: string, ...rest: unknown[]) => {
      if (type === BEFORE_LEAVING_EVENT) joined--;
      return (remove as (...a: unknown[]) => void)(type, ...rest);
    });
    try {
      const { host } = await mount();
      const before = joined;
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      // Written: joined while on its way, gone after.
      let release = gate();
      await type(input, "Eins");
      await enter(input);
      expect(joined).toBe(before + 1);
      await release();
      await settle();
      expect(joined).toBe(before);
      // Failed: the same.
      release = gate();
      state.captureFails = true;
      await type(input, "Zwei");
      await enter(input);
      expect(joined).toBe(before + 1);
      await release();
      await settle();
      expect(joined).toBe(before);
    } finally {
      added.mockRestore();
      removed.mockRestore();
    }
  });

  describe("a write that fails after the line is gone is never lost (follow-up review 3, FA)", () => {
    const claim = async () => (await (await import("../../services/capturesOnTheWay")).capturesOnTheWay().claimOnTheWay("/vaults/one", false)).map((e) => `${e.text}${e.task ? " (task)" : ""}`);
    /** The texts kept outside the line for a vault, one key per entry. */
    const kept = (vault: string) => Object.keys(localStorage)
      .filter((k) => k.startsWith(`plainva-captures-on-the-way-${encodeURIComponent(vault)}:`))
      .map((k) => (JSON.parse(localStorage.getItem(k)!) as { text: string }).text);
    afterEach(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("plainva-captures-on-the-way-")) localStorage.removeItem(k); });

    it("Today's tab closed: the text comes back to the window of its vault", async () => {
      fullDay();
      const { host } = await mount();
      const release = gate();
      state.captureFails = true;
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      await type(input, "Weg mit dem Tab");
      await enter(input);
      // The tab closes while the entry is on its way: the line is taken down.
      const { root } = mounted[mounted.length - 1]!;
      act(() => root.unmount());
      await release();
      await settle();
      expect(await claim()).toEqual(["Weg mit dem Tab"]);
    });

    it("the window or the app going: the text comes back although the line is still drawn while it waits", async () => {
      fullDay();
      const { settleBeforeLeaving } = await import("../../services/beforeLeaving");
      const { host } = await mount();
      const release = gate();
      state.captureFails = true;
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      await type(input, "Beim Beenden");
      await act(async () => { (all(host, "today-capture-task")[0] as HTMLElement).click(); });
      await act(async () => { input.focus(); });
      await enter(input);
      await act(async () => {
        const going = settleBeforeLeaving(3_000);
        setTimeout(() => void release(), 20);
        await going;
      });
      await settle();
      // Not into a field that goes with the window: kept outside it, with its kind, for the next start.
      expect(input.value).toBe("");
      expect(await claim()).toEqual(["Beim Beenden (task)"]);
    });

    it("the window's storage refuses the copy at Enter (quota): the entry is still written (second review of nachzug-5a, S2)", async () => {
      fullDay();
      const { host } = await mount();
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      const real = Storage.prototype.setItem;
      const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
        if (k.startsWith("plainva-captures-on-the-way-")) throw new DOMException("full", "QuotaExceededError");
        return real.call(this, k, v);
      });
      try {
        const release = gate();
        await type(input, "Bei voller Ablage");
        await enter(input);
        expect(kept("/vaults/one")).toEqual([]);
        await release();
        await settle();
      } finally {
        refuse.mockRestore();
      }
      expect(state.captured.map((c) => c.text)).toEqual(["Bei voller Ablage"]);
      expect(input.value).toBe("");
    });

    it("with the line still there the text goes back into its field, and nothing is kept outside it; a written one neither", async () => {
      fullDay();
      const { host } = await mount();
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      let release = gate();
      await type(input, "Geschrieben");
      await enter(input);
      expect(kept("/vaults/one")).toEqual(["Geschrieben"]);
      await release();
      await settle();
      expect(kept("/vaults/one")).toEqual([]);
      release = gate();
      state.captureFails = true;
      await type(input, "Zurück ins Feld");
      await enter(input);
      await release();
      await settle();
      expect(input.value).toBe("Zurück ins Feld");
      expect(kept("/vaults/one")).toEqual([]);
    });
  });

  it("keeps the field enabled and focused while it writes, so the next entry can be typed at once (review, round 2, M25)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Eins");
    await enter(input);
    // A field locked for the write loses the focus in WebKit and drops the first letters of the next entry (F14).
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(false);
    expect(input.getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).toBe(input);
    await type(input, "Zwei");
    expect(input.value).toBe("Zwei");
    await release();
    await settle();
  });

  it("draws entries on their way as waiting rows right before the line, in typed order, until they are written (F7)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    for (const text of ["Eins", "Zwei"]) {
      await type(input, text);
      await enter(input);
    }
    const order = () => [...host.querySelectorAll<HTMLElement>("[data-testid='today-stream-list-list'] > li")].map((li) => li.dataset.testid);
    const now = order().indexOf("day-stream-now");
    expect(order().slice(now - 2, now)).toEqual(["day-stream-waiting", "day-stream-waiting"]);
    const waiting = all(host, "day-stream-waiting");
    expect(waiting.map((li) => li.querySelector(".pv-daystream-title")!.textContent)).toEqual(["Eins", "Zwei"]);
    expect(waiting.map((li) => li.querySelector(".pv-daystream-sub")!.textContent)).toEqual(["Saving...", "Saving..."]);
    // No action on a waiting row: no button, nothing to focus.
    expect(waiting.some((li) => li.querySelector("[role='button'],button,[tabindex]") !== null)).toBe(false);
    // Said once for all that wait, not once for each.
    expect(text(all(host, "day-stream-status")[0])).toBe("Saving...");
    expect(document.activeElement).toBe(input);
    // Both land in the note; the day's next read shows them as lines of the stream, and the waiting rows are gone.
    state.files.set("Journal/2026-11-11.md", `${state.files.get("Journal/2026-11-11.md")!}- 10:30 Eins\n- 10:30 Zwei\n`);
    await release();
    await settle();
    expect(all(host, "day-stream-waiting")).toHaveLength(0);
    expect(text(all(host, "day-stream-status")[0])).toBe("");
    expect(text(host.querySelector("[data-testid='today-stream-list-list']"))).toContain("Eins");
    expect(text(host.querySelector("[data-testid='today-stream-list-list']"))).toContain("Zwei");
  });

  it("keeps a written entry's waiting row until the day's line stands: never neither (follow-up review, N3, W2b)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Eins");
    await enter(input);
    const stream = () => host.querySelector("[data-testid='today-stream-list-list']")!;
    const shown = () => {
      const waiting = all(host, "day-stream-waiting").some((li) => li.textContent?.includes("Eins"));
      const line = [...stream().querySelectorAll("li")].some((li) => li.dataset.testid !== "day-stream-waiting" && li.dataset.testid !== "day-stream-now" && (li.textContent ?? "").includes("Eins"));
      return `${waiting ? "row" : ""}${line ? "line" : ""}`;
    };
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(shown()));
    watch.observe(host, { childList: true, subtree: true, characterData: true });
    state.files.set("Journal/2026-11-11.md", `${state.files.get("Journal/2026-11-11.md")!}- 10:30 Eins\n`);
    await release();
    await settle();
    watch.disconnect();
    expect(shown()).toBe("line");
    // Every drawing in between had the entry in one place at least, and never twice.
    expect(seen.filter((at) => at === "" || at === "rowline")).toEqual([]);
  });

  it("draws a waiting task with its open box and names it a task (follow-up review, N4)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Anrufen");
    await act(async () => { (all(host, "today-capture-task")[0] as HTMLElement).click(); });
    await act(async () => { input.focus(); });
    await enter(input);
    const [row] = all(host, "day-stream-waiting");
    expect(row!.querySelector(".pv-taskbox-face[data-state='open']")).not.toBeNull();
    expect(row!.getAttribute("aria-label")).toMatch(/, Task: Anrufen, Saving\.\.\.$/);
    await release();
    await settle();
  });

  it("shows a waiting row only on the day it was typed for (follow-up review, N3, W7)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Für den elften");
    await enter(input);
    expect(all(host, "day-stream-waiting")).toHaveLength(1);
    await act(async () => { (all(host, "today-next")[0] as HTMLElement).click(); });
    await settle();
    expect(host.querySelector("[data-testid='today-view']")?.getAttribute("data-day")).toBe("2026-11-12");
    expect(all(host, "day-stream-waiting")).toHaveLength(0);
    await act(async () => { (all(host, "today-prev")[0] as HTMLElement).click(); });
    await settle();
    expect(all(host, "day-stream-waiting")).toHaveLength(1);
    await release();
    await settle();
  });

  it("takes a failed entry's waiting row out as its text comes back into the field (F7)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    state.captureFails = true;
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Alt");
    await enter(input);
    expect(all(host, "day-stream-waiting")).toHaveLength(1);
    // Every drawing after the release has the text in exactly one place: the row or the field.
    const seen: string[] = [];
    const watch = new MutationObserver(() => seen.push(`${all(host, "day-stream-waiting").length}:${input.value}`));
    watch.observe(host, { childList: true, subtree: true, characterData: true, attributes: true });
    await release();
    await settle();
    watch.disconnect();
    expect(all(host, "day-stream-waiting")).toHaveLength(0);
    expect(input.value).toBe("Alt");
    expect(seen.filter((at) => at === "1:Alt" || at === "0:")).toEqual([]);
  });

  it("asks about what stands in the field, never about entries on their way — and says they still land (follow-up review, N7)", async () => {
    fullDay();
    const { holdsWorkAt, holdWindowClose, askHeldWorkAt, resetWindowCloseGuardForTest } = await import("../../services/windowCloseGuard");
    const { registerDiscardQuestion } = await import("@plainva/ui");
    const { desktopDiscardHost } = await import("../../services/discardQuestion");
    const asked: string[] = [];
    resetWindowCloseGuardForTest();
    registerDiscardQuestion({ ask: async (message) => { asked.push(message); return false; }, hold: (question, scope) => holdWindowClose(question, scope?.path) });
    try {
      const { host } = await mount();
      const release = gate();
      const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
      await act(async () => { input.focus(); });
      for (const text of ["Eins", "Zwei"]) {
        await type(input, text);
        await enter(input);
      }
      // (a) Only entries on their way, the field empty: nothing to ask — they are written whatever the answer.
      expect(input.value).toBe("");
      expect(holdsWorkAt(["plainva://today"])).toBe(false);
      // (b) Text in the field as well: the question stays, and says that the waiting entries still land.
      await type(input, "Noch im Feld");
      expect(holdsWorkAt(["plainva://today"])).toBe(true);
      await act(async () => { await askHeldWorkAt(["plainva://today"]); });
      expect(asked[asked.length - 1]).toBe("The text in the field will not be saved. The 2 entries being saved are not affected.");
      await release();
      await settle();
      // (c) Only text in the field: the question as before.
      await act(async () => { await askHeldWorkAt(["plainva://today"]); });
      expect(asked[asked.length - 1]).toBe("What you entered here will not be saved.");
    } finally {
      resetWindowCloseGuardForTest();
      registerDiscardQuestion(desktopDiscardHost);
    }
  });

  it("gives a text that could not be written back in front of what was typed since — nothing is lost (a deliberate choice)", async () => {
    fullDay();
    const { host } = await mount();
    const release = gate();
    state.captureFails = true;
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "Alt");
    await enter(input);
    await type(input, "Neu");
    await release();
    await settle();
    expect(input.value).toBe("Alt\nNeu");
  });
});

describe("the capture dialog", () => {
  it("holds what is typed in it for the window, so closing the window or the vault asks", async () => {
    fullDay();
    const { holdsUnsavedWork } = await import("../../services/windowCloseGuard");
    const { JournalCaptureDialog } = await import("../journal/JournalCaptureDialog");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push({ root, host });
    await act(async () => { root.render(<JournalCaptureDialog onClose={() => undefined} />); });
    await settle();
    expect(holdsUnsavedWork()).toBe(false);
    await type(document.querySelector<HTMLTextAreaElement>('[data-testid="journal-capture-input"]')!, "A thought");
    expect(holdsUnsavedWork()).toBe(true);
  });
});

describe("the day it shows arrives everywhere — tried on a day that is not today", () => {
  it("lists that day's appointments, due tasks, edited notes and journal, and its daily note", async () => {
    fullDay();
    const { host } = await mount();
    await goToNextDay(host);
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-12");
    expect(text(all(host, "today-date")[0])).toBe("Thursday, November 12");
    expect(all(host, "today-event").map(text)).toEqual(["All dayFair", "18:00Seriesuntil 19:00", "20:00Seriesuntil 21:00"]);
    // What is late stays on today; only that day's tasks show.
    expect(all(host, "today-task-row").map(text)).toEqual(["Tomorrow thing"]);
    expect(text(all(host, "today-edited-line")[0])).toBe("Next");
    expect(state.editsAsked[state.editsAsked.length - 1]).toEqual([at("2026-11-12", 0), at("2026-11-13", 0)]);
    expect(all(host, "journal-entry").map(text)).toEqual(["07:30Train was late"]);
    expect(all(host, "today-daily-open")).toHaveLength(1);
  });

  it("opens an appointment — the second occurrence of a series too — on that day", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await goToNextDay(host);
    await click(all(host, "today-event")[2]!);
    expect(handlers.onOpenEvent).toHaveBeenCalledWith("2026-11-12", expect.objectContaining({ uid: "s", start: { ts: at("2026-11-12", 20) } }));
    await click(all(host, "today-event")[0]!);
    expect(handlers.onOpenEvent).toHaveBeenLastCalledWith("2026-11-12", expect.objectContaining({ uid: "d" }));
  });

  it("makes a new appointment on that day", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await goToNextDay(host);
    await click(all(host, "today-new-event")[0]!);
    expect(handlers.onNewEvent).toHaveBeenCalledWith("2026-11-12");
  });

  it("offers no new appointment without a calendar account", async () => {
    fullDay();
    const { host } = await mount({ onNewEvent: undefined });
    expect(all(host, "today-new-event")).toHaveLength(0);
  });

  it("opens or creates that day's daily note from its line", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await goToNextDay(host);
    await click(all(host, "today-daily-open")[0]!);
    expect((vi.mocked(handlers.onOpenDaily).mock.calls[0]![0] as Date).getTime()).toBe(at("2026-11-12", 0));
    await goToNextDay(host);
    await click(all(host, "today-daily-create")[0]!);
    expect((vi.mocked(handlers.onOpenDaily).mock.calls[1]![0] as Date).getTime()).toBe(at("2026-11-13", 0));
  });

  it("writes a journal entry into that day from the capture line, as a task too, and \"Entry\" takes the cursor there", async () => {
    fullDay();
    const { host } = await mount();
    await goToNextDay(host);
    await click(all(host, "today-new")[0]!);
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    expect(document.activeElement).toBe(input);
    // The line says where the entry lands.
    expect(text(all(host, "today-capture-target")[0])).toContain("2026-11-12");
    await type(input, "Called the landlord");
    await click(all(host, "today-capture-task")[0]!);
    await enter(input);
    await settle();
    expect(state.captured).toHaveLength(1);
    expect(state.captured[0]).toMatchObject({ text: "Called the landlord", task: true });
    expect(state.captured[0]!.date!.getTime()).toBe(at("2026-11-12", 0));
    // Saved, the line empties and stays for the next entry.
    expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).value).toBe("");
  });

  it("hands what was typed to the tasks view through the capture's named exit", async () => {
    fullDay();
    const { host, handlers } = await mount();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await type(input, "Book the train");
    await click(all(host, "today-capture-handover")[0]!);
    expect(handlers.onHandoverTask).toHaveBeenCalledWith("Book the train", expect.objectContaining({ done: expect.any(Function), kept: expect.any(Function) }));
    const { holdsWorkAt } = await import("../../services/windowCloseGuard");
    // Being handed on, the text is not asked about (round 3): leaving for the tasks view asks only about other work.
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
    const outcome = vi.mocked(handlers.onHandoverTask).mock.calls[0]![1] as { done: () => void; kept: () => void };
    // Kept from happening, the text stays in the line and is held again.
    await act(async () => { outcome.kept(); });
    await settle();
    expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).value).toBe("Book the train");
    expect(holdsWorkAt(["plainva://today"])).toBe(true);
    // Taken by the tasks view, it is no longer the line's: the line is empty.
    await click(all(host, "today-capture-handover")[0]!);
    const taken = vi.mocked(handlers.onHandoverTask).mock.calls[1]![1] as { done: () => void };
    await act(async () => { taken.done(); });
    await settle();
    expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).value).toBe("");
    expect(holdsWorkAt(["plainva://today"])).toBe(false);
  });
});

describe("a day being read", () => {
  it("shows none of the previous day's appointments while the next day's are read", async () => {
    fullDay();
    const { host } = await mount();
    expect(all(host, "today-event").length).toBeGreaterThan(0);
    const v = vaultRef.current as ReturnType<typeof makeVault>;
    const listEvents = v.pimRuntime.cache.listEvents;
    v.pimRuntime.cache.listEvents = (start: number, end: number) => (start >= at("2026-11-12", 0) ? new Promise<never>(() => undefined) : listEvents(start, end));
    await goToNextDay(host);
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-12");
    expect(all(host, "today-event")).toHaveLength(0);
  });
});

describe("the day a capture writes into (rule 4)", () => {
  it("keeps typed text with its day when the arrows move on, and says so where the line stands", async () => {
    fullDay();
    const { host } = await mount();
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input.focus(); });
    await type(input, "From Wednesday");
    expect(all(host, "today-capture-elsewhere")).toHaveLength(0);
    await goToNextDay(host);
    // The line moved from the place of now to under the last line and kept what was typed: it is the same field,
    // not one built anew (day stream, finding 2026-12-07).
    expect(all(host, "today-capture-input")[0]).toBe(input);
    expect((all(host, "today-capture-input")[0] as HTMLTextAreaElement).value).toBe("From Wednesday");
    expect(text(all(host, "today-capture-elsewhere")[0])).toContain("2026-11-11");
    await enter(all(host, "today-capture-input")[0]!);
    await settle();
    expect(state.captured[0]!.date!.getTime()).toBe(at("2026-11-11", 0));
  });

  it("lets go of the day when the line is emptied, and when the entry is saved", async () => {
    fullDay();
    const { host } = await mount();
    const input = () => all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await act(async () => { input().focus(); });
    await type(input(), "Never mind");
    await type(input(), "");
    await goToNextDay(host);
    await act(async () => { input().focus(); });
    await type(input(), "Thursday's");
    expect(text(all(host, "today-capture-target")[0])).toContain("2026-11-12");
    await enter(input());
    await settle();
    expect(state.captured[0]!.date!.getTime()).toBe(at("2026-11-12", 0));
    await goToNextDay(host);
    await act(async () => { input().focus(); });
    await type(input(), "Friday's");
    await enter(input());
    await settle();
    expect(state.captured[1]!.date!.getTime()).toBe(at("2026-11-13", 0));
  });
});

describe("over midnight", () => {
  it("follows the new day without a picked day, keeps a picked one, and the capture writes into the day it was begun for", async () => {
    fullDay();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 23, 59));
    const { host } = await mount();
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-11");
    const input = all(host, "today-capture-input")[0] as HTMLTextAreaElement;
    await type(input, "Late thought");
    vi.setSystemTime(new Date(2026, 10, 12, 0, 1));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    // The view follows the diary's day …
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-12");
    // … the text begun before midnight stays with its day, and says so.
    expect(text(all(host, "today-capture-target")[0])).toContain("2026-11-11");
    await enter(all(host, "today-capture-input")[0]!);
    await settle();
    expect(state.captured[0]!.date!.getTime()).toBe(at("2026-11-11", 0));
  });

  it("says \"since\" only of what is late: before the day boundary the calendar's today is due, not late (review of the phone's follow-up 5, F1 and B1)", async () => {
    fullDay();
    vi.useFakeTimers({ toFake: ["Date"] });
    setDayBoundary(240);
    try {
      // At 02:00 on the 12th with a boundary at 04:00 the view shows the 11th; what is due on the 12th is due today.
      vi.setSystemTime(new Date(2026, 10, 12, 2, 0));
      const { host } = await mount();
      expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-11");
      const side = all(all(host, "today-side")[0]!, "today-task-row");
      expect(side.map((r) => `${r.dataset.overdue ?? "-"} ${text(r)}`)).toEqual(["true Late thingsince Nov 9", "- Tomorrow thing"]);
      expect(side.map((r) => r.querySelectorAll(".pv-dayline-tag").length)).toEqual([1, 0]);
      expect(host.querySelectorAll(".pv-dayline-tag--quiet")).toHaveLength(0);
    } finally {
      setDayBoundary(0);
    }
  });

  it("keeps a day that was picked", async () => {
    fullDay();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 23, 59));
    const { host } = await mount();
    await click(all(host, "today-prev")[0]!);
    await settle();
    vi.setSystemTime(new Date(2026, 10, 12, 0, 1));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(all(host, "today-view")[0]!.dataset.day).toBe("2026-11-10");
  });
});

describe("a sync that wrote to the cache", () => {
  it("brings a new appointment in without the view being opened again", async () => {
    fullDay();
    const { host } = await mount();
    state.events = [...state.events, event("synced", "Dentist", at("2026-11-11", 16))];
    await act(async () => { window.dispatchEvent(new CustomEvent("plainva-pim-changed")); });
    await settle();
    expect(all(host, "today-event").map(text)).toContain("16:00Dentistuntil 17:00");
  });
});

describe("the writes on their way (issue 119's class)", () => {
  const ref = { accountId: "acc", calendarId: "cal", uid: "a" };
  it("drops an appointment that is being deleted, at once and without a network", async () => {
    fullDay();
    const { host } = await mount();
    expect(all(host, "today-event").map(text)).toContain("09:00Standupuntil 10:00 · Room 2");
    await act(async () => { pendingEventWrites.begin({ kind: "delete", ref }); });
    await settle();
    expect(all(host, "today-event").map(text)).not.toContain("09:00Standupuntil 10:00 · Room 2");
  });

  it("shows a changed appointment as it was changed", async () => {
    fullDay();
    const { host } = await mount();
    await act(async () => { pendingEventWrites.begin({ kind: "update", ref, patch: { title: "Standup moved" } }); });
    await settle();
    expect(all(host, "today-event").map(text)).toContain("09:00Standup moveduntil 10:00 · Room 2");
  });

  it("shows an appointment that is being created", async () => {
    fullDay();
    const { host } = await mount();
    await act(async () => { pendingEventWrites.begin({ kind: "create", row: event("plainva-new", "Dentist", at("2026-11-11", 16)) }); });
    await settle();
    expect(all(host, "today-event").map(text)).toContain("16:00Dentistuntil 17:00");
  });
});

describe("tasks, notes and menus", () => {
  it("ticks a checkbox in its note and moves the focus to the task that takes its place — not to the first", async () => {
    fullDay();
    state.tasks = [state.tasks[0], checkbox(4, "Second today 📅 2026-11-11", "2026-11-11"), state.tasks[1]];
    state.files.set("Projects/Plan.md", state.files.get("Projects/Plan.md")! + "- [ ] Second today 📅 2026-11-11\n");
    const { host, handlers } = await mount();
    // The stream's task, then what has no time — what is late first (mockups D and T1, review round 1, rule 4).
    expect(all(host, "today-task-row").map(text)).toEqual(["12:00Send draftTask · due", "Late thingsince Nov 9", "Second today"]);
    const late = all(host, "today-task-row")[1]!;
    const box = late.querySelector<HTMLElement>('[data-testid="today-task-toggle"]')!;
    await act(async () => { box.focus(); });
    await click(box);
    await settle();
    expect(state.files.get("Projects/Plan.md")).toMatch(/- \[x\] Late thing 📅 2026-11-09 ✅ 2026-11-11/);
    // The box is the line's own control: the tick does not open the task as well.
    expect(handlers.onOpenPath).not.toHaveBeenCalled();
    expect(all(host, "today-task-row").map(text)).toEqual(["12:00Send draftTask · due", "Second today"]);
    expect(document.activeElement).toBe(all(host, "today-task-toggle")[1]);
  });

  it("moves the focus to the section when the last task is ticked", async () => {
    fullDay();
    state.tasks = [state.tasks[0]];
    const { host } = await mount();
    const box = all(host, "today-task-toggle")[0]!;
    await act(async () => { box.focus(); });
    await click(box);
    await settle();
    expect(all(host, "today-task-row")).toHaveLength(0);
    expect(document.activeElement).toBe(all(host, "today-due")[0]);
  });

  it("opens a task at its line, and an edited note by its name", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await click(all(host, "today-task-row").find((r) => text(r).includes("Send draft"))!);
    expect(handlers.onOpenPath).toHaveBeenCalledWith("Projects/Plan.md", false);
    await click(all(host, "today-edited").find((b) => text(b) === "Ideas")!);
    expect(handlers.onOpenPath).toHaveBeenLastCalledWith("Ideas.md", false);
  });

  it("offers a task's menu by right click and by keyboard, built from the shared row actions", async () => {
    fullDay();
    const { host } = await mount();
    await menu(all(host, "today-task-row").find((r) => text(r).startsWith("Late thing"))!);
    expect(menuIds("today-ctx-")).toEqual(["today-ctx-open", "today-ctx-toggle", "today-ctx-due", "today-ctx-priority", "today-ctx-state"]);
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-ctx-state"]')!.click(); });
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-state-progress"]')!.click(); });
    await settle();
    expect(state.files.get("Projects/Plan.md")).toContain("- [/] Late thing");
  });

  it("offers an edited note's menu — open, new tab, split, delete — and deletes through the app's one flow", async () => {
    fullDay();
    const { host, handlers } = await mount();
    await menu(all(host, "today-edited").find((b) => text(b) === "Roadmap")!);
    expect(menuIds("today-file-")).toEqual(["today-file-open", "today-file-openNewTab", "today-file-openSplitRight", "today-file-delete"]);
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-file-openNewTab"]')!.click(); });
    expect(handlers.onOpenPath).toHaveBeenCalledWith("Projects/Roadmap.md", true);
    await menu(all(host, "today-edited").find((b) => text(b) === "Roadmap")!);
    await act(async () => { document.querySelector<HTMLElement>('[data-testid="today-file-delete"]')!.click(); });
    await settle();
    expect(state.deleted).toEqual([["Projects/Roadmap.md"]]);
  });

  it("offers a journal entry's menu on its line", async () => {
    fullDay();
    const { host } = await mount();
    await menu(all(host, "journal-entry")[0]!);
    expect(menuIds("journal-ctx-").length).toBeGreaterThan(0);
  });

  it("ticks a database task with the database's own date column, so a repeating one keeps its rhythm", async () => {
    fullDay();
    state.tasks = [];
    state.taskDatabase = "Tasks.base";
    state.files.set("Tasks.base", ["columns:", "  due:", "    input: date", "  done:", "    input: checkbox", "views:", "  - type: table", "    name: All"].join("\n"));
    state.dbRows = [{ "file.path": "Tasks/Pay.md", "file.name": "Pay", due: "2026-11-11", done: false, plainva: JSON.stringify({ repeat: { freq: "weekly" } }) }];
    const { host } = await mount();
    await click(all(host, "today-task-toggle")[0]!);
    await settle();
    expect(state.toggled).toEqual([expect.objectContaining({ path: "Tasks/Pay.md", done: true, deps: expect.objectContaining({ dueKey: "due" }) })]);
  });

  it("reads the tasks again when the vault's files changed", async () => {
    fullDay();
    const { host, render } = await mount();
    state.tasks = [...state.tasks, checkbox(4, "Fresh one 📅 2026-11-11", "2026-11-11")];
    (vaultRef.current as { fileTreeVersion: number }).fileTreeVersion = 1;
    vaultRef.current = { ...(vaultRef.current as object) };
    await render();
    await settle();
    expect(all(host, "today-task-row").map(text)).toContain("Fresh one");
  });
});

describe("what the view reads is bound to its day and its vault", () => {
  it("shows none of the previous day's edited notes while the next day's are read", async () => {
    fullDay();
    const { host } = await mount();
    expect(all(host, "today-edited").length).toBeGreaterThan(0);
    const v = vaultRef.current as ReturnType<typeof makeVault>;
    v.queryService.listNotesModifiedBetween = () => new Promise<never>(() => undefined);
    await goToNextDay(host);
    expect(all(host, "today-edited")).toHaveLength(0);
  });

  it("paints an appointment in its calendar's colour as the calendar's colours change", async () => {
    fullDay();
    const { host } = await mount();
    const bar = () => all(host, "today-event")[2]!.querySelector<HTMLElement>(".pv-daystream-dot")!.style.getPropertyValue("--evt-color");
    expect(bar()).toBe("#2a9d8f");
    state.colors = { "acc cal": "#ff6600" };
    await act(async () => { window.dispatchEvent(new CustomEvent("plainva-calendar-colors-changed")); });
    await settle();
    expect(bar()).toBe("#ff6600");
  });

  it("never paints the new vault's appointments in the old vault's colours", async () => {
    fullDay();
    const { host, render } = await mount();
    const two = makeVault("two");
    two.pimRuntime.cache.listCalendars = () => new Promise<never>(() => undefined);
    vaultRef.current = two;
    await render();
    await settle();
    expect(all(host, "today-event").length).toBeGreaterThan(0);
    expect(all(host, "today-event")[2]!.querySelector<HTMLElement>(".pv-daystream-dot")!.style.getPropertyValue("--evt-color")).toBe("var(--accent-color)");
  });
});

describe("another vault in the same window", () => {
  it("shows no line of the old vault while the new one is read, and opens nothing of it", async () => {
    fullDay();
    const { host, handlers, render } = await mount();
    expect(all(host, "today-event").length).toBeGreaterThan(0);
    const pending = new Promise<never>(() => undefined);
    const two = makeVault("two");
    two.queryService.listNotesModifiedBetween = () => pending;
    two.queryService.listTasks = () => pending;
    two.pimRuntime.cache.listEvents = () => pending;
    vaultRef.current = two;
    await render();
    await settle();
    expect(all(host, "today-event")).toHaveLength(0);
    expect(all(host, "today-task-row")).toHaveLength(0);
    expect(all(host, "today-edited")).toHaveLength(0);
    expect(handlers.onOpenPath).not.toHaveBeenCalled();
  });
});

describe("a daily note whose journal could not be read for certain (finding journal-eintrag-sehr-gross, 2026-12-15)", () => {
  const PAD = "\n\n" + "A sentence with a few words, as one writes it.\n\n".repeat(200);
  // Over the budget the block stage cannot tell whether `[Journal]` is a link: its definition stands in a later paragraph
  // of a list's item, whose container its line does not tell (a named limit of the block stage).
  const UNREAD = "- a\n\n  [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 Called the workshop\n" + PAD;
  afterEach(() => setNoteBudget(NOTE_BUDGET));

  it("says why the day shows no entry, above the stream, and opens the daily note from there", async () => {
    expect.hasAssertions();
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.files = new Map([["Journal/2026-11-11.md", UNREAD]]);
    setNoteBudget(1);
    const { host, handlers } = await mount();
    const notice = all(host, "today-journal-unread");
    expect(notice.map((el) => text(el.querySelector(".pv-banner-msg")))).toEqual(["The journal of this very large daily note cannot be read for certain here. Open the note in the editor."]);
    expect(all(host, "journal-entry")).toHaveLength(0);
    await click(all(host, "today-journal-unread-open")[0]!);
    expect(handlers.onOpenDaily).toHaveBeenCalledWith(new Date(2026, 10, 11));
  });

  it("says nothing of the kind where the journal is read", async () => {
    expect.hasAssertions();
    state.events = [];
    state.tasks = [];
    state.edited = [];
    state.files = new Map([["Journal/2026-11-11.md", UNREAD]]);
    const { host } = await mount();
    expect(all(host, "today-journal-unread")).toHaveLength(0);
    expect(all(host, "journal-entry").map(text)).toEqual(["09:00Called the workshop"]);
  });
});
