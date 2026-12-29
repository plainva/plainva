import { test, expect, testNow } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForIndexSchema, waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The date jump on the phone (plan Kalender, Anker-Links, Dependabot
 * 2026-09-10, P3): the period under the calendar's title is a button, and it
 * opens the shared picker as a sheet. A picked day moves the calendar there.
 *
 * Runs against the production bundle like the other checks here, because the
 * sheet, the picker and the app bar are three shared pieces meeting in one
 * place — exactly the kind of seam a bundle split can break while every unit
 * test stays green.
 */
test("tapping the period opens the date jump sheet, and a picked day moves the calendar", async ({ page, context }) => {
  // A calendar account: without one "Go to date" opens the daily note instead
  // (the test below). No provider is asked for real.
  await context.route(/googleapis\.com|accounts\.google\.com/, (route) => route.abort());
  const sql = await installSqlBridge(context);
  await page.addInitScript(() => {
    globalThis.localStorage.setItem(
      "CapacitorStorage.mobile-settings",
      JSON.stringify({ onboarded: true, language: "en", motion: "off" }),
    );
    globalThis.localStorage.setItem("CapacitorStorage.secret_pim_local_pim-fixture-1", JSON.stringify({ kind: "google", clientId: "fixture-client", refreshToken: "fixture" }));
  });
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await waitForIndexSchema(sql, "plainva-index");
    sql.seedPim("plainva-index");
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20000 });

    // The release-highlights sheet arrives a moment after the first paint and
    // would swallow the taps (see swipe-gesture.spec.ts).
    await page.waitForTimeout(1500);
    const whatsNew = page.locator('[data-testid="whats-new-sheet"]');
    if (await whatsNew.count()) {
      await whatsNew.locator('[data-testid="whats-new-close"]').click({ timeout: 5000 });
    }
    await expect(page.locator(".m-sheet-backdrop")).toHaveCount(0);

    // The calendar area: from the bar when it holds the tab, otherwise through
    // the areas sheet that lists the whole pool.
    const tab = page.locator(".m-tabbar .m-tab", { hasText: /^Calendar$/ });
    if (await tab.count()) {
      await tab.first().click();
    } else {
      await page.locator('[data-testid="tab-areas"]').click();
      await page.getByRole("button", { name: /^Calendar$/ }).first().click();
    }

    const title = page.locator('[data-testid="pim-title"]');
    await expect(title).toBeVisible({ timeout: 20000 });
    const before = (await title.textContent())!.trim();

    await title.click();
    const sheet = page.locator('[data-testid="pim-jump-sheet"]');
    await expect(sheet).toBeVisible();

    const year = testNow().getFullYear() + 1;
    await sheet.locator('[data-testid="pim-jump-next-year"]').click();
    await sheet.locator('[data-testid="pim-jump-month-2"]').click();
    await sheet.locator(`[data-testid="pim-jump-day-${year}-03-03"]`).click();
    await sheet.getByTestId("pim-jump-go").click();

    await expect(sheet).toHaveCount(0);
    await expect(title).not.toHaveText(before);
    // Every view names the day or the month it shows; a jump to March of next
    // year is visible in the period whichever view was remembered.
    await expect(title).toContainText(/March|Mar/);
  } finally { sql.close(); }
});

test("without a calendar account the date sheet's Go opens the day's daily note, not the empty calendar (issue #222)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await page.clock.setFixedTime(new Date("2026-09-14T12:00:00"));
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({
    onboarded: true, language: "en", motion: "off", dailyFolder: "Journal", dailyFormat: "YY.MM.DD",
  })));
  try {
    await page.goto("/");
    await expect(page.locator(".m-tabbar")).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(1500);
    if (await page.getByTestId("whats-new-close").isVisible()) await page.getByTestId("whats-new-close").click();
    const tab = page.locator(".m-tabbar .m-tab", { hasText: /^Calendar$/ });
    if (await tab.count()) await tab.first().click();
    else {
      await page.getByTestId("tab-areas").click();
      await page.getByRole("button", { name: /^Calendar$/ }).first().click();
    }
    await expect(page.getByText("No calendar account connected yet.", { exact: false })).toBeVisible();
    await page.getByTestId("pim-title").click();
    await page.getByTestId("pim-jump-day-2026-09-17").click();
    await page.getByTestId("pim-jump-go").click();
    await expect(page.getByTestId("pim-jump-sheet")).toHaveCount(0);
    await expect(page.locator(".cm-content")).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      try {
        return (await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Journal/26.09.17.md", directory: "DATA", encoding: "utf8" })).data;
      } catch { return null; }
    })).not.toBeNull();
  } finally { sql.close(); }
});

test("daily-note marks use the configured path, and the action opens or creates it", async ({ page, context }, testInfo) => {
  const sql = await installSqlBridge(context);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.clock.setFixedTime(new Date("2026-09-14T12:00:00"));
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({
    onboarded: true, language: "en", motion: "off", dailyFolder: "Journal", dailyFormat: "YY.MM.DD",
  })));
  try {
    await page.goto("/");
    await page.waitForFunction(() => Boolean((globalThis as MobileTestGlobals).Capacitor?.Plugins?.Filesystem));
    await expect(page.locator(".m-tabbar")).toBeVisible();
    await page.evaluate(async () => {
      const files = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      try { await files.mkdir({ path: "vault/Journal", directory: "DATA", recursive: true }); }
      catch (error) {
        if ((await files.stat({ path: "vault/Journal", directory: "DATA" })).type !== "directory") throw error;
      }
      await files.writeFile({
        path: "vault/Journal/26.10.20.md", data: "# Daily note preserved\nExisting content", directory: "DATA", encoding: "utf8",
      });
    });
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    await page.waitForTimeout(1500);
    if (await page.getByTestId("whats-new-close").isVisible()) await page.getByTestId("whats-new-close").click();
    const openCalendar = async () => {
      const tab = page.locator(".m-tabbar .m-tab", { hasText: /^Calendar$/ });
      if (await tab.count()) await tab.first().click();
      else {
        await page.getByTestId("tab-areas").click();
        await page.getByRole("button", { name: /^Calendar$/ }).first().click();
      }
      await page.getByTestId("pim-title").click();
      await page.getByTestId("pim-jump-month-9").click();
    };
    await openCalendar();
    await expect(page.getByTestId("pim-jump-day-2026-10-20")).toHaveClass(/has-mark/);
    await page.getByTestId("pim-jump-day-2026-10-20").click();
    await expect(page.getByTestId("pim-jump-daily-note")).toHaveText("Open daily note");
    expect(await page.getByTestId("pim-jump").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("daily-note-picker-320.png") });
    await page.getByTestId("pim-jump-daily-note").click();
    await expect(page.locator(".cm-content")).toContainText("Existing content");
    await page.getByRole("button", { name: /^Back$/ }).first().click();
    await openCalendar();
    await page.getByTestId("pim-jump-day-2026-10-21").click();
    await expect(page.getByTestId("pim-jump-daily-note")).toHaveText("Create daily note");
    await page.getByTestId("pim-jump-daily-note").click();
    await expect.poll(() => page.evaluate(async () => {
      try {
        return (await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Journal/26.10.21.md", directory: "DATA", encoding: "utf8" })).data;
      } catch { return null; }
    })).toBeTruthy();
  } finally { sql.close(); }
});

test("Today: the date under the title jumps past the strip, and Today brings the strip back (issue 153)", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-05T10:00:00"));
  await page.addInitScript(() => {
    globalThis.localStorage.setItem(
      "CapacitorStorage.mobile-settings",
      JSON.stringify({ onboarded: true, language: "en", motion: "off" }),
    );
  });
  await page.goto("/");
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  if (await page.getByTestId("whats-new-close").isVisible()) await page.getByTestId("whats-new-close").click();
  const tab = page.locator(".m-tabbar .m-tab", { hasText: /^Today$/ });
  if (await tab.count()) await tab.first().click();
  else {
    await page.getByTestId("tab-areas").click();
    await page.getByRole("button", { name: /^Today$/ }).first().click();
  }

  const date = page.getByTestId("today-jump");
  await expect(date).toContainText("November 5");
  await date.click();
  const sheet = page.getByTestId("today-jump-sheet");
  await expect(sheet).toBeVisible();
  // December is outside the two weeks the strip shows around today.
  await sheet.getByTestId("today-jump-grid-month-11").click();
  await sheet.getByTestId("today-jump-grid-day-2026-12-19").click();
  await sheet.getByTestId("today-jump-grid-go").click();
  await expect(sheet).toHaveCount(0);
  await expect(date).toContainText("December 19");
  const selected = page.locator(".m-datestrip .m-datestrip-day.is-selected");
  await expect(selected).toHaveCount(1);
  await expect(selected.locator(".m-datestrip-num")).toHaveText("19");
  await expect(selected).toBeInViewport();
  // The screen — its stream and its daily-note card — now shows that day (the card's own date line went with T1;
  // the date stands in the app bar, checked above).
  await expect(page.getByTestId("today-screen")).toHaveAttribute("data-day", "2026-12-19");
  await expect(page.getByTestId("today-daily-sec")).toBeVisible();

  await date.click();
  await page.getByTestId("today-jump-grid-today").click();
  await expect(date).toContainText("November 5");
  await expect(page.locator(".m-datestrip .m-datestrip-day.is-selected.is-today")).toBeInViewport();
});
