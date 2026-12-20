/**
 * The words of a JSON parse failure, without the piece of its input it quotes.
 *
 * `JSON.parse` names the text it choked on, and for a stored secret that is
 * the start of a password or a token. The readers of a stored secret throw a
 * fixed error instead (`parseStoredSecret`); this is the second line, at the
 * places where an error's text is kept, shown or judged, so a parse site built
 * later cannot bring the quoting back (finding 2026-12-19,
 * `geheimnis-im-parse-fehler`).
 *
 * It cuts by the engines' own message templates rather than by quotes, so a
 * fixed message stays whole (`Expected '}'`, `Single quotes (') are not
 * allowed in JSON`):
 *
 * - V8 (Chromium, WebView2, the Android WebView, Node; `message-template.h`,
 *   `json-parser.cc`): `Unexpected token '%', "%" is not valid JSON` and its
 *   `...` variants. The excerpt is a raw substring of the input of at most 20
 *   UTF-16 units (`kMaxContextCharacters` 10 each side), newlines and quotes
 *   not escaped; the token is one raw unit. `"%" is not valid JSON` without a
 *   token quotes only `[object Object]`, `undefined`, `Infinity` or `NaN`.
 * - V8 before the excerpt templates (Chromium before about 105, so an old
 *   Android WebView): `Unexpected token X in JSON at position N`, X one raw
 *   character. Not read from a source; covered as an assumption.
 * - JavaScriptCore (WebKit on the Mac, iOS and Linux; `LiteralParser.cpp`),
 *   read through WebKitGTK as `JSON Parse error: …`: `Unexpected identifier
 *   "NAME"` (NAME raw, at most 200 units, then `...`), `Unrecognized token
 *   'X'`, `Invalid escape character X`, `"\uXXXX" is not a valid unicode
 *   escape` (four raw units). Every other message there is fixed text.
 *
 * What remains says what happened; the quoted piece becomes `[REDACTED]`. A
 * text that only looks like a template is cut too: more is lost, never a secret.
 */
const REDACTED = "[REDACTED]";

const V8_TAIL = " is not valid JSON";
const V8_TOKEN = "Unexpected token '";
/** The longest `Unexpected token 'X', ..."<20 units>"...` run before the tail. */
const V8_RUN_MAX = V8_TOKEN.length + 2 + "', ".length + 3 + 1 + 20 + 1 + 3;
/** The only sources V8 quotes whole without a token. */
const V8_SPECIAL = new Set(['"[object Object]"', '"undefined"', '"Infinity"', '"NaN"']);
const V8_OLD_HEAD = "Unexpected token ";
const V8_OLD_TAIL = " in JSON at position";

const JSC_IDENTIFIER = 'Unexpected identifier "';
const JSC_IDENTIFIER_MAX = 200 + 3;
const JSC_TOKEN = "Unrecognized token '";
const JSC_ESCAPE = "Invalid escape character ";
const JSC_UNICODE_TAIL = '" is not a valid unicode escape';

/** Text a quoting template always carries: what is not here quotes nothing. */
const MARKERS = [V8_TAIL, V8_OLD_TAIL, JSC_IDENTIFIER, JSC_TOKEN, JSC_ESCAPE, JSC_UNICODE_TAIL];

/** UTF-16 units of the one character at `at` (a surrogate pair is two). */
function charUnits(text: string, at: number): number {
  const code = text.charCodeAt(at);
  const next = text.charCodeAt(at + 1);
  return code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
}

type Cut = { from: number; to: number; with: string };

function* occurrences(text: string, marker: string): Generator<number> {
  for (let at = text.indexOf(marker); at >= 0; at = text.indexOf(marker, at + 1)) yield at;
}

function v8Cuts(text: string): Cut[] {
  const cuts: Cut[] = [];
  for (const tail of occurrences(text, V8_TAIL)) {
    // From the FIRST token words in reach, across lines: the excerpt is raw
    // and may itself hold the words or a line break.
    const head = text.indexOf(V8_TOKEN, Math.max(0, tail - V8_RUN_MAX));
    if (head >= 0 && head < tail) {
      cuts.push({ from: head, to: tail, with: `Unexpected token ${REDACTED}` });
      continue;
    }
    if (text[tail - 1] !== '"') continue;
    const open = text.lastIndexOf('"', tail - 2);
    if (open >= 0 && tail - open <= 22 && V8_SPECIAL.has(text.slice(open, tail))) continue;
    // Not one of the four words: whatever is quoted here goes, up to 20 units back.
    cuts.push({ from: open >= 0 && tail - open <= 22 ? open : Math.max(0, tail - 22), to: tail, with: REDACTED });
  }
  for (const tail of occurrences(text, V8_OLD_TAIL)) {
    for (const units of [1, 2]) {
      const at = tail - units;
      if (at - V8_OLD_HEAD.length >= 0 && text.startsWith(V8_OLD_HEAD, at - V8_OLD_HEAD.length) && charUnits(text, at) === units) {
        cuts.push({ from: at, to: tail, with: REDACTED });
        break;
      }
    }
  }
  return cuts;
}

function jscCuts(text: string): Cut[] {
  const cuts: Cut[] = [];
  for (const at of occurrences(text, JSC_IDENTIFIER)) {
    const start = at + JSC_IDENTIFIER.length;
    const close = text.indexOf('"', start);
    // An identifier holds no quote; without a close in reach, cut all it could be.
    const end = close >= 0 && close - start <= JSC_IDENTIFIER_MAX ? close + 1 : Math.min(text.length, start + JSC_IDENTIFIER_MAX + 1);
    cuts.push({ from: start - 1, to: end, with: REDACTED });
  }
  for (const at of occurrences(text, JSC_TOKEN)) {
    const start = at + JSC_TOKEN.length;
    if (start >= text.length) continue;
    const units = charUnits(text, start);
    const end = text[start + units] === "'" ? start + units + 1 : start + units;
    cuts.push({ from: start - 1, to: end, with: REDACTED });
  }
  for (const at of occurrences(text, JSC_ESCAPE)) {
    const start = at + JSC_ESCAPE.length;
    if (start < text.length) cuts.push({ from: start, to: start + charUnits(text, start), with: REDACTED });
  }
  for (const tail of occurrences(text, JSC_UNICODE_TAIL)) {
    // `"\u` and four raw units, then the closing quote at `tail`: seven units back.
    cuts.push({ from: Math.max(0, tail - 7), to: tail + 1, with: REDACTED });
  }
  return cuts;
}

export function withoutParseExcerpt(text: string): string {
  if (!MARKERS.some((marker) => text.includes(marker))) return text;
  const cuts = [...v8Cuts(text), ...jscCuts(text)].sort((a, b) => a.from - b.from || b.to - a.to);
  let out = "";
  let from = 0;
  for (const cut of cuts) {
    if (cut.to <= from) continue;
    // An overlapping cut only reaches further; its words were written already.
    out += cut.from >= from ? text.slice(from, cut.from) + cut.with : "";
    from = cut.to;
  }
  return out + text.slice(from);
}

/** Whether a kept text may still quote what a parse failure saw (the scrub's filter). */
export function mayQuoteParseInput(text: string): boolean {
  return withoutParseExcerpt(text) !== text;
}

/** An error text as it is kept: never with the piece of input a parse failure quoted. */
export function keptErrorText<T extends string | null | undefined>(text: T): T {
  return (typeof text === "string" ? withoutParseExcerpt(text) : text) as T;
}

/** `LIKE` patterns (escape `\`) that find every kept text a template could have quoted into. */
export const PARSE_EXCERPT_LIKE: readonly string[] = MARKERS.map((marker) => `%${marker.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);

/** The index tables that keep an error text in `last_error`. */
export const KEPT_ERROR_TABLES = ["pim_state", "offline_queue", "workspace_queue", "workspace_comment_outbox", "workspace_publication"] as const;

interface ScrubDb {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<unknown>;
}

/**
 * Cuts what a parse failure quoted out of every error text the index keeps,
 * written by a version that kept the parser's words. A row changed meanwhile
 * is left to its writer (`AND last_error = ?`), which cuts anyway; a table that
 * does not exist is skipped. Returns how many texts it cut.
 */
export async function scrubKeptParseExcerpts(db: ScrubDb, tables: readonly string[] = KEPT_ERROR_TABLES): Promise<number> {
  const where = PARSE_EXCERPT_LIKE.map(() => "last_error LIKE ? ESCAPE '\\'").join(" OR ");
  let cut = 0;
  for (const table of tables) {
    let rows: Array<{ id: number; last_error: string }>;
    try {
      rows = await db.query<{ id: number; last_error: string }>(`SELECT rowid AS id, last_error FROM ${table} WHERE ${where}`, [...PARSE_EXCERPT_LIKE]);
    } catch {
      continue;
    }
    for (const row of rows) {
      const text = withoutParseExcerpt(row.last_error);
      if (text === row.last_error) continue;
      await db.execute(`UPDATE ${table} SET last_error = ? WHERE rowid = ? AND last_error = ?`, [text, row.id, row.last_error]);
      cut++;
    }
  }
  return cut;
}
