import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices } from "@plainva/ui";
import {
  deleteMessagePermanently,
  fetchMessage,
  fetchRawMessage,
  moveMessage,
  setMailPlatform,
  setMessageFlagged,
  setMessageJunk,
  setMessageSeen,
  type MailAccountConfig,
  type MailTransport,
} from "@plainva/ui/mail";

/**
 * Every action on one IMAP message hands the transport the epoch of the
 * reference it was given (plan `mail-einzelaktion-epoche`): the transport
 * checks it against the folder's UIDVALIDITY before the UID command, so an
 * action that dropped or guessed it would act on whichever message carries
 * that number now. A mutant passing 0 for `setSeen` survived every other test.
 */

const account: MailAccountConfig = { id: "mail", label: "Mail", user: "person@example.test", host: "imap.example.test", port: 993 };
const ref = { id: "7", uidValidity: 42 };
const asked: Array<{ call: string; args: Record<string, unknown> }> = [];

function record(call: string, answer: unknown = undefined) {
  return vi.fn(async (_creds: unknown, args: Record<string, unknown>) => {
    asked.push({ call, args });
    return answer;
  });
}

beforeEach(() => {
  asked.length = 0;
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: {
      readSecret: async <T,>() => ({ pass: "secret" }) as T,
      writeSecret: async () => {},
      removeSecret: async () => {},
    },
    openExternal: async () => {},
  });
  setMailPlatform({
    transport: {
      setSeen: record("setSeen"),
      setFlagged: record("setFlagged"),
      setJunk: record("setJunk"),
      deleteMessage: record("deleteMessage"),
      moveMessage: record("moveMessage"),
      fetchRaw: record("fetchRaw", ""),
      fetchMessage: record("fetchMessage", { uid: 7, subject: "", from: "", to: "", dateTs: 0, text: "", html: null, attachments: [] }),
    } as unknown as MailTransport,
    http: { api: fetch, token: fetch },
  });
});

describe("an action on one IMAP message", () => {
  it("hands the transport the epoch of its reference, every action", async () => {
    await setMessageSeen("v", account, "INBOX", ref, true);
    await setMessageFlagged("v", account, "INBOX", ref, true);
    await setMessageJunk("v", account, "INBOX", ref, true);
    await deleteMessagePermanently("v", account, "INBOX", ref);
    await moveMessage("v", account, "INBOX", ref, "Archive");
    await fetchRawMessage("v", account, "INBOX", ref);
    await fetchMessage("v", account, "INBOX", ref);
    expect(asked.map((a) => a.call)).toEqual(["setSeen", "setFlagged", "setJunk", "deleteMessage", "moveMessage", "fetchRaw", "fetchMessage"]);
    for (const { call, args } of asked) expect({ call, uid: args.uid, uidValidity: args.uidValidity, mailbox: args.mailbox }).toEqual({ call, uid: 7, uidValidity: 42, mailbox: "INBOX" });
  });

  it("hands on the epoch 0 of a server that names none, not something else", async () => {
    await setMessageSeen("v", account, "INBOX", { id: "7", uidValidity: 0 }, false);
    await moveMessage("v", account, "INBOX", { id: "7", uidValidity: 0 }, "Archive");
    expect(asked.map((a) => a.args.uidValidity)).toEqual([0, 0]);
  });
});
