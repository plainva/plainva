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
const JSC_TOKEN = "Unrecognized token '";
const JSC_ESCAPE = "Invalid escape character ";
const JSC_UNICODE_TAIL = '" is not a valid unicode escape';
/**
 * The same message from its head: WebKit puts its words in front of every
 * JSON failure, so a text shortened before its tail (review F-A2) still has
 * `"\u` and the four raw units after them.
 */
const JSC_UNICODE_HEAD = 'Parse error: "\\u';

/** Text a quoting template always carries: what is not here quotes nothing. */
// The V8 head counts on its own: a text shortened before it was cut keeps it without its tail.
const MARKERS = [V8_TAIL, V8_TOKEN, V8_OLD_TAIL, JSC_IDENTIFIER, JSC_TOKEN, JSC_ESCAPE, JSC_UNICODE_TAIL, JSC_UNICODE_HEAD];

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

/**
 * After V8's token words: the one character (a code point), then `', "` or
 * `', ..."`, or the text ends on the way there. A script error always closes
 * its quote and never goes on with `', `; only a text that ends right after
 * `'G'` reads the same as one and keeps that one character.
 */
const V8_HEAD_FORM = /^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S])(?:$|', (?:"|\.\.\.")|',(?: \.{0,3})?$)/;

/** Where the excerpt's opening quote of the head at `head` stands, or -1 when the head has not V8's form. */
function excerptQuoteAt(text: string, head: number): number {
  const after = head + V8_TOKEN.length;
  if (after >= text.length) return -1;
  const at = after + charUnits(text, after);
  if (text.startsWith(`', "`, at)) return at + 3;
  if (text.startsWith(`', ..."`, at)) return at + 6;
  return -1;
}

/**
 * Whether the tail at `tail` closes the excerpt of the head at `head`: the
 * excerpt's closing quote stands right before it (`"` or `"...`), after the
 * opening one. A tail inside the excerpt (its raw input may hold the words) of
 * a message shortened before its own tail does not (review F5).
 */
function closesExcerpt(text: string, head: number, tail: number): boolean {
  const open = excerptQuoteAt(text, head);
  if (open < 0) return true;
  if (text[tail - 1] === '"' && tail - 1 > open) return true;
  return text.slice(tail - 4, tail) === '"...' && tail - 4 > open;
}

function v8Cuts(text: string): Cut[] {
  const cuts: Cut[] = [];
  for (const tail of occurrences(text, V8_TAIL)) {
    // From the FIRST token words in reach, across lines: the excerpt is raw
    // and may itself hold the words or a line break.
    // Searched in reach only: a search to the end of the text per tail made a
    // long text quadratic (a cut text has no head left, so every tail walked
    // the rest of it).
    const reach = Math.max(0, tail - V8_RUN_MAX);
    const inReach = text.slice(reach, tail).indexOf(V8_TOKEN);
    const head = inReach < 0 ? -1 : reach + inReach;
    if (head >= 0) {
      // A tail in the excerpt of a shortened message is no end (review F5):
      // the message's own tail later in reach cuts, or the head counts as one
      // without its tail below.
      if (!closesExcerpt(text, head, tail)) continue;
      cuts.push({ from: head, to: tail, with: `Unexpected token ${REDACTED}` });
      continue;
    }
    // Without a head: `"…"` or `..."…"...` right before the tail (review B2:
    // the second spelling stayed whole).
    const close = text[tail - 1] === '"' ? tail - 1 : text.slice(tail - 4, tail) === '"...' ? tail - 4 : -1;
    if (close < 0) continue;
    const open = close > 0 ? text.lastIndexOf('"', close - 1) : -1;
    const quoted = open >= 0 && close - open <= 21;
    if (quoted && close === tail - 1 && V8_SPECIAL.has(text.slice(open, tail))) continue;
    // Not one of the four words: whatever is quoted here goes, up to 20 units back.
    cuts.push({ from: quoted ? open : Math.max(0, close - 21), to: tail, with: REDACTED });
  }
  // A head whose tail was cut off (a sink that shortened the text first, a
  // first line of a message whose excerpt held a line break): everything a run
  // could hold after it goes, across lines, up to the end of the text.
  // The tail cuts stand in the order of their tails; heads come in order too,
  // so one walk over them says which head a cut covers.
  // A head inside the run of another reaches as far as its own run: cut off
  // in the middle, its excerpt would stand behind the cut (review of F5).
  const tailCuts = cuts.slice().sort((a, b) => a.from - b.from);
  let reachedTo = 0, runTo = 0, next = 0;
  for (const head of occurrences(text, V8_TOKEN)) {
    while (next < tailCuts.length && tailCuts[next]!.from <= head) reachedTo = Math.max(reachedTo, tailCuts[next++]!.to);
    if (head < reachedTo) continue;
    // Only V8's own form counts: one character, then its excerpt. A script
    // error names a token (`Unexpected token '<'`, `'export'`) and quotes no
    // input; JavaScriptCore's fixed `Unexpected token '}'` neither.
    if (!V8_HEAD_FORM.test(text.slice(head + V8_TOKEN.length, head + V8_TOKEN.length + 9))) continue;
    const to = Math.min(text.length, head + V8_RUN_MAX + V8_TAIL.length);
    if (to <= runTo) continue;
    cuts.push({ from: head, to, with: `Unexpected token ${REDACTED}` });
    runTo = to;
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
    // An identifier holds no quote, so the next one closes it; without one (a
    // text shortened before it was cut), everything after the head goes.
    const end = close >= 0 ? close + 1 : text.length;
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
    // The marker stays, so a cut text must not be cut again (review K1: each
    // pass took the placeholder's "[" and the text grew by nine units).
    if (start < text.length && !text.startsWith(REDACTED, start)) cuts.push({ from: start, to: start + charUnits(text, start), with: REDACTED });
  }
  for (const tail of occurrences(text, JSC_UNICODE_TAIL)) {
    // `"\u` and four raw units, then the closing quote at `tail`: seven units back.
    cuts.push({ from: Math.max(0, tail - 7), to: tail + 1, with: REDACTED });
  }
  for (const at of occurrences(text, JSC_UNICODE_HEAD)) {
    // From the opening quote: `"\u`, four raw units and the closing quote, or
    // what is left of them in a shortened text.
    const start = at + JSC_UNICODE_HEAD.length - 3;
    cuts.push({ from: start, to: Math.min(text.length, start + 8), with: REDACTED });
  }
  return cuts;
}

/**
 * Every cut a text needs, as one value: cutting it again changes nothing
 * (review K1). Readers and saves cut what they keep, again and again; one
 * pass can leave a marker with a piece the next pass cuts (markers inside
 * other markers, JavaScriptCore's escape form, which keeps its marker), so
 * the passes run until the text stands. A pass may make the text longer (one
 * to three units become the placeholder), but every marker it cuts is still
 * afterwards, so each pass retires at least one and they cannot go round.
 */
export function withoutParseExcerpt(text: string): string {
  let current = text;
  for (let pass = 0; pass <= CUT_PASSES_MAX; pass++) {
    const next = cutOnce(current);
    if (next === current) return current;
    current = next;
  }
  // A text built to keep cutting (thousands of heads before thousands of
  // tails: each pass brings a few more heads in reach of a tail) does not
  // stand within the passes. It loses everything from its first marker:
  // what is left holds no marker, so it stands.
  return withoutMarkersFrom(current);
}

/** Passes before a text stands; a real message needs one or two. */
const CUT_PASSES_MAX = 16;

function withoutMarkersFrom(text: string): string {
  let first = text.length;
  for (const marker of MARKERS) {
    const at = text.indexOf(marker);
    if (at >= 0 && at < first) first = at;
  }
  return text.slice(0, first) + REDACTED;
}

function cutOnce(text: string): string {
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

/**
 * Fields of a workspace's state that a server gave and that are compared byte
 * for byte, never shown: they are kept as they came (review F-C1: a cut
 * `remoteHeadEtag` made every compare-and-swap fail).
 */
export const WORKSPACE_META_VERBATIM: ReadonlySet<string> = new Set(["remoteHeadEtag"]);

/**
 * A stored value (a status, a workspace's state) with every string in it cut:
 * the error texts it carries, under whatever name, never with the piece a
 * parse failure quoted. A field named in `verbatim` keeps its value, at any
 * depth. Returns the same object when nothing changed.
 */
export function keptStrings<T>(value: T, verbatim?: ReadonlySet<string>): T {
  if (typeof value === "string") return withoutParseExcerpt(value) as T;
  if (Array.isArray(value)) {
    const next = value.map((item) => keptStrings(item, verbatim));
    return (next.some((item, i) => item !== value[i]) ? next : value) as T;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      next[key] = verbatim?.has(key) ? item : keptStrings(item, verbatim);
      if (next[key] !== item) changed = true;
    }
    return (changed ? next : value) as T;
  }
  return value;
}

/** `LIKE` patterns (escape `\`) that find a template in a text; in a JSON text, its escaped spelling. */
function likePatterns(json: boolean): string[] {
  return MARKERS.map((marker) => (json ? JSON.stringify(marker).slice(1, -1) : marker)).map((marker) => `%${marker.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
}

/** Where the index keeps a text a failure wrote; `json` columns hold a serialized value. */
export const KEPT_ERROR_COLUMNS: ReadonlyArray<{ table: string; column: string; json?: true; verbatim?: ReadonlySet<string> }> = [
  { table: "pim_state", column: "last_error" },
  { table: "offline_queue", column: "last_error" },
  { table: "workspace_queue", column: "last_error" },
  { table: "workspace_comment_outbox", column: "last_error" },
  { table: "workspace_publication", column: "last_error" },
  { table: "workspace_quarantine", column: "reason" },
  { table: "workspace_quarantine", column: "details_json", json: true },
  { table: "workspace_meta", column: "state_json", json: true, verbatim: WORKSPACE_META_VERBATIM },
];

/** The tables with a `last_error` column (the cache of the calendar, the queues). */
export const KEPT_ERROR_TABLES = KEPT_ERROR_COLUMNS.filter((c) => c.column === "last_error").map((c) => c.table);

interface ScrubDb {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<unknown>;
  /** Several statements in one trip (`SqlStatements.runBatch`: one IPC call on the desktop). */
  runBatch?(statements: Array<{ sql: string; params?: unknown[] }>): Promise<unknown>;
}

function cutStored(text: string, json: boolean, verbatim?: ReadonlySet<string>): string {
  if (!json) return withoutParseExcerpt(text);
  try {
    const value: unknown = JSON.parse(text);
    const kept = keptStrings(value, verbatim);
    return kept === value ? text : JSON.stringify(kept);
  } catch {
    // A JSON text that does not parse any more (review F-D1) is cut as text: it
    // reads no worse than it already does, and it stops quoting.
    return withoutParseExcerpt(text);
  }
}

/**
 * Cuts what a parse failure quoted out of every text the index keeps from a
 * failure (`KEPT_ERROR_COLUMNS`), written by a version that kept the parser's
 * words. All of a table's changes go in one trip where the adapter can batch
 * them. A row changed meanwhile is left to its writer (`AND <column> = ?`),
 * which cuts anyway; a table that does not exist is skipped. Returns how many
 * texts it cut.
 */
export async function scrubKeptParseExcerpts(db: ScrubDb, tables?: readonly string[]): Promise<number> {
  let cut = 0;
  for (const { table, column, json, verbatim } of KEPT_ERROR_COLUMNS) {
    if (tables && !tables.includes(table)) continue;
    const patterns = likePatterns(json === true);
    const where = patterns.map(() => `${column} LIKE ? ESCAPE '\\'`).join(" OR ");
    let rows: Array<{ id: number; text: string }>;
    try {
      rows = await db.query<{ id: number; text: string }>(`SELECT rowid AS id, ${column} AS text FROM ${table} WHERE ${where}`, patterns);
    } catch {
      continue;
    }
    const statements: Array<{ sql: string; params: unknown[] }> = [];
    for (const row of rows) {
      const text = cutStored(row.text, json === true, verbatim);
      if (text === row.text) continue;
      statements.push({ sql: `UPDATE ${table} SET ${column} = ? WHERE rowid = ? AND ${column} = ?`, params: [text, row.id, row.text] });
    }
    if (statements.length === 0) continue;
    // One trip where the adapter batches. None of these tables carries a
    // trigger, and no column a statement sets has a constraint a cut string
    // could break, so no single row is known to fail for good; should one,
    // a batch is all or nothing, and the column would stay uncut on every
    // open. So a batch that throws falls back to one statement per row, and a
    // row that still fails is left for the next open, not the others with it.
    let batched = false;
    if (db.runBatch) {
      try {
        await db.runBatch(statements);
        batched = true;
      } catch {
        batched = false;
      }
    }
    if (batched) {
      cut += statements.length;
      continue;
    }
    for (const statement of statements) {
      try {
        await db.execute(statement.sql, statement.params);
        cut++;
      } catch {
        // left for the next open
      }
    }
  }
  return cut;
}
