import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { DockedToolbar } from "@plainva/ui";

/**
 * How many rows the bar's buttons take. Buttons of one row may stand a few
 * pixels apart (a symbol-only button is lower than one with words, and the
 * row centres them), so a new row starts only below half a button's height.
 */
function rowsOf(bar: HTMLElement): number {
  const boxes = [...bar.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetParent !== null).map((c) => c.getBoundingClientRect()).sort((a, b) => a.top - b.top);
  let rows = 0, rowTop = -Infinity;
  for (const box of boxes) {
    if (box.top - rowTop > box.height / 2) { rows++; rowTop = box.top; }
  }
  return rows;
}

/**
 * The actions over a selection on the phone, docked at the bottom while
 * something is selected (GitHub issue 118, Fassung A, confirmed 06.12.): over
 * a selection nothing of Plainva floats, because the system's own menu stands
 * there. Its own bar, not the editing toolbar: the reader's actions for every
 * file it shows, and the AI over a selection in a plain text file being
 * edited, which has no editing toolbar.
 *
 * Built after the mockup (review of 07.12., M1, M2):
 * - it stands over the note's column only, never over the rail or the
 *   navigator beside it;
 * - it wraps onto a second row rather than hiding actions sideways; where
 *   two rows of words are not enough (the narrowest phones, the longest
 *   languages) the buttons show their symbols, as 0.9.1's bar did, with
 *   their names kept for assistive technology;
 * - it reports its height, so the note keeps that room free below its last
 *   line and a selection is never under it (H1).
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
      bar.removeAttribute("data-compact");
      if (rowsOf(bar) > 2) bar.setAttribute("data-compact", "");
      heightRef.current?.(bar.getBoundingClientRect().height);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (column) observer?.observe(column);
    observer?.observe(bar);
    window.addEventListener("resize", schedule);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", schedule);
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
