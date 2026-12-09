import { useCallback, useEffect, useState } from "react";
import { claimOnTheWay, onReturnedOnTheWay, settleOnTheWay, type CaptureOnTheWay } from "../services/capturesOnTheWay";
import { isOwnerWindow } from "../services/windowContext";

/**
 * The journal entries of this window's vault that came back after Today's capture line was gone (follow-up review of
 * the day stream, FA): one at a time, for the capture dialog to show with its text, its kind and its day. The entry
 * leaves the list only when the dialog is done with it — saved, or discarded after its question —, so one that is
 * open when the app quits comes back at the next start.
 */
export function useReturnedCaptures(vaultPath: string | null): { current: CaptureOnTheWay | null; done: () => void } {
  const [queue, setQueue] = useState<CaptureOnTheWay[]>([]);
  useEffect(() => {
    if (!vaultPath) {
      setQueue([]);
      return;
    }
    setQueue(claimOnTheWay(vaultPath, isOwnerWindow()));
    return onReturnedOnTheWay((entry) => {
      if (entry.vaultPath !== vaultPath) return;
      setQueue((list) => (list.some((e) => e.id === entry.id) ? list : [...list, entry]));
    });
  }, [vaultPath]);
  const current = queue[0] ?? null;
  const done = useCallback(() => {
    if (!current) return;
    settleOnTheWay(current.id);
    setQueue((list) => list.filter((e) => e.id !== current.id));
  }, [current]);
  return { current, done };
}
