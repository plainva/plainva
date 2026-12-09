/**
 * The judge of the note's budget against the note read whole, and the notes
 * it reads (taken over from the review of L14, round seven, as the gate before
 * every report of the strand).
 *
 * `factsOf` reads a note with every reader that takes something from it: the
 * index's links and tags, the properties, the links a rename reads
 * (`readNoteLinks`), a rename itself, the headings and block ids of the note
 * source, the nodes the reading view draws, and the parts the editor reads as
 * text. `judge` compares a reading under a budget with the note read whole,
 * both ways: one more is a finding, and so is one fewer — unless it stands in
 * a part the reading reports as not read.
 *
 * `noteOf(seed, k)` is note `k` of a seed, the same however a run is split:
 * the building blocks of the earlier rounds and of this one, in containers to
 * six deep, with lazy lines, CRLF and CR, a byte order mark, tabs, properties
 * blocks of every kind — and the forms the review found: an empty container
 * line in front of a line indented as code, a definition over a paragraph
 * with an underline, and tags on the next line of an item with brackets.
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import * as ib from "../../src/inlineParseBudget.ts";
import * as mp from "../../src/markdown-parser.ts";
import * as as from "../../src/ast-scanner.ts";
import * as lr from "../../src/linkRewrite.ts";
import * as ns from "../../src/noteSource.ts";

export const PHONE = ib.NOTE_BUDGET;
export const DESK = ib.DESKTOP_NOTE_BUDGET;
export const WHOLE = Number.MAX_SAFE_INTEGER;

/** The budgets a note is read with: small ones that read most notes in parts and pieces, the phone's, the desktop's. */
export const JUDGED_BUDGETS: ReadonlyArray<readonly [number, number, boolean]> = [
  [20_000, 0.5, true],
  [60_000, 0.5, false],
  [150_000, 0.05, true],
  [PHONE, 0.05, false],
];

export function withBudget<T>(budget: number, run: () => T, piece?: readonly [number, boolean]): T {
  ib.setNoteBudget(budget);
  if (piece) ib.setPieceShare(piece[0], piece[1]);
  try {
    return run();
  } finally {
    ib.setNoteBudget(ib.NOTE_BUDGET);
    if (piece) ib.setPieceShare(ib.PIECE_SHARE, false);
  }
}

interface Range {
  from: number;
  to: number;
}

export interface Facts {
  index: string[];
  tags: string[];
  props: string;
  links: string[];
  renamed: string;
  renamedCount: number;
  unplaced: number;
  headings: string[];
  /** Where each of `headings` ends, by its key: a heading over a part reported unread may be missing. */
  headingEnds?: Record<string, number>;
  blockIds: string[];
  /** Where the `^id` of each of `blockIds` stands, by its key: an id in a part reported unread may be missing. */
  blockIdMarkers?: Record<string, number>;
  unread: Range[];
  ranges: Range[];
  reader: string[];
  readerRanges: Range[];
  pieces: number;
  blocks: number;
  editorUnread: Range[];
  err?: string;
}

const linkKey = (l: { start: number; end: number; targetStart: number; targetEnd: number; target: string; type: string; inLabel?: boolean }) =>
  `${l.start}:${l.end}:${l.targetStart}:${l.targetEnd}:${l.target}:${l.type}:${l.inLabel}`;
const READER_TYPES = new Set(["heading", "paragraph", "code", "link", "table", "html", "thematicBreak", "listItem", "blockquote", "image", "definition", "footnoteDefinition"]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

/** The nodes the reading view draws, in the note's own places, and the ranges it reads as text. */
function readerNodes(note: string): { nodes: string[]; ranges: Range[] } {
  const source = ns.prepareReaderSource(note);
  const bounded = ib.boundMarkdownInRanges(source.text, ib.readerRanges(source.text, { original: note, toRendered: (offset, edge) => source.toRendered(offset, edge) }), { definitions: true });
  const tree = unified().use(remarkParse).use(remarkGfm).parse(bounded.text);
  ib.restoreBoundedTree(tree, bounded);
  const out: string[] = [];
  const walk = (n: Node) => {
    if (READER_TYPES.has(n.type) && n.position) out.push(`${n.type}:${source.toOriginal(n.position.start.offset)}:${source.toOriginal(n.position.end.offset, "end")}${n.type === "heading" ? ":" + n.depth : n.type === "link" ? ":" + n.url : ""}`);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return { nodes: out, ranges: (bounded.ranges ?? []).map((r) => ({ from: source.toOriginal(r.from), to: source.toOriginal(r.to, "end") })) };
}

/** What every reader takes from `note` under the budget set now, renaming by `renames`. */
export function factsOf(note: string, renames: Map<string, string>, withReader = true): Facts {
  try {
    const parts = ib.readAsTextParts(note);
    const ast = mp.parseMarkdownAst(note, { preserveObsidianSyntax: true });
    const ex = as.extractLinksAndTags(ast, note);
    const yaml = (ast as Node).children?.find((c: Node) => c.type === "yaml");
    const rl = lr.readNoteLinks(note);
    const ren = lr.renameNoteLinks(note, renames);
    const src = ns.analyzeNoteSource(note);
    const rd = withReader ? readerNodes(note) : { nodes: [], ranges: [] };
    return {
      index: ex.links.map((l: Node) => JSON.stringify([l.target, l.type, l.anchor ?? null, l.line ?? null, l.alias ?? null])),
      tags: ex.tags.map((t: Node) => `${t.name}`),
      props: yaml ? String(yaml.value) : "",
      links: rl.links.map(linkKey),
      renamed: ren.content,
      renamedCount: ren.renamed,
      unplaced: typeof ren.unplaced === "number" ? ren.unplaced : 0,
      headings: src.headings.map((h: Node) => `${h.from}:${h.level}:${h.text}`),
      headingEnds: Object.fromEntries(src.headings.map((h: Node) => [`${h.from}:${h.level}:${h.text}`, h.to])),
      blockIds: src.blocks.map((b: Node) => `${b.from}:${b.id}`),
      blockIdMarkers: Object.fromEntries(src.blocks.map((b: Node) => [`${b.from}:${b.id}`, b.markerFrom])),
      unread: (rl.unread ?? []).map((r: Range) => ({ from: r.from, to: r.to })),
      ranges: parts.ranges.map((r) => ({ from: r.from, to: r.to })),
      reader: rd.nodes,
      readerRanges: rd.ranges,
      pieces: parts.pieces.length,
      blocks: parts.ranges.filter((r) => r.block).length,
      editorUnread: parts.unread.map((r) => ({ from: r.from, to: r.to })),
    };
  } catch (e) {
    return { index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings: [], blockIds: [], unread: [], ranges: [], reader: [], readerRanges: [], pieces: 0, blocks: 0, editorUnread: [], err: String((e as Error)?.stack ?? e).slice(0, 300) };
  }
}

const inside = (r: Range[], at: number) => r.some((x) => x.from <= at && at < x.to);
const overlaps = (r: Range[], a: number, b: number) => r.some((x) => x.from < b && a < x.to);
const multi = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
};
function lineStarts(t: string): number[] {
  const s = [0];
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 10) s.push(i + 1);
    else if (c === 13) {
      if (t.charCodeAt(i + 1) === 10) i++;
      s.push(i + 1);
    }
  }
  return s;
}

/** A reading `b` under a budget against the note read whole `w`, both ways; what is missing is allowed only in a part reported unread. */
export function judge(note: string, b: Facts, w: Facts): string[] {
  const out: string[] = [];
  if (b.err && !w.err) out.push(`ERROR ${b.err}`);
  if (b.err) return out;
  const wl = new Set(w.links);
  const bl = new Set(b.links);
  const at = (l: string) => Number(l.split(":")[0]);
  const near = (l: string) => JSON.stringify(note.slice(at(l), Number(l.split(":")[1])).slice(0, 50));
  for (const l of b.links) if (!wl.has(l)) out.push(`EXTRA-LINK ${l} ${near(l)}`);
  for (const l of w.links) if (!bl.has(l) && !inside(b.unread, at(l))) out.push(`SILENT-MISSING-LINK ${l} ${near(l)}`);
  const starts = lineStarts(note);
  const unreadLine = (line1: number) => {
    const a = starts[line1 - 1] ?? 0;
    const z = starts[line1] ?? note.length + 1;
    return overlaps(b.unread, a, z) || overlaps(b.editorUnread, a, z);
  };
  {
    const wm = multi(w.index);
    const bm = multi(b.index);
    for (const [k, n] of bm) if ((wm.get(k) ?? 0) < n) out.push(`EXTRA-INDEX ${k.slice(0, 100)} ${n}/${wm.get(k) ?? 0}`);
    for (const [k, n] of wm) {
      if ((bm.get(k) ?? 0) >= n) continue;
      const line = JSON.parse(k)[3];
      if (!(line && unreadLine(line))) out.push(`SILENT-MISSING-INDEX ${k.slice(0, 100)} ${bm.get(k) ?? 0}/${n}`);
    }
  }
  {
    const wm = multi(w.tags);
    const bm = multi(b.tags);
    for (const [k, n] of bm) if ((wm.get(k) ?? 0) < n) out.push(`EXTRA-TAG ${k} ${n}/${wm.get(k) ?? 0}`);
    const un = [...b.unread, ...b.editorUnread];
    for (const [k, n] of wm) {
      if ((bm.get(k) ?? 0) >= n) continue;
      let i = -1;
      let inUnread = false;
      while ((i = note.indexOf(`#${k}`, i + 1)) >= 0) {
        if (inside(un, i)) {
          inUnread = true;
          break;
        }
      }
      if (!inUnread) out.push(`SILENT-MISSING-TAG ${k} ${bm.get(k) ?? 0}/${n}`);
    }
  }
  if (b.props !== w.props && !inside([...b.unread, ...b.editorUnread], 0)) out.push(`PROPS b=${JSON.stringify(b.props.slice(0, 40))} w=${JSON.stringify(w.props.slice(0, 40))}`);
  for (const [kind, bs, ws] of [["HEADING", b.headings, w.headings], ["BLOCKID", b.blockIds, w.blockIds]] as const) {
    const wm = multi(ws);
    const bm = multi(bs);
    // A heading the reading lists over a part reported unread is listed as written there (`noteSource.ts`): its text
    // may differ from the note's read whole, never silently — as one read whole may be missing there.
    const end = (k: string, from = w) => (kind === "HEADING" ? (from.headingEnds?.[k] ?? Number(k.split(":")[0]) + 1) : Number(k.split(":")[0]) + 1);
    for (const [k, n] of bm) if ((wm.get(k) ?? 0) < n && !(kind === "HEADING" && overlaps([...b.unread, ...b.editorUnread], Number(k.split(":")[0]), end(k, b)))) out.push(`EXTRA-${kind} ${k.slice(0, 80)} ${n}/${wm.get(k) ?? 0}`);
    // A heading read whole that is missing may stand over a part reported unread anywhere in it: its text depends on it.
    // A block id is read where its `^id` stands: one in a part reported unread is reported, wherever its block begins
    // (a list whose first item a piece holds, its id on a line the budget left unread).
    const unread = [...b.unread, ...b.editorUnread];
    const caret = (k: string) => {
      const at = w.blockIdMarkers?.[k];
      return at === undefined ? -1 : /\s/.test(note[at]) ? at + 1 : at;
    };
    const reported = (k: string) => overlaps(unread, Number(k.split(":")[0]), end(k)) || (kind === "BLOCKID" && caret(k) >= 0 && inside(unread, caret(k)));
    for (const [k, n] of wm) if ((bm.get(k) ?? 0) < n && !reported(k)) out.push(`SILENT-MISSING-${kind} ${k.slice(0, 80)}`);
  }
  if (b.renamed !== w.renamed) {
    let i = 0;
    while (i < b.renamed.length && b.renamed[i] === w.renamed[i]) i++;
    if (!inside(b.unread, i)) out.push(`RENAME-DIFF@${i} b=${JSON.stringify(b.renamed.slice(Math.max(0, i - 25), i + 25))} w=${JSON.stringify(w.renamed.slice(Math.max(0, i - 25), i + 25))}`);
    else if (b.unplaced === 0 && w.renamedCount > b.renamedCount) out.push(`RENAME-UNREPORTED renamed b=${b.renamedCount} w=${w.renamedCount} unplaced=0`);
  }
  if (b.reader.length || w.reader.length) {
    // A node beginning in a part the reading view reports as text is not compared. One that begins in front of such a
    // part and runs into it — an item, a quote, a code block whose rest the budget reads as text — is compared up to
    // where that part begins, blanks in front of it left out: the view draws it so, and its rest as the part.
    const ranges = [...b.readerRanges].sort((x, y) => x.from - y.from);
    const reportedUnread = [...b.unread, ...b.editorUnread];
    // Every node's end is taken without the blanks it ends on: a node the parser ends behind a blank line where the
    // next block begins (an HTML block in an item) ends before it where that blank line stands in front of a part.
    const clipped = (k: string): string | null => {
      const [type, a, z, ...rest] = k.split(":");
      const from = Number(a);
      // A node that begins in a place the note reports unread (`definitionReach.ts`: a task item's head, a label a
      // definition elsewhere may change) is drawn as its piece reads it, as a link or a tag there is read: not compared.
      if (inside(ranges, from) || inside(reportedUnread, from)) return null;
      const part = ranges.find((r) => r.from > from && r.from < Number(z));
      let end = part ? part.from : Number(z);
      while (end > from && /\s/.test(note[end - 1])) end--;
      return [type, a, String(end), ...rest].join(":");
    };
    const compared = (keys: string[]) => keys.map(clipped).filter((k): k is string => k !== null);
    const wm = multi(compared(w.reader));
    const bm = multi(compared(b.reader));
    for (const [k, n] of wm) {
      if ((bm.get(k) ?? 0) < n) {
        out.push(`READER-MISSING ${k.slice(0, 80)}`);
        break;
      }
    }
    for (const [k, n] of bm) {
      if ((wm.get(k) ?? 0) < n) {
        out.push(`READER-EXTRA ${k.slice(0, 80)}`);
        break;
      }
    }
  }
  for (const e of b.editorUnread) {
    if (!b.unread.some((u) => u.from <= e.from && e.to <= u.to)) {
      out.push(`UNREAD-DIFFER editor=${e.from}-${e.to} not within links' unread`);
      break;
    }
  }
  return out;
}

/** The renames a judged note is read with: every link target of the note read whole, and two names nothing may rename. */
export function renamesOf(note: string): Map<string, string> {
  const whole = withBudget(WHOLE, () => factsOf(note, new Map(), false));
  const targets = new Set<string>(["NotA", "[draft] x"]);
  for (const l of whole.links) targets.add(l.split(":").slice(4, -2).join(":"));
  return new Map([...targets].map((t) => [t, t.slice(0, -1) + (t.endsWith("Q") ? "R" : "Q")]));
}

/** Every finding of `note` under each judged budget against the note read whole, prefixed with the budget. */
export function judgeNote(note: string, budgets: ReadonlyArray<readonly [number, number, boolean]> = JUDGED_BUDGETS, withReader = true): string[] {
  const renames = renamesOf(note);
  const whole = withBudget(WHOLE, () => factsOf(note, renames, withReader));
  const out: string[] = [];
  for (const [budget, share, apart] of budgets) {
    const read = withBudget(budget, () => factsOf(note, renames, withReader), [share, apart]);
    for (const finding of judge(note, read, whole)) out.push(`b${budget}${apart ? "a" : ""} ${finding}`);
  }
  return out;
}

// ---------------- The notes ----------------

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let K = 0;
const id = () => `${++K}`;
const pickOf = (r: () => number) => <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const b64 = (n: number) => "iVBORw0KGgoAAAANSUhEUgAA".repeat(Math.ceil(n / 24)).slice(0, n);

/** A block of a note. Its links are `[[Lk]]` and `[a](Mk.md)`; what must never read as a link carries `NotA`. */
export function leaf(r: () => number): string {
  const p = pickOf(r);
  const k = id();
  const fence = p(["```", "~~~", "````", "~~~~"]);
  const ind = p(["", " ", "  ", "   "]);
  const fake = p([`# c [[NotA]] #nottag`, `- x [[NotA]]`, `| [[NotA]] | b |\n|---|---|\n| [[NotA]] | c |`, `> q [[NotA]]`, `[[NotA]] #nottag`, `1. [[NotA]]`, `[d${k}]: NotA.md`, `<div>[[NotA]]</div>`, `    [[NotA]]`, `$$ [[NotA]] $$`, `***`, `Title [[NotA]]\n===`]);
  const forms = [
    () => `Para ${k} [[L${k}]] #t${k} with *em* and [x](M${k}.md).`,
    () => `Para ${k} line one [[L${k}a]]\nline two #t${k}\nline three [[L${k}b|alias]]`,
    () => `Setext ${k} [[L${k}]]\n${p(["===", "---", "  ---", "-", "= ="])}`,
    () => `# Head ${k} [[L${k}]] #t${k}${p(["", " ##", " #"])}`,
    () => `${p(["", " ", "  ", "   "])}${p(["#", "##", "######"])} H${k} ^b${k}`,
    () => `[d${k}]: <D ${k}.md> "t"\n[e${k}]:\n  E${k}.md\n  'title'\nUse [ref][d${k}] and [e${k}] [[L${k}]]`,
    () => `[d${k}]: D${k}.md`,
    () => `${ind}${fence}${p(["", "js", " python ", "{.x}"])}\n${fake}\n${p(["", "\n", "x = 1\n"])}${ind}${fence}${p(["", "`", "~"])}`,
    () => `${fence}\nunclosed ${k}\n${fake}`,
    () => `    indented ${k} [[NotA]]\n    # nothead #nottag\n\n    more [[NotA]]`,
    () => `\tindented tab [[NotA]]`,
    () => `| a ${k} | b |\n|${p(["---", ":--", "-"])}|---:|\n| [[L${k}]] | x \\| y |\n| [[L${k}x\\|al]] | #t${k} |`,
    () => `| lone |\n| --- |`,
    () => `a | b\n-|-\nc [[L${k}]] | d`,
    () => `[^f${k}]: Foot ${k} [[L${k}]]\n    cont [[L${k}c]]\n\n    para2 #t${k}`,
    () => `Ref[^f${k}] here [[L${k}r]]`,
    () => `> [!${p(["note", "tip", "warning"])}]${p(["", "-", "+"])} Title ${k} [[L${k}]]\n> body #t${k}\n> ${fence}\n> ${fake.split("\n").join("\n> ")}\n> ${fence}\n> after [[L${k}z]]`,
    () => `<${p(["script", "pre", "style", "textarea"])}>\n[[NotA]] #nottag\n\n# nothead\n</${p(["script", "pre", "style", "textarea"])}>`,
    () => `<!-- comment ${k}\n[[NotA]]\n\n- notitem\n-->${p(["", " tail [[NotA]]"])}`,
    () => `<?php [[NotA]]\n\n?>`,
    () => `<!DOCTYPE html [[NotA]]>`,
    () => `<![CDATA[\n[[NotA]]\n\n]]>`,
    () => `<div class="x">\n[[NotA]] raw\n</div>`,
    () => `<custom-el a="1">\n[[NotA]] raw`,
    () => `<span>inline [[L${k}]]</span>`,
    () => `$$\n[[NotA]] math\n\n$$`,
    () => `%%\ncomment [[NotA]]\n%%`,
    () => `%% inline [[NotA]] %% text [[L${k}]]`,
    () => `![[E${k}]] and ![img](I${k}.png)`,
    () => `${p(["-", "*", "+", "1.", "2)"])}${p(["", " ", "   ", "\t"])}`,
    () => `>`,
    () => `- [ ] task ${k} [[L${k}]] #t${k}\n- [x] done ${k}`,
    () => `${p(["***", "- - -", "___", " * * *"])}`,
    () => `2. not interrupt ${k} [[L${k}]]`,
    () => `x y z [[L${k}]]`,
    () => `nul\u0000here [[L${k}]]`,
    () => `\uFEFF- bom item [[L${k}]]`,
    () => `\uFEFF> bom quote [[L${k}]]`,
    () => `\uFEFF    bom code [[NotA]]`,
    () => `\`code [[NotA]]\` and \`\`x [[NotA]] y\`\` then [[L${k}]]`,
    () => `<a href="[[NotA]]">x</a> [[L${k}]]`,
    () => `\\[[NotA]] escaped and [[L${k}]]`,
    () => `[[L${k}#Head|al]] [[L${k}#^b1]] [[#local]] [[[draft] x]] [[L${k}]]`,
    () => `[x](<M ${k}.md>) [y](M%20${k}.md "t") [z](M\\(${k}\\).md)`,
    () => `word `.repeat(300) + `[[L${k}]]`,
  ];
  const sub = p(["    ", "\t", "  ", "   "]);
  const later = [
    // A heading a container opens on its line, its lines below indented.
    () => `- ### Standup ${k}\n${sub}- talked to [[L${k}]] about #t${k}\n${sub}- follow up with [[L${k}b]]`,
    () => `1. # Kopf ${k}\n${sub}Text [[L${k}]] #t${k}`,
    () => `- - # Kopf ${k}\n${sub}Text [[L${k}]]`,
    () => `10) ## Schritt ${k}\nPara [[L${k}]] #t${k}`,
    () => `[^h${k}]: # Kopf ${k}\n${sub}cont [[L${k}]] #t${k}`,
    () => `- ### H${k}\n  | a | b |\n  |---|---|\n  | [[L${k}]] | #t${k} |`,
    () => `> # Q ${k}\n${sub}code? [[L${k}]]`,
    () => `- ## H${k} ^b${k}\n  - [[L${k}]]\n    - deeper #t${k}`,
    // A line without blanks (a pasted picture), in a paragraph, an item, a quote, behind text.
    () => `${p(["", "- ", "> ", "1. ", "| "])}![](data:image/png;base64,${b64(1_000 + Math.floor(r() * 40_000))})${p(["", " [[L" + k + "]]", " #t" + k])}`,
    () => `text [[L${k}]]\n${"x".repeat(2_000 + Math.floor(r() * 20_000))}\nmore #t${k}`,
    // Definitions with titles on later lines in front of a setext underline, and lines of thousands of words.
    () => `[d${k}]: <D ${k}.md>\n  "title"\nSetext ${k} [[L${k}]]\n${p(["===", "---"])}`,
    () => `[d${k}]: [[A${k}]] ${"word ".repeat(2_100 + Math.floor(r() * 400))}\n${p(["===", "---"])}`,
    () => `[d${k}]:\n  ${"w ".repeat(2_100)}\n${p(["===", "---"])}`,
    () => `${"word ".repeat(2_100 + Math.floor(r() * 2_000))}[[L${k}]] #t${k}`,
    () => `- ${"word ".repeat(2_100)}[[L${k}]]\n  ${p(["===", "---", "- x", "# h"])}`,
    // Sixty lines without a blank; an item from 10 right behind a list's paragraph.
    () => Array.from({ length: 60 }, (_, i) => `line ${i} [[L${k}_${i}]]${i % 9 === 0 ? ` #t${k}x${i}` : ""}`).join("\n"),
    () => `- item [[L${k}]]\n10. ten [[L${k}t]]\n    indented para [[L${k}i]] #t${k}`,
    () => `para [[L${k}]]\n10)    ## H${k}\n    under [[L${k}u]]`,
    // Tight notes: a heading right behind or in front of a quote, an item, a numbered item, a table, code, HTML, a paragraph.
    () => Array.from({ length: 2 + Math.floor(r() * 8) }, (_, i) => `# H${k}x${i}\n${p([`> quote [[L${k}q${i}]] #t${k}q${i}`, `- item [[L${k}i${i}]]`, `1. num [[L${k}n${i}]]`, `| a | b |\n|---|---|\n| [[L${k}t${i}]] | c |`, "```\n[[NotA]]\n```", `<div>\n[[NotA]]\n</div>`, `para [[L${k}p${i}]]`, `set [[L${k}s${i}]]\n===`])}`).join("\n"),
    () => Array.from({ length: 2 + Math.floor(r() * 8) }, (_, i) => `${p([`> quote [[L${k}q${i}]]`, `- item [[L${k}i${i}]]`, `1. num [[L${k}n${i}]]`])}\n## H${k}y${i} #t${k}y${i}`).join("\n"),
    // Lazy lines, and setext underlines behind them.
    () => `> a [[L${k}]]\nlazy [[L${k}l]]\n${p(["===", "---", "- x", "> b", "    code"])}`,
    () => `- a [[L${k}]]\nlazy [[L${k}l]]\n${p(["===", "---", "  ---", "# h", "    code"])}`,
    () => `> - a [[L${k}]]\nlazy #t${k}\n> > deeper [[L${k}d]]\nlazy2`,
    () => `- > quoted item [[L${k}]]\nlazy\n  > back`,
    () => `> > - deep [[L${k}]]\n> lazyish [[L${k}l]]\nfully lazy #t${k}`,
    // Fenced code and HTML blocks across quotes they do not open.
    () => "```\n" + Array.from({ length: 5 + Math.floor(r() * 30) }, (_, i) => `${">".repeat(1 + (i % 3))} > [[NotA]] # x ${i}`).join("\n") + "\n```",
    () => `<pre>\n` + Array.from({ length: 5 + Math.floor(r() * 30) }, (_, i) => `> | a ${i} | [[NotA]] |`).join("\n") + `\n</pre>`,
    () => `> <div>\n` + Array.from({ length: 4 + Math.floor(r() * 20) }, () => `> > > [[NotA]]`).join("\n") + `\n> </div>\n\nafter [[L${k}]]`,
    () => `> ~~~\n> [[NotA]]\n> > [[NotA]]\n>> # x\n> ~~~\n> out [[L${k}]]`,
    () => `> \`\`\`\nno marker [[NotA]]\n> \`\`\`\nafter [[L${k}]]`,
    // Footnote definitions: two on a line, over lines.
    () => `[^n${k}]: [^m${k}]: text [[L${k}]] #t${k}`,
    () => `[^g${k}]:\n    later [[L${k}]]\n    more #t${k}`,
    // Indented code right behind an item's paragraph and behind a heading.
    () => `- item [[L${k}]]\n\n        code [[NotA]]\n\n  back [[L${k}b]]`,
    () => `# H${k}\n    code [[NotA]]`,
    // HTML blocks of seven kinds in containers, with lazy lines.
    () => `${p(["> ", "- ", "1. "])}${p(["<script>", "<!--", "<?x", "<!X", "<![CDATA[", "<div>", "<x-y z=\"1\">"])}\n[[NotA]] lazy\n${p(["", "> ", "  "])}more [[NotA]]`,
    // A table with lazy rows.
    () => `> | a | b |\n> |---|---|\n| [[L${k}]] | lazy row |\n> | c | d |`,
    // Tabs, CRLF within a block.
    () => `-\ta\n\t-\tb [[L${k}]]\r\n\t\t- c #t${k}`,
    // Empty marker lines.
    () => `${p(["-", "1.", "> -", "*"])}\n${p(["  ", "   ", ">   "])}text [[L${k}]] #t${k}`,
    // An empty container line, then a line indented as code, then a container that opens a list from 2, an empty marker
    // or a fence: the line is lazy for the parser, and reads as code where a piece begins on it.
    () => `${p([">", "> >", "-", "1."])}\n${p(["    ", "      ", "  \t", "\t", "     "])}code? [[NotA]]\n${p(["1. [^c]: 10) ```", "10) - ###", "+ 10) 1. - -", "- 10) ```", "10) >", "2. x"])}\n${p(["    \t   >> > [[NotA]]", "", "        after [[L" + k + "]] #t" + k, "      [[NotA]] inside", "\t>   > word [[L" + k + "w]]"])}`,
    // A definition over a paragraph with an underline: one leaf, whose kind its end decides.
    () => `${p(["", "> ", "- "])}[d${k}]: ${p(["D.md", "<D.md> \"t\"", "https://example.org"])}\n${Array.from({ length: 20 + Math.floor(r() * 100) }, (_, i) => `row ${i} [[L${k}_${i}]] #t${k}r${i % 5}`).join("\n")}\n${p(["---", "===", "|---|---|"])}`,
    // Tags on the next line of an item with brackets, and a definition of the note.
    () => `${p([`- Meeting ${k} [see notes]\n  follow up #t${k}m`, `- Item ${k} with [a link][r${k}]\n  and #t${k}i`, `- [ ] task ${k} [ctx]\n  #t${k}x`, `> Entry ${k} [see]\n> and #t${k}q`])}\n\n[r${k}]: https://example.org`,
  ];
  return r() < 0.45 ? p(later)() : p(forms)();
}

const CONT: ReadonlyArray<readonly [string, string]> = [
  ["> ", "> "], [">", ">"], [" > ", " > "], ["> [!note]\n> ", "> "], ["- ", "  "], ["* ", "  "], ["+ ", "  "], ["1. ", "   "],
  ["10) ", "    "], ["-   ", "    "], ["-     ", "      "], ["- ", " "], ["1. ", "  "], ["-\t", "\t"], ["[^c]: ", "    "], ["> - ", ">   "],
  ["- > ", "  > "], ["> 1. ", ">    "], ["-\n", "  "], ["1.\n", "   "], ["- [ ] ", "  "], ["  - ", "    "],
  ["- ### S\n", "    "], ["> ", ""], ["- ", ""],
];

/** A block put into `depth` containers, some of its lines lazy. */
export function containedIn(block: string, r: () => number, depth: number): string {
  let out = block;
  for (let d = 0; d < depth; d++) {
    const [first, rest] = CONT[Math.floor(r() * CONT.length)];
    const lazy = r() < 0.35 ? 0.3 : 0;
    out = out.split("\n").map((line, i) => (i === 0 ? first + line : r() < lazy ? line : line === "" ? (r() < 0.5 ? rest.trimEnd() : "") : rest + line)).join("\n");
  }
  return out;
}

/**
 * The forms of the review's round eight, put into the notes of the seeds from `ROUND_NINE_SEED` on (the notes of an
 * older seed stay as they were, for the tests that name them): a block id on a line of its own behind a table, a
 * quote, a callout, a list and a heading, with a blank line behind it or none; callouts with a tag in front of a link
 * in their body, and a footnote in the note.
 */
export const ROUND_NINE_SEED = 70;
export function roundNineBlock(r: () => number): string {
  const p = pickOf(r);
  const k = id();
  const blocks = [
    `| a ${k} | b |\n|---|---|\n| [[L${k}]] | #t${k} |`,
    `> quoted ${k} [[L${k}]]\n> more #t${k}`,
    `> [!${p(["note", "tip"])}] Title ${k}\n> body [[L${k}]]`,
    `- item ${k} [[L${k}]]\n- item two #t${k}`,
    `${p(["#", "##"])} Head ${k} [[L${k}]]`,
    `para ${k} [[L${k}]]`,
  ];
  const next = p([`- next ${k} [[L${k}n]]`, `after ${k} [[L${k}a]] #t${k}a`, `| x | y |\n|---|---|\n| [[L${k}t]] | z |`, `> next [[L${k}q]]`]);
  const forms = [
    () => `${p(blocks)}\n\n${p(["", " ", "  "])}^r${k}${p(["\n\n", "\n"])}${next}`,
    () => `${p(blocks)}\n^r${k}\n\n${next}`,
    () => Array.from({ length: 1 + Math.floor(r() * 6) }, (_, i) => `> [!${p(["tip", "note"])}] Title ${k}x${i}\n> body ${i} #t${k}c${i % 3} and [x](M${k}x${i}.md)${p(["", " more", " `code`", " [[L" + k + "w]]"])}`).join("\n\n"),
    () => `Call[^z${k}] here.\n\n[^z${k}]: A footnote [[L${k}f]].`,
  ];
  return p(forms)();
}

/**
 * The forms of the review's round nine (SP-A), put into the notes of the seeds from `ROUND_TEN_SEED` on beside those of
 * round eight: tags with a `_` inside, in front and doubled, behind an escape (`\\*`, `\\[`) and a character
 * reference, beside a footnote's call, a bracketed word and a callout's marker — in callouts, items, tasks, quotes,
 * paragraphs and cells, with a link behind them or none.
 */
export const ROUND_TEN_SEED = 80;
export function roundTenBlock(r: () => number): string {
  const p = pickOf(r);
  const k = id();
  const tag = p([`t${k}`, `to_do${k}`, `_t${k}`, `__t${k}`, `t${k}_x`, `a-b${k}`, `p/q${k}`, `grün${k}`]);
  const before = p(["", "\\* ", "\\[x] ", "&amp; ", "\\_ ", "met \\[[P" + k + "]] about "]);
  const beside = p(["[^1]", "[WIP]", "[r]", "see[^1]", ""]);
  const behind = p([` and [x](X${k}.md)`, ` and [[W${k}]]`, "", " `c`"]);
  const body = `${before}item ${k} #${tag} ${beside}${behind}`;
  const forms = [
    () => `> [!${p(["tip", "note"])}] Title ${k}\n> ${body}`,
    () => `- ${body}\n- second ${k} #${tag}`,
    () => `- [ ] ${body}`,
    () => `> ${body}`,
    () => body,
    () => `| a | b |\n|---|---|\n| ${body.replace(/\|/g, "")} | z |`,
  ];
  const block = p(forms)();
  return r() < 0.5 ? `${block}\n\n[^1]: A footnote [[F${k}]].` : block;
}

export function ownNote(r: () => number, minChars = 0, roundNine: (() => number) | null = null, roundTen: (() => number) | null = null): string {
  const parts: string[] = [];
  const n = 4 + Math.floor(r() * 18);
  for (let i = 0; i < n; i++) {
    const depth = r() < 0.4 ? 0 : 1 + Math.floor(r() * (r() < 0.2 ? 6 : 3));
    const lines = 1 + Math.floor(r() * 3);
    const block = Array.from({ length: lines }, () => leaf(r)).join(r() < 0.5 ? "\n" : "\n\n");
    parts.push(containedIn(block, r, depth));
  }
  // From a seed's own second draw, so that the note of an older seed stays the same.
  if (roundNine) for (let i = 1 + Math.floor(roundNine() * 4); i > 0; i--) parts.splice(Math.floor(roundNine() * (parts.length + 1)), 0, roundNineBlock(roundNine));
  if (roundTen) for (let i = 1 + Math.floor(roundTen() * 5); i > 0; i--) parts.splice(Math.floor(roundTen() * (parts.length + 1)), 0, roundTenBlock(roundTen));
  let text = parts.reduce((acc, part, i) => (i === 0 ? part : acc + (r() < 0.4 ? "\n\n" : r() < 0.6 ? "\n" : "\n\n\n") + part), "");
  const top = r();
  if (top < 0.1) text = `---\ntitle: T\nlinks: "[[L0]]"\n---\n${text}`;
  else if (top < 0.13) text = `---\n${text}`;
  else if (top < 0.17) text = `---\ntitle: T\n${Array.from({ length: 20 + Math.floor(r() * 1_200) }, (_, i) => `k${i}: v${i}`).join("\n")}\ncover: "data:image/png;base64,${b64(1_000 + Math.floor(r() * 30_000))}"\ntags: [a, b]\n---\n${text}`;
  else if (top < 0.19) text = `---\n${text}\n---\nbelow [[L0b]]`;
  let i = 0;
  while (text.length < minChars) text += `\n\nDay ${i++}: met [[P${i % 7}]] #day about *it* and [link](Q${i}.md).`;
  const le = r();
  if (le < 0.08) text = text.replace(/\n/g, "\r\n");
  else if (le < 0.11) text = text.replace(/\n/g, "\r");
  else if (le < 0.14) text = text.split("\n").map((l, j) => l + (j % 3 === 0 ? "\r\n" : "\n")).join("").replace(/\r?\n$/, "");
  if (r() < 0.03) text = `\uFEFF${text}`;
  if (r() < 0.2) text = text.replace(/ {4}/g, () => (r() < 0.5 ? "\t" : "    "));
  return text;
}

/** Note `k` of `seed`: the same note however a run is split into bundles. */
export function noteOf(seed: number, k: number, minChars = 5_200): string {
  const r = rng(Math.imul(seed, 1_000_003) ^ (k * 7919 + 13));
  K = k * 10_000;
  const roundNine = seed >= ROUND_NINE_SEED ? rng(Math.imul(seed, 2_000_003) ^ (k * 104_729 + 7)) : null;
  const roundTen = seed >= ROUND_TEN_SEED ? rng(Math.imul(seed, 3_000_017) ^ (k * 130_363 + 11)) : null;
  return ownNote(r, minChars + Math.floor(r() * 3000), roundNine, roundTen);
}
