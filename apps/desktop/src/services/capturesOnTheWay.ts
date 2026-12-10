/**
 * Journal entries on their way from Today's capture line, kept where they outlive the line (follow-up reviews of the
 * day stream, FA and nachzug-5).
 *
 * The line releases an entry at Enter and writes it behind the field. Until it is written it is nowhere but in the
 * line's chain — and the line can be gone before the write ends: its tab closed, the window closed, the vault switched,
 * the app quit. Leaving asks about none of that (an entry on its way is written whatever the answer), so a write that
 * fails after the line is gone must not take the text with it.
 *
 * So every entry is kept here from Enter until it is written, in the window's storage (synchronous, so it outlives a
 * quit that does not wait). When its write fails and the line is still there, the text goes back into its field and
 * the entry leaves this list. When the line is gone, the entry is marked returned and the window of its vault opens
 * the capture dialog with it (`useReturnedCaptures`). An entry a window left behind — the app quit with it on its way,
 * the window closed or crashed — is offered by the central window, in its vault, once that window's run has stopped.
 *
 * The same rules as the draft journal hold it (`services/draftJournal.ts`, which keeps a note's unsaved text the same
 * way, outside the vault): one list per vault, so "Forget this vault" clears it with the vault's other keys
 * (`collectPerVaultLocalStorageKeys`); entries older than the draft journal's seven days are dropped when the vault's
 * list is read. Like the draft journal, nothing here is cleared when an encrypted workspace locks, and the text lies
 * outside the vault as it was typed.
 */

export interface CaptureOnTheWay {
  id: string;
  /** The window's run that typed it: a live return belongs to that window, a stopped run's entries to the central one. */
  run: string;
  vaultPath: string;
  /** The diary day it was typed for, `YYYY-MM-DD`. */
  dayKey: string;
  text: string;
  task: boolean;
  /** When it was released (ms): the minute its entry gets, also when it is saved from the dialog. */
  at: number;
  /** Its write failed after the line was gone: the window of its vault shows it. */
  returned: boolean;
}

/** One list per vault: the prefix `vaultForget.ts` clears with the vault's other keys. */
export const CAPTURES_ON_THE_WAY_PREFIX = "plainva-captures-on-the-way-";
/** The single list of all vaults the first version kept (8.12.2026); moved into the vaults' lists, then removed. */
const OLD_KEY = "plainva:captures-on-the-way";
/** Each run's last sign of life: an entry of a run that stopped beating is left behind. */
const RUNS_KEY = "plainva-captures-runs";
/** As the draft journal (`RETENTION_MS` in `services/draftJournal.ts`). */
export const CAPTURES_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const RUN_BEAT_MS = 5_000;
/** A run that has not beaten for three beats is gone. */
const RUN_GONE_MS = 3 * RUN_BEAT_MS;

const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const listeners = new Set<(entry: CaptureOnTheWay) => void>();
let counter = 0;

export const capturesOnTheWayKey = (vaultPath: string) => `${CAPTURES_ON_THE_WAY_PREFIX}${vaultPath}`;

function readKey<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    // silent: a list that cannot be read is no list; the entries in the line's chain go on as before.
    return fallback;
  }
}

function writeKey(key: string, value: unknown, empty: boolean): void {
  try {
    if (empty) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // silent: without the window's storage only the copy outside the line is missing, the write goes on.
  }
}

/** The single list of the first version, moved into each vault's list once and removed (nothing of it stays). */
function moveOldList(): void {
  const old = readKey<unknown>(OLD_KEY, null);
  if (old === null) return;
  if (Array.isArray(old)) {
    for (const entry of old as CaptureOnTheWay[]) {
      if (!entry || typeof entry.vaultPath !== "string") continue;
      const list = readKey<CaptureOnTheWay[]>(capturesOnTheWayKey(entry.vaultPath), []);
      if (!list.some((e) => e.id === entry.id)) writeKey(capturesOnTheWayKey(entry.vaultPath), [...list, entry], false);
    }
  }
  writeKey(OLD_KEY, null, true);
}

function listOf(vaultPath: string): CaptureOnTheWay[] {
  moveOldList();
  const list = readKey<unknown>(capturesOnTheWayKey(vaultPath), []);
  if (!Array.isArray(list)) return [];
  const now = Date.now();
  const kept = (list as CaptureOnTheWay[]).filter((e) => now - e.at <= CAPTURES_RETENTION_MS);
  if (kept.length !== list.length) storeList(vaultPath, kept);
  return kept;
}

function storeList(vaultPath: string, list: readonly CaptureOnTheWay[]): void {
  writeKey(capturesOnTheWayKey(vaultPath), list, list.length === 0);
}

/** This run's sign of life; also forgets runs long gone. */
export function beatRun(): void {
  const now = Date.now();
  const runs = readKey<Record<string, number>>(RUNS_KEY, {});
  const next: Record<string, number> = { [RUN]: now };
  for (const [run, seen] of Object.entries(runs)) if (run !== RUN && now - seen <= CAPTURES_RETENTION_MS) next[run] = seen;
  writeKey(RUNS_KEY, next, false);
}

function runGone(run: string): boolean {
  if (run === RUN) return false;
  const seen = readKey<Record<string, number>>(RUNS_KEY, {})[run];
  return seen === undefined || Date.now() - seen > RUN_GONE_MS;
}

/** Keeps an entry from Enter until it is settled; returns its id. */
export function keepOnTheWay(entry: Omit<CaptureOnTheWay, "id" | "run" | "returned">): string {
  beatRun();
  const id = `${RUN}-${++counter}`;
  storeList(entry.vaultPath, [...listOf(entry.vaultPath), { ...entry, id, run: RUN, returned: false }]);
  return id;
}

/** Its write ended and nothing is owed any more: written, back in its field, or saved or discarded in the dialog. */
export function settleOnTheWay(id: string, vaultPath: string): void {
  const list = listOf(vaultPath);
  if (list.some((e) => e.id === id)) storeList(vaultPath, list.filter((e) => e.id !== id));
}

/** Its write failed after the line was gone: kept, and handed to the window of its vault. */
export function returnOnTheWay(id: string, vaultPath: string): void {
  let returned: CaptureOnTheWay | null = null;
  storeList(vaultPath, listOf(vaultPath).map((e) => (e.id === id ? (returned = { ...e, returned: true }) : e)));
  if (returned) for (const listener of listeners) listener(returned);
}

/**
 * What the window of `vaultPath` shows now: its own returned entries, and — in the central window only — the entries
 * of runs that have stopped (the app quit, a window closed or crashed), whether returned or still on their way then.
 * A live window's entries are never taken: it writes or returns them itself.
 */
export function claimOnTheWay(vaultPath: string, takesLeftovers: boolean): CaptureOnTheWay[] {
  return listOf(vaultPath).filter((e) => (e.run === RUN ? e.returned : takesLeftovers && runGone(e.run)));
}

/** Told of each entry of this window returned from now on. */
export function onReturnedOnTheWay(listener: (entry: CaptureOnTheWay) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tests only: the run as a restart would start it. */
export const RUN_FOR_TESTS = RUN;
