// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IPimTarget, PimEventRow } from "@plainva/core";
import { PendingEventWrites, watchCreatedEvents } from "@plainva/ui";

/**
 * `watchCreatedEvents` itself - the timer that both shells start for a vault
 * (`useCreatedEventWatch` on the desktop, `pimService` on the phone; that they
 * start it: `createdEventWiring.test.tsx` and the phone's
 * `pimSyncTargetWiring.test.ts`) - also asks about a deleted event
 * the cache lists at a newer etag (issue 119, re-add): one the provider holds
 * again is shown again. Invented data only.
 */

afterEach(() => vi.useRealTimers());

describe("the watch of written events (issue 119, re-add)", () => {
  it("asks the provider about a deleted event listed at a newer etag, and lets it be shown when the provider holds it", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    const store = new PendingEventWrites();
    const deleted = { accountId: "a1", calendarId: "home", uid: "e1", title: "Dentist", start: { ts: 1 }, end: { ts: 2 }, allDay: false, etag: '"r1"', href: "https://dav.example.org/home/e1.ics" } as PimEventRow;
    store.settle(store.begin({ kind: "delete", ref: deleted }));
    const asked: unknown[] = [];
    const target = { provider: "caldav", eventExists: async (ref: unknown, opts: unknown) => (asked.push([ref, opts]), true) } as unknown as IPimTarget;
    const stop = watchCreatedEvents(store, {
      cache: { findEventsByUid: async () => [{ ...deleted, etag: '"r7"' }], listAccounts: async () => [], listCalendars: async () => [] },
      targetFor: async () => target,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toEqual([{ calendarId: "home", uid: "e1", etag: '"r1"', href: deleted.href }, { afterDelete: true }]);
    expect(store.snapshot()).toEqual([]);
  });

  it("does not ask about a deleted event the cache lists as it was before the delete - that listing is only behind", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    const store = new PendingEventWrites();
    const deleted = { accountId: "a1", calendarId: "home", uid: "e2", title: "Dentist", start: { ts: 1 }, end: { ts: 2 }, allDay: false, etag: '"r1"', href: "https://dav.example.org/home/e2.ics" } as PimEventRow;
    store.settle(store.begin({ kind: "delete", ref: deleted }));
    let asked = 0;
    const target = { provider: "caldav", eventExists: async () => (asked++, true) } as unknown as IPimTarget;
    const stop = watchCreatedEvents(store, {
      cache: { findEventsByUid: async () => [deleted], listAccounts: async () => [], listCalendars: async () => [] },
      targetFor: async () => target,
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    stop();
    expect(asked).toBe(0);
    expect(store.snapshot().map((w) => w.kind)).toEqual(["delete"]);
  });
});
