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
 * A pointer that goes down always comes up again for this hook (review of
 * fix-118-nachzug-2, 07.12., point 1): a press the system takes over may send
 * neither `pointerup` nor `pointercancel`, and the selection would stay under
 * the reader's bar. So it also counts as let go on `touchend`/`touchcancel`,
 * when the window loses the focus or the page is hidden, when the mouse that
 * is down moves with no button pressed, and after a silence of POINTER_RELEASE_SILENCE_MS.
 *
 * A gesture, not a surface: it listens at the document for every press and
 * never closes anything (interactionGrammar.test.ts names it).
 */
export function usePointerHeld(): PointerHeld {
  const state = useRef({ held: false, pointer: -1, timer: 0, waiting: new Set<() => void>() });
  useEffect(() => {
    const s = state.current;
    const release = () => {
      window.clearTimeout(s.timer);
      if (!s.held) return;
      s.held = false;
      const waiting = [...s.waiting];
      s.waiting.clear();
      for (const then of waiting) then();
    };
    const arm = () => {
      window.clearTimeout(s.timer);
      s.timer = window.setTimeout(release, POINTER_RELEASE_SILENCE_MS);
    };
    const down = (e: PointerEvent) => { s.held = true; s.pointer = e.pointerId; arm(); };
    // Only the pointer that is down counts: WebKit sends a mouse move without
    // buttons beside a touch (a compatibility event), which says nothing about
    // the finger.
    const move = (e: PointerEvent) => {
      if (!s.held || e.pointerId !== s.pointer) return;
      if (e.pointerType === "mouse" && e.buttons === 0) release();
      else arm();
    };
    const hidden = () => { if (document.visibilityState === "hidden") release(); };
    // Written out one by one, so the interaction guard sees every press.
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", release, true);
    document.addEventListener("pointercancel", release, true);
    document.addEventListener("touchend", release, true);
    document.addEventListener("touchcancel", release, true);
    document.addEventListener("visibilitychange", hidden, true);
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      document.removeEventListener("touchend", release, true);
      document.removeEventListener("touchcancel", release, true);
      document.removeEventListener("visibilitychange", hidden, true);
      window.removeEventListener("blur", release);
      window.removeEventListener("pagehide", release);
      window.clearTimeout(s.timer);
      s.waiting.clear();
    };
  }, []);
  return useMemo<PointerHeld>(() => ({
    isHeld: () => state.current.held,
    whenReleased(then) {
      const s = state.current;
      if (!s.held) { then(); return () => {}; }
      s.waiting.add(then);
      return () => { s.waiting.delete(then); };
    },
  }), []);
}
