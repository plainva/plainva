import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A day runs from its local midnight to the next one (review of c5, round 1, 2026-12-01). A day the clock changes is
 * 23 or 25 hours long, so "start plus 24 hours" puts an appointment at 23:30 on the long day on no day at all and the
 * next day's first half hour on the short one. Which instants belong to a day — or to a run of days — comes from the
 * day keys: `dayWindow`, `localDayStart`, `localDayEnd`, `addLocalDays`, `atLocalMinutes`, `calendarDaysBetween`
 * (`packages/ui/src/lib/dayAgenda.ts`) and the grid's `minutesInDay`/`msAtDayMinute` (`timeGrid.ts`).
 *
 * This guard counts every 24-hour constant in the source. What is left is a DURATION — a retention, a backoff, a
 * lease, a half-life, a sync horizon — or a day count that is exact by construction (UTC day numbers; the rounded
 * difference of two local midnights). Each is named here with why. A new one fails until it is either moved onto the
 * day helpers or named with its reason.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src"];
const PATTERN = /DAY_MS|86_?400_?000|24 \* 60 \* 60 \* 1000|24 \* 3_?600_?000|24 \* 60 \* 60_000/g;

const ALLOWED: Record<string, { count: number; why: string }> = {
  "packages/ui/src/lib/dayAgenda.ts": { count: 1, why: "calendarDaysBetween: the rounded difference of two local midnights (23, 24 or 25 hours a day)" },
  "apps/desktop/src/components/mail/MailView.tsx": { count: 1, why: "the list's label heuristic (weekday for under six elapsed days, else the date); it sorts nothing onto a day" },
  "apps/desktop/src/services/backupScheduler.ts": { count: 1, why: "duration: how often old backups are pruned" },
  "apps/desktop/src/services/draftJournal.ts": { count: 1, why: "duration: how long a draft is kept" },
  "apps/desktop/src/services/encryptionManifest.ts": { count: 2, why: "duration: the owner's lease" },
  "apps/mobile/src/screens/GraphScreen.tsx": { count: 1, why: "the time slider's step; the slider's value is a moment, not a day" },
  "apps/mobile/src/services/oauthService.ts": { count: 1, why: "duration: how long a half-finished sign-in is kept" },
  "apps/mobile/src/services/vaultBackup.ts": { count: 4, why: "duration: the backup's backoff" },
  "packages/core/src/ai/context/ranking.ts": { count: 5, why: "half-lives (durations) and the difference of two UTC midnights" },
  "packages/core/src/ai/folderLog.ts": { count: 1, why: "duration: the first look's grace" },
  "packages/core/src/ai/history.ts": { count: 1, why: "duration: how far back history is kept" },
  "packages/core/src/ai/upkeep/upkeep.ts": { count: 5, why: "durations: unused, repeated and old entries" },
  "packages/core/src/pim/CalDavPimTarget.ts": { count: 1, why: "duration: a year of slack for a server's time range" },
  "packages/core/src/pim/DevicePimTarget.ts": { count: 12, why: "UTC day numbers (Date.UTC / 86 400 000 is exact)" },
  "packages/core/src/pim/PimWorker.ts": { count: 4, why: "the sync horizon in the past and future (a duration from now)" },
  "packages/core/src/sync/deletionJournal.ts": { count: 1, why: "duration: retention" },
  "packages/core/src/sync/SyncWorker.ts": { count: 1, why: "duration: grace before a retraction" },
  "packages/core/src/tasksQuery/dates.ts": { count: 3, why: "UTC day numbers (no local clock)" },
  "packages/core/src/vault/BackupVaultAdapter.ts": { count: 1, why: "duration: backup age" },
  "packages/core/src/vault/summary.ts": { count: 1, why: "difference of two parsed UTC dates" },
  "packages/core/src/vault/taskMetadata.ts": { count: 2, why: "UTC day numbers" },
  "packages/core/src/vault/VersionHistoryService.ts": { count: 1, why: "duration: version age" },
  "packages/core/src/workspace/pairing.ts": { count: 1, why: "duration: a pairing request's longest life" },
  "packages/ui/src/ai/routineView.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/ai/vaultTools.ts": { count: 1, why: "a limit on a range's length, with half a day of slack" },
  "packages/ui/src/base/dependencies.ts": { count: 1, why: "difference of two parsed UTC dates" },
  "packages/ui/src/base/propertyModel.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/graph/vaultMapScene.ts": { count: 5, why: "durations: how old a note is" },
  "packages/ui/src/lib/accountProfile.ts": { count: 1, why: "duration: how long a removed account is remembered" },
  "packages/ui/src/lib/draftJournal.ts": { count: 1, why: "duration: how long a draft is kept" },
  "packages/ui/src/lib/systemIntents.ts": { count: 1, why: "duration: clock slack" },
  "packages/ui/src/lib/zipBackup.ts": { count: 1, why: "duration: backup interval" },
  "packages/ui/src/mail/snooze.ts": { count: 1, why: "duration: grace before an old snooze is pruned" },
  "packages/ui/src/mail/threading.ts": { count: 1, why: "duration: subject match window" },
  "packages/ui/src/pim/calendarForm.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/createUids.ts": { count: 1, why: "duration: how long a created uid is kept" },
  "packages/ui/src/pim/eventChanges.ts": { count: 1, why: "the rounded difference of two local midnights" },
  "packages/ui/src/pim/eventWrite.ts": { count: 4, why: "the sync horizon (the same as PimWorker's), a duration from now" },
  "packages/ui/src/pim/taskReminders.ts": { count: 2, why: "a day of slack in a pre-filter; the reminder's own moment is a local day (localDayMoment)" },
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

describe("a day is two day keys, never start plus 24 hours", () => {
  it("counts every 24-hour constant against its named reason", () => {
    const found: Record<string, number> = {};
    for (const dir of DIRS) {
      for (const file of sources(resolve(ROOT, dir))) {
        const hits = readFileSync(file, "utf8").match(PATTERN);
        if (hits) found[relative(ROOT, file).split("\\").join("/")] = hits.length;
      }
    }
    const unnamed = Object.entries(found).filter(([file, n]) => (ALLOWED[file]?.count ?? 0) < n).map(([file, n]) => `${file} (${n})`);
    expect(unnamed, "a 24-hour constant outside the named durations: take the day from the day keys (dayAgenda.ts) or name the duration here").toEqual([]);
    // A name whose constant is gone goes too, so the list never shields a later one.
    const stale = Object.entries(ALLOWED).filter(([file, { count }]) => (found[file] ?? 0) < count).map(([file]) => file);
    expect(stale).toEqual([]);
  });
});
