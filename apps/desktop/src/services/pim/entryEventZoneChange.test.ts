import { afterEach, describe, expect, it } from "vitest";
import { CalDavPimTarget, PimCacheRepository, initializeSchema, pimWindowRange, type FetchFn, type IDatabaseAdapter } from "@plainva/core";
import { entryEventWindow, readEntryEvents, runEntryEventSync } from "@plainva/ui";

/**
 * The entry-event reconcile after the device changed its zone, mid-window (anker-nach-zonenwechsel, 2026-12-30).
 * A floating time is stored as the instants the zone of the pull that wrote it gave it. When the device changes its
 * zone and the next cycle is a delta that does not read the object anew, the row keeps the old zone's instants, and
 * the reconcile reads them in the new zone as another wall clock: it writes a wrong date into the note, and the next
 * full refresh writes it back. A floating time is the same wall clock in every zone: the note must not be written.
 */

const H = 3_600_000;
const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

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

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stamp = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
const ics = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:u", "DTSTAMP:20261201T000000Z", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

/** One object; `listed` says whether the server's `time-range` names it; `sync-collection` reports version changes. */
interface Server {
  version: number;
  ics: string;
  listed: (s: number, e: number) => boolean;
  snapshots: number[];
}
function caldav(st: Server): FetchFn {
  const resp = (withData: boolean) =>
    `<d:response><d:href>/cal/u.ics</d:href><d:propstat><d:prop><d:getetag>"${st.version}"</d:getetag>${withData ? `<c:calendar-data>${xml(st.ics)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>tok-${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_url, init) => {
    const body = String(init?.body ?? "");
    let text: string;
    if (body.includes("sync-collection")) {
      st.snapshots.push(st.version);
      const from = /<d:sync-token>tok-(\d+)<\/d:sync-token>/.exec(body);
      const changed = from !== null && st.snapshots[Number(from[1])] !== st.version;
      text = wrap(changed ? resp(false) : "", String(st.snapshots.length - 1));
    } else if (body.includes("calendar-multiget")) {
      text = wrap(resp(true));
    } else {
      const range = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(body)!;
      text = wrap(st.listed(stamp(range[1]!), stamp(range[2]!)) ? resp(true) : "");
    }
    return new Response(text, { status: 207 });
  };
}


/** One account, one calendar, one object, one note anchoring it; the cycle's steps are the caller's. */
async function setup(ics: string, anchor: string) {
  process.env.TZ = "Europe/Berlin";
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "acc-1", provider: "caldav", label: "x", config: {}, enabled: true });
  const st: Server = { version: 1, ics, listed: () => true, snapshots: [] };
  const target = new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, caldav(st), undefined, { onDiagnostic: () => {} });
  const CAL = "https://dav.example.org/cal/";
  let cursor: string | null = null;
  const note = `---\ndue: ${anchor.replace(" ", "T")}\nplainva:\n  events:\n    - uid: u\n      account: acc-1\n      calendar: c1\n      dateField: due\n      start: ${anchor}\n---\n\n# Entry\n`;
  const files = new Map<string, string>([["Entry.md", note]]);
  const vault = {
    readTextFile: async (p: string) => files.get(p)!,
    writeTextFile: async (p: string, text: string) => void files.set(p, text),
  };
  return {
    st,
    note,
    cache,
    async full(now: number) {
      const { startTs, endTs } = pimWindowRange(now);
      cursor = (await target.pullEventsDelta!(CAL, null, startTs, endTs)).nextCursor;
      const r = await target.pullEvents(CAL, startTs, endTs);
      await cache.replaceEventWindow("acc-1", "c1", startTs, endTs, r.events);
    },
    async delta(now: number) {
      const { startTs, endTs } = pimWindowRange(now);
      const r = await target.pullEventsDelta!(CAL, cursor, startTs, endTs);
      cursor = r.nextCursor;
      await cache.applyEventDelta("acc-1", "c1", r.events, r.deletedUids ?? [], r.deletedHrefs ?? []);
    },
    /** The reconcile as the shells run it after a cycle; the note's text after it. */
    async reconcile(now: number) {
      const namespace = JSON.stringify({ events: readEntryEvents(files.get("Entry.md")!) });
      const r = await runEntryEventSync({ adapter: vault as never, db: { query: async () => [{ path: "Entry.md", value: namespace }] }, cache, window: entryEventWindow(new Date(now)) });
      expect(r.errors).toEqual([]);
      return files.get("Entry.md")!;
    },
  };
}

const NOW0 = Date.parse("2027-03-01T10:00:00Z");
const MIN = 60_000;

async function cycle(ics: string, anchor: string, to: string) {
  const s = await setup(ics, anchor);
  await s.full(NOW0);
  expect(await s.reconcile(NOW0)).toBe(s.note);
  process.env.TZ = to;
  // The next cycle is a delta; the object is unchanged at the server, so it is not read.
  await s.delta(NOW0 + 10 * MIN);
  const afterDelta = await s.reconcile(NOW0 + 10 * MIN);
  await s.full(NOW0 + 61 * MIN);
  const afterFull = await s.reconcile(NOW0 + 61 * MIN);
  return { note: s.note, afterDelta, afterFull };
}

const floating = (wall: string) => ics(`DTSTART:${wall.replace(/[-:]/g, "").replace(" ", "T")}00`, `DTEND:${wall.replace(/[-:]/g, "").replace(" ", "T").replace(/T(\d\d)/, (_m, h: string) => `T${String(Number(h) + 1).padStart(2, "0")}`)}00`, "SUMMARY:a");

describe("an anchor after the device changed its zone, mid-window (anker-nach-zonenwechsel)", () => {
  for (const to of ["Asia/Tokyo", "America/New_York"]) {
    it(`a floating time stays as it is after a flight Berlin -> ${to}, through a delta and a full refresh`, async () => {
      const { note, afterDelta, afterFull } = await cycle(floating("2027-03-11 20:00"), "2027-03-11 20:00", to);
      expect(afterDelta, "the delta after the flight").toBe(note);
      expect(afterFull, "the full refresh after it").toBe(note);
    });
    it(`an all-day event stays as it is after a flight Berlin -> ${to}`, async () => {
      const { note, afterDelta, afterFull } = await cycle(ics("DTSTART;VALUE=DATE:20270311", "DTEND;VALUE=DATE:20270312", "SUMMARY:a"), "2027-03-11", to);
      expect(afterDelta).toBe(note);
      expect(afterFull).toBe(note);
    });
  }
});

describe("an anchor after the device changed its zone, when the full refresh fails (anker-nach-zonenwechsel)", () => {
  it("the reconcile judges no move from the rows the old zone wrote", async () => {
    const s = await setup(floating("2027-03-11 20:00"), "2027-03-11 20:00");
    await s.full(NOW0);
    expect(await s.reconcile(NOW0)).toBe(s.note);
    process.env.TZ = "Asia/Tokyo";
    // The worker's first cycle in the new zone is a full refresh; here it fails, and the cache keeps what it had.
    s.st.listed = () => {
      throw new Error("503");
    };
    await expect(s.full(NOW0 + 10 * MIN)).rejects.toThrow();
    expect(await s.reconcile(NOW0 + 10 * MIN)).toBe(s.note);
  });
});

describe("an anchor after the device changed its zone, on a row no pull writes again (anker-nach-zonenwechsel)", () => {
  for (const to of ["Asia/Tokyo", "America/New_York"]) {
    it(`a floating row wholly before the window stays as it is after a flight Berlin -> ${to}`, async () => {
      // 29 January 2027, 20:00: in the window on 1 March, wholly before it on 15 April (window from 14 February).
      const s = await setup(floating("2027-01-29 20:00"), "2027-01-29 20:00");
      s.st.listed = (a, b) => a < Date.parse("2027-01-29T22:00:00Z") && b > Date.parse("2027-01-29T18:00:00Z");
      await s.full(NOW0);
      expect(await s.reconcile(NOW0)).toBe(s.note);
      const later = Date.parse("2027-04-15T10:00:00Z");
      await s.full(later);
      expect(await s.reconcile(later)).toBe(s.note);
      process.env.TZ = to;
      for (const now of [later + 2 * 60 * MIN, later + 30 * 24 * 60 * MIN]) {
        await s.full(now);
        expect(await s.reconcile(now), new Date(now).toISOString()).toBe(s.note);
      }
    });
    it(`a floating row in the strip whose object the server no longer lists stays as it is after a flight Berlin -> ${to}`, async () => {
      // 11 March 2027, 20:00 to 21:00 in Berlin (19:00 to 20:00 UTC). On 11 May 06:00 UTC the window begins on 12 March
      // 06:00 UTC: the row ends 10 hours before it, in the strip, and the server no longer lists the object.
      const s = await setup(floating("2027-03-11 20:00"), "2027-03-11 20:00");
      await s.full(NOW0);
      expect(await s.reconcile(NOW0)).toBe(s.note);
      s.st.listed = () => false;
      const later = Date.parse("2027-05-11T06:00:00Z");
      await s.full(later);
      expect(await s.reconcile(later)).toBe(s.note);
      expect(await s.cache.getEventByUid("acc-1", "c1", "u"), "the row is still there").not.toBeNull();
      process.env.TZ = to;
      for (const now of [later + 10 * MIN, later + 2 * 60 * MIN]) {
        await s.full(now);
        expect(await s.reconcile(now), new Date(now).toISOString()).toBe(s.note);
      }
    });
  }
});
