// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { REREAD_MAX_ROWS, addressRows, listedHere, rereadRows, restoreListAnchor, takeListAnchor, uidOf, unseenRows } from "@plainva/ui/mail";

/**
 * A folder read again comes back as long as the list shown, and the list
 * stands at the row it stood at (review of the mail fetch follow-up, round 1,
 * N4 `mail-neulesen-scrollstelle`, way C).
 */

const inbox = { accountId: "acc", mailbox: "INBOX" };
const rows = (...ids: number[]) => addressRows(ids.map((id) => ({ id: String(id) })), inbox);
const ids = (list: readonly { id: string }[]) => list.map((row) => uidOf(row.id));

describe("how much a read again asks for", () => {
  it("asks for as many rows as the list shows, from one page up to the most", () => {
    expect.hasAssertions();
    expect(rereadRows(250, 50)).toBe(250);
    expect(rereadRows(51, 50)).toBe(51);
    expect(rereadRows(REREAD_MAX_ROWS, 50)).toBe(REREAD_MAX_ROWS);
  });

  it("asks for one page where the list holds no more, or more than the most", () => {
    expect.hasAssertions();
    expect(rereadRows(0, 50)).toBe(50);
    expect(rereadRows(12, 50)).toBe(50);
    expect(rereadRows(50, 50)).toBe(50);
    expect(rereadRows(REREAD_MAX_ROWS + 1, 50)).toBe(50);
    expect(rereadRows(300, 50, 200)).toBe(50);
  });

  it("stays inside what Graph takes for messages in one request", () => {
    expect.hasAssertions();
    expect(REREAD_MAX_ROWS).toBeLessThanOrEqual(1000);
  });
});

describe("the rows a next page adds", () => {
  it("drops what the list already shows, and keeps the order of the page", () => {
    expect.hasAssertions();
    // A mail arrived since: the page by offset starts one row too high.
    expect(ids(unseenRows(rows(9, 8, 7, 6), rows(6, 5, 4)))).toEqual(["5", "4"]);
    expect(ids(unseenRows(rows(9, 8), rows(7, 6)))).toEqual(["7", "6"]);
    expect(unseenRows(rows(9, 8), rows(9, 8))).toEqual([]);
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

/**
 * jsdom lays nothing out: the scroller and its rows get their boxes here, a
 * row of 40 px each, placed by the scroller's scroll position.
 */
function list(rowIds: string[], scrollTop: number) {
  document.body.innerHTML = "";
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  const ul = document.createElement("ul");
  scroller.append(ul);
  document.body.append(scroller);
  let top = scrollTop;
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 200 });
  Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => ul.children.length * 40 });
  Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = v; } });
  scroller.getBoundingClientRect = () => ({ top: 100, bottom: 300 }) as DOMRect;
  const draw = (next: string[]) => {
    ul.innerHTML = "";
    next.forEach((id, i) => {
      const li = document.createElement("li");
      li.setAttribute("data-anchor-id", id);
      li.getBoundingClientRect = () => ({ top: 100 + i * 40 - top, bottom: 140 + i * 40 - top }) as DOMRect;
      ul.append(li);
    });
  };
  draw(rowIds);
  return { ul, draw, top: () => top };
}

describe("the place in a list read again", () => {
  afterEach(() => { document.body.innerHTML = ""; });
  const ten = Array.from({ length: 10 }, (_, i) => `m${i}`);

  it("stands at the row it stood at when mail arrived above it", () => {
    expect.hasAssertions();
    const l = list(ten, 130); // m3 is the first row in view, 10 px of it hidden
    const anchor = takeListAnchor(l.ul, "data-anchor-id");
    expect(anchor).toEqual({ id: "m3", offset: -10 });
    l.draw(["n1", "n2", ...ten]);
    restoreListAnchor(l.ul, "data-anchor-id", anchor);
    expect(l.top()).toBe(210);
  });

  it("stands at the row it stood at when mail above it went", () => {
    expect.hasAssertions();
    const l = list(ten, 160);
    const anchor = takeListAnchor(l.ul, "data-anchor-id");
    expect(anchor?.id).toBe("m4");
    l.draw(ten.filter((id) => id !== "m0" && id !== "m2"));
    restoreListAnchor(l.ul, "data-anchor-id", anchor);
    expect(l.top()).toBe(80);
  });

  it("holds no place at the top, so new mail shows above", () => {
    expect.hasAssertions();
    const l = list(ten, 0);
    expect(takeListAnchor(l.ul, "data-anchor-id")).toBeNull();
  });

  it("leaves the place as it is when the row is gone", () => {
    expect.hasAssertions();
    const l = list(ten, 130);
    const anchor = takeListAnchor(l.ul, "data-anchor-id");
    l.draw(ten.filter((id) => id !== "m3"));
    restoreListAnchor(l.ul, "data-anchor-id", anchor);
    expect(l.top()).toBe(130);
  });
});
