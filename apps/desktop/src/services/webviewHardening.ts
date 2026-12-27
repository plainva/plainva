import { openContextMenu } from "./contextMenuStore";
import { lineLinkAt } from "./editorLineLinks";
import { findEditable, installCompositionEnterGuard, installFieldHtmlOnlyPaste, installSystemMenuFocusGuard, selectedText, wantsSystemTextMenu } from "@plainva/ui";

/**
 * Webview hardening (2026-07-07): make the shipped app feel like a native
 * desktop app and keep the single-page state stable.
 *
 *  - The native WebView right-click menu (Reload, Back, Save as, Inspect) is
 *    suppressed everywhere. The app's OWN context menus (file tree, tabs, table
 *    cells, block handles, graph) call preventDefault/stopPropagation first, so
 *    this bubble-phase listener leaves them untouched (`e.defaultPrevented`).
 *    Over plain text with a selection we open our own minimal "Copy" menu.
 *    ONE exception since 2026-10-06 (plan Befunde, E3): while the device's
 *    spell-checking switch is on, a right-click in a text field the rule marks
 *    as checked gets the SYSTEM's menu. The correction suggestions exist only
 *    there - the WebView does not hand them to JavaScript - and that menu
 *    carries cut, copy and paste itself. The app's more specific menus (table
 *    cell, image, block handle) still come first: they prevent the default
 *    before this listener runs. With the switch off nothing changes.
 *  - Reload keys (F5, Ctrl/Cmd+R) never reload the webview: that would throw
 *    away the whole in-memory app state (open tabs, unsaved buffers, split
 *    layout). Since 2026-07-25 they are not merely swallowed — they mean what
 *    they mean everywhere else and re-read the vault (plan P1): the key fires
 *    `plainva-refresh-vault`, which VaultContext turns into a disk reconcile
 *    plus, on a synced vault, a full cloud listing. Mod+Alt+R stays free — it
 *    toggles the right sidebar — because we require `!altKey`.
 *  - DevTools keys (F12, Ctrl/Cmd+Shift+I/C) are swallowed only in production.
 *    Release builds ship without devtools anyway (the `tauri` crate is built
 *    without its `devtools` feature); dev builds keep them so the maintainer
 *    can still debug.
 *
 * A key swallowed here never reaches the app — and only in the builds users
 * run, so neither the dev server nor the E2E suite can notice. Ctrl/Cmd+Shift+J
 * sat in the devtools set until 2026-09-24 and ate the journal entry's own
 * shortcut in every release build. No key the app documents may be swallowed:
 * webviewHardening.test.ts presses every key of the shortcuts window
 * (shortcutCatalog.ts) through the production listener. The reload keys stand
 * in that window too: they reach the app as the `plainva-refresh-vault` this
 * listener dispatches, which is exactly what their row promises.
 *
 * Idempotent — call once from main.tsx.
 */

let installed = false;

/** F5 or Ctrl/Cmd+R (but NOT Mod+Alt+R, the right-sidebar toggle). */
export function isReloadKey(e: KeyboardEvent): boolean {
  if (e.key === "F5") return true;
  const mod = e.ctrlKey || e.metaKey;
  return mod && !e.altKey && e.key.toLowerCase() === "r";
}

/**
 * F12 or Ctrl/Cmd+Shift+I / C. Not J: that is the journal entry (Mod+Shift+J),
 * and a release build has no console for it to open.
 */
export function isDevtoolsKey(e: KeyboardEvent): boolean {
  if (e.key === "F12") return true;
  const mod = e.ctrlKey || e.metaKey;
  return mod && e.shiftKey && ["i", "c"].includes(e.key.toLowerCase());
}

function onKeyDown(e: KeyboardEvent): void {
  if (isReloadKey(e)) {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent("plainva-refresh-vault"));
    return;
  }
  if (import.meta.env.PROD && isDevtoolsKey(e)) {
    e.preventDefault();
    e.stopPropagation();
  }
}

function onContextMenu(e: MouseEvent): void {
  // An app-owned context menu already handled this right-click — leave it be.
  if (e.defaultPrevented) return;
  const editable = findEditable(e.target);
  // Spell checking on, and this field is checked: the system's menu has the
  // suggestions, so it is the one that opens (see the header).
  if (editable && wantsSystemTextMenu(editable.el)) return;
  // Kill the native WebView menu everywhere else.
  e.preventDefault();
  const selection = selectedText(editable);
  // Over an editable field we always offer Paste; over plain text we only offer
  // Copy when there is a selection. Otherwise nothing shows.
  if (!editable && !selection) return;
  // Over a note's editor the menu also links to the clicked line (F2).
  const lineLink = editable ? lineLinkAt(e.target, e.clientX, e.clientY) : null;
  openContextMenu({ x: e.clientX, y: e.clientY, selection, editable, ...(lineLink ? { lineLink } : {}) });
}

let uninstallCompositionGuard: (() => void) | null = null;
let uninstallSystemMenuGuard: (() => void) | null = null;
let uninstallFieldPaste: (() => void) | null = null;

export function initWebviewHardening(): void {
  if (installed) return;
  installed = true;
  // Capture phase so we win before app/webview handlers see reload/devtools keys.
  window.addEventListener("keydown", onKeyDown, true);
  // Bubble phase so app context menus (which run first) can opt out via preventDefault.
  document.addEventListener("contextmenu", onContextMenu);
  // The Enter that confirms a Japanese/Chinese/Korean composition is the input
  // method's, not a "submit" (lib/compositionEnter.ts). The phone installs the
  // same guard at start.
  uninstallCompositionGuard = installCompositionEnterGuard();
  // Where the system's own text menu opens over a field (above), WebKitGTK
  // takes the focus for it, and the field ended its edit on that blur (GitHub
  // issue 118, Linux): the field keeps it (lib/systemMenuFocus.ts). The phone
  // installs the same guard at start.
  uninstallSystemMenuGuard = installSystemMenuFocusGuard();
  // A paste with HTML and no text into an input or a text area inserts its text (issue 214, lib/smartPaste.ts);
  // the phone installs the same at start.
  uninstallFieldPaste = installFieldHtmlOnlyPaste();
}

/** Test hook. */
export function resetWebviewHardeningForTests(): void {
  installed = false;
  uninstallCompositionGuard?.();
  uninstallCompositionGuard = null;
  uninstallSystemMenuGuard?.();
  uninstallSystemMenuGuard = null;
  uninstallFieldPaste?.();
  uninstallFieldPaste = null;
  window.removeEventListener("keydown", onKeyDown, true);
  document.removeEventListener("contextmenu", onContextMenu);
}
