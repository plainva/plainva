import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, enclosing, type Facts } from "@plainva/ui/testing/sourceFacts";

/**
 * Every create that has a way to be tried again names the action it belongs
 * to (A15, review 2026-11-17, O1): "Try again" after "it may still land" is
 * that action again, and the central window does not create the event a
 * second time. A move is "create there, delete here" — its create too. The
 * create itself is tested in `services/pim/remotePimTarget.test.ts`; this
 * holds the surfaces to passing the action on.
 */

const CALENDAR = "apps/desktop/src/components/pimcal/CalendarView.tsx";

/** The facts of one argument of a call. */
const argFacts = (f: Facts, call: { rel: string; file: ts.SourceFile }, node: ts.Node): Facts => f.within([{ rel: call.rel, file: call.file, node }]);
/** Whether the argument is a real value taken from somewhere (a name, not a literal and not `undefined`). */
const isName = (node: ts.Node | undefined): boolean => !!node && ts.isIdentifier(node) && node.text !== "undefined";
/** The base name an expression such as `a.current` or `a` stands on. */
function baseName(node: ts.Node): string | undefined {
  let n = node;
  while (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return ts.isIdentifier(n) ? n.text : undefined;
}
/** The names of the refs or variables that are given a `newWriteAction(…)`, by declaration or by assignment. */
function actionHolders(f: Facts): Set<string> {
  const out = new Set<string>();
  for (const d of f.declarations()) if (d.init.calls("newWriteAction")) out.add(d.name);
  const visit = (n: ts.Node, file: ts.SourceFile, rel: string) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const base = baseName(n.left);
      if (base && f.within([{ rel, file, node: n.right }]).calls("newWriteAction")) out.add(base);
    }
    ts.forEachChild(n, (c) => visit(c, file, rel));
  };
  for (const r of f.roots) visit(r.node, r.file, r.rel);
  return out;
}

describe("the calendar's writes carry their action into every retry", () => {
  const calendar = code(CALENDAR);

  it("writes an update or a move through the targets of its action", () => {
    // The deps of a write are built from the action: the function that makes
    // them wraps every target in withWriteAttempt(target, action).
    for (const name of ["updateEventWithBlockers", "detachBlockerAndUpdate"]) {
      const calls = calendar.callsOf(name);
      expect(calls.length, `the calendar writes through ${name} — ${calendar.where}`).toBeGreaterThan(0);
      for (const call of calls) {
        const deps = call.args[0];
        expect(deps && ts.isCallExpression(deps) && deps.arguments.length === 1 && isName(deps.arguments[0]), `${name} takes deps built from the write's action, not a shared set — ${call.where}`).toBe(true);
        const maker = deps && ts.isCallExpression(deps) ? argFacts(calendar, call, deps.expression).text : "";
        const made = calendar.declarations().find((d) => d.name === maker);
        expect(made?.init.calls("withWriteAttempt"), `the function that makes the deps wraps its targets in withWriteAttempt — ${call.where}`).toBe(true);
      }
    }
    for (const call of calendar.callsOf("withWriteAttempt")) {
      expect(isName(call.args[1]), `every withWriteAttempt names the action it belongs to — ${call.where}`).toBe(true);
    }
  });

  it("passes the action on in every \"Try again\"", () => {
    // "Try again" is what a failure report offers: the calls of a retry inside it
    // pass the action the write was made with — the name the file gives the
    // action it wraps its targets with.
    const actionNames = new Set(calendar.callsOf("withWriteAttempt").map((c) => (c.args[1] && ts.isIdentifier(c.args[1]) ? c.args[1].text : "")).filter(Boolean));
    expect(actionNames.size, `the calendar names its write action — ${calendar.where}`).toBeGreaterThan(0);
    const reports = calendar.callsOf("reportWriteFailure");
    const inReport = (node: ts.Node) => reports.some((r) => r.node.pos <= node.pos && node.end <= r.node.end);
    for (const retry of ["save", "reschedule", "apply", "write"]) {
      const calls = calendar.callsOf(`retryWrites.current.${retry}`).filter((c) => inReport(c.node));
      expect(calls.length, `a failed write offers "Try again" through retryWrites.current.${retry} — ${calendar.where}`).toBeGreaterThan(0);
      for (const call of calls) {
        const last = call.args[call.args.length - 1];
        expect(last && ts.isIdentifier(last) && actionNames.has(last.text), `"Try again" passes the action on (the last argument of ${retry} is the write's action) — ${call.where}`).toBe(true);
      }
    }
    // The blocker question keeps the action until it is answered.
    const prompts = calendar.callsOf("setBlockerPrompt").filter((c) => c.args[0] && argFacts(calendar, c, c.args[0]).property("blocker"));
    expect(prompts.length, `the blocker question is asked — ${calendar.where}`).toBeGreaterThan(0);
    for (const prompt of prompts) {
      // …the write's own action (the name the retries above hand on), not another value.
      const kept = argFacts(calendar, prompt, prompt.args[0]).propertiesOf("action").some((p) => ts.isIdentifier(p.value) && actionNames.has(p.value.text));
      expect(kept, `the blocker question keeps the write's action (one of ${[...actionNames].join(", ")}) — ${prompt.where}`).toBe(true);
    }
  });

  it("names a dialog's action in the time block and the entry put in the calendar", () => {
    for (const [file, opener] of [["apps/desktop/src/components/tasks/TasksView.tsx", undefined], ["apps/desktop/src/components/BaseViewer.tsx", "setScheduleTarget"]] as const) {
      const f = code(file);
      const holders = actionHolders(f);
      const calls = f.callsOf("withWriteAttempt").filter((c) => c.args[0] && argFacts(f, c, c.args[0]).calls("buildTarget"));
      expect(calls.length, `${file} builds a target for the dialog's write and wraps it — ${f.where}`).toBeGreaterThan(0);
      for (const call of calls) {
        expect([...holders].some((h) => call.args[1] && argFacts(f, call, call.args[1]).uses(h)), `${file}: the write names an action that a dialog made (newWriteAction) — ${call.where}`).toBe(true);
      }
      // A dialog that opens makes a new action for its write, in the step that opens it.
      if (opener) {
        const opens = f.callsOf(opener).filter((c) => c.args[0] && c.args[0].kind !== ts.SyntaxKind.NullKeyword);
        expect(opens.length, `${file}: a step opens the dialog (${opener}) — ${f.where}`).toBeGreaterThan(0);
        for (const open of opens) {
          const step = enclosing(open.node, ts.isFunctionLike);
          let made = false;
          const visit = (n: ts.Node) => {
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && f.within([{ rel: open.rel, file: open.file, node: n.right }]).calls("newWriteAction", "entry-event")) made = true;
            ts.forEachChild(n, visit);
          };
          if (step) visit(step);
          expect(made, `${file}: opening the dialog makes its action in the same step — ${open.where}`).toBe(true);
        }
      }
    }
  });
});
