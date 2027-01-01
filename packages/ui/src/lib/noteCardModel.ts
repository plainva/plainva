import { embedKindOf } from "./imageTarget";
/**
 * Pure note-card parser for the pinboard view (plan Pinboard P3, decision E6).
 *
 * Keep-style cards render the note BODY, but a full markdown pipeline per card
 * (x200) is too heavy and not shell-portable. This parser covers the "Zettel"
 * subset — paragraphs, (nested) lists, GFM task checkboxes, quotes, images,
 * rulers, inline formatting via the shared inline tokenizer — and degrades
 * everything else (tables, math, embeds) to a labeled placeholder plus a short
 * raw preview for fenced code. Clicking a card opens the full note anyway.
 *
 * Task ORDINALS are the ones `scanTasks` names for the box's own line: a
 * rendered checkbox flips precisely its own line, even when other task lines
 * hide inside quotes or code fences — a fence inside a callout included
 * (finding 2026-10-25) — and even where the card reads its head wider than the
 * properties block (`splitFrontmatter` closes at `...` or an indented `---`,
 * ADR 0009 addendum point 6; the scan skips up to the `---` `frontmatterSpan`
 * closes at). A box the scan does not know (its line lies in the block) is
 * shown but carries no ordinal: nothing can tick it, so no tick lands on a
 * twin of the same words in another line.
 *
 * A card drawn from a CUT of its note (the pinboard keeps 200 000 characters)
 * takes its ordinals from the scan of the whole note (`taskOrdinals`): what a
 * line before the cut is (in the block, in a fence, in a comment) can depend on
 * text behind the cut, and the tick reads the whole note (second review round
 * of `aufgaben-im-eigenschaftenblock`, H1).
 */

import * as yaml from "yaml";
import { parseInlineMarkdown, type InlineNode } from "./inlineMarkdown";
import { createFenceTracker, propertiesLineCount, readQuoteDepth, scanTasks, sourceLinesOf, stripQuoteMarkers } from "@plainva/core";
import { TASK_LINE_RE } from "./taskToggle";

export type NoteCardBlock =
  | { kind: "heading"; depth: number; inline: InlineNode[] }
  | { kind: "para"; inline: InlineNode[] }
  /** `text` is the line's source after the box, as `listTaskLines` reads it: with
   * the ordinal it names the box, so a tick finds its line in the note as it is
   * when it is written, not by a place an older state of the note had (§ 3.87 Nr. 4).
   * `ordinal` is null when the task scan knows no task on this line (it lies in
   * the properties block): the box is drawn but cannot be ticked. */
  | { kind: "task"; ordinal: number | null; text: string; done: boolean; closed: boolean; indent: number; inline: InlineNode[] }
  | { kind: "bullet"; indent: number; ordered: boolean; inline: InlineNode[] }
  | { kind: "quote"; inline: InlineNode[] }
  | { kind: "image"; target: string; alt: string }
  /** A sound embed (plan Journal-Erweiterungen, X3) - a voice memo on a card. */
  | { kind: "audio"; target: string; alt: string }
  | { kind: "hr" }
  | { kind: "code"; lines: string[]; truncated: boolean }
  | { kind: "placeholder"; label: "table" | "math" | "embed" };

export interface ParsedNoteCard {
  blocks: NoteCardBlock[];
  /** True when maxBlocks cut the tail off. */
  truncated: boolean;
  /** Frontmatter `title` when present (preferred card title). */
  fmTitle: string | null;
  /** Frontmatter `plainva.color` (hex) — the note's header tint doubles as the card tint (E7). */
  color: string | null;
  /** Frontmatter `plainva.icon` (emoji / lucide:<name>). */
  icon: string | null;
  /** Plain text of a leading H1; views promote it to the card title (H1 dedupe, D6). */
  leadingH1: string | null;
}

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const HR_RE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const HEADING_RE = /^(#{1,6})[ \t]+(.*)/;
const BULLET_RE = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

const IMAGE_WIKI_RE = /^\s*!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]\s*$/;
const IMAGE_MD_RE = /^\s*!\[([^\]\n]*)\]\(([^)\n]+)\)\s*$/;
// The one list lives in services/imageFiles (S42) — this file, the version
// history and the mobile navigator all used to carry their own copy of the
// same seven extensions.
const MATH_FENCE_RE = /^\s*\$\$/;

const DEFAULT_MAX_BLOCKS = 12;
const CODE_PREVIEW_LINES = 4;

/** Flatten an inline token tree to plain text (for the leading-H1 title). */
export function inlineToPlain(nodes: InlineNode[]): string {
  let out = "";
  for (const n of nodes) {
    switch (n.kind) {
      case "text": out += n.text; break;
      case "code": out += n.text; break;
      case "wikiLink": out += n.display; break;
      case "link": out += n.label; break;
      case "url": out += n.href; break;
      case "br": out += " "; break;
      default: out += inlineToPlain((n as { children: InlineNode[] }).children ?? []); break;
    }
  }
  return out.trim();
}

/** Split "---" frontmatter off; returns body lines and the parsed fm (or null). */
function splitFrontmatter(content: string): { fm: Record<string, unknown> | null; body: string[]; bodyStart: number } {
  // The task scan's lines (`sourceLines.ts`): the card counts its checkboxes as a tick writes them.
  const lines = sourceLinesOf(content).map((line) => line.text);
  if (lines[0]?.trim() !== "---") return { fm: null, body: lines, bodyStart: 0 };
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === "---" || t === "...") {
      let fm: Record<string, unknown> | null = null;
      try {
        const parsed = yaml.parse(lines.slice(1, i).join("\n"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fm = parsed as Record<string, unknown>;
      } catch {
        /* malformed frontmatter — render the body, drop the meta */
      }
      return { fm, body: lines.slice(i + 1), bodyStart: i + 1 };
    }
  }
  // Unterminated frontmatter: treat everything as body (never hide the note).
  return { fm: null, body: lines, bodyStart: 0 };
}

/**
 * The ordinal of each task line of `whole` that lies wholly in `cut`, a prefix
 * of it, as `scanTasks(whole)` names it.
 *
 * A line of the cut counts when its text is the text of the same line of the
 * whole note: a line the cut goes through does not, nor the empty line a cut
 * behind `X\r\r` of an `\r\r\n` makes up; a whole line the cut ends behind
 * does, even before its line end. Whether a line is a task, and its ordinal,
 * hang only on the lines before it and on where the properties block ends
 * (`taskScan.ts`): where the block ends alike in the cut and in the whole, the
 * scan of the cut names the same ordinals, so the whole note is not scanned
 * (6 MB took 116 ms a card). Where the block of the whole closes behind the
 * cut, every line of the cut is in it: no task.
 */
export function taskOrdinalsBeforeCut(whole: string, cut: string): Map<number, number> {
  const out = new Map<number, number>();
  if (cut.length >= whole.length) {
    for (const task of scanTasks(whole)) out.set(task.line, task.ordinal);
    return out;
  }
  const cutLines = sourceLinesOf(cut);
  // A line end is at most three characters: behind them the lines of the cut are settled.
  const head = whole.slice(0, cut.length + 3);
  const headLines = sourceLinesOf(head);
  const settled = (i: number) =>
    headLines[i] !== undefined && headLines[i].text === cutLines[i].text && (i < headLines.length - 1 || head.length === whole.length);
  const block = propertiesLineCount(whole);
  if (block >= cutLines.length) return out;
  const source = propertiesLineCount(cut) === block ? cut : whole;
  for (const task of scanTasks(source)) {
    if (task.line < cutLines.length && settled(task.line)) out.set(task.line, task.ordinal);
  }
  return out;
}

export function parseNoteCard(
  content: string,
  opts?: {
    maxBlocks?: number;
    dropLeadingH1?: boolean;
    /** Line -> ordinal from `scanTasks` over the WHOLE note when `content` is a
     * cut of it (`taskOrdinalsBeforeCut`); without it the card scans `content`. */
    taskOrdinals?: ReadonlyMap<number, number>;
  },
): ParsedNoteCard {
  const maxBlocks = opts?.maxBlocks ?? DEFAULT_MAX_BLOCKS;
  const { fm, body, bodyStart } = splitFrontmatter(content ?? "");
  // The ordinal of each task line, as a tick counts it (`noteTaskTick` resolves
  // through the same scan): the card never counts on its own.
  const ordinalAt = opts?.taskOrdinals ?? taskOrdinalsBeforeCut(content ?? "", content ?? "");

  const pv = fm && typeof fm.plainva === "object" && fm.plainva && !Array.isArray(fm.plainva)
    ? (fm.plainva as Record<string, unknown>)
    : null;
  const fmTitle = fm && typeof fm.title === "string" && fm.title.trim() ? String(fm.title).trim() : null;
  // The note's header stripe key is `plainva.header_color` (ADR 0009) — the
  // card tint mirrors exactly that field (decision E7).
  const rawColor = pv && typeof pv.header_color === "string" ? pv.header_color.trim() : null;
  const color = rawColor && HEX_COLOR_RE.test(rawColor) ? rawColor : null;
  const icon = pv && typeof pv.icon === "string" && pv.icon.trim() ? String(pv.icon).trim() : null;

  const blocks: NoteCardBlock[] = [];
  let truncated = false;
  let leadingH1: string | null = null;
  let sawContent = false;

  const fence = createFenceTracker();
  let fenceDepth = 0;
  let inFence = false;
  let inMath = false;
  let fenceLines: string[] = [];
  let paraLines: string[] = [];
  let tableOpen = false;

  const push = (b: NoteCardBlock) => {
    if (blocks.length >= maxBlocks) {
      truncated = true;
      return;
    }
    blocks.push(b);
  };
  const flushPara = () => {
    if (paraLines.length === 0) return;
    push({ kind: "para", inline: parseInlineMarkdown(paraLines.join(" ")) });
    paraLines = [];
  };

  for (let at = 0; at < body.length; at++) {
    const line = body[at];
    // The one fence rule (the fence lines themselves never count). A fence
    // also ends with the quote it stood in: then this line is no code at all.
    const kind = fence.step(line);
    if (inFence && kind !== "code") {
      inFence = false;
      push({ kind: "code", lines: fenceLines.slice(0, CODE_PREVIEW_LINES), truncated: fenceLines.length > CODE_PREVIEW_LINES });
    }
    if (kind === "open") {
      flushPara();
      tableOpen = false;
      inFence = true;
      fenceDepth = readQuoteDepth(line).depth;
      fenceLines = [];
      continue;
    }
    if (kind === "code") {
      // The code without the quote markers of the quote the fence stands in.
      fenceLines.push(stripQuoteMarkers(line, fenceDepth));
      continue;
    }
    if (kind === "close") continue;

    const taskMatch = line.match(TASK_LINE_RE);
    if (taskMatch) {
      const ordinal = ordinalAt.get(bodyStart + at) ?? null;
      // Inside a quote or a $$ block the line renders differently (no box);
      // its ordinal is the scan's either way, so no other box drifts.
      if (!inMath && !/^\s*>/.test(line)) {
        flushPara();
        tableOpen = false;
        const indent = Math.floor((line.match(/^\s*/)?.[0].length ?? 0) / 2);
        push({
          kind: "task",
          ordinal,
          text: line.slice(taskMatch[0].length).trim(),
          done: taskMatch[2].toLowerCase() === "x",
          // `[-]` cancelled is closed like a done task; `[/]` in progress is open (E12).
          closed: taskMatch[2] !== " " && taskMatch[2] !== "/",
          indent,
          inline: parseInlineMarkdown(line.slice(taskMatch[0].length)),
        });
        sawContent = true;
        continue;
      }
    }

    // Inside a $$ block: swallow lines until the closing $$ (ordinals above
    // keep counting so checkbox targets never drift).
    if (inMath) {
      if (/\$\$/.test(line)) inMath = false;
      continue;
    }

    const t = line.trim();
    if (t === "") {
      flushPara();
      tableOpen = false;
      continue;
    }

    if (line.trimStart().startsWith("|")) {
      flushPara();
      if (!tableOpen) {
        tableOpen = true;
        push({ kind: "placeholder", label: "table" });
      }
      sawContent = true;
      continue;
    }
    tableOpen = false;

    if (MATH_FENCE_RE.test(line)) {
      flushPara();
      push({ kind: "placeholder", label: "math" });
      sawContent = true;
      // A single-line "$$x^2$$" closes itself; otherwise swallow until "$$".
      if (!/\$\$/.test(line.replace(MATH_FENCE_RE, ""))) inMath = true;
      continue;
    }

    const imgWiki = line.match(IMAGE_WIKI_RE);
    if (imgWiki) {
      flushPara();
      const target = imgWiki[1].trim();
      const kind = embedKindOf(target);
      if (kind) push({ kind, target, alt: target.split("/").pop() ?? target });
      else push({ kind: "placeholder", label: "embed" });
      sawContent = true;
      continue;
    }
    const imgMd = line.match(IMAGE_MD_RE);
    const mdTarget = imgMd ? imgMd[2].split("#")[0].trim() : "";
    const mdKind = mdTarget ? embedKindOf(mdTarget) : null;
    if (imgMd && mdKind) {
      flushPara();
      push({ kind: mdKind, target: mdTarget, alt: imgMd[1] });
      sawContent = true;
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      flushPara();
      const inline = parseInlineMarkdown(heading[2]);
      if (!sawContent && heading[1].length === 1 && leadingH1 === null) {
        leadingH1 = inlineToPlain(inline);
        sawContent = true;
        if (opts?.dropLeadingH1) continue;
      }
      push({ kind: "heading", depth: heading[1].length, inline });
      sawContent = true;
      continue;
    }

    if (HR_RE.test(line)) {
      flushPara();
      push({ kind: "hr" });
      sawContent = true;
      continue;
    }

    const quote = line.match(QUOTE_RE);
    if (quote && /^\s*>/.test(line)) {
      flushPara();
      push({ kind: "quote", inline: parseInlineMarkdown(quote[1]) });
      sawContent = true;
      continue;
    }

    const bullet = line.match(BULLET_RE);
    if (bullet) {
      flushPara();
      push({
        kind: "bullet",
        indent: Math.floor(bullet[1].length / 2),
        ordered: /\d/.test(bullet[2]),
        inline: parseInlineMarkdown(bullet[3]),
      });
      sawContent = true;
      continue;
    }

    paraLines.push(t);
    sawContent = true;
  }
  // An unterminated fence still shows its preview (never swallow text).
  if (inFence && fenceLines.length > 0) {
    push({ kind: "code", lines: fenceLines.slice(0, CODE_PREVIEW_LINES), truncated: fenceLines.length > CODE_PREVIEW_LINES });
  }
  flushPara();

  return { blocks, truncated, fmTitle, color, icon, leadingH1 };
}
