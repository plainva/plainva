// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Entries on their way through Today's capture line when the vault is switched (follow-up review of the day stream,
 * N7): each is written into the vault it was typed in — never into the one opened since —, and the closing vault waits
 * for them as for a note's save (`settlePendingWrites`), so none is lost without a question and without a wait.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  fails: false,
  writes: [] as Array<{ vault: string; path: string; text: string }>,
}));

function makeVault(name: string) {
  const vaultPath = `/vaults/${name}`;
  return {
    vaultPath,
    indexer: null,
    triggerFileTreeUpdate: () => undefined,
    vaultAdapter: {
      exists: async () => true,
      readTextFile: async () => "",
      writeTextFile: async (path: string, text: string) => { state.writes.push({ vault: vaultPath, path, text }); },
    },
  };
}
const vaultRef = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../contexts/VaultContext", () => ({
  useVault: () => vaultRef.current,
  attachmentFolderKey: (v: string) => `attachments_${v}`,
  journalHeadingKey: (v: string) => `journalHeading_${v}`,
  journalMoodPropertyKey: (v: string) => `journalMood_${v}`,
}));
vi.mock("../../services/dailyNotes", () => ({
  readDailyNoteConfig: async () => ({ folder: "Journal", format: "YYYY-MM-DD", template: "", templateFolder: "Templates", noteType: "" }),
  dailyNoteFiles: () => ({}),
  templateVaultOf: async () => ({ name: "v" }),
}));
vi.mock("../../services/settingsStore", () => ({ getSettingsStore: async () => ({ get: async () => null }) }));
vi.mock("../../services/fileActions", () => ({ applyIndexChanges: async () => ({ leftBehind: [] }) }));
vi.mock("@plainva/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui")>();
  return {
    ...actual,
    // The shared write path, reduced to its last step: the line written through the files it was handed.
    appendJournalEntry: vi.fn(async (files: { writeTextFile(path: string, text: string): Promise<void> }, capture: { text: string }) => {
      if (state.hold) await state.hold;
      // As the real write path does (`saveFlush.ts`): it waits for the note's own pending writes first — so the line may
      // not register its entries under the note's path, or the write would wait for itself.
      const { waitForPendingWrites } = await import("../../services/pendingWrites");
      await waitForPendingWrites("Journal/2026-11-11.md");
      // A write that finds no place for the entry: nothing written, a sentence instead.
      if (state.fails) return { ok: false, reason: "unplaceable" };
      await files.writeTextFile("Journal/2026-11-11.md", capture.text);
      return { ok: true, path: "Journal/2026-11-11.md", entry: { text: capture.text }, createdNote: false, undo: null };
    }),
  };
});

const { JournalCaptureInline } = await import("./JournalCaptureDialog");
const { pendingWritePaths, settlePendingWrites, resetPendingWritesForTests } = await import("../../services/pendingWrites");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  state.hold = null;
  state.fails = false;
  state.writes = [];
  for (const k of Object.keys(localStorage)) if (k.startsWith("plainva-captures-on-the-way-")) localStorage.removeItem(k);
  resetPendingWritesForTests();
});
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
async function type(input: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const enter = (input: HTMLElement) => act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });

describe("the capture line when the vault is switched with entries on their way", () => {
  it("writes each entry into the vault it was typed in, and the closing vault waits for them", async () => {
    expect.hasAssertions();
    vaultRef.current = makeVault("one");
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    const draw = () => act(async () => { root!.render(<JournalCaptureInline dayKey="2026-11-11" />); });
    await draw();
    await settle();
    let open!: () => void;
    state.hold = new Promise<void>((resolve) => { open = resolve; });
    const input = host.querySelector<HTMLTextAreaElement>("[data-testid='today-capture-input']")!;
    await act(async () => { input.focus(); });
    for (const text of ["Eins", "Zwei"]) {
      await type(input, text);
      await enter(input);
    }
    // The closing vault knows of them: its close waits for them, and its notice names the note.
    // Under a key of its own (the write itself waits for the note's pending writes), named as the note.
    expect(pendingWritePaths("/vaults/one")).toEqual(["plainva://today/2026-11-11.md"]);
    let closed = false;
    const closing = settlePendingWrites("/vaults/one").then(() => { closed = true; });
    // Another vault is opened while the first is still closing.
    vaultRef.current = makeVault("two");
    await draw();
    await settle();
    expect(closed).toBe(false);
    open();
    await closing;
    await settle();
    expect(closed).toBe(true);
    expect(state.writes.map((w) => `${w.vault}: ${w.text}`)).toEqual(["/vaults/one: Eins", "/vaults/one: Zwei"]);
  });
});

describe("the capture line in the tree as it is: the provider is keyed by the vault (follow-up review 3, FD)", () => {
  it("is taken down with its vault; its entries still go into that vault, the close waits, and a failed one comes back to that vault", async () => {
    expect.hasAssertions();
    const { capturesOnTheWay } = await import("../../services/capturesOnTheWay");
    const claimOnTheWay = (vault: string, leftovers: boolean) => capturesOnTheWay().claimOnTheWay(vault, leftovers);
    vaultRef.current = makeVault("one");
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    // As `VaultHost.tsx` does: everything under the provider is built anew for another vault.
    const draw = () => act(async () => { root!.render(<JournalCaptureInline key={(vaultRef.current as { vaultPath: string }).vaultPath} dayKey="2026-11-11" />); });
    await draw();
    await settle();
    let open!: () => void;
    state.hold = new Promise<void>((resolve) => { open = resolve; });
    const input = host.querySelector<HTMLTextAreaElement>("[data-testid='today-capture-input']")!;
    await act(async () => { input.focus(); });
    for (const text of ["Eins", "Zwei"]) {
      await type(input, text);
      await enter(input);
    }
    let closed = false;
    const closing = settlePendingWrites("/vaults/one").then(() => { closed = true; });
    vaultRef.current = makeVault("two");
    await draw();
    await settle();
    expect(closed).toBe(false);
    // Both fail after their line is gone.
    state.fails = true;
    open();
    await closing;
    await settle();
    expect(closed).toBe(true);
    // Nothing went into the vault opened since; what failed waits for vault one's window, not vault two's.
    expect(state.writes).toEqual([]);
    expect((await claimOnTheWay("/vaults/one", false)).map((e) => e.text)).toEqual(["Eins", "Zwei"]);
    expect(await claimOnTheWay("/vaults/two", false)).toEqual([]);
  });
});
