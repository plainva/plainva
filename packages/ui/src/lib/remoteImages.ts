import { forEachReadPiece, inBoundedRanges, parseMarkdownAst, parseMarkdownTree, READER_READING, readAsTextParts, wikiLinkShapes, type BoundedRange, type MarkdownTreeNode } from "@plainva/core";
import { findMediaEmbeds } from "./imageTarget";

/**
 * A picture from the web, written into a note by someone else, made a link —
 * the ONE rule for text Plainva writes into a note from a message: the filed
 * mail and the reply note (open-items plan 3.79, decision E1 of the
 * bug-clearing plan).
 *
 * The editor and the reading view load a picture a note embeds from the web:
 * that is what `![x](https://…)` is for in a note a person writes (checked in
 * a real browser, `apps/desktop/e2e/parse-budget.spec.ts`). The text of a
 * message is the sender's. Written into a note unchanged, a picture in it is
 * fetched each time the note is opened — and the sender learns when, the very
 * thing the mail reader blocks pictures for. So every picture with an address
 * on the web becomes a link to the same address: `[x](https://…)`, and one
 * without words `[https://…](https://…)`. It reads as before and is one click away;
 * nothing is fetched by opening the note. Everything else in the text — lists,
 * quotes, links, a picture from the vault — stays as the sender wrote it.
 *
 * A picture is found the way EACH of the two loads it: the editor's finder
 * (`findMediaEmbeds`: `![x](…)` and `![[…]]`) and the reading view's parser
 * (`![x](…)`, `![x][label]` with its definition). Removing a `!` can make
 * another picture of the one behind it (`!![x](…)`), so the text is read
 * again until nothing is left to change.
 *
 * A very large text is read as the note's readers read it (`readAsTextParts`):
 * a block the note's budget reads as text is read in pieces, so that a picture
 * in its code stays as it is, as one in code anywhere else (review of L14,
 * round three: a code block read as text lost the `!` of a picture in it). A
 * part that is not read at all (a paragraph over its budget, a block too heavy
 * for a piece) cannot be told from code, and whether it is read depends on the
 * device that files the mail: what one device leaves unread, another reads and
 * shows, and the note may be shortened later (review of L14, round four: a mail
 * thread filed on the phone kept its tracking picture, and the desktop loaded
 * it on opening). So a picture from the web is never left there: every one the
 * editor's finder finds is made a link, and so is every reference picture
 * (`![x][label]`, `![x][]`, `![x]`) where the text holds a `]:` a definition
 * may end with — in doubt, a `!` less in quoted code is the lesser harm. The
 * text of a message is not yet a file of the user's.
 */
export function defuseRemoteImages(markdown: string): string {
  let text = markdown;
  // Each round removes at least one `!`, so this ends; the bound is for a text no person writes.
  for (let round = 0; round < 64; round++) {
    const edits = remoteImageEdits(text);
    if (edits.length === 0) return text;
    text = applyEdits(text, edits);
  }
  // Still more: every `![` is written so that no reader takes it for a picture.
  return text.split("![").join("!\\[");
}

/** An address a picture would be fetched from: any scheme but `data:`, or one that starts with `//`. */
export function isRemoteImageAddress(address: string): boolean {
  const trimmed = address.trim();
  if (trimmed.startsWith("//")) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  return scheme !== null && scheme[1].toLowerCase() !== "data";
}

interface Edit {
  from: number;
  to: number;
  insert: string;
}

/**
 * A link that reads as its address, `[address](address)`, for a picture
 * without words; nothing where the address holds a blank or an angle bracket.
 * Its words are escaped so that nothing in the address reads as Markdown; a
 * destination with a parenthesis goes in angle brackets.
 */
function linkTo(address: string): string | null {
  if (/[\s<>]/.test(address)) return null;
  const words = address.replace(/[\\[\]*_`~]/g, (ch) => `\\${ch}`);
  return `[${words}](${/[()]/.test(address) ? `<${address}>` : address})`;
}

interface PictureNode extends MarkdownTreeNode {
  alt?: string | null;
  identifier?: string;
}

function remoteImageEdits(text: string): Edit[] {
  const edits: Edit[] = [];
  const removeBang = (at: number) => {
    if (text[at] === "!") edits.push({ from: at, to: at + 1, insert: "" });
  };
  // The note's tree, and the pieces of what its budget reads as text, as the index reads them.
  const parts = readAsTextParts(text);
  const trees = [parseMarkdownTree(text) as PictureNode];
  forEachReadPiece(text, parts, { places: true }, (piece) => trees.push(piece as PictureNode));
  // The editor's finder. It draws nothing in code, nor behind a backslash.
  const code: Array<[number, number]> = [];
  const visit: PictureNode[] = [...trees];
  for (let node = visit.pop(); node; node = visit.pop()) {
    if ((node.type === "code" || node.type === "inlineCode") && node.position) code.push([node.position.start.offset, node.position.end.offset]);
    for (const child of node.children ?? []) visit.push(child as PictureNode);
  }
  // In what is not read, nothing is known to be code: only a backslash keeps a picture as it is written there.
  const literal = (at: number) => {
    let slashes = 0;
    while (text[at - 1 - slashes] === "\\") slashes++;
    return slashes % 2 === 1 || code.some(([from, to]) => at >= from && at < to);
  };
  for (const embed of findMediaEmbeds(text)) {
    if (!isRemoteImageAddress(embed.target) || literal(embed.start)) continue;
    const link = embed.syntax === "wiki" ? linkTo(embed.target) : null;
    if (link) edits.push({ from: embed.start, to: embed.end, insert: link });
    else removeBang(embed.start);
  }
  // In what is not read, every picture sign is made harmless, but where its own reading shows a target that is no
  // address on the web (review of the note's budget, round five: seven spellings of a picture the reading view loads
  // were not found by a search for them). The proof, not the spelling, decides.
  if (parts.unread.length > 0) {
    const kept = picturesNotFromTheWeb(text, parts.unread, literal);
    for (const range of parts.unread) {
      for (let at = text.indexOf("![", range.from); at >= 0 && at < range.to; at = text.indexOf("![", at + 1)) {
        if (!literal(at) && !kept.has(at)) removeBang(at);
      }
    }
  }
  // The reading view's parser, with the definitions a reference picture reads its address from.
  const definitions = new Map<string, string>();
  const pictures: Array<{ node: PictureNode; address: string | undefined }> = [];
  const open: PictureNode[] = [...trees];
  for (let node = open.pop(); node; node = open.pop()) {
    if (node.type === "definition" && node.identifier !== undefined && node.url !== undefined && !definitions.has(node.identifier)) {
      definitions.set(node.identifier, node.url);
    }
    if (node.type === "image") pictures.push({ node, address: node.url });
    if (node.type === "imageReference") pictures.push({ node, address: undefined });
    for (const child of node.children ?? []) open.push(child as PictureNode);
  }
  for (const { node, address: own } of pictures) {
    const address = own ?? (node.identifier !== undefined ? definitions.get(node.identifier) : undefined);
    const from = node.position?.start.offset;
    const to = node.position?.end.offset;
    if (address === undefined || from === undefined || to === undefined || !isRemoteImageAddress(address) || inBoundedRanges(parts.unread, from)) continue;
    const link = node.alt ? null : linkTo(address);
    if (link) edits.push({ from, to, insert: link });
    else removeBang(from);
  }
  return edits;
}

/** The most a picture's own reading takes (`picturesNotFromTheWeb`): a longer one is not shown to be harmless. */
const PICTURE_CHARS = 8_192;
const PICTURE_LINES = 8;
/** What one parse of pictures holds at most, so that it stays small beside the note the caller holds. */
const PICTURES_A_PARSE = 200;
const PICTURE_PARSE_CHARS = 65_536;

/**
 * The `![` in `ranges` whose picture is shown to come from no address on the
 * web: read on its own by the reading view's parser — from its `!` to the
 * first blank line, the markers at each line's start left out — it is a
 * picture there and its target is no such address (`isRemoteImageAddress`). A wiki
 * embed (`![[…]]`) by the target its construct reads (`wikiLinkShapes`).
 * Whatever the parse in its place makes of the same signs, it reads no other
 * address from them: a picture there that is shown to be harmless here is
 * harmless, and every other one loses its `!`.
 */
function picturesNotFromTheWeb(text: string, ranges: readonly BoundedRange[], literal: (at: number) => boolean): Set<number> {
  const kept = new Set<number>();
  const own: Array<{ at: number; text: string; lines: number }> = [];
  for (const range of ranges) {
    for (let at = text.indexOf("![", range.from); at >= 0 && at < range.to; at = text.indexOf("![", at + 1)) {
      if (literal(at)) continue;
      if (text.startsWith("[[", at + 1)) {
        const lineEnd = text.slice(at, Math.min(text.length, at + PICTURE_CHARS)).search(/[\r\n]/);
        const shape = wikiLinkShapes(text, at + 1, lineEnd < 0 ? Math.min(text.length, at + PICTURE_CHARS) : at + lineEnd)[0];
        if (shape?.at === at + 1 && !isRemoteImageAddress(shape.target)) kept.add(at);
        continue;
      }
      const lines = text.slice(at, Math.min(text.length, at + PICTURE_CHARS)).split(/\r\n|\r|\n/).slice(0, PICTURE_LINES);
      const blank = lines.findIndex((line, k) => k > 0 && line.trim().replace(/^(?:>[ \t]?)+/, "").trim() === "");
      const taken = (blank < 0 ? lines : lines.slice(0, blank)).map((line, k) => (k === 0 ? line : line.replace(/^[ \t]*(?:>[ \t]?)*/, "")));
      own.push({ at, text: taken.join("\n"), lines: taken.length });
    }
  }
  for (let from = 0; from < own.length; ) {
    let to = from;
    let chars = 0;
    while (to < own.length && to - from < PICTURES_A_PARSE && (to === from || chars + own[to].text.length <= PICTURE_PARSE_CHARS)) chars += own[to++].text.length + 2;
    const group = own.slice(from, to);
    // Each picture on lines of its own, a blank line between: the line a picture starts on says which one it is.
    const startLine = new Map<number, number>();
    let line = 1;
    for (const [k, picture] of group.entries()) {
      startLine.set(line, k);
      line += picture.lines + 1;
    }
    const visit: PictureNode[] = [parseMarkdownAst(group.map((picture) => picture.text).join("\n\n"), { reading: { ...READER_READING, notes: false } }) as unknown as PictureNode];
    for (let node = visit.pop(); node; node = visit.pop()) {
      const start = node.position?.start;
      const k = start && start.column === 1 ? startLine.get(start.line) : undefined;
      if (node.type === "image" && k !== undefined && typeof node.url === "string" && !isRemoteImageAddress(node.url)) kept.add(group[k].at);
      for (const child of node.children ?? []) visit.push(child as PictureNode);
    }
    from = to;
  }
  return kept;
}

/** Applies edits in text order; an edit that overlaps one before it waits for the next round. */
function applyEdits(text: string, edits: Edit[]): string {
  edits.sort((a, b) => a.from - b.from || b.to - a.to);
  let out = "";
  let at = 0;
  for (const edit of edits) {
    if (edit.from < at) continue;
    out += text.slice(at, edit.from) + edit.insert;
    at = edit.to;
  }
  return out + text.slice(at);
}
