/**
 * Bringing a window that exists to the front — the one place that does it.
 *
 * A window can be out of sight in three ways: minimised, merely behind, or
 * hidden. The central window hides to the tray when a tray icon is registered
 * (`src-tauri/src/tray.rs`); before issue #210 every other window hid too, and
 * an opener that only unminimised and focused found an invisible window, did
 * nothing visible, and returned (the global quick capture opened once per
 * start). So every opener of an existing window takes all three steps, here:
 * `apps/desktop/src/windowForward.test.ts` fails a `setFocus()` or
 * `unminimize()` on a window anywhere else.
 */

export interface ForwardableWindow {
  unminimize(): Promise<void>;
  show(): Promise<void>;
  setFocus(): Promise<void>;
}

/**
 * Unminimises, shows and focuses the window. The first two are best effort —
 * a window that is neither minimised nor hidden may refuse them on some
 * platforms — while a refused focus is reported to the caller, who decides
 * whether that matters.
 */
export async function bringWindowForward(win: ForwardableWindow): Promise<void> {
  await win.unminimize().catch(() => undefined);
  await win.show().catch(() => undefined);
  await win.setFocus();
}
