import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { KEPT_ERROR_TABLES, mayQuoteParseInput, scrubKeptParseExcerpts, withoutParseExcerpt } from "../src/parseErrorText.js";
import { openWorkspaceRecoveryPackage } from "../src/workspace/recoveryPackage.js";
import { parseWorkspacePairingRequest } from "../src/workspace/pairing.js";
import { parseWorkspaceDocument } from "../src/workspace/documents.js";
import { initializeSchema } from "../src/db/Schema.js";
import { isSignInFailure, syncErrorMessage } from "../src/sync/errorKind.js";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.js";
import { SyncQueue } from "../src/sync/SyncQueue.js";
import { SqlWorkspaceStateStore } from "../src/workspace/state.js";

/**
 * The words of a parse failure without what it quoted (finding 2026-12-19,
 * `geheimnis-im-parse-fehler`). Node speaks V8, the engine of the Android
 * WebView and WebView2; JavaScriptCore's messages (WebKit on the Mac, iOS,
 * Linux) are written down as WebKitGTK 2 (`libjavascriptcoregtk-4.1`) gave
 * them on 2026-12-20, every quoting template of `LiteralParser.cpp`. Old V8
 * (`… in JSON at position N`, Chromium before about 105) is an assumption,
 * not read from a source. Invented data only.
 */
const SECRET = "Geheim-Passwort-4711";
const carriesSecret = (text: string) => text.includes(SECRET.slice(0, 6)) || text.includes("'G'");

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: DatabaseSync) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.query<T>(sql, params))[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

function v8MessageOf(input: string): string {
  try {
    JSON.parse(input);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("parsed");
}

describe("withoutParseExcerpt", () => {
  it("cuts every V8 form that quotes its input, the token character included", () => {
    const inputs = [
      `{"pass":${SECRET}}`,
      `{"kind":"caldav","url":"https://dav.example.test/","user":"u","pass":${SECRET}}`,
      SECRET,
      `{"a":"b","c":"d","e":"f","g":"h","i":"j","pass":${SECRET},"z":1}`,
    ];
    for (const input of inputs) {
      const message = `calendar: ${v8MessageOf(input)}`;
      expect(carriesSecret(message), message).toBe(true);
      expect(mayQuoteParseInput(message)).toBe(true);
      const cut = withoutParseExcerpt(message);
      expect(carriesSecret(cut), cut).toBe(false);
      expect(cut).toMatch(/^calendar: Unexpected token \[REDACTED\] is not valid JSON$/);
    }
    expect(withoutParseExcerpt(`"${SECRET}" is not valid JSON`)).toBe("[REDACTED] is not valid JSON");
  });

  it("cuts JavaScriptCore's quoted word and character", () => {
    for (const message of [
      `JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"`,
      `sign-in: JSON Parse error: Unrecognized token '${SECRET[0]}'`,
    ]) {
      const cut = withoutParseExcerpt(message);
      expect(carriesSecret(cut), cut).toBe(false);
      expect(cut).toMatch(/JSON Parse error: [A-Za-z ]+ \[REDACTED\]$/);
    }
  });

  it("leaves a message that quotes nothing as it is", () => {
    for (const message of [
      "HTTP 503",
      v8MessageOf(`{"pass":"${SECRET}`),
      v8MessageOf("{\"a\":1}x"),
      "Unexpected end of JSON input",
      "JSON Parse error: Unterminated string",
      "the JSON body was empty",
    ]) {
      expect(withoutParseExcerpt(message), message).toBe(message);
      expect(mayQuoteParseInput(message)).toBe(false);
    }
  });

  it("a workspace parse failure keeps no cause: its words would quote the package", () => {
    expect.hasAssertions();
    try {
      openWorkspaceRecoveryPackage(new TextEncoder().encode(`{"key":${SECRET}}`), "code");
    } catch (error) {
      expect((error as Error).message).toBe("recovery package is not JSON");
      expect((error as Error).cause).toBeUndefined();
    }
  });

  it("cuts a V8 excerpt across its line breaks (F1 of the first review)", () => {
    for (const input of [
      "Geheim\nPasswort",
      "Geh\r\neimPass",
      `{"pass":Geheim\nPasswort}`,
      `{"pass":Ge\nheim"Pass}`,
      `{"user":"u","pass":\nGeheimPasswort}`,
      `{\n  "pass": Geheim-Passwort-4711\n}`,
      `{"pass":Geheim\r\nPasswort-4711-und-mehr-Text}`,
    ]) {
      const message = v8MessageOf(input);
      const cut = withoutParseExcerpt(`sync: ${message} (retry 2)`);
      expect(cut, message).toBe("sync: Unexpected token [REDACTED] is not valid JSON (retry 2)");
      expect(mayQuoteParseInput(cut)).toBe(false);
    }
  });

  it("leaves no piece of any random input in a V8 form", () => {
    // Pieces that break a cut by lines or quotes: line breaks, quotes, the
    // templates' own words, a surrogate pair. Every input starts with Q.
    const PIECES = ["Q", "z", "9", "\n", "\r\n", '"', "'", "\\", " is not valid JSON", "Unexpected token '", 'Unexpected identifier "', "\u{1F511}", "é", " ", "{", "}", ":", ","];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let failures = 0;
    for (let n = 0; n < 3000; n++) {
      let secret = "Q";
      for (let i = 0, len = 1 + Math.floor(next() * 30); i < len; i++) secret += PIECES[Math.floor(next() * PIECES.length)];
      const shapes = [secret, `{"pass":${secret}}`, `{"user":"u","pass":${secret},"z":1}`, `{"pass":"${secret}"}`];
      const input = shapes[Math.floor(next() * shapes.length)];
      try {
        JSON.parse(input);
        continue;
      } catch (error) {
        failures++;
        expect(withoutParseExcerpt((error as Error).message), JSON.stringify(input)).not.toContain("Q");
      }
    }
    expect(failures).toBeGreaterThan(2500);
  });

  it("cuts every quoting JavaScriptCore template, and only the quoted piece (F2)", () => {
    const long = "Q".repeat(200);
    const cases: Array<[string, string]> = [
      ['JSON Parse error: Unexpected identifier "Geheim"', "JSON Parse error: Unexpected identifier [REDACTED]"],
      [`JSON Parse error: Unexpected identifier "${long}..."`, "JSON Parse error: Unexpected identifier [REDACTED]"],
      ["JSON Parse error: Unrecognized token '#'", "JSON Parse error: Unrecognized token [REDACTED]"],
      ["JSON Parse error: Unrecognized token '''", "JSON Parse error: Unrecognized token [REDACTED]"],
      ["JSON Parse error: Unrecognized token '\ud83d'", "JSON Parse error: Unrecognized token [REDACTED]"],
      ["JSON Parse error: Invalid escape character q", "JSON Parse error: Invalid escape character [REDACTED]"],
      ["JSON Parse error: Invalid escape character \ud83d", "JSON Parse error: Invalid escape character [REDACTED]"],
      ['JSON Parse error: "\\u12GG" is not a valid unicode escape', "JSON Parse error: [REDACTED] is not a valid unicode escape"],
      ['JSON Parse error: "\\u"Q"x" is not a valid unicode escape', "JSON Parse error: [REDACTED] is not a valid unicode escape"],
      // Old V8, an assumption: the one raw character.
      ["Unexpected token Q in JSON at position 8", "Unexpected token [REDACTED] in JSON at position 8"],
      ["Unexpected token \u{1F511} in JSON at position 8", "Unexpected token [REDACTED] in JSON at position 8"],
    ];
    for (const [message, cut] of cases) expect(withoutParseExcerpt(`mail: ${message} (retry 2)`), message).toBe(`mail: ${cut} (retry 2)`);
    // The excerpt may itself hold the template's words: the cut starts at the first.
    const inner = v8MessageOf("QUnexpected token 'z");
    expect(inner).toMatch(/^Unexpected token 'Q'/);
    expect(withoutParseExcerpt(inner)).toBe("Unexpected token [REDACTED] is not valid JSON");
  });

  it("leaves the fixed texts of both engines whole (F2)", () => {
    for (const message of [
      "JSON Parse error: Expected '}'",
      "JSON Parse error: Expected ']'",
      "JSON Parse error: Expected ':' before value in object property definition",
      "JSON Parse error: Single quotes (') are not allowed in JSON",
      "JSON Parse error: Exponent symbols should be followed by an optional '+' or '-' and then by at least one number",
      "JSON Parse error: Unexpected token '}'",
      "JSON Parse error: Unexpected EOF",
      "JSON Parse error: \\u must be followed by 4 hex digits",
      '"undefined" is not valid JSON',
      '"[object Object]" is not valid JSON',
      v8MessageOf("undefined"),
      v8MessageOf(`{"a":1,}`),
    ]) {
      expect(withoutParseExcerpt(message), message).toBe(message);
    }
  });

  it("a word only a parse failure quoted never decides a sign-in (F6)", () => {
    const failure = new SyntaxError(v8MessageOf("Unauthorized"));
    expect(syncErrorMessage(failure)).toBe("Unexpected token [REDACTED] is not valid JSON");
    // The live verdict and the verdict on the kept text agree.
    expect(isSignInFailure(failure)).toBe(false);
    expect(isSignInFailure(syncErrorMessage(failure))).toBe(false);
    expect(isSignInFailure(new Error("401 Unauthorized"))).toBe(true);
  });

  it("the pairing token and a control document keep no cause (F3)", () => {
    expect.assertions(4);
    const token = "PVPAIR1." + Buffer.from(`{"pass":${SECRET}}`).toString("base64url");
    for (const run of [() => parseWorkspacePairingRequest(token), () => parseWorkspaceDocument(new TextEncoder().encode(`{"pass":${SECRET}}`))]) {
      try {
        run();
      } catch (error) {
        expect(String((error as Error).message)).not.toContain("Geheim");
        expect((error as Error).cause).toBeUndefined();
      }
    }
  });

  it("scrubs every kept error text of the index at open, and nothing else (F5)", async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    const quoted = `HTTP 200: ${v8MessageOf(`{"user":"u","pass":${SECRET}}`)}`;
    const jsc = 'JSON Parse error: Unexpected identifier "Geheim"';
    await db.execute(`INSERT INTO pim_state (account_id, scope, last_error) VALUES ('a', 'account', ?), ('a', 'cal:1', ?), ('b', 'account', ?)`, [quoted, jsc, "HTTP 503"]);
    for (const table of ["offline_queue", "workspace_queue", "workspace_comment_outbox", "workspace_publication"]) {
      const columns = await db.query<{ name: string; notnull: number; dflt_value: unknown; pk: number }>(`PRAGMA table_info(${table})`);
      const filled = columns.filter((c) => c.name !== "last_error" && c.notnull && c.dflt_value === null);
      await db.execute(
        `INSERT INTO ${table} (${[...filled.map((c) => c.name), "last_error"].join(",")}) VALUES (${[...filled.map(() => "?"), "?"].join(",")})`,
        [...filled.map((c, i) => `${c.name}-${i}`), quoted]
      );
    }
    const tables = ["pim_state", "offline_queue", "workspace_queue", "workspace_comment_outbox", "workspace_publication"];
    expect([...KEPT_ERROR_TABLES].sort()).toEqual([...tables].sort());
    expect(await scrubKeptParseExcerpts(db)).toBe(tables.length + 1);
    for (const table of tables) {
      const rows = await db.query<{ last_error: string }>(`SELECT last_error FROM ${table}`);
      expect(rows.length, table).toBeGreaterThan(0);
      for (const { last_error } of rows) {
        expect(last_error, table).not.toContain("Geheim");
        expect(last_error, table).not.toContain("'G'");
      }
    }
    expect((await db.query<{ last_error: string }>(`SELECT last_error FROM pim_state WHERE account_id = 'b'`))[0].last_error).toBe("HTTP 503");
    expect(await scrubKeptParseExcerpts(db)).toBe(0);
    // The open itself scrubs: both shells open their index through initializeSchema.
    await db.execute(`UPDATE pim_state SET last_error = ? WHERE account_id = 'b'`, [jsc]);
    await initializeSchema(db);
    expect((await db.query<{ last_error: string }>(`SELECT last_error FROM pim_state WHERE account_id = 'b'`))[0].last_error).toBe("JSON Parse error: Unexpected identifier [REDACTED]");
  });

  it("the queues keep a failure without what a parse failure quoted (F5)", async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    const quoted = v8MessageOf(`{"user":"u","pass":${SECRET}}`);
    const rowOf = async (table: string) => {
      const columns = await db.query<{ name: string; notnull: number; dflt_value: unknown; pk: number }>(`PRAGMA table_info(${table})`);
      const filled = columns.filter((c) => (c.notnull || c.pk) && c.dflt_value === null && !(c.pk && c.name === "id"));
      await db.execute(`INSERT INTO ${table} (${filled.map((c) => c.name).join(",")}) VALUES (${filled.map(() => "?").join(",")})`, filled.map((c, i) => `${c.name}-${i}`));
      return (await db.query<{ id: number }>(`SELECT rowid AS id FROM ${table} ORDER BY rowid DESC LIMIT 1`))[0].id;
    };
    const lastErrors = async (table: string) => (await db.query<{ last_error: string | null }>(`SELECT last_error FROM ${table}`)).map((r) => r.last_error ?? "");

    const queue = new SyncQueue(db);
    for (const write of [
      (id: number) => queue.incrementRetry(id, 0, quoted),
      (id: number) => queue.markRequiresManualIntervention(id, quoted),
      (id: number) => queue.deferToReconcile(id, quoted),
    ]) {
      await write(await rowOf("offline_queue"));
    }
    const store = new SqlWorkspaceStateStore(db);
    await store.markQueueFailed(await rowOf("workspace_queue"), quoted);
    const outbox = (await db.query<{ outbox_id: string }>(`SELECT outbox_id FROM workspace_comment_outbox WHERE rowid = ?`, [await rowOf("workspace_comment_outbox")]))[0].outbox_id;
    await store.updateCommentOutbox(outbox, { attempts: 1, lastError: quoted });
    await store.savePublication({ publicationId: "p1", sliceId: "s1", config: {}, manifest: {}, lastError: quoted, lastRefreshedAt: null, createdAt: "2026-12-20T00:00:00Z" } as never);

    for (const table of ["offline_queue", "workspace_queue", "workspace_comment_outbox", "workspace_publication"]) {
      const kept = await lastErrors(table);
      expect(kept.length, table).toBeGreaterThan(0);
      for (const text of kept) expect(text, table).toBe("Unexpected token [REDACTED] is not valid JSON");
    }
  });
});
