import { loadPart } from "@plainva/ui/partLoad";

/**
 * "The mail may be stale: read it again", on the desktop (plan `mail-abruf`,
 * review F10): the twin of the phone's `m-mail-due`, which the phone sends
 * when the app comes back to the front.
 *
 * The desktop's moment is the window coming back from hidden — minimised, or
 * shut into the tray — when mail may have come that nothing told the list of.
 * Not every focus: switching to another window and back says nothing about the
 * mailbox, and each one would be a full read of the folder. A window that was
 * never hidden is not called.
 *
 * Three signals say the window went out of sight, and the first one that says
 * it is back reads once (review of `mail-abruf`, round 2):
 * - what the app does itself: the central window hides to the tray only
 *   through `hide_instead_of_quit` (`src-tauri/src/tray.rs`), which tells the
 *   page with `plainva-hidden-to-tray`;
 * - what Tauri reports: minimising is a resize, after which the window says
 *   `isMinimized()`; coming back is a resize or a focus while the window is
 *   visible and not minimised. Every way of showing a window again (the tray's
 *   `show_main`, `bringWindowForward`, the quick capture) ends in one of those,
 *   so none of them has to report on its own;
 * - `visibilitychange` of the web view.
 *
 * The first two exist because the third is not enough on Windows. Read on
 * 2026-12-20 against the versions in `src-tauri/Cargo.lock` (tauri-runtime-wry
 * 2.12.0, wry 0.57.0): WebView2 hides a page when the host sets the
 * controller's `IsVisible` to false, and Microsoft leaves minimising to the
 * host ("developers should set the IsVisible property ... to FALSE when the
 * app window is minimized", ICoreWebView2Controller, learn.microsoft.com).
 * wry does not: its parent-window hook skips `SIZE_MINIMIZED` and calls
 * `SetIsVisible` only from `WebView::set_visible`, and `window.hide()` hides
 * the native window through tao, not the web view. On macOS (WKWebView) and
 * Linux (WebKitGTK) no source read settles when the page is hidden; WebKit may
 * also count a window another one covers completely as hidden, which then
 * reads once when it is uncovered. A screen lock counts as hidden in the Page
 * Visibility definition (w3c.github.io/page-visibility); no engine's own
 * source was found. None of this is proven on a device. A wrong guess costs
 * one read of the folder too many or too few, never a wrong list.
 */

/** What the app knows about its own window (Tauri, `tauriWindowSight`). */
export interface AppWindowSight {
  isMinimized(): Promise<boolean>;
  isVisible(): Promise<boolean>;
  onResized(onEvent: () => void): Promise<() => void>;
  onFocusChanged(onEvent: (focused: boolean) => void): Promise<() => void>;
  /** Plainva's own word that it hid this window to the tray. */
  onHiddenToTray(onEvent: () => void): Promise<() => void>;
}

/**
 * How long the window's size has to rest before the page asks where the window
 * stands: dragging an edge sends a resize every few milliseconds, and each
 * question is two calls to Tauri (review of the follow-up, round 1, N10).
 * Minimising is one resize, so it is seen this much later; a focus asks at once.
 */
export const RESIZE_QUIET_MS = 150;

export function onWindowBackFromHidden(onBack: () => void, doc: Document = document, win: AppWindowSight | null = null): () => void {
  let away = doc.visibilityState === "hidden";
  let stopped = false;
  const back = () => {
    if (!away || stopped) return;
    away = false;
    onBack();
  };
  const onChange = () => {
    if (doc.visibilityState === "hidden") away = true;
    else back();
  };
  doc.addEventListener("visibilitychange", onChange);
  const stops: Array<() => void> = [() => doc.removeEventListener("visibilitychange", onChange)];
  if (win) {
    // Where the window stands right now; an answer the window cannot give
    // changes nothing. Only the answer to the latest question counts: two
    // questions can be answered out of turn, and an earlier "minimised" that
    // came in last would mark a window that is back as away (N9).
    let asked = 0;
    const look = () => {
      const question = ++asked;
      void Promise.all([win.isMinimized(), win.isVisible()])
        .then(([minimised, visible]) => {
          if (stopped || question !== asked) return;
          if (minimised || !visible) away = true;
          else back();
        })
        .catch(() => undefined);
    };
    let quiet: ReturnType<typeof setTimeout> | null = null;
    const resized = () => {
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(() => {
        quiet = null;
        look();
      }, RESIZE_QUIET_MS);
    };
    stops.push(() => {
      if (quiet) clearTimeout(quiet);
    });
    const keep = (off: Promise<() => void>) =>
      void off.then((stop) => (stopped ? stop() : stops.push(stop))).catch(() => undefined);
    keep(win.onHiddenToTray(() => {
      // A question still out was asked before the window went: its answer is older.
      asked++;
      away = true;
    }));
    keep(win.onResized(resized));
    keep(win.onFocusChanged((focused) => focused && look()));
  }
  return () => {
    stopped = true;
    for (const stop of stops.splice(0)) stop();
  };
}

/** The window this page runs in, as Tauri reports it; only the central window hides to the tray. */
export function tauriWindowSight(): AppWindowSight {
  const current = () => loadPart(() => import("@tauri-apps/api/window")).then((m) => m.getCurrentWindow());
  return {
    isMinimized: () => current().then((w) => w.isMinimized()),
    isVisible: () => current().then((w) => w.isVisible()),
    onResized: (onEvent) => current().then((w) => w.onResized(() => onEvent())),
    onFocusChanged: (onEvent) => current().then((w) => w.onFocusChanged(({ payload }) => onEvent(payload))),
    onHiddenToTray: (onEvent) =>
      current().then((w) =>
        w.label === "main" ? w.listen("plainva-hidden-to-tray", () => onEvent()) : () => undefined
      ),
  };
}
