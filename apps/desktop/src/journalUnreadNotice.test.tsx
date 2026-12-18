// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NOTE_BUDGET, setNoteBudget } from "@plainva/core";
import { JournalCardWall, JournalDayList, JournalUnreadNotice, journalDayOf, type JournalDay } from "@plainva/ui";
import en from "../../../packages/ui/src/locales/en.json";
import { journalFailureKey } from "./hooks/useJournal";

/**
 * A day whose daily note is over its budget and whose journal the block stage could not read for certain (finding
 * journal-eintrag-sehr-gross, 2026-12-15): the stream keeps the day and says why it shows nothing, in every layout of
 * both shells' lists; a refused write names that reason. The surfaces that draw one day (Today, the sidebar) are tried
 * in their own tests.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", async () => {
  const data = (await import("../../../packages/ui/src/locales/en.json")).default;
  const lookup = (key: string): unknown => key.split(".").reduce<unknown>((obj, k) => (obj as Record<string, unknown>)?.[k], data);
  return { initReactI18next: { type: "3rdParty", init() {} }, useTranslation: () => ({ i18n: { language: "en" },
    t: (key: string, vars?: Record<string, unknown>) => {
      const plural = typeof vars?.count === "number" ? lookup(`${key}_${vars.count === 1 ? "one" : "other"}`) : undefined;
      const value = plural ?? lookup(key);
      return Object.entries(vars ?? {}).reduce((text, [k, v]) => text.split(`{{${k}}}`).join(String(v)), typeof value === "string" ? value : key);
    },
  }) };
});

const PAD = "\n\n" + "Ein Satz mit einigen Worten, wie man ihn schreibt.\n\n".repeat(200);
// Over the budget the block stage cannot tell whether `[Journal]` is a link: its definition stands in a later paragraph
// of a list's item, whose container its line does not tell (a named limit of the block stage).
const UNREAD = "- a\n\n  [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 Called the workshop\n" + PAD;
const candidate = { key: "2026-12-15", date: new Date(2026, 11, 15), path: "Journal/2026-12-15.md" };

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  setNoteBudget(NOTE_BUDGET);
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
});
async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(node); });
  return host;
}
const all = (host: HTMLElement, testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const none = () => undefined;

describe("a day whose journal could not be read for certain", () => {
  it("stays in the stream as unread, with no entries, whatever the filter — and is read as ever within the budget", () => {
    expect.hasAssertions();
    setNoteBudget(1);
    expect(journalDayOf(candidate, UNREAD, "Journal")).toEqual({ ...candidate, entries: [], unread: true });
    expect(journalDayOf(candidate, UNREAD, "Journal", { text: "workshop", tag: null, tasksOnly: true })).toEqual({ ...candidate, entries: [], unread: true });
    setNoteBudget(NOTE_BUDGET);
    const day = journalDayOf(candidate, UNREAD, "Journal");
    expect(day?.unread).toBeUndefined();
    expect(day?.entries.map((entry) => entry.text)).toEqual(["Called the workshop"]);
  });

  it("says why it shows nothing in every layout of the list and on the card wall, and counts no entries", async () => {
    expect.hasAssertions();
    const day: JournalDay = { ...candidate, entries: [], unread: true };
    for (const layout of [{}, { slim: true }, { dense: true }, { compact: true }]) {
      const host = await mount(<JournalDayList days={[day]} todayKey="2026-12-16" onToggleTask={none} onOpenNote={none} onOpenEntry={none} onMenu={none} {...layout} />);
      expect(all(host, "journal-day-unread").map((el) => el.textContent)).toEqual([en.journal.dayUnread]);
      expect(host.querySelector(".pv-journal-count")).toBeNull();
    }
    const wall = await mount(<JournalCardWall days={[day]} todayKey="2026-12-16" onToggleTask={none} onOpenEntry={none} onMenu={none} />);
    expect(all(wall, "journal-day-unread").map((el) => el.textContent)).toEqual([en.journal.dayUnread]);
    // A day that was read says nothing of the kind.
    const read = await mount(<JournalDayList days={[{ ...candidate, entries: journalDayOf(candidate, UNREAD, "Journal")!.entries }]} todayKey="2026-12-16" onToggleTask={none} onOpenNote={none} onOpenEntry={none} onMenu={none} />);
    expect(all(read, "journal-day-unread")).toHaveLength(0);
    expect(all(read, "journal-entry")).toHaveLength(1);
  });

  it("opens the note from the notice where the surface hands it the way", async () => {
    expect.hasAssertions();
    const open = vi.fn();
    const host = await mount(<><JournalUnreadNotice onOpen={open} testId="here" /><JournalUnreadNotice testId="bare" /></>);
    expect(all(host, "here-open").map((el) => el.textContent)).toEqual([en.journal.openNote]);
    expect(all(host, "bare-open")).toHaveLength(0);
    await act(async () => { all(host, "here-open")[0]!.click(); });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("names its own reason when a write is refused for it", () => {
    expect.hasAssertions();
    expect(journalFailureKey("unread")).toBe("journal.failedUnread");
    expect(en.journal.failedUnread).toBeTruthy();
  });
});
