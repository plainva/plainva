import { analyzeNoteSource, editorTextOf, noteSlug, noteSlugger } from "@plainva/core";

/**
 * Document outline (#10): extract the heading structure of a markdown note for
 * the right-sidebar "Gliederung" section. Pure + unit-tested.
 */
export interface Heading {
  level: number; // 1..6
  text: string;
  line: number; // 1-based (matches CodeMirror line numbers)
  slug: string;
}

/** GitHub-ish slug used both here and as the read-view heading id (for scroll). */
export const slugify = noteSlug;
export const createSlugger = noteSlugger;

/**
 * What stands above a line (TestFlight feedback Build 91, P7): the heading
 * chain from the document's top down to the line, and the list items the line
 * is nested under. A backlink or a search hit shown with this is readable
 * without opening the note — the reading the better-search-views plugin
 * gives Obsidian. Pure; `line` is 1-based like the headings.
 */
export interface OutlineContext {
  /** Heading texts, outermost first — the chain of levels that contains `line`. */
  headings: string[];
  /** Parent list items, outermost first — without their markers. */
  listParents: string[];
  /** The line itself, trimmed of its list marker. */
  lineText: string;
}

const LIST_ITEM_RE = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?(.*)/;

export function outlineContextFor(content: string, line: number): OutlineContext {
  return outlineContextsFor(content, [line])[0]!;
}

/**
 * The outline context of each of `wanted`, in the given order, from ONE reading
 * of the note: the headings are parsed and the text is split once, however many
 * places a note has (a note that links here fifty times was parsed fifty times).
 */
export function outlineContextsFor(content: string, wanted: readonly number[]): OutlineContext[] {
  if (wanted.length === 0) return [];
  const reading = readOutline(content);
  return wanted.map((line) => outlineContextAt(reading, line));
}

/** A note read once for the context of its lines: its lines as an editor holds them and its headings. */
export interface OutlineReading {
  lines: readonly string[];
  headings: readonly Heading[];
}

export function readOutline(content: string): OutlineReading {
  // The lines as an editor holds them. `content` is a file's text, and a byte
  // order mark stands in front of its first line without being part of it: a
  // list item there was not read as one and kept its marker in the context
  // (finding 2026-10-09). The line numbers are the same in both texts.
  return { lines: editorTextOf(content).split("\n"), headings: parseHeadings(content) };
}

/** The context of `line` in a note read with `readOutline`. */
export function outlineContextAt(reading: OutlineReading, line: number): OutlineContext {
  return contextAt(reading.lines, reading.headings, line);
}

function contextAt(lines: readonly string[], headings: readonly Heading[], line: number): OutlineContext {
  const idx = Math.min(Math.max(line, 1), lines.length) - 1;

  // Heading chain: walk the headings above the line, keeping a stack by level.
  const stack: Heading[] = [];
  for (const h of headings) {
    if (h.line > line) break;
    if (h.line === line) break; // a link ON a heading line has that heading as its line text
    while (stack.length > 0 && stack[stack.length - 1].level >= h.level) stack.pop();
    stack.push(h);
  }

  // List parents: from the line upwards, every list item with a smaller
  // indent than the last one collected; a heading or an unindented non-list
  // line ends the nesting.
  const own = LIST_ITEM_RE.exec(lines[idx] ?? "");
  const listParents: string[] = [];
  if (own) {
    let indent = own[1].length;
    for (let i = idx - 1; i >= 0 && indent > 0; i--) {
      const text = lines[i];
      if (/^#{1,6}\s/.test(text)) break;
      const m = LIST_ITEM_RE.exec(text);
      if (!m) {
        if (text.trim() !== "" && !/^\s/.test(text)) break; // prose at column 0 ends the list
        continue;
      }
      if (m[1].length < indent) {
        listParents.unshift(m[2].trim());
        indent = m[1].length;
      }
    }
  }

  return {
    headings: stack.map((h) => h.text),
    listParents,
    lineText: (own ? own[2] : (lines[idx] ?? "")).trim(),
  };
}

/** Parse the same source structure used by embeds and anchor navigation. */
export function parseHeadings(content: string): Heading[] {
  return analyzeNoteSource(content).headings.map(({ level, text, line, slug }) => ({ level, text, line, slug }));
}
