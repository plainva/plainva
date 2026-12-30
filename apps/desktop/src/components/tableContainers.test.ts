import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { forceFullParse } from "../test-parse";
import { parseMarkdownTree } from "@plainva/core";
import { insertRow, setCell, tableContainersAt, tableInRange, type TableModel } from "@plainva/ui";

/**
 * A table in a container (strand tabelle-im-container): what Markdown counts
 * to the container is never a cell, and the table ends where Markdown ends
 * it. The oracle is Markdown itself — the note's parser (micromark with GFM)
 * for what the table holds, the editor's tree (lezer) for where it stands.
 */
type Node = { type: string; children?: Node[]; value?: string };
const text = (n: Node): string => n.value ?? (n.children ?? []).map(text).join("");

/** The tables Markdown reads in `doc`, as head and rows of plain cell text, in order. */
function markdownTables(doc: string): string[][][] {
  const out: string[][][] = [];
  const walk = (n: Node) => {
    if (n.type === "table") out.push((n.children ?? []).map((row) => (row.children ?? []).map((cell) => text(cell))));
    else (n.children ?? []).forEach(walk);
  };
  walk(parseMarkdownTree(doc) as unknown as Node);
  return out;
}

function stateOf(doc: string) {
  // The state's own tree is what the containers read: a short first parse
  // under load stays there unless the state takes the full one (`forceFullParse`).
  return forceFullParse(EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] }));
}

/** The tables the editor draws in `doc`: each with its range, read as the widget reads it. */
function editorTables(doc: string) {
  const state = stateOf(doc);
  const out: { from: number; to: number; model: TableModel }[] = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== "Table") return;
      const from = state.doc.lineAt(node.from).from;
      // To the end of the node; the reading itself ends the table where Markdown does.
      const to = state.doc.lineAt(Math.min(node.to, doc.length)).to;
      const { model } = tableInRange(state, from, to);
      if (model) out.push({ from, to, model });
      return false;
    },
  });
  return out;
}

const rowsOf = (m: TableModel) => [m.headers, ...m.rows].map((r) => r.map((c) => c.trim()));

// [name, document]; each holds one table that Markdown reads.
const FORMS: [string, string][] = [
  ["quote", "> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n"],
  ["quote, no space", ">| a | b |\n>| --- | --- |\n>| 1 | 2 |\n"],
  ["quote, indented", "  > | a | b |\n  > | --- | --- |\n  > | 1 | 2 |\n"],
  ["quote, after text", "> Zitat\n>\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n"],
  ["quote, lazy row ends it", "> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n| 3 | 4 |\n"],
  ["nested quote", "> > | a | b |\n> > | --- | --- |\n> > | 1 | 2 |\n"],
  ["list item, own line", "- x\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n"],
  ["list item, lazy row ends it", "- x\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n| 3 | 4 |\n"],
  ["list item, row indented deeper", "- x\n\n  | a | b |\n  | --- | --- |\n    | 1 | 2 |\n"],
  ["list item, tab", "- x\n\n\t| a | b |\n\t| --- | --- |\n\t| 1 | 2 |\n"],
  ["numbered item, own line", "1. x\n\n   | a | b |\n   | --- | --- |\n   | 1 | 2 |\n"],
  ["numbered item, tab", "1. x\n\n\t| a | b |\n\t| --- | --- |\n\t| 1 | 2 |\n"],
  ["numbered item, two digits", "10. x\n\n    | a | b |\n    | --- | --- |\n    | 1 | 2 |\n"],
  ["nested list", "- x\n  1. y\n\n     | a | b |\n     | --- | --- |\n     | 1 | 2 |\n"],
  ["quote in list", "- x\n\n  > | a | b |\n  > | --- | --- |\n  > | 1 | 2 |\n"],
  ["list in quote", "> - x\n>\n>   | a | b |\n>   | --- | --- |\n>   | 1 | 2 |\n"],
  ["marker line, dash", "- | a | b |\n  | --- | --- |\n  | 1 | 2 |\n"],
  ["marker line, star", "* | a | b |\n  | --- | --- |\n  | 1 | 2 |\n"],
  ["marker line, numbered", "1. | a | b |\n   | --- | --- |\n   | 1 | 2 |\n"],
  ["marker line, paren", "1) | a | b |\n   | --- | --- |\n   | 1 | 2 |\n"],
  ["marker line, quote in item", "- > | a | b |\n  > | --- | --- |\n  > | 1 | 2 |\n"],
  ["marker line, lazy row ends it", "- | a | b |\n  | --- | --- |\n  | 1 | 2 |\n| 3 | 4 |\n"],
  ["top, indented three", "   | a | b |\n   | --- | --- |\n   | 1 | 2 |\n"],
  ["footnote, the table on its label line", "Text[^1]\n\n[^1]: a | b\n    --- | ---\n    1 | 2\n"],
  ["footnote, label line, lazy row ends it", "Text[^1]\n\n[^1]: a | b\n    --- | ---\n    1 | 2\n3 | 4\n"],
  ["top, a row indented four ends it", "| a | b |\n| --- | --- |\n    | 1 | 2 |\n"],
  // Review of 18.12.: H2 (a line that starts another block ends the table, in
  // a container or not), H3 (a list item in a quote), F1 (a tab after a list
  // marker), F5 (a tab after the >).
  ["top, a footnote below ends it", "Text[^1]\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n[^1]: see a | b\n"],
  ["quote, a footnote below ends it", "Text[^1]\n\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n> [^1]: see a | b\n"],
  ["callout, a footnote below ends it", "Text[^1]\n\n> [!note]\n> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n> [^1]: see a | b\n"],
  ["list item, a footnote below ends it", "Text[^1]\n\n- x\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |\n  [^1]: see a | b\n"],
  ["quote, a thematic break below ends it", "> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n> ***\n"],
  ["list in quote, lazy row ends it", "> - x\n>\n>   | a | b |\n>   | --- | --- |\n>   | 1 | 2 |\n> | 3 | 4 |\n"],
  ["list in quote, a row indented four ends it", "> - x\n>\n>   | a | b |\n>   | --- | --- |\n>   | 1 | 2 |\n>       | 3 | 4 |\n"],
  ["list in quote, a row indented two goes on", "> - x\n>\n>   | a | b |\n>   | --- | --- |\n>   | 1 | 2 |\n>     | 3 | 4 |\n"],
  ["list item, a tab after the marker", "-\tx\n\n\t| a | b |\n\t| --- | --- |\n\t| 1 | 2 |\n"],
  ["numbered item, a tab after the marker", "1.\tx\n\n\t| a | b |\n\t| --- | --- |\n\t| 1 | 2 |\n"],
  ["footnote, a second footnote on its label line", "Text[^1] [^2]\n\n[^1]: [^2]: a | b\n    --- | ---\n    1 | 2\n"],
  ["quote, a tab after the > and its space goes on", "> | a | b |\n> | --- | --- |\n> \t| 1 | 2 |\n"],
];

describe("a table in a container is read as Markdown reads it (tabelle-im-container)", () => {
  for (const [name, doc] of FORMS) {
    it(name, () => {
      const md = markdownTables(doc);
      const ed = editorTables(doc).map((t) => rowsOf(t.model));
      // Markdown's table, cell for cell; the editor never draws one Markdown does not have.
      expect(md.length).toBe(1);
      expect(ed).toEqual(md);
    });
  }
});

describe("a write keeps what belongs to the container before every line, byte for byte", () => {
  const ops: [string, (m: TableModel) => TableModel][] = [
    ["a cell", (m) => setCell(m, "body", 0, 1, "9")],
    ["a head cell", (m) => setCell(m, "header", 0, 0, "H")],
    ["a row added", (m) => insertRow(m, m.rows.length)],
  ];
  for (const [name, doc] of FORMS) {
    for (const [what, op] of ops) {
      it(`${name}: ${what}`, () => {
        const [t] = editorTables(doc);
        const state = stateOf(doc);
        const next = op(t.model);
        const written = doc.slice(0, t.from) + tableInRange(state, t.from, t.to).write(next) + doc.slice(t.to);
        // Markdown reads the written table as the model written.
        expect(markdownTables(written).map((x) => x.map((r) => r.map((c) => c.trim())))).toEqual([rowsOf(next)]);
        // Every line Markdown counts to the table keeps the marks of its containers and its indentation; an
        // added row takes what stands before the line above it; the lines after stay as they were.
        const lead = (l: string) => l.match(/^(?:[ \t]*(?:>[ \t]?|[-*+][ \t]+|\d{1,9}[.)][ \t]+|\[\^[^\]]+\]:[ \t]*))*[ \t]*/)![0];
        const oldLines = doc.slice(t.from, t.to).split("\n");
        const newLines = written.slice(t.from, written.length - (doc.length - t.to)).split("\n");
        const counted = 2 + t.model.rows.length;
        const added = next.rows.length - t.model.rows.length;
        expect(newLines.slice(0, counted).map(lead)).toEqual(oldLines.slice(0, counted).map(lead));
        for (let i = 0; i < added; i++) expect(lead(newLines[counted + i])).toBe(lead(oldLines[counted - 1]));
        expect(newLines.slice(counted + added)).toEqual(oldLines.slice(counted));
        // What follows the table stays as it was.
        expect(written.endsWith(doc.slice(t.to))).toBe(true);
      });
    }
  }
});

describe("a table in a container whose end the editor cannot prove is not drawn (review of 18.12., round 2)", () => {
  it("quote, an HTML block below: micromark decides where the table ends (tabellenende-wie-markdown), the table is drawn as Markdown reads it", () => {
    const doc = "> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n> <div> | a\n";
    expect(editorTables(doc).map((t) => rowsOf(t.model))).toEqual(markdownTables(doc));
  });
  const NOT_DRAWN: [string, string][] = [
    // G3: a tab after the `>` may put the table into a list item of the quote.
    ["quote, a tab after the >", ">\t| a | b |\n>\t| --- | --- |\n>\t| 1 | 2 |\n"],
  ];
  for (const [name, doc] of NOT_DRAWN) {
    it(name, () => {
      expect(markdownTables(doc)).toHaveLength(1);
      expect(editorTables(doc)).toEqual([]);
    });
  }
  it("quote, a line without a pipe below (G1): Markdown's table, with that line as its row (tabellenende-wie-markdown)", () => {
    for (const below of ["> foo\n", "> foo\n\nEnde\n", "> foo\n> | 3 | 4 |\n"]) {
      const doc = `> | a | b |\n> | --- | --- |\n> | 1 | 2 |\n${below}`;
      const ed = editorTables(doc).map((t) => rowsOf(t.model));
      // Markdown leaves a short row short; the model fills it to the table's width.
      const pad = (t: string[][]) => t.map((r) => [...r, ...Array(Math.max(0, t[0].length - r.length)).fill("")]);
      expect(ed).toEqual(markdownTables(doc).map(pad));
    }
  });
});

describe("named limit: a footnote the editor does not know", () => {
  it("a table on its own line in a footnote stays text, and nothing is written into it", () => {
    const doc = "Text[^1]\n\n[^1]: Note\n\n    | a | b |\n    | --- | --- |\n    | 1 | 2 |\n";
    expect(markdownTables(doc)).toHaveLength(1);
    expect(editorTables(doc)).toEqual([]);
  });
});


describe("the containers come from the editor's tree, a quote's as well (review of 18.12., H3)", () => {
  const at = (doc: string) => {
    const state = stateOf(doc);
    return tableContainersAt(state, state.doc.line(doc.split("\n").findIndex((l) => l.includes("| a |")) + 1).from);
  };
  it("a table in a quote, and in a list item in a quote", () => {
    expect(at("> Zitat\n>\n> | a | b |\n> | --- | --- |\n")).toEqual([{ kind: "quote" }]);
    expect(at("> > x\n> >\n> > | a | b |\n> > | --- | --- |\n")).toEqual([{ kind: "quote" }, { kind: "quote" }]);
    expect(at("> - x\n>\n>   | a | b |\n>   | --- | --- |\n")).toEqual([{ kind: "quote" }, { kind: "indent", columns: 2 }]);
    expect(at("- x\n\n  > y\n  >\n  > | a | b |\n  > | --- | --- |\n")).toEqual([{ kind: "indent", columns: 2 }, { kind: "quote" }]);
  });
  it("a tab after a list marker runs to the next multiple of four from the start of the line (F1)", () => {
    expect(at("-\tx\n\n\t| a | b |\n\t| --- | --- |\n")).toEqual([{ kind: "indent", columns: 4 }]);
    expect(at("1.\tx\n\n\t| a | b |\n\t| --- | --- |\n")).toEqual([{ kind: "indent", columns: 4 }]);
    expect(at("> -\tx\n>\n>   | a | b |\n>   | --- | --- |\n")).toEqual([{ kind: "quote" }, { kind: "indent", columns: 2 }]);
  });
  it("a quote's table opened on its first line has no container from the tree (the source shows it)", () => {
    expect(at("> | a | b |\n> | --- | --- |\n")).toEqual([]);
  });
});
