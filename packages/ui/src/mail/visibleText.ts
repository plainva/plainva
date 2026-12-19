/** Whether `text` has a character a screen draws: not only blanks, control or format characters (U+200B, U+0001). */
export function hasVisibleText(text: string | null | undefined): boolean {
  return !!text && text.replace(/[\s\p{Cc}\p{Cf}]/gu, "") !== "";
}
