import type { MailAccountConfig } from "./mailAccounts";
import { listEnvelopes, mailRef, type MailRef } from "./mailClient";
import { MAIL_MAILBOX_CHANGED } from "./transport";
import type { MailEnvelope } from "./types";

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
 * The row an action on the message at `address` acts at (plan
 * `mail-einzelaktion-epoche`, review round 1, H1/H2).
 *
 * The rows of the list on screen (`shown`) decide; where it holds none, every
 * list the screen keeps (`held`). The open message (`open`) counts with them:
 * it acts at the epoch it was read under, also where no list holds its row
 * any more. All of them must name ONE epoch: two copies of an address with
 * different epochs are two messages under one number (a search hit read
 * before a renumbering beside the folder row read after it), and taking the
 * first would act on the other one. Then the answer is `conflict`, and the
 * action is refused. `none` is an address nothing on screen holds.
 */
export function rowAt(
  address: string,
  shown: readonly (ActionRow & { id: string })[],
  held: readonly (readonly (ActionRow & { id: string })[])[],
  open?: { address: string; row: ActionRow },
): { kind: "row"; row: ActionRow } | { kind: "none" } | { kind: "conflict" } {
  const mine = open && open.address === address ? [open.row] : [];
  let rows: ActionRow[] = shown.filter((e) => e.id === address);
  if (rows.length === 0) rows = held.flatMap((list) => list.filter((e) => e.id === address));
  rows = [...mine, ...rows];
  if (rows.length === 0) return { kind: "none" };
  const epoch = rows[0]!.uidValidity;
  return rows.every((r) => r.uidValidity === epoch) ? { kind: "row", row: rows[0]! } : { kind: "conflict" };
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
