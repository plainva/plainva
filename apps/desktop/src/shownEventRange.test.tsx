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
});
