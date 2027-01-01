import { test, expect } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

test("phone search pages, jumps to the selected occurrence, and restores return context", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  const text = '# Record\n\n## First\nneedle first\n\n## Second\nneedle second\n\n' + Array.from({ length: 53 }, (_, i) => `needle extra ${i}`).join('\n\n');
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async data => {
      await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.writeFile({ path: "vault/Record.md", data, directory: "DATA", encoding: "utf8", recursive: true });
    }, text);
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    const close = page.getByTestId("whats-new-close");
    await expect(close).toBeVisible({ timeout: 15000 });
    await close.click();
    await page.getByRole('button', { name: /^Search$/ }).first().click();
    const field = page.getByTestId('appbar-searchpage').locator('input');
    await field.fill('needle');
    const rows = page.locator('[data-search-occurrence]');
    await expect(rows).toHaveCount(40);
    await expect(rows.nth(1)).toContainText('Second');
    await page.getByRole('button', { name: 'Load more occurrences' }).click();
    await expect(rows).toHaveCount(55);
    await rows.nth(45).click();
    // Reading mode highlights the occurrence without opening the keyboard.
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('needle');
    await expect(page.locator('.cm-line').filter({ hasText: /^needle extra 43$/ })).toBeInViewport();
    await page.getByRole('button', { name: /^Back$/ }).first().click();
    await expect(field).toHaveValue('needle');
    await expect(rows).toHaveCount(55);
    await expect(rows.nth(45)).toBeInViewport();
    await field.fill('missingterm');
    await expect(rows).toHaveCount(0);
    await expect(page.getByText('No matching occurrences.', { exact: true })).toBeVisible();
  } finally { sql.close(); }
});

/**
 * The field takes its row (finding 2026-09-24, E19).
 *
 * The app bar gave its flexible share only to a heading; the search field in
 * the title slot stayed as wide as its content and ended at about 60 % of the
 * bar once the sort button stood beside it. Measured in the production bundle,
 * because a stylesheet test cannot see what a flex row actually hands out.
 */
test("the phone's search field reaches the sort button", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "de", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await expect(page.locator("#root > *").first()).toBeVisible();
    const close = page.getByTestId("whats-new-close");
    await expect(close).toBeVisible({ timeout: 15000 });
    await close.click();
    await page.getByTestId("appbar-search").first().click();
    const field = page.getByTestId("appbar-searchpage").locator(".pv-searchfield");
    const input = field.locator("input");
    // The main job first, in the placeholder too.
    await expect(input).toHaveAttribute("placeholder", "Suchen oder > für Befehle");
    const sort = page.getByTestId("search-sort");
    // Measured once the row has settled: the first frame after the page opens
    // can still hold the field at its entry width, overlapping the button by
    // the row's gap (seen once in a few hundred runs as a gap of -12). The
    // claim is about where the row comes to rest.
    await expect(async () => {
      const [f, s, viewport] = [await field.boundingBox(), await sort.boundingBox(), page.viewportSize()];
      expect(f && s && viewport).toBeTruthy();
      // Up to the sort button, less the row's gap — not a few percent short of it.
      const gap = s!.x - (f!.x + f!.width);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(12);
      // And from the back button on: beside the field stays only what the back button, the sort button and their
      // gaps take — 118 px in both engines at every width (measured 2026-12-30 at 360, 390 and 412). A share of the
      // width held only from 394 px on. The field that stays as wide as its content (the fault of 2026-09-24, its
      // holder put back) leaves 150 to 207 px at 390 and 412; at 360 that field happens to fill the row anyway.
      expect(viewport!.width - f!.width).toBeLessThanOrEqual(130);
    }).toPass({ timeout: 5000 });
  } finally { sql.close(); }
});

/**
 * The ORDER of the hits and of the backlinks (finding 2026-09-19).
 *
 * Search hits came by relevance and nothing else; backlinks came in whatever
 * order the link table held them, because the statement had no ORDER BY. This
 * runs against the real SQLite index: three notes that all match and all link
 * to one hub, sorted through the one sort sheet (E21: it holds until Done, and
 * the backlinks use it instead of chips), and the choice survives a reload.
 */
test("search hits and backlinks follow the chosen order, and the choice is remembered", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  const notes: Array<[string, string]> = [
    ["vault/Hub.md", "# Hub\n\nThe target of three notes."],
    ["vault/Zebra.md", "# Zebra\n\nquokka here, see [[Hub]]."],
    ["vault/Alpha.md", "# Alpha\n\nquokka here, see [[Hub]] and again [[Hub]]."],
    ["vault/Mango.md", "# Mango\n\nquokka here, see [[Hub]]."],
  ];
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async (files) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const [path, data] of files) await fs.writeFile({ path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, notes);
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    const close = page.getByTestId("whats-new-close");
    await expect(close).toBeVisible({ timeout: 15000 });
    await close.click();

    const openSearch = async () => {
      // After a reload the session may come back ON the search screen.
      const field = page.getByTestId("appbar-searchpage").locator("input");
      await page.waitForTimeout(1500);
      if (!(await field.isVisible())) await page.getByRole("button", { name: /^Search$/ }).first().click();
      await field.fill("quokka");
      return field;
    };
    const titles = async () => {
      const rows = page.locator("[data-search-occurrence]");
      await expect(rows).toHaveCount(3);
      const texts = await rows.allTextContents();
      return texts.map((text) => ["Alpha", "Mango", "Zebra"].find((name) => text.includes(name)));
    };

    await openSearch();
    await page.getByTestId("search-sort").click();
    const sortSheet = page.getByTestId("search-sort-sheet");
    await page.getByTestId("search-sort-sheet-title").click();
    // The sheet holds until Done (E21): the direction is decided while
    // looking at it. It used to close on every tap, so turning the direction
    // around meant opening the sheet a second time.
    await expect(sortSheet).toBeVisible();
    await expect(page.getByTestId("search-sort-sheet-title")).toContainText("Ascending");
    await expect(page.getByTestId("search-sort-sheet-hint")).toBeVisible();
    await expect.poll(titles).toEqual(["Alpha", "Mango", "Zebra"]);
    // The active key again flips the direction — the file tree's rule.
    await page.getByTestId("search-sort-sheet-title").click();
    await expect(page.getByTestId("search-sort-sheet-title")).toContainText("Descending");
    await expect(sortSheet).toBeVisible();
    await page.getByTestId("search-sort-sheet-done").click();
    await expect(sortSheet).toHaveCount(0);
    expect(await titles()).toEqual(["Zebra", "Mango", "Alpha"]);

    // Remembered on this device.
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    await openSearch();
    expect(await titles()).toEqual(["Zebra", "Mango", "Alpha"]);
    expect(await page.evaluate(() => localStorage.getItem("plainva-search-sort"))).toBe(JSON.stringify({ key: "title", dir: "desc" }));

    // Backlinks of the hub: by title, with the note's TITLE rather than its file name.
    await page.getByTestId("appbar-searchpage").locator("input").fill("target of three");
    // Wait for THIS query's list - the debounce still shows the old hits for a
    // moment, and those mention the hub too ("see [[Hub]]").
    await expect(page.locator("[data-search-occurrence]").first()).toContainText("three notes");
    await page.locator("[data-search-occurrence]").first().click();
    await page.getByTestId("note-context").click();
    await page.getByRole("radio", { name: /Backlinks/ }).click();
    const rows = page.getByTestId("backlink-row");
    const order = async () => (await rows.allTextContents()).map((text) => text.replace(/×\d+/, "").trim());
    await expect(rows).toHaveCount(3);
    expect(await order()).toEqual(["Alpha", "Mango", "Zebra"]);
    // The same sort sheet as the search hits (E21) — it was a row of chips,
    // a fourth spelling of the same choice. The button names the order in force.
    const sortButton = page.getByTestId("backlinks-sort");
    await expect(sortButton).toHaveText(/Title/);
    await sortButton.click();
    const backlinkSheet = page.getByTestId("backlinks-sort-sheet");
    await expect(backlinkSheet).toBeVisible();
    await expect(backlinkSheet.locator(".m-slotmark.is-on")).toHaveCount(1);
    await page.getByTestId("backlinks-sort-sheet-title").click();
    await expect.poll(order).toEqual(["Zebra", "Mango", "Alpha"]);
    await page.getByTestId("backlinks-sort-sheet-count").click();
    await expect.poll(async () => (await order())[0]).toBe("Alpha");
    await expect(backlinkSheet).toBeVisible();
    await page.getByTestId("backlinks-sort-sheet-done").click();
    await expect(backlinkSheet).toHaveCount(0);
    await expect(sortButton).toHaveText(/Number of links/);
  } finally { sql.close(); }
});
