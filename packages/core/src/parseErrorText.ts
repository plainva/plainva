/**
 * The words of a JSON parse failure, without the piece of its input it quotes.
 *
 * `JSON.parse` names the text it choked on: V8 (Chromium, WebView2, the
 * Android WebView, Node) quotes a window of the input (`Unexpected token 'G',
 * ..."pass":Geheim-Pas"... is not valid JSON`), JavaScriptCore (WebKit on the
 * Mac, iOS and Linux) the offending word (`JSON Parse error: Unexpected
 * identifier "Geheim"`). For a stored secret that is the start of a password
 * or a token. The readers of a stored secret throw a fixed error instead
 * (`parseStoredSecret`); this is the second line, at the places where an
 * error's text is kept or shown (the diagnostics, `pim_state.last_error`),
 * so a parse site built later cannot bring the quoting back.
 *
 * What remains says what happened (a parse failure, which engine form); the
 * quoted piece, and the token character V8 names, become `[REDACTED]`.
 */
const REDACTED = "[REDACTED]";
const V8_TAIL = " is not valid JSON";
const V8_TOKEN = "Unexpected token";
const JSC_HEAD = "JSON Parse error: ";

/**
 * V8: `Unexpected token 'x', <excerpt> is not valid JSON` (the excerpt may hold
 * quotes), or without a token `"<input>" is not valid JSON`. Cut on the line,
 * from the token words (or the first quote) up to the tail.
 */
function cutV8(text: string): string {
  let out = "";
  let from = 0;
  for (let at = text.indexOf(V8_TAIL); at >= 0; at = text.indexOf(V8_TAIL, from)) {
    const lineStart = text.lastIndexOf("\n", at) + 1;
    const scanFrom = Math.max(lineStart, from);
    const segment = text.slice(scanFrom, at);
    const token = segment.indexOf(V8_TOKEN);
    const quote = segment.indexOf('"');
    const cutAt = token >= 0 ? token : quote >= 0 ? (segment.slice(Math.max(0, quote - 3), quote) === "..." ? quote - 3 : quote) : -1;
    const end = at + V8_TAIL.length;
    if (cutAt < 0) out += text.slice(from, end);
    else out += text.slice(from, scanFrom) + segment.slice(0, cutAt) + (token >= 0 ? `${V8_TOKEN} ${REDACTED}` : REDACTED) + V8_TAIL;
    from = end;
  }
  return out + text.slice(from);
}

/** JavaScriptCore: `JSON Parse error: <what> "<word>"` or `'<char>'`: the quoted piece goes. */
function cutJsc(text: string): string {
  let out = "";
  let from = 0;
  for (let at = text.indexOf(JSC_HEAD); at >= 0; at = text.indexOf(JSC_HEAD, from)) {
    const head = at + JSC_HEAD.length;
    const lineEnd = text.indexOf("\n", head) < 0 ? text.length : text.indexOf("\n", head);
    const rest = text.slice(head, lineEnd);
    const quotes = [rest.indexOf('"'), rest.indexOf("'")].filter((i) => i >= 0);
    if (quotes.length === 0) {
      out += text.slice(from, lineEnd);
      from = lineEnd;
      continue;
    }
    const open = Math.min(...quotes);
    const close = rest.indexOf(rest[open], open + 1);
    const words = rest.slice(0, open).trimEnd();
    out += text.slice(from, head) + `${words} ${REDACTED}`;
    from = close < 0 ? lineEnd : head + close + 1;
  }
  return out + text.slice(from);
}

export function withoutParseExcerpt(text: string): string {
  if (!text.includes("JSON")) return text;
  return cutJsc(cutV8(text));
}

/** Whether a kept text may still quote what a parse failure saw (the start-up scrub's filter). */
export function mayQuoteParseInput(text: string): boolean {
  return withoutParseExcerpt(text) !== text;
}
