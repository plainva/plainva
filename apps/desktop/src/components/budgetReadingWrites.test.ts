import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetReadingFailed, extractFrontmatter, forgetNoteBlocks, parseMarkdownAst } from "@plainva/core";
import { defuseRemoteImages, finalizeItemContent, withNoteProperty, writableProperties } from "@plainva/ui";

/**
 * A write never stands on a reading that failed. Where the note budget's
 * reading meets an inner error, the note is one part read as text — but its
 * properties block is read as the note read whole reads it, so a write of one
 * property hands every other one back unchanged (the database cell, the
 * properties panel, the journal's rating, a calendar move, a template's
 * prefill all go through these). Before, the block was part of the text, the
 * writers read "no properties" and a write of one deleted the others (review
 * of L14, round seven). The fault is injected into the block stage for notes
 * that carry a mark; the core's own test holds tasks, a rename and an import.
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
const faulty = `${head}${body}`;

describe("a write to a note whose budget reading failed", () => {
  it("sets one property and leaves every other one byte for byte", () => {
    const written = withNoteProperty(faulty, "priority", "high");
    expect(budgetReadingFailed(faulty)).toBe(true);
    expect(written).toBe(`${head.slice(0, -4)}priority: high\n---\n${body}`);
    // Clearing one takes that one only.
    expect(withNoteProperty(faulty, "status", "")).toBe(`---\ntitle: Trip\ntags: [travel, work]\nrating: 5\n---\n${body}`);
  });

  it("starts from the note's own properties, as the panel and a database cell read them", () => {
    expect(writableProperties(faulty)).toEqual({ title: "Trip", status: "open", tags: ["travel", "work"], rating: 5 });
    const read = extractFrontmatter(parseMarkdownAst(faulty, { preserveObsidianSyntax: true }));
    expect(read.success && read.data).toEqual({ title: "Trip", status: "open", tags: ["travel", "work"], rating: 5 });
  });

  it("prefills a template's properties only where the template has none", () => {
    const made = finalizeItemContent(faulty, "", [], { status: "draft", due: "2026-12-24" });
    expect(made.startsWith("---\ntitle: Trip\nstatus: open\n")).toBe(true);
    expect(made).toContain("due: 2026-12-24");
    expect(made).not.toContain("status: draft");
    expect(made.endsWith(body)).toBe(true);
  });

  it("makes every picture from the web in it harmless when a mail is filed", () => {
    const mail = `${body}\n![tracker](https://example.org/t.gif)\n`;
    const out = defuseRemoteImages(mail);
    expect(out).not.toContain("![tracker](https://");
    expect(out).toContain("[tracker](https://example.org/t.gif)");
  });
});
