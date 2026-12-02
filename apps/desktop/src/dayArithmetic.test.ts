import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSync } from "vite";
import { constantsOf, dayConstants } from "../../../scripts/vite/dayConstants.mjs";

/**
 * A day runs from its local midnight to the next one (review of c5, round 1, 2026-12-01). A day the clock changes is
 * 23 or 25 hours long, so "start plus 24 hours" puts an appointment at 23:30 on the long day on no day at all and the
 * next day's first half hour on the short one. Which instants belong to a day — or to a run of days — comes from the
 * day keys: `dayWindow`, `localDayStart`, `localDayEnd`, `addLocalDays`, `atLocalMinutes`, `calendarDaysBetween`
 * (`packages/ui/src/lib/dayAgenda.ts`) and the grid's `minutesInDay`/`msAtDayMinute` (`timeGrid.ts`).
 *
 * This guard counts every spelling of one day in milliseconds in the source, read from the syntax tree with constants
 * folded (`scripts/vite/dayConstants.mjs`). What is left is a DURATION — a retention, a backoff, a
 * lease, a half-life, a sync horizon — or a day count that is exact by construction (UTC day numbers; the rounded
 * difference of two local midnights). Each is named here with why. A new one fails until it is either moved onto the
 * day helpers or named with its reason.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src"];

const ALLOWED: Record<string, { count: number; why: string }> = {
  "apps/desktop/src/components/mail/MailView.tsx": { count: 1, why: "the list's label heuristic (weekday for under six elapsed days, else the date); it sorts nothing onto a day" },
  "apps/desktop/src/services/backupScheduler.ts": { count: 2, why: "duration: how often old backups are pruned, and its check" },
  "apps/desktop/src/services/encryptionManifest.ts": { count: 2, why: "duration: the owner's lease" },
  "apps/mobile/src/screens/GraphScreen.tsx": { count: 1, why: "the time slider's step; the slider's value is a moment, not a day" },
  "apps/mobile/src/services/oauthService.ts": { count: 1, why: "duration: how long a half-finished sign-in is kept" },
  "apps/mobile/src/services/vaultBackup.ts": { count: 3, why: "duration: the backup's backoff" },
  "packages/core/src/ai/context/ranking.ts": { count: 4, why: "half-lives (durations) and the difference of two UTC midnights" },
  "packages/core/src/ai/folderLog.ts": { count: 1, why: "duration: the first look's grace" },
  "packages/core/src/ai/history.ts": { count: 1, why: "duration: how far back history is kept" },
  "packages/core/src/ai/upkeep/upkeep.ts": { count: 4, why: "durations: unused, repeated and old entries" },
  "packages/core/src/pim/DevicePimTarget.ts": { count: 11, why: "UTC day numbers (Date.UTC / 86 400 000 is exact)" },
  "packages/core/src/pim/PimWorker.ts": { count: 3, why: "the sync horizon in the past and future (a duration from now)" },
  "packages/core/src/sync/SyncWorker.ts": { count: 2, why: "duration: grace before a retraction, and its check" },
  "packages/core/src/tasksQuery/dates.ts": { count: 2, why: "UTC day numbers (no local clock)" },
  "packages/core/src/vault/BackupVaultAdapter.ts": { count: 1, why: "duration: backup age" },
  "packages/core/src/vault/VersionHistoryService.ts": { count: 1, why: "duration: version age" },
  "packages/core/src/vault/summary.ts": { count: 1, why: "difference of two parsed UTC dates" },
  "packages/core/src/vault/taskMetadata.ts": { count: 2, why: "UTC day numbers" },
  "packages/core/src/workspace/pairing.ts": { count: 1, why: "duration: a pairing request's longest life" },
  "packages/ui/src/ai/aiSession.ts": { count: 1, why: "duration: the folder log's first look reaches one day back from a routine's start" },
  "packages/ui/src/ai/routineView.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/ai/vaultTools.ts": { count: 1, why: "a limit on a range's length, with half a day of slack" },
  "packages/ui/src/base/dependencies.ts": { count: 1, why: "difference of two parsed UTC dates" },
  "packages/ui/src/base/propertyModel.ts": { count: 2, why: "the rounded difference of two local midnights" },
  "packages/ui/src/graph/vaultMapScene.ts": { count: 4, why: "durations: how old a note is" },
  "packages/ui/src/lib/accountProfile.ts": { count: 1, why: "duration: how long a removed account is remembered" },
  "packages/ui/src/lib/dayAgenda.ts": { count: 1, why: "calendarDaysBetween: the rounded difference of two local midnights (23, 24 or 25 hours a day)" },
  "packages/ui/src/lib/relativeTime.ts": { count: 4, why: "a label of elapsed time ('9 hours ago', '2 days ago'): numeric 'yesterday' there means 24 to 36 hours ago — it says how long ago, it sorts nothing onto a day" },
  "packages/ui/src/lib/systemIntents.ts": { count: 3, why: "duration: clock slack for a handed-over intent" },
  "packages/ui/src/lib/zipBackup.ts": { count: 2, why: "duration: backup interval, and its check" },
  "packages/ui/src/pim/calendarForm.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/createUids.ts": { count: 2, why: "duration: how long a created uid is kept, and its check" },
  "packages/ui/src/pim/eventChanges.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/eventWrite.ts": { count: 3, why: "the sync horizon (the same as PimWorker's), a duration from now" },
  "packages/ui/src/pim/taskReminders.ts": { count: 2, why: "a day of slack each way in a pre-filter; the reminder's own moment is a local day (localDayMoment)" },
  "packages/ui/src/services/dynamicDate.ts": { count: 1, why: "the rounded difference of two local midnights" },
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "dist" || name === "testing" || name === "__tests__") continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

const files = DIRS.flatMap((dir) => sources(resolve(ROOT, dir))).map((path) => ({ rel: relative(ROOT, path).split("\\").join("/"), code: readFileSync(path, "utf8") }));
const exportedEverywhere = new Map<string, number>();
for (const { rel, code } of files) for (const [name, value] of constantsOf(code, rel, parseSync as never).exported) exportedEverywhere.set(name, value);

describe("a day is two day keys, never start plus 24 hours", () => {
  it("counts every spelling of one day in milliseconds against its named reason", () => {
    const found: Record<string, number> = {};
    for (const { rel, code } of files) {
      const { count } = dayConstants(code, rel, parseSync as never, exportedEverywhere);
      if (count > 0) found[rel] = count;
    }
    const unnamed = Object.entries(found).filter(([file, n]) => (ALLOWED[file]?.count ?? 0) < n).map(([file, n]) => `${file} (${n})`);
    expect(unnamed, "a day in milliseconds outside the named durations: take the day from the day keys (dayAgenda.ts) or name the duration here").toEqual([]);
    // A name whose constant is gone goes too, so the list never shields a later one.
    const stale = Object.entries(ALLOWED).filter(([file, { count }]) => (found[file] ?? 0) < count).map(([file, { count }]) => `${file} (${found[file] ?? 0} of ${count})`);
    expect(stale).toEqual([]);
  });

  it("sees every spelling: literals, products, exponent notation, named constants and an import under another name", () => {
    const of = (code: string, everywhere = new Map<string, number>()) => dayConstants(code, "probe.ts", parseSync as never, everywhere).count;
    expect(of("const a = 86_400_000;")).toBe(1);
    expect(of("const a = 864e5;")).toBe(1);
    expect(of("const a = 24 * 60 * 60 * 1000;")).toBe(1);
    expect(of("const a = 1440 * 60_000;")).toBe(1);
    expect(of("const a = 24 * 3600e3;")).toBe(1);
    expect(of("const HOUR = 3_600_000; const a = 24 * HOUR;")).toBe(1);
    expect(of("const DAY_MS = 86_400_000; const b = start + DAY_MS; const c = 7 * DAY_MS;")).toBe(3);
    expect(of("import { DAY_MS as span } from './x'; const b = start + span;", new Map([["DAY_MS", 86_400_000]]))).toBe(1);
    expect(of("const b = start + days * 24 * 60 * 60 * 1000;")).toBe(1);
    expect(of("const WINDOW_DAYS = 14; const b = now + WINDOW_DAYS * 1440 * 60_000;")).toBe(1);
    expect(of("const b = start + n * 24 * HOUR; const HOUR = 3_600_000;")).toBe(1);
    expect(of("const a = 60_000; const b = 3_600_000; const c = 172_800_000;")).toBe(0);
  });

  it("each place that answers which days a range holds takes them from the day helpers (whose own tests run on the days the clock changes)", () => {
    const SITES: Array<[string, string[]]> = [
      ["apps/desktop/src/components/pimcal/DayTimeGrid.tsx", ["localDayEnd", "minutesInDay", "gridMoveTarget", "gridResizeEnd"]],
      ["apps/desktop/src/components/pimcal/CalendarView.tsx", ["localDayEnd", "addLocalDays"]],
      ["apps/desktop/src/components/CalendarWidget.tsx", ["localDayEnd"]],
      ["apps/mobile/src/screens/PimCalendarScreen.tsx", ["localDayEnd", "addLocalDays", "minutesInDay", "msAtDayMinute"]],
      ["apps/mobile/src/screens/TodayScreen.tsx", ["dayWindow", "atLocalMinutes"]],
      ["apps/desktop/src/components/today/useTodayData.ts", ["dayWindow"]],
      ["apps/mobile/src/services/widgetService.ts", ["addLocalDays"]],
      ["apps/desktop/src/services/reminderScheduler.ts", ["addLocalDays"]],
      ["apps/mobile/src/services/reminderScheduler.ts", ["addLocalDays"]],
      ["apps/desktop/src/services/ai/desktopAi.ts", ["addLocalDays"]],
      ["apps/mobile/src/services/ai/mobileAi.ts", ["addLocalDays"]],
    ];
    for (const [rel, helpers] of SITES) {
      const program = (parseSync as unknown as (f: string, c: string) => { program: unknown })(rel, readFileSync(resolve(ROOT, rel), "utf8")).program;
      const called = new Set<string>();
      const visit = (node: unknown): void => {
        if (!node || typeof node !== "object") return;
        const n = node as { type?: string; callee?: { type?: string; name?: string } };
        if (n.type === "CallExpression" && n.callee?.type === "Identifier" && n.callee.name) called.add(n.callee.name);
        for (const value of Object.values(node as Record<string, unknown>)) {
          if (Array.isArray(value)) value.forEach(visit);
          else if (value && typeof value === "object") visit(value);
        }
      };
      visit(program);
      for (const helper of helpers) expect(called.has(helper), `${rel} calls ${helper}`).toBe(true);
    }
  });

  it("makes no instant of a grid's day start plus minutes: the wall clock sets it (msAtDayMinute)", () => {
    const GRID = ["apps/desktop/src/components/pimcal/DayTimeGrid.tsx", "apps/mobile/src/screens/PimCalendarScreen.tsx", "apps/desktop/src/components/pimcal/CalendarView.tsx"];
    for (const rel of GRID) {
      const code = readFileSync(resolve(ROOT, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
      expect(code, rel).not.toMatch(/dayStart\w*\s*\+[^;\n]*\*\s*60_?000\b/);
    }
  });
});
