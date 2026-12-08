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

test("a task's date chip grows into the free space around it for a finger, and takes nothing from the title, the box or the next row (follow-up review, N1)", async ({ page, context }) => {
  test.setTimeout(120_000);
  const sql = await installSqlBridge(context);
  try {
    await start(page, context, sql, [["Journal/2026-09-20.md", DAILY], ["Haushalt.md", HOUSEHOLD]]);
    await page.locator(".m-tabbar .m-tab", { hasText: "Today" }).click();
    const chips = page.getByTestId("today-task-due");
    // The chip in the stream (noon) and the two under "No set time".
    await expect(chips).toHaveCount(3, { timeout: 20_000 });
    const report = await chips.evaluateAll((els) => els.map((chip) => {
      const box = chip.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const owner = (y: number) => {
        const hit = document.elementFromPoint(x, y);
        return hit !== null && (hit === chip || chip.contains(hit));
      };
      // How far up and down from its middle a finger still hits the chip.
      const mid = box.top + box.height / 2;
      let up = 0;
      while (up < 40 && owner(mid - up - 1)) up++;
      let down = 0;
      while (down < 40 && owner(mid + down + 1)) down++;
      const row = chip.closest("li, .pv-grouprow")!;
      const title = row.querySelector(".pv-daystream-title, .pv-grouprow-title")!.getBoundingClientRect();
      const box2 = row.querySelector("[data-testid='today-task-toggle'], .pv-taskcheck, button[role='checkbox']")?.getBoundingClientRect() ?? null;
      const next = (row.nextElementSibling as HTMLElement | null)?.getBoundingClientRect() ?? null;
      // The title's lowest line, the box's middle and the next row's top edge, straight above or below the chip.
      const taken = (y: number | null) => { if (y === null) return false; const hit = document.elementFromPoint(x, y); return hit !== null && (hit === chip || chip.contains(hit)); };
      const takenAt = (r: DOMRect | null, y: (r: DOMRect) => number) => { if (r === null) return false; const hit = document.elementFromPoint(r.left + r.width / 2, y(r)); return hit !== null && (hit === chip || chip.contains(hit)); };
      return {
        inStream: chip.closest(".pv-daystream") !== null,
        above: Math.round(box.top - title.bottom),
        below: Math.round((next?.top ?? row.getBoundingClientRect().bottom) - box.bottom),
        rowBelow: Math.round(row.getBoundingClientRect().bottom - box.bottom),
        seen: Math.round(box.height),
        target: up + down + 1,
        titleTaken: title.bottom <= box.top ? taken(title.bottom - 2) : false,
        boxTaken: takenAt(box2, (r) => r.top + r.height / 2),
        nextTaken: next !== null && next.top >= box.bottom ? taken(next.top + 2) : false,
      };
    }));
    console.log("N1", JSON.stringify(report));
    // The free space measured on 2026-12-08: in the stream nothing above and 7 px below, under "No set time" 4 px above
    // and 14 px below — 21 and 32 px measured to hit, where the chip alone is 18.
    for (const chip of report) {
      expect(chip.target).toBeGreaterThanOrEqual(chip.inStream ? 21 : 32);
      expect(chip.titleTaken).toBe(false);
      expect(chip.boxTaken).toBe(false);
      expect(chip.nextTaken).toBe(false);
    }
  } finally {
    sql.close();
  }
});
