// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { NOTE_BUDGET, parseJournal, readAsTextParts, setNoteBudget } from "@plainva/core";

/**
 * The phone's journal into a daily note over its budget (finding journal-eintrag-sehr-gross, 2026-12-15): the capture
 * sheet, the widget and the shortcut ("Journal" share target) wrote nothing from B3 on — "the entry found no place" —
 * and a share waited for ever. Through the phone's own seam (`vaultOps.update`), at the phone's budget.
 */
const notes = new Map<string, string>();
vi.mock("./vaultService", () => ({
  vaultOps: {
    read: vi.fn(async (_vault: unknown, path: string) => {
      const text = notes.get(path);
      if (text === undefined) throw new Error(`no ${path}`);
      return text;
    }),
    save: vi.fn(async (_vault: unknown, path: string, content: string) => void notes.set(path, content)),
    update: vi.fn(async (_vault: unknown, path: string, change: (text: string) => string | null) => {
      const before = notes.get(path)!;
      const text = change(before);
      if (text !== null) notes.set(path, text);
      return { before, text: text ?? before, changed: text !== null };
    }),
    ensureDailyNote: vi.fn(async () => ({ path: "Tage/2026-12-15.md", created: false })),
  },
}));
vi.mock("./syncService", () => ({ syncSoon: vi.fn() }));
vi.mock("./mobileSettings", () => ({ getMobileSettings: () => ({ journalHeading: "Journal", dailyFolder: "Tage", dailyFormat: "YYYY-MM-DD" }) }));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));

import { appendPlannedJournalEntry, captureJournalEntry } from "./journalService";

const PATH = "Tage/2026-12-15.md";
const hhmm = (i: number) => `${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
// Past the edge measured on 2026-12-15 on the phone: 5 137 entries.
const DAY = "# 2026-12-15\n\n## Journal\n\n" + Array.from({ length: 6_000 }, (_, i) => `- ${hhmm(i)} Eintrag ${i} mit etwas Text\n`).join("") + "\n## Notizen\n\nbleibt\n";

afterEach(() => {
  notes.clear();
  setNoteBudget(NOTE_BUDGET);
});

describe("the phone's journal into a daily note over its budget", () => {
  it("takes an entry from the capture sheet, where the note within its budget would have it", async () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    expect(readAsTextParts(DAY).ranges.some((range) => range.block)).toBe(true);
    notes.set(PATH, DAY);
    const result = await captureJournalEntry({} as never, { text: "kurz", task: false, date: new Date(2026, 11, 15), at: new Date(2026, 11, 15, 23, 59, 10) });
    expect(result?.entry).toMatchObject({ time: "23:59", text: "kurz" });
    expect(notes.get(PATH)).toBe(DAY.replace("\n## Notizen", "- 23:59 kurz\n\n## Notizen"));
    expect(parseJournal(notes.get(PATH)!, { heading: "Journal" }).entries).toHaveLength(6_001);
  }, 120_000);

  it("writes a shared entry once, and a retry finds it", async () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    notes.set(PATH, DAY);
    const planned = { date: "2026-12-15", time: "23:58", heading: "Journal", notePath: PATH, text: "geteilt" };
    expect(await appendPlannedJournalEntry({} as never, planned)).toBe(PATH);
    expect(await appendPlannedJournalEntry({} as never, planned)).toBe(PATH);
    expect(notes.get(PATH)).toBe(DAY.replace("\n## Notizen", "- 23:58 geteilt\n\n## Notizen"));
  }, 120_000);
});
