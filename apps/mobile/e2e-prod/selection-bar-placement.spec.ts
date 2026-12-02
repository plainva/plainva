import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Where Plainva's bar stands over a selection on the phone (GitHub issue 118,
 * Android 0.9.0, report of 26.11.): while editing, Android's own selection
 * menu lay over Plainva's formatting bar and hid it. The platform's menu (the
 * Android text toolbar, the iOS callout) stands above a selection, so
 * Plainva's bars — the formatting bar while editing, the reader's bar while
 * reading — stand below it, past the selection handles.
 */
const NOTE = "# Lage\n\nErste Zeile mit einem Zielwort darin.\n\nZweite Zeile bleibt stehen.\n\nDritte Zeile.\n";
const CLEARANCE = 28;

async function wordBox(page: Page, word: string) {
  return page.locator(".m-editor .cm-content").evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, from = node.textContent?.indexOf(w) ?? -1;
      if (from < 0) continue;
      const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + w.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, bottom: box.bottom };
    }
    throw new Error(`no text "${w}"`);
  }, word);
}

test("the selection bars stand below the selection, where the system's menu does not cover them", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Lage.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Lage / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zielwort", { timeout: 20_000 });

  // Reading.
  let word = await wordBox(page, "Zielwort");
  await page.mouse.dblclick(word.x, word.y);
  const readBar = page.getByTestId("read-selection-bar");
  await expect(readBar).toBeVisible();
  await expect.poll(async () => (await readBar.boundingBox())!.y).toBeGreaterThanOrEqual(word.bottom + CLEARANCE);

  // Editing.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  word = await wordBox(page, "Zielwort");
  await page.mouse.dblclick(word.x, word.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Zielwort");
  const formatBar = page.locator(".pv-seltoolbar[role=toolbar]").filter({ hasNot: page.getByTestId("read-selection-copy") });
  await expect(formatBar).toBeVisible();
  await expect.poll(async () => (await formatBar.boundingBox())!.y).toBeGreaterThanOrEqual(word.bottom + CLEARANCE);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("selection-bar-edit-mobile.png") });
});
