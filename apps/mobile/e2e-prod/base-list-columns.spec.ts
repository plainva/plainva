import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The phone's list view shows every shown column of an entry, label over
 * value and wrapping, as the desktop's list (BaseListView) does (issue 243:
 * the phone named only the first column). A tap on a field opens that
 * cell's editor; the title still opens the note.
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

const base = [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "views:",
  "  - type: list",
  "    name: List",
  "    order:",
  "      - file.name",
  "      - note.status",
  "      - note.owner",
  "      - note.notes",
  "      - note.due",
  "",
].join("\n");

test("a list entry shows every shown column with its label, wrapping, and a field opens its cell's editor", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  const long = "A long note text that has to wrap onto further lines instead of being cut off at the edge of the screen";
  try {
    await open(page, [
      ["vault/Liste.base", base],
      ["vault/Projekte/Alpha.md", `---\nstatus: active\nowner: Ada\nnotes: ${long}\n---\n# Alpha\n`],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Liste$/).first().click();
    const alpha = page.locator('[data-row-title="Alpha"]');
    await expect(alpha).toBeVisible({ timeout: 20000 });

    // Every shown column beside the title, in the view's order, labelled.
    const fields = alpha.locator(".m-baselist-field");
    await expect(fields).toHaveCount(4);
    expect(await fields.evaluateAll((els) => els.map((el) => el.getAttribute("data-col")))).toEqual(["status", "owner", "notes", "due"]);
    await expect(fields.locator(".m-baselist-label")).toHaveText([/status/i, /owner/i, /notes/i, /due/i]);
    await expect(alpha.locator('[data-col="owner"] .m-baselist-value')).toHaveText("Ada");
    // An empty value says so instead of vanishing.
    await expect(page.locator('[data-row-title="Beta"] [data-col="owner"] .m-baselist-value')).toHaveText("—");

    // The long value wraps in full: nothing cut, nothing past the screen.
    const value = alpha.locator('[data-col="notes"] .m-baselist-value');
    await expect(value).toHaveText(long);
    const m = await value.evaluate((el) => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight) || 20, right: el.getBoundingClientRect().right, sw: el.scrollWidth, cw: el.clientWidth }));
    expect(m.h, "more than one line").toBeGreaterThan(m.line * 1.5);
    expect(m.sw).toBeLessThanOrEqual(m.cw + 1);
    expect(m.right).toBeLessThanOrEqual(page.viewportSize()!.width);

    // A field is the cell: a tap opens its editor; the title opens the note.
    await alpha.locator('[data-col="status"]').click();
    const sheet = page.locator(".m-sheet").filter({ hasText: "status" });
    await expect(sheet).toBeVisible({ timeout: 10000 });
    await page.locator(".m-sheet-backdrop").last().click({ position: { x: 5, y: 5 } });
    await expect(sheet).toHaveCount(0);
    await alpha.locator(".m-row-main").click();
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 15000 });
  } finally {
    sql.close();
  }
});

const LONG_TITLE = "Projektdokumentation_Kundenportal_Relaunch_2026_mit_Anhang";
const LONG_NAME = "dokumentenverwaltungsverantwortung";
const NO_SPACES = "Einlangerwertohneleerzeichendernichtumbrechenkannwennnichtjedeszeichenumbrechendarfundderweitergehtalsderbildschirm";

test("only the view's columns show; a long name, a value and a title without a space wrap inside the screen; a link in a field follows itself (review 2026-12-29, F2, F4, F7)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  const listed = base.replace("      - note.due\n", `      - note.due\n      - note.${LONG_NAME}\n      - note.ref\n`);
  try {
    await open(page, [
      ["vault/Liste.base", listed],
      ["vault/Kunden/ACME.md", "# ACME\n\nThe customer note, reached from a list field.\n"],
      [`vault/Projekte/${LONG_TITLE}.md`, `---\nstatus: active\nnotes: ${NO_SPACES}\n${LONG_NAME}: x\nref: "[[ACME]]"\nhidden: not in the order\n---\n# Long\n`],
    ]);
    await page.getByText(/^Liste$/).first().click();
    const row = page.locator(`[data-row-title="${LONG_TITLE}"]`);
    await expect(row).toBeVisible({ timeout: 20000 });
    // A property of the note outside the view's order is not a field (M4).
    await expect(row.locator('[data-col="hidden"]')).toHaveCount(0);
    await expect(row.locator(".m-baselist-field")).toHaveCount(6);
    const screen = page.viewportSize()!.width;
    // The title, the long name and the value without a space stay inside the screen (F7, F2, M9).
    const rights = await row.evaluate((el, name) => {
      const r = (q: string) => Math.round(el.querySelector(q)!.getBoundingClientRect().right);
      const field = el.querySelector<HTMLElement>(`[data-col="${name}"]`)!;
      return {
        title: r(".m-baselist-title"),
        label: Math.round(field.querySelector(".m-baselist-label")!.getBoundingClientRect().right),
        labelField: Math.round(field.getBoundingClientRect().right),
        value: r('[data-col="notes"] .m-baselist-value'),
        page: document.documentElement.scrollWidth,
      };
    }, LONG_NAME);
    expect(rights.title).toBeLessThanOrEqual(screen);
    expect(rights.label).toBeLessThanOrEqual(rights.labelField + 1);
    expect(rights.value).toBeLessThanOrEqual(screen);
    expect(rights.page, "the page does not scroll sideways").toBeLessThanOrEqual(screen);
    // A field with a link is not a button around a link (M13); the link follows itself.
    const ref = row.locator('[data-col="ref"]');
    expect(await ref.evaluate((el) => [el.tagName, el.getAttribute("role")])).toEqual(["DIV", "button"]);
    await ref.locator(".pv-web-link", { hasText: "ACME" }).click();
    await expect(page.locator(".cm-content")).toContainText("The customer note, reached from a list field.", { timeout: 15000 });
  } finally {
    sql.close();
  }
});

test("while rows are selected, a tap on a field selects its row instead of opening the editor (review 2026-12-29, M12)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Liste.base", base],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Liste$/).first().click();
    const alpha = page.locator('[data-row-title="Alpha"]');
    await expect(alpha).toBeVisible({ timeout: 20000 });
    const box = (await alpha.locator(".m-row-main").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await page.getByTestId("base-sheet-select-many").click();
    await expect(page.getByText("1 selected")).toBeVisible();
    await page.locator('[data-row-title="Beta"] [data-col="status"]').click();
    await expect(page.getByText("2 selected")).toBeVisible();
    await expect(page.locator(".m-sheet").filter({ hasText: "status" })).toHaveCount(0);
  } finally {
    sql.close();
  }
});
