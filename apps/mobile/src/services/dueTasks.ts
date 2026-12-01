import {
  loadDayDueTasks,
  noteTaskTick,
  tickCompletes,
  type DayDueTasks,
  type PlannerRow,
} from "@plainva/ui";
import { getMobileSettings } from "./mobileSettings";
import { pimSyncNow } from "./pim/pimService";
import { syncSoon } from "./syncService";
import { setTaskDone, type TaskCompletionResult } from "./taskCompletionAction";
import { vaultOps, type MobileVault } from "./vaultService";

/**
 * The tasks a day surface of the phone shows — the Today screen, the calendar,
 * the widgets — loaded once, from both sources. The loading itself is the one
 * both shells share (`loadDayDueTasks`, plan C5); the phone hands in its
 * settings, its index and its reads.
 */
export type PhoneDueTasks = DayDueTasks;

/** Where the search jump lands for a task — shared with the desktop's Today view. */
export { taskJumpTerm } from "@plainva/ui";

export function loadPhoneDueTasks(vault: MobileVault): Promise<PhoneDueTasks> {
  return loadDayDueTasks({
    taskDatabase: getMobileSettings().taskDatabase,
    readTextFile: (path) => vaultOps.read(vault, path),
    query: vault.queryService ?? null,
  });
}

/**
 * A tick on a task row of a day surface: open or in progress becomes done,
 * done or cancelled open again — each source the way it is stored. A database
 * entry through `setTaskDone` (completion model, the next occurrence of a
 * repeating task, the provider sync); a checkbox through `vaultOps.update` on
 * the note as it lies there, with the line found again in it (`noteTaskTick`)
 * — the write the task screen's own box makes.
 *
 * Throws what the vault throws; the caller says it.
 */
export async function tickPhoneDueTask(vault: MobileVault, row: PlannerRow): Promise<TaskCompletionResult> {
  const done = tickCompletes(row);
  if (row.source === "database") {
    const result = await setTaskDone(row.path, done);
    if (result.changed) {
      syncSoon();
      // A task mirrored from a provider list goes there with the next cycle —
      // asked for now, not in two minutes.
      pimSyncNow();
    }
    return result;
  }
  if (!row.line) return { changed: false };
  const update = await vaultOps.update(vault, row.path, noteTaskTick(row.line, done));
  if (update.changed) syncSoon();
  return { changed: update.changed };
}
