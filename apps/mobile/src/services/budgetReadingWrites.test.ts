import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetReadingFailed, forgetNoteBlocks } from "@plainva/core";
import { writeNoteProperty, type PropertyWriteAdapter } from "@plainva/ui";

/**
 * The phone writes a property — a database cell (`commitCellValue`), the
 * journal's rating — through the shared writer, as the desktop does. Where the
 * note budget's reading of the note meets an inner error, that write starts
 * from the note's own properties block, read as the note read whole reads it,
 * and keeps every other property (review of L14, round seven: it deleted
 * them). The fault is injected into the block stage for notes with a mark;
 * the desktop's test and the core's hold the other writers.
 */

const MARK = "BUDGET-FAULT-MARK";
vi.mock("../../../../packages/core/src/blockStage.ts", async (original) => {
  const stage = await original<typeof import("../../../../packages/core/src/blockStage.ts")>();
  return {
    ...stage,
    readNoteBlocks: (text: string, ...rest: unknown[]) => {
      if (text.includes(MARK)) throw new Error("an injected fault of the block stage");
      return (stage.readNoteBlocks as (...args: unknown[]) => ReturnType<typeof stage.readNoteBlocks>)(text, ...rest);
    },
  };
});

beforeEach(() => {
  expect.hasAssertions();
  forgetNoteBlocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const head = "---\ntitle: Trip\nstatus: open\ntags: [travel, work]\nrating: 5\n---\n";
const body = `# Faulty\n\n${MARK}\n\n| a | b |\n|---|---|\n| [[A]] | c |\n\n${Array.from({ length: 300 }, (_, i) => `Line ${i} names [[A]] and #tag${i}.`).join("\n\n")}\n`;

describe("a property written on the phone", () => {
  it("sets one property on the phone and leaves every other one byte for byte", async () => {
    const files = new Map<string, string>([["Trip.md", `${head}${body}`]]);
    const adapter: PropertyWriteAdapter = {
      readTextFile: async (path) => files.get(path) ?? "",
      writeTextFile: async (path, text) => {
        files.set(path, text);
      },
      updateTextFile: async (path, change) => {
        const before = files.get(path) ?? "";
        const after = change(before);
        if (after !== null) files.set(path, after);
        return { before, text: after ?? before, changed: after !== null && after !== before, conflict: null };
      },
    };
    await writeNoteProperty(adapter, "Trip.md", "rating", 4);
    expect(budgetReadingFailed(`${head}${body}`)).toBe(true);
    expect(files.get("Trip.md")).toBe(`---\ntitle: Trip\nstatus: open\ntags: [travel, work]\nrating: 4\n---\n${body}`);
  });
});
