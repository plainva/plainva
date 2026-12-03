import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code } from "@plainva/ui/testing/sourceFacts";

/**
 * Issue 119: "I added an event and it appeared. Then it disappeared. Now it's
 * back." The desktop calendar put every written row into its own copy of the
 * cache rows as well as into the shared overlay. The overlay saw the row there
 * and stepped aside; the next reload from a cycle that had started before the
 * write replaced the copy - and the event was gone until the cycle after.
 *
 * What the calendar holds is what the cache holds; what was just written lives
 * in the overlay alone, until the cache lists it. The phone was built that way
 * from the start. This keeps the desktop there.
 */
describe("the desktop calendar keeps written rows out of its cache copy", () => {
  const calendar = code("apps/desktop/src/components/pimcal/CalendarView.tsx");
  // The cache copy is the state the views draw through useShownEvents.
  const [shown] = calendar.callsOf("useShownEvents");
  const copy = shown && ts.isIdentifier(shown.args[0]) ? shown.args[0].text : undefined;
  const setter = copy ? calendar.bindings("useState", 1)[calendar.bindings("useState", 0).indexOf(copy)] : undefined;

  it("sets its rows only from the cache", () => {
    expect(setter, `the calendar draws a cache copy through useShownEvents — ${calendar.where}`).toBeTruthy();
    const sets = calendar.callsOf(setter!);
    expect(sets.length, `the cache copy is set — ${calendar.where}`).toBeGreaterThan(0);
    const readers = calendar.functionsWhere((x) => x.calls(/cache\.listEvents$/));
    for (const set of sets) {
      expect(set.args.length === 1 && ts.isIdentifier(set.args[0]), `the cache copy is set from a value, never from a function of its previous rows or a row just written — ${set.where}`).toBe(true);
      expect(readers.some((r) => r.callsOf(setter!).some((c) => c.node === set.node)), `the cache copy is set in the step that reads the cache — ${set.where}`).toBe(true);
    }
  });

  it("asks for a cycle of its own after a write", () => {
    const cycles = calendar.callsOf("triggerImmediate").filter((c) => c.args[0] && calendar.within([{ rel: c.rel, file: c.file, node: c.args[0] }]).property("afterWrite", "true"));
    expect(cycles.length, `a write asks the worker for a cycle of its own: triggerImmediate({ afterWrite: true }) — ${calendar.where}`).toBeGreaterThan(0);
  });
});
