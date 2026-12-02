import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, enclosing } from "@plainva/ui/testing/sourceFacts";

/**
 * Selection in "All inboxes" (plan P1, open-items plan 3.110 no. 1).
 *
 * It was kept out (S45): the selection was built from the open folder's rows
 * by a selection id of its own, and a row of the merged list — whose id is an
 * address — could not be found in it. The bar appeared with every action
 * enabled and every action did nothing; and a hold opened no sheet, so read
 * and the star on such a row were reached only through the opened message.
 *
 * Now every row of every list is named by its address, the selection holds
 * the rows of the list on screen by that id — the merged list's included —
 * and every action reads the folder and the mailbox off the row. What a
 * selection across mailboxes cannot do (move, spam, delete: each needs a
 * folder of ONE mailbox) the bar does not offer there, as on the desktop.
 */
const src = code("apps/mobile/src/screens/MailListScreen.tsx");
const gatedOnMerged = (f: typeof src, at: Parameters<typeof src.conditionsOf>[0]) => f.conditionsOf(at).some((c) => c.test.uses("unified") && c.holds === false);


describe("mail selection in the unified inbox", () => {
  it("holds the merged list's rows by their address", () => {
    // In the merged view the selectable rows are the merged list's, keyed by the row's address.
    // "The merged list" is the list the screen DRAWS when the merged view is on
    // (a state value mapped into rows in the `unified` branch); the rows held
    // in that same branch are that list's, by their id — not the folder's page.
    const asFacts = (n: ts.Node) => src.within([{ rel: src.roots[0].rel, file: src.roots[0].file, node: n }]);
    const lists = src.bindings("useState", 0);
    const drawnMerged = lists.filter((name) =>
      src.conditionals().some((c) => c.test.text === "unified" && c.then.callsOf(/(^|\.)map$/).some((m) => ts.isCallExpression(m.node) && asFacts(m.node.expression).uses(name))),
    );
    expect(drawnMerged, `the merged view draws a list of its own — ${src.where}`).toHaveLength(1);
    const held = src.conditionals().filter((c) => {
      if (c.test.text !== "unified") return false;
      const loops: ts.ForOfStatement[] = [];
      for (const r of c.then.roots) {
        const visit = (n: ts.Node) => {
          if (ts.isForOfStatement(n)) loops.push(n);
          ts.forEachChild(n, visit);
        };
        visit(r.node);
      }
      return loops.some((l) => asFacts(l.expression).uses(drawnMerged[0]) && asFacts(l.statement).callsOf(/(^|\.)set$/).some((call) => call.argsMatch((key) => /\.id$/.test(key))));
    });
    expect(held.map((c) => c.at.where), `the rows held while the merged view is on are the merged list's (${drawnMerged[0]}), by their id — ${src.where}`).not.toHaveLength(0);
    // No selection id of its own any more: that was where the open account was
    // put in front of an address.
    expect(src.usesOf("selId").map((u) => u.where), "a selection id of its own puts the open account in front of an address").toEqual([]);
  });

  it("can be started from the sheet and from the context menu there too", () => {
    const press = src.callsOf("useLongPress");
    expect(press.some((c) => c.args.length > 0 && c.argsMatch((handler) => /\bsetRowSheet\(/.test(handler))), `a hold opens the row's sheet — ${src.where}`).toBe(true);
    // The sheet offers the same entries in the merged list: nothing in the function that draws it is `unified ? [] : …`.
    const sheet = src.element({}, "RowActionSheet");
    const fn = src.within([{ rel: sheet.rel, file: sheet.file, node: enclosing(sheet.node, ts.isFunctionLike) ?? sheet.node }]);
    const dropped = fn.conditionals().filter((c) => c.test.uses("unified") && (c.then.text === "[]" || c.else?.text === "[]"));
    expect(dropped.map((c) => c.at.where), "the sheet of a row offers the same entries in the merged list, none of them removed there").toEqual([]);
    // A selection started from a row (`setSelection(new Set([…]))`) is not held back by the merged view.
    const starts = src.callsOf("setSelection").filter((c) => c.argsMatch((arg) => arg.startsWith("new Set(")) && gatedOnMerged(src, c));
    expect(starts.map((c) => c.where), "a selection can be started in the merged list too").toEqual([]);
  });

  it("offers in the merged list only what works across mailboxes", () => {
    const bar = src.element({ className: "m-selectbar m-selectbar--mail" }).inside();
    const moves = [...bar.usesOf("bulkMove"), ...bar.usesOf("bulkDelete")];
    expect(moves.length, "the selection bar still offers move and delete").toBeGreaterThanOrEqual(2);
    for (const use of moves) {
      expect(gatedOnMerged(src, use), `move and delete need a folder of ONE mailbox, so the bar does not offer them in the merged list — ${use.where}`).toBe(true);
    }
    // Read and unread stand before the gate.
    const seen = bar.usesOf("bulkSeen");
    expect(seen.length, "the selection bar offers read and unread").toBeGreaterThan(0);
    for (const use of seen) expect(gatedOnMerged(src, use), `read and unread work across mailboxes, so they stand outside the gate — ${use.where}`).toBe(false);
  });

  it("acts per account and folder read off each row, never off the screen", () => {
    const grouped = src.callsOf("groupByOrigin");
    expect(grouped.length, `a bulk action groups the rows by their origin — ${src.where}`).toBeGreaterThan(0);
    // Every grouping looks the account of each row up: one bulk action that did not would act on the open folder.
    expect(grouped.filter((c) => !(c.args.length >= 2 && c.argsMatch(undefined, (lookup) => /account/i.test(lookup)))).map((c) => c.where), "every bulk action looks the account of each row up instead of acting on the open account").toEqual([]);
    expect(src.usesOf("bulkTargets").map((u) => u.where), "the targets of a bulk action are read off each row, not off the screen").toEqual([]);
  });
});
