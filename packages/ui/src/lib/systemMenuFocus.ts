/**
 * A field keeps its edit while the system's own text menu stands over it
 * (GitHub issue 118, Linux, 07.12.2026).
 *
 * Where Plainva leaves a right-click in a text field to the system — the open
 * cell of a table, and every spell-checked field while spell checking is on
 * (`wantsSystemTextMenu`, the suggestions exist only there) — WebKitGTK opens
 * a GTK menu, and that menu takes the keyboard. To the page this is the same
 * as the window losing the focus: the field gets a `blur` while it stays
 * `document.activeElement`, and the focus coming back gives it a `focus`
 * (measured in WebKitGTK 2.52, the engine of the Linux shell: no `focusout`
 * and no `focusin` then). The open table cell ends its edit on that blur — it
 * wrote and closed, so the selection was gone before "Copy" could copy it,
 * and "Paste" had no field to paste into. Fields that end their edit through
 * React's `onBlur` (a property, a database cell, a rename) listen to
 * `focusout` and did not see this menu in WebKitGTK; an engine that sends
 * `focusout` on such a focus change gets it held all the same.
 *
 * It is fixed where it can be fixed once: a capture listener on the window
 * holds back that one blur — and the focus coming back to the field when the
 * menu closes — so no handler, React's or a native one, sees the menu at all.
 * Plainva's own menu over a field needs none of this: it leaves the focus in
 * the field (`MenuSurface`, "A field someone is typing in keeps the keyboard").
 *
 * The blur is held only when all of this is true:
 *  - a `contextmenu` that nobody prevented went to this very field, which had
 *    the focus, and neither a press nor a key came after it;
 *  - the blur follows it within `MENU_BLUR_MS` — the menu takes the keyboard
 *    as it opens, a window switch a second later is an ordinary one;
 *  - the field is still `document.activeElement`: the focus left the page, it
 *    did not move to something else in it.
 *
 * A held blur is handed to the field after all — and the field writes as it
 * always has — when the focus moves anywhere but back to the field, when the
 * page goes (`pagehide`, hidden), when the window gets the focus back without
 * the field getting it, and when the app leaves (`releaseHeldFieldBlur`,
 * called before the field in progress is left, `beforeLeaving.ts`, and when
 * the phone goes to the background). A hold ends without a blur at the next
 * key, press or input in the page: the person is evidently back, and an
 * engine that sends the field no focus when the window returns must not
 * leave it hanging (review of 07.12., follow-up 6).
 *
 * What this does not cover: a field that is taken down while its blur is
 * held — the open table cell when the table is drawn anew because the same
 * note changed from outside — loses what was typed, as it does on every
 * redraw while it is open, held or not (follow-up strand `zelle-neuzeichnen`,
 * fixed at the cell). Nothing is handed to such a field: its positions are
 * stale, and a blur would write the cell over the wrong range.
 *
 * The phone has no right-click. A long press in a field sends `contextmenu`,
 * but the system's selection menu takes no focus, so nothing is held there;
 * both shells install the guard all the same, so the rule is one.
 */

/** How soon after the right-click the menu's blur arrives (it comes within milliseconds). */
export const MENU_BLUR_MS = 1000;

type TextField = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", "password", ""]);

function isElement(target: EventTarget | null): target is Element {
  return typeof Element !== "undefined" && target instanceof Element;
}

function isTextField(target: EventTarget | null): target is TextField {
  if (typeof HTMLTextAreaElement !== "undefined" && target instanceof HTMLTextAreaElement) return true;
  return typeof HTMLInputElement !== "undefined" && target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has((target.type || "text").toLowerCase());
}

/** The last right-click into a focused field that the system's menu answers. */
let menu: { field: TextField; event: MouseEvent; at: number } | null = null;
/** The field whose blur is held while the system's menu stands over it. */
let held: TextField | null = null;
/** True while the held blur is being handed to the field. */
let handing = false;

/**
 * Hands a held blur to its field now, so it ends its edit the way it always
 * does. Called when the app or a window leaves; a no-op when nothing is held.
 */
export function releaseHeldFieldBlur(): void {
  const field = held;
  held = null;
  menu = null;
  // A field taken down meanwhile gets nothing: its handler would write with
  // the positions of a table that is no longer there (see the header).
  if (!field || !field.isConnected) return;
  handing = true;
  try {
    field.dispatchEvent(new FocusEvent("blur"));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  } finally {
    handing = false;
  }
}

/** For tests: whether a blur is held right now. */
export function heldFieldBlur(): TextField | null {
  return held;
}

/**
 * Installs the guard on `target` (the window). Both shells call it once at
 * start; it returns the uninstall for tests.
 */
export function installSystemMenuFocusGuard(target: Window = window): () => void {
  const doc = target.document;

  const onContextMenu = (e: Event) => {
    const field = e.target;
    // The clock is read here, not off the event: WebKitGTK stamps a mouse event
    // with the system's event time and a blur with the page's, two clocks.
    menu = isTextField(field) && doc.activeElement === field ? { field, event: e as MouseEvent, at: target.performance.now() } : null;
  };
  // A press, a key or an input in the page after the right-click: whatever
  // blurs now is not the menu, and a hold still standing is over without a
  // blur — the person is back (see the header).
  const forget = () => { menu = null; held = null; };

  const onLeave = (e: Event) => {
    if (handing) return;
    const field = e.target;
    if (!isTextField(field)) return;
    if (held) {
      if (field !== held) return;
      // The pair of the held blur (blur and focusout), or another one while the
      // focus is still away from the page: held as well.
      if (doc.activeElement === field) { e.stopImmediatePropagation(); return; }
      // The focus moved on inside the page: this blur is the field's own.
      held = null;
      return;
    }
    const m = menu;
    if (!m || m.field !== field || m.event.defaultPrevented) return;
    if (doc.activeElement !== field) return;
    if (target.performance.now() - m.at > MENU_BLUR_MS) return;
    menu = null;
    held = field;
    e.stopImmediatePropagation();
  };

  const onReturn = (e: Event) => {
    if (!held) return;
    if (e.target === held) {
      // The menu closed and the field has the focus again: the edit goes on as
      // if nothing had happened. Both events of the pair are held.
      e.stopImmediatePropagation();
      const field = held;
      target.setTimeout(() => { if (held === field) held = null; }, 0);
      return;
    }
    // The focus went to another element without the field's blur: hand it
    // over. A focus on the window or the document is the window's own.
    if (isElement(e.target)) releaseHeldFieldBlur();
  };

  // The window has the focus back: if the field did not get it, its edit ends.
  const onWindowFocus = (e: Event) => {
    if (isElement(e.target) || !held) return;
    const field = held;
    target.setTimeout(() => { if (held === field && doc.activeElement !== field) releaseHeldFieldBlur(); }, 0);
  };
  const onHidden = () => { if (doc.visibilityState === "hidden") releaseHeldFieldBlur(); };

  target.addEventListener("contextmenu", onContextMenu, true);
  target.addEventListener("pointerdown", forget, true);
  target.addEventListener("mousedown", forget, true);
  target.addEventListener("keydown", forget, true);
  target.addEventListener("input", forget, true);
  target.addEventListener("blur", onLeave, true);
  target.addEventListener("focusout", onLeave, true);
  target.addEventListener("focus", onReturn, true);
  target.addEventListener("focusin", onReturn, true);
  target.addEventListener("focus", onWindowFocus);
  target.addEventListener("pagehide", releaseHeldFieldBlur);
  doc.addEventListener("visibilitychange", onHidden);
  return () => {
    target.removeEventListener("contextmenu", onContextMenu, true);
    target.removeEventListener("pointerdown", forget, true);
    target.removeEventListener("mousedown", forget, true);
    target.removeEventListener("keydown", forget, true);
    target.removeEventListener("input", forget, true);
    target.removeEventListener("blur", onLeave, true);
    target.removeEventListener("focusout", onLeave, true);
    target.removeEventListener("focus", onReturn, true);
    target.removeEventListener("focusin", onReturn, true);
    target.removeEventListener("focus", onWindowFocus);
    target.removeEventListener("pagehide", releaseHeldFieldBlur);
    doc.removeEventListener("visibilitychange", onHidden);
    menu = null;
    held = null;
  };
}
