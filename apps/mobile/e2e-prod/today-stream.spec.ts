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
    await expect(page.getByTestId("today-task-row").locator(".pv-dayline-title > bdi")).toHaveText(["Rechnung bezahlen", "Drucker einrichten"]);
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

/** A note whose long name makes its chip wrap under the date chip at a phone's width (follow-up review 2, F1). */
const LONG = ["# Projekt", "", "- [ ] Aufgabe aus einer Notiz mit langem Namen 📅 2026-09-20", ""].join("\n");
/** A late task whose title wraps over two lines at 320 px: its "since" stands on the second (review of follow-up 5, F2). */
const WRAPS = ["# Steuer", "", "- [ ] Steuererklärung für das vergangene Jahr mit allen Belegen und Quittungen vorbereiten 📅 2026-09-18", ""].join("\n");

for (const language of ["en", "de"] as const) {
  for (const width of [320, 360, 390, 412]) {
    test(`a task's date chip grows for a finger only into free space, and takes nothing from the title, the box, a chip beside or under it, or the next row — ${language}, ${width} px (follow-up reviews, N1 and F1)`, async ({ page, context }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 900 });
      await context.addInitScript((lang) => {
        localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: lang, motion: "off", dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD" }));
      }, language);
      const sql = await installSqlBridge(context);
      try {
        await start(page, context, sql, [["Journal/2026-09-20.md", DAILY], ["Haushalt.md", HOUSEHOLD], ["Projekt mit einem sehr langen Namen.md", LONG], ["Steuer.md", WRAPS]]);
        await page.locator(".m-tabbar .m-tab", { hasText: language === "de" ? "Heute" : "Today" }).click();
        const chips = page.getByTestId("today-task-due");
        // The chip in the stream (noon) and the two late tasks' "since" under "No set time" (mockup T1: a task due on
        // the day shows no date there) — one of them after a title that wraps.
        await expect(chips).toHaveCount(3, { timeout: 20_000 });
        const report = await chips.evaluateAll((els) => els.map((chip) => {
          // In the middle of the screen, clear of the app bar and the tab bar.
          chip.scrollIntoView({ block: "center" });
          const box = chip.getBoundingClientRect();
          const mine = (x: number, y: number) => { const hit = document.elementFromPoint(x, y); return hit !== null && (hit === chip || chip.contains(hit)); };
          // How far up and down from its middle a finger still hits the chip.
          const x = box.left + box.width / 2;
          const mid = box.top + box.height / 2;
          let up = 0;
          while (up < 40 && mine(x, mid - up - 1)) up++;
          let down = 0;
          while (down < 40 && mine(x, mid + down + 1)) down++;
          // Every other part of the row and the next row, every 2 px over its whole box: none of it is the chip's.
          const row = chip.closest("li, .m-swipe, .pv-dayline")!;
          const others = [
            ...row.querySelectorAll(".pv-daystream-title, .pv-dayline-title > bdi, [data-testid='today-task-toggle'], .pv-taskcheck, .pv-chip"),
            ...(row.nextElementSibling ? [row.nextElementSibling] : []),
          ].filter((el) => el !== chip && !chip.contains(el) && !el.contains(chip));
          const taken: string[] = [];
          // A title over several lines is measured line by line (its boxes, not their hull, which holds the chip).
          for (const el of others) {
            for (const r of [...el.getClientRects()]) {
              for (let py = Math.ceil(r.top); py < r.bottom; py += 2) {
                for (let px = Math.ceil(r.left); px < r.right; px += 2) {
                  if (mine(px, py)) { taken.push(`${el.className || el.tagName} at ${Math.round(px - r.left)},${Math.round(py - r.top)}`); break; }
                }
                if (taken.length > 0 && taken[taken.length - 1]!.startsWith(el.className || el.tagName)) break;
              }
            }
          }
          const title = row.querySelector(".pv-dayline-title > bdi");
          const lines = title ? new Set([...title.getClientRects()].map((r) => Math.round(r.top))).size : 1;
          return { inStream: chip.closest(".pv-daystream") !== null, seen: Math.round(box.height), target: up + down + 1, lines, taken };
        }));
        console.log(`N1 ${language} ${width}`, JSON.stringify(report.map(({ taken, ...rest }) => ({ ...rest, taken: taken.length }))));
        // Measured on 2026-12-10: the chip alone is 18 px; in the stream it grows by the sub line's gap (4 px) down —
        // 21 px; under "No set time" the late task's "since" grows into its title's padding below it, never above — 26 px.
        for (const chip of report) {
          expect(chip.target).toBeGreaterThanOrEqual(chip.inStream ? 21 : 26);
          expect(chip.taken).toEqual([]);
        }
        // The case of F2 is measured at every width: a late task's title wraps (two lines, three at 320 px), and its
        // lines before are not the chip's.
        expect(Math.max(...report.filter((c) => !c.inStream).map((c) => c.lines))).toBeGreaterThanOrEqual(2);
        // One task box on the phone (wish E9; maintainer 2026-12-10, "Ja, 22 px"): the box under "No set time" is drawn
        // as large as the tasks tab's — measured against it, not against a number.
        const faceSize = () => page.locator(".pv-taskbox-face").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 0).map((el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round(r.width)}x${Math.round(r.height)}`;
        }));
        const onToday = await page.getByTestId("today-untimed").locator(".pv-taskbox-face").evaluateAll((els) => els.map((el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round(r.width)}x${Math.round(r.height)}`;
        }));
        expect(onToday.length).toBeGreaterThan(0);
        // The tab bar leaves while reading downwards ("Hide bars while scrolling", W3) and comes back on the way up.
        await page.locator(".m-page--today").evaluate((el) => el.scrollTo({ top: 0 }));
        await page.locator(".m-tabbar .m-tab", { hasText: language === "de" ? "Aufgaben" : "Tasks" }).click();
        await expect.poll(async () => (await faceSize()).length, { timeout: 20_000 }).toBeGreaterThan(0);
        const inTasks = new Set(await faceSize());
        console.log(`E9 ${language} ${width}`, JSON.stringify({ onToday: [...new Set(onToday)], inTasks: [...inTasks] }));
        expect(inTasks.size).toBe(1);
        expect(new Set(onToday)).toEqual(inTasks);
      } finally {
        sql.close();
      }
    });
  }
}
