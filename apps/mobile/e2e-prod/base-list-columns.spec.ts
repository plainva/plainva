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
