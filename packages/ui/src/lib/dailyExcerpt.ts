/**
 * The first words of a day's daily note, for the card on Today (plan "Heute als Tagesstrom", mockup D and T1).
 *
 * The card says what the note is about without opening it. What the note holds that Today already shows is left out:
 * the journal section (its entries stand in the stream) and the front matter. Markdown marks become plain words; a
 * link shows its text. The result is a short plain string — the card clamps it to two lines — or `""` when nothing is
 * left to say.
 *
 * Only the start of the note is read (`EXCERPT_READ_CHARS`, after the properties block): a daily note that grew long costs no more than a short
 * one, and the excerpt never waits for the whole file to be parsed. Linear scanning only (Text_Scanning.md): every
 * pattern below is anchored or bounded and runs on single lines.
 */
import { createFenceTracker, noteBodyOf } from "@plainva/core";

export const EXCERPT_READ_CHARS = 4000;
export const EXCERPT_CHARS = 240;

const HEADING = /^(#{1,6})[ \t](.*)$/;

export function dailyNoteExcerpt(text: string, journalHeading: string): string {
  // The properties block through the one reader of it (frontmatterDefinition.test.ts), then only the start.
  const lines = noteBodyOf(text).slice(0, EXCERPT_READ_CHARS).replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const wanted = journalHeading.trim().toLowerCase();
  let skipBelow = 0; // >0: inside the journal section, until a heading of this level or higher
  const fence = createFenceTracker();
  let math = false; // inside a `$$` block
  const hidden: HiddenState = { percent: false, html: false };
  const words: string[] = [];
  let length = 0;
  for (; i < lines.length && length < EXCERPT_CHARS; i++) {
    // A code block is read as it stands: a `%%` or `<!--` in code is code, not the start of a comment that would
    // swallow the rest of the note (review of the day stream, round 2, F5). Its fences are found before comments, by
    // the one rule every scanner reads (core `markdownFence.ts`: a fence's length, a fence in a quote or a callout;
    // follow-up review, N6). Inside a comment nothing is a fence.
    if (!(hidden.percent || hidden.html) && fence.step(lines[i]) !== null) continue;
    // What a reader never sees stays out: Obsidian's `%% … %%` and HTML comments, also over several lines.
    const trimmed = withoutHidden(lines[i], hidden).trim();
    if (trimmed === "") continue;
    // A formula block between `$$` lines is not words; a one-line `$$ … $$` neither.
    if (trimmed.startsWith("$$")) {
      if (!(trimmed.length > 2 && trimmed.endsWith("$$"))) math = !math;
      continue;
    }
    if (math) continue;
    const heading = HEADING.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      if (skipBelow > 0 && level > skipBelow) continue;
      skipBelow = heading[2].trim().toLowerCase() === wanted ? level : 0;
      continue;
    }
    if (skipBelow > 0) continue;
    const plain = plainLine(trimmed);
    if (plain === "") continue;
    words.push(plain);
    length += plain.length + 1;
  }
  const joined = words.join(" ");
  return joined.length > EXCERPT_CHARS ? `${joined.slice(0, EXCERPT_CHARS - 1).trimEnd()}…` : joined;
}

/** One line as plain words: list and quote marks, task boxes, block ids, embeds, link brackets and emphasis go. */
function plainLine(line: string): string {
  let s = line;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(s)) return "";
  s = s.replace(/^(>\s?)+/, "");
  // A callout's mark (`> [!note]`, `> [!tip]-`) is no word of the note; its title is.
  s = s.replace(/^\[![A-Za-z0-9_-]{1,40}\][+-]?\s*/, "");
  // Inline formulas are not words either.
  s = s.replace(/\$\$[^$\n]{0,2000}\$\$/g, "");
  s = s.replace(/^([-*+]|\d{1,9}[.)])\s+/, "");
  s = s.replace(/^\[[ xX/-]\]\s+/, "");
  s = s.replace(/\s\^[A-Za-z0-9-]{1,64}$/, "");
  s = s.replace(/!\[\[[^\]\n]{0,500}\]\]/g, "");
  s = s.replace(/!\[[^\]\n]{0,500}\]\([^)\n]{0,2000}\)/g, "");
  s = s.replace(/\[\[([^\]|\n]{0,500})\|([^\]\n]{0,500})\]\]/g, "$2");
  s = s.replace(/\[\[([^\]\n]{0,500})\]\]/g, "$1");
  s = s.replace(/\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, "$1");
  s = s.replace(/(\*\*|__|~~|==)/g, "");
  s = s.replace(/(^|[\s(])[*_]([^*_\n]{1,500})[*_](?=$|[\s).,;:!?])/g, "$1$2");
  s = s.replace(/`([^`\n]{0,500})`/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

interface HiddenState {
  /** Inside an Obsidian comment `%% … %%` that began on an earlier line. */
  percent: boolean;
  /** Inside an HTML comment `<!-- … -->` that began on an earlier line. */
  html: boolean;
}

/**
 * A line without the parts a reader never sees: Obsidian comments (`%% … %%`) and HTML comments (`<!-- … -->`),
 * both also running over lines (`state` carries an open one to the next line). Inline code is kept as it stands: a
 * marker inside backticks starts nothing (F5). One pass with `indexOf`, linear: a backtick run that finds no closer of
 * its length is remembered, so no later run of that length searches again.
 */
function withoutHidden(line: string, state: HiddenState): string {
  let out = "";
  let at = 0;
  const unclosed = new Set<number>();
  while (at < line.length) {
    if (state.percent) {
      const end = line.indexOf("%%", at);
      if (end < 0) return out;
      state.percent = false;
      at = end + 2;
      continue;
    }
    if (state.html) {
      const end = line.indexOf("-->", at);
      if (end < 0) return out;
      state.html = false;
      at = end + 3;
      continue;
    }
    const percent = line.indexOf("%%", at);
    const html = line.indexOf("<!--", at);
    const next = percent < 0 ? html : html < 0 ? percent : Math.min(percent, html);
    if (next < 0) return out + line.slice(at);
    const tick = line.indexOf("`", at);
    if (tick >= 0 && tick < next) {
      let run = tick;
      while (run < line.length && line[run] === "`") run++;
      const ticks = line.slice(tick, run);
      const close = unclosed.has(ticks.length) ? -1 : closingTicks(line, run, ticks);
      if (close < 0) unclosed.add(ticks.length);
      const upTo = close < 0 ? run : close + ticks.length;
      out += line.slice(at, upTo);
      at = upTo;
      continue;
    }
    out += line.slice(at, next);
    if (next === percent) {
      state.percent = true;
      at = next + 2;
    } else {
      state.html = true;
      at = next + 4;
    }
  }
  return out;
}

/** Where a code span opened by `ticks` closes: the next run of exactly that many backticks after `from`, or -1. */
function closingTicks(line: string, from: number, ticks: string): number {
  let at = line.indexOf(ticks, from);
  while (at >= 0) {
    let end = at + ticks.length;
    if (line[end] !== "`") return at;
    while (end < line.length && line[end] === "`") end++;
    at = line.indexOf(ticks, end);
  }
  return -1;
}
