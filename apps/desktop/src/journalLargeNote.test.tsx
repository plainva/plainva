// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendJournalEntry,
  deleteJournalEntry,
  editJournalEntry,
  journalDayOf,
  setJournalEntryTaskState,
  toggleJournalEntryTask,
  useJournalDay,
  type JournalDayState,
  type JournalFiles,
} from "@plainva/ui";
import { DESKTOP_NOTE_BUDGET, NOTE_BUDGET, parseJournal, readAsTextParts, setNoteBudget } from "@plainva/core";
import { LocalVaultAdapter } from "../../../packages/core/src/vault/LocalVaultAdapter";

/**
 * A daily note over its budget takes and gives its journal as one within it (finding journal-eintrag-sehr-gross,
 * 2026-12-15): from B3 on, every entry into such a note was refused as "found no place", and the day read as empty on
 * "Today", in the calendar and in the stream. Both shells' budgets, through the one write path both use.
 */

const DAY = new Date(2026, 11, 15);
const NOW = new Date(2026, 11, 15, 23, 59, 10);
const PATH = "Journal/2026-12-15.md";
const hhmm = (i: number) => `${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
/** A day of nothing but short entries, as the measurement of 2026-12-15 found the smallest note past the phone's budget. */
const dayOf = (entries: number) => "# 2026-12-15\n\n## Journal\n\n" + Array.from({ length: entries }, (_, i) => `- ${hhmm(i)} Eintrag ${i} mit etwas Text\n`).join("") + "\n## Notizen\n\nbleibt\n";

/** What "Today" and the calendar read for the day (`useJournalDay`), as the hook gives it. */
const seen: { day: JournalDayState | null } = { day: null };
function Today({ read }: { read: (path: string) => Promise<string> }) {
  const day = useJournalDay({ vaultKey: "v", dayKey: "2026-12-15", version: 0, settings: { folder: "Journal", format: "YYYY-MM-DD", heading: "Journal" } as never, readTextFile: read });
  useEffect(() => { seen.day = day; }, [day]);
  return null;
}

let root: string;
let vault: LocalVaultAdapter;
const files = (): JournalFiles => ({
  ensureDailyNote: async () => ({ path: PATH, created: false }),
  readTextFile: (path) => vault.readTextFile(path),
  writeTextFile: (path, content) => vault.writeTextFile(path, content),
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "plainva-journal-large-"));
  vault = new LocalVaultAdapter(root);
  await vault.createDir("Journal");
});
afterEach(async () => {
  setNoteBudget(NOTE_BUDGET);
  await rm(root, { recursive: true, force: true });
});

// Past the edge measured on 2026-12-15: 5 137 entries on the phone, about four times that on the desktop.
for (const [shell, budget, entries] of [["phone", NOTE_BUDGET, 6_000], ["desktop", DESKTOP_NOTE_BUDGET, 22_000]] as const) {
  describe(`a daily note past the ${shell}'s budget`, () => {
    beforeEach(() => setNoteBudget(budget));

    it("takes an entry, and the day shows it in the stream and on Today", async () => {
      expect.hasAssertions();
      const before = dayOf(entries);
      expect(readAsTextParts(before).ranges.some((range) => range.block)).toBe(true);
      await vault.writeTextFile(PATH, before);

      const result = await appendJournalEntry(files(), { date: DAY, now: NOW, text: "kurz", heading: "Journal" });
      expect(result.ok).toBe(true);
      const after = await vault.readTextFile(PATH);
      // Every other byte stays; the entry stands behind the last one of the section.
      expect(after).toBe(before.replace("\n## Notizen", "- 23:59 kurz\n\n## Notizen"));

      const day = journalDayOf({ path: PATH, date: DAY, key: "2026-12-15" }, after, "Journal");
      expect(day?.entries).toHaveLength(entries + 1);
      expect(day?.entries[entries]).toMatchObject({ time: "23:59", text: "kurz" });

      const host = createRoot(document.body.appendChild(document.createElement("div")));
      let read: Promise<string> | null = null;
      act(() => host.render(<Today read={(path) => (read = vault.readTextFile(path))} />));
      await act(async () => { await read; });
      expect(seen.day?.path).toBe(PATH);
      expect(seen.day?.entries).toHaveLength(entries + 1);
      expect(seen.day?.unread).toBe(false);
      act(() => host.unmount());
    }, 120_000);

    it("changes, ticks, unticks and deletes an entry of it, as within the budget", async () => {
      expect.hasAssertions();
      const before = dayOf(entries);
      await vault.writeTextFile(PATH, before);
      const entry = () => vault.readTextFile(PATH).then((raw) => parseJournal(raw, { heading: "Journal" }).entries[7]);
      const target = { path: PATH, heading: "Journal" };

      expect((await editJournalEntry(files(), { ...target, entry: await entry() }, { text: "neu" })).ok).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe(before.replace("- 00:07 Eintrag 7 mit etwas Text\n", "- 00:07 neu\n"));
      expect((await setJournalEntryTaskState(files(), { ...target, entry: await entry() }, "open")).ok).toBe(true);
      expect((await toggleJournalEntryTask(files(), { ...target, entry: await entry() })).ok).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe(before.replace("- 00:07 Eintrag 7 mit etwas Text\n", "- [x] 00:07 neu\n"));
      expect((await deleteJournalEntry(files(), { ...target, entry: await entry() })).ok).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe(before.replace("- 00:07 Eintrag 7 mit etwas Text\n", ""));
    }, 120_000);
  });
}
