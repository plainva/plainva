import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import { forgetAllGraphMailRuntimes, graphListEnvelopes, graphListFolders, mailSecretKey, setMailPlatform, type MailAccountConfig } from "@plainva/ui/mail";

/**
 * What a Microsoft mailbox costs to open, against a played Graph that takes
 * `LATENCY_MS` for every request (plan `mail-abruf`, 2026-12-18): the time
 * until the folder list and the first page are there, the number of requests,
 * and how many were in the air at once — for ONE mailbox, and per mailbox
 * when two are opened together ("All inboxes"). Fake timers: the time is the
 * played latency, not this machine's.
 */

const LATENCY_MS = 100;
const report: Record<string, unknown>[] = [];

const accountA: MailAccountConfig = { id: "a", label: "A", host: "", port: 0, user: "a@outlook.com", kind: "microsoft", clientId: "cid" };
const accountB: MailAccountConfig = { id: "b", label: "B", host: "", port: 0, user: "b@outlook.com", kind: "microsoft", clientId: "cid" };

/** The folder names the walk folder by folder gave, in its order: breadth first, children in their parents' order. */
function walkOrder(): string[] {
  const kids = tree();
  const out: string[] = [];
  let frontier = (kids.get("") ?? []).map((f) => ({ f, path: f.displayName }));
  while (frontier.length) {
    const next: typeof frontier = [];
    for (const { f, path } of frontier) {
      out.push(path);
      for (const k of kids.get(f.id) ?? []) next.push({ f: k, path: `${path}/${k.displayName}` });
    }
    frontier = next;
  }
  return out;
}

/** A folder tree: 6 roots, 4 of them with 5 children, each child with 2 more (6 + 20 + 40 folders). */
function tree(): Map<string, { id: string; displayName: string; childFolderCount: number }[]> {
  const kids = new Map<string, { id: string; displayName: string; childFolderCount: number }[]>();
  const roots = ["Inbox", "Drafts", "Sent Items", "Deleted Items", "Archive", "Projects"].map((n, i) => ({ id: `r${i}`, displayName: n, childFolderCount: i < 4 ? 5 : 0 }));
  kids.set("", roots);
  for (const r of roots.slice(0, 4)) {
    const level = Array.from({ length: 5 }, (_, j) => ({ id: `${r.id}c${j}`, displayName: `Sub ${j}`, childFolderCount: 2 }));
    kids.set(r.id, level);
    for (const c of level) kids.set(c.id, [0, 1].map((k) => ({ id: `${c.id}g${k}`, displayName: `Leaf ${k}`, childFolderCount: 0 })));
  }
  return kids;
}

interface Stats {
  requests: number;
  peakByMailbox: Map<string, number>;
  /** The most requests in the air at once, over all mailboxes. */
  peakTotal: number;
}

function install(): Stats {
  const secrets = new Map<string, unknown>([
    [mailSecretKey("v1", "a"), { refreshToken: "r" }],
    [mailSecretKey("v1", "b"), { refreshToken: "r" }],
  ]);
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: {
      readSecret: async <T,>(k: string) => (secrets.get(k) ?? null) as T | null,
      writeSecret: async (k: string, v: unknown) => void secrets.set(k, v),
      removeSecret: async (k: string) => void secrets.delete(k),
    },
    openExternal: async () => {},
  });
  const stats: Stats = { requests: 0, peakByMailbox: new Map(), peakTotal: 0 };
  let total = 0;
  const inFlight = new Map<string, number>();
  const folders = tree();
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
  const api: typeof fetch = async (input, init) => {
    const url = String(input);
    // The access token names the mailbox: each account's token is its own.
    const who = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace("Bearer ", "");
    stats.requests++;
    inFlight.set(who, (inFlight.get(who) ?? 0) + 1);
    stats.peakTotal = Math.max(stats.peakTotal, ++total);
    stats.peakByMailbox.set(who, Math.max(stats.peakByMailbox.get(who) ?? 0, inFlight.get(who)!));
    await new Promise((r) => setTimeout(r, LATENCY_MS));
    inFlight.set(who, inFlight.get(who)! - 1);
    total--;
    const path = url.replace("https://graph.microsoft.com/v1.0", "");
    let m: RegExpExecArray | null;
    if ((m = /^\/me\/mailFolders\/([^/?]+)\/childFolders\?/.exec(path))) return json({ value: folders.get(m[1]) ?? [] });
    if (/^\/me\/mailFolders\?/.test(path)) return json({ value: folders.get("") });
    if ((m = /^\/me\/mailFolders\/([^/?]+)\/messages\?/.exec(path))) {
      return json({ value: Array.from({ length: 50 }, (_, i) => ({ id: `${m![1]}-${i}`, subject: `S${i}`, receivedDateTime: new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString(), isRead: i % 3 !== 0 })), "@odata.count": 5000 });
    }
    if ((m = /^\/me\/mailFolders\/([^/?]+)\?\$select=unreadItemCount/.exec(path))) return json({ unreadItemCount: 42 });
    if ((m = /^\/me\/mailFolders\/([^/?]+)\?\$select=id/.exec(path))) return json({ id: `wk-${m[1]}` });
    return new Response("not found", { status: 404 });
  };
  let tokens = 0;
  // Each runtime refreshes once, so each mailbox gets a token of its own.
  const token: typeof fetch = async () => {
    tokens++;
    return json({ access_token: `tok${tokens}`, refresh_token: "r", expires_in: 3600 });
  };
  setMailPlatform({ transport: new Proxy({} as never, { get: () => () => Promise.reject(new Error("no IMAP here")) }), http: { api, token } });
  return stats;
}

async function timed<T>(p: Promise<T>): Promise<{ value: T; ms: number }> {
  const start = Date.now();
  let value: T | undefined;
  let done = false;
  void p.then((v) => {
    value = v;
    done = true;
  });
  while (!done) await vi.advanceTimersByTimeAsync(10);
  return { value: value as T, ms: Date.now() - start };
}

describe("the cost of opening a Microsoft mailbox", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    forgetAllGraphMailRuntimes();
  });
  afterEach(() => {
    vi.useRealTimers();
    if (process.env.MAIL_FETCH_REPORT && report.length) {
      // A path: the numbers go to that file, one JSON line per test (the report of the plan).
      appendFileSync(process.env.MAIL_FETCH_REPORT, JSON.stringify(report.splice(0)) + "\n");
    }
  });

  it("one mailbox: folder list, then the first page", async () => {
    expect.hasAssertions();
    const stats = install();
    const folders = await timed(graphListFolders("v1", accountA));
    const foldersRequests = stats.requests;
    const page = await timed(graphListEnvelopes("v1", accountA, "INBOX", 0, 50));
    report.push({ path: "graph", case: "one mailbox", foldersMs: folders.ms, foldersRequests, pageMs: page.ms, pageRequests: stats.requests - foldersRequests, peak: Math.max(...stats.peakByMailbox.values()) });
    // The same list, in the same order, as the walk folder by folder.
    expect(folders.value.map((f) => f.name)).toEqual(walkOrder());
    expect(page.value.unseen).toBe(42);
    expect(page.value.messages).toHaveLength(50);
    // The requests go four at a time (the mailbox's gate, shared with the
    // calendar: `inGraphMailboxSlot`), level by level, not one folder with
    // children after the other: 2 600 ms before, 1 100 with a gate of three,
    // 800 with four (plan `mail-abruf`); the bound leaves one wait of room.
    expect(folders.ms).toBeLessThanOrEqual(9 * LATENCY_MS);
    // The page and the unread count together: one wait, not two.
    expect(page.ms).toBeLessThan(2 * LATENCY_MS);
    expect(Math.max(...stats.peakByMailbox.values())).toBe(4);
  });

  it("two mailboxes at once: each one's folder list", async () => {
    expect.hasAssertions();
    const stats = install();
    const both = await timed(Promise.all([graphListFolders("v1", accountA), graphListFolders("v1", accountB)]));
    report.push({ path: "graph", case: "two mailboxes", foldersMs: both.ms, requests: stats.requests, peakByMailbox: [...stats.peakByMailbox.values()], peakTotal: stats.peakTotal });
    expect(both.value[0].map((f) => f.name)).toEqual(walkOrder());
    expect(both.value[1].map((f) => f.name)).toEqual(walkOrder());
    // Each mailbox has its own gate: never more than four for one (Microsoft's
    // limit per app and mailbox), and the two mailboxes do not share them (one
    // gate for the app capped the SUM).
    expect(Math.max(...stats.peakByMailbox.values())).toBe(4);
    expect(stats.peakTotal).toBe(8);
  });
});
