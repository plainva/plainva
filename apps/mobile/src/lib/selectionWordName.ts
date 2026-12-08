/**
 * The accessible name of an action in the reader's bar, whose visible word
 * may be a short form of its full name (`editor.selectionWord*`, approved
 * 07.12.2026). Voice control says what it sees, so the name contains the
 * visible word (review of fix-118-nachzug-2, point 3; WCAG 2.5.3):
 *  - where the short word is part of the full one (en "All" in "Select all",
 *    de "Vorschlag" in "Vorschlagen"), the name stays the full word;
 *  - otherwise (de "Kommentar" for "Kommentieren", nl "Wijzig" for
 *    "Bewerken", ja "全選択" for "すべて選択") the visible word is the name
 *    and the full word its description.
 * No new text: both words are the app's own.
 */
export function selectionWordName(full: string, word: string): { "aria-label": string; "aria-description"?: string } {
  const lower = (text: string) => text.toLocaleLowerCase();
  if (lower(full).includes(lower(word))) return { "aria-label": full };
  return { "aria-label": word, "aria-description": full };
}
