import { test, expect } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * A backlink place shows its surroundings (issue #239).
 *
 * The context sheet named the linking line and nothing else, so a link in the
 * middle of a paragraph read without the sentence it belonged to. Each place
 * now carries the line before and after, the link itself in link colour, the
 * same excerpt the desktop panel draws (`backlinkPlaces` in packages/ui).
 * Against the real SQLite index: the link row comes from the indexer, the
 * excerpt from the note's own text, and neither note is written.
 */
test("a backlink place on the phone shows the line before and after, with the link marked", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  const hub = "# Hub\n\nThe zephyrhub note others point at.";
  const alpha = "# Alpha\n\nWe met on Monday about the launch.\nThe plan lives in [[Hub|the hub note]] for now.\nIt ships next week.\n\n## Later\n\nUnrelated.";
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async (files) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const [path, data] of files) await fs.writeFile({ path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, [["vault/Hub.md", hub], ["vault/Alpha.md", alpha]] as Array<[string, string]>);
    await page.reload();
    await expect(page.locator("#root > *").first()).toBeVisible();
    const close = page.getByTestId("whats-new-close");
    await expect(close).toBeVisible({ timeout: 15000 });
    await close.click();

    await page.getByRole("button", { name: /^Search$/ }).first().click();
    await page.getByTestId("appbar-searchpage").locator("input").fill("zephyrhub");
    const hit = page.locator("[data-search-occurrence]").first();
    await expect(hit).toContainText("zephyrhub");
    await hit.click();
    await page.getByTestId("note-context").click();
    await page.getByRole("radio", { name: /Backlinks/ }).click();

    const place = page.getByTestId("backlink-place");
    await expect(place).toHaveCount(1);
    const lines = place.getByTestId("backlink-excerpt-line");
    await expect(lines).toHaveText([
      "We met on Monday about the launch.",
      "The plan lives in [[Hub|the hub note]] for now.",
      "It ships next week.",
    ]);
    await expect(lines.nth(1)).toHaveAttribute("data-own", "true");
    await expect(lines.nth(0)).not.toHaveAttribute("data-own", "true");
    const mark = place.getByTestId("backlink-mark");
    await expect(mark).toHaveText("[[Hub|the hub note]]");
    // Each line on its own row, the link drawn apart from the text around it.
    const boxes = await Promise.all([0, 1, 2].map((i) => lines.nth(i).boundingBox()));
    expect(boxes[0]!.y).toBeLessThan(boxes[1]!.y);
    expect(boxes[1]!.y).toBeLessThan(boxes[2]!.y);
    const colour = (locator: typeof mark) => locator.evaluate((el) => getComputedStyle(el).color);
    expect(await colour(mark)).not.toBe(await colour(lines.nth(1)));

    // Showing the excerpt wrote nothing.
    const written = await page.evaluate(async () => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      const read = async (path: string) => (await fs.readFile({ path, directory: "DATA", encoding: "utf8" })).data;
      return [await read("vault/Hub.md"), await read("vault/Alpha.md")];
    });
    expect(written).toEqual([hub, alpha]);
  } finally { sql.close(); }
});
