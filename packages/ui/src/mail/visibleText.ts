/**
 * Whether `text` has a character a screen draws: not only blanks, control or format characters (U+200B, U+0001),
 * or the Hangul fillers, which are letters by their class but draw nothing (U+115F, U+1160, U+3164, U+FFA0).
 */
export function hasVisibleText(text: string | null | undefined): boolean {
  return !!text && text.replace(/[\s\p{Cc}\p{Cf}\u115f\u1160\u3164\uffa0]/gu, "") !== "";
}
