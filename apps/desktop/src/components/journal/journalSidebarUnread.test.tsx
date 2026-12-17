// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NOTE_BUDGET, setNoteBudget } from "@plainva/core";

/**
 * The sidebar's journal of one day (the calendar's day, or today) for a daily note whose journal could not be read
 * for certain (finding journal-eintrag-sehr-gross, 2026-12-15): it says why it shows nothing, and opens the note,
 * where it said "no entries yet" before — as Today and the stream do in both shells.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", async () => {
  const data = (await import("../../../../../packages/ui/src/locales/en.json")).default;
  const lookup = (key: string): unknown => key.split(".").reduce<unknown>((obj, k) => (obj as Record<string, unknown>)?.[k], data);
  return { initReactI18next: { type: "3rdParty", init() {} }, useTranslation: () => ({ i18n: { language: "en" },
    t: (key: string, vars?: Record<string, unknown>) => {
      const plural = typeof vars?.count === "number" ? lookup(`${key}_${vars.count === 1 ? "one" : "other"}`) : undefined;
      const value = plural ?? lookup(key);
      return Object.entries(vars ?? {}).reduce((text, [k, v]) => text.split(`{{${k}}}`).join(String(v)), typeof value === "string" ? value : key);
    },
  }) };
});

const files = vi.hoisted(() => new Map<string, string>());
// One vault for every render, as the context hands it: a new adapter each render would read the day anew each time.
const vault = vi.hoisted(() => ({
  vaultPath: "/vaults/one",
  vaultAdapter: { readTextFile: async (path: string) => { const hit = files.get(path); if (hit === undefined) throw new Error("no note"); return hit; } },
  queryService: null,
  fileTreeVersion: 0,
}));
vi.mock("../../contexts/VaultContext", () => ({ useVault: () => vault }));
vi.mock("../../services/dailyNotes", () => ({ readDailyNoteConfig: async () => ({ folder: "Journal", format: "YYYY-MM-DD", template: "", templateFolder: "Templates", noteType: "" }) }));
vi.mock("../../hooks/useJournal", () => ({ readJournalHeading: async () => "Journal", useJournalFiles: () => null, journalFailureKey: () => "journal.failed" }));
vi.mock("../../services/openLink", () => ({ openLink: async () => undefined }));
vi.mock("../../services/openExternal", () => ({ openExternalUrl: async () => undefined }));

const { JournalSidebarSection } = await import("./JournalSidebarSection");

const PAD = "\n\n" + "A sentence with a few words, as one writes it.\n\n".repeat(200);
// Over the budget the block stage cannot tell whether `[Journal]` is a link: its definition stands in a later paragraph
// of a list's item, whose container its line does not tell (a named limit of the block stage).
const UNREAD = "- a\n\n  [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 Called the workshop\n" + PAD;

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  setNoteBudget(NOTE_BUDGET);
  files.clear();
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
});
async function mount() {
  const onOpenPath = vi.fn();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(<JournalSidebarSection activeDate={new Date(2026, 11, 15)} onOpenPath={onOpenPath} onOpenJournal={() => undefined} />); });
  await act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
  return { host, onOpenPath };
}
const all = (host: HTMLElement, testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];

describe("the sidebar's journal of a daily note whose journal could not be read for certain", () => {
  it("says why it shows nothing, not that the day has no entries, and opens the note", async () => {
    expect.hasAssertions();
    files.set("Journal/2026-12-15.md", UNREAD);
    setNoteBudget(1);
    const { host, onOpenPath } = await mount();
    expect(all(host, "journal-side-unread").map((el) => el.querySelector(".pv-banner-msg")?.textContent)).toEqual(["The journal of this very large daily note cannot be read for certain here. Open the note in the editor."]);
    expect(all(host, "journal-side-empty")).toHaveLength(0);
    await act(async () => { all(host, "journal-side-unread-open")[0]!.click(); });
    expect(onOpenPath).toHaveBeenCalledWith("Journal/2026-12-15.md");
  });

  it("shows the entries where the journal is read, and \"no entries\" only for a day without any", async () => {
    expect.hasAssertions();
    files.set("Journal/2026-12-15.md", UNREAD);
    const { host } = await mount();
    expect(all(host, "journal-side-unread")).toHaveLength(0);
    expect(all(host, "journal-entry")).toHaveLength(1);
    files.clear();
    const empty = await mount();
    expect(all(empty.host, "journal-side-unread")).toHaveLength(0);
    expect(all(empty.host, "journal-side-empty")).toHaveLength(1);
  });
});
