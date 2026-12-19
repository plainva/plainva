import { test, expect, type Page } from "./clockedTest";
import { readVaultFile, waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * A table that stands in a quote, a callout or a list item (strand
 * tabelle-im-container), on the phone as on the desktop
 * (apps/desktop/e2e/tableInContainer.spec.ts). What Markdown counts to the
 * container — the `>` of a quote, the indentation of a list item, the marker
 * on the table's first line — is never a cell: the table is drawn without
 * it, and a cell written or a row added through the table sheet keeps it
 * before every line, byte for byte.
 */
const NOTE = [
  "# Container",
  "",
  "> | Ware | Preis |",
  "> | --- | --- |",
  "> | Brot | 3 |",
  "",
  "> [!note] Liste",
  "> | Tag | Std |",
  "> | --- | --- |",
  "> | Mo | 8 |",
  "",
  "- Einkauf",
  "",
  "  | Laden | Weg |",
  "  | --- | --- |",
  "  | Markt | 5 |",
  "",
  "1. | Kopf | Wert |",
  "   | --- | --- |",
  "   | eins | 1 |",
  "",
  "The end.",
  "",
].join("\n");

async function openNote(page: Page) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Container.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Container / }).first().click();
  await expect(page.locator(".cm-md-table")).toHaveCount(4, { timeout: 20_000 });
}

test("a table in a quote, a callout and a list item is drawn without what belongs to its container", async ({ page }) => {
  await openNote(page);
  const heads = await page.locator(".cm-md-table").evaluateAll((els) => els.map((el) => [...el.querySelectorAll("thead th")].map((th) => th.textContent?.trim())));
  expect(heads).toEqual([["Ware", "Preis"], ["Tag", "Std"], ["Laden", "Weg"], ["Kopf", "Wert"]]);
});

test("a cell written in a quote keeps the > before every line", async ({ page }) => {
  await openNote(page);
  await page.getByTestId("note-edit").click();
  const cell = page.locator(".cm-md-table").first().locator("tbody td").nth(1);
  await expect(cell).toHaveText("3");
  await cell.click();
  const field = cell.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  await field.fill("4");
  await page.keyboard.press("Enter");
  await expect(field).toHaveCount(0);
  await expect.poll(() => readVaultFile(page, "Container.md"), { timeout: 10_000 }).toContain("> | Ware | Preis |\n> | --- | --- |\n> | Brot | 4 |\n\n> [!note]");
});

for (const [name, index, cellText, expected] of [
  ["a list item", 2, "Markt", "- Einkauf\n\n  | Laden | Weg |\n  | --- | --- |\n  | Markt | 5 |\n  |  |  |\n\n1."],
  ["a numbered item, the table on its marker line", 3, "eins", "1. | Kopf | Wert |\n   | --- | --- |\n   | eins | 1 |\n   |  |  |\n\nThe end."],
  ["a callout", 1, "Mo", "> [!note] Liste\n> | Tag | Std |\n> | --- | --- |\n> | Mo | 8 |\n> |  |  |\n\n- Einkauf"],
] as const) {
  test(`a row added through the table sheet in ${name} stays in it`, async ({ page }) => {
    await openNote(page);
    await page.getByTestId("note-edit").click();
    const cell = page.locator(".cm-md-table").nth(index).locator("tbody td", { hasText: cellText });
    await expect(cell).toBeVisible();
    await cell.dispatchEvent("contextmenu", { button: 2 });
    await page.getByRole("button", { name: "Insert row below", exact: true }).click();
    await expect.poll(() => readVaultFile(page, "Container.md"), { timeout: 10_000 }).toContain(expected);
  });
}

// A field carried with its table when the note changes from outside
// (`carryOver`, zelle-neuzeichnen), as on the desktop: the cell is found again
// in the table read with its container, so the `>` stays before every line.
const editorText = (page: Page) => page.evaluate(() => (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());

async function typeIntoQuoteCell(page: Page) {
  await openNote(page);
  await page.getByTestId("note-edit").click();
  const cell = page.locator(".cm-md-table").first().locator("tbody td").first();
  await expect(cell).toHaveText("Brot");
  await cell.click();
  const field = page.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  await page.keyboard.type("Vollkornbrot");
  return field;
}

async function writeFromOutside(page: Page, text: string) {
  await page.evaluate(async (next) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Container.md", data: next, directory: "DATA" as never, encoding: "utf8" as never });
    window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path: "Container.md" } }));
  }, text);
}

test("a cell in a quote, its note changed from outside: the field opens again, and Enter writes it with the > kept", async ({ page }) => {
  const field = await typeIntoQuoteCell(page);
  const outside = "Sync line from another device\n" + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field).toBeFocused();
  expect(await field.inputValue()).toBe("Vollkornbrot");
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toBe(outside.replace("> | Brot | 3 |", "> | Vollkornbrot | 3 |"));
});

test("a cell in a quote that cannot have the focus back: what was typed is written into it, the > kept", async ({ page }) => {
  const field = await typeIntoQuoteCell(page);
  await page.evaluate(() => { HTMLTextAreaElement.prototype.focus = function () {}; });
  const outside = "Sync line from another device\n" + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside.replace("> | Brot | 3 |", "> | Vollkornbrot | 3 |"));
  await expect(field).toHaveCount(0);
});

// A table in a list item with a line right below it (strand
// tabellenende-wie-markdown, F7), as on the desktop: a text line is one more
// row of the table, as to Markdown; a line Markdown reads as an HTML block
// (`<br>`) ends the table before it. A row added or a column deleted writes
// the table as Markdown reads it, the item's indentation kept.
const FOLLOW = (below: string) => ["# Folge", "", "- Einkauf", "", "  | Laden | Weg |", "  | --- | --- |", "  | Markt | 5 |", below, "", "The end.", ""].join("\n");

for (const [below, rows, added, deleted] of [
  ["  Notiz dazu", [["Markt", "5"], ["Notiz dazu", ""]], "  | Markt | 5 |\n  |  |  |\n  Notiz dazu\n", "  | Laden |\n  | --- |\n  | Markt |\n  |  |\n  | Notiz dazu |\n\nThe end."],
  ["  <br>", [["Markt", "5"]], "  | Markt | 5 |\n  |  |  |\n  <br>\n", "  | Laden |\n  | --- |\n  | Markt |\n  |  |\n  <br>\n"],
] as const) {
  test(`a table in a list item with ${JSON.stringify(below.trim())} right below: drawn as Markdown reads it, written so`, async ({ page }) => {
    await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
    await page.addInitScript(() => {
      globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
    });
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async (note) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      await fs.writeFile({ path: "vault/Folge.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
    }, FOLLOW(below));
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Folge / }).first().click();
    const table = page.locator(".cm-md-table");
    await expect(table).toHaveCount(1, { timeout: 20_000 });
    const body = await table.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent?.trim())));
    expect(body).toEqual(rows);
    await page.getByTestId("note-edit").click();
    const markt = table.locator("tbody td", { hasText: "Markt" });
    await expect(markt).toBeVisible();
    await markt.dispatchEvent("contextmenu", { button: 2 });
    await page.getByRole("button", { name: "Insert row below", exact: true }).click();
    await expect.poll(() => readVaultFile(page, "Folge.md"), { timeout: 10_000 }).toContain(added);
    await table.locator("tbody td", { hasText: /^5$/ }).dispatchEvent("contextmenu", { button: 2 });
    await page.getByRole("button", { name: "Delete column", exact: true }).click();
    await expect.poll(() => readVaultFile(page, "Folge.md"), { timeout: 10_000 }).toContain(deleted);
  });
}
