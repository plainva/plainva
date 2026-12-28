import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The phone's database table draws the column widths a view stores
 * (views[i].plainva.widths) — the same layout the desktop table uses
 * (tableColumnLayout): each column with a width is exactly that wide, also
 * when several carry one, and a table wider than the screen scrolls; the
 * columns without one keep sizing by their content. Before (Rückmeldung
 * 2026-12-28 no. 4) the phone did not read them at all.
 */

const settings = () => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));

async function open(page: Page, files: Array<[string, string]>) {
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (entries) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    for (const [path, data] of entries) await fs.writeFile({ path, data, directory: "DATA", encoding: "utf8", recursive: true });
  }, files);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible();
  const close = page.getByTestId("whats-new-close");
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.click();
}

const base = (widths: string[]) => [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "views:",
  "  - type: table",
  "    name: Table",
  "    order:",
  "      - file.name",
  "      - note.status",
  "      - note.owner",
  ...(widths.length ? ["    plainva:", "      widths:", ...widths.map((w) => `        ${w}`)] : []),
  "",
].join("\n");

const drawn = (page: Page) =>
  page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const th of Array.from(document.querySelectorAll<HTMLElement>('[data-testid="m-basetable"] th[data-col]'))) out[th.dataset.col!] = Math.round(th.getBoundingClientRect().width);
    return out;
  });

test("stored column widths are drawn exactly, several at once, and a wide table scrolls", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Breiten.base", base(["file.name: 150", "status: 90", "owner: 260"])],
      ["vault/Ohne.base", base([])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada with a rather long name\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Breiten$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    await expect.poll(() => drawn(page)).toEqual({ "file.name": 150, status: 90, owner: 260 });
    // 500 px of columns on a 412 px screen: the table is as wide as its columns and scrolls.
    const table = page.getByTestId("m-basetable");
    expect(Math.round((await table.boundingBox())!.width)).toBe(500);
    expect(await page.locator(".m-basetable-wrap").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  } finally {
    sql.close();
  }
});

test("without stored widths the phone table keeps its automatic layout", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Ohne.base", base([])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada\n---\n# Alpha\n"],
    ]);
    await page.getByText(/^Ohne$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    expect(await page.getByTestId("m-basetable").evaluate((el) => getComputedStyle(el).tableLayout)).toBe("auto");
  } finally {
    sql.close();
  }
});

test("with one stored width the other columns keep sizing by their content and the table fits the screen", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Eine.base", base(["owner: 120"])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada with a rather long name that would widen the column\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Eine$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    // The stored width holds against the long owner; it is not spread over the screen.
    await expect.poll(async () => (await drawn(page)).owner).toBe(120);
    const d = await drawn(page);
    const wrap = page.locator(".m-basetable-wrap");
    expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth), "no sideways scroll").toBe(false);
    expect(Math.round((await page.getByTestId("m-basetable").boundingBox())!.width)).toBe(await wrap.evaluate((el) => el.clientWidth));
    // The other columns take the rest of the screen between them.
    expect(d["file.name"] + d.status + d.owner).toBe(Math.round((await page.getByTestId("m-basetable").boundingBox())!.width));
  } finally {
    sql.close();
  }
});
