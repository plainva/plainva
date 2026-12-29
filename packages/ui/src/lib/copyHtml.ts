/**
 * The HTML a copy out of the editor puts on the clipboard.
 *
 * Next to the plain text (`markdownToPlainText`) the editor puts this HTML on
 * the clipboard (`editorClipboard.ts`), so pasting into a rich-text target
 * (Word, Pages, Mail, Google Docs) keeps the formatting. It is its own function
 * and not `markdownToHtml`: mail and calendar descriptions are written with
 * that one, and a provider may compare against what it wrote before
 * (`blockFollow.ts`), so changing it would change what is written there.
 *
 * The blocks come from the reading view's source (issue #209): the same
 * parser (GFM with wiki links, `parseCopiedTextTree`) and the same remark steps
 * the reading view runs (`readerRemarkSteps.ts`): task states, mapped breaks,
 * hidden HTML comments, `<br>`, HTML checkboxes and highlights. A list keeps
 * its depth, a numbered list inside a bulleted one stays numbered, a second
 * paragraph or a code block of an item stays in that item — as the reading
 * view draws them. The first version read the text line by line and made every
 * list flat. This module is not in the start bundle: it loads once a person
 * selects in an editor, or with the first copy (`prepareCopyHtml` in
 * `editorClipboard.ts`), and the `copy` event, which cannot wait, never waits
 * for it: until it is there a copy carries the line-by-line HTML
 * (`markdownToHtml`), and the copy's id, with it the Markdown a paste in
 * Plainva gets back, is the same either way (review 3 of issue #209, F4).
 *
 * The output is a self-contained HTML fragment with no styling. Wiki links and
 * links into the vault degrade to their display text (they have no meaning
 * outside the vault), raw HTML is shown as the text it is (as the reading view
 * does), and every text and URL is escaped, so nothing can inject markup.
 */

import { parseCopiedTextTree } from "@plainva/core";
import { parseInlineMarkdown } from "./inlineMarkdown";
import {
  remarkBrToBreak,
  remarkHtmlCheckbox,
  remarkMappedBreaks,
  remarkStripHighlightMarks,
  remarkStripHtmlComments,
  remarkTaskStates,
  type MdastNodeLike,
} from "./readerRemarkSteps";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

/** A node as the parser and the reading view's steps leave it. */
interface Node extends MdastNodeLike {
  depth?: number;
  ordered?: boolean | null;
  start?: number | null;
  spread?: boolean | null;
  checked?: boolean | null;
  url?: string;
  alt?: string | null;
  lang?: string | null;
  label?: string | null;
  identifier?: string;
  children?: Node[];
}

/** The reading view's steps, in its order (`READER_REMARK_PLUGINS`), without the ones that only draw. */
const READER_STEPS = [remarkTaskStates, remarkMappedBreaks, remarkStripHtmlComments, remarkBrToBreak, remarkHtmlCheckbox, remarkStripHighlightMarks];

/** A web address the reader may open — the others point into the vault. */
const WEB_URL = /^(?:https?:|mailto:)/i;

/** The four boxes, as the plain-text copy draws them (E12). */
function boxOf(node: Node): string {
  const state = (node.data?.hProperties as { dataTaskState?: string } | undefined)?.dataTaskState;
  if (state === "progress") return "◪";
  if (state === "cancelled") return "☒";
  return node.checked ? "☑" : "☐";
}

interface Context {
  /** The footnote labels in the order the text refers to them. */
  footnotes: string[];
}

function renderChildren(node: Node, ctx: Context, tight = false): string {
  return (node.children ?? []).map((child) => render(child, ctx, tight)).join("");
}

function render(node: Node, ctx: Context, tight = false): string {
  switch (node.type) {
    case "root":
      return renderChildren(node, ctx);
    case "paragraph": {
      const inner = renderChildren(node, ctx);
      // A tight list's paragraphs stand in the item without <p>, as the reading view draws them.
      return tight ? inner : `<p>${inner}</p>`;
    }
    case "heading": {
      const level = Math.min(Math.max(node.depth ?? 1, 1), 6);
      return `<h${level}>${renderChildren(node, ctx)}</h${level}>`;
    }
    case "blockquote":
      return `<blockquote>${renderChildren(node, ctx)}</blockquote>`;
    case "list": {
      const tag = node.ordered ? "ol" : "ul";
      const start = node.ordered && node.start != null && node.start !== 1 ? ` start="${node.start}"` : "";
      const looseList = node.spread === true || (node.children ?? []).some((item) => item.spread === true);
      return `<${tag}${start}>${(node.children ?? []).map((item) => renderItem(item, ctx, !looseList)).join("")}</${tag}>`;
    }
    case "listItem":
      return renderItem(node, ctx, node.spread !== true);
    case "code": {
      const lang = node.lang ? ` class="language-${escapeAttr(node.lang)}"` : "";
      return `<pre><code${lang}>${escapeHtml(String(node.value ?? ""))}</code></pre>`;
    }
    case "thematicBreak":
      return "<hr>";
    case "table":
      return renderTable(node, ctx);
    case "html":
      // No raw HTML: shown as the text it is, as in the reading view.
      return escapeHtml(String(node.value ?? ""));
    case "text":
      return escapeHtml(String(node.value ?? ""));
    case "break":
      return "<br>";
    case "inlineCode":
      // An HTML checkbox (`remarkHtmlCheckbox`) arrives as an empty code with the box in its data.
      if (node.data?.hName === "input") return (node.data.hProperties as { checked?: boolean } | undefined)?.checked ? "☑" : "☐";
      return `<code>${escapeHtml(String(node.value ?? ""))}</code>`;
    case "emphasis":
      if (node.data?.hName === "mark") return `<mark>${renderChildren(node, ctx)}</mark>`;
      return `<em>${renderChildren(node, ctx)}</em>`;
    case "strong":
      return `<strong>${renderChildren(node, ctx)}</strong>`;
    case "delete":
      return `<del>${renderChildren(node, ctx)}</del>`;
    case "link": {
      const inner = renderChildren(node, ctx);
      const url = node.url ?? "";
      return WEB_URL.test(url) ? `<a href="${escapeAttr(url)}">${inner}</a>` : inner;
    }
    case "linkReference":
    case "imageReference":
      // A reference whose definition is outside the copy: the text as written.
      return renderChildren(node, ctx);
    case "image":
      // Pictures stay in the vault; the copy carries their description.
      return escapeHtml(node.alt ?? "");
    case "wikiLink":
      return wikiLinkText(String(node.value ?? ""));
    case "footnoteReference": {
      const label = node.label ?? node.identifier ?? "";
      if (!ctx.footnotes.includes(label)) ctx.footnotes.push(label);
      return `<sup>${escapeHtml(label)}</sup>`;
    }
    case "footnoteDefinition":
      return `<p><sup>${escapeHtml(node.label ?? node.identifier ?? "")}</sup> ${(node.children ?? []).map((child) => render(child, ctx, true)).join(" ")}</p>`;
    case "definition":
    case "yaml":
      return "";
    default:
      return node.children ? renderChildren(node, ctx) : escapeHtml(String(node.value ?? ""));
  }
}

function renderItem(item: Node, ctx: Context, tight: boolean): string {
  const box = typeof item.checked === "boolean" ? `${boxOf(item)} ` : "";
  return `<li>${box}${(item.children ?? []).map((child) => render(child, ctx, tight)).join("")}</li>`;
}

function renderTable(node: Node, ctx: Context): string {
  const [head, ...rows] = node.children ?? [];
  const cells = (row: Node | undefined, tag: "th" | "td") => (row?.children ?? []).map((cell) => `<${tag}>${renderChildren(cell, ctx)}</${tag}>`).join("");
  let out = `<table><thead><tr>${cells(head, "th")}</tr></thead><tbody>`;
  for (const row of rows) out += `<tr>${cells(row, "td")}</tr>`;
  return `${out}</tbody></table>`;
}

/** A wiki link's display text: its alias, else its target (`parseInlineMarkdown`, the one reading of a link's parts). */
function wikiLinkText(written: string): string {
  const [first] = parseInlineMarkdown(written.replace(/^!/, ""));
  return escapeHtml(first && first.kind === "wikiLink" ? first.display : written);
}

/** Convert a copied Markdown fragment to a self-contained HTML fragment. */
export function copyMarkdownToHtml(md: string): string {
  if (!md) return "";
  // Line endings as the editor holds them: a `\r` left in would stand in the text.
  const tree = parseCopiedTextTree(md.replace(/\r\n?/g, "\n")) as unknown as Node;
  for (const step of READER_STEPS) step()(tree);
  return render(tree, { footnotes: [] });
}
