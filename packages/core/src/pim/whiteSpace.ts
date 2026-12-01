/**
 * The one definition of what divides the assistant's words (review B7-12, rule 1): the characters of Unicode's
 * White_Space, as a character class for a regular expression. Not JavaScript's own white space class, which adds U+FEFF —
 * a character the walk glues words across. Every decision on word boundaries in the walk and the pass, and on "this text
 * holds no word", takes it (`mailVisibilityGuards.test.ts` keeps JavaScript's white space classes and trimming out of
 * these files and from the walk, `htmlVisibleText.ts`). It lives in the core because the walk does (review B7-13, rule 7);
 * the UI's `whiteSpace.ts` takes it from here, so the reader needs no part of the measurement (rule 6).
 */
export const WHITE_SPACE_CLASS = "\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000";
export const WHITE = new RegExp(`[${WHITE_SPACE_CLASS}]`);
const ONLY_WHITE = new RegExp(`^[${WHITE_SPACE_CLASS}]*$`);

/** Whether a character divides the assistant's words (White_Space). */
export function separatesWords(ch: string): boolean {
  return WHITE.test(ch);
}

/** Whether a text holds nothing but what divides words (White_Space): no word of it, for the walk or the measurement. */
export function onlyWhiteSpace(data: string): boolean {
  return ONLY_WHITE.test(data);
}


const WHITE_RUN = new RegExp(`[${WHITE_SPACE_CLASS}]+`, "g");

/** A text without the White_Space at its end (JavaScript's `trimEnd` also takes U+FEFF). A loop, not a pattern anchored at the end: linear. */
export function withoutTrailingWhiteSpace(text: string): string {
  let end = text.length;
  while (end > 0 && WHITE.test(text[end - 1]!)) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** A text with each run of White_Space one blank, and none at its ends (JavaScript's `\s` and `trim` also take U+FEFF). */
export function collapsedWhiteSpace(text: string): string {
  const collapsed = withoutTrailingWhiteSpace(text.replace(WHITE_RUN, " "));
  return collapsed.startsWith(" ") ? collapsed.slice(1) : collapsed;
}
