import { afterAll, describe, expect, it } from "vitest";
import { NOTE_BUDGET, planBlockLink, readAsTextParts, selectNoteFragment, setNoteBudget } from "@plainva/core";

/**
 * "Copy block link" on the phone (`copyPhoneLineLink` → the shared
 * `lineLinkText`, which writes what `planBlockLink` plans), at a table whose
 * id stands on a line of its own behind it, in a note over the phone's budget
 * (review of L14, round eight): a piece of the budget's reading began at the
 * id's line, the id named nothing, and the link wrote a second id — the first
 * then named an empty paragraph, with every link to it in other notes. The
 * desktop's test holds the same at its budget, through the editor
 * (`apps/desktop/src/blockLinkOverPieces.test.ts`).
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

const fill = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `- ${tag} item ${i} with [[N${i % 40}]] and words ${"w ".repeat(i % 20)}`).join("\n");

describe("copy block link over a piece's edge on the phone", () => {
  it("takes the id that stands on its own line behind the table, and writes nothing", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const note = `# T\n\n${fill(2_000, "a")}\n\n| a | b |\n|---|---|\n| [[R0]] | v0 |\n\n^tid\n${fill(6_000, "b")}\n`;
    expect(readAsTextParts(note).pieces.length, "the note is read in pieces").toBeGreaterThan(1);
    const found = selectNoteFragment(note, "^tid");
    expect(found.status === "found" && found.range.from === note.indexOf("| a | b |"), "the id names the table").toBe(true);
    expect(planBlockLink(note, note.indexOf("| [[R0]]") + 2, () => 0.3)).toEqual({ kind: "block", id: "tid", insert: null });
  }, 120_000);

  it("names a list read in pieces whole by the id behind it, and copies that id from its line", () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-1: the list was held whole for its id and not read at all on the phone.
    setNoteBudget(NOTE_BUDGET);
    const note = `# T\n\n${fill(6_000, "a")}\n\n^bid\n\nafter [[A]]\n`;
    const list = note.indexOf("- a item 0");
    expect(readAsTextParts(note).pieces.some((piece) => piece.continues === list), "the list is read in pieces").toBe(true);
    const found = selectNoteFragment(note, "^bid");
    expect(found.status === "found" && found.range.from, "the id names the whole list").toBe(list);
    expect(planBlockLink(note, note.indexOf("^bid"), () => 0.3)).toEqual({ kind: "block", id: "bid", insert: null });
  }, 120_000);
});
