/**
 * Pure helpers of the read mode (Nachbesserung 2026-07-04): resolving the
 * standard relative/bundle-absolute markdown links that generated index.md
 * listings use, and hiding HTML comments AST-side (react-markdown v10 renders
 * raw HTML as literal text; Obsidian's reading view hides comments too, and
 * the managed-index marker must stay invisible).
 */
import { isHtmlCommentOnly, remarkBrToBreak, remarkHtmlCheckbox, remarkMappedBreaks, remarkStripHighlightMarks, remarkStripHtmlComments, remarkTagPills, remarkTaskStates } from "@plainva/ui/readerRemarkSteps";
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

// The remark steps live in the shared UI (`readerRemarkSteps.ts`): the HTML of a copy runs them too (issue #209).
export { isHtmlCommentOnly, remarkBrToBreak, remarkHtmlCheckbox, remarkMappedBreaks, remarkStripHighlightMarks, remarkStripHtmlComments, remarkTagPills, remarkTaskStates };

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
