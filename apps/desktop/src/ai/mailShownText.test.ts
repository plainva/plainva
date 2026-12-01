import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DIRECTION_STEERING_CLASS, withoutDirectionSteering } from "@plainva/core";
import { stripInvisible } from "@plainva/core/ai";

/**
 * A mail's text outside its HTML part is shown and read the same way (plan Umsetzung 0.9.x, B7; review B7-13, S-3,
 * the maintainer's decision of 2026-12-01): every reader of the mail client and of the offline copy hands the subject,
 * sender, recipients, opening words, file names and plain text on without a character that steers direction, to both
 * shells' screens and to the assistant's tools alike. The gate shows on screen what that means
 * (`e2e/mailFieldsOrder.spec.ts`); this pins the one way there.
 */
vi.mock("../../../../packages/ui/src/mail/mailCredentials", () => ({
  withMailCredentials: async (_vault: string, _account: unknown, operation: (creds: unknown) => Promise<unknown>) => operation({ host: "imap.example.org", port: 993, user: "a@example.org", pass: "x" }),
  mailCredentials: async () => ({ host: "imap.example.org", port: 993, user: "a@example.org", pass: "x" }),
}));
vi.mock("../../../../packages/ui/src/mail/mailAccounts", async (original) => ({
  ...(await original<object>()),
  markMailAccountFetched: async () => undefined,
}));

const { fetchMessage, listEnvelopes, listFlaggedEnvelopes, searchEnvelopes, setMailPlatform, cachedEnvelopes, cachedMessage } = await import("@plainva/ui/mail");

// Built at run time: a steering character is never written into a source file as itself.
const RLO = String.fromCharCode(0x202e);
const LRO = String.fromCharCode(0x202d);
const RLE = String.fromCharCode(0x202b);
const PDF = String.fromCharCode(0x202c);
const RLI = String.fromCharCode(0x2067);
const PDI = String.fromCharCode(0x2069);
const RLM = String.fromCharCode(0x200f);
const ALM = String.fromCharCode(0x061c);
const ZWJ = String.fromCharCode(0x200d);
const SHY = String.fromCharCode(0xad);
const steered = (text: string) => `${RLO}${text}${PDF} ${LRO}${RLE}x${PDF}${PDF} ${RLI}y${PDI} 1${RLM} 2${ALM}`;
const STEERING = new RegExp(`[${DIRECTION_STEERING_CLASS}]`, "u");

const rawEnvelope = { uid: 7, uidValidity: 1, subject: steered("cod.exe"), from: steered("Dana <d@example.org>"), dateTs: 1, seen: false, flagged: false, preview: steered("open me") };
const rawMessage = {
  uid: 7,
  subject: steered("cod.exe"),
  from: steered("Dana <d@example.org>"),
  to: steered("Bo <b@example.org>"),
  dateTs: 1,
  text: steered("plain"),
  html: null,
  attachments: [{ index: 0, name: steered("fdp.exe"), mime: "application/pdf", size: 1 }],
};

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourcesUnder(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function fieldsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(fieldsOf);
  if (value && typeof value === "object") return Object.values(value).flatMap(fieldsOf);
  return [];
}

const ACCOUNT = { id: "m1", label: "a", host: "imap.example.org", port: 993, user: "a@example.org" } as never;

beforeEach(() => {
  setMailPlatform({
    transport: {
      listEnvelopes: async () => ({ total: 1, unseen: 1, messages: [rawEnvelope] }),
      fetchMessage: async () => rawMessage,
      searchEnvelopes: async () => [rawEnvelope],
      listFlaggedEnvelopes: async () => [rawEnvelope],
    },
  } as never);
});

describe("the one definition of what steers a direction", () => {
  it("is exactly the marks, embeddings, overrides and isolates with their ends", () => {
    const all: number[] = [];
    for (let code = 0; code <= 0xffff; code++) if (STEERING.test(String.fromCharCode(code))) all.push(code);
    expect(all.map((code) => code.toString(16))).toEqual(["61c", "200e", "200f", "202a", "202b", "202c", "202d", "202e", "2066", "2067", "2068", "2069"]);
  });

  it("is removed on both sides: what the app shows without it, the assistant's fence removes too — never one side alone", () => {
    for (const code of [0x61c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
      const text = `a${String.fromCharCode(code)}b`;
      expect([withoutDirectionSteering(text), stripInvisible(text).text]).toEqual(["ab", "ab"]);
    }
  });

  it("leaves every other character drawn as it was: joiners, soft hyphens, right-to-left letters and digits", () => {
    const ordinary = `שלום 10:30 ${ZWJ}مرحبا ٣٢ می${String.fromCharCode(0x200c)}خواهم co${SHY}operate`;
    expect(withoutDirectionSteering(ordinary)).toBe(ordinary);
  });
});

describe("every reader of the mail client and of the offline copy (review B7-13, S-3)", () => {
  it("hands on no character that steers direction, in any field", async () => {
    const read = [
      await listEnvelopes("/v", ACCOUNT, "INBOX", 0, 10),
      await fetchMessage("/v", ACCOUNT, "INBOX", "7"),
      await searchEnvelopes("/v", ACCOUNT, "INBOX", "x"),
      await listFlaggedEnvelopes("/v", ACCOUNT, "INBOX"),
    ];
    const fields = fieldsOf(read);
    expect(fields.filter((field) => STEERING.test(field))).toEqual([]);
    const message = read[1] as { subject: string; to: string; text: string; attachments: { name: string }[] };
    expect([message.subject, message.to, message.text, message.attachments[0]!.name]).toEqual(["cod.exe x y 1 2", "Bo <b@example.org> x y 1 2", "plain x y 1 2", "fdp.exe x y 1 2"]);
  });

  it("reads an offline copy written before as it is shown now", async () => {
    const db = {
      execute: async () => undefined,
      query: async (sql: string) =>
        sql.includes("mail_envelopes")
          ? [{ id: "7", subject: rawEnvelope.subject, sender: rawEnvelope.from, date_ts: 1, seen: 0, flagged: 0, preview: rawEnvelope.preview, thread_id: null, message_id: null, in_reply_to: null, refs: null }]
          : [{ payload: JSON.stringify({ format: 2, message: { ...rawMessage, id: "7" } }) }],
    } as never;
    const envelopes = await cachedEnvelopes(db, "m1", "INBOX", 10);
    expect(fieldsOf(envelopes).filter((field) => STEERING.test(field))).toEqual([]);
    expect(envelopes[0]!.subject).toBe("cod.exe x y 1 2");
    const body = await cachedMessage(db, "m1", "INBOX", "7");
    expect(body?.subject).toBe("cod.exe x y 1 2");
    expect(fieldsOf(body).filter((field) => STEERING.test(field))).toEqual([]);
  });

  it("is the only way out of the client: every exported reader of a message or a list goes through `shownMail.ts`", () => {
    const ROOT = resolve(__dirname, "../../../../packages/ui/src/mail");
    const client = readFileSync(`${ROOT}/mailClient.ts`, "utf8");
    const readers = ["listEnvelopes", "fetchMessage", "searchEnvelopes", "listFlaggedEnvelopes"];
    for (const name of readers) {
      const body = client.slice(client.indexOf(`export async function ${name}(`));
      const end = body.indexOf("\n}\n");
      const own = body.slice(0, end);
      for (const line of own.split("\n").filter((l) => /\breturn\b/.test(l))) expect(line, `${name}: ${line.trim()}`).toMatch(/shown(Envelope|EnvelopePage|Message)/);
    }
    // No module but the client asks a backend for messages or lists.
    const asked = /mailTransport\(\)\.(listEnvelopes|fetchMessage|searchEnvelopes|listFlaggedEnvelopes)|graph(ListEnvelopes|FetchMessage|SearchEnvelopes|ListFlaggedEnvelopes)\(/;
    const cache = readFileSync(`${ROOT}/mailCache.ts`, "utf8");
    expect(cache).toMatch(/shownEnvelope\(\{/);
    expect(cache).toMatch(/shownMessage\(stored\.message\)/);
    const askers = [`${ROOT}/..`, resolve(__dirname, "../../src"), resolve(__dirname, "../../../mobile/src")].flatMap((dir) => sourcesUnder(dir)).filter((file) => !file.endsWith("/mail/mailClient.ts") && !file.endsWith("/mail/graphMail.ts") && asked.test(readFileSync(file, "utf8")));
    expect(askers).toEqual([]);
  });
});
