// @vitest-environment jsdom
import { afterAll, describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { DESKTOP_NOTE_BUDGET, NOTE_BUDGET, readAsTextParts, selectNoteFragment, setNoteBudget } from "@plainva/core";
import { lineLinkText } from "@plainva/ui";

/**
 * "Copy block link" on the desktop, at a table whose id stands on a line of
 * its own behind it, in a note over the desktop's budget (review of L14, round
 * eight): a piece of the budget's reading began at the id's line, the id named
 * nothing, and the link wrote a second id into the editor — the first then
 * named an empty paragraph, with every link to it in other notes. The phone's
 * test holds the same at its budget (`apps/mobile/src/services/blockLinkOverPieces.test.ts`).
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

const fill = (n: number, tag: string) => Array.from({ length: n }, (_, i) => `- ${tag} item ${i} with [[N${i % 40}]] and words ${"w ".repeat(i % 20)}`).join("\n");

describe("copy block link over a piece's edge on the desktop", () => {
  it("takes the id that stands on its own line behind the table, and writes nothing", () => {
    expect.hasAssertions();
    setNoteBudget(DESKTOP_NOTE_BUDGET);
    const note = `# T\n\n${fill(6_000, "a")}\n\n| a | b |\n|---|---|\n| [[R0]] | v0 |\n\n^tid\n${fill(20_000, "b")}\n`;
    expect(readAsTextParts(note).pieces.length, "the note is read in pieces").toBeGreaterThan(1);
    const table = note.indexOf("| [[R0]]");
    const found = selectNoteFragment(note, "^tid");
    expect(found.status === "found" && found.range.from === note.indexOf("| a | b |"), "the id names the table").toBe(true);
    const view = new EditorView({ state: EditorState.create({ doc: note }) });
    expect(lineLinkText(view, table + 2, "wiki", { notePath: "T.md", vaultName: null, wikiName: "T" })).toBe("[[T#^tid]]");
    expect(view.state.doc.toString()).toBe(note);
    view.destroy();
  }, 120_000);

  it("names a list read in pieces whole by the id behind it, and copies that id from its line", () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-1: the list was held whole for its id and not read at all. The phone's budget: the
    // same function through the desktop's editor at a quarter of the length (24 000 items took a unit job past
    // `main`'s longest, round ten).
    setNoteBudget(NOTE_BUDGET);
    const note = `# T\n\n${fill(6_000, "a")}\n\n^bid\n\nafter [[A]]\n`;
    const list = note.indexOf("- a item 0");
    expect(readAsTextParts(note).pieces.some((piece) => piece.continues === list), "the list is read in pieces").toBe(true);
    const found = selectNoteFragment(note, "^bid");
    expect(found.status === "found" && found.range.from, "the id names the whole list").toBe(list);
    const view = new EditorView({ state: EditorState.create({ doc: note }) });
    expect(lineLinkText(view, note.indexOf("^bid") + 1, "wiki", { notePath: "T.md", vaultName: null, wikiName: "T" })).toBe("[[T#^bid]]");
    expect(view.state.doc.toString()).toBe(note);
    view.destroy();
  }, 180_000);
});

