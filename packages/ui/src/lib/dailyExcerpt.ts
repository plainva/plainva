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
import { noteBodyOf } from "@plainva/core";

export const EXCERPT_READ_CHARS = 4000;
export const EXCERPT_CHARS = 240;

const HEADING = /^(#{1,6})[ \t]+(.*)$/;

export function dailyNoteExcerpt(text: string, journalHeading: string): string {
  // The properties block through the one reader of it (frontmatterDefinition.test.ts), then only the start.
  const lines = noteBodyOf(text).slice(0, EXCERPT_READ_CHARS).replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  const wanted = journalHeading.trim().toLowerCase();
  let skipBelow = 0; // >0: inside the journal section, until a heading of this level or higher
  let fence = false;
  const words: string[] = [];
  let length = 0;
  for (; i < lines.length && length < EXCERPT_CHARS; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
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
