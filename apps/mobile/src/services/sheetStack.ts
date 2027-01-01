/**
 * Open bottom sheets, as navigation state (S12).
 *
 * A sheet used to be pure component state, so the system back button walked
 * PAST it and popped the screen underneath — the sheet stayed on a surface that
 * had already gone. NN/g names that as the reason nested sheets disorient: the
 * one control every Android user reaches for does not close them.
 *
 * The registry is a stack rather than a flag because sheets do nest (a picker
 * over an editor sheet): back closes the topmost one, one press at a time.
 * A sheet registers while it is mounted and unregisters on the way out, so a
 * sheet that closes itself never leaves an entry behind.
 */

type Close = () => void;

const stack: Close[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

/** Called by a sheet for its whole lifetime. Returns the unregister. */
export function registerSheet(close: Close): () => void {
  stack.push(close);
  notify();
  return () => {
    const at = stack.lastIndexOf(close);
    if (at >= 0) {
      stack.splice(at, 1);
      notify();
    }
  };
}

/**
 * Closes the topmost sheet, if any. True means the back press was consumed —
 * the caller must not also pop a screen, or one press would undo two things.
 *
 * The entry stays until the sheet unregisters on its way out. A close may ask
 * first — a sheet holding typed input does (finding 2026-10-22, § 3.139
 * Nr. 3) — and with "Cancel" the sheet is still there: had the press taken
 * its entry, the next back would have walked past it to the screen below.
 */
export function closeTopSheet(): boolean {
  const close = stack[stack.length - 1];
  if (!close) return false;
  // A field that commits when it is left (a database filter's value) is left
  // first: the back press unmounts it, and an unmounted field hears no blur -
  // its value went with the sheet (finding 2026-10-22, BaseConfigSheet). A tap
  // beside the sheet and a drag on its grip move the focus themselves.
  const focused = typeof document === "undefined" ? null : document.activeElement;
  if (focused instanceof HTMLElement && focused !== document.body) focused.blur();
  close();
  return true;
}

export function openSheetCount(): number {
  return stack.length;
}

export function subscribeSheetCount(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
