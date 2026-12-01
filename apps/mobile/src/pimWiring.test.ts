import ts from "typescript";
import { describe, expect, it } from "vitest";
import { code, Facts } from "../../desktop/src/test-sourceFacts";

/**
 * The PIM cycle is asked for wherever the app can be out of date (plan
 * Mobile-PIM-Auffrischung, P1–P3).
 *
 * This reads the sources rather than mocking, because the defect it guards IS
 * a missing line, not a wrong one. The file sync learned on 2026-08-10 that a
 * phone runs no timers in the background and got `foregroundSync()` on resume;
 * the PIM cycle was simply never brought along, and nothing failed — the app
 * just quietly showed data from whenever it was last in front. That is how a
 * task from Google Tasks took very long to appear and its reminder never came
 * at all (finding D1, 2026-08-24).
 *
 * A runtime test cannot hold this: the trigger is one call inside a handler
 * that also does four other things, and removing it breaks no assertion
 * anywhere. So the wiring is pinned where it lives — as questions to the
 * syntax tree (stability plan R18), so a line break or a renamed local does
 * not count as removing it.
 */
const M = (rel: string, alone = false) => code(`apps/mobile/src/${rel}`, { alone });

/** A function of a file by its declared name: `function f`, or `const f = () => …`. */
function fnNamed(f: Facts, name: string): Facts {
  const out: Facts[] = [];
  for (const root of f.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isFunctionDeclaration(n) && n.name?.text === name && n.body) out.push(new Facts([{ rel: root.rel, file: root.file, node: n }]));
      ts.forEachChild(n, visit);
    };
    visit(root.node);
  }
  for (const d of f.declarations()) if (d.name === name) out.push(d.init);
  expect(out.length, `${name} is missing`).toBeGreaterThan(0);
  return out[0];
}

/** Screens that render PIM data and are therefore stale on arrival. */
const PIM_SCREENS = [
  ["screens/PimCalendarScreen.tsx", "the calendar"],
  ["screens/PimAccountsScreen.tsx", "the accounts and their calendars"],
  ["screens/TasksScreen.tsx", "the mirrored provider tasks"],
] as const;

describe("PIM refresh wiring", () => {
  it("returning to the app triggers a PIM cycle", () => {
    const body = fnNamed(M("services/appLifecycle.ts", true), "onAppForeground");
    expect(body.calls("pimForegroundSync")).toBe(true);
    // Next to the file sync, not instead of it — the two cycles are separate.
    expect(body.calls("foregroundSync")).toBe(true);
  });

  it("the shell still hands the resume to it", () => {
    // `isActive` is what a WebView gets instead of a background timer, so this
    // is the ONE reliable moment — and an extracted module is only as good as
    // the line that calls it: the app-state listener calls onAppForeground
    // when the app becomes active.
    const app = M("App.tsx");
    const listeners = app.callsOf("addListener").filter((c) => c.argsMatch("appStateChange"));
    expect(listeners.length).toBeGreaterThan(0);
    expect(listeners.some((l) => l.inside().conditionals().some((c) => c.test.uses("isActive") && c.then.calls("onAppForeground")))).toBe(true);
  });

  for (const [file, what] of PIM_SCREENS) {
    it(`opening ${what} triggers a PIM cycle`, () => {
      expect(M(file).calls("pimForegroundSync")).toBe(true);
    });
  }

  it("the calendar reads the cache again after EVERY cycle, and when the app comes back", () => {
    // `m-pim-changed` fires only when a cycle wrote. After a cycle that failed
    // or found nothing the screen stayed on what it had read last — so an
    // account that stopped syncing never showed (plan Befunde 2026-10-06, K1).
    // The status store changes at the start and the end of every cycle; the
    // reload hangs on it, and on the page becoming visible.
    const screen = M("screens/PimCalendarScreen.tsx");
    // The status, whatever it is called here: the store the shared PIM status is read from.
    const statuses = screen.bindings("useSyncExternalStore").filter((name) => screen.declarations().some((d) => d.name === name && d.init.uses("getPimStatus")));
    expect(statuses.length, "the screen reads the PIM status store").toBeGreaterThan(0);
    // The reload: the local step that reads the sync problems from the cache.
    const reloads = screen.declarations().filter((d) => d.init.calls("listSyncProblems")).map((d) => d.name);
    expect(reloads.length, "a reload step reads the sync problems").toBeGreaterThan(0);
    // An effect runs it again whenever the cycle's state changes…
    const onStatus = screen.callsOf("useEffect").filter((c) => {
      const deps = c.args[1];
      return !!deps && ts.isArrayLiteralExpression(deps) && deps.elements.some((e) => statuses.some((s) => e.getText() === `${s}.status`)) && reloads.some((r) => c.args[0] && new Facts([{ rel: c.rel, file: c.file, node: c.args[0] }]).calls(r));
    });
    expect(onStatus.length, "the reload must hang on the cycle's state").toBeGreaterThan(0);
    // …and when the page becomes visible again.
    const visible = screen.callsOf("addEventListener").filter((c) => c.argsMatch("visibilitychange"));
    expect(visible.length).toBeGreaterThan(0);
    const handlers = visible.flatMap((c) => {
      const h = c.args[1];
      if (!h) return [];
      if (ts.isIdentifier(h)) return screen.declarations().filter((d) => d.name === h.text).map((d) => d.init);
      return [new Facts([{ rel: c.rel, file: c.file, node: h }])];
    });
    expect(handlers.some((h) => reloads.some((r) => h.calls(r)))).toBe(true);
    // What it reads then includes who is not being synced — for the shared line,
    // which offers the retry through the shared trigger.
    const notices = screen.elementsOf("CalendarSyncNotice");
    expect(notices.some((n) => n.has("onRetry", "pimSyncNow") && n.has("problems"))).toBe(true);
  });

  it("the foreground trigger also replans the reminders", () => {
    // The runtime and its triggers live in pimRuntime.ts (Befunde 2026-09-24, Z2).
    // A cycle that finds nothing new fires no `onDataChanged`, so the
    // replanning cannot wait for one — and the clock moved on regardless:
    // the rolling reminder window slid and the OS may have dropped what was
    // scheduled.
    const body = fnNamed(M("services/pim/pimRuntime.ts", true), "pimForegroundSync");
    expect(body.uses("rescheduleReminders")).toBe(true);
    expect(body.calls("triggerImmediate")).toBe(true);
  });

  it("the throttle is its own, not shared with the file sync", () => {
    const runtime = M("services/pim/pimRuntime.ts", true);
    // A shared counter would let either cycle suppress the other; they cost
    // different things and answer to different triggers.
    expect(runtime.uses("PIM_FOREGROUND_THROTTLE_MS")).toBe(true);
    expect(runtime.uses("lastForegroundSyncAt")).toBe(false);
  });

  it("the runtime loads without the sign-ins, the provider clients and the shared UI", () => {
    // Through pimService the runtime's test loaded half the app and all of
    // @plainva/ui — 23 to 45 seconds before its first line, past a 60-second
    // hook timeout under a loaded commit hook (Befunde 2026-09-24, Z2). The
    // runtime reaches the rest of the phone only through the core's worker
    // and cache, the device trigger, the task-sync runtime (faked where the
    // runtime is tested) and the lazily loaded reminder scheduler; everything
    // heavier is handed in by pimService as PimRuntimeWiring.
    const file = M("services/pim/pimRuntime.ts", true).roots[0].file;
    const valueImports: string[] = [];
    const lazyImports = new Set<string>();
    const visit = (n: ts.Node) => {
      // An import that brings code: not `import type`, and not only type specifiers.
      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier) && !n.importClause?.isTypeOnly) {
        const named = n.importClause?.namedBindings;
        const onlyTypes = !n.importClause?.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
        if (!onlyTypes) valueImports.push(n.moduleSpecifier.text);
      }
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) lazyImports.add(n.arguments[0].text);
      ts.forEachChild(n, visit);
    };
    visit(file);
    // `@plainva/ui/partLoad` bounds the scheduler's load (package B1b): a module of its own with no import, not the
    // shared UI.
    expect([...new Set(valueImports)].sort()).toEqual(["../../platform/devicePim", "./taskSyncRuntime", "@plainva/core", "@plainva/ui/partLoad"]);
    expect([...lazyImports]).toEqual(["../reminderScheduler"]);
  });
});
