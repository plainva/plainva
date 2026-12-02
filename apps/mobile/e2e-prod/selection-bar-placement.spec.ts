import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Where Plainva's bar stands over a selection on the phone (GitHub issue 118,
 * Android 0.9.0, report of 26.11.): while editing, Android's own selection
 * menu lay over Plainva's formatting bar and hid it. The platform's menu (the
 * Android text toolbar, the iOS callout) stands above a selection, so
 * Plainva's bars — the formatting bar while editing, the reader's bar while
 * reading — stand below it, past the selection handles.
 */
const NOTE = "# Lage\n\nErste Zeile mit einem Zielwort darin.\n\nZweite Zeile bleibt stehen.\n\nDritte Zeile.\n";
const CLEARANCE = 28;

async function wordBox(page: Page, word: string) {
  return page.locator(".m-editor .cm-content").evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, from = node.textContent?.indexOf(w) ?? -1;
      if (from < 0) continue;
      const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + w.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, bottom: box.bottom };
    }
    throw new Error(`no text "${w}"`);
  }, word);
}

test("the selection bars stand below the selection, where the system's menu does not cover them", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Lage.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Lage / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zielwort", { timeout: 20_000 });

  // Reading.
  let word = await wordBox(page, "Zielwort");
  await page.mouse.dblclick(word.x, word.y);
  const readBar = page.getByTestId("read-selection-bar");
  await expect(readBar).toBeVisible();
  await expect.poll(async () => (await readBar.boundingBox())!.y).toBeGreaterThanOrEqual(word.bottom + CLEARANCE);

  // Editing.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  word = await wordBox(page, "Zielwort");
  await page.mouse.dblclick(word.x, word.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Zielwort");
  const formatBar = page.locator(".pv-seltoolbar[role=toolbar]").filter({ hasNot: page.getByTestId("read-selection-copy") });
  await expect(formatBar).toBeVisible();
  await expect.poll(async () => (await formatBar.boundingBox())!.y).toBeGreaterThanOrEqual(word.bottom + CLEARANCE);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("selection-bar-edit-mobile.png") });
});

/**
 * Below the selection, but never over a bar docked at the bottom (review of
 * 02.12., G1): with the keyboard open the room is short, and a selection in
 * the last lines above the docked editing toolbar put the formatting bar over
 * ten of its buttons. The floating bar takes the room above the docked one.
 */
test("the formatting bar never covers the docked editing toolbar, in any of the lines above it", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  // A keyboard-sized room: what is left above an open keyboard.
  await page.setViewportSize({ width: 412, height: 480 });
  const note = "# Band\n\n" + Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein paar Worte.`).join("\n\n") + "\n";
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (data) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Band.md", data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, note);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Band / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zeile0", { timeout: 20_000 });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  const docked = page.locator(".m-edit-toolbar");
  await expect(docked).toBeVisible();
  const dockedTop = (await docked.boundingBox())!.y;
  const formatBar = page.locator(".pv-seltoolbar[role=toolbar]");
  // The same word, scrolled to each height of the band above the docked
  // toolbar (where a bar below the selection would reach it), then selected
  // in place: a tap would first move the caret, and the editor scrolls a
  // caret that close to the docked toolbar out of its way.
  for (let target = Math.round(dockedTop) - 110; target <= Math.round(dockedTop) - 10; target += 15) {
    const placed = await page.locator(".m-editor .cm-content").evaluate((el, target) => {
      const scroller = el.closest(".cm-scroller") as HTMLElement;
      const word = () => {
        const line = [...el.querySelectorAll(".cm-line")].find((l) => l.textContent?.startsWith("Zeile10 "))!;
        const node = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!;
        const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, "Zeile10".length);
        return range;
      };
      scroller.scrollTop += word().getBoundingClientRect().bottom - target;
      (el as HTMLElement).focus({ preventScroll: true });
      const range = word();
      window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
      return Math.round(range.getBoundingClientRect().bottom);
    }, target);
    if (placed > target + 1) break; // the note cannot scroll further
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Zeile10");
    await expect(formatBar).toBeVisible();
    await expect.poll(async () => {
      const b = (await formatBar.boundingBox())!, d = (await docked.boundingBox())!;
      const overlap = b.y < d.y + d.height && b.y + b.height > d.y && b.x < d.x + d.width && b.x + b.width > d.x;
      const inside = b.y >= 0 && b.y + b.height <= 480 && b.x >= 0 && b.x + b.width <= 412;
      return { overlap, inside };
    }, { message: `word ending at ${placed}` }).toEqual({ overlap: false, inside: true });
  }
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("selection-bar-docked-mobile.png") });
});

/**
 * The bar's place over every kind of selection in the reader (review of
 * 02.12., G2–G4): below the LAST line of a selection over several lines, in
 * the text and over two rows of a table; gone while the selection is scrolled
 * out of view; at the bottom of the screen above the room the system's menu
 * takes over the selection, not on it; and for a whole line with its break,
 * below that line, not the next one.
 */
test("the reader's bar follows the last line, leaves room for the system's menu and goes with the selection", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  const note = "# Lagen\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n| Milchkanne | 2 |\n\n" + Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein paar Worte.`).join("\n\n") + "\n";
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (data) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Lagen.md", data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, note);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Lagen / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("Zeile0", { timeout: 20_000 });
  const bar = page.getByTestId("read-selection-bar");
  const barBox = async () => (await bar.boundingBox())!;

  /** Selects from the start of one text to the end of another (or to an offset), returns the boxes of both ends' lines. */
  const selectSpan = (from: string, to: string, opts: { press?: boolean; endAtNextLineStart?: boolean; scrollTo?: number } = {}) =>
    page.locator(".m-editor .cm-content").evaluate((el, [from, to, opts]) => {
      const find = (text: string) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode, at = node.textContent?.indexOf(text) ?? -1;
          if (at >= 0 && !/\d/.test(node.textContent![at + text.length] ?? "")) return { node, at };
        }
        throw new Error(`no "${text}"`);
      };
      const a = find(from);
      if (opts.scrollTo !== undefined) {
        const scroller = el.closest(".cm-scroller") as HTMLElement;
        const probe = document.createRange(); probe.setStart(a.node, a.at); probe.setEnd(a.node, a.at + from.length);
        scroller.scrollTop += probe.getBoundingClientRect().bottom - opts.scrollTo;
      }
      const b = find(to);
      if (opts.press) a.node.parentElement!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      else (el as HTMLElement).focus({ preventScroll: true });
      const range = document.createRange();
      range.setStart(a.node, a.at);
      if (opts.endAtNextLineStart) {
        // The start of the line after the one that holds `to`.
        const line = (b.node.parentElement as HTMLElement).closest(".cm-line")!;
        const next = line.nextElementSibling!;
        range.setStart(a.node, 0);
        range.setEnd(next, 0);
      } else range.setEnd(b.node, b.at + to.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      const box = (node: Node, at: number, len: number) => { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + len); const x = r.getBoundingClientRect(); return { top: x.top, bottom: x.bottom }; };
      return { first: box(a.node, a.at, from.length), last: box(b.node, b.at, to.length) };
    }, [from, to, opts] as const);

  // G3: several lines of text — below the last one.
  // Placed high enough that the bar fits below on any phone's height.
  let span = await selectSpan("Zeile3", "Zeile5", { scrollTo: 200 });
  await expect(bar).toBeVisible();
  await expect.poll(async () => (await barBox()).y).toBeGreaterThanOrEqual(span.last.bottom + 28);

  // G3: over two rows of a table — below the second row.
  span = await selectSpan("Brotlaib", "Milchkanne", { press: true });
  await expect(bar).toBeVisible();
  await expect.poll(async () => (await barBox()).y).toBeGreaterThanOrEqual(span.last.bottom + 28);

  // G4: a whole line with its break — below that line, not the next one.
  span = await selectSpan("Zeile7", "Zeile7", { endAtNextLineStart: true, scrollTo: 200 });
  await expect(bar).toBeVisible();
  await expect.poll(async () => {
    const y = (await barBox()).y;
    return y >= span.last.bottom + 28 && y <= span.last.bottom + 28 + 12;
  }).toBe(true);

  // G3: scrolled out of view, the bar goes; back in view, it comes back.
  span = await selectSpan("Zeile9", "Zeile9", { scrollTo: 200 });
  await expect(bar).toBeVisible();
  const scroller = page.locator(".m-editor .cm-scroller");
  await scroller.evaluate((el, by) => { el.scrollTop += by; }, Math.round(span.last.bottom) + 200);
  await expect(bar).toBeHidden();
  await scroller.evaluate((el, by) => { el.scrollTop -= by; }, Math.round(span.last.bottom) + 200);
  await expect(bar).toBeVisible();

  // G2: at the bottom of the screen there is no room below: the bar stands
  // above the room the system's menu takes over the selection.
  const viewport = page.viewportSize()!;
  // CodeMirror draws what is near the view: bring the line into it first.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await scroller.evaluate((el) => { el.scrollTop += 700; });
  await expect(page.locator(".m-editor .cm-line").filter({ hasText: /^Zeile20 / })).toHaveCount(1);
  span = await selectSpan("Zeile20", "Zeile20", { scrollTo: viewport.height - 30 });
  await expect(bar).toBeVisible();
  await expect.poll(async () => {
    const b = await barBox();
    return b.y + b.height <= span.first.top - 56;
  }).toBe(true);
});
