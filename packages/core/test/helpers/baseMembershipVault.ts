import { DatabaseSync } from "node:sqlite";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../../src/db/Schema.ts";
import { VaultIndexer } from "../../src/vault/VaultIndexer.ts";
import { VaultQueryService } from "../../src/vault/VaultQueryService.ts";
import { MemoryVaultAdapter } from "./memoryVault.ts";

/**
 * A vault of databases that share notes in every way the membership of a
 * `.base` can be read (R16): a folder source, a tag source, a filter on a
 * property, no filter at all, a view filter, two databases of one name in
 * two folders, two notes of one name in two folders, one database that does
 * not read. Indexed for real (node:sqlite), so the query is the one the
 * shells run.
 */

class NodeSqliteAdapter implements IDatabaseAdapter {
  private db = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as T[];
    return rows[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const note = (front: string, title: string) => `---\n${front}---\n\n# ${title}\n`;

export const MEMBERSHIP_VAULT: Record<string, string> = {
  "Projekte/Alpha.md": note("tags: [projekt]\nstatus: offen\n", "Alpha"),
  "Projekte/Beta.md": note("status: erledigt\nkunde: \"[[Kontakte/Kim]]\"\n", "Beta"),
  "Archiv/Projekte/Alpha.md": note("tags: [projekt]\nstatus: offen\n", "Alpha (Archiv)"),
  "Inbox/Gamma.md": note("eltern: \"[[Projekte/Alpha]]\"\n", "Gamma"),
  "Kontakte/Kim.md": note("rolle: kunde\n", "Kim"),
  "A/Pakete.md": note("", "Pakete A"),
  "B/Pakete.md": note("", "Pakete B"),
  "DB/Ordner.base": "filters:\n  and:\n    - file.folder == \"Projekte\"\nviews:\n  - type: table\n    name: Alle\n",
  "DB/Tag.base": "filters:\n  and:\n    - file.hasTag(\"projekt\")\nviews:\n  - type: table\n    name: Getaggt\n",
  "DB/Eigenschaft.base": "filters:\n  and:\n    - status == \"offen\"\nviews:\n  - type: table\n    name: Offen\n",
  "DB/Ohne.base": "views:\n  - type: table\n    name: Alles\n",
  "DB/Ansicht.base":
    "filters:\n  and:\n    - file.folder == \"Kontakte\"\nviews:\n  - type: table\n    name: Kunden\n    filters:\n      and:\n        - rolle == \"lieferant\"\n",
  "A/Pakete.base": "filters:\n  and:\n    - file.folder == \"A\"\nviews:\n  - type: table\n",
  "B/Pakete.base": "filters:\n  or:\n    - file.folder == \"B\"\n    - file.folder == \"Inbox\"\nviews:\n  - type: table\n",
  // Obsidian's own folder form: the query does not read it (databaseQueryHelpers), so it filters nothing.
  "DB/Obsidian.base": "filters:\n  and:\n    - file.inFolder(\"Projekte\")\nviews:\n  - type: table\n    name: Obsidian\n",
  "DB/Kaputt.base": "filters: [\n  : nope\n",
};

export const MEMBERSHIP_NOTES = Object.keys(MEMBERSHIP_VAULT).filter((p) => p.endsWith(".md")).sort();
export const MEMBERSHIP_BASES = Object.keys(MEMBERSHIP_VAULT).filter((p) => p.endsWith(".base")).sort();

export async function withMembershipVault<T>(run: (query: VaultQueryService, vault: MemoryVaultAdapter) => Promise<T>): Promise<T> {
  const vault = new MemoryVaultAdapter(1_700_000_000_000);
  const db = new NodeSqliteAdapter();
  await initializeSchema(db);
  try {
    for (const [path, text] of Object.entries(MEMBERSHIP_VAULT)) await vault.writeTextFile(path, text);
    await new VaultIndexer(vault, db).indexVaultFull();
    return await run(new VaultQueryService(db), vault);
  } finally {
    await db.close();
  }
}
