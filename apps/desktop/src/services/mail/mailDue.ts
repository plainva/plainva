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
 * Which of those moments the web view reports as `visibilitychange` is NOT
 * proven on a device (review of `mail-abruf`, round 2). What the sources say,
 * read on 2026-12-20 against the versions in `src-tauri/Cargo.lock`
 * (tauri-runtime-wry 2.12.0, wry 0.57.0):
 * - Windows (WebView2): the page is hidden when the host sets the controller's
 *   `IsVisible` to false; Microsoft leaves minimising to the host ("developers
 *   should set the IsVisible property ... to FALSE when the app window is
 *   minimized", ICoreWebView2Controller, learn.microsoft.com). wry does not:
 *   its parent-window hook skips `SIZE_MINIMIZED` and calls `SetIsVisible`
 *   only from `WebView::set_visible`, and Tauri's `window.hide()` (the tray,
 *   `src-tauri/src/tray.rs`) hides the native window through tao, not the web
 *   view. So on Windows this may never fire for minimising or the tray, and
 *   the list then reads again only on "Refresh now", as before.
 * - macOS (WKWebView) and Linux (WebKitGTK): no source read settles it.
 *   WebKit may also count a window that another one covers completely as
 *   hidden; then the list reads again when it is uncovered.
 * - Screen lock and sleep: the Page Visibility definition counts a lock
 *   screen as hidden (w3c.github.io/page-visibility); no engine's own source
 *   was found.
 * Either way the cost of a wrong guess is one read of the folder too many or
 * too few, never a wrong list.
 */
export function onWindowBackFromHidden(onBack: () => void, doc: Document = document): () => void {
  let hidden = doc.visibilityState === "hidden";
  const onChange = () => {
    if (doc.visibilityState === "hidden") {
      hidden = true;
      return;
    }
    if (!hidden) return;
    hidden = false;
    onBack();
  };
  doc.addEventListener("visibilitychange", onChange);
  return () => doc.removeEventListener("visibilitychange", onChange);
}
