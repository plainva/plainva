import { useEffect, useRef } from "react";
import { useStableHandler } from "@plainva/ui";
import { openSheetCount, registerSheet } from "../services/sheetStack";

/**
 * Drag-to-dismiss grip for bottom sheets (maintainer feedback: the handle
 * must swipe the sheet away). Dragging moves the sheet with the finger;
 * releasing past the threshold (or with a fast flick) closes it, otherwise
 * it springs back. Pointer events cover touch + mouse.
 *
 * It is also where a sheet becomes navigation state (S12): the grip registers
 * the sheet's close for as long as it is mounted, so the system back button
 * closes the sheet instead of walking past it to the screen underneath. Every
 * dismissable sheet has a grip, and a sheet without one is not dismissable —
 * so this is the right seam, and no sheet has to remember to do it.
 */
export function SheetGrip({ onClose }: { onClose: () => void }) {
  const drag = useRef<{ startY: number; startT: number; sheet: HTMLElement | null } | null>(null);
  // A stable handler that always calls the latest closure, so the registration
  // survives a re-render without leaving a stale entry on the stack.
  const close = useStableHandler(onClose);
  useEffect(() => registerSheet(close), [close]);
  // The focus goes back where the sheet was opened from: a sheet that closes takes
  // its focused row with it, and the focus fell to the page (`body`), so a screen
  // reader or a keyboard started over at the top. The giving back has no side
  // effect: only a focus that was lost is given back, only to a control that opens
  // no keyboard (`returnsFocusTo`), not while another sheet is open or opening, and
  // only to a focus the keyboard placed (`:focus-visible`, the engine's own rule
  // for a focus a person follows). A tap leaves no such focus: handing one back
  // made the reader's bar hold it and stop stepping aside while reading
  // (finding 2026-12-10, reader-chrome.spec.ts).
  useEffect(() => {
    const opener = returnsFocusTo(document.activeElement, { visibleFocusOnly: true });
    return () => {
      if (!opener) return;
      setTimeout(() => {
        const now = document.activeElement;
        if ((now === null || now === document.body) && opener.isConnected && openSheetCount() === 0) opener.focus({ preventScroll: true });
      }, 0);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const sheet = (e.currentTarget as HTMLElement).closest<HTMLElement>(".m-sheet");
    drag.current = { startY: e.clientY, startT: performance.now(), sheet };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (sheet) sheet.style.transition = "none";
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d?.sheet) return;
    const dy = Math.max(0, e.clientY - d.startY);
    d.sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.sheet) return;
    const dy = Math.max(0, e.clientY - d.startY);
    const speed = dy / Math.max(1, performance.now() - d.startT);
    d.sheet.style.transition = "";
    if (dy > 120 || (dy > 40 && speed > 0.5)) {
      onClose();
      // The sheet unmounts; reset in case the host keeps it alive.
      d.sheet.style.transform = "";
    } else {
      d.sheet.style.transform = "";
    }
  };

  return (
    <div
      className="m-sheet-grip m-sheet-grip--drag"
      onPointerCancel={endDrag}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
    />
  );
}

/** Text fields whose focus brings up the on-screen keyboard. */
const TYPING_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "password", "number", "date", "datetime-local", "month", "time", "week"]);

/**
 * The element a closing sheet gives the focus back to, or null: a control that
 * was focused when the sheet opened and that opens no keyboard. A text field, a
 * select, the editor or anything editable is never focused again by a sheet —
 * on a phone that would bring the keyboard up behind the user's back.
 */
export function returnsFocusTo(element: Element | null, { visibleFocusOnly = false }: { visibleFocusOnly?: boolean } = {}): HTMLElement | null {
  if (!(element instanceof HTMLElement) || element === document.body) return null;
  if (visibleFocusOnly && !focusIsVisible(element)) return null;
  if (element.isContentEditable || element.closest("[contenteditable]:not([contenteditable='false'])")) return null;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return null;
  if (element instanceof HTMLInputElement && TYPING_INPUTS.has(element.type)) return null;
  return element;
}

/** Whether the engine shows this element's focus: placed by the keyboard, not by a tap or a click. */
function focusIsVisible(element: HTMLElement): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return false;
  }
}
