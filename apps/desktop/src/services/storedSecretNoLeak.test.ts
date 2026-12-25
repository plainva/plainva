// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { PimCacheRepository, PimWorker, initializeSchema, type IDatabaseAdapter, type PimCycleInfo } from "@plainva/core";
import { describeAreaError, describeBrokerLookup, emptyDiagnostics, errorText, formatPimCycle, normalizeSyncDiagnostics, noteSyncStepFailure, parseStoredSecret, redactDiagnosticText, syncDiagnosticsQuoteParseInput } from "@plainva/ui";

/**
 * A damaged keychain entry never puts the secret's text anywhere (finding
 * 2026-12-19, `geheimnis-im-parse-fehler`; first seen in the second review of
 * `anmelde-urteil`, H-F3). V8's `JSON.parse` quotes the start of its input
 * in its message — for a stored sign-in that is the start of a password. That
 * message reached the calendar cache (`last_error`) and the diagnostics line.
 * The rule at the source: no error raised while reading or parsing a secret
 * carries any text of it. Invented data only.
 */

const SECRET = "Geheim-Passwort-4711";
// A damaged entry: valid up to the password, which lost its quotes.
const DAMAGED = `{"kind":"caldav","url":"https://dav.example.test/","user":"u","pass":${SECRET}}`;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const fileStore = { get: vi.fn(async () => undefined), set: vi.fn(), save: vi.fn(), delete: vi.fn() };
vi.mock("@tauri-apps/plugin-store", () => ({ load: vi.fn(async () => fileStore), Store: { load: vi.fn(async () => fileStore) } }));
vi.mock("./settingsStore", () => ({ getSettingsStore: async () => fileStore }));

const { invoke } = await import("@tauri-apps/api/core");
const { credentialManager } = await import("./CredentialManager");
const { getPimCredentials } = await import("./pim/pimCredentials");

class NodeSqliteAdapter implements IDatabaseAdapter {
  private db = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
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

/** Every piece of the secret a message could carry: the whole and its first characters. */
const carriesSecret = (text: string) => text.includes(SECRET.slice(0, 6));

const consoleLines: string[] = [];
beforeEach(() => {
  consoleLines.length = 0;
  vi.mocked(invoke).mockReset();
  // Every slot reads the damaged entry: the readable name and the legacy one alike.
  vi.mocked(invoke).mockImplementation(async (command: string) => (command === "keychain_get" ? DAMAGED : null));
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { consoleLines.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(" ")); });
  }
});
afterEach(() => vi.restoreAllMocks());

async function thrownBy(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message} ${String((error as { cause?: unknown }).cause ?? "")}` : String(error);
  }
  throw new Error("expected a throw");
}

describe("a damaged keychain entry carries no text of its secret", () => {
  it("the store's own reads throw a fixed error", async () => {
    for (const read of [() => credentialManager.readSecret("k"), () => credentialManager.readSecretStrict("k")]) {
      const message = await thrownBy(read);
      expect(carriesSecret(message), message).toBe(false);
      expect(message).toMatch(/damaged/);
    }
  });

  it("a stored calendar sign-in: not in the throw, not in the cache, not in the diagnostics, not on the console", async () => {
    expect(carriesSecret(await thrownBy(() => getPimCredentials("/v", "a1")))).toBe(false);

    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
    const lines: string[] = [];
    let clock = Date.parse("2026-12-19T08:00:00Z");
    const worker = new PimWorker({
      cache,
      now: () => clock,
      buildTarget: async (account) => {
        await getPimCredentials("/v", account.id);
        return null;
      },
      onCycle: (info: PimCycleInfo) => lines.push(formatPimCycle(info)),
      onStatusChange: (_status, message) => { if (message) lines.push(message); },
    });
    // One failed read says nothing (`SIGN_IN_UNREADABLE_AFTER`); read after read
    // over a quarter of an hour is said, and that saying is what is checked.
    for (let n = 0; n < 6; n++) {
      await worker.triggerImmediate();
      clock += 5 * 60_000;
    }
    const state = await cache.getScopeState("a1", "account");
    expect(state?.lastError ?? "", "the cycle recorded no failure").not.toBe("");
    for (const text of [state?.lastError ?? "", ...lines, ...consoleLines]) expect(carriesSecret(text), text).toBe(false);
  });

  it("every parse of a stored secret's text throws the fixed error", () => {
    let message = "";
    try {
      parseStoredSecret(DAMAGED);
    } catch (error) {
      message = `${(error as Error).name}: ${(error as Error).message}`;
    }
    expect(message).toBe("StoredSecretDamagedError: stored secret is damaged");
    expect(parseStoredSecret<{ pass: string }>(JSON.stringify({ pass: SECRET })).pass).toBe(SECRET);
  });

  it("the account lookup's explanation names a failure without what a parse failure quoted", async () => {
    const quoting = new SyntaxError(`Unexpected token 'G', ..."pass":${SECRET.slice(0, 10)}"... is not valid JSON`);
    for (const ports of [
      { records: async () => { throw quoting; }, token: async () => null },
      { records: async () => [{ id: "c1", family: "google", services: { calendar: true } }] as never, token: async () => { throw quoting; } },
    ]) {
      const said = await describeBrokerLookup(ports, "calendar", "p1");
      expect(carriesSecret(said), said).toBe(false);
    }
  });

  // The second line, at the sinks: a parse site built later, or a text kept by
  // an older version, still never shows or keeps the quoted piece. Both engine
  // forms; JavaScriptCore's is played here, Node speaks V8.
  const QUOTED = [
    `Unexpected token 'G', ..."u","pass":${SECRET.slice(0, 10)}"... is not valid JSON`,
    `Unexpected token 'G', "${SECRET}" is not valid JSON`,
    `JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"`,
    `JSON Parse error: Unrecognized token '${SECRET.slice(0, 1)}${SECRET.slice(1, 6)}'`,
  ];

  it("the sinks cut what a parse failure quoted: diagnostics, sync record, calendar cache", async () => {
    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
    for (const said of QUOTED) {
      const message = `calendar sign-in: ${said}`;
      expect(carriesSecret(redactDiagnosticText(message)), said).toBe(false);
      const { diagnostics } = noteSyncStepFailure(emptyDiagnostics(), "secrets", "2026-12-19T08:00:00Z", new SyntaxError(said));
      expect(carriesSecret(JSON.stringify(diagnostics)), said).toBe(false);
      await cache.recordScopeFailure("a1", "account", { lastError: message, lastErrorKind: "fatal" });
      expect(carriesSecret((await cache.getScopeState("a1", "account"))?.lastError ?? ""), said).toBe(false);
      await cache.setScopeState("a1", "tasklists", { lastError: message });
      expect(carriesSecret((await cache.getScopeState("a1", "tasklists"))?.lastError ?? ""), said).toBe(false);
    }
  });

  it("what an older version kept is cut: the calendar cache at start, the sync record when read", async () => {
    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
    for (const [n, said] of QUOTED.entries()) {
      await db.execute(`INSERT INTO pim_state (account_id, scope, last_error) VALUES (?, ?, ?)`, ["a1", `events:c${n}`, `calendar: ${said}`]);
    }
    await db.execute(`INSERT INTO pim_state (account_id, scope, last_error) VALUES (?, ?, ?)`, ["a1", "events:plain", "HTTP 503"]);
    expect(await cache.scrubStoredErrors()).toBe(QUOTED.length);
    const kept = await db.query<{ last_error: string }>(`SELECT last_error FROM pim_state WHERE last_error IS NOT NULL`);
    for (const { last_error } of kept) expect(carriesSecret(last_error), last_error).toBe(false);
    expect(kept.map((r) => r.last_error)).toContain("HTTP 503");

    // A worker's start does the same, in both shells (the worker is shared).
    await db.execute(`UPDATE pim_state SET last_error = ? WHERE scope = 'events:plain'`, [`calendar: ${QUOTED[2]}`]);
    const worker = new PimWorker({ cache, buildTarget: async () => null, intervalMs: 3_600_000 });
    worker.start();
    worker.stop();
    await vi.waitFor(async () => {
      const row = await cache.getScopeState("a1", "events:plain");
      expect(carriesSecret(row?.lastError ?? "")).toBe(false);
    });

    const stored = { lastSecretsError: { at: "2026-12-18T08:00:00Z", message: `secrets: ${QUOTED[0]}` }, lastError: { at: "2026-12-18T08:00:00Z", message: `settings: ${QUOTED[2]}` }, lastCommentsError: { at: "2026-12-18T08:00:00Z", message: `comments: ${QUOTED[1]}` } };
    expect(syncDiagnosticsQuoteParseInput(stored)).toBe(true);
    expect(syncDiagnosticsQuoteParseInput({ lastCommentsError: stored.lastCommentsError })).toBe(true);
    const read = normalizeSyncDiagnostics(stored);
    expect(carriesSecret(JSON.stringify(read))).toBe(false);
    expect(syncDiagnosticsQuoteParseInput(read)).toBe(false);
    expect(read.lastSecretsError?.message).toMatch(/^secrets: Unexpected token \[REDACTED\] is not valid JSON$/);
    expect(read.lastCommentsError?.message).toBe("comments: Unexpected token [REDACTED] is not valid JSON");
  });

  it("a parse site built later: not in the status line, the kept text, a toast or the lookup", async () => {
    // A failure that quotes as `JSON.parse` does, thrown where no reader cut it first.
    const raw = new SyntaxError(`Unexpected token 'G', "{"pass":Geheim\nPas"... is not valid JSON`);
    const db = new NodeSqliteAdapter();
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
    const status: string[] = [];
    const worker = new PimWorker({
      cache,
      buildTarget: async () => { throw raw; },
      onStatusChange: (_status, message) => { if (message) status.push(message); },
    });
    await worker.triggerImmediate();
    expect(status.length).toBeGreaterThan(0);
    const kept = (await cache.getScopeState("a1", "account"))?.lastError ?? "";
    for (const text of [...status, kept, errorText(raw), await describeBrokerLookup({ records: async () => { throw raw; }, token: async () => null }, "calendar", "p1")]) {
      expect(carriesSecret(text), text).toBe(false);
      expect(text).not.toContain("'G'");
    }
  });

  it("the desktop writes a sync record that still quotes back cut, once", async () => {
    const written = new Map<string, unknown>();
    const store = {
      get: async (key: string) => (written.has(key) ? written.get(key) : { lastSecretsError: { at: "2026-12-18T08:00:00Z", message: `secrets: ${QUOTED[1]}` } }),
      set: async (key: string, value: unknown) => void written.set(key, value),
      save: async () => {},
      delete: async () => {},
    };
    fileStore.get.mockImplementation(store.get as never);
    fileStore.set.mockImplementation(store.set as never);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));
    const { loadSyncDiagnostics } = await import("./settingsProfile");
    const read = await loadSyncDiagnostics("/v-cut");
    expect(carriesSecret(JSON.stringify(read))).toBe(false);
    await vi.waitFor(() => expect(written.size).toBe(1));
    expect(carriesSecret(JSON.stringify([...written.values()]))).toBe(false);
    vi.unstubAllGlobals();
  });
  // Review K1: a read that wrote back put the read state over one saved
  // meanwhile, and a text the cut changed on every pass grew on every read.
  it("reading the workspace status never writes, and never over a newer one (K1)", async () => {
    const stored = new Map<string, unknown>();
    let sets = 0;
    vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));
    const { getWorkspaceSecurityStatus, saveWorkspaceSecurityStatus, workspaceSecurityStatusKey } = await import("./workspaceSecurity/workspaceKeychain");
    const key = workspaceSecurityStatusKey("/v-race");
    // Kept by an older build, quoting; JavaScriptCore's escape form keeps its marker after the cut.
    stored.set(key, { phase: "error", lastError: `start: JSON Parse error: Invalid escape character G` });
    fileStore.set.mockImplementation((async (k: string, value: unknown) => { sets++; stored.set(k, value); }) as never);
    let saving: Promise<void> | null = null;
    fileStore.get.mockImplementation((async (k: string) => {
      const value = stored.get(k);
      // The workspace comes up while the status is being read.
      saving ??= saveWorkspaceSecurityStatus("/v-race", { phase: "active", lastError: null } as never);
      return value;
    }) as never);
    const read = await getWorkspaceSecurityStatus("/v-race");
    await saving;
    expect(JSON.stringify(read)).not.toContain("character G");
    expect(stored.get(key)).toEqual({ phase: "active", lastError: null });
    // Reads of a quoting status write nothing, however often.
    fileStore.get.mockImplementation((async (k: string) => stored.get(k)) as never);
    stored.set(key, { phase: "error", lastError: `start: JSON Parse error: Invalid escape character G` });
    sets = 0;
    const shown = new Set<string>();
    for (let i = 0; i < 5; i++) shown.add(JSON.stringify(await getWorkspaceSecurityStatus("/v-race")));
    expect(sets).toBe(0);
    expect(shown.size).toBe(1);
    vi.unstubAllGlobals();
  });

  // Review B1: the read leaves the stored value whole; the open cuts it where it lies, once, in turn with saves.
  it("the stored status is cut where it lies, once per session, never over a newer one (B1)", async () => {
    const said = (() => { try { JSON.parse(`Geheim\nPasswort`); } catch (e) { return (e as Error).message; } return ""; })();
    const leaks = (text: string) => carriesSecret(text) || text.includes("Passwort") || text.includes("'G'");
    const stored = new Map<string, unknown>();
    let sets = 0;
    vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));
    const { scrubWorkspaceSecurityStatus, saveWorkspaceSecurityStatus, workspaceSecurityStatusKey } = await import("./workspaceSecurity/workspaceKeychain");
    fileStore.get.mockImplementation((async (k: string) => stored.get(k)) as never);
    fileStore.set.mockImplementation((async (k: string, value: unknown) => { sets++; stored.set(k, value); }) as never);
    const key = workspaceSecurityStatusKey("/v-b1");
    stored.set(key, { phase: "error", lastError: `start: ${said}` });
    expect(await scrubWorkspaceSecurityStatus("/v-b1")).toBe(true);
    expect(leaks(JSON.stringify(stored.get(key)))).toBe(false);
    expect((stored.get(key) as { phase: string }).phase).toBe("error");
    // Once per session: a second open writes nothing.
    stored.set(key, { phase: "error", lastError: `start: ${said}` });
    sets = 0;
    expect(await scrubWorkspaceSecurityStatus("/v-b1")).toBe(false);
    expect(sets).toBe(0);
    // A clean status is not written.
    const clean = workspaceSecurityStatusKey("/v-b1-clean");
    stored.set(clean, { phase: "active", lastError: null });
    expect(await scrubWorkspaceSecurityStatus("/v-b1-clean")).toBe(false);
    expect(sets).toBe(0);
    // A save while the cut is reading lands after the cut, never under it.
    const race = workspaceSecurityStatusKey("/v-b1-race");
    stored.set(race, { phase: "error", lastError: `start: ${said}` });
    fileStore.get.mockImplementationOnce((async (k: string) => {
      const value = stored.get(k);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return value;
    }) as never);
    const cutting = scrubWorkspaceSecurityStatus("/v-b1-race");
    await new Promise((resolve) => setTimeout(resolve, 1));
    await saveWorkspaceSecurityStatus("/v-b1-race", { phase: "active", lastError: null } as never);
    await cutting;
    expect(stored.get(race)).toEqual({ phase: "active", lastError: null });
    vi.unstubAllGlobals();
  });

  it("both shells cut the stored status at the vault's open (B1)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const desktop = readFileSync(resolve(__dirname, "../contexts/VaultContext.tsx"), "utf8");
    const phone = readFileSync(resolve(__dirname, "../../../mobile/src/services/vaultService.ts"), "utf8");
    expect(desktop).toMatch(/scrubWorkspaceSecurityStatus\(path\)\.catch\(reportingTo\(/);
    expect(phone).toMatch(/scrubMobileWorkspaceStatus\(entry\.id\)\.catch\(reportingTo\(/);
  });

  it("the second line: workspace status, status line, activation, area diagnostics (N1, N2)", async () => {
    const said = (() => { try { JSON.parse(`Geheim\nPasswort`); } catch (e) { return (e as Error).message; } return ""; })();
    expect(carriesSecret(said) || said.includes("'G'")).toBe(true);
    const leaks = (text: string) => carriesSecret(text) || text.includes("Passwort") || text.includes("'G'");
    // The workspace status: kept by an older version, read cut and never
    // written by the read (review K1); saved cut.
    const written = new Map<string, unknown>();
    const kept = { phase: "error", lastError: `start: ${said}` };
    fileStore.get.mockImplementation((async (key: string) => (written.has(key) ? written.get(key) : kept)) as never);
    fileStore.set.mockImplementation((async (key: string, value: unknown) => void written.set(key, value)) as never);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));
    const { getWorkspaceSecurityStatus, saveWorkspaceSecurityStatus } = await import("./workspaceSecurity/workspaceKeychain");
    expect(leaks(JSON.stringify(await getWorkspaceSecurityStatus("/v-ws")))).toBe(false);
    expect(written.size).toBe(0);
    written.clear();
    await saveWorkspaceSecurityStatus("/v-ws2", { phase: "setup-incomplete", lastError: said } as never);
    expect(leaks(JSON.stringify([...written.values()]))).toBe(false);
    vi.unstubAllGlobals();
    // The status line and the activation overlay.
    const { syncStatusStore } = await import("./syncStatusStore");
    syncStatusStore.set("/v-line", { status: "error", message: said });
    expect(leaks(syncStatusStore.get("/v-line").message ?? "")).toBe(false);
    const { workspaceActivationStore } = await import("./workspaceActivationStore");
    workspaceActivationStore.start("/v-act", "activate");
    workspaceActivationStore.fail(said);
    expect(leaks(JSON.stringify(workspaceActivationStore.get()))).toBe(false);
    // An area's diagnostics line: cut before its first line and 160 units are taken.
    expect(leaks(describeAreaError(new SyntaxError(said)))).toBe(false);
    expect(describeAreaError(new SyntaxError(said))).toContain("SyntaxError: Unexpected token");
  });
});
