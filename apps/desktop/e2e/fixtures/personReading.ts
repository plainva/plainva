/**
 * How a person reads a line of characters (B7, review B7-14, rule 3): the one reading of the gate's judges — the
 * judge of the HTML part (`screenJudge.ts`) and the judge of the fields (`fieldJudge.ts`) alike. It shares nothing with
 * the product.
 *
 * - The scripts written right to left are the blocks from Hebrew to the Arabic extensions, their presentation forms
 *   and the astral blocks set aside for scripts written right to left; a digit is any decimal digit, Arabic-Indic ones
 *   among them; every other letter, number or symbol is written left to right; the rest is punctuation and space.
 * - A word with letters written right to left and none written left to right is read from the right, its numbers and
 *   any run written left to right among them from the left (`ב-12/01/2027`: the prefix, the hyphen, the date); a word
 *   with letters written left to right and none the other way is read from the left, a run written right to left among
 *   them from the right; a word with both is read the way its paragraph runs; digits alone from the left.
 *
 * Each function stands alone — it refers to nothing outside itself —, so a test can hand it to any page as its source
 * (the phone's production build has no module of the gate).
 */

/** Which way a person reads a word: from the right (`true`) or from the left. */
export function wordReadRightToLeft(chars: readonly string[], paragraphRtl: boolean): boolean {
  const rtlBlocks = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
  let right = false;
  let left = false;
  for (const ch of chars) {
    if (/\p{Nd}/u.test(ch)) continue;
    if (rtlBlocks.test(ch)) right = true;
    else if (/\p{L}|\p{N}|\p{So}/u.test(ch)) left = true;
  }
  if (right && !left) return true;
  if (left && !right) return false;
  return right ? paragraphRtl : false;
}

/**
 * One line, its characters left to right on screen, as a person reads it from the right (`rtl`) or the left: the runs
 * that read the other way — digits and letters written left to right in a line read from the right, letters written
 * right to left in one read from the left, with the punctuation between two of them — each from its own end.
 */
export function personOrder<G extends { ch: string }>(leftToRight: readonly G[], rtl: boolean): G[] {
  const rtlBlocks = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
  const kind = (ch: string) => (/\p{Nd}/u.test(ch) ? "D" : rtlBlocks.test(ch) ? "R" : /\p{L}|\p{N}|\p{So}/u.test(ch) ? "L" : "N");
  const against = (g: G) => {
    const k = kind(g.ch);
    return rtl ? k === "D" || k === "L" : k === "R";
  };
  const out = rtl ? [...leftToRight].reverse() : [...leftToRight];
  let i = 0;
  while (i < out.length) {
    if (!against(out[i]!)) {
      i++;
      continue;
    }
    let last = i;
    for (let j = i + 1; j < out.length && (against(out[j]!) || kind(out[j]!.ch) === "N"); j++) if (against(out[j]!)) last = j;
    const run = out.slice(i, last + 1).reverse();
    out.splice(i, run.length, ...run);
    i = last + 1;
  }
  return out;
}
