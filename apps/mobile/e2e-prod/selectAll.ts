import { expect, type Page } from "./clockedTest";

/**
 * "Select all" from the keyboard, as the device the test plays has it. The editor's Mod is Cmd on Apple's devices
 * (CodeMirror takes a page with an iPhone's user agent for a Mac, as the iPhone is), and there Ctrl+A goes to the line
 * start; Playwright's ControlOrMeta follows the machine that runs the test, not the device (finding 2026-12-30: in
 * WebKit the key selected nothing, the text typed after it landed at the cursor, and four conflict tests waited for a
 * copy no conflict would make).
 */
export const selectAllModifier = (browserName: string): "Meta" | "Control" => (browserName === "webkit" ? "Meta" : "Control");

/** Selects the whole note in the open editor, and says so when the key did not get there. */
export async function selectAllInEditor(page: Page, browserName: string): Promise<void> {
  await page.keyboard.press(`${selectAllModifier(browserName)}+A`);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const shown = (document.querySelector(".cm-content")?.textContent ?? "").replace(/\s/g, "");
          return shown.length > 0 && String(window.getSelection()).replace(/\s/g, "") === shown;
        }),
      { message: "the whole note is selected" },
    )
    .toBe(true);
}
