/**
 * Whether the notes here are as fresh as the file sync can make them: the mark the write-back of entries put in the
 * calendar asks before it writes (`runEntryEventSync`, `mayWrite`; anker-wanduhr-je-geraet, part 1 of the
 * coordination's variant, 2026-12-31).
 *
 * The calendar's cycle and the file sync run side by side and wait for each other in neither shell. Right after a
 * vault opens, and after the app comes back (the phone from the background, a desktop from sleep), the calendar's
 * first cycle often ends before the file sync has fetched what another device wrote meanwhile; a write then is made
 * of the note as it lay here before, and where the other device wrote the same anchor the file sync makes a conflict
 * copy of it. So the write-back writes only once a file cycle has ENDED that began after the vault opened or the app
 * came back — failed or not: a device whose file sync never gets through (offline, a refused sign-in, a provider's
 * error) writes after its first failed cycle as before, never not at all.
 *
 * One mark per vault and session: the desktop holds one in each vault it opens in a window (`VaultContext`), the
 * phone one for the vault on screen (`apps/mobile/src/services/filesFreshness.ts`). States:
 *
 *  - `opening`: the vault is opening and it is not decided yet whether a file sync runs; nothing is written.
 *  - `waiting`: a file sync runs, and no cycle of it that began since `since` has ended.
 *  - `fresh`: one has.
 *  - `none`: no file sync runs for the vault (a local vault, files off, a folder service outside Plainva, a folder
 *    held): nothing to wait for, written as before.
 *
 * `FILES_FRESHNESS_CAP_MS` after `since` the mark lets writes through all the same: a file sync built but never
 * started (a step holding the sync, a held folder whose verdict never comes) must not keep a moved appointment's
 * entry on its old date.
 */

export type FilesFreshnessState = "opening" | "waiting" | "fresh" | "none";

/** The longest the write-back waits for a file cycle to end, from the vault opening or the app coming back. */
export const FILES_FRESHNESS_CAP_MS = 10 * 60_000;

export interface FilesFreshness {
  /** Whether the write-back may write now. */
  mayWrite(): boolean;
  /** A file sync runs (or is about to) for the vault: wait for a cycle of it that begins from now on. */
  expectFiles(): void;
  /** The vault's sync is set up: where no file sync was announced, there is none to wait for. */
  settle(): void;
  /** The app came back (from the background, from sleep): a cycle that began before does not count. */
  lapse(): void;
  /** A file cycle ended — ok or failed — that began at `startedAt` (on the same clock as `now`). */
  cycleEnded(startedAt: number): void;
  /** A run was held back: `onReady` is called once the mark lets writes through again. */
  heldBack(): void;
  state(): FilesFreshnessState;
}

export function createFilesFreshness(opts: { now?: () => number; capMs?: number; onReady?: () => void } = {}): FilesFreshness {
  const now = opts.now ?? Date.now;
  const cap = opts.capMs ?? FILES_FRESHNESS_CAP_MS;
  let state: FilesFreshnessState = "opening";
  let since = now();
  let held = false;
  const ready = () => {
    if (!held) return;
    held = false;
    opts.onReady?.();
  };
  return {
    mayWrite: () => state === "fresh" || state === "none" || now() - since >= cap,
    expectFiles() {
      if (state === "waiting") return;
      if (state !== "opening") since = now();
      state = "waiting";
    },
    settle() {
      if (state !== "opening") return;
      state = "none";
      ready();
    },
    lapse() {
      if (state !== "fresh") return;
      state = "waiting";
      since = now();
    },
    cycleEnded(startedAt) {
      if (state !== "waiting" || startedAt < since) return;
      state = "fresh";
      ready();
    },
    heldBack() {
      held = true;
    },
    state: () => state,
  };
}
