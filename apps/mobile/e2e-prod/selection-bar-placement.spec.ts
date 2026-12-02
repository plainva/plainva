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

/**
 * Below the selection, but never over a bar docked at the bottom (review of
 * 03.12., G1): with the keyboard open the room is short, and a selection in
 * the last lines above the docked editing toolbar put the formatting bar over
 * ten of its buttons. The floating bar takes the room above the docked one.
 */
test("the formatting bar never covers the docked editing toolbar, in any of the lines above it", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  // A keyboard-sized room: what is left above an open keyboard.
  await page.setViewportSize({ width: 412, height: 480 });
  const note = "# Band\n\n" + Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein paar Worte.`).join("\n\n") + "\n";
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (data) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Band.md", data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, note);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Band / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zeile0", { timeout: 20_000 });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  const docked = page.locator(".m-edit-toolbar");
  await expect(docked).toBeVisible();
  const dockedTop = (await docked.boundingBox())!.y;
  const formatBar = page.locator(".pv-seltoolbar[role=toolbar]");
  // The same word, scrolled to each height of the band above the docked
  // toolbar (where a bar below the selection would reach it), then selected
  // in place: a tap would first move the caret, and the editor scrolls a
  // caret that close to the docked toolbar out of its way.
  for (let target = Math.round(dockedTop) - 110; target <= Math.round(dockedTop) - 10; target += 15) {
    const placed = await page.locator(".m-editor .cm-content").evaluate((el, target) => {
      const scroller = el.closest(".cm-scroller") as HTMLElement;
      const word = () => {
        const line = [...el.querySelectorAll(".cm-line")].find((l) => l.textContent?.startsWith("Zeile10 "))!;
        const node = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!;
        const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, "Zeile10".length);
        return range;
      };
      scroller.scrollTop += word().getBoundingClientRect().bottom - target;
      (el as HTMLElement).focus({ preventScroll: true });
      const range = word();
      window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
      return Math.round(range.getBoundingClientRect().bottom);
    }, target);
    if (placed > target + 1) break; // the note cannot scroll further
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Zeile10");
    await expect(formatBar).toBeVisible();
    await expect.poll(async () => {
      const b = (await formatBar.boundingBox())!, d = (await docked.boundingBox())!;
      const overlap = b.y < d.y + d.height && b.y + b.height > d.y && b.x < d.x + d.width && b.x + b.width > d.x;
      const inside = b.y >= 0 && b.y + b.height <= 480 && b.x >= 0 && b.x + b.width <= 412;
      return { overlap, inside };
    }, { message: `word ending at ${placed}` }).toEqual({ overlap: false, inside: true });
  }
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("selection-bar-docked-mobile.png") });
});
