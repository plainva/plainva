// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";

/**
 * Renaming a tag in the tag tree, rendered (finding 2026-12-28; taken over from review tags-und-slash 1, C-F1): a name a
 * note would not read as the tag is said in the dialog, and nothing is written; a tag only in the properties takes any
 * name they read as that tag, and the message names the name written. The phone: TagsScreenRenameRefusal.test.tsx.
 */

const writes: string[] = [];
const notes = new Map<string, string>();
const vaultContext = {
  fileTreeVersion: 0,
  triggerFileTreeUpdate: () => {},
  queryService: {
    getAllTags: async () => [{ tag: "work", count: notes.size }],
    findNotesWithTag: async () => [...notes.keys()],
    getFilesByTag: async () => [...notes.keys()].map((p) => ({ path: p, title: p })),
  },
  vaultAdapter: {
    readTextFile: async (p: string) => notes.get(p) ?? "",
    writeTextFile: async (p: string, c: string) => { writes.push(p); notes.set(p, c); },
  },
};
vi.mock("../contexts/VaultContext", () => ({ useVault: () => vaultContext }));

import { TagTree } from "./TagTree";
import { DialogHost } from "./ui/DialogHost";
import { dialogStore } from "../services/appDialogs";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

beforeEach(async () => {
  await i18n.changeLanguage("en");
  writes.length = 0;
  notes.clear();
  notes.set("a.md", "---\ntags: [work]\n---\nSee #work.\n");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); dialogStore.clearAll(); });

async function renameTo(name: string): Promise<string> {
  await act(async () => { root.render(<><TagTree onSelectPath={() => {}} /><DialogHost /></>); });
  await flush();
  const row = Array.from(container.querySelectorAll<HTMLElement>(".pv-rowhover")).find((el) => el.textContent?.includes("work"))!;
  await act(async () => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
  await flush();
  const input = container.querySelector<HTMLInputElement>(".pv-modal input.pv-field")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await flush();
  return container.querySelector(".pv-dialog-msg")?.textContent ?? "(no dialog)";
}

describe("renaming a tag in the tag tree", () => {
  for (const name of ["a.b", "📚", "1984", "c++"]) {
    it(`says why ${name} is refused where the tag stands in the text, and writes nothing`, async () => {
      expect.hasAssertions();
      const shown = await renameTo(name);
      expect(shown).toContain(i18n.t("tags.renameInvalid", { old: "work", name }));
      expect(writes).toEqual([]);
    });
  }
  it("says why a name is refused that the properties would not read as this one tag", async () => {
    expect.hasAssertions();
    notes.set("a.md", "---\ntags: work\n---\nNo tag in the text.\n");
    const shown = await renameTo("a,b");
    expect(shown).toContain(i18n.t("tags.renameInvalidProperties", { old: "work", name: "a,b" }));
    expect(writes).toEqual([]);
  });
  it("refuses blank space in a tag that stands only in the properties, and writes nothing (C-F10)", async () => {
    expect.hasAssertions();
    notes.set("a.md", "---\ntags: [work]\n---\nNo tag in the text.\n");
    const shown = await renameTo("my books");
    expect(shown).toContain(i18n.t("tags.renameInvalidProperties", { old: "work", name: "my books" }));
    expect(writes).toEqual([]);
  });
  it("names the child that stands in the text when it refuses (C-F7)", async () => {
    expect.hasAssertions();
    notes.set("a.md", "See #work/sub.\n");
    const shown = await renameTo("a.b");
    expect(shown).toContain(i18n.t("tags.renameInvalid", { old: "work/sub", name: "a.b/sub" }));
    expect(writes).toEqual([]);
  });
  it("renames a tag that stands only in the properties to a name they read", async () => {
    expect.hasAssertions();
    notes.set("a.md", "---\ntags: [work]\n---\nNo tag in the text.\n");
    const shown = await renameTo("2024");
    expect(shown).toContain(i18n.t("tags.renameDone", { old: "work", new: "2024", notes: 1 }));
    expect(notes.get("a.md")).toBe("---\ntags: [\"2024\"]\n---\nNo tag in the text.\n");
  });
  it("renames to a valid name, and names the name written when two hashes were typed", async () => {
    expect.hasAssertions();
    const shown = await renameTo("##job");
    expect(shown).toContain(i18n.t("tags.renameDone", { old: "work", new: "job", notes: 1 }));
    expect(writes).toEqual(["a.md"]);
  });
});
