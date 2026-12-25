import { afterEach, describe, expect, it } from "vitest";
import { ImapConnection, pageEnvelopes, setMailSocket, type RawImapEnvelopePage } from "@plainva/ui/mail";
import { FakeImapServer, type ExpungedFetch, type FakeMessage } from "../../test-fakeImap";

/**
 * The oracle for reading a mail list without `UID SEARCH ALL` (plan
 * `mail-abruf`, part 2): the list must be the one the old way read — order,
 * unread count, paging without duplicates or gaps — over random histories of
 * a played server that keeps to RFC 3501 §7.4.1 (an expunge is told only where
 * the protocol allows it) and RFC 2180 §4.1 (a message another client expunged
 * is refused, answered from cache, or left out).
 *
 * `legacyPage` is the reading until 2026-12, kept here word for word as the
 * answer to compare with; since `mail-abruf-nachzug-2` (H2) it says, as both
 * ways do, whether the search found no more below than were asked for
 * (`ended`), so the oracle holds the new way to that too.
 */

async function legacyPage(conn: ImapConnection, mailbox: string, offset: number, limit: number, beforeUid?: number): Promise<RawImapEnvelopePage> {
  await conn.examine(mailbox);
  const all = await conn.searchUids("ALL");
  const unseen = (await conn.searchUids("UNSEEN")).length;
  const desc = all.slice().sort((a, b) => b - a);
  const from = beforeUid ? desc.filter((u) => u < beforeUid) : desc.slice(offset);
  const slice = from.slice(0, limit);
  const messages = await conn.fetchEnvelopes(slice);
  messages.sort((a, b) => b.uid - a.uid);
  return { total: all.length, unseen, messages, ended: from.length <= limit };
}

const creds = { host: "imap.example.org", port: 993, user: "me@example.org", pass: "pw" };

/** A small seeded generator (mulberry32): every history can be replayed from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)] };
}

type Rng = ReturnType<typeof rng>;
const FETCH_MODES: readonly ExpungedFetch[] = ["no", "data", "omit"];

/** One random change to the mailbox, as another client or the server makes it. */
function mutate(s: FakeImapServer, r: Rng, opts: { renumber: boolean }): void {
  const box = s.boxes.get("INBOX")!;
  const roll = r.next();
  if (roll < 0.3) {
    for (let i = r.int(1, 5); i > 0; i--) s.deliver("INBOX", { seen: r.next() < 0.6 });
  } else if (roll < 0.65) {
    for (let i = r.int(1, 6); i > 0 && box.messages.length; i--) s.expunge("INBOX", r.pick(box.messages).uid);
  } else if (roll < 0.9) {
    if (box.messages.length) s.setFlag("INBOX", r.pick(box.messages).uid, r.pick(["\\Seen", "\\Flagged"]), r.next() < 0.5);
  } else if (opts.renumber && roll < 0.93) {
    s.renumber("INBOX");
  }
}

function serverFor(r: Rng): FakeImapServer {
  const s = new FakeImapServer();
  s.expungedFetch = r.pick(FETCH_MODES);
  s.addBox("INBOX", r.next() < 0.1 ? r.int(0, 3) : r.int(1, 400), { unseenEvery: r.int(2, 9), gapEvery: r.int(2, 11) });
  return s;
}

afterEach(() => setMailSocket(null));

/** The oracles below read thousands of pages; under a full parallel suite (and on a CI runner) that takes longer than the default 20 s. */
const ORACLE_TIMEOUT_MS = 90_000;

/**
 * The sample size. The default keeps each oracle near a few seconds, since it
 * runs in every desktop pre-commit hook; `ORACLE_SEEDS=<n>` runs n random
 * histories per oracle and every boundary of the sweep (the big run of the
 * plan: `ORACLE_SEEDS=400`).
 */
const BIG = Number(process.env.ORACLE_SEEDS) || 0;
const histories = (normal: number) => (BIG > 0 ? BIG : normal);
const BETWEEN = histories(100);
const MID_READ = histories(200);

describe("reading a mail list by sequence numbers (plan mail-abruf, part 2)", () => {
  it(`pages the list as the old way did, over ${BETWEEN} random histories with changes between the pages`, async () => {
    expect.hasAssertions();
    let pages = 0;
    let oldWayPages = 0;
    let quietOldWay = 0;
    for (let seed = 1; seed <= BETWEEN; seed++) {
      const r = rng(seed);
      const s = serverFor(r);
      setMailSocket(s.bridge());
      const conn = await ImapConnection.connect(creds);
      const legacy = await ImapConnection.connect(creds);
      const limit = r.int(1, 40);
      let held: number[] = [];
      for (let step = 0; step < 14; step++) {
        const changed = step > 0 && r.next() < 0.6;
        if (changed) for (let k = r.int(1, 3); k > 0; k--) mutate(s, r, { renumber: true });
        const refresh = held.length === 0 || r.next() < 0.15;
        const before = refresh ? undefined : Math.min(...held);
        const offset = refresh ? 0 : held.length;
        const from = s.counters.log.length;
        const got = await pageEnvelopes(conn, "INBOX", offset, limit, before);
        const tookOldWay = s.counters.log.slice(from).some((l) => /^UID SEARCH ALL/i.test(l));
        const want = await legacyPage(legacy, "INBOX", offset, limit, before);
        expect({ seed, step, page: got }).toEqual({ seed, step, page: want });
        pages++;
        if (tookOldWay) {
          oldWayPages++;
          if (!changed) quietOldWay++;
        }
        held = refresh ? got.messages.map((m) => m.uid) : [...held, ...got.messages.map((m) => m.uid)];
        if (!refresh && got.messages.length === 0) break;
      }
    }
    // A page with nothing changed before it never needs the old way; and the
    // old way stays the exception after changes too.
    expect(quietOldWay).toBe(0);
    expect(oldWayPages / pages).toBeLessThan(0.05);
  }, ORACLE_TIMEOUT_MS);

  it(`keeps order, no duplicates and no gaps when the mailbox changes in the middle of a read, over ${MID_READ} random histories`, async () => {
    expect.hasAssertions();
    for (let seed = 1001; seed < 1001 + MID_READ; seed++) {
      const r = rng(seed);
      const s = serverFor(r);
      // One server in five tells of an expunge where RFC 3501 says it may not.
      s.expungeAnytime = r.next() < 0.2;
      setMailSocket(s.bridge());
      const read = r.next() < 0.5 ? pageEnvelopes : legacyPage;
      const conn = await ImapConnection.connect(creds);
      const limit = r.int(1, 40);
      const first = await read(conn, "INBOX", 0, limit);
      const below = first.messages.length ? first.messages[first.messages.length - 1].uid : undefined;
      // The mailbox changes while the next page is read, once or twice, at a random command.
      const at = new Set([r.int(1, 5), r.int(1, 5)]);
      let n = 0;
      const box = s.boxes.get("INBOX")!;
      const atStart = box.messages.slice();
      const ever = new Set<FakeMessage>(atStart);
      s.beforeCommand = () => {
        if (!at.has(++n)) return;
        mutate(s, r, { renumber: false });
        for (const m of box.messages) ever.add(m);
      };
      const page = await read(conn, "INBOX", first.messages.length, limit, below);
      s.beforeCommand = null;
      const stable = new Set(atStart.filter((m) => box.messages.includes(m)));
      const candidates = [...ever].filter((m) => below === undefined || m.uid < below).sort((a, b) => b.uid - a.uid);
      const uids = page.messages.map((m) => m.uid);
      const label = { seed, way: read === pageEnvelopes ? "new" : "old", uids };
      // Newest first, nothing twice, nothing at or above the page above.
      expect(label).toEqual({ ...label, uids: [...new Set(uids)].sort((a, b) => b - a) });
      expect(uids.every((u) => below === undefined || u < below)).toBe(true);
      expect(uids.length).toBeLessThanOrEqual(limit);
      // Only messages the mailbox held during the read.
      const known = new Map(candidates.map((m) => [m.uid, m]));
      expect(uids.filter((u) => !known.has(u))).toEqual([]);
      // No gap: every message that stayed through the read, from the page
      // above down to the last row, is a row. A short page is the end of the
      // mailbox unless a message went away during the read: then the old way
      // too read fewer rows than it asked for (its UID FETCH skips the gone).
      const removed = [...ever].some((m) => !box.messages.includes(m));
      const bottom = uids.length === limit || removed ? (uids.length ? uids[uids.length - 1] : Infinity) : 0;
      const missed = candidates.filter((m) => stable.has(m) && m.uid >= bottom && !uids.includes(m.uid));
      expect({ ...label, missed: missed.map((m) => m.uid) }).toEqual({ ...label, missed: [] });
    }
  }, ORACLE_TIMEOUT_MS);

  it("reads again on a new connection after the network drops in the middle of a read", async () => {
    expect.hasAssertions();
    for (let seed = 2001; seed <= 2100; seed++) {
      const r = rng(seed);
      const s = serverFor(r);
      setMailSocket(s.bridge());
      const limit = r.int(1, 40);
      // EXAMINE, SEARCH, FETCH: a first page has three commands, a drop at any of them.
      const dropAt = r.int(1, s.boxes.get("INBOX")!.messages.length ? 3 : 2);
      const conn = await ImapConnection.connect(creds);
      let n = 0;
      s.beforeCommand = () => {
        if (++n === dropAt) s.dropOn = /./;
      };
      const outcome = await pageEnvelopes(conn, "INBOX", 0, limit).then(
        () => "read",
        () => "failed",
      );
      s.beforeCommand = null;
      s.dropOn = null;
      const again = await pageEnvelopes(await ImapConnection.connect(creds), "INBOX", 0, limit);
      const want = await legacyPage(await ImapConnection.connect(creds), "INBOX", 0, limit);
      expect({ seed, outcome, again }).toEqual({ seed, outcome: "failed", again: want });
    }
  });

  it("finds the boundary of a later page wherever the list's length puts the first look", async () => {
    expect.hasAssertions();
    // The list's row count is off when rows went away or came in since the
    // page above; every offset from 0 to the whole mailbox, with the boundary
    // anywhere, including just at the edge of a look.
    for (const gapEvery of [0, 4]) {
      const s = new FakeImapServer();
      s.addBox("INBOX", 300, { unseenEvery: 5, gapEvery: gapEvery || undefined });
      setMailSocket(s.bridge());
      const conn = await ImapConnection.connect(creds);
      const legacy = await ImapConnection.connect(creds);
      const uids = s.boxes.get("INBOX")!.messages.map((m) => m.uid);
      // The default sample takes four boundaries (inside, at the top, past the end); the big run all eight.
      const boundaries = BIG > 0 ? [uids[0], uids[1], uids[30], uids[150], uids[259], uids[260], uids[299], uids[299] + 1] : [uids[1], uids[150], uids[260], uids[299] + 1];
      for (const before of boundaries) {
        for (let offset = 0; offset <= 300; offset++) {
          const from = s.counters.log.length;
          const got = await pageEnvelopes(conn, "INBOX", offset, 5, before);
          const oldWay = s.counters.log.slice(from).some((l) => /^UID SEARCH ALL/i.test(l));
          expect({ gapEvery, before, offset, oldWay, got }).toEqual({ gapEvery, before, offset, oldWay: false, got: await legacyPage(legacy, "INBOX", offset, 5, before) });
        }
      }
    }
  }, ORACLE_TIMEOUT_MS);

  it("reads a later page in one short look, whatever the mailbox's size, also after 15 rows went away or 15 mails came", async () => {
    expect.hasAssertions();
    for (const size of [200, 5_000, 50_000]) {
      for (const moved of ["nothing", "15 of the rows deleted", "15 new mails"] as const) {
        const s = new FakeImapServer();
        s.addBox("INBOX", size, { unseenEvery: 7, gapEvery: 3 });
        setMailSocket(s.bridge());
        const conn = await ImapConnection.connect(creds);
        const first = await pageEnvelopes(conn, "INBOX", 0, 30);
        if (moved === "15 of the rows deleted") for (const m of first.messages.slice(0, 15)) s.expunge("INBOX", m.uid);
        if (moved === "15 new mails") for (let i = 0; i < 15; i++) s.deliver("INBOX");
        const from = s.counters.log.length;
        const next = await pageEnvelopes(conn, "INBOX", 30, 30, first.messages[29].uid);
        expect({ size, moved, commands: s.counters.log.slice(from).map((l) => l.split(" ")[0]) }).toEqual({ size, moved, commands: ["EXAMINE", "SEARCH", "FETCH", "FETCH"] });
        expect(next.messages.map((m) => m.uid)).toEqual(s.boxes.get("INBOX")!.messages.map((m) => m.uid).filter((u) => u < first.messages[29].uid).reverse().slice(0, 30));
      }
    }
  });
});
