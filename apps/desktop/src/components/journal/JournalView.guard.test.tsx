// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * The journal tab asks before a changed entry goes (c5 review, rounds 2 and 3, rule 3; O18): an entry opened for
 * editing holds nothing until it is changed — its text or its chip —, and then leaving the tab, closing the window
 * or switching the vault asks, as the capture dialog does. Drawn against a vault of its own with one daily note.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init() {} },
  useTranslation: () => ({ i18n: { language: "en" }, t: (key: string, vars?: { defaultValue?: string }) => vars?.defaultValue ?? key }),
}));

const files = new Map<string, string>([["Journal/2026-11-11.md", "# Wednesday\n\n## Journal\n\n- 10:15 Sorted screenshots\n- 08:40 Checked the offer\n"]]);
const vault = {
  vaultPath: "/vaults/journal",
  fileTreeVersion: 0,
  fileTreeVersionPaths: undefined,
  indexer: null,
  triggerFileTreeUpdate: () => undefined,
  vaultAdapter: {
    exists: async (p: string) => files.has(p),
    readTextFile: async (p: string) => {
      const text = files.get(p);
      if (text === undefined) throw new Error(`missing ${p}`);
      return text;
    },
    writeTextFile: async (p: string, text: string) => { files.set(p, text); },
  },
  queryService: { listNotes: async () => [...files.keys()].map((path) => ({ path })) },
};
vi.mock("../../contexts/VaultContext", () => ({ useVault: () => vault, attachmentFolderKey: (v: string) => `attachments_${v}` }));
vi.mock("../../services/dailyNotes", () => ({ readDailyNoteConfig: async () => ({ folder: "Journal", format: "YYYY-MM-DD", template: "", templateFolder: "Templates", noteType: "" }) }));
vi.mock("../../hooks/useJournal", () => ({
  readJournalHeading: async () => "Journal",
  readJournalMoodProperty: async () => "",
  useJournalFiles: () => null,
  journalFailureKey: () => "journal.failed",
  useJournalCapture: () => async () => ({ path: "x", entry: {} }),
  useJournalCaptureHere: () => () => ({ vaultPath: "/v", capture: async () => ({ path: "x", entry: {} }) }),
}));
vi.mock("../../services/openExternal", () => ({ openExternalUrl: async () => undefined }));
vi.mock("../../services/openLink", () => ({ openLink: async () => undefined }));

const { JournalView } = await import("./JournalView");
const { holdsWorkAt, resetWindowCloseGuardForTest } = await import("../../services/windowCloseGuard");
const { JOURNAL_TAB_PATH } = await import("../graph/virtualPaths");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  resetWindowCloseGuardForTest();
});
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const all = (testId: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
async function type(input: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("the journal tab with an entry being edited", () => {
  it("holds nothing until the entry is changed — text or chip — and then asks before the tab goes", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<JournalView onOpenPath={() => undefined} />));
    await settle();
    const entry = all("journal-entry")[0];
    expect(entry, "the day's entries are drawn").toBeTruthy();
    await act(async () => { entry!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 })); });
    await act(async () => { all("journal-ctx-edit")[0]!.click(); });
    await settle();
    expect(holdsWorkAt([JOURNAL_TAB_PATH])).toBe(false);
    const edit = all("journal-edit-input")[0] as HTMLTextAreaElement;
    const original = edit.value;
    await type(edit, `${original} `);
    expect(holdsWorkAt([JOURNAL_TAB_PATH]), "whitespace alone").toBe(false);
    await type(edit, original);
    await act(async () => { all("journal-edit-task")[0]!.click(); });
    expect(holdsWorkAt([JOURNAL_TAB_PATH]), "the chip changed").toBe(true);
    await act(async () => { all("journal-edit-task")[0]!.click(); });
    expect(holdsWorkAt([JOURNAL_TAB_PATH])).toBe(false);
    await type(edit, "Checked the offer twice");
    expect(holdsWorkAt([JOURNAL_TAB_PATH]), "the text changed").toBe(true);
  });
});
