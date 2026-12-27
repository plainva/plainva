import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { copyMarkdownToHtml } from "@plainva/ui/copyHtml";
import { READER_REMARK_PLUGINS } from "../components/markdownReaderModel";
import { COPY_CORPUS } from "../components/copyPasteCorpus";

/**
 * The HTML of a copy builds its lists as the reading view does (issue #209):
 * pasted into Word, Pages or Mail, an indented sub-item stays a sub-item. The
 * first HTML copy read the text line by line and made every list flat.
 *
 * Held against the reading view itself: its blocks — lists, items,
 * paragraphs, code, quotes, tables — nest in the copy's HTML exactly as on the
 * page the reading view renders from the same text.
 */

type Plugins = NonNullable<React.ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>;
const reader = (text: string) => renderToStaticMarkup(<ReactMarkdown remarkPlugins={[...READER_REMARK_PLUGINS] as Plugins}>{text}</ReactMarkdown>);

/** The block skeleton of a page: the opening and closing tags of its blocks, in order. */
const BLOCKS = /<\/?(ul|ol|li|p|pre|blockquote|table|thead|tbody|tr|th|td|h[1-6]|hr)\b[^>]*>/g;
const skeleton = (html: string) => [...html.matchAll(BLOCKS)].map((m) => (m[0].startsWith("</") ? `/${m[1]}` : m[1] + (m[0].match(/ start="\d+"/)?.[0] ?? ""))).join(" ");

const LIST_FORMS: Record<string, string> = {
  "three levels": "- a\n  - b\n    - c\n- d",
  "four levels with tabs": "- a\n\t- b\n\t\t- c\n\t\t\t- d",
  "numbered in bulleted": "- a\n  1. one\n  2. two\n- b",
  "bulleted in numbered": "1. one\n   - a\n   - b\n2. two",
  "numbered from three": "3. three\n4. four",
  "a second paragraph in an item": "- a\n\n  more of a\n- b",
  "code in an item": "- a\n\n  ```\n  code\n  ```\n- b",
  "a quote in an item": "- a\n  > quoted\n- b",
  "tasks, nested": "- [ ] open\n  - [x] done\n  - [/] progress\n    - [-] cancelled",
  "a list after a paragraph": "Intro\n- a\n  - b",
  "a list in a quote": "> - a\n>   - b",
  "a lazy line": "- a\ncontinued\n  - b",
  "two lists by marker": "- a\n* b\n+ c",
  "loose list": "- a\n\n- b\n  - c",
};

describe("the copy's HTML builds lists as the reading view does (issue #209)", () => {
  for (const [name, text] of Object.entries(LIST_FORMS)) {
    it(name, () => {
      expect(skeleton(copyMarkdownToHtml(text))).toBe(skeleton(reader(text)));
    });
  }

  it("every form of the copy corpus nests its blocks as the reading view does", () => {
    // Callouts and math are drawn by the reading view's components beyond the
    // remark steps; their blocks are still a quote and a paragraph here.
    // Footnotes are the one form drawn apart: the reading view gathers them in
    // a section under a heading of its own language ("Footnotes"); a copy keeps
    // each definition where it stands, as a paragraph with its label (below).
    for (const [name, text] of Object.entries(COPY_CORPUS)) {
      if (name === "footnotes") continue;
      expect(skeleton(copyMarkdownToHtml(text)), name).toBe(skeleton(reader(text)));
    }
  });

  it("a nested list, its depth and its boxes, as HTML", () => {
    expect(copyMarkdownToHtml("- a\n  - [x] b\n    1. c")).toBe("<ul><li>a<ul><li>☑ b<ol><li>c</li></ol></li></ul></li></ul>");
    expect(copyMarkdownToHtml("- [/] going\n- [-] dropped")).toBe("<ul><li>◪ going</li><li>☒ dropped</li></ul>");
  });

  it("a second paragraph and code stay in their item", () => {
    expect(copyMarkdownToHtml("- a\n\n  more\n\n  ```\n  x\n  ```")).toBe("<ul><li><p>a</p><p>more</p><pre><code>x</code></pre></li></ul>");
  });

  it("a footnote definition stays where it stands, with its label", () => {
    expect(copyMarkdownToHtml("Text[^1].\n\n[^1]: The note.")).toBe("<p>Text<sup>1</sup>.</p><p><sup>1</sup> The note.</p>");
  });

  it("raw HTML and every address stay escaped", () => {
    const html = copyMarkdownToHtml('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.test/?a="1")');
    expect(html).not.toMatch(/<img|href="javascript/);
    expect(html).toContain('<a href="https://x.test/?a=&quot;1&quot;">b</a>');
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
