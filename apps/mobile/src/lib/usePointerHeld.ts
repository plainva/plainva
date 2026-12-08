import { useEffect, useMemo, useRef } from "react";

/**
 * Silence after which a pointer counts as let go even when no signal said so:
 * a drag keeps sending moves, a pointer held still this long is not dragging.
 */
export const POINTER_RELEASE_SILENCE_MS = 3000;

export interface PointerHeld {
  /** Whether a finger, the mouse or a pen is down on the page right now. */
  isHeld(): boolean;
  /** Runs `then` once the pointer is let go (at once when none is down); returns a way to cancel it. */
  whenReleased(then: () => void): () => void;
}

/**
 * Whether a pointer is down, for the note that leaves the scrolling to the
 * engine while a selection is dragged to the edge (GitHub issue 118, review
 * of 07.12., F2) and catches up once it is let go.
 *
 * Every pointer that goes down is followed by its id, so a second finger
 * lifting leaves the first one held (review of fix-118-nachzug-3, point 4).
 * A pointer that goes down always comes up again for this hook (review of
 * fix-118-nachzug-2, 07.12., point 1): a press the system takes over may send
 * neither `pointerup` nor `pointercancel`, and the selection would stay under
 * the reader's bar. So every pointer counts as let go on a `touchend` or
 * `touchcancel` that leaves no finger on the screen, when the window loses the
 * focus or the page is hidden; a mouse or a pen that is down counts as let go
 * when it moves with no button pressed (a pen whose lift the page missed
 * hovers, review of fix-118-nachzug-4, point 4); and all of them after a
 * silence of POINTER_RELEASE_SILENCE_MS. A pointer let go by the silence that
 * then moves with a button pressed is held again (review of
 * fix-118-nachzug-3, point 1).
 *
 * While a mouse or a pen is held, a scroll of the element that holds the
 * selection counts as a sign of life (review of fix-118-nachzug-4, point 1):
 * a mouse kept still at the edge sends no event, but the engine scrolls the
 * note on under it, and that scrolling must stand alone. Only for those: a
 * finger cannot lie still at the edge while the engine scrolls, so while only
 * fingers are held, nothing changes against nachzug-4 (review of
 * fix-118-nachzug-5, point 1: a fling or another element scrolling on its own
 * kept a finger whose lift was lost held for seconds). A pointer whose type is
 * empty or unknown falls with the mouse and the pen, here as for a move with
 * no button. A scroll keeps a pointer held only as long as the selection's
 * own element scrolls, and never brings back one the silence let go.
 *
 * A gesture, not a surface: it listens at the document for every press and
 * never closes anything (interactionGrammar.test.ts names it).
 */
export function usePointerHeld(): PointerHeld {
  const state = useRef({ down: new Map<number, string>(), silenced: new Set<number>(), timer: 0, waiting: new Set<() => void>() });
  useEffect(() => {
    const s = state.current;
    const settle = () => {
      if (s.down.size > 0) return;
      window.clearTimeout(s.timer);
      const waiting = [...s.waiting];
      s.waiting.clear();
      for (const then of waiting) then();
    };
    const arm = () => {
      window.clearTimeout(s.timer);
      s.timer = window.setTimeout(silent, POINTER_RELEASE_SILENCE_MS);
    };
    // Silent too long: let go, but kept in mind, should it move on pressed.
    const silent = () => {
      for (const id of s.down.keys()) s.silenced.add(id);
      s.down.clear();
      settle();
    };
    const lift = (id: number) => {
      s.silenced.delete(id);
      if (s.down.delete(id)) settle();
    };
    const releaseAll = () => {
      s.silenced.clear();
      s.down.clear();
      settle();
    };
    const down = (e: PointerEvent) => {
      s.silenced.delete(e.pointerId);
      s.down.set(e.pointerId, e.pointerType);
      arm();
    };
    // Only a pointer that is down counts: WebKit sends a mouse move without
    // buttons beside a touch (a compatibility event, another id), which says
    // nothing about the finger.
    const move = (e: PointerEvent) => {
      if (s.down.has(e.pointerId)) {
        if (e.pointerType !== "touch" && e.buttons === 0) lift(e.pointerId);
        else arm();
      } else if (s.silenced.has(e.pointerId) && e.buttons !== 0) {
        s.silenced.delete(e.pointerId);
        s.down.set(e.pointerId, e.pointerType);
        arm();
      }
    };
    const up = (e: PointerEvent) => lift(e.pointerId);
    // A finger still on the screen keeps its pointer; the last one off ends all.
    const touchEnd = (e: Event) => { if (((e as TouchEvent).touches?.length ?? 0) === 0) releaseAll(); };
    const hidden = () => { if (document.visibilityState === "hidden") releaseAll(); };
    // Only a mouse or a pen held, and only the element that holds the selection.
    const scrolled = (e: Event) => {
      if (![...s.down.values()].some((type) => type !== "touch")) return;
      const at = window.getSelection()?.focusNode;
      if (!at || !(e.target instanceof Node) || !e.target.contains(at)) return;
      arm();
    };
    // Written out one by one, so the interaction guard sees every press.
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("touchend", touchEnd, true);
    document.addEventListener("touchcancel", touchEnd, true);
    document.addEventListener("visibilitychange", hidden, true);
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    window.addEventListener("blur", releaseAll);
    window.addEventListener("pagehide", releaseAll);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("touchend", touchEnd, true);
      document.removeEventListener("touchcancel", touchEnd, true);
      document.removeEventListener("visibilitychange", hidden, true);
      document.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("blur", releaseAll);
      window.removeEventListener("pagehide", releaseAll);
      window.clearTimeout(s.timer);
      s.waiting.clear();
    };
  }, []);
  return useMemo<PointerHeld>(() => ({
    isHeld: () => state.current.down.size > 0,
    whenReleased(then) {
      const s = state.current;
      if (s.down.size === 0) { then(); return () => {}; }
      s.waiting.add(then);
      return () => { s.waiting.delete(then); };
    },
  }), []);
}
