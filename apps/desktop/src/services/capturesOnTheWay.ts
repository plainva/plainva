/**
 * Journal entries on their way from Today's capture line, kept where they outlive the line (follow-up review of the
 * day stream, FA).
 *
 * The line releases an entry at Enter and writes it behind the field. Until it is written it is nowhere but in the
 * line's chain — and the line can be gone before the write ends: its tab closed, the window closed, the vault switched,
 * the app quit. Leaving asks about none of that (an entry on its way is written whatever the answer), so a write that
 * fails after the line is gone must not take the text with it.
 *
 * So every entry is kept here from Enter until it is written, in the window's storage (synchronous, so it outlives a
 * quit that does not wait). When its write fails and the line is still there, the text goes back into its field and
 * the entry leaves this list. When the line is gone, the entry is marked returned and the window of its vault opens
 * the capture dialog with it (`useReturnedCaptures`). An entry that was still on its way when the app went — its write
 * cut at the deadline, or never begun — is offered the same way at the next start, in the vault it belongs to: it may
 * have been written after all, so it is shown, never written again unasked.
 */

export interface CaptureOnTheWay {
  id: string;
  /** The window's run that typed it: a live return belongs to that window, a leftover to the next start. */
  run: string;
  vaultPath: string;
  /** The diary day it was typed for, `YYYY-MM-DD`. */
  dayKey: string;
  text: string;
  task: boolean;
  /** When it was released (ms). */
  at: number;
  /** Its write failed after the line was gone: the window of its vault shows it. */
  returned: boolean;
}

const KEY = "plainva:captures-on-the-way";
const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const RUN_START = Date.now();
const listeners = new Set<(entry: CaptureOnTheWay) => void>();
let counter = 0;

function read(): CaptureOnTheWay[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as CaptureOnTheWay[]) : [];
  } catch {
    // silent: a list that cannot be read is no list; the entries in the line's chain go on as before.
    return [];
  }
}

function write(list: readonly CaptureOnTheWay[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // silent: without the window's storage only the copy outside the line is missing, the write goes on.
  }
}

/** Keeps an entry from Enter until it is settled; returns its id. */
export function keepOnTheWay(entry: Omit<CaptureOnTheWay, "id" | "run" | "returned">): string {
  const id = `${RUN}-${++counter}`;
  write([...read(), { ...entry, id, run: RUN, returned: false }]);
  return id;
}

/** Its write ended and nothing is owed any more: written, back in its field, or saved or discarded in the dialog. */
export function settleOnTheWay(id: string): void {
  const list = read();
  if (list.some((e) => e.id === id)) write(list.filter((e) => e.id !== id));
}

/** Its write failed after the line was gone: kept, and handed to the window of its vault. */
export function returnOnTheWay(id: string): void {
  let returned: CaptureOnTheWay | null = null;
  write(read().map((e) => (e.id === id ? (returned = { ...e, returned: true }) : e)));
  if (returned) for (const listener of listeners) listener(returned);
}

/**
 * What the window of `vaultPath` shows now: its own returned entries, and — in the central window only, which starts
 * first — the entries an earlier run of the app left behind (returned, or still on their way when it went). Another
 * window started later would take the central window's live entries for leftovers.
 */
export function claimOnTheWay(vaultPath: string, takesLeftovers: boolean): CaptureOnTheWay[] {
  return read().filter((e) => e.vaultPath === vaultPath && (e.run === RUN ? e.returned : takesLeftovers && e.at < RUN_START));
}

/** Told of each entry of this window returned from now on. */
export function onReturnedOnTheWay(listener: (entry: CaptureOnTheWay) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
