import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code } from "@plainva/ui/testing/sourceFacts";
import { mailListView, shownSource } from "./mailListView";

const base = {
  unified: false,
  unifiedRows: [] as string[],
  rows: [] as string[],
  total: 0,
  loading: false,
  error: null as string | null,
};

describe("mail list view", () => {
  // Review round 2, H4: a search and the star filter can stand at once. The
  // rows an action acts at are the rows on screen — the hits — never the
  // starred list behind them, whose row at the same address can be another
  // message after a renumbering.
  it("acts and shows from one list: a search over the starred list over the folder", () => {
    const input = { ...base, rows: ["folder"], searchRows: ["hit"], flaggedRows: ["starred"] };
    expect(shownSource(input)).toEqual(["hit"]);
    expect(mailListView(input).sourceRows).toEqual(["hit"]);
    expect(shownSource({ ...input, searchRows: null })).toEqual(["starred"]);
    expect(shownSource({ ...input, unified: true, unifiedRows: ["merged"] })).toEqual(["merged"]);
    expect(mailListView({ ...input, unified: true, unifiedRows: ["merged"] }).replaced).toBe(false);
    expect(mailListView(input).replaced).toBe(true);
  });

  it("keeps paging available when unknown attachment metadata leaves no confirmed matches", () => {
    const rows: Array<{ id: string; hasAttachments?: boolean }> = [{ id: "unknown" }, { id: "no", hasAttachments: false }];
    const view = mailListView({ ...base, rows, unifiedRows: [], total: 8, attachmentsOnly: true, hasAttachment: row => row.hasAttachments === true });
    expect(view.listRows).toEqual([]);
    expect(view.isEmptyByFilter).toBe(true);
    expect(view.showsLoadMore).toBe(true);
  });
  it("shows the merged inboxes when 'all inboxes' is on", () => {
    const view = mailListView({ ...base, unified: true, unifiedRows: ["a", "b"], rows: [] });
    expect(view.listRows).toEqual(["a", "b"]);
  });

  it("does not call the merged view empty while it has mail", () => {
    // The defect: the empty state asked `rows` (the open FOLDER) while the
    // merged list was on screen, so "all inboxes" reported "folder is empty"
    // with mail right there — and archiving from that state is one tap away.
    const view = mailListView({ ...base, unified: true, unifiedRows: ["a"], rows: [] });
    expect(view.isEmpty).toBe(false);
  });

  it("still reports an empty merged view as empty", () => {
    expect(mailListView({ ...base, unified: true }).isEmpty).toBe(true);
  });

  it("says nothing about emptiness while loading or after an error", () => {
    expect(mailListView({ ...base, loading: true }).isEmpty).toBe(false);
    expect(mailListView({ ...base, error: "no connection" }).isEmpty).toBe(false);
  });

  it("offers 'load more' only for the paged folder list", () => {
    expect(mailListView({ ...base, rows: ["a"], total: 5 }).showsLoadMore).toBe(true);
    // Merged view: fetched whole, and paging would extend the folder list that
    // is not even on screen — a button that could only ever do nothing.
    expect(mailListView({ ...base, unified: true, rows: ["a"], total: 5 }).showsLoadMore).toBe(false);
    // Search returns its full result set, and so does the flagged query.
    expect(mailListView({ ...base, searchRows: ["x"], rows: ["a"], total: 5 }).showsLoadMore).toBe(false);
    expect(mailListView({ ...base, flaggedRows: ["x"], rows: ["a"], total: 5 }).showsLoadMore).toBe(false);
    expect(mailListView({ ...base, rows: ["a", "b"], total: 2 }).showsLoadMore).toBe(false);
  });

  it("is the only place the screen decides these three things", () => {
    // The bug was not the rule but the SECOND rule: the screen rendered one
    // list and questioned another. Keeping the decisions in one place is what
    // makes them impossible to disagree again — so the screen must ask.
    const screen = code("apps/mobile/src/screens/MailListScreen.tsx");
    expect(screen.calls("mailListView"), `the screen asks mailListView — ${screen.where}`).toBe(true);
    // The empty state stands where the view says the list is empty, the button where it says there is more.
    const empty = screen.elementsOf("EmptyState").filter((e) => screen.conditionsOf(e).some((c) => c.holds && c.test.uses("isEmpty")));
    expect(empty.length, "the screen draws its empty state where view.isEmpty says so").toBeGreaterThan(0);
    const more = screen.elementsOf("Button").filter((e) => screen.conditionsOf(e).some((c) => c.holds && c.test.uses("showsLoadMore")));
    expect(more.length, "the screen draws its load-more button where view.showsLoadMore says so").toBeGreaterThan(0);
    // ... and decides neither itself: no branch that draws something on a count of `rows` of its own.
    const own = screen.conditionals().filter((c) => c.test.uses("rows") && c.test.uses("length") && (c.then.elementsOf(/./).length > 0 || (c.else?.elementsOf(/./).length ?? 0) > 0));
    expect(own.map((c) => `${c.at.where}: ${c.test.text}`), "the screen draws nothing on a count of its own: emptiness and paging are mailListView's").toEqual([]);
  });
});

/**
 * The unread filter (S29). It narrows what is loaded; the pager has to stay
 * reachable, and an empty result must be distinguishable from an empty folder.
 */
describe("unread filter", () => {
  const rows = [
    { id: "1", seen: false },
    { id: "2", seen: true },
    { id: "3", seen: false },
  ];
  const base = { unified: false, unifiedRows: [], total: 9, loading: false, error: null };
  const isUnread = (m: { seen: boolean }) => !m.seen;

  it("keeps only the unread rows when it is on", () => {
    const v = mailListView({ ...base, rows, unreadOnly: true, isUnread });
    expect(v.listRows.map((m) => m.id)).toEqual(["1", "3"]);
    // Narrowing the page must not hide the way to load the rest of the folder.
    expect(v.showsLoadMore).toBe(true);
  });

  it("leaves the list alone when it is off", () => {
    expect(mailListView({ ...base, rows, unreadOnly: false, isUnread }).listRows).toHaveLength(3);
  });

  it("says the filter emptied the list, not the folder", () => {
    const allRead = [{ id: "1", seen: true }];
    const v = mailListView({ ...base, rows: allRead, unreadOnly: true, isUnread });
    expect(v.isEmpty).toBe(true);
    expect(v.isEmptyByFilter).toBe(true);
  });

  it("does not blame the filter for a genuinely empty folder", () => {
    const v = mailListView({ ...base, rows: [], total: 0, unreadOnly: true, isUnread });
    expect(v.isEmpty).toBe(true);
    expect(v.isEmptyByFilter).toBe(false);
  });
});

/**
 * The search (TestFlight 02.10.2026: "the search field in the mails does not
 * seem to work"). Its hits were written INTO the folder's list, so every
 * background reload of the folder replaced them — and three other states never
 * showed them at all. Which list is on screen is decided here.
 */
describe("search hits", () => {
  const folder = ["inbox-1", "inbox-2", "inbox-3"];

  it("stand where the folder would", () => {
    const view = mailListView({ ...base, rows: folder, total: 40, searchRows: ["hit-9"] });
    expect(view.listRows).toEqual(["hit-9"]);
    expect(view.replaced).toBe(true);
  });

  it("survive a reload of the folder underneath them", () => {
    // The defect: sync finished, the screen reloaded the folder - and with one
    // shared list the hits were gone while the search field still showed the
    // question. The folder's list may change as it likes now.
    const before = mailListView({ ...base, rows: folder, total: 40, searchRows: ["hit-9"] });
    const after = mailListView({ ...base, rows: ["inbox-0", ...folder], total: 41, searchRows: ["hit-9"] });
    expect(after.listRows).toEqual(before.listRows);
  });

  it("win over the flagged filter instead of hiding behind it", () => {
    const view = mailListView({ ...base, rows: folder, total: 40, flaggedRows: ["star-1"], searchRows: ["hit-9"] });
    expect(view.listRows).toEqual(["hit-9"]);
    // Without a search the flagged messages are the answer on screen.
    expect(mailListView({ ...base, rows: folder, total: 40, flaggedRows: ["star-1"], searchRows: null }).listRows).toEqual(["star-1"]);
  });

  it("a search without a hit is not an empty folder", () => {
    const view = mailListView({ ...base, rows: folder, total: 40, searchRows: [] });
    expect(view.listRows).toEqual([]);
    expect(view.isEmpty).toBe(true);
    expect(view.isEmptyBySearch).toBe(true);
    expect(view.isEmptyByFilter).toBe(false);
    // ...and an empty folder is not a search without a hit.
    expect(mailListView({ ...base, rows: [], total: 0 }).isEmptyBySearch).toBe(false);
  });

  it("hits the unread filter hides are hidden by the FILTER", () => {
    const view = mailListView({
      ...base,
      unifiedRows: [] as Array<{ id: string; seen: boolean }>,
      rows: [] as Array<{ id: string; seen: boolean }>,
      searchRows: [{ id: "hit", seen: true }],
      unreadOnly: true,
      isUnread: (m) => !m.seen,
    });
    expect(view.isEmptyByFilter).toBe(true);
    expect(view.isEmptyBySearch).toBe(false);
  });

  it("never stand in the merged view, which has no folder to ask", () => {
    const view = mailListView({ ...base, unified: true, unifiedRows: ["all-1"], rows: folder, searchRows: ["hit-9"], flaggedRows: ["star-1"] });
    expect(view.listRows).toEqual(["all-1"]);
    expect(view.replaced).toBe(false);
  });

  it("names the rows a selection or a count may refer to", () => {
    expect(mailListView({ ...base, rows: folder, searchRows: ["hit-9"] }).sourceRows).toEqual(["hit-9"]);
    expect(mailListView({ ...base, rows: folder }).sourceRows).toEqual(folder);
  });

  it("the screen keeps the hits in a list of their own", () => {
    const screen = code("apps/mobile/src/screens/MailListScreen.tsx");
    // The hits are kept by the function that runs the search (the one that remembers the question).
    // Every function around it answers too, so the innermost is the one.
    const searches = screen.functionsWhere((f) => f.calls("keepMailSearch") && f.calls("setSearchRows")).sort((a, b) => a.roots[0].node.end - a.roots[0].node.pos - (b.roots[0].node.end - b.roots[0].node.pos));
    expect(searches.length, `a function runs the search and keeps it — ${screen.where}`).toBeGreaterThan(0);
    const search = searches[0];
    // Not into the folder's list ...
    expect(search.callsOf("setRows").map((c) => c.where), "the hits are not written into the folder's list: a reload of the folder would replace them").toEqual([]);
    // The hits are named by their address like every row (plan P1), and go to their own list.
    const listed = search.bindings("addressRows");
    expect(
      search.callsOf("setSearchRows").some((c) => c.argsMatch((arg) => listed.includes(arg))),
      `the hits, named by their address, go to the list of their own — ${search.where}`,
    ).toBe(true);
    // ... and the view is handed both, instead of a list chosen at the call site.
    const call = screen.callsOf("mailListView");
    expect(call.length, "the screen asks mailListView once").toBe(1);
    const handed = call[0].inside();
    for (const name of ["rows", "searchRows", "flaggedRows"]) expect(handed.propertiesOf(name).length, `the view is handed ${name} — ${call[0].where}`).toBe(1);
    expect(handed.propertiesOf("rows").filter((p) => handed.within([{ rel: p.rel, file: p.file, node: p.value }]).uses("flaggedRows")).map((p) => p.where), "the folder's rows are not swapped for the flagged list at the call site").toEqual([]);
    // The merged view offers no search, like it offers no flagged filter.
    const field = screen.element({ "data-testid": "mail-search" });
    const conds = screen.conditionsOf(field);
    // Whether the test of a condition, where it holds as `holds`, says the name is on (`on`) or off.
    const says = (c: (typeof conds)[number], name: string, on: boolean): boolean => {
      const parts: ts.Node[] = [];
      const split = (n: ts.Node, op: ts.SyntaxKind) => {
        while (ts.isParenthesizedExpression(n)) n = n.expression;
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === op) { split(n.left, op); split(n.right, op); } else parts.push(n);
      };
      // Where a test holds, all of its `&&` parts hold; where it fails, the whole `||` fails, so each part does.
      split(c.test.roots[0].node, c.holds ? ts.SyntaxKind.AmpersandAmpersandToken : ts.SyntaxKind.BarBarToken);
      return parts.some((part) => {
        let negated = false;
        while (ts.isPrefixUnaryExpression(part) && part.operator === ts.SyntaxKind.ExclamationToken) { negated = !negated; part = part.operand; while (ts.isParenthesizedExpression(part)) part = part.expression; }
        return ts.isIdentifier(part) && part.text === name && (c.holds ? !negated : negated) === on;
      });
    };
    expect(conds.some((c) => says(c, "searchOpen", true)) && conds.some((c) => says(c, "unified", false)), `the search field stands only where the search is open and the view is not merged — ${field.where}`).toBe(true);
  });
});
