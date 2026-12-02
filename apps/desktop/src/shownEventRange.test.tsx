// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { PimEventRow } from "@plainva/core";
import { pendingEventWrites, useShownEventRange, type ShownEventsCache } from "@plainva/ui";

/**
 * `useShownEventRange` (c5 review, round 2): a failed read empties nothing — the rows of the range stay (rule 7) —
 * and a read that comes back after a newer one is not shown over it.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (uid: string) => ({ accountId: "a", calendarId: "c", uid, title: uid, allDay: false, start: { ts: 10 }, end: { ts: 20 } }) as unknown as PimEventRow;
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
afterEach(() => pendingEventWrites.clear());

function mount(cache: ShownEventsCache) {
  const seen: string[][] = [];
  const host = document.createElement("div");
  const root = createRoot(host);
  const Probe = () => {
    const { rows } = useShownEventRange(cache, 0, 100);
    seen.push(rows.map((r) => r.uid));
    return null;
  };
  return { seen, render: () => act(async () => root.render(createElement(Probe))), unmount: () => act(async () => root.unmount()) };
}

describe("useShownEventRange", () => {
  it("keeps the rows it has when a later read fails", async () => {
    let fail = false;
    const cache: ShownEventsCache = {
      listEvents: async () => { if (fail) throw new Error("locked"); return [row("kept")]; },
      listAccounts: async () => [],
      listCalendars: async () => [],
    };
    const m = mount(cache);
    await m.render();
    await settle();
    expect(m.seen[m.seen.length - 1]).toEqual(["kept"]);
    fail = true;
    await act(async () => { window.dispatchEvent(new CustomEvent("plainva-pim-changed")); });
    await settle();
    expect(m.seen[m.seen.length - 1]).toEqual(["kept"]);
    await m.unmount();
  });

  it("shows the newest read when an older one comes back after it", async () => {
    const answers: Array<(rows: PimEventRow[]) => void> = [];
    const cache: ShownEventsCache = {
      listEvents: () => new Promise<PimEventRow[]>((resolve) => answers.push(resolve)),
      listAccounts: async () => [],
      listCalendars: async () => [],
    };
    const m = mount(cache);
    await m.render();
    await act(async () => { window.dispatchEvent(new CustomEvent("plainva-pim-changed")); });
    await settle();
    expect(answers).toHaveLength(2);
    await act(async () => answers[1]!([row("new")]));
    await settle();
    await act(async () => answers[0]!([row("old")]));
    await settle();
    expect(m.seen[m.seen.length - 1]).toEqual(["new"]);
    await m.unmount();
  });

  it("keeps the rows of THAT range only: a failed read of another day shows nothing of the day before, and is done", async () => {
    const seen: string[][] = [];
    const ready: boolean[] = [];
    const host = document.createElement("div");
    const root = createRoot(host);
    const cache: ShownEventsCache = {
      listEvents: async (start: number) => { if (start >= 200) throw new Error("locked"); return [row("monday")]; },
      listAccounts: async () => [],
      listCalendars: async () => [],
    };
    const Probe = ({ start, end }: { start: number; end: number }) => {
      const shown = useShownEventRange(cache, start, end);
      seen.push(shown.rows.map((r) => r.uid));
      ready.push(shown.ready);
      return null;
    };
    await act(async () => root.render(createElement(Probe, { start: 0, end: 100 })));
    await settle();
    expect(seen[seen.length - 1]).toEqual(["monday"]);
    await act(async () => root.render(createElement(Probe, { start: 200, end: 300 })));
    await settle();
    expect(seen[seen.length - 1]).toEqual([]);
    // Not "loading" forever: the read of the new day ended, with nothing to show.
    expect(ready[ready.length - 1]).toBe(true);
    await act(async () => root.unmount());
  });
});
