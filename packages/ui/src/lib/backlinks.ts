/**
 * Backlinks with their place (TestFlight feedback Build 91, P7).
 *
 * The query returns one row per link occurrence; the panels show one row per
 * linking FILE with an occurrence count (maintainer request 2026-07-04 —
 * repeated links no longer duplicate). Since P7 each occurrence also carries
 * its line, and `backlinkContexts` turns those lines into what a reader needs
 * to place them: the heading chain, the parent list items, the line itself.
 * Both shells render from this; the desktop's `backlinksModel` re-exports it.
 */
import { editorTextOf } from "@plainva/core";
import { outlineContextFor, parseHeadings, type Heading, type OutlineContext } from "./outline";

export type BacklinkViewMode = "compact" | "section";

const BACKLINK_VIEW_KEY = "plainva-backlink-view";

export function readStoredBacklinkView(): BacklinkViewMode {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(BACKLINK_VIEW_KEY) === "section"
      ? "section"
      : "compact";
  } catch {
    return "compact";
  }
}

export function writeStoredBacklinkView(mode: BacklinkViewMode): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(BACKLINK_VIEW_KEY, mode);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("plainva-backlink-view-changed", { detail: mode }));
    }
  } catch {
    /* ignore storage errors */
  }
}

export interface BacklinkSection {
  line: number;
  startLine: number;
  endLine: number;
  headings: string[];
  markdown: string;
  truncated: boolean;
}

const SECTION_LIST_RE = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+/;
const SECTION_MAX_LINES = 30;
const SECTION_MAX_CHARS = 4000;

/**
 * Extracts a Better-Search-style section for a backlink occurrence line:
 * - For a list item: the item plus its indented child lines.
 * - Under a heading: the enclosing heading section up to the next heading of equal or higher level.
 * - Otherwise: the contiguous paragraph around the line.
 */
export function extractBacklinkSection(
  content: string,
  line: number,
  preparsedHeadings?: readonly Heading[],
): BacklinkSection {
  const lines = editorTextOf(content).split("\n");
  const total = lines.length;
  const idx = Math.min(Math.max(line, 1), Math.max(total, 1)) - 1;
  const headings = preparsedHeadings ?? parseHeadings(content);

  // Heading breadcrumb above the line
  const stack: Heading[] = [];
  for (const h of headings) {
    if (h.line >= line) break;
    while (stack.length > 0 && stack[stack.length - 1].level >= h.level) stack.pop();
    stack.push(h);
  }
  const headingTexts = stack.map((h) => h.text);

  const curText = lines[idx] ?? "";
  let startIdx: number;
  let endIdx: number;

  const listMatch = SECTION_LIST_RE.exec(curText);
  if (listMatch) {
    const baseIndent = listMatch[1].replace(/\t/g, "  ").length;
    startIdx = idx;
    endIdx = idx;
    for (let i = idx + 1; i < total && i - startIdx < SECTION_MAX_LINES; i++) {
      const t = lines[i];
      if (t.trim() === "") {
        // Peek ahead: keep blank line only if another deeper-indented line follows
        let nextNonEmpty = i + 1;
        while (nextNonEmpty < total && lines[nextNonEmpty].trim() === "") nextNonEmpty++;
        if (nextNonEmpty < total) {
          const nextIndent = (lines[nextNonEmpty].match(/^[ \t]*/)?.[0] ?? "").replace(/\t/g, "  ").length;
          if (nextIndent > baseIndent) {
            endIdx = i;
            continue;
          }
        }
        break;
      }
      const indent = (t.match(/^[ \t]*/)?.[0] ?? "").replace(/\t/g, "  ").length;
      if (indent <= baseIndent) break;
      endIdx = i;
    }
  } else {
    const ownHeading = headings.find((h) => h.line === line);
    const enclosing = ownHeading ?? (stack.length > 0 ? stack[stack.length - 1] : null);
    if (enclosing) {
      startIdx = enclosing.line - 1;
      endIdx = total - 1;
      for (const h of headings) {
        if (h.line > enclosing.line && h.level <= enclosing.level) {
          endIdx = h.line - 2;
          break;
        }
      }
      while (endIdx > startIdx && (lines[endIdx] ?? "").trim() === "") endIdx--;
      // Ensure the target line itself stays inside the window when truncated
      if (endIdx - startIdx + 1 > SECTION_MAX_LINES) {
        if (idx - startIdx + 1 > SECTION_MAX_LINES) {
          startIdx = Math.max(0, idx - 2);
        }
        endIdx = Math.min(endIdx, startIdx + SECTION_MAX_LINES - 1);
      }
    } else {
      startIdx = idx;
      while (startIdx > 0 && (lines[startIdx - 1] ?? "").trim() !== "") startIdx--;
      endIdx = idx;
      while (endIdx + 1 < total && (lines[endIdx + 1] ?? "").trim() !== "") endIdx++;
    }
  }

  let truncated = false;
  if (endIdx - startIdx + 1 > SECTION_MAX_LINES) {
    endIdx = startIdx + SECTION_MAX_LINES - 1;
    truncated = true;
  }
  let markdown = lines.slice(startIdx, endIdx + 1).join("\n");
  if (markdown.length > SECTION_MAX_CHARS) {
    markdown = `${markdown.slice(0, SECTION_MAX_CHARS)}…`;
    truncated = true;
  }
  return {
    line,
    startLine: startIdx + 1,
    endLine: endIdx + 1,
    headings: ownHeadingForChain(headings, line, headingTexts),
    markdown,
    truncated,
  };
}

function ownHeadingForChain(headings: readonly Heading[], line: number, stackTexts: string[]): string[] {
  const onHeading = headings.some((h) => h.line === line);
  return onHeading ? stackTexts : stackTexts;
}

/** Extract sections for all occurrence lines in a note, parsing headings only once. */
export function backlinkSections(content: string, lines: readonly number[]): BacklinkSection[] {
  const headings = parseHeadings(content);
  return lines.map((line) => extractBacklinkSection(content, line, headings));
}

export interface BacklinkOccurrence {
  source_path: string;
  /** The linking note's indexed title and modification time (finding 2026-09-19: rows are named and sorted by them). */
  source_title?: string | null;
  source_mtime?: number | null;
  /** 1-based line of the link in the source, or null/undefined for frontmatter links and old indexes. */
  line_number?: number | null;
}

export interface GroupedBacklink {
  source_path: string;
  /** The note's title as indexed; null when the index has none (old index, no H1) - `backlinkTitle` falls back to the file name. */
  title: string | null;
  /** Last modification of the linking note, or null when unknown. */
  mtime: number | null;
  /** How many links in that file point at the active note. */
  count: number;
  /** The distinct lines those links stand on, ascending; empty when unknown. */
  lines: number[];
}

/** Collapses occurrences by source file, keeping the first-seen order - which the query makes definite (path, then line); `sortBacklinks` applies the reader's choice. */
export function groupBacklinks(links: BacklinkOccurrence[]): GroupedBacklink[] {
  const groups = new Map<string, GroupedBacklink>();
  for (const link of links) {
    let g = groups.get(link.source_path);
    if (!g) {
      g = { source_path: link.source_path, title: link.source_title?.trim() || null, mtime: typeof link.source_mtime === "number" ? link.source_mtime : null, count: 0, lines: [] };
      groups.set(link.source_path, g);
    }
    g.count += 1;
    const line = link.line_number;
    if (typeof line === "number" && Number.isFinite(line) && line > 0 && !g.lines.includes(line)) g.lines.push(line);
  }
  for (const g of groups.values()) g.lines.sort((a, b) => a - b);
  return [...groups.values()];
}

export interface BacklinkContext extends OutlineContext {
  line: number;
}

/** The outline context of each line, in the given order. */
export function backlinkContexts(content: string, lines: readonly number[]): BacklinkContext[] {
  return lines.map((line) => ({ line, ...outlineContextFor(content, line) }));
}

/** One line for the chain: headings, then list parents, joined the way breadcrumbs read. */
export function contextChain(ctx: OutlineContext, separator = " › "): string {
  return [...ctx.headings, ...ctx.listParents].join(separator);
}
