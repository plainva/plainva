/** Daily notes for the tests of the journal over its budget (`block-outline.test.ts`, `journal-large-note.test.ts`). */

const hhmm = (i: number) => `${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;

/** A daily note as people write them, and as they break them: entries, their lines, lists in lists, code, quotes, and headings of every spelling. */
export function journalNote(r: () => number): string {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const parts: string[] = [];
  const n = 2 + Math.floor(r() * 14);
  for (let k = 0; k < n; k++) {
    const kind = Math.floor(r() * 22);
    const indent = pick(["", "", "", " ", "  ", "   ", "\t"]);
    const bullet = pick(["-", "-", "-", "*", "+", "1.", "2)"]);
    const gap = pick([" ", " ", "  ", "     ", "\t"]);
    const sep = pick(["\n", "\n", "\n\n", "\n\n\n"]);
    if (kind === 0) parts.push(pick(["## Journal", "## Journal ##", "##   Journal  ", "### Journal", "# Journal", "Journal\n---", "Journal\n===", "  ## Journal", "## *Journal*", "## [Journal][j]", "## [Journal]", "## Journal\\#"]));
    else if (kind === 1) parts.push(pick(["## Notizen", "# Tag", "### a", "#### Mehr", "Abschnitt\n---", "## [[Seite]]", "## `code`", "#", "##", "## #tag", "## a # b #"]));
    else if (kind <= 7) {
      const items = 1 + Math.floor(r() * 5);
      for (let i = 0; i < items; i++) {
        const lines = [`${indent}${bullet}${gap}${pick([`${hhmm(k * 7 + i)} Eintrag ${i}`, `[ ] ${hhmm(i)} Aufgabe`, "", `${hhmm(i)}`, "Text ohne Zeit", `${hhmm(i)} mit [[Link]] und #tag`])}`];
        const more = Math.floor(r() * 4);
        for (let m = 0; m < more; m++) lines.push(pick(["  weiter", "    weiter", "weiter lazy", "", "  - innen", "    - tiefer", "  > zitat", "  ```", "\t\tcode", "      eingerückt", " - fast", "- neu", "* anders", "1. zahl", "---", "# h", "  ## h in item", "> zitat"]));
        parts.push(lines.join("\n"));
        if (r() < 0.3) parts.push("");
      }
    } else if (kind === 8) parts.push(pick(["```", "```js\n## nicht\n- 09:00 nicht", "~~~\n- 10:00 code\n~~~", "    - 11:00 eingerückter code"]));
    else if (kind === 9) parts.push(pick(["> - 09:00 im zitat", "> ## nicht", ">", "> a\nlazy"]));
    else if (kind === 10) parts.push(pick(["[j]: /x", "[journal]: <y>", "[^1]: fuß\n    - 09:00 in fuß"]));
    else if (kind === 11) parts.push(pick(["<div>", "<div>\n- 09:00 html\n</div>", "<!--\n## x\n-->"]));
    else if (kind === 12) parts.push(pick(["| a | b |\n|---|---|\n| 1 | 2 |", "***", "- - -", "___"]));
    else parts.push(pick(["Ein Absatz.", "Text\nmit zwei Zeilen", "Absatz mit [[Link]] #tag", "Text\n- 09:00 unterbricht"]));
    parts.push(sep.slice(1));
  }
  const body = parts.join("\n");
  return pick(["", "", "---\ntitle: T\n---\n", "---\n", "﻿"]) + body;
}
