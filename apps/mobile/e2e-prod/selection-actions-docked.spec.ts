import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Over a selection nothing of Plainva floats on the phone (GitHub issue 118,
 * Fassung A, confirmed 06.12. for the note screen as it is; mockup
 * docs/planning/mockups/Auswahl_Leisten_Telefon_2026-12-02.html in the
 * maintainer's workspace). The system's own selection menu stands above a
 * selection, the last lines below it; a floating bar had nowhere to go that
 * hit neither. While editing, the docked editing toolbar carries the formats
 * (code, highlight, link format and the AI join it while something is
 * selected); while reading, the reader's actions dock at the bottom in the
 * place and shape of the tab capsule, over the note's column, wrapping onto a
 * second row, and the pencil steps aside until the selection is gone. The
 * note keeps the bar's room free below its last line, so no selection is
 * ever under the bar (review of 07.12., H1, H2, M1, M2).
 *
 * This replaces the placement tests of the floating bars (below the selection,
 * clear of the handles, of the system's menu and of the docked toolbar; the
 * review cases G1–G4 of 02./03.12.): there is no floating bar left to place.
 */
const LINES = Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein Wort${i} hier.`);
const NOTE = "# Lage\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\n" + LINES.join("\n\n") + "\n\n![[Anhang]]\n\nSchlusswort steht ganz unten.\n";
const EMBED = "Eingebettet am Ende der Notiz.\n";
const AI = { enabled: true, providers: ["anthropic"], profiles: { balanced: { providerId: "anthropic", model: "m-1" } } };

type Rect = { x: number; y: number; width: number; height: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function open(page: Page, o: { size?: { width: number; height: number }; language?: string; ai?: boolean; file?: { path: string; data: string } } = {}) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(([language, ai]) => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language, motion: "off" }));
    if (ai) globalThis.localStorage.setItem("CapacitorStorage.ai", JSON.stringify(ai));
  }, [o.language ?? "en", o.ai ? AI : null] as const);
  if (o.size) await page.setViewportSize(o.size);
  await page.goto("/");
  await waitForVaultDirectory(page);
  const file = o.file ?? { path: "vault/Lage.md", data: NOTE };
  await page.evaluate(async ([file, embed]) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: file.path, data: file.data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
    await fs.writeFile({ path: "vault/Anhang.md", data: embed, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, [file, EMBED] as const);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  const title = file.path.replace(/^vault\//, "").replace(/\.md$/, "");
  await page.getByRole("button", { name: new RegExp(`^${title.replace(".", "\\.")}`) }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toBeVisible({ timeout: 20_000 });
}

/** Selects from the start of `from` to the end of `to` in the editor, as the platform would after a long press. */
function selectOnce(page: Page, from: string, to: string, press = false) {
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
  }, [from, to, press] as const);
}

/**
 * Selects as above and waits for the bar it raises. Right after a note opens,
 * its first frames still place the caret and the focus; a person never
 * selects that early, a test can. So the selection is made again until the
 * bar stands (or fails after ten seconds).
 */
async function selectSpan(page: Page, from: string, to: string, press = false, bar: string | null = "read-selection-bar") {
  if (!bar) return selectOnce(page, from, to, press);
  await expect(async () => {
    await selectOnce(page, from, to, press);
    await expect(page.getByTestId(bar)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
}

/** The selection's rectangle as it stands now. */
const selectionRect = (page: Page) => page.evaluate(() => {
  const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});

/** Lifts the selection as a person does: a tap into the text, on a line in view and clear of the bar. */
async function tapAway(page: Page) {
  const at = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="read-selection-bar"]')?.getBoundingClientRect();
    const limit = bar ? bar.top : innerHeight;
    for (const line of document.querySelectorAll(".m-editor .cm-line")) {
      const r = line.getBoundingClientRect();
      if (/^Zeile\d+ /.test(line.textContent ?? "") && r.top > 60 && r.bottom < limit - 4) return { x: r.left + 4, y: r.top + r.height / 2 };
    }
    return null;
  });
  expect(at, "a line in view to tap").not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
}

/**
 * Nothing of Plainva floats, the bar is fixed at the bottom edge (its distance
 * to the edge as its style says, unmoved by scrolling the note), every button
 * lies inside the bar and the window, and the bar covers no part of the
 * selection.
 */
async function expectDocked(page: Page, bar: ReturnType<Page["getByTestId"]>) {
  await expect(bar).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
  const geometry = () => bar.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      gap: innerHeight - box.bottom,
      expectedGap: parseFloat(getComputedStyle(el).bottom),
      buttonsInside: [...el.querySelectorAll("button")].every((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      }),
    };
  });
  const before = await geometry();
  expect(Math.abs(before.gap - before.expectedGap), "fixed at the bottom edge").toBeLessThanOrEqual(1);
  expect(before.buttonsInside, "every action visible without swiping").toBe(true);
  await expect.poll(async () => overlaps(await selectionRect(page), (await bar.boundingBox())!), { message: "the bar covers no part of the selection" }).toBe(false);
  return before.box;
}

test("reading: short, long-to-the-bottom and cell selections dock, the pencil steps aside and comes back, nothing covers a selection", async ({ page }) => {
  await open(page);
  const bar = page.getByTestId("read-selection-bar");
  const pencil = page.getByTestId("note-edit");
  const pencilShown = () => pencil.evaluate((el) => getComputedStyle(el).visibility !== "hidden");
  await expect(pencil).toBeVisible();

  // A line that would lie under the bar where it stands: the note scrolls it above.
  const under = await page.evaluate(() => {
    for (const line of document.querySelectorAll(".m-editor .cm-line")) {
      const r = line.getBoundingClientRect();
      if (/^Zeile\d+ /.test(line.textContent ?? "") && r.bottom > innerHeight - 70 && r.bottom < innerHeight - 20) return (line.textContent ?? "").split(" ")[3];
    }
    return null;
  });
  expect(under, "a line near the bottom edge").not.toBeNull();
  await selectSpan(page, under!, under!);
  await expectDocked(page, bar);
  await tapAway(page);

  await selectSpan(page, "Wort1", "Wort1");
  const box = await expectDocked(page, bar);
  for (const verb of ["read-selection-copy", "read-selection-all", "read-selection-edit"]) await expect(page.getByTestId(verb)).toBeVisible();
  // Out of sight and out of reach of keyboard and screen reader alike (F1).
  await expect(pencil).toBeHidden();
  // Scrolling the note moves nothing of the bar (fixed, not in the flow).
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop += 120; });
  expect(await bar.boundingBox()).toEqual(box);
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Wort1");

  await tapAway(page);
  await expect(bar).toHaveCount(0);
  await expect.poll(pencilShown).toBe(true);

  // A long selection down to the bottom edge, and one in the very last line.
  await selectSpan(page, "Zeile1", "Zeile8");
  await expectDocked(page, bar);
  await tapAway(page);
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-line").filter({ hasText: /^Zeile39 / })).toHaveCount(1);
  await selectSpan(page, "Wort39", "Wort39");
  await expectDocked(page, bar);
  await tapAway(page);
  // The very last line of the note: only the room kept free below it lets it rise above the bar.
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-line").filter({ hasText: /^Schlusswort/ })).toHaveCount(1);
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await selectSpan(page, "Schlusswort", "Schlusswort");
  await expectDocked(page, bar);
  await tapAway(page);
  // An embedded note at the end (drawn content).
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-content").getByText("Eingebettet am Ende")).toBeVisible();
  await selectSpan(page, "Eingebettet", "Eingebettet", true);
  await expectDocked(page, bar);
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Eingebettet");
  await tapAway(page);

  // A word in a table cell (drawn content): docked, copy only.
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = 0; });
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Brotlaib");
  await selectSpan(page, "Brotlaib", "Brotlaib", true);
  await expectDocked(page, bar);
  await expect(page.getByTestId("read-selection-edit")).toHaveCount(0);
});

test("reading with a keyboard: Select all (Ctrl+A, Cmd+A on iOS) in a table cell selects the whole note (F4)", async ({ page, browserName }) => {
  // The editor's "Mod" is Cmd on Apple devices: there Ctrl+A is no command of the editor.
  const mod = browserName === "webkit" ? "Meta" : "Control";
  await open(page);
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib");
  const b = (await cell.boundingBox())!;
  await page.mouse.dblclick(b.x + 10, b.y + b.height / 2);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");
  await page.keyboard.down(mod);
  await page.waitForTimeout(150);
  await page.keyboard.press("a");
  await page.keyboard.up(mod);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()).length)).toBeGreaterThan(300);
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
});

test("reading in landscape: a selection in the first line is not under the bar", async ({ page }) => {
  await open(page, { size: { width: 839, height: 412 } });
  await selectSpan(page, "Zeile0", "Zeile0");
  await expectDocked(page, page.getByTestId("read-selection-bar"));
});

test("reading: a source selection the editor no longer holds takes the bar with it (blur, script)", async ({ page }) => {
  await open(page);
  const bar = page.getByTestId("read-selection-bar");
  // The editor loses the focus: its selection is no longer shown, nor the bar.
  await selectSpan(page, "Wort2", "Wort2");
  await expect(bar).toBeVisible();
  await page.locator(".m-editor .cm-content").evaluate((el) => (el as HTMLElement).blur());
  await expect(bar).toHaveCount(0);
  // A script takes the selection away entirely (F3): bar gone, pencil back.
  await selectSpan(page, "Wort4", "Wort4");
  await expect(bar).toBeVisible();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("note-edit")).toBeVisible();
});

for (const width of [320, 375, 390, 412]) {
  for (const language of ["en", "de", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"]) {
    test(`reading at ${width}px in ${language}: every action is visible without swiping`, async ({ page }, testInfo) => {
      await open(page, { size: { width, height: 800 }, language, ai: true });
      await selectSpan(page, "Wort1", "Wort1");
      const bar = page.getByTestId("read-selection-bar");
      await expectDocked(page, bar);
      await expect(page.getByTestId("read-selection-edit")).toBeVisible();
      await expect(page.getByTestId("read-selection-ai")).toBeVisible();
      const seen = await bar.evaluate((el) => {
        const tops = [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).sort((a, b) => a.top - b.top);
        let rows = 0, rowTop = -Infinity;
        for (const box of tops) if (box.top - rowTop > box.height / 2) { rows++; rowTop = box.top; }
        return { rows, compact: el.hasAttribute("data-compact") };
      });
      expect(seen.rows).toBeLessThanOrEqual(2);
      console.log(`DOCK ${width} ${language} rows=${seen.rows} compact=${seen.compact}`);
      if (["en", "de", "pl"].includes(language) && process.env.PLAINVA_EVIDENCE) {
        await page.screenshot({ path: testInfo.outputPath(`read-dock-${width}-${language}.png`) });
      }
    });
  }
}

test("on a tablet the bar stands over the note's column only, not over the rail", async ({ page }, testInfo) => {
  await open(page, { size: { width: 1180, height: 820 } });
  await selectSpan(page, "Wort1", "Wort1");
  const bar = page.getByTestId("read-selection-bar");
  const box = await expectDocked(page, bar);
  const column = (await page.locator(".m-page--note").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(column.x);
  expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width + 0.5);
  const rail = page.locator(".m-tabbar--rail");
  if (await rail.count()) expect(overlaps(box, (await rail.boundingBox())!), "the rail stays free").toBe(false);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath("read-dock-tablet.png") });
});

test("editing with the keyboard open: nothing floats, the docked toolbar carries the formats and the AI while something is selected", async ({ page }) => {
  // A keyboard-sized room: what is left above an open keyboard.
  await open(page, { size: { width: 412, height: 480 }, ai: true });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  await expect(page.locator(".m-edit-toolbar")).toBeVisible();
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);
  await expect(page.getByTestId("selection-ai")).toHaveCount(0);

  await selectSpan(page, "Wort5", "Wort5", false, null);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Wort5");
  for (const id of ["toolbar-code", "toolbar-highlight", "toolbar-link", "selection-ai"]) await expect(page.getByTestId(id)).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("edit-dock-selection.png") });
  await page.getByTestId("toolbar-code").click();
  await expect.poll(() => page.evaluate(async () => {
    const r = await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Lage.md", directory: "DATA" as never, encoding: "utf8" as never });
    return String(r.data).includes("`Wort5`");
  }), { timeout: 10_000 }).toBe(true);
  await page.keyboard.press("End");
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);
  await expect(page.getByTestId("selection-ai")).toHaveCount(0);
});

test("editing a plain text file: the AI over a selection is still there, in a bar of its own (F7)", async ({ page }) => {
  await open(page, { ai: true, file: { path: "vault/Liste.txt", data: "erste Zeile\nzweite Zeile\n" } });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  await expect(page.locator(".m-edit-toolbar")).toHaveCount(0);
  await selectSpan(page, "zweite", "zweite", false, "text-selection-bar");
  const bar = page.getByTestId("text-selection-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId("selection-ai")).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
});
