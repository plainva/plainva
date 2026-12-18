/**
 * The micromark parsers of the block stage (`blockStage.ts`), one per reading, made once for the session: micromark
 * combines its constructs anew for every parser, and the stage reads many windows.
 *
 * What a parse keeps of its document is the definitions it saw (`defined`), the footnote labels GFM enters
 * (`gfmFootnotes`) and the lines it read as lazy (`lazy`). The lazy lines decide what a window reads (indented code
 * does not begin on a lazy line, a setext underline or HTML in a quote reads by them): they are set back here, before
 * each document. The labels decide nothing the stage reads — a call `[^a]` or `[a]` is read in the inline stage
 * only, which the stage does not run — but GFM searches its list at every footnote definition: the stage lets them
 * go as soon as a window is read (`readWindow`), and a parser handed out here holds what the last window left, which
 * is none unless its read threw.
 *
 * The footnote labels were not let go until the hunt of seed 822017 (2026-12-17): the list grew over every window,
 * scan and note of the session, and each footnote definition searched it whole (`defined.includes` in GFM's
 * `labelAfter`) — 17 % of a scan of 80 MB of note, and the scan grew faster than the note.
 */
import { parse } from "micromark";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified, type PluggableList } from "unified";
import type { BlockReading } from "./blockStage.js";
import { remarkWikiLinks } from "./wikiLinkSyntax.js";

/** A parser of the stage: micromark's, and the footnote labels GFM's extension enters on it. */
export type StageParser = ReturnType<typeof parse> & { gfmFootnotes?: string[] };

const extensionsOf = new Map<string, unknown[]>();

/** The micromark extensions of the parse `reading` stands for, and of a window behind the note's start (no properties block). */
function extensions(reading: BlockReading, first: boolean): unknown[] {
  const properties = reading.properties && first;
  const key = `${reading.tables} ${properties}`;
  let found = extensionsOf.get(key);
  if (!found) {
    const plugins: PluggableList = [];
    if (reading.tables) plugins.push(remarkGfm);
    if (properties) plugins.push([remarkFrontmatter, ["yaml"]]);
    if (reading.tables || reading.properties) plugins.push(remarkWikiLinks);
    const processor = unified().use(remarkParse).use(plugins);
    processor.freeze();
    found = ((processor.data() as { micromarkExtensions?: unknown[] }).micromarkExtensions ?? []).slice();
    extensionsOf.set(key, found);
  }
  return found;
}

const parsers = new Map<string, StageParser>();

/** The stage's parser for `reading` (`first`: the window at the note's start), its lazy lines set back for a new document. */
export function parserFor(reading: BlockReading, first: boolean): StageParser {
  const key = `${reading.tables} ${reading.properties && first}`;
  let parser = parsers.get(key);
  if (!parser) {
    parser = parse({ extensions: extensions(reading, first) as never });
    parsers.set(key, parser);
  }
  parser.lazy = {};
  return parser;
}
