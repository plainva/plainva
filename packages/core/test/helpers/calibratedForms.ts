import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { NOTE_BUDGET, overBudgetInlineRanges, setNoteBudget } from "../../src/inlineParseBudget.ts";
import { NOTE_FORMS } from "../../scripts/perf/note-budget.ts";

/**
 * Every calibrated form of one shell read formatted up to no more than main reads under its heap, and no earlier than
 * calibrated (`noteBudgetShells.json`: per shell, main's limit under the shell's heap and readers per form, and the
 * ratio of the calibration, 2026-11-25). Every ratio keeps 1.13 or more (main's limit is known to some 5 to 8 %). At
 * main's limit the shell's budget reads a block as text (the safe side: what it keeps formatted, main reads under the
 * heap too); at main's limit over the calibrated ratio plus 5 % it does not yet (a change of the weights that reads a
 * form as text earlier shows here). `perf:notes -- --check` reads the notes at the thresholds themselves. One file a
 * shell: in one file the two took the longest of the core's groups past `main`'s longest (review of L14, round eight).
 */
export function checkCalibratedForms(shell: string): void {
  const { shells } = JSON.parse(readFileSync(new URL("../../scripts/perf/noteBudgetShells.json", import.meta.url), "utf8")) as { shells: Record<string, { factor: number; parses: string[]; forms: Record<string, { main: number; ratio: number; lowerBound?: boolean }> }> };
  const wrap = (body: string) => `---\ntitle: T\n---\n\n# Title\n\n${body}\n`;
  const asText = (form: string, n: number) => overBudgetInlineRanges(wrap(NOTE_FORMS[form](n))).some((range) => range.block);
  expect(Object.keys(shells.phone.forms).length).toBeGreaterThanOrEqual(42);
  const { factor, parses, forms } = shells[shell];
  // The editor's limit is a named one: its parse is the whole note, whatever the budget.
  if (parses.includes("editor")) return;
  setNoteBudget(NOTE_BUDGET * factor);
  try {
    for (const [form, { main, ratio, lowerBound }] of Object.entries(forms)) {
      expect(ratio, `${shell} ${form}: the safe side`).toBeGreaterThanOrEqual(1.13);
      expect(asText(form, main), `${shell} ${form}: formatted at main's limit ${main}`).toBe(true);
      // A form measured on its safe side only holds a lower bound of main's limit, no ratio of the early side.
      if (lowerBound) continue;
      const earliest = Math.floor(main / (ratio * 1.05));
      expect(asText(form, earliest), `${shell} ${form}: text at ${earliest}, below the calibrated ratio ${ratio}`).toBe(false);
    }
  } finally {
    setNoteBudget(NOTE_BUDGET);
  }
}
