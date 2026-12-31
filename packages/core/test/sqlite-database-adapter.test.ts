import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteDatabaseAdapter } from "../src/db/SqliteDatabaseAdapter.js";
import { initializeSchema } from "../src/db/Schema.js";
import { readFullTextDamage, watchFullTextDamage } from "../src/db/fullTextDamage.js";
import { isLocalStoreBusy } from "../src/sync/errorKind.js";
import { destroyLeafPage, removeSeededFiles, seededFile } from "./helpers/fileSqlite.js";

/**
 * The SDK's adapter for Node (`@plainva/core/sqlite`), on Node's own SQLite
 * since 2026-12-31. Until then it ran on the `sqlite3` driver, whose words for
 * a failure the core's recognisers read, and whose way of binding a value the
 * core's statements were written against. So the adapter answers as `sqlite3`
 * did - and these tests say what that was, from its source
 * (`sqlite3` 6.0.1: `EXCEPTION` in `macros.h`, `Statement::BindParameter`,
 * the busy timeout in `database.cc`).
 */

const dirs: string[] = [];
function freshFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "plainva-sqlite-adapter-"));
  dirs.push(dir);
  return join(dir, "index.db");
}

async function opened(path = ":memory:"): Promise<SqliteDatabaseAdapter> {
  const db = new SqliteDatabaseAdapter(path);
  await db.initialize();
  return db;
}

const open: SqliteDatabaseAdapter[] = [];
async function tracked(path?: string): Promise<SqliteDatabaseAdapter> {
  const db = await opened(path);
  open.push(db);
  return db;
}

afterEach(async () => {
  for (const db of open.splice(0)) await db.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  removeSeededFiles();
  vi.restoreAllMocks();
});

async function failure(work: Promise<unknown>): Promise<Error & { code?: unknown; errno?: unknown }> {
  try {
    await work;
  } catch (error) {
    return error as Error & { code?: unknown; errno?: unknown };
  }
  throw new Error("the statement did not fail");
}

describe("a failure of SQLite, in the words of sqlite3", () => {
  it("names the primary result code before SQLite's message, with code and errno", async () => {
    const db = await tracked();
    const error = await failure(db.query(`SELECT * FROM nothing_here`));
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe("SQLITE_ERROR: no such table: nothing_here");
    expect(error.code).toBe("SQLITE_ERROR");
    expect(error.errno).toBe(1);
  });

  it("gives an extended code as its primary one, as sqlite3 did (it never asked for extended codes)", async () => {
    const db = await tracked();
    await db.execute(`CREATE TABLE u (k UNIQUE)`);
    await db.execute(`INSERT INTO u VALUES (1)`);
    const error = await failure(db.execute(`INSERT INTO u VALUES (1)`));
    expect(error.message).toBe("SQLITE_CONSTRAINT: UNIQUE constraint failed: u.k");
    expect(error.code).toBe("SQLITE_CONSTRAINT");
    expect(error.errno).toBe(19);
  });

  it("the embedding and gist stores read a missing table as empty (`/no such table/` in store.ts and gistStore.ts)", async () => {
    const db = await tracked();
    const error = await failure(db.query(`SELECT * FROM ai_embeddings WHERE note_path = ?`, ["a.md"]));
    expect(/no such table/i.test(String(error.message))).toBe(true);
  });

  it("a write meeting another connection's lock waits a second, as sqlite3 did, and is then local-store busy (`isLocalStoreBusy`)", async () => {
    const file = freshFile();
    const holder = await tracked(file);
    const other = await tracked(file);
    await holder.execute(`CREATE TABLE x (v)`);
    let error: Awaited<ReturnType<typeof failure>> | undefined;
    await holder.transaction(async (tx) => {
      await tx.execute(`INSERT INTO x VALUES (1)`);
      error = await failure(other.execute(`INSERT INTO x VALUES (2)`));
    });
    expect(error?.message).toBe("SQLITE_BUSY: database is locked");
    expect(error?.code).toBe("SQLITE_BUSY");
    expect(isLocalStoreBusy(error)).toBe(true);
    expect(await other.queryOne(`PRAGMA busy_timeout`)).toEqual({ timeout: 1000 });
    expect(await holder.query(`SELECT v FROM x`)).toEqual([{ v: 1 }]);
  });

  it("a destroyed page of the full-text index met by a search is noted (`fullTextDamage.ts`)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = await seededFile();
    destroyLeafPage(file, "fts_notes_data");
    const db = await tracked(file);
    await initializeSchema(db);
    const watched = watchFullTextDamage(db);
    const error = await failure(watched.query(`SELECT path FROM fts_notes WHERE fts_notes MATCH ?`, ["body"]));
    expect(error.code).toBe("SQLITE_CORRUPT");
    expect(error.message.startsWith("SQLITE_CORRUPT: ")).toBe(true);
    expect((await readFullTextDamage(db)).state).toBe("noted");
  });

  it("a destroyed page of the notes' own table is not taken for a damaged full-text index (`fullTextDamage.ts`)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = await seededFile();
    destroyLeafPage(file, "files");
    const db = await tracked(file);
    const watched = watchFullTextDamage(db);
    const error = await failure(watched.query(`SELECT f.path, f.sha256, f.title FROM fts_notes fn JOIN files f ON f.path = fn.path WHERE fts_notes MATCH ?`, ["body"]));
    expect(error.message).toMatch(/^SQLITE_CORRUPT: database disk image is malformed/);
    expect((await readFullTextDamage(db)).state).toBe("none");
  });

  it("a failure of a statement without parameters (opening, BEGIN, COMMIT, a pragma) is named too", async () => {
    const file = freshFile();
    writeFileSync(file, "this is not a database file, and long enough to be read as one: ".repeat(4));
    const db = new SqliteDatabaseAdapter(file);
    const error = await failure(db.initialize());
    expect(error.message).toBe("SQLITE_NOTADB: file is not a database");
    expect(error.code).toBe("SQLITE_NOTADB");
    expect(error.errno).toBe(26);
  });

  it("a string literal in double quotes is refused, where sqlite3 took it as text", async () => {
    const db = await tracked();
    const error = await failure(db.queryOne(`SELECT "text" v`));
    expect(error.message).toMatch(/^SQLITE_ERROR: no such column: "?text\b/);
    expect(await db.queryOne(`SELECT 'text' v`)).toEqual({ v: "text" });
  });

  it("a failure that is not SQLite's goes on as it is", async () => {
    const db = new SqliteDatabaseAdapter(":memory:");
    await expect(db.query(`SELECT 1`)).rejects.toThrow("Database not initialized");
  });
});

describe("parameters, bound as sqlite3 bound them", () => {
  it("by position from a list: an integer in 32 bits as INTEGER, any other number as REAL", async () => {
    const db = await tracked();
    const row = await db.queryOne(`SELECT typeof(?) a, typeof(?) b, typeof(?) c, typeof(?) d, ? e`, [5, -2147483648, 2 ** 40, 1.5, 2 ** 40]);
    expect(row).toEqual({ a: "integer", b: "integer", c: "real", d: "real", e: 2 ** 40 });
  });

  it("true and false as 1 and 0, a Date as its milliseconds, undefined and null as NULL, a Buffer as a blob, another object as its text", async () => {
    const db = await tracked();
    const row = await db.queryOne(
      `SELECT ? t, typeof(?) tt, ? f, ? d, typeof(?) td, ? u, ? n, typeof(?) b, ? o`,
      [true, true, false, new Date(1500), new Date(1500), undefined, null, Buffer.from("ab"), { any: "thing" }],
    );
    expect(row).toEqual({ t: 1, tt: "integer", f: 0, d: 1500, td: "real", u: null, n: null, b: "blob", o: "[object Object]" });
  });

  it("a hole in a list as NULL, a typed array as its bytes (a DataView is not one), a RegExp as its text, a bigint as an integer", async () => {
    const db = await tracked();
    // eslint-disable-next-line no-sparse-arrays
    expect(await db.queryOne(`SELECT ? a, typeof(?) b, ? c`, [1, , 3])).toEqual({ a: 1, b: "null", c: 3 });
    const words = new Uint16Array([0x6261, 0x6463]);
    const tail = Buffer.from("xyab").subarray(2);
    const row = await db.queryOne(
      `SELECT ? w, typeof(?) tw, ? f, ? t, ? v, ? r, ? g, typeof(?) tg`,
      [words, words, new Float32Array([1]), tail, new DataView(new ArrayBuffer(2)), /a+/g, 2n ** 40n, 2n ** 40n],
    );
    expect(row).toEqual({
      w: new Uint8Array(words.buffer),
      tw: "blob",
      f: new Uint8Array(new Float32Array([1]).buffer),
      t: new Uint8Array([0x61, 0x62]),
      v: "[object Object]",
      r: "/a+/g",
      g: 2 ** 40,
      tg: "integer",
    });
  });

  it("a single value instead of a list binds as the first parameter", async () => {
    const db = await tracked();
    expect(await db.queryOne(`SELECT ? d`, new Date(1500))).toEqual({ d: 1500 });
  });

  it("by name from an object with the prefix, and by number from an object's numbered keys", async () => {
    const db = await tracked();
    expect(await db.queryOne(`SELECT $a a, :b b, @c c`, { $a: 1, ":b": "two", "@c": null })).toEqual({ a: 1, b: "two", c: null });
    expect(await db.queryOne(`SELECT ?1 x, ?2 y`, { 1: "first", 2: "second" })).toEqual({ x: "first", y: "second" });
  });

  it("too few leave the rest NULL; too many fail with SQLITE_RANGE", async () => {
    const db = await tracked();
    expect(await db.queryOne(`SELECT ? x, ? y`, [1])).toEqual({ x: 1, y: null });
    const error = await failure(db.queryOne(`SELECT ? x`, [1, 2]));
    expect(error.code).toBe("SQLITE_RANGE");
  });

  it("every statement the core writes binds by position: execute, query and queryOne on a real schema", async () => {
    const db = await tracked();
    await initializeSchema(db);
    await db.execute(`INSERT INTO files (id, path, sha256, mtime_local, size_bytes) VALUES (?, ?, ?, ?, ?)`, ["a", "Note.md", "h", 1_767_139_200_000, 5]);
    expect(await db.query(`SELECT path, mtime_local, typeof(mtime_local) kind FROM files WHERE id = ?`, ["a"])).toEqual([{ path: "Note.md", mtime_local: 1_767_139_200_000, kind: "integer" }]);
    expect(await db.queryOne(`SELECT path FROM files WHERE id = ?`, ["missing"])).toBeNull();
  });
});

describe("rows, as sqlite3 gave them", () => {
  it("are plain objects, and an integer beyond 2^53 reads as the nearest number", async () => {
    const db = await tracked();
    const row = await db.queryOne<Record<string, unknown>>(`SELECT 9007199254740993 big, 7 small, 'x' s, x'6162' b`);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(row).toEqual({ big: 9007199254740992, small: 7, s: "x", b: new Uint8Array([0x61, 0x62]) });
  });
});

describe("one connection with real transactions", () => {
  it("a body that throws is rolled back, and its handle runs nothing after the body", async () => {
    const db = await tracked();
    await db.execute(`CREATE TABLE t (v)`);
    let handle: Parameters<Parameters<SqliteDatabaseAdapter["transaction"]>[0]>[0] | undefined;
    await expect(db.transaction(async (tx) => {
      handle = tx;
      await tx.execute(`INSERT INTO t VALUES (?)`, [1]);
      throw new Error("body failed");
    })).rejects.toThrow("body failed");
    expect(await db.query(`SELECT v FROM t`)).toEqual([]);
    await expect(handle!.execute(`INSERT INTO t VALUES (2)`)).rejects.toThrow("This transaction is over");
  });

  it("a handle's queryOne without a row gives null, as the adapter's does", async () => {
    const db = await tracked();
    await db.execute(`CREATE TABLE t (v)`);
    expect(await db.transaction((tx) => tx.queryOne(`SELECT v FROM t`))).toBeNull();
  });

  it("close() closes the file and the adapter runs nothing after it", async () => {
    const file = freshFile();
    const db = await opened(file);
    await db.execute(`CREATE TABLE t (v)`);
    expect(existsSync(`${file}-wal`)).toBe(true);
    await db.close();
    // The last connection to close removes the write-ahead log.
    expect(existsSync(`${file}-wal`)).toBe(false);
    await expect(db.query(`SELECT 1`)).rejects.toThrow("Database not initialized");
  });

  it("a write sent to the adapter waits for the open transaction and runs after it, on its own", async () => {
    const db = await tracked();
    await db.execute(`CREATE TABLE t (v)`);
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const body = db.transaction(async (tx) => {
      await tx.execute(`INSERT INTO t VALUES ('in')`);
      order.push("body wrote");
      await held;
      throw new Error("rolled back");
    });
    const write = db.execute(`INSERT INTO t VALUES ('after')`).then(() => order.push("write ran"));
    await Promise.resolve();
    release();
    await expect(body).rejects.toThrow("rolled back");
    await write;
    expect(order).toEqual(["body wrote", "write ran"]);
    expect(await db.query(`SELECT v FROM t`)).toEqual([{ v: "after" }]);
  });

  it("opens a file database in WAL mode with foreign keys on", async () => {
    const db = await tracked(freshFile());
    expect(await db.queryOne(`PRAGMA journal_mode`)).toEqual({ journal_mode: "wal" });
    expect(await db.queryOne(`PRAGMA foreign_keys`)).toEqual({ foreign_keys: 1 });
  });
});
