// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
let queue: { id: number; index: number; snapshotAt: number; at: number; key?: string }[] = [];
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

/** The vault the registry names as active; a test of a switch moves it. */
let activeVault = "v1";
vi.mock("./vaultRegistry", () => ({ getActiveVaultEntry: vi.fn(async () => ({ id: activeVault, name: "Notizen" })) }));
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
/** Set to hold a write while it reads its rows, as a slow index does. */
let stall: Promise<void> | null = null;
vi.mock("./dueTasks", () => ({
  loadPhoneDueTasks: vi.fn(async () => {
    const rows = tasks;
    if (stall) await stall;
    return { rows, dueKey: null, database: true };
  }),
}));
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

import { catchUpWidgets, clearWidgets, consumeWidgetOpen, readWidgetRefs, redeemWidgetActions, refreshWidgets, routeWidgetOpen, scheduleWidgetRefresh } from "./widgetService";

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
  activeVault = "v1";
  stall = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("what reaches the home screen", () => {
  it("carries the vault's name, its due tasks and its appointments", async () => {
    tasks = [task({ title: "Miete überweisen", due: "2026-09-23" })];
    events = [{ title: "Zahnarzt", allDay: false, start: { ts: new Date(2026, 8, 23, 9, 30).getTime() } }];

    await refreshWidgets();

    const snapshot = last();
    expect(snapshot.vaultName).toBe("Notizen");
    expect(snapshot.rows.map((r) => [r.kind, r.title, r.day, r.minutes])).toEqual([
      ["event", "Zahnarzt", "2026-09-23", 570], // 9:30 on the local clock
      ["task", "Miete überweisen", "2026-09-23", null],
    ]);
  });

  it("keeps an all-day appointment on its civil date, never shifted by a timezone", async () => {
    events = [{ title: "Urlaub", allDay: true, start: { ts: Date.UTC(2026, 8, 24), date: "2026-09-24" } }];
    await refreshWidgets();
    expect(last().rows[0]).toMatchObject({ day: "2026-09-24", minutes: null });
  });

  it("writes an EMPTY snapshot for a sealed vault, not a hidden one", async () => {
    tasks = [task({ title: "Geheim", due: "2026-09-23" })];
    phase = "locked";

    await refreshWidgets();

    expect(last().locked).toBe(true);
    expect(last().rows).toEqual([]);
    // A file that never held the title cannot leak it.
    expect(written[0]).not.toContain("Geheim");
  });

  it("treats an active workspace whose key is not in memory as locked", async () => {
    phase = "active";
    runtime = null;
    await refreshWidgets();
    expect(last().locked).toBe(true);
  });

  it("answers an unanswerable lock question with the lock", async () => {
    const security = await import("./mobileWorkspaceSecurity");
    vi.mocked(security.getMobileWorkspaceStatus).mockRejectedValueOnce(new Error("no"));
    await refreshWidgets();
    expect(last().locked).toBe(true);
  });
});

describe("the words the widget shows", () => {
  /** What `widgetService.ts` hands over, by name: the i18n mock answers each key with itself. */
  const LABELS = {
    today: "widget.today",
    overdue: "widget.overdue",
    empty: "widget.empty",
    locked: "widget.locked",
    pending: "widget.pending",
    newTask: "widget.newTask",
    newJournal: "widget.newJournal",
    tick: "widget.tick",
  };
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

  it("hands every label over from its own key", async () => {
    // A swapped or missing key would put the wrong word on a home screen, or
    // read "pending" to a screen reader as the name of the box (review
    // widget-abhaken-1, F3).
    await refreshWidgets();
    expect(last().labels).toEqual(LABELS);
    phase = "locked";
    await refreshWidgets();
    expect(last().labels).toEqual(LABELS);
  });

  it("has a word for every label in all ten languages", () => {
    const folder = join(root, "packages", "ui", "src", "locales");
    const locales = readdirSync(folder).filter((name) => name.endsWith(".json"));
    expect(locales).toHaveLength(10);
    for (const file of locales) {
      const widget = (JSON.parse(readFileSync(join(folder, file), "utf8")) as { widget: Record<string, unknown> }).widget;
      for (const key of Object.values(LABELS)) {
        const word = widget[key.slice("widget.".length)];
        expect(typeof word === "string" && word.trim() !== "", `${file}: ${key}`).toBe(true);
      }
    }
  });

  it("is read under the same names by both native widgets", () => {
    const swift = readFileSync(join(root, "apps", "mobile", "ios", "App", "PlainvaWidgets", "WidgetModel.swift"), "utf8");
    const java = readFileSync(join(root, "apps", "mobile", "android", "app", "src", "main", "java", "com", "plainva", "app", "WidgetSnapshot.java"), "utf8");
    for (const name of Object.keys(LABELS)) {
      expect(swift, `Swift: ${name}`).toContain(`pick("${name}", `);
      expect(java, `Java: ${name}`).toContain(`o.optString("${name}", `);
    }
  });
});

describe("where a tapped row leads", () => {
  it("keeps the paths out of the widget's file and in the app's own storage", async () => {
    tasks = [task({ title: "Miete überweisen", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    events = [{ title: "Zahnarzt", allDay: false, start: { ts: new Date(2026, 8, 23, 9, 30).getTime() } }];

    await refreshWidgets();

    expect(written[0]).not.toContain("Aufgaben/Miete.md");
    const table = (await readWidgetRefs())!;
    expect(table.writtenAt).toBe(last().writtenAt);
    // Same order and same length as the rows: the appointment resolves to
    // nothing, the task to its note.
    expect(table.refs).toEqual([null, { path: "Aufgaben/Miete.md", key: last().rows[1]!.key, shown: expect.any(String) }]);
    // The key travels in both: the widget's file names the row by it, and nothing else.
    expect(last().rows[1]!.key).toMatch(/^[0-9a-f]{16}$/);
    expect(table.vault).toBe("v1");
  });

  it("keeps a row's key from one snapshot to the next while its ref is unchanged", async () => {
    tasks = [task({ id: "a", title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    await refreshWidgets();
    const key = last().rows[0]!.key;
    vi.setSystemTime(new Date(2026, 8, 23, 11, 0));
    tasks = [task({ id: "b", title: "Neu", due: "2026-09-23", priority: 3, path: "Aufgaben/Neu.md" }), ...tasks];
    await refreshWidgets();
    expect(last().rows.find((r) => r.title === "Miete")!.key).toBe(key);
    expect(last().rows.find((r) => r.title === "Neu")!.key).not.toBe(key);
  });

  it("hands no key from one vault to another", async () => {
    tasks = [task({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    await refreshWidgets();
    const key = last().rows[0]!.key;
    // The same path in another vault: a key of the first must not find it.
    prefs.set("widget-refs-v1", JSON.stringify({ ...(await readWidgetRefs())!, vault: "other" }));
    const floor = (await readWidgetRefs())!.writtenAt;
    vi.setSystemTime(new Date(2026, 8, 23, 9, 0));
    await refreshWidgets();
    expect(last().rows[0]!.key).not.toBe(key);
    // ...but its stamp is a floor all the same.
    expect(last().writtenAt).toBe(floor + 1);
  });

  it("stamps the table with the snapshot it belongs to, so a stale index resolves to nothing", async () => {
    tasks = [task({ due: "2026-09-23" })];
    await refreshWidgets();
    const first = (await readWidgetRefs())!.writtenAt;

    vi.setSystemTime(new Date(2026, 8, 23, 11, 0));
    await refreshWidgets();

    expect((await readWidgetRefs())!.writtenAt).not.toBe(first);
  });

  it("empties the table when the vault is cleared", async () => {
    tasks = [task({ due: "2026-09-23" })];
    await refreshWidgets();
    const at = (await readWidgetRefs())!.writtenAt;
    await clearWidgets();
    // Empty, but with a floor: the next snapshot is stamped above every one
    // before, so no order of those can name it (F7 of the stamp round).
    expect(await readWidgetRefs()).toEqual({ writtenAt: 0, refs: [], floor: at });
    vi.setSystemTime(new Date(NOW.getTime() - 3_600_000));
    await refreshWidgets();
    expect(last().writtenAt).toBe(at + 1);
  });
});

describe("a tapped row finds its note", () => {
  const shortcuts: string[] = [];
  const onShortcut = (event: Event) => void shortcuts.push((event as CustomEvent<{ which: string }>).detail.which);

  beforeEach(() => {
    shortcuts.length = 0;
    window.addEventListener("m-shortcut", onShortcut);
  });
  afterEach(() => window.removeEventListener("m-shortcut", onShortcut));

  async function place() {
    tasks = [task({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    await refreshWidgets();
    return (await readWidgetRefs())!.writtenAt;
  }

  it("parks the note the position points at", async () => {
    const at = await place();
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${at}`);
    expect(consumeWidgetOpen()).toEqual({ path: "Aufgaben/Miete.md" });
    // Taken once: a second drain must not reopen it on the next start.
    expect(consumeWidgetOpen()).toBeNull();
  });

  it("opens the day instead of guessing when the snapshot has moved on", async () => {
    const at = await place();
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${at - 1}`);
    expect(consumeWidgetOpen()).toBeNull();
    expect(shortcuts).toEqual(["today"]);
  });

  it("opens the day for a position that names no row", async () => {
    const at = await place();
    await routeWidgetOpen(`com.plainva.app://widget/open/99?at=${at}`);
    expect(consumeWidgetOpen()).toBeNull();
    expect(shortcuts).toEqual(["today"]);
  });

  it("opens the day when the row was an appointment", async () => {
    tasks = [];
    events = [{ title: "Zahnarzt", allDay: false, start: { ts: new Date(2026, 8, 23, 9, 30).getTime() } }];
    await refreshWidgets();
    const at = (await readWidgetRefs())!.writtenAt;
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${at}`);
    expect(consumeWidgetOpen()).toBeNull();
    expect(shortcuts).toEqual(["today"]);
  });

  it("opens the day when there is no table at all", async () => {
    await routeWidgetOpen("com.plainva.app://widget/open/0?at=1");
    expect(shortcuts).toEqual(["today"]);
  });

  it("opens the day for a link that names no snapshot (review widget-action-stamp-1, F1)", async () => {
    // No widget ever built one: the first widget of each shell carried `?at=`
    // already (September 2026). Only a link made elsewhere looks like this, and
    // it must not open whatever the index names on disk.
    const at = await place();
    const key = (await readWidgetRefs())!.refs[0]!.key!;
    for (const url of [
      "com.plainva.app://widget/open/0",
      "com.plainva.app://widget/open/0?at=",
      "com.plainva.app://widget/open/0?at=0",
      "com.plainva.app://widget/open/0?at=-5",
      `com.plainva.app://widget/open/0?at=-${at}`,
      `com.plainva.app://widget/open/0?at=${at}.0`,
      `com.plainva.app://widget/open/0?at=${at}abc`,
      `com.plainva.app://widget/open/0?at=${at}&k=${key}x`,
      `com.plainva.app://widget/open/0?x=1&at=${at}`,
      `com.plainva.app://widget/open/0?at=1e3`,
      `com.plainva.app://widget/open/0?k=${key}`,
      // Read from the app's own scheme on (review widget-stempel-nachzug-1, FP6).
      `x?at=1/com.plainva.app://widget/open/0?at=${at}`,
      `other.app://widget/open/0?at=${at}`,
      `com.plainva.app://x/widget/open/0?at=${at}`,
    ]) {
      await routeWidgetOpen(url);
      expect(consumeWidgetOpen(), url).toBeNull();
    }
    expect(shortcuts).toHaveLength(14);
    expect(shortcuts.every((which) => which === "today")).toBe(true);
  });

  it("finds the tapped row by its key after the app has written a newer snapshot", async () => {
    const drawn = await place();
    const key = (await readWidgetRefs())!.refs[0]!.key!;
    // A new task sorts above: index 0 now names "Neu".
    vi.setSystemTime(new Date(2026, 8, 23, 10, 1));
    tasks = [task({ id: "n", title: "Neu", due: "2026-09-23", priority: 3, path: "Aufgaben/Neu.md" }), ...tasks];
    await refreshWidgets();
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${drawn}&k=${key}`);
    expect(consumeWidgetOpen()).toEqual({ path: "Aufgaben/Miete.md" });
    // Without the key the same stale link opens the day, as before.
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${drawn}`);
    expect(consumeWidgetOpen()).toBeNull();
    // And a key that is not the row's at its own stamp opens nothing.
    const now = (await readWidgetRefs())!.writtenAt;
    await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${now}&k=${key}`);
    expect(consumeWidgetOpen()).toBeNull();
  });
});

describe("the two device switches", () => {
  it("drops every title when titles are off, and keeps the rows for the counter", async () => {
    tasks = [task({ title: "Arzttermin vorbereiten", due: "2026-09-23" })];
    settings.widgetShowTitles = false;

    await refreshWidgets();

    expect(last().rows).toHaveLength(1);
    expect(last().rows[0].title).toBe("");
    expect(written[0]).not.toContain("Arzttermin");
  });

  it("does not even ask the calendar when appointments are off", async () => {
    const pim = await import("./pim/pimService");
    settings.widgetShowEvents = false;
    await refreshWidgets();
    expect(pim.listPimEvents).not.toHaveBeenCalled();
  });

  it("does not read the task database of a sealed vault at all", async () => {
    const vault = await import("./vaultService");
    phase = "locked";
    await refreshWidgets();
    expect(vault.getMobileVault).not.toHaveBeenCalled();
  });
});

describe("a tick made on the home screen", () => {
  async function place(...rows: Record<string, unknown>[]) {
    tasks = rows.map(task);
    await refreshWidgets();
    return last().writtenAt;
  }

  it("goes through the same building block the checkbox in the app uses", async () => {
    const at = await place({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" });
    queue = [{ id: 7, index: 0, snapshotAt: at, at }];

    expect(await redeemWidgetActions()).toBe(1);

    expect(ticked).toEqual([{ path: "Aufgaben/Miete.md", done: true }]);
    expect(toasts).toEqual(["widget.redeemed"]);
  });

  it("clears every order it looked at, applied or not", async () => {
    const at = await place({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" });
    queue = [
      { id: 1, index: 0, snapshotAt: at, at },
      // Made against a snapshot that is already history: it can never resolve,
      // so leaving it would grow the queue for the life of the install.
      { id: 2, index: 0, snapshotAt: at - 1, at },
    ];

    await redeemWidgetActions();

    expect(ticked).toHaveLength(1);
    expect(clearedIds.sort()).toEqual([1, 2]);
  });

  it("lets a task that has gone fall out silently", async () => {
    const at = await place({ title: "Weg", due: "2026-09-23", path: "Aufgaben/Weg.md" });
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];
    tickResult = new Error("ENOENT");

    expect(await redeemWidgetActions()).toBe(0);

    expect(toasts).toEqual([]);
    expect(clearedIds).toEqual([1]);
  });

  it("says nothing when the task was already done", async () => {
    const at = await place({ title: "Schon", due: "2026-09-23", path: "Aufgaben/Schon.md" });
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];
    tickResult = { changed: false };

    expect(await redeemWidgetActions()).toBe(0);
    expect(toasts).toEqual([]);
  });

  it("counts a row tapped twice as one tick", async () => {
    const at = await place({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" });
    queue = [
      { id: 1, index: 0, snapshotAt: at, at },
      { id: 2, index: 0, snapshotAt: at, at: at + 5 },
    ];

    await redeemWidgetActions();

    expect(ticked).toHaveLength(1);
    expect(clearedIds.sort()).toEqual([1, 2]);
  });

  it("ticks a checkbox from a note through the note's line, found again in the note as it lies there", async () => {
    // TestFlight 136: the widget read the task database alone. A checkbox row
    // carries its line in the app's own storage — never in the widget's file.
    const line = { ordinal: 1, text: "Drucker einrichten 📅 2026-09-23" };
    const at = await place({ id: "note:Haushalt.md#1", source: "note", path: "Haushalt.md", ordinal: 1, line, title: "Drucker einrichten", due: "2026-09-23" });
    expect(written[written.length - 1]).not.toContain("📅");
    expect(written[written.length - 1]).not.toContain("Haushalt.md");
    // A line was added above it since: the ordinal alone would tick the wrong box.
    noteText = "# Haushalt\n\n- [ ] Neu oben\n- [ ] Brot kaufen\n- [ ] Drucker einrichten 📅 2026-09-23\n";
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];

    expect(await redeemWidgetActions()).toBe(0);
    // The ordinal now names "Brot kaufen": nothing is written rather than the neighbour.
    expect(noteWrites).toEqual([]);

    noteText = "# Haushalt\n\n- [ ] Brot kaufen\n- [ ] Drucker einrichten 📅 2026-09-23\n";
    const again = await place({ id: "note:Haushalt.md#1", source: "note", path: "Haushalt.md", ordinal: 1, line, title: "Drucker einrichten", due: "2026-09-23" });
    queue = [{ id: 2, index: 0, snapshotAt: again, at: again }];
    expect(await redeemWidgetActions()).toBe(1);
    expect(noteWrites).toHaveLength(1);
    expect(noteWrites[0].path).toBe("Haushalt.md");
    expect(noteWrites[0].text).toMatch(/^- \[ \] Brot kaufen$/m);
    expect(noteWrites[0].text).toMatch(/^- \[x\] Drucker einrichten 📅 2026-09-23 ✅ 2026-09-23$/m);
    // The database path was never asked.
    expect(ticked).toEqual([]);
  });

  it("redeems two ticks in one note from the bottom up, so a repeating task's successor does not cost the other one", async () => {
    // The successor of a repeating checkbox is written ABOVE it: redeemed top
    // down, the box below would sit one ordinal further and be dropped.
    noteText = "- [ ] Blumen gießen 🔁 every week 📅 2026-09-23\n- [ ] Miete zahlen 📅 2026-09-23\n";
    const plants = { ordinal: 0, text: "Blumen gießen 🔁 every week 📅 2026-09-23" };
    const rent = { ordinal: 1, text: "Miete zahlen 📅 2026-09-23" };
    const at = await place(
      { id: "note:Haushalt.md#0", source: "note", path: "Haushalt.md", ordinal: 0, line: plants, title: "Blumen gießen", due: "2026-09-23" },
      { id: "note:Haushalt.md#1", source: "note", path: "Haushalt.md", ordinal: 1, line: rent, title: "Miete zahlen", due: "2026-09-23" },
    );
    const index = (title: string) => last().rows.findIndex((row) => row.title === title);
    queue = [
      { id: 1, index: index("Blumen gießen"), snapshotAt: at, at },
      { id: 2, index: index("Miete zahlen"), snapshotAt: at, at: at + 1 },
    ];

    expect(await redeemWidgetActions()).toBe(2);
    expect(noteText).toMatch(/^- \[x\] Miete zahlen 📅 2026-09-23 ✅ 2026-09-23$/m);
    expect(noteText).toMatch(/^- \[x\] Blumen gießen .*✅ 2026-09-23$/m);
    // The successor stands open above the finished one.
    expect(noteText).toMatch(/^- \[ \] Blumen gießen /m);
  });

  it("never ticks off an appointment", async () => {
    tasks = [];
    events = [{ title: "Zahnarzt", allDay: false, start: { ts: new Date(2026, 8, 23, 9, 30).getTime() } }];
    await refreshWidgets();
    const at = last().writtenAt;
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];

    await redeemWidgetActions();

    expect(ticked).toEqual([]);
  });

  it("REDEEMS BEFORE IT WRITES, or every waiting tick would be stranded", async () => {
    // The order is the whole of W5. A fresh snapshot carries a new writtenAt,
    // and an order names the snapshot it was made against - write first and
    // the tap made while the app was closed is dropped as stale.
    const at = await place({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" });
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];
    vi.setSystemTime(new Date(2026, 8, 23, 11, 0));

    await catchUpWidgets();

    expect(ticked).toEqual([{ path: "Aufgaben/Miete.md", done: true }]);
    // ...and the widget is left showing the new state, not the old one.
    expect(written).toHaveLength(2);
    expect(last().writtenAt).toBeGreaterThan(at);
  });

  it("ticks nothing off for a tap on a row of a snapshot the app has since replaced", async () => {
    // Review widget-abhaken-1, F1. The widget still draws snapshot A ("Miete"
    // at index 0) while the app has written B ("Arzt" at index 0). The order
    // carries the stamp of the snapshot that was DRAWN (iOS: TickTaskIntent's
    // snapshotAt; Android: the row's fill-in intent); stamped from the file
    // on disk instead, this tap would tick "Arzt" off.
    const drawn = await place({ id: "t1", title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" }, { id: "t2", title: "Arzt", due: "2026-09-24", path: "Aufgaben/Arzt.md" });
    vi.setSystemTime(new Date(2026, 8, 23, 10, 1));
    const onDisk = await place({ id: "t2", title: "Arzt", due: "2026-09-24", path: "Aufgaben/Arzt.md" });
    expect(onDisk).not.toBe(drawn);
    queue = [{ id: 1, index: 0, snapshotAt: drawn, at: onDisk + 5 }];

    expect(await redeemWidgetActions()).toBe(0);

    expect(ticked).toEqual([]);
    expect(noteWrites).toEqual([]);
    expect(clearedIds).toEqual([1]);
    // The same tap on the snapshot drawn now ticks the task it showed.
    queue = [{ id: 2, index: 0, snapshotAt: onDisk, at: onDisk + 6 }];
    expect(await redeemWidgetActions()).toBe(1);
    expect(ticked).toEqual([{ path: "Aufgaben/Arzt.md", done: true }]);
  });

  it("ticks the row a tap on a replaced snapshot names by its key, and only that row", async () => {
    // The 24.5 % of review widget-abhaken-2: a tap whose unlock succeeds after
    // the app has written again. Same snapshot A/B as above, but the order
    // carries the key of the row that was drawn.
    const drawn = await place({ id: "t1", title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" }, { id: "t2", title: "Arzt", due: "2026-09-24", path: "Aufgaben/Arzt.md" });
    const keys = (await readWidgetRefs())!.refs.map((ref) => ref!.key!);
    vi.setSystemTime(new Date(2026, 8, 23, 10, 1));
    const onDisk = await place({ id: "t2", title: "Arzt", due: "2026-09-24", path: "Aufgaben/Arzt.md" });
    expect(onDisk).not.toBe(drawn);
    // "Arzt" kept its key; "Miete" is gone, and its key finds nothing.
    expect((await readWidgetRefs())!.refs[0]!.key).toBe(keys[1]);
    queue = [
      { id: 1, index: 1, snapshotAt: drawn, at: onDisk + 5, key: keys[1] },
      { id: 2, index: 0, snapshotAt: drawn, at: onDisk + 6, key: keys[0] },
    ] as typeof queue;
    expect(await redeemWidgetActions()).toBe(1);
    expect(ticked).toEqual([{ path: "Aufgaben/Arzt.md", done: true }]);
    expect(clearedIds).toEqual([1, 2]);
  });

  it("ticks nothing when the key's row has changed its line since", async () => {
    // A key stays only with an unchanged ref: a checkbox whose line was edited
    // is a new row, and the tap on the old one falls out.
    noteText = "- [ ] Kasten";
    const drawn = await place({ id: "c", source: "note", title: "Kasten", due: "2026-09-23", path: "Haushalt.md", ordinal: 0, line: { ordinal: 0, text: "- [ ] Kasten" } });
    const key = (await readWidgetRefs())!.refs[0]!.key!;
    vi.setSystemTime(new Date(2026, 8, 23, 10, 1));
    await place({ id: "c", source: "note", title: "Kasten", due: "2026-09-23", path: "Haushalt.md", ordinal: 0, line: { ordinal: 0, text: "- [ ] Kasten neu" } });
    queue = [{ id: 1, index: 0, snapshotAt: drawn, at: drawn + 5, key }] as typeof queue;
    expect(await redeemWidgetActions()).toBe(0);
    expect(noteWrites).toEqual([]);
  });

  it("asks the queue nothing where there is no home screen", async () => {
    const bridge = await import("../platform/widgetBridge");
    native = false;
    expect(await redeemWidgetActions()).toBe(0);
    expect(bridge.readWidgetActions).not.toHaveBeenCalled();
  });
});

describe("when it is written", () => {
  it("coalesces a burst of triggers into one write", async () => {
    scheduleWidgetRefresh();
    scheduleWidgetRefresh();
    scheduleWidgetRefresh();
    await vi.advanceTimersByTimeAsync(500);
    expect(written).toHaveLength(1);
  });

  it("does not write a second snapshot on top of a run in flight", async () => {
    // Two snapshots back to back differ only in `writtenAt` — and every tick
    // made against the first would become unresolvable.
    const first = refreshWidgets();
    const second = refreshWidgets();
    await Promise.all([first, second]);
    expect(written).toHaveLength(2); // the in-flight one, then exactly one repeat
  });

  it("drops a scheduled write when the vault is cleared in between", async () => {
    scheduleWidgetRefresh();
    await clearWidgets();
    await vi.advanceTimersByTimeAsync(500);
    expect(cleared).toBe(1);
    expect(written).toEqual([]);
  });

  it("writes nothing at all where there is no home screen", async () => {
    native = false;
    await refreshWidgets();
    scheduleWidgetRefresh();
    await vi.advanceTimersByTimeAsync(500);
    expect(written).toEqual([]);
  });
});

describe("what the app's storage keeps of a row (review widget-stempel-nachzug-1, FP2)", () => {
  it("keeps neither a database task's title nor a checkbox's line, with titles on or off", async () => {
    for (const widgetShowTitles of [true, false]) {
      settings = { ...settings, widgetShowTitles };
      tasks = [
        task({ id: "a", title: "Arzttermin Dr. Kern", due: "2026-09-23", path: "Aufgaben/A1.md" }),
        task({ id: "b", source: "note", title: "Steuererklärung abgeben", due: "2026-09-23", path: "Haushalt.md", ordinal: 0, line: { ordinal: 0, text: "Steuererklärung abgeben 📅 2026-09-23" } }),
      ];
      await refreshWidgets();
      const stored = prefs.get("widget-refs-v1")!;
      expect(stored).not.toContain("Arzttermin");
      expect(stored).not.toContain("Steuererklärung");
      expect(stored).not.toContain("2026-09-23");
      const refs = (await readWidgetRefs())!.refs.filter((ref) => ref !== null);
      for (const ref of refs) expect(ref!.shown).toMatch(/^[0-9a-f]{64}$/);
      expect(refs.find((ref) => ref!.ordinal === 0)!.textHash).toMatch(/^[0-9a-f]{64}$/);
      expect(refs.some((ref) => "text" in ref!)).toBe(false);
    }
  });

  it("ticks nothing from a table that still holds a line's text, and writes that text over", async () => {
    // A table as the build before kept it: the line in the clear, no digest.
    noteText = "- [ ] Drucker einrichten 📅 2026-09-23\n";
    tasks = [task({ id: "n", source: "note", title: "Drucker einrichten", due: "2026-09-23", path: "Haushalt.md", ordinal: 0, line: { ordinal: 0, text: "Drucker einrichten 📅 2026-09-23" } })];
    await refreshWidgets();
    const table = (await readWidgetRefs())!;
    const { textHash: _digest, ...plain } = table.refs[0]!;
    prefs.set("widget-refs-v1", JSON.stringify({ ...table, refs: [{ ...plain, text: "Drucker einrichten 📅 2026-09-23" }] }));
    queue = [{ id: 1, index: 0, snapshotAt: table.writtenAt, at: table.writtenAt, key: table.refs[0]!.key }];

    await catchUpWidgets();

    // When in doubt the tap lapses; the next table keeps a digest only.
    expect(noteWrites).toEqual([]);
    expect(clearedIds).toEqual([1]);
    expect(prefs.get("widget-refs-v1")).not.toContain("Drucker");
  });

  it("finds the line by its digest, and not a line that only stands at its place", async () => {
    noteText = "- [ ] Drucker einrichten 📅 2026-09-23\n";
    tasks = [task({ id: "n", source: "note", title: "Drucker einrichten", due: "2026-09-23", path: "Haushalt.md", ordinal: 0, line: { ordinal: 0, text: "Drucker einrichten 📅 2026-09-23" } })];
    await refreshWidgets();
    const at = last().writtenAt;
    noteText = "- [ ] Drucker einrichten 📅 2026-09-24\n";
    queue = [{ id: 1, index: 0, snapshotAt: at, at }];
    expect(await redeemWidgetActions()).toBe(0);
    expect(noteWrites).toEqual([]);
    noteText = "- [ ] Drucker einrichten 📅 2026-09-23\n";
    queue = [{ id: 2, index: 0, snapshotAt: at, at }];
    expect(await redeemWidgetActions()).toBe(1);
    expect(noteText).toMatch(/^- \[x\] Drucker einrichten 📅 2026-09-23 ✅ 2026-09-23$/m);
  });
});

describe("a table of another vault (review widget-stempel-nachzug-1, FP1)", () => {
  it("ticks nothing and opens nothing in the vault that came after it, and drops its orders", async () => {
    tasks = [task({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    await refreshWidgets();
    const at = last().writtenAt;
    const key = last().rows[0]!.key;
    // The registry moved on; the process died before the widgets were cleared.
    activeVault = "v2";
    queue = [{ id: 1, index: 0, snapshotAt: at, at, key }];

    expect(await redeemWidgetActions()).toBe(0);
    expect(ticked).toEqual([]);
    expect(clearedIds).toEqual([1]);

    const today: string[] = [];
    const onToday = (event: Event) => void today.push((event as CustomEvent).detail.which);
    window.addEventListener("m-shortcut", onToday);
    try {
      await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${at}&k=${key}`);
      await routeWidgetOpen(`com.plainva.app://widget/open/0?at=${at}`);
    } finally {
      window.removeEventListener("m-shortcut", onToday);
    }
    expect(consumeWidgetOpen()).toBeNull();
    expect(today).toEqual(["today", "today"]);

    // Back in the vault the table belongs to, the same order counts.
    activeVault = "v1";
    queue = [{ id: 2, index: 0, snapshotAt: at, at, key }];
    expect(await redeemWidgetActions()).toBe(1);
  });

  it("treats a table that names no vault as another vault's", async () => {
    tasks = [task({ title: "Miete", due: "2026-09-23", path: "Aufgaben/Miete.md" })];
    await refreshWidgets();
    const { vault: _vault, ...table } = (await readWidgetRefs())!;
    prefs.set("widget-refs-v1", JSON.stringify(table));
    queue = [{ id: 1, index: 0, snapshotAt: table.writtenAt, at: table.writtenAt }];
    expect(await redeemWidgetActions()).toBe(0);
    expect(ticked).toEqual([]);
  });
});

describe("sealing while a write runs (review widget-stempel-nachzug-1, FP3)", () => {
  it("empties the widgets again after a write that read the rows before the seal", async () => {
    let release!: () => void;
    stall = new Promise<void>((resolve) => (release = resolve));
    tasks = [task({ title: "Arzttermin", due: "2026-09-23", path: "Aufgaben/A.md" })];
    const write = refreshWidgets();
    await vi.advanceTimersByTimeAsync(0);
    const seal = clearWidgets();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await Promise.all([write, seal]);

    // The stalled write put its full snapshot back; the seal took it away again.
    expect(written).toHaveLength(1);
    expect(cleared).toBe(2);
    expect((await readWidgetRefs())!.refs).toEqual([]);
  });

  it("keeps a write that started after the seal", async () => {
    let release!: () => void;
    stall = new Promise<void>((resolve) => (release = resolve));
    tasks = [task({ title: "Arzttermin", due: "2026-09-23", path: "Aufgaben/A.md" })];
    const first = refreshWidgets();
    await vi.advanceTimersByTimeAsync(0);
    const seal = clearWidgets();
    await vi.advanceTimersByTimeAsync(0);
    // The vault that came next asks for its snapshot while the first write still runs.
    tasks = [task({ title: "Neu", due: "2026-09-23", path: "Aufgaben/N.md" })];
    const next = refreshWidgets();
    release();
    stall = null;
    await Promise.all([first, seal, next]);

    expect(written).toHaveLength(2);
    expect(cleared).toBe(1);
    expect(last().rows.map((row) => row.title)).toEqual(["Neu"]);
    expect((await readWidgetRefs())!.refs).toHaveLength(1);
  });
});
