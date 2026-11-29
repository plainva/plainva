import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { loadPart as realLoadPart, PART_LOAD_TIMEOUT_MS, PartLoadError } from "@plainva/ui/partLoad";

/**
 * A tab that moves to another window takes its text along through the draft journal (`captureTabDocument` in
 * `Editor.tsx`). When the journal's module does not load, or hangs (review of B1b, round 2), the move fails as itself
 * and the tab stays where it was, editable, with its text: a timeout takes nothing away. The editor's own handler is
 * run here, read out of its source, with its surroundings handed in.
 */
const source = readFileSync(resolve("src/components/Editor.tsx"), "utf8");
const file = ts.createSourceFile("Editor.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let handler = "";
(function find(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(file) === "captureTabDocument" && node.initializer && ts.isCallExpression(node.initializer)) {
    handler = node.initializer.arguments[0]!.getText(file);
  }
  ts.forEachChild(node, find);
})(file);
if (!handler) throw new Error("captureTabDocument moved");
const compiled = ts.transpileModule(`const captureTabDocument = ${handler};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function harness(loadPart: <T>(load: () => Promise<T>) => Promise<T>) {
  const recordDraft = vi.fn(async () => undefined);
  const journal = { recordDraft, clearDraft: vi.fn(async () => undefined), dropDraft: vi.fn(async () => undefined) };
  let frozen = false;
  let editable = true;
  const saveState = {
    isActive: () => true,
    get transferFrozen() {
      return frozen;
    },
    setTransferFrozen: (value: boolean) => void (frozen = value),
    dirty: true,
    revision: 3,
    id: "s1",
    baseInput: "base",
    shape: null,
    update: vi.fn(),
  };
  const text = "the tab's text";
  const deps = {
    activePath: "Note.md",
    vaultPath: "/vault",
    loadedPathRef: { current: "Note.md" },
    saveState,
    sessionRef: { current: { setEditable: (value: boolean) => void (editable = value), view: { state: { doc: { toString: () => text }, selection: { main: { anchor: 0, head: 0 } } }, scrollDOM: { scrollTop: 0 } } } },
    contentRef: { current: text },
    saveRetry: { cancel: vi.fn() },
    saveTimeoutRef: { current: null },
    contentSyncTimeoutRef: { current: null },
    parkWriteTimer: { current: null },
    window: { clearTimeout: () => undefined },
    loadPart: <T,>(load: () => Promise<T>) => loadPart(load),
    dirtyStore: { set: vi.fn() },
    scheduleSave: vi.fn(),
    workspaceReadOnly: false,
    waitForPendingWrites: async () => undefined,
    suggestingRef: { current: false },
    suggestNote: "",
    suggestionBase: () => null,
    vaultContext: { queryService: null },
    parkEditorSuggestion: async () => undefined,
    viewMode: "live",
    readScrollRef: { current: null },
    readSourceSelection: () => null,
  };
  // The source names `import("../services/draftJournal")`; here it is the journal above.
  const body = compiled.split('import("../services/draftJournal")').join("Promise.resolve(journal)");
  const capture = new Function(...Object.keys(deps), "journal", `${body}\nreturn captureTabDocument;`)(...Object.values(deps), journal) as () => Promise<unknown>;
  return { capture, recordDraft, frozen: () => frozen, editable: () => editable, saveState };
}

const refuse = <T,>(load: () => Promise<T>): Promise<T> => (load.toString().includes("journal") ? Promise.reject(new PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module"))) : load());

describe("moving a tab when the draft journal's module does not load", () => {
  it("fails to load: the move fails, and the tab stays editable where it was", async () => {
    expect.hasAssertions();
    const h = harness(refuse);
    await expect(h.capture()).rejects.toBeInstanceOf(PartLoadError);
    expect(h.recordDraft).not.toHaveBeenCalled();
    expect(h.frozen()).toBe(false);
    expect(h.editable()).toBe(true);
    expect(h.saveState.dirty).toBe(true);
  });

  it("hangs: after the part load's end the move fails the same way", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const h = harness(<T,>(load: () => Promise<T>) => (load.toString().includes("journal") ? realLoadPart<T>(() => new Promise<T>(() => undefined)) : load()));
      const moving = h.capture().catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS + 10);
      expect(await moving).toBeInstanceOf(PartLoadError);
      expect(h.frozen()).toBe(false);
      expect(h.editable()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("with the journal there, the text goes into it before the tab is handed over", async () => {
    expect.hasAssertions();
    const h = harness((load) => load());
    const captured = (await h.capture()) as { document: { text: string } };
    expect(h.recordDraft).toHaveBeenCalledWith("/vault", "Note.md", "the tab's text", 3, "s1");
    expect(captured.document.text).toBe("the tab's text");
  });
});
