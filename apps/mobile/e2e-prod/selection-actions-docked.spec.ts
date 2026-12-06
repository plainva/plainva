import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Over a selection nothing of Plainva floats on the phone (GitHub issue 118,
 * Fassung A, decided 03.12.; mockup docs/planning/mockups/
 * Auswahl_Leisten_Telefon_2026-12-02.html in the maintainer's workspace).
 * The system's own selection menu stands above a selection, the last lines
 * below it; a floating bar had nowhere to go that hit neither. While editing,
 * the docked editing toolbar carries the formats (code, highlight, link format
 * and the AI join it while something is selected); while reading, the reader's
 * actions dock at the bottom, in the place and shape of the tab capsule, and
 * the pencil steps aside until the selection is gone.
 *
 * This replaces the placement tests of the floating bars (below the selection,
 * clear of the handles, of the system's menu and of the docked toolbar; the
 * review cases G1–G4 of 02./03.12.): there is no floating bar left to place.
 */
const LINES = Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein Wort${i} hier.`);
const NOTE = "# Lage\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\n" + LINES.join("\n\n") + "\n";

async function open(page: Page, size?: { width: number; height: number }) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  if (size) await page.setViewportSize(size);
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (data) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Lage.md", data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Lage / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zeile0", { timeout: 20_000 });
}

/** Selects from the start of `from` to the end of `to` in the editor, as the platform would after a long press. */
function selectSpan(page: Page, from: string, to: string, press = false) {
  return page.locator(".m-editor .cm-content").evaluate((el, [from, to, press]) => {
    const find = (text: string) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, at = node.textContent?.indexOf(text) ?? -1;
        if (at >= 0 && !/\d/.test(node.textContent![at + text.length] ?? "")) return { node, at };
      }
      throw new Error(`no "${text}"`);
    };
    const a = find(from), b = find(to);
    if (press) a.node.parentElement!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    else (el as HTMLElement).focus({ preventScroll: true });
    const range = document.createRange();
    range.setStart(a.node, a.at);
    range.setEnd(b.node, b.at + to.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const r = range.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  }, [from, to, press] as const);
}

/** Lifts the selection as a person does: a tap into the text. */
async function tapAway(page: Page) {
  const at = await page.locator(".m-editor .cm-line").filter({ hasText: /^Zeile3 / }).boundingBox();
  await page.mouse.click(at!.x + 4, at!.y + at!.height / 2);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
}

/** Nothing of Plainva floats over the page, and the bar is docked at the bottom edge. */
async function expectDockedOnly(page: Page, bar: ReturnType<Page["getByTestId"]>) {
  await expect(bar).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
  const box = (await bar.boundingBox())!, viewport = page.viewportSize()!;
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(box.y + box.height).toBeGreaterThanOrEqual(viewport.height - 120);
}

test("reading: the actions dock at the bottom for a short, a long and a cell selection; the pencil steps aside and comes back", async ({ page }) => {
  await open(page);
  const bar = page.getByTestId("read-selection-bar");
  const pencil = page.getByTestId("note-edit");
  const pencilShown = () => pencil.evaluate((el) => getComputedStyle(el).opacity !== "0" && getComputedStyle(el).pointerEvents !== "none");
  await expect(pencil).toBeVisible();
  expect(await pencilShown()).toBe(true);

  // A short selection in the text.
  await selectSpan(page, "Wort1", "Wort1");
  await expectDockedOnly(page, bar);
  for (const verb of ["read-selection-copy", "read-selection-all", "read-selection-edit"]) await expect(page.getByTestId(verb)).toHaveCount(1);
  await expect.poll(pencilShown).toBe(false);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("read-dock-short.png") });
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Wort1");

  // Gone with the selection: the bar goes and the pencil is back at once.
  await tapAway(page);
  await expect(bar).toHaveCount(0);
  await expect.poll(pencilShown).toBe(true);

  // A long selection down to the bottom edge: still docked, nothing over the last lines.
  const span = await selectSpan(page, "Zeile1", "Zeile16");
  expect(span.bottom).toBeGreaterThan(page.viewportSize()!.height - 120);
  await expectDockedOnly(page, bar);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("read-dock-long.png") });
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = 0; });
  await tapAway(page);
  await expect(bar).toHaveCount(0);

  // A word in a table cell (drawn content): docked, copy only.
  await selectSpan(page, "Brotlaib", "Brotlaib", true);
  await expectDockedOnly(page, bar);
  await expect(page.getByTestId("read-selection-edit")).toHaveCount(0);
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Brotlaib");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("read-dock-cell.png") });
});

test("editing with the keyboard open: nothing floats, the docked toolbar carries the formats while something is selected", async ({ page }) => {
  // A keyboard-sized room: what is left above an open keyboard.
  await open(page, { width: 412, height: 480 });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  const docked = page.locator(".m-edit-toolbar");
  await expect(docked).toBeVisible();
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);

  for (const [word, last] of [["Wort2", false], ["Wort5", true]] as const) {
    await selectSpan(page, word, word);
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(word);
    await expect(page.getByTestId("toolbar-code")).toBeVisible();
    await expect(page.getByTestId("toolbar-highlight")).toBeVisible();
    await expect(page.getByTestId("toolbar-link")).toBeVisible();
    expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
    if (last && process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("edit-dock-selection.png") });
  }
  // The new buttons act on the selection.
  await page.getByTestId("toolbar-code").click();
  await expect.poll(() => page.evaluate(async () => {
    const r = await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Lage.md", directory: "DATA" as never, encoding: "utf8" as never });
    return String(r.data).includes("`Wort5`");
  }), { timeout: 10_000 }).toBe(true);
  // Without a selection they leave the row again.
  await page.keyboard.press("End");
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);
});
