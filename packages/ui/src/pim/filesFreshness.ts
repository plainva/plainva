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
 *    held for good, `noFiles`): nothing to wait for, written as before.
 *
 * `FILES_FRESHNESS_CAP_MS` after `since` the mark lets writes through all the same: a file sync built but never
 * started (a step holding the sync, a held folder whose verdict never comes) must not keep a moved appointment's
 * entry on its old date. A run held back meanwhile is run again at the cap (`onReady`), not at some later cycle; and a
 * file worker that has stopped (paused, ended after an error it does not retry) is no file sync to wait for: a return
 * then sets nothing waiting, and a wait for it ends at once (`fileWorker`, `halted`; second review, N11).
 *
 * The rule: no comparison of wall-clock times decides whether a cycle counts (review of the coordination on
 * `66e12d473`, the class of H-Uhr at the deletion verdict). A clock put right after the open would otherwise make no
 * later cycle "begun after", and the write-back would wait for as long as the clock was wrong. Which cycle began
 * after the open or the return is told by a count instead: `expectFiles` and `lapse` start a new round, a cycle takes
 * the round it began in (`cycleStarted`), and only the end of a cycle of the current round makes the mark fresh; a
 * cycle that was already running at a return belongs to the round before; so does one of a worker announced before
 * another (`expectFiles` again). The cap alone reads a clock, a monotonic one (`performance.now`; second review,
 * N13), so a clock put right does not move it; a wait that comes out negative counts as ended all the same.
 */

export type FilesFreshnessState = "opening" | "waiting" | "fresh" | "none";

/** The longest the write-back waits for a file cycle to end, from the vault opening or the app coming back. */
export const FILES_FRESHNESS_CAP_MS = 10 * 60_000;

/** What the mark needs of a file worker: its two hooks, and whether it has stopped after it started. */
export interface FileCycleSource {
  /** Started once and stopped since: no cycle of it will come. False for one not started yet. */
  readonly halted: boolean;
  onCycleStart?: () => number;
  onCycleEnd?: (info: { started: number | undefined }) => void;
}

export interface FilesFreshness {
  /** Whether the write-back may write now. */
  mayWrite(): boolean;
  /** A file sync runs (or is about to) for the vault: wait for a cycle of it that begins from now on. */
  expectFiles(): void;
  /** The worker announced by `expectFiles`: its cycles are reported to the mark, and once it stops none is awaited. */
  fileWorker(worker: FileCycleSource): void;
  /** The vault's sync is set up: where no file sync was announced, there is none to wait for. */
  settle(): void;
  /** No file sync runs for the vault any more (a folder held for good): nothing to wait for. */
  noFiles(): void;
  /** The app came back (from the background, from sleep): a cycle that began before does not count. */
  lapse(): void;
  /** A file cycle begins: the round it belongs to, to be given back at its end (`cycleEnded`). */
  cycleStarted(): number;
  /** A file cycle ended — ok or failed — that began in round `round` (`cycleStarted`); unknown where none was said. */
  cycleEnded(round: number | undefined): void;
  /** A run was held back: `onReady` is called once the mark lets writes through again, at the cap at the latest. */
  heldBack(): void;
  state(): FilesFreshnessState;
}

export interface FilesFreshnessOptions {
  /** A monotonic clock in milliseconds; `performance.now` when absent. */
  now?: () => number;
  capMs?: number;
  onReady?: () => void;
  /** The timer for the cap; `setTimeout` when absent. */
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export function createFilesFreshness(opts: FilesFreshnessOptions = {}): FilesFreshness {
  const now = opts.now ?? (() => performance.now());
  const cap = opts.capMs ?? FILES_FRESHNESS_CAP_MS;
  const setTimer = opts.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = opts.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let state: FilesFreshnessState = "opening";
  let since = now();
  let round = 0;
  let held = false;
  let worker: FileCycleSource | undefined;
  let timer: unknown;
  const ready = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    if (!held) return;
    held = false;
    opts.onReady?.();
  };
  const mayWrite = () => {
    if (state === "fresh" || state === "none") return true;
    // A worker that stopped after it started brings no cycle; one not started yet may still.
    if (state === "waiting" && worker?.halted) return true;
    const waited = now() - since;
    return waited < 0 || waited >= cap;
  };
  const cycleEnded = (began: number | undefined) => {
    if (state !== "waiting" || began !== round) return;
    state = "fresh";
    ready();
  };
  // The cap is kept for a held-back run: at it, the run is made again; a return meanwhile moved it (`lapse`).
  const arm = () => {
    if (timer !== undefined || !held) return;
    const left = Math.max(0, cap - (now() - since));
    timer = setTimer(() => {
      timer = undefined;
      if (!held) return;
      if (mayWrite()) ready();
      else arm();
    }, left);
  };
  return {
    mayWrite,
    expectFiles() {
      // A cycle of a worker announced before (or of none) does not count for this one.
      round++;
      worker = undefined;
      if (state === "waiting") return;
      if (state !== "opening") since = now();
      state = "waiting";
    },
    fileWorker(w) {
      worker = w;
      w.onCycleStart = () => round;
      w.onCycleEnd = ({ started }) => cycleEnded(started);
    },
    settle() {
      if (state !== "opening") return;
      state = "none";
      ready();
    },
    noFiles() {
      state = "none";
      worker = undefined;
      ready();
    },
    lapse() {
      if (state !== "fresh" && state !== "waiting") return;
      // A stopped worker brings no cycle to wait for: as without a file sync.
      if (worker?.halted) return;
      // A cycle running now began before the return: it belongs to the round that ends here.
      round++;
      state = "waiting";
      since = now();
    },
    cycleStarted: () => round,
    cycleEnded,
    heldBack() {
      held = true;
      if (state === "waiting") arm();
    },
    state: () => state,
  };
}

/**
 * One run of the write-back under the mark (both shells): the run is told whether it may write, and where it held
 * something back the mark runs it again once it may. Without a mark (a start outside a boot) it writes as before.
 */
export async function underFilesFreshness<R extends { deferred: number }>(
  mark: FilesFreshness | null | undefined,
  run: (mayWrite: boolean) => Promise<R>
): Promise<R> {
  const res = await run(mark ? mark.mayWrite() : true);
  if (res.deferred > 0) mark?.heldBack();
  return res;
}
