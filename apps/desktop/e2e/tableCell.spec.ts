import { test, expect, type Locator, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { TableCellProbeWindow } from "./fixtures/tableCellProbe";

/**
 * A cell of a Markdown table is edited in a field of its own (issue #118,
 * Linux and Android). The field opens with its text selected; a click or a
 * tap inside it afterwards must place the caret there, and a drag must
 * select part of it. The cell's own press handler kept every later press
 * from reaching the field, so the whole text stayed selected and only the
 * arrow keys could move the caret. Runs in the WebKit editor regression job
 * (the engine of the Linux shell, with touch) and in the Chromium suite
 * (the engine of Android and WebView2).
 */
async function loadProbe(page: Page) {
  await page.route("**/__table_cell", route => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%}#host{height:760px;width:100%;}</style>
    </head><body><div id="host"></div><script type="module">
    import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
    await import('/e2e/fixtures/tableCellProbe.ts');</script></body></html>` }));
  await openProbePage(page, "/__table_cell", () => !!(window as unknown as TableCellProbeWindow).tableCellProbe);
  await page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.mount());
}

const selectionOf = (field: Locator) => field.evaluate((el: HTMLTextAreaElement) => ({ start: el.selectionStart, end: el.selectionEnd, length: el.value.length }));

async function openLongCell(page: Page): Promise<Locator> {
  const cell = page.locator(".cm-md-table tbody tr").first().locator("td").nth(1);
  await cell.click();
  const field = cell.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  // It opens with the whole text selected, as a database cell does.
  const opened = await selectionOf(field);
  expect(opened).toEqual({ start: 0, end: opened.length, length: opened.length });
  return field;
}

test("a click inside an open cell places the caret where it lands", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  const box = (await field.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + Math.min(box.height / 2, 10));
  const after = await selectionOf(field);
  expect(after.start).toBe(after.end);
  expect(after.start).toBeGreaterThan(0);
  expect(after.start).toBeLessThan(after.length);
  await expect(field).toBeFocused();
  // Typing goes in at that place and replaces nothing.
  await page.keyboard.type("X");
  const value = await field.inputValue();
  expect(value.length).toBe(after.length + 1);
  expect(value.indexOf("X")).toBe(after.start);
});

test("a drag inside an open cell selects part of its text", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  const box = (await field.boundingBox())!;
  const y = box.y + Math.min(box.height / 2, 10);
  // A press on the selected text would pick it up to move it, as in any
  // field — so first a click, which puts the caret down, then the drag.
  await page.mouse.click(box.x + box.width - 6, y);
  expect((await selectionOf(field)).end - (await selectionOf(field)).start).toBe(0);
  await page.mouse.move(box.x + 6, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 3, y, { steps: 5 });
  await page.mouse.up();
  const after = await selectionOf(field);
  expect(after.end).toBeGreaterThan(after.start);
  expect(after.end - after.start).toBeLessThan(after.length);
});

/** Counts the table menu requests the cell sends while `run` happens. */
async function tableMenuRequests(page: Page, run: () => Promise<void>): Promise<number> {
  await page.evaluate(() => {
    const w = window as unknown as { __tableMenus: number };
    w.__tableMenus = 0;
    window.addEventListener("plainva-open-table-menu", () => { w.__tableMenus++; });
  });
  await run();
  return page.evaluate(() => (window as unknown as { __tableMenus: number }).__tableMenus);
}

test("a cell being edited keeps the system's text menu, not the table menu", async ({ page }) => {
  // Android (#118, 24.10.): holding a word in an open cell, or tapping its
  // selected text, opened the table menu instead of selecting the word — and
  // the menu took the focus, which closed the field.
  await loadProbe(page);
  const field = await openLongCell(page);
  let prevented: boolean | null = null;
  const requests = await tableMenuRequests(page, async () => {
    prevented = await field.evaluate((el) => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    });
  });
  expect(requests, "the table menu opened over a cell being edited").toBe(0);
  expect(prevented, "the system's text menu was suppressed").toBe(false);
  await expect(field).toBeFocused();
});

test("a cell that is not being edited still opens the table menu", async ({ page }) => {
  await loadProbe(page);
  const cell = page.locator(".cm-md-table tbody tr").first().locator("td").nth(1);
  const requests = await tableMenuRequests(page, async () => {
    await cell.click({ button: "right" });
  });
  expect(requests).toBe(1);
  await expect(cell.locator("textarea.cm-md-table-input")).toHaveCount(0);
});

test("a tap inside an open cell places the caret (touch)", async ({ page }) => {
  test.skip(!test.info().project.use.hasTouch, "needs a touch screen (the WebKit job has one)");
  await loadProbe(page);
  const field = await openLongCell(page);
  const box = (await field.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + Math.min(box.height / 2, 10));
  const after = await selectionOf(field);
  expect(after.end - after.start).toBeLessThan(after.length);
  await expect(field).toBeFocused();
});

/**
 * The system's text menu over an open cell (issue #118, Linux, 07.12.2026):
 * right-clicking selected text closed the field before the menu could copy
 * it. WebKitGTK's menu takes the keyboard as it opens; the page sees that as
 * the window losing the focus — a blur while the field stays the active
 * element (measured natively in WebKitGTK 2.52, no focusout) — and the cell
 * wrote and closed on it. A browser under Playwright opens no native menu, so
 * these tests send that very sequence: the right-click's contextmenu, then the
 * blur of the window's focus going (and its focus coming back).
 */
const probe = (page: Page) => ({
  doc: () => page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.doc()),
  held: () => page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.held()),
  leave: () => page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.leave()),
  leaveCells: () => page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.leaveCells()),
  switchTo: (text: string) => page.evaluate((t) => (window as unknown as TableCellProbeWindow).tableCellProbe.switchTo(t), text),
});

/** The cell's text replaced by what the person typed, and a word of it selected. */
async function typeAndSelect(page: Page, field: Locator, text = "Edited cell with words to copy") {
  await page.keyboard.type(text);
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 6));
}

/** The right-click into the field the system's menu answers, and the menu taking the keyboard. */
async function systemMenuOpens(field: Locator, how: "mouse" | "keyboard" = "mouse") {
  await field.evaluate((el: HTMLTextAreaElement, how) => {
    if (how === "keyboard") el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "F10", shiftKey: true }));
    else {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }));
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 2 }));
    }
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: how === "mouse" ? 2 : 0 }));
    el.dispatchEvent(new FocusEvent("blur"));
  }, how);
}

/** The window has the keyboard again and gives it back to the field. */
const menuCloses = (field: Locator) => field.evaluate((el: HTMLTextAreaElement) => {
  window.dispatchEvent(new FocusEvent("focus"));
  el.dispatchEvent(new FocusEvent("focus"));
});

const ROW = (cell: string) => `| short | ${cell} |`;

for (const how of ["mouse", "keyboard"] as const) {
  test(`the system's text menu over an open cell keeps field, selection and text (${how === "mouse" ? "right-click" : "Shift+F10"})`, async ({ page }) => {
    await loadProbe(page);
    const field = await openLongCell(page);
    await typeAndSelect(page, field);
    await systemMenuOpens(field, how);
    await expect(field, "the field closed when the menu took the keyboard").toHaveCount(1);
    expect(await selectionOf(field)).toEqual({ start: 0, end: 6, length: 30 });
    expect(await field.inputValue()).toBe("Edited cell with words to copy");
    expect(await probe(page).held()).toBe(true);
    // Nothing is written while the menu stands.
    expect(await probe(page).doc()).not.toContain("Edited cell");
    await menuCloses(field);
    // The edit goes on where it was: the next key replaces the selected word.
    await page.keyboard.type("Copied");
    expect(await field.inputValue()).toBe("Copied cell with words to copy");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    expect(await probe(page).doc()).toContain(ROW("Copied cell with words to copy"));
  });
}

test("text pasted into the field the menu stands over arrives and is written", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await systemMenuOpens(field);
  // What the menu's Paste does in the field it was opened over.
  await field.evaluate((el: HTMLTextAreaElement) => {
    el.setRangeText("PASTED", el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await menuCloses(field);
  await page.keyboard.press("Enter");
  expect(await probe(page).doc()).toContain(ROW("PASTED cell with words to copy"));
});

test("when the menu ends without the field getting the focus back, the app leaving writes what was typed", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await systemMenuOpens(field);
  await probe(page).leave();
  await expect(field).toHaveCount(0);
  expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
});

test("when the page goes while the menu stands, what was typed is written", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await systemMenuOpens(field);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(field).toHaveCount(0);
  expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
});

test("a click beside after the menu writes what was typed", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await systemMenuOpens(field);
  await page.getByText("Text above the table").click();
  await expect(field).toHaveCount(0);
  expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
});

for (const [name, leave] of [
  ["a click beside", async (page: Page) => { await page.getByText("Text below the table").click(); }],
  ["Tab", async (page: Page) => { await page.keyboard.press("Tab"); }],
  ["a window switch", async (page: Page) => {
    await page.locator("textarea.cm-md-table-input").evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
  }],
] as const) {
  test(`${name} writes what was typed, as before`, async ({ page }) => {
    await loadProbe(page);
    const field = await openLongCell(page);
    await typeAndSelect(page, field);
    await leave(page);
    await expect(field).toHaveCount(0);
    expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
  });
}

test("a window switch a while after a right-click writes what was typed, as before", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await field.evaluate((el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  // The system's menu takes the keyboard as it opens; a second later a blur is
  // a window switch (lib/systemMenuFocus.ts, MENU_BLUR_MS).
  await page.waitForTimeout(1_100);
  await field.evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
  await expect(field).toHaveCount(0);
  expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
});

test("the menu's blur a moment after the right-click is held as well (the menu opens within milliseconds)", async ({ page }) => {
  await loadProbe(page);
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await field.evaluate((el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  await page.waitForTimeout(200);
  await field.evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
  await expect(field).toHaveCount(1);
  expect(await probe(page).held()).toBe(true);
  await menuCloses(field);
  await page.keyboard.press("Enter");
  expect(await probe(page).doc()).toContain(ROW("Edited cell with words to copy"));
});

test("a table drawn anew under the menu carries the field over, and nothing is written from the positions it had", async ({ page }) => {
  // The open cell went with its table when the table was drawn anew; since
  // `carryOver` (LivePreviewPlugin.ts, follow-up zelle-neuzeichnen) the same
  // cell of the table drawn now opens again with what was typed. What must
  // never happen is a write with the positions of the table that is gone.
  await loadProbe(page);
  const before = await probe(page).doc();
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await systemMenuOpens(field);
  await page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.writeAbove("Sync line from another device\n"));
  await expect(field).toHaveCount(1);
  expect(await field.inputValue()).toBe("Edited cell with words to copy");
  expect(await probe(page).doc()).toBe("Sync line from another device\n" + before);
  // The app leaves: the held blur belongs to the field that went, the field in
  // progress is left as always (beforeLeaving.ts).
  await probe(page).leave();
  await field.evaluate((el) => (el as HTMLElement).blur());
  expect(await probe(page).doc()).toBe("Sync line from another device\n" + before.replace(ROW("A cell with enough words to place the caret somewhere in its middle"), ROW("Edited cell with words to copy")));
});

test("an open cell is never carried into another note the editor switches to", async ({ page }) => {
  // A tab switch gives the editor another document with `setState`: no
  // update, so the changes of the last one say nothing about it. The other
  // note here has the very same table at the very same place — the case where
  // a carried field would land in the wrong note.
  await loadProbe(page);
  const before = await probe(page).doc();
  const field = await openLongCell(page);
  await typeAndSelect(page, field);
  await page.evaluate((text) => (window as unknown as TableCellProbeWindow).tableCellProbe.switchTo(text), before);
  await page.waitForTimeout(300);
  await expect(page.locator("textarea.cm-md-table-input")).toHaveCount(0);
  expect(await probe(page).doc()).toBe(before);
});

/**
 * A field with typed text is open and the person clicks another cell (review
 * of 28.12., O2, O3, D4; seen there only in jsdom, where the field clicked
 * stayed in the table drawn before and never opened). The field left writes
 * on its blur, the table is drawn anew, and the cell clicked opens with the
 * focus in the table drawn now. In both engines (strand
 * zelle-offen-beim-zerstoeren).
 */
const TWO_TABLES = [
  "Text above",
  "",
  "| A | B |",
  "| --- | --- |",
  "| a1 | b1 |",
  "| a2 | b2 |",
  "",
  "Middle",
  "",
  "| C | D |",
  "| --- | --- |",
  "| c1 | d1 |",
  "",
  "Text below",
].join("\n");
const tableCell = (page: Page, table: number, row: number, col: number) =>
  page.locator(".cm-md-table").nth(table).locator("tbody tr").nth(row).locator("td").nth(col);
async function typeIn(page: Page, cell: Locator, text: string) {
  await cell.click();
  const field = cell.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  return field;
}
const openField = (page: Page) => page.locator("textarea.cm-md-table-input");

for (const [name, to] of [["O3 another cell of the same table", [0, 1, 1]], ["O2 a cell of the table below", [1, 0, 1]]] as const) {
  test(`${name} clicked from a typed field: the text is written and the cell clicked opens`, async ({ page }) => {
    await loadProbe(page);
    await probe(page).switchTo(TWO_TABLES);
    await typeIn(page, tableCell(page, 0, 0, 0), "Vollkornbrot");
    await tableCell(page, ...to).click();
    await expect(openField(page)).toHaveCount(1);
    await expect(openField(page)).toBeFocused();
    expect(await openField(page).inputValue()).toBe(to[0] === 0 ? "b2" : "d1");
    expect(await probe(page).doc()).toContain("| Vollkornbrot | b1 |");
    await page.keyboard.type("X");
    await page.keyboard.press("Enter");
    const doc = await probe(page).doc();
    expect(doc).toContain(to[0] === 0 ? "| a2 | b2X |" : "| c1 | d1X |");
    expect(doc.split("Vollkornbrot").length - 1).toBe(1);
  });
}

test("D4 a second cell typed, then a third clicked: both texts written, the third open", async ({ page }) => {
  await loadProbe(page);
  await probe(page).switchTo(TWO_TABLES);
  await typeIn(page, tableCell(page, 0, 0, 0), "Vollkornbrot");
  await typeIn(page, tableCell(page, 0, 1, 0), "Hafermilch");
  await tableCell(page, 0, 1, 1).click();
  await expect(openField(page)).toHaveCount(1);
  await expect(openField(page)).toBeFocused();
  expect(await openField(page).inputValue()).toBe("b2");
  const doc = await probe(page).doc();
  expect(doc).toContain("| Vollkornbrot | b1 |\n| Hafermilch | b2 |");
});

test("the app going with a typed field open writes it, once, without the blur (F3)", async ({ page }) => {
  await loadProbe(page);
  await probe(page).switchTo(TWO_TABLES);
  await typeIn(page, tableCell(page, 0, 0, 1), "zwanzig");
  await probe(page).leaveCells();
  await probe(page).leaveCells();
  const doc = await probe(page).doc();
  expect(doc).toContain("| a1 | zwanzig |");
  expect(doc.split("zwanzig").length - 1).toBe(1);
  await expect(openField(page)).toHaveCount(0);
});

/**
 * A cell carried over while the tree has not reached its table, in a real
 * engine (review of the table stack, 25.12., F-B3; until then only in jsdom,
 * with a clock that jumps). The note is long, the whole text above the table
 * comes in anew from outside: the redraw finds the tree far above the table,
 * the carrying over waits for it (the editor's own parse wakes it), and then
 * what was typed is in the field again, in the same cell, with the focus.
 * Nothing is written while it waits, and nothing is held.
 */
test("F-B3 a cell carried over in a long note whose tree is read anew: it waits for the tree, then the field is back with what was typed", async ({ page }) => {
  test.setTimeout(90_000);
  await loadProbe(page);
  await page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.showLongNote(150_000));
  await expect(tableCell(page, 0, 0, 1)).toBeVisible({ timeout: 30_000 });
  await typeIn(page, tableCell(page, 0, 0, 1), "Vollkornbrot");
  const before = await probe(page).doc();
  await page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.replaceAboveTheTable());
  const log = () => page.evaluate(() => (window as unknown as TableCellProbeWindow).tableCellProbe.carryLog());
  await expect.poll(log, { timeout: 30_000 }).toContain("table cell carried over: reopened");
  expect(await log(), "it waited for the tree first").toContain("table cell carrying over waits for the tree");
  await expect(openField(page)).toHaveCount(1);
  await expect(openField(page)).toBeFocused();
  expect(await openField(page).inputValue()).toBe("Vollkornbrot");
  // Nothing written while it waited: the note is the one that came from outside.
  expect(await probe(page).doc()).toBe(before.replaceAll("Zeile ", "Line "));
  await page.keyboard.press("Enter");
  const doc = await probe(page).doc();
  expect(doc).toBe(before.replaceAll("Zeile ", "Line ").replace(ROW("A cell with enough words to place the caret somewhere in its middle"), ROW("Vollkornbrot")));
});
