/**
 * The day guard of both shells (c5 review, rounds 1 to 3): a day runs from its local midnight to the next one; a day
 * the clock changes is 23 or 25 hours long, so "start plus 24 hours" puts an appointment at 23:30 on the long day on no
 * day at all. Which instants belong to a day come from the day keys (`packages/ui/src/lib/dayAgenda.ts`) and the
 * grid's `minutesInDay`/`msAtDayMinute`/`gridMoveDrop`/`gridResizeEnd` (`timeGrid.ts`).
 *
 * One reading of all sources, every file parsed once (`dayConstants.mjs`). Run by `apps/desktop/src/dayArithmetic.test.ts`
 * and `apps/mobile/src/dayArithmetic.test.ts`, so a change in either shell runs it in that shell's pre-commit.
 */
import { readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { dayConstants, exportedConstants, readFile } from "./dayConstants.mjs";

export const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src"];

/** Every spelling of one day that stays, by file, with why: a DURATION, or a day count exact by construction. */
export const ALLOWED = {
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
  "packages/core/src/pim/CalDavPimTarget.ts": { count: 6, why: "slack (durations) where an old series' expansion may start: two days before the range, a day for an exception of a date, and a whole-day count of wall clocks read as UTC it stays one period short of (the start itself moves in ical.js's calendar); the occurrences themselves are stepped by ical.js in wall time; and how far a lookup reads around a RECURRENCE-ID (a duration)" },
  "packages/core/src/pim/DevicePimTarget.ts": { count: 11, why: "UTC day numbers (Date.UTC / 86 400 000 is exact)" },
  "packages/core/src/pim/PimWorker.ts": { count: 10, why: "the sync horizon in the past and future (a duration from now), how long the answer to an event lookup is kept, the pauses of an unanswered or throttled event lookup (durations: at most a day, a week, a Retry-After held to a day), and the longest of those pauses, beyond which one was set by a clock that ran ahead" },
  "packages/core/src/sync/SyncWorker.ts": { count: 2, why: "duration: grace before a retraction, and its check" },
  "packages/core/src/sync/retryPause.ts": { count: 1, why: "the once-a-day retry of a refused sign-in (a duration since the last refusal), shared by PimWorker and SettingsOnlySync" },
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
  "packages/ui/src/lib/editorCopyStore.ts": { count: 2, why: "duration: how long a copy is known to a paste (the draft journal's rules, issue #209)" },
  "packages/ui/src/graph/vaultMapScene.ts": { count: 4, why: "durations: how old a note is" },
  "packages/ui/src/lib/accountProfile.ts": { count: 1, why: "duration: how long a removed account is remembered" },
  "packages/ui/src/lib/dateTimeFormat.ts": { count: 5, why: "a label of elapsed time ('9 hours ago', '2 days ago') — it says how long ago, it sorts nothing onto a day; and calendarDaysBetween: the difference of two UTC day numbers" },
  "packages/ui/src/lib/systemIntents.ts": { count: 3, why: "duration: clock slack for a handed-over intent" },
  "packages/ui/src/lib/zipBackup.ts": { count: 2, why: "duration: backup interval, and its check" },
  "packages/ui/src/pim/calendarForm.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/createUids.ts": { count: 2, why: "duration: how long a created uid is kept, and its check" },
  "packages/ui/src/pim/eventChanges.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/eventWrite.ts": { count: 3, why: "the sync horizon (the same as PimWorker's), a duration from now" },
  "packages/ui/src/pim/taskReminders.ts": { count: 2, why: "a day of slack each way in a pre-filter; the reminder's own moment is a local day (localDayMoment)" },
};

/**
 * Where an instant is a day's start plus minutes · 60 000 and that is right (none so far): file → why. The grid sets
 * an instant by the wall clock (`msAtDayMinute`).
 */
export const GRID_ALLOWED = {};

/** Each place that answers which days a range holds calls the day helpers (whose own tests run on the change days). */
export const SITES = [
  ["apps/desktop/src/components/pimcal/DayTimeGrid.tsx", ["localDayEnd", "minutesInDay", "gridMoveDrop", "gridResizeEnd"]],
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

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      // `__fixtures__` holds frozen copies of earlier code that tests compare against; never imported by the app.
      if (name === "node_modules" || name === "dist" || name === "testing" || name === "__tests__" || name === "__fixtures__") continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** The parser the build uses (vite's `parseSync` is rolldown's), alone — what the guard's tests and workers load. */
export function parserPath(root) {
  const viteEntry = createRequire(join(root, "apps/desktop/package.json")).resolve("vite");
  return pathToFileURL(createRequire(viteEntry).resolve("rolldown/utils")).href;
}
export async function loadParser(root) {
  return (await import(parserPath(root))).parseSync;
}

/**
 * One reading of the sources under `root`, shared out to worker threads (c5 review, round 3, rule 5: the guard costs
 * at most 3 s and 500 MB): the spellings found, those not named, names gone stale, the grid's mistakes, sites without
 * their helpers. Every syntax tree is dropped as soon as its file is read.
 */
export async function scanDayArithmetic(root, { threads = Math.max(1, Math.min(3, availableParallelism() - 1)) } = {}) {
  // Loaded alone in each worker — not all of vite.
  const parser = parserPath(root);
  const all = DIRS.flatMap((dir) => sources(resolve(root, dir))).map((path) => ({ path, rel: relative(root, path).split("\\").join("/") }));
  const shares = Array.from({ length: threads }, (_, i) => all.filter((_, j) => j % threads === i));
  const workers = shares.map((files) => new Worker(new URL("./dayArithmeticWorker.mjs", import.meta.url), { workerData: { files, parserPath: parser }, resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 } }));
  const ask = (worker, message, phase) =>
    new Promise((done, fail) => {
      const onMessage = (m) => { if (m.phase === phase) { worker.off("message", onMessage); done(m.out); } };
      worker.on("message", onMessage);
      worker.once("error", fail);
      if (message) worker.postMessage(message);
    });
  try {
    await Promise.all(workers.map((w) => ask(w, null, "ready")));
    const exported = (await Promise.all(workers.map((w) => ask(w, { phase: "exports" }, "exports")))).flat();
    const exports = exportedConstants(exported.map((e) => ({ file: e.file, exported: new Map(e.exported), reexports: e.reexports, defaultExport: e.defaultExport })));
    const counted = (await Promise.all(workers.map((w) => ask(w, { phase: "count", everywhere: [...exports.everywhere], defaults: [...exports.defaults], sites: SITES.map(([f]) => f) }, "count")))).flat();
    const found = {};
    const grid = [];
    const missing = [];
    const siteMap = new Map(SITES);
    for (const { file, count, grid: g, called } of counted) {
      if (count > 0) found[file] = count;
      if (!(file in GRID_ALLOWED)) for (const line of g) grid.push(`${file}:${line}`);
      const helpers = siteMap.get(file);
      if (helpers) {
        for (const h of helpers) if (!called.includes(h)) missing.push(`${file} calls ${h}`);
        siteMap.delete(file);
      }
    }
    for (const [file] of siteMap) missing.push(`${file} is gone`);
    const unnamed = Object.entries(found).filter(([file, n]) => (ALLOWED[file]?.count ?? 0) < n).map(([file, n]) => `${file} (${n})`);
    const stale = Object.entries(ALLOWED).filter(([file, { count }]) => (found[file] ?? 0) < count).map(([file, { count }]) => `${file} (${found[file] ?? 0} of ${count})`);
    return { found, unnamed, stale, grid, missing, files: all.length };
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
}

/** The count of one snippet, for the guard's own tests: `exported` stands for what other files export. */
export function countIn(code, parseSync, { exported = new Map(), defaults = new Map(), file = "apps/x/probe.ts" } = {}) {
  const r = readFile(code, file, parseSync);
  const exports = exportedConstants([r]);
  for (const [k, v] of exported) exports.everywhere.set(k, v);
  for (const [k, v] of defaults) exports.defaults.set(k, v);
  return dayConstants(r, exports);
}
