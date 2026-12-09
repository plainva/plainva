// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";

/**
 * The desktop's capture hands the shared write path the moment it was captured at — as `now`, and without a day the
 * diary day of that moment, not of the time the write runs: the capture line passes the moment of Enter through its
 * chain, and its write may run much later (follow-up review of the day stream, N2; review 2, F2).
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls = vi.hoisted(() => ({ append: [] as Array<{ date: Date; now?: Date; text: string }> }));
vi.mock("@plainva/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui")>();
  return {
    ...actual,
    appendJournalEntry: vi.fn(async (_files: unknown, capture: { date: Date; now?: Date; text: string }) => {
      calls.append.push(capture);
      return { ok: true, path: "Journal/x.md", entry: { text: capture.text }, createdNote: false, undo: null };
    }),
  };
});
vi.mock("../contexts/VaultContext", () => ({
  useVault: () => ({ vaultPath: "/vault", vaultAdapter: {}, indexer: null, triggerFileTreeUpdate: () => undefined }),
  journalHeadingKey: (v: string) => `journalHeading_${v}`,
  journalMoodPropertyKey: (v: string) => `journalMood_${v}`,
}));
vi.mock("../services/settingsStore", () => ({ getSettingsStore: async () => ({ get: async () => null }) }));

const { setDayBoundary } = await import("@plainva/ui");
const { useJournalCapture } = await import("./useJournal");

type Capture = ReturnType<typeof useJournalCapture>;
const held: { capture: Capture | null } = { capture: null };
function Probe() {
  const capture = useJournalCapture();
  useEffect(() => { held.capture = capture; }, [capture]);
  return null;
}
const host = document.body.appendChild(document.createElement("div"));
const root = createRoot(host);

afterEach(() => {
  vi.useRealTimers();
  setDayBoundary(0);
  calls.append = [];
});

describe("useJournalCapture: the moment of capture", () => {
  it("passes the moment of Enter as the entry's time, and takes the diary day from it across the day boundary", async () => {
    expect.hasAssertions();
    act(() => root.render(<Probe />));
    vi.useFakeTimers({ toFake: ["Date"] });
    // The vault's day ends at 04:00. Enter fell at 01:30 on the 12th — still the 11th's diary day —; the write runs at 05:00.
    setDayBoundary(240);
    vi.setSystemTime(new Date(2026, 10, 12, 5, 0));
    const at = new Date(2026, 10, 12, 1, 30);
    await act(async () => { await held.capture!({ text: "nach Mitternacht", task: false, at }); });
    expect(calls.append).toHaveLength(1);
    expect(calls.append[0]!.now?.getTime()).toBe(at.getTime());
    expect(calls.append[0]!.date.toDateString()).toBe(new Date(2026, 10, 11).toDateString());
  });

  it("keeps a day it was given, with the moment's minute", async () => {
    expect.hasAssertions();
    act(() => root.render(<Probe />));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 12, 13, 31));
    const at = new Date(2026, 10, 12, 12, 30);
    await act(async () => { await held.capture!({ text: "für den zehnten", task: false, date: new Date(2026, 10, 10), at }); });
    expect(calls.append[0]!.now?.getTime()).toBe(at.getTime());
    expect(calls.append[0]!.date.toDateString()).toBe(new Date(2026, 10, 10).toDateString());
  });
});
