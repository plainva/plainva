// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";

/**
 * `aufgaben-loeschung-ueber-neustart` on the phone: the reader confirms a task
 * deletion, the undo window runs out, and the app goes into the background and
 * is ended there - the normal way an app ends on a phone. Before, the order
 * lived only in memory and the next start tombstoned the row: the task stayed
 * at the provider for good. The phone's runtime keeps it in the vault's PIM
 * data, and the first reconcile of the next start carries it out.
 *
 * Real deletion module, real reconcile, real cache on SQLite; only the
 * platform around them is played.
 */

// Node environment: `node:sqlite` cannot be bundled for jsdom on Node 22. The
// runtime announces its runs on `window`, given here before it is imported.
// Without a document it registers no "going away" listener; the test calls
// what that listener calls (`cancelInFlightTaskDeletion`).
vi.hoisted(() => {
  const g = globalThis as unknown as { window?: unknown };
  g.window ??= new EventTarget();
});
vi.mock("@capacitor/app", () => ({ App: { addListener: async () => ({ remove: async () => {} }) } }));
vi.mock("./services/mobileSettings", () => ({ getMobileSettings: () => ({ taskDatabase: "Aufgaben.base", defaultNoteType: "Task" }) }));
vi.mock("./services/syncService", () => ({ firstSyncSettled: () => true, currentDeletionJournal: () => null }));
vi.mock("./services/newNote", () => ({ configuredNoteType: () => "Task" }));
vi.mock("./services/templateVault", () => ({ phoneTemplateVault: async () => null }));

import { PimCacheRepository, initializeSchema, readTaskNoteIdentity, type IDatabaseAdapter, type IPimTarget, type PimTaskRef, type TaskAnchorRecord } from "@plainva/core";
import { KEPT_DELETION_GRACE_MS, UNDO_SEND_MS, __resetTaskDeletionsForTest, cancelInFlightTaskDeletion, collectTaskAnchors, requestTaskDeletion } from "@plainva/ui";
import { __resetTaskSyncRuntimeForTest, runMobileTaskSync, startTaskSyncRuntime, stopTaskSyncRuntime } from "./services/pim/taskSyncRuntime";
import type { MobileVault } from "./services/vaultService";

class NodeSqliteAdapter implements IDatabaseAdapter {
  private db = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> { this.db.prepare(sql).run(...(params as never[])); }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> { return this.db.prepare(sql).all(...(params as never[])) as T[]; }
  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> { return ((await this.query<T>(sql, params))[0] ?? null) as T | null; }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> { return fn(this); }
  async initialize(): Promise<void> {}
  async close(): Promise<void> { this.db.close(); }
}

const TASK_DB = `properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Offen
        - value: Erledigt
views:
  - type: table
    name: Tabelle
filters:
  and:
    - file.folder == "Aufgaben"
`;

function phoneVault(files: Map<string, string>): MobileVault {
  const anchors = () => {
    const m = new Map<string, TaskAnchorRecord[]>();
    for (const [path, content] of files) {
      const id = path.endsWith(".md") ? readTaskNoteIdentity(content) : null;
      if (id) m.set(id.uid, [...(m.get(id.uid) ?? []), { path, ctime: null, ...id }]);
    }
    return m;
  };
  return {
    vaultId: "V1",
    files: {
      readTextFile: async (p: string) => { const c = files.get(p); if (c === undefined) throw new Error("not found: " + p); return c; },
      writeTextFile: async (p: string, c: string) => { files.set(p, c); },
      exists: async (p: string) => files.has(p),
      createDir: async () => {},
      deleteItem: async (p: string) => { files.delete(p); },
    },
    queryService: {
      listNotes: async () => [...files.keys()].filter((p) => p.endsWith(".md")).map((path) => ({ path })),
      getTaskAnchors: async () => anchors(),
    },
    indexSettled: () => true,
    reindexPaths: async () => {},
  } as unknown as MobileVault;
}

function provider() {
  const deleted: PimTaskRef[] = [];
  const boom = async () => { throw new Error("not under test"); };
  const target: IPimTarget = {
    provider: "google", listCalendars: boom, pullEvents: boom, listTaskLists: boom, pullTasks: boom,
    createEvent: boom, updateEvent: boom, deleteEvent: boom, createTask: boom,
    updateTask: async () => ({ etag: '"pushed"' }),
    deleteTask: async (ref) => { deleted.push(ref); },
  };
  return { target, deleted };
}

describe("phone: a confirmed task deletion outlives the app ended in the background", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    __resetTaskDeletionsForTest();
    __resetTaskSyncRuntimeForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    __resetTaskSyncRuntimeForTest();
    vi.useRealTimers();
  });

  it("the app ended in the background after the window's end: the next start deletes the task at the provider", async () => {
    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
    await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
    await cache.setTaskListSelected("a1", "l1", true);
    await cache.replaceTasks("a1", "l1", [{ listId: "l1", uid: "u2", title: "Deleted", completed: false, etag: '"u2"' }]);
    const files = new Map([["Aufgaben.base", TASK_DB]]);
    const vault = phoneVault(files);

    // First session: the note arrives from the cache, without a request.
    startTaskSyncRuntime({ vault, cache, buildTarget: async () => null });
    await runMobileTaskSync();
    const path = "Aufgaben/Deleted.md";
    const content = files.get(path)!;
    requestTaskDeletion(collectTaskAnchors([{ path, content }]));
    files.delete(path);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    // Into the background (`appStateChange`, isActive false), then ended there by the system.
    cancelInFlightTaskDeletion();
    __resetTaskDeletionsForTest();
    __resetTaskSyncRuntimeForTest();

    // Next start, with the account reachable.
    const { target, deleted } = provider();
    startTaskSyncRuntime({ vault, cache, buildTarget: async () => target });
    await runMobileTaskSync();
    // Right after the start the kept order waits for the vault to settle.
    expect(deleted).toEqual([]);
    vi.setSystemTime(Date.now() + KEPT_DELETION_GRACE_MS);
    await runMobileTaskSync();
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", listId: "l1" })]);
    expect((await cache.getTaskStates("a1", "l1")).find((r) => r.uid === "u2")?.notePath).toBeNull();
  });

  // Review B2 of `aufgaben-loeschung-nachzug-2`: the vault left, no other
  // opened. The count went on with the left vault's cache, and the same vault
  // opened again let the kept deletion go at its first reconcile.
  it("a left vault's kept deletion counts nothing until the vault is opened again", async () => {
    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
    await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
    await cache.setTaskListSelected("a1", "l1", true);
    await cache.replaceTasks("a1", "l1", [{ listId: "l1", uid: "u2", title: "Deleted", completed: false, etag: '"u2"' }]);
    const files = new Map([["Aufgaben.base", TASK_DB]]);
    const vault = phoneVault(files);
    startTaskSyncRuntime({ vault, cache, buildTarget: async () => null });
    await runMobileTaskSync();
    const path = "Aufgaben/Deleted.md";
    requestTaskDeletion(collectTaskAnchors([{ path, content: files.get(path)! }]));
    files.delete(path);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    cancelInFlightTaskDeletion();
    __resetTaskDeletionsForTest();
    __resetTaskSyncRuntimeForTest();

    // Next start, offline: the kept order waits, and counts on.
    startTaskSyncRuntime({ vault, cache, buildTarget: async () => null });
    await vi.advanceTimersByTimeAsync(5_000);
    await runMobileTaskSync();
    const waited = async () => (await cache.getTaskStates("a1", "l1")).find((r) => r.uid === "u2")?.baseFields?.confirmedDeletion?.waited;
    const at = await waited();
    expect(at).toBe(5_000);
    stopTaskSyncRuntime(); // the vault is left
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(await waited()).toBe(at);

    const { target, deleted } = provider();
    startTaskSyncRuntime({ vault, cache, buildTarget: async () => target });
    await runMobileTaskSync();
    expect(deleted).toEqual([]);
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_GRACE_MS);
    await runMobileTaskSync();
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", listId: "l1" })]);
  });
});
