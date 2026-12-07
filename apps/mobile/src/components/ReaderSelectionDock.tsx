import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { DockedToolbar } from "@plainva/ui";

/**
 * The actions over a selection on the phone, docked at the bottom while
 * something is selected (GitHub issue 118, Fassung A, confirmed 06.12.): over
 * a selection nothing of Plainva floats, because the system's own menu stands
 * there. Its own bar, not the editing toolbar: the reader's actions for every
 * file it shows, and the AI over a selection in a plain text file being
 * edited, which has no editing toolbar.
 *
 * Built after the mockups (review of 07.12., M1, M2; form 3, 07.12.):
 * - it stands over the note's column only, never over the rail or the
 *   navigator beside it;
 * - one row, each action its symbol with a short word below, in every
 *   language and at every width (mobile.css);
 * - it reports its height, so the note keeps that room free below its last
 *   line and a selection is never under it (H1).
 *
 * It measures again whenever what it depends on may have changed (review of
 * 07.12.): the column's or its own size — the text size included, which the
 * words follow —, the window, and the end of an animation that moved the
 * column without resizing it (the push after a jump from the search, F3).
 */
export const ReaderSelectionDock = forwardRef<HTMLDivElement, {
  children: ReactNode;
  onHeight?: (height: number) => void;
  "data-testid"?: string;
} & HTMLAttributes<HTMLDivElement>>(function ReaderSelectionDock({ children, onHeight, "data-testid": testId = "read-selection-bar", ...props }, forwarded) {
  const ref = useRef<HTMLDivElement | null>(null);
  const heightRef = useRef(onHeight);
  heightRef.current = onHeight;
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const column = bar.closest<HTMLElement>(".m-page--note") ?? bar.parentElement;
    let frame = 0;
    const place = () => {
      frame = 0;
      if (column) {
        const box = column.getBoundingClientRect();
        bar.style.setProperty("--m-read-dock-left", `${Math.max(0, box.left)}px`);
        bar.style.setProperty("--m-read-dock-right", `${Math.max(0, window.innerWidth - box.right)}px`);
      }
      heightRef.current?.(bar.getBoundingClientRect().height);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (column) observer?.observe(column);
    observer?.observe(bar);
    window.addEventListener("resize", schedule);
    document.addEventListener("animationend", schedule, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("animationend", schedule, true);
      if (frame) cancelAnimationFrame(frame);
      heightRef.current?.(0);
    };
  }, []);
  return (
    <DockedToolbar
      {...props}
      ref={(node) => {
        ref.current = node;
        if (typeof forwarded === "function") forwarded(node);
        else if (forwarded) forwarded.current = node;
      }}
      className="m-read-dock"
      data-testid={testId}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.preventDefault()}
    >
      {children}
    </DockedToolbar>
  );
});
