// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { forceFullParse } from "../test-parse";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { markdownDecorationPlugin, tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";

/**
 * The decorations skip a table drawn as a widget over the range the widget
 * has (`tableAt`), not over lezer's node: lines lezer counts to the node and
 * Markdown does not are text below the widget and are decorated as text;
 * nothing inside the widget's range is (it would overlap the block widget).
 * Review of 18.12., tabelle-im-container, round 2, N7 (mutants N19, N20).
 */
beforeAll(() => {
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

const lang = markdown({ base: markdownLanguage, extensions: [frontmatterBlock, anchorAwareHtmlBlock] });

function decorated(doc: string) {
  const plugin = markdownDecorationPlugin(true);
  // The state's own tree is what the plugin draws from (`forceFullParse`).
  const state = forceFullParse(EditorState.create({ doc, selection: { anchor: 0 }, extensions: [lang, plugin] }));
  const view = new EditorView({ state, parent: document.body });
  const ranges: [number, number][] = [];
  const set = view.plugin(plugin)!.decorations;
  set.between(0, view.state.doc.length, (from, to) => { ranges.push([from, to]); });
  let node: { from: number; to: number } | null = null;
  syntaxTree(view.state).iterate({ enter: (n) => { if (!node && n.name === "Table") { node = { from: n.from, to: n.to }; return false; } return undefined; } });
  const widget = tableStartingAt(view.state, doc.indexOf("| a"));
  view.destroy();
  return { ranges, node: node as { from: number; to: number } | null, widget };
}

describe("the decorations skip a table drawn as a widget over the widget's range", () => {
  const DOCS: [string, string][] = [
    ["a lazy line below a table in a quote", "Intro\n\n> | a | b |\n> | - | - |\n> | **1** | 2 |\n| **y** | z |\n\nEnde\n"],
    ["a row indented four below a free table", "Intro\n\n| a | b |\n| - | - |\n| **1** | 2 |\n    | **y** | z |\n\nEnde\n"],
  ];
  for (const [name, doc] of DOCS) {
    it(name, () => {
      const { ranges, node, widget } = decorated(doc);
      expect(widget, "the table is drawn").toBeTruthy();
      expect(node!.to, "lezer counts the line below to the table").toBeGreaterThan(widget!.to);
      // Inside the table's cells nothing is decorated (mutant N20); the
      // quote's own marks belong to the quote, not to the table.
      const cell = doc.indexOf("**1**");
      expect(ranges.filter(([f, t]) => f < cell + 5 && t > cell)).toEqual([]);
      // The line below is text: its strong emphasis is decorated (mutant N19).
      const below = doc.indexOf("**y**");
      expect(ranges.some(([f, t]) => f >= below && t <= below + 5)).toBe(true);
    });
  }
});

/**
 * Strand tabellenende-wie-markdown: a line without a pipe below a row is one
 * more row of the table (to Markdown and to lezer), so it is inside the
 * widget and not decorated as text; a line micromark reads as an HTML block
 * ends the table before it, and lines below the table's end are text again.
 */
describe("a row without a pipe is inside the widget, the line where Markdown ends the table is not", () => {
  it("free and in a quote, a row without a pipe: the widget runs over it, nothing in it is decorated", () => {
    for (const pre of ["", "> "]) {
      const doc = `Intro\n\n${pre}| a | b |\n${pre}| - | - |\n${pre}| 1 | 2 |\n${pre}**3** x\n\n**y** Ende\n`;
      const { ranges, widget } = decorated(doc);
      expect(widget, "the table is drawn").toBeTruthy();
      const row = doc.indexOf("**3**");
      expect(widget!.to, "the row without a pipe is in the widget").toBeGreaterThan(row);
      expect(ranges.filter(([f, t]) => f < row + 5 && t > row)).toEqual([]);
      const below = doc.indexOf("**y**");
      expect(ranges.some(([f, t]) => f >= below && t <= below + 5), "the text below the table is decorated").toBe(true);
    }
  });
  it("a line micromark reads as an HTML block ends the widget before it; the line is not drawn into the table", () => {
    const doc = "Intro\n\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n> <search> **y** | z\n\nEnde\n";
    const { node, widget } = decorated(doc);
    expect(widget, "the table is drawn").toBeTruthy();
    expect(widget!.to, "the widget ends above the line").toBeLessThan(doc.indexOf("<search>"));
    expect(node!.to, "lezer counts the line to the table").toBeGreaterThan(widget!.to);
  });
});
