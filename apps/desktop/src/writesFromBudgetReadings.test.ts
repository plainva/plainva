import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * No write stands on a budget reading that failed (review of L14, round seven).
 *
 * Where the note budget's reading meets an inner error, the note is one part
 * read as text (`budgetReadingFailed` in `inlineParseBudget.ts`). A reader
 * whose result is written back must then either read what it writes
 * independently of the budget, or write nothing it did not read and say so —
 * never take "nothing found" for "the note has nothing": a write of one
 * property from such a reading deleted every other one.
 *
 * The register below names every source file of the core, the shared UI and
 * both shells that reads through the budget, with its verdict:
 *
 *  - `reads`: its result is never written into a note (it is drawn, indexed,
 *    searched, offered). The guard holds it to that: no write call in it.
 *  - `independent`: what it writes is read independently of the budget — the
 *    properties block, which a failed reading leaves to the parser as the note
 *    read whole reads it.
 *  - `refuses`: it writes nothing in what the failed reading did not read, and
 *    reports what it left (a rename's links not placed, an import's links that
 *    lead nowhere), or writes the safe side (a picture from the web made a link).
 *  - `budget`: the budget's reading and the parse themselves.
 *
 * Each `independent` and `refuses` entry names the test that injects the fault
 * and holds it. A new file that reads through the budget is red here until it
 * is entered with a verdict.
 *
 * The register follows a plan, not the call of a reader: a reading file that
 * plans a write another file makes (`planBlockLink` in `noteSource.ts`, which
 * `lineLinks.ts` writes into the editor) is no `reads`, and every file that
 * calls such a planner is entered with a verdict of its own (review of L14,
 * round eight: the register named `noteSource.ts` `reads`, and "copy block
 * link" wrote a second block id from a reading that had lost the first).
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCES = ["packages/core/src", "packages/ui/src", "apps/desktop/src", "apps/mobile/src"];

/** The readers that go through the note budget's reading. */
const BUDGET_READERS = /\b(parseMarkdownAst|parseMarkdownTree|parseCommonMarkTree|parseReaderTextTree|readAsTextParts|overBudgetInlineRanges|boundMarkdownForParse|analyzeNoteSource|readNoteLinks|renameNoteLinks|notReadForLinks|prepareReaderSource|boundReaderMarkdown|forEachReadPiece)\(/;
/** What writes a note's text, or a part of it. */
const WRITES = /\b(updateVaultText|writeTextFile|updateFrontmatterString|upsertFrontmatterKeys|setFrontmatterPath|deleteFrontmatterPath|withNoteProperty|writeNoteProperty)\(/;
/**
 * A planner a reading file exports: it reads, and hands back a write for another file to make — by its name
 * (`plan…`), or by what it hands back: an insertion, edits or changes to the text (review of L14, round nine, F-7: the
 * register knew a planner by its name alone).
 */
const EXPORTED = /export (?:async )?function (\w+)\(/g;
const PLANNED_WRITE = /\b(?:insert|inserts|edits?|changes)\b(?!\s*\()/;
function plannersIn(text: string): string[] {
  const found: string[] = [];
  const starts = [...text.matchAll(EXPORTED)];
  starts.forEach((match, i) => {
    const body = text.slice(match.index ?? 0, starts[i + 1]?.index ?? text.length);
    if (/^plan[A-Z]/.test(match[1]) || returnsPlan(body)) found.push(match[1]);
  });
  return found;
}
/** Whether a function's body hands back an object with a planned write (`return { …, insert: … }`). */
function returnsPlan(body: string): boolean {
  for (const ret of body.matchAll(/return\s*\{([^;]*)\}/g)) if (PLANNED_WRITE.test(ret[1])) return true;
  return false;
}

type Verdict = "reads" | "independent" | "refuses" | "budget";
interface Entry {
  verdict: Verdict;
  why: string;
  /** For `independent` and `refuses`: the test file (from the repository's root) and the title of the test that holds it. */
  held?: [string, string];
}

const NET_CORE = "packages/core/test/budget-reading-net.test.ts";
const NET_DESKTOP = "apps/desktop/src/components/budgetReadingWrites.test.ts";
const NET_MOBILE = "apps/mobile/src/services/budgetReadingWrites.test.ts";
const BLOCK_LINK_DESKTOP = "apps/desktop/src/blockLinkOverPieces.test.ts";
const BLOCK_LINK_MOBILE = "apps/mobile/src/services/blockLinkOverPieces.test.ts";
const TABLE_END = "apps/desktop/src/components/tableBudgetReading.test.ts";

const REGISTER: Record<string, Entry> = {
  "apps/desktop/src/components/MarkdownReader.tsx": { verdict: "reads", why: "the reading view draws the note" },
  "apps/desktop/src/components/PropertiesSection.tsx": { verdict: "independent", why: "the panel reads and writes the properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "starts from the note's own properties, as the panel and a database cell read them"] },
  "apps/desktop/src/components/Editor.tsx": { verdict: "independent", why: "inserts the new table `planTableInsertion` plans from its size and the lines around the caret, read by no parse", held: [TABLE_END, "plans a new table from its size and the lines around the caret alone, whatever a reading met"] },
  "apps/desktop/src/components/StatusBar.tsx": { verdict: "reads", why: "counts words for the status bar" },
  "apps/mobile/src/EditorHost.tsx": { verdict: "independent", why: "inserts the new table `planTableInsertion` plans from its size and the lines around the caret, read by no parse", held: [TABLE_END, "plans a new table from its size and the lines around the caret alone, whatever a reading met"] },
  "apps/mobile/src/components/NoteContextSheet.tsx": { verdict: "reads", why: "the sheet shows the properties; the phone writes them through `writeNoteProperty`" },
  "packages/core/src/ast-scanner.ts": { verdict: "reads", why: "the facts the index keeps" },
  "packages/core/src/db/noteUnread.ts": { verdict: "reads", why: "names the notes with a part not read" },
  "packages/core/src/import/adapters/jex.ts": { verdict: "refuses", why: "rewrites no link of a body whose reading failed and reports every Joplin address in it", held: [NET_CORE, "rewrites no Joplin link of an imported body and reports each one as leading nowhere"] },
  "packages/core/src/inlineParseBudget.ts": { verdict: "budget", why: "the budget's reading" },
  "packages/core/src/linkEncoding.ts": { verdict: "reads", why: "the URL of one link destination; without a link read it falls back to reading by hand" },
  "packages/core/src/linkRewrite.ts": { verdict: "refuses", why: "a rename writes nothing in a part not read and reports every link it leaves", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
  "packages/core/src/markdown-parser.ts": { verdict: "budget", why: "the parse" },
  "packages/core/src/noteSource.ts": { verdict: "refuses", why: "headings and block ids for the outline and a jump; `planBlockLink` plans no id where the reading failed or may have missed one", held: [NET_CORE, "plans no block id in a note whose reading failed: copy block link refuses"] },
  "packages/core/src/readerFormulas.ts": { verdict: "reads", why: "what the reading view draws as a formula" },
  "packages/core/src/vault/propertiesInView.ts": { verdict: "reads", why: "the properties the assistant is shown, read from the block alone" },
  "packages/core/src/vault/searchOccurrences.ts": { verdict: "reads", why: "the places a search shows" },
  "packages/core/src/vault/VaultIndexer.ts": { verdict: "reads", why: "keeps a note whose reading failed as one it could not parse, as `main` keeps a note whose parse throws" },
  "packages/core/src/workspace/worker.ts": { verdict: "reads", why: "the facts of a note in an encrypted workspace" },
  "packages/ui/src/ai/noteHintsHost.ts": { verdict: "reads", why: "links offered to the assistant as hints" },
  "packages/ui/src/base/writeProperty.ts": { verdict: "independent", why: "every write of one property starts from the properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "sets one property and leaves every other one byte for byte"] },
  "packages/ui/src/components/editorTriggers.ts": { verdict: "reads", why: "headings offered while typing a link" },
  "packages/ui/src/components/lineLinks.ts": { verdict: "refuses", why: "writes the block id `planBlockLink` plans into the editor: none where the plan refuses, the id behind a piece's edge taken", held: [BLOCK_LINK_DESKTOP, "takes the id that stands on its own line behind the table, and writes nothing"] },
  "packages/ui/src/components/tableProof.ts": { verdict: "refuses", why: "a stretch of the note whose reading failed holds no table: none is drawn, nothing is written over it; a cell edit whose table would be read as text is read again", held: [TABLE_END, "draws and writes no table the readings of the note could not read (`tableProofAt`), also after a cell edit"] },
  "packages/ui/src/components/tableModel.ts": { verdict: "refuses", why: "where a line starting with `<` ends a table: no table drawn, nothing written over it, where that line's reading failed", held: [TABLE_END, "draws no table where the line below a row was not read, and remembers no verdict for it"] },
  "packages/ui/src/components/ReadAsTextNotice.tsx": { verdict: "reads", why: "the notice of a part read as text" },
  "packages/ui/src/components/readAsTextScan.ts": { verdict: "reads", why: "what the editor draws as text, on its own thread where it can" },
  "packages/ui/src/components/readAsTextWorker.ts": { verdict: "reads", why: "the editor's scan on a thread of its own" },
  "packages/ui/src/lib/boundedMarkdown.ts": { verdict: "reads", why: "the source the reading view is handed" },
  "packages/ui/src/lib/memoryProbe.ts": { verdict: "reads", why: "a measurement of the heap" },
  "packages/ui/src/lib/newItemContent.ts": { verdict: "independent", why: "a template's prefills start from its properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "prefills a template's properties only where the template has none"] },
  "packages/ui/src/lib/noteEmbed.ts": { verdict: "reads", why: "an embedded note drawn in another" },
  "packages/ui/src/lib/outline.ts": { verdict: "reads", why: "the outline" },
  "packages/ui/src/lib/remoteImages.ts": { verdict: "refuses", why: "in a part not read every picture is made harmless: the safe side for a mail filed as a note", held: [NET_DESKTOP, "makes every picture from the web in it harmless when a mail is filed"] },
  "packages/ui/src/lib/renameNote.ts": { verdict: "refuses", why: "counts the links to a renamed note it cannot place and reports them", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
  // Found by the planners' shape (review of L14, round nine, F-7): `planLinkUpdates` is an `async` planner the register's
  // name pattern did not see. Both write what it plans through `applyLinkUpdates` (`renameNote.ts`) and nothing else.
  "packages/ui/src/lib/indexMd.ts": { verdict: "refuses", why: "an index note's links by name and by title, planned by planLinkUpdates and written by applyLinkUpdates: nothing in a part not read, each link left reported", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
  "packages/ui/src/hooks/useTaskNameCleanup.ts": { verdict: "refuses", why: "a task note's rename plans its links by planLinkUpdates and writes them by applyLinkUpdates: nothing in a part not read, each link left reported", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
};

/** The phone's own write of a property, through the shared writer. */
const PHONE_WRITE: [string, string] = [NET_MOBILE, "sets one property on the phone and leaves every other one byte for byte"];
/** The phone's "copy block link", through the shared one. */
const PHONE_BLOCK_LINK: [string, string] = [BLOCK_LINK_MOBILE, "takes the id that stands on its own line behind the table, and writes nothing"];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "test" && name !== "__tests__") out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** Code without its comments: a reader named in a comment is no reader. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function allSources(): Map<string, string> {
  const found = new Map<string, string>();
  for (const root of SOURCES) for (const path of sourceFiles(join(ROOT, root))) found.set(relative(ROOT, path).split("\\").join("/"), code(readFileSync(path, "utf8")));
  return found;
}

function readersIn(sources: Map<string, string>): Map<string, string> {
  return new Map([...sources].filter(([, text]) => BUDGET_READERS.test(text)));
}

/** The planners the reading files export, by name, and the files that call each outside its own. */
function plansIn(sources: Map<string, string>, readers: Map<string, string>): Map<string, { from: string; callers: string[] }> {
  const plans = new Map<string, { from: string; callers: string[] }>();
  for (const [path, text] of readers) for (const name of plannersIn(text)) plans.set(name, { from: path, callers: [] });
  for (const [name, plan] of plans) {
    const call = new RegExp(`\\b${name}\\(`);
    for (const [path, text] of sources) if (path !== plan.from && call.test(text)) plan.callers.push(path);
  }
  return plans;
}

function holds([file, title]: [string, string]): boolean {
  let text: string;
  try {
    text = readFileSync(join(ROOT, file), "utf8");
  } catch {
    return false;
  }
  return text.includes(`"${title}"`) || text.includes(`\`${title}\``) || text.includes(`'${title}'`);
}

describe("writes from a budget reading", () => {
  const sources = allSources();
  const readers = readersIn(sources);
  const plans = plansIn(sources, readers);
  const executors = new Set([...plans.values()].flatMap((plan) => plan.callers));

  it("knows every file that reads through the note budget, with its verdict", () => {
    expect(readers.size).toBeGreaterThan(20);
    const unknown = [...readers.keys()].filter((path) => !REGISTER[path]);
    expect(unknown).toEqual([]);
    // An entry for a file that reads no longer, and makes no write a reading planned, is stale.
    expect(Object.keys(REGISTER).filter((path) => !readers.has(path) && !executors.has(path))).toEqual([]);
  });

  it("follows a write planned in a reading file to the file that makes it", () => {
    expect(plans.get("planBlockLink")?.callers).toContain("packages/ui/src/components/lineLinks.ts");
    // The file that plans is no `reads`, and each file that makes what it plans has a verdict that a test holds.
    const planning = [...new Set([...plans.values()].map((plan) => plan.from))].filter((path) => REGISTER[path]?.verdict === "reads");
    expect(planning).toEqual([]);
    const unheld = [...executors].filter((path) => {
      const entry = REGISTER[path];
      return !entry || (entry.verdict !== "independent" && entry.verdict !== "refuses") || !entry.held || !holds(entry.held);
    });
    expect(unheld).toEqual([]);
    expect(holds(PHONE_BLOCK_LINK)).toBe(true);
  });

  it("finds no write in a file whose readings are never written back", () => {
    const writing = [...readers].filter(([path, text]) => REGISTER[path]?.verdict === "reads" && WRITES.test(text)).map(([path]) => path);
    expect(writing).toEqual([]);
  });

  it("names, for each write from a reading, the test that injects the fault and holds it", () => {
    const writes = Object.entries(REGISTER).filter(([, entry]) => entry.verdict === "independent" || entry.verdict === "refuses");
    expect(writes.length).toBeGreaterThan(5);
    expect(writes.filter(([, entry]) => !entry.held || !holds(entry.held)).map(([path]) => path)).toEqual([]);
    expect(holds(PHONE_WRITE)).toBe(true);
  });

  it("finds a new write as a test of itself: a reading file with a write call is told apart", () => {
    expect.hasAssertions();
    expect(BUDGET_READERS.test(code("const tree = parseMarkdownAst(text);"))).toBe(true);
    expect(BUDGET_READERS.test(code("// parseMarkdownAst(text) in a comment"))).toBe(false);
    expect(WRITES.test(code("await updateVaultText(files, path, (text) => text);"))).toBe(true);
    expect(WRITES.test(code("/* withNoteProperty(text, k, v) */"))).toBe(false);
    expect([...plansIn(new Map([["a.ts", "export function planThing(x) {}"], ["b.ts", "planThing(1);"]]), new Map([["a.ts", "export function planThing(x) {}"]]))]).toEqual([["planThing", { from: "a.ts", callers: ["b.ts"] }]]);
    // A planner by what it hands back, whatever its name.
    const reading = "export function linkFor(raw: string) {\n  return { kind: \"block\", insert: { at: 1, text: \" ^x\" } };\n}\nexport function shown(raw: string) {\n  return { text: raw };\n}\n";
    expect([...plansIn(new Map([["c.ts", reading], ["d.ts", "linkFor(t); shown(t);"]]), new Map([["c.ts", reading]]))]).toEqual([["linkFor", { from: "c.ts", callers: ["d.ts"] }]]);
  });
});
