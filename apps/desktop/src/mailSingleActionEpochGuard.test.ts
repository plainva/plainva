// @vitest-environment node
/**
 * Every action on ONE message names the epoch its UID was read under (plan
 * `mail-einzelaktion-epoche`, 2026-12-21). A UID names a message only within
 * its UIDVALIDITY: after a renumbering the same number is another message, and
 * an action that does not compare the two acts on a stranger's mail.
 *
 * The epoch is required at the type, on both transports: the phone's TS
 * transport (`MailTransport` in `packages/ui/src/mail/transport.ts`) and the
 * desktop's Tauri commands (`mail_imap.rs`). A new action that takes a UID and
 * no epoch fails here until it takes one or stands below with its reason.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** Transport methods that take a UID and no epoch, each with why that is safe. */
const TS_WITHOUT_EPOCH: Record<string, string> = {
  // `beforeUid` only bounds a list read; nothing is done to that message.
  listEnvelopes: "reads a list, acts on no message",
};

/** Tauri commands that take a UID and no epoch, each with why that is safe. */
const RUST_WITHOUT_EPOCH: Record<string, string> = {
  mail_list_envelopes: "`before_uid` only bounds a list read; acts on no message",
};

/** The methods of `MailTransport` with the text of their argument type. */
function transportMethods(): Array<{ name: string; args: string }> {
  const source = read("packages/ui/src/mail/transport.ts");
  const start = source.indexOf("export interface MailTransport {");
  expect(start).toBeGreaterThan(-1);
  let depth = 0;
  let end = start;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = source.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const methods: Array<{ name: string; args: string }> = [];
  for (const m of body.matchAll(/^\s*(\w+)\??\(\s*creds: ImapCreds,\s*args: ([^)]*?)\s*,?\s*\)\s*:/gm)) methods.push({ name: m[1]!, args: m[2]! });
  return methods;
}

/** The Tauri commands of the IMAP module with their parameter lists. */
function rustCommands(): Array<{ name: string; params: string }> {
  const source = read("apps/desktop/src-tauri/src/mail_imap.rs");
  return [...source.matchAll(/#\[tauri::command\][^{]*?pub async fn (\w+)\(([^)]*)\)/g)].map((m) => ({ name: m[1]!, params: m[2]! }));
}

describe("every action on one message takes its epoch", () => {
  it("on the phone's transport: a method with a UID requires `uidValidity: number`", () => {
    const methods = transportMethods();
    // The parse found the interface's methods, not nothing.
    expect(methods.map((m) => m.name)).toEqual(expect.arrayContaining(["fetchMessage", "setSeen", "moveMessage", "deleteMessage", "listEnvelopes"]));
    const missing = methods
      .filter((m) => /\buids?\??:/.test(m.args) && !/\buidValidity: number\b/.test(m.args) && !(m.name in TS_WITHOUT_EPOCH))
      .map((m) => m.name);
    expect(missing).toEqual([]);
    // The bulk action names its arguments by type.
    expect(read("packages/ui/src/mail/bulkActions.ts")).toMatch(/interface ImapBulkArgs \{[^}]*\buidValidity: number;/);
  });

  it("on the desktop's commands: a command with a UID requires `uid_validity: u32`", () => {
    const commands = rustCommands();
    expect(commands.map((c) => c.name)).toEqual(expect.arrayContaining(["mail_fetch_message", "mail_set_seen", "mail_move_message", "mail_bulk_action"]));
    const missing = commands
      .filter((c) => /\b(uid|uids|before_uid)\s*:/.test(c.params) && !/\buid_validity: u32\b/.test(c.params) && !(c.name in RUST_WITHOUT_EPOCH))
      .map((c) => c.name);
    expect(missing).toEqual([]);
  });

  it("names a reason for every exception, and none for a method that is gone", () => {
    const names = new Set(transportMethods().map((m) => m.name));
    for (const [name, why] of Object.entries(TS_WITHOUT_EPOCH)) {
      expect(names.has(name), name).toBe(true);
      expect(why.length, name).toBeGreaterThan(10);
    }
    const commands = new Set(rustCommands().map((c) => c.name));
    for (const [name, why] of Object.entries(RUST_WITHOUT_EPOCH)) {
      expect(commands.has(name), name).toBe(true);
      expect(why.length, name).toBeGreaterThan(10);
    }
  });

  it("checks the epoch before the UID command, in the session that sends it", () => {
    // The phone: every single action compares after SELECT/EXAMINE, before
    // the UID command (`sameEpoch` in socketTransport.ts).
    const phone = read("packages/ui/src/mail/net/socketTransport.ts");
    for (const name of ["fetchMessage", "fetchRaw", "fetchAttachment", "fetchAttachments", "setSeen", "setFlagged", "moveMessage", "setJunk"]) {
      const at = phone.indexOf(`${name}:`);
      expect(at, name).toBeGreaterThan(-1);
      const body = phone.slice(at, phone.indexOf("}),", at));
      expect(body, name).toMatch(/sameEpoch\(args\.uidValidity, /);
      const check = body.indexOf("sameEpoch(");
      const command = body.search(/c\.(fetchMessage|fetchRaw|fetchAttachments|fetchAttachment|setFlags|store|move|setSeen|setFlagged|setJunk|uid)\w*\(/);
      expect(command, name).toBeGreaterThan(check);
    }
    // The desktop: the commands go through `write_one`/`read_one`/`bulk_in`,
    // which compare right after SELECT/EXAMINE.
    const desktop = read("apps/desktop/src-tauri/src/mail_imap.rs");
    for (const fn of ["fn write_one", "fn read_one", "fn bulk_in"]) {
      const at = desktop.indexOf(fn);
      expect(at, fn).toBeGreaterThan(-1);
      const body = desktop.slice(at, desktop.indexOf("\n}\n", at));
      const opened = body.search(/session\.(select|examine)\(/);
      const compared = body.indexOf("same_epoch(uid_validity, selected.uid_validity)");
      const uidCommand = body.search(/session\.uid_|fetch_raw\(|uid_flags\(/);
      expect(opened, fn).toBeGreaterThan(-1);
      expect(compared, fn).toBeGreaterThan(opened);
      expect(uidCommand, fn).toBeGreaterThan(compared);
    }
  });
});

/**
 * Where an action finds the epoch it acts at (review round 1, H1/H2). On the
 * desktop one rule decides, `rowAt`: the list on screen, else every list kept,
 * the open message with them, and nothing where two copies of one address
 * disagree. A second lookup ("the first row with this address wins") took the
 * epoch of another message under the same number. A list read anew drops what
 * was read under another epoch, so "please reload" leads somewhere.
 */
describe("where the desktop finds the epoch an action acts at", () => {
  const view = read("apps/desktop/src/components/mail/MailView.tsx");

  it("looks the row up in one place, `rowAt`, for single actions, opening and bulk actions alike", () => {
    expect(view).toMatch(/const heldRow = useStableHandler\([^]*?rowAt\(/);
    expect(view.match(/heldRow\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(view).toContain("const at = heldRow(openId, false);");
    // Opening and single actions refuse a conflict; bulk actions get no epoch for it.
    expect(view.match(/if \(at\.kind === "conflict"\)/g)?.length).toBe(2);
    expect(view).toContain("const at = heldRow(addressed);");
    // The open message counts with the lists.
    expect(view).toContain("withOpen && selectedId && message ? { address: selectedId, row: message } : undefined");
    // No second lookup over the lists by address.
    expect(view).not.toMatch(/\.\.\.\(searchResults \?\? \[\]\), \.\.\.\(flaggedResults \?\? \[\]\)\]\.find/);
    expect(view).not.toMatch(/held\.find\(e => e\.id === addressed\)/);
  });

  it("drops rows of another epoch when the folder's first page was read anew", () => {
    expect(view).toContain("if (offset === 0) dropOtherEpoch(place, page.messages);");
  });

  it("shows a mail failure on the phone in the core's words, never the raw code", () => {
    const list = read("apps/mobile/src/screens/MailListScreen.tsx");
    expect(list).not.toMatch(/toast\.error\(errorText\(e\)\)/);
  });
});
