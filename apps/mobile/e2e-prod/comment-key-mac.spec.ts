import { test, expect } from "./clockedTest";
import { seedExampleNote } from "./exampleVault";

/**
 * Shift+Ctrl+A inserts nothing into a note, and the block comment stays on Shift+Alt+A (maintainer decision
 * 2026-12-31: "am Mac freigeben; der Block-Kommentar bleibt auf Umschalt+Alt+A"; the list:
 * `packages/ui/src/components/editorKeymap.ts`). CodeMirror reads the iPhone this suite plays in WebKit as a Mac, so
 * there the key is pressed as macOS means it, "select to the start of the paragraph"; it used to put an empty
 * `<!--  -->` into the note. In Chromium (a Pixel) the key never meant anything to the editor; both projects hold that
 * Shift+Alt+A still comments.
 */
test("Shift+Ctrl+A leaves the note as it is, Shift+Alt+A still comments", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() =>
    localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })),
  );
  await page.goto("/");
  await seedExampleNote(page);
  const row = page.locator(".m-swipe-front").filter({ hasText: "Example" }).first();
  await expect(row.or(page.getByTestId("note-menu"))).toBeVisible();
  if (await row.isVisible()) await row.click();
  await page.getByTestId("note-edit").click();
  const editor = page.locator('.cm-content[contenteditable="true"]').first();
  await expect(editor).toContainText("A sentence to review.");
  await editor.getByText("A sentence to review.").click();
  await page.keyboard.press("End");
  const before = await editor.innerText();

  await page.keyboard.press("Shift+Control+KeyA");
  if (browserName === "webkit") {
    // As macOS means it: the selection runs from the cursor back to the start of the line.
    await expect.poll(() => page.evaluate(() => String(document.getSelection()))).toBe("A sentence to review.");
  }
  expect(await editor.innerText()).toBe(before);

  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Alt+KeyA");
  await expect(editor).toContainText("<!--");
});
