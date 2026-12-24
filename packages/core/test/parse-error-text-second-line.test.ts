import { describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { KEPT_ERROR_COLUMNS, WORKSPACE_META_VERBATIM, keptErrorText, keptStrings, scrubKeptParseExcerpts, withoutParseExcerpt } from "../src/parseErrorText.js";
import { initializeSchema } from "../src/db/Schema.js";
import type { BatchStatement, IDatabaseAdapter } from "../src/db/IDatabaseAdapter.js";
import { MemoryWorkspaceStateStore, SqlWorkspaceStateStore, type WorkspaceQuarantineRecord, type WorkspaceRuntimeMeta } from "../src/workspace/state.js";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.js";
import { resumeWorkspaceRekey } from "../src/workspace/rotation.js";

/**
 * The second line of `geheimnis-im-parse-fehler` (review of the follow-up,
 * N1–N8): a text shortened before it was cut, the JavaScriptCore identifier
 * without its close, the workspace's own state, the cleanup in one trip per
 * table, and the CalDAV 401 read on the cut text. Invented data only.
 */
const SECRET = "Geheim-Passwort-4711";
const carriesSecret = (text: string) => text.includes("Geheim") || text.includes("Passwort") || text.includes("'G'");

/** What V8 says about `JSON.parse(text)`, for a text the test makes up. */
function v8Message(text: string): string {
  try { JSON.parse(text); } catch (error) { return (error as Error).message; }
  throw new Error("parsed");
}

class NodeSqliteAdapter implements IDatabaseAdapter {
  batches = 0;
  updates = 0;
  afterSelect: (() => void) | null = null;
  constructor(private db: DatabaseSync, private batching: boolean) {
    if (!batching) Object.defineProperty(this, "runBatch", { value: undefined });
  }
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    if (/^UPDATE/.test(sql)) this.updates++;
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as T[];
    if (/^SELECT rowid AS id/.test(sql) && rows.length && this.afterSelect) { const hook = this.afterSelect; this.afterSelect = null; hook(); }
    return rows;
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.query<T>(sql, params))[0] ?? null;
  }
  async runBatch(statements: BatchStatement[]): Promise<void> {
    this.batches++;
    this.db.exec("BEGIN");
    try {
      for (const s of statements) this.db.prepare(s.sql).run(...((s.params ?? []) as never[]));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> { return fn(this); }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {}
}

async function openIndex(batching = true): Promise<{ raw: DatabaseSync; db: NodeSqliteAdapter }> {
  const raw = new DatabaseSync(":memory:");
  const db = new NodeSqliteAdapter(raw, batching);
  await initializeSchema(db);
  db.updates = 0;
  db.batches = 0;
  return { raw, db };
}

describe("a text shortened before it was cut (N1)", () => {
  it("a head without its tail goes with all a run could hold after it", () => {
    const full = v8Message(`Geheim\nPasswort`);
    expect(carriesSecret(full)).toBe(true);
    const first = full.split("\n", 1)[0]!;
    expect(first).toBe(`Unexpected token 'G', "Geheim`);
    expect(carriesSecret(withoutParseExcerpt(first))).toBe(false);
    for (let n = "Unexpected token".length; n <= full.length; n++) {
      const text = full.slice(0, n);
      // Ending right after `'G'`, it reads as a script error naming a token
      // (`Unexpected token '<'`, which must stay readable): that one
      // character stays, nothing after it.
      if (text === "Unexpected token 'G'") { expect(withoutParseExcerpt(text)).toBe(text); continue; }
      expect(carriesSecret(withoutParseExcerpt(text)), text).toBe(false);
    }
  });

  it("JavaScriptCore's fixed token text stays; V8's head with its excerpt goes", () => {
    for (const c of ["}", "]", ",", ":", "{", "["]) expect(withoutParseExcerpt(`JSON Parse error: Unexpected token '${c}'`)).toBe(`JSON Parse error: Unexpected token '${c}'`);
    expect(carriesSecret(withoutParseExcerpt(`Unexpected token '}', "Geheim`))).toBe(false);
    expect(withoutParseExcerpt(`Unexpected token 'G`)).toBe("Unexpected token [REDACTED]");
    expect(withoutParseExcerpt(`Unexpected token 'G',`)).toBe("Unexpected token [REDACTED]");
    expect(withoutParseExcerpt(`Unexpected token 'G', ..`)).toBe("Unexpected token [REDACTED]");
  });

  it("cut first, then shortened: nothing of the secret at any length", () => {
    const full = `push failed: ${v8Message(SECRET)} (retry 2)`;
    for (let n = 0; n <= full.length; n++) expect(carriesSecret(keptErrorText(full).slice(0, n))).toBe(false);
  });

  it("the head alone keeps the words before it and stops after a run's reach", () => {
    const head = `outbox: Unexpected token 'G', "${SECRET}`;
    expect(withoutParseExcerpt(head)).toBe("outbox: Unexpected token [REDACTED]");
    const later = `${head}${" ".repeat(60)}next line`;
    expect(withoutParseExcerpt(later).endsWith("next line")).toBe(true);
  });
});

describe("the JavaScriptCore identifier without its close (N4)", () => {
  it("cuts up to the next quote, or to the end, however long the name", () => {
    // The secret past the 200 units an identifier can be named with.
    const long = `${"x".repeat(210)}${SECRET}${"x".repeat(100)}`;
    expect(carriesSecret(withoutParseExcerpt(`JSON Parse error: Unexpected identifier "${long}`))).toBe(false);
    expect(carriesSecret(withoutParseExcerpt(`JSON Parse error: Unexpected identifier "${long}" (retry)`))).toBe(false);
    expect(withoutParseExcerpt(`JSON Parse error: Unexpected identifier "${long}" (retry)`).endsWith(" (retry)")).toBe(true);
  });
});

describe("overlapping cuts (N8, M14)", () => {
  it("two templates over the same piece are cut once, the words around them stay", () => {
    // A quoted excerpt that itself ends in the tail: two tails, one head in reach of both.
    const text = `a: Unexpected token 'G', "${SECRET}" is not valid JSON" is not valid JSON :b`;
    const kept = withoutParseExcerpt(text);
    expect(carriesSecret(kept)).toBe(false);
    expect(kept.startsWith("a: Unexpected token [REDACTED]")).toBe(true);
    expect(kept.endsWith(" :b")).toBe(true);
    expect(kept.match(/\[REDACTED\]/g)?.length).toBe(1);
  });
});

describe("a stored value with every string in it cut", () => {
  it("cuts at any depth, keeps the rest and its identity when nothing changed", () => {
    const clean = { phase: "active", lastError: null, list: ["ok", 3] };
    expect(keptStrings(clean)).toBe(clean);
    const dirty = { phase: "error", nested: { lastSyncFailure: { message: v8Message(SECRET), at: 1 } }, list: ["ok", v8Message(SECRET)] };
    const kept = keptStrings(dirty);
    expect(carriesSecret(JSON.stringify(kept))).toBe(false);
    expect(kept.phase).toBe("error");
    expect(kept.nested.lastSyncFailure.at).toBe(1);
    expect(kept.list[0]).toBe("ok");
    expect(Array.isArray(kept.list)).toBe(true);
  });
});

const meta = (lastError: string | null): WorkspaceRuntimeMeta => ({ lastError, lastSyncFailure: lastError ? { kind: "transient", message: lastError, at: 1 } : null } as unknown as WorkspaceRuntimeMeta);
const quarantine = (reason: string): WorkspaceQuarantineRecord => ({
  quarantineId: "q1", artifactKind: "object", remoteKey: "k", artifactBase64: "", artifactSha256: "", errorCode: "E", reasonCode: "unknown",
  reason, details: { message: reason }, firstSeenAt: "2026-12-20T00:00:00Z", lastTriedAt: "2026-12-20T00:00:00Z", status: "pending", resolvedAt: null,
} as unknown as WorkspaceQuarantineRecord);

describe("the workspace's own state (N3)", () => {
  it("the SQL store keeps meta and quarantine cut", async () => {
    const { raw, db } = await openIndex();
    const store = new SqlWorkspaceStateStore(db);
    await store.saveMeta(meta(v8Message(SECRET)));
    await store.saveQuarantine(quarantine(v8Message(SECRET)));
    const stored = JSON.stringify([raw.prepare("SELECT * FROM workspace_meta").all(), raw.prepare("SELECT * FROM workspace_quarantine").all()]);
    expect(carriesSecret(stored)).toBe(false);
    expect(stored).toContain("Unexpected token");
  });

  it("the store in memory too", async () => {
    const store = new MemoryWorkspaceStateStore();
    await store.saveMeta(meta(v8Message(SECRET)));
    await store.saveQuarantine(quarantine(v8Message(SECRET)));
    expect(carriesSecret(JSON.stringify([await store.loadMeta(), await store.listQuarantine()]))).toBe(false);
  });
});

describe("the cleanup on open (N3, N6, N8)", () => {
  async function seed(raw: DatabaseSync): Promise<void> {
    const message = v8Message(SECRET);
    raw.prepare("INSERT INTO workspace_meta (id,state_json) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET state_json=excluded.state_json").run(JSON.stringify({ ...meta(message), rekeyJob: { lastError: `JSON Parse error: Unexpected identifier "${SECRET}"` } }));
    raw.prepare("INSERT INTO workspace_quarantine (quarantine_id,artifact_kind,remote_key,artifact_base64,artifact_sha256,error_code,reason_code,reason,details_json,first_seen_at,last_tried_at,status,resolved_at) VALUES ('q1','object','k','','','E','unknown',?,?,'2026-12-20','2026-12-20','pending',NULL)")
      .run(message, JSON.stringify({ message }));
    raw.prepare("INSERT INTO workspace_quarantine (quarantine_id,artifact_kind,remote_key,artifact_base64,artifact_sha256,error_code,reason_code,reason,details_json,first_seen_at,last_tried_at,status,resolved_at) VALUES ('q2','object','k2','','','E','unknown',?,NULL,'2026-12-20','2026-12-20','pending',NULL)")
      .run(`second: ${message}`);
    // Only JavaScriptCore's words, in a JSON column: found by their escaped spelling (`\"`).
    raw.prepare("INSERT INTO workspace_quarantine (quarantine_id,artifact_kind,remote_key,artifact_base64,artifact_sha256,error_code,reason_code,reason,details_json,first_seen_at,last_tried_at,status,resolved_at) VALUES ('q3','object','k3','','','E','unknown','fixed',?,'2026-12-20','2026-12-20','pending',NULL)")
      .run(JSON.stringify({ message: `JSON Parse error: Unexpected identifier "${SECRET}"` }));
  }

  it("cuts the JSON state and the quarantine, one trip per table", async () => {
    const { raw, db } = await openIndex();
    await seed(raw);
    const cut = await scrubKeptParseExcerpts(db);
    expect(cut).toBe(5);
    expect(db.updates).toBe(0);
    expect(db.batches).toBe(3);
    const stored = JSON.stringify([raw.prepare("SELECT * FROM workspace_meta").all(), raw.prepare("SELECT * FROM workspace_quarantine").all()]);
    expect(carriesSecret(stored)).toBe(false);
    expect(JSON.parse((raw.prepare("SELECT state_json FROM workspace_meta").get() as { state_json: string }).state_json).lastSyncFailure.at).toBe(1);
    expect(await scrubKeptParseExcerpts(db)).toBe(0);
  });

  it("without a batch, one statement at a time does the same", async () => {
    const { raw, db } = await openIndex(false);
    await seed(raw);
    expect(await scrubKeptParseExcerpts(db)).toBe(5);
    expect(db.updates).toBe(5);
    expect(carriesSecret(JSON.stringify(raw.prepare("SELECT * FROM workspace_quarantine").all()))).toBe(false);
  });

  it("a second open cuts nothing, also for the escape form (K1)", async () => {
    const { raw, db } = await openIndex();
    await seed(raw);
    const escape = "JSON Parse error: Invalid escape character G";
    raw.prepare("INSERT INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision) VALUES ('a1','account',NULL,1,?,'fatal',NULL)").run(escape);
    raw.prepare("UPDATE workspace_quarantine SET details_json = ? WHERE quarantine_id = 'q3'").run(JSON.stringify({ message: escape }));
    expect(await scrubKeptParseExcerpts(db)).toBe(6);
    const after = JSON.stringify([raw.prepare("SELECT * FROM pim_state").all(), raw.prepare("SELECT * FROM workspace_quarantine").all()]);
    for (let open = 2; open <= 4; open++) expect(await scrubKeptParseExcerpts(db), `open ${open}`).toBe(0);
    expect(JSON.stringify([raw.prepare("SELECT * FROM pim_state").all(), raw.prepare("SELECT * FROM workspace_quarantine").all()])).toBe(after);
  });

  // F-D1: a JSON column that does not parse any more still quotes; it is cut
  // as text (it reads no worse than it already does), once.
  it("a JSON column that does not parse is cut as text", async () => {
    const { raw, db } = await openIndex();
    raw.prepare("INSERT INTO workspace_quarantine (quarantine_id,artifact_kind,remote_key,artifact_base64,artifact_sha256,error_code,reason_code,reason,details_json,first_seen_at,last_tried_at,status,resolved_at) VALUES ('q9','object','k9','','','E','unknown','fixed',?,'2026-12-20','2026-12-20','pending',NULL)")
      .run(`{"message":"${v8Message(SECRET)}`);
    expect(await scrubKeptParseExcerpts(db)).toBe(1);
    const details = (raw.prepare("SELECT details_json FROM workspace_quarantine WHERE quarantine_id = 'q9'").get() as { details_json: string }).details_json;
    expect(carriesSecret(details), details).toBe(false);
    expect(await scrubKeptParseExcerpts(db)).toBe(0);
  });

  it("a batch that fails at one row: every other row is cut, that one waits for the next open", async () => {
    const { raw, db } = await openIndex();
    await seed(raw);
    const execute = db.execute.bind(db);
    // q2's reason cannot be written, in a batch or alone.
    const refuses = (sql: string, params: unknown[]) => /^UPDATE workspace_quarantine SET reason/.test(sql) && String(params[2]).startsWith("second:");
    db.runBatch = async (statements) => {
      db.batches++;
      if (statements.some((s) => refuses(s.sql, s.params ?? []))) throw new Error("row refused");
      for (const s of statements) await execute(s.sql, s.params);
    };
    db.execute = async (sql, params = []) => {
      if (refuses(sql, params)) throw new Error("row refused");
      return execute(sql, params);
    };
    expect(await scrubKeptParseExcerpts(db)).toBe(4);
    const reasons = raw.prepare("SELECT quarantine_id AS id, reason FROM workspace_quarantine ORDER BY quarantine_id").all() as Array<{ id: string; reason: string }>;
    expect(carriesSecret(reasons.find((r) => r.id === "q1")!.reason)).toBe(false);
    expect(carriesSecret(reasons.find((r) => r.id === "q2")!.reason)).toBe(true);
    expect(carriesSecret(JSON.stringify(raw.prepare("SELECT state_json, details_json FROM workspace_meta, workspace_quarantine").all()))).toBe(false);
  });

  it("a row its writer changed meanwhile is left to the writer (M16)", async () => {
    for (const batching of [true, false]) {
      const { raw, db } = await openIndex(batching);
      raw.prepare("INSERT INTO offline_queue (file_path, operation, queued_at, retry_count, last_error) VALUES ('a.md','upload',1,0,?)").run(v8Message(SECRET));
      db.afterSelect = () => raw.prepare("UPDATE offline_queue SET last_error = 'newer text' WHERE file_path = 'a.md'").run();
      expect(await scrubKeptParseExcerpts(db, ["offline_queue"])).toBe(1);
      expect((raw.prepare("SELECT last_error FROM offline_queue").get() as { last_error: string }).last_error).toBe("newer text");
    }
  });

  it("knows every column the index keeps a failure's text in", () => {
    expect(KEPT_ERROR_COLUMNS.map((c) => `${c.table}.${c.column}`).sort()).toEqual([
      "offline_queue.last_error", "pim_state.last_error", "workspace_comment_outbox.last_error", "workspace_meta.state_json",
      "workspace_publication.last_error", "workspace_quarantine.details_json", "workspace_quarantine.reason", "workspace_queue.last_error",
    ]);
  });
});

describe("CalDAV reads a 401 on the cut text (N7)", () => {
  it("a 401 inside a parse excerpt is no refused sign-in: discovery goes on", async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new Error(v8Message("x 401 y"));
      return new Response("nope", { status: 404 });
    });
    const target = new CalDavPimTarget({ url: "https://dav.example.test/cal/", user: "u", pass: "p" }, fetchFn as never);
    await target.listCalendars().catch(() => undefined);
    expect(calls).toBeGreaterThan(1);
  });
});

describe("the rekey job keeps its failure cut (N3)", () => {
  it("rotation.ts: cut first, then shortened to 1000", async () => {
    let saved: WorkspaceRuntimeMeta | null = null;
    const message = `${"x".repeat(960)} ${v8Message(SECRET)}`;
    const state = {
      loadMeta: async () => ({ rekeyJob: { phase: "rewriting", items: [{ objectId: "o1", complete: false, baselineRevisionId: "r1" }], completed: 0, total: 1 } }),
      getObjectById: async () => { throw new Error(message); },
      saveMeta: async (meta: WorkspaceRuntimeMeta) => { saved = meta; },
    };
    const job = await resumeWorkspaceRekey(state as never);
    expect(job?.lastError).toBeTruthy();
    expect(carriesSecret(job?.lastError ?? "")).toBe(false);
    expect(carriesSecret(JSON.stringify(saved))).toBe(false);
  });
});

describe("the cut is idempotent (review K1)", () => {
  // Every reader and every save cuts again; a cut that changed a cut text
  // grew it on each pass (JavaScriptCore's escape form kept its marker and
  // lost the placeholder's "[" each time).
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rnd() * items.length)]!;
  // With the markers themselves: one inside another left a piece one pass did not take.
  const PARTS = ["Q", "z", "9", "\n", '"', "'", "\\", "]", "[", "}", "{", ":", ",", " ", "🔑", "é", "...", "[REDACTED]",
    "Unexpected token '", " is not valid JSON", "Invalid escape character ", 'Unexpected identifier "', "Unrecognized token '", '" is not a valid unicode escape', " in JSON at position", 'Parse error: "\\u', '"...', '..."'];
  const piece = (max: number) => { let s = ""; const n = Math.floor(rnd() * max); for (let i = 0; i < n; i++) s += pick(PARTS); return s; };
  function v8(input: string): string | null {
    try { JSON.parse(input); return null; } catch (error) { return (error as Error).message; }
  }
  const JSC = [
    (s: string) => `JSON Parse error: Unexpected identifier "${s}"`,
    (s: string) => `JSON Parse error: Unrecognized token '${s}'`,
    (s: string) => `JSON Parse error: Invalid escape character ${s}`,
    (s: string) => `JSON Parse error: "\\u${s}" is not a valid unicode escape`,
    () => "JSON Parse error: Unexpected token '}'",
    (s: string) => `Unexpected token ${s} in JSON at position 3`,
  ];

  it("cutting a cut text changes nothing, whole, shortened and embedded", () => {
    const texts: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const message = rnd() < 0.4 ? v8(pick([`{"pass":${piece(30)}}`, `"${piece(30)}`, piece(40), `{"a":"${piece(20)}",}`])) : rnd() < 0.5 ? pick(JSC)(piece(12)) : piece(25);
      if (!message) continue;
      texts.push(message, `${piece(8)}${message}${piece(8)}`, `${message}\n${message}`, `${message} / ${pick(JSC)(piece(6))}`);
      for (const cut of [5, 19, 20, 21, 40, 80]) texts.push(message.slice(0, cut));
    }
    const notIdempotent = texts.filter((text) => withoutParseExcerpt(withoutParseExcerpt(text)) !== withoutParseExcerpt(text));
    expect(notIdempotent.slice(0, 3)).toEqual([]);
    expect(texts.length).toBeGreaterThan(20000);
  });

  it("markers inside markers: one value however often cut", () => {
    for (const text of [
      "JSON Parse error: Invalid escape character Unexpected token '[:Unrecognized t",
      'JSON Parse error: Invalid escape character [REDACTED]..." is not a valid unicode escape[Unrecognized token \'',
    ]) {
      const once = withoutParseExcerpt(text);
      expect(withoutParseExcerpt(once)).toBe(once);
    }
  });

  it("a text built to keep cutting stands after one cut", () => {
    // Each pass brings a few more heads in reach of a tail; past the passes
    // the text loses everything from its first marker.
    for (const count of [10, 40, 2000]) {
      const text = `before ${"Unexpected token '".repeat(count)}${" is not valid JSON".repeat(count)}`;
      const once = withoutParseExcerpt(text);
      expect(withoutParseExcerpt(once), String(count)).toBe(once);
      expect(once.startsWith("before ")).toBe(true);
    }
  });

  it("the escape form: the second cut keeps the placeholder", () => {
    const once = withoutParseExcerpt("JSON Parse error: Invalid escape character G");
    expect(once).toBe("JSON Parse error: Invalid escape character [REDACTED]");
    expect(withoutParseExcerpt(once)).toBe(once);
  });

  it("keptStrings of a kept value is that same value", () => {
    const value = { lastError: "JSON Parse error: Invalid escape character G", nested: [{ message: v8(`{"pass":Geheim}`) }], n: 1 };
    const once = keptStrings(value);
    expect(once).not.toBe(value);
    expect(keptStrings(once)).toBe(once);
  });
});

describe("V8's head counts only in its own form", () => {
  it("a script error names a token and stays whole", () => {
    for (const text of [
      "SyntaxError: Unexpected token '<'",
      "SyntaxError: Unexpected token 'export'\n    at loadChunk (http://tauri.localhost/assets/x.js:1:2)",
      "Failed to fetch dynamically imported module: Unexpected token '<' at http://tauri.localhost/assets/Settings-abc123.js",
      "JSON Parse error: Unexpected token '}'",
      "Unexpected token ']' after rule",
    ]) expect(withoutParseExcerpt(text)).toBe(text);
  });

  it("the head with its excerpt goes, also shortened before its tail (F-A1)", () => {
    for (const text of [
      `Unexpected token ']', ..."VHQQFM`,
      `Unexpected token 'G', "Geheim-Pass`,
      `pull: Unexpected token '🔑', "🔑Geheim`,
      `Unexpected token '"', ""Geheim`,
    ]) {
      const cut = withoutParseExcerpt(text);
      expect(cut, text).not.toMatch(/VHQQFM|Geheim/);
      expect(cut).toContain("Unexpected token [REDACTED]");
    }
  });
});

describe("the cut's work grows with the text, not with its square", () => {
  // The texts of a fixed seed, cut as at eb3713db2: the searches in reach of
  // their markers changed no result. Moved on with nachzug-3: 731 of the 3 000
  // texts now cut differently, 722 shorter (a tail inside an excerpt is no end,
  // a head in another's run reaches its own); a canary fuzz over 2.7 million
  // prefixes of real V8 messages found no text the new cut leaks and the old not.
  it("cuts as before", async () => {
    const { createHash } = await import("node:crypto");
    let seed = 20261221;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const PARTS = ["Unexpected token 'G', \"", "Unexpected token ']', ...\"", "Unexpected token 'G'", "Unexpected token '", " is not valid JSON", "G", '"', ', "', "', ...\"", "x".repeat(25), "\n", "[REDACTED]", '"Infinity', '"NaN', '"undefined', "Unexpected token ", " in JSON at position", "]", "🔑"];
    const hash = createHash("sha256");
    let changed = 0;
    for (let k = 0; k < 3000; k++) {
      let text = "";
      const parts = 2 + rnd() * 14;
      for (let i = 0; i < parts; i++) text += PARTS[Math.floor(rnd() * PARTS.length)];
      const cut = withoutParseExcerpt(text);
      if (cut !== text) changed++;
      hash.update(`${cut}\u0000`);
    }
    expect(changed).toBe(2102);
    expect(hash.digest("hex")).toBe("ac774a37f1a6d6770efa886f3d40ada07ea84afa5cb302abff453cfa924c62ad");
  });

  // Counted, not timed: every unit a string search walks and every item an
  // array test visits, while cutting a long text. A search to the end of the
  // text per marker (each tail of a cut text looked for a head up to the end)
  // walks the text once per message.
  it("walks a long text a bounded number of times", () => {
    const message = (() => { try { JSON.parse("Geheim"); } catch (error) { return (error as Error).message; } return ""; })();
    // [text, bound in walks of the text]. The last is built to keep cutting:
    // it takes every pass (a fixed number), each linear.
    const texts: Array<[string, number]> = [
      [`${message} `.repeat(2000), 40],
      [withoutParseExcerpt(`${message} `.repeat(2000)), 40],
      [" is not valid JSON".repeat(3000), 40],
      [`${"Unexpected token '".repeat(2000)}${" is not valid JSON".repeat(2000)}`, 250],
    ];
    const proto = String.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const arrays = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    const regex = RegExp.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
    // Review F4: `includes`, `startsWith`, `slice` and regular expressions walk the text too.
    const saved = {
      indexOf: proto.indexOf!, lastIndexOf: proto.lastIndexOf!, includes: proto.includes!, startsWith: proto.startsWith!, slice: proto.slice!,
      some: arrays.some!, test: regex.test!, exec: regex.exec!,
    };
    for (const [text, bound] of texts) {
      let walked = 0;
      proto.indexOf = function (this: string, search: unknown, from?: unknown) {
        const at = saved.indexOf.call(this, search, from) as number;
        walked += (at < 0 ? this.length : at + String(search).length) - Math.max(0, Number(from) || 0);
        return at;
      };
      proto.lastIndexOf = function (this: string, search: unknown, from?: unknown) {
        const at = saved.lastIndexOf.call(this, search, from) as number;
        walked += Math.min(this.length, from === undefined ? this.length : Number(from) + 1) - Math.max(0, at);
        return at;
      };
      proto.includes = function (this: string, search: unknown, from?: unknown) {
        const at = saved.indexOf.call(this, search, from) as number;
        walked += (at < 0 ? this.length : at + String(search).length) - Math.max(0, Number(from) || 0);
        return at >= 0;
      };
      proto.startsWith = function (this: string, ...args: unknown[]) { walked += String(args[0]).length; return saved.startsWith.apply(this, args); };
      proto.slice = function (this: string, ...args: unknown[]) {
        const out = saved.slice.apply(this, args) as string;
        walked += out.length;
        return out;
      };
      arrays.some = function (this: unknown[], ...args: unknown[]) { walked += this.length; return saved.some.apply(this, args); };
      // A regular expression may walk all of its input: counted as that much.
      regex.test = function (this: RegExp, input: unknown) { walked += String(input).length; return saved.test.call(this, input); };
      regex.exec = function (this: RegExp, input: unknown) { walked += String(input).length; return saved.exec.call(this, input); };
      try {
        withoutParseExcerpt(text);
      } finally {
        Object.assign(proto, { indexOf: saved.indexOf, lastIndexOf: saved.lastIndexOf, includes: saved.includes, startsWith: saved.startsWith, slice: saved.slice });
        arrays.some = saved.some;
        Object.assign(regex, { test: saved.test, exec: saved.exec });
      }
      expect(walked, text.slice(0, 40)).toBeLessThan(bound * text.length);
    }
  });
});

describe("follow-ups of the second review (geheimnis-im-parse-fehler-nachzug-3)", () => {
  const KANARIE = "QVWXZBCFGHKLMPQVWXZB";
  const leaks = (text: string) => /[BCFGHKLMPQVWXYZ]{3}/.test(text.replace(/\[REDACTED\]/g, ""));

  it("WebKit's unicode escape shortened before its tail (F-A2)", () => {
    const whole = `JSON Parse error: "\\u${KANARIE.slice(0, 4)}" is not a valid unicode escape`;
    for (let n = 22; n <= whole.length; n++) {
      const cut = withoutParseExcerpt(whole.slice(0, n));
      expect(leaks(cut), whole.slice(0, n)).toBe(false);
      expect(withoutParseExcerpt(cut)).toBe(cut);
    }
    expect(withoutParseExcerpt(`JSON Parse error: "\\u${KANARIE.slice(0, 4)}" is not a val`)).toBe("JSON Parse error: [REDACTED] is not a val");
    expect(withoutParseExcerpt(whole)).toBe("JSON Parse error: [REDACTED] is not a valid unicode escape");
  });

  it("the words of the tail inside the excerpt of a shortened message are no end (F5)", () => {
    // The excerpt is raw input and may start with the tail's words; the message was shortened before its own tail.
    for (const lead of ["", "x", "ab"]) {
      const text = `Unexpected token 'a', "${lead} is not valid JSON${KANARIE.slice(0, 2 + (2 - lead.length))}`;
      expect(withoutParseExcerpt(text), text).toBe("Unexpected token [REDACTED]");
    }
    // Whole, the message's own tail still ends the cut.
    expect(withoutParseExcerpt(`Unexpected token 'a', " is not valid JSONQV" is not valid JSON and after`)).toBe("Unexpected token [REDACTED] is not valid JSON and after");
    expect(withoutParseExcerpt(`Unexpected token 'a', ..."x is not valid JSONQ"... is not valid JSON`)).toBe("Unexpected token [REDACTED] is not valid JSON");
  });

  it("a head inside the run of another reaches as far as its own run", () => {
    const text = `Unexpected token 'a', "${"x".repeat(20)}Unexpected token 'b', "${KANARIE}`;
    expect(leaks(withoutParseExcerpt(text))).toBe(false);
  });

  it("an excerpt with dots on both sides and no head in reach (B2)", () => {
    const text = `prefix ..."${KANARIE}"... is not valid JSON`;
    expect(withoutParseExcerpt(text)).toBe("prefix ...[REDACTED] is not valid JSON");
    expect(withoutParseExcerpt(`"${KANARIE}"... is not valid JSON`)).toBe("[REDACTED] is not valid JSON");
  });

  it("a server's tag in the workspace state stays as it came (F-C1)", async () => {
    const etag = `"Unexpected token 'x', "${KANARIE}" is not valid JSON"`;
    const meta = { remoteHeadEtag: etag, lastError: `Unexpected token 'x', "${KANARIE}" is not valid JSON` };
    const kept = keptStrings(meta, WORKSPACE_META_VERBATIM);
    expect(kept.remoteHeadEtag).toBe(etag);
    expect(leaks(kept.lastError)).toBe(false);
    // Without the set, every string is cut as before.
    expect(keptStrings(meta).remoteHeadEtag).not.toBe(etag);
    const store = new MemoryWorkspaceStateStore();
    await store.saveMeta({ remoteHeadEtag: etag, lastError: meta.lastError } as unknown as WorkspaceRuntimeMeta);
    expect((await store.loadMeta())?.remoteHeadEtag).toBe(etag);
    // The cleanup on open keeps it too.
    const raw = new DatabaseSync(":memory:");
    const db = new NodeSqliteAdapter(raw, true);
    await initializeSchema(db);
    raw.prepare("INSERT INTO workspace_meta (id, state_json) VALUES (1, ?)").run(JSON.stringify(meta));
    await scrubKeptParseExcerpts(db, ["workspace_meta"]);
    const state = JSON.parse(String((raw.prepare("SELECT state_json FROM workspace_meta").get() as { state_json: string }).state_json));
    expect(state.remoteHeadEtag).toBe(etag);
    expect(leaks(state.lastError)).toBe(false);
  });

  // Review N5 (mutant M12): every SQL writer of the workspace meta keeps the
  // server's tag as it came, and cuts the rest.
  it.each([true, false])("every SQL writer of the workspace meta keeps a marked tag as it came (batching %s)", async (batching) => {
    const etag = `"Unexpected token 'x', "${KANARIE}" is not valid JSON"`;
    const marked = { remoteHeadEtag: etag, lastError: `Unexpected token 'x', "${KANARIE}" is not valid JSON` } as unknown as WorkspaceRuntimeMeta;
    const { raw, db } = await openIndex(batching);
    const store = new SqlWorkspaceStateStore(db);
    const written = () => {
      const state = JSON.parse(String((raw.prepare("SELECT state_json FROM workspace_meta").get() as { state_json: string }).state_json));
      expect(state.remoteHeadEtag).toBe(etag);
      expect(leaks(state.lastError)).toBe(false);
    };
    /** Clears the meta, so the next check sees only what the next writer wrote. */
    const kept = () => {
      raw.prepare("UPDATE workspace_meta SET state_json = '{}' WHERE id = 1").run();
      return written;
    };
    const mutation = (n: number) => ({
      object: { objectId: `${n}0`.repeat(16).slice(0, 32), path: `N${n}.md`, currentRevisionId: "11".repeat(16), payloadHash: "12".repeat(32), plaintextSha256: "13".repeat(32), contentKind: "text", deleted: false, authorMemberId: "", createdAt: "2026-12-24T00:00:00Z", modifiedAt: "2026-12-24T00:00:00Z" },
      revision: null, operationHash: `${n}4`.repeat(32).slice(0, 64), operationDocument: "{}", deviceId: "d", sequence: n,
    }) as never;
    await store.saveMeta(marked);
    written();
    const id = await store.enqueue("write", "N1.md");
    let check = kept();
    await store.reservePrepared(id, { absorbedQueueIds: [] } as never, marked);
    check();
    check = kept();
    await store.commitQueued(id, mutation(1), marked);
    check();
    check = kept();
    await store.recordIncoming(mutation(2), true, marked);
    check();
    check = kept();
    await store.recordObservedOperation("55".repeat(32), "{}", "d", 3, marked);
    check();
  });
});
