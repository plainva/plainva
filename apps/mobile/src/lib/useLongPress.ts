import { useRef } from "react";
import { haptics } from "../services/haptics";

/**
 * How long a hold takes anywhere in the app (S12). It was 350 ms on a board
 * card, 450 ms on the navigation bar and 500 ms on a list row — three numbers
 * for one gesture, so the same movement felt like a different thing depending
 * on what was under the finger. The drag arms below cannot use the hook (they
 * work on raw pointer events over a canvas of cards), but they use this.
 */
export const LONG_PRESS_MS = 500;

/**
 * The click that ends a hold comes right after its release; a click later than this is a new activation (a key, a
 * second tap) and is not swallowed (review home-bookmark-chips-1, F6).
 */
export const HOLD_CLICK_MS = 700;

/**
 * Long-press hook (M4/E7, generalized in R2): the hold fires the action;
 * `clicked()` tells the tap handler whether the press already consumed the
 * gesture. Callers pass whatever context they need to `start`.
 *
 * One hold at a time (review home-bookmark-chips-1, F5): a second finger that starts a hold replaces the first,
 * whose timer is stopped — before, it was overwritten unstopped and fired on its own after the fingers were gone.
 * And a hold that ended without a click (a real touch ends with the release only) does not swallow the next
 * activation by key (F6): only the click that comes with the release is the hold's own.
 */
export function useLongPress<T>(onLongPress: (arg: T) => void) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firedRef = useRef(false);
  const releasedAtRef = useRef(0);
  const start = (arg: T) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    firedRef.current = false;
    releasedAtRef.current = 0;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      firedRef.current = true;
      // A long-press can start a native text selection in the WebView (some
      // Android versions ignore user-select for the selection handles); clear
      // it so the opened sheet doesn't show marked text.
      window.getSelection?.()?.removeAllRanges();
      haptics.medium();
      onLongPress(arg);
    }, LONG_PRESS_MS);
  };
  const clear = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (firedRef.current && releasedAtRef.current === 0) releasedAtRef.current = Date.now();
  };
  const clicked = () => {
    const fired = firedRef.current && (releasedAtRef.current === 0 || Date.now() - releasedAtRef.current <= HOLD_CLICK_MS);
    firedRef.current = false;
    releasedAtRef.current = 0;
    return !fired;
  };
  return { start, clear, clicked };
}
