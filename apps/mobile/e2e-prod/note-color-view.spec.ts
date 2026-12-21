import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Giving a note a colour keeps the view where the reader is (strand
 * `e2e-wackler-entwurf-wiederherstellen`, 2026-12-20). The colour is a
 * property, written into the live document with `replaceDocument`, the
 * building block the desktop's draft restore takes: only the stretch that
 * differs is replaced, not the whole document.
 *
 * What this test does not prove: on the phone a whole-document replace kept
 * the view here too (checked against that mutant on 21.12., in the middle and
 * 100 px above the end, with and without a caret), so it is no regression
 * test for the jump the desktop showed. It holds the phone's site of the
 * building block to "the view stays"; the building block itself is proven by
 * its unit tests (`apps/desktop/src/lib/replaceDocument.test.ts`).
 */
const LINES = Array.from({ length: 160 }, (_, i) => `Line ${i + 1} of the note.`);
const NOTE = `# Long note\n\n${LINES.join("\n\n")}\n`;

async function vaultWithNote(page: Page) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (text) => {
    await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.writeFile({ path: "vault/Long.md", data: text, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
}

const note = (page: Page) => page.evaluate(async () => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Long.md", directory: "DATA" as never, encoding: "utf8" as never })).data));

test("a colour given to a note keeps the view in the middle of the note", async ({ page }) => {
  await vaultWithNote(page);
  await page.getByText("Long", { exact: true }).first().click();
  const content = page.locator(".cm-content").first();
  await expect(content).toContainText("Long note", { timeout: 20_000 });
  if (await page.getByTestId("note-edit").isVisible()) await page.getByTestId("note-edit").click();
  // The note's ⋮ menu asks for the colour this way (NoteScreen, `editorEvent`).
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("m-editor-pick-color", { detail: { path: "Long.md" } })));
  const swatch = page.locator('.m-colorgrid button[aria-label^="#"]').first();
  await expect(swatch).toBeVisible({ timeout: 10_000 });
  // The reader in the middle of the note, the sheet up.
  await page.evaluate(() => {
    const sc = document.querySelector(".cm-scroller") as HTMLElement;
    sc.scrollTop = (sc.scrollHeight - sc.clientHeight) / 2;
  });
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => (document.querySelector(".cm-scroller") as HTMLElement).scrollTop);
  expect(before).toBeGreaterThan(1000);
  await expect(content).not.toContainText("Line 1 of the note.");
  await swatch.click();
  await expect.poll(() => note(page), { timeout: 20_000 }).toMatch(/^---\n[\s\S]*color/);
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => (document.querySelector(".cm-scroller") as HTMLElement).scrollTop);
  // Where it stood, give or take the property block that came on top: never the top of the note.
  expect(after).toBeGreaterThan(before - 200);
  await expect(content).not.toContainText("Line 1 of the note.");
});
