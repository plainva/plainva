import { invoke } from "@tauri-apps/api/core";
import { reportVisible } from "@plainva/ui";

/**
 * Prints the read view of a note (P3.10) — "print / save as PDF" via the OS
 * print dialog, no bundled PDF engine.
 *
 * The reader lives inside a nested overflow container; printing it in place
 * cuts everything after the first page (the classic scroll-container trap).
 * The view is therefore CLONED into a body-level host, and the print styles
 * in App.css show that host and nothing else of <body> — not the app (`#root`),
 * not a portal or toast beside it —, whatever the app window shows at the
 * moment the engine draws the pages. The host must therefore be a direct
 * child of <body>.
 *
 * The host lives exactly as long as the print (issue #209): it goes when the
 * print has really ended, never after a fixed time. Until then a second
 * "print" is the same print, not a second host — on macOS as long as the
 * native side does not prove the earlier print over: each print carries a
 * ticket, and the native side answers "over" only for an operation that
 * answered there (the answer never reached the page) or that AppKit released
 * without an answer. Its panel open, its job rendering after the panel has
 * closed, a ticket not started yet, a question that fails: running. A job
 * renders from the page as it is then, so a second host or a host taken away
 * mid-job would print something else; while the earlier print runs, a second
 * print touches no host and starts nothing, and its caller hears what the
 * earlier print ends with. Only a print proven over is let go: its host goes,
 * a late answer changes nothing, and the new print starts.
 *
 * - macOS: WKWebView ignores `window.print()` (issue #6), so the native
 *   `print_webview` command runs the web view's print operation. AppKit draws
 *   the pages late — the preview while the panel is open, the job when the
 *   person saves or prints —, and the command answers only when the operation
 *   has ended (src-tauri/src/print_native.rs). Until 0.9.3 it answered when
 *   the panel opened, and the host went after 60 s: whoever stayed longer in
 *   the panel printed the app. When the command fails there is no fallback:
 *   WKWebView ignores `window.print()`, so the print fails with
 *   `PrintFailed`, and reaches the caller's `onFailed` (`printFromMenu`); the
 *   editor says it in the person's words (`printFailedReporter`).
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

/** The print could not run: `window.print()` threw, or on macOS the native print failed or ended without an answer. */
export class PrintFailed extends Error {
  constructor(readonly reason: unknown) {
    super(`the print failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    this.name = "PrintFailed";
  }
}

type Run = {
  /** This print's id, for the native side (macOS). */
  ticket: string;
  promise: Promise<void>;
  host: HTMLElement | null;
  /** Let go: a later print found the earlier one ended without an answer. */
  abandoned: boolean;
};

let current: Run | null = null;
/** A second print on macOS asking whether the first one still runs: settles with the print to follow. */
let asking: Promise<Run> | null = null;

/** Prints `source`; while a print runs, a second call is that same print. */
export function printElement(source: HTMLElement): Promise<void> {
  if (!current) return start(source).promise;
  if (!isMacPlatform()) return current.promise;
  if (!asking) {
    const earlier = current;
    asking = (async (): Promise<Run> => {
      // Without an answer from the native side the earlier print counts as running.
      const open = await invoke<boolean>("print_in_progress", { ticket: earlier.ticket }).catch(() => true);
      if (current !== earlier) return current ?? start(source);
      if (open) return earlier;
      letGo(earlier);
      return start(source);
    })().finally(() => {
      asking = null;
    });
  }
  // The question settles with the print that runs; this call is that print.
  return asking.then((run) => run.promise);
}

/**
 * Prints `source` from a menu or command: a print that fails reaches
 * `onFailed` — never an unhandled rejection —; a cancelled print is no failure.
 */
export function printFromMenu(source: HTMLElement, onFailed: (error: unknown) => void): void {
  printElement(source).catch(onFailed);
}

/**
 * What the editor does with a print that failed: the person reads the
 * sentence `editor.printFailed`; the reason goes to the diagnostics, cut and
 * redacted there (`logDiagnosticCounted`), never into the notice.
 */
export function printFailedReporter(t: (key: string) => string): (error: unknown) => void {
  return (error) => reportVisible("editor:print", error, t("editor.printFailed"));
}

function letGo(run: Run): void {
  run.abandoned = true;
  run.host?.remove();
  run.host = null;
  if (current === run) current = null;
}

function start(source: HTMLElement): Run {
  const run: Run = { ticket: crypto.randomUUID(), promise: Promise.resolve(), host: null, abandoned: false };
  current = run;
  run.promise = printOnce(source, run).finally(() => {
    if (current === run) current = null;
  });
  return run;
}

async function printOnce(source: HTMLElement, run: Run): Promise<void> {
  const host = document.createElement("div");
  host.className = "pv-print-host";
  host.appendChild(source.cloneNode(true));
  // Directly under <body>: the print styles hide every other child of it.
  document.body.appendChild(host);
  run.host = host;
  try {
    if (isMacPlatform()) {
      try {
        await invoke("print_webview", { ticket: run.ticket });
      } catch (err) {
        // A print let go has ended for the page already; its late failure is no news.
        if (!run.abandoned) throw new PrintFailed(err);
      }
    } else {
      try {
        window.print();
      } catch (err) {
        throw new PrintFailed(err);
      }
    }
  } finally {
    host.remove();
    if (run.host === host) run.host = null;
  }
}
