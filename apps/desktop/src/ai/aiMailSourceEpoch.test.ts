import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IDatabaseAdapter } from "@plainva/core";
import { setPlatformServices } from "@plainva/ui";
import { vaultMailSource, type MailSourceAccount } from "@plainva/ui/ai";
import { cacheMessage, resetMailCache, setMailPlatform, type MailAccountConfig, type MailMessage, type MailTransport } from "@plainva/ui/mail";

/**
 * The assistant's mail source and the epoch of a handle (plan
 * `mail-einzelaktion-epoche`, review round 1, F2). A list read offline from
 * the copy gives handles without an epoch: such a handle reads the copy on
 * this device as it did before epochs were kept, and is never asked of the
 * network, where its number could name another message by now.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (this.db.prepare(sql).all(...(params as never[])) as T[])[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const stored: MailAccountConfig = { id: "a1b2c3d4-imap", label: "Work", user: "person@example.test", host: "imap.example.test", port: 993 };
const account: MailSourceAccount = { id: stored.id, label: "Work", address: stored.user, inbox: "INBOX", numericIds: true };
const copy = { id: "7", subject: "Offer", from: "Ana <ana@example.test>", to: "", dateTs: 1, text: "the copy", html: null, attachments: [] } as unknown as MailMessage;
const asked: Array<Record<string, unknown>> = [];
let db: IDatabaseAdapter;

beforeEach(() => {
  asked.length = 0;
  resetMailCache();
  db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
  setPlatformServices({
    loadSettings: async () => ({ get: async <T,>() => [stored] as T, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: { readSecret: async <T,>() => ({ pass: "secret" }) as T, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  });
  setMailPlatform({
    transport: {
      fetchMessage: vi.fn(async (_creds: unknown, args: Record<string, unknown>) => {
        asked.push(args);
        return { uid: 7, uidValidity: 42, subject: "Fresh", from: "", to: "", dateTs: 2, text: "fresh", html: null, attachments: [] };
      }),
    } as unknown as MailTransport,
    http: { api: fetch, token: fetch },
  });
});

describe("the assistant's mail source and a handle without an epoch", () => {
  it("reads the copy on this device, and asks nothing of the network", async () => {
    await cacheMessage(db, stored.id, "INBOX", copy);
    const message = await vaultMailSource("v", () => db).message(account, "INBOX", "7");
    expect(message?.text).toBe("the copy");
    expect(asked).toEqual([]);
  });

  it("without a copy, asks nothing of the network and finds nothing", async () => {
    expect(await vaultMailSource("v", () => db).message(account, "INBOX", "7")).toBeNull();
    expect(asked).toEqual([]);
  });

  it("with its epoch and no copy, reads the message at that epoch", async () => {
    const message = await vaultMailSource("v", () => db).message(account, "INBOX", "7", 42);
    expect(message?.text).toBe("fresh");
    expect(asked.map((a) => ({ uid: a.uid, uidValidity: a.uidValidity }))).toEqual([{ uid: 7, uidValidity: 42 }]);
  });
});
