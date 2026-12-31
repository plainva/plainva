import { createRequire } from "node:module";
import type { DatabaseSync as Connection, SQLInputValue, StatementSync } from "node:sqlite";
import { IDatabaseAdapter, SqlStatements } from "./IDatabaseAdapter.js";

// Node's own SQLite (`node:sqlite`). The adapter needs Node 22.16 or later, or
// Node 24 or later: Node's SQLite carries FTS5 and the constructor's `timeout`
// only from 22.16 and 24.0 on (not in 22.13 to 22.15, nor in any Node 23). Loaded
// through Node itself, as the core's tests do: a bundler's resolver may not
// know the builtin, and nothing else of the core needs it.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

/**
 * A concrete database adapter for Node, on Node's own SQLite (`node:sqlite`).
 *
 * One connection with real transactions, like the phone's: transactions take
 * turns, a write sent to the adapter itself waits for the transaction that is
 * open (it would otherwise run in it and be rolled back with it), and a body
 * runs its statements through the handle it is given (`IDatabaseAdapter.transaction`).
 *
 * It answers as the `sqlite3` driver it replaced did (until 2026-12-31), so
 * nothing that reads its failures or its rows changes:
 * - a failure of SQLite is an `Error` whose message starts with the primary
 *   result code's name (`SQLITE_CORRUPT: database disk image is malformed`),
 *   with `code` that name and `errno` that code - the words the core's
 *   recognisers read (`fullTextDamage.ts`, `isLocalStoreBusy`, "no such table");
 * - a parameter binds as it did: an integer in the 32-bit range as INTEGER,
 *   any other number as REAL, `true`/`false` as 1/0, a `Date` as its
 *   milliseconds, `undefined` and a hole in a list as NULL, a typed array as
 *   its bytes, a `RegExp` as its text and any other object as `[object Object]`;
 * - a row is a plain object, and an integer beyond 2^53 reads as the nearest
 *   number instead of failing;
 * - a statement waits up to a second for a lock another connection holds
 *   (the constructor's `timeout`).
 *
 * One connection per file and process: `node:sqlite` waits for a lock
 * synchronously, so a second adapter on the same file in the same process
 * stops the event loop while it waits and fails with `SQLITE_BUSY` as long as
 * the first holds a transaction across an `await` (it cannot go on to commit).
 */
export class SqliteDatabaseAdapter implements IDatabaseAdapter {
  private db: Connection | null = null;
  /** The turn that ends last: transactions and writes to the adapter wait for it. */
  private last: Promise<unknown> = Promise.resolve();

  /**
   * @param dbPath Path to the sqlite file. Use ":memory:" for an in-memory database.
   */
  constructor(private readonly dbPath: string) {}

  async initialize(): Promise<void> {
    // A locked database is waited for as long as `sqlite3` waited by default (its `sqlite3_busy_timeout(…, 1000)`).
    this.db = said(() => new DatabaseSync(this.dbPath, { timeout: BUSY_TIMEOUT_MS }));
    // Enable WAL mode for better concurrency performance
    exec(this.db, "PRAGMA journal_mode = WAL");
    // Enable foreign keys
    exec(this.db, "PRAGMA foreign_keys = ON");
  }

  async close(): Promise<void> {
    if (this.db) {
      said(() => this.db?.close());
      this.db = null;
    }
  }

  private getDb(): Connection {
    if (!this.db) {
      throw new Error("Database not initialized");
    }
    return this.db;
  }

  private turn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.last.then(work);
    this.last = mine.catch(() => {});
    return mine;
  }

  execute(query: string, params: any[] | Record<string, any> = []): Promise<void> {
    return this.turn(async () => {
      run(this.getDb(), query, params);
    });
  }

  async query<T = any>(query: string, params: any[] | Record<string, any> = []): Promise<T[]> {
    return all(this.getDb(), query, params) as T[];
  }

  async queryOne<T = any>(query: string, params: any[] | Record<string, any> = []): Promise<T | null> {
    return (get(this.getDb(), query, params) as T | undefined) ?? null;
  }

  transaction<T>(fn: (tx: SqlStatements) => Promise<T>): Promise<T> {
    return this.turn(async () => {
      const db = this.getDb();
      let open = true;
      const live = (): Connection => {
        if (!open) throw new Error("This transaction is over: its handle runs no more statements");
        return db;
      };
      const tx: SqlStatements = {
        execute: async (query, params = []) => { run(live(), query, params); },
        query: async (query, params = []) => all(live(), query, params) as never[],
        queryOne: async (query, params = []) => (get(live(), query, params) ?? null) as never,
      };
      exec(db, "BEGIN");
      try {
        const result = await fn(tx);
        open = false;
        exec(db, "COMMIT");
        return result;
      } catch (e) {
        open = false;
        exec(db, "ROLLBACK");
        throw e;
      }
    });
  }
}

type Params = any[] | Record<string, any>;

/** How long a statement waits for a lock another connection holds, in ms. */
const BUSY_TIMEOUT_MS = 1000;

/** The primary result codes' names, as `sqlite3` gave them (`sqlite_code_string`). */
const CODE_NAMES: Record<number, string> = {
  0: "SQLITE_OK", 1: "SQLITE_ERROR", 2: "SQLITE_INTERNAL", 3: "SQLITE_PERM", 4: "SQLITE_ABORT",
  5: "SQLITE_BUSY", 6: "SQLITE_LOCKED", 7: "SQLITE_NOMEM", 8: "SQLITE_READONLY", 9: "SQLITE_INTERRUPT",
  10: "SQLITE_IOERR", 11: "SQLITE_CORRUPT", 12: "SQLITE_NOTFOUND", 13: "SQLITE_FULL", 14: "SQLITE_CANTOPEN",
  15: "SQLITE_PROTOCOL", 16: "SQLITE_EMPTY", 17: "SQLITE_SCHEMA", 18: "SQLITE_TOOBIG", 19: "SQLITE_CONSTRAINT",
  20: "SQLITE_MISMATCH", 21: "SQLITE_MISUSE", 22: "SQLITE_NOLFS", 23: "SQLITE_AUTH", 24: "SQLITE_FORMAT",
  25: "SQLITE_RANGE", 26: "SQLITE_NOTADB", 100: "SQLITE_ROW", 101: "SQLITE_DONE",
};

/**
 * A failure of `node:sqlite` in the words `sqlite3` used: the primary code's
 * name before SQLite's message, `code` and `errno` from it. `node:sqlite`
 * itself says `ERR_SQLITE_ERROR` and the extended code (`errcode`); the
 * extended code stays on the error, the recognisers read what they read before.
 * Anything that is not a failure of SQLite is passed on as it is.
 */
export function sqliteFailure(error: unknown): unknown {
  const e = error as { code?: unknown; errcode?: unknown; message?: unknown } | null;
  if (!e || e.code !== "ERR_SQLITE_ERROR" || typeof e.errcode !== "number") return error;
  const primary = e.errcode & 0xff;
  const name = CODE_NAMES[primary] ?? "UNKNOWN";
  const failure = new Error(`${name}: ${String(e.message ?? "")}`, { cause: error }) as Error & { errno: number; code: string; errcode: number };
  failure.errno = primary;
  failure.code = name;
  failure.errcode = e.errcode;
  return failure;
}

function said<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw sqliteFailure(error);
  }
}

/** One value as `sqlite3` bound it (`Statement::BindParameter`). */
function bound(value: unknown): SQLInputValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "bigint") return value;
  if (typeof value === "number") return Number.isInteger(value) && (value | 0) === value ? BigInt(value) : value;
  if (typeof value === "boolean") return value ? 1n : 0n;
  if (isBytes(value)) return value instanceof Uint8Array ? value : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof Date) return value.getTime();
  if (value instanceof RegExp) return String(value);
  if (typeof value === "object") return "[object Object]";
  return null;
}

/** A typed array (a `Buffer` among them), which `sqlite3` bound as its bytes; a `DataView` is not one. */
function isBytes(value: unknown): value is ArrayBufferView {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

function prepared(db: Connection, sql: string): StatementSync {
  const statement = said(() => db.prepare(sql));
  statement.setReadBigInts(true);
  return statement;
}

/** Runs `step` with the parameters bound as `sqlite3` bound them: a list by position, an object by its keys. */
function withParams<T>(statement: StatementSync, params: Params, step: (named: Record<string, SQLInputValue> | null, positional: SQLInputValue[]) => T): T {
  if (Array.isArray(params)) return said(() => step(null, Array.from(params, bound)));
  if (params instanceof Date || params instanceof RegExp || isBytes(params) || typeof params !== "object" || params === null) return said(() => step(null, [bound(params)]));
  const named: Record<string, SQLInputValue> = {};
  const positional: SQLInputValue[] = [];
  for (const [key, value] of Object.entries(params)) {
    const index = Number(key);
    if (Number.isInteger(index) && String(index) === key && index >= 1) positional[index - 1] = bound(value);
    else named[key] = bound(value);
  }
  for (let i = 0; i < positional.length; i++) if (positional[i] === undefined) positional[i] = null;
  return said(() => step(Object.keys(named).length > 0 ? named : null, positional));
}

/** A row as `sqlite3` gave it: a plain object, an integer as a number. */
function row(value: unknown): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(value as Record<string, unknown>)) out[key] = typeof column === "bigint" ? Number(column) : column;
  return out;
}

function run(db: Connection, sql: string, params: Params): void {
  const statement = prepared(db, sql);
  withParams(statement, params, (named, positional) => (named ? statement.run(named, ...positional) : statement.run(...positional)));
}

function all(db: Connection, sql: string, params: Params): Record<string, unknown>[] {
  const statement = prepared(db, sql);
  const rows = withParams(statement, params, (named, positional) => (named ? statement.all(named, ...positional) : statement.all(...positional)));
  return rows.map((entry) => row(entry) as Record<string, unknown>);
}

function get(db: Connection, sql: string, params: Params): Record<string, unknown> | undefined {
  const statement = prepared(db, sql);
  return row(withParams(statement, params, (named, positional) => (named ? statement.get(named, ...positional) : statement.get(...positional))));
}

function exec(db: Connection, sql: string): void {
  said(() => db.exec(sql));
}
