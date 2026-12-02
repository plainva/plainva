import { test, expect } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * A table in read mode (GitHub issue 118, plan Rückmeldungen 05.11., P5). On
 * Android a long press in a cell opened "Edit table" instead of selecting
 * text, and after Back the table stood there as raw Markdown. In read mode the
 * press now stays the system's: no sheet, and a selection in the table leaves
 * it rendered. While editing, the same press still opens the sheet.
 */
const NOTE = "# Preise\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n";

test("a long press in a table cell in read mode selects text and the table stays a table", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Preise.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Preise / }).first().click();

  const table = page.locator(".cm-md-table");
  const cell = table.locator("tbody td").first();
  await expect(cell).toHaveText("Brot", { timeout: 20_000 });
  await expect(page.getByTestId("note-edit")).toBeVisible();

  // The long press: the WebView fires `contextmenu` on the cell.
  const prevented = await cell.evaluate((el) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented, "the press stays with the system").toBe(false);
  // And the system selects the word: a selection inside the table.
  await cell.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForTimeout(500);
  await expect(page.getByText("Edit table", { exact: true })).toHaveCount(0);
  await expect(table).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("| Brot |");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("table-read-mode-mobile.png") });

  // Positive control: while editing, the same press opens the table sheet.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.getByTestId("note-edit").click();
  await expect(table.locator("tbody td").first()).toHaveText("Brot");
  await table.locator("tbody td").first().dispatchEvent("contextmenu", { button: 2 });
  await expect(page.getByText("Edit table", { exact: true })).toBeVisible();
});

/**
 * Copying what was selected in drawn content (GitHub issue 118, 26.11.,
 * Android 0.9.0). The selection in a table cell worked, but no menu with Copy
 * came: the reader cancels the system's own callout (it brings its own bar),
 * and its bar only knew CodeMirror's selection, which a selection inside a
 * drawn widget never becomes. The same holds for every widget the reader
 * draws: a table cell, an embedded note.
 */
const DRAWN = "# Drawn\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\n![[Embedded]]\n\nEnde\n";
const EMBEDDED = "Eingebettetes Wort steht hier.\n";

async function selectWord(page: import("@playwright/test").Page, scope: import("@playwright/test").Locator, word: string) {
  const point = await scope.evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, from = node.textContent?.indexOf(w) ?? -1;
      if (from < 0) continue;
      const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + w.length);
      const box = range.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    throw new Error(`no text "${w}" in the drawn content`);
  }, word);
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(word);
}

test("a selection in drawn content in read mode can be copied (table cell, embedded note)", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  // What the reader hands the clipboard, recorded the same way in every
  // engine (WebKit grants no clipboard permission to a test).
  await page.addInitScript(() => {
    const copied: string[] = [];
    (globalThis as { copiedTexts?: string[] }).copiedTexts = copied;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
  });
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async ([drawn, embedded]) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Drawn.md", data: drawn, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
    await fs.writeFile({ path: "vault/Embedded.md", data: embedded, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, [DRAWN, EMBEDDED]);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Drawn / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("note-edit")).toBeVisible();

  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib", { timeout: 20_000 });
  await selectWord(page, cell, "Brotlaib");
  // It stays selected: CodeMirror's next update does not write over it.
  await page.waitForTimeout(300);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");
  // The reader keeps cancelling the system callout (its own bar stands in),
  // so its bar must be there — with Copy.
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Brotlaib");
  // The table stays drawn, the note stays in read mode.
  await expect(page.locator(".cm-md-table")).toHaveCount(1);
  await expect(page.locator(".m-editor .cm-content")).not.toContainText("| Brotlaib |");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("table-read-copy-mobile.png") });

  // A selection that is gone takes its bar with it.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(page.getByTestId("read-selection-bar")).toHaveCount(0);

  // The same for an embedded note: drawn by a widget, not CodeMirror's text.
  // A tap on it opens the note, so here the press is the long one: down, no
  // click, and the platform selects the word under it.
  const embed = page.locator(".m-editor .cm-content").getByText("Eingebettetes Wort", { exact: false }).first();
  await expect(embed).toBeVisible({ timeout: 20_000 });
  await embed.evaluate((el) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode()!;
    const from = node.textContent!.indexOf("Eingebettetes");
    const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + "Eingebettetes".length);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
  });
  await page.waitForTimeout(300);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Eingebettetes");
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Eingebettetes");
});
