import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fixtureFiles } from "../scripts/perf/fixtureVault.ts";
import { HARD_FORMS } from "../scripts/perf/parserCorpusForms.ts";
import { NASTY_TABLES } from "./gfmTableCorpus.ts";
import { wikiLinkSyntax } from "../src/wikiLinkSyntax.ts";
import { parseMarkdownAst, parseMarkdownTree } from "../src/markdown-parser.ts";
import { within } from "./helpers/timeBudget.js";

/**
 * micromark's text initializer merges the adjacent `data` events of a text
 * (`resolveAllText` in lib/initialize/text.js). micromark 4.0.3 does it with a
 * `splice` on the whole event list for every run of them — quadratic in the
 * lines of a paragraph: a quiet paragraph of 40 000 lines took 17 s to parse.
 * The app patches the function into one pass that moves the events that stay
 * forward in place (`patches/micromark@4.0.3-r2.patch`, the root package's
 * `pnpm.patchedDependencies`; docs/engineering/Dependency_Updates.md).
 *
 * The original function stays here as the oracle: a second micromark parser
 * runs it in place of the patched merge, and every event of every text of the
 * corpus — the parser corpus's hand-made forms and the same as 100-line
 * paragraphs, the fixture vault, the table corpus, the forms of the note's
 * budget, 1 000 random notes of a fixed seed — must come out the same, in kind,
 * type and place. A change of micromark's version turns the guard red until
 * the patch is proven anew.
 */

const SECONDS = 1000;
const require = createRequire(import.meta.url);
// The micromark the app parses with, found the way it is: remark-parse → mdast-util-from-markdown → micromark (the
// package's own folder: under the `development` condition `micromark` resolves to its dev/ build).
const fromMarkdown = createRequire(createRequire(require.resolve("remark-parse")).resolve("mdast-util-from-markdown"));
const MICROMARK = ((entry) => (entry.endsWith(`${"/"}dev`) ? dirname(entry) : entry))(dirname(fromMarkdown.resolve("micromark")));
const PATCHED_VERSION = "4.0.3";

/**
 * Every form the patch had, by the number in its file's name, as the SHA-256 of the file (pnpm's `patch_hash`). A
 * changed patch takes the next number: pnpm 10 calls an install up to date while no `package.json` changed since the
 * last one, and would leave every existing `node_modules` with the patch before it; the new name changes the root
 * `package.json` (docs/engineering/Dependency_Updates.md).
 */
const PATCH_REVISIONS: Record<number, string> = {
  // The text initializer alone, then still `patches/micromark@4.0.3.patch`.
  1: "a097f09e41489ab9e5e26a1eff578c67543314456c35d91694891527e992741d",
  // And the document initializer: the exits moved in place, the lazy line's open token looked up first.
  2: "cde8a954bf50046e7ff8bf4a98684c2509b27ca62013a07ebbb583c68fa1f4f8",
};
const PATCH_REVISION = 2;
const PATCH_FILE = `patches/micromark@${PATCHED_VERSION}-r${PATCH_REVISION}.patch`;

/** What to do where the installed micromark is not the one the patch makes. */
const STALE_INSTALL = `the installed micromark is not the one ${PATCH_FILE} makes: run \`pnpm install\`. Where pnpm answers "Already up to date", the patch changed without a new number in its file name (docs/engineering/Dependency_Updates.md); \`pnpm install --force\` installs it meanwhile`;

type Point = { line: number; column: number; offset: number; _index: number; _bufferIndex: number };
type Token = { type: string; start: Point; end: Point };
type Event = [string, Token, unknown];

/** micromark 4.0.3's own `resolveAllText` merge (MIT, Titus Wormer), word for word but for the return. */
function originalMerge(events: Event[]): Event[] {
  let index = -1;
  let enter: number | undefined;
  while (++index <= events.length) {
    if (enter === undefined) {
      if (events[index] && events[index][1].type === "data") {
        enter = index;
        index++;
      }
    } else if (!events[index] || events[index][1].type !== "data") {
      if (index !== enter + 2) {
        events[enter][1].end = events[index - 1][1].end;
        events.splice(enter + 2, index - enter - 2);
        index = enter + 2;
      }
      enter = undefined;
    }
  }
  return events;
}

/**
 * The parse of micromark from the build `root` (lib or dev), its text and string initializers given `merge` first
 * where `oracle`; its document initializer the original (`document.original.js`, which the patch keeps beside it)
 * where `originalDocument`.
 */
async function parserOf(root: string, oracle: boolean, originalDocument = false) {
  const load = (file: string) => import(pathToFileURL(join(MICROMARK, root, file)).href);
  const { combineExtensions } = await import(pathToFileURL(require.resolve("micromark-util-combine-extensions", { paths: [MICROMARK] })).href);
  const { content } = await load("lib/initialize/content.js");
  const { document } = await load(originalDocument ? "lib/initialize/document.original.js" : "lib/initialize/document.js");
  const { flow } = await load("lib/initialize/flow.js");
  const { string, text } = await load("lib/initialize/text.js");
  const defaultConstructs = await load("lib/constructs.js");
  const { createTokenizer } = await load("lib/create-tokenizer.js");
  const { preprocess } = await load("lib/preprocess.js");
  const { postprocess } = await load("lib/postprocess.js");
  // The oracle merges with the original first; the patched merge after it finds no run left and only hands on.
  const withOracle = (initial: { resolveAll: (events: Event[], context: unknown) => Event[] }) =>
    oracle ? { ...initial, resolveAll: (events: Event[], context: unknown) => initial.resolveAll(originalMerge(events), context) } : initial;
  return (value: string, extensions: unknown[]): Event[] => {
    const constructs = combineExtensions([defaultConstructs, ...extensions]);
    const parser: Record<string, unknown> = { constructs, defined: [], lazy: {} };
    const create = (initial: unknown) => (from?: unknown) => createTokenizer(parser, initial, from);
    Object.assign(parser, { content: create(content), document: create(document), flow: create(flow), string: create(withOracle(string)), text: create(withOracle(text)) });
    return postprocess((parser.document as (from?: unknown) => { write: (chunks: unknown[]) => Event[] })().write(preprocess()(value, undefined, true)));
  };
}

/**
 * Whether two lists of events are alike event by event (no list of strings): in kind, in every own field of the token
 * and of its two places, and in which objects they are — the enter and the exit of one token, a context, a token's
 * `previous`, `next`, `_tokenizer` or `_container`, a place shared by two tokens. Each side numbers its objects in the
 * order it meets them, so the two lists are alike where the numbers are.
 */
function sameEvents(a: Event[], b: Event[]): boolean {
  if (a.length !== b.length) return false;
  const seen = [new Map<object, number>(), new Map<object, number>()];
  const number = (side: number, value: object) => {
    let known = seen[side].get(value);
    if (known === undefined) seen[side].set(value, (known = seen[side].size));
    return known;
  };
  // Fields are compared where a token or place is first met as one (it may have been met before as another's `next`).
  const compared = new Set<object>();
  const alike = (x: unknown, y: unknown, fields: boolean): boolean => {
    if (x === null || y === null || typeof x !== "object" || typeof y !== "object") return x === y;
    if (number(0, x) !== number(1, y)) return false;
    if (!fields || compared.has(x)) return true;
    compared.add(x);
    const [xs, ys] = [Object.keys(x), Object.keys(y)];
    if (xs.length !== ys.length) return false;
    // A token's places field by field, any other object as which one it is.
    return xs.every((key, k) => key === ys[k] && alike((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key], key === "start" || key === "end"));
  };
  return a.every(([kind, token, context], i) => kind === b[i][0] && alike(token, b[i][1], true) && alike(context, b[i][2], false));
}

/** Every event as kind, type and its two places — what the tree is built from. */
const shape = (events: Event[]) => events.map(([kind, token]) => `${kind} ${token.type} ${JSON.stringify(token.start)} ${JSON.stringify(token.end)}`);

/** The corpus; `small` the forms once and fifty random notes (the dev/ build is the lib/ build with its asserts). */
function corpus(small = false): Array<[string, string]> {
  const texts: Array<[string, string]> = [];
  for (const [name, form] of Object.entries(HARD_FORMS)) {
    texts.push([`form ${name}`, form]);
    if (!small) texts.push([`form ${name} x100`, Array.from({ length: 100 }, () => form).join("\n")]);
  }
  if (!small) for (const file of fixtureFiles({ count: 300 })) if (file.path.endsWith(".md") && !file.path.endsWith("Long table note.md")) texts.push([file.path, file.data as string]);
  for (const [name, table] of Object.entries(NASTY_TABLES)) texts.push([`table ${name}`, table]);
  // Random notes of a fixed seed: every kind of block and inline mark, with and without blank lines between.
  const pieces = ["# H [[A]]", "- item [[B]] #tag", "- [ ] task *em* ^b1", "  - nested `code`", "> quote **b** [x](E.md)", "```js\nconst a = '[[F]]';\n```", "| a | b |\n|---|---|\n| [[G\\|g]] | `c` |", "Text ![[img.png]] https://x.org <b>h</b> &amp; ~~s~~  ", "1. ordered", "    indented", "<!-- c -->", "x[^1]\n\n[^1]: note", "---", "$x$ and \\* esc", "a `b\nc` d", "line with trailing blanks   ", "a_b_c and *a*b*c*", "[ref]\n\n[ref]: u"];
  let seed = 11;
  const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < (small ? 50 : 300); k++) {
    const parts: string[] = [];
    const count = 3 + Math.floor(random() * 60);
    for (let i = 0; i < count; i++) parts.push(pieces[Math.floor(random() * pieces.length)] + (random() < 0.5 ? "\n\n" : "\n"));
    texts.push([`random ${k}`, parts.join("")]);
  }
  return texts;
}

describe("the patch of micromark's text initializer", () => {
  it("is proven for the micromark it patches: a new version is red here until the patch is proven anew", () => {
    expect.hasAssertions();
    const version = (JSON.parse(readFileSync(join(MICROMARK, "package.json"), "utf8")) as { version: string }).version;
    expect(version, "micromark changed: prove the patch of resolveAllText against the oracle anew, then move PATCHED_VERSION").toBe(PATCHED_VERSION);
    const root = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { pnpm?: { patchedDependencies?: Record<string, string> } };
    expect(root.pnpm?.patchedDependencies?.[`micromark@${PATCHED_VERSION}`]).toBe(PATCH_FILE);
    // One micromark in the lockfile: a second version, pulled in by another package, would go unpatched, and this
    // test would still read the patched copy.
    const lock = readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8");
    const versions = new Set([...lock.matchAll(/^ {2}micromark@(\d+\.\d+\.\d+)/gm)].map((m) => m[1]));
    expect([...versions], "the lockfile holds micromark in one version only, the patched one").toEqual([PATCHED_VERSION]);
    // Both builds carry the one-pass merge (a patch that does not apply fails the install).
    for (const build of ["lib/initialize/text.js", "dev/lib/initialize/text.js"]) {
      const source = readFileSync(join(MICROMARK, build), "utf8");
      expect(source, `${build}: ${STALE_INSTALL}`).toContain("Merge adjacent `data` events in one pass");
      expect(source, build).not.toContain("events.splice(enter + 2");
    }
  });

  it("is installed as the patch file makes it, and a changed patch takes a new number in its file's name", () => {
    expect.hasAssertions();
    const patch = readFileSync(new URL(`../../../${PATCH_FILE}`, import.meta.url));
    const hash = createHash("sha256").update(patch).digest("hex");
    // Also where a patch goes back to an earlier content: under the next number, its hash recorded twice.
    expect(hash, `${PATCH_FILE} changed: give it the next number in its name (the file, the root package.json, pnpm install), and record its SHA-256 in PATCH_REVISIONS`).toBe(PATCH_REVISIONS[PATCH_REVISION]);
    expect(PATCH_REVISION, "the patch carries the highest number recorded").toBe(Math.max(...Object.keys(PATCH_REVISIONS).map(Number)));
    // pnpm keeps a patched package in a folder named by the patch's hash; the app reads micromark from there.
    expect(realpathSync(MICROMARK), STALE_INSTALL).toContain(`micromark@${PATCHED_VERSION}_patch_hash=${hash}`);
  });

  for (const build of ["", "dev/"]) {
    it(`gives every event of the corpus as the original does (${build || "lib/"})`, async () => {
      expect.hasAssertions();
      const patched = await parserOf(build, false);
      const oracle = await parserOf(build, true);
      const readings: Array<[string, unknown[]]> = [
        ["gfm and wiki links", [(await import(pathToFileURL(createRequire(require.resolve("remark-gfm")).resolve("micromark-extension-gfm")).href)).gfm(), wikiLinkSyntax]],
        ["commonmark", []],
      ];
      const differing: string[] = [];
      let compared = 0;
      for (const [name, text] of corpus(build === "dev/")) {
        for (const [reading, extensions] of readings) {
          const a = shape(patched(text, extensions));
          const b = shape(oracle(text, extensions));
          compared++;
          if (a.length !== b.length || a.some((line, i) => line !== b[i])) differing.push(`${name} (${reading})`);
        }
      }
      expect(compared).toBeGreaterThan(build === "dev/" ? 200 : 1_200);
      expect(differing.slice(0, 5)).toEqual([]);
    }, 600 * SECONDS);
  }

  it("does on events no tokenizer makes what the original does, and never throws there", async () => {
    expect.hasAssertions();
    const point = (offset: number) => ({ line: 1, column: offset + 1, offset, _index: 0, _bufferIndex: offset });
    const token = (type: string, from: number) => ({ type, start: point(from), end: point(from + 1) }) as Token;
    const forms: Record<string, () => Event[]> = {
      // A `data` token with a child between its enter and exit.
      "data with a child": () => {
        const [d, c, e] = [token("data", 0), token("emphasis", 1), token("data", 2)];
        return [["enter", d, {}], ["enter", c, {}], ["exit", c, {}], ["exit", d, {}], ["enter", e, {}], ["exit", e, {}]];
      },
      // An enter of `data` as the last event.
      "a lone enter of data last": () => {
        const [l, d] = [token("lineEnding", 0), token("data", 1)];
        return [["enter", l, {}], ["exit", l, {}], ["enter", d, {}]];
      },
    };
    for (const build of ["", "dev/"]) {
      const { string } = await import(pathToFileURL(join(MICROMARK, build, "lib/initialize/text.js")).href);
      for (const [name, make] of Object.entries(forms)) {
        expect(shape(string.resolveAll(make(), {}) as Event[]), `${build || "lib/"} ${name}`).toEqual(shape(originalMerge(make())));
      }
    }
  });

  for (const build of ["", "dev/"]) {
    it(`merges the data events of a long paragraph in time linear in its lines (${build || "lib/"})`, async () => {
      expect.hasAssertions();
      // Sized to fail fast on the original merge, quadratic in the runs: 50 000 runs take it about 2 s (100 000 about
      // 8.5 s), the one-pass merge some 20 ms.
      const { string, text } = await import(pathToFileURL(join(MICROMARK, build, "lib/initialize/text.js")).href);
      const point = (offset: number) => ({ line: 1, column: offset + 1, offset, _index: 0, _bufferIndex: offset });
      // Runs of three data events between line endings — what a paragraph of words gives with GFM.
      const runs = (count: number) => {
        const events: Event[] = [];
        let offset = 0;
        for (let run = 0; run < count; run++) {
          for (const type of ["data", "data", "data", "lineEnding"]) {
            const token = { type, start: point(offset), end: point(++offset) } as Token;
            events.push(["enter", token, {}], ["exit", token, {}]);
          }
        }
        return events;
      };
      const merged = within(0.5 * SECONDS, () => string.resolveAll(runs(50_000), {}) as Event[]);
      expect(merged.length).toBe(50_000 * 4);
      expect(merged[0][1].end.offset).toBe(3);
      // The text initializer resolves with the same merge, then its line suffixes (a parse's context): the parse tests hold it.
      expect(text.resolveAll).toBeTypeOf("function");
    }, 60 * SECONDS);
  }

  it("reads a long paragraph and a note behind an unclosed `---` in the app's parsers in time", () => {
    expect.hasAssertions();
    // In time, not the proof of the patch: the original merge is quadratic only past some 20 000 lines (measured
    // 2026-12-03, micromark lib/ with GFM: 10 000 lines 306 ms before, 159 ms after; 40 000 lines 13.6 s, 0.66 s).
    // The merge test above fails fast on the original.
    const paragraph = (lines: number) => Array.from({ length: lines }, (_, i) => `a quiet line ${i} with words`).join("\n");
    within(2 * SECONDS, () => parseMarkdownTree(paragraph(20_000)));
    within(2 * SECONDS, () => parseMarkdownAst(`---\n${paragraph(20_000)}\n`, { preserveObsidianSyntax: true }));
    const dashed = `---\n${Array.from({ length: 8_000 }, (_, i) => `- item ${i}`).join("\n")}\n`;
    within(3 * SECONDS, () => parseMarkdownAst(dashed, { preserveObsidianSyntax: true }));
  }, 60 * SECONDS);
});

/**
 * micromark's document initializer moves the exits of the containers a line
 * closes — or a lazy line ends — back behind the last flow chunk. micromark
 * 4.0.3 does it with an `EditMap`, whose `consume` copies the whole event list
 * of the document each time: quadratic in such lines (8 000 lines of quotes
 * copied 82 million events in the note budget's block stage, 630 MB). The app
 * patches it into a move in place (`moveExitsBack`); the patch keeps the
 * original beside it as `document.original.js`, the oracle here.
 */
describe("the patch of micromark's document initializer", () => {
  it("moves the exits in place and looks first where a lazy line's open token was, in both builds, and keeps the original beside it", () => {
    expect.hasAssertions();
    for (const build of ["lib/initialize/", "dev/lib/initialize/"]) {
      const patched = readFileSync(join(MICROMARK, build, "document.js"), "utf8");
      const original = readFileSync(join(MICROMARK, build, "document.original.js"), "utf8");
      expect(patched.match(/moveExitsBack\(self\.events, indexBeforeFlow \+ 1, indexBeforeExits\)/g)?.length, `${build}: ${STALE_INSTALL}`).toBe(2);
      expect(patched.match(/lazyOpenAt = index/g)?.length, `${build}: ${STALE_INSTALL}`).toBe(1);
      expect(patched, build).not.toContain("new EditMap");
      expect(original.match(/editMap\.consume\(self\.events\)/g)?.length, build).toBe(2);
    }
  });

  it("is reached by no import of either build: no bundle takes the oracle in", () => {
    expect.hasAssertions();
    // The package's entry points, as its exports name them: the root's and the dev/ build's index and stream.
    for (const build of ["", "dev/"]) {
      const seen = new Set<string>();
      const pending = [join(MICROMARK, build, "index.js"), join(MICROMARK, build, "stream.js")];
      for (let file = pending.pop(); file; file = pending.pop()) {
        if (seen.has(file)) continue;
        seen.add(file);
        for (const [, spec] of readFileSync(file, "utf8").matchAll(/(?:import|export)[^'"]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g)) pending.push(join(dirname(file), spec));
      }
      expect([...seen].some((file) => file.endsWith("document.js")), build).toBe(true);
      expect([...seen].filter((file) => file.includes("document.original")), build).toEqual([]);
    }
  });

  /** Ordinary notes of many containers, `n` units each (the forms the note budget weighs). */
  const FORMS: Record<string, (n: number) => string> = {
    items: (n) => Array.from({ length: n }, (_, i) => `- item ${i}`).join("\n"),
    loose: (n) => Array.from({ length: n }, (_, i) => `- item ${i}`).join("\n\n"),
    nested: (n) => Array.from({ length: n }, (_, i) => `${"  ".repeat(i % 4)}- item ${i} [[A]]`).join("\n"),
    quotes: (n) => Array.from({ length: n }, (_, i) => `> line ${i} of a quote`).join("\n"),
    quote3: (n) => Array.from({ length: n }, (_, i) => `> > > line ${i}`).join("\n"),
    callouts: (n) => Array.from({ length: n }, (_, i) => `> [!note] Title ${i}\n> a line with [[x]] and *y*`).join("\n\n"),
    lazy: (n) => Array.from({ length: n }, (_, i) => (i % 2 ? `lazy ${i}` : `> quote ${i}`)).join("\n"),
    "lazy paragraph in a quote": (n) => `> start\n${Array.from({ length: n }, (_, i) => `lazy line ${i}`).join("\n")}`,
    "lazy paragraph in an item": (n) => `- start\n${Array.from({ length: n }, (_, i) => `lazy line ${i}`).join("\n")}`,
    // A pasted reply chain, each message quoting the one before a level deeper; every third quoted line was wrapped
    // by the mail program and lost its markers.
    "mail thread": (n) =>
      Array.from({ length: n }, (_, m) => {
        const mark = "> ".repeat(m % 4);
        const lines = [`${mark}On Mon, 1 Dec 2026, Person ${m} wrote:`];
        for (let l = 0; l < 10; l++) lines.push(m % 4 && l % 3 === 2 ? `continued line ${l} of message ${m} [[Note ${m}]]` : `${mark}line ${l} of message ${m}, with *emphasis* [[Note ${m}]]`);
        return `${lines.join("\n")}\n${mark.trimEnd()}`;
      }).join("\n"),
    "lazy lines that begin blocks": (n) => Array.from({ length: n }, (_, i) => [`> a ${i}`, `# h ${i}`, `> b ${i}`, `lazy ${i}`, `- c ${i}`, `    code ${i}`][i % 6]).join("\n"),
    tasks: (n) => Array.from({ length: n }, (_, i) => `- [ ] task ${i}\n  > note ${i}`).join("\n"),
  };

  /** Container-heavy texts: those forms and random nests of quotes and items with lazy lines. */
  function containers(small: boolean): Array<[string, string]> {
    const texts: Array<[string, string]> = [];
    for (const [name, form] of Object.entries(FORMS)) texts.push([`form ${name}`, form(small ? 5 : 30)]);
    const lines = ["> a [[A]]", "> > b", "- c", "  - d", "1. e", "   > f", "lazy g", "", "> [!note] h", ">", "    i", "| j | k |", "|---|---|", "> | l |", "~~~", "<div>", "</div>", "# m", "[^n]: o", "    p"];
    let seed = 5;
    const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let k = 0; k < (small ? 60 : 400); k++) {
      texts.push([`nest ${k}`, Array.from({ length: 5 + Math.floor(random() * 120) }, () => lines[Math.floor(random() * lines.length)]).join("\n")]);
    }
    return texts;
  }

  for (const build of ["", "dev/"]) {
    it(`gives every event of the corpus as the original does (${build || "lib/"})`, async () => {
      expect.hasAssertions();
      const patched = await parserOf(build, false);
      const oracle = await parserOf(build, false, true);
      const gfm = (await import(pathToFileURL(createRequire(require.resolve("remark-gfm")).resolve("micromark-extension-gfm")).href)).gfm();
      const differing: string[] = [];
      let compared = 0;
      for (const [name, text] of [...corpus(build === "dev/"), ...containers(build === "dev/")]) {
        for (const extensions of [[gfm, wikiLinkSyntax], []]) {
          compared++;
          if (!sameEvents(patched(text, extensions), oracle(text, extensions))) differing.push(name);
        }
      }
      expect(compared).toBeGreaterThan(build === "dev/" ? 300 : 2_000);
      expect(differing.slice(0, 5)).toEqual([]);
    }, 900 * SECONDS);
  }

  it("reads a paragraph of 40 000 lazy lines in a quote in time linear in its lines", async () => {
    expect.hasAssertions();
    // The check of a lazy line looked back over the flow's events to the paragraph's start for every lazy line of it:
    // measured 2026-12-06 (lib/, no extensions) 10 000 lines 1.0 s, 20 000 3.9 s, 40 000 15.7 s; looking first where
    // the check before found the open token, 35, 79 and 178 ms.
    const patched = await parserOf("", false);
    const events = within(1.5 * SECONDS, () => patched(FORMS["lazy paragraph in a quote"](40_000), []));
    expect(events.length).toBeGreaterThan(40_000);
  }, 60 * SECONDS);

  it("reads a note of 8 000 callouts in time linear in its lines", async () => {
    expect.hasAssertions();
    // Sized to fail fast on the original, quadratic in the lines that close a container: measured 2026-12-06 (lib/,
    // no extensions) 1 000 callouts 117 ms, 2 000 549 ms, 4 000 2.4 s, 8 000 10.0 s; moved in place 26, 39, 87 and
    // 166 ms.
    const patched = await parserOf("", false);
    const text = FORMS.callouts(8_000);
    const events = within(1.5 * SECONDS, () => patched(text, []));
    expect(events.length).toBeGreaterThan(8_000);
  }, 60 * SECONDS);
});
