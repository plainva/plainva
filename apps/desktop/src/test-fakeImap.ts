import type { MailSocket } from "@plainva/ui/mail";

/**
 * A stateful IMAP server behind the phone's socket bridge, for tests and for
 * the fetch measurements (plan `mail-abruf`, 2026-12-18).
 *
 * It holds real mailboxes — UIDs, flags, UIDVALIDITY, UIDNEXT, mod-sequences —
 * so a test can change the mailbox between two reads (new mail, a deletion, a
 * flag, a renumbering) and the client's answer can be compared with what the
 * mailbox holds. It answers the commands the shared client sends, the way
 * RFC 3501 (and RFC 7162 for CONDSTORE) says, and it COUNTS what a read costs:
 * round trips (tagged commands), bytes each way, and reads over the bridge,
 * which on the phone are 64 KB each, base64, one native call per read.
 *
 * Not a general server: no literals from the client except APPEND, no
 * concurrency on one connection (the pool never interleaves either).
 */

export interface FakeMessage {
  uid: number;
  flags: Set<string>;
  subject: string;
  from: string;
  date: number;
  body: string;
  modseq: number;
}

export interface FakeMailbox {
  name: string;
  uidValidity: number;
  uidNext: number;
  highestModSeq: number;
  messages: FakeMessage[];
}

export interface FakeImapCounters {
  connections: number;
  logins: number;
  /** Tagged commands: one round trip each. */
  commands: number;
  /** Every command line, in order, without its tag. */
  log: string[];
  bytesToClient: number;
  bytesFromClient: number;
  /** Reads over the bridge (the phone: one native call, at most 64 KB, base64). */
  bridgeReads: number;
}

/** The phone's native read size (Android `MAX_READ`, iOS `maximumLength`). */
export const BRIDGE_READ_BYTES = 1 << 16;

const CRLF = "\r\n";

export interface FakeImapOptions {
  /** Capabilities announced (CONDSTORE off by default — not every server has it). */
  capabilities?: string[];
}

/**
 * What a FETCH by sequence number answers for a message another client
 * expunged that this connection has not been told of yet (RFC 2180 §4.1):
 * the command fails, the data comes from the server's cache, or the message
 * is left out.
 */
export type ExpungedFetch = "no" | "data" | "omit";

export class FakeImapServer {
  readonly boxes = new Map<string, FakeMailbox>();
  readonly counters: FakeImapCounters = { connections: 0, logins: 0, commands: 0, log: [], bytesToClient: 0, bytesFromClient: 0, bridgeReads: 0 };
  capabilities: string[];
  /** Called before each command is answered: a test changes the mailbox mid-read here. */
  beforeCommand: ((command: string) => void) | null = null;
  /** A command matching this fails the connection (the network drops). */
  dropOn: RegExp | null = null;
  expungedFetch: ExpungedFetch = "no";
  /** A server that breaks RFC 3501 §7.4.1 and tells of an expunge in any answer. */
  expungeAnytime = false;
  private modseq = 1;

  constructor(opts: FakeImapOptions = {}) {
    this.capabilities = opts.capabilities ?? ["IMAP4rev1", "UIDPLUS", "MOVE"];
  }

  resetCounters(): void {
    Object.assign(this.counters, { connections: 0, logins: 0, commands: 0, log: [], bytesToClient: 0, bytesFromClient: 0, bridgeReads: 0 });
  }

  addBox(name: string, count: number, opts: { uidValidity?: number; unseenEvery?: number; gapEvery?: number } = {}): FakeMailbox {
    const box: FakeMailbox = { name, uidValidity: opts.uidValidity ?? 1000, uidNext: 1, highestModSeq: 1, messages: [] };
    this.boxes.set(name, box);
    for (let i = 0; i < count; i++) {
      // Gaps in the UIDs, like a mailbox where mail was deleted over the years.
      if (opts.gapEvery && i % opts.gapEvery === 0) box.uidNext++;
      this.deliver(name, { seen: !(opts.unseenEvery && i % opts.unseenEvery === 0) });
    }
    return box;
  }

  deliver(name: string, opts: { seen?: boolean; flagged?: boolean; subject?: string } = {}): FakeMessage {
    const box = this.box(name);
    const uid = box.uidNext++;
    const flags = new Set<string>();
    if (opts.seen) flags.add("\\Seen");
    if (opts.flagged) flags.add("\\Flagged");
    const m: FakeMessage = {
      uid,
      flags,
      subject: opts.subject ?? `Message ${uid}`,
      from: `Sender ${uid % 17} <s${uid % 17}@example.org>`,
      date: Date.UTC(2026, 0, 1) + uid * 60_000,
      body: `Hello, this is message ${uid}.\r\n` + "Lorem ipsum dolor sit amet. ".repeat(60),
      modseq: this.bump(box),
    };
    box.messages.push(m);
    return m;
  }

  expunge(name: string, uid: number): void {
    const box = this.box(name);
    box.messages = box.messages.filter((m) => m.uid !== uid);
    this.bump(box);
  }

  setFlag(name: string, uid: number, flag: string, on: boolean): void {
    const box = this.box(name);
    const m = box.messages.find((x) => x.uid === uid);
    if (!m) return;
    if (on) m.flags.add(flag);
    else m.flags.delete(flag);
    m.modseq = this.bump(box);
  }

  /** The server renumbers the mailbox (a restore, a migration): every UID changes. */
  renumber(name: string): void {
    const box = this.box(name);
    box.uidValidity++;
    box.uidNext = 1;
    for (const m of box.messages) m.uid = box.uidNext++;
    this.bump(box);
  }

  private bump(box: FakeMailbox): number {
    box.highestModSeq = ++this.modseq;
    return box.highestModSeq;
  }

  private box(name: string): FakeMailbox {
    const b = this.boxes.get(name);
    if (!b) throw new Error(`no mailbox ${name}`);
    return b;
  }

  /**
   * The bridge to this server: every `open` is one new connection with its own
   * state, named by the id it answers, like the native plugin's.
   */
  bridge(): MailSocket {
    const open = new Map<string, FakeImapSocket>();
    let n = 0;
    const of = (id: string) => {
      const sock = open.get(id);
      if (!sock) throw new Error(`no connection ${id}`);
      return sock;
    };
    return {
      open: async () => {
        const id = `c${++n}`;
        const sock = new FakeImapSocket(this);
        open.set(id, sock);
        await sock.open();
        return id;
      },
      startTls: async () => {},
      write: (id, data) => of(id).write(data),
      read: (id) => of(id).read(),
      close: async (id) => {
        open.get(id)?.close();
        open.delete(id);
      },
    };
  }

  /** @internal — one command in, the full reply out. */
  answer(session: FakeSession, line: string): string | null {
    const space = line.indexOf(" ");
    if (space <= 0) return null;
    const tag = line.slice(0, space);
    const rest = line.slice(space + 1);
    this.counters.commands++;
    this.counters.log.push(rest);
    this.beforeCommand?.(rest);
    if (this.dropOn?.test(rest)) throw new Error("connection dropped");
    const ok = (text = "completed") => `${tag} OK ${text}${CRLF}`;
    const upper = rest.toUpperCase();
    if (upper === "CAPABILITY") return `* CAPABILITY ${this.capabilities.join(" ")}${CRLF}` + ok();
    if (upper.startsWith("LOGIN ")) {
      this.counters.logins++;
      return ok("logged in");
    }
    if (upper === "NOOP") return ok();
    if (upper === "LOGOUT") return `* BYE${CRLF}` + ok();
    if (upper.startsWith("ENABLE ")) return `* ENABLED ${rest.slice(7)}${CRLF}` + ok();
    if (upper.startsWith("LIST ")) {
      return [...this.boxes.keys()].map((n) => `* LIST (\\HasNoChildren) "/" "${n}"${CRLF}`).join("") + ok();
    }
    const sel = /^(EXAMINE|SELECT)\s+"([^"]*)"(\s+\(CONDSTORE\))?$/i.exec(rest);
    if (sel) {
      const box = this.boxes.get(sel[2]);
      if (!box) return `${tag} NO [NONEXISTENT] Unknown Mailbox${CRLF}`;
      session.selected = box;
      session.view = box.messages.slice();
      const condstore = this.capabilities.includes("CONDSTORE");
      return (
        `* ${box.messages.length} EXISTS${CRLF}` +
        `* 0 RECENT${CRLF}` +
        `* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)${CRLF}` +
        `* OK [UIDVALIDITY ${box.uidValidity}] UIDs valid${CRLF}` +
        `* OK [UIDNEXT ${box.uidNext}] Predicted next UID${CRLF}` +
        (condstore ? `* OK [HIGHESTMODSEQ ${box.highestModSeq}] Highest${CRLF}` : "") +
        ok(`[READ-ONLY] ${sel[1].toUpperCase()} completed`)
      );
    }
    const status = /^STATUS\s+"([^"]*)"\s+\(([^)]*)\)$/i.exec(rest);
    if (status) {
      const box = this.boxes.get(status[1]);
      if (!box) return `${tag} NO [NONEXISTENT] Unknown Mailbox${CRLF}`;
      const items = status[2].toUpperCase().split(/\s+/).filter(Boolean);
      const val = (item: string): string | null => {
        if (item === "MESSAGES") return String(box.messages.length);
        if (item === "UNSEEN") return String(box.messages.filter((x) => !x.flags.has("\\Seen")).length);
        if (item === "UIDNEXT") return String(box.uidNext);
        if (item === "UIDVALIDITY") return String(box.uidValidity);
        if (item === "HIGHESTMODSEQ" && this.capabilities.includes("CONDSTORE")) return String(box.highestModSeq);
        return null;
      };
      const parts = items.map((it) => [it, val(it)] as const).filter(([, v]) => v !== null).map(([k, v]) => `${k} ${v}`);
      return `* STATUS "${box.name}" (${parts.join(" ")})${CRLF}` + ok();
    }
    const box = session.selected;
    // RFC 3501 §7.4.1: no EXPUNGE while answering FETCH, STORE or SEARCH by
    // sequence number; this connection's numbers hold until it is told.
    const bySequence = /^(FETCH|STORE|SEARCH)\s/i.test(rest);
    const told = box ? this.tell(session, box, !bySequence || this.expungeAnytime) : "";
    const reply = this.answerSelected(session, tag, rest, ok);
    return reply === null ? null : told + reply;
  }

  /** New mail and expunges since this connection last heard, as the untagged lines it may be sent now. */
  private tell(session: FakeSession, box: FakeMailbox, mayExpunge: boolean): string {
    let out = "";
    const live = new Set(box.messages);
    const known = new Set(session.view);
    if (mayExpunge) {
      for (let seq = session.view.length; seq >= 1; seq--) {
        if (live.has(session.view[seq - 1])) continue;
        session.view.splice(seq - 1, 1);
        out += `* ${seq} EXPUNGE${CRLF}`;
      }
    }
    const arrived = box.messages.filter((m) => !known.has(m));
    if (arrived.length) {
      session.view.push(...arrived);
      out += `* ${session.view.length} EXISTS${CRLF}`;
    }
    return out;
  }

  private answerSelected(session: FakeSession, tag: string, rest: string, ok: (text?: string) => string): string | null {
    const box = session.selected;
    const view = session.view;
    const live = new Set(box?.messages ?? []);
    const search = /^(UID )?SEARCH (.*)$/i.exec(rest);
    if (search) {
      if (!box) return `${tag} BAD no mailbox selected${CRLF}`;
      const byUid = !!search[1];
      const crit = search[2].trim().toUpperCase();
      let hits = view.map((x, i) => ({ x, seq: i + 1 })).filter(({ x }) => live.has(x));
      if (crit === "UNSEEN") hits = hits.filter(({ x }) => !x.flags.has("\\Seen"));
      else if (crit === "FLAGGED") hits = hits.filter(({ x }) => x.flags.has("\\Flagged"));
      else if (crit !== "ALL") return `${tag} BAD unsupported search${CRLF}`;
      const nums = hits.map(({ x, seq }) => (byUid ? x.uid : seq));
      return `* SEARCH${nums.length ? " " + nums.join(" ") : ""}${CRLF}` + ok();
    }
    const fetch = /^(UID )?FETCH (\S+) (.*)$/i.exec(rest);
    if (fetch) {
      if (!box) return `${tag} BAD no mailbox selected${CRLF}`;
      const byUid = !!fetch[1];
      let items = fetch[3];
      let changedSince: number | null = null;
      const cs = / \(CHANGEDSINCE (\d+)\)$/i.exec(items);
      if (cs) {
        if (!this.capabilities.includes("CONDSTORE")) return `${tag} BAD CONDSTORE not enabled${CRLF}`;
        changedSince = Number(cs[1]);
        items = items.slice(0, cs.index);
      }
      const seqMax = view.length;
      const present = view.filter((m) => live.has(m));
      const uidMax = present.length ? present[present.length - 1].uid : 0;
      const set = parseSet(fetch[2], byUid ? uidMax : seqMax);
      let out = "";
      for (let i = 0; i < view.length; i++) {
        const msg = view[i];
        const key = byUid ? msg.uid : i + 1;
        if (!set(key)) continue;
        if (!live.has(msg)) {
          if (byUid || this.expungedFetch === "omit") continue;
          if (this.expungedFetch === "no") return `${tag} NO Some of the requested messages no longer exist${CRLF}`;
        }
        if (changedSince !== null && msg.modseq <= changedSince) continue;
        out += fetchLine(i + 1, msg, items, byUid, changedSince !== null || /MODSEQ/i.test(items));
      }
      return out + ok();
    }
    if (/^UID\s+STORE\s/i.test(rest)) return ok();
    return `${tag} BAD unknown command${CRLF}`;
  }
}

/** A sequence set (`1:5,7,9:*`) as a membership test, `*` meaning `max`. */
export function parseSet(text: string, max: number): (n: number) => boolean {
  const ranges = text.split(",").map((part) => {
    const [a, b] = part.split(":");
    const num = (s: string) => (s === "*" ? max : Number(s));
    const lo = num(a);
    const hi = b === undefined ? lo : num(b);
    // RFC 3501 §9: "a:b" is the same as "b:a"; and `n:*` with n above the
    // largest still names the largest.
    return [Math.min(lo, hi), Math.max(lo, hi)] as const;
  });
  return (n) => ranges.some(([lo, hi]) => n >= lo && n <= hi);
}

function fetchLine(seq: number, msg: FakeMessage, items: string, byUid: boolean, withModseq: boolean): string {
  const upper = items.toUpperCase();
  const parts: string[] = [];
  if (byUid || /\bUID\b/.test(upper)) parts.push(`UID ${msg.uid}`);
  if (/\bFLAGS\b/.test(upper)) parts.push(`FLAGS (${[...msg.flags].join(" ")})`);
  if (withModseq) parts.push(`MODSEQ (${msg.modseq})`);
  if (/\bINTERNALDATE\b/.test(upper)) parts.push(`INTERNALDATE "${imapDate(msg.date)}"`);
  if (/\bBODYSTRUCTURE\b/.test(upper)) parts.push(`BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" ${msg.body.length} 3 NIL NIL NIL)`);
  const header = /BODY\.PEEK\[HEADER\.FIELDS \(([^)]*)\)\]/i.exec(items);
  const wantsText = /BODY\.PEEK\[TEXT\]<0\.(\d+)>/i.exec(items);
  const head = parts.join(" ");
  if (!header && !wantsText) return `* ${seq} FETCH (${head})${CRLF}`;
  let line = `* ${seq} FETCH (${head}`;
  if (header) {
    const fields = header[1].toUpperCase().split(/\s+/);
    let block = "";
    if (fields.includes("SUBJECT")) block += `Subject: ${msg.subject}${CRLF}`;
    if (fields.includes("FROM")) block += `From: ${msg.from}${CRLF}`;
    if (fields.includes("DATE")) block += `Date: ${new Date(msg.date).toUTCString()}${CRLF}`;
    if (fields.includes("MESSAGE-ID")) block += `Message-ID: <m${msg.uid}@example.org>${CRLF}`;
    if (fields.includes("CONTENT-TYPE")) block += `Content-Type: text/plain; charset=utf-8${CRLF}`;
    block += CRLF;
    line += ` BODY[HEADER.FIELDS (${header[1]})] {${Buffer.byteLength(block)}}${CRLF}${block}`;
  }
  if (wantsText) {
    const text = msg.body.slice(0, Number(wantsText[1]));
    line += ` BODY[TEXT]<0> {${Buffer.byteLength(text)}}${CRLF}${text}`;
  }
  return line + `)${CRLF}`;
}

function imapDate(ts: number): string {
  const d = new Date(ts);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}-${mon}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

interface FakeSession {
  selected: FakeMailbox | null;
  /** The mailbox as this connection numbers it: what it has been told of (RFC 3501 §7.4.1). */
  view: FakeMessage[];
}

class FakeImapSocket {
  private queue: Buffer[] = [];
  private pending = "";
  private session: FakeSession = { selected: null, view: [] };
  private dead = false;

  constructor(private readonly server: FakeImapServer) {}

  async open(): Promise<void> {
    this.server.counters.connections++;
    this.push(`* OK fake IMAP ready${CRLF}`);
  }
  async write(dataBase64: string): Promise<void> {
    if (this.dead) throw new Error("connection closed");
    const bytes = Buffer.from(dataBase64, "base64");
    this.server.counters.bytesFromClient += bytes.length;
    this.pending += bytes.toString("utf8");
    let nl: number;
    while ((nl = this.pending.indexOf(CRLF)) >= 0) {
      const line = this.pending.slice(0, nl);
      this.pending = this.pending.slice(nl + 2);
      if (!line) continue;
      let reply: string | null;
      try {
        reply = this.server.answer(this.session, line);
      } catch {
        this.dead = true;
        return;
      }
      if (reply) this.push(reply);
    }
  }
  private push(text: string): void {
    const bytes = Buffer.from(text, "utf8");
    this.server.counters.bytesToClient += bytes.length;
    for (let i = 0; i < bytes.length; i += BRIDGE_READ_BYTES) this.queue.push(bytes.subarray(i, i + BRIDGE_READ_BYTES));
  }
  async read(): Promise<string> {
    this.server.counters.bridgeReads++;
    const next = this.queue.shift();
    if (next === undefined) return "";
    return next.toString("base64");
  }
  close(): void {
    this.dead = true;
  }
}

/**
 * What a read costs on a link, from the counters: one round trip per command
 * (plus the connection's own: TCP, TLS, greeting), the bytes at a bandwidth,
 * and the phone's bridge calls. A model, stated as one — the numbers it gives
 * are for comparing two ways of reading, not a stopwatch.
 */
export function modelMs(c: FakeImapCounters, link: { rttMs: number; mbit: number; bridgeCallMs?: number; connectRtts?: number }): number {
  const connectRtts = link.connectRtts ?? 3; // TCP + TLS 1.3 + greeting
  const rtts = c.commands + c.connections * connectRtts;
  const transfer = ((c.bytesToClient + c.bytesFromClient) * 8) / (link.mbit * 1000);
  const bridge = (link.bridgeCallMs ?? 0) * c.bridgeReads;
  return Math.round(rtts * link.rttMs + transfer + bridge);
}
