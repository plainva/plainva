import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IPimTarget, PimEvent } from "../src/pim/types.ts";

const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as T[];
    return rows[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const NOW = Date.parse("2026-08-01T12:00:00Z");

/** Write side is irrelevant for the pull-worker tests — hard-fail stubs. */
const unusedWrites = {
  createEvent: async () => {
    throw new Error("not under test");
  },
  updateEvent: async () => {
    throw new Error("not under test");
  },
  deleteEvent: async () => {
    throw new Error("not under test");
  },
  createTask: async () => {
    throw new Error("not under test");
  },
  updateTask: async () => {
    throw new Error("not under test");
  },
  deleteTask: async () => {
    throw new Error("not under test");
  },
};

function fakeTarget(events: PimEvent[], opts: { failCalendar?: string } = {}): IPimTarget {
  return {
    ...unusedWrites,
    provider: "caldav",
    listCalendars: vi.fn(async () => [
      { id: "cal1", name: "Privat" },
      { id: "cal2", name: "Arbeit" },
    ]),
    pullEvents: vi.fn(async (calendarId: string) => {
      if (calendarId === opts.failCalendar) throw new Error("boom");
      return { events: events.filter((e) => e.calendarId === calendarId) };
    }),
    listTaskLists: vi.fn(async () => [{ id: "l1", name: "Aufgaben" }]),
    pullTasks: vi.fn(async () => ({ tasks: [{ uid: "t1", listId: "l1", title: "T", completed: false }] })),
  };
}

function ev(uid: string, calendarId: string, startIso: string): PimEvent {
  const ts = Date.parse(startIso);
  return { uid, calendarId, title: uid, start: { ts }, end: { ts: ts + 3600_000 }, allDay: false };
}

describe("PimWorker", () => {
  let cache: PimCacheRepository;

  beforeEach(async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: true });
  });

  it("refreshes calendars, the event window and selected task lists of enabled accounts", async () => {
    const target = fakeTarget([ev("e1", "cal1", "2026-08-02T10:00:00Z")]);
    const dataChanged = vi.fn();
    const statuses: string[] = [];
    const worker = new PimWorker({
      cache,
      buildTarget: async () => target,
      onDataChanged: dataChanged,
      onStatusChange: (s) => statuses.push(s),
      now: () => NOW,
    });
    await worker.triggerImmediate();

    const cals = await cache.listCalendars("a1");
    expect(cals.map((c) => c.id).sort()).toEqual(["cal1", "cal2"]);
    const events = await cache.listEvents(NOW - 86400_000, NOW + 30 * 86400_000);
    expect(events.map((e) => e.uid)).toEqual(["e1"]);
    // Task LISTS are cached; tasks for SELECTED lists — and a new list is
    // selected by default, like a new calendar (feedback round 2026-09-01, E4).
    expect((await cache.listTaskLists("a1")).map((l) => l.id)).toEqual(["l1"]);
    expect((await cache.listTasks("a1", "l1")).map((t) => t.uid)).toEqual(["t1"]);
    expect(dataChanged).toHaveBeenCalled();
    expect(statuses).toEqual(["syncing", "idle"]);

    // Switched off by the user: the choice survives the next refresh.
    await cache.setTaskListSelected("a1", "l1", false);
    await worker.triggerImmediate();
    expect((await cache.listTaskLists("a1")).map((l) => l.selected)).toEqual([false]);
  });

  // GitHub issue 174: the principal a server confirmed decides which rows are one
  // account, so a row connected before it was recorded gets it on its fetch.
  it("records this device's confirmed access under its id, keeps the other devices' entries, and writes nothing once it is there", async () => {
    const other = { url: "http://192.168.1.5/remote.php/dav", user: "anna", principal: "http://192.168.1.5/remote.php/dav/principals/users/anna/" };
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: { url: "https://cloud.example.com", user: "anna", confirmedAccess: { phone: other } }, enabled: true });
    const mine = { url: "https://cloud.example.com", user: "anna", principal: "https://cloud.example.com/remote.php/dav/principals/users/anna/" };
    const target = { ...fakeTarget([]), confirmedAccess: () => mine };
    const update = vi.spyOn(cache, "updateAccountConfigValue");
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW, deviceId: async () => "laptop" });
    await worker.triggerImmediate();
    const [row] = await cache.listAccounts();
    expect(row.config).toEqual({ url: "https://cloud.example.com", user: "anna", confirmedAccess: { laptop: { ...mine, seq: 1 }, phone: other } });
    expect(row.label).toBe("NC");

    // The next fetch finds its entry in place: no write, nothing that could
    // travel to the other device again.
    const before = JSON.stringify(row.config);
    await worker.triggerImmediate();
    expect(JSON.stringify((await cache.listAccounts())[0].config)).toBe(before);
    expect(await update.mock.results.at(-1)?.value).toBe(false);
  });

  it("records no access without a device id", async () => {
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: { url: "https://cloud.example.com", user: "anna" }, enabled: true });
    const target = { ...fakeTarget([]), confirmedAccess: () => ({ url: "https://cloud.example.com", user: "anna" }) };
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    expect((await cache.listAccounts())[0].config).toEqual({ url: "https://cloud.example.com", user: "anna" });
  });

  // Review 2026-11-18 (fourth round): a device sends its password only to the
  // address connected or repaired on THIS device. Another device's entry in
  // the shared row — a later one, a planted one, a LAN address — is never
  // tried, whatever happens to the own address.
  describe("an account whose own address fails", () => {
    const PUB = "https://cloud.example.com/remote.php/dav";
    const principalAt = (base: string) => new URL("/remote.php/dav/principals/users/anna/", base + "/").toString();
    const entry = (url: string, seq: number) => ({ url, user: "anna", principal: principalAt(url), seq });

    async function cycleWith(failure: Error, others: Record<string, ReturnType<typeof entry>>) {
      await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: { url: PUB, user: "anna", confirmedAccess: { laptop: entry(PUB, 1), ...others } }, enabled: true });
      const asked: string[] = [];
      const built: string[] = [];
      const worker = new PimWorker({
        cache,
        // What the shells do: the target is built from THIS device's sign-in, whose address is PUB.
        buildTarget: async () => {
          built.push(PUB);
          return { ...fakeTarget([]), listCalendars: async () => { asked.push(PUB); throw failure; } };
        },
        now: () => NOW,
        deviceId: async () => "laptop",
      });
      await worker.triggerImmediate();
      return { asked, built, row: (await cache.listAccounts())[0] };
    }

    it("a planted entry and a certificate failure at the own address: one request, to the own address (inject)", async () => {
      const { asked, built, row } = await cycleWith(
        new TypeError("fetch failed: unable to verify the first certificate"),
        { attacker: entry("https://evil.example/remote.php/dav", 99) },
      );
      expect(built).toEqual([PUB]);
      expect(asked).toEqual([PUB]);
      expect(row.config.url).toBe(PUB);
      expect((row.config.confirmedAccess as Record<string, { url: string }>).laptop.url).toBe(PUB);
    });

    it("the own address down while another device confirmed a LAN address later: one request, to the own address (outage)", async () => {
      const { asked, row } = await cycleWith(
        Object.assign(new Error("caldav propfind 503 Service Unavailable"), { status: 503 }),
        { phone: entry("http://192.168.1.5/remote.php/dav", 2) },
      );
      expect(asked).toEqual([PUB]);
      expect(row.config.url).toBe(PUB);
    });
  });

  // S8: the choke point every provider's rows pass through. A series occurrence
  // arrives without a title of its own — which means "same as the series", not
  // "an event with no name" — and must reach the cache carrying the series'.
  it("gives an untitled series occurrence the title of its series before caching it", async () => {
    const ts = Date.parse("2026-08-03T09:00:00Z");
    const master: PimEvent = { uid: "sm1", calendarId: "cal1", title: "Jour fixe Produkt", start: { ts }, end: { ts: ts + 3600_000 }, allDay: false, recurrence: "RRULE:FREQ=WEEKLY" };
    const occurrence: PimEvent = { uid: "sm1#1", calendarId: "cal1", title: "", seriesMaster: "sm1", start: { ts }, end: { ts: ts + 3600_000 }, allDay: false };
    const worker = new PimWorker({ cache, buildTarget: async () => fakeTarget([master, occurrence]), now: () => NOW });
    await worker.triggerImmediate();

    // The master itself is deliberately absent from the grid (`recurrence IS
    // NULL`), so what the calendar shows is the occurrence — and it is named.
    const events = await cache.listEvents(NOW - 86400_000, NOW + 30 * 86400_000);
    expect(events.map((e) => [e.uid, e.title])).toEqual([["sm1#1", "Jour fixe Produkt"]]);
  });

  // Issue #34: a CalDAV reminder list must not reach the calendar picker, and
  // the listing is fetched ONCE — `listTaskLists` gets the collections handed in.
  it("keeps VTODO-only collections out of the calendars and reuses the one listing", async () => {
    const collections = [
      { id: "cal1", name: "Home", supportsEvents: true, supportsTasks: false },
      { id: "rem1", name: "Reminders", supportsEvents: false, supportsTasks: true },
    ];
    const listTaskLists = vi.fn(async (given?: typeof collections) =>
      (given ?? []).filter((c) => c.supportsTasks).map((c) => ({ id: c.id, name: c.name }))
    );
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "caldav",
      listCalendars: vi.fn(async () => collections),
      pullEvents: vi.fn(async () => ({ events: [] })),
      listTaskLists: listTaskLists as unknown as IPimTarget["listTaskLists"],
      pullTasks: async () => ({ tasks: [] }),
    };
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();

    expect((await cache.listCalendars("a1")).map((c) => c.id)).toEqual(["cal1"]);
    expect((await cache.listTaskLists("a1")).map((l) => l.id)).toEqual(["rem1"]);
    expect(target.listCalendars).toHaveBeenCalledTimes(1);
    expect(listTaskLists).toHaveBeenCalledWith(collections);
  });

  // The failure used to be swallowed (`.catch(() => null)`) and read as "this
  // account has no task lists" — silently and for good.
  it("keeps the known task lists and records the reason when discovery fails", async () => {
    let failLists = false;
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "caldav",
      listCalendars: async () => [{ id: "cal1", name: "Home", supportsEvents: true }],
      pullEvents: async () => ({ events: [] }),
      listTaskLists: async () => {
        if (failLists) throw new Error("caldav PROPFIND 503");
        return [{ id: "l1", name: "Reminders" }];
      },
      pullTasks: async () => ({ tasks: [] }),
    };
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    expect((await cache.listTaskLists("a1")).map((l) => l.id)).toEqual(["l1"]);
    await cache.setTaskListSelected("a1", "l1", true);

    failLists = true;
    await worker.triggerImmediate();
    // Selection survives; the reason is readable for the settings UI.
    expect((await cache.listTaskLists("a1")).map((l) => [l.id, l.selected])).toEqual([["l1", true]]);
    expect((await cache.getScopeState("a1", "tasklists"))?.lastError).toContain("503");

    failLists = false;
    await worker.triggerImmediate();
    expect((await cache.getScopeState("a1", "tasklists"))?.lastError).toBeNull();
  });

  // Finding B2 (19.10.): ticked at the provider, never ticked in Plainva. One
  // list that failed ended the account's cycle, so no list after it was asked,
  // and the reason stood on no row anything shows.
  it("a task list that fails costs only that list and says why on its own row", async () => {
    let failA = true;
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "google",
      listCalendars: async () => [{ id: "cal1", name: "Home", supportsEvents: true }],
      pullEvents: async () => ({ events: [] }),
      listTaskLists: async () => [
        { id: "la", name: "Arbeit" },
        { id: "lb", name: "Privat" },
      ],
      pullTasks: vi.fn(async (listId: string) => {
        if (listId === "la" && failA) throw new Error("google api 500 (INTERNAL) for https://tasks.googleapis.com/tasks/v1/lists/la/tasks");
        return { tasks: [{ uid: `t-${listId}`, listId, title: "T", completed: true }] };
      }),
    };
    const statuses: Array<[string, string | undefined]> = [];
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW, onStatusChange: (s, m) => statuses.push([s, m]) });
    await worker.triggerImmediate();

    // The other list arrived, whatever the list before it did.
    expect((await cache.listTasks("a1", "lb")).map((t) => [t.uid, t.completed])).toEqual([["t-lb", true]]);
    expect((await cache.getScopeState("a1", "tasks:la"))?.lastError).toContain("500");
    expect((await cache.getScopeState("a1", "tasks:lb"))?.lastError ?? null).toBeNull();
    // The account says so, and the line above the task views names the list.
    expect(statuses.at(-1)?.[0]).toBe("error");
    const problems = await cache.listSyncProblems();
    expect(problems.map((p) => [p.taskListId, p.taskListName])).toEqual([["la", "Arbeit"]]);

    failA = false;
    await worker.triggerImmediate();
    expect((await cache.listTasks("a1", "la")).map((t) => t.uid)).toEqual(["t-la"]);
    expect(await cache.listSyncProblems()).toEqual([]);
    expect(statuses.at(-1)?.[0]).toBe("idle");
  });

  it("asks for the task lists even when a calendar's sign-in failed, then parks the account", async () => {
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "google",
      listCalendars: async () => [{ id: "cal1", name: "Home", supportsEvents: true }],
      pullEvents: async () => {
        throw Object.assign(new Error("google api 401 (UNAUTHENTICATED)"), { status: 401 });
      },
      listTaskLists: async () => [{ id: "l1", name: "Aufgaben" }],
      pullTasks: vi.fn(async () => ({ tasks: [{ uid: "t1", listId: "l1", title: "T", completed: true }] })),
    };
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();

    expect(target.pullTasks).toHaveBeenCalledWith("l1");
    expect((await cache.listTasks("a1", "l1")).map((t) => t.completed)).toEqual([true]);
    // Still the account's failure: the sign-in is what parks it.
    expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("fatal");
  });

  it("asks no list once the listing itself was refused for the sign-in", async () => {
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "google",
      listCalendars: async () => [],
      pullEvents: async () => ({ events: [] }),
      listTaskLists: async () => {
        throw Object.assign(new Error("google api 401 (UNAUTHENTICATED)"), { status: 401 });
      },
      pullTasks: vi.fn(async () => ({ tasks: [] })),
    };
    await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    expect(target.pullTasks).not.toHaveBeenCalled();
    expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("fatal");
  });

  it("skips deselected calendars and disabled accounts", async () => {
    const target = fakeTarget([ev("e1", "cal1", "2026-08-02T10:00:00Z"), ev("e2", "cal2", "2026-08-03T10:00:00Z")]);
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    await cache.setCalendarSelected("a1", "cal1", false);
    await worker.triggerImmediate();
    // cal1 was pulled in cycle 1 only — cycle 2 skips the deselected calendar.
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.filter((c) => c[0] === "cal1").length).toBe(1);
    const events = await cache.listEvents(0, NOW + 365 * 86400_000);
    expect(events.map((e) => e.uid)).toEqual(["e2"]);

    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: false });
    const before = (target.listCalendars as ReturnType<typeof vi.fn>).mock.calls.length;
    await worker.triggerImmediate();
    expect((target.listCalendars as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before); // untouched
  });

  it("isolates a failing calendar: the others still refresh and the error surfaces", async () => {
    const target = fakeTarget([ev("ok1", "cal2", "2026-08-02T10:00:00Z")], { failCalendar: "cal1" });
    const statuses: Array<{ s: string; m?: string }> = [];
    const worker = new PimWorker({
      cache,
      buildTarget: async () => target,
      onStatusChange: (s, m) => statuses.push({ s, m }),
      now: () => NOW,
    });
    await worker.triggerImmediate();
    // cal2 refreshed despite cal1 failing…
    const events = await cache.listEvents(0, NOW + 365 * 86400_000);
    expect(events.map((e) => e.uid)).toEqual(["ok1"]);
    // …and the error is recorded per scope + account and surfaced.
    expect((await cache.getScopeState("a1", "events:cal1"))?.lastError).toBe("boom");
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBe("boom");
    expect(statuses[statuses.length - 1]).toMatchObject({ s: "error" });
    expect(statuses[statuses.length - 1].m).toContain("boom");
  });

  it("a superseding stop aborts the running cycle before it writes stale data", async () => {
    let resolvePull: ((v: { events: PimEvent[] }) => void) | null = null;
    const target: IPimTarget = {
      ...unusedWrites,
      provider: "caldav",
      listCalendars: async () => [{ id: "cal1", name: "P" }],
      pullEvents: () => new Promise((res) => (resolvePull = res)),
      listTaskLists: async () => [],
      pullTasks: async () => ({ tasks: [] }),
    };
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    const cycle = worker.triggerImmediate();
    // Wait until the pull is in flight, then stop the worker.
    await vi.waitFor(() => {
      if (!resolvePull) throw new Error("not yet");
    });
    worker.stop();
    resolvePull!({ events: [ev("late", "cal1", "2026-08-02T10:00:00Z")] });
    await cycle;
    expect(await cache.listEvents(0, NOW + 365 * 86400_000)).toEqual([]);
  });

  // Error isolation was there from the start; TIME isolation was not. An expired
  // sign-in spends its timeouts before it fails, and every account behind it
  // waited — "the second calendar takes forever" (finding 2026-07-30).
  it("refreshes accounts side by side, so one hanging account does not hold up the rest", async () => {
    await cache.upsertAccount({ id: "a2", provider: "caldav", label: "Zweitkonto", config: {}, enabled: true });
    let release: () => void = () => {};
    const hangs = new Promise<void>((resolve) => (release = resolve));
    const stuck: IPimTarget = {
      ...unusedWrites,
      provider: "caldav",
      listCalendars: async () => {
        await hangs;
        return [{ id: "late-cal", name: "Spaet" }];
      },
      pullEvents: async () => ({ events: [] }),
      listTaskLists: async () => [],
      pullTasks: async () => ({ tasks: [] }),
    };
    const worker = new PimWorker({
      cache,
      buildTarget: async (account) => (account.id === "a1" ? stuck : fakeTarget([])),
      now: () => NOW,
    });

    const cycle = worker.triggerImmediate();
    // The second account's calendars must be there while the first still hangs.
    await vi.waitFor(async () => {
      expect((await cache.listCalendars("a2")).map((c) => c.id).sort()).toEqual(["cal1", "cal2"]);
    });
    expect(await cache.listCalendars("a1")).toEqual([]);

    release();
    await cycle;
    expect((await cache.listCalendars("a1")).map((c) => c.id)).toEqual(["late-cal"]);
  });

  /**
   * A dead sign-in is an ANSWER, and asking it again every cycle costs a
   * connection, its timeouts and its retries — forever, on a phone that is
   * paying for those rounds (N1/S2). The account keeps saying what is wrong;
   * only the pointless trip is gone.
   */
  describe("an account whose sign-in is gone", () => {
    /**
     * An automatic cycle — `triggerImmediate` deliberately un-parks, so the
     * skip can only be observed on a cycle the worker ran by itself. The worker
     * stays started afterwards: `stop()` would make the manual refresh below a
     * no-op, which is correct behaviour for a stopped worker and the wrong
     * setup for this question.
     */
    const started: PimWorker[] = [];
    async function autoCycle(worker: PimWorker): Promise<void> {
      worker.start();
      started.push(worker);
      await new Promise((r) => setTimeout(r, 0));
    }
    afterEach(() => {
      for (const w of started.splice(0)) w.stop();
    });

    function workerFor(target: IPimTarget, extra: Record<string, unknown> = {}): PimWorker {
      return new PimWorker({ cache, buildTarget: async () => target, now: () => NOW, ...extra });
    }

    // Since 2026-12-18 (anmelde-urteil): a new run asks a persisted failure
    // once, because a failure an earlier run wrote down may have been a passing
    // one read wrongly. If it is still refused, it parks again in this run.
    it("asks a persisted failure once on a new runtime, and parks it again if it still fails", async () => {
      await cache.setScopeState("a1", "account", { lastError: "invalid_grant", lastErrorKind: "fatal", authRevision: "old-login" });
      const refused = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      const worker = workerFor(refused, { accountAuthRevision: async () => "old-login" });
      await autoCycle(worker);
      await vi.waitFor(() => expect(refused.listCalendars).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 10));
      worker.stop();
      await autoCycle(worker);
      await new Promise((r) => setTimeout(r, 10));
      expect(refused.listCalendars).toHaveBeenCalledTimes(1);
      const repaired = fakeTarget([]);
      await autoCycle(workerFor(repaired, { accountAuthRevision: async () => "fresh-login" }));
      await vi.waitFor(() => expect(repaired.listCalendars).toHaveBeenCalledTimes(1));
      await vi.waitFor(async () => expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBeNull());
    });

    it("a fresh login also wakes failures written before revisions existed", async () => {
      await cache.setScopeState("a1", "account", { lastError: "invalid_grant", lastErrorKind: "fatal" });
      const target = fakeTarget([]);
      await autoCycle(workerFor(target, { accountAuthRevision: async () => "fresh-login" }));
      expect(target.listCalendars).toHaveBeenCalledTimes(1);
    });

    it("a late old failure cannot park credentials saved during its request", async () => {
      let revision = "old-login";
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => { release = resolve; });
      const failed = vi.fn(async () => { await waiting; throw new Error("invalid_grant"); });
      const worker = workerFor({ ...fakeTarget([]), listCalendars: failed }, { accountAuthRevision: async () => revision });
      const cycle = worker.triggerImmediate();
      await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
      revision = "fresh-login";
      release();
      await cycle;
      expect((await cache.getScopeState("a1", "account"))?.authRevision).toBe("old-login");
      const repaired = fakeTarget([]);
      await autoCycle(workerFor(repaired, { accountAuthRevision: async () => revision }));
      expect(repaired.listCalendars).toHaveBeenCalledTimes(1);
    });

    it("a failed fresh login is parked again without repeated automatic requests", async () => {
      const failed = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      const worker = workerFor(failed, { accountAuthRevision: async () => "fresh-login" });
      await worker.triggerImmediate();
      await autoCycle(worker);
      expect(failed.listCalendars).toHaveBeenCalledTimes(1);
      expect((await cache.getScopeState("a1", "account"))?.authRevision).toBe("fresh-login");
    });

    it("a credential read failure does not treat a parked login as replaced", async () => {
      const failed = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      let revision: () => Promise<string> = async () => "old-login";
      const worker = workerFor(failed, { accountAuthRevision: () => revision() });
      await worker.triggerImmediate();
      revision = async () => { throw new Error("keychain locked"); };
      await autoCycle(worker);
      expect(failed.listCalendars).toHaveBeenCalledTimes(1);
    });

    it("is skipped once its last failure was an answer, and keeps saying so", async () => {
      const target = fakeTarget([]);
      const failing = { ...target, listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      const worker = workerFor(failing as IPimTarget);
      await worker.triggerImmediate();
      expect(failing.listCalendars).toHaveBeenCalledTimes(1);
      const after = await cache.getScopeState("a1", "account");
      expect(after?.lastErrorKind).toBe("fatal");

      // The next automatic cycle must not spend a round on it…
      await autoCycle(worker);
      expect(failing.listCalendars).toHaveBeenCalledTimes(1);
      // …and the state stays exactly as it was, so the UI still explains why.
      expect((await cache.getScopeState("a1", "account"))?.lastError).toContain("invalid_grant");
    });

    it("says the standing state rather than reporting a clean cycle", async () => {
      const failing = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      const statuses: Array<[string, string | undefined]> = [];
      const worker = workerFor(failing as IPimTarget, {
        onStatusChange: (s: string, m?: string) => statuses.push([s, m]),
        parkedMessage: "sign-in required",
      });
      await worker.triggerImmediate();
      statuses.length = 0;
      await autoCycle(worker);
      expect(statuses.at(-1)).toEqual(["error", "sign-in required"]);
    });

    /** The user asking is exactly the moment to stop assuming it is still dead. */
    it("is asked again when the user refreshes by hand", async () => {
      const failing = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("invalid_grant"); }) };
      const worker = workerFor(failing as IPimTarget);
      await worker.triggerImmediate();
      await autoCycle(worker);
      expect(failing.listCalendars).toHaveBeenCalledTimes(1);
      await worker.triggerImmediate();
      expect(failing.listCalendars).toHaveBeenCalledTimes(2);
    });

    /** A dropped request is not an answer — parking it would hide a network blip.
     *  The next TICK asks again: one interval later, which is what the clock says. */
    it("keeps asking after a temporary failure", async () => {
      const flaky = { ...fakeTarget([]), listCalendars: vi.fn(async () => { throw new Error("network timeout"); }) };
      let clock = NOW;
      const worker = workerFor(flaky as IPimTarget, { now: () => clock });
      await worker.triggerImmediate();
      expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("transient");
      clock += 2 * 60_000;
      await autoCycle(worker);
      expect(flaky.listCalendars).toHaveBeenCalledTimes(2);
    });

    /**
     * "error sending request" parked an account for days (finding 2026-09-24):
     * a request that got no answer is not an answer. A new failure of that kind
     * is retried with the normal backoff…
     */
    it("keeps asking after a request that was sent and never answered", async () => {
      const unreachable = {
        ...fakeTarget([]),
        listCalendars: vi.fn(async () => {
          throw new Error("error sending request for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250)");
        }),
      };
      let clock = NOW;
      const worker = workerFor(unreachable as IPimTarget, { now: () => clock });
      await worker.triggerImmediate();
      expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("transient");
      clock += 2 * 60_000;
      await autoCycle(worker);
      expect(unreachable.listCalendars).toHaveBeenCalledTimes(2);
    });

    /** …and an account an older build already parked on it resumes on start. */
    it("resumes an account parked on a send failure by an older build", async () => {
      await cache.setScopeState("a1", "account", {
        lastError: "error sending request for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250)",
        lastErrorKind: "fatal",
        authRevision: "same-login",
      });
      const target = fakeTarget([]);
      await autoCycle(workerFor(target, { accountAuthRevision: async () => "same-login" }));
      expect(target.listCalendars).toHaveBeenCalledTimes(1);
      expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBeNull();
    });

    /** A row written before the column existed reads as unknown, never as parked. */
    it("retries a state that carries no verdict", async () => {
      await cache.setScopeState("a1", "account", { lastError: "something from an older build" });
      const target = fakeTarget([]);
      const worker = workerFor(target);
      await autoCycle(worker);
      expect(target.listCalendars).toHaveBeenCalledTimes(1);
    });

    /**
     * A cycle can COMPLETE and still report a failing calendar. That failure
     * needs its verdict too — otherwise a revoked sign-in that surfaces per
     * calendar rather than per account would never park, and the account would
     * keep spending its rounds exactly as before.
     */
    it("records the verdict for a failure the cycle survived", async () => {
      const target = {
        ...fakeTarget([]),
        pullEvents: vi.fn(async () => {
          throw new Error("invalid_grant");
        }),
      };
      const worker = workerFor(target as IPimTarget);
      await worker.triggerImmediate();
      const st = await cache.getScopeState("a1", "account");
      expect(st?.lastError).toContain("invalid_grant");
      expect(st?.lastErrorKind).toBe("fatal");
    });

    /** A cycle that gets through clears the verdict too — otherwise the row would
     *  still read "fatal" and park the account on the next failure of ANY kind. */
    it("clears the verdict when a cycle gets through", async () => {
      await cache.setScopeState("a1", "account", { lastError: "invalid_grant", lastErrorKind: "fatal" });
      const worker = workerFor(fakeTarget([]));
      await worker.triggerImmediate();
      const st = await cache.getScopeState("a1", "account");
      expect(st?.lastError).toBeNull();
      expect(st?.lastErrorKind).toBeNull();
    });
  });

});

/**
 * C2/S18 — the incremental event pull.
 *
 * A calendar's rows are a read-only cache, so a delta bug does not lose vault
 * data; what it CAN do is empty a calendar quietly, or park it on a feed it can
 * no longer follow. Both are tested here, because both are invisible on the
 * surface: a calendar that shows nothing looks exactly like a calendar that IS
 * empty, and one that stopped updating looks exactly like one where nothing
 * happened.
 */
describe("PimWorker delta pull (S18)", () => {
  let cache: PimCacheRepository;

  beforeEach(async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: true });
  });

  /** A target that answers incrementally; every delta call is recorded. */
  function deltaTarget(opts: {
    full?: PimEvent[];
    steps?: Array<{ events?: PimEvent[]; deletedUids?: string[]; nextCursor?: string; throws?: string }>;
  }) {
    const calls: Array<{ cursor: string | null }> = [];
    let step = 0;
    const t: IPimTarget = {
      ...unusedWrites,
      provider: "caldav",
      listCalendars: vi.fn(async () => [{ id: "cal1", name: "Privat" }]),
      pullEvents: vi.fn(async () => ({ events: opts.full ?? [] })),
      pullEventsDelta: vi.fn(async (_calId: string, cursor: string | null) => {
        calls.push({ cursor });
        // A seeding call (cursor === null) only hands back a token.
        if (cursor === null) return { events: [], deletedUids: [], nextCursor: "tok-0" };
        const s = opts.steps?.[step++] ?? {};
        if (s.throws) throw new Error(s.throws);
        return { events: s.events ?? [], deletedUids: s.deletedUids ?? [], nextCursor: s.nextCursor ?? "tok-n" };
      }),
      listTaskLists: vi.fn(async () => []),
      pullTasks: vi.fn(async () => ({ tasks: [] })),
    };
    return { target: t, calls };
  }

  const range = (from = NOW - 86400_000, to = NOW + 30 * 86400_000) => [from, to] as const;

  it("seeds the cursor from the full refresh and pulls incrementally afterwards", async () => {
    const { target, calls } = deltaTarget({
      full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")],
      steps: [{ events: [ev("e2", "cal1", "2026-08-03T10:00:00Z")], nextCursor: "tok-1" }],
    });
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();

    // First cycle: full refresh, and the token was fetched BEFORE the listing —
    // a change landing during it is caught next cycle, never dropped in a gap.
    expect(calls[0]?.cursor).toBeNull();
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect((await cache.listEvents(...range())).map((e) => e.uid)).toEqual(["e1"]);

    await worker.triggerImmediate();
    // Second cycle: no listing, the stored token instead.
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect(calls[1]?.cursor).toBe("tok-0");
    expect((await cache.listEvents(...range())).map((e) => e.uid).sort()).toEqual(["e1", "e2"]);
  });

  it("never deletes an event the delta did not name", async () => {
    // The whole point of the step. `e1` is not in the page at all; a windowed
    // refresh would rewrite the window, a delta must leave it alone.
    const { target } = deltaTarget({
      full: [ev("e1", "cal1", "2026-08-02T10:00:00Z"), ev("e2", "cal1", "2026-08-03T10:00:00Z")],
      steps: [{ deletedUids: ["e2"], nextCursor: "tok-1" }],
    });
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    await worker.triggerImmediate();
    expect((await cache.listEvents(...range())).map((e) => e.uid)).toEqual(["e1"]);
  });

  it("drops the cursor when a delta fails, so the next cycle heals itself", async () => {
    const { target, calls } = deltaTarget({
      full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")],
      steps: [{ throws: "410 gone" }],
    });
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    await worker.triggerImmediate();
    expect((await cache.getScopeState("a1", "events:cal1"))?.cursor).toBeNull();
    expect((await cache.getScopeState("a1", "events:cal1"))?.lastError).toContain("410");

    // Third cycle: a full refresh again, and a fresh seed.
    await worker.triggerImmediate();
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
    expect(calls.at(-1)?.cursor).toBeNull();
    // …and the calendar is intact rather than parked on a dead feed.
    expect((await cache.listEvents(...range())).map((e) => e.uid)).toEqual(["e1"]);
  });

  it("re-anchors with a full refresh once the cursor has aged out", async () => {
    const { target } = deltaTarget({ full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")], steps: [{}] });
    let clock = NOW;
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => clock });
    await worker.triggerImmediate();
    clock = NOW + 61 * 60 * 1000; // past FULL_REFRESH_MAX_AGE_MS
    await worker.triggerImmediate();
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2);
  });

  describe("a change of the device's zone (anker-nach-zonenwechsel, 2026-12-30)", () => {
    const HOME = process.env.TZ;
    afterEach(() => {
      process.env.TZ = HOME;
    });
    const fulls = (t: IPimTarget) => (t.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length;

    it("makes the next cycle a full refresh, and records the new zone with it", async () => {
      process.env.TZ = "Europe/Berlin";
      const { target } = deltaTarget({ full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")], steps: [{}, {}, {}] });
      const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
      await worker.triggerImmediate();
      await worker.triggerImmediate();
      expect(fulls(target), "the same zone stays on deltas").toBe(1);
      process.env.TZ = "Asia/Tokyo";
      await worker.triggerImmediate();
      expect(fulls(target)).toBe(2);
      expect(JSON.parse((await cache.getScopeState("a1", "events:cal1"))!.cursor!).z).toBe("Asia/Tokyo");
      await worker.triggerImmediate();
      expect(fulls(target), "then deltas again").toBe(2);
    });

    it("keeps the zone in the cursor through every delta, so no delta costs a full refresh (F2, M9)", async () => {
      process.env.TZ = "Europe/Berlin";
      const { target } = deltaTarget({ full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")], steps: [{}, {}, {}, {}] });
      const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
      for (let i = 0; i < 5; i++) {
        await worker.triggerImmediate();
        expect(JSON.parse((await cache.getScopeState("a1", "events:cal1"))!.cursor!).z, `after cycle ${i + 1}`).toBe("Europe/Berlin");
      }
      expect(fulls(target)).toBe(1);
    });

    it("costs a provider of fixed instants no full refresh, and keeps no zone in its cursor (F13)", async () => {
      process.env.TZ = "Europe/Berlin";
      await cache.upsertAccount({ id: "a1", provider: "google", label: "G", config: {}, enabled: true });
      const { target } = deltaTarget({ full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")], steps: [{}, {}, {}] });
      const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
      await worker.triggerImmediate();
      process.env.TZ = "Asia/Tokyo";
      await worker.triggerImmediate();
      expect(fulls(target)).toBe(1);
      expect(JSON.parse((await cache.getScopeState("a1", "events:cal1"))!.cursor!).z).toBeUndefined();
    });

    it("counts a cursor written before the zone was recorded as another zone, once", async () => {
      process.env.TZ = "Europe/Berlin";
      const { target } = deltaTarget({ full: [ev("e1", "cal1", "2026-08-02T10:00:00Z")], steps: [{}, {}] });
      await cache.setScopeState("a1", "events:cal1", { cursor: JSON.stringify({ t: "tok-old", f: NOW - 60_000 }) });
      const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
      await worker.triggerImmediate();
      expect(fulls(target)).toBe(1);
      await worker.triggerImmediate();
      expect(fulls(target)).toBe(1);
    });
  });

  it("keeps doing full refreshes for a provider without a change feed", async () => {
    // The optional method is the whole gate: an adapter that does not implement
    // it must be untouched by this step.
    const target = fakeTarget([ev("e1", "cal1", "2026-08-02T10:00:00Z")]);
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    await worker.triggerImmediate();
    expect((target.pullEvents as ReturnType<typeof vi.fn>).mock.calls.length).toBe(4); // 2 calendars x 2 cycles
    expect((await cache.getScopeState("a1", "events:cal1"))?.cursor).toBeNull();
  });

  it("does not let a failed seed cost the full refresh", async () => {
    const target = fakeTarget([ev("e1", "cal1", "2026-08-02T10:00:00Z")]);
    (target as { pullEventsDelta?: unknown }).pullEventsDelta = vi.fn(async () => {
      throw new Error("no delta today");
    });
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    expect((await cache.listEvents(...range())).map((e) => e.uid)).toEqual(["e1"]);
    expect((await cache.getScopeState("a1", "events:cal1"))?.lastError).toBeNull();
  });
});
