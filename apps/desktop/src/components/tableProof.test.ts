// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { parseMarkdownTree } from "@plainva/core";
import { tableInRange } from "@plainva/ui";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { tableReadingsChangedTo, tableReadingsField, tablesAsRead } from "../../../../packages/ui/src/components/tableProof";
import { forceFullParse } from "../test-parse";

/**
 * A table is drawn only where micromark reads the same start and the same
 * end as the editor, read from a start proven for the whole note
 * (`tableProofAt`; review of tabellenende-wie-markdown-nachzug, round 2:
 * HA, HB, L1–L3, F1, F4).
 */
type MdNode = { type: string; children?: MdNode[]; position?: { start: { line: number; offset: number }; end: { line: number } } };
const lang = markdown({ base: markdownLanguage, extensions: [frontmatterBlock, anchorAwareHtmlBlock, boundedInlineSyntax, wikiLinkInlineSyntax] });
const tablesOf = (n: MdNode, out: MdNode[] = []): MdNode[] => { if (n.type === "table") out.push(n); for (const c of n.children ?? []) tablesOf(c, out); return out; };

/** The rows and last line (1-based) the editor draws of the table with its head on line `line` (0-based), and Markdown's; null: none. */
function readAt(doc: string, line: number) {
  const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
  const from = state.doc.line(line + 1).from;
  const range = tableStartingAt(state, from);
  const model = range && range.from === from ? tableInRange(state, range.from, range.to).model : null;
  const md = tablesOf(parseMarkdownTree(doc) as unknown as MdNode).find((t) => t.position!.start.line === line + 1);
  return {
    drawn: model ? model.rows.length : null,
    markdown: md ? (md.children?.length ?? 1) - 1 : null,
    drawnEnd: model && range ? state.doc.lineAt(range.to).number : null,
    markdownEnd: md ? md.position!.end.line : null,
  };
}

/** Drawn only as Markdown reads it: the same rows, up to the same line. */
function drawnAsMarkdown(doc: string, line: number) {
  const got = readAt(doc, line);
  if (got.drawn !== null) {
    expect(got.drawn, JSON.stringify(doc)).toBe(got.markdown);
    expect(got.drawnEnd, JSON.stringify(doc)).toBe(got.markdownEnd);
  }
  return got;
}

const T = "| x | y |\n| - | - |\n| 3 | 4 |\n";

describe("a free table is proven by its end too (round 2, HA)", () => {
  // Under a `---` on line 1 that no fence closes, micromark reads no list
  // item and no quote in the whole note: `- z` below the last row is one
  // more row to it, and the editor ends the table there.
  for (const [name, first] of [["`---`", "---"], ["a byte order mark", "﻿---"], ["`--- `", "--- "]] as const) {
    for (const above of ["- x\n", "1. x\n", "k: v\n", ""]) {
      it(`under ${name}, ${above ? JSON.stringify(above) : "nothing"} above, \`- z\` below: not drawn`, () => {
        const doc = `${first}\n${above}${T}- z\n`;
        const line = above ? 2 : 1;
        expect(drawnAsMarkdown(doc, line)).toMatchObject({ drawn: null, markdown: 2 });
      });
    }
  }
  it("closed, the note's properties: the table ends at `- z` for both, drawn", () => {
    expect(drawnAsMarkdown(`---\nk: v\n---\n${T}- z\n`, 3)).toMatchObject({ drawn: 1, markdown: 1 });
  });
  it("without the line below it, drawn under the open `---`", () => {
    expect(drawnAsMarkdown(`---\n- x\n${T}`, 2)).toMatchObject({ drawn: 1, markdown: 1 });
  });
  it("a quote below the last row is no row to Markdown either way: closed above, drawn", () => {
    expect(drawnAsMarkdown(`x\n\n${T}> q\n`, 2)).toMatchObject({ drawn: 1, markdown: 1 });
  });
});

describe("the stretch micromark reads begins at a start proven for the whole note (round 2, HB)", () => {
  // In each, the lines above the table stand in an HTML block, a comment or
  // a processing instruction: read from the item or the heading in it, the
  // stretch held a fence and a table that the note does not hold.
  const FORMS: [string, string, number][] = [
    ...["<div>", "<details>", "<b>", "<x-y>", "<source>", "<search>"].map((tag): [string, string, number] => [tag, `${tag}\n- x\n\n    \`\`\`\n  - y\n${T}`, 5]),
    ["`* x` in a `<div>`", "<div>\n* x\n\n    ```\n  - y\n" + T, 5],
    ["`1. x` in a `<div>`", "<div>\n1. x\n\n    ```\n  - y\n" + T, 5],
    ["an indented `<div>` for the fence", "<div>\n- x\n\n    <div>\n  - y\n" + T, 5],
    ["`<search>` under a paragraph", "foo\n<search>\n- x\n    ```\n x | y\n --|--\n 3 | 4\n", 4],
    ["a comment with a blank line and a heading", "<!--\n\n# h\n-->\n2. y\n  x | y\n  --|--\n  3 | 4\n", 5],
    ["a processing instruction with a blank line and a heading", "<?x\n\n# h\n?>\n2. y\n  x | y\n  --|--\n  3 | 4\n", 5],
  ];
  for (const [name, doc, line] of FORMS) {
    it(`${name}: no table to Markdown, none drawn`, () => {
      expect(drawnAsMarkdown(doc, line)).toMatchObject({ drawn: null, markdown: null });
    });
  }
  it("lezer and micromark read a fence across a blank line otherwise: a table lezer reads free is not drawn", () => {
    // lezer reads the fence on line 7 at the top level and the table below it;
    // micromark reads that fence in a list item and opens one on line 9 that
    // runs to the note's end.
    const doc = "a\n-\n> foo\n   bar\na\n-\n  ```\n2. foo\n```\n\n" + T;
    expect(drawnAsMarkdown(doc, 10)).toMatchObject({ drawn: null, markdown: null });
  });
  it("a container line right below an open paragraph is no fresh start: `> 2) bar` under `foo` holds no item", () => {
    expect(drawnAsMarkdown("foo\n> 2) bar\n> " + T.trimEnd().split("\n").join("\n> ") + "\n\nEnde\n", 2)).toMatchObject({ drawn: 1, markdown: 1 });
  });
});

describe("what the excerpt above the head lost is drawn again (round 2, L1–L3)", () => {
  it("L1: a fence with a blank line or a heading in it, a table right below it: drawn", () => {
    expect(drawnAsMarkdown("```\na\n\nb\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 5)).toMatchObject({ drawn: 1, markdown: 1 });
    expect(drawnAsMarkdown("```\n#\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 3)).toMatchObject({ drawn: 1, markdown: 1 });
    expect(drawnAsMarkdown("```\n- x\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 3)).toMatchObject({ drawn: 1, markdown: 1 });
  });
  it("L2: an HTML block at the note's start, a loose item below it, then a table: as Markdown reads it", () => {
    for (const tag of ["<div>", "<!-- c -->", "<details>"]) {
      const got = drawnAsMarkdown(`${tag}\n-   x\n\n    y\n${T}`, 4);
      expect(got.drawn).toBe(got.markdown);
    }
  });
  it("L3: a table in a list item under five hundred paragraphs of the item: drawn", () => {
    const paras = Array.from({ length: 500 }, (_, i) => `  para ${i}\n`).join("\n");
    const doc = "- x\n\n" + paras + "\n  " + T.trimEnd().split("\n").join("\n  ") + "\n";
    const line = doc.split("\n").findIndex((l) => l === "  | x | y |");
    expect(drawnAsMarkdown(doc, line)).toMatchObject({ drawn: 1, markdown: 1 });
  });
});

describe("forms the mutants of round 2 left without a test (F4)", () => {
  it("S25: an empty item under indented code-like text, the rows indented by a tab: drawn only as Markdown reads it", () => {
    const got = drawnAsMarkdown("     `` x\n-\n\t| x | y |\n\t| - | - |\n", 2);
    expect(got.drawn === null || got.drawn === got.markdown).toBe(true);
  });
  it("X1: a byte order mark in front of the open `---` is read as the note's start", () => {
    // Without the mark seen, the quote below would count as one to Markdown.
    expect(drawnAsMarkdown("﻿---\nfoo\n> " + T.trimEnd().split("\n").join("\n> ") + "\n", 2)).toMatchObject({ drawn: null, markdown: null });
    expect(drawnAsMarkdown("﻿---\n---\n\n> " + T.trimEnd().split("\n").join("\n> ") + "\n", 3)).toMatchObject({ drawn: 1, markdown: 1 });
  });
});

describe("the readings carried over edits equal a reading of the whole note (round 2, F1)", () => {
  type Read = Map<number, string>;
  const whole = (state: EditorState): Read => {
    const out: Read = new Map();
    const walk = (n: MdNode, path: string[]) => {
      if (n.type === "table") { out.set(state.doc.line(n.position!.start.line).from, `${state.doc.line(n.position!.end.line).from}|${path.join(",")}`); return; }
      const kind = n.type === "blockquote" ? "quote" : n.type === "listItem" || n.type === "footnoteDefinition" ? "indent" : null;
      if (kind || n.type === "list" || n.type === "root") for (const c of n.children ?? []) walk(c, kind ? [...path, kind] : path);
    };
    walk(parseMarkdownTree(state.doc.toString()) as unknown as MdNode, []);
    return out;
  };
  const carried = (state: EditorState): Read => new Map([...tablesAsRead(state)].map(([head, t]) => [head, `${t.end}|${t.kinds.join(",")}`]));

  it("`---` typed on line 1 changes how every table below reads: the change reaches the note's end", () => {
    const doc = "x\n\n- a\n" + "  b\n".repeat(200) + "  | x | y |\n  | - | - |\n  | 3 | 4 |\n";
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    expect(carried(state)).toEqual(whole(state));
    state = state.update({ changes: { from: 0, insert: "---\n" } }).state;
    expect(tableReadingsChangedTo(state)).toBe(state.doc.length);
    expect(carried(state)).toEqual(whole(state));
    // Under it, no list item: the rows are read free, below the item's lines.
    expect([...carried(state).values()]).toEqual([expect.stringMatching(/\|$/)]);
  });
  it("an edit that changes nothing below it reaches no further than the next start found again", () => {
    const doc = "foo\n\n" + T + "\nbar\n\n" + T;
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    carried(state);
    state = state.update({ changes: { from: 1, insert: "o" } }).state;
    const to = tableReadingsChangedTo(state);
    expect(to).not.toBeNull();
    expect(to!).toBeLessThan(state.doc.length);
    expect(carried(state)).toEqual(whole(state));
  });
  it("typing in a body row of a long table carries the readings over, as the whole note reads them", () => {
    const rows = Array.from({ length: 300 }, (_, i) => (i % 7 === 3 ? `${i} | x` : `| ${i} | x |`)).join("\n");
    const doc = "foo\n\n| a | b |\n| - | - |\n" + rows + "\nbar\n\n- y\n\n  " + T.trimEnd().split("\n").join("\n  ") + "\n\n> " + T.trimEnd().split("\n").join("\n> ") + "\n";
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    expect(carried(state)).toEqual(whole(state));
    // Behind the first `|`: anything, also what begins a block at a line's start; in front of it, and in a row without one, a line can begin otherwise.
    const TYPED = ["z", "|", "\\", "> ", "- ", "```", "<div>", "<!--", "---", "", " ", "\n", "\n\n"];
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
    let wrong = 0;
    for (let k = 0; k < 400; k++) {
      const line = state.doc.line(3 + next(state.doc.lines - 2));
      const at = line.from + next(line.length + 1);
      const to = next(3) ? at : Math.min(state.doc.length, at + next(4));
      state = state.update({ changes: { from: at, to, insert: TYPED[next(TYPED.length)] } }).state;
      const reach = tableReadingsChangedTo(state);
      expect(reach === null || reach <= state.doc.length).toBe(true);
      if (JSON.stringify([...carried(state)].sort()) !== JSON.stringify([...whole(state)].sort())) wrong++;
    }
    expect(wrong).toBe(0);
  });
  it("an edit from a row across its line break is read again, also where it keeps the number of lines", () => {
    const doc = "foo\n\n| a | b |\n| - | - |\n| 1 | x |\n| 2 | x |\n| 3 | x |\n\nbar\n";
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    expect(carried(state)).toEqual(whole(state));
    const from = doc.indexOf("| 1") + 3, to = doc.indexOf("| 2") + 3;
    state = state.update({ changes: { from, to, insert: " |\n> q" } }).state;
    tableReadingsChangedTo(state);
    expect(state.doc.lines).toBe(EditorState.create({ doc }).doc.lines);
    expect(carried(state)).toEqual(whole(state));
  });
  it("a row typed past the table's budget is read again: Markdown reads the table as text then", () => {
    const head = "| " + Array.from({ length: 10 }, (_, i) => "h" + i).join(" | ") + " |\n|" + " - |".repeat(10) + "\n";
    const doc = "x\n\n" + head + Array.from({ length: 1500 }, () => "| " + Array(10).fill("a").join(" | ") + " |").join("\n") + "\n";
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    expect(carried(state).size).toBe(1);
    const at = state.doc.line(10).from + 3;
    state = state.update({ changes: { from: at, insert: "|".repeat(1000) } }).state;
    tableReadingsChangedTo(state);
    expect(whole(state).size).toBe(0);
    expect(carried(state)).toEqual(whole(state));
    state = state.update({ changes: { from: at, to: at + 1000 } }).state;
    tableReadingsChangedTo(state);
    expect(carried(state).size).toBe(1);
    expect(carried(state)).toEqual(whole(state));
  });
  it("after random edits, also unread ones in a row", () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
    const PIECES = ["", "foo", "```", "<div>", "<!--", "-->", "---", "- x", "1. x", "2) y", "> q", "[^1]: n", "    code", "<search>", T.trimEnd(), "> | a | b |\n> | - | - |", "  | a | b |\n  | - | - |"];
    const EDITS = ["\n", "---\n", "```", "> ", "- ", "\n\n", "<div>", "<!--", "-->", "2) ", T, "x", "  ", "﻿"];
    let wrong = 0;
    for (let n = 0; n < 60; n++) {
      const doc = Array.from({ length: 3 + next(8) }, () => PIECES[next(PIECES.length)]).join(next(2) ? "\n" : "\n\n") + "\n";
      let state = EditorState.create({ doc, extensions: [tableReadingsField] });
      for (let k = 0; k < 12; k++) {
        const a = next(state.doc.length + 1), b = Math.min(state.doc.length, a + (next(2) ? 0 : next(10)));
        state = state.update({ changes: { from: a, to: b, insert: next(4) ? EDITS[next(EDITS.length)] : "" } }).state;
        if (next(3) === 0) continue;
        tableReadingsChangedTo(state);
        const got = carried(state), want = whole(state);
        if (JSON.stringify([...got].sort()) !== JSON.stringify([...want].sort())) wrong++;
      }
    }
    expect(wrong).toBe(0);
  });
});
