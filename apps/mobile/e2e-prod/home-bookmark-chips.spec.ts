import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The bookmark chips on Home carry no remove cross any more (TestFlight 5.12., build 241: "I have clicked it a few
 * times and it was gone"; maintainer 7.12., variant A). A tap opens; a hold — or the context menu, the way of a mouse,
 * the keyboard's menu key and a screen reader's long press — opens the sheet of the bookmarks list's row, which
 * removes the bookmark as the desktop's row menu does. A bookmark whose target is gone gets that sheet with "Remove
 * bookmark" alone, so a dead bookmark can still leave Home.
 */
const chip = (page: Page, name: string) => page.getByTestId("home-bookmark-chip").filter({ hasText: name });
const sheet = (page: Page) => page.locator(".m-sheet");
const onDisk = (page: Page) =>
  page.evaluate(async () => (JSON.parse(String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/.plainva/bookmarks.json", directory: "DATA", encoding: "utf8" })).data)).items as Array<{ type: string; path: string }>).map((i) => `${i.type}:${i.path}`));
async function hold(page: Page, name: string) {
  const el = chip(page, name);
  await el.dispatchEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true });
  await page.waitForTimeout(700);
  await el.dispatchEvent("pointerup", { pointerId: 1, pointerType: "touch", isPrimary: true });
}

test("a bookmark chip on Home opens on a tap, holds into its row's sheet, and leaves only from there — a dead one too", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    const items = [{ type: "file", path: "Alpha.md" }, { type: "folder", path: "Projects" }, { type: "file", path: "Data.base" }, { type: "file", path: "Gone.md" }];
    await page.evaluate(async (source) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const [path, data] of [["Alpha.md", "# Alpha"], ["Projects/Plan.md", "# Plan"], ["Data.base", "views:\n  - type: table\n    name: Table\n"], [".plainva/bookmarks.json", source]]) await fs.writeFile({ path: "vault/" + path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, JSON.stringify({ items }));
    await page.reload();
    await expect(page.getByTestId("home-bookmark-chip")).toHaveCount(4, { timeout: 20_000 });
    // No cross anywhere in the band.
    await expect(page.locator(".m-chiprow .pv-chip-x")).toHaveCount(0);
    await expect(chip(page, "Gone")).toHaveAttribute("aria-disabled", "true");

    // A short tap opens, as before.
    await chip(page, "Alpha").click();
    await expect(page.getByRole("button", { name: /^Back$/ })).toBeVisible();
    await page.getByRole("button", { name: /^Back$/ }).click();
    await expect(chip(page, "Alpha")).toBeVisible();

    // A hold opens the row's sheet; "Remove bookmark" removes it, on Home and in the file.
    await hold(page, "Alpha");
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByTestId("sheet-open")).toBeVisible();
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect(chip(page, "Alpha")).toHaveCount(0);
    await expect.poll(() => onDisk(page)).not.toContain("file:Alpha.md");

    // The context menu — right click, the menu key, a screen reader's long press — opens the same sheet: a folder…
    await chip(page, "Projects").dispatchEvent("contextmenu");
    await expect(sheet(page).getByTestId("sheet-bookmark")).toHaveText(/Remove bookmark/);
    await page.locator(".m-sheet-backdrop").click({ position: { x: 5, y: 5 } });
    // …and a database, whose sheet now offers to leave the bookmarks as well.
    await chip(page, "Data").dispatchEvent("contextmenu");
    await expect(sheet(page).getByTestId("sheet-bookmark")).toHaveText(/Remove bookmark/);
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect.poll(() => onDisk(page)).not.toContain("file:Data.base");

    // A dead bookmark: a tap does nothing, a hold offers "Remove bookmark" alone.
    await chip(page, "Gone").dispatchEvent("click");
    await expect(chip(page, "Gone")).toBeVisible();
    await hold(page, "Gone");
    await expect(sheet(page).locator("button.m-row")).toHaveCount(1);
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect(chip(page, "Gone")).toHaveCount(0);
    await expect.poll(() => onDisk(page)).toEqual(["folder:Projects"]);
  } finally {
    sql.close();
  }
});
