import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The bookmark chips on Home carry no remove cross any more (TestFlight 5.12., build 241: "I have clicked it a few
 * times and it was gone"; maintainer 7.12., variant A). A tap opens; a hold — or the context menu, the way of a mouse,
 * the keyboard's menu key and a screen reader's long press — opens the sheet of the bookmarks list's row, which
 * removes the bookmark as the desktop's row menu does. A bookmark whose target is gone gets that sheet with "Remove
 * bookmark" alone, so a dead bookmark can still leave Home.
 */
const chip = (page: Page, name: string) => page.getByTestId("home-bookmark-chip").filter({ hasText: name });
const sheet = (page: Page) => page.locator(".m-sheet");
const onDisk = (page: Page) =>
  page.evaluate(async () => (JSON.parse(String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/.plainva/bookmarks.json", directory: "DATA", encoding: "utf8" })).data)).items as Array<{ type: string; path: string }>).map((i) => `${i.type}:${i.path}`));
async function hold(page: Page, name: string) {
  const el = chip(page, name);
  await el.dispatchEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true });
  await page.waitForTimeout(700);
  await el.dispatchEvent("pointerup", { pointerId: 1, pointerType: "touch", isPrimary: true });
}

test("a bookmark chip on Home opens on a tap, holds into its row's sheet, and leaves only from there — a dead one too", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    const items = [{ type: "file", path: "Alpha.md" }, { type: "folder", path: "Projects" }, { type: "file", path: "Data.base" }, { type: "file", path: "Gone.md" }];
    await page.evaluate(async (source) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const [path, data] of [["Alpha.md", "# Alpha"], ["Projects/Plan.md", "# Plan"], ["Data.base", "views:\n  - type: table\n    name: Table\n"], [".plainva/bookmarks.json", source]]) await fs.writeFile({ path: "vault/" + path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, JSON.stringify({ items }));
    await page.reload();
    await expect(page.getByTestId("home-bookmark-chip")).toHaveCount(4, { timeout: 20_000 });
    // No cross anywhere in the band.
    await expect(page.locator(".m-chiprow .pv-chip-x")).toHaveCount(0);
    await expect(chip(page, "Gone")).toHaveAttribute("aria-disabled", "true");
    // Assistive technology hears that the chip has more actions (review round 1, F4), with no visible text.
    // A tap opens the note, so no popup is promised on activation; the hint names the further actions (follow-up 5).
    await expect(chip(page, "Alpha")).not.toHaveAttribute("aria-haspopup");
    await expect(chip(page, "Alpha")).toHaveAttribute("aria-description", "More actions");

    // A short tap opens, as before.
    await chip(page, "Alpha").click();
    await expect(page.getByRole("button", { name: /^Back$/ })).toBeVisible();
    await page.getByRole("button", { name: /^Back$/ }).click();
    await expect(chip(page, "Alpha")).toBeVisible();

    // A hold opens the row's sheet, and the click that ends the hold opens nothing (review round 1, R7).
    await hold(page, "Alpha");
    await chip(page, "Alpha").dispatchEvent("click");
    await expect(sheet(page)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Back$/ })).toHaveCount(0);
    await expect(sheet(page).getByTestId("sheet-open")).toBeVisible();
    // The sheet is a dialog named for its row, for assistive tech (follow-up 5).
    await expect(page.getByRole("dialog", { name: "Alpha" })).toBeVisible();
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect(chip(page, "Alpha")).toHaveCount(0);
    await expect.poll(() => onDisk(page)).not.toContain("file:Alpha.md");

    // The context menu — right click, the menu key, a screen reader's long press — opens the same sheet: a folder…
    await chip(page, "Projects").dispatchEvent("contextmenu");
    await expect(sheet(page).getByTestId("sheet-bookmark")).toHaveText(/Remove bookmark/);
    await page.locator(".m-sheet-backdrop").click({ position: { x: 5, y: 5 } });
    // …and a database, whose sheet now offers to leave the bookmarks as well.
    await chip(page, "Data").dispatchEvent("contextmenu");
    await expect(sheet(page).getByTestId("sheet-bookmark")).toHaveText(/Remove bookmark/);
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect.poll(() => onDisk(page)).not.toContain("file:Data.base");

    // A dead bookmark: the context menu offers "Remove bookmark" alone, as the hold does (review round 1, R8).
    await chip(page, "Gone").dispatchEvent("contextmenu");
    await expect(sheet(page).locator("button.m-row")).toHaveCount(1);
    await page.locator(".m-sheet-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(sheet(page)).toHaveCount(0);
    // A tap does nothing, a hold offers "Remove bookmark" alone.
    await chip(page, "Gone").dispatchEvent("click");
    await expect(chip(page, "Gone")).toBeVisible();
    await hold(page, "Gone");
    await expect(sheet(page).locator("button.m-row")).toHaveCount(1);
    await sheet(page).getByTestId("sheet-bookmark").click();
    await expect(chip(page, "Gone")).toHaveCount(0);
    await expect.poll(() => onDisk(page)).toEqual(["folder:Projects"]);
  } finally {
    sql.close();
  }
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>';
const CSV = "a,b\n1,2\n";
const configure = (page: Page) => page.getByRole("button", { name: "Configure", exact: true });
const back = (page: Page) => page.getByRole("button", { name: /^Back$/ });
const readFile = (page: Page, path: string) =>
  page.evaluate(async (p) => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/" + p, directory: "DATA" })).data), path);

/**
 * Only a .base is ever opened as a database (review home-bookmark-chips-1, H1 and F1): a picture, a PDF and a CSV
 * open as files — from their chip on Home, from the bookmarks list, from Recent, by a tap and by the sheet's "Open" —
 * and a real database opens as one. On main the lists opened them on the database screen, where "Add view" wrote
 * YAML over the CSV; a stored session with such an entry does not reach that screen either.
 */
test("a picture, a PDF and a CSV open as files from every list, a .base as a database; no file is written", async ({ page, context }) => {
  test.setTimeout(150_000);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    const items = [{ type: "file", path: "Zoom.svg" }, { type: "file", path: "Doc.pdf" }, { type: "file", path: "Data.csv" }, { type: "file", path: "Real.base" }];
    await page.evaluate(async ({ svg, csv, source, recents }) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      await fs.writeFile({ path: "vault/Zoom.svg", data: btoa(svg), directory: "DATA", recursive: true });
      await fs.writeFile({ path: "vault/Doc.pdf", data: btoa("%PDF-1.4\n%%EOF\n"), directory: "DATA", recursive: true });
      for (const [path, data] of [["Data.csv", csv], ["Real.base", "views:\n  - type: table\n    name: Table\n"], ["Anchor.md", "# Anchor"], [".plainva/bookmarks.json", source], [".plainva/recents.json", recents]]) await fs.writeFile({ path: "vault/" + path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, { svg: SVG, csv: CSV, source: JSON.stringify({ items }), recents: JSON.stringify({ items: ["Zoom.svg", "Data.csv", "Anchor.md"].map((path, i) => ({ path, openedAt: 1_000 + i })) }) });
    await page.reload();
    await expect(page.getByTestId("home-bookmark-chip")).toHaveCount(4, { timeout: 20_000 });
    const svgBefore = await readFile(page, "Zoom.svg");
    const pdfBefore = await readFile(page, "Doc.pdf");
    const baseBefore = await readFile(page, "Real.base");

    // Home, a tap.
    await chip(page, "Zoom").click();
    await expect(page.getByTestId("image-zoom-stage")).toBeVisible();
    await back(page).first().click();
    await chip(page, "Data").click();
    await expect(page.getByText("a,b")).toBeVisible();
    await expect(configure(page)).toHaveCount(0);
    await back(page).first().click();
    await chip(page, "Doc").click(); // a PDF goes to the system: no screen of the app opens for it
    await expect(back(page)).toHaveCount(0);
    await expect(configure(page)).toHaveCount(0);
    await chip(page, "Real").click();
    await expect(configure(page)).toBeVisible();
    await back(page).first().click();

    // Home, the sheet's "Open".
    await chip(page, "Zoom").dispatchEvent("contextmenu");
    await sheet(page).getByTestId("sheet-open").click();
    await expect(page.getByTestId("image-zoom-stage")).toBeVisible();
    await back(page).first().click();
    await chip(page, "Data").dispatchEvent("contextmenu");
    await sheet(page).getByTestId("sheet-open").click();
    await expect(page.getByText("a,b")).toBeVisible();
    await expect(configure(page)).toHaveCount(0);
    await back(page).first().click();

    // The bookmarks list, a tap and "Open".
    await page.getByTestId("home-bookmarks-open").click();
    const row = (name: string) => page.getByTestId("bookmarks-list").locator("[data-bookmark-row]").filter({ hasText: name });
    await row("Data").click();
    await expect(page.getByText("a,b")).toBeVisible();
    await expect(configure(page)).toHaveCount(0);
    await back(page).first().click();
    await row("Zoom").dispatchEvent("contextmenu");
    await sheet(page).getByTestId("sheet-open").click();
    await expect(page.getByTestId("image-zoom-stage")).toBeVisible();
    await back(page).first().click();
    await row("Real").click();
    await expect(configure(page)).toBeVisible();
    await back(page).first().click();
    await back(page).first().click();

    // Recent, a tap and "Open".
    await page.getByTestId("home-recent-open").click();
    const recent = (path: string) => page.locator(`[data-recent-path="${path}"]`);
    await recent("Data.csv").click();
    await expect(page.getByText("a,b")).toBeVisible();
    await expect(configure(page)).toHaveCount(0);
    await back(page).first().click();
    await recent("Zoom.svg").dispatchEvent("contextmenu");
    await sheet(page).getByTestId("sheet-open").click();
    await expect(page.getByTestId("image-zoom-stage")).toBeVisible();
    await back(page).first().click();
    await back(page).first().click();

    // A session stored with the CSV on the database screen opens it as a file. Written by an init script of the reload:
    // leaving the page flushes the app's own session first (sessionState, pagehide), which would win over a write now.
    await page.addInitScript(() => localStorage.setItem("plainva-nav-local", JSON.stringify({ activeTab: "notes", stacks: {}, overlay: [{ kind: "base", path: "Data.csv" }] })));
    await page.reload();
    await expect(page.getByText("a,b")).toBeVisible({ timeout: 20_000 });
    await expect(configure(page)).toHaveCount(0);
    // A picture stored there comes back in the viewer; a PDF, which the system opens, is dropped and the screen beneath
    // it shows — Home, not an empty stack (home-bookmark-chips-nachzug, 2).
    for (const [path, shown] of [["Zoom.svg", () => page.getByTestId("image-zoom-stage")], ["Doc.pdf", () => page.getByTestId("home-bookmarks-open")]] as const) {
      await page.addInitScript((p) => localStorage.setItem("plainva-nav-local", JSON.stringify({ activeTab: "notes", stacks: {}, overlay: [{ kind: "base", path: p }] })), path);
      await page.reload();
      await expect(shown()).toBeVisible({ timeout: 20_000 });
      await expect(configure(page)).toHaveCount(0);
    }

    // Nothing was written into any of them.
    expect(await readFile(page, "Zoom.svg")).toBe(svgBefore);
    expect(await readFile(page, "Doc.pdf")).toBe(pdfBefore);
    // The real database was opened and looked at, nothing more: it is not rewritten either (follow-up 4).
    expect(await readFile(page, "Real.base")).toBe(baseBefore);
    expect(await page.evaluate(async () => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Data.csv", directory: "DATA", encoding: "utf8" })).data))).toBe(CSV);
  } finally {
    sql.close();
  }
});

test("the sheet a real touch holds open stays open when the finger lifts (review round 1, F7)", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "touch is driven through the Chrome DevTools protocol");
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  const sql = await installSqlBridge(context);
  await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
  try {
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async (source) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      for (const [path, data] of [["Alpha.md", "# Alpha"], [".plainva/bookmarks.json", source]]) await fs.writeFile({ path: "vault/" + path, data, directory: "DATA", encoding: "utf8", recursive: true });
    }, JSON.stringify({ items: [{ type: "file", path: "Alpha.md" }] }));
    await page.reload();
    const box = (await chip(page, "Alpha").boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(800);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(400);
    await expect(sheet(page)).toBeVisible();
    await expect(back(page)).toHaveCount(0);
  } finally {
    sql.close();
  }
});

