import { invoke } from "@tauri-apps/api/core";
import { readClipboardOnAction } from "@plainva/ui";

/**
 * The desktop's way to the clipboard's text on a person's action (issue #214): `readClipboardOnAction`
 * with the system's reader for Linux, where WebKitGTK refuses every script read
 * (`src-tauri/src/clipboard_read.rs` says why and what the command does). The Mac and Windows get no
 * such reader and read through the web view exactly as before.
 */
export function readClipboardText(): Promise<string> {
  return readClipboardOnAction(isLinuxDesktop() ? { linuxReader: () => invoke<string>("read_clipboard_text") } : {});
}

/** WebKitGTK names the system it runs on; WKWebView says Macintosh and WebView2 Windows. */
export function isLinuxDesktop(ua: string = typeof navigator === "undefined" ? "" : `${navigator.platform || ""} ${navigator.userAgent || ""}`): boolean {
  return /\bLinux\b/.test(ua) && !/Android|Windows|Mac/i.test(ua);
}
