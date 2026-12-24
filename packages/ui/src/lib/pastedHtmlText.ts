import { htmlToVisibleText } from "@plainva/core";

/**
 * The text of an HTML paste, as the mail reader reads a mail's text
 * (`htmlToVisibleText`): what a person could select and copy, in its lines.
 * Scripts, styles, the head, templates and `noscript` give no text (Word and
 * Outlook put `<style>` blocks on the clipboard), blocks and `<br>` become line
 * breaks, blanks outside `pre` fold into one, no blank at the end, and an image
 * is not text.
 *
 * The markup stays dead: parse5 builds a tree of plain objects, there is no
 * document, so nothing is fetched, nothing runs, nothing is laid out.
 *
 * A module of its own so the parser loads on the first such paste, not at start
 * (`pasteWithoutText` in `smartPaste.ts`).
 */
export function pastedHtmlText(html: string): string {
  return htmlToVisibleText(html);
}
