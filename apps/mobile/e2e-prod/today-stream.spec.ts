import { test, expect, type BrowserContext, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals, waitForIndexSchema } from "./exampleVault";

/**
 * Today on the phone as one stream (plan "Heute als Tagesstrom", T1, chosen 2026-12-07): the daily note with its
 * first words on top, then "The day" — journal entries and a task at a time in their order, the place of now between
 * them —, then what has no set time, the edited notes as chips. With TODAY_SHOTS set to a folder the spec writes the
 * screen light and dark and an empty day, the pictures held against the mockup.
 */

const INDEX = "plainva-index";
/** A Sunday morning. */
const NOW = "2026-09-20T10:00:00";

const DAILY = ["# Sonntag", "", "Schwerpunkt heute: das Release vorbereiten und die Notizen ordnen.", "", "## Journal", "", "- 08:40 Angebot für Müller geprüft", "- 09:30 Bildschirmfotos sortiert", ""].join("\n");
const HOUSEHOLD = ["# Haushalt", "", "- [ ] Entwurf an Anke schicken 📅 2026-09-20 12:00", "- [ ] Rechnung bezahlen 📅 2026-09-17", "- [ ] Drucker einrichten 📅 2026-09-20", ""].join("\n");

type Bridge = Awaited<ReturnType<typeof installSqlBridge>>;
const indexed = (sql: Bridge, path: string) => sql.count(INDEX, `files WHERE path = '${path.replace(/'/g, "''")}'`);

async function start(page: Page, context: BrowserContext, sql: Bridge, files: Array<[string, string]>) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.clock.setFixedTime(new Date(NOW));
  await context.addInitScript(() => {
    if (!localStorage.getItem("CapacitorStorage.mobile-settings")) {
      localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off", dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD" }));
    }
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (entries) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    for (const [path, data] of entries) await fs.writeFile({ path: `vault/${path}`, data, directory: "DATA", encoding: "utf8", recursive: true });
  }, files);
  await page.reload();
  await expect(page.locator(".m-tabbar")).toBeVisible({ timeout: 20_000 });
  await waitForIndexSchema(sql, INDEX);
  for (const [path] of files) await expect.poll(() => indexed(sql, path), { timeout: 20_000 }).toBe(1);
}

test("Today on the phone: the daily note on top, the day as one stream, what has no set time beside it", async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const sql = await installSqlBridge(context);
  try {
    await start(page, context, sql, [["Journal/2026-09-20.md", DAILY], ["Haushalt.md", HOUSEHOLD]]);
    await page.locator(".m-tabbar .m-tab", { hasText: "Today" }).click();
    const stream = page.getByTestId("today-stream-list");
    // The day in its order: the two entries before now, the task at noon after it.
    await expect(stream.getByTestId("journal-entry")).toHaveText([/08:40\s*Angebot für Müller geprüft/, /09:30\s*Bildschirmfotos sortiert/], { timeout: 20_000 });
    const rows = await stream.locator(":scope > li").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.testid));
    expect(rows).toEqual(["journal-entry", "journal-entry", "day-stream-now", "today-task-row"]);
    await expect(stream.getByTestId("day-stream-now")).toContainText("10:00");
    await expect(stream.getByTestId("today-task-row")).toContainText("Entwurf an Anke schicken");
    // The daily note's first words, not its journal.
    await expect(page.getByTestId("today-daily-excerpt")).toHaveText(/Schwerpunkt heute: das Release vorbereiten/);
    // What has no set time: the late task first, then the day's own.
    await expect(page.getByTestId("today-task-row").locator(".pv-grouprow-title")).toHaveText(["Rechnung bezahlen", "Drucker einrichten"]);
    // Tapping at the place of now opens the capture sheet for the day.
    await stream.getByTestId("today-capture-open").click();
    await expect(page.getByTestId("journal-capture-sheet")).toBeVisible();
    await page.locator(".m-sheet-backdrop").first().click({ position: { x: 10, y: 10 } });
    await expect(page.getByTestId("journal-capture-sheet")).toHaveCount(0);

    const dir = process.env.TODAY_SHOTS;
    if (dir) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${dir}/phone-today-${scheme}.png`, fullPage: true });
      }
    }
    // An empty day: three days on, nothing with a time — the stream says so, the way to write stays.
    await page.locator(".m-datestrip-day", { hasText: "23" }).click();
    await expect(page.getByTestId("today-stream").locator(".m-today-empty")).toBeVisible();
    await expect(page.getByTestId("day-stream-write")).toBeVisible();
    if (dir) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${dir}/phone-today-${scheme}-empty.png`, fullPage: true });
      }
    }
    expect(errors).toEqual([]);
  } finally {
    sql.close();
  }
});
