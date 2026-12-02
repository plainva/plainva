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
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCES = ["packages/core/src", "packages/ui/src", "apps/desktop/src", "apps/mobile/src"];

/** The readers that go through the note budget's reading. */
const BUDGET_READERS = /\b(parseMarkdownAst|parseMarkdownTree|parseCommonMarkTree|parseReaderTextTree|readAsTextParts|overBudgetInlineRanges|boundMarkdownForParse|analyzeNoteSource|readNoteLinks|renameNoteLinks|notReadForLinks|prepareReaderSource|boundReaderMarkdown|forEachReadPiece)\(/;
/** What writes a note's text, or a part of it. */
const WRITES = /\b(updateVaultText|writeTextFile|updateFrontmatterString|upsertFrontmatterKeys|setFrontmatterPath|deleteFrontmatterPath|withNoteProperty|writeNoteProperty)\(/;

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

const REGISTER: Record<string, Entry> = {
  "apps/desktop/src/components/MarkdownReader.tsx": { verdict: "reads", why: "the reading view draws the note" },
  "apps/desktop/src/components/PropertiesSection.tsx": { verdict: "independent", why: "the panel reads and writes the properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "starts from the note's own properties, as the panel and a database cell read them"] },
  "apps/desktop/src/components/StatusBar.tsx": { verdict: "reads", why: "counts words for the status bar" },
  "apps/mobile/src/components/NoteContextSheet.tsx": { verdict: "reads", why: "the sheet shows the properties; the phone writes them through `writeNoteProperty`" },
  "packages/core/src/ast-scanner.ts": { verdict: "reads", why: "the facts the index keeps" },
  "packages/core/src/db/noteUnread.ts": { verdict: "reads", why: "names the notes with a part not read" },
  "packages/core/src/import/adapters/jex.ts": { verdict: "refuses", why: "rewrites no link of a body whose reading failed and reports every Joplin address in it", held: [NET_CORE, "rewrites no Joplin link of an imported body and reports each one as leading nowhere"] },
  "packages/core/src/inlineParseBudget.ts": { verdict: "budget", why: "the budget's reading" },
  "packages/core/src/linkEncoding.ts": { verdict: "reads", why: "the URL of one link destination; without a link read it falls back to reading by hand" },
  "packages/core/src/linkRewrite.ts": { verdict: "refuses", why: "a rename writes nothing in a part not read and reports every link it leaves", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
  "packages/core/src/markdown-parser.ts": { verdict: "budget", why: "the parse" },
  "packages/core/src/noteSource.ts": { verdict: "reads", why: "headings and block ids for the outline and a jump" },
  "packages/core/src/readerFormulas.ts": { verdict: "reads", why: "what the reading view draws as a formula" },
  "packages/core/src/vault/propertiesInView.ts": { verdict: "reads", why: "the properties the assistant is shown, read from the block alone" },
  "packages/core/src/vault/searchOccurrences.ts": { verdict: "reads", why: "the places a search shows" },
  "packages/core/src/vault/VaultIndexer.ts": { verdict: "reads", why: "keeps a note whose reading failed as one it could not parse, as `main` keeps a note whose parse throws" },
  "packages/core/src/workspace/worker.ts": { verdict: "reads", why: "the facts of a note in an encrypted workspace" },
  "packages/ui/src/ai/noteHintsHost.ts": { verdict: "reads", why: "links offered to the assistant as hints" },
  "packages/ui/src/base/writeProperty.ts": { verdict: "independent", why: "every write of one property starts from the properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "sets one property and leaves every other one byte for byte"] },
  "packages/ui/src/components/editorTriggers.ts": { verdict: "reads", why: "headings offered while typing a link" },
  "packages/ui/src/components/ReadAsTextNotice.tsx": { verdict: "reads", why: "the notice of a part read as text" },
  "packages/ui/src/components/readAsText.ts": { verdict: "reads", why: "what the editor draws as text" },
  "packages/ui/src/lib/boundedMarkdown.ts": { verdict: "reads", why: "the source the reading view is handed" },
  "packages/ui/src/lib/memoryProbe.ts": { verdict: "reads", why: "a measurement of the heap" },
  "packages/ui/src/lib/newItemContent.ts": { verdict: "independent", why: "a template's prefills start from its properties block, which a failed reading leaves whole", held: [NET_DESKTOP, "prefills a template's properties only where the template has none"] },
  "packages/ui/src/lib/noteEmbed.ts": { verdict: "reads", why: "an embedded note drawn in another" },
  "packages/ui/src/lib/outline.ts": { verdict: "reads", why: "the outline" },
  "packages/ui/src/lib/remoteImages.ts": { verdict: "refuses", why: "in a part not read every picture is made harmless: the safe side for a mail filed as a note", held: [NET_DESKTOP, "makes every picture from the web in it harmless when a mail is filed"] },
  "packages/ui/src/lib/renameNote.ts": { verdict: "refuses", why: "counts the links to a renamed note it cannot place and reports them", held: [NET_CORE, "leaves every reader of the note its fixed result, and none throws"] },
};

/** The phone's own write of a property, through the shared writer. */
const PHONE_WRITE: [string, string] = [NET_MOBILE, "sets one property on the phone and leaves every other one byte for byte"];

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

function readersIn(): Map<string, string> {
  const found = new Map<string, string>();
  for (const root of SOURCES) {
    for (const path of sourceFiles(join(ROOT, root))) {
      const text = code(readFileSync(path, "utf8"));
      if (BUDGET_READERS.test(text)) found.set(relative(ROOT, path).split("\\").join("/"), text);
    }
  }
  return found;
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
  const readers = readersIn();

  it("knows every file that reads through the note budget, with its verdict", () => {
    expect(readers.size).toBeGreaterThan(20);
    const unknown = [...readers.keys()].filter((path) => !REGISTER[path]);
    expect(unknown).toEqual([]);
    // An entry for a file that reads no longer is stale.
    expect(Object.keys(REGISTER).filter((path) => !readers.has(path))).toEqual([]);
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
  });
});
