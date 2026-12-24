import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAIL_MAILBOX_CHANGED, createSocketMailTransport, releaseSocketSessions, setMailSocket } from "@plainva/ui/mail";
import { ACTIONS, act, playedServer } from "./test-singleActionServer";
import OLD_WIRE from "./singleActionWire.0.9.3.json";

/**
 * Every action on ONE message checks the epoch its UID was read under, on the
 * phone's IMAP client (plan `mail-einzelaktion-epoche`). The desktop's Rust
 * commands hold the same in `mail_imap.rs` (`single_action_tests`).
 *
 * A UID names a message only within its UIDVALIDITY: after a renumbering the
 * same number is another message. The bulk action checked that since 0.9.0;
 * the single actions did not, so "delete", "move", "star", "read", "save the
 * file" could reach a stranger's message.
 */

const fresh = (epoch: number | null) => {
  const server = playedServer(epoch);
  setMailSocket(server.socket);
  return { server, transport: createSocketMailTransport() };
};

/** A command that names the message by its number. */
const namesAUid = (command: string) => /^UID /i.test(command);

describe("an action on one message at its epoch", () => {
  beforeEach(async () => {
    await releaseSocketSessions();
  });
  afterEach(async () => {
    await releaseSocketSessions();
    setMailSocket(null);
  });

  it("sends at an unchanged epoch what the 0.9.3 client sent, and answers the same", async () => {
    // The wire of the 0.9.3 client was recorded against this same server
    // (`test-singleActionServer.ts`); the check adds no command of its own.
    expect.hasAssertions();
    for (const which of ACTIONS) {
      await releaseSocketSessions();
      const { server, transport } = fresh(42);
      const result = await act(transport, which, 42);
      await releaseSocketSessions();
      expect({ result, log: server.log, held: [...server.held] }, which).toEqual(OLD_WIRE[which]);
    }
  });

  it("is refused after a renumbering, sends no UID command, and touches nothing", async () => {
    expect.hasAssertions();
    for (const which of ACTIONS) {
      await releaseSocketSessions();
      // Read at 42; the server has renumbered the mailbox to 43 since.
      const { server, transport } = fresh(43);
      await expect(act(transport, which, 42), which).rejects.toThrow(MAIL_MAILBOX_CHANGED);
      expect(server.log.filter(namesAUid), which).toEqual([]);
      expect([...server.held], which).toEqual([7, 8]);
    }
  });

  it("takes a server that names no epoch as epoch 0, compared like any other", async () => {
    // RFC 3501 never uses 0; both clients read "names none" as 0. A message
    // read there carries 0, and acts at 0 — and only there (a named limit:
    // such a server cannot say that it renumbered).
    expect.hasAssertions();
    for (const which of ACTIONS) {
      await releaseSocketSessions();
      const at0 = fresh(null);
      await expect(act(at0.transport, which, 0), which).resolves.toBeTypeOf("string");
      await releaseSocketSessions();
      const at42 = fresh(null);
      await expect(act(at42.transport, which, 42), which).rejects.toThrow(MAIL_MAILBOX_CHANGED);
      expect(at42.server.log.filter(namesAUid), which).toEqual([]);
    }
    await releaseSocketSessions();
    const { transport } = fresh(null);
    expect((await transport.fetchMessage({ host: "imap.example.com", port: 993, user: "me@example.com", pass: "secret" }, { mailbox: "INBOX", uid: 7, uidValidity: 0 })).uidValidity).toBe(0);
  });
});
