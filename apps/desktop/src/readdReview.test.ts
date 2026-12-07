// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IPimTarget, PimEventRow } from "@plainva/core";
import {
  applyPendingEventWrites,
  CREATED_EVENT_ASK_EVERY_MS,
  etagStamp,
  getDiagnostics,
  PendingEventWrites,
  SETTLED_EVENT_WRITE_TTL_MS,
  settleDeletedEvents,
  UNLISTED_WRITE_HOLD_MS,
  writeEventOptimistically,
} from "@plainva/ui";

/**
 * What the screen lays over the cache after a write, for every kind of
 * provider (issue 119, re-add; review 1): an etag per object (CalDAV: a series
 * and its occurrences share one), an etag per occurrence (Google, Microsoft),
 * and occurrences without an address (the device's own calendars). Desktop
 * rows are a view's range (occurrences only, never a series' own row); phone
 * rows are what the cache holds under the event's uid (the series' row too).
 * Invented data only.
 */

const T = Date.parse("2026-12-07T08:00:00Z");
const MIN = 60_000;
const DAY = 86_400_000;
const ev = (uid: string, extra: Partial<PimEventRow> = {}): PimEventRow =>
  ({ accountId: "a", calendarId: "home", uid, title: "Standup", start: { ts: T }, end: { ts: T + 1 }, allDay: false, ...extra }) as PimEventRow;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** "Change all events" the way blockFollow settles it: the change and the stamp of the etag the provider answered with. */
async function changeAll(store: PendingEventWrites, master: PimEventRow, patch: Partial<PimEventRow>, answered: string) {
  await writeEventOptimistically(store, { kind: "update", ref: master, patch }, async () => ({ etag: answered }), (res) => [{ kind: "update", ref: master, patch }, ...etagStamp(master, res.etag)]);
}

const titles = (rows: PimEventRow[], store: PendingEventWrites) => applyPendingEventWrites(rows, store.snapshot()).map((r) => r.title);

describe("a whole series changed: the new value stays on screen until the cache carries it (review 1, H1)", () => {
  const kinds = {
    // Google/Microsoft: every occurrence has its own id and etag, no shared address.
    "an etag per occurrence": () => {
      const master = ev("g1", { etag: '"M1"', recurrence: "RRULE:FREQ=DAILY" });
      const occ = [ev("g1_20261207", { seriesMaster: "g1", etag: '"O1"' }), ev("g1_20261208", { seriesMaster: "g1", etag: '"O2"', start: { ts: T + DAY }, end: { ts: T + DAY + 1 } })];
      const pulled = { master: { ...master, etag: '"M2"', title: "Daily sync" }, occ: occ.map((o, i) => ({ ...o, etag: `"O${i + 3}"`, title: "Daily sync" })) };
      return { master, occ, pulled };
    },
    // CalDAV: one object, one etag, shared by the series and its occurrences.
    "an etag per object": () => {
      const href = "https://dav.example.org/home/c1.ics";
      const master = ev("c1", { etag: '"M1"', href, recurrence: "RRULE:FREQ=DAILY" });
      const occ = [ev("c1#1", { seriesMaster: "c1", etag: '"M1"', href }), ev("c1#2", { seriesMaster: "c1", etag: '"M1"', href, start: { ts: T + DAY }, end: { ts: T + DAY + 1 } })];
      const pulled = { master: { ...master, etag: '"M2"', title: "Daily sync" }, occ: occ.map((o) => ({ ...o, etag: '"M2"', title: "Daily sync" })) };
      return { master, occ, pulled };
    },
    // The device's own calendars: occurrences without an address.
    "occurrences without an address": () => {
      const master = ev("d1", { etag: "m1", recurrence: "RRULE:FREQ=DAILY" });
      const occ = [ev("d1@1", { seriesMaster: "d1", etag: "m1" }), ev("d1@2", { seriesMaster: "d1", etag: "m1", start: { ts: T + DAY }, end: { ts: T + DAY + 1 } })];
      const pulled = { master: { ...master, etag: "m2", title: "Daily sync" }, occ: occ.map((o) => ({ ...o, etag: "m2", title: "Daily sync" })) };
      return { master, occ, pulled };
    },
  };
  for (const [kind, make] of Object.entries(kinds)) {
    for (const shell of ["desktop", "phone"] as const) {
      it(`${kind}, ${shell}: held through reconciles with the old listing, ended by the pull that brings it`, async () => {
        expect.hasAssertions();
        const { master, occ, pulled } = make();
        const store = new PendingEventWrites();
        await changeAll(store, master, { title: "Daily sync" }, kind === "occurrences without an address" ? "m2" : '"M2"');
        const rows = (old: boolean) => (shell === "desktop" ? (old ? occ : pulled.occ) : old ? [master, ...occ] : [pulled.master, ...pulled.occ]);
        for (const at of [1000, 2 * MIN, 5 * MIN, 10 * MIN]) {
          store.reconcile(rows(true), T + at);
          expect(titles(occ, store), `at ${at}`).toEqual(["Daily sync", "Daily sync"]);
        }
        store.reconcile(rows(false), T + 11 * MIN);
        expect(store.snapshot().filter((w) => w.kind === "update")).toEqual([]);
        expect(titles(pulled.occ, store)).toEqual(["Daily sync", "Daily sync"]);
      });
    }
  }

  it("an etag per object, desktop: occurrences listed at a newer etag of the same object are the newer word, the change ends at once", async () => {
    expect.hasAssertions();
    const { master, occ } = kinds["an etag per object"]();
    const store = new PendingEventWrites();
    await changeAll(store, master, { title: "Daily sync" }, '"M2"');
    // Changed again elsewhere before the pull came.
    const elsewhere = occ.map((o) => ({ ...o, etag: '"M3"', title: "Weekly sync" }));
    store.reconcile(elsewhere, T + MIN);
    expect(store.snapshot().filter((w) => w.kind === "update")).toEqual([]);
    expect(titles(elsewhere, store)).toEqual(["Weekly sync", "Weekly sync"]);
  });

  it("an etag per occurrence, desktop: a change of several fields ends once an occurrence carries what it says about all of them, not its time (review 2, N2)", async () => {
    expect.hasAssertions();
    const { master, occ } = kinds["an etag per occurrence"]();
    const store = new PendingEventWrites();
    // The form's whole row: series-wide fields and the series' own time.
    const patch = { title: "Daily sync", location: "Room 4", color: "#3366cc", start: { ts: T + 3_600_000 }, end: { ts: T + 3_600_001 } } as Partial<PimEventRow>;
    await changeAll(store, master, patch, '"M2"');
    store.reconcile(occ, T + MIN);
    expect(applyPendingEventWrites(occ, store.snapshot()).map((r) => [r.title, r.location, r.color])).toEqual([
      ["Daily sync", "Room 4", "#3366cc"],
      ["Daily sync", "Room 4", "#3366cc"],
    ]);
    // The pull: every occurrence carries the series-wide fields, each at its own time.
    const pulled = occ.map((o, i) => ({ ...o, etag: `"O${i + 7}"`, title: "Daily sync", location: "Room 4", color: "#3366cc" }));
    store.reconcile(pulled, T + 2 * MIN);
    expect(store.snapshot().filter((w) => w.kind === "update")).toEqual([]);
  });

  it("an etag per occurrence, desktop: a listing that never carries the change ends after the hold, not before", async () => {
    expect.hasAssertions();
    const { master, occ } = kinds["an etag per occurrence"]();
    const store = new PendingEventWrites();
    await changeAll(store, master, { title: "Daily sync" }, '"M2"');
    store.reconcile(occ, T + UNLISTED_WRITE_HOLD_MS);
    expect(titles(occ, store)).toEqual(["Daily sync", "Daily sync"]);
    store.reconcile(occ, T + UNLISTED_WRITE_HOLD_MS + 1);
    expect(store.snapshot().filter((w) => w.kind === "update")).toEqual([]);
  });
});

describe("one occurrence deleted (review 1, M10)", () => {
  it("listed at a newer etag: the cache has the newer word, the delete ends without asking", () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    const href = "https://dav.example.org/home/s1.ics";
    const one = ev("s1#2", { seriesMaster: "s1", etag: '"e1"', href });
    store.settle(store.begin({ kind: "delete", ref: one }));
    store.reconcile([one], T + MIN);
    expect(applyPendingEventWrites([one], store.snapshot())).toEqual([]);
    const relisted = { ...one, etag: '"e4"' };
    store.reconcile([relisted], T + 2 * MIN);
    expect(store.snapshot()).toEqual([]);
  });
});

describe("a stamp for an event the cache does not list (review 1, M15)", () => {
  it("waits for a late listing, then leaves", () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    const row = ev("u5", { etag: '"e1"', href: "https://dav.example.org/home/u5.ics" });
    showStamp(store, row, '"e2"');
    store.reconcile([], T + UNLISTED_WRITE_HOLD_MS);
    expect(store.snapshot().map((w) => w.kind)).toEqual(["stamp"]);
    expect(applyPendingEventWrites([row], store.snapshot()).map((r) => r.etag)).toEqual(['"e2"']);
    store.reconcile([], T + UNLISTED_WRITE_HOLD_MS + 1);
    expect(store.snapshot()).toEqual([]);
  });
});

function showStamp(store: PendingEventWrites, row: PimEventRow, etag: string) {
  for (const stamp of etagStamp(row, etag)) store.settle(store.begin(stamp));
}

function deps(cacheRows: () => PimEventRow[], target: Partial<IPimTarget> | null) {
  return {
    cache: { findEventsByUid: async (uid: string) => cacheRows().filter((r) => r.uid === uid || r.seriesMaster === uid), listAccounts: async () => [], listCalendars: async () => [] } as never,
    targetFor: async () => target as IPimTarget | null,
  };
}

async function deleted(store: PendingEventWrites, row: PimEventRow) {
  await writeEventOptimistically(store, { kind: "delete", ref: row }, async () => undefined);
}

describe("the watch of a deleted event", () => {
  it("asks at every address the cache lists the event under: one laid back elsewhere is shown again (review 1, F1)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u1", { etag: '"e1"', href: "/home/u1.ics" }));
    const again = ev("u1", { etag: '"e9"', href: "/home/server-chosen-77.ics" });
    const eventExists = vi.fn(async (ref: { href?: string }) => ref.href === again.href);
    await settleDeletedEvents(store, deps(() => [again], { eventExists } as never), T + 30_000);
    expect(eventExists.mock.calls).toEqual([[{ calendarId: "home", uid: "u1", href: again.href }, { afterDelete: true }]]);
    store.reconcile([again], T + 31_000);
    expect(applyPendingEventWrites([again], store.snapshot()).map((r) => r.uid)).toEqual(["u1"]);
  });

  it("asks at every newer address, not only the first: held at the second, it is shown again (review 2, N5)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u6", { etag: '"e1"', href: "/home/u6.ics" }));
    const listed = [ev("u6", { etag: '"e5"', href: "/home/u6.ics" }), ev("u6", { etag: '"e9"', href: "/home/elsewhere-6.ics" })];
    const eventExists = vi.fn(async (ref: { href?: string }) => ref.href === "/home/elsewhere-6.ics");
    await settleDeletedEvents(store, deps(() => listed, { eventExists } as never), T + 30_000);
    expect(eventExists.mock.calls.map((c) => (c[0] as { href?: string }).href)).toEqual(["/home/u6.ics", "/home/elsewhere-6.ics"]);
    expect(store.snapshot()).toEqual([]);
  });

  it("a delete the provider said it does not hold stays hidden past the hold while the cache lists it at a newer etag (review 2, N19)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u7", { etag: '"e1"', href: "/home/u7.ics" }));
    const listed = ev("u7", { etag: '"e2"', href: "/home/u7.ics" });
    const eventExists = vi.fn(async () => false);
    for (let at = 30_000; at <= 2 * UNLISTED_WRITE_HOLD_MS; at += MIN) {
      await settleDeletedEvents(store, deps(() => [listed], { eventExists } as never), T + at);
      store.reconcile([listed], T + at);
    }
    expect(applyPendingEventWrites([listed], store.snapshot())).toEqual([]);
  });

  it("no answer (refused, offline): asked again every round, shown as listed once the clock of the old rule passed, and logged (review 1, F2)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u2", { etag: '"e1"', href: "/home/u2.ics" }));
    const listed = ev("u2", { etag: '"e2"', href: "/home/u2.ics" });
    const eventExists = vi.fn(async () => {
      throw new Error("caldav read 403");
    });
    const before = getDiagnostics().length;
    for (const at of [30_000, MIN + 30_000, 2 * MIN + 30_000]) {
      await settleDeletedEvents(store, deps(() => [listed], { eventExists } as never), T + at);
      expect(applyPendingEventWrites([listed], store.snapshot()), `at ${at}`).toEqual([]);
    }
    expect(eventExists).toHaveBeenCalledTimes(3);
    await settleDeletedEvents(store, deps(() => [listed], { eventExists } as never), T + SETTLED_EVENT_WRITE_TTL_MS);
    expect(applyPendingEventWrites([listed], store.snapshot()).map((r) => r.uid)).toEqual(["u2"]);
    const logged = getDiagnostics().slice(before).map((e) => e.message);
    expect(logged.some((m) => m.includes("deleted event: provider not asked (caldav read 403)"))).toBe(true);
    expect(logged.some((m) => m.includes("shown as listed"))).toBe(true);
  });

  it("a 'no' is an answer: hidden on, asked again only after the throttle, and the clock runs from that answer (review 1, M13)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u3", { etag: '"e1"', href: "/home/u3.ics" }));
    const listed = ev("u3", { etag: '"e2"', href: "/home/u3.ics" });
    let answer: boolean | Error = false;
    const eventExists = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const round = (at: number) => settleDeletedEvents(store, deps(() => [listed], { eventExists } as never), T + at);
    await round(30_000);
    await round(MIN + 30_000);
    await round(2 * MIN + 30_000);
    expect(eventExists).toHaveBeenCalledTimes(1);
    await round(30_000 + CREATED_EVENT_ASK_EVERY_MS);
    expect(eventExists).toHaveBeenCalledTimes(2);
    // Then no answer: asked every round, and the clock counts from the first miss.
    answer = new Error("offline");
    const firstMiss = 30_000 + 2 * CREATED_EVENT_ASK_EVERY_MS;
    for (const at of [firstMiss, firstMiss + MIN, firstMiss + 2 * MIN]) {
      await round(at);
      expect(applyPendingEventWrites([listed], store.snapshot()), `at ${at}`).toEqual([]);
    }
    expect(eventExists).toHaveBeenCalledTimes(5);
    await round(firstMiss + SETTLED_EVENT_WRITE_TTL_MS);
    expect(applyPendingEventWrites([listed], store.snapshot()).map((r) => r.uid)).toEqual(["u3"]);
  });

  it("a miss counts from the first miss after the last answer, not from an earlier one (review 1, F2)", async () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    await deleted(store, ev("u4", { etag: '"e1"', href: "/home/u4.ics" }));
    const listed = ev("u4", { etag: '"e2"', href: "/home/u4.ics" });
    let answer: boolean | Error = new Error("offline");
    const eventExists = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const round = (at: number) => settleDeletedEvents(store, deps(() => [listed], { eventExists } as never), T + at);
    await round(30_000);
    answer = false;
    await round(MIN + 30_000);
    answer = new Error("offline");
    const miss = MIN + 30_000 + CREATED_EVENT_ASK_EVERY_MS;
    await round(miss);
    await round(miss + MIN);
    expect(eventExists).toHaveBeenCalledTimes(4);
    expect(applyPendingEventWrites([listed], store.snapshot())).toEqual([]);
    await round(miss + SETTLED_EVENT_WRITE_TTL_MS);
    expect(applyPendingEventWrites([listed], store.snapshot()).map((r) => r.uid)).toEqual(["u4"]);
  });

  for (const [name, target] of [
    ["the device's own calendar (no eventExists)", {}],
    ["an account without access (no target)", null],
  ] as const) {
    it(`${name}, a whole series deleted: its listed occurrences stay hidden in the first rounds, and as long as the old rule hid them (review 1, F4)`, async () => {
      expect.hasAssertions();
      const store = new PendingEventWrites();
      await deleted(store, ev("dev-s", { recurrence: "RRULE", etag: undefined }));
      const stale = [ev("dev-s@1", { seriesMaster: "dev-s", etag: "m1" }), ev("dev-s@2", { seriesMaster: "dev-s", etag: "m1" })];
      for (const at of [30_000, MIN + 30_000, 2 * MIN + 30_000]) {
        await settleDeletedEvents(store, deps(() => stale, target), T + at);
        store.reconcile(stale, T + at);
        expect(applyPendingEventWrites(stale, store.snapshot()), `at ${at}`).toEqual([]);
      }
      await settleDeletedEvents(store, deps(() => stale, target), T + SETTLED_EVENT_WRITE_TTL_MS);
      expect(applyPendingEventWrites(stale, store.snapshot())).toHaveLength(2);
    });
  }
});
