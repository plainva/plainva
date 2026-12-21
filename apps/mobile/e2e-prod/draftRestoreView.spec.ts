import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals, folderEntries } from "./exampleVault";

/**
 * "Restore draft" keeps the view where the reader is, on the phone too
 * (review of 2026-12-21, F6; the desktop: `apps/desktop/e2e/draftRestoreView.spec.ts`).
 * The phone remounts the editor with the restored text, and the note opened
 * at its top (6345 px to 0, also when the view had settled first): the old
 * editor's cleanup read `scrollTop` from a view that had left the document,
 * got 0, and 0 forgot the remembered position. Now it keeps the position last
 * seen (`scrollTopToKeep`), and the new editor opens there. Both cases: the
 * reader taps once the view has settled, and at once.
 */
const LINES = Array.from({ length: 220 }, (_, i) => `Line ${i + 1} of a long note, with some words to fill it.`);
const NOTE = `# Note\n\n${LINES.join("\n")}\n`;
const LEFT = `# Note\n\n${LINES.join("\n")}\nLeft unsaved.\n`;

async function vaultWithNote(page: Page) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (text) => {
    await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.writeFile({ path: "vault/Note.md", data: text, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
}

const note = (page: Page) => page.evaluate(async () => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Note.md", directory: "DATA" as never, encoding: "utf8" as never })).data));

async function openNote(page: Page) {
  await page.getByText("Note", { exact: true }).first().click();
  await expect(page.locator(".cm-content").first()).toContainText("Note", { timeout: 20_000 });
}

const view = (page: Page) => page.evaluate(() => {
  const sc = document.querySelector(".cm-scroller") as HTMLElement;
  return { scrollTop: sc.scrollTop, bottomGap: sc.scrollHeight - sc.clientHeight - sc.scrollTop };
});

/** The scroll position once it holds still over three frames (no fixed wait). */
const settled = async (page: Page) => {
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const now = await page.evaluate(
        () =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve((document.querySelector(".cm-scroller") as HTMLElement).scrollTop)))),
          ),
      );
      const still = now === last;
      last = now;
      return still;
    }, { timeout: 10_000, intervals: [50] })
    .toBe(true);
  return view(page);
};

for (const [name, settle] of [["once the view has settled", 1500], ["at once", 0]] as const) {
  test(`restoring a draft keeps the view above the end of a long note, tapped ${name}`, async ({ page }) => {
    await vaultWithNote(page);
    await openNote(page);
    await page.getByTestId("note-edit").click();
    const editor = page.locator('.cm-content[contenteditable="true"]').first();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("First.");
    // Typing once makes the journal folder of this vault; its save clears the entry again.
    await expect.poll(() => note(page), { timeout: 20_000 }).toContain("First.");
    const vaultDir = (await folderEntries(page, "drafts"))[0]?.name;
    expect(vaultDir).toBeTruthy();
    await page.getByRole("button", { name: "Back" }).first().click();
    await expect(page.locator(".cm-content")).toHaveCount(0, { timeout: 20_000 });
    await page.evaluate(async ({ dir, text }) => {
      await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.writeFile({
        path: `drafts/${dir}/${btoa("Note.md")}.json`, data: JSON.stringify({ path: "Note.md", text, ts: 1, revision: 4 }),
        directory: "DATA" as never, encoding: "utf8" as never, recursive: true,
      });
    }, { dir: vaultDir!, text: LEFT });
    await openNote(page);
    const restore = page.getByRole("button", { name: "Restore draft" });
    await expect(restore).toBeVisible({ timeout: 20_000 });
    await settled(page);
    await page.evaluate(() => {
      const sc = document.querySelector(".cm-scroller") as HTMLElement;
      sc.scrollTop = sc.scrollHeight - sc.clientHeight - 100;
    });
    // Past the debounce that remembers the position (400 ms), or before it.
    if (settle) await page.waitForTimeout(settle);
    const before = await view(page);
    expect(before.scrollTop).toBeGreaterThan(1000);
    expect(before.bottomGap).toBeGreaterThan(50);
    await restore.click();
    await expect(page.locator(".cm-content").first()).toContainText("Left unsaved.", { timeout: 20_000 });
    const after = await settled(page);
    // Where it stood, give or take the line that came: never the top of the note.
    expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThan(80);
  });
}
