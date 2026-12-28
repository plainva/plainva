/**
 * What a paste the app writes into an `<input>` or `<textarea>` itself (the menu's paste, an HTML-only paste) does
 * after the value is set, as the platform's own paste does it (review of the Linux follow-up of issue 214, F2/F3).
 */

/**
 * Cut a pasted text to `room` characters (UTF-16 units, as `maxlength` counts them) without halving a surrogate pair:
 * the platform's own paste never leaves half a character behind (F3).
 */
export function cutToRoom(text: string, room: number): string {
  if (room <= 0) return "";
  if (text.length <= room) return text;
  const last = text.charCodeAt(room - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? room - 1 : room);
}

/**
 * Announce a value the app wrote (a paste, or the cut of a selection from the menu): an `input` event (a controlled field takes it), and in a panel of a CodeMirror
 * editor (the search panel) also `change`, which that panel reads its query at (`keyup` or `change`, never `input`):
 * a search right after a paste from the menu searched for the query before it (F2).
 */
export function announceWrittenValue(field: HTMLInputElement | HTMLTextAreaElement, event: Event): void {
  field.dispatchEvent(event);
  if (field.isConnected && field.closest(".cm-panel")) field.dispatchEvent(new Event("change", { bubbles: true }));
}
