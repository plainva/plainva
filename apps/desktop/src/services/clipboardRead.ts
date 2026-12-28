import { invoke } from "@tauri-apps/api/core";
import { copyOnClipboard, readClipboardFormatsOnAction, readClipboardOnAction, type ClipboardOnActionWays, type ClipboardText } from "@plainva/ui";

/**
 * The desktop's way to the clipboard's text on a person's action (issue #214): `readClipboardOnAction`
 * with the system's reader for Linux, where WebKitGTK refuses every script read
 * (`src-tauri/src/clipboard_read.rs` says why and what the command does). The Mac and Windows get no
 * such reader and read through the web view exactly as before.
 */
export function readClipboardText(): Promise<string> {
  return readClipboardOnAction(desktopWays());
}

/** The clipboard's text for "Paste" in the app's own menu: as `readClipboardText`, and under Linux an empty text is a refusal (`menuWays`). */
export function readClipboardTextForMenu(): Promise<string> {
  return readClipboardOnAction(menuWays());
}

/** The clipboard's text and HTML for a paste from the menu into an editor (issue #209), by the menu's ways: under Linux through the system's reader of both. */
export function readClipboardFormats(): Promise<ClipboardText> {
  return readClipboardFormatsOnAction(menuWays());
}

function desktopWays(): ClipboardOnActionWays {
  return isLinuxDesktop() ? { linuxReader: readSystemText } : {};
}

/**
 * The menu's ways. Under Linux an empty text from the system's reader (an app that offers an empty text, HTML
 * alone) pastes nothing: the menu says so
 * (`contextMenu.pasteFailed`) instead of doing nothing without a word, and Ctrl+V still pastes what the
 * clipboard holds. A copy out of Plainva is known at the id its HTML names, never by its text alone: the
 * same text does not prove the clipboard still holds that copy. A template's `{{clipboard}}` keeps the empty text,
 * as on every other system.
 */
function menuWays(): ClipboardOnActionWays {
  return isLinuxDesktop()
    ? {
        linuxReader: async () => {
          const text = await readSystemText();
          if (text === "") throw new Error("no text on the clipboard");
          return text;
        },
        // Text and HTML (review 3 of #209): a copy out of Plainva is known at its id, as with Ctrl+V, and then pastes
        // as its Markdown, a copy of an empty line too. An empty text that is no such copy pastes nothing: refused.
        linuxFormatsReader: async () => {
          const data = await invoke<ClipboardText>("read_clipboard_formats");
          if (data.plain === "" && !copyOnClipboard(data)) throw new Error("no text on the clipboard");
          return data;
        },
      }
    : {};
}

function readSystemText(): Promise<string> {
  return invoke<string>("read_clipboard_text");
}

/** WebKitGTK names the system it runs on; WKWebView says Macintosh and WebView2 Windows. */
export function isLinuxDesktop(ua: string = typeof navigator === "undefined" ? "" : `${navigator.platform || ""} ${navigator.userAgent || ""}`): boolean {
  return /\bLinux\b/.test(ua) && !/Android|Windows|Mac/i.test(ua);
}
