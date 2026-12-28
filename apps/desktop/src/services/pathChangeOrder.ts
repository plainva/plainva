import { hearGap, pathAfter, tellPathChange, tellPathChanges, type PathChange } from "./fileMoved";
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
 * swapped too, and a window that begins to listen after the sender told
 * changes (opened later, the usual case: the owner counts from its own start,
 * or back in a vault it left) hears none of the ones before. So the moment it
 * begins to listen for a vault it asks the owner where its count stands
 * (`begin`, `askCount`). What the owner tells after it answered, the window
 * hears; a change at or below the answer was told before it, either before the
 * window listened (never coming, nothing to wait for) or while it began to
 * (on its way). Which, no answer can say. So a number that may still be on its
 * way is never given up early: until `ORDER_WAIT_MS` has passed since the
 * answer (by then whatever was told before it has come, the wait every early
 * change gets), the window holds what it hears of that sender and starts from
 * the lowest it heard; after that, from the answer on, at once. Asked only
 * once a change was heard, the answer cut off a change still on its way and
 * it was never told (second review of the follow-up, H1); and a window that
 * did not ask held its first change for the whole wait (first review, H1).
 * Without an answer (an older owner, a lost message, an owner of another
 * load) the wait ends as for a change that never comes.
 *
 * Every change held is a moment in which this window's record is behind the
 * vault: an old name may already hold another note. So no write of this
 * window goes out while one is held (`pathChangesSettled`, waited for by
 * `RemoteVaultAdapter` and the editor's autosave), and goes out in the order
 * it came once none is. A write whose path a change told meanwhile moved or
 * removed is refused, as for a file that is gone; the editor carries its text
 * where the change says. Across a gap the window cannot know where the path
 * stands, the owner can: the write goes out only if the owner says no change
 * since the last one the window's record holds touched that path
 * (`pathUntouchedSince`, `coveredMark`), else it is refused (second review,
 * F-A: refusing every write across a gap failed saves of untouched notes).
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

/** The sender's side: the changes it told last, per vault, to say whether one touched a path. */
const recent = new Map<string, Array<{ n: number; change: PathChange }>>();
/** How many told changes the sender keeps for `pathUntouchedSince`. */
const RECENT_KEPT = 512;

/** The sender's side: the next number for a change told for `vaultPath`. Taken in landing order, before anything is awaited. */
export function stampPathChange(vaultPath: string, change: PathChange): Required<PathChangeMessage> {
  const n = (told.get(vaultPath) ?? 0) + 1;
  told.set(vaultPath, n);
  const kept = recent.get(vaultPath) ?? [];
  kept.push({ n, change });
  if (kept.length > RECENT_KEPT) kept.shift();
  recent.set(vaultPath, kept);
  return { change, n, epoch: EPOCH };
}

/** Whether a write at `path` lands where it did before `change`: nothing moved or removed it, nothing came to stand on it. */
function touches(path: string, change: PathChange): boolean {
  if (pathAfter(path, change) !== undefined) return true;
  return change.kind === "moved" && (path === change.to || path.startsWith(`${change.to}/`));
}

/**
 * The sender's side: whether no change it told for `vaultPath` after number
 * `n` of load `epoch` touched `path`. False when that is not known (another
 * load, or older than what it keeps): a write is refused rather than guessed.
 */
export function pathUntouchedSince(vaultPath: string, path: string, epoch: string, n: number): boolean {
  if (epoch !== EPOCH || !Number.isInteger(n) || n < 0) return false;
  const kept = recent.get(vaultPath) ?? [];
  const count = told.get(vaultPath) ?? 0;
  if (n > count) return false;
  const oldest = kept.length > 0 ? kept[0].n : count + 1;
  if (n < oldest - 1) return false;
  return !kept.some((entry) => entry.n > n && touches(path, entry.change));
}

export const ORDER_WAIT_MS = 1500;

export interface PathChangeReceiverDeps {
  tell(vaultPath: string, change: PathChange): void;
  /** A run of changes released together: all in the record before the first is said (`tellPathChanges`). */
  tellAll?(vaultPath: string, changes: readonly PathChange[]): void;
  gap(vaultPath: string): void;
  schedule(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  /** The sender's count now, asked when the window begins to listen for a vault. */
  askCount?(vaultPath: string): Promise<PathChangeCount>;
  /** Milliseconds, for the wait after an answer. */
  now?(): number;
  waitMs?: number;
}

/**
 * `next: null`: where this sender's count stands is not known yet. `covered`:
 * every number up to it is in this window's record or came before it listened;
 * it never passes a gap (null: not known). `openUntil`: until then a number
 * below `next` may still be on its way, so nothing of this sender is told;
 * `answered`: the answer it waits past, any number up to it still missing then
 * was told while the window did not listen.
 */
type Sender = {
  vaultPath: string; epoch: string; next: number | null; held: Map<number, PathChange>; timer: unknown; told: Set<number>;
  covered: number | null; broken: boolean; openUntil: number | null; answered: number; heardAt: number;
};
/** What the owner answered when this window began to listen for a vault; "asking" while the question is open. */
type Base = { epoch: string; n: number; at: number } | "asking";

/** How many told numbers a sender keeps, to know a change delivered again from one that came late. */
const TOLD_KEPT = 512;

/** The receiver's side (exported for its test): tells each change in its sender's order. */
export function createPathChangeReceiver(deps: PathChangeReceiverDeps) {
  const senders = new Map<string, Sender>();
  const bases = new Map<string, Base>();
  const waitMs = deps.waitMs ?? ORDER_WAIT_MS;
  const now = deps.now ?? (() => Date.now());
  const waiting: Array<{ vaultPath: string; resolve: () => void }> = [];
  let heard = 0;

  const holding = (vaultPath: string): boolean => {
    for (const sender of senders.values()) if (sender.vaultPath === vaultPath && sender.held.size > 0) return true;
    return false;
  };
  // In the order they came (second review of the follow-up, F-B).
  const settledNow = () => {
    const ready = waiting.filter((entry) => !holding(entry.vaultPath));
    if (ready.length === 0) return;
    waiting.splice(0, waiting.length, ...waiting.filter((entry) => !ready.includes(entry)));
    for (const entry of ready) entry.resolve();
  };
  const stopTimer = (sender: Sender) => {
    if (sender.timer !== null) deps.cancel(sender.timer);
    sender.timer = null;
  };
  const gap = (sender: Sender) => {
    sender.broken = true;
    deps.gap(sender.vaultPath);
  };

  /** Tells what is held from `next` on, in order: how many it told. */
  const tellRun = (sender: Sender & { next: number }): number => {
    const run: PathChange[] = [];
    for (let change = sender.held.get(sender.next); change !== undefined; change = sender.held.get(sender.next)) {
      sender.held.delete(sender.next);
      sender.told.add(sender.next);
      if (sender.told.size > TOLD_KEPT) sender.told.delete(sender.told.values().next().value as number);
      sender.next += 1;
      run.push(change);
    }
    if (!sender.broken && sender.covered !== null) sender.covered = sender.next - 1;
    if (run.length > 1 && deps.tellAll) deps.tellAll(sender.vaultPath, run);
    else for (const change of run) deps.tell(sender.vaultPath, change);
    return run.length;
  };

  // Each hole waits on its own (third review of the follow-up, H2): once
  // something is told and something is still held, the hole now first begins
  // its wait, as if it came then. Counted from the first hole of a stretch, the
  // wait of an earlier hole gave up a change only milliseconds on its way.
  const release = (sender: Sender) => {
    if (sender.next === null) return;
    let answered: number | null = null;
    if (sender.openUntil !== null) {
      if (now() < sender.openUntil) return;
      sender.openUntil = null;
      answered = sender.answered;
    }
    let moved = tellRun(sender as Sender & { next: number }) > 0;
    // The wait after the answer is over: a number up to it still missing was
    // told while this window did not listen and is not coming. A gap at once,
    // on from the next held, never past a number after the answer.
    while (answered !== null && sender.held.size > 0 && sender.next <= answered) {
      gap(sender);
      sender.next = Math.min(Math.min(...sender.held.keys()), answered + 1);
      tellRun(sender as Sender & { next: number });
      moved = true;
    }
    if (sender.held.size === 0) stopTimer(sender);
    else if (moved) {
      stopTimer(sender);
      sender.timer = deps.schedule(() => giveUp(sender), waitMs);
    }
    settledNow();
  };

  // Held still when the wait of the first hole ends: the ones in it are not
  // coming. A gap, then on with what is there; a further hole waits on its own.
  // A sender whose count was never known starts there.
  const giveUp = (sender: Sender) => {
    sender.timer = null;
    if (sender.held.size === 0) return;
    gap(sender);
    sender.next = Math.min(...sender.held.keys());
    release(sender);
    hold(sender);
  };
  // The wait after the answer ended: whatever was told before it has come.
  // From the lowest heard, or from the answer on, nothing to wait for below.
  const opened = (sender: Sender) => {
    sender.timer = null;
    release(sender);
    hold(sender);
  };
  const hold = (sender: Sender) => {
    if (sender.held.size === 0 || sender.timer !== null) return;
    if (sender.openUntil !== null) sender.timer = deps.schedule(() => opened(sender), Math.max(0, sender.openUntil - now()));
    else sender.timer = deps.schedule(() => giveUp(sender), waitMs);
  };

  /** Where a sender of load `epoch` starts, by the answer for its vault. */
  const startFrom = (sender: Sender, base: Base | undefined, n: number) => {
    if (base === "asking") return;
    if (base && base.epoch === sender.epoch) {
      sender.next = base.n + 1;
      sender.covered = base.n;
      const until = base.at + waitMs;
      // Nothing can be on its way below the first number, nor after the wait.
      if (base.n > 0 && now() < until) {
        sender.openUntil = until;
        sender.answered = base.n;
        const below = [...sender.held.keys(), n].filter((k) => k <= base.n);
        if (below.length > 0) sender.next = Math.min(...below);
      }
      return;
    }
    if (n === 1) { sender.next = 1; sender.covered = 0; }
  };

  // Asked when this window begins to listen for a vault, at its first load or
  // back from another (second review of the follow-up, F-C: back in a vault,
  // the window waited out every change it missed while away).
  const begin = (vaultPath: string) => {
    if (!deps.askCount) return;
    bases.set(vaultPath, "asking");
    // `.then` on what it returns, as it comes: an answer is applied the moment it lands.
    void deps.askCount(vaultPath).then((count) => {
      if (bases.get(vaultPath) !== "asking" || !count || typeof count.epoch !== "string" || !Number.isInteger(count.n) || count.n < 0) return;
      const base: Base = { epoch: count.epoch, n: count.n, at: now() };
      bases.set(vaultPath, base);
      for (const sender of senders.values()) {
        if (sender.vaultPath !== vaultPath || sender.epoch !== base.epoch) continue;
        // Heard all along: nothing it missed.
        if (sender.next !== null && sender.next > base.n) continue;
        // Back from another vault: what was told meanwhile is not in the record.
        const back = sender.next !== null;
        const covered = sender.covered;
        stopTimer(sender);
        startFrom(sender, base, sender.held.size > 0 ? Math.min(...sender.held.keys()) : base.n + 1);
        if (back) {
          gap(sender);
          sender.covered = covered;
        }
        const start = sender.next ?? 0;
        for (const k of [...sender.held.keys()]) if (k < start) sender.held.delete(k);
        hold(sender);
        release(sender);
      }
      settledNow();
    }, () => { if (bases.get(vaultPath) === "asking") bases.delete(vaultPath); });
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
      sender = { vaultPath, epoch: message.epoch, next: null, held: new Map(), timer: null, told: new Set(), covered: null, broken: false, openUntil: null, answered: 0, heardAt: 0 };
      senders.set(key, sender);
      startFrom(sender, bases.get(vaultPath), message.n);
    }
    sender.heardAt = ++heard;
    const n = message.n;
    if (sender.next !== null && n < sender.next) {
      // Told already: the same change delivered again, nothing new.
      if (sender.told.has(n)) return;
      if (sender.openUntil !== null) {
        // On its way while the window began to listen: the start moves down.
        sender.next = n;
      } else {
        // After its successors: its place in the record is lost.
        gap(sender);
        return;
      }
    }
    if (sender.next === null && n === 1) { sender.next = 1; sender.covered = 0; stopTimer(sender); }
    // Held already, delivered again: the same change, set again.
    sender.held.set(n, message.change);
    release(sender);
    hold(sender);
  };
  return Object.assign(receive, {
    /** This window began to listen for `vaultPath`: it asks where the owner's count stands. */
    begin,
    /** Whether a change of `vaultPath` waits here to be told. */
    holding,
    /** Resolves once no change of `vaultPath` waits to be told, in the order asked. */
    settled(vaultPath: string): Promise<void> {
      if (!holding(vaultPath)) return Promise.resolve();
      return new Promise<void>((resolve) => { waiting.push({ vaultPath, resolve }); });
    },
    /** The last change of `vaultPath` this window's record is sure to hold, by the sender heard last. */
    coveredMark(vaultPath: string): { epoch: string; n: number } | null {
      let last: Sender | null = null;
      for (const sender of senders.values()) if (sender.vaultPath === vaultPath && (!last || sender.heardAt > last.heardAt)) last = sender;
      if (!last) return null;
      // Still waiting for what may be on its way: only the start is sure.
      if (last.openUntil !== null || last.covered === null) return last.next === 1 || last.openUntil !== null ? { epoch: last.epoch, n: 0 } : null;
      return { epoch: last.epoch, n: last.covered };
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
  now: () => performance.now(),
});

/** Whether this window holds a change of `vaultPath` back: its record is behind the vault. */
export const pathChangesHeld = (vaultPath: string): boolean => receivePathChange.holding(vaultPath);
/** Resolves once this window holds no change of `vaultPath` back. */
export const pathChangesSettled = (vaultPath: string): Promise<void> => receivePathChange.settled(vaultPath);

let listening = false;
let listeningFor: string | null = null;
/** This window's listener for the owner's path changes is in place: it asks for the vault it is on. */
export function pathChangesListening(on: boolean): void {
  listening = on;
  if (on && listeningFor) receivePathChange.begin(listeningFor);
}
/** This window is on `vaultPath` now: once it listens, it asks where the owner's count stands there. */
export function listenForPathChanges(vaultPath: string | null): void {
  if (vaultPath === listeningFor) return;
  listeningFor = vaultPath;
  if (listening && vaultPath) receivePathChange.begin(vaultPath);
}
/** The last change of `vaultPath` this window's record is sure to hold, for the owner to judge a write across a gap. */
export const pathChangeCoveredMark = (vaultPath: string) => receivePathChange.coveredMark(vaultPath);
