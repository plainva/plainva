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
 * Where an action finds the epoch it acts at (plan `mail-einzelaktion-epoche`,
 * review rounds 1 and 2). One rule for both shells, `rowAt`: the rows on
 * screen and the open message, at the epoch an address was picked under; a
 * list behind them is never asked. A list read anew drops what was read under
 * another epoch, from the screen and from the selection.
 */
describe("where both shells find the epoch an action acts at", () => {
  const view = read("apps/desktop/src/components/mail/MailView.tsx");
  const list = read("apps/mobile/src/screens/MailListScreen.tsx");

  it("desktop: looks the row up in one place, `rowAt`, on the rows on screen, with the pick", () => {
    expect(view).toMatch(/const heldRow = useStableHandler\([^]*?rowAt\(\s*address,\s*shownRows\(\),/);
    expect(view.match(/heldRow\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(view).toContain("const at = heldRow(openId, false);");
    expect(view).toContain("const at = heldRow(addressed);");
    expect(view).toContain("withOpen && selectedId && message ? { address: selectedId, row: message } : undefined");
    expect(view).toContain("withOpen ? pickFor(address) : undefined");
    // No list behind the one on screen is asked.
    expect(view).not.toMatch(/rowAt\([^)]*\[unifiedEnvelopes, envelopes/);
    // The selection and the row's menu keep where they were picked.
    expect(view).toContain("picksRef.current = pickRows(picksRef.current, selectedIds, shownRows())");
    expect(view.match(/openCtxMenu\(/g)?.length).toBe(4);
    expect(view).not.toMatch(/setCtxMenu\(\{ id:/);
  });

  it("desktop: drops rows, picks and the open message of another epoch when the folder's first page was read anew", () => {
    expect(view).toContain("if (offset === 0) dropOtherEpoch(place, page.messages);");
    expect(view).toMatch(/const dropOtherEpoch = useStableHandler\([^]*?otherEpoch\(place, fresh\)[^]*?setSelectedIds\([^]*?msgSeq\.current\+\+/);
  });

  it("phone: acts at the rows on screen, under the pick, through the same rule", () => {
    expect(list).toContain("const own = shownSource({ unified, unifiedRows, rows, searchRows, flaggedRows });");
    expect(list).toContain("rowPicked(id, shownRows, pick)");
    // What the bar acts on and counts as acting is that rule's answer, also
    // for a picked row the list on screen does not show now (review round 3).
    expect(list).toContain("const chosen = selection ? [...selection].map((id) => pickedRow(id, pickOfSelected(id)))");
    expect(list).toContain("picksRef.current = pickRows(picksRef.current, selection ?? [], shownRef.current)");
    // The row sheet and the selection resolve through it, not through a map of every list.
    expect(list).toContain("const m = pickedRow(rowSheet, sheetPick);");
    expect(list).toContain("pick: pickOf(rowSheet, shownRows)");
    expect(list).toContain("const row = pickedRow(selectionId, pickOfSelected(selectionId))!;");
    expect(list).not.toMatch(/for \(const m of flaggedRows \?\? \[\]\) out\.set/);
  });

  it("leaves no picked message out in silence: what no row acts at is reported, row by row (review round 3)", () => {
    // Phone: the bar, Delete outside the trash and Spam all report what they refuse.
    expect(list).toContain("report.push(...refusedPicks(all));");
    expect(list).toContain("inTrash ? undefined : [...(selection ?? [])].filter((id) => { const m = pickedRow(id, pickOfSelected(id)); return !m || originOf(m).box !== trash; }),");
    expect(list).toContain("const refused = refusedPicks(selection ?? []);");
    // Desktop: Spam on a selection reports a refused message instead of ending in one toast.
    expect(view).toContain('const refusedHere = g.uids.filter((uid) => heldRow(addressOf(uid)).kind !== "row");');
    expect(view).toContain("const result = await applyJunk(uids.map(");
    // A closed context menu leaves no pick behind (F14).
    expect(view).toContain("onClose={() => { ctxPickRef.current = null; setCtxMenu(null); }}");
  });

  it("phone: Sent stands on screen only where conversations are drawn (F13)", () => {
    expect(list).toContain("threadMode && !attachmentsOnly && searchRows === null && flaggedRows === null ? [...own, ...sentRows] : own");
  });

  it("phone: a change of folder or account lets the selection go, as on the desktop", () => {
    // One line to take back (review round 3, item 3): the first statement of `leaveList`.
    expect(list).toMatch(/const leaveList = \(\) => \{\s*\/\/[^\n]*\n\s*setSelection\(null\);/);
    const leaving = list.match(/leaveList\(\);/g)?.length ?? 0;
    expect(leaving).toBeGreaterThanOrEqual(2);
  });

  it("phone: drops rows, picks and the sheet of another epoch after a reread", () => {
    expect(list).toContain("dropOtherEpoch({ accountId: account.id, mailbox }, page.messages);");
    expect(list).toMatch(/const dropOtherEpoch = useStableHandler\([^]*?otherEpoch\(place, fresh\)[^]*?setSelection\(/);
  });

  it("shows a mail failure on the phone in the core's words, never the raw code", () => {
    expect(list).not.toMatch(/toast\.error\(errorText\(e\)\)/);
  });
});
