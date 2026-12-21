import type { MailAccountConfig } from "./mailAccounts";
import { listEnvelopes, mailRef, type MailRef } from "./mailClient";
import { MAIL_MAILBOX_CHANGED } from "./transport";
import type { MailEnvelope } from "./types";
import { parseUnifiedId } from "./unified";

/**
 * Whether two rows of the same folder and number are the same message (plan
 * `mail-einzelaktion-epoche`). The same UID alone proves nothing: across a
 * renumbering it names another message. Proof is the same `Message-ID`; where
 * one of the two has none (a copy cached before the field was kept), the
 * date, the sender and the subject together.
 */
export function sameMessage(
  a: Pick<MailEnvelope, "messageId" | "dateTs" | "from" | "subject">,
  b: Pick<MailEnvelope, "messageId" | "dateTs" | "from" | "subject">,
): boolean {
  if (a.messageId && b.messageId) return a.messageId === b.messageId;
  // A message without these header lines reads as date 0 and an empty sender
  // and subject, in the copy and fresh alike: two such messages would be "the
  // same" whatever they are. Without anything to compare nothing is proven.
  // (Two messages that share a `Message-ID` still count as one: a named limit.)
  if (!(a.dateTs > 0) && !a.from && !a.subject) return false;
  return a.dateTs === b.dateTs && a.from === b.from && a.subject === b.subject;
}

/**
 * Where a row was picked (plan `mail-einzelaktion-epoche`, review round 2,
 * H3/H4): the epoch of the row that was ticked, held or right-clicked, or
 * `null` where the list on screen held no row at that address then. A pick is
 * an address WITH its epoch: a renumbering gives the number to another
 * message, and the pick must not move along to it.
 */
export type RowPick = { uidValidity: number | undefined } | null;
/** The picks of a selection, by address. */
export type RowPicks = ReadonlyMap<string, RowPick>;

/** The pick of `address` on the list on screen now. */
export function pickOf(address: string, shown: readonly (ActionRow & { id: string })[]): RowPick {
  const row = shown.find((e) => e.id === address);
  return row ? { uidValidity: row.uidValidity } : null;
}

/**
 * The picks of `selected`: an address picked before keeps the epoch it was
 * picked under, one picked now takes its row's on the list on screen
 * (`pickOf`), and one no longer selected leaves.
 */
export function pickRows(prev: RowPicks, selected: Iterable<string>, shown: readonly (ActionRow & { id: string })[]): Map<string, RowPick> {
  const out = new Map<string, RowPick>();
  for (const address of selected) out.set(address, prev.has(address) ? prev.get(address)! : pickOf(address, shown));
  return out;
}

/**
 * The row an action on the message at `address` acts at (plan
 * `mail-einzelaktion-epoche`, review rounds 1 and 2) — one rule for both
 * shells.
 *
 * Only the list on screen (`shown`) and the open message (`open`) count: a
 * list behind it (the folder behind a search, the starred list behind a hit)
 * is never asked, since its row at the same address can be another message.
 * All rows found must name ONE epoch, and where the address was picked
 * (`pick`, from a selection, a row's sheet or menu) it must be the epoch it
 * was picked under. Anything else is `conflict`, and the action is refused —
 * also a picked address the list on screen no longer holds. `none` is an
 * address that is neither on screen, open nor picked.
 */
export function rowAt(
  address: string,
  shown: readonly (ActionRow & { id: string })[],
  open?: { address: string; row: ActionRow },
  pick?: RowPick,
): { kind: "row"; row: ActionRow } | { kind: "none" } | { kind: "conflict" } {
  if (pick === null) return { kind: "conflict" };
  const rows: ActionRow[] = [...(open && open.address === address ? [open.row] : []), ...shown.filter((e) => e.id === address)];
  if (rows.length === 0) return pick ? { kind: "conflict" } : { kind: "none" };
  const epoch = rows[0]!.uidValidity;
  if (pick && pick.uidValidity !== epoch) return { kind: "conflict" };
  return rows.every((r) => r.uidValidity === epoch) ? { kind: "row", row: rows[0]! } : { kind: "conflict" };
}

/**
 * After the folder at `place` was read anew from the top (`fresh`): which rows
 * of that folder name a message by a number read under another epoch — search
 * hits, starred rows, the open message, picks. They leave the screen and the
 * selection, so "please reload" leads somewhere and no action reaches the
 * message that now carries the number. `null` where the folder names no epoch
 * (Graph, or nothing read): then nothing is stale.
 */
export function otherEpoch(
  place: { accountId: string; mailbox: string },
  fresh: readonly Pick<MailEnvelope, "uidValidity">[],
): ((id: string, uidValidity: number | undefined) => boolean) | null {
  const epoch = fresh.find((e) => Number.isInteger(e.uidValidity))?.uidValidity;
  if (epoch === undefined) return null;
  return (id, uidValidity) => {
    const at = parseUnifiedId(id);
    return !!at && at.accountId === place.accountId && at.mailbox === place.mailbox && uidValidity !== epoch;
  };
}

/** What an action knows of the row it acts on. */
export type ActionRow = Pick<MailEnvelope, "uidValidity" | "messageId" | "dateTs" | "from" | "subject">;

/**
 * The reference an action on one message takes (plan `mail-einzelaktion-epoche`).
 *
 * `row` is the row the screen holds for it, `uid` its number in `mailbox`. A
 * row that names its epoch acts at it. A row without one is a copy this device
 * cached before the epoch was kept with it: it never acts on the network by
 * itself. The action reads the newest page of the folder first (`reread`; its
 * error is the action's, so an action without a network fails as it always
 * did) and acts on the row read there under the same number only where that is
 * proven to be the same message (`sameMessage`). Anything else, and a message
 * the screen holds no row for, is refused with `MAIL_MAILBOX_CHANGED`,
 * touching nothing.
 */
export async function actionRef(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  uid: string,
  row: ActionRow | undefined,
  reread: () => Promise<ActionRow | undefined> = () => freshRow(vaultPath, account, mailbox, uid),
): Promise<MailRef> {
  if (!row) throw new Error(MAIL_MAILBOX_CHANGED);
  const ref = mailRef(account, uid, row.uidValidity);
  if (ref) return ref;
  const after = await reread();
  const fresh = after ? mailRef(account, uid, after.uidValidity) : null;
  if (!after || !fresh || !sameMessage(row, after)) throw new Error(MAIL_MAILBOX_CHANGED);
  return fresh;
}

/** The row the newest page of `mailbox` lists under `uid` now, if any. */
export async function freshRow(vaultPath: string, account: MailAccountConfig, mailbox: string, uid: string): Promise<MailEnvelope | undefined> {
  const page = await listEnvelopes(vaultPath, account, mailbox, 0, FRESH_ROWS);
  return page.messages.find((m) => m.id === uid);
}

/**
 * As many rows as a list shows from its cache: both shells start warm with the
 * newest 50 stored rows (`cachedEnvelopes(…, 50)`), and only those can be a
 * copy without an epoch, until the first read over the network replaces them.
 * A reread stores up to 500 rows, every one with its epoch.
 */
const FRESH_ROWS = 50;
