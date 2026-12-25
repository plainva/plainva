import { hearGap, tellPathChange, type PathChange } from "./fileMoved";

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
 * swapped too. Named limit: a window that began to listen after a sender had
 * told changes (opened later) waits for those once, `ORDER_WAIT_MS`, before
 * the first change it hears is told, and a gap stands before it.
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

/** The sender's side: the next number for a change told for `vaultPath`. Taken in landing order, before anything is awaited. */
export function stampPathChange(vaultPath: string, change: PathChange): Required<PathChangeMessage> {
  const n = (told.get(vaultPath) ?? 0) + 1;
  told.set(vaultPath, n);
  return { change, n, epoch: EPOCH };
}

export const ORDER_WAIT_MS = 1500;

export interface PathChangeReceiverDeps {
  tell(vaultPath: string, change: PathChange): void;
  gap(vaultPath: string): void;
  schedule(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  waitMs?: number;
}

type Sender = { vaultPath: string; next: number; held: Map<number, PathChange>; timer: unknown; told: Set<number> };

/** How many told numbers a sender keeps, to know a change delivered again from one that came late. */
const TOLD_KEPT = 512;

/** The receiver's side (exported for its test): tells each change in its sender's order. */
export function createPathChangeReceiver(deps: PathChangeReceiverDeps) {
  const senders = new Map<string, Sender>();
  const waitMs = deps.waitMs ?? ORDER_WAIT_MS;

  const release = (sender: Sender) => {
    for (let change = sender.held.get(sender.next); change !== undefined; change = sender.held.get(sender.next)) {
      sender.held.delete(sender.next);
      sender.told.add(sender.next);
      if (sender.told.size > TOLD_KEPT) sender.told.delete(sender.told.values().next().value as number);
      sender.next += 1;
      deps.tell(sender.vaultPath, change);
    }
    if (sender.held.size === 0 && sender.timer !== null) {
      deps.cancel(sender.timer);
      sender.timer = null;
    }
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

  return (vaultPath: string, from: string, message: PathChangeMessage): void => {
    if (message.n === undefined || message.epoch === undefined || !Number.isInteger(message.n)) {
      // Nothing to order by: a gap first, so no trail rests on where it stands.
      deps.gap(vaultPath);
      deps.tell(vaultPath, message.change);
      return;
    }
    const key = `${from}\u0000${message.epoch}\u0000${vaultPath}`;
    let sender = senders.get(key);
    if (!sender) {
      sender = { vaultPath, next: 1, held: new Map(), timer: null, told: new Set() };
      senders.set(key, sender);
    }
    if (message.n < sender.next) {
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
      const waiting = sender;
      sender.timer = deps.schedule(() => giveUp(waiting), waitMs);
    }
  };
}

/** This window's receiver, telling its tabs and editors (`tellPathChange`). */
export const receivePathChange = createPathChangeReceiver({
  tell: tellPathChange,
  gap: hearGap,
  schedule: (run, ms) => window.setTimeout(run, ms),
  cancel: (handle) => window.clearTimeout(handle as number),
});
