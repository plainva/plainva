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
  return a.dateTs === b.dateTs && a.from === b.from && a.subject === b.subject;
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

/** As many rows as a cached list holds (both shells cache one page of 50). */
const FRESH_ROWS = 50;
