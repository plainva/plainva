import { hearGap, tellPathChange, tellPathChanges, type PathChange } from "./fileMoved";
import { getWindowBus } from "./windowBus";

/**
 * The changes the owner's chain tells over the bus, heard in the order they
 * landed (second review, F8). Tauri runs every `emit` as a task of its own
 * (`plugin:event|emit` is an async command, spawned on the async runtime), so
 * two broadcasts of one window can reach another window swapped. The trail
 * (`followNote`) is only sound on changes heard in landing order: A to B heard
 * after B to C leaves it pointing at a name another note may hold.
 *
 * So the sender numbers each change it tells, per vault and per load of the
 * window (`epoch`), and the receiver tells its window the changes in that
 * order: a change that comes early waits for the ones before it, for a
 * moment (`ORDER_WAIT_MS`). One that never comes, or one that comes after its
 * successors were told, leaves a gap in the record (`hearGap`): no trail
 * crosses it, and the editor refuses as it does for an unexplained move. A
 * change that comes late is not told at all - told now, it would move a tab
 * that already followed what came after it.
 *
 * A change delivered twice (the same number again, once it was told) is
 * nothing new and is dropped; only a number never told counts as late.
 *
 * Every sender's count starts at 1, so the first two a window hears may come
 * swapped too. A window that began to listen after the sender had told
 * changes (opened later, the usual case: the owner counts from its own start)
 * asks the sender for its count when it first hears it with a number above 1
 * (`askCount`), and goes on from there at once: waiting out `ORDER_WAIT_MS`
 * for changes it was never going to hear held its first change back, and a
 * tab with unsaved text stood on the old name all that while (first review of
 * the follow-up, H1). Changes it heard at or below that count came while it
 * began to listen; whether one before them is still on its way is not proven,
 * so a gap stands before them. Without an answer (an older owner, a lost
 * message) the wait ends as for a change that never comes.
 *
 * Every change held is a moment in which this window's record is behind the
 * vault: an old name may already hold another note. So no write of this
 * window goes out while one is held (`pathChangesSettled`, waited for by
 * `RemoteVaultAdapter` and the editor's autosave), and a write whose path a
 * change told meanwhile moved or removed is refused, as for a file that is
 * gone; the editor carries its text where the change says.
 */
export interface PathChangeMessage {
  change: PathChange;
  /** The change's number among the ones this sender told for this vault, from 1. */
  n?: number;
  /** One per load of the sending window: a window that loaded again counts anew. */
  epoch?: string;
}

const EPOCH = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const told = new Map<string, number>();

/** The sender's side: how many changes it told for `vaultPath` so far, asked by a window that began to listen late. */
export interface PathChangeCount { epoch: string; n: number }
export function pathChangeCount(vaultPath: string): PathChangeCount {
  return { epoch: EPOCH, n: told.get(vaultPath) ?? 0 };
}

/** The sender's side: the next number for a change told for `vaultPath`. Taken in landing order, before anything is awaited. */
export function stampPathChange(vaultPath: string, change: PathChange): Required<PathChangeMessage> {
  const n = (told.get(vaultPath) ?? 0) + 1;
  told.set(vaultPath, n);
  return { change, n, epoch: EPOCH };
}

export const ORDER_WAIT_MS = 1500;

export interface PathChangeReceiverDeps {
  tell(vaultPath: string, change: PathChange): void;
  /** A run of changes released together: all in the record before the first is said (`tellPathChanges`). */
  tellAll?(vaultPath: string, changes: readonly PathChange[]): void;
  gap(vaultPath: string): void;
  schedule(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  /** The sender's count now, for a window that began to listen after it had told changes. */
  askCount?(vaultPath: string): Promise<PathChangeCount>;
  waitMs?: number;
}

/** `next: null`: where this sender's count stands is not known yet (its count was asked). */
type Sender = { vaultPath: string; epoch: string; next: number | null; held: Map<number, PathChange>; timer: unknown; told: Set<number> };

/** How many told numbers a sender keeps, to know a change delivered again from one that came late. */
const TOLD_KEPT = 512;

/** The receiver's side (exported for its test): tells each change in its sender's order. */
export function createPathChangeReceiver(deps: PathChangeReceiverDeps) {
  const senders = new Map<string, Sender>();
  const waitMs = deps.waitMs ?? ORDER_WAIT_MS;
  const waiting: Array<{ vaultPath: string; resolve: () => void }> = [];

  const holding = (vaultPath: string): boolean => {
    for (const sender of senders.values()) if (sender.vaultPath === vaultPath && sender.held.size > 0) return true;
    return false;
  };
  const settledNow = () => {
    for (let i = waiting.length - 1; i >= 0; i--) {
      if (holding(waiting[i].vaultPath)) continue;
      const [done] = waiting.splice(i, 1);
      done.resolve();
    }
  };

  const release = (sender: Sender) => {
    if (sender.next === null) return;
    const run: PathChange[] = [];
    for (let change = sender.held.get(sender.next); change !== undefined; change = sender.held.get(sender.next)) {
      sender.held.delete(sender.next);
      sender.told.add(sender.next);
      if (sender.told.size > TOLD_KEPT) sender.told.delete(sender.told.values().next().value as number);
      sender.next += 1;
      run.push(change);
    }
    if (run.length > 1 && deps.tellAll) deps.tellAll(sender.vaultPath, run);
    else for (const change of run) deps.tell(sender.vaultPath, change);
    if (sender.held.size === 0 && sender.timer !== null) {
      deps.cancel(sender.timer);
      sender.timer = null;
    }
    settledNow();
  };

  // The ones before the earliest held change are not coming in time: a gap,
  // then on with what is there, in order, a gap before each further hole.
  const giveUp = (sender: Sender) => {
    sender.timer = null;
    while (sender.held.size > 0) {
      deps.gap(sender.vaultPath);
      sender.next = Math.min(...sender.held.keys());
      release(sender);
    }
  };

  // The sender's count as it stood when it answered: what it tells after
  // that, this window hears. What it heard at or below it came while it began
  // to listen, a gap before it (see the file's head).
  const counted = (sender: Sender, count: PathChangeCount) => {
    if (sender.next !== null || count.epoch !== sender.epoch || !Number.isInteger(count.n)) return;
    const early = [...sender.held.keys()].filter((n) => n <= count.n);
    if (early.length > 0) {
      // From its first change on, nothing can be missing before them.
      sender.next = Math.min(...early);
      if (sender.next > 1) deps.gap(sender.vaultPath);
    } else {
      sender.next = count.n + 1;
    }
    release(sender);
  };

  const receive = (vaultPath: string, from: string, message: PathChangeMessage): void => {
    if (message.n === undefined || message.epoch === undefined || !Number.isInteger(message.n)) {
      // Nothing to order by: a gap first, so no trail rests on where it stands.
      deps.gap(vaultPath);
      deps.tell(vaultPath, message.change);
      return;
    }
    const key = `${from}\u0000${message.epoch}\u0000${vaultPath}`;
    let sender = senders.get(key);
    if (!sender) {
      // Heard from its first change on, or asked where its count stands.
      const fresh: Sender = { vaultPath, epoch: message.epoch, next: message.n === 1 || !deps.askCount ? 1 : null, held: new Map(), timer: null, told: new Set() };
      sender = fresh;
      senders.set(key, fresh);
      if (fresh.next === null) {
        deps.askCount!(vaultPath).then((count) => counted(fresh, count), () => { /* no answer: the wait ends it */ });
      }
    }
    if (sender.next !== null && message.n < sender.next) {
      // Told already: the same change delivered again, nothing new.
      if (sender.told.has(message.n)) return;
      // After its successors: its place in the record is lost.
      deps.gap(vaultPath);
      return;
    }
    // Held already, delivered again: the same change, set again.
    sender.held.set(message.n, message.change);
    release(sender);
    if (sender.held.size > 0 && sender.timer === null) {
      const pending = sender;
      sender.timer = deps.schedule(() => giveUp(pending), waitMs);
    }
  };
  return Object.assign(receive, {
    /** Whether a change of `vaultPath` waits here to be told. */
    holding,
    /** Resolves once no change of `vaultPath` waits to be told. */
    settled(vaultPath: string): Promise<void> {
      if (!holding(vaultPath)) return Promise.resolve();
      return new Promise<void>((resolve) => { waiting.push({ vaultPath, resolve }); });
    },
  });
}

/** This window's receiver, telling its tabs and editors (`tellPathChange`). */
export const receivePathChange = createPathChangeReceiver({
  tell: tellPathChange,
  tellAll: tellPathChanges,
  gap: hearGap,
  schedule: (run, ms) => window.setTimeout(run, ms),
  cancel: (handle) => window.clearTimeout(handle as number),
  askCount: (vaultPath) => getWindowBus().then((bus) => bus.request("path-change-count", {}, { vaultPath })),
});

/** Whether this window holds a change of `vaultPath` back: its record is behind the vault. */
export const pathChangesHeld = (vaultPath: string): boolean => receivePathChange.holding(vaultPath);
/** Resolves once this window holds no change of `vaultPath` back. */
export const pathChangesSettled = (vaultPath: string): Promise<void> => receivePathChange.settled(vaultPath);
