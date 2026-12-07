// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalDavPimTarget, expandEventDraft, type PimEventCreate, type PimEventRow } from "@plainva/core";
import {
  applyPendingEventWrites,
  createCalendarEvent,
  createChange,
  deleteEventWithBlockers,
  draftToRow,
  etagStamp,
  formCreateTries,
  pendingEventRow,
  PendingEventWrites,
  settleCreatedEvents,
  settleDeletedEvents,
  writeEventOptimistically,
  type BlockFollowDeps,
} from "@plainva/ui";

/**
 * Created, deleted, and the same event created again (issue 119, report of
 * 7 Dec, confirmed by the reporter): "the event appeared twice briefly before
 * Plainva seemed to work out one had already been deleted and the first
 * disappeared".
 *
 * What made the two: a deleted event was hidden by its delete for three
 * minutes, whatever the cache said. A provider that lists its own writes late
 * (iCloud) still listed the deleted event in the pull right after the delete;
 * once the three minutes were up and the cache had not been refreshed since -
 * no pull in between (an app in the background), or a listing still behind -
 * the next look at the cache drew the deleted event again. Creating the same
 * event is such a look: both shells read again when a write begins. The pull
 * after the create then no longer listed the deleted one, and it went.
 *
 * Now a settled delete or change ends on evidence: the cache listing the event
 * as it was before the write keeps it; a newer etag ends it (a delete asks the
 * provider first); an event the cache does not list waits for a late listing.
 *
 * The double: one calendar whose listings show the state of `lagMs` ago;
 * reads and writes of an object are immediate. Invented data only.
 */

const BASE = "https://caldav.example.test/123/calendars/";
const CAL = `${BASE}home/`;
const T0 = Date.parse("2026-12-07T08:00:00Z");
const DAY = 24 * 3600_000;
const MIN = 60_000;

const headerOf = (init: RequestInit | undefined, name: string): string | undefined => {
  const h = (init?.headers ?? {}) as Record<string, string>;
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : undefined;
};

type State = { ics: string; etag: string };

function lateListingCalDav(lagMs: number) {
  const history: Array<{ at: number; path: string; state: State | null }> = [];
  const current = new Map<string, State>();
  let rev = 0;
  const store = (path: string, state: State | null) => {
    if (state) current.set(path, state);
    else current.delete(path);
    history.push({ at: Date.now(), path, state });
  };
  const listed = (now: number) => {
    const out = new Map<string, State>();
    for (const h of history) {
      if (h.at > now - lagMs) break;
      if (h.state) out.set(h.path, h.state);
      else out.delete(h.path);
    }
    return out;
  };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    if (method === "REPORT") {
      const uid = /text-match[^>]*>([^<]*)</.exec(String(init?.body ?? ""))?.[1];
      let rows = [...listed(Date.now()).entries()];
      if (uid) rows = rows.filter(([, s]) => s.ics.includes(`UID:${uid}\r\n`));
      const xml = rows
        .map(([p, s]) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>${s.etag}</d:getetag><c:calendar-data>${s.ics}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`)
        .join("");
      return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${xml}</d:multistatus>`, { status: 207 });
    }
    const held = current.get(path);
    if (method === "PUT") {
      if (headerOf(init, "If-None-Match") === "*" && held) return new Response(null, { status: 412 });
      const im = headerOf(init, "If-Match");
      if (im && (!held || held.etag !== im)) return new Response(null, { status: 412 });
      store(path, { ics: String(init?.body), etag: `"r${++rev}"` });
      return new Response(null, { status: held ? 204 : 201 });
    }
    if (method === "DELETE") {
      if (!held) return new Response(null, { status: 404 });
      const im = headerOf(init, "If-Match");
      if (im && held.etag !== im) return new Response(null, { status: 412 });
      store(path, null);
      return new Response(null, { status: 204 });
    }
    if (method === "GET") return held ? new Response(held.ics, { status: 200, headers: { ETag: held.etag } }) : new Response("Not Found", { status: 404 });
    return new Response(null, { status: 405 });
  };
  /** A change made elsewhere: the object as it stands, rewritten. */
  const elsewhere = (path: string, change: (ics: string) => string) => store(path, { ics: change(current.get(path)!.ics), etag: `"r${++rev}"` });
  /** The object put back elsewhere after a delete (a restore), under its id. */
  const restore = (path: string, state: State) => store(path, { ics: state.ics, etag: `"r${++rev}"` });
  return { fetch, current, elsewhere, restore };
}

type Shell = "desktop" | "phone";

function harness(shell: Shell, lagMs: number) {
  const server = lateListingCalDav(lagMs);
  const target = new CalDavPimTarget({ url: BASE, user: "u", pass: "p" }, server.fetch, async (ms) => void vi.advanceTimersByTime(ms));
  const store = new PendingEventWrites();
  const week = { startTs: T0 - DAY, endTs: T0 + 7 * DAY };
  let range = week;
  let cache: PimEventRow[] = [];
  const pull = async () => {
    const { events } = await target.pullEvents(CAL, T0 - 30 * DAY, T0 + 90 * DAY);
    cache = events.map((e) => ({ ...e, accountId: "icloud" }) as PimEventRow);
  };
  const viewRows = () => cache.filter((r) => !r.recurrence && r.start.ts < range.endTs && r.end.ts >= range.startTs);
  const byUid = (uid: string) => cache.filter((r) => r.uid.split("#")[0] === uid.split("#")[0] || r.seriesMaster === uid.split("#")[0]);
  // How each shell lets settled writes go: the desktop's calendar by the rows
  // of its range (`useShownEvents`), the phone by the rows of each event the
  // writes name (`reconcilePendingEventWrites`).
  const reconcile = () => {
    if (shell === "desktop") return store.reconcile(viewRows());
    const found: PimEventRow[] = [];
    for (const w of store.snapshot()) found.push(...(w.kind === "create" ? cache.filter((r) => r.uid === w.row.uid) : byUid(w.ref.uid)));
    store.reconcile(found);
  };
  const shown = () => {
    reconcile();
    return applyPendingEventWrites(viewRows(), store.snapshot(), range, () => true).filter((r) => !r.recurrence);
  };
  const watch = {
    cache: { findEventsByUid: async (uid: string) => byUid(uid), listAccounts: async () => [{ id: "icloud", enabled: true }] as never, listCalendars: async () => [{ accountId: "icloud", id: CAL, selected: true }] as never },
    targetFor: async () => target,
    onGone: () => {},
  };
  const deps: BlockFollowDeps = { targets: { targetFor: async () => target }, blockersOf: async () => [], eventsByUid: async () => [], busyLabel: "Busy", store };
  const draft = (series: boolean): PimEventCreate =>
    ({
      title: "Dentist",
      allDay: false,
      start: { ts: T0 + DAY + 2 * 3600_000, tz: "UTC" },
      end: { ts: T0 + DAY + 3 * 3600_000, tz: "UTC" },
      ...(series ? { recurrence: { freq: "daily", count: 3 } } : {}),
      createAs: crypto.randomUUID(),
    }) as unknown as PimEventCreate;
  /** "Save" in the event form, as both shells write it. */
  const create = async (series: boolean) => {
    const attempt = formCreateTries(draft(series))();
    const id = store.reserve();
    const { uid: _u, ...placeholder } = draftToRow("icloud", CAL, "", attempt);
    await writeEventOptimistically(
      store,
      createChange(pendingEventRow(id, placeholder), attempt, expandEventDraft),
      () => createCalendarEvent({ targetFor: async () => target }, "icloud", CAL, attempt),
      (out) => out.rows.map((row) => createChange(row, attempt, expandEventDraft)),
      id,
    );
  };
  /** "Delete" (all events of a series) on a row the view shows. */
  const remove = async (row: PimEventRow) => {
    const subject = row.seriesMaster ? ({ ...row, uid: row.seriesMaster, seriesMaster: undefined } as PimEventRow) : row;
    await deleteEventWithBlockers(deps, subject, []);
  };
  /** Time passes in 10 s steps (the watch runs, the views look); a timer pull every 2 minutes where pulls run. Returns the most rows seen at once. */
  const pass = async (ms: number, pulls: boolean, count: () => number = () => shown().length) => {
    let most = 0;
    for (let t = 0; t < ms; t += 10_000) {
      vi.advanceTimersByTime(10_000);
      if (pulls && (Date.now() - T0) % (2 * MIN) === 0) await pull();
      await settleCreatedEvents(store, watch).catch(() => undefined);
      await settleDeletedEvents(store, watch).catch(() => undefined);
      most = Math.max(most, count());
    }
    return most;
  };
  return { server, target, store, pull, shown, viewRows, create, remove, pass, watch, setRange: (r: typeof week | null) => void (range = r ?? week), cache: () => cache };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe("created, deleted, created again (issue 119, re-add)", () => {
  // The listing behind by 30 s, 2.5 min and 5 min; the second create 1 and 4
  // minutes after the delete; with the timer's pulls in between, and without
  // (the app in the background).
  const lags = [30_000, 150_000, 300_000];
  const pauses = [1 * MIN, 4 * MIN];
  for (const shell of ["desktop", "phone"] as Shell[])
    for (const series of [false, true])
      it(`${shell}, ${series ? "a series" : "one event"}: the deleted one never comes back, before or after the second create`, async () => {
        expect.hasAssertions();
        const each = series ? 3 : 1;
        for (const lagMs of lags)
          for (const pauseMs of pauses)
            for (const pulls of [true, false]) {
              vi.setSystemTime(T0);
              const h = harness(shell, lagMs);
              const where = `lag ${lagMs / 1000}s, pause ${pauseMs / MIN}m, pulls ${pulls}`;
              await h.pull();
              await h.create(series);
              await h.pull();
              await h.pass(6 * MIN, true);
              expect(h.shown(), where).toHaveLength(each);
              await h.remove(h.shown()[0]!);
              await h.pull();
              expect(h.shown(), where).toHaveLength(0);
              expect(await h.pass(pauseMs, pulls), where).toBe(0);
              await h.create(series);
              expect(h.shown(), where).toHaveLength(each);
              await h.pull();
              expect(h.shown(), where).toHaveLength(each);
              expect(await h.pass(20 * MIN, true), where).toBe(each);
              // Afterwards the overlay holds nothing but what the cache cannot say yet.
              expect(h.store.snapshot().filter((w) => w.kind !== "create"), where).toEqual([]);
            }
      });

  it("an event deleted before the provider listed it at all does not appear when the listing comes", async () => {
    expect.hasAssertions();
    for (const shell of ["desktop", "phone"] as Shell[]) {
      vi.setSystemTime(T0);
      const h = harness(shell, 300_000);
      await h.pull();
      await h.create(false);
      await h.pull();
      // Shown from the create's overlay; not listed by the provider yet.
      expect(h.shown(), shell).toHaveLength(1);
      expect(h.viewRows(), shell).toHaveLength(0);
      await h.remove(h.shown()[0]!);
      expect(h.shown(), shell).toHaveLength(0);
      // The listing shows the created event late, then its deletion.
      expect(await h.pass(15 * MIN, true), shell).toBe(0);
    }
  });

  it("the desktop's calendar turned to another week and back meanwhile: the deleted event stays away", async () => {
    expect.hasAssertions();
    const h = harness("desktop", 300_000);
    await h.pull();
    await h.create(false);
    await h.pull();
    await h.pass(6 * MIN, true);
    await h.remove(h.shown()[0]!);
    await h.pull();
    h.setRange({ startTs: T0 + 14 * DAY, endTs: T0 + 21 * DAY });
    expect(h.shown()).toHaveLength(0);
    await h.pass(1 * MIN, true);
    h.setRange(null);
    expect(h.viewRows()).toHaveLength(1); // the cache still lists it
    expect(h.shown()).toHaveLength(0);
  });
});

describe("a changed event and a deleted one against a late listing (issue 119, re-add)", () => {
  for (const shell of ["desktop", "phone"] as Shell[]) {
    it(`${shell}: a renamed event never shows its old title again while the listing is behind`, async () => {
      expect.hasAssertions();
      const h = harness(shell, 300_000);
      await h.pull();
      await h.create(false);
      await h.pull();
      await h.pass(6 * MIN, true);
      const row = h.shown()[0]!;
      const change = { kind: "update" as const, ref: row, patch: { title: "Dentist (moved room)" } };
      await writeEventOptimistically(
        h.store,
        change,
        () => h.target.updateEvent({ calendarId: row.calendarId, uid: row.uid, etag: row.etag, href: row.href }, { title: "Dentist (moved room)", allDay: false, start: row.start, end: row.end }),
        (written) => [change, ...etagStamp(row, written.etag)],
      );
      await h.pull();
      const titles = new Set<string>();
      await h.pass(12 * MIN, true, () => {
        for (const r of h.shown()) titles.add(r.title);
        return h.shown().length;
      });
      expect([...titles]).toEqual(["Dentist (moved room)"]);
      expect(h.viewRows().map((r) => r.title)).toEqual(["Dentist (moved room)"]);
      expect(h.store.snapshot().filter((w) => w.kind !== "create")).toEqual([]);
    });

    it(`${shell}: a deleted event the provider holds again (restored under its id) comes back - nothing it holds stays hidden`, async () => {
      expect.hasAssertions();
      const h = harness(shell, 0);
      await h.pull();
      await h.create(false);
      await h.pull();
      const row = h.shown()[0]!;
      const path = new URL(row.href!).pathname;
      const was = h.server.current.get(path)!;
      await h.remove(row);
      await h.pull();
      expect(h.shown()).toHaveLength(0);
      h.server.restore(path, was);
      await h.pull();
      // Within the watch's next round the provider is asked, and says it holds it.
      expect(await h.pass(1 * MIN, true)).toBe(1);
      expect(h.shown().map((r) => r.uid)).toEqual([row.uid]);
    });

    it(`${shell}: listed late at the etag of a change made just before the delete, the deleted event stays hidden - the provider says it is gone`, async () => {
      expect.hasAssertions();
      const h = harness(shell, 300_000);
      await h.pull();
      await h.create(false);
      await h.pull();
      await h.pass(6 * MIN, true);
      const row = h.shown()[0]!;
      const path = new URL(row.href!).pathname;
      // Changed on another device a moment before; "delete anyway" sends the etag it now has.
      h.server.elsewhere(path, (ics) => ics.replace("SUMMARY:Dentist", "SUMMARY:Dentist at 10"));
      await h.remove({ ...row, etag: h.server.current.get(path)!.etag });
      await h.pull();
      expect(await h.pass(15 * MIN, true)).toBe(0);
    });
  }

  it("a write in a calendar that is hidden or an account switched off draws nothing", () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    const row = { accountId: "icloud", calendarId: CAL, uid: "e1", title: "Dentist", start: { ts: T0 }, end: { ts: T0 + 3600_000 }, allDay: false, etag: '"r1"' } as PimEventRow;
    store.settle(store.begin({ kind: "update", ref: row, patch: { title: "Renamed" } }));
    store.settle(store.begin({ kind: "delete", ref: { ...row, uid: "e2" } }));
    // The cache query leaves a hidden calendar out: nothing is laid over, nothing added.
    expect(applyPendingEventWrites([], store.snapshot(), { startTs: T0 - DAY, endTs: T0 + DAY }, () => false)).toEqual([]);
  });
});
