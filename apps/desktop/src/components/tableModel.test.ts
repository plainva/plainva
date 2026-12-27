import { describe, it, expect } from "vitest";
import {
  buildMarkdownTable,
  planTableInsertion,
  parseMarkdownTable,
  serializeTable,
  serializeTableInPlace,
  setCell,
  insertRow,
  deleteRow,
  insertColumn,
  deleteColumn,
  setColumnAlign,
  tableSourceLines,
} from "@plainva/ui";
import { parseMarkdownTree } from "@plainva/core";

const sample = () =>
  parseMarkdownTable("| H1 | H2 |\n| :-- | --: |\n| a | b |\n| c | d |")!;

describe("buildMarkdownTable", () => {
  it("builds a header row, delimiter and (rows-1) body rows", () => {
    const { text } = buildMarkdownTable(3, 2, "Spalte");
    const lines = text.split("\n");
    expect(lines[0]).toBe("| Spalte 1 | Spalte 2 |");
    expect(lines[1]).toBe("| --- | --- |");
    expect(lines.length).toBe(4); // header + delimiter + 2 body rows
    expect(lines.slice(2).every((l) => l === "|  |  |")).toBe(true);
  });

  it("selects the first header-cell placeholder", () => {
    const { text, selFrom, selTo } = buildMarkdownTable(2, 3, "Col");
    expect(text.slice(selFrom, selTo)).toBe("Col 1");
  });

  it("clamps to at least one row and column", () => {
    expect(buildMarkdownTable(0, 0, "C").text).toBe("| C 1 |\n| --- |");
  });

  it("uses the given column label and column count", () => {
    const { text } = buildMarkdownTable(1, 3, "Column");
    expect(text.split("\n")[0]).toBe("| Column 1 | Column 2 | Column 3 |");
  });
});

describe("parseMarkdownTable / serializeTable", () => {
  it("parses headers, alignments and rows", () => {
    const src = "| H1 | H2 | H3 |\n| :-- | :-: | --: |\n| a | b | c |\n| d | e | f |";
    expect(parseMarkdownTable(src)).toEqual({
      headers: ["H1", "H2", "H3"],
      aligns: ["left", "center", "right"],
      rows: [["a", "b", "c"], ["d", "e", "f"]],
    });
  });

  it("round-trips through serializeTable", () => {
    const src = "| H1 | H2 | H3 |\n| :-- | :-: | --: |\n| a | b | c |\n| d | e | f |";
    const model = parseMarkdownTable(src)!;
    expect(serializeTable(model)).toBe(src);
  });

  it("normalizes ragged rows to the header width", () => {
    const m = parseMarkdownTable("| A | B | C |\n| --- | --- | --- |\n| 1 |\n| 1 | 2 | 3 | 4 |")!;
    expect(m.rows).toEqual([["1", "", ""], ["1", "2", "3"]]);
  });

  it("preserves escaped pipes inside cells", () => {
    const m = parseMarkdownTable("| A |\n| --- |\n| x \\| y |")!;
    expect(m.rows[0][0]).toBe("x | y");
    expect(serializeTable(m)).toBe("| A |\n| --- |\n| x \\| y |");
  });

  it("returns null when the second line is not a delimiter", () => {
    expect(parseMarkdownTable("| not | a |\n| table | here |")).toBeNull();
    expect(parseMarkdownTable("just text")).toBeNull();
  });
  it("reads the blanks after a list marker as Markdown counts them (tabellenende-wie-markdown)", () => {
    // ` \t` after `-` is three columns: rows at four are the item's, rows at two are lazy.
    expect(parseMarkdownTable("- \t| a | b |\n    | - | - |\n    | 0 | 1 |")?.rows).toEqual([["0", "1"]]);
    expect(parseMarkdownTable("- \t| a | b |\n  | - | - |\n  | 0 | 1 |")).toBeNull();
    // Five blanks or more: the text is indented code in the item, no table.
    const five = "-     | a | b |\n      | - | - |\n      | 0 | 1 |";
    expect(parseMarkdownTable(five)).toBeNull();
    expect(JSON.stringify(parseMarkdownTree(five))).not.toContain('"table"');
  });
});

describe("planTableInsertion", () => {
  const T = "| H |\n| --- |\n|  |"; // stand-in table text

  // The caret must land on a line that is NOT part of the table, so the live
  // widget renders immediately instead of staying raw markdown.
  const caretLineIsOutsideTable = (doc: string, pos: number) => {
    const prev = pos >= 1 ? doc[pos - 1] : "";
    const prevPrev = pos >= 2 ? doc[pos - 2] : "";
    const next = pos < doc.length ? doc[pos] : "";
    const nextNext = pos + 1 < doc.length ? doc[pos + 1] : "";
    const { insert, caretOffset } = planTableInsertion(T, prev, prevPrev, next, nextNext);
    const after = doc.slice(0, pos) + insert + doc.slice(pos);
    const caret = pos + caretOffset;
    // The line containing the caret must not contain a table pipe row.
    const lineStart = after.lastIndexOf("\n", caret - 1) + 1;
    let lineEnd = after.indexOf("\n", caret);
    if (lineEnd === -1) lineEnd = after.length;
    return { after, caretLine: after.slice(lineStart, lineEnd) };
  };

  it("caret on an empty line with a blank line above (the /table-on-empty-line case): no extra padding, caret below table", () => {
    const doc = "text\n\n";
    const pos = doc.length;
    const { insert, caretOffset } = planTableInsertion(T, "\n", "\n", "", "");
    expect(insert).toBe(T + "\n"); // no prefix, single trailing line
    expect(caretOffset).toBe(T.length + 1);
    expect(caretLineIsOutsideTable(doc, pos).caretLine).not.toContain("|");
  });

  it("caret at end of a text line: inserts a blank line BEFORE the table (GFM block boundary)", () => {
    const { insert } = planTableInsertion(T, "!", "o", "", "");
    expect(insert.startsWith("\n\n")).toBe(true); // blank line before
    expect(caretLineIsOutsideTable("vault!", 6).caretLine).not.toContain("|");
  });

  it("caret at document start: no leading padding", () => {
    const { insert } = planTableInsertion(T, "", "", "x", "y");
    expect(insert.startsWith("\n")).toBe(false);
  });

  it("caret between two text lines: blank lines both sides, caret outside table", () => {
    const doc = "above\nbelow";
    const pos = 6; // start of "below"
    const { insert } = planTableInsertion(T, "\n", "e", "b", "e");
    expect(insert.startsWith("\n")).toBe(true); // blank line above (prev line not blank)
    expect(insert.endsWith("\n\n")).toBe(true); // blank line below
    expect(caretLineIsOutsideTable(doc, pos).caretLine).not.toContain("|");
  });

  it("never lands the caret on a table row across caret positions", () => {
    const doc = "# Title\n\nsome text\n\n\nmore";
    for (let pos = 0; pos <= doc.length; pos++) {
      expect(caretLineIsOutsideTable(doc, pos).caretLine).not.toContain("|");
    }
  });
});

describe("table model mutations", () => {
  it("setCell replaces a body cell without touching the input", () => {
    const m = sample();
    const next = setCell(m, "body", 0, 1, "X");
    expect(next.rows[0]).toEqual(["a", "X"]);
    expect(m.rows[0]).toEqual(["a", "b"]); // original untouched
  });

  it("setCell replaces a header cell and flattens newlines", () => {
    const m = sample();
    const next = setCell(m, "header", 0, 0, "new\nline");
    expect(next.headers[0]).toBe("new line");
  });

  it("setCell is a no-op for out-of-range indices", () => {
    const m = sample();
    expect(setCell(m, "body", 9, 0, "x")).toBe(m);
    expect(setCell(m, "header", 0, 5, "x")).toBe(m); // colIndex out of range
  });

  it("insertRow adds a blank body row at the given index", () => {
    const next = insertRow(sample(), 1);
    expect(next.rows).toEqual([["a", "b"], ["", ""], ["c", "d"]]);
  });

  it("insertRow clamps the index into range", () => {
    expect(insertRow(sample(), 99).rows).toHaveLength(3);
    expect(insertRow(sample(), -5).rows[0]).toEqual(["", ""]);
  });

  it("deleteRow removes the body row", () => {
    expect(deleteRow(sample(), 0).rows).toEqual([["c", "d"]]);
    expect(deleteRow(sample(), 9)).toEqual(sample()); // out of range = no-op
  });

  it("insertColumn adds an empty column (header, align, every row)", () => {
    const next = insertColumn(sample(), 1);
    expect(next.headers).toEqual(["H1", "", "H2"]);
    expect(next.aligns).toEqual(["left", null, "right"]);
    expect(next.rows).toEqual([["a", "", "b"], ["c", "", "d"]]);
  });

  it("deleteColumn removes the column but keeps at least one", () => {
    const next = deleteColumn(sample(), 0);
    expect(next.headers).toEqual(["H2"]);
    expect(next.aligns).toEqual(["right"]);
    expect(next.rows).toEqual([["b"], ["d"]]);
    const single = parseMarkdownTable("| only |\n| --- |\n| x |")!;
    expect(deleteColumn(single, 0)).toBe(single); // refuses to drop the last column
  });

  it("setColumnAlign updates one column's alignment", () => {
    expect(setColumnAlign(sample(), 0, "center").aligns).toEqual(["center", "right"]);
  });

  it("mutations round-trip back to valid GFM markdown", () => {
    const next = setColumnAlign(insertColumn(setCell(sample(), "body", 0, 0, "z"), 0), 0, "center");
    expect(serializeTable(next)).toBe("|  | H1 | H2 |\n| :-: | :-- | --: |\n|  | z | b |\n|  | c | d |");
  });
});

type Model = NonNullable<ReturnType<typeof parseMarkdownTable>>;

describe("serializeTableInPlace: a table written back where it stands", () => {
  /** Writes `op` over `old` and checks the result parses to exactly the intended model. */
  const write = (old: string, op: (m: NonNullable<ReturnType<typeof parseMarkdownTable>>) => NonNullable<ReturnType<typeof parseMarkdownTable>>) => {
    const next = op(parseMarkdownTable(old)!);
    const out = serializeTableInPlace(old, next);
    if (out === null) throw new Error("the table is written");
    expect(parseMarkdownTable(out)).toEqual(parseMarkdownTable(serializeTable(next)));
    return out;
  };
  // Each line with its own indentation; the delimiter padded by hand.
  const OLD = ["  | Ware | Preis |", "   | ------- | --- |", "  | Brot | 3 |", "\t| Milch | 2 |", "    | Käse | 7 |"].join("\n");

  it("changes only the changed line, which keeps its own indentation", () => {
    const out = write(OLD, (m) => setCell(m, "body", 1, 1, "4")).split("\n");
    const old = OLD.split("\n");
    expect(out).toEqual([old[0], old[1], old[2], "\t| Milch | 4 |", old[4]]);
  });

  it("a changed head and a changed delimiter row keep their own indentation", () => {
    expect(write(OLD, (m) => setCell(m, "header", 0, 0, "Artikel")).split("\n")[0]).toBe("  | Artikel | Preis |");
    const out = write(OLD, (m) => setColumnAlign(m, 1, "right")).split("\n");
    expect(out[1]).toBe("   | --- | --: |");
    expect(out.slice(2)).toEqual(OLD.split("\n").slice(2));
  });

  it("a new row takes the indentation of the line above it; a row taken away leaves the others as they were", () => {
    const old = OLD.split("\n");
    expect(write(OLD, (m) => insertRow(m, 1)).split("\n")).toEqual([old[0], old[1], old[2], "  |  |  |", old[3], old[4]]);
    expect(write(OLD, (m) => insertRow(m, 0)).split("\n")).toEqual([old[0], old[1], "   |  |  |", old[2], old[3], old[4]]);
    expect(write(OLD, (m) => insertRow(m, 3)).split("\n")).toEqual([...old, "    |  |  |"]);
    expect(write(OLD, (m) => deleteRow(m, 1)).split("\n")).toEqual([old[0], old[1], old[2], old[4]]);
  });

  it("a column added or taken away rewrites every line, each with its own indentation", () => {
    expect(write(OLD, (m) => insertColumn(m, 0)).split("\n").map((l) => l.match(/^[ \t]*/)![0])).toEqual(["  ", "   ", "  ", "\t", "    "]);
    expect(write(OLD, (m) => deleteColumn(m, 1))).toBe("  | Ware |\n   | --- |\n  | Brot |\n\t| Milch |\n    | Käse |");
  });

  it("of two equal rows, the changed one is written and the other stays as it was", () => {
    const old = "| T |\n| - |\n|   x |\n| x |";
    expect(write(old, (m) => setCell(m, "body", 1, 0, "y"))).toBe("| T |\n| - |\n|   x |\n| y |");
  });

  it("a table without indentation, unchanged lines as they were, the changed row in the plain form", () => {
    expect(write("Ware | Preis\n--- | ---\nBrot | 3", (m) => setCell(m, "body", 0, 1, "4"))).toBe("Ware | Preis\n--- | ---\n| Brot | 4 |");
  });

  it("a line below the table that starts a quote is no row (Markdown ends the table there); it stays as it is", () => {
    expect(write("| a | b |\n| --- | --- |\n> | 1 |", (m) => setCell(m, "header", 0, 0, "c"))).toBe("| c | b |\n| --- | --- |\n> | 1 |");
  });

  it("a head and a delimiter row with different numbers of cells are no table (GFM)", () => {
    expect(parseMarkdownTable("| a | b |\n| --- |\n| 1 | 2 |")).toBeNull();
    expect(parseMarkdownTable("| a | b |\n| --- | --- |\n| 1 | 2 |")).not.toBeNull();
  });

  it("an old text that is no table: nothing is written, also in a container, whose marks a table written anew would lose (strand tabellenende-wie-markdown, F3)", () => {
    // No writer reaches this today (each reads the table it writes over); a
    // writer that does writes nothing rather than the table without its `>`.
    const m = parseMarkdownTable("| a | b |\n| --- | --- |\n| 1 | 2 |")!;
    expect(serializeTableInPlace("  kein Tisch", m)).toBeNull();
    expect(serializeTableInPlace("\t| a |\n\t  nichts", m)).toBeNull();
    expect(serializeTableInPlace("", m)).toBeNull();
    expect(serializeTableInPlace("> | a | b |\n> nichts", m, [{ kind: "quote" }])).toBeNull();
    expect(serializeTableInPlace("> - | a | b |\n>   | --- |", m, [{ kind: "quote" }])).toBeNull();
  });

  it("a table whose first line starts behind a > or a list marker keeps it: the mark is never a cell, every line keeps what stands before it, a second write changes nothing (tabelle-im-container)", () => {
    const cases: [string, string, string][] = [
      // [old, body(0, last) = "4", a row added at the end]
      ["> | Ware | Preis |\n> | --- | --- |\n> | Brot | 3 |", "> | Ware | Preis |\n> | --- | --- |\n> | Brot | 4 |", "> | Ware | Preis |\n> | --- | --- |\n> | Brot | 3 |\n> |  |  |"],
      ["- | a | b |\n  | --- | --- |\n  | 1 | 2 |", "- | a | b |\n  | --- | --- |\n  | 1 | 4 |", "- | a | b |\n  | --- | --- |\n  | 1 | 2 |\n  |  |  |"],
      ["1. | a |\n   | :-- |\n   | 1 |", "1. | a |\n   | :-- |\n   | 4 |", "1. | a |\n   | :-- |\n   | 1 |\n   |  |"],
      ["- > | a |\n  > | - |\n  > | 1 |", "- > | a |\n  > | - |\n  > | 4 |", "- > | a |\n  > | - |\n  > | 1 |\n  > |  |"],
      ["[^1]: | a |\n    | - |\n    | 1 |", "[^1]: | a |\n    | - |\n    | 4 |", "[^1]: | a |\n    | - |\n    | 1 |\n    |  |"],
    ];
    for (const [old, cell, added] of cases) {
      const m = parseMarkdownTable(old)!;
      expect(m.headers.some((h) => /^(?:>|-|1\.|\[\^1\]:)$/.test(h))).toBe(false);
      const setLast = (x: Model) => setCell(x, "body", 0, x.headers.length - 1, "4");
      const once = write(old, setLast);
      expect(once).toBe(cell);
      expect(write(once, setLast)).toBe(once);
      expect(write(old, (x) => insertRow(x, x.rows.length))).toBe(added);
      // The head written anew keeps the mark in front of it.
      expect(write(old, (x) => setCell(x, "header", 0, 0, "H")).split("\n")[0]).toBe(old.split("\n")[0].replace(/\| [^|]+ \|/, "| H |"));
    }
  });

  it("the lines Markdown does not count to the table end it, and a write leaves them as they are (tabelle-im-container, F2)", () => {
    // A lazy row of a list item, a row indented four or more (code), a lazy row of a quote.
    expect(parseMarkdownTable("- | a |\n  | - |\n| 1 |", [])!.rows).toEqual([]);
    expect(parseMarkdownTable("| a |\n| - |\n    | 1 |", [])!.rows).toEqual([]);
    expect(parseMarkdownTable("> | a |\n> | - |\n| 1 |", [])!.rows).toEqual([]);
    // A delimiter row that does not go on in the table's containers: no table.
    expect(parseMarkdownTable("> | a |\n| - |", [])).toBeNull();
    expect(parseMarkdownTable("1. | a |\n  | - |", [])).toBeNull();
    const old = "- | a |\n  | - |\n  | 1 |\n| 2 |";
    expect(serializeTableInPlace(old, setCell(parseMarkdownTable(old, [])!, "body", 0, 0, "9"), [])).toBe("- | a |\n  | - |\n  | 9 |\n| 2 |");
  });

  it("a table on its own line in a list item is read against the item's indentation, given by the editor's tree", () => {
    const old = "  | a |\n  | - |\n  | 1 |\n| 2 |";
    // Without the tree: as before, the lazy row stays a row.
    expect(parseMarkdownTable(old)!.rows).toEqual([["1"], ["2"]]);
    // In a list item that indents two: the lazy row ends the table.
    expect(parseMarkdownTable(old, [{ kind: "indent", columns: 2 }])!.rows).toEqual([["1"]]);
    // A tab in a numbered item that indents three is one column more, not code.
    expect(parseMarkdownTable("\t| a |\n\t| - |\n\t| 1 |", [{ kind: "indent", columns: 3 }])!.rows).toEqual([["1"]]);
  });
});

describe("a table ends where Markdown ends it (review of 18.12., tabelle-im-container, H2)", () => {
  type Node = { type: string; children?: Node[] };
  // The rows Markdown (micromark with GFM, as notes are read) counts to the first table, head included.
  const markdownRows = (doc: string) => {
    const find = (n: Node): number => (n.type === "table" ? n.children!.length : Math.max(0, ...(n.children ?? []).map(find)));
    return find(parseMarkdownTree(doc) as unknown as Node);
  };
  // Lines below a table of two rows: each either a row of it or the start of another block.
  const BELOW = [
    "[^1]: see a | b", "[^1]:", " [^1]: x", "   [^1]: x|", "[^a b]: x | y", "\\[^1]: x | y", "[x]: /u | b",
    "***", "* * *", "---", "___", "_ _ _", "- - -", "*** | a", "-- | a", "** | a",
    "<div>", "<div> | a", "<!-- c | -->", "<!--pv#ab12--> | a", "<x-y> | z", "</p> | a", "<a href> | b", "<?php | a",
    "<![CDATA[ | a", "<!DOCTYPE | a", "<script> | a", "<textarea> | a", "<pre> | a", "<del> | a", "<del>", "</del>",
    "```", "~~~", "``` | a", "# h", "#h | a", "#", "> q", ">", "- x", "-", "*", "+", "1.", "1. x", "1) x", "2. x | a",
    "-x | a", "-\tx", "1234567890. x | a", "| 3 |", "a | b", "=== | a", "===", "$$", "[!note] | a",
    "    | 3 |", "\t| 3 |", "  \t| 3 |",
  ];
  // In a container a table is read only where its end is proven (round 2,
  // G3): a first row indented by a tab after its `>` (`>\t`) makes no table.
  // Every other line, also one starting with `<`, is read as Markdown reads it
  // (micromark decides on HTML blocks, tabellenende-wie-markdown).
  const refused = (pre: string) => pre === ">\t";
  for (const pre of ["", "> ", ">", "> > ", ">\t"]) {
    it(`below a table ${pre ? `in a quote marked ${JSON.stringify(pre)}` : "outside a container"}`, () => {
      const differ: string[] = [];
      for (const line of BELOW) {
        const src = [`${pre}| a | b |`, `${pre}| - | - |`, `${pre}| 1 | 2 |`, `${pre}${line}`].join("\n");
        const ours = tableSourceLines(src, [])?.length ?? 0;
        const md = markdownRows(`${src}\n`) + 1;
        const want = refused(pre) ? 0 : md;
        if (ours !== want) differ.push(`${JSON.stringify(line)}: Markdown ${md} lines, the table ${ours}`);
      }
      expect(differ).toEqual([]);
    });
    it(`the line below a table ${pre ? `in a quote marked ${JSON.stringify(pre)}` : "outside a container"}, outside the editor's range: a row to Markdown makes no table in a container (G1)`, () => {
      const differ: string[] = [];
      for (const line of [...BELOW, "foo", "foo bar", "#x", "+++", "``", "**", "___x", "####### x", "[^]: x", "[!note] T", "<search> | x", "<source> | x", "<!x"]) {
        const rows = [`${pre}| a | b |`, `${pre}| - | - |`, `${pre}| 1 | 2 |`];
        const below = `${pre}${line}`;
        const ours = tableSourceLines(rows.join("\n"), [], below)?.length ?? 0;
        const md = markdownRows(`${rows.join("\n")}\n${below}\n`) + 1;
        // Outside a container the line below is not asked about (as on main).
        const want = pre === "" ? 3 : refused(pre) || md !== 3 ? 0 : 3;
        if (ours !== want) differ.push(`${JSON.stringify(line)}: Markdown ${md} lines, the table ${ours}`);
      }
      expect(differ).toEqual([]);
    });
  }

  it("a row on two columns below a footnote's table is no row: Markdown asks four (mutant M14)", () => {
    for (const ind of ["  ", "   "]) {
      const src = ["[^1]: a | b", "    --- | ---", `${ind}1 | 2`].join("\n");
      expect(markdownRows(`Text[^1]\n\n${src}\n`)).toBe(1);
      expect(tableSourceLines(src)?.length).toBe(2);
      expect(tableSourceLines(["[^1]: a | b", "    --- | ---", "    1 | 2", `${ind}3 | 4`].join("\n"))?.length).toBe(3);
    }
  });

  it("a footnote below a table is never written into it, by any write of the cell field or the menus", () => {
    for (const pre of ["", "> ", "  "]) {
      const old = [`${pre}| a | b |`, `${pre}| - | - |`, `${pre}| 1 | 2 |`, `${pre}[^1]: see a | b`].join("\n");
      const outer = pre === "  " ? [{ kind: "indent" as const, columns: 2 }] : [];
      const m = parseMarkdownTable(old, outer)!;
      expect(m.rows).toEqual([["1", "2"]]);
      for (const next of [insertColumn(m, 0), deleteColumn(m, 0), insertRow(m, m.rows.length), setCell(m, "body", 0, 0, "Z")]) {
        const written = serializeTableInPlace(old, next, outer);
        expect(written!.split("\n").slice(-1)[0]).toBe(`${pre}[^1]: see a | b`);
      }
    }
  });
});
