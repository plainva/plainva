import type { ClipboardText } from "../components/editorClipboard";

/**
 * Reading the clipboard's text on a person's action: "Paste" in the desktop's own menu and the
 * `{{clipboard}}` token of a template, in both shells (issue #214). One way for every such place.
 *
 * The web view's clipboard API reads, exactly as before: on the Mac and the iPhone WKWebView asks
 * the person ("Paste") and refuses when they decline, Windows and Android read or refuse as they do.
 *
 * WebKitGTK (the desktop under Linux) refuses every script read with `NotAllowedError` while the web
 * view's setting `javascript-can-access-clipboard` is off, and wry leaves it off: a click does not
 * change that, and neither does text the page wrote itself (measured on 21.12.2026 with WebKitGTK
 * 2.52.6 and another program's text on the clipboard). The setting stays off: it would let every
 * script in every frame of the web view read the clipboard without anyone acting. So the desktop
 * shell hands in a reader of its own for Linux alone (`linuxReader`), and only there, after the web
 * view refused and while the page holds a person's action (`navigator.userActivation`), is it asked.
 *
 * A read that fails throws the web view's refusal, never a word of the clipboard; the caller says so
 * (the menu's message, the template's unresolved token). Nothing fails silently.
 */
export interface ClipboardOnActionWays {
  /** The web view's clipboard API; `navigator.clipboard` when not given. */
  clipboard?: { readText?: () => Promise<string>; read?: () => Promise<ClipboardItems> };
  /** The system's reader where the web view refuses by design; given by the desktop under Linux only. */
  linuxReader?: () => Promise<string>;
  /** The system's reader of text and HTML, for a paste into an editor (`readClipboardFormatsOnAction`); Linux only, as `linuxReader`. */
  linuxFormatsReader?: () => Promise<ClipboardText>;
  /** False only when the page knows it holds no action of the person; `navigator.userActivation` when not given. */
  personActed?: () => boolean;
}

function personActedNow(ways: ClipboardOnActionWays): boolean {
  return ways.personActed ? ways.personActed() : typeof navigator === "undefined" ? false : navigator.userActivation?.isActive ?? true;
}

export async function readClipboardOnAction(ways: ClipboardOnActionWays = {}): Promise<string> {
  const clipboard = "clipboard" in ways ? ways.clipboard : typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (!ways.linuxReader) {
    // Every other system: the web view's way, word for word as it was.
    if (clipboard?.readText) return clipboard.readText();
    throw new Error("clipboard read unavailable");
  }
  let refused: unknown = new Error("clipboard read unavailable");
  if (clipboard?.readText) {
    try {
      return await clipboard.readText();
    } catch (error) {
      refused = error;
    }
  }
  if (!personActedNow(ways)) throw refused;
  try {
    return await ways.linuxReader();
  } catch {
    // The system's answer stays where it is (no text there, no answer in time): the person is told what the web view said.
    throw refused;
  }
}

/**
 * The clipboard's text and HTML on a person's action, for a paste from the menu into an editor (issue #209): the
 * HTML names a copy out of Plainva, which then pastes as its Markdown. Through the web view's read of formats;
 * where that is refused, under Linux the system's reader of both (`linuxFormatsReader`, WebKitGTK refuses every
 * script read), elsewhere the text alone through `readClipboardOnAction` (the same ways and refusals).
 */
export async function readClipboardFormatsOnAction(ways: ClipboardOnActionWays = {}): Promise<ClipboardText> {
  const clipboard = "clipboard" in ways ? ways.clipboard : typeof navigator === "undefined" ? undefined : navigator.clipboard;
  let refused: unknown = new Error("clipboard read unavailable");
  if (clipboard?.read) {
    try {
      const items = await clipboard.read();
      let plain = "";
      let html = "";
      for (const item of items) {
        if (!plain && item.types.includes("text/plain")) plain = await (await item.getType("text/plain")).text();
        if (!html && item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
      }
      return { plain, html };
    } catch (error) {
      // A web view that reads only text, or none: below.
      refused = error;
    }
  }
  if (ways.linuxFormatsReader) {
    // Under Linux the system reads both, on the same terms as the text alone (review 3 of issue #209): only with a
    // person's action, and a failure is the web view's refusal, never a word of the clipboard.
    if (!personActedNow(ways)) throw refused;
    try {
      return await ways.linuxFormatsReader();
    } catch {
      throw refused;
    }
  }
  return { plain: await readClipboardOnAction(ways), html: "" };
}
