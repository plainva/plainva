// An anchor whose event has no row asks the provider about that one event (anker-loeschurteil-ohne-beleg): what each
// target answers (`lookUpEvents`), what the worker does with it (`answerLookups`), and what the cache keeps
// (`missingEventVerdict`, `settleLookup`, the proof a delta brings).
import { describe, expect, it, vi } from "vitest";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.ts";
import { DevicePimTarget, type DeviceEventRecord, type DevicePimPort } from "../src/pim/DevicePimTarget.ts";
import { GooglePimTarget } from "../src/pim/GooglePimTarget.ts";
import { GraphPimTarget } from "../src/pim/GraphPimTarget.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { EventLookupResult, IPimTarget, PimAuthProvider, PimEvent } from "../src/pim/types.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";

const { DatabaseSync } = (await import("node:sqlite")) as { DatabaseSync: new (path: string) => unknown };
class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: { prepare(sql: string): { run(...p: unknown[]): void; all(...p: unknown[]): unknown[] }; close(): void }) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...params);
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return ((this.db.prepare(sql).all(...params) as T[])[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const auth = (): PimAuthProvider => ({ getAccessToken: vi.fn(async () => "tok") });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const DAY = 86_400_000;
const NOW = Date.parse("2027-04-15T10:00:00Z");

describe("Google and Microsoft are asked at each event's address", () => {
  it("Google: found wherever it lies; 404, 410 and cancelled are proof; any other answer throws", async () => {
    expect.hasAssertions();
    const answers: Record<string, Response> = {
      moved: json({ id: "moved", status: "confirmed", summary: "far", start: { dateTime: "2031-05-01T09:00:00Z" }, end: { dateTime: "2031-05-01T10:00:00Z" } }),
      e404: json({ error: "notFound" }, 404),
      e410: json({}, 410),
      cancelled: json({ id: "cancelled", status: "cancelled" }),
    };
    const urls: string[] = [];
    const fetchFn: FetchFn = async (input) => {
      urls.push(String(input));
      return answers[String(input).split("/").pop()!]!.clone();
    };
    const r = await new GooglePimTarget(auth(), fetchFn).lookUpEvents("primary", ["moved", "e404", "e410", "cancelled"]);
    expect(r.found.map((f) => [f.uid, f.events.map((e) => new Date(e.start.ts!).toISOString())])).toEqual([["moved", ["2031-05-01T09:00:00.000Z"]]]);
    expect(r.gone).toEqual(["e404", "e410", "cancelled"]);
    expect(urls).toHaveLength(4);
    await expect(new GooglePimTarget(auth(), async () => json({}, 400)).lookUpEvents("primary", ["x"])).rejects.toThrow();
  });

  it("Microsoft: found wherever it lies, a cancelled event too; only 404 and 410 are proof", async () => {
    expect.hasAssertions();
    const item = (id: string, extra: object = {}) =>
      json({ id, subject: id, start: { dateTime: "2031-05-01T09:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2031-05-01T10:00:00.0000000", timeZone: "UTC" }, ...extra });
    const answers: Record<string, Response> = { moved: item("moved"), off: item("off", { isCancelled: true }), e404: json({}, 404), e410: json({}, 410) };
    const fetchFn: FetchFn = async (input) => answers[String(input).split("/").pop()!.split("?")[0]!]!.clone();
    const r = await new GraphPimTarget(auth(), fetchFn).lookUpEvents("cal", ["moved", "off", "e404", "e410"]);
    expect(r.found.map((f) => f.uid)).toEqual(["moved", "off"]);
    expect(r.gone).toEqual(["e404", "e410"]);
    await expect(new GraphPimTarget(auth(), async () => json({}, 401)).lookUpEvents("cal", ["moved"])).rejects.toThrow();
  });
});

describe("CalDAV is asked by UID", () => {
  const BASE = "https://dav.example.org/";
  const CAL = "https://dav.example.org/cal/";
  const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const cal = (uid: string, ...blocks: string[][]) =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...blocks.flatMap((b) => ["BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", ...b, "SUMMARY:a", "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
  const objects = new Map<string, string>([
    ["single", cal("single", ["DTSTART:20310501T090000Z", "DTEND:20310501T100000Z"])],
    [
      "series",
      cal(
        "series",
        ["DTSTART:20270101T080000Z", "DTEND:20270101T090000Z", "RRULE:FREQ=DAILY;COUNT=10", "EXDATE:20270103T080000Z"],
        // The fourth occurrence moved half a year on.
        ["RECURRENCE-ID:20270104T080000Z", "DTSTART:20270704T080000Z", "DTEND:20270704T090000Z"]
      ),
    ],
  ]);
  function server(state: { fail?: boolean; cut?: boolean; queries: string[] }): FetchFn {
    return async (_u, init) => {
      const body = String(init?.body ?? "");
      if (state.fail) return new Response("no", { status: 503 });
      const asked = /<c:text-match[^>]*>([^<]*)<\/c:text-match>/.exec(body)?.[1] ?? "";
      state.queries.push(asked);
      const ics = objects.get(asked);
      const inner = ics
        ? `<d:response><d:href>/cal/${asked}.ics</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${xml(ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
        : "";
      const cut = state.cut ? `<d:response><d:href>/cal/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status><d:error><d:number-of-matches-within-limits/></d:error></d:response>` : "";
      return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${cut}</d:multistatus>`, { status: 207 });
    };
  }
  const target = (state: { fail?: boolean; cut?: boolean; queries: string[] }) =>
    new CalDavPimTarget({ url: BASE, user: "u", pass: "p" }, server(state), undefined, { onDiagnostic: () => {} });

  it("finds a single event and a moved occurrence wherever they lie, with the series' master", async () => {
    expect.hasAssertions();
    const state = { queries: [] as string[] };
    const r = await target(state).lookUpEvents(CAL, ["single", "series#2027-01-04T08:00:00Z", "series#2027-01-05T08:00:00Z"]);
    expect(r.gone).toEqual([]);
    expect(r.found.map((f) => [f.uid, f.events.map((e) => `${e.uid} ${new Date(e.start.ts!).toISOString()}`)])).toEqual([
      ["single", ["single 2031-05-01T09:00:00.000Z"]],
      ["series#2027-01-04T08:00:00Z", ["series#2027-01-04T08:00:00Z 2027-07-04T08:00:00.000Z", "series 2027-01-01T08:00:00.000Z"]],
      ["series#2027-01-05T08:00:00Z", ["series#2027-01-05T08:00:00Z 2027-01-05T08:00:00.000Z", "series 2027-01-01T08:00:00.000Z"]],
    ]);
    // An occurrence is asked for by its series' UID.
    expect(state.queries).toEqual(["single", "series", "series"]);
  });

  it("proves deleted what no object carries and what the series lists as removed; a shortened rule says nothing", async () => {
    expect.hasAssertions();
    const r = await target({ queries: [] }).lookUpEvents(CAL, ["nothing", "series#2027-01-03T08:00:00Z", "series#2027-01-20T08:00:00Z", "nothing#2027-01-01T08:00:00Z"]);
    expect(r.found).toEqual([]);
    expect(r.gone).toEqual(["nothing", "series#2027-01-03T08:00:00Z", "nothing#2027-01-01T08:00:00Z"]);
  });

  it("throws when the calendar fails or cuts its answer short, and proves nothing", async () => {
    expect.hasAssertions();
    await expect(target({ fail: true, queries: [] }).lookUpEvents(CAL, ["nothing"])).rejects.toThrow();
    await expect(target({ cut: true, queries: [] }).lookUpEvents(CAL, ["nothing"])).rejects.toThrow();
  });
});

describe("the device's calendar", () => {
  function port(records: DeviceEventRecord[], listed = true): DevicePimPort {
    return {
      supportsReminders: false,
      listCollections: async () => (listed ? [{ id: "cal-1", title: "Privat", writable: true, kind: "event" as const }] : []),
      events: async () => records,
      event: async (h) => records.find((r) => r.id === h.id && (h.occurrenceStartTs === undefined || r.startTs === h.occurrenceStartTs)) ?? null,
      createEvent: async () => {
        throw new Error("not under test");
      },
      updateEvent: async () => {
        throw new Error("not under test");
      },
      deleteEvent: async () => {},
      reminders: async () => [],
      reminder: async () => null,
      createReminder: async () => {
        throw new Error("not under test");
      },
      updateReminder: async () => {
        throw new Error("not under test");
      },
      deleteReminder: async () => {},
    };
  }
  const at = Date.parse("2027-05-03T09:00:00Z");
  const records: DeviceEventRecord[] = [
    { id: "single", title: "a", startTs: at, endTs: at + 3_600_000, allDay: false, version: "1" },
    { id: "series", seriesId: "series", title: "b", startTs: at + 7 * DAY, endTs: at + 7 * DAY + 3_600_000, allDay: false, rrule: "FREQ=WEEKLY", version: "1" },
  ];

  it("proves deleted only a single event or a whole series the platform does not have", async () => {
    expect.hasAssertions();
    const r = await new DevicePimTarget(port(records)).lookUpEvents("cal-1", ["single", `series@${at + 7 * DAY}`, `series@${at}`, "gone", `other@${at}`]);
    expect(r.found.map((f) => f.uid)).toEqual(["single", `series@${at + 7 * DAY}`]);
    // `series@<at>` names an occurrence that is not at that start now: it may have moved. Its series is there.
    expect(r.gone).toEqual(["gone", `other@${at}`]);
  });

  it("says nothing while the calendar is not listed (EventKit answers 'none' where it may not read)", async () => {
    expect.hasAssertions();
    expect(await new DevicePimTarget(port(records, false)).lookUpEvents("cal-1", ["gone", "single"])).toEqual({ found: [], gone: [] });
  });
});

// ---- the worker and the cache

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

const ev = (uid: string, startIso: string, over: Partial<PimEvent> = {}): PimEvent => ({
  uid,
  calendarId: "cal1",
  title: uid,
  start: { ts: Date.parse(startIso) },
  end: { ts: Date.parse(startIso) + 3_600_000 },
  allDay: false,
  ...over,
});

async function setup(opts: {
  full?: () => PimEvent[];
  lookup?: (uids: readonly string[]) => EventLookupResult | Promise<EventLookupResult>;
  calendars?: string[];
  delta?: () => { events?: PimEvent[]; deletedUids?: string[]; deletedHrefs?: string[] };
}) {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "x", config: {}, enabled: true });
  const asked: string[][] = [];
  const target: IPimTarget = {
    ...unusedWrites,
    provider: "caldav",
    listCalendars: async () => (opts.calendars ?? ["cal1"]).map((id) => ({ id, name: id })),
    pullEvents: async () => ({ events: opts.full?.() ?? [] }),
    ...(opts.delta
      ? {
          pullEventsDelta: async (_c: string, cursor: string | null) => {
            if (cursor === null) return { events: [], deletedUids: [], nextCursor: "tok" };
            const d = opts.delta!();
            return { events: d.events ?? [], deletedUids: d.deletedUids ?? [], deletedHrefs: d.deletedHrefs ?? [], nextCursor: "tok" };
          },
        }
      : {}),
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    lookUpEvents: async (_cal: string, uids: readonly string[]) => {
      asked.push([...uids]);
      return opts.lookup ? opts.lookup(uids) : { found: [], gone: [] };
    },
  };
  let clock = NOW;
  const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => clock });
  return { db, cache, worker, asked, tick: (ms: number) => (clock += ms), now: () => clock };
}

describe("the worker asks about the events of anchors without a row (answerLookups)", () => {
  it("writes what it finds into the cache outside the window, and an event that stays there costs one request over 100 cycles", async () => {
    expect.hasAssertions();
    const far = ev("moved", "2029-01-01T09:00:00Z");
    const s = await setup({ lookup: (uids) => ({ found: uids.includes("moved") ? [{ uid: "moved", events: [far] }] : [], gone: [] }) });
    for (let cycle = 0; cycle < 100; cycle++) {
      // The reconcile: no row, so it asks (`missingEventVerdict`); a row, and nothing is asked.
      if (!(await s.cache.getEventByUid("a1", "cal1", "moved"))) expect(await s.cache.missingEventVerdict("a1", "cal1", "moved", s.now())).toBe("asked");
      await s.worker.triggerImmediate();
      s.tick(120_000);
    }
    expect(s.asked).toEqual([["moved"]]);
    expect((await s.cache.getEventByUid("a1", "cal1", "moved"))?.start.ts).toBe(far.start.ts);
  });

  it("keeps a deletion the provider proved, and drops nothing on a failed or unanswered question", async () => {
    expect.hasAssertions();
    let mode: "throw" | "silent" | "gone" = "throw";
    const s = await setup({
      lookup: (uids) => {
        if (mode === "throw") throw new Error("caldav REPORT 503");
        return mode === "gone" ? { found: [], gone: [...uids] } : { found: [], gone: [] };
      },
    });
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("asked");
    await s.worker.triggerImmediate();
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("asked");
    // An unanswered question waits before it is asked again: ten minutes, then twenty (`lookupPauseMs`).
    s.tick(10 * 60_000);
    mode = "silent";
    await s.worker.triggerImmediate();
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("asked");
    s.tick(20 * 60_000);
    mode = "gone";
    await s.worker.triggerImmediate();
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("gone");
    expect(s.asked).toEqual([["e1"], ["e1"], ["e1"]]);
    // A proof is asked about no more.
    await s.worker.triggerImmediate();
    expect(s.asked).toHaveLength(3);
  });

  it("asks at most ten a cycle, one request each, those never asked first; the rest in the next", async () => {
    expect.hasAssertions();
    const s = await setup({});
    for (let i = 0; i < 25; i++) await s.cache.missingEventVerdict("a1", "cal1", `e${String(i).padStart(2, "0")}`, s.now() + i);
    const perCycle: number[] = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      const before = s.asked.length;
      await s.worker.triggerImmediate();
      perCycle.push(s.asked.length - before);
      s.tick(120_000);
    }
    expect(perCycle).toEqual([10, 10, 5]);
    expect(s.asked.every((a) => a.length === 1)).toBe(true);
    expect(new Set(s.asked.flat()).size).toBe(25);
    expect(s.asked.slice(20).flat()).toEqual(["e20", "e21", "e22", "e23", "e24"]);
    // The first ten come due again after their pause, ahead of nothing newer.
    s.tick(10 * 60_000);
    const before = s.asked.length;
    await s.worker.triggerImmediate();
    expect(s.asked.slice(before).flat()).toEqual(["e00", "e01", "e02", "e03", "e04", "e05", "e06", "e07", "e08", "e09"]);
  });

  it("takes a calendar the account no longer lists as proof, and a listing that failed as none", async () => {
    expect.hasAssertions();
    const s = await setup({ calendars: ["cal2"] });
    await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now());
    await s.worker.triggerImmediate();
    expect(s.asked).toEqual([]);
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("gone");
  });

  it("a deletion a CalDAV delta reports is proof; a uid a listing removed is none", async () => {
    expect.hasAssertions();
    let step: { deletedUids?: string[]; deletedHrefs?: string[] } = {};
    const s = await setup({
      full: () => [ev("e1", "2027-04-20T09:00:00Z", { href: "/cal/e1.ics" }), ev("e2", "2027-04-21T09:00:00Z", { href: "/cal/e2.ics" })],
      delta: () => step,
    });
    await s.worker.triggerImmediate();
    step = { deletedHrefs: ["/cal/e1.ics"], deletedUids: ["e2"] };
    s.tick(120_000);
    await s.worker.triggerImmediate();
    expect(await s.cache.getEventByUid("a1", "cal1", "e1")).toBeNull();
    expect(await s.cache.getEventByUid("a1", "cal1", "e2")).toBeNull();
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("gone");
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e2", s.now())).toBe("asked");
  });

  it("a row written again spends a proof: the event's absence later asks afresh", async () => {
    expect.hasAssertions();
    const s = await setup({});
    await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now());
    await s.cache.settleLookup("a1", "cal1", "e1", "gone", s.now());
    await s.cache.replaceEventWindow("a1", "cal1", NOW - DAY, NOW + DAY, [ev("e1", "2027-04-15T12:00:00Z")]);
    await s.cache.replaceEventWindow("a1", "cal1", NOW - DAY, NOW + DAY, []);
    expect(await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now())).toBe("asked");
  });

  it("forgets a question after thirty days and an account's questions with the account", async () => {
    expect.hasAssertions();
    const s = await setup({});
    await s.cache.missingEventVerdict("a1", "cal1", "old", s.now());
    await s.cache.settleLookup("a1", "cal1", "old", "gone", s.now());
    s.tick(31 * DAY);
    await s.worker.triggerImmediate();
    expect(await s.db.query("SELECT uid FROM pim_event_lookups")).toEqual([]);
    await s.cache.missingEventVerdict("a1", "cal1", "e1", s.now());
    await s.cache.deleteAccount("a1");
    expect(await s.db.query("SELECT uid FROM pim_event_lookups")).toEqual([]);
  });
});
