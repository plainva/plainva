// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { PimCacheRepository, PimWorker, initializeSchema, type IDatabaseAdapter, type PimCycleInfo } from "@plainva/core";
import { describeBrokerLookup, formatPimCycle, parseStoredSecret } from "@plainva/ui";

/**
 * A damaged keychain entry never puts the secret's text anywhere (second review
 * of `anmelde-urteil`, H-F3). V8's `JSON.parse` quotes the start of its input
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
vi.mock("@tauri-apps/plugin-store", () => ({ load: vi.fn(async () => fileStore), Store: class {} }));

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

  it("the account lookup's explanation names the kind of a failure, never its words", async () => {
    const quoting = new SyntaxError(`Unexpected token 'G', ..."pass":${SECRET.slice(0, 10)}"... is not valid JSON`);
    for (const ports of [
      { records: async () => { throw quoting; }, token: async () => null },
      { records: async () => [{ id: "c1", family: "google", services: { calendar: true } }] as never, token: async () => { throw quoting; } },
    ]) {
      const said = await describeBrokerLookup(ports, "calendar", "p1");
      expect(carriesSecret(said), said).toBe(false);
    }
  });

  // The class at its source: the readers of a stored secret's text in both
  // shells parse it through `parseStoredSecret`. A new bare `JSON.parse` there
  // brings the parser's quoting back.
  it("no reader of a stored secret's text parses it bare", async () => {
    const { readFileSync } = await import("node:fs");
    const readers = [
      "apps/desktop/src/services/CredentialManager.ts",
      "apps/desktop/src/services/accountBroker.ts",
      "apps/mobile/src/services/accountBroker.ts",
      "packages/ui/src/lib/accountCredentials.ts",
      "packages/ui/src/lib/passwordChangeJournal.ts",
      "packages/ui/src/lib/passwordCredentialTarget.ts",
      "packages/ui/src/lib/protectedCredentialUpdate.ts",
    ];
    const bare = readers.filter((file) => /JSON\.parse\(/.test(readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8")));
    expect(bare).toEqual([]);
  });
});
