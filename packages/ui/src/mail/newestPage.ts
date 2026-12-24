import type { MailEnvelopePage, MailListBelow } from "./types";
import { parseUnifiedId, uidOf } from "./unified";

/**
 * The most rows a folder read again on screen asks for in one request
 * (review of the mail fetch follow-up, round 1, N4 `mail-neulesen-scrollstelle`).
 * Graph takes `$top` up to 1000 for messages; an IMAP page is one FETCH over a
 * sequence range. Over this, a read again asks for the first page, as before.
 */
export const REREAD_MAX_ROWS = 500;

/**
 * How many of the newest messages a read again of the folder on screen asks
 * for ("Refresh now", the window or the app back in front).
 *
 * Reading only the newest page and putting it in place of the list threw away
 * what "Load more" had added, and the user's place in it: on Windows after
 * every minimising, since the list reads again then. Keeping the rows below
 * the page instead needs a proof at the seam and still keeps rows deleted
 * since and misses mail moved in between. So the read asks for as many rows
 * as the list shows, in one request: the list after it is a fresh list of the
 * same length, and "Load more" goes on from it as from any fresh read. A list
 * longer than `max` falls back to one page.
 */
export function rereadRows(shown: number, pageSize: number, max: number = REREAD_MAX_ROWS): number {
  return shown > pageSize && shown <= max ? shown : pageSize;
}

/**
 * Whether every row on screen lies in `place`: only then is a read of `place`
 * a read again of the list that is shown. A shell can change its folder
 * without emptying the list first (the phone falls back to another folder
 * when one vanishes), and the length of the folder before must never decide
 * how much of this one is read.
 */
export function listedHere(rows: readonly { id: string }[], place: { accountId: string; mailbox: string }): boolean {
  return rows.length > 0 && rows.every((row) => {
    const at = parseUnifiedId(row.id);
    return at?.accountId === place.accountId && at.mailbox === place.mailbox;
  });
}

/**
 * The rows of a next page that the list does not show yet. A message that
 * arrived since the last read moves every later one down by one, so a page
 * asked for by its offset repeats the list's last rows (Graph pages by
 * `$skip`); they are shown once.
 */
export function unseenRows<T extends { id: string }>(shown: readonly T[], page: readonly T[]): T[] {
  const ids = new Set(shown.map((row) => row.id));
  return page.filter((row) => !ids.has(row.id));
}

/**
 * Where "Load more" goes on from: the last row of the list on screen, named by
 * its server id and its date (`MailListBelow`), and how many rows of the list
 * share that date. `undefined` for an empty list.
 */
export function listBelow(rows: readonly { id: string; dateTs: number }[]): MailListBelow | undefined {
  const last = rows[rows.length - 1];
  if (!last) return undefined;
  let sameDate = 0;
  for (const row of rows) if (row.dateTs === last.dateTs) sameDate++;
  return { lastId: uidOf(last.id), dateTs: last.dateTs, sameDate, shown: rows.length };
}

/**
 * The length of the folder after a "Load more" brought `page` and the list
 * shows `shown` rows: where nothing lay below the list (`page.end`) that is
 * the list itself, whatever arrived above it since, so the button goes.
 */
export function totalAfterMore(page: MailEnvelopePage, shown: number): number {
  return page.end ? shown : page.total;
}
