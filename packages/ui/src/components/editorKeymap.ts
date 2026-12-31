import { defaultKeymap, toggleBlockComment } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";

/**
 * CodeMirror's default command bindings as Plainva's editors use them: the
 * note editor (through `basicSetup`, with its own `defaultKeymap` switched off)
 * and the mail composer.
 *
 * One change against `@codemirror/commands`: the block comment's entry is
 * `Alt-A` (Shift+Alt+A) on every platform. CodeMirror moves it to Shift+Ctrl+A
 * on a Mac (`mac: "Ctrl-A"`), a key macOS means as "select to the start of the
 * paragraph"; there it put an empty `<!--  -->` into the note instead. Without
 * that entry the key falls through to the Emacs binding CodeMirror already
 * gives a Mac (`Ctrl-a`, with Shift `selectLineStart`), as Ctrl+A without Shift
 * did all along (maintainer decision 2026-12-31: "am Mac freigeben; der
 * Block-Kommentar bleibt auf Umschalt+Alt+A").
 *
 * On a Mac the `Alt-A` entry is not reached: an Option combination there types
 * the layout's character ("Å"), and CodeMirror's key handler deliberately does
 * not fall back to the key's base name for it (`runHandlers` in
 * `@codemirror/view`: "Alt-combinations on macOS tend to be typed
 * characters"). On a Mac, and on an iPad with a keyboard, the block comment
 * comes from Cmd+/ (`toggleComment`, which in Markdown, having no line
 * comment, writes the block comment). CodeMirror reads an iPad or iPhone as a
 * Mac, so both shells take this one list.
 */
export const editorDefaultKeymap: readonly KeyBinding[] = defaultKeymap.map((binding) =>
  binding.run === toggleBlockComment ? { key: "Alt-A", run: toggleBlockComment } : binding,
);
