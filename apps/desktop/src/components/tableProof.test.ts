// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { parseMarkdownBlocks, parseMarkdownTree } from "@plainva/core";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { tableReadingsChangedTo, tableReadingsField, tablesAsRead } from "../../../../packages/ui/src/components/tableProof";
import { forceFullParse } from "../test-parse";
import { tableGates } from "../test-table-gates";

/**
 * A table is drawn only where micromark reads the same start and the same
 * end as the editor, read from a start proven for the whole note
 * (`tableProofAt`; review of tabellenende-wie-markdown-nachzug, round 2:
 * HA, HB, L1–L3, F1, F4).
 */
type MdNode = { type: string; children?: MdNode[]; position?: { start: { line: number; offset: number }; end: { line: number } } };
const lang = markdown({ base: markdownLanguage, extensions: [frontmatterBlock, anchorAwareHtmlBlock, boundedInlineSyntax, wikiLinkInlineSyntax] });
const tablesOf = (n: MdNode, out: MdNode[] = []): MdNode[] => { if (n.type === "table") out.push(n); for (const c of n.children ?? []) tablesOf(c, out); return out; };

/**
 * The rows and last line (1-based) the proof reads of the table with its head
 * on line `line` (0-based), and Markdown's; null: none. What the editor draws
 * is held to main's decision and the proof together (`tableGates`; round 3,
 * the cut): where main draws no table, the proof is asked alone here.
 */
function readAt(doc: string, line: number) {
  const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
  const from = state.doc.line(line + 1).from;
  const range = tableStartingAt(state, from);
  const gates = range && range.from === from ? tableGates(state, range.from, range.to) : null;
  const model = gates?.proven ?? null;
  const md = tablesOf(parseMarkdownTree(doc) as unknown as MdNode).find((t) => t.position!.start.line === line + 1);
  return {
    proven: model ? model.rows.length : null,
    main: gates?.main ? gates.main.rows.length : null,
    drawn: gates?.drawn ? gates.drawn.rows.length : null,
    markdown: md ? (md.children?.length ?? 1) - 1 : null,
    provenEnd: model && range ? state.doc.lineAt(range.to).number : null,
    markdownEnd: md ? md.position!.end.line : null,
  };
}

/** Proven only as Markdown reads it: the same rows, up to the same line. */
function provenAsMarkdown(doc: string, line: number) {
  const got = readAt(doc, line);
  if (got.proven !== null) {
    expect(got.proven, JSON.stringify(doc)).toBe(got.markdown);
    expect(got.provenEnd, JSON.stringify(doc)).toBe(got.markdownEnd);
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
      it(`under ${name}, ${above ? JSON.stringify(above) : "nothing"} above, \`- z\` below: not proven`, () => {
        const doc = `${first}\n${above}${T}- z\n`;
        const line = above ? 2 : 1;
        expect(provenAsMarkdown(doc, line)).toMatchObject({ proven: null, markdown: 2 });
      });
    }
  }
  it("closed, the note's properties: the table ends at `- z` for both, proven", () => {
    expect(provenAsMarkdown(`---\nk: v\n---\n${T}- z\n`, 3)).toMatchObject({ proven: 1, markdown: 1 });
  });
  it("without the line below it, proven under the open `---`", () => {
    expect(provenAsMarkdown(`---\n- x\n${T}`, 2)).toMatchObject({ proven: 1, markdown: 1 });
  });
  it("a quote below the last row is no row to Markdown either way: closed above, proven", () => {
    expect(provenAsMarkdown(`x\n\n${T}> q\n`, 2)).toMatchObject({ proven: 1, markdown: 1 });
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
    it(`${name}: no table to Markdown, none proven`, () => {
      expect(provenAsMarkdown(doc, line)).toMatchObject({ proven: null, markdown: null });
    });
  }
  it("lezer and micromark read a fence across a blank line otherwise: a table lezer reads free is not proven", () => {
    // lezer reads the fence on line 7 at the top level and the table below it;
    // micromark reads that fence in a list item and opens one on line 9 that
    // runs to the note's end.
    const doc = "a\n-\n> foo\n   bar\na\n-\n  ```\n2. foo\n```\n\n" + T;
    expect(provenAsMarkdown(doc, 10)).toMatchObject({ proven: null, markdown: null });
  });
  it("a container line right below an open paragraph is no fresh start: `> 2) bar` under `foo` holds no item", () => {
    expect(provenAsMarkdown("foo\n> 2) bar\n> " + T.trimEnd().split("\n").join("\n> ") + "\n\nEnde\n", 2)).toMatchObject({ proven: 1, markdown: 1 });
  });
});

describe("what the excerpt above the head lost is drawn again (round 2, L1–L3)", () => {
  it("L1: a fence with a blank line or a heading in it, a table right below it: proven", () => {
    expect(provenAsMarkdown("```\na\n\nb\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 5)).toMatchObject({ proven: 1, markdown: 1 });
    expect(provenAsMarkdown("```\n#\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 3)).toMatchObject({ proven: 1, markdown: 1 });
    expect(provenAsMarkdown("```\n- x\n```\n| a | b |\n| - | - |\n| 1 | 2 |\n", 3)).toMatchObject({ proven: 1, markdown: 1 });
  });
  it("L2: an HTML block at the note's start, a loose item below it, then a table: as Markdown reads it", () => {
    for (const tag of ["<div>", "<!-- c -->", "<details>"]) {
      const got = provenAsMarkdown(`${tag}\n-   x\n\n    y\n${T}`, 4);
      expect(got.proven).toBe(got.markdown);
    }
  });
  it("L3: a table in a list item under five hundred paragraphs of the item: proven", () => {
    const paras = Array.from({ length: 500 }, (_, i) => `  para ${i}\n`).join("\n");
    const doc = "- x\n\n" + paras + "\n  " + T.trimEnd().split("\n").join("\n  ") + "\n";
    const line = doc.split("\n").findIndex((l) => l === "  | x | y |");
    expect(provenAsMarkdown(doc, line)).toMatchObject({ proven: 1, markdown: 1 });
  });
});

describe("forms the mutants of round 2 left without a test (F4)", () => {
  it("S25: an empty item under indented code-like text, the rows indented by a tab: proven only as Markdown reads it", () => {
    const got = provenAsMarkdown("     `` x\n-\n\t| x | y |\n\t| - | - |\n", 2);
    expect(got.proven === null || got.proven === got.markdown).toBe(true);
  });
  it("X1: a byte order mark in front of the open `---` is read as the note's start", () => {
    // Without the mark seen, the quote below would count as one to Markdown.
    expect(provenAsMarkdown("﻿---\nfoo\n> " + T.trimEnd().split("\n").join("\n> ") + "\n", 2)).toMatchObject({ proven: null, markdown: null });
    expect(provenAsMarkdown("﻿---\n---\n\n> " + T.trimEnd().split("\n").join("\n> ") + "\n", 3)).toMatchObject({ proven: 1, markdown: 1 });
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

describe("the cut of round 3: drawn only where main draws and the proof holds", () => {
  // H1: a start the proof took for granted (a blank line above it) reads
  // otherwise than the whole note: `2. a` / `3. next` is an item to the
  // whole note (an item stood above), a paragraph the table interrupts to the
  // stretch. main draws no table there; nothing is drawn, nothing written.
  // H2: tables main draws none of, where main's cell model writes falsely
  // (a byte order mark at a body row's start, a row that starts with `\|`):
  // not drawn, nothing written (the model itself: tabellenzelle-bom-und-escape).
  const FORMS: [string, string, number][] = [
    ["H1, the shrunk form", "x|\n-|\n2.\n\n    >\n2. a\nx|\n-|\n", 6],
    ["H1, the readable form", "| a | b |\n| - | - |\n2.\n\n    code\n3. next\n| x | y |\n| - | - |\n", 6],
    ["H2, a byte order mark at a body row's start", ">     e\nx|y\n-|-\n﻿-\n", 1],
    ["H2, a body row that starts with `\\|`", ">```\n>x\nx||\n-|-\n\\|\n", 2],
  ];
  for (const [name, doc, line] of FORMS) {
    it(`${name}: main draws none, none is drawn, nothing written`, () => {
      const got = readAt(doc, line);
      expect(got.main).toBeNull();
      expect(got.drawn).toBeNull();
    });
  }
  it("for generated notes, nothing is drawn where main's decision says no", () => {
    const PIECES = ["", "foo", "```", "<div>", "<!--", "-->", "---", "- x", "1. x", "2. y", "2) y", "> q", "[^1]: n", "    code", "\tcode", "<search>", "-", "===", T.trimEnd(), "> | a | b |\n> | - | - |", "  | a | b |\n  | - | - |", "a | b\n--|--"];
    let seed = 31;
    const next = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
    let tables = 0, mainNo = 0, proofNo = 0;
    for (let n = 0; n < 400; n++) {
      const doc = Array.from({ length: 2 + next(8) }, () => PIECES[next(PIECES.length)]).join(next(2) ? "\n" : "\n\n") + "\n";
      const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
      for (let l = 1; l <= state.doc.lines; l++) {
        const from = state.doc.line(l).from;
        const range = tableStartingAt(state, from);
        if (!range || range.from !== from) continue;
        tables++;
        // tableGates holds drawn to main and the proof together, and that nothing is written where not drawn.
        const gates = tableGates(state, range.from, range.to);
        if (!gates.main) mainNo++;
        else if (!gates.proven) proofNo++;
      }
    }
    // Both gates say no somewhere among them, so each is asked.
    expect(tables).toBeGreaterThan(200);
    expect(mainNo).toBeGreaterThan(0);
    expect(proofNo).toBeGreaterThan(0);
  });
});

describe("the readings asked table by table, as the editor asks, read as the whole note (round 3, the mutants Y23, Y24, Y30)", () => {
  type R = { tableAt(head: number, lastLine: number): { end: number; kinds: readonly string[] } | undefined; starts: number[]; leftOpen(): boolean };
  const wholeOf = (state: EditorState): Map<number, string> => {
    const out = new Map<number, string>();
    const walk = (n: MdNode, path: string[]) => {
      if (n.type === "table") { out.set(state.doc.line(n.position!.start.line).from, `${state.doc.line(n.position!.end.line).from}|${path.join(",")}`); return; }
      const kind = n.type === "blockquote" ? "quote" : n.type === "listItem" || n.type === "footnoteDefinition" ? "indent" : null;
      if (kind || n.type === "list" || n.type === "root") for (const c of n.children ?? []) walk(c, kind ? [...path, kind] : path);
    };
    walk(parseMarkdownTree(state.doc.toString()) as unknown as MdNode, []);
    return out;
  };
  // The blocks from line `min` on, as a signature: path, first and last line.
  const blocksFrom = (tree: MdNode, shift: number, min: number): string[] => {
    const out: string[] = [];
    const walk = (n: MdNode, path: string) => {
      for (const c of n.children ?? []) {
        const s = ((c.position as { start: { line: number } } | undefined)?.start.line ?? 0) + shift;
        const e = ((c.position as { end: { line: number } } | undefined)?.end.line ?? 0) + shift;
        const p = c.type === "list" ? path : path + "/" + c.type;
        if (c.type !== "list" && s >= min) out.push(`${p}@${s}-${e}`);
        walk(c, p);
      }
    };
    walk(tree, "");
    return out;
  };
  /** Every line asked as a head, reading `ahead` lines past it, in a fresh state: each answer and each start found against the whole note. */
  function asked(doc: string, ahead: number): string[] {
    const state = EditorState.create({ doc, extensions: [tableReadingsField] });
    const readings = state.field(tableReadingsField) as unknown as R;
    const whole = wholeOf(state);
    const wrong: string[] = [];
    for (let l = 1; l <= state.doc.lines; l++) {
      const head = state.doc.line(l).from;
      const got = readings.tableAt(head, Math.min(state.doc.lines, l + ahead));
      const gs = got ? `${got.end}|${got.kinds.join(",")}` : undefined;
      if (gs !== undefined && gs !== whole.get(head)) wrong.push(`line ${l}: answered ${gs}, the whole note ${whole.get(head)}`);
    }
    const tree = parseMarkdownBlocks(doc) as unknown as MdNode;
    for (const s of readings.starts) {
      if (s === 0) continue;
      const line = state.doc.lineAt(s).number;
      const prefix = readings.leftOpen() ? state.doc.line(1).text + "\n" : "\n";
      const part = parseMarkdownBlocks(prefix + doc.slice(s)) as unknown as MdNode;
      const a = blocksFrom(tree, 0, line).join(" "), b = blocksFrom(part, line - 2, line).join(" ");
      if (a !== b) wrong.push(`start on line ${line}: reads ${b}, the whole note ${a}`);
    }
    return wrong;
  }
  const FORMS: [string, string][] = [
    // Y23: the first stretch reaches past the closing line of the properties block (rule 6).
    ["a closed properties block, a list item right below it", "---\nk: v\n---1. foo\n1. ---\n  > foo\n---\n| x | y |\n| - | - |\n| 3 | 4 |\n-->\n"],
    ["a closed properties block, a quote right below it", "---\nk: v\n---> > | x |\n| :-: |\n+ x\n > | x | y |\n > | - | - |\n > | 3 | 4 |\n---\n"],
    ["a closed properties block with a byte order mark, a fence below it", "﻿---\nk: v\n---   ```js\n   \n   # in\n   ```\n- - \n\n\n| x | y |\n| - | - |\n| 3 | 4 |\n---\n"],
    ["a closed properties block, an HTML line below it", "--- \nk: v   </div>\n  > x | y\n  > --|--\n  > 3 | 4\n  > 5 | 6\n \n| x | y |\n| - | - |\nfoo\n===\n1. | x |\n1. | :-: |\n---"],
    // Y24: a start on a stretch's last line is proven only where the stretch reaches the note's end (rule 1).
    ["a definition's title over two lines above an item", "   > q\n  > | x |\n  > | :-: |\n  - ```\n  - \n\n   [^1]: note\n\n   x | y\n   --|--\n\n[a]: /u\n\"t\nmore\"\n\n  + x\n| x | y |\n| - | - |\n| 3 | 4 |\n\n\n>-->\n"],
    ["a definition's title over two lines in a quote", "- \n| x |\n| :-: |\n\t| a | b | c |\n|---|:--|--:|\n>| x |\n>| :-: |\n\n[a]: /u\n\"t\nmore\"\n>[a]: /u\n \n> > ___\n\n\na | b\n\n    | x | y |\n    | - | - |\n    | 3 | 4 |\n[^2]: n"],
    // Y30: a footnote definition is a container; its indented lines are no start.
    ["a footnote definition with an indented table in it", "   ?>\n\n  [^x]: a\n  \n      | a | b |\n      | - | - |\n| x | y |\n| - | - |\n| 3 | 4 |\n\n"],
    ["a footnote definition among fences and lists", "<table>\n \n* | x | y |\n| - | - |\n| 3 | 4 |\n \n   ```js\n   \n   # in\n   ```\n| x |\n| :-: |\n>    - x\n   > q\n>\n\n>~~~\n>```\n>~~~\n \n[^x]: a\n\n    | a | b |\n    | - | - |\n   x | y\n   --|--\n   3 | 4\n\n\n2. | x | y |\n2. | - | - |\n2. | 3 | 4 |\nlazy"],
    // tabellenende-kosten-listen: the items of a tight list at the top level are starts.
    ["a tight list with a table in an item and one right below", "- a\n- b\n  | x | y |\n  | - | - |\n  | 3 | 4 |\n- c\n| x | y |\n| - | - |\n| 3 | 4 |\n"],
    ["the marker changes in the middle: a new list", "- a\n- b\n* c\n* d\n  | x | y |\n  | - | - |\n1. e\n2) f\n| x | y |\n| - | - |\n"],
    ["ordered items with other numbers, one that cannot interrupt", "5. a\n6. b\n2) c\n3) d\n   | x | y |\n   | - | - |\n\n7. e\n| x | y |\n| - | - |\n"],
    ["a lazy line right above an item", "- a\nlazy\n- b\nlazy | x\n--|--\n- c\n  | x | y |\n  | - | - |\n"],
    ["a fence opened in an item, closed by the next", "- ```\n- b\n  | x | y |\n  | - | - |\n- ```\n  x\n  ```\n| x | y |\n| - | - |\n"],
    ["an HTML block and a comment opened in items", "- <div>\n- b\n- <!--\n  x\n- -->\n  | x | y |\n  | - | - |\n| x | y |\n| - | - |\n"],
    ["nested lists, a list in a quote, a list in a footnote", "- a\n  - b\n  - c\n    | x | y |\n    | - | - |\n- d\n> - e\n> - f\n> | x | y |\n> | - | - |\n[^1]: - g\n    - h\n    | x | y |\n    | - | - |\n- i\n"],
    // tabellenende-start-nach-code: no start below a list, a footnote definition or indented code, nor right below a definition.
    ["indented code below an empty item and a blank line, items below it", "1.\n\n    code\n2) y\n   | a | b |\n   | - | - |\n| 5 | 6 |\n2) y\n   | a | b |\n   | - | - |\n| 5 | 6 |\n"],
    ["an item numbered 15 below indented code and a blank line", "para\n\n    code\n\n15. x\n   | a | b |\n   | - | - |\n| 5 | 6 |\n"],
    ["indented code below a footnote definition and a blank line", "[^1]: n\n\n    code\n15.\n    x\n| a | b |\n| - | - |\n"],
    ["an HTML line right below a definition", "[a]: /u\n<x-y>\nz\n\n| a | b |\n| - | - |\n"],
    ["empty items and an item under a properties block", "---\nk: v\n---\n-\n- \n-\n  | x | y |\n  | - | - |\n- a\n| x | y |\n| - | - |\n"],
  ];
  for (const [name, doc] of FORMS) {
    it(`${name}: every answer and every start as the whole note reads it`, () => {
      for (let ahead = 0; ahead < 4; ahead++) expect(asked(doc, ahead), `reading ${ahead} lines ahead`).toEqual([]);
    });
  }
});

describe("the reach of unanswered edits is kept for the next answer (round 3, the mutants Y3, Y5)", () => {
  // As the editor asks: some edits are answered (`tableReadingsChangedTo`),
  // others follow before anybody asks. What an unanswered edit changed below
  // stays within the reach the next answer gives.
  const doc = "foo\n\n" + T + "\nbar\n\n" + T + "\nbaz\n\n" + T;
  const lastHead = (state: EditorState) => state.doc.toString().lastIndexOf("| x | y |");
  it("before anything is read, an unanswered edit that changes a table far below, then an answered one at the top (Y5)", () => {
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    // The last table's delimiter row goes: no table there any more. Unanswered.
    const delim = state.doc.toString().lastIndexOf("| - | - |\n");
    state = state.update({ changes: { from: delim, to: delim + 10 } }).state;
    state = state.update({ changes: { from: 1, insert: "o" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeGreaterThanOrEqual(state.doc.toString().lastIndexOf("| x | y |"));
  });
  it("an unanswered edit whose readings below are not found again yet, then another edit (Y3)", () => {
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    tablesAsRead(state);
    // A fence opened at the top: every table below is code now. Unanswered, so
    // the old readings below wait as an island to be found again.
    state = state.update({ changes: { from: 0, insert: "```\n" } }).state;
    state = state.update({ changes: { from: state.doc.length, insert: "x" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeGreaterThanOrEqual(lastHead(state));
  });
  it("the same with the second edit in the middle of the note (Y3)", () => {
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    tablesAsRead(state);
    state = state.update({ changes: { from: 0, insert: "```\n" } }).state;
    const mid = state.doc.toString().indexOf("bar");
    state = state.update({ changes: { from: mid, insert: "x" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeGreaterThanOrEqual(lastHead(state));
  });
  it("an edit in the last stretch, no start below it: the reach is the note's end (Y11)", () => {
    // A table in a quote is no start: nothing below the edit is found again.
    const d = "foo\n\nbar\n> q\n> | x | y |\n> | - | - |\n> | 1 | 2 |\n";
    let state = EditorState.create({ doc: d, extensions: [tableReadingsField] });
    tablesAsRead(state);
    // `bar` opens a fence: the table below it, in the same stretch, is code now.
    const at = state.doc.toString().indexOf("bar");
    state = state.update({ changes: { from: at, to: at + 3, insert: "```" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeGreaterThanOrEqual(lastHead(state));
  });
  it("an edit whose readings below are found again further down: the reach covers what lies between (Y38)", () => {
    const d = "foo\n\nbar\n" + T + "\n\nbaz\n\n" + T;
    let state = EditorState.create({ doc: d, extensions: [tableReadingsField] });
    tablesAsRead(state);
    // `bar` opens an HTML block up to the blank line: the table under it is HTML now; the start below is found again.
    const at = state.doc.toString().indexOf("bar");
    state = state.update({ changes: { from: at, to: at + 3, insert: "<div>" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeGreaterThanOrEqual(state.doc.toString().indexOf("| x | y |"));
    expect(reach!).toBeLessThan(state.doc.length);
  });
});

describe("the items of a tight list at the top level are starts (tabellenende-kosten-listen, K1)", () => {
  type R = { starts: number[] };
  const items = (n: number) => Array.from({ length: n }, (_, i) => `- item ${i}`).join("\n");
  const starts = (state: EditorState) => { tablesAsRead(state); return (state.field(tableReadingsField) as unknown as R).starts; };
  it("each item after the first begins a stretch; an item of a nested list, or of a list in a quote or a footnote, does not", () => {
    const doc = "- a\n- b\n  - nested\n- c\n\n> - q1\n> - q2\n\n[^1]: - f1\n    - f2\n\n" + T;
    const state = EditorState.create({ doc, extensions: [tableReadingsField] });
    const lines = starts(state).map((s) => state.doc.lineAt(s).number);
    expect(lines).toEqual(expect.arrayContaining([2, 4]));
    for (const l of [3, 7, 10]) expect(lines).not.toContain(l);
  });
  it("typing in the middle of a tight list of 200 items above a table reaches no further than the items around it", () => {
    const doc = "foo\n\n" + items(200) + "\n\n" + T;
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    tablesAsRead(state);
    const at = state.doc.toString().indexOf("item 100") + 8;
    state = state.update({ changes: { from: at, insert: "x" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach).not.toBeNull();
    expect(reach!).toBeLessThan(state.doc.toString().indexOf("- item 103"));
    expect(new Map([...tablesAsRead(state)].map(([h, t]) => [h, t.end]))).toEqual(new Map([[state.doc.toString().lastIndexOf("| x | y |"), state.doc.toString().lastIndexOf("| 3 | 4 |")]]));
  });
  it("a fence opened in an item is closed by the item: the table below reads as before, and the reach stays near", () => {
    const doc = "foo\n\n" + items(50) + "\n" + T;
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    const before = [...tablesAsRead(state)].map(([h, t]) => `${h}|${t.end}|${t.kinds.join(",")}`);
    const at = state.doc.toString().indexOf("- item 20") + 2;
    state = state.update({ changes: { from: at, insert: "```" } }).state;
    const reach = tableReadingsChangedTo(state);
    expect(reach!).toBeLessThan(state.doc.toString().indexOf("- item 23"));
    expect([...tablesAsRead(state)].map(([h, t]) => `${h - 3}|${t.end - 3}|${t.kinds.join(",")}`)).toEqual(before);
  });
  it("the marker of an item deleted: the line is lazy to the item above, and the readings follow as the whole note reads them", () => {
    const doc = "foo\n\n" + items(30) + "\n| x | y |\n| - | - |\n";
    let state = EditorState.create({ doc, extensions: [tableReadingsField] });
    tablesAsRead(state);
    // The last item's marker goes: `item 29` continues item 28, and the table below is lazy to it still.
    const at = state.doc.toString().indexOf("- item 29");
    state = state.update({ changes: { from: at, to: at + 2 } }).state;
    tableReadingsChangedTo(state);
    const md = tablesOf(parseMarkdownTree(state.doc.toString()) as unknown as MdNode).length;
    expect(tablesAsRead(state).size).toBe(md);
  });
});

describe("a table below a start that is none (tabellenende-start-nach-code)", () => {
  // Below an empty item, a blank line and indented code, the code's first
  // line is lazy to micromark and the code closes there: the note reads the
  // second `2)` as a line of a paragraph, the table below it at the top level
  // with `| 5 | 6 |` as its row. Read from the code, it is an item with a
  // table of no row — what the editor reads too. Main drew it a row short and
  // wrote its columns and its deletion wrong.
  const FORMS: [string, string, number][] = [
    ["as written", "1.\n\n    code\n2) y\n   | a | b |\n   | - | - |\n| 5 | 6 |\n2) y\n   | a | b |\n   | - | - |\n| 5 | 6 |\n", 8],
    ["as the search left it", "1.\n\n    c\n2)\n   ||b\n   -|-\n|\n2)\n   ||b\n   -|-\n|", 8],
  ];
  it("the form of L-7 (review of tabellenende-kosten-listen): the tables in the items below the code drawn as Markdown reads them", () => {
    // Below the empty item `14.` and a blank line, `    more 12` is indented code at the top level; read from it, `15.`
    // begins no item. 07e8253f1 read from there and drew neither table; read from an item or the list, both are drawn.
    const doc = "13. a\n14. \n\n    more 12\n15.\n    more 13\n16. item 14\n    | x | y |\n    | - | - |\n    | 3 | 4 |\n17. b\n    | x | y |\n    | - | - |\n    | 3 | 4 |\n";
    for (const line of [7, 11]) {
      const got = provenAsMarkdown(doc, line);
      expect(got.markdown, JSON.stringify(got)).toBe(1);
      expect(got.drawn, JSON.stringify(got)).toBe(1);
    }
  });
  for (const [name, doc, line] of FORMS) {
    it(`${name}: drawn only as Markdown reads it`, () => {
      const got = readAt(doc, line);
      expect(got.drawn === null || (got.drawn === got.markdown && got.provenEnd === got.markdownEnd), JSON.stringify(got)).toBe(true);
    });
  }
});

describe("every start the proof takes reads as the whole note (the start oracle of tabellenende-start-nach-code, seeded)", () => {
  // Notes built line by line from every construct micromark decides across
  // lines; every line asked as a head, as the editor asks; each start then
  // read on its own against the reading of the whole note: kind, lines and
  // containers of every block from there on.
  type BN = { type: string; children?: BN[]; position?: { start: { line: number }; end: { line: number } } };
  type R = { tableAt(head: number, lastLine: number): unknown; starts: number[]; leftOpen(): boolean };
  const blocksFrom = (tree: BN, shift: number, min: number): string => {
    const out: string[] = [];
    const walk = (n: BN, path: string) => {
      for (const c of n.children ?? []) {
        const a = (c.position?.start.line ?? 0) + shift, b = (c.position?.end.line ?? 0) + shift;
        const p = c.type === "list" ? path : path + "/" + c.type;
        if (c.type !== "list" && a >= min) out.push(`${p}@${a}-${b}`);
        walk(c, p);
      }
    };
    walk(tree, "");
    return out.join(" ");
  };
  const MARK = ["-", "*", "+", "1.", "1)", "2.", "15.", "0)", "100.", "123456789.", "7)"];
  const LINES: string[][] = [
    ["", ""], ["    code", "code"], ["```", "~~~", "```js", "````"],
    ["<div>", "<x-y>", "<!--", "-->", "<pre>", "</pre>", "</div>", "<?x", "?>", "<![CDATA[", "]]>", "<!X"],
    ["===", "---", "- - -", "***", "___"], ["[a]: /u", "[a]:", "\"title\"", "[b]: <u> 't'"], ["[^1]: n", "[^x]:", "[^1]: | a | b |"],
    [">", "> q", "> | a | b |", "> - x", ">> y", "> 1.", ">     code", "> ```"], ["| a | b |", "a | b", "| x |"],
    ["| - | - |", "--|--", "| :-: |", "|---|"], ["| 1 | 2 |", "3 | 4", "|"], ["$$", "# h", "## h"], ["text", "lazy", "more words", "x"],
  ];
  function notes(seed: number, count: number): string[] {
    let x = seed >>> 0;
    const r = () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 4294967296; };
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
    const line = (): string => {
      const pre = r() < 0.08 ? pick(["", " ", "  ", "   "]) + "\t" : " ".repeat(pick([0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 8]));
      if (r() < 0.2) return pre + pick(MARK) + (r() < 0.25 ? pick(["", " "]) : pick([" ", " ", "  ", "   ", "    ", "     ", "\t", ""]) + pick(["a", "| x | y |", "```", "<div>", "> q", "- b", "    code", "# h"]));
      const group = pick(LINES);
      return group[0] === "" ? "" : pre + pick(group);
    };
    return Array.from({ length: count }, () => Array.from({ length: 8 + Math.floor(r() * 40) }, line).join("\n") + (r() < 0.5 ? "\n" : ""));
  }
  function otherwise(doc: string): string[] {
    const state = EditorState.create({ doc, extensions: [tableReadingsField] });
    const readings = state.field(tableReadingsField) as unknown as R;
    for (let l = 1; l <= state.doc.lines; l++) readings.tableAt(state.doc.line(l).from, Math.min(state.doc.lines, l + (l % 3)));
    const whole = parseMarkdownBlocks(doc) as unknown as BN;
    const wrong: string[] = [];
    for (const s of readings.starts) {
      if (s === 0) continue;
      const l = state.doc.lineAt(s).number;
      const prefix = readings.leftOpen() ? state.doc.line(1).text + "\n" : "\n";
      if (blocksFrom(whole, 0, l) !== blocksFrom(parseMarkdownBlocks(prefix + doc.slice(s)) as unknown as BN, l - 2, l)) wrong.push(`line ${l} of ${JSON.stringify(doc)}`);
    }
    return wrong;
  }
  // tabellenende-start-tab-code (review of tabellenende-start-nach-code, K1): a tab indents to the next stop of
  // four columns, so one to three spaces and a tab begin indented code as four spaces do; the block below it
  // begins as an interruption (`2)` begins no list there) and is no start.
  for (const spaces of [1, 2, 3]) {
    it(`${spaces} space(s) and a tab begin indented code: no start below it`, () => {
      const doc = `para\n\n${" ".repeat(spaces)}\tcode\n\n15. y\n   | a | b |\n   | - | - |\n| 5 | 6 |\n`;
      expect((parseMarkdownBlocks(doc) as unknown as BN).children?.[1]?.type).toBe("code");
      expect(otherwise(doc)).toEqual([]);
    });
  }
  it("three spaces without a tab indent no code: below a fence indented so, the block is a start", () => {
    // The rule asks only of code blocks; its pattern tells indented code from a fence, which takes up to three spaces.
    const doc = "para\n\n   ```\n   c\n   ```\n\n15. y\n| a | b |\n| - | - |\n| 5 | 6 |\n";
    expect((parseMarkdownBlocks(doc) as unknown as BN).children?.[1]?.type).toBe("code");
    const state = EditorState.create({ doc, extensions: [tableReadingsField] });
    const readings = state.field(tableReadingsField) as unknown as R;
    readings.tableAt(state.doc.line(8).from, state.doc.lines);
    expect(readings.starts.map((s) => state.doc.lineAt(s).number)).toContain(7);
    expect(otherwise(doc)).toEqual([]);
  });
  // T1 (same review): the first item of a list is a start only as the list's block is one — where the list
  // interrupts a paragraph, `10)` in the item begins no list of its own in the note, read from the item it does.
  it("the first item of a list is taken only as the list is (a list interrupting a paragraph)", () => {
    for (const doc of ["foo a\n- 10) a\n     | a | b |\n     | - | - |\n     | 1 | 2 |\n", "foo a\n- 10) a\n- b\n  | a | b |\n  | - | - |\n"]) {
      expect(otherwise(doc), doc).toEqual([]);
    }
  });
  for (const seed of [1, 2, 3, 4]) {
    it(`seed ${seed}: 300 notes, no start reads otherwise`, () => {
      const wrong = notes(seed, 300).flatMap(otherwise);
      expect(wrong.slice(0, 3)).toEqual([]);
    });
  }
});
