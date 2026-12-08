// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's capture hands the shared write path the moment it was captured at — as `now`, and without a day the
 * diary day of that moment, not of the time the write runs (follow-up review of the day stream, N2; review 2, F2).
 */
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
vi.mock("./vaultService", () => ({ vaultOps: {} }));
vi.mock("./syncService", () => ({ syncSoon: vi.fn() }));
vi.mock("./mobileSettings", () => ({ getMobileSettings: () => ({ dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD", journalHeading: "Journal" }) }));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));

const { setDayBoundary } = await import("@plainva/ui");
const { captureJournalEntry } = await import("./journalService");

afterEach(() => {
  vi.useRealTimers();
  setDayBoundary(0);
  calls.append = [];
});

describe("captureJournalEntry: the moment of capture", () => {
  it("passes the moment it was given as the entry's time, and takes the diary day from it across the day boundary", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date"] });
    // The vault's day ends at 04:00. Captured at 01:30 on the 12th — still the 11th's diary day —, written at 05:00.
    setDayBoundary(240);
    vi.setSystemTime(new Date(2026, 10, 12, 5, 0));
    const at = new Date(2026, 10, 12, 1, 30);
    await captureJournalEntry({} as never, { text: "nach Mitternacht", task: false, at });
    expect(calls.append).toHaveLength(1);
    expect(calls.append[0]!.now?.getTime()).toBe(at.getTime());
    expect(calls.append[0]!.date.toDateString()).toBe(new Date(2026, 10, 11).toDateString());
  });

  it("takes the moment the capture starts when none is given", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 12, 9, 15, 20));
    await captureJournalEntry({} as never, { text: "jetzt", task: false });
    expect(calls.append[0]!.now?.getTime()).toBe(new Date(2026, 10, 12, 9, 15, 20).getTime());
    expect(calls.append[0]!.date.toDateString()).toBe(new Date(2026, 10, 12).toDateString());
  });
});
