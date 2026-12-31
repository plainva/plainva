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
import { LINK_SPAN_TEXT_LIMIT, linkSpansIn, type LinkSpan } from "@plainva/core";
import { isFence } from "../components/editorFrontmatter";
import { outlineContextAt, outlineContextsFor, readOutline, type OutlineContext } from "./outline";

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

/** The outline context of each line, in the given order — from one reading of the note. */
export function backlinkContexts(content: string, lines: readonly number[]): BacklinkContext[] {
  const contexts = outlineContextsFor(content, lines);
  return lines.map((line, i) => ({ line, ...contexts[i]! }));
}

/** One line for the chain: headings, then list parents, joined the way breadcrumbs read. */
export function contextChain(ctx: OutlineContext, separator = " › "): string {
  return [...ctx.headings, ...ctx.listParents].join(separator);
}

/**
 * A backlink's place with its surroundings (issue #239): the line the link
 * stands on and the line before and after it, so that a reader sees why a
 * note links here without opening it. No setting: every backlink panel of
 * both shells shows it.
 *
 * Plain text, as the place's line was before — no second reading of Markdown
 * beside the parser. The link (or links) on the line that lead to the note are
 * marked where the index says they stand: the parser of the index reads the
 * line (`linkSpansIn`), and a span marks when its target and kind are those of
 * the index row. Bounded: a line is cut around the link, a line around it to
 * a short stretch, and every cut falls between two characters as a reader
 * sees them (never inside an emoji or an accented letter). A line longer than
 * `LINK_SPAN_TEXT_LIMIT` is read in windows of that size around the places
 * its first `EXCERPT_LONG_LINE_READ` characters write a target of the row
 * (at most `EXCERPT_LONG_LINE_WINDOWS`), until one holds a link to the note,
 * so the excerpt stands around the link and not at the start of the line. A link the index
 * names on a line that runs on into the next line (`[the` / `Target](…)`) is
 * read with the lines it continues into and marked on both. Nothing of the
 * note is kept beyond what is shown.
 */
export interface BacklinkExcerptLine {
  /** The line as written, without its list or quote marker, cut where it is long. */
  text: string;
  /** Where the links to the note stand in `text`, ascending. */
  marks: Array<{ from: number; to: number }>;
  /** The line the link stands on; false for the line before or after it. */
  own: boolean;
  /** Whether `text` was cut at its start / at its end (the surface draws "…"). */
  cutStart: boolean;
  cutEnd: boolean;
}

/** What the index says about a link on a line: its target as written and its kind (`links.target_path`, `links.link_type`). */
export interface BacklinkTarget {
  target: string;
  type: string;
}

export interface BacklinkPlace extends BacklinkContext {
  excerpt: BacklinkExcerptLine[];
}

/** The most characters of the link's own line an excerpt shows. */
export const EXCERPT_OWN_CHARS = 280;
/** The most characters of a line around it. */
export const EXCERPT_AROUND_CHARS = 140;
/** How far before the first mark an own line that is cut begins. */
const EXCERPT_LEAD = 90;
/** How many blank lines a line around the link may stand behind. */
const EXCERPT_BLANKS = 1;
/** How far into a long line the link's place is looked for. */
export const EXCERPT_LONG_LINE_READ = 256_000;
/** How many windows of `LINK_SPAN_TEXT_LIMIT` a long line is read in at most, each around a place its target is written. */
const EXCERPT_LONG_LINE_WINDOWS = 16;
/** How far a later window may begin inside the one before, so a link at a window's edge is read whole. */
const WINDOW_OVERLAP = 1_000;
/** How many lines a link that runs on from its own line is read with. */
const CONTINUATION_LINES = 3;

const MARKER_RE = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?)?/;
const CODE_FENCE_RE = /^[ \t]{0,3}(?:```|~~~)/;
const THEMATIC_BREAK_RE = /^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** The places of a note's backlinks with their excerpts, from one reading of the note. */
export function backlinkPlaces(content: string, lines: readonly number[], targetsAt: (line: number) => readonly BacklinkTarget[] = () => []): BacklinkPlace[] {
  if (lines.length === 0) return [];
  const reading = readOutline(content);
  const headingLines = new Set(reading.headings.map((h) => h.line));
  const bodyFrom = propertiesEnd(reading.lines);
  return lines.map((line) => {
    const context = outlineContextAt(reading, line);
    return { line, ...context, excerpt: excerptAt(reading.lines, line, context, headingLines, bodyFrom, targetsAt(line)) };
  });
}

/** The index of the first line after the properties block (0 without one), by the editor's fence rule. */
function propertiesEnd(lines: readonly string[]): number {
  if (lines.length < 2 || !isFence(lines[0]!, 0)) return 0;
  for (let i = 1; i < lines.length; i++) if (isFence(lines[i]!, 0)) return i + 1;
  return 0;
}

function excerptAt(
  lines: readonly string[],
  line: number,
  context: OutlineContext,
  headingLines: ReadonlySet<number>,
  bodyFrom: number,
  targets: readonly BacklinkTarget[],
): BacklinkExcerptLine[] {
  const idx = Math.min(Math.max(line, 1), lines.length) - 1;
  const bare = withoutMarker(lines[idx] ?? "");
  let marks = marksIn(bare, targets);
  // A link that begins on its line and ends on the next: read with the lines it runs on into.
  const runOn = marks.length === 0 ? runOnMarks(lines, idx, bare, targets, headingLines) : null;
  if (runOn) marks = runOn.own;
  const own = ownLine(bare, marks);
  const parent = context.listParents[context.listParents.length - 1];
  const before = aroundLine(lines, idx, -1, headingLines, bodyFrom);
  const after = aroundLine(lines, idx, 1, headingLines, bodyFrom);
  const out: BacklinkExcerptLine[] = [];
  // The line before is left out where it is the list item the place already names as its parent.
  if (before !== null && before.trim() !== parent?.trim()) out.push(aroundExcerpt(before, "end"));
  out.push(own);
  if (after !== null) {
    const excerpt = aroundExcerpt(after, "start");
    // The rest of a run-on link stands at the start of the line after, which is the next line.
    if (runOn && runOn.next > 0 && after === runOn.nextText) excerpt.marks = [{ from: 0, to: Math.min(runOn.next, excerpt.text.length) }];
    out.push(excerpt);
  }
  return out;
}

/** The nearest line before (`step` -1) or after (+1) that belongs to the place's surroundings, without its marker; null where there is none. */
function aroundLine(lines: readonly string[], idx: number, step: -1 | 1, headingLines: ReadonlySet<number>, bodyFrom: number): string | null {
  let blanks = 0;
  for (let i = idx + step; i >= bodyFrom && i < lines.length; i += step) {
    const text = lines[i]!;
    if (!text.trim()) {
      if (++blanks > EXCERPT_BLANKS) return null;
      continue;
    }
    // A heading stands in the chain already; a fence or a rule starts something else.
    if (headingLines.has(i + 1) || CODE_FENCE_RE.test(text) || THEMATIC_BREAK_RE.test(text)) return null;
    const bare = withoutMarker(text);
    return bare ? bare : null;
  }
  return null;
}

function withoutMarker(text: string): string {
  return text.slice(MARKER_RE.exec(text)?.[0].length ?? 0).trimEnd();
}

/**
 * The marks of a link that begins on line `idx` and runs on into the lines
 * under it, read as the paragraph they make (without their markers): the part
 * on the own line, and how far it reaches into the next line. Null when no
 * link the index names begins on the own line.
 */
function runOnMarks(lines: readonly string[], idx: number, bare: string, targets: readonly BacklinkTarget[], headingLines: ReadonlySet<number>): { own: Array<{ from: number; to: number }>; next: number; nextText: string } | null {
  if (targets.length === 0 || !bare || bare.length > LINK_SPAN_TEXT_LIMIT) return null;
  const parts = [bare];
  for (let i = idx + 1; i < lines.length && parts.length <= CONTINUATION_LINES; i++) {
    const text = lines[i]!;
    if (!text.trim() || headingLines.has(i + 1) || CODE_FENCE_RE.test(text) || THEMATIC_BREAK_RE.test(text)) break;
    parts.push(withoutMarker(text));
  }
  if (parts.length < 2) return null;
  const joined = parts.join("\n");
  if (joined.length > LINK_SPAN_TEXT_LIMIT) return null;
  const own: Array<{ from: number; to: number }> = [];
  let next = 0;
  for (const span of linkSpansIn(joined)) {
    if (span.from >= bare.length || !targets.some((t) => t.target === span.target && t.type === span.type)) continue;
    if (own.length > 0 && span.from < own[own.length - 1]!.to) continue;
    own.push({ from: span.from, to: Math.min(span.to, bare.length) });
    if (span.to > bare.length + 1) next = Math.max(next, Math.min(span.to, bare.length + 1 + parts[1]!.length) - (bare.length + 1));
  }
  return own.length > 0 ? { own, next, nextText: parts[1]! } : null;
}

/** The own line (without its marker), cut around its first mark where it is long. */
function ownLine(bare: string, marks: Array<{ from: number; to: number }>): BacklinkExcerptLine {
  if (bare.length <= EXCERPT_OWN_CHARS) return { text: bare, marks, own: true, cutStart: false, cutEnd: false };
  const first = marks[0];
  let from = first ? Math.max(0, first.from - EXCERPT_LEAD) : 0;
  // Begin at a word where one is near.
  if (from > 0) {
    const space = bare.indexOf(" ", from);
    if (space >= 0 && space < from + 16 && (!first || space < first.from)) from = space + 1;
  }
  from = graphemeStartAt(bare, from);
  let to = Math.min(bare.length, Math.max(from + EXCERPT_OWN_CHARS, first ? first.to : 0));
  if (to < bare.length && (!first || to > first.to)) to = Math.max(first ? first.to : from, graphemeStartAt(bare, to));
  return {
    text: bare.slice(from, to),
    marks: marks.filter((m) => m.from >= from && m.to <= to).map((m) => ({ from: m.from - from, to: m.to - from })),
    own: true,
    cutStart: from > 0,
    cutEnd: to < bare.length,
  };
}

/** A line around the place, cut to its end (the line before: what leads to the place) or its start (the line after). */
function aroundExcerpt(text: string, keep: "start" | "end"): BacklinkExcerptLine {
  if (text.length <= EXCERPT_AROUND_CHARS) return { text, marks: [], own: false, cutStart: false, cutEnd: false };
  return keep === "start"
    ? { text: text.slice(0, graphemeStartAt(text, EXCERPT_AROUND_CHARS)), marks: [], own: false, cutStart: false, cutEnd: true }
    : { text: text.slice(graphemeEndAt(text, text.length - EXCERPT_AROUND_CHARS)), marks: [], own: false, cutStart: true, cutEnd: false };
}

interface GraphemeSegmenter {
  segment(text: string): Iterable<{ index: number; segment: string }>;
}
// eslint-disable-next-line plainva/date-time-through-formatter -- grapheme segmentation, no date or time
const SegmenterClass = typeof Intl === "undefined" ? undefined : (Intl as unknown as { Segmenter?: new (locale: undefined, options: { granularity: "grapheme" }) => GraphemeSegmenter }).Segmenter;
const graphemes: GraphemeSegmenter | null = typeof SegmenterClass === "function" ? new SegmenterClass(undefined, { granularity: "grapheme" }) : null;
/** How far around a cut the grapheme boundary is looked for: longer clusters are cut at a code point. */
const GRAPHEME_REACH = 64;

/** The start of the grapheme (a character as a reader sees it) that `at` falls into: a cut there keeps it whole on the right. */
function graphemeStartAt(text: string, at: number): number {
  if (at <= 0 || at >= text.length) return Math.max(0, Math.min(at, text.length));
  if (graphemes) {
    const base = Math.max(0, at - GRAPHEME_REACH);
    let start = base;
    for (const seg of graphemes.segment(text.slice(base, Math.min(text.length, at + GRAPHEME_REACH)))) {
      const pos = base + seg.index;
      if (pos > at) break;
      start = pos;
    }
    // A cluster that began before the window: at least never between the halves of a surrogate pair.
    if (start > base || base === 0) return start;
  }
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff ? at - 1 : at;
}

/** The end of the grapheme that `at` falls into: a cut there keeps it whole on the left. */
function graphemeEndAt(text: string, at: number): number {
  const start = graphemeStartAt(text, at);
  if (start === at) return at;
  if (graphemes) {
    for (const seg of graphemes.segment(text.slice(start, Math.min(text.length, start + GRAPHEME_REACH)))) return start + seg.segment.length;
  }
  return at + 1;
}

/** The spans of `text` that are links the index lists for this line, ascending and without overlaps. */
function marksIn(text: string, targets: readonly BacklinkTarget[]): Array<{ from: number; to: number }> {
  if (targets.length === 0 || !text) return [];
  const wanted = (span: LinkSpan) => targets.some((t) => t.target === span.target && t.type === span.type);
  const marks: Array<{ from: number; to: number }> = [];
  const take = (spans: readonly LinkSpan[], offset: number, upTo: number) => {
    for (const span of spans) {
      if (!wanted(span) || span.to + offset > upTo) continue;
      if (marks.length > 0 && span.from + offset < marks[marks.length - 1]!.to) continue;
      marks.push({ from: span.from + offset, to: span.to + offset });
    }
  };
  if (text.length <= LINK_SPAN_TEXT_LIMIT) {
    take(linkSpansIn(text), 0, text.length);
    return marks;
  }
  // A long line: a window of the parser's size around each place where a target is written, until one holds a link to the note.
  const needles = [...new Set(targets.flatMap((t) => [t.target, t.target.split(" ").join("%20"), safeEncodeURI(t.target)]).filter((n) => n.length > 0))];
  const end = Math.min(text.length, EXCERPT_LONG_LINE_READ);
  const nextCandidate = (from: number) => {
    let best = -1;
    for (const needle of needles) {
      const at = text.indexOf(needle, from);
      if (at >= 0 && at < end && (best < 0 || at < best)) best = at;
    }
    return best;
  };
  for (let windows = 0, from = 0; windows < EXCERPT_LONG_LINE_WINDOWS; windows++) {
    const at = nextCandidate(from);
    if (at < 0) break;
    let start = Math.max(0, at - LINK_SPAN_TEXT_LIMIT / 2);
    // From a word's start where one is before the candidate.
    const space = text.indexOf(" ", start);
    if (start > 0 && space >= 0 && space < at) start = space + 1;
    const stop = Math.min(text.length, start + LINK_SPAN_TEXT_LIMIT);
    // A link that the window cuts off at its end is not taken: a later window reads it whole.
    take(linkSpansIn(text.slice(start, stop)), start, stop === text.length ? stop : stop - 1);
    if (marks.length > 0 || stop === text.length) break;
    from = Math.max(at + 1, stop - WINDOW_OVERLAP);
  }
  return marks;
}

function safeEncodeURI(text: string): string {
  try {
    return encodeURI(text);
  } catch {
    return "";
  }
}

/** The pieces of an excerpt line for a surface to draw: plain runs and marked runs, in order. */
export function excerptSegments(line: BacklinkExcerptLine): Array<{ text: string; mark: boolean }> {
  const out: Array<{ text: string; mark: boolean }> = [];
  let at = 0;
  for (const m of line.marks) {
    if (m.from > at) out.push({ text: line.text.slice(at, m.from), mark: false });
    out.push({ text: line.text.slice(m.from, m.to), mark: true });
    at = m.to;
  }
  if (at < line.text.length) out.push({ text: line.text.slice(at), mark: false });
  return out;
}
