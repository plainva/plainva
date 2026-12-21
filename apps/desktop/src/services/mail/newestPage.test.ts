import { describe, expect, it } from "vitest";
import { addressRows, listedHere, newestPageOver, uidOf } from "@plainva/ui/mail";

/**
 * A folder read again keeps what "Load more" added below its newest page
 * (review of the mail fetch follow-up, round 1, N4 `mail-neulesen-scrollstelle`).
 */

const inbox = { accountId: "acc", mailbox: "INBOX" };
const rows = (...ids: number[]) => addressRows(ids.map((id) => ({ id: String(id) })), inbox);
const ids = (list: readonly { id: string }[]) => list.map((row) => uidOf(row.id));

describe("the newest page over a longer list", () => {
  it("keeps the rows below the page's oldest row, as they were", () => {
    expect.hasAssertions();
    // Six on screen after "Load more", pages of three; one new mail came.
    const shown = rows(60, 50, 40, 30, 20, 10);
    const got = newestPageOver(shown, rows(70, 60, 50), 3);
    expect(got.map((r) => r.id)).toEqual(rows(70, 60, 50, 40, 30, 20, 10).map((r) => r.id));
  });

  it("drops what the page no longer has in its window, and nothing below it", () => {
    expect.hasAssertions();
    // 50 was deleted elsewhere: the page now reaches down to 40.
    const shown = rows(60, 50, 40, 30, 20, 10);
    const got = newestPageOver(shown, rows(70, 60, 40), 3);
    expect(got.map((r) => r.id)).toEqual(rows(70, 60, 40, 30, 20, 10).map((r) => r.id));
  });

  it("is the page alone where no join is proven: more new mail than a page, or its oldest row unknown", () => {
    expect.hasAssertions();
    const shown = rows(60, 50, 40, 30, 20, 10);
    // Three new mails and more: nothing says what lies between 70 and 60.
    expect(newestPageOver(shown, rows(90, 80, 70), 3).map((r) => r.id)).toEqual(rows(90, 80, 70).map((r) => r.id));
  });

  it("is the page alone for a list no longer than a page, and for a short page (the whole folder)", () => {
    expect.hasAssertions();
    expect(newestPageOver(rows(60, 50, 40), rows(70, 60, 50), 3).map((r) => r.id)).toEqual(rows(70, 60, 50).map((r) => r.id));
    expect(newestPageOver(rows(60, 50, 40, 30), rows(60, 50), 3).map((r) => r.id)).toEqual(rows(60, 50).map((r) => r.id));
  });

  it("never shows a row twice", () => {
    expect.hasAssertions();
    // 20 came back up (moved in again) while it was still below.
    const got = newestPageOver(rows(60, 50, 40, 30, 20, 10), rows(20, 60, 50), 3);
    expect(new Set(got.map((r) => r.id)).size).toBe(got.length);
    expect(ids(got)).toEqual(["20", "60", "50", "40", "30", "10"]);
  });
});

describe("whether the list on screen is this folder's", () => {
  it("is only when every row lies in the folder that is read", () => {
    expect.hasAssertions();
    expect(listedHere(rows(3, 2, 1), inbox)).toBe(true);
    expect(listedHere([], inbox)).toBe(false);
    // The phone fell back to another folder without emptying the list first.
    expect(listedHere(rows(3, 2, 1), { accountId: "acc", mailbox: "Sent" })).toBe(false);
    expect(listedHere(rows(3, 2, 1), { accountId: "other", mailbox: "INBOX" })).toBe(false);
    expect(listedHere([...rows(3), ...addressRows([{ id: "9" }], { accountId: "acc", mailbox: "Sent" })], inbox)).toBe(false);
  });
});
