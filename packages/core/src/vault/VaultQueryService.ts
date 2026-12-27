import { trimEndChars } from "../textScan.js";
import { IDatabaseAdapter } from "../db/IDatabaseAdapter.js";
import { applySortRules, buildFilterNodePredicate, filterNeedsTags, isSourceFilter, isWholeVaultFolder, normalizeSortRules, parseDatabaseSourceFilter } from "./databaseQueryHelpers.js";
import { normalizeDatabaseMetadata } from "./databaseMetadata.js";
import { getPlainvaMeta, PLAINVA_NAMESPACE_KEY } from "../metadata.js";
import { isReservedOkfName } from "../okf-conversion.js";
import { escapeLikePrefix } from "./VaultIndexer.js";
import { ftsPhrase, isEmptySearchQuery, parseSearchQuery, SNIPPET_MARK_END, SNIPPET_MARK_START, type ParsedSearchQuery } from "./ftsQuery.js";
import { formatTaskProgress, scanTasks, taskProgressOf, type ScannedTask } from "./taskScan.js";

/** Whether any view of the config renders `file.tasks`: a board (its cards
 * carry the checklist progress) or a view whose column order names it. */
/** True when a view shows the `file.tags` column or sorts by it — then the rows need their tags. */
function viewReadsTags(config: any): boolean {
  const views: any[] = Array.isArray(config?.views) ? config.views : [];
  return views.some((v) =>
    (Array.isArray(v?.order) && v.order.includes("file.tags")) ||
    (Array.isArray(v?.sort) && v.sort.some((s: any) => s && (s.property ?? s.field) === "file.tags")));
}

function needsTaskProgress(config: any): boolean {
  const views: any[] = Array.isArray(config?.views) ? config.views : [];
  return views.some((v) => v?.type === "board" || (Array.isArray(v?.order) && v.order.includes("file.tasks")));
}
import { findMatchesInText, type FindReplaceOptions, type TextMatch } from "./findReplace.js";
import { contentHasTag } from "./renameTag.js";
import { readFrontmatterPath } from "../frontmatter-surgical.js";
import { likeAnySpelling } from "../db/likeEscape.js";
import { FILE_AND_FULL_TEXT_ROW, fullTextRowOf, FULL_TEXT_ROW_IS_FILED } from "../db/fullTextRows.js";
import { noteTasksRowCounts, tasksOfRow } from "../db/noteTasks.js";
import { buildLinkTargetIndex, linkFilesNamed, linkTargetName, noteLinkResolver, resolveLinkRow, resolveLinkTargetIndexed, resolveMarkdownTargetIndexed, resolveNotePathIndexed, type LinkCorpusFile, type LinkTargetIndex, type MarkdownLinkAnswer } from "./LinkResolver.js";
import { buildLinkNameIndex, filesALinkCouldMean, type LinkNameIndex } from "../withholding/linkNames.js";
import { mayHoldAWithheldLink, redactDeniedLinksIn } from "../withholding/links.js";
import type { LinkRule } from "../ai/chat.js";
import { ReaderView } from "../withholding/readerView.js";
import { aggregateRollup, normalizeRollup, wikiLinkTarget, type RollupSpec } from "./rollup.js";
import { BlockMemo, cutToKeys, linkTargetsOfBlock, PROPERTIES_AS_HELD, PROPERTIES_WITHHELD, propertiesBlockOf, propertiesInView, tagsInView, tagsNeedTheText, withValuesAsWritten, type PropertiesView } from "./propertiesInView.js";
import { frontmatterSpan } from "../frontmatter-block.js";
import { findSearchOccurrences, markSearchMatches, type SearchOccurrence } from "./searchOccurrences.js";
import { hasSpacelessText, spacelessRetrievalTerms } from "./spacelessText.js";
import { decodeIndexedProperty } from "./indexedProperty.js";
import { EDITED_AT_SQL } from "./editedAt.js";
import { isHiddenPath, visiblePathSql } from "./internalPath.js";
import { splitJournalStamp } from "../journal.js";

export { EDITED_AT_SQL };

export interface FileRecord {
  id: string;
  path: string;
  title: string;
  mtime_local: number;
  size_bytes: number;
}

export interface SearchResult extends FileRecord {
  occurrence?: SearchOccurrence;
  /** Requested only by the bounded occurrence reader, never returned to a UI. */
  sourceContent?: string;
  /** Content excerpt with SNIPPET_MARK sentinels around matches; null when
   *  the query had no text terms (pure path:/tag: search). */
  snippet?: string | null;
  /** Title with SNIPPET_MARK sentinels when the match hit the title — the UI
   *  uses this both for highlighting and to group "file name" hits. */
  titleHighlighted?: string | null;
  /** What found the hit when search by meaning takes part (plan KI-Harness P2a-4): the badge on the row. */
  found?: "words" | "meaning" | "both";
}

/**
 * The order of search hits (finding 2026-09-19). Relevance was the only one;
 * a reader looking for "the note I changed yesterday" had no way to say so.
 * The order is part of the QUERY, not a client-side shuffle: hits arrive page
 * by page, and a page sorted after the fact would reorder under the reader's
 * eyes with every "load more".
 */
export type SearchOrderKey = "relevance" | "modified" | "title" | "path";
export interface SearchOrder {
  key: SearchOrderKey;
  dir: "asc" | "desc";
}

/** The cursor's word for an order — a page belongs to the order it was cut from. */
export function searchOrderId(order: SearchOrder | null | undefined): string {
  return !order || order.key === "relevance" ? "relevance" : `${order.key}:${order.dir}`;
}

export interface SearchPageCursor {
  query: string;
  noteOffset: number;
  from: number;
  path?: string;
  mtime?: number;
  /** `searchOrderId` of the order this cursor continues; absent = relevance (cursors from before the option). */
  order?: string;
}
export interface SearchPage { hits: SearchResult[]; next: SearchPageCursor | null }

/**
 * The SQL of a query's operators on `files f`: excluded words, `path:` and
 * `-path:`, `tag:` and `-tag:` (nested tags count). One definition for the
 * full-text search and for the filter search by meaning goes through.
 */
function operatorClauses(parsed: ParsedSearchQuery): { where: string[]; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  if (parsed.notMatch !== null) {
    // By the number the file names and its path (index format 9), as every
    // reader: a row an older build left never excludes a note it is not.
    where.push(`(${fullTextRowOf("f")}, f.path) NOT IN (SELECT rowid, path FROM fts_notes WHERE fts_notes MATCH ?)`);
    params.push(parsed.notMatch);
  }
  for (const p of parsed.paths) {
    where.push(`instr(lower(f.path), ?) > 0`);
    params.push(p);
  }
  for (const p of parsed.notPaths) {
    where.push(`instr(lower(f.path), ?) = 0`);
    params.push(p);
  }
  const escapeLike = (s: string) => s.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
  for (const tag of parsed.tags) {
    if (tag.endsWith("/*")) {
      const prefix = tag.slice(0, -2);
      where.push(`EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND t.tag LIKE ? ESCAPE '\\')`);
      params.push(`${escapeLike(prefix)}/%`);
    } else if (tag.endsWith("*")) {
      const prefix = tag.slice(0, -1);
      where.push(`EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND t.tag LIKE ? ESCAPE '\\')`);
      params.push(`${escapeLike(prefix)}%`);
    } else {
      where.push(`EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))`);
      params.push(tag, `${escapeLike(tag)}/%`);
    }
  }
  for (const tag of parsed.notTags) {
    if (tag.endsWith("/*")) {
      const prefix = tag.slice(0, -2);
      where.push(`NOT EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND t.tag LIKE ? ESCAPE '\\')`);
      params.push(`${escapeLike(prefix)}/%`);
    } else if (tag.endsWith("*")) {
      const prefix = tag.slice(0, -1);
      where.push(`NOT EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND t.tag LIKE ? ESCAPE '\\')`);
      params.push(`${escapeLike(prefix)}%`);
    } else {
      where.push(`NOT EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND (t.tag = ? OR t.tag LIKE ? ESCAPE '\\'))`);
      params.push(tag, `${escapeLike(tag)}/%`);
    }
  }
  return { where, params };
}

/**
 * A note's provider-task anchor as the index knows it.
 *
 * `account` is the LOCAL account id and only present on anchors written before
 * the reconnect fix — it changes on every reconnect and must never decide a
 * match. `provider` and `identity` are the stable pair that replaced it; both
 * stay optional because CalDAV has no profile to verify an identity against.
 */
export interface TaskAnchorRecord {
  path: string;
  uid: string;
  list: string;
  /** Legacy, tolerated on read, never compared. */
  account?: string;
  provider?: string;
  identity?: string;
  ctime: number | null;
}

// The pre-filter of the backlinks; the pickers above the core narrow a list of names with it too.
export { likeAnySpelling };

/** How many rows of the link list one slice of `linkTargetsNamed`'s pass reads: a few milliseconds' work. */
const LINK_PASS_SLICE = 5000;

/** A file as the link rule reads it from the index (`VaultQueryService.linkTargets`). */
export interface LinkTargetRow {
  path: string;
  /** For a note the `title` of its properties, else its file's name without `.md`; for any other file its name. */
  title: string | null;
  /** `attachment` for everything that is no note — a `.base` database among them. */
  mode: string | null;
}

export interface LinkRecord {
  source_path: string;
  /** The linking note's indexed title and modification time — what a backlink list names and sorts its rows by. */
  source_title?: string | null;
  source_mtime?: number | null;
  target_path: string;
  link_type: string;
  anchor?: string | null;
  line_number?: number | null;
  /** Frontmatter key the link came from; null/undefined = body link. */
  property_key?: string | null;
}

export interface RelationSource {
  path: string;
  title: string;
}

/** One incoming frontmatter-property link onto a target note (any key). */
export interface IncomingRelationRef {
  path: string;
  title: string;
  propertyKey: string;
}

/** One task checkbox found anywhere in the vault, with the note it lives in. */
export interface TaskRecord extends ScannedTask {
  path: string;
  title: string;
  /** True when the note opts out of task aggregation (`plainva.tasks: false`
   * in its frontmatter) — the view hides these by default. */
  excluded: boolean;
  /**
   * The journal stamp in front of the text (`- [ ] 10:15 Call Anna`) — the
   * time of the entry, not part of the task's name (`taskNameText`). Only for
   * a checkbox in a daily note, where the journal writes; `text` keeps it.
   */
  journalTime?: string;
}

/** Body/tags/ctime of one note, for content-rendering views (plan Pinboard P2). */
export interface NoteCardData {
  /** A file row without indexed text is not an empty note. */
  indexStatus?: "ready" | "missing";
  /** Full note text from the FTS index (frontmatter included; callers strip it). */
  content: string;
  tags: string[];
  /** files.ctime (index v3); null for legacy rows — fall back to mtime. */
  ctime: number | null;
}

/** One note that contains matches for a vault-wide find (B6). */
export interface VaultFindResult {
  path: string;
  title: string;
  matchCount: number;
  /** Up to `limitPerNote` matches with line context, for the preview. */
  matches: TextMatch[];
}

/** The index stores the file time as the adapter reports it; older rows may be seconds. */
function epochMs(value: unknown): number {
  const n = Number(value) || 0;
  return n > 0 && n < 100_000_000_000 ? n * 1000 : n;
}

/** The same in SQL: a row's file time as milliseconds, for a comparison and an order the unit of an old row does not upset. */
const MTIME_MS = "(CASE WHEN mtime_local > 0 AND mtime_local < 100000000000 THEN mtime_local * 1000 ELSE mtime_local END)";

/**
 * A path in one of the folders, compared exactly: `=` and `substr` compare the bytes (SQLite's BINARY collation),
 * never a case fold, and a LIKE wildcard in a folder's name is a character like any other.
 */
function withinFoldersSql(column: string, folders: readonly string[]): { sql: string; params: string[] } {
  if (folders.some((folder) => folder === "")) return { sql: "1=1", params: [] };
  if (folders.length === 0) return { sql: "0=1", params: [] };
  const params: string[] = [];
  const one = folders.map((folder) => {
    params.push(folder, `${folder}/`, `${folder}/`);
    return `(${column} = ? OR substr(${column}, 1, length(?)) = ?)`;
  });
  return { sql: `(${one.join(" OR ")})`, params };
}

/** The texts a row's value holds: a string, or the strings of a list. */
/** A value with each of its strings as `shown` makes it, at any depth of lists and maps. */
function shownValue(value: unknown, shown: (text: string) => string, depth = 0): unknown {
  if (typeof value === "string") return shown(value);
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => shownValue(item, shown, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shownValue(item, shown, depth + 1)]));
}

/** Every string of a value, at any depth of lists and maps. */
function stringsOf(value: unknown, depth = 0): string[] {
  if (typeof value === "string") return [value];
  if (depth > 8 || value === null || typeof value !== "object") return [];
  return (Array.isArray(value) ? value : Object.values(value)).flatMap((item) => stringsOf(item, depth + 1));
}

/** What one query's reach was told about links (`_linksDeniedInReach`): the names of all files, what each link could mean. */
const JUDGED = new WeakMap<object, { names: Promise<LinkNameIndex> | null; meanings: Map<string, string[]> }>();

/** A link means what it means from the folder it stands in (`filesALinkCouldMean`): asked once per folder and target. */
const meaningKey = (from: string, target: string) => `${from.slice(0, from.lastIndexOf("/") + 1)}\u0000${target}`;

function meaningsOf(memo: { meanings: Map<string, string[]> }, names: LinkNameIndex, from: string, target: string): string[] {
  const key = meaningKey(from, target);
  let paths = memo.meanings.get(key);
  if (!paths) {
    paths = filesALinkCouldMean(names, linkTargetName(target), from);
    memo.meanings.set(key, paths);
  }
  return paths;
}

/** Whether a link is withheld: under "in-reach" where it means no note in reach, under "any-kept-back" where it could mean one out of reach. */
function deniedBy(rule: LinkRule, paths: readonly string[], inReach: ReadonlySet<string> | ((path: string) => boolean)): boolean {
  const has = typeof inReach === "function" ? inReach : (path: string) => inReach.has(path);
  if (rule === "in-reach") {
    for (const path of paths) if (has(path)) return false;
    return true;
  }
  for (const path of paths) if (!has(path)) return true;
  return false;
}

/** What each link of a note's block could mean, kept with the note for one set of names (`_blocksDenied`). */
interface Meant {
  names: LinkNameIndex;
  targets: readonly string[];
  lists: readonly (readonly string[])[];
}

/** What was kept of notes no longer in the index goes with them: their blocks, their values' links (`BLOCKS`, `VALUE_TARGETS`, `NO_LINK`). */
function forgetGoneNotes(db: object, files: readonly LinkTargetRow[]): void {
  const stores = [BLOCKS.get(db), VALUE_TARGETS.get(db), NO_LINK.get(db)].filter((store) => store?.size);
  if (stores.length === 0) return;
  const there = new Set(files.map((file) => file.path));
  for (const store of stores) for (const path of store!.keys()) if (!there.has(path)) store!.delete(path);
}

/**
 * The names of all files and what each link could mean by them (`filesALinkCouldMean`), kept by index for as long as
 * the files the index lists stay the same — compared file by file with what it lists at each query (`FILE_KEYS_SQL`),
 * so a file added, gone, moved or retitled is read anew at once. A query over a vault of many notes asks each link's meanings once, not once
 * per query.
 */
const NAMES = new WeakMap<object, { keys: readonly string[]; names: LinkNameIndex; meanings: Map<string, string[]> }>();

/**
 * Each file the index lists as one text of its path, its kind and its title, written so that two files are the same
 * text only where all three are the same (the path's length first, a value that is absent apart from an empty one):
 * what `NAMES` compares at each query, read faster than the rows themselves, in the order of the paths: a note written
 * anew is the same file.
 */
const FILE_KEYS_SQL = `SELECT length(path) || ':' || path || ifnull('=' || mode, '-') || ':' || ifnull('=' || title, '-') AS k FROM files WHERE is_deleted IS NULL OR is_deleted = 0 ORDER BY path`;

function sameKeys(a: readonly string[], b: readonly { k: string }[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]!.k) return false;
  return true;
}

/**
 * The link targets of each text a note's values hold, kept with the note by index and path for as long as the index
 * holds the same text of it (`_withholdRowValues`): a query reads them once per text of a note.
 */
const VALUE_TARGETS = new WeakMap<object, Map<string, ValueTexts>>();

/** What is kept of one note's values (`VALUE_TARGETS`): the link targets of each text, and what a text shows once withheld. */
interface ValueTexts {
  sha: string;
  texts: Map<string, readonly string[]>;
  /** By text: the text with its withheld links taken out, for which of its links (`mask`) were withheld. */
  shown: Map<string, { mask: string; text: string }>;
}

function valueTargetsOf(db: object): Map<string, ValueTexts> {
  let kept = VALUE_TARGETS.get(db);
  if (!kept) {
    kept = new Map();
    VALUE_TARGETS.set(db, kept);
  }
  return kept;
}

/**
 * Whether what the index holds of a note — its keys, its values, its title — could stand for a link: every way the
 * views write one (`[[…]]`, `[…](…)`, `[…]`) has a bracket, and YAML keeps the brackets of a link it reads as a list
 * (`[["Meier", "Kowalski"]]`), as a key (`[ [ Kowalski ] ]`) or as text (`[Meier, Kowalski]`); the views read one
 * from an escape too (`\`). Only such a note's properties block is read for a reader with a narrower view
 * (`_viewsOfProperties`); the values of any other are withheld of nothing (`_withholdRowValues`, `held`).
 */
function mayHoldALink(held: unknown): boolean {
  if (typeof held === "string") return LINK_MARK.test(held);
  if (held === null || typeof held !== "object") return false;
  // A value YAML read as a list in a list or a map is held as a collection, or a map as its JSON text: brackets too.
  if (Array.isArray(held)) {
    for (const item of held) if ((item !== null && typeof item === "object") || mayHoldALink(item)) return true;
    return false;
  }
  for (const key in held) {
    if (LINK_MARK.test(key)) return true;
    const value = (held as Record<string, unknown>)[key];
    if (value !== null && typeof value === "object" && !Array.isArray(value)) return true;
    if (mayHoldALink(value)) return true;
  }
  return false;
}

const LINK_MARK = /[[\]\\]/;

/** How much of a note is read first for its properties block: past it, the rest (`_viewsOfProperties`). */
const PROPERTIES_HEAD = 1024;

/**
 * What is kept of each note's properties block for a reader with a narrower view, by index and path, for as long as
 * the index holds the same text of the note (its `sha256`, written with the text by the indexer): its link targets,
 * and — only where a reader may not follow one of them — the block and its readings and views (`BlockMemo`). Of a
 * note none of whose links was withheld only its links are kept. One entry per note — a query over a vault of any
 * size finds what it read before, and reads only the notes whose text changed since; an entry goes with its note
 * (`forgetGoneNotes`).
 */
interface BlockEntry {
  sha: string;
  /** The block with its fences; null where it could hold no link; undefined where it was let go (nothing withheld). */
  block: string | null | undefined;
  memo: BlockMemo | null;
  targets: readonly string[];
  /** The block cut to the keys a rollup reads, by those keys, with its link targets (`cutToKeys`). */
  cuts?: Map<string, { block: string | null; targets: readonly string[]; meant?: Meant }>;
  /** What each of its links could mean (`_blocksDenied`). */
  meant?: Meant;
  /**
   * Some reader's query found a link of it withheld: its block is kept for as long as its text is the same, whoever
   * else asks and sees all of it (round 12 of the review of R19, wave 2 — two readers taking turns read nothing anew).
   */
  withheldFrom?: true;
}
const BLOCKS = new WeakMap<object, Map<string, BlockEntry>>();

/**
 * The notes whose values and title hold nothing that could stand for a link (`mayHoldALink`), by index and path, with
 * the hash of the text that was so: asked once per text of a note.
 */
const NO_LINK = new WeakMap<object, Map<string, string>>();

function noLinkOf(db: object): Map<string, string> {
  let kept = NO_LINK.get(db);
  if (!kept) {
    kept = new Map();
    NO_LINK.set(db, kept);
  }
  return kept;
}

/** The answer of a note whose block, cut to the keys asked, holds no link. */
const NO_ANSWER: { block: null; targets: readonly string[] } = Object.freeze({ block: null, targets: Object.freeze([]) as readonly string[] });

function blocksOf(db: object): Map<string, BlockEntry> {
  let kept = BLOCKS.get(db);
  if (!kept) {
    kept = new Map();
    BLOCKS.set(db, kept);
  }
  return kept;
}

/**
 * A reader's `reach`, asked once per note and in one question for many: the notes a value computed for it may be
 * made of. A reach that cannot answer fails the query — a note it could not judge is never taken for one out of
 * reach, which would make "could not tell" look like "not there" (review of R19, wave 2).
 */
interface Reach {
  ask(paths: Iterable<string>): Promise<ReadonlySet<string>>;
  /** `ask`, answered as a question of one path: in reach where it was asked about, now or before, and found so. */
  judge(paths: Iterable<string>): Promise<(path: string) => boolean>;
}

function reachOf(question: (paths: readonly string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>>): Reach {
  const known = new Map<string, boolean>();
  return {
    async ask(paths) {
      // What it said before is taken as it said it: only what it was never asked goes to it, each path once.
      let fresh: Set<string> | null = null;
      for (const path of paths) if (!known.has(path)) (fresh ??= new Set()).add(path);
      if (fresh) {
        const asked = [...fresh];
        const yes = await question(asked);
        for (const path of asked) known.set(path, yes.has(path));
      }
      const inReach = new Set<string>();
      for (const path of paths) if (known.get(path) === true) inReach.add(path);
      return inReach;
    },
    async judge(paths) {
      let fresh: Set<string> | null = null;
      for (const path of paths) if (!known.has(path)) (fresh ??= new Set()).add(path);
      if (fresh) {
        const list = [...fresh];
        const yes = await question(list);
        for (const path of list) known.set(path, yes.has(path));
      }
      return (path) => known.get(path) === true;
    },
  };
}

/**
 * Where the links of a reader with a narrower view lead: among the notes it may reach, never through the rest
 * (review of R19, wave 2). A link is resolved by the one rule (ADR 0027), by the way it is written, over the files
 * it could mean that are in reach — so whether a note of the same name lies outside, or whether one exists there at
 * all, changes nothing a reader with that reach is told: a rollup, a reverse column, a backlink, a neighbour. Every
 * file a link could mean is asked about, uncapped (a cap would make the answer depend on how many share the name
 * outside), and the file the whole vault's rule finds, so a link to a folder's `index.md` is not lost.
 */
async function reachableFiles<F extends LinkCorpusFile>(
  files: readonly F[],
  links: readonly { from: string; target: string; type?: string | null }[],
  reach: Reach,
): Promise<F[]> {
  const names = buildLinkNameIndex(files);
  const whole = buildLinkTargetIndex(files);
  const candidates = new Set<string>();
  for (const link of links) {
    for (const path of filesALinkCouldMean(names, linkTargetName(link.target), link.from)) candidates.add(path);
    const found = resolveLinkRow(link.from, link.target, link.type, whole);
    if (found) candidates.add(found);
  }
  const reachable = await reach.ask([...candidates]);
  return files.filter((file) => reachable.has(file.path));
}

/** A note's links resolved among the notes in reach (`reachableFiles`): what a rollup follows. */
async function reachableResolver(
  files: readonly (LinkCorpusFile & { mode?: string | null })[],
  links: readonly { from: string; target: string }[],
  reach: Reach,
): Promise<(sourcePath: string, linkTarget: string) => string | null> {
  return noteLinkResolver(await reachableFiles(files, links, reach));
}

export class VaultQueryService {
  /** Sentinels wrapping matches in `snippet`/`titleHighlighted` (see ftsQuery.ts).
   *  Exposed here so UI code can consume them without a package-root export. */
  static readonly SNIPPET_MARK_START = SNIPPET_MARK_START;
  static readonly SNIPPET_MARK_END = SNIPPET_MARK_END;

  constructor(public readonly db: IDatabaseAdapter) {}

  /** Parses the search-box grammar (prefix terms, "phrases", -exclusions,
   *  path:/tag: filters); UI code uses `terms` for highlighting and the
   *  jump-to-match target. */
  static parseSearchQuery(input: string): ParsedSearchQuery {
    return parseSearchQuery(input);
  }

  /**
   * Searches the vault using SQLite FTS5. The user input goes through
   * parseSearchQuery — every text term becomes a quoted prefix token, so
   * results appear while typing and no input can raise FTS5 syntax errors.
   */
  /**
   * `within`: only notes in these folders are hits — a folder and everything below it, compared exactly as the
   * path is spelled ("" is the whole vault, an empty list nothing). A reader confined to some folders (an app over
   * MCP) is not made to wait for hits it could never see: how long a search takes then says nothing of the rest of
   * the vault (review of R19, wave 2). Absent: the whole vault.
   */
  async searchFullText(query: string, limit: number = 50, offset = 0, includeSource = false, order?: SearchOrder | null, within?: readonly string[] | null): Promise<SearchResult[]> {
    const parsed = parseSearchQuery(query);
    if (isEmptySearchQuery(parsed)) return [];

    const where: string[] = [];
    const params: unknown[] = [];
    let select: string;
    let from: string;
    let orderBy: string;

    if (parsed.match !== null) {
      // char(1)/char(2) are the SNIPPET_MARK sentinels — the UI splits on
      // them and renders <mark> nodes itself (never raw HTML from content).
      select = `f.id, f.path, f.title, f.mtime_local, f.size_bytes,
        snippet(fts_notes, 0, char(1), char(2), '…', 12) AS snippet,
        highlight(fts_notes, 1, char(1), char(2)) AS titleHighlighted`;
      // The row of the file: same path, and the number the file names (index
      // format 9, db/fullTextRows.ts).
      from = `fts_notes fn JOIN files f ON f.path = fn.path AND fn.rowid = ${fullTextRowOf("f")}`;
      where.push(`fts_notes MATCH ?`);
      params.push(parsed.match);
      // Title hits outrank body hits (fts_notes column order: content, title,
      // path, then the pair form of content and title for text written
      // without spaces — weighed like the text it stands for).
      orderBy = `bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0)`;
    } else {
      // Pure operator query (path:/tag:/-term only) — no FTS ranking source.
      select = `f.id, f.path, f.title, f.mtime_local, f.size_bytes,
        NULL AS snippet, NULL AS titleHighlighted`;
      from = `files f`;
      orderBy = `f.mtime_local DESC`;
    }
    // A chosen order replaces the ranking (finding 2026-09-19). Only literals
    // from this table reach the statement — never the caller's strings.
    if (order && order.key !== "relevance") {
      const column = order.key === "modified" ? "f.mtime_local" : order.key === "title" ? "f.title COLLATE NOCASE" : "f.path COLLATE NOCASE";
      orderBy = `${column} ${order.dir === "asc" ? "ASC" : "DESC"}`;
    }

    // A hidden file (a dot file, a file in a dot folder) is never a hit (E8).
    where.push(visiblePathSql("f.path"));
    const operators = operatorClauses(parsed);
    where.push(...operators.where);
    params.push(...operators.params);
    if (within) {
      const clause = withinFoldersSql("f.path", within);
      where.push(clause.sql);
      params.push(...clause.params);
    }

    const sql = `
      SELECT ${select}${includeSource ? `, ${parsed.match !== null ? "fn.content" : `(SELECT content FROM fts_notes WHERE rowid = ${fullTextRowOf("f")} AND path = f.path)`} AS sourceContent` : ""}
      FROM ${from}
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy}, f.path ASC
      LIMIT ?${offset > 0 ? " OFFSET ?" : ""}
    `;
    params.push(limit);
    if (offset > 0) params.push(offset);
    const rows: SearchResult[] = await this.db.query(sql, params);
    // A match in the pair columns leaves FTS5's title highlight without a
    // mark; the title is marked from the text itself then.
    if (parsed.match !== null && parsed.terms.some(hasSpacelessText)) {
      for (const row of rows) {
        if (!row.titleHighlighted?.includes(SNIPPET_MARK_START)) row.titleHighlighted = markSearchMatches(row.title ?? "", query) ?? row.titleHighlighted;
      }
    }
    return rows;
  }

  /**
   * Of `paths`, the notes the query's operators admit — `path:`, `tag:` and
   * excluded words, whatever its other words. Search by meaning ranks by what
   * the words mean and keeps the operators' limits this way (plan KI-Harness
   * P2a-4).
   */
  async filterByOperators(query: string, paths: readonly string[]): Promise<Set<string>> {
    const { where, params } = operatorClauses(parseSearchQuery(query));
    if (!where.length || !paths.length) return new Set(paths);
    const out = new Set<string>();
    for (let i = 0; i < paths.length; i += 200) {
      const group = paths.slice(i, i + 200);
      const rows = await this.db.query<{ path: string }>(
        `SELECT f.path AS path FROM files f WHERE f.path IN (${group.map(() => "?").join(", ")}) AND ${where.join(" AND ")}`,
        [...group, ...params],
      );
      for (const row of rows) out.add(row.path);
    }
    return out;
  }

  /** The size of all notes together, in bytes: a vault's measure for estimates (search by meaning's load dialog). */
  async noteBytes(): Promise<number> {
    const row = await this.db.queryOne<{ bytes: number | null }>(
      `SELECT SUM(size_bytes) AS bytes FROM files WHERE mode != 'attachment' AND path NOT LIKE '%.base'`,
    );
    return Number(row?.bytes ?? 0) || 0;
  }

  /** File records by path; a path the index does not know is left out. */
  async fileRecords(paths: readonly string[]): Promise<Map<string, FileRecord>> {
    const out = new Map<string, FileRecord>();
    for (let i = 0; i < paths.length; i += 200) {
      const group = paths.slice(i, i + 200);
      const rows = await this.db.query<FileRecord>(
        `SELECT id, path, title, mtime_local, size_bytes FROM files WHERE path IN (${group.map(() => "?").join(", ")})`,
        group,
      );
      for (const row of rows) out.set(row.path, row);
    }
    return out;
  }

  /** At most sixteen notes and one display page per call; no invented total. */
  async searchOccurrencesPage(query: string, options: { cursor?: SearchPageCursor | null; limit?: number; signal?: AbortSignal; order?: SearchOrder | null } = {}): Promise<SearchPage> {
    // A cursor continues ONE query in ONE order. A page cut from another order
    // would resume at an offset that means something else there, so it is
    // dropped like a cursor of another query and the list starts over.
    const order = searchOrderId(options.order);
    const cursor = options.cursor?.query === query && (options.cursor.order ?? "relevance") === order ? options.cursor : null;
    const limit = Math.min(100, Math.max(1, options.limit ?? 40));
    const offset = Math.max(0, cursor?.noteOffset ?? 0);
    options.signal?.throwIfAborted();
    const rows = await this.searchFullText(query, 17, offset, true, options.order ?? null);
    options.signal?.throwIfAborted();
    const hits: SearchResult[] = [];
    for (let index = 0; index < Math.min(16, rows.length); index++) {
      options.signal?.throwIfAborted();
      const { sourceContent, ...record } = rows[index];
      const from = index === 0 && cursor?.path === record.path && cursor.mtime === record.mtime_local ? cursor.from : 0;
      const occurrences = findSearchOccurrences(sourceContent ?? "", query, { from, limit: limit - hits.length + 1 });
      const visible = occurrences.slice(0, limit - hits.length);
      hits.push(...visible.map((hit) => ({ ...record, titleHighlighted: null, ...hit })));
      // Operator-only/title-only matches remain navigable even without a body address.
      if (!occurrences.length && from === 0) hits.push(record);
      if (occurrences.length > visible.length) return { hits, next: { query, order, noteOffset: offset + index, from: visible[visible.length - 1]?.occurrence.to ?? from, path: record.path, mtime: record.mtime_local } };
      if (hits.length >= limit) return { hits, next: index + 1 < rows.length ? { query, order, noteOffset: offset + index + 1, from: 0 } : null };
    }
    return { hits, next: rows.length > 16 ? { query, order, noteOffset: offset + 16, from: 0 } : null };
  }

  /**
   * Searches for files by title or path using substring match.
   */
  async searchFilesByTitle(query: string, limit: number = 20): Promise<FileRecord[]> {
    const likeQuery = `%${query}%`;
    const sql = `
      SELECT id, path, title, mtime_local, size_bytes
      FROM files
      WHERE (title LIKE ? OR path LIKE ?) AND ${visiblePathSql("path")}
      ORDER BY 
        CASE 
          WHEN title LIKE ? THEN 1
          ELSE 2
        END,
        mtime_local DESC
      LIMIT ?
    `;
    return await this.db.query(sql, [likeQuery, likeQuery, `${query}%`, limit]);
  }

  /**
   * Retrieves the most recently modified files.
   */
  async getRecentFiles(limit: number = 10): Promise<FileRecord[]> {
    const sql = `
      SELECT id, path, title, mtime_local, size_bytes
      FROM files
      WHERE ${visiblePathSql("path")}
      ORDER BY mtime_local DESC
      LIMIT ?
    `;
    return await this.db.query(sql, [limit]);
  }

  /**
   * Candidates for the AI's context package (plan KI-Harness §8.1): notes
   * matching ANY of the terms, best first, with their BM25 score (sign turned,
   * so higher is better) and an excerpt. The search box joins its terms with
   * AND, which is right for a query someone types and wrong for a question in
   * a sentence — that would find nothing.
   */
  async searchCandidates(terms: readonly string[], limit = 30): Promise<{ path: string; title: string; score: number; snippet: string | null; mtime: number }[]> {
    const usable = terms.filter((term) => /[\p{L}\p{N}]/u.test(term)).slice(0, 12);
    if (usable.length === 0) return [];
    // Chinese, Japanese and Thai terms go to the pair columns as their pairs
    // (spacelessText.ts); a whole run would only find the exact phrase.
    const conditions = new Set<string>();
    for (const term of usable) {
      if (hasSpacelessText(term)) for (const condition of spacelessRetrievalTerms(term)) conditions.add(condition);
      else conditions.add(`${ftsPhrase(term)}*`);
    }
    const match = [...conditions].slice(0, 48).join(" OR ");
    const rows = await this.db.query<{ path: string; title: string; score: number; snippet: string | null; mtime_local: number }>(
      `SELECT f.path AS path, f.title AS title, f.mtime_local AS mtime_local,
         -bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0) AS score,
         snippet(fts_notes, 0, char(1), char(2), '…', 16) AS snippet
       FROM fts_notes fn JOIN files f ON f.path = fn.path AND fn.rowid = ${fullTextRowOf("f")}
       WHERE fts_notes MATCH ? AND (f.is_deleted IS NULL OR f.is_deleted = 0)
       ORDER BY bm25(fts_notes, 1.0, 4.0, 0.0, 1.0, 4.0), f.path ASC
       LIMIT ?`,
      [match, limit],
    );
    return rows.map((row) => ({ path: row.path, title: row.title, score: Number(row.score) || 0, snippet: row.snippet ?? null, mtime: epochMs(row.mtime_local) }));
  }

  /**
   * Notes by their last change on disk, newest first (a sync counts as a change). `offset` reads further pages;
   * `within`: only notes in these folders, compared exactly (`searchFullText`). A reader with a narrower view reads
   * page after page until enough passed its gate, never a list cut before it (review of R19, wave 2).
   */
  async getRecentlyChangedNotes(limit = 20, offset = 0, within?: readonly string[] | null): Promise<{ path: string; title: string; mtime: number }[]> {
    const scoped = within ? withinFoldersSql("path", within) : null;
    const rows = await this.db.query<{ path: string; title: string; mtime_local: number }>(
      `SELECT path, title, mtime_local FROM files
       WHERE path LIKE '%.md' AND (is_deleted IS NULL OR is_deleted = 0)${scoped ? ` AND ${scoped.sql}` : ""}
       ORDER BY mtime_local DESC, path ASC LIMIT ? OFFSET ?`,
      [...(scoped?.params ?? []), limit, Math.max(0, Math.floor(offset) || 0)],
    );
    return rows.map((row) => ({ path: row.path, title: row.title, mtime: epochMs(row.mtime_local) }));
  }

  /**
   * The notes in a folder and below it whose file changed after `since`
   * (epoch milliseconds), newest first, at most `limit` — each with the
   * instant its file was made on this device, where the index knows it
   * (`files.ctime`, index v3). A sync counts as a change, and a note another
   * device made arrives here as made now. `""` is the whole vault. The log of
   * a folder (plan KI-Harness P8-2) asks this; it sorts out what it may name.
   *
   * The time is compared as milliseconds, whatever unit an older row kept it
   * in; the folder by both spellings of its letters, a wildcard in its name
   * taken literally.
   */
  async getNotesChangedIn(folder: string, since: number, limit = 100, offset = 0, within?: readonly string[] | null): Promise<{ path: string; title: string; mtime: number; created: number | null }[]> {
    const conditions = ["path LIKE '%.md'", "(is_deleted IS NULL OR is_deleted = 0)", `${MTIME_MS} > ?`];
    const params: unknown[] = [since];
    // A reader confined to folders reads changes there alone (`searchFullText`): none outside counts against a page.
    if (within) {
      const scoped = withinFoldersSql("path", within);
      conditions.push(scoped.sql);
      params.push(...scoped.params);
    }
    if (folder) {
      const variants = [...new Set([folder.normalize("NFC"), folder.normalize("NFD")])];
      conditions.push(`(${variants.map(() => "path LIKE ? ESCAPE '\\'").join(" OR ")})`);
      params.push(...variants.map((variant) => `${escapeLikePrefix(variant)}/%`));
    }
    const rows = await this.db.query<{ path: string; title: string; mtime_local: number; ctime: number | null }>(
      `SELECT path, title, mtime_local, ctime FROM files WHERE ${conditions.join(" AND ")} ORDER BY ${MTIME_MS} DESC, path ASC LIMIT ? OFFSET ?`,
      [...params, Math.max(1, Math.min(500, Math.floor(limit) || 100)), Math.max(0, Math.floor(offset) || 0)],
    );
    return rows.map((row) => ({ path: row.path, title: row.title, mtime: epochMs(row.mtime_local), created: row.ctime == null ? null : epochMs(row.ctime) }));
  }

  /**
   * When a note was made, as the index knows it (`files.ctime`, index v3:
   * the time it first saw the file, which a save never changes), in epoch
   * milliseconds; null for a note it does not know and for a row from before
   * v3. Where the history of a note begins (AI harness P9-1).
   */
  async getNoteCreated(path: string): Promise<number | null> {
    const variants = [...new Set([path.normalize("NFC"), path.normalize("NFD")])];
    const rows = await this.db.query<{ ctime: number | null }>(
      `SELECT ctime FROM files WHERE path IN (${variants.map(() => "?").join(", ")}) AND (is_deleted IS NULL OR is_deleted = 0) LIMIT 1`,
      variants,
    );
    const ctime = rows[0]?.ctime;
    const created = ctime == null ? 0 : epochMs(ctime);
    return created > 0 ? created : null;
  }

  /**
   * The notes linked with one note, both ways — who links here and where it
   * links, resolved as the graph resolves them. One entry per note with both
   * counts, the busiest first. The graph source of the AI's context package.
   */
  /** `reach` as for `getBacklinks`: both directions resolved among the notes in reach. */
  async getLinkNeighbors(
    path: string,
    limit = 30,
    options: { reach?: (paths: readonly string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>> } = {}
  ): Promise<{ path: string; title: string; incoming: number; outgoing: number }[]> {
    const counts = new Map<string, { incoming: number; outgoing: number }>();
    const bump = (other: string, key: "incoming" | "outgoing") => {
      if (other === path) return;
      const entry = counts.get(other) ?? { incoming: 0, outgoing: 0 };
      entry[key] += 1;
      counts.set(other, entry);
    };
    const reach = options.reach ? reachOf(options.reach) : null;
    // One reach for both directions: each note is asked once.
    const asked = reach ? (paths: readonly string[]) => reach.ask(paths) : undefined;
    for (const link of await this.getBacklinks(path, asked ? { reach: asked } : {})) bump(link.source_path, "incoming");
    const outgoing = await this.db.query<{ target_path: string; link_type: string | null }>(
      `SELECT l.target_path AS target_path, l.link_type AS link_type FROM links l JOIN files f ON f.id = l.source_id WHERE f.path = ?`,
      [path],
    );
    if (outgoing.length) {
      // The one rule over its one corpus (ADR 0027), each link by the way it is written — as the backlinks
      // above read theirs, so a link is a neighbour in both directions or in neither.
      const corpus = reach
        ? buildLinkTargetIndex(await reachableFiles(await this.linkTargets(), outgoing.map((row) => ({ from: path, target: row.target_path, type: row.link_type })), reach))
        : await this.linkLookup();
      for (const row of outgoing) {
        const resolved = resolveLinkRow(path, row.target_path, row.link_type, corpus);
        if (resolved && /\.md$/i.test(resolved)) bump(resolved, "outgoing");
      }
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1].incoming + b[1].outgoing - (a[1].incoming + a[1].outgoing) || a[0].localeCompare(b[0])).slice(0, limit);
    const titles = new Map<string, string>();
    for (let i = 0; i < ranked.length; i += 400) {
      const chunk = ranked.slice(i, i + 400).map(([p]) => p);
      const rows = await this.db.query<{ path: string; title: string }>(
        `SELECT path, title FROM files WHERE path IN (${chunk.map(() => "?").join(",")})`,
        chunk,
      );
      for (const row of rows) titles.set(row.path, row.title);
    }
    return ranked.map(([other, c]) => ({ path: other, title: titles.get(other) ?? other.replace(/^.*\//, "").replace(/\.md$/i, ""), incoming: c.incoming, outgoing: c.outgoing }));
  }

  /**
   * Lists the paths of all `.base` database files in the vault.
   */
  async listBaseFilePaths(): Promise<string[]> {
    const rows = await this.db.query<{ path: string }>(
      `SELECT path FROM files WHERE path LIKE '%.base'`,
    );
    return rows.map((r) => r.path).filter(Boolean);
  }

  /**
   * Lists all notes (non-attachment, non-`.base`) as path/title pairs ordered by
   * title. Powers note pickers such as relation editors and link suggestions;
   * `title` falls back to the path so every entry is displayable.
   */
  async listNotes(limit?: number): Promise<{ path: string; title: string }[]> {
    const sql =
      `SELECT path, title FROM files WHERE mode != 'attachment' AND path NOT LIKE '%.base' ORDER BY title` +
      (limit !== undefined ? ` LIMIT ?` : ``);
    const rows = await this.db.query<{ path: string; title: string | null }>(
      sql,
      limit !== undefined ? [limit] : [],
    );
    return rows.filter((r) => !!r.path).map((r) => ({ path: r.path, title: r.title || r.path }));
  }

  /**
   * Notes edited inside a time window ([from, to) in ms, `EDITED_AT_SQL`) —
   * the mobile Today tab's "edited on this day" list (R3.5). Attachments
   * and .base files never appear; newest first.
   *
   * "Edited" is not the file's modification time: a file the sync downloaded
   * carries the moment of the download, and a fresh connection listed every
   * pulled note as edited today (Sammelplan § 3.164).
   */
  async listNotesModifiedBetween(
    fromMs: number,
    toMs: number,
  ): Promise<{ path: string; title: string; editedAt: number }[]> {
    const rows = await this.db.query<{ path: string; title: string | null; edited_at: number }>(
      `SELECT path, title, edited_at FROM (
         SELECT f.path AS path, f.title AS title, ${EDITED_AT_SQL} AS edited_at
           FROM files f LEFT JOIN sync_state s ON s.path = f.path
          WHERE f.mode != 'attachment' AND f.path NOT LIKE '%.base' AND ${visiblePathSql("f.path")}
       )
       WHERE edited_at >= ? AND edited_at < ?
       ORDER BY edited_at DESC`,
      [fromMs, toMs],
    );
    return rows
      .filter((r) => !!r.path)
      .map((r) => ({ path: r.path, title: r.title || r.path, editedAt: Number(r.edited_at) }));
  }

  /** Every .base database in the vault (mobile databases hub, R2.4). */
  /**
   * What the vault holds: notes vs. attachments (settings → maintenance).
   *
   * The split is the `mode` column — everything that is not an attachment is a
   * note, so a new mode counts as a note rather than vanishing from both sums.
   * It lives here because BOTH shells ask the question and the answer is a
   * decision about the index, not about a screen; the desktop carried this
   * query inline until S39, which is how a second, differently-rounded answer
   * would have appeared on the phone.
   */
  /**
   * How many notes live under each subfolder of `folder`, RECURSIVELY.
   *
   * The phone's folder rows counted one level with a directory listing, so a
   * folder holding nothing but subfolders reported "0 notes" beside a chevron
   * that leads to hundreds of them (S21). Recursing with listings would mean a
   * call per level on every browse; the index already knows every path, so one
   * query answers the whole listing.
   *
   * "Note" is the same predicate as `listNotes` on purpose: a second, differently
   * rounded definition of what counts is exactly how two screens come to disagree.
   * Only entries that live BELOW a subfolder are counted — a direct child of
   * `folder` has no slash left in its remainder and belongs to no subfolder.
   */
  async countNotesPerSubfolder(folder: string): Promise<Map<string, number>> {
    const prefix = folder ? `${trimEndChars(folder, "/")}/` : "";
    const rows = await this.db.query<{ folder: string; n: number }>(
      `SELECT substr(rest, 1, instr(rest, '/') - 1) AS folder, COUNT(*) AS n
       FROM (SELECT substr(path, ?) AS rest FROM files
             WHERE mode != 'attachment' AND path NOT LIKE '%.base' AND path LIKE ? ESCAPE '\\' AND ${visiblePathSql("path")})
       WHERE instr(rest, '/') > 0
       GROUP BY folder`,
      [prefix.length + 1, `${escapeLikePrefix(prefix)}%`],
    );
    const out = new Map<string, number>();
    for (const r of rows) if (r.folder) out.set(String(r.folder), Number(r.n));
    return out;
  }

  /**
   * How many attachments (every file that is neither a note nor a database)
   * live under each subfolder of `folder`, recursively — the companion of
   * `countNotesPerSubfolder` (finding X10, review 2026-11-10): a folder of
   * images said "0 notes" and nothing else, as if it were empty.
   */
  async countAttachmentsPerSubfolder(folder: string): Promise<Map<string, number>> {
    const prefix = folder ? `${trimEndChars(folder, "/")}/` : "";
    const rows = await this.db.query<{ folder: string; n: number }>(
      `SELECT substr(rest, 1, instr(rest, '/') - 1) AS folder, COUNT(*) AS n
       FROM (SELECT substr(path, ?) AS rest FROM files
             WHERE mode = 'attachment' AND path NOT LIKE '%.base' AND path LIKE ? ESCAPE '\\' AND ${visiblePathSql("path")})
       WHERE instr(rest, '/') > 0
       GROUP BY folder`,
      [prefix.length + 1, `${escapeLikePrefix(prefix)}%`],
    );
    const out = new Map<string, number>();
    for (const r of rows) if (r.folder) out.set(String(r.folder), Number(r.n));
    return out;
  }

  async getVaultStats(): Promise<{ notes: number; attachments: number }> {
    const rows = await this.db.query<{ mode: string; n: number }>(
      `SELECT mode, COUNT(*) AS n FROM files GROUP BY mode`,
      [],
    );
    let notes = 0;
    let attachments = 0;
    for (const row of rows) {
      if (String(row.mode) === "attachment") attachments += Number(row.n);
      else notes += Number(row.n);
    }
    return { notes, attachments };
  }

  async listBases(): Promise<{ path: string; title: string }[]> {
    const rows = await this.db.query<{ path: string; title: string | null }>(
      `SELECT path, title FROM files WHERE path LIKE '%.base' AND ${visiblePathSql("path")} ORDER BY path`,
      [],
    );
    return rows
      .filter((r) => !!r.path)
      .map((r) => ({ path: r.path, title: r.title || r.path.split("/").pop()!.replace(/\.base$/i, "") }));
  }

  /**
   * Every GFM task checkbox in the vault (B4 vault-wide Tasks view). Each
   * task keeps its note path/title and the document-order ordinal that
   * toggleTaskAtIndex needs to flip it back.
   *
   * From the index's task table (db/noteTasks.ts): one row per note with
   * tasks, written when the note was indexed. A note whose row does not
   * count — an index the next full pass has not filled in yet, a note an
   * older build wrote — is scanned from its text in the index with
   * {@link scanTasks}, as the list always did; the answer is the same.
   */
  async listTasks(): Promise<TaskRecord[]> {
    await this.dayOfPathReady();
    // Only notes with a full-text row that is theirs (FULL_TEXT_ROW_IS_FILED,
    // the same join). In descending order of that row's number: the rows this
    // build writes are numbered `-files.rowid`, so this is the order the notes
    // came into the index, as it was before index format 9; rows kept from an
    // older index keep their own numbers (fullTextRows.ts).
    //
    // Two ways to the same answer, by whether any note lacks a row that
    // counts (asked first, and the question stops at the first such note):
    // - none does — `files` first, a note without tasks passed over before
    //   its full-text row is looked up (`CROSS JOIN` keeps SQLite from
    //   starting at the full-text table), and no text read at all;
    // - some do (an index the next full pass has not filled in yet, notes an
    //   older build wrote, rows of another reading) — the full-text table
    //   first, in its own order, as before the table: no sort, and only the
    //   notes without a row that counts are scanned.
    const lacking = await this.db.queryOne<{ lacking: number }>(
      `SELECT EXISTS (SELECT 1 FROM files f
         WHERE f.mode IS NOT 'attachment' AND f.path LIKE '%.md'
           AND NOT EXISTS (SELECT 1 FROM note_tasks t WHERE ${noteTasksRowCounts("f", "t")})) AS lacking`,
      [],
    );
    const whole = lacking != null && Number(lacking.lacking) === 0;
    const rows = await this.db.query<{ path: string; title: string | null; excluded: number | null; tasks: string | null; content: string | null }>(
      whole
        ? `SELECT f.path AS path, n.title AS title, t.excluded AS excluded, t.tasks AS tasks, NULL AS content
           FROM files f
           JOIN note_tasks t ON ${noteTasksRowCounts("f", "t")}
           CROSS JOIN fts_notes n ON n.rowid = ${fullTextRowOf("f")} AND n.path = f.path
           WHERE t.tasks <> ''
           ORDER BY n.rowid DESC`
        : `SELECT n.path AS path, n.title AS title, t.excluded AS excluded, t.tasks AS tasks,
                  CASE WHEN t.file_rowid IS NULL THEN n.content END AS content
           FROM fts_notes n
           JOIN files f ON f.path = n.path AND ${fullTextRowOf("f")} = n.rowid
           LEFT JOIN note_tasks t ON ${noteTasksRowCounts("f", "t")}
           ORDER BY n.rowid DESC`,
      [],
    );
    const out: TaskRecord[] = [];
    for (const r of rows) {
      // A hidden note's tasks are not listed (E8).
      if (!r.path || isHiddenPath(r.path)) continue;
      const read = r.tasks != null ? { excluded: !!r.excluded, tasks: tasksOfRow(r.tasks) } : this.tasksFromText(r.content ?? "");
      if (read.tasks.length === 0) continue;
      const title = r.title || r.path.split("/").pop()!.replace(/\.md$/i, "");
      // A daily note is where the journal writes its tasks, each behind the
      // time it was noted (plan Rückmeldungen 2026-11-05): that stamp is the
      // entry's, not the task's name. In any other note the text is the name.
      const daily = this.dayOfPath?.(r.path) != null;
      for (const task of read.tasks) {
        const stamp = daily ? splitJournalStamp(task.text) : null;
        out.push({ path: r.path, title, excluded: read.excluded, ...task, ...(stamp ? { journalTime: stamp.time } : {}) });
      }
    }
    return out;
  }

  /** A note's tasks scanned from its text, as the list always read them (`noteTasksOf` holds the same in the table). */
  private tasksFromText(content: string): { excluded: boolean; tasks: ScannedTask[] } {
    const tasks = scanTasks(content);
    // Truth stays in the file: `plainva.tasks: false` opts a note out; read only for a note with tasks.
    return { excluded: tasks.length > 0 && readFrontmatterPath(content, ["plainva", "tasks"]) === false, tasks };
  }

  /**
   * The notes that carry one of the two keys a TEMPLATE carries for itself:
   * `plainva.tasks: false` (its tasks stay out of the tasks view) or
   * `plainva.templateFor` (the databases it is the template of). A note made
   * from a template by a version up to 0.8.5 took them over (open-items plan
   * 3.136 no. 1, decision E2); which of them are left over and which were set
   * on purpose only the person can tell, so this only lists them — the
   * caller leaves out the template folder. Read from the index's copy of each
   * note's text, as `listTasks` reads it.
   */
  async listTemplateKeyNotes(): Promise<Array<{ path: string; title: string; hidesTasks: boolean; templateFor: boolean }>> {
    const rows = await this.db.query<{ path: string; title: string | null; content: string | null }>(
      `SELECT path, title, content FROM fts_notes WHERE (content LIKE '%templateFor%' OR content LIKE '%tasks%') AND ${FULL_TEXT_ROW_IS_FILED} ORDER BY rowid DESC`,
      [],
    );
    const out: Array<{ path: string; title: string; hidesTasks: boolean; templateFor: boolean }> = [];
    for (const r of rows) {
      if (!r.path || !r.content) continue;
      const hidesTasks = readFrontmatterPath(r.content, ["plainva", "tasks"]) === false;
      const templateFor = readFrontmatterPath(r.content, ["plainva", "templateFor"]) != null;
      if (!hidesTasks && !templateFor) continue;
      out.push({ path: r.path, title: r.title || r.path.split("/").pop()!.replace(/\.md$/i, ""), hidesTasks, templateFor });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * Sets `file.tasks` on every row: "done/total" of the note's GFM checkboxes
   * (`taskProgressOf`), "" when it has none. A board card renders the value as
   * a progress bar; any view can show it as a column. Rows whose note is not
   * in the FTS index (a `.base`, a non-note file) get "".
   */
  private async attachTaskProgress(rows: Record<string, any>[]): Promise<void> {
    const paths = rows.map((r) => String(r["file.path"] ?? "")).filter(Boolean);
    const progress = new Map<string, string>();
    const chunkSize = 500;
    for (let i = 0; i < paths.length; i += chunkSize) {
      const chunk = paths.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      // From each file to its row by number (index format 9): no scan.
      const contentRows = await this.db.query<{ path: string; content: string | null }>(
        `SELECT n.path AS path, n.content AS content FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${placeholders})`,
        chunk,
      );
      for (const r of contentRows) {
        if (r?.path) progress.set(r.path, formatTaskProgress(taskProgressOf(r.content ?? "")));
      }
    }
    for (const row of rows) row["file.tasks"] = progress.get(String(row["file.path"] ?? "")) ?? "";
  }

  /**
   * Card data for content-rendering views (plan Pinboard P2): the note BODY
   * from the FTS index (no file I/O — the listTasks/findInVault pattern), the
   * note's tags and its creation time (`files.ctime`, index v3; null for rows
   * indexed before v3 — callers fall back to mtime). Chunked IN queries respect
   * SQLite's bound-variable limit; paths missing from the index are simply
   * absent from the result.
   */
  /** Board-local substring search, Unicode case folding, bounded reads and path-only results.
   * Search the note body, not hidden YAML properties. Metadata matches use the visible row fields.
   *
   * The pattern is deliberately wider than `frontmatterSpan`: a card hides what
   * merely looks like a block as well (one closed by the YAML document end
   * `...`), so the search over cards does. Like the definition it lets the
   * closing line follow the opening one directly — an empty block ends there,
   * not at a rule further down in the text.
   */
  async searchCardContent(paths: string[], query: string, signal?: AbortSignal): Promise<string[]> {
    const needle = query.trim().normalize("NFC").toLocaleLowerCase();
    if (!needle || paths.length === 0) return [];
    const found: string[] = [];
    const unique = [...new Set(paths)];
    for (let i = 0; i < unique.length; i += 200) {
      if (signal?.aborted) throw new DOMException("Search cancelled", "AbortError");
      const chunk = unique.slice(i, i + 200);
      const rows = await this.db.query<{ path: string; content: string | null }>(
        `SELECT n.path AS path, n.content AS content FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${chunk.map(() => "?").join(",")}) ORDER BY n.rowid DESC`, chunk,
      );
      for (const row of rows) {
        const body = (row.content ?? "").replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)??(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, "");
        if (body.normalize("NFC").toLocaleLowerCase().includes(needle)) found.push(row.path);
      }
    }
    return found;
  }

  async getCardData(paths: string[]): Promise<Record<string, NoteCardData>> {
    const out: Record<string, NoteCardData> = {};
    if (paths.length === 0) return out;
    const chunkSize = 500;
    for (let i = 0; i < paths.length; i += chunkSize) {
      const chunk = paths.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const contentRows = await this.db.query<{ path: string; content: string | null }>(
        `SELECT n.path AS path, n.content AS content FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${placeholders})`,
        chunk,
      );
      for (const r of contentRows) {
        if (!r.path) continue;
        out[r.path] = { content: r.content ?? "", tags: [], ctime: null };
      }
      const fileRows = await this.db.query<{ path: string; ctime: number | null }>(
        `SELECT path, ctime FROM files WHERE path IN (${placeholders})`,
        chunk,
      );
      for (const r of fileRows) {
        if (!r.path) continue;
        if (!out[r.path]) out[r.path] = { content: "", tags: [], ctime: null, indexStatus: "missing" };
        out[r.path].ctime = r.ctime ?? null;
      }
      const tagRows = await this.db.query<{ path: string; tag: string }>(
        `SELECT f.path AS path, t.tag AS tag FROM tags t JOIN files f ON f.id = t.file_id WHERE f.path IN (${placeholders})`,
        chunk,
      );
      for (const r of tagRows) {
        if (r.path && r.tag && out[r.path]) out[r.path].tags.push(r.tag);
      }
    }
    return out;
  }

  /**
   * Vault-wide find (B6 preview): every note whose text matches, with a capped
   * set of matches (line context) each. Reads note text from the FTS index (no
   * extra file I/O); the actual replace re-reads each file so the write is always
   * against the current on-disk content.
   */
  async findInVault(query: string, opts: FindReplaceOptions = {}, limitPerNote = 100): Promise<VaultFindResult[]> {
    if (!query) return [];
    const rows = await this.db.query<{ path: string; title: string | null; content: string | null }>(
      `SELECT path, title, content FROM fts_notes WHERE ${FULL_TEXT_ROW_IS_FILED} ORDER BY rowid DESC`,
      [],
    );
    const out: VaultFindResult[] = [];
    // One entry per note, whatever the index holds: a replace plans each note once.
    const seen = new Set<string>();
    for (const r of rows) {
      if (seen.has(r.path)) continue;
      seen.add(r.path);
      // Replace across the vault never reaches into a file the user does not see (E8).
      if (!r.path || isHiddenPath(r.path)) continue;
      const matches = findMatchesInText(r.content ?? "", query, opts);
      if (matches.length === 0) continue;
      out.push({
        path: r.path,
        title: r.title || r.path.split("/").pop()!.replace(/\.md$/i, ""),
        matchCount: matches.length,
        matches: matches.slice(0, limitPerNote),
      });
    }
    return out;
  }

  /**
   * Paths of every note carrying the tag (exact or a `tag/sub` child), in the
   * body or the frontmatter (B6 tag rename). Reads text from the FTS index; the
   * caller re-reads each candidate before rewriting it.
   */
  async findNotesWithTag(tag: string): Promise<string[]> {
    const rows = await this.db.query<{ path: string; content: string | null }>(
      `SELECT path, content FROM fts_notes WHERE ${FULL_TEXT_ROW_IS_FILED} ORDER BY rowid DESC`,
      [],
    );
    const out: string[] = [];
    for (const r of rows) {
      if (r.path && contentHasTag(r.content ?? "", tag)) out.push(r.path);
    }
    return out;
  }

  /**
   * Every file a link can lead to, as the link rule reads the vault
   * (`LinkResolver.ts`): the path, the title the index holds — for a note the
   * `title` of its properties where it has one, otherwise its file's name —
   * and the mode, which tells a note from an attachment. A file queued for
   * deletion is no target any more. One corpus for every question about a
   * link: a different one per caller is how a link came to lead somewhere in
   * the graph and nowhere in the editor (finding 2026-10-08). The assistant's
   * privacy gate reads it too, for every file a link could mean
   * (`buildLinkNameIndex`): one read for a whole text's links.
   */
  async linkTargets(): Promise<LinkTargetRow[]> {
    return this.db.query<LinkTargetRow>(`SELECT path, title, mode FROM files WHERE is_deleted IS NULL OR is_deleted = 0`);
  }

  /**
   * The part of `linkTargets()` that these link targets can lead to (review
   * O7, fourth round): one read of the list and one pass over it for the
   * names and titles asked (`linkFilesNamed`) — the link rule over this part
   * answers as over the whole list. A read, not a search: the list comes back
   * in a few milliseconds even for a large vault, where a pattern for each
   * name would read the table once for each. The pass goes in slices with a
   * breath between them, so a large vault holds the screen up for no frame.
   */
  async linkTargetsNamed(targets: readonly string[]): Promise<LinkTargetRow[]> {
    if (!targets.some((target) => target.trim())) return [];
    const all = await this.linkTargets();
    const out: LinkTargetRow[] = [];
    for (let at = 0; at < all.length; at += LINK_PASS_SLICE) {
      if (at > 0) await new Promise((resolve) => setTimeout(resolve, 0));
      out.push(...linkFilesNamed(all.slice(at, at + LINK_PASS_SLICE), targets));
    }
    return out;
  }

  /**
   * Where a link leads: the vault path of the file `target` names, read from
   * the note at `sourcePath`, or null where it names none (a click then offers
   * to create the note). THE answer of both shells — the editor and the
   * reading view, a database cell, the journal, a relation chip and an embed
   * ask it — by the one rule the graph and the backlinks follow
   * (`resolveLinkTargetIndexed`). An alias or an anchor left on the target is
   * ignored. Without a source the answer is the same unless two files share
   * the name: the note beside the linking one can then not come first.
   */
  async resolveNotePath(target: string, sourcePath?: string): Promise<string | null> {
    // No name, no read of the lookup.
    if (!linkTargetName(target)) return null;
    return resolveNotePathIndexed(target, sourcePath, await this.linkLookup());
  }

  /**
   * Where a MARKDOWN link leads — `[text](target)`, `target` being what
   * `markdownLinkTarget` reads from its URL: the file, or the folder with the
   * `index.md` in it, or null. By the Markdown rule (`resolveMarkdownLinkIndexed`:
   * read from the folder of the note at `sourcePath` first, then where the wiki
   * link of the same text leads) over the same corpus `resolveNotePath` reads,
   * so a click, the graph and the backlinks give one answer.
   */
  async resolveMarkdownLink(target: string, sourcePath?: string): Promise<MarkdownLinkAnswer> {
    if (!target.trim()) return null;
    return resolveMarkdownTargetIndexed(target, sourcePath, await this.linkLookup());
  }

  /**
   * The lookup over `linkTargets()` for one answer. Callers that ask in one
   * turn share a read — a note full of embeds asks once, not once per embed.
   * The read begins only after they have all asked, and whoever asks once it
   * has begun gets a read of its own: an answer is never older than the
   * question, so a note the indexer has just taken in is found by the very
   * next question (a shared read that was already under way answered "no such
   * note" for it). Nothing is kept once it has answered.
   */
  private linkLookup(): Promise<LinkTargetIndex> {
    this.linkLookupAhead ??= Promise.resolve().then(async () => {
      this.linkLookupAhead = null;
      return buildLinkTargetIndex(await this.linkTargets());
    });
    return this.linkLookupAhead;
  }
  private linkLookupAhead: Promise<LinkTargetIndex> | null = null;

  /**
   * A file by its bare basename, anywhere in the vault — how Obsidian writes
   * and finds attachments (`![[foto.png]]`, the file in its attachments
   * folder). Notes and attachments alike, by the link rule
   * (`resolveLinkTargetIndexed`), read from the note at `nearPath`: of several
   * files of one name the one beside that note comes first, then the shorter
   * path, then the alphabet. A query of its own stood here until 2026-10-09 —
   * it folded A to Z only (`![[übersicht.png]]` did not find `Übersicht.png`,
   * which the phone and the graph did), looked at fifty rows at most and left
   * two paths of one length to the order the database handed them out.
   */
  async findByFileName(basename: string, nearPath?: string): Promise<string | null> {
    const name = basename.trim();
    if (!name || name.includes("/") || name.includes("\\")) return null;
    return resolveLinkTargetIndexed(nearPath ?? "", name, await this.linkLookup());
  }

  /**
   * The notes whose text contains one of `needles` literally — a scan of the
   * stored note texts, not a search: no tokens, no operators, punctuation as
   * it stands; ASCII letters in either case, as LIKE compares them. For
   * questions the link table cannot answer, such as "which notes name this
   * file": a Markdown image (`![](a.png)`) is no link there, and an
   * attachment is no link target (see `getBacklinks`). `truncated` says that
   * there were more than `limit` — the answer is then incomplete, and a
   * caller that must not miss a note has to treat it as "cannot tell".
   */
  async notesContaining(needles: readonly string[], limit = 200): Promise<{ paths: string[]; truncated: boolean }> {
    const wanted = [...new Set(needles.filter((needle) => needle.length > 0))].slice(0, 8);
    if (wanted.length === 0) return { paths: [], truncated: false };
    const rows = await this.db.query<{ path: string }>(
      `SELECT path FROM fts_notes WHERE (${wanted.map(() => "content LIKE ? ESCAPE '\\'").join(" OR ")}) AND ${FULL_TEXT_ROW_IS_FILED} ORDER BY path LIMIT ?`,
      [...wanted.map((needle) => `%${needle.replace(/[\\%_]/g, "\\$&")}%`), limit + 1],
    );
    const paths = [...new Set(rows.map((row) => row.path))];
    return { paths: paths.slice(0, limit), truncated: paths.length > limit };
  }

  /**
   * Finds all files that link to the given path (Backlinks).
   *
   * `visibleOnly`: what a backlinks LIST shows — no link out of a hidden file
   * (E8). A rename or a rewrite asks without it: a link in a hidden note is
   * still a link, and it must follow the note it leads to.
   */
  /**
   * `reach`: a reader with a narrower view (`queryDatabaseFiles`) — each link is resolved among the notes in reach
   * (`reachableFiles`), so a note of the same name outside takes no backlink away and gives none (review of R19,
   * wave 2). A reach that throws fails the call.
   */
  async getBacklinks(targetPath: string, options: { visibleOnly?: boolean; reach?: (paths: readonly string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>> } = {}): Promise<LinkRecord[]> {
    // 1. The files a link can lead to — the one corpus of the link rule
    // (`linkTargets`). `.base` files are indexed as attachments but ARE
    // legitimate link targets (embeds, template assignments): without them a
    // link onto a .base could never resolve, so backlinks stayed empty and
    // renames silently broke every reference.
    const files = await this.linkTargets();

    // 2. Fetch the links that COULD mean this file. A link the rule leads here
    // names the file at its END — the file's name alone or behind folders, for
    // a note with or without `.md` — or is, as a whole, the title a note's
    // properties carry (step 5 of the rule). Each in any spelling the rule
    // reads as the same name (`likeAnySpelling`); the resolution below decides.
    // The patterns are anchored at the end of the target: "contains the name"
    // fetched every link onto `Briefkasten` and `Briefe/…` for the note
    // `Brief`, and for a name written in letters beyond ASCII every link row
    // of the vault.
    // Ordered (finding 2026-09-19): the statement had no ORDER BY, so the rows
    // came in whatever order the link table held them and the same note could
    // list its backlinks differently from one open to the next. Path and line
    // make the base order definite; the panels sort by the reader's choice on
    // top of it, using the title and the time that ride along here.
    const fileName = targetPath.split(/[/\\]/).pop() ?? "";
    const isNote = /\.md$/i.test(fileName);
    const patterns = new Set<string>();
    for (const spelling of likeAnySpelling(isNote ? fileName.replace(/\.md$/i, "") : fileName)) {
      for (const tail of isNote ? [spelling, `${spelling}.md`] : [spelling]) {
        patterns.add(tail);
        patterns.add(`%/${tail}`);
      }
    }
    const ownTitle = isNote ? files.find((f) => f.path === targetPath)?.title : null;
    if (typeof ownTitle === "string" && ownTitle.trim()) for (const spelling of likeAnySpelling(ownTitle.trim())) patterns.add(spelling);
    // A Markdown link that names a FOLDER leads to the `index.md` in it: its
    // target ends in a slash or in a dot segment (`Folder/`, `../`, `..`), not
    // in the file's name.
    if (/^index\.md$/i.test(fileName)) for (const tail of ["%/", ".", "..", "%/.", "%/.."]) patterns.add(tail);
    const sql = `
      SELECT f.path as source_path, f.title as source_title, f.mtime_local as source_mtime,
        l.target_path, l.link_type, l.anchor, l.line_number, l.property_key
      FROM links l
      JOIN files f ON f.id = l.source_id
      WHERE (${[...patterns].map(() => `l.target_path LIKE ? ESCAPE '\\'`).join(" OR ")})${options.visibleOnly ? ` AND ${visiblePathSql("f.path")}` : ""}
      ORDER BY f.path COLLATE NOCASE ASC, l.line_number ASC
    `;
    const candidateLinks = await this.db.query<LinkRecord>(sql, [...patterns]);

    // 3. Resolve each link and filter by exact match to targetPath. The corpus
    // index is built ONCE (P2.3) — resolving per candidate against the raw
    // array was O(candidates × files) and ran on every file switch.
    const resolvedLinks: LinkRecord[] = [];
    const corpus = buildLinkTargetIndex(
      options.reach
        ? await reachableFiles(files, candidateLinks.map((link) => ({ from: link.source_path, target: link.target_path, type: link.link_type })), reachOf(options.reach))
        : files
    );

    for (const link of candidateLinks) {
      // By the way the link was written (`link_type`): a Markdown link is read
      // from the linking note's folder first. Resolved by the wiki rule alone,
      // the entry `[Letter](Letter.md)` of a listing was a backlink of the note
      // `Letter.md` at the vault's ROOT instead of the one beside the listing.
      const resolvedPath = resolveLinkRow(link.source_path, link.target_path, link.link_type, corpus);
      if (resolvedPath === targetPath) {
        resolvedLinks.push(link);
      }
    }

    return resolvedLinks;
  }

  /**
   * Every link that names a file of this name at its END — the name alone or
   * behind folders, for a note with or without `.md` —, in any spelling the
   * link rule reads as the same name, wherever it leads now. Out of live
   * notes, ordered by note and line. The candidates `getBacklinks` resolves
   * for one file, asked for a NAME: a new file of that name can take any of
   * them over (an adoption that makes a note `index.md` takes over every bare
   * `[[index]]` the link rule then finds it for, Sammelplan § 3.135 Nr. 6).
   */
  async linksNamingFile(fileName: string): Promise<LinkRecord[]> {
    const isNote = /\.md$/i.test(fileName);
    const patterns = new Set<string>();
    for (const spelling of likeAnySpelling(isNote ? fileName.replace(/\.md$/i, "") : fileName)) {
      for (const tail of isNote ? [spelling, `${spelling}.md`] : [spelling]) {
        patterns.add(tail);
        patterns.add(`%/${tail}`);
      }
    }
    if (patterns.size === 0) return [];
    return this.db.query<LinkRecord>(
      `SELECT f.path as source_path, l.target_path, l.link_type, l.anchor, l.line_number, l.property_key
       FROM links l
       JOIN files f ON f.id = l.source_id
       WHERE (f.is_deleted IS NULL OR f.is_deleted = 0)
         AND (${[...patterns].map(() => `l.target_path LIKE ? ESCAPE '\\'`).join(" OR ")})
       ORDER BY f.path COLLATE NOCASE ASC, l.line_number ASC`,
      [...patterns]
    );
  }

  /**
   * All notes whose frontmatter property `propertyKey` links to one of
   * `targetPaths` (link-target resolution identical to getBacklinks). Powers
   * computed reverse-relation columns. Self-links are excluded, sources are
   * deduped per target and sorted by title. Map keys are the requested target
   * paths; targets without sources are absent.
   */
  async getRelationSources(
    targetPaths: string[],
    propertyKey: string
  ): Promise<Map<string, RelationSource[]>> {
    return this._getRelationSources(targetPaths, propertyKey, await this.linkTargets());
  }

  /** Variant sharing the resolver corpus across several reverse columns of one query. */
  private async _getRelationSources(
    targetPaths: string[],
    propertyKey: string,
    files: readonly LinkTargetRow[]
  ): Promise<Map<string, RelationSource[]>> {
    const result = new Map<string, RelationSource[]>();
    if (targetPaths.length === 0 || !propertyKey) return result;

    const rows = await this.db.query<{ source_path: string; source_title: string | null; target_path: string }>(
      `SELECT f.path AS source_path, f.title AS source_title, l.target_path AS target_path
       FROM links l
       JOIN files f ON f.id = l.source_id
       WHERE l.property_key = ?`,
      [propertyKey]
    );

    const targets = new Set(targetPaths);
    const { buildLinkTargetIndex, resolveLinkTargetIndexed } = await import("./LinkResolver.js");
    const corpus = buildLinkTargetIndex(files);
    const seen = new Set<string>();
    for (const row of rows) {
      const resolved = resolveLinkTargetIndexed(row.source_path, row.target_path, corpus);
      if (!resolved || !targets.has(resolved)) continue;
      if (resolved === row.source_path) continue; // a note never appears in its own reverse list
      const dedupeKey = `${resolved}\n${row.source_path}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const bucket = result.get(resolved) ?? [];
      bucket.push({ path: row.source_path, title: row.source_title || row.source_path });
      result.set(resolved, bucket);
    }
    for (const bucket of result.values()) {
      bucket.sort((a, b) => a.title.localeCompare(b.title));
    }
    return result;
  }

  /**
   * `_getRelationSources` as a reader with a narrower view sees it (`reach`): only sources in reach, each link of
   * theirs resolved among the notes in reach (`reachableResolver`), so a note of the same name outside can neither
   * take a source away nor be one.
   */
  private async _getRelationSourcesInReach(
    targetPaths: string[],
    propertyKey: string,
    files: readonly LinkTargetRow[],
    reach: Reach
  ): Promise<Map<string, RelationSource[]>> {
    const result = new Map<string, RelationSource[]>();
    if (targetPaths.length === 0 || !propertyKey) return result;
    const rows = await this.db.query<{ source_path: string; source_title: string | null; target_path: string }>(
      `SELECT f.path AS source_path, f.title AS source_title, l.target_path AS target_path
       FROM links l
       JOIN files f ON f.id = l.source_id
       WHERE l.property_key = ?`,
      [propertyKey]
    );
    const inReach = await reach.ask(rows.map((row) => row.source_path));
    const linking = rows.filter((row) => inReach.has(row.source_path));
    const resolve = await reachableResolver(files, linking.map((row) => ({ from: row.source_path, target: row.target_path })), reach);
    const targets = new Set(targetPaths);
    const seen = new Set<string>();
    for (const row of linking) {
      const resolved = resolve(row.source_path, row.target_path);
      if (!resolved || !targets.has(resolved) || resolved === row.source_path) continue;
      const key = `${resolved}\n${row.source_path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bucket = result.get(resolved) ?? [];
      bucket.push({ path: row.source_path, title: row.source_title || row.source_path });
      result.set(resolved, bucket);
    }
    for (const bucket of result.values()) bucket.sort((a, b) => a.title.localeCompare(b.title));
    return result;
  }

  /**
   * A row's own values as a reader with a narrower view may see them (`queryDatabaseFiles` `withhold`): each link in
   * a property withheld where the rule says so — under "in-reach" where it means no note in reach, under
   * "any-kept-back" where it could mean one out of reach —, read by the one reading of a link the views use
   * (`redactDeniedLinksIn`), the note's name (`file.name`, a title of its properties) the same way, and the hidden
   * keys set to nothing. Computed columns (reverse, rollup) are left as they
   * are: they are made of notes in reach already.
   */
  private async _withholdRowValues(result: any[], reach: Reach, withhold: { rule: LinkRule; hiddenKeys?: readonly string[] }, only?: ReadonlySet<string>, held?: { unheld: WeakSet<object>; computed: readonly string[] }): Promise<void> {
    const hidden = new Set((withhold.hiddenKeys ?? []).map((key) => key.toLowerCase()));
    // A note's own values: its properties, and its name — which is the title of its properties where it has one, and
    // holds a link like any of them (review of R19, wave 2). The other `file.` fields are its path, made by nobody.
    // `only`: the keys (lower case) anyone reads of these rows — a rollup reads one key of the notes it reaches.
    const own = (key: string) => (key === "file.name" || (!key.startsWith("file.") && !key.startsWith("formula."))) && (!only || only.has(key.toLowerCase()));
    // The values have been read from the view of each note's properties block already (`_viewsOfProperties`); what
    // stands in them now is withheld once more by the same rule, as every view withholds a value it shows.
    // 1. Every link target of every value, by row — read once per text of a note (`VALUE_TARGETS`), and what a text
    // shows once its withheld links are taken out, for the links withheld from it.
    const keptTargets = valueTargetsOf(this.db);
    const asked: { from: string; target: string }[] = [];
    // Each row's kept texts, and where its links stand in `asked`: a row none of whose links is withheld stays as it is.
    const kept: (ValueTexts | null)[] = [];
    const ends: number[] = [];
    for (const row of result) {
      const from = String(row["file.path"] ?? "");
      const sha = typeof row["file.revision"] === "string" ? row["file.revision"] : "";
      let entry: ValueTexts | null = null;
      // `held`: a row whose own values withhold nothing from this reader (`queryDatabaseFiles`): of it only its name
      // and the columns computed over other notes are read.
      const asHeld = held !== undefined && !held.unheld.has(row);
      for (const key of asHeld ? held!.computed : Object.keys(row)) {
        if (!own(key) || !Object.prototype.hasOwnProperty.call(row, key)) continue;
        const value = row[key];
        if (hidden.size && hidden.has(key.toLowerCase())) continue;
        for (const text of stringsOf(value)) {
          if (!mayHoldAWithheldLink(text)) continue;
          if (!entry) {
            entry = keptTargets.get(from) ?? null;
            if (!entry || !sha || entry.sha !== sha) {
              entry = { sha, texts: new Map(), shown: new Map() };
              if (sha) keptTargets.set(from, entry);
            }
          }
          let targets = entry.texts.get(text);
          if (!targets) {
            const found: string[] = [];
            redactDeniedLinksIn(ReaderView.of(text), (target) => {
              found.push(target);
              return false;
            });
            targets = found;
            entry.texts.set(text, targets);
          }
          for (const target of targets) asked.push({ from, target });
        }
      }
      kept.push(entry);
      ends.push(asked.length);
    }
    // 2. What each could mean, and which of those are in reach — in one question.
    const denied = asked.length ? await this._linksDeniedInReach(asked, reach, withhold.rule) : () => false;
    // 3. The values, withheld.
    for (let index = 0; index < result.length; index++) {
      const row = result[index];
      const from = String(row["file.path"] ?? "");
      let any = false;
      for (let i = index ? ends[index - 1]! : 0; i < ends[index]! && !any; i++) any = denied(from, asked[i]!.target);
      if (!any) {
        if (hidden.size) for (const key of Object.keys(row)) if (own(key) && hidden.has(key.toLowerCase())) row[key] = null;
        continue;
      }
      const entry = kept[index]!;
      const shown = (text: string) => {
        if (!mayHoldAWithheldLink(text)) return text;
        // A text none of whose links is withheld stands as it is.
        const targets = entry.texts.get(text);
        if (!targets) return redactDeniedLinksIn(ReaderView.of(text), (target) => denied(from, target)).view.text;
        const mask = targets.map((target) => (denied(from, target) ? "1" : "0")).join("");
        if (!mask.includes("1")) return text;
        const known = entry.shown.get(text);
        if (known?.mask === mask) return known.text;
        const out = redactDeniedLinksIn(ReaderView.of(text), (target) => denied(from, target)).view.text;
        entry.shown.set(text, { mask, text: out });
        return out;
      };
      for (const key of Object.keys(row)) {
        if (!own(key)) continue;
        if (hidden.has(key.toLowerCase())) {
          row[key] = null;
          continue;
        }
        row[key] = shownValue(row[key], shown);
      }
    }
  }

  /**
   * Whether a link a note holds is withheld from a reader with a narrower view (`reach`), for many at once: under
   * "in-reach" where it means no note in reach, under "any-kept-back" where it could mean one out of reach — what it
   * could mean read from the names of all files (`filesALinkCouldMean`), and the reach asked once for all of them.
   */
  private async _linksDeniedInReach(asked: readonly { from: string; target: string }[], reach: Reach, rule: LinkRule): Promise<(from: string, target: string) => boolean> {
    const memo = this._judged(reach);
    const all = new Set<string>();
    if (asked.length) {
      const names = await this._namesOf(memo);
      for (const { from, target } of asked) for (const path of meaningsOf(memo, names, from, target)) all.add(path);
    }
    const inReach = all.size ? await reach.ask(all) : new Set<string>();
    return (from, target) => deniedBy(rule, memo.meanings.get(meaningKey(from, target)) ?? [], inReach);
  }

  /**
   * What one query's reach is told about links (`JUDGED`): the names of all files, read once for it and kept by index
   * for as long as the files the index lists stay the same (`NAMES`) — and when they change, what was kept of a note
   * that is no longer there goes with it (`forgetGoneNotes`).
   */
  private _judged(reach: Reach): { names: Promise<LinkNameIndex> | null; meanings: Map<string, string[]> } {
    let memo = JUDGED.get(reach);
    if (!memo) {
      memo = { names: null, meanings: new Map() };
      JUDGED.set(reach, memo);
    }
    return memo;
  }

  /** The names of all files for one query (`_judged`), read only where a link is asked about. */
  private _namesOf(judged: { names: Promise<LinkNameIndex> | null; meanings: Map<string, string[]> }): Promise<LinkNameIndex> {
    judged.names ??= (async () => {
      const keys = await this.db.query<{ k: string }>(FILE_KEYS_SQL);
      const known = NAMES.get(this.db);
      if (known && sameKeys(known.keys, keys)) {
        judged.meanings = known.meanings;
        return known.names;
      }
      const files = await this.linkTargets();
      forgetGoneNotes(this.db, files);
      const names = buildLinkNameIndex(files);
      NAMES.set(this.db, { keys: keys.map((row) => row.k), names, meanings: judged.meanings });
      return names;
    })();
    return judged.names;
  }

  /**
   * `_linksDeniedInReach` for the blocks of many notes at once, each with its link targets: whether any link of each is
   * withheld, and which. What each link of a note could mean is kept with the note (`Meant`) for as long as the names
   * of all files stay the same: a query over a vault whose notes it read before resolves no link again and asks the
   * reach once for all of them.
   */
  private async _blocksDenied(froms: readonly string[], targetsOf: readonly (readonly string[])[], holders: readonly { meant?: Meant }[], reach: Reach, rule: LinkRule): Promise<{ any: (index: number) => boolean; denied: (from: string, target: string) => boolean }> {
    const memo = this._judged(reach);
    const names = froms.length ? await this._namesOf(memo) : null;
    const meant: Meant[] = new Array(froms.length);
    const all: string[] = [];
    for (let index = 0; index < froms.length; index++) {
      const targets = targetsOf[index]!;
      const holder = holders[index]!;
      let known = holder.meant;
      if (!known || known.names !== names || known.targets !== targets) {
        known = { names: names!, targets, lists: targets.map((target) => meaningsOf(memo, names!, froms[index]!, target)) };
        if (Object.isExtensible(holder)) holder.meant = known;
      }
      meant[index] = known;
      for (const paths of known.lists) for (const path of paths) all.push(path);
    }
    const inReach = await reach.judge(all);
    let byFrom: Map<string, Meant> | null = null;
    return {
      any: (index) => {
        for (const paths of meant[index]!.lists) if (deniedBy(rule, paths, inReach)) return true;
        return false;
      },
      denied: (from, target) => {
        byFrom ??= new Map(froms.map((path, index) => [path, meant[index]!]));
        const known = byFrom.get(from);
        const at = known ? known.targets.indexOf(target) : -1;
        return deniedBy(rule, at >= 0 ? known!.lists[at]! : names ? meaningsOf(memo, names, from, target) : [], inReach);
      },
    };
  }

  /**
   * The properties of notes as a reader with a narrower view sees them (`propertiesInView`, review of R19, wave 2):
   * each note's block read from the search table, its links withheld by the reader's rule, its values, title and tags
   * read from that text as the index reads a note. Only notes whose block could hold a link and of which the index
   * holds values are answered for: of a note it holds none of (a line too long to read, a block YAML cannot read) the
   * reader sees none either. The text behind a block is read only where it is longer than the head, and for the tags
   * only where a tag the view takes away could stand in it too (`tagsInView`); a view is formed once per block and
   * withheld links (`propertiesInView`). `tags`: whether the caller reads the notes' tags. `revisions`: the hash of
   * each note's text where the caller read it with the note already, else asked here.
   */
  private async _viewsOfProperties(paths: readonly string[], reach: Reach, rule: LinkRule, keys?: ReadonlySet<string>, tags = false, shas: readonly unknown[] | null = null): Promise<Map<string, PropertiesView>> {
    const views = new Map<string, PropertiesView>();
    const inOrder = await this._viewsInOrder(paths, shas, reach, rule, keys, tags);
    for (let index = 0; index < paths.length; index++) if (inOrder[index]) views.set(paths[index]!, inOrder[index]!);
    return views;
  }

  /**
   * `_viewsOfProperties`, answered in the order of `paths` (undefined where a note is answered for by none). `shas`:
   * the hash of each note's text where the caller read it with the note already, else asked here.
   */
  private async _viewsInOrder(paths: readonly string[], shas: readonly unknown[] | null, reach: Reach, rule: LinkRule, keys?: ReadonlySet<string>, tags = false, found?: readonly (BlockEntry | undefined)[]): Promise<(PropertiesView | undefined)[]> {
    // Only some keys read (a rollup reads one of the notes it reaches): the block cut to those, so a link in another
    // key is asked about by nobody (review of R19, wave 2). A note's name is its title.
    const cut = keys && keys.has("file.name") ? new Set([...keys, "title"]) : keys;
    const kept = blocksOf(this.db);
    const views: (PropertiesView | undefined)[] = new Array(paths.length);
    // Which text the index holds of each note first: what was read of the same text before is taken as it was.
    const entries: (BlockEntry | undefined)[] = new Array(paths.length);
    const unread: number[] = [];
    let shaOf: (index: number) => unknown = (index) => shas![index];
    if (!shas) {
      const asked = new Map<string, string | null>();
      for (let i = 0; i < paths.length; i += 400) {
        const slice = paths.slice(i, i + 400);
        const rows = await this.db.query<{ path: string; sha: string | null }>(
          `SELECT f.path AS path, f.sha256 AS sha FROM files f WHERE f.path IN (${slice.map(() => "?").join(",")}) AND EXISTS (SELECT 1 FROM properties p WHERE p.file_id = f.id)`,
          slice,
        );
        for (const { path, sha } of rows) asked.set(path, sha);
      }
      shaOf = (index) => (asked.has(paths[index]!) ? (asked.get(paths[index]!) ?? "") : undefined);
    }
    for (let index = 0; index < paths.length; index++) {
      const sha = shaOf(index);
      if (sha === undefined) continue;
      // `found`: what the caller found kept of each note already.
      const entry = found ? found[index] : kept.get(paths[index]!);
      if (entry && typeof sha === "string" && sha && entry.sha === sha) entries[index] = entry;
      else unread.push(index);
    }
    const read = async (indexes: readonly number[]) => {
      if (indexes.length === 0) return;
      const fresh = await this._readBlocks(indexes.map((index) => paths[index]!));
      for (const index of indexes) {
        const entry = fresh.get(paths[index]!);
        if (!entry) continue;
        // Kept only where the index says which text it holds: a row without a hash is read anew each time.
        if (entry.sha) kept.set(paths[index]!, entry);
        else kept.delete(paths[index]!);
        // The values a note is answered with and the view of it are of one text (round 12 of the review of R19, wave
        // 2): a block of another text than the one the values were read of is no view of them — the note is withheld
        // below, never shown as held.
        const sha = shaOf(index);
        if (typeof sha === "string" && sha && entry.sha !== sha) continue;
        entries[index] = entry;
      }
    };
    await read(unread);
    // A note asked about whose block was not to be had any more is withheld, never taken for one without links (round
    // 11 of the review of R19, wave 2): the index changed between the two looks.
    for (const index of unread) if (!entries[index]) views[index] = PROPERTIES_WITHHELD;
    // The block each answer is read of: the note's, or cut to the keys asked — kept with the note by those keys, so a
    // link in another key is asked about by nobody, and a block is cut once per text.
    const asKey = cut ? [...cut].sort().join("\u0000") : null;
    if (cut && asKey) {
      await read(unread.length === paths.length ? [] : entries.flatMap((entry, index) => (entry && entry.block === undefined && !entry.cuts?.has(asKey) ? [index] : [])));
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index];
        if (!entry || entry.cuts?.has(asKey)) continue;
        if (typeof entry.block !== "string") {
          // Let go and not to be had again: withheld (round 11).
          if (entry.block === undefined) views[index] = PROPERTIES_WITHHELD;
          continue;
        }
        entry.memo ??= new BlockMemo();
        const block = cutToKeys(entry.block, cut, entry.memo);
        (entry.cuts ??= new Map()).set(asKey, { block, targets: block === null ? [] : linkTargetsOfBlock(block, entry.memo) });
      }
    }
    const answerOf = (entry: BlockEntry): { block: string | null | undefined; targets: readonly string[]; meant?: Meant } =>
      asKey ? (entry.cuts?.get(asKey) ?? NO_ANSWER) : entry;
    // The notes with links, in one question for all of them.
    const asked: number[] = [];
    const froms: string[] = [];
    const targets: (readonly string[])[] = [];
    const holders: { meant?: Meant }[] = [];
    for (let index = 0; index < paths.length; index++) {
      const entry = entries[index];
      if (!entry) continue;
      const answer = answerOf(entry);
      if (answer.targets.length === 0) continue;
      asked.push(index);
      froms.push(paths[index]!);
      targets.push(answer.targets);
      holders.push(answer);
    }
    if (asked.length === 0) return views;
    const { any, denied } = await this._blocksDenied(froms, targets, holders, reach, rule);
    // A block none of whose links is withheld is the index's (`PROPERTIES_AS_HELD`): of it only its links are kept,
    // and nothing more is read (round 10 of the review of R19, wave 2). The text of the others is read again where it
    // was let go: a block whose link a reader may not follow is read as YAML, its views kept with the note.
    const withheld: number[] = [];
    for (let k = 0; k < asked.length; k++) {
      const index = asked[k]!;
      if (any(k)) {
        withheld.push(index);
        entries[index]!.withheldFrom = true;
        continue;
      }
      views[index] = PROPERTIES_AS_HELD;
      // Let go for the queries to come, never for one that runs: another reader's query may have judged this note to
      // withhold a link from its reader and not read its view yet (round 11 of the review of R19, wave 2). So the
      // kept entry is replaced by one without the block, never changed — what a query holds stays as it found it.
      const entry = entries[index]!;
      const path = paths[index]!;
      if (!asKey && entry.block !== undefined && !entry.withheldFrom && kept.get(path) === entry) kept.set(path, { sha: entry.sha, block: undefined, memo: null, targets: entry.targets, meant: entry.meant });
    }
    // Read again where it was let go; a block cut to the keys asked is kept with its cut.
    await read(withheld.filter((index) => answerOf(entries[index]!).block === undefined));
    for (const index of withheld) {
      const entry = entries[index]!;
      const block = answerOf(entry).block;
      // Judged to withhold a link and its block not to be had: withheld, never shown as held (round 11).
      if (typeof block !== "string") {
        views[index] = PROPERTIES_WITHHELD;
        continue;
      }
      entry.memo ??= new BlockMemo();
      const from = paths[index]!;
      views[index] = propertiesInView(block, (target) => denied(from, target), entry.memo);
    }
    // The tags of a note whose view withholds a link: those the index holds of it, less what only its block gave, and
    // the view's — the text behind the block read only where a tag taken away could stand in it as well.
    if (!cut && tags) {
      // Tags read of the same text and links before are kept with the view (`BlockMemo`).
      const seen = withheld.filter((index) => views[index] && views[index]!.seen !== null && views[index]!.tags === null);
      const seenPaths = seen.map((index) => paths[index]!);
      const held = await this._tagsOf(seenPaths);
      const texts = await this._noteTexts(seen.filter((index) => tagsNeedTheText(views[index]!)).map((index) => paths[index]!));
      for (const index of seen) {
        const sha = entries[index]?.sha;
        const own = held.get(paths[index]!);
        const text = texts.get(paths[index]!);
        // Tags and text of another text than the block's: the note is withheld (round 12). A block that kept its
        // withheld link and changed its tags in between would otherwise show the tags of both texts at once — `[c, a]`
        // where the reader is shown `[a]` before and `[c]` after (`vault-query-readers-together.test.ts`); the text is
        // read after the tags, so its own hash catches a change between those two reads.
        if (!own || (sha && own.sha !== sha) || (text && sha && text.sha !== sha)) {
          views[index] = PROPERTIES_WITHHELD;
          continue;
        }
        const content = text?.content;
        const span = content === undefined ? null : frontmatterSpan(content);
        tagsInView(views[index]!, own.tags, content === undefined ? undefined : span ? content.slice(span.end) : content);
      }
    }
    return views;
  }

  /**
   * The properties blocks of notes from the search table, by path, with the hash of the text the index holds: the
   * head of a note first — a block is rarely longer —, the rest only where its block runs on. A block that could hold
   * no link is none (null); of the others the link targets are read (`linkTargetsOfBlock`).
   */
  private async _readBlocks(paths: readonly string[]): Promise<Map<string, BlockEntry>> {
    const read = new Map<string, BlockEntry>();
    const take = (path: string, sha: unknown, content: string) => {
      const span = frontmatterSpan(content);
      const block = span ? propertiesBlockOf(content.slice(0, span.end)) : null;
      const memo = block === null ? null : new BlockMemo();
      read.set(path, { sha: typeof sha === "string" ? sha : "", block, memo, targets: block === null ? [] : linkTargetsOfBlock(block, memo!) });
    };
    const whole: string[] = [];
    for (let i = 0; i < paths.length; i += 400) {
      const slice = paths.slice(i, i + 400);
      const heads = await this.db.query<{ path: string; head: string; whole: number; sha: string | null }>(
        `SELECT n.path AS path, substr(n.content, 1, ${PROPERTIES_HEAD}) AS head, length(n.content) <= ${PROPERTIES_HEAD} AS whole, f.sha256 AS sha FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${slice.map(() => "?").join(",")}) AND EXISTS (SELECT 1 FROM properties p WHERE p.file_id = f.id)`,
        slice,
      );
      for (const { path, head, whole: all, sha } of heads) {
        if (typeof head !== "string" || !(head.startsWith("---") || head.startsWith("\uFEFF---"))) {
          take(path, sha, "");
          continue;
        }
        // The whole note, or a block that closes with a line break inside the head; else the block runs on: read whole.
        const span = Number(all) === 1 ? null : frontmatterSpan(head);
        if (Number(all) === 1 || (span !== null && span.end < head.length)) take(path, sha, head);
        else whole.push(path);
      }
    }
    for (let i = 0; i < whole.length; i += 400) {
      const slice = whole.slice(i, i + 400);
      const rows = await this.db.query<{ path: string; content: string; sha: string | null }>(
        `SELECT n.path AS path, n.content AS content, f.sha256 AS sha FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${slice.map(() => "?").join(",")})`,
        slice,
      );
      for (const { path, content, sha } of rows) if (typeof content === "string") take(path, sha, content);
    }
    return read;
  }

  /** The tags the index holds of notes, by path, as it holds them, with the hash of the text they are of. */
  private async _tagsOf(paths: readonly string[]): Promise<Map<string, { sha: string; tags: string[] }>> {
    const tags = new Map<string, { sha: string; tags: string[] }>();
    for (let i = 0; i < paths.length; i += 400) {
      const slice = paths.slice(i, i + 400);
      const rows = await this.db.query<{ path: string; sha: string | null; tag: string | null }>(
        `SELECT f.path AS path, f.sha256 AS sha, t.tag AS tag FROM files f LEFT JOIN tags t ON t.file_id = f.id WHERE f.path IN (${slice.map(() => "?").join(",")})`,
        slice,
      );
      for (const { path, sha, tag } of rows) {
        let held = tags.get(path);
        if (!held) {
          held = { sha: typeof sha === "string" ? sha : "", tags: [] };
          tags.set(path, held);
        }
        if (typeof tag === "string") held.tags.push(tag);
      }
    }
    return tags;
  }

  /**
   * Notes as a reader with a narrower view sees them (review of R19, wave 2): its title and its tags, read from the
   * view of the note's properties block (`propertiesInView`) — the one place a tool that names a note by its title or
   * tells its tags takes them from for such a reader. Only notes whose view withholds a link are answered for; any
   * other the reader sees as the index holds it. `reach` and `rule` as for `queryDatabaseFiles` (`withhold`).
   */
  async notesAsSeen(paths: readonly string[], reach: (paths: readonly string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>>, rule: LinkRule): Promise<Map<string, { title: string; tags: readonly string[] }>> {
    const seen = new Map<string, { title: string; tags: readonly string[] }>();
    const asked = [...new Set(paths.filter((path) => typeof path === "string" && path))];
    if (asked.length === 0) return seen;
    for (const [path, view] of await this._viewsOfProperties(asked, reachOf(reach), rule, undefined, true)) {
      if (view.seen === null) continue;
      const name = path.split(/[/\\]/).pop()?.replace(/\.md$/i, "") ?? path;
      seen.set(path, { title: view.title || name, tags: [...(view.tags ?? [])] });
    }
    return seen;
  }

  /** Notes' texts as the search table holds them, by path. */
  private async _noteTexts(paths: readonly string[]): Promise<Map<string, { sha: string; content: string }>> {
    const texts = new Map<string, { sha: string; content: string }>();
    for (let i = 0; i < paths.length; i += 400) {
      const slice = paths.slice(i, i + 400);
      const rows = await this.db.query<{ path: string; content: string; sha: string | null }>(
        `SELECT n.path AS path, n.content AS content, f.sha256 AS sha FROM ${FILE_AND_FULL_TEXT_ROW} WHERE f.path IN (${slice.map(() => "?").join(",")})`,
        slice,
      );
      for (const { path, content, sha } of rows) if (typeof content === "string") texts.set(path, { sha: typeof sha === "string" ? sha : "", content });
    }
    return texts;
  }

  /**
   * One note's values (`values`, its keys as the index holds them) as the view of its properties gives them: all of
   * them anew where the view withholds a link, else those YAML read differently from their text, as written.
   */
  private static _valuesInView(values: Record<string, any>, view: PropertiesView): Record<string, any> {
    // Nothing withheld (`PROPERTIES_AS_HELD`): the values the index holds, as every other reader is shown them.
    if (!view.data) return values;
    const seen: Record<string, any> = { ...view.data };
    withValuesAsWritten(seen, view.written);
    return seen;
  }

  /**
   * Fill the rollup columns of one result set.
   *
   * A rollup reaches through a link column of THIS base (a stored relation or a
   * computed reverse column — both hold wiki-link strings by the time we get
   * here) and aggregates one property of the notes on the other side.
   *
   * Deliberately NOT supported: a rollup whose `through` is itself a rollup.
   * Chaining derivations would make the order of enrichment part of the file
   * format, and a cycle would be a hang rather than a wrong number. Such a
   * column simply stays empty.
   */
  private async _enrichRollups(config: any, result: any[], reach: Reach | null = null, withhold?: { rule: LinkRule; hiddenKeys?: readonly string[] }): Promise<void> {
    const columns = (config?.columns ?? {}) as Record<string, any>;
    const specs: Array<[string, RollupSpec]> = [];
    for (const [name, col] of Object.entries(columns)) {
      const spec = normalizeRollup((col as any)?.rollup);
      if (!spec) continue;
      if (columns[spec.through]?.rollup) continue; // no rollup over a rollup
      specs.push([name, spec]);
    }
    if (specs.length === 0 || result.length === 0) return;

    // Every link value that any rollup needs to follow, resolved once — by
    // the link rule over the one corpus. A rollup reaches through to NOTES
    // only: an attachment or a database carries no properties.
    const corpus = await this.linkTargets();
    const throughOf = (row: any, through: string): unknown => {
      let raw = row[through];
      if (raw === undefined) {
        // A hidden through-property need not be a visible/configured column.
        // Apply the same case fallback as for the linked value itself.
        const key = Object.keys(row).find((key) => key.toLowerCase() === through.toLowerCase());
        if (key !== undefined) raw = row[key];
      }
      return raw;
    };
    const linksOf = (raw: unknown): string[] =>
      (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map((one) => wikiLinkTarget(one)).filter((target): target is string => Boolean(target));
    // A reader with a narrower view follows a link only to notes in reach, resolved among them (`reachableResolver`).
    const linkedNote = reach
      ? await reachableResolver(
          corpus,
          result.flatMap((row) => specs.flatMap(([, spec]) => linksOf(throughOf(row, spec.through)).map((target) => ({ from: row["file.path"] || "", target })))),
          reach
        )
      : noteLinkResolver(corpus);

    const linkedPaths = new Set<string>();
    const perRow = new Map<any, Map<string, string[]>>();
    for (const row of result) {
      const byThrough = new Map<string, string[]>();
      for (const [, spec] of specs) {
        if (byThrough.has(spec.through)) continue;
        const targets: string[] = [];
        for (const target of linksOf(throughOf(row, spec.through))) {
          const resolved = linkedNote(row["file.path"] || "", target);
          if (!resolved) continue;
          targets.push(resolved);
          linkedPaths.add(resolved);
        }
        byThrough.set(spec.through, targets);
      }
      perRow.set(row, byThrough);
    }
    if (linkedPaths.size === 0) {
      for (const row of result) for (const [name, spec] of specs) row[name] = aggregateRollup(spec, []);
      return;
    }

    // One bulk load of the linked notes' properties, chunked like the main query.
    const paths = [...linkedPaths];
    const byPath = new Map<string, Record<string, any>>();
    // The text each linked note's values were read of: its view is formed of the same one (round 12).
    const revisionOf = new Map<string, unknown>();
    const chunk = 500;
    for (let i = 0; i < paths.length; i += chunk) {
      const slice = paths.slice(i, i + chunk);
      const placeholders = slice.map(() => "?").join(",");
      const rows = await this.db.query<any>(
        `SELECT f.path AS path, f.title AS title, f.mtime_local AS mtime_local, f.size_bytes AS size_bytes, f.sha256 AS sha,
                p.key AS key, p.value AS value, p.type AS type
         FROM files f LEFT JOIN properties p ON p.file_id = f.id
         WHERE f.path IN (${placeholders})`,
        slice
      );
      for (const r of rows) {
        let bucket = byPath.get(r.path);
        if (!bucket) {
          revisionOf.set(r.path, r.sha ?? "");
          bucket = {
            "file.name": r.title || r.path.split(/[/\\]/).pop()?.replace(/\.md$/i, "") || "",
            "file.path": r.path,
            "file.mtime": r.mtime_local,
            "file.size": r.size_bytes,
          };
          byPath.set(r.path, bucket);
        }
        if (r.key == null) continue;
        bucket[r.key] = decodeIndexedProperty(r.type, r.value);
      }
    }
    // The linked notes' values as this reader sees them: a condition, a count or a list over them runs on what the
    // reader is shown, never on a withheld link's words (review of R19, wave 2: `countWhere` counted the raw value).
    // Only the keys the rollups read: the other values of those notes are shown to nobody (review of R19, wave 2).
    if (reach && withhold) {
      const read = new Set(specs.flatMap(([, spec]) => (spec.of ? [spec.of.toLowerCase()] : [])));
      if (read.size) {
        const reading = [...byPath].filter(([, bucket]) => mayHoldALink(Object.fromEntries(Object.entries(bucket).filter(([key]) => read.has(key.toLowerCase()))))).map(([path]) => path);
        for (const [path, view] of await this._viewsOfProperties(reading, reach, withhold.rule, read, false, reading.map((path) => revisionOf.get(path) ?? ""))) {
          const bucket = byPath.get(path)!;
          const own = Object.fromEntries(Object.entries(bucket).filter(([key]) => !key.startsWith("file.")));
          for (const key of Object.keys(own)) delete bucket[key];
          Object.assign(bucket, VaultQueryService._valuesInView(own, view));
          if (view.data) bucket["file.name"] = view.title || path.split(/[/\\]/).pop()?.replace(/\.md$/i, "") || "";
        }
        await this._withholdRowValues([...byPath.values()], reach, withhold, read);
      }
    }

    for (const row of result) {
      const byThrough = perRow.get(row)!;
      for (const [name, spec] of specs) {
        const targets = byThrough.get(spec.through) ?? [];
        const values = targets.map((t) => {
          const props = byPath.get(t);
          if (!props || !spec.of) return undefined;
          if (props[spec.of] !== undefined) return props[spec.of];
          // Same case-insensitive fallback the main query applies: a note may
          // spell its key "Frist" while the column is "frist".
          const lower = spec.of.toLowerCase();
          for (const k of Object.keys(props)) if (k.toLowerCase() === lower) return props[k];
          return undefined;
        });
        row[name] = aggregateRollup(spec, values);
      }
    }
  }


  /**
   * Incoming FRONTMATTER property links (any property key) that resolve to one
   * of `targetPaths` — the "assigned elements" edge set of the cascade-deletion
   * plan. Body links never count as an assignment (property_key IS NOT NULL),
   * self-links are excluded, and each (target, source, propertyKey) pair
   * appears once. Map keys are the requested target paths; targets without
   * incoming property links are absent.
   */
  async getIncomingRelationRefs(targetPaths: string[]): Promise<Map<string, IncomingRelationRef[]>> {
    const result = new Map<string, IncomingRelationRef[]>();
    if (targetPaths.length === 0) return result;

    const files = await this.linkTargets();
    const rows = await this.db.query<{
      source_path: string;
      source_title: string | null;
      target_path: string;
      property_key: string;
    }>(
      `SELECT f.path AS source_path, f.title AS source_title, l.target_path AS target_path, l.property_key AS property_key
       FROM links l
       JOIN files f ON f.id = l.source_id
       WHERE l.property_key IS NOT NULL`
    );

    const targets = new Set(targetPaths);
    const { buildLinkTargetIndex, resolveLinkTargetIndexed } = await import("./LinkResolver.js");
    const corpus = buildLinkTargetIndex(files);
    const seen = new Set<string>();
    for (const row of rows) {
      const resolved = resolveLinkTargetIndexed(row.source_path, row.target_path, corpus);
      if (!resolved || !targets.has(resolved)) continue;
      if (resolved === row.source_path) continue; // a note is never its own sub-element
      const dedupeKey = `${resolved}\n${row.source_path}\n${row.property_key}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const bucket = result.get(resolved) ?? [];
      bucket.push({
        path: row.source_path,
        title: row.source_title || row.source_path,
        propertyKey: row.property_key,
      });
      result.set(resolved, bucket);
    }
    for (const bucket of result.values()) {
      bucket.sort((a, b) => a.title.localeCompare(b.title) || a.propertyKey.localeCompare(b.propertyKey));
    }
    return result;
  }

  /**
   * Finds all files that have a specific tag.
   */
  async getFilesByTag(tag: string): Promise<FileRecord[]> {
    const sql = `
      SELECT DISTINCT f.id AS id, f.path AS path, f.title AS title, f.mtime_local AS mtime_local, f.size_bytes AS size_bytes
      FROM tags t
      JOIN files f ON f.id = t.file_id
      WHERE (t.tag = ? OR t.tag LIKE ?) AND ${visiblePathSql("f.path")}
    `;
    return await this.db.query(sql, [tag, `${tag}/%`]);
  }

  /**
   * Retrieves all unique tags and their file counts.
   */
  async getAllTags(): Promise<{tag: string, count: number}[]> {
    const sql = `
      SELECT tag, COUNT(DISTINCT file_id) as count
      FROM tags
      WHERE file_id IN (SELECT id FROM files WHERE ${visiblePathSql("path")})
      GROUP BY tag
      ORDER BY tag ASC
    `;
    return await this.db.query(sql, []);
  }

  /**
   * Retrieves all unique folders in the vault.
   */
  async getAllFolders(): Promise<string[]> {
    const sql = `SELECT DISTINCT path FROM files`;
    const files = await this.db.query<{path: string}>(sql, []);
    const folders = new Set<string>();
    for (const f of files) {
      if (f.path.includes("/")) {
        const parts = f.path.split("/");
        parts.pop(); // remove filename
        let current = "";
        for (const p of parts) {
          current = current ? current + "/" + p : p;
          folders.add(current);
        }
      }
    }
    return Array.from(folders).sort();
  }

  /**
   * Retrieves frontmatter/properties for a specific file.
   */
  async getFileProperties(path: string): Promise<Record<string, any>> {
    const sql = `
      SELECT p.key AS key, p.value AS value, p.type AS type
      FROM properties p
      JOIN files f ON f.id = p.file_id
      WHERE f.path = ?
    `;
    const rows = await this.db.query(sql, [path]);
    
    const props: Record<string, any> = {};
    for (const row of rows) {
      const type = row.type || row.TYPE;
      const key = row.key || row.KEY;
      const value = row.value !== undefined ? row.value : row.VALUE;
      
      if (!key) continue;

      props[key] = decodeIndexedProperty(type, value);
    }
    return props;
  }

  /**
   * Every note that carries a provider-task anchor (`plainva.pim`), grouped by
   * the provider's task uid.
   *
   * This exists for the task reconciler's ADOPTION step, and its shape is
   * driven by what that step must not do: read the vault. The reconciler used
   * to locate an anchored note by reading EVERY note from disk, once per task —
   * on a fresh device that is one pass over the vault per remote task (200
   * tasks over 5000 notes is a million reads). The whole `plainva` namespace
   * lives in a single indexed row as JSON, so one query answers it.
   *
   * `ctime` rides along because the choice between several notes with the same
   * uid is partly an age question; malformed rows are skipped rather than
   * throwing, exactly like getDocumentIcons.
   */
  async getTaskAnchors(): Promise<Map<string, TaskAnchorRecord[]>> {
    const rows = await this.db.query(
      `SELECT f.path AS path, f.ctime AS ctime, p.value AS value
       FROM properties p
       JOIN files f ON f.id = p.file_id
       WHERE p.key = ?`,
      [PLAINVA_NAMESPACE_KEY],
    );
    const byUid = new Map<string, TaskAnchorRecord[]>();
    for (const row of rows as any[]) {
      const path = String(row.path ?? row.PATH ?? "");
      const raw = row.value ?? row.VALUE;
      if (!path || typeof raw !== "string") continue;
      let pim: any;
      try {
        pim = JSON.parse(raw)?.pim;
      } catch {
        continue; // malformed namespace JSON — no anchor for this file
      }
      if (!pim || typeof pim !== "object" || pim.kind !== "task") continue;
      const uid = typeof pim.uid === "string" ? pim.uid : "";
      const list = typeof pim.list === "string" ? pim.list : "";
      if (!uid || !list) continue;
      const rawCtime = row.ctime ?? row.CTIME;
      const rec: TaskAnchorRecord = {
        path,
        uid,
        list,
        ctime: rawCtime == null ? null : Number(rawCtime),
        ...(typeof pim.account === "string" && pim.account ? { account: pim.account } : {}),
        ...(typeof pim.provider === "string" && pim.provider ? { provider: pim.provider } : {}),
        ...(typeof pim.identity === "string" && pim.identity ? { identity: pim.identity } : {}),
      };
      const list_ = byUid.get(uid);
      if (list_) list_.push(rec);
      else byUid.set(uid, [rec]);
    }
    return byUid;
  }

  /**
   * Path -> the `plainva` namespace of every note that carries an AI rule of
   * its own (`plainva.ai`), straight from the index — the whole namespace is
   * one row of JSON, so one query answers it.
   *
   * For a caller that has to decide the privacy gate for MANY notes at once
   * and cannot read each of them: the list of titles the system's assistant
   * may know (AI harness P4.7). A note without an entry here has no rule of
   * its own; its folder's rules and the default decide. The index follows a
   * file by one pass — a caller that must not be wrong about ONE note reads
   * that note, as every other door of the assistant does.
   *
   * Malformed rows are skipped rather than throwing, like getDocumentIcons;
   * `ai` that is no object is returned as it is, for the policy's parser to
   * ignore.
   */
  async getOwnAiRules(): Promise<Map<string, { ai: unknown }>> {
    const rows = await this.db.query(
      `SELECT f.path AS path, p.value AS value
       FROM properties p
       JOIN files f ON f.id = p.file_id
       WHERE p.key = ?`,
      [PLAINVA_NAMESPACE_KEY],
    );
    const rules = new Map<string, { ai: unknown }>();
    for (const row of rows as any[]) {
      const path = String(row.path ?? row.PATH ?? "");
      const raw = row.value ?? row.VALUE;
      if (!path || typeof raw !== "string") continue;
      try {
        const namespace = JSON.parse(raw);
        if (namespace && typeof namespace === "object" && "ai" in namespace) rules.set(path, { ai: (namespace as Record<string, unknown>).ai });
      } catch {
        /* malformed namespace JSON — no rule of its own for this file */
      }
    }
    return rules;
  }

  /**
   * Path -> document icon (value + optional tint) from the `plainva`
   * frontmatter namespace. Powers icon display in tabs and the file tree
   * straight from the index (no file reads). The namespace is stored as a
   * JSON string (type "object") by the indexer; malformed rows are skipped.
   */
  async getDocumentIcons(): Promise<Map<string, { icon: string; color?: string }>> {
    const sql = `
      SELECT f.path AS path, p.value AS value
      FROM properties p
      JOIN files f ON f.id = p.file_id
      WHERE p.key = ?
    `;
    const rows = await this.db.query(sql, [PLAINVA_NAMESPACE_KEY]);
    const icons = new Map<string, { icon: string; color?: string }>();
    for (const row of rows) {
      const path = String(row.path ?? row.PATH ?? "");
      const raw = row.value ?? row.VALUE;
      if (!path || typeof raw !== "string") continue;
      try {
        const meta = getPlainvaMeta({ [PLAINVA_NAMESPACE_KEY]: JSON.parse(raw) });
        if (meta.icon) icons.set(path, { icon: meta.icon, color: meta.iconColor });
      } catch {
        /* malformed namespace JSON — no icon for this file */
      }
    }
    return icons;
  }

  /**
   * Path -> title + mode for every indexed file, straight from the index (no
   * file reads). Powers the bookmarks list, which only stores paths yet must
   * show the same display name as the file tree: `title` is the frontmatter
   * `title` or, by default, the file name, and `mode` distinguishes
   * attachments so they keep their extension. The rows are those of
   * `linkTargets()` — a file queued for deletion is none of them: both shells
   * draw their links from this map, and a link is drawn as "not created yet"
   * exactly where a click would create the note.
   */
  async getDocumentTitles(): Promise<Map<string, { title: string; mode: string }>> {
    const rows = await this.db.query<{ path: string; title: string | null; mode: string | null }>(
      `SELECT path, title, mode FROM files WHERE is_deleted IS NULL OR is_deleted = 0`,
      [],
    );
    const titles = new Map<string, { title: string; mode: string }>();
    for (const row of rows) {
      if (!row.path) continue;
      titles.set(row.path, { title: row.title ?? "", mode: row.mode ?? "" });
    }
    return titles;
  }

  /**
   * Retrieves the distinct values used for a given frontmatter property, most-used
   * first. Powers select/status suggestions in the Properties panel: when no `.base`
   * schema curates a property's options, Plainva discovers them from actual usage
   * (Obsidian-safe — only the active scalar lives in each note).
   *
   * `folderPrefix` (e.g. "Calendar/Tagebuch/") scopes discovery to notes under that
   * folder, so a generic key like `status` reused across unrelated note types does
   * not mix vocabularies. An empty/omitted prefix keeps the vault-global behaviour.
   */
  async getKnownProperties(query = "", limit = 80): Promise<{ name: string; type: string; count: number }[]> {
    const rows = await this.db.query<{ name: string; type: string; count: number }>(
      `WITH used AS (
        SELECT key, type, COUNT(DISTINCT file_id) AS uses FROM properties
        WHERE key LIKE ? ESCAPE '\\' GROUP BY key, type
      ), ranked AS (
        SELECT key AS name, type, SUM(uses) OVER (PARTITION BY key) AS count,
          ROW_NUMBER() OVER (PARTITION BY key ORDER BY uses DESC, type ASC) AS rank
        FROM used
      ) SELECT name, type, count FROM ranked WHERE rank = 1
      ORDER BY count DESC, name ASC LIMIT ?`,
      [`%${escapeLikePrefix(query.trim().normalize("NFC"))}%`, Math.max(1, Math.min(200, Math.floor(limit) || 80))],
    );
    return rows;
  }

  async getDistinctPropertyValues(
    key: string, folderPrefix?: string, types?: readonly string[],
  ): Promise<{ value: string; count: number }[]> {
    // Expand only valid indexed arrays. Never offer a serialized list/object as
    // a value; repeated elements in one note still count as one occurrence.
    const conditions = ["p.key = ?"];
    const params: (string | number)[] = [key];
    if (folderPrefix === "/") conditions.push("instr(f.path, '/') = 0");
    else if (folderPrefix) {
      const variants = [...new Set([folderPrefix.normalize("NFC"), folderPrefix.normalize("NFD")])];
      conditions.push(`(${variants.map(() => "f.path LIKE ? ESCAPE '\\'").join(" OR ")})`);
      params.push(...variants.map((v) => `${escapeLikePrefix(v)}%`));
    }
    if (types) {
      if (!types.length) return [];
      conditions.push(`p.type IN (${types.map(() => "?").join(",")})`);
      params.push(...types);
    }
    const rows = await this.db.query<{ value: string; count: number }>(
      `WITH scoped AS (
        SELECT p.file_id, p.type, p.value FROM properties p JOIN files f ON f.id = p.file_id
        WHERE ${conditions.join(" AND ")}
      ), items AS (
        SELECT file_id, value FROM scoped WHERE type IN ('string', 'number', 'boolean')
        UNION ALL
        SELECT p.file_id, CAST(j.value AS TEXT) AS value FROM scoped p,
          json_each(CASE WHEN p.type = 'list' AND json_valid(p.value)
            THEN CASE WHEN json_type(p.value) = 'array' THEN p.value ELSE '[]' END ELSE '[]' END) j
        WHERE j.type = 'text'
      ) SELECT value, COUNT(DISTINCT file_id) AS count FROM items
      WHERE value IS NOT NULL AND value != '' GROUP BY value
      ORDER BY count DESC, value ASC LIMIT 100`, params,
    );
    return rows.map((r) => ({ value: String(r.value ?? ""), count: Number(r.count ?? 0) })).filter((r) => r.value !== "");
  }

  /**
   * How a note's PATH becomes the day its file name stands for (plan
   * Journal-Erweiterungen, X8). Set once per vault by the shell, because the
   * naming is a vault setting and every query wants the same answer; a single
   * query may still override it through its options.
   */
  private dayOfPath: ((path: string) => string | null) | null = null;
  /**
   * The naming while the shell still reads it (the desktop keeps it in an
   * async settings store): a reader that asks before it is known waits for it
   * instead of answering with no daily notes, which showed a journal task with
   * its stamp until the next load.
   */
  private dayOfPathPending: Promise<void> | null = null;

  setDayOfPath(resolver: ((path: string) => string | null) | null | Promise<((path: string) => string | null) | null>): void {
    if (!(resolver instanceof Promise)) {
      this.dayOfPathPending = null;
      this.dayOfPath = resolver;
      return;
    }
    // A naming that cannot be read is no naming: the list still comes.
    const pending: Promise<void> = resolver.then(
      (value) => {
        if (this.dayOfPathPending === pending) this.dayOfPath = value;
      },
      () => {
        if (this.dayOfPathPending === pending) this.dayOfPath = null;
      },
    ).finally(() => {
      if (this.dayOfPathPending === pending) this.dayOfPathPending = null;
    });
    this.dayOfPathPending = pending;
  }

  private async dayOfPathReady(): Promise<void> {
    while (this.dayOfPathPending) await this.dayOfPathPending;
  }

  /**
   * Executes a dynamic query based on a Database Folder (.base) configuration.
   */
  async queryDatabaseFiles(
    config: any,
    options: {
      includeFilterMetadata?: boolean;
      /**
       * Turns a note's PATH into the day its file name stands for, or null
       * (plan Journal-Erweiterungen, X8). Injected by the shell: the naming is
       * a Moment-style format whose translation needs date-fns, and this
       * package's dependency list is curated on purpose. Absent = no row
       * carries `file.day`, and no picker offers it.
       */
      dayOfPath?: (path: string) => string | null;
      /**
       * The notes a value computed for a row may be made of, asked for many at once: the subset in reach (review of
       * R19, wave 2). The caller is a reader with a narrower view than the vault's own (an assistant run, an app
       * over MCP): nothing a row shows may depend on a note it may not see. So a reverse column lists, and a rollup
       * aggregates, only notes in reach; their links are resolved among the notes in reach (`reachableResolver`);
       * a source is named by its path, which needs no look at the rest of the vault; and the filters and the sort
       * run on those values. A reach that throws fails the query. Absent: every note of the vault, as before.
       */
      reach?: (paths: readonly string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>>;
      /**
       * With a reach: the values a row shows as that reader may see them, BEFORE the filters and the sort run on them
       * (review of R19, wave 2) — a link in a property that the reader may not see becomes the placeholder
       * (`WITHHELD_LINK`) under `rule`, and the properties in `hiddenKeys` (the mood, Plainva's own) are no values at
       * all. So neither a row's place nor its being there depends on what is withheld.
       */
      withhold?: { rule: LinkRule; hiddenKeys?: readonly string[] };
    } = {},
  ): Promise<any[]> {
    const reach = options.reach ? reachOf(options.reach) : null;
    // `file.day` reads the same naming as the task list.
    if (!options.dayOfPath) await this.dayOfPathReady();
    let sql = `
      SELECT f.id, f.path AS path, f.title, f.mtime_local, f.size_bytes, f.sha256, f.ctime
      FROM files f
      WHERE 1=1 AND f.mode != 'attachment'
    `;
    const params: any[] = [];

    // APFS commonly reports decomposed (NFD) paths while Base files usually
    // contain composed (NFC) folder names. SQLite compares both byte-for-byte,
    // so query both canonical Unicode forms to keep folder sources portable.
    // A folder name may itself contain LIKE wildcards. Without escaping, a
    // source "A_B" also matches "AxB/" and notes from an unrelated folder show
    // up as rows of this database.
    const folderPathClause = (folder: string, contains = false): string => {
      if (!folder.endsWith("/")) folder += "/";
      const variants = [...new Set([folder.normalize("NFC"), folder.normalize("NFD")])];
      for (const variant of variants) {
        const literal = escapeLikePrefix(variant);
        params.push(contains ? `%${literal}%` : `${literal}%`);
      }
      const one = `f.path LIKE ? ESCAPE '\\'`;
      return variants.length === 1 ? one : `(${variants.map(() => one).join(" OR ")})`;
    };

    // 1. Process filters
    const parseFilter = (filter: any): string | null => {
      if (typeof filter === "string") {
        const source = parseDatabaseSourceFilter(filter);
        if (source?.kind === "folder") {
          const folder = source.value;
          if (isWholeVaultFolder(folder)) return "1=1";
          return folderPathClause(folder);
        }
        
        if (source?.kind === "tag") {
          params.push(source.value);
          return `EXISTS (SELECT 1 FROM tags t WHERE t.file_id = f.id AND t.tag = ?)`;
        }
      } else if (typeof filter === "object" && filter !== null) {
        if (filter.field === 'file.folder' && filter.value != null) {
          const folder = String(filter.value);
          if (isWholeVaultFolder(folder)) return "1=1";
          return folderPathClause(folder, true);
        }
      }
      
      return null;
    };

    // SQL pushdown of source conditions — only where provably correct (plan
    // Base-Filtergruppen P7): and-list SOURCE STRINGS always (independent
    // conjuncts; groups and property rules stay residual), the or-list only
    // when EVERY entry is a source string. A mixed or-list must evaluate in
    // memory — the old code cut it down to its source clauses and dropped
    // rows that only matched a property alternative.
    const pinboard = (config.views?.[0]?.plainva?.render ?? config.views?.[0]?.type) === "pinboard";
    const andList: any[] = Array.isArray(config.filters?.and) ? config.filters.and : [];
    const orList: any[] = Array.isArray(config.filters?.or) ? config.filters.or : [];
    const residualAnd: any[] = [];
    {
      const andClauses: string[] = [];
      for (const filter of andList) {
        const clause = parseFilter(filter);
        if (clause) andClauses.push(clause);
        else residualAnd.push(filter);
      }
      if (andClauses.length > 0) {
        sql += ` AND (${andClauses.join(" AND ")})`;
      }
    }
    let residualOr: any[] = [];
    if (orList.length > 0) {
      if (orList.every((f) => typeof f === "string" && isSourceFilter(f))) {
        const orClauses = orList.map((f) => parseFilter(f)).filter((c): c is string => !!c);
        if (orClauses.length > 0) {
          sql += ` AND (${orClauses.join(" OR ")})`;
        }
      } else {
        residualOr = orList;
      }
    }

    // The source strings the statement chose rows by, asked again of a row's tags as a view gives them: every
    // source of the and-list, one of the or-list where that went to the statement whole.
    const sqlOr = residualOr.length === 0 ? orList : [];
    const inFolder = (path: string, folder: string): boolean => {
      const prefix = (folder.endsWith("/") ? folder : `${folder}/`).normalize("NFC").toLowerCase();
      return path.normalize("NFC").toLowerCase().startsWith(prefix);
    };
    const sourceHolds = (filter: unknown, path: string, tags: ReadonlySet<string>): boolean => {
      const source = typeof filter === "string" ? parseDatabaseSourceFilter(filter) : null;
      if (source?.kind === "tag") return tags.has(source.value);
      if (source?.kind === "folder") return isWholeVaultFolder(source.value) || inFolder(path, source.value);
      return true;
    };
    const sourcesHold = (path: string, tags: ReadonlySet<string>): boolean =>
      andList.every((filter) => typeof filter !== "string" || parseDatabaseSourceFilter(filter)?.kind !== "tag" || sourceHolds(filter, path, tags)) &&
      (sqlOr.length === 0 || sqlOr.some((filter) => sourceHolds(filter, path, tags)));

    // Sort rules of the active view (views[0]; the caller passes the active view
    // there). ALL rules apply as a stable multi-level sort — in memory, over the
    // assembled rows, so note properties and file.* fields sort alike. The SQL
    // ORDER BY only provides the default when no rule is configured.
    const sortRules = normalizeSortRules(config.views?.[0]?.sort);
    const sortSql = " ORDER BY f.mtime_local DESC"; // default fallback

    const rawRows = await this.db.query(sql + (sortRules.length === 0 ? sortSql : ""), params);
    // OKF reserved files (index.md/log.md) are folder-listing infrastructure,
    // never database rows. A folder source matches recursively, so a folder's
    // managed index.md would otherwise appear as a row — exclude reserved names
    // from every base view here, in one place (no per-`.base` filter needed;
    // that also keeps the files Obsidian-openable, since Obsidian's Bases has no
    // global `contains()` function to express the exclusion in the filter).
    //
    // A hidden file (E8) is no row either: what a database holds is what the
    // user can see — and what a rewrite or a delete across the database
    // reaches, so nothing the user cannot see changes through it.
    const rows = rawRows.filter((r) => {
      const path = String((r as { path?: unknown }).path ?? "");
      return !isReservedOkfName(path) && !isHiddenPath(path);
    });

    // Fetch properties for these files in bulk to avoid N+1 queries
    const propsByFileId: Record<string, Record<string, any>> = {};
    const narrowed = Boolean(reach && options.withhold);
    const valuesRevision = new Map<unknown, string | null>();
    const fileIds = rows.map(r => r.id);
    
    // Chunking to respect SQLite variable limits (usually 999 or 32766, 500 is safe)
    const chunkSize = 500;
    for (let i = 0; i < fileIds.length; i += chunkSize) {
      const chunk = fileIds.slice(i, i + chunkSize);
      if (chunk.length === 0) break;
      
      const placeholders = chunk.map(() => "?").join(",");
      // For a reader with a narrower view, with the hash of the text the values are of (round 12): its view is formed
      // of the same text, or the note is withheld.
      const propsSql = narrowed
        ? `SELECT p.file_id AS file_id, p.key AS key, p.value AS value, p.type AS type, f.sha256 AS sha FROM properties p JOIN files f ON f.id = p.file_id WHERE p.file_id IN (${placeholders})`
        : `
        SELECT file_id, key, value, type
        FROM properties
        WHERE file_id IN (${placeholders})
      `;
      
      const propRows = await this.db.query(propsSql, chunk);
      for (const pr of propRows) {
        const fileId = pr.file_id;
        if (!propsByFileId[fileId]) propsByFileId[fileId] = {};
        if (narrowed) valuesRevision.set(fileId, pr.sha ?? null);
        
        const type = pr.type || pr.TYPE;
        const key = pr.key || pr.KEY;
        const value = pr.value !== undefined ? pr.value : pr.VALUE;
        
        if (!key) continue;

        propsByFileId[fileId][key] = decodeIndexedProperty(type, value);
      }
    }

    // A reader with a narrower view: each note's values, title and tags as the view of its properties block gives
    // them (`propertiesInView`), BEFORE anything reads them — a filter, the sort, a rollup, a count. A row the view
    // takes out of a tag source the statement chose it by is no row (review of R19, wave 2).
    const viewTags = new Map<string, ReadonlySet<string>>();
    // The rows whose own values may withhold something from this reader (`_withholdRowValues`): of every other row only
    // its name and the columns computed over other notes are read there.
    const unheldRows = new Set<unknown>();
    const unheld = new WeakSet<object>();
    let rowsSeen = rows;
    if (reach && options.withhold) {
      // The tags of a view are formed only where something reads them: a tag source, a filter, the pickers, a
      // pinboard, a view that shows or sorts by them (as `file.tags` below).
      const tagSources = [...andList, ...sqlOr].some((filter) => typeof filter === "string" && parseDatabaseSourceFilter(filter)?.kind === "tag");
      const readsTags =
        tagSources ||
        filterNeedsTags({ and: [...residualAnd, ...(residualOr.length > 0 ? [{ or: residualOr }] : [])] }) ||
        Boolean(options.includeFilterMetadata) ||
        pinboard ||
        viewReadsTags(config);
      const reading: string[] = [];
      const revisions: unknown[] = [];
      const readRows: any[] = [];
      // Whether a note's values could hold a link is asked once per text of it: a note read for its block before
      // (`BLOCKS`) could, one found without any (`NO_LINK`) could not.
      const blocks = blocksOf(this.db);
      const noLink = noLinkOf(this.db);
      const found: (BlockEntry | undefined)[] = [];
      const torn: any[] = [];
      for (const row of rows) {
        const path = String(row.path ?? "");
        // Its row (name, title) and its values read of two texts — the index changed between the two reads: withheld
        // whole, before anything is judged of either (round 12 of the review of R19, wave 2).
        if (propsByFileId[row.id] && (valuesRevision.get(row.id) ?? null) !== (row.sha256 ?? null)) {
          torn.push(row);
          continue;
        }
        const sha = typeof row.sha256 === "string" && row.sha256 ? row.sha256 : null;
        let entry = sha ? blocks.get(path) : undefined;
        if (entry && entry.sha !== sha) entry = undefined;
        if (!entry) {
          if (sha && noLink.get(path) === sha) continue;
          if (!mayHoldALink(row.title) && !mayHoldALink(propsByFileId[row.id] ?? {})) {
            if (sha) noLink.set(path, sha);
            continue;
          }
        }
        // A note of which the index holds no values has no block to view: its name is withheld below as it stands. Every
        // other note asked about has a view — one missing is withheld (`PROPERTIES_WITHHELD`).
        if (!propsByFileId[row.id]) {
          unheldRows.add(row);
          continue;
        }
        reading.push(path);
        revisions.push(row.sha256 ?? "");
        readRows.push(row);
        found.push(entry);
      }
      const views = await this._viewsInOrder(reading, revisions, reach, options.withhold.rule, undefined, readsTags, found);
      for (let index = 0; index < readRows.length; index++) {
        const row = readRows[index];
        const view = views[index];
        // A note whose values hold no link, or none withheld from this reader, withholds nothing below; the others
        // are read there again.
        if (view !== PROPERTIES_AS_HELD) unheldRows.add(row);
        if (!view || view === PROPERTIES_AS_HELD) continue;
        propsByFileId[row.id] = VaultQueryService._valuesInView(propsByFileId[row.id] ?? {}, view);
        if (!view.data) continue;
        row.title = view.title;
        if (view.tags) viewTags.set(String(row.path ?? ""), view.tags);
      }
      for (const row of torn) {
        unheldRows.add(row);
        propsByFileId[row.id] = VaultQueryService._valuesInView(propsByFileId[row.id] ?? {}, PROPERTIES_WITHHELD);
        row.title = PROPERTIES_WITHHELD.title;
        viewTags.set(String(row.path ?? ""), PROPERTIES_WITHHELD.tags!);
      }
      if (viewTags.size) rowsSeen = rows.filter((row) => !viewTags.has(String(row.path ?? "")) || sourcesHold(String(row.path ?? ""), viewTags.get(String(row.path ?? ""))!));
    }

    // Column keys of the base's schema (bare, without the note. prefix) — used
    // for the case-insensitive fallback below.
    const schemaColumnKeys = Object.keys((config.columns ?? {}) as Record<string, unknown>);

    const result: any[] = [];
    for (const row of rowsSeen) {
      const props = propsByFileId[row.id] || {};
      const fileData: Record<string, any> = {
        "file.name": row.title || (row.path ? row.path.split(/[/\\]/).pop()?.replace(/\.md$/i, '') : ""),
        "file.path": row.path || "",
        "file.mtime": row.mtime_local,
        "file.size": row.size_bytes,
        ...props,
        "file.revision": row.sha256 ?? `${row.mtime_local}:${row.size_bytes}`,
        "file.ctime": row.ctime ?? null
      };
      // The day a daily note's NAME stands for - computed, never stored, and
      // absent entirely when the shell hands in no naming (X8).
      const dayOf = options.dayOfPath ?? this.dayOfPath;
      if (dayOf) fileData["file.day"] = dayOf(String(row.path ?? "")) ?? null;
      // Case-insensitive fallback onto the schema's column keys: frontmatter
      // keys keep the exact casing of the note ("Frist"), but every view reads
      // the COLUMN key ("frist"). Without this, a note whose key casing differs
      // from the column shows "no value" although the properties panel (which
      // capitalizes bare keys for DISPLAY only) looks perfectly fine — a real
      // maintainer trap (2026-07-17). Exact matches always win; the fallback
      // only fills a column key that is absent from the row.
      for (const colKey of schemaColumnKeys) {
        if (fileData[colKey] !== undefined) continue;
        const lower = colKey.toLowerCase();
        for (const propKey of Object.keys(props)) {
          if (propKey.toLowerCase() === lower) {
            fileData[colKey] = props[propKey];
            break;
          }
        }
      }
      normalizeDatabaseMetadata(fileData);
      if (unheldRows.has(row)) unheld.add(fileData);
      result.push(fileData);
    }

    // `file.tasks` (issue #83): the note's checkbox progress, read from the FTS
    // index like listTasks — no file I/O, one chunked query per result set.
    // Only when a view can show it (a board card, or a column that asks for
    // it): a plain table must not pay a content read it never renders.
    if (needsTaskProgress(config)) await this.attachTaskProgress(result);

    // Computed reverse-relation columns (schema `reverseOf`): enriched BEFORE
    // the in-memory filters/sort so filtering and sorting on reverse columns
    // work. Values share the stored-relation shape — a list of wiki-link
    // strings — and override a same-named real frontmatter key (schema wins).
    const reverseCols = Object.entries((config.columns ?? {}) as Record<string, any>).filter(
      ([, c]) =>
        c && typeof c === "object" && c.reverseOf && typeof c.reverseOf.property === "string" && c.reverseOf.property
    );
    if (reverseCols.length > 0 && result.length > 0) {
      const files = await this.linkTargets();
      const allFilePaths = files.filter((f) => f.mode !== "attachment").map((f) => f.path);
      const targetPaths = result.map((r) => r["file.path"]);
      const { wikiTargetForPath } = await import("./LinkResolver.js");
      for (const [name, col] of reverseCols) {
        const map = reach
          ? await this._getRelationSourcesInReach(targetPaths, col.reverseOf.property, files, reach)
          : await this._getRelationSources(targetPaths, col.reverseOf.property, files);
        for (const row of result) {
          const sources = map.get(row["file.path"]) ?? [];
          row[name] = sources.map((s) => {
            // In reach, a source is named by its path: whether its name is unique is a question about the whole vault.
            const target = reach ? s.path.replace(/\.md$/i, "") : wikiTargetForPath(s.path, allFilePaths);
            return s.title && s.title !== target ? `[[${target}|${s.title}]]` : `[[${target}]]`;
          });
        }
      }
    }

    // Computed rollup columns (schema `rollup`): enriched AFTER the reverse
    // columns, because a rollup almost always runs over one — "how many of the
    // tasks that point at me are still open". Like the reverse column the value
    // is computed here and stored in no note.
    await this._enrichRollups(config, result, reach, options.withhold);

    if (reach && options.withhold) {
      // The columns computed over other notes: a reverse column, a rollup — read in every row.
      const computed = ["file.name", ...Object.entries((config.columns ?? {}) as Record<string, any>).filter(([, column]) => column && typeof column === "object" && (column.reverseOf || column.rollup)).map(([name]) => name)];
      await this._withholdRowValues(result, reach, options.withhold, undefined, { unheld, computed });
    }

    let finalResult = result;

    // In-memory evaluation of everything NOT pushed to SQL: property rules,
    // nested filter groups (recursive — previously preserved but ignored) and
    // any source condition inside a mixed or-list. `file.hasTag` outside SQL
    // needs the tag table. Filter pickers request the same bulk data over the
    // unfiltered source, so values remain selectable when the view is empty.
    //
    // `file.tags` comes from the tag table, so it is filled only where
    // something reads it: a filter, the filter pickers, a pinboard, or a view
    // that shows the column or sorts by it.
    const rootNode = {
      and: [...residualAnd, ...(residualOr.length > 0 ? [{ or: residualOr }] : [])],
    };
    let tagsByPath: Map<string, Set<string>> | null = null;
    if ((filterNeedsTags(rootNode) || options.includeFilterMetadata || pinboard || viewReadsTags(config)) && finalResult.length > 0) {
      tagsByPath = new Map();
      for (let i = 0; i < fileIds.length; i += chunkSize) {
        const chunk = fileIds.slice(i, i + chunkSize);
        if (chunk.length === 0) break;
        const placeholders = chunk.map(() => "?").join(",");
        const tagRows = await this.db.query(
          `SELECT f.path AS path, t.tag AS tag FROM tags t JOIN files f ON f.id = t.file_id WHERE t.file_id IN (${placeholders})`,
          chunk
        );
        for (const tr of tagRows) {
          const p = String(tr.path ?? tr.PATH ?? "");
          const tag = String(tr.tag ?? tr.TAG ?? "").replace(/^#/, "");
          if (!p || !tag) continue;
          if (!tagsByPath.has(p)) tagsByPath.set(p, new Set());
          tagsByPath.get(p)!.add(tag);
        }
      }
      for (const [p, tags] of viewTags) tagsByPath.set(p, new Set([...tags].map((tag) => tag.replace(/^#/, "")).filter(Boolean)));
      for (const row of finalResult) {
        row["file.tags"] = [...(tagsByPath.get(String(row["file.path"] ?? "")) ?? [])].map((tag) => `#${tag}`);
      }
    }
    if (residualAnd.length > 0 || residualOr.length > 0 || options.includeFilterMetadata || pinboard) {
      const predicate = buildFilterNodePredicate(rootNode, {
        hasTag: (row, tag) => {
          const set = tagsByPath?.get(String(row["file.path"] ?? ""));
          return !!set && set.has(tag);
        },
      });
      if (predicate) {
        finalResult = finalResult.filter(predicate);
      }
    }

    if (sortRules.length > 0) {
      finalResult = applySortRules(finalResult, sortRules);
    }

    return finalResult;
  }
}
