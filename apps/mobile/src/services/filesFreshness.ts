// The module alone, not the barrel: the PIM runtime that reads the mark loads no more of the shared UI than before.
import { createFilesFreshness, type FilesFreshness } from "@plainva/ui/filesFreshness";

export { underFilesFreshness } from "@plainva/ui/filesFreshness";

/**
 * The phone's `FilesFreshness` (packages/ui `filesFreshness.ts`): one mark for the vault on screen, made anew each
 * time a vault boots (`startSyncAfterBoot`), so a second vault, a switch and a reopen each start from "opening".
 *
 * Who moves it: `startSyncAfterBoot` opens it and settles it once the start has decided; each file worker the start
 * builds (plain or encrypted) sets it waiting and reports its ended cycles; the PIM worker's return (`onResume`, the
 * app back from the background) sets it waiting again. The write-back of calendar entries reads it
 * (`runMobileEntryEventSync`) and runs again the moment a held-back run may write (`onFilesFresh`).
 */
let current: { vaultId: string; mark: FilesFreshness } | null = null;
const readyListeners = new Set<() => void>();

/** A vault boots: its mark starts at "opening". */
export function openFilesFreshness(vaultId: string): FilesFreshness {
  const mark = createFilesFreshness({
    onReady: () => {
      for (const listener of readyListeners) listener();
    },
  });
  current = { vaultId, mark };
  return mark;
}

/** The mark of this vault, or null where it was not opened (a start outside a boot of it). */
export function filesFreshnessOf(vaultId: string): FilesFreshness | null {
  return current?.vaultId === vaultId ? current.mark : null;
}

/** Called each time a held-back write-back may run; returns the unsubscribe. */
export function onFilesFresh(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => readyListeners.delete(listener);
}

/** Test seam. */
export function __resetFilesFreshnessForTest(): void {
  current = null;
  readyListeners.clear();
}
