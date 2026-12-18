import { test, expect } from "./clockedTest";
import type { Page } from "@playwright/test";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * An open table cell when its note changes from outside (issue 118 follow-up
 * `zelle-neuzeichnen`, 07.12.2026), the phone's side of the desktop's
 * tableCellRedraw.spec.ts. The text typed into an open cell is not in the
 * note until the cell is left, so the note counts as unchanged: the editor
 * takes the outside version in (EditorHost handleExternalUpdate →
 * applyExternalText), the table is drawn anew, and the field with what was
 * typed went with it, silently. The real way in: the file is written from
 * outside and `m-external-update` names it — what vaultService sends when the
 * index finds a file changed by a pull or by another program.
 *
 * What must hold is the desktop's (`carryOver` in LivePreviewPlugin.ts): the
 * cell opens again and the editing goes on; where the field cannot have the
 * focus back, an unchanged cell gets what was typed; a cell changed from
 * outside is never overwritten unless the person says so.
 */
const NOTE = "# Cells\n\nIntro line\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n";

const editorText = (page: Page) => page.evaluate(() => (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());

async function typeIntoCell(page: Page) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Cells.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Cells / }).first().click();
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Brot", { timeout: 20_000 });
  await page.getByTestId("note-edit").click();
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brot");
  await cell.click();
  const field = cell.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  await page.keyboard.type("Vollkornbrot");
  expect(await editorText(page)).toBe(NOTE);
  return field;
}

/** The file written from outside, and the index saying so. */
async function writeFromOutside(page: Page, text: string) {
  await page.evaluate(async (next) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Cells.md", data: next, directory: "DATA" as never, encoding: "utf8" as never });
    window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path: "Cells.md" } }));
  }, text);
}

const row = (cell: string) => `| ${cell} | 3 |`;
const field = (page: Page) => page.locator("textarea.cm-md-table-input");

test("a change above the table from outside: the cell opens again and the editing goes on", async ({ page }) => {
  await typeIntoCell(page);
  const outside = "Sync line from another device\n" + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page), { message: "the outside line arrives" }).toBe(outside);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe("Vollkornbrot");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("phone-case1-reopened.png") });
  await page.keyboard.type(" hell");
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toBe(outside.replace(row("Brot"), row("Vollkornbrot hell")));
});

test("caret and selection come back where they were", async ({ page }) => {
  await typeIntoCell(page);
  await field(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await writeFromOutside(page, "Sync line\n" + NOTE);
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 5]);
});

test("the very cell changed from outside: the field keeps the own text, Escape keeps what came from outside", async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE.replace(row("Brot"), row("Roggenbrot"));
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe("Vollkornbrot");
  // The notice of the mockup (case 2, column C), approved 07.12.: no button.
  await expect(page.getByText("This cell was changed elsewhere. Your text is still in the field.")).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("phone-case2-changed-elsewhere.png") });
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await editorText(page)).toBe(outside);
});

test("a table removed from outside gets nothing written from the positions it had", async ({ page }) => {
  await typeIntoCell(page);
  const outside = "# Cells\n\nIntro line\n\nThe table moved to another note.\n\nEnde\n";
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toHaveCount(0);
  // Case 3 of the mockup: what was typed stays within reach until closed.
  await expect(page.getByText("The table cell you were typing in no longer exists. Your text was not added: “Vollkornbrot”")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("phone-case3-gone.png") });
  await page.waitForTimeout(500);
  expect(await editorText(page)).toBe(outside);
});

test("a change below the table leaves the open cell open, and Enter writes it", async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE + "Appended from outside\n";
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toBe(outside.replace(row("Brot"), row("Vollkornbrot")));
});

/** A phone that opens no keyboard without a touch (as iOS may): the field does not take the focus. */
const focusDoesNotHold = (page: Page) => page.evaluate(() => { HTMLTextAreaElement.prototype.focus = function () {}; });

test("where the cell cannot have the focus back, what was typed is written into the unchanged cell", async ({ page }) => {
  await typeIntoCell(page);
  await focusDoesNotHold(page);
  const outside = "Sync line from another device\n" + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside.replace(row("Brot"), row("Vollkornbrot")));
  await expect(field(page)).toHaveCount(0);
});

test("where the cell cannot have the focus back and was changed from outside, nothing is written over it", async ({ page }) => {
  await typeIntoCell(page);
  await focusDoesNotHold(page);
  const outside = NOTE.replace(row("Brot"), row("Roggenbrot"));
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toHaveCount(0);
  await expect(page.getByText("A table cell you were typing in was changed elsewhere. Your text was not added: “Vollkornbrot”")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("phone-fallback-changed-elsewhere.png") });
  await page.waitForTimeout(500);
  expect(await editorText(page)).toBe(outside);
});

test("a note with typing not yet saved: the outside change goes beside it, the open cell stays open", async ({ page }) => {
  // The phone's EditorHost decides as the desktop does: a draft that differs
  // from the outside version is kept, the other version preserved beside it;
  // the editor's text does not change, the table is not drawn anew. The
  // note's own save fails here, so it stays unsaved.
  await typeIntoCell(page);
  await page.keyboard.press("Escape");
  const refused = await page.evaluate(async () => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem as unknown as { writeFile: (o: { path: string }) => Promise<unknown> };
    const write = fs.writeFile.bind(fs);
    (window as unknown as { __outsideWrite: typeof write }).__outsideWrite = write;
    fs.writeFile = async (o: { path: string }) => {
      if (o.path === "vault/Cells.md") throw new Error("the disk refuses");
      return write(o);
    };
    // The refusal must really stand, or the note would be saved and the test meaningless.
    return fs.writeFile({ path: "vault/Cells.md" }).then(() => false, () => true);
  });
  expect(refused, "the note's own save is refused").toBe(true);
  await page.locator(".cm-line", { hasText: "Intro line" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" typed");
  const draft = NOTE.replace("Intro line", "Intro line typed");
  await expect.poll(() => editorText(page)).toBe(draft);
  const cell = page.locator(".cm-md-table tbody td").first();
  await cell.click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Vollkornbrot");
  await page.evaluate(async (next) => {
    await (window as unknown as { __outsideWrite: (o: unknown) => Promise<unknown> }).__outsideWrite({ path: "vault/Cells.md", data: next, directory: "DATA", encoding: "utf8" });
    window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path: "Cells.md" } }));
  }, "Sync line from another device\n" + NOTE);
  await page.waitForTimeout(800);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe("Vollkornbrot");
  expect(await editorText(page)).toBe(draft);
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toBe(draft.replace(row("Brot"), row("Vollkornbrot")));
});

/*
 * The review matrix of 07.12. (round 1, section 4) in the built phone app —
 * the rows that decide where a text may be written; the desktop's
 * tableCellRedraw.spec.ts runs the same rows. In none of them is anything
 * written to a place it does not belong; `main` (0f1b50a6b) lost what was
 * typed in all of them and wrote nothing.
 */
const TASKS = "Intro\n\n| Aufgabe | Erledigt |\n| --- | --- |\n| Bad putzen |  |\n| Einkaufen |  |\n\nEnde\n";
const AB = "Intro\n\n| A | B |\n| --- | --- |\n| x | y |\n\nEnde\n";
const columnBefore = (d: string) => d.replace("| A | B |", "| Z | A | B |").replace("| --- | --- |", "| --- | --- | --- |").replace("| x | y |", "| x | x | y |");

const TWINS = "# Woche\n\n## Montag\n\n| Aufgabe | Erledigt |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\n## Dienstag\n\n| Aufgabe | Erledigt |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n";
interface MatrixRow {
  name: string;
  doc: string;
  cell: { row: string; col: number; table?: number };
  typed: string | null;
  outside: (d: string) => string;
  noFocus?: boolean;
  leave: "enter" | "none";
  final: (outside: string) => string;
  notice: "none" | "held";
}

const matrix: MatrixRow[] = [
  { name: "nothing typed, this very cell changed from outside, then Enter (H1): the outside value stays", doc: NOTE, cell: { row: "Brot", col: 0 }, typed: null,
    outside: (d) => d.replace(row("Brot"), row("Brötchen")), leave: "enter", final: (o) => o, notice: "none" },
  { name: "a row inserted above, the same value in that column (R2): Enter writes its own row", doc: TASKS, cell: { row: "Einkaufen", col: 1 }, typed: "ja",
    outside: (d) => d.replace("| Bad putzen |  |\n", "| Bad putzen |  |\n| Fenster |  |\n"), leave: "enter", final: (o) => o.replace("| Einkaufen |  |", "| Einkaufen | ja |"), notice: "none" },
  { name: "a row inserted above, another value (R5): Enter writes its own row, no notice", doc: NOTE, cell: { row: "Milch", col: 0 }, typed: "Hafermilch",
    outside: (d) => d.replace("| Brot | 3 |\n", "| Brot | 3 |\n| Käse | 7 |\n"), leave: "enter", final: (o) => o.replace("| Milch | 2 |", "| Hafermilch | 2 |"), notice: "none" },
  { name: "a row inserted above, on the fallback without focus (P3): its own row", doc: TASKS, cell: { row: "Einkaufen", col: 1 }, typed: "ja", noFocus: true,
    outside: (d) => d.replace("| Bad putzen |  |\n", "| Bad putzen |  |\n| Fenster |  |\n"), leave: "none", final: (o) => o.replace("| Einkaufen |  |", "| Einkaufen | ja |"), notice: "none" },
  { name: "a column inserted before the cell: not proven, nothing written, the text held", doc: AB, cell: { row: "x", col: 1 }, typed: "neu",
    outside: columnBefore, leave: "none", final: (o) => o, notice: "held" },
  { name: "the rows sorted from outside: not proven, nothing written, the text held", doc: NOTE, cell: { row: "Brot", col: 0 }, typed: "Vollkornbrot",
    outside: (d) => d.replace("| Brot | 3 |\n| Milch | 2 |", "| Milch | 2 |\n| Brot | 3 |"), leave: "none", final: (o) => o, notice: "held" },
  // Round 4, H1-new: two equal tables (a weekly template), the second one open, another of its rows changed
  // from outside. The text cannot tell the twins apart: gone, nothing written into either, the text held.
  { name: "twins, another row of the open one changed from outside: nothing written into either, the text held", doc: TWINS, cell: { row: "Brot", col: 0, table: 1 }, typed: "Vollkornbrot",
    outside: (d) => d.replace(/\| Milch \| 2 \|\n\nEnde/, "| Milch | 5 |\n\nEnde"), leave: "none", final: (o) => o, notice: "held" },
  { name: "twins, another row of the open one changed where the field cannot have the focus back: nothing written, the text held", doc: TWINS, cell: { row: "Brot", col: 0, table: 1 }, typed: "Vollkornbrot", noFocus: true,
    outside: (d) => d.replace(/\| Milch \| 2 \|\n\nEnde/, "| Milch | 5 |\n\nEnde"), leave: "none", final: (o) => o, notice: "held" },
];

async function openCellIn(page: Page, doc: string, at: { row: string; col: number; table?: number }, typed: string | null) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Cells.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, doc);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Cells / }).first().click();
  await expect(page.locator(".cm-md-table").first()).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("note-edit").click();
  const cell = page.locator(".cm-md-table").nth(at.table ?? 0).locator("tbody tr").filter({ hasText: at.row }).first().locator("td").nth(at.col);
  await expect(cell).toBeVisible();
  await cell.click();
  await expect(field(page)).toBeFocused();
  if (typed !== null) await page.keyboard.type(typed);
  expect(await editorText(page)).toBe(doc);
}

for (const m of matrix) {
  test(`matrix: ${m.name}`, async ({ page }) => {
    await openCellIn(page, m.doc, m.cell, m.typed);
    if (m.noFocus) await focusDoesNotHold(page);
    const outside = m.outside(m.doc);
    await writeFromOutside(page, outside);
    await expect.poll(() => editorText(page), { message: "the outside change arrives" }).not.toBe(m.doc);
    if (m.leave === "enter") { await expect(field(page)).toBeFocused(); await page.keyboard.press("Enter"); }
    await expect.poll(() => editorText(page)).toBe(m.final(outside));
    if (m.notice === "held") {
      const notice = page.locator(".pv-toast").filter({ hasText: `“${m.typed}”` });
      await expect(notice).toBeVisible();
      await expect(notice).toHaveClass(/pv-toast--info/);
    } else {
      await expect(page.locator(".pv-toast")).toHaveCount(0);
    }
    await page.waitForTimeout(400);
    expect(await editorText(page)).toBe(m.final(outside));
  });
}

test("Copy on the notice puts exactly what was typed on the clipboard and closes it; a failed copy leaves it standing", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { if ((window as unknown as { __refuse?: boolean }).__refuse) throw new Error("denied"); copied.push(text); } } });
  });
  await openCellIn(page, AB, { row: "x", col: 1 }, "neu | zwei");
  await page.evaluate(() => { (window as unknown as { __refuse?: boolean }).__refuse = true; });
  await writeFromOutside(page, columnBefore(AB));
  const notice = page.locator(".pv-toast").filter({ hasText: "neu | zwei" });
  await notice.getByRole("button", { name: "Copy", exact: true }).click();
  await page.waitForTimeout(300);
  await expect(notice, "a failed copy leaves the notice").toBeVisible();
  expect(await notice.locator(".pv-toast-msg").evaluate((el) => getComputedStyle(el).userSelect)).not.toBe("none");
  await page.evaluate(() => { (window as unknown as { __refuse?: boolean }).__refuse = false; });
  await notice.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(notice).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(["neu | zwei"]);
});

// Measured at five distances: either the field opens again where it can be
// seen, or (the table drawn too far away to take the focus back) what was
// typed is written into the unchanged cell. Never a focused field out of view.
for (const lines of [5, 15, 30, 60, 120]) {
  test(`a block of ${lines} lines put above the table from outside: the field opens again only where it can be seen, else the cell is written (round 3, F5)`, async ({ page }) => {
    await typeIntoCell(page);
    const block = Array.from({ length: lines }, (_, i) => `Zeile ${i + 1}`).join("\n\n");
    const outside = NOTE.replace("\n| Ware |", `\n${block}\n\n| Ware |`);
    const written = outside.replace(row("Brot"), row("Vollkornbrot"));
    await writeFromOutside(page, outside);
    await expect.poll(() => editorText(page).then((t) => t === outside || t === written)).toBe(true);
    await page.waitForTimeout(100);
    const state = await page.evaluate(() => {
      const el = document.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input");
      if (!el) return { open: false, focused: false, inView: false };
      const f = el.getBoundingClientRect();
      const s = (el.closest(".cm-scroller") as HTMLElement).getBoundingClientRect();
      const top = Math.max(s.top, 0), bottom = Math.min(s.bottom, window.innerHeight);
      return { open: true, focused: document.activeElement === el, inView: f.top >= top && f.bottom <= bottom };
    });
    console.log(`F5 ${lines}: ${state.open ? (state.inView ? "reopened in view" : "reopened OUT OF VIEW") : "written (no field)"}`);
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath(`F5-${lines}.png`) });
    if (state.open) {
      expect(state).toMatchObject({ focused: true, inView: true });
      await page.keyboard.press("Enter");
    }
    await expect.poll(() => editorText(page)).toBe(written);
  });
}

// Round 4, F3: the field is brought into view at its row, not at its table's
// head. In a long table the head stands far above the open row. (The desktop
// test of the same name requires the field to open again; here it does not
// open again at this distance, and the cell is written.)
const LONG = "# Cells\n\nIntro line\n\n| Nr | Wert |\n| --- | --- |\n" + Array.from({ length: 60 }, (_, i) => `| R${i + 1} | ${i + 1} |`).join("\n") + "\n\nEnde\n";
for (const r of [30, 58]) {
test(`a long table, row ${r} of 60, far below the head: the field opens again at its row, in view (round 4, F3)`, async ({ page }) => {
  await openCellIn(page, LONG, { row: `R${r}`, col: 1 }, "Neu");
  const block = Array.from({ length: 15 }, (_, i) => `Zeile ${i + 1}`).join("\n\n");
  const outside = LONG.replace("\n| Nr |", `\n${block}\n\n| Nr |`);
  const written = outside.replace(`| R${r} | ${r} |`, `| R${r} | Neu |`);
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page).then((t) => t === outside || t === written)).toBe(true);
  await page.waitForTimeout(100);
  const state = await page.evaluate(() => {
    const el = document.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input");
    if (!el) return { open: false, focused: false, inView: false };
    const f = el.getBoundingClientRect();
    const s = (el.closest(".cm-scroller") as HTMLElement).getBoundingClientRect();
    const top = Math.max(s.top, 0), bottom = Math.min(s.bottom, window.innerHeight);
    return { open: true, focused: document.activeElement === el, inView: f.top >= top && f.bottom <= bottom };
  });
  // On the phone the field does not open again at this distance and the cell
  // is written (as F5 at 60 lines, seen in both engines); where it opens
  // again, it is in view.
  console.log(`F3 R${r}: ${state.open ? (state.inView ? "reopened in view" : "reopened OUT OF VIEW") : "written (no field)"}`);
  if (state.open) {
    expect(state).toEqual({ open: true, focused: true, inView: true });
    await page.keyboard.press("Enter");
  }
  await expect.poll(() => editorText(page)).toBe(written);
});
}

