/**
 * What a rename spends on the notes that may name the renamed one in a part
 * not read (`notesThatMayNameUnread`, db/noteUnread.ts), on one index of the
 * fixture vault with large notes added: each note it lists is read and asked
 * for what such a part names, as the rename does (`renameNote.ts`). `main`
 * reads none of them (it has no part not read); before the table of notes
 * with a part not read, a rename read every note large enough to hold one;
 * with it, the notes it names. The fastest of each, after a warm-up.
 *
 *   pnpm --filter @plainva/core exec tsx scripts/perf/rename-unread-cost.ts [notes] [large] [rounds]
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";
import { VaultIndexer } from "../../src/vault/VaultIndexer.js";
import { fillNoteUnread, notesWithUnreadParts } from "../../src/db/noteUnread.js";
import { readAsTextParts } from "../../src/inlineParseBudget.js";
import { notReadForLinks, unreadLinksTo } from "../../src/linkRewrite.js";
import { NodeSqlitePort } from "./coreBenchmark.js";
import { writeFixtureVault } from "./fixtureVault.js";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const count = Number(process.argv[2] ?? 10_000);
const large = Number(process.argv[3] ?? 300);
const rounds = Number(process.argv[4] ?? 5);

/** A large note of ordinary paragraphs, every part read. */
const longNote = (i: number) => `# Long ${i}\n\n${Array.from({ length: 400 }, (_, k) => `Paragraph ${k} of note ${i} links [[Note ${(i * 7 + k) % 500}]] and says a few words more.`).join("\n\n")}\n`;
/** A large note with a part not read on the phone: one quote of a paragraph too heavy for a piece. */
const unreadNote = (i: number) => `# Big ${i}\n\n${Array.from({ length: 7_000 }, (_, k) => `> quoted ${k} [[Note ${(i + k) % 500}]] words`).join("\n")}\n`;

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-rename-unread-cost-"));
  try {
    const vaultPath = path.join(root, "vault");
    await writeFixtureVault(vaultPath, { count, longTableNote: false });
    await fs.mkdir(path.join(vaultPath, "Large"), { recursive: true });
    for (let i = 0; i < large; i++) await fs.writeFile(path.join(vaultPath, "Large", `${i}.md`), i % 100 === 0 ? unreadNote(i) : longNote(i));
    const db = new NodeSqlitePort(new DatabaseSync(path.join(root, "index.sqlite")));
    db.raw.exec("PRAGMA journal_mode=WAL");
    db.raw.exec("PRAGMA synchronous=NORMAL");
    await db.initialize();
    const adapter = new LocalVaultAdapter(vaultPath);
    await new VaultIndexer(adapter, db).indexVaultFull();
    // What the rename does with each note it lists: read it, and count what its parts not read name.
    const readEach = async (paths: string[]) => {
      let named = 0;
      for (const p of paths) {
        const text = await adapter.readTextFile(p);
        const leads = (target: string) => target === "Note 1";
        if (readAsTextParts(text).ranges.length === 0 || unreadLinksTo(text, [{ from: 0, to: text.length }], leads) === 0) continue;
        named += unreadLinksTo(text, notReadForLinks(text), leads);
      }
      return named;
    };
    const filled = await notesWithUnreadParts(db);
    // An index before the table, or one a build without it wrote: no row counts, every large note is read.
    await db.execute(`DELETE FROM note_unread`);
    const everyLarge = await notesWithUnreadParts(db);
    // Filled again from the index's own text, as the next full pass does.
    await fillNoteUnread(db);
    const withTable = await notesWithUnreadParts(db);
    const best: Record<string, number> = {};
    for (let round = 0; round <= rounds; round++) {
      for (const [state, paths] of [["withoutTable", everyLarge.paths], ["withTable", withTable.paths]] as const) {
        const start = performance.now();
        await readEach(paths);
        const ms = performance.now() - start;
        if (round > 0) best[state] = Math.min(best[state] ?? Infinity, ms);
      }
    }
    console.log(JSON.stringify({
      notes: count + large,
      largeNotes: everyLarge.paths.length,
      read: { main: 0, withoutTable: everyLarge.paths.length, withTable: withTable.paths.length },
      known: { indexed: filled.known, emptied: everyLarge.known, filledAgain: withTable.known },
      fastestOfMs: { main: 0, ...Object.fromEntries(Object.entries(best).map(([k, v]) => [k, Number(v.toFixed(1))])) },
    }, null, 2));
    await db.close();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
