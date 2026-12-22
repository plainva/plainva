import type { MailSocket, MailTransport } from "@plainva/ui/mail";

/**
 * A scripted IMAP server for the actions on ONE message (plan
 * `mail-einzelaktion-epoche`): a mailbox with UIDs 7 and 8 under an epoch it
 * names (or none), and a log of every command but the login. The same file
 * recorded what the 0.9.3 client sent (`singleActionWire.0.9.3.json`).
 */
const CRLF = "\r\n";
const wire = (text: string) => Buffer.from(text, "latin1");
export const RAW = [
  "Subject: Unterlagen",
  "From: Ada <ada@example.com>",
  "Message-ID: <u@example.com>",
  'Content-Type: multipart/mixed; boundary="bnd"',
  "",
  "--bnd",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Siehe Anhang.",
  "--bnd",
  'Content-Type: application/pdf; name="a.pdf"',
  "Content-Transfer-Encoding: base64",
  'Content-Disposition: attachment; filename="a.pdf"',
  "",
  "JVBERi0=",
  "--bnd--",
].join(CRLF);

class ScriptedSocket implements MailSocket {
  private queue: Buffer[] = [];
  constructor(greeting: string, private readonly replies: (line: string) => Buffer | null) {
    this.queue.push(wire(greeting));
  }
  async open(): Promise<string> { return "s1"; }
  async startTls(): Promise<void> {}
  async write(_id: string, dataBase64: string): Promise<void> {
    const text = Buffer.from(dataBase64, "base64").toString("utf8");
    for (const line of text.split(CRLF)) {
      if (!line) continue;
      const reply = this.replies(line);
      if (reply) this.queue.push(reply);
    }
  }
  async read(): Promise<string> {
    const next = this.queue.shift();
    return next === undefined ? "" : next.toString("base64");
  }
  async close(): Promise<void> {}
}

/** A mailbox holding UIDs 7 and 8 under `epoch` (`null`: the server names none). Every command but the login is logged. */
export function playedServer(epoch: number | null) {
  const log: string[] = [];
  const held = new Set([7, 8]);
  const raw = wire(RAW);
  const socket = new ScriptedSocket("* OK ready" + CRLF, (line) => {
    const m = /^(\S+)\s+(\S+)(?:\s+(\S.*))?$/.exec(line);
    if (!m) return null;
    const [, tag, cmdRaw, args = ""] = m;
    const cmd = cmdRaw.toUpperCase();
    if (cmd !== "LOGIN" && cmd !== "AUTHENTICATE") log.push(`${cmd} ${args}`.trim());
    if (cmd === "CAPABILITY") return wire(`* CAPABILITY IMAP4rev1 MOVE UIDPLUS${CRLF}${tag} OK done${CRLF}`);
    if (cmd === "SELECT" || cmd === "EXAMINE") {
      const named = epoch === null ? "" : `* OK [UIDVALIDITY ${epoch}] .${CRLF}`;
      return wire(`* ${held.size} EXISTS${CRLF}${named}${tag} OK done${CRLF}`);
    }
    if (cmd === "UID") {
      const [verb, set = "", ...rest] = args.split(" ");
      const uids = set.split(",").map(Number).filter((n) => held.has(n));
      const v = verb.toUpperCase();
      if (v === "FETCH" && /BODY\.PEEK\[\]/i.test(rest.join(" "))) {
        if (!uids.length) return wire(`${tag} OK done${CRLF}`);
        return Buffer.concat([wire(`* 1 FETCH (UID ${uids[0]} BODY[] {${raw.length}}${CRLF}`), raw, wire(`)${CRLF}${tag} OK done${CRLF}`)]);
      }
      if (v === "FETCH") return wire(uids.map((u, i) => `* ${i + 1} FETCH (UID ${u} FLAGS (\\Seen \\Flagged))${CRLF}`).join("") + `${tag} OK done${CRLF}`);
      if (v === "MOVE" || v === "EXPUNGE") for (const u of uids) held.delete(u);
      return wire(`${tag} OK done${CRLF}`);
    }
    return wire(`${tag} OK${CRLF}`);
  });
  return { socket, log, held };
}

export const creds = { host: "imap.example.com", port: 993, user: "me@example.com", pass: "secret" };

/** Each action on one message, as the transport is asked for it. */
export const ACTIONS = ["fetchMessage", "fetchRaw", "fetchAttachment", "fetchAttachments", "setSeen", "setFlagged", "setJunk", "moveMessage", "deleteMessage"] as const;

export async function act(transport: MailTransport, which: (typeof ACTIONS)[number], uidValidity: number): Promise<string> {
  const at = { mailbox: "INBOX", uid: 7, uidValidity };
  switch (which) {
    case "fetchMessage": { const m = await transport.fetchMessage(creds, at); return `${m.subject}|${m.attachments.length}`; }
    case "fetchRaw": return String((await transport.fetchRaw(creds, at)).length);
    case "fetchAttachment": return await transport.fetchAttachment(creds, { ...at, index: 2 });
    case "fetchAttachments": return JSON.stringify(await transport.fetchAttachments!(creds, { ...at, indexes: [2] }));
    case "setSeen": await transport.setSeen(creds, { ...at, seen: true }); return "";
    case "setFlagged": await transport.setFlagged(creds, { ...at, flagged: false }); return "";
    case "setJunk": await transport.setJunk!(creds, { ...at, junk: true }); return "";
    case "moveMessage": await transport.moveMessage(creds, { ...at, target: "Trash" }); return "";
    case "deleteMessage": await transport.deleteMessage(creds, at); return "";
  }
}
