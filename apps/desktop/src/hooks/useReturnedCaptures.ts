import { useCallback, useEffect, useState } from "react";
import { useStableHandler } from "@plainva/ui";
import { capturesOnTheWay, RUN_BEAT_MS, type CaptureOnTheWay } from "../services/capturesOnTheWay";
import { isOwnerWindow } from "../services/windowContext";

/** How long after the last key the dialog waits before it takes the focus: a key meant for a note never lands in it. */
export const RETURNED_TYPING_PAUSE_MS = 1_500;

/** One entry handed to the tasks view: it leaves when the view took it, or comes back with the text as it was handed. */
export interface ReturnedHandOff {
  done: () => void;
  kept: (text: string) => void;
}

export interface ReturnedCaptures {
  /** The entry to show in the capture dialog now; `null` while none waits, or while the person is typing elsewhere. */
  current: CaptureOnTheWay | null;
  /** The dialog is done with it — saved, or discarded after its question: it leaves. */
  done: () => void;
  /**
   * It is handed to the tasks view: the dialog closes and the next entry may show; this one stays until the tasks view
   * took it (`done`) or comes back (`kept`). A hand-over that never answers holds nothing up: the entry stays kept and
   * is offered again at the next start.
   */
  handOff: () => ReturnedHandOff;
}

/**
 * The journal entries of this window's vault that came back after Today's capture line was gone (follow-up reviews of
 * the day stream, FA, nachzug-5 and nachzug-5a): one at a time, for the capture dialog to show with its text, its
 * kind, its day and its minute.
 *
 * - The window beats for its run while it is open; the central window takes over the entries of a run that looks gone
 *   — the app quit, a window closed or crashed, or its timers throttled — under each entry's lock, so the run that
 *   typed it never writes it afterwards (`capturesOnTheWay.ts`, rule 1 of nachzug-5a).
 * - Each entry is looked up in its note ONCE, when it is offered (rule 5): one that stands there already — written
 *   before its run went — leaves without a dialog. After that only its save looks again, in the gate of the vault's
 *   chain (`once`). An open dialog never disappears under the person's hands, and the note is not read every beat.
 * - The dialog waits for a pause in the typing (`RETURNED_TYPING_PAUSE_MS`): it takes the focus, and the keys meant for
 *   a note must not land in it.
 * - The entry leaves only when the dialog is done with it, so one that is open when the app quits comes back.
 */
export function useReturnedCaptures(
  vaultPath: string | null,
  stands: (entry: CaptureOnTheWay) => Promise<boolean> = async () => false,
): ReturnedCaptures {
  const standsNow = useStableHandler(stands);
  const [queue, setQueue] = useState<CaptureOnTheWay[]>([]);
  const [handedOff, setHandedOff] = useState<ReadonlySet<string>>(() => new Set());
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    setQueue([]);
    setHandedOff(new Set());
    if (!vaultPath) return;
    let alive = true;
    const store = capturesOnTheWay();
    // Looked up once each: a later beat answers the same entries again, and they are neither read nor offered twice.
    const offered = new Set<string>();
    const offer = (entries: readonly CaptureOnTheWay[]) => {
      for (const entry of entries) {
        if (offered.has(entry.id)) continue;
        offered.add(entry.id);
        void standsNow(entry)
          .catch(() => false)
          .then((standing) => {
            if (!alive) return;
            if (standing) {
              void store.settleOnTheWay(entry.id, entry.vaultPath);
              return;
            }
            setQueue((list) => (list.some((e) => e.id === entry.id) ? list : [...list, entry]));
          });
      }
    };
    const owner = isOwnerWindow();
    const claim = (atStart: boolean) => {
      void store
        .claimOnTheWay(vaultPath, owner, atStart)
        .then((entries) => { if (alive) offer(entries); })
        .catch(() => undefined);
    };
    store.beatRun();
    claim(true);
    const beat = setInterval(() => {
      store.beatRun();
      // The central window takes over what a run that looks gone left, while it is open.
      if (owner) claim(false);
    }, RUN_BEAT_MS);
    const off = store.onReturnedOnTheWay((entry) => {
      if (entry.vaultPath === vaultPath) offer([entry]);
    });
    return () => {
      alive = false;
      clearInterval(beat);
      off();
    };
  }, [vaultPath, standsNow]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onKey = () => {
      setTyping(true);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setTyping(false), RETURNED_TYPING_PAUSE_MS);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (timer) clearTimeout(timer);
    };
  }, []);

  const settle = useCallback((entry: CaptureOnTheWay) => {
    void capturesOnTheWay().settleOnTheWay(entry.id, entry.vaultPath);
    setQueue((list) => list.filter((e) => e.id !== entry.id));
    setHandedOff((set) => {
      if (!set.has(entry.id)) return set;
      const next = new Set(set);
      next.delete(entry.id);
      return next;
    });
  }, []);
  const head = queue.find((e) => !handedOff.has(e.id)) ?? null;
  const done = useCallback(() => {
    if (head) settle(head);
  }, [head, settle]);
  const handOff = useCallback((): ReturnedHandOff => {
    const entry = head;
    if (!entry) return { done: () => undefined, kept: () => undefined };
    setHandedOff((set) => new Set(set).add(entry.id));
    return {
      done: () => settle(entry),
      kept: (text: string) => {
        // Back at the end of the line: a dialog open meanwhile with another entry stays as it is.
        setQueue((list) => (list.some((e) => e.id === entry.id) ? [...list.filter((e) => e.id !== entry.id), { ...entry, text }] : list));
        setHandedOff((set) => {
          const next = new Set(set);
          next.delete(entry.id);
          return next;
        });
      },
    };
  }, [head, settle]);
  // Once open, the dialog stays: only a dialog that is not shown yet waits for the typing to pause.
  const [shownId, setShownId] = useState<string | null>(null);
  const showing = head !== null && (shownId === head.id || !typing);
  useEffect(() => {
    if (showing && head) setShownId(head.id);
  }, [showing, head]);
  return { current: showing ? head : null, done, handOff };
}
