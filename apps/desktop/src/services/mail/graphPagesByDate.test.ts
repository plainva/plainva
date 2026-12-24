import { beforeEach, describe, expect, it } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import {
  addressRows,
  forgetAllGraphMailRuntimes,
  graphDateLiteral,
  graphRefusedForm,
  GRAPH_TOP_MAX,
  listBelow,
  listEnvelopes,
  mailSecretKey,
  setMailPlatform,
  totalAfterMore,
  uidOf,
  unseenRows,
  type MailAccountConfig,
  type MailEnvelope,
  type MailTransport,
} from "@plainva/ui/mail";

/**
 * "Load more" of a Microsoft mailbox pages below the date of the last row shown
 * (plan `mail-abruf-nachzug-2`, B-1; `graphListEnvelopes`), against a played
 * Graph folder that reads `$filter=receivedDateTime le …`, `$orderby`, `$top`,
 * `$skip` and `$count` as Graph documents them. The shell loop below is the one
 * both shells run (`listBelow`, `unseenRows`, `totalAfterMore`); the old way is
 * the same loop without `below`, by `$skip`. Nothing here is checked against a
 * real Graph mailbox.
 */

const VAULT = "/vault";
const account: MailAccountConfig = { id: "acc1", label: "me@outlook.com", host: "", port: 993, user: "me@outlook.com", kind: "microsoft", clientId: "cid" };
const PLACE = { accountId: account.id, mailbox: "INBOX" };
const PAGE = 50;

interface Played {
  id: string;
  ts: number;
}

/** A played Graph folder: its messages, and how it answers. */
interface Folder {
  messages: Played[];
  /** How messages of one second are ordered in an answer: by id, or shuffled anew for every request. */
  ties: "stable" | "shuffled";
  /** The most messages one answer carries; the rest behind an `@odata.nextLink` (by `$skip`, as Graph builds it). */
  cap: number;
  /** Where the next link points (Graph itself unless a test says otherwise). */
  nextHost: string;
  /** Graph refuses a `$filter` with this status (0: it does not). */
  refuseFilter: number;
  requests: string[];
  rand: () => number;
}

let folder: Folder;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "retry-after": "0" } });

function answer(url: string): Response {
  const u = new URL(url);
  const path = u.pathname.replace("/v1.0", "");
  if (/^\/me\/mailFolders\/inbox$/.test(path)) return json({ unreadItemCount: 3 });
  if (!/^\/me\/mailFolders\/inbox\/messages$/.test(path)) return new Response("not found", { status: 404 });
  const filter = u.searchParams.get("$filter");
  if (filter && folder.refuseFilter) return json({ error: { code: "InefficientFilter" } }, folder.refuseFilter);
  let list = [...folder.messages];
  if (filter) {
    const m = /^receivedDateTime le (\S+)$/.exec(filter);
    if (!m) return json({ error: { code: "BadRequest" } }, 400);
    const at = Date.parse(m[1]);
    list = list.filter((x) => x.ts <= at);
  }
  expect(u.searchParams.get("$orderby")).toBe("receivedDateTime desc");
  const tieKey = new Map(list.map((x) => [x.id, folder.ties === "stable" ? 0 : folder.rand()]));
  list.sort((a, b) => b.ts - a.ts || tieKey.get(a.id)! - tieKey.get(b.id)! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const skip = Number(u.searchParams.get("$skip") ?? 0);
  const top = Number(u.searchParams.get("$top") ?? 10);
  expect(top).toBeLessThanOrEqual(GRAPH_TOP_MAX);
  const window = list.slice(skip, skip + top);
  const shown = window.slice(0, folder.cap);
  const body: Record<string, unknown> = {
    value: shown.map((x) => ({ id: x.id, subject: x.id, receivedDateTime: new Date(x.ts).toISOString().replace(".000Z", "Z"), isRead: true })),
  };
  if (u.searchParams.get("$count") === "true") body["@odata.count"] = list.length;
  if (shown.length < window.length) {
    const next = new URL(url);
    next.searchParams.set("$skip", String(skip + shown.length));
    next.searchParams.set("$top", String(top - shown.length));
    body["@odata.nextLink"] = next.toString().replace("https://graph.microsoft.com", folder.nextHost);
  }
  return json(body);
}

beforeEach(() => {
  forgetAllGraphMailRuntimes();
  folder = { messages: [], ties: "stable", cap: Infinity, nextHost: "https://graph.microsoft.com", refuseFilter: 0, requests: [], rand: rng(1) };
  const secrets = new Map<string, unknown>([[mailSecretKey(VAULT, account.id), { refreshToken: "r" }]]);
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: {
      readSecret: async <T,>(k: string) => (secrets.get(k) ?? null) as T | null,
      writeSecret: async (k: string, v: unknown) => void secrets.set(k, v),
      removeSecret: async (k: string) => void secrets.delete(k),
    },
    openExternal: async () => {},
  });
  const api = (async (input: RequestInfo | URL) => {
    const url = String(input);
    folder.requests.push(url);
    return answer(url);
  }) as typeof fetch;
  const token = (async () => json({ access_token: "tok", refresh_token: "r", expires_in: 3600 })) as typeof fetch;
  const transport = new Proxy({} as MailTransport, { get: () => () => { throw new Error("the Graph backend must not use the IMAP transport"); } });
  setMailPlatform({ transport, http: { api, token } });
});

type Row = MailEnvelope;

/**
 * The list as a shell builds it: the newest page, then "Load more" until the
 * button goes, with `between` run before every further page (another device).
 * `old`: the way before, by `$skip` alone.
 */
async function readFolder(old: boolean, between: (page: number, rows: readonly Row[]) => void = () => {}): Promise<Row[]> {
  const first = await listEnvelopes(VAULT, account, "INBOX", 0, PAGE);
  let rows: Row[] = addressRows(first.messages, PLACE);
  let total = first.total;
  for (let page = 1; rows.length < total; page++) {
    expect(page).toBeLessThan(400);
    between(page, rows);
    const next = await listEnvelopes(VAULT, account, "INBOX", rows.length, PAGE, old ? undefined : listBelow(rows));
    const added = unseenRows(rows, addressRows(next.messages, PLACE));
    rows = [...rows, ...added];
    total = totalAfterMore(next, rows.length);
    // The old way never ends early by itself: without new rows the loop would ask the same page again.
    if (old && added.length === 0) break;
  }
  return rows;
}

const ids = (rows: readonly Row[]) => rows.map((r) => uidOf(r.id));
const idOf = (row: Row) => ids([row])[0]!;
const BASE = Date.UTC(2026, 11, 1, 12);

function fill(n: number, seconds: (i: number) => number): void {
  folder.messages = Array.from({ length: n }, (_, i) => ({ id: `m${String(i).padStart(5, "0")}`, ts: BASE - seconds(i) * 1000 }));
}

/** The folder in Graph's order (newest first; one second by id). */
const ordered = () => [...folder.messages].sort((a, b) => b.ts - a.ts || (a.id < b.id ? -1 : 1)).map((m) => m.id);

describe("Graph: Load more pages below the date of the last row", () => {
  it("asks below that date with a page plus the rows of that date on screen, and nothing by $skip", async () => {
    fill(120, (i) => Math.floor(i / 3));
    const rows = await readFolder(false);
    expect(ids(rows)).toEqual(ordered());
    const more = folder.requests.filter((u) => u.includes("%24filter") || u.includes("$filter"));
    expect(more.length).toBeGreaterThan(0);
    const second = new URL(more[0]!);
    // The 50th row is the second of three with that date: two of it are on screen.
    expect(second.searchParams.get("$filter")).toBe(`receivedDateTime le ${graphDateLiteral(BASE - 16_000)}`);
    expect(second.searchParams.get("$top")).toBe(String(PAGE + 2));
    expect(second.searchParams.get("$skip")).toBeNull();
  });

  it("writes a date as Graph does, in whole seconds", () => {
    expect(graphDateLiteral(Date.UTC(2026, 11, 24, 9, 5, 7))).toBe("2026-12-24T09:05:07Z");
  });

  it("without a change between two pages it shows what the old way shows, in the same order", async () => {
    for (const [n, spread] of [[0, 1], [7, 1], [50, 1], [51, 1], [100, 1], [237, 1], [237, 5], [400, 17]] as const) {
      fill(n, (i) => Math.floor(i / spread));
      const byDate = await readFolder(false);
      const bySkip = await readFolder(true);
      expect(ids(byDate)).toEqual(ids(bySkip));
      expect(ids(byDate)).toEqual(ordered());
    }
  });

  it("120 mails of the same second are all shown: a full page of rows already shown is not the end", async () => {
    for (const ties of ["stable", "shuffled"] as const) {
      folder.ties = ties;
      folder.rand = rng(7);
      fill(120, () => 0);
      const rows = await readFolder(false);
      expect(new Set(ids(rows)).size).toBe(120);
      expect(rows).toHaveLength(120);
    }
  });

  it("over a thousand mails of one second it pages within that second by $skip", async () => {
    fill(1100, () => 0);
    const rows = await readFolder(false);
    expect(ids(rows)).toEqual(ordered());
    const within = folder.requests.map((u) => new URL(u)).filter((u) => u.searchParams.get("$filter") && u.searchParams.get("$skip"));
    expect(within.length).toBeGreaterThan(0);
    for (const u of within) expect(Number(u.searchParams.get("$top"))).toBe(PAGE);
  });

  it("a message deleted or moved on another device between two pages moves no row past the seam; the old way loses one", async () => {
    let oldLost = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const n = 60 + Math.floor(r() * 300);
      const spread = 1 + Math.floor(r() * 4);
      const events = (rows: readonly Row[], arrivals: { n: number }) => {
        const kind = r();
        if (kind < 0.35 && folder.messages.length) {
          // Deleted or moved away: a row on screen.
          const shown = rows[Math.floor(r() * rows.length)];
          if (shown) folder.messages = folder.messages.filter((m) => m.id !== idOf(shown));
        } else if (kind < 0.6 && folder.messages.length) {
          // Deleted or moved away: one not on screen yet.
          const on = new Set(ids(rows));
          const rest = folder.messages.filter((m) => !on.has(m.id));
          const gone = rest[Math.floor(r() * rest.length)];
          if (gone) folder.messages = folder.messages.filter((m) => m.id !== gone.id);
        } else if (kind < 0.85) {
          // Arrived: newer than everything.
          folder.messages.push({ id: `new${arrivals.n++}`, ts: BASE + 1000 * (1 + arrivals.n) });
        }
      };
      for (const old of [false, true]) {
        fill(n, (i) => Math.floor(i / spread));
        const r2 = rng(seed * 7919);
        folder.ties = r2() < 0.5 ? "stable" : "shuffled";
        folder.rand = rng(seed);
        const from = new Set(folder.messages.map((m) => m.id));
        const arrivals = { n: 0 };
        const rows = await readFolder(old, (_page, shown) => events(shown, arrivals));
        const kept = folder.messages.filter((m) => from.has(m.id)).map((m) => m.id);
        const on = new Set(ids(rows));
        const missing = kept.filter((id) => !on.has(id));
        if (old) {
          if (missing.length) oldLost++;
          continue;
        }
        expect(new Set(ids(rows)).size, `seed ${seed}: a row twice`).toBe(rows.length);
        expect(missing, `seed ${seed}: never shown`).toEqual([]);
        const dates = rows.filter((row) => from.has(idOf(row))).map((row) => row.dateTs);
        expect(dates, `seed ${seed}: not newest first`).toEqual([...dates].sort((a, b) => b - a));
      }
    }
    // The oracle sees the gap of the old way: it is not blind to what it is to catch.
    expect(oldLost).toBeGreaterThan(20);
  });

  it("follows a short answer's @odata.nextLink until the page is full, and only to Graph itself", async () => {
    fill(130, (i) => i);
    folder.cap = 20;
    const first = await listEnvelopes(VAULT, account, "INBOX", 0, PAGE);
    expect(first.messages).toHaveLength(PAGE);
    const rows = await readFolder(false);
    expect(ids(rows)).toEqual(ordered());

    forgetAllGraphMailRuntimes();
    folder.requests.length = 0;
    folder.nextHost = "https://elsewhere.example";
    const short = await listEnvelopes(VAULT, account, "INBOX", 0, PAGE);
    expect(short.messages).toHaveLength(20);
    expect(folder.requests.every((u) => u.startsWith("https://graph.microsoft.com/"))).toBe(true);
  });
});

describe("Graph: where the form is refused, the old way", () => {
  it("asks the same page by $skip, stays on it for the session, and says no error", async () => {
    fill(160, (i) => i);
    folder.refuseFilter = 400;
    const rows = await readFolder(false);
    expect(ids(rows)).toEqual(ordered());
    const filtered = folder.requests.filter((u) => new URL(u).searchParams.get("$filter"));
    expect(filtered).toHaveLength(1);
    // A new session tries the new way again.
    forgetAllGraphMailRuntimes();
    folder.requests.length = 0;
    folder.refuseFilter = 0;
    await readFolder(false);
    expect(folder.requests.filter((u) => new URL(u).searchParams.get("$filter")).length).toBeGreaterThan(0);
  });

  it("a 422 is a refusal too; a server error or a throttling is not, and is said as it was", async () => {
    fill(80, (i) => i);
    folder.refuseFilter = 422;
    expect(await readFolder(false)).toHaveLength(80);
    for (const status of [500, 503, 429]) {
      forgetAllGraphMailRuntimes();
      folder.refuseFilter = status;
      const first = await listEnvelopes(VAULT, account, "INBOX", 0, PAGE);
      const rows = addressRows(first.messages, PLACE);
      await expect(listEnvelopes(VAULT, account, "INBOX", rows.length, PAGE, listBelow(rows))).rejects.toThrow(String(status));
    }
  });

  it("reads a refusal only off Graph's own words for a GET", () => {
    expect(graphRefusedForm(new Error("Graph mail GET /me/mailFolders/inbox/messages?x failed: 400 {}"))).toBe(true);
    expect(graphRefusedForm(new Error("Graph mail GET /me/x failed: 422"))).toBe(true);
    expect(graphRefusedForm(new Error("Graph mail GET /me/x?$filter=a le b&$orderby=c desc failed: 400 {}"))).toBe(true);
    expect(graphRefusedForm(new Error("Graph mail GET /me/x failed: 4000"))).toBe(false);
    expect(graphRefusedForm(new Error("Graph mail GET /me/x failed: 429"))).toBe(false);
    expect(graphRefusedForm(new Error("Graph mail POST /me/x failed: 400"))).toBe(false);
    expect(graphRefusedForm(new Error("network down 400"))).toBe(false);
  });
});

describe("the end of a folder", () => {
  it("a page below the list with fewer messages than asked for ends it, whatever arrived above", async () => {
    fill(70, (i) => i);
    const first = await listEnvelopes(VAULT, account, "INBOX", 0, PAGE);
    const rows = addressRows(first.messages, PLACE);
    // Five arrive above the list: the folder counts 75, below the list lie 20.
    for (let i = 0; i < 5; i++) folder.messages.push({ id: `new${i}`, ts: BASE + 1000 * (i + 1) });
    const next = await listEnvelopes(VAULT, account, "INBOX", rows.length, PAGE, listBelow(rows));
    expect(next.end).toBe(true);
    const shown = [...rows, ...unseenRows(rows, addressRows(next.messages, PLACE))];
    expect(shown).toHaveLength(70);
    expect(totalAfterMore(next, shown.length)).toBe(70);
    // The newest page says nothing about the end.
    expect(first.end).toBeUndefined();
  });

  it("an IMAP page below the last UID with fewer messages than asked for ends the folder", async () => {
    const imap: MailAccountConfig = { id: "imap1", label: "x", host: "imap.example.org", port: 993, user: "u" };
    const asked: unknown[] = [];
    const transport = new Proxy({} as MailTransport, {
      get: (_t, name) => {
        if (name === "listEnvelopes") {
          return async (_c: unknown, args: { limit: number; beforeUid?: number }) => {
            asked.push(args.beforeUid);
            const n = args.beforeUid ? 3 : args.limit;
            return { total: 200, unseen: 0, messages: Array.from({ length: n }, (_, i) => ({ uid: 900 - i, uidValidity: 1, subject: "", from: "", dateTs: BASE, seen: true, flagged: false })) };
          };
        }
        return () => { throw new Error(`no ${String(name)} here`); };
      },
    });
    setMailPlatform({ transport, http: { api: (async () => json({})) as typeof fetch, token: (async () => json({})) as typeof fetch } });
    const secrets = new Map<string, unknown>([[mailSecretKey(VAULT, imap.id), { pass: "p" }]]);
    setPlatformServices({
      loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
      credentials: { readSecret: async <T,>(k: string) => (secrets.get(k) ?? null) as T | null, writeSecret: async () => {}, removeSecret: async () => {} },
      openExternal: async () => {},
    });
    const first = await listEnvelopes(VAULT, imap, "INBOX", 0, PAGE);
    expect(first.end).toBeUndefined();
    const rows = addressRows(first.messages, { accountId: imap.id, mailbox: "INBOX" });
    const next = await listEnvelopes(VAULT, imap, "INBOX", rows.length, PAGE, listBelow(rows));
    expect(asked).toEqual([undefined, 851]);
    expect(next.end).toBe(true);
    expect(totalAfterMore(next, rows.length + next.messages.length)).toBe(53);
  });

  it("names the last row by its server id, its date and the rows of that date", () => {
    const rows = addressRows([
      { id: "9", dateTs: 5, subject: "", from: "", seen: true, flagged: false },
      { id: "8", dateTs: 3, subject: "", from: "", seen: true, flagged: false },
      { id: "7", dateTs: 3, subject: "", from: "", seen: true, flagged: false },
    ], PLACE);
    expect(listBelow(rows)).toEqual({ lastId: "7", dateTs: 3, sameDate: 2, shown: 3 });
    expect(listBelow([])).toBeUndefined();
  });
});
