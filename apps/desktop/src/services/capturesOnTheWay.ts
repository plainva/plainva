/**
 * Journal entries on their way from Today's capture line, kept where they outlive the line (follow-up reviews of the
 * day stream, FA, nachzug-5 and nachzug-5a).
 *
 * The line releases an entry at Enter and writes it behind the field. Until it is written it is nowhere but in the
 * line's chain — and the line can be gone before the write ends: its tab closed, the window closed, the vault switched,
 * the app quit. Leaving asks about none of that (an entry on its way is written whatever the answer), so a write that
 * fails after the line is gone must not take the text with it.
 *
 * So every entry is kept here from Enter until it is settled, in the window's storage (synchronous, so it outlives a
 * quit that does not wait), one key per entry. When its write fails and the line is still there, the text goes back
 * into its field and the entry leaves. When the line is gone, the entry is marked returned and the window of its vault
 * opens the capture dialog with it (`useReturnedCaptures`). An entry a window left behind — the app quit with it on its
 * way, the window closed or crashed — is offered by the central window, in its vault.
 *
 * **One owner at every moment (rule 1 of nachzug-5a).** An entry belongs to the run that typed it until the central
 * window takes it over; from then on it belongs to the central window, and the run that typed it never writes it, even
 * when it still lives — a window whose timers the engine throttled is the same case as one that went. Ownership changes
 * and is checked only under the entry's lock (`navigator.locks`, shared by the app's windows): the line writes under it
 * and asks again in the gate of the vault's chain, right before the write (`JournalCapture.owns`), and the central
 * window takes an entry over only while nobody holds it. Whether a run is gone (its signs of life, `beatRun`) decides
 * only WHEN the central window tries — never whether two windows write: a run that looks gone but is in the middle of
 * its write holds the lock, and its entry is left to it.
 *
 * **Signs of life (rule 2).** Every run beats while an entry of its own is on its way, the auxiliary window's line
 * included; the windows that offer entries (`useReturnedCaptures`) beat as long as they are open. One key per run, so
 * two windows beating at once never overwrite each other's sign.
 *
 * **"Not there" is never "somebody else has it" (second review of nachzug-5a, S2 and rules 1 to 3).** Only a key that
 * names another owner proves that another window has the entry. A key that is missing or cannot be read proves
 * nothing, and the window that holds the entry writes it, as v0.9.2 did: the window's storage refused the copy (its
 * quota full, a very long text), the entry was dropped after seven days or by "Forget this vault" while its dialog was
 * open, or another window wrote and let go of it. Everything that is written once at most is still decided in the gate
 * of the vault's chain (`once`), so writing where the key is gone never writes a line twice that stands there already.
 * For the one case where a missing key WOULD mean "taken over and done" — the central window saved an entry it took
 * over — it leaves a mark in its place (`settled`), which names it as the owner: the run that typed the entry sees the
 * mark and lets go. A mark goes after the seven days, like an entry. Where the mark itself cannot be stored, the
 * entry it would replace stays, which names the same owner. What each place concludes from a missing or unreadable key:
 * - `owns` (the line's write, the dialog's save, and again in the gate): missing or unreadable is owned — it writes.
 * - The line's write that failed with its line gone: the entry goes to its window's dialog from this run's memory, not
 *   from the storage.
 * - Letting go (written, saved, discarded): a missing key is nothing to remove; a key another owner holds is left to it.
 * - The central window's takeover: an entry it cannot read is not offered (there is nothing to offer), and a takeover
 *   whose key it cannot store is no takeover — the entry stays its owner's and is not shown.
 * - A run whose sign of life is missing (never stored, or v0.9.2's, which had none) looks gone: that decides only WHEN
 *   the central window tries a takeover — under the entry's lock, which a run in the middle of its write holds, and
 *   with a key that then names the central window, so the typing run lets go on proof, never on a missing key.
 * - The move of v0.9.2's list: the old list goes only once each of its entries stands in a key of its own.
 *
 * The same rules as the draft journal hold it (`services/draftJournal.ts`, which keeps a note's unsaved text the same
 * way, outside the vault): the keys of one vault start with that vault's own prefix (`capturesOnTheWayVaultPrefix`,
 * which ends after the vault's encoded path, so no other vault's keys start with it), and "Forget this vault" clears
 * exactly those (`collectPerVaultLocalStorageKeys`). Entries older than the draft journal's seven days are dropped when
 * a vault's entries are read. Like the draft journal, nothing here is cleared when an encrypted workspace locks, and the
 * text lies outside the vault as it was typed.
 *
 * Named limits (decided, not rebuilt; review of nachzug-5a, rule 6):
 * - The same text twice in the same minute on purpose: when the first stands in the note and the second was left on
 *   its way, the second is taken for the first — one line stands there, not two. An entry is recognised by its minute
 *   and its text; the line writes no mark of its own into the note.
 * - A daily note moved or renamed, or the journal heading changed, after an entry was written into it: the entry is not
 *   found at the configured place and is offered once more; the person decides in the dialog.
 * - Entries older than seven days are dropped without a question, as the draft journal drops its files.
 * - Without a lock manager shared by the windows (`navigator.locks` missing), the central window takes over only at
 *   its own start, and only entries whose owner had stopped beating before that start — the behaviour of v0.9.2. If
 *   the window that typed such an entry still lives and its write lands after the takeover, and the person then changes
 *   the text in the dialog, both texts stand (v0.9.2 wrote the unchanged text twice); an unchanged text stands once.
 * - The owner is kept in the window's storage and the lock in `navigator.locks`: no engine promises that another
 *   process sees a new owner in the storage at once when it gets the lock after a takeover (a gap of milliseconds, only
 *   after fifteen seconds without a sign of life; an unchanged text is caught by `once` in the gate, one changed in the
 *   dialog could stand twice).
 * - "Forget this vault" also removes the marks of entries the central window saved: a line of a window beside it that
 *   is still waiting to write such an entry at that moment writes it.
 * - An entry handed to the tasks view that takes it and then crashes before it answers is offered again at the next
 *   start: it may then stand as a task and as a journal entry.
 */

export interface CaptureOnTheWay {
  id: string;
  /** The window's run that typed it. */
  run: string;
  /** The run that may write or offer it now: the typing run, or the central window that took it over. */
  owner: string;
  vaultPath: string;
  /** The diary day it was typed for, `YYYY-MM-DD`. */
  dayKey: string;
  text: string;
  task: boolean;
  /** When it was released (ms): the minute its entry gets, also when it is saved from the dialog. */
  at: number;
  /** Its write failed after the line was gone, or the central window took it over: a window shows it in the dialog. */
  returned: boolean;
  /**
   * A mark, no entry: the central window saved (or let go of) this entry after taking it over. It keeps naming the
   * owner, so the run that typed it never takes the missing entry for its own; its text is gone. Never offered.
   */
  settled?: boolean;
}

/** The keys of the entries on their way; one vault's start with `capturesOnTheWayVaultPrefix(vaultPath)`. */
export const CAPTURES_ON_THE_WAY_PREFIX = "plainva-captures-on-the-way-";
/** The single list of all vaults the first version kept (v0.9.2); moved into the entries' keys, then removed. */
const OLD_KEY = "plainva:captures-on-the-way";
/** Each run's last sign of life, one key per run. */
const RUN_KEY_PREFIX = "plainva-captures-run-";
/** As the draft journal (`RETENTION_MS` in `services/draftJournal.ts`). */
export const CAPTURES_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const RUN_BEAT_MS = 5_000;
/** A run that has not beaten for three beats is taken for gone — when to try a takeover, never whether it is safe. */
export const RUN_GONE_MS = 3 * RUN_BEAT_MS;

/** The start of every key of one vault's entries: the vault's path encoded, so it ends where the vault's part ends. */
export const capturesOnTheWayVaultPrefix = (vaultPath: string) => `${CAPTURES_ON_THE_WAY_PREFIX}${encodeURIComponent(vaultPath)}:`;
const entryKey = (vaultPath: string, id: string) => `${capturesOnTheWayVaultPrefix(vaultPath)}${id}`;

/** A lock per entry, held by one window at a time; `fn` is told whether it holds it (`ifAvailable` may not). */
export interface CaptureLocks {
  /** Whether the lock is shared by all of the app's windows (`navigator.locks`), or only this window's. */
  shared: boolean;
  request<T>(name: string, options: { ifAvailable: boolean }, fn: (held: boolean) => Promise<T>): Promise<T>;
}

/** One realm's locks: a queue per name. Shared by the "windows" of a test, which run in one realm. */
export function memoryCaptureLocks(shared: boolean): CaptureLocks {
  const tails = new Map<string, Promise<unknown>>();
  const held = new Set<string>();
  return {
    shared,
    request(name, { ifAvailable }, fn) {
      if (ifAvailable && (held.has(name) || tails.has(name))) return fn(false);
      const before = tails.get(name) ?? Promise.resolve();
      const run = before.then(async () => {
        held.add(name);
        try {
          return await fn(true);
        } finally {
          held.delete(name);
        }
      });
      const tail = run.then(() => undefined, () => undefined);
      tails.set(name, tail);
      void tail.then(() => { if (tails.get(name) === tail) tails.delete(name); });
      return run;
    },
  };
}

function browserCaptureLocks(): CaptureLocks {
  const manager = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!manager) return memoryCaptureLocks(false);
  return {
    shared: true,
    request: (name, { ifAvailable }, fn) => manager.request(name, { ifAvailable }, (lock) => fn(lock !== null)),
  };
}

/**
 * What an owner's write came to: written; given back into the line's field; returned to the dialog; taken over by
 * another window; or failed and still kept (the dialog's save, which keeps its text on screen).
 */
export type OwnedWrite = "written" | "back" | "returned" | "handed-over" | "failed";

export interface CapturesOnTheWay {
  readonly run: string;
  beatRun(): void;
  keepOnTheWay(entry: Omit<CaptureOnTheWay, "id" | "run" | "owner" | "returned">): string;
  writeOwned(
    id: string,
    vaultPath: string,
    write: (owns: () => boolean) => Promise<"written" | "failed" | "handed-over">,
    /** The line's write: whether its field is still there when the write failed. The dialog's save passes none. */
    lineThere?: () => boolean,
  ): Promise<OwnedWrite>;
  settleOnTheWay(id: string, vaultPath: string): Promise<boolean>;
  claimOnTheWay(vaultPath: string, takesLeftovers: boolean, atStart?: boolean): Promise<CaptureOnTheWay[]>;
  onReturnedOnTheWay(listener: (entry: CaptureOnTheWay) => void): () => void;
  /** Stops this run's own beating (tests; a window going away needs nothing). */
  dispose(): void;
}

export interface CapturesOnTheWayOptions {
  run?: string;
  locks?: CaptureLocks;
  now?: () => number;
}

export function createCapturesOnTheWay(options: CapturesOnTheWayOptions = {}): CapturesOnTheWay {
  const now = options.now ?? (() => Date.now());
  const run = options.run ?? `${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const runStart = now();
  const locks = options.locks ?? browserCaptureLocks();
  const listeners = new Set<(entry: CaptureOnTheWay) => void>();
  /**
   * This run's entries on their way, as they were kept: while there is one, it beats (rule 2), and an entry whose copy
   * the storage refused still reaches its window's dialog from here when its write fails with its line gone.
   */
  const onItsWay = new Map<string, CaptureOnTheWay>();
  let beating: ReturnType<typeof setInterval> | null = null;
  let counter = 0;
  const runKey = `${RUN_KEY_PREFIX}${run}`;
  const lockName = (id: string) => `plainva-capture-${id}`;

  function readStored(key: string): CaptureOnTheWay | null {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const entry = JSON.parse(raw) as CaptureOnTheWay;
      return { ...entry, owner: entry.owner ?? entry.run };
    } catch {
      // silent: an entry that cannot be read is no entry; the line's chain goes on as before.
      return null;
    }
  }

  /**
   * Stores or removes an entry's key and answers whether it took: what stands there afterwards is what was asked. A
   * storage that refuses (its quota full, a very long text) leaves the key as it was; nothing that is written depends
   * on it — a missing key is owned (see the head of this file), so the write goes on without the copy.
   */
  function storeEntry(key: string, entry: CaptureOnTheWay | null): boolean {
    try {
      if (entry) localStorage.setItem(key, JSON.stringify(entry));
      else localStorage.removeItem(key);
    } catch {
      // silent: the caller is told by the answer; a refused copy only means it is missing outside the line.
    }
    try {
      return localStorage.getItem(key) === (entry ? JSON.stringify(entry) : null);
    } catch {
      return false;
    }
  }

  function keys(): string[] {
    const all: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k !== null) all.push(k);
      }
    } catch {
      // silent: no storage, no entries.
    }
    return all;
  }

  /** The single list of the first version, moved into one key per entry once and removed. */
  function moveOldList(): void {
    let old: unknown = null;
    try {
      const raw = localStorage.getItem(OLD_KEY);
      if (raw === null) return;
      old = JSON.parse(raw);
    } catch {
      // silent: a list that cannot be read is removed below; nothing of it could be offered anyway.
    }
    let allMoved = true;
    if (Array.isArray(old)) {
      for (const entry of old as CaptureOnTheWay[]) {
        if (!entry || typeof entry.vaultPath !== "string" || typeof entry.id !== "string") continue;
        const key = entryKey(entry.vaultPath, entry.id);
        if (readStored(key)) continue;
        if (!storeEntry(key, { ...entry, owner: entry.owner ?? entry.run, returned: entry.returned === true })) allMoved = false;
      }
    }
    // The old list goes only once each of its entries stands in a key of its own: a storage that refused one keeps the
    // list, and the move is tried again at the next read.
    if (allMoved) {
      try { localStorage.removeItem(OLD_KEY); } catch { /* silent: tried again at the next read */ }
    }
  }

  function entriesOf(vaultPath: string): CaptureOnTheWay[] {
    moveOldList();
    const prefix = capturesOnTheWayVaultPrefix(vaultPath);
    const out: CaptureOnTheWay[] = [];
    for (const key of keys()) {
      if (!key.startsWith(prefix)) continue;
      const entry = readStored(key);
      if (!entry) continue;
      // After seven days an entry goes — but never one whose owner lives: its dialog may be open (second review of
      // nachzug-5a, F1). A mark goes after the seven days whoever made it.
      if (now() - entry.at > CAPTURES_RETENTION_MS && (entry.settled || !ownerLives(entry))) storeEntry(key, null);
      else out.push(entry);
    }
    return out.sort((a, b) => a.at - b.at);
  }

  function lastSeen(owner: string): number | undefined {
    try {
      const raw = localStorage.getItem(`${RUN_KEY_PREFIX}${owner}`);
      return raw === null ? undefined : Number(raw);
    } catch {
      return undefined;
    }
  }

  function ownerLives(entry: CaptureOnTheWay): boolean {
    if (entry.owner === run) return true;
    const seen = lastSeen(entry.owner);
    return seen !== undefined && now() - seen <= RUN_GONE_MS;
  }

  function ownerGone(entry: CaptureOnTheWay, atStart: boolean): boolean {
    if (entry.owner === run) return false;
    const seen = lastSeen(entry.owner);
    if (!locks.shared) {
      // Without shared locks only a run that stopped before this one started may be taken over (v0.9.2's rule).
      return atStart && (seen === undefined || seen < runStart);
    }
    return !ownerLives(entry);
  }

  function beatRun(): void {
    const t = now();
    try {
      localStorage.setItem(runKey, String(t));
    } catch {
      // silent: without storage the central window takes over nothing it could not take anyway.
    }
    for (const key of keys()) {
      if (!key.startsWith(RUN_KEY_PREFIX) || key === runKey) continue;
      const seen = lastSeen(key.slice(RUN_KEY_PREFIX.length));
      if (seen === undefined || !(t - seen <= CAPTURES_RETENTION_MS)) {
        try { localStorage.removeItem(key); } catch { /* silent: an old sign of life only takes room */ }
      }
    }
  }

  /**
   * This run is done with the entry under `key` (under its lock): written, saved, given back or discarded. Its own
   * entry leaves. One the central window took over from another run leaves a mark in its place, naming this run as the
   * owner, so the run that typed it never writes it (see the head of the file). A key another owner holds is not this
   * run's to remove, and a missing key is nothing to remove.
   */
  function letGo(key: string): void {
    const entry = readStored(key);
    if (!entry || entry.owner !== run) return;
    if (entry.run === run) {
      storeEntry(key, null);
      return;
    }
    // Where the mark cannot be stored, the entry stays, and names the same owner.
    storeEntry(key, { id: entry.id, run: entry.run, owner: run, vaultPath: entry.vaultPath, dayKey: entry.dayKey, text: "", task: entry.task, at: entry.at, returned: false, settled: true });
  }

  function startBeating(): void {
    beatRun();
    if (beating) return;
    beating = setInterval(() => {
      if (onItsWay.size === 0) {
        if (beating) clearInterval(beating);
        beating = null;
        return;
      }
      beatRun();
    }, RUN_BEAT_MS);
  }

  return {
    run,
    beatRun,

    /** Keeps an entry from Enter until it is settled; returns its id. Its run beats while it is on its way. */
    keepOnTheWay(entry) {
      const id = `${run}-${++counter}`;
      const kept: CaptureOnTheWay = { ...entry, id, run, owner: run, returned: false };
      // Whether the copy took does not matter to what is written: a missing key is this run's (see the head of the file).
      storeEntry(entryKey(entry.vaultPath, id), kept);
      onItsWay.set(id, kept);
      startBeating();
      return id;
    },

    /**
     * The line's write of its own entry, under the entry's lock: written only while this run owns it, and `owns` asks
     * once more in the gate of the vault's chain. Written, it leaves; taken over, it is the central window's and this
     * run lets go of it. Failed, it is decided under the same lock where it goes: back into its field while the line is
     * there (`lineThere`) — it leaves —, otherwise returned, for the window of its vault to show. The dialog's save
     * (no `lineThere`) keeps a failed one: its text is still on screen.
     */
    writeOwned(id, vaultPath, writeIt, lineThere) {
      const key = entryKey(vaultPath, id);
      // Only a key that names another owner says no; a missing or unreadable one is owned (second review, rule 2).
      const owns = () => {
        const stored = readStored(key);
        return stored === null || stored.owner === run;
      };
      return locks.request(lockName(id), { ifAvailable: false }, async (): Promise<OwnedWrite> => {
        try {
          if (!owns()) return "handed-over";
          let outcome: "written" | "failed" | "handed-over";
          try {
            outcome = await writeIt(owns);
          } catch {
            outcome = "failed";
          }
          if (outcome === "written") {
            letGo(key);
            return "written";
          }
          if (outcome === "handed-over" || !owns()) return "handed-over";
          if (!lineThere) return "failed";
          if (lineThere()) {
            letGo(key);
            return "back";
          }
          const kept = readStored(key) ?? onItsWay.get(id);
          if (!kept) return "failed";
          const returned = { ...kept, owner: run, returned: true };
          storeEntry(key, returned);
          for (const listener of listeners) listener(returned);
          return "returned";
        } finally {
          onItsWay.delete(id);
        }
      });
    },

    /** The dialog is done with it — saved, or discarded after its question: it leaves. Only by its owner. */
    settleOnTheWay(id, vaultPath) {
      const key = entryKey(vaultPath, id);
      return locks.request(lockName(id), { ifAvailable: false }, async () => {
        const entry = readStored(key);
        if (entry && entry.owner !== run) return false;
        letGo(key);
        return true;
      });
    },

    /**
     * What the window of `vaultPath` shows now: its own returned entries, and — in the central window only — the
     * entries whose owner looks gone (the app quit, a window closed or crashed, or a window whose timers are throttled),
     * taken over under their lock. An entry whose lock is held is in the middle of its write: it is left to its owner.
     */
    async claimOnTheWay(vaultPath, takesLeftovers, atStart = false) {
      const shown: CaptureOnTheWay[] = [];
      for (const entry of entriesOf(vaultPath)) {
        if (entry.settled) continue;
        if (entry.owner === run) {
          if (entry.returned) shown.push(entry);
          continue;
        }
        if (!takesLeftovers || !ownerGone(entry, atStart)) continue;
        const key = entryKey(vaultPath, entry.id);
        const taken = await locks.request(lockName(entry.id), { ifAvailable: true }, async (held) => {
          if (!held) return null;
          const fresh = readStored(key);
          if (!fresh || fresh.settled || fresh.owner === run || !ownerGone(fresh, atStart)) return null;
          const mine = { ...fresh, owner: run, returned: true };
          // A takeover the storage did not take is none: the entry stays its owner's and is not shown here.
          return storeEntry(key, mine) ? mine : null;
        });
        if (taken) shown.push(taken);
      }
      return shown;
    },

    /** Told of each entry of this window returned from now on. */
    onReturnedOnTheWay(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    dispose() {
      if (beating) clearInterval(beating);
      beating = null;
      onItsWay.clear();
    },
  };
}

let current = createCapturesOnTheWay();

/** This window's entries on their way. */
export const capturesOnTheWay = (): CapturesOnTheWay => current;

/** Tests only: another run, as a restart or a second window would start it; answers the one it replaced. */
export function setCapturesOnTheWayForTests(next: CapturesOnTheWay): CapturesOnTheWay {
  const before = current;
  current = next;
  return before;
}
