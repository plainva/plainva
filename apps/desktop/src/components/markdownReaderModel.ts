/**
 * Pure helpers of the read mode (Nachbesserung 2026-07-04): resolving the
 * standard relative/bundle-absolute markdown links that generated index.md
 * listings use, and hiding HTML comments AST-side (react-markdown v10 renders
 * raw HTML as literal text; Obsidian's reading view hides comments too, and
 * the managed-index marker must stay invisible).
 */
import { findInlineTags, readHtmlCheckbox } from "@plainva/core";
import { tagColorAttrs, tagSegments } from "@plainva/ui";
import remarkGfm from "remark-gfm";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Percent-encodes a wiki target for use inside a generated markdown link
 * destination (`[x](wiki://…)`). encodeURIComponent leaves `( ) ! ' *` raw —
 * an unbalanced `(` in a note name (or nesting depth ≥ 2) makes the CommonMark
 * destination swallow the link's closing paren, so the whole link renders as
 * literal text in read mode. decodeURIComponent reverses all of these.
 */
export function encodeWikiTarget(target: string): string {
  return encodeURIComponent(target).replace(/[()!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** True if `s` is nothing but HTML comments and whitespace. Linear scan (no
 * regex backtracking) so a crafted node value cannot cause catastrophic
 * matching — replaces the ReDoS-prone /^\s*(?:<!--[\s\S]*?-->\s*)+$/. */
export function isHtmlCommentOnly(s: string): boolean {
  const n = s.length;
  let i = 0;
  let sawComment = false;
  while (i < n) {
    while (i < n && /\s/.test(s[i])) i++; // per-char test is O(1), no backtracking
    if (i >= n) break;
    if (s.startsWith("<!--", i)) {
      const end = s.indexOf("-->", i + 4);
      if (end < 0) return false; // unterminated comment
      i = end + 3;
      sawComment = true;
    } else {
      return false; // non-comment, non-whitespace content
    }
  }
  return sawComment;
}

interface MdastNodeLike {
  type?: string;
  value?: unknown;
  children?: MdastNodeLike[];
  data?: { hName?: string; hChildren?: unknown[]; hProperties?: Record<string, unknown> };
  position?: { start: { line: number; column: number; offset: number }; end: { line: number; column: number; offset: number } };
}

/** Where the line breaks of a text node's value stand, read once per node. */
const lineBreaksOf = new WeakMap<MdastNodeLike, number[]>();

/**
 * Preserve parser positions when splitting a literal text node.
 *
 * A place's line and column are read from the breaks before it by a binary
 * search over the node's breaks, read once. Each place used to split the
 * whole text before it: a paragraph of 12 000 lines took the reading view
 * seconds to cut into its lines (open-items plan 3.133 no. 4).
 */
function slicedText(node: MdastNodeLike, from: number, to: number): MdastNodeLike {
  const value = String(node.value ?? "");
  const result: MdastNodeLike = { type: "text", value: value.slice(from, to) };
  if (!node.position || node.position.end.offset - node.position.start.offset !== value.length) return result;
  let breaks = lineBreaksOf.get(node);
  if (!breaks) {
    breaks = [];
    for (let at = value.indexOf("\n"); at >= 0; at = value.indexOf("\n", at + 1)) breaks.push(at);
    lineBreaksOf.set(node, breaks);
  }
  const point = (at: number) => {
    // How many breaks stand before `at`, and where the last of them is.
    let lo = 0, hi = breaks!.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (breaks![mid] < at) lo = mid + 1; else hi = mid; }
    return { offset: node.position!.start.offset + at, line: node.position!.start.line + lo, column: lo > 0 ? at - breaks![lo - 1] : node.position!.start.column + at };
  };
  result.position = { start: point(from), end: point(to) };
  return result;
}

/** Soft breaks retain the source address on each side of the rendered break. */
export function remarkMappedBreaks() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || typeof child.value !== "string" || !child.value.includes("\n")) { walk(child); return [child]; }
        const pieces: MdastNodeLike[] = [];
        let start = 0;
        for (const match of child.value.matchAll(/\n/g)) {
          if (match.index > start) pieces.push(slicedText(child, start, match.index));
          pieces.push({ type: "break", position: slicedText(child, match.index, match.index + 1).position });
          start = match.index + 1;
        }
        if (start < child.value.length) pieces.push(slicedText(child, start, child.value.length));
        return pieces;
      });
    };
    walk(tree);
  };
}

/**
 * remark plugin: drops mdast `html` nodes that consist solely of comments.
 * Code blocks are separate `code` nodes and stay untouched.
 */
export function remarkStripHtmlComments() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      if (!Array.isArray(node.children)) return;
      node.children = node.children.filter(
        (child) => !(child.type === "html" && isHtmlCommentOnly(String(child.value ?? "")))
      );
      for (const child of node.children) walk(child);
    };
    walk(tree);
  };
}

const HIGHLIGHT_RE = /==([^=\n]+?)==/g;

/**
 * remark plugin: renders `==highlight==` as a real <mark> in the reading view,
 * matching the live preview. mdast has no highlight node, so the marked span
 * becomes an `emphasis` node whose `data.hName` overrides the hast tag to
 * `mark` (mdast-util-to-hast honors hName — no raw HTML involved); the `==`
 * markers themselves disappear, so they are never shown or copied literally.
 * Only `text` nodes are touched; `inlineCode`/`code` nodes stay verbatim.
 */
export function remarkStripHighlightMarks() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      if (!Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "text" && typeof child.value === "string" && child.value.includes("==")) {
          const value = child.value;
          const parts: MdastNodeLike[] = [];
          let last = 0;
          HIGHLIGHT_RE.lastIndex = 0;
          for (let m = HIGHLIGHT_RE.exec(value); m; m = HIGHLIGHT_RE.exec(value)) {
            if (m.index > last) parts.push(slicedText(child, last, m.index));
            parts.push({ type: "emphasis", data: { hName: "mark" }, position: slicedText(child, m.index, m.index + m[0].length).position, children: [slicedText(child, m.index + 2, m.index + 2 + m[1].length)] });
            last = m.index + m[0].length;
          }
          if (parts.length > 0) {
            if (last < value.length) parts.push(slicedText(child, last, value.length));
            node.children.splice(i, 1, ...parts);
            i += parts.length - 1;
            continue;
          }
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

/**
 * remark plugin: a tag in running text becomes the same pill the live editor
 * draws (finding 2026-09-19) - `span.pv-tag-pill` with the tag in `data-tag`
 * and its colour slot in `data-tag-color`, the path of a nested tag in a
 * quieter inner span. What counts as a tag is the index's rule, applied to the
 * same text nodes the index reads. The text of a link is left alone, as in the
 * editor: a pill inside a link would be a click target inside a click target.
 * Runs AFTER the highlight step, so `==#tag==` is found inside its <mark>.
 */
export function remarkTagPills() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      if (!Array.isArray(node.children) || node.type === "link" || node.type === "linkReference") return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "text" && typeof child.value === "string" && child.value.includes("#")) {
          const value = child.value;
          const parts: MdastNodeLike[] = [];
          let last = 0;
          for (const tag of findInlineTags(value)) {
            if (tag.from > last) parts.push(slicedText(child, last, tag.from));
            const { parent } = tagSegments(tag.name);
            const split = tag.from + 1 + parent.length;
            const inner: MdastNodeLike[] = parent
              ? [{ type: "emphasis", data: { hName: "span", hProperties: { className: ["pv-tag-parent"] } }, children: [slicedText(child, tag.from, split)] }, slicedText(child, split, tag.to)]
              : [slicedText(child, tag.from, tag.to)];
            parts.push({
              type: "emphasis",
              data: { hName: "span", hProperties: { className: ["pv-tag-pill"], dataTag: tag.name, ...hastTagColor(tag.name) } },
              position: slicedText(child, tag.from, tag.to).position,
              children: inner,
            });
            last = tag.to;
          }
          if (parts.length > 0) {
            if (last < value.length) parts.push(slicedText(child, last, value.length));
            node.children.splice(i, 1, ...parts);
            i += parts.length - 1;
            continue;
          }
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

interface HastNodeLike {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
}

/**
 * True when a hast `li` is a DONE task (finding 2026-09-19). remark-gfm puts the
 * checkbox first - directly in a tight list, inside the first paragraph in a
 * loose one; a checkbox further down belongs to a nested item, not to this one.
 */
export function isDoneTaskItem(li: HastNodeLike | null | undefined): boolean {
  const firstElement = (node: HastNodeLike | undefined): HastNodeLike | undefined => node?.children?.find((child) => child.type === "element");
  let box = firstElement(li ?? undefined);
  if (box?.tagName === "p") box = firstElement(box);
  return box?.tagName === "input" && box.properties?.type === "checkbox" && box.properties?.checked === true;
}

/** `data-tag-color` in the camel-cased form hast properties take. */
function hastTagColor(tag: string): { dataTagColor: string } {
  return { dataTagColor: tagColorAttrs(tag)["data-tag-color"] };
}

/** `[/]` in progress, `[-]` cancelled — at the very start of a list item's text. */
const TASK_STATE_PREFIX_RE = /^\[([/-])\](?:[ \t]+|$)/;

/**
 * remark plugin: `[/]` and `[-]` are tasks too (plan Aufgaben-Oberflaeche, E12).
 *
 * remark-gfm only knows `[ ]` and `[x]`; the other two arrive as literal text in
 * an ordinary list item. That is more than cosmetic here: the reader finds the
 * line to write by COUNTING the rendered checkboxes (`taskCheckboxOrdinal`),
 * while the scanner that owns the ordinals counts all four boxes. A task
 * without a rendered box would shift every tick after it onto the wrong line.
 *
 * So the item becomes a task item: `checked` makes mdast-to-hast draw the box
 * (ticked for cancelled — closed like a done task — and empty for in progress),
 * the marker leaves the text, and `data-task-state` tells the renderer which of
 * the two it is. Must run AFTER remark-gfm.
 */
export function remarkTaskStates() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      for (const child of node.children ?? []) walk(child);
      if (node.type !== "listItem" || typeof (node as { checked?: unknown }).checked === "boolean") return;
      const paragraph = node.children?.[0];
      const text = paragraph?.type === "paragraph" ? paragraph.children?.[0] : undefined;
      if (!text || text.type !== "text") return;
      const match = TASK_STATE_PREFIX_RE.exec(String(text.value ?? ""));
      if (!match) return;
      // The marker leaves the text; the rest keeps its source address, so a
      // selection in this line still maps back to the right characters.
      paragraph!.children![0] = slicedText(text, match[0].length, String(text.value).length);
      const cancelled = match[1] === "-";
      (node as { checked?: boolean }).checked = cancelled;
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, dataTaskState: cancelled ? "cancelled" : "progress" } };
    };
    walk(tree);
  };
}

const HTML_BR_NODE_RE = /^<br\s*\/?>$/i;

/**
 * remark plugin: renders literal `<br>` tags as hard line breaks. Without
 * rehype-raw, react-markdown shows raw HTML as literal text — but `<br>` is
 * the only way to break a line inside a GFM table cell, so it must work.
 * Code blocks/spans are separate node types and stay untouched.
 */
export function remarkBrToBreak() {
  return (tree: MdastNodeLike) => {
    const walk = (node: MdastNodeLike) => {
      if (!Array.isArray(node.children)) return;
      for (const child of node.children) {
        if (child.type === "html" && HTML_BR_NODE_RE.test(String(child.value ?? "").trim())) {
          child.type = "break";
          delete child.value;
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

/**
 * remark plugin: an `<input type="checkbox">` written as HTML becomes a real
 * checkbox (finding 2026-09-22).
 *
 * GFM knows task boxes only inside LIST items, so a checklist in a table cell
 * has no Markdown spelling. Obsidian users write the HTML tag there and
 * Obsidian draws a box; Plainva showed the tag as text, so the same file read
 * differently in the two programs. Raw HTML stays out of the reader — there is
 * no rehype-raw and there should not be — and this plugin adds no general
 * door: it recognises ONE element with ONE attribute and builds the node
 * itself, exactly as `remarkBrToBreak` does for `<br>`.
 *
 * `data-html-box` marks these apart from GFM boxes: they have an ordinal space
 * of their own, because they carry no task metadata and no recurrence.
 */
export function remarkHtmlCheckbox() {
  return (tree: MdastNodeLike) => {
    let ordinal = 0;
    const walk = (node: MdastNodeLike) => {
      if (!Array.isArray(node.children)) return;
      for (const child of node.children) {
        // Reader and writer ask the SAME question (`readHtmlCheckbox`), or
        // their ordinals drift apart and a tick lands on the wrong row.
        const box = child.type === "html" ? readHtmlCheckbox(String(child.value ?? "")) : null;
        if (box) {
          child.type = "inlineCode";
          child.value = "";
          child.data = { ...child.data, hName: "input", hChildren: [], hProperties: { type: "checkbox", checked: box.checked, dataHtmlBox: String(ordinal++) } };
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

/**
 * The reading view's remark plugins behind the restore of the parse budget,
 * in their order: the one list `MarkdownReader.tsx` runs and the test of the
 * table budget measures (`readerTableBudget.test.ts`), so that the budget is
 * held against what the reading view really makes of a table.
 */
export const READER_REMARK_PLUGINS = [
  remarkGfm,
  remarkTaskStates,
  remarkMappedBreaks,
  remarkStripHtmlComments,
  remarkBrToBreak,
  remarkHtmlCheckbox,
  remarkStripHighlightMarks,
  remarkTagPills,
] as const;

/** The reading view's math: `remark-math` and `rehype-katex`, loaded when a note has math (KaTeX's CSS loads beside them). */
export async function loadReaderMath(): Promise<{ remark: unknown; rehype: unknown }> {
  const [remarkMath, rehypeKatex] = await Promise.all([loadPart(() => import("remark-math")), loadPart(() => import("rehype-katex"))]);
  return { remark: remarkMath.default, rehype: rehypeKatex.default };
}
