import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { code, shippedFiles } from "@plainva/ui/testing/sourceFacts";

/**
 * Who builds a calendar account's target, and why (finding
 * `anmelde-plan-aufgaben-abgleich`). Building it signs in: an OAuth token is
 * exchanged, a CalDAV request carries the password. An account whose sign-in
 * the provider refused is asked on its own by the calendar worker alone, by
 * its plan; the task reconcile was the third way past that rule (after the
 * worker's own cycles and the cycle after a write) and asked it on every
 * cycle end. Every caller in both shells and the shared packages is listed
 * here with its kind, so a new one is a decision:
 *
 * - `hand`: a person's act (a button, a write, a connect) - asked at once;
 * - `plan`: the worker, which parks a refused account on its plan;
 * - `behind-verdict`: on its own, but never for an account whose stored
 *   verdict is `rejected` (`keptSignInRefused`);
 * - `relay`: the owner window doing a client window's write by hand;
 * - `wrapper`: one builder handing on to another, never a request of its own.
 *
 * The phone's file sync has a function of the same name for a file target
 * (`apps/mobile/src/services/syncService.ts`); it is not a calendar's and is
 * left out.
 */
const KINDS: Record<string, { kinds: string[]; why: string }> = {
  "packages/core/src/pim/PimWorker.ts": { kinds: ["plan"], why: "the cycle: a refused account is parked on its plan (1, 6, 24 h)" },
  "packages/ui/src/pim/taskSync.ts": { kinds: ["behind-verdict"], why: "the task reconcile at every cycle end: no target for a refused account" },
  "apps/desktop/src/components/tasks/TasksView.tsx": { kinds: ["hand"], why: "a time block the person puts in a calendar" },
  "apps/desktop/src/components/BaseViewer.tsx": { kinds: ["hand"], why: "a database entry the person schedules" },
  "apps/desktop/src/services/ownerBus.ts": { kinds: ["relay"], why: "pim-write: a client window's write by hand, carried out where the token lives" },
  "apps/desktop/src/services/pim/pimAccounts.ts": { kinds: ["hand"], why: "connecting an account: its calendars are read once to check it" },
  "apps/desktop/src/services/pim/taskToProvider.ts": { kinds: ["hand"], why: "a task the person sends to a provider list" },
  "apps/desktop/src/services/pim/pimRuntime.ts": { kinds: ["wrapper"], why: "syncTarget: the builder behind the unconfirmed-address check" },
  "apps/mobile/src/services/pim/pimRuntime.ts": { kinds: ["wrapper"], why: "the runtime's builder, bound to the vault" },
  "apps/mobile/src/services/pim/pimService.ts": { kinds: ["hand", "hand"], why: "a task sent to a provider list; a time block (pimTargetForCalendarKey, from useTaskRowActions)" },
};

const BUILDER = /(^|\.)buildTarget$/;

describe("every builder of a calendar account's target says why it may sign in", () => {
  it("matches the table: a new caller is classified", () => {
    const found: Record<string, number> = {};
    for (const root of ["packages/core/src", "packages/ui/src", "apps/desktop/src", "apps/mobile/src"]) {
      for (const rel of shippedFiles(root)) {
        if (rel === "apps/mobile/src/services/syncService.ts") continue;
        if (!readFileSync(`../../${rel}`, "utf8").includes("buildTarget(")) continue;
        const n = code(rel).callsOf(BUILDER).length;
        if (n) found[rel] = n;
      }
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(KINDS).map(([file, { kinds }]) => [file, kinds.length])));
  });

  it("the one that runs on its own outside the worker asks the stored verdict first", () => {
    const reconcile = code("packages/ui/src/pim/taskSync.ts");
    // The getter and the loop around it both contain the call; each asks the verdict too.
    const getters = reconcile.functionsWhere((f) => f.calls(BUILDER));
    expect(getters.length, `the reconcile builds its target — ${reconcile.where}`).toBeGreaterThan(0);
    for (const g of getters) expect(g.calls("keptSignInRefused"), `and asks keptSignInRefused with it — ${g.where}`).toBe(true);
  });
});
