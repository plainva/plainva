import { useCallback, useEffect, useState } from "react";
import { useStableHandler } from "@plainva/ui";
import { beatRun, claimOnTheWay, onReturnedOnTheWay, RUN_BEAT_MS, settleOnTheWay, type CaptureOnTheWay } from "../services/capturesOnTheWay";
import { isOwnerWindow } from "../services/windowContext";

/** How long after the last key the dialog waits before it takes the focus: a key meant for a note never lands in it. */
export const RETURNED_TYPING_PAUSE_MS = 1_500;

export interface ReturnedCaptures {
  /** The entry to show in the capture dialog now; `null` while none waits, or while the person is typing elsewhere. */
  current: CaptureOnTheWay | null;
  /** The dialog is done with it — saved, or discarded after its question: it leaves the list. */
  done: () => void;
  /** It is handed to the tasks view: the dialog closes, the entry stays until the tasks view took it (`done`)… */
  handOff: () => void;
  /** …or comes back, with the text as it was handed (`kept`). */
  kept: (text: string) => void;
}

/**
 * The journal entries of this window's vault that came back after Today's capture line was gone (follow-up reviews of
 * the day stream, FA and nachzug-5): one at a time, for the capture dialog to show with its text, its kind, its day
 * and its minute.
 *
 * - Every window beats for its run (`beatRun`), so the central window can tell a window that went from one that lives:
 *   it takes the entries of a run that stopped — the app quit, a window closed or crashed — while it is open, not only
 *   at its start.
 * - An entry that already stands in its note (`stands`: a run that went may have written it before it went) leaves the
 *   list without a dialog.
 * - The dialog waits for a pause in the typing (`RETURNED_TYPING_PAUSE_MS`): it takes the focus, and the keys meant for
 *   a note must not land in it.
 * - The entry leaves the list only when the dialog is done with it, so one that is open when the app quits comes back.
 */
export function useReturnedCaptures(
  vaultPath: string | null,
  stands: (entry: CaptureOnTheWay) => Promise<boolean> = async () => false,
): ReturnedCaptures {
  const standsNow = useStableHandler(stands);
  const [queue, setQueue] = useState<CaptureOnTheWay[]>([]);
  const [handedOff, setHandedOff] = useState(false);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!vaultPath) {
      setQueue([]);
      return;
    }
    let alive = true;
    const offer = (entries: readonly CaptureOnTheWay[]) => {
      for (const entry of entries) {
        void standsNow(entry)
          .catch(() => false)
          .then((standing) => {
            if (!alive) return;
            if (standing) {
              settleOnTheWay(entry.id, entry.vaultPath);
              setQueue((list) => list.filter((e) => e.id !== entry.id));
              return;
            }
            setQueue((list) => (list.some((e) => e.id === entry.id) ? list : [...list, entry]));
          });
      }
    };
    const owner = isOwnerWindow();
    beatRun();
    offer(claimOnTheWay(vaultPath, owner));
    const beat = setInterval(() => {
      beatRun();
      // The central window takes what a run that stopped left, while it is open.
      if (owner) offer(claimOnTheWay(vaultPath, true));
    }, RUN_BEAT_MS);
    const off = onReturnedOnTheWay((entry) => {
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

  const head = queue[0] ?? null;
  const done = useCallback(() => {
    if (!head) return;
    settleOnTheWay(head.id, head.vaultPath);
    setHandedOff(false);
    setQueue((list) => list.filter((e) => e.id !== head.id));
  }, [head]);
  const handOff = useCallback(() => setHandedOff(true), []);
  const kept = useCallback((text: string) => {
    setHandedOff(false);
    setQueue((list) => (list.length === 0 ? list : [{ ...list[0]!, text }, ...list.slice(1)]));
  }, []);
  // Once open, the dialog stays: only a dialog that is not shown yet waits for the typing to pause.
  const [shownId, setShownId] = useState<string | null>(null);
  const showing = head !== null && !handedOff && (shownId === head.id || !typing);
  useEffect(() => {
    if (showing && head) setShownId(head.id);
  }, [showing, head]);
  return { current: showing ? head : null, done, handOff, kept };
}
