import { collapsedWhiteSpace, WHITE } from "@plainva/core";
import { sha256Bytes, toHex, utf8Encode } from "@plainva/core/workspace";
import { mailHtmlView } from "../mail/mailSanitize";

/**
 * A mail's text outside its HTML part as the assistant reads it (plan Umsetzung 0.9.x, B7; review B7-14, rule 4): the
 * subject, the sender, the recipients, the names of its files and its plain text, judged by the same pass as the HTML
 * part (`engineVisibility.ts`, `screenOrder.ts`) — the same rule, the same named costs. A word of a field that does not
 * stand on screen in reading order is left out; nothing is removed from what the app shows or writes, which stays as
 * the mail has it.
 *
 * The readers draw these texts in the app's own lines, written left to right: a heading, a line of names, a button, and
 * the plain text in a block that keeps its lines and wraps (`.pv-mailtext`). They are measured so: each in a block of its
 * own, the plain text in one that keeps its line breaks and wraps, laid out at the widths the reader is measured at.
 */

/** A text to measure: one line of the head, or the plain text, which keeps its lines. */
export interface FieldToShow {
  text: string;
  lines?: boolean;
}

/**
 * How much of a field is measured: past what any tool reads of it. The order two characters of a line stand in hangs
 * only on the characters before them and between them (UAX #9: a character's level comes from what precedes it, and a
 * line is reordered by the levels between), so what follows the measured part changes nothing of it.
 */
export const FIELD_MEASURED = 2_000;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const ESCAPED = /[&<>"]/g;

function escaped(text: string): string {
  return text.replace(ESCAPED, (ch) => ESCAPES[ch]!);
}

/**
 * The beginning of a text up to `max` code units: at the last White_Space before it, so that no word is read cut short
 * as another (`word26` of `word264`); where none lies in its last quarter, at `max`, never between the two halves of a
 * pair.
 */
function beginning(text: string, max: number): string {
  if (text.length <= max) return text;
  for (let at = max; at > max * 0.75; at--) if (WHITE.test(text[at]!)) return text.slice(0, at);
  const low = text.charCodeAt(max - 1);
  return text.slice(0, low >= 0xd800 && low <= 0xdbff ? max - 1 : max);
}

/** A text without the White_Space at its two ends, line breaks inside kept. */
function trimmedLines(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && WHITE.test(text[from]!)) from++;
  while (to > from && WHITE.test(text[to - 1]!)) to--;
  return text.slice(from, to);
}

/**
 * The texts as the reader shows them: each without the words that do not stand on screen in reading order. One pass for
 * all of them; of the plain text the first `max` code units, of a line of the head its first `FIELD_MEASURED`. Throws where the pass cannot say (the caller reads none of them then, and says why); `EngineBudgetError`
 * where it did not finish in time. Where there is no layout engine at all (a test runner), the walk's reading stands.
 */
export async function textsAsShown(texts: readonly FieldToShow[], max: number, widths?: readonly number[], signal?: AbortSignal): Promise<string[]> {
  signal?.throwIfAborted();
  if (!texts.length) return [];
  const measured = texts.map((field) => ({ text: beginning(field.text, field.lines ? max : FIELD_MEASURED), lines: !!field.lines }));
  // A mark between the texts, from what they hold: no text can carry the mark of the texts it is part of.
  const mark = `PVF${toHex(sha256Bytes(utf8Encode(JSON.stringify(measured)))).slice(0, 24)}`;
  if (measured.some((field) => field.text.includes(mark))) throw new Error("a field holds the mark that parts the fields");
  const at = (n: number) => `${mark}n${n}e`;
  const parts: string[] = [];
  measured.forEach((field, n) => {
    parts.push(`<div>${at(n)}</div>`);
    parts.push(field.lines ? `<div style="white-space: pre-wrap; overflow-wrap: anywhere">${escaped(field.text)}</div>` : `<div style="overflow-wrap: anywhere">${escaped(field.text)}</div>`);
  });
  parts.push(`<div>${at(measured.length)}</div>`);
  const view = mailHtmlView(parts.join(""));
  if (view.unreadable) throw new Error("the fields could not be laid out");
  const shown = (await view.engineDocument(widths, signal)).text;
  const out: string[] = [];
  for (let n = 0; n < measured.length; n++) {
    const from = shown.indexOf(at(n));
    const to = shown.indexOf(at(n + 1));
    if (from < 0 || to < from) throw new Error("a mark that parts the fields was not read");
    const text = shown.slice(from + at(n).length, to);
    out.push(measured[n]!.lines ? trimmedLines(text) : collapsedWhiteSpace(text));
  }
  return out;
}
