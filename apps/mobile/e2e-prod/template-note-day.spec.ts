import { test, expect } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import type { MobileTestGlobals } from "./exampleVault";

/**
 * Rückmeldung 2026-12-28 no. 10 (issue #222) on the phone: a template inserted
 * into an existing daily note fills `{{date}}` with that note's day, not with
 * today; `{{time}}` stays the current time. The desktop's template picker
 * calls the same rule (`templateTimeInNote`, apps/desktop/src/dailyNoteCreate.test.ts).
 */
test("a template inserted into last month's daily note writes that note's day", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-11-14T12:00:00"));
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({
    onboarded: true, language: "en", motion: "off", dailyFolder: "Journal", dailyFormat: "YY.MM.DD", templateFolder: "Templates",
  })));
  try {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((globalThis as MobileTestGlobals).Capacitor?.Plugins?.Filesystem));
    await expect(page.locator(".m-tabbar")).toBeVisible();
    await page.evaluate(async () => {
      const files = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const dir of ["vault/Journal", "vault/Templates"]) {
        try { await files.mkdir({ path: dir, directory: "DATA", recursive: true }); }
        catch (error) {
          if ((await files.stat({ path: dir, directory: "DATA" })).type !== "directory") throw error;
        }
      }
      await files.writeFile({ path: "vault/Journal/26.10.20.md", data: "# Daily\n\nExisting content\n", directory: "DATA", encoding: "utf8" });
      await files.writeFile({ path: "vault/Templates/Stamp.md", data: "Day {{date:YYYY-MM-DD}} next {{date+1:YYYY-MM-DD}} at {{time}}\n", directory: "DATA", encoding: "utf8" });
    });
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    await page.waitForTimeout(1500);
    if (await page.getByTestId("whats-new-close").isVisible()) await page.getByTestId("whats-new-close").click();

    const tab = page.locator(".m-tabbar .m-tab", { hasText: /^Calendar$/ });
    if (await tab.count()) await tab.first().click();
    else {
      await page.getByTestId("tab-areas").click();
      await page.getByRole("button", { name: /^Calendar$/ }).first().click();
    }
    await page.getByTestId("pim-title").click();
    await page.getByTestId("pim-jump-month-9").click();
    await page.getByTestId("pim-jump-day-2026-10-20").click();
    await page.getByTestId("pim-jump-daily-note").click();
    await expect(page.locator(".cm-content")).toContainText("Existing content");

    // The end of the note, then the editor's "Insert template".
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+End");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("plainva-open-template-picker")));
    await page.locator(".m-sheet .m-row", { hasText: "Stamp" }).click();
    await expect(page.locator(".cm-content")).toContainText("Day 2026-10-20 next 2026-10-21 at 12:00");

    await expect.poll(() => page.evaluate(async () => {
      try {
        return String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Journal/26.10.20.md", directory: "DATA", encoding: "utf8" })).data);
      } catch { return null; }
    })).toContain("Day 2026-10-20 next 2026-10-21 at 12:00");
  } finally { sql.close(); }
});
