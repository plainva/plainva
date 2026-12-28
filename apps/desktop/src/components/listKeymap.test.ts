import { describe, it, expect } from "vitest";
import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import { parseListLine, continueList, mobileListEnterFilter } from "@plainva/ui";

describe("parseListLine", () => {
  it("parses unordered items", () => {
    expect(parseListLine("- hello")).toMatchObject({ marker: "-", ordered: false, task: false, content: "hello" });
    expect(parseListLine("  * nested")).toMatchObject({ indent: "  ", marker: "*", ordered: false, content: "nested" });
  });

  it("parses task items", () => {
    expect(parseListLine("- [ ] todo")).toMatchObject({ task: true, checked: false, content: "todo" });
    expect(parseListLine("- [x] done")).toMatchObject({ task: true, checked: true, content: "done" });
  });

  it("parses ordered items with . and )", () => {
    expect(parseListLine("3. third")).toMatchObject({ ordered: true, marker: "3.", num: 3, content: "third" });
    expect(parseListLine("10) tenth")).toMatchObject({ ordered: true, marker: "10)", num: 10, content: "tenth" });
  });

  it("returns null for non-list lines", () => {
    expect(parseListLine("plain text")).toBeNull();
    expect(parseListLine("# heading")).toBeNull();
    expect(parseListLine("")).toBeNull();
  });
});

describe("continueList", () => {
  it("continues an unordered item", () => {
    expect(continueList(parseListLine("- a")!)).toEqual({ exit: false, insert: "\n- " });
  });

  it("continues a nested item keeping the indent", () => {
    expect(continueList(parseListLine("  - a")!)).toEqual({ exit: false, insert: "\n  - " });
  });

  it("continues a task item with an unchecked box", () => {
    expect(continueList(parseListLine("- [x] done")!)).toEqual({ exit: false, insert: "\n- [ ] " });
  });

  it("increments an ordered item and keeps the separator", () => {
    expect(continueList(parseListLine("3. third")!)).toEqual({ exit: false, insert: "\n4. " });
    expect(continueList(parseListLine("3) third")!)).toEqual({ exit: false, insert: "\n4) " });
  });

  it("exits the list on an empty item", () => {
    expect(continueList(parseListLine("- ")!)).toEqual({ exit: true, insert: "" });
    expect(continueList(parseListLine("2. ")!)).toEqual({ exit: true, insert: "" });
  });
});

function applyNewline(doc: string, pos: number, text = "\n", annotations?: TransactionSpec["annotations"]) {
  const state = EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: [mobileListEnterFilter],
  });
  return state.update({
    changes: { from: pos, to: pos, insert: text },
    annotations,
  }).state;
}

describe("mobileListEnterFilter", () => {
  it("continues a bullet item even when userEvent is missing (iOS MutationObserver)", () => {
    const next = applyNewline("- eins", 6);
    expect(next.doc.toString()).toBe("- eins\n- ");
    expect(next.selection.main.head).toBe(9);
  });

  it("continues a bullet item on input.type.compose (IME)", () => {
    const next = applyNewline("- eins", 6, "\n", Transaction.userEvent.of("input.type.compose"));
    expect(next.doc.toString()).toBe("- eins\n- ");
  });

  it("handles CRLF and Unicode line separator", () => {
    expect(applyNewline("- eins", 6, "\r\n").doc.toString()).toBe("- eins\n- ");
    expect(applyNewline("- eins", 6, "\u2028").doc.toString()).toBe("- eins\n- ");
  });

  it("continues ordered and task lists", () => {
    expect(applyNewline("1. eins", 7).doc.toString()).toBe("1. eins\n2. ");
    expect(applyNewline("- [ ] todo", 10).doc.toString()).toBe("- [ ] todo\n- [ ] ");
  });

  it("exits an empty bullet item", () => {
    const next = applyNewline("- ", 2);
    expect(next.doc.toString()).toBe("");
    expect(next.selection.main.head).toBe(0);
  });

  it("continues a bullet item when iOS autocorrect commits word + newline together", () => {
    const state = EditorState.create({
      doc: "- hal",
      selection: { anchor: 5 },
      extensions: [mobileListEnterFilter],
    });
    const next = state.update({ changes: { from: 2, to: 5, insert: "hallo\n" } }).state;
    expect(next.doc.toString()).toBe("- hallo\n- ");
    expect(next.selection.main.head).toBe(10);
  });

  it("continues a bullet item on multi-chunk iOS transactions (space trim + newline)", () => {
    const state = EditorState.create({
      doc: "- Bbnn ",
      selection: { anchor: 7 },
      extensions: [mobileListEnterFilter],
    });
    const next = state.update({
      changes: [
        { from: 6, to: 7, insert: "" },
        { from: 7, to: 7, insert: "\n" },
      ],
      selection: { anchor: 7 },
    }).state;
    expect(next.doc.toString()).toBe("- Bbnn\n- ");
    expect(next.selection.main.head).toBe(9);
  });

  it("ignores pasted, remote, and non-history newlines", () => {
    expect(applyNewline("- eins", 6, "\n", Transaction.userEvent.of("input.paste")).doc.toString()).toBe("- eins\n");
    expect(applyNewline("- eins", 6, "\n", Transaction.remote.of(true)).doc.toString()).toBe("- eins\n");
    expect(applyNewline("- eins", 6, "\n", Transaction.addToHistory.of(false)).doc.toString()).toBe("- eins\n");
  });
});
