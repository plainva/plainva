import { invoke } from "@tauri-apps/api/core";

/**
 * Prints the read view of a note (P3.10) — "print / save as PDF" via the OS
 * print dialog, no bundled PDF engine.
 *
 * The reader lives inside a nested overflow container; printing it in place
 * cuts everything after the first page (the classic scroll-container trap).
 * The view is therefore CLONED into a body-level host, and the print styles
 * in App.css show that host and never the app (`#root`) — whatever the app
 * window shows at the moment the engine draws the pages.
 *
 * The host lives exactly as long as the print (issue #209): it goes when the
 * print has really ended, never after a fixed time. Until then a second
 * "print" is the same print, not a second host.
 *
 * - macOS: WKWebView ignores `window.print()` (issue #6), so the native
 *   `print_webview` command runs the web view's print operation. AppKit draws
 *   the pages late — the preview while the panel is open, the job when the
 *   person saves or prints —, and the command answers only when the operation
 *   has ended (src-tauri/src/print_native.rs). Until 0.9.3 it answered when
 *   the panel opened, and the host went after 60 s: whoever stayed longer in
 *   the panel printed the app.
 * - Linux (WebKitGTK): a page's own `window.print()` is a synchronous print
 *   — the web process waits for the dialog and draws the job's pages before
 *   the call returns. Read from WebKitGTK, not proven by a test here: on the
 *   CI runner the call returns without a print (wdio/print.e2e.ts).
 * - Windows (WebView2): in Chromium, `window.print()` blocks the page's
 *   script in a nested run loop until the print preview is done, and the
 *   preview draws from the live page, not a copy — so the host stands while
 *   it draws. Read from Chromium's source, not proven by a test here: that
 *   WebView2 takes this path is unproven, and WebView2 cannot print to a
 *   file without the dialog.
 */

/** True on macOS — the only platform routed through the native print command. */
export function isMacPlatform(ua: string = navigator.userAgent): boolean {
  return ua.includes("Macintosh") || ua.includes("Mac OS X");
}

let running: Promise<void> | null = null;

/** Prints `source`; while a print runs, a second call is that same print. */
export function printElement(source: HTMLElement): Promise<void> {
  if (running) return running;
  running = printOnce(source).finally(() => {
    running = null;
  });
  return running;
}

async function printOnce(source: HTMLElement): Promise<void> {
  // A host only outlives its print when the page went away under it; never stack two.
  document.querySelectorAll(".pv-print-host").forEach((n) => n.remove());

  const host = document.createElement("div");
  host.className = "pv-print-host";
  host.appendChild(source.cloneNode(true));
  document.body.appendChild(host);
  try {
    if (isMacPlatform()) {
      try {
        await invoke("print_webview");
      } catch (err) {
        console.warn("[printView] native print failed, falling back to window.print()", err);
        window.print();
      }
    } else {
      window.print();
    }
  } finally {
    host.remove();
  }
}
