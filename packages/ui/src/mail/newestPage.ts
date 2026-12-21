import { parseUnifiedId } from "./unified";

/**
 * The newest page of a folder, read again over a list that holds more of it
 * (review of the mail fetch follow-up, round 1, N4 `mail-neulesen-scrollstelle`).
 *
 * Reading the folder again ("Refresh now", the window or the app back in
 * front) asks the server for its newest page. Putting that page in place of
 * the list threw away what "Load more" had added, and the user's place in it:
 * on Windows after every minimising, since the list reads again then.
 *
 * The page is the truth for its window, the newest `newest.length` messages:
 * what the list showed there and the page no longer has is gone (deleted,
 * moved). Below the page's oldest row the list keeps what it had, as "Load
 * more" brought it. That join holds only where the page's oldest row is in the
 * list: then nothing lies between the page and the rows below it. Where it is
 * not (more new mail than one page, or that row gone), no join is proven and
 * the page alone is the list, as before.
 */
export function newestPageOver<T extends { id: string }>(shown: readonly T[], newest: readonly T[], pageSize: number): T[] {
  // A short page is the whole folder; a list no longer than a page holds nothing below it.
  if (newest.length < pageSize || shown.length <= newest.length) return [...newest];
  const oldest = newest[newest.length - 1];
  const at = shown.findIndex((row) => row.id === oldest.id);
  if (at < 0) return [...newest];
  const onPage = new Set(newest.map((row) => row.id));
  return [...newest, ...shown.slice(at + 1).filter((row) => !onPage.has(row.id))];
}

/**
 * Whether every row on screen lies in `place`: only then is a read of `place`
 * a read again of the list that is shown. A shell can change its folder
 * without emptying the list first (the phone falls back to another folder
 * when one vanishes), and the rows of the folder before must never be kept
 * as this one's.
 */
export function listedHere(rows: readonly { id: string }[], place: { accountId: string; mailbox: string }): boolean {
  return rows.length > 0 && rows.every((row) => {
    const at = parseUnifiedId(row.id);
    return at?.accountId === place.accountId && at.mailbox === place.mailbox;
  });
}
