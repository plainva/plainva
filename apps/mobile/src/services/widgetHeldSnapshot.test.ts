// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWidgetSnapshot, type WidgetSnapshot } from "@plainva/ui";

/**
 * When the home screen is written to, and what reaches it (plan Widgets, W2).
 *
 * What TRAVELS is `widgetSnapshot.ts` and has its own table tests; what this
 * file decides is the other half: a sealed vault writes an empty snapshot
 * rather than a hidden one, the two device switches are honoured, appointments
 * arrive on the local clock, a burst of triggers writes once — and the paths a
 * tap needs stay OUT of the widget's file and in the app's own storage.
 */

const written: string[] = [];
let cleared = 0;
let native = true;
let queue: { id: number; index: number; snapshotAt: number; at: number }[] = [];
const clearedIds: number[] = [];

vi.mock("../platform/widgetBridge", () => ({
  widgetsAvailable: () => native,
  writeWidgetSnapshot: vi.fn(async (json: string) => void written.push(json)),
  clearWidgetSnapshot: vi.fn(async () => void (cleared += 1)),
  readWidgetSnapshot: vi.fn(async () => written[written.length - 1] ?? null),
  readWidgetActions: vi.fn(async () => queue),
  clearWidgetActions: vi.fn(async (ids: number[]) => void clearedIds.push(...ids)),
  reloadWidgets: vi.fn(async () => {}),
}));

const ticked: { path: string; done: boolean }[] = [];
let tickResult: { changed: boolean } | Error = { changed: true };
vi.mock("./taskCompletionAction", () => ({
  setTaskDone: vi.fn(async (path: string, done: boolean) => {
    ticked.push({ path, done });
    if (tickResult instanceof Error) throw tickResult;
    return tickResult;
  }),
}));

const toasts: string[] = [];

const prefs = new Map<string, string>();
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => void prefs.set(key, value)),
    get: vi.fn(async ({ key }: { key: string }) => ({ value: prefs.get(key) ?? null })),
  },
}));

let settings = { taskDatabase: "Tasks.base", widgetShowTitles: true, widgetShowEvents: true };
vi.mock("./mobileSettings", () => ({ getMobileSettings: () => settings }));

let phase: string | null = null;
let runtime: unknown = {};
vi.mock("./mobileWorkspaceSecurity", () => ({
  getMobileWorkspaceStatus: vi.fn(async () => (phase ? { phase } : null)),
  loadMobileWorkspaceRuntime: vi.fn(async () => runtime),
}));

let events: { title: string; allDay: boolean; start: { ts: number; date?: string } }[] = [];
vi.mock("./pim/pimService", () => ({ listPimEvents: vi.fn(async () => events) }));

vi.mock("./vaultRegistry", () => ({ getActiveVaultEntry: vi.fn(async () => ({ id: "v1", name: "Notizen" })) }));
/** What the note behind a checkbox row holds, and what a tick wrote into it. */
let noteText = "";
const noteWrites: { path: string; text: string }[] = [];
vi.mock("./vaultService", () => ({
  getMobileVault: vi.fn(async () => ({ queryService: { queryDatabaseFiles: vi.fn(async () => []) } })),
  vaultOps: {
    read: vi.fn(async () => ""),
    update: vi.fn(async (_vault: unknown, path: string, change: (fresh: string) => string | null) => {
      const next = change(noteText);
      if (next !== null) {
        noteWrites.push({ path, text: next });
        noteText = next;
      }
      return { before: noteText, text: next ?? noteText, changed: next !== null, conflict: null };
    }),
  },
}));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));

let tasks: unknown[] = [];
// Which tasks a day surface reads is `loadPhoneDueTasks`'s answer and has its
// own tests; here the rows are the fixture.
vi.mock("./dueTasks", () => ({ loadPhoneDueTasks: vi.fn(async () => ({ rows: tasks, dueKey: null, database: true })) }));
vi.mock("@plainva/ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { info: (message: string) => void toasts.push(message), warning: (message: string) => void toasts.push(message) },
}));
// A module of a tick that does not load, or hangs (review of B1b, round 2).
const loads = vi.hoisted(() => ({ refuse: null as RegExp | null, hang: false }));
vi.mock("@plainva/ui/partLoad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui/partLoad")>();
  return {
    ...actual,
    loadPart: <T,>(load: () => Promise<T>) => {
      if (loads.refuse && loads.refuse.test(load.toString())) {
        return loads.hang ? actual.loadPart<T>(() => new Promise<T>(() => undefined)) : Promise.reject(new actual.PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module")));
      }
      return actual.loadPart(load);
    },
  };
});

import { catchUpWidgets, refreshWidgets, scheduleWidgetRefresh } from "./widgetService";

const NOW = new Date(2026, 8, 23, 10, 0); // 2026-09-23, local

function task(over: Record<string, unknown>) {
  return { id: "t", source: "database", path: "Aufgaben/Miete.md", title: "Eine Aufgabe", state: "open", due: null, dueMinutes: null, priority: 0, tags: [], ...over };
}

const last = (): WidgetSnapshot => parseWidgetSnapshot(written[written.length - 1])!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  written.length = 0;
  prefs.clear();
  cleared = 0;
  native = true;
  phase = null;
  runtime = {};
  tasks = [];
  events = [];
  queue = [];
  clearedIds.length = 0;
  ticked.length = 0;
  toasts.length = 0;
  tickResult = { changed: true };
  noteText = "";
  noteWrites.length = 0;
  settings = { taskDatabase: "Tasks.base", widgetShowTitles: true, widgetShowEvents: true };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

// Review B1b round 3: a held tick survives only catchUpWidgets; any other refresh (leaving the app, an index change)
// writes a new snapshot, and the held tick is then unresolvable and cleared without being applied.
describe("a tick held for a module that did not load keeps its snapshot (review of B1b, round 3)", () => {
  afterEach(() => {
    loads.refuse = null;
    loads.hang = false;
  });
  for (const via of ["background refreshWidgets", "scheduleWidgetRefresh (index changed)"] as const) {
    it(`held tick, then ${via}, then the module loads`, async () => {
      expect.hasAssertions();
      tasks = [task({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
      await refreshWidgets();
      const at = last().writtenAt;
      queue = [{ id: 41, index: 0, snapshotAt: at, at }];
      loads.refuse = /taskCompletionAction/;
      await catchUpWidgets();
      const heldAfterFirst = !clearedIds.includes(41);
      // what onAppBackground / an m-index-changed does next
      vi.setSystemTime(new Date(NOW.getTime() + 60_000));
      if (via === "background refreshWidgets") await refreshWidgets();
      else { scheduleWidgetRefresh(); await vi.advanceTimersByTimeAsync(10_000); }
      const rewritten = last().writtenAt !== at;
      loads.refuse = null;
      vi.setSystemTime(new Date(NOW.getTime() + 120_000));
      await catchUpWidgets();
      process.stdout.write(`PROBE widget-held ${via}: heldAfterFirst=${heldAfterFirst} snapshotRewritten=${rewritten} ticked=${JSON.stringify(ticked)} cleared41=${clearedIds.includes(41)} toasts=${JSON.stringify(toasts)}\n`);
      expect(heldAfterFirst).toBe(true);
      // The snapshot the tick was made on stays while it is held, and the tick is applied once the module loads.
      expect(rewritten).toBe(false);
      expect(ticked).toEqual([{ path: "Aufgaben/Miete.md", done: true }]);
      expect(clearedIds).toContain(41);
    });
  }
});
