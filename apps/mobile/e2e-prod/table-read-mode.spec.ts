import { test, expect } from "./clockedTest";
import { leaveApp, readVaultFile, waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * A table in read mode (GitHub issue 118, plan Rückmeldungen 05.11., P5). On
 * Android a long press in a cell opened "Edit table" instead of selecting
 * text, and after Back the table stood there as raw Markdown. In read mode the
 * press now stays the system's: no sheet, and a selection in the table leaves
 * it rendered. While editing, the same press still opens the sheet.
 */
const NOTE = "# Preise\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n";

test("a long press in a table cell in read mode selects text and the table stays a table", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Preise.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Preise / }).first().click();

  const table = page.locator(".cm-md-table");
  const cell = table.locator("tbody td").first();
  await expect(cell).toHaveText("Brot", { timeout: 20_000 });
  await expect(page.getByTestId("note-edit")).toBeVisible();

  // The long press: the WebView fires `contextmenu` on the cell.
  const prevented = await cell.evaluate((el) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented, "the press stays with the system").toBe(false);
  // And the system selects the word: a selection inside the table.
  await cell.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForTimeout(500);
  await expect(page.getByText("Edit table", { exact: true })).toHaveCount(0);
  await expect(table).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("| Brot |");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("table-read-mode-mobile.png") });

  // Positive control: while editing, the same press opens the table sheet.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.getByTestId("note-edit").click();
  await expect(table.locator("tbody td").first()).toHaveText("Brot");
  await table.locator("tbody td").first().dispatchEvent("contextmenu", { button: 2 });
  await expect(page.getByText("Edit table", { exact: true })).toBeVisible();
});

/**
 * Copying what was selected in drawn content (GitHub issue 118, 26.11.,
 * Android 0.9.0). The selection in a table cell worked, but no menu with Copy
 * came: the reader cancels the system's own callout (it brings its own bar),
 * and its bar only knew CodeMirror's selection, which a selection inside a
 * drawn widget never becomes. The same holds for every widget the reader
 * draws: a table cell, an embedded note.
 */
const DRAWN = "# Drawn\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\n![[Embedded]]\n\nEnde\n";
const EMBEDDED = "Eingebettetes Wort steht hier.\n";

async function selectWord(page: import("@playwright/test").Page, scope: import("@playwright/test").Locator, word: string) {
  const point = await scope.evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, from = node.textContent?.indexOf(w) ?? -1;
      if (from < 0) continue;
      const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + w.length);
      const box = range.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    throw new Error(`no text "${w}" in the drawn content`);
  }, word);
  await page.mouse.dblclick(point.x, point.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(word);
}

test("a selection in drawn content in read mode can be copied (table cell, embedded note)", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  // What the reader hands the clipboard, recorded the same way in every
  // engine (WebKit grants no clipboard permission to a test).
  await page.addInitScript(() => {
    const copied: string[] = [];
    (globalThis as { copiedTexts?: string[] }).copiedTexts = copied;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
  });
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async ([drawn, embedded]) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Drawn.md", data: drawn, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
    await fs.writeFile({ path: "vault/Embedded.md", data: embedded, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, [DRAWN, EMBEDDED]);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Drawn / }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("note-edit")).toBeVisible();

  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib", { timeout: 20_000 });
  await selectWord(page, cell, "Brotlaib");
  // It stays selected: CodeMirror's next update does not write over it.
  await page.waitForTimeout(300);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");
  // The reader keeps cancelling the system callout (its own bar stands in),
  // so its bar must be there — with Copy.
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Brotlaib");
  // The table stays drawn, the note stays in read mode.
  await expect(page.locator(".cm-md-table")).toHaveCount(1);
  await expect(page.locator(".m-editor .cm-content")).not.toContainText("| Brotlaib |");
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("table-read-copy-mobile.png") });

  // A selection that is gone takes its bar with it.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(page.getByTestId("read-selection-bar")).toHaveCount(0);

  // The same for an embedded note: drawn by a widget, not CodeMirror's text.
  // A tap on it opens the note, so here the press is the long one: down, no
  // click, and the platform selects the word under it.
  const embed = page.locator(".m-editor .cm-content").getByText("Eingebettetes Wort", { exact: false }).first();
  await expect(embed).toBeVisible({ timeout: 20_000 });
  await embed.evaluate((el) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode()!;
    const from = node.textContent!.indexOf("Eingebettetes");
    const range = document.createRange(); range.setStart(node, from); range.setEnd(node, from + "Eingebettetes".length);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
  });
  await page.waitForTimeout(300);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Eingebettetes");
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Eingebettetes");
});

/**
 * The follow-ups of the review of 02.12. (issue 118): a selection over drawn
 * content that the note's change takes away takes its bar with it (F1); a
 * formula copies what it shows, not its MathML twice (F2); a selection from a
 * cell into the text after it gets the bar too (F3); and a bar over drawn
 * content offers only what has a source range to act on.
 */
const FOLLOW = "# Follow\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\nFormel $x^2+y$ steht hier.\n\nEnde der Notiz\n";

async function pressAndSelect(page: import("@playwright/test").Page, from: { selector: string; text: string }, to: { selector: string; text: string; end?: boolean }) {
  await page.evaluate(([a, b]) => {
    const find = (selector: string, text: string) => {
      for (const el of document.querySelectorAll(selector)) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode, at = node.textContent?.indexOf(text) ?? -1;
          if (at >= 0) return { node, at };
        }
      }
      throw new Error(`no "${text}" in ${selector}`);
    };
    const start = find(a.selector, a.text), end = find(b.selector, b.text);
    // The long press: down on the start, no click, then the platform selects.
    start.node.parentElement!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    const range = document.createRange();
    range.setStart(start.node, start.at);
    range.setEnd(end.node, end.at + b.text.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
  }, [from, to] as const);
}

test("a bar over drawn content follows the note, copies what is shown and reaches past the widget", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Follow.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, FOLLOW);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Follow / }).first().click();
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib", { timeout: 20_000 });
  await expect(page.locator(".m-editor .katex-html")).toBeVisible();
  const bar = page.getByTestId("read-selection-bar");
  const copied = () => page.evaluate(() => navigator.clipboard.readText());

  // Over drawn content: copy and select all, nothing that needs a source range.
  await selectWord(page, cell, "Brotlaib");
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("read-selection-copy")).toBeVisible();
  await expect(page.getByTestId("read-selection-edit")).toHaveCount(0);

  // F1: the note changes from outside, the table is rebuilt, the selection is gone — and the bar with it.
  await page.evaluate(async () => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    const read = await fs.readFile({ path: "vault/Follow.md", directory: "DATA" as never, encoding: "utf8" as never });
    await fs.writeFile({ path: "vault/Follow.md", data: String(read.data).replace("| Brotlaib | 3 |", "| Brotlaib | 4 |"), directory: "DATA" as never, encoding: "utf8" as never });
    window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path: "Follow.md" } }));
  });
  await expect(page.locator(".cm-md-table tbody td").nth(1)).toHaveText("4");
  await expect(bar).toHaveCount(0);

  // F2: a formula copies what it shows.
  await pressAndSelect(page, { selector: ".m-editor .katex-html", text: "x" }, { selector: ".m-editor .katex-html", text: "y" });
  await expect(bar).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(async () => (await copied()).replace(/\s+/g, "")).toBe("x2+y");

  // F3: from a cell into the text after the table.
  await pressAndSelect(page, { selector: ".cm-md-table tbody td", text: "Brotlaib" }, { selector: ".m-editor .cm-line", text: "Ende" });
  await expect(bar).toBeVisible();
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(copied).toContain("Brotlaib");
  expect(await copied()).toContain("Ende");
  expect(await copied()).not.toContain("|");
});

/**
 * Review of the follow-up, 03.12.: with a hardware keyboard, pressing Ctrl
 * alone took a selection in a cell away, and Ctrl+C then copied nothing (H1);
 * and a selection from a cell into indented code copied its white space
 * otherwise than the screen shows it (point 3).
 */
const SPACES = "# Spaces\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\nEnde  mit   drei   Lücken\n\n```\n    eingerückt\n```\n\nSchluss\n";

test("Ctrl+C copies a selection in a cell, and a mixed selection copies its white space as shown", async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Spaces.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, SPACES);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Spaces / }).first().click();
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib", { timeout: 20_000 });

  // H1: the real key sequence, Ctrl down first.
  await page.evaluate(() => {
    (globalThis as { copyEvents?: string[] }).copyEvents = [];
    document.addEventListener("copy", () => (globalThis as { copyEvents?: string[] }).copyEvents!.push(String(window.getSelection())));
  });
  await selectWord(page, cell, "Brotlaib");
  await page.keyboard.down("Control");
  // Held as a person holds it: longer than the editor needs to answer a focus change.
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");
  await page.keyboard.press("c");
  await page.keyboard.up("Control");
  await expect.poll(() => page.evaluate(() => (globalThis as { copyEvents?: string[] }).copyEvents)).toEqual(["Brotlaib"]);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");

  // Point 3: from the cell into the indented code line.
  await pressAndSelect(page, { selector: ".cm-md-table tbody td", text: "Brotlaib" }, { selector: ".m-editor .cm-line", text: "    eingerückt" });
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
  // What the screen shows, line by line: each block's rendered text.
  const shown = await page.evaluate(() => {
    const blocks = [...document.querySelector(".m-editor .cm-content")!.children] as HTMLElement[];
    const from = blocks.findIndex((b) => b.querySelector(".cm-md-table"));
    const to = blocks.findIndex((b) => b.textContent === "    eingerückt");
    return blocks.slice(from + 1, to + 1).map((b) => b.innerText.replace(/\n$/, ""));
  });
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(["Brotlaib\t3", ...shown].join("\n"));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Ende  mit   drei   Lücken\n");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("\n    eingerückt");
});

/**
 * The open cell field while editing (GitHub issue 118, 07.12.2026). On Linux a
 * right-click in it closed the field under the system's menu; the desktop now
 * holds the blur that menu causes (lib/systemMenuFocus.ts, installed by both
 * shells). The phone has no right-click: a long press in the field sends
 * `contextmenu`, the system selects and offers its menu, and that menu takes
 * no focus — the reporter confirmed it works on Android. This holds it as it
 * is: field, selection and text stay, no table sheet; and what was typed is
 * written when the app goes right after the press.
 */
async function openCellField(page: import("@playwright/test").Page) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (note) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Preise.md", data: note, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Preise / }).first().click();
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Brot", { timeout: 20_000 });
  await page.getByTestId("note-edit").click();
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brot");
  await cell.click();
  const field = cell.locator("textarea.cm-md-table-input");
  await expect(field).toBeFocused();
  await page.keyboard.type("Vollkornbrot");
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 8));
  return field;
}

/** The long press: a touch that stays, the WebView's `contextmenu`; the system's menu takes no focus. */
const longPress = (field: import("@playwright/test").Locator) => field.evaluate((el: HTMLTextAreaElement) => {
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
});

test("while editing, a long press in an open cell field stays the system's: field, selection and text stay", async ({ page }) => {
  const field = await openCellField(page);
  await longPress(field);
  await page.waitForTimeout(300);
  await expect(field).toBeFocused();
  expect(await field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.value])).toEqual([0, 8, "Vollkornbrot"]);
  await expect(page.getByText("Edit table", { exact: true })).toHaveCount(0);
  // The edit goes on, and Enter writes it.
  await page.keyboard.type("Roggen");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Roggenbrot");
});

test("the app going right after a long press in the cell field writes what was typed", async ({ page }) => {
  const field = await openCellField(page);
  await longPress(field);
  // Android takes the WebView's focus as the app goes: a blur with the field still active.
  await field.evaluate((el) => el.dispatchEvent(new FocusEvent("blur")));
  await leaveApp(page);
  await expect.poll(() => readVaultFile(page, "Preise.md"), { timeout: 10_000 }).toContain("| Vollkornbrot | 3 |");
});

test("the app itself holds the blur a system menu causes in an open cell field (the guard is installed at start)", async ({ page }) => {
  // A menu that takes the focus as it opens (the desktop's on Linux; on the
  // phone a system sheet over the app would): the blur comes right after the
  // press while the field stays the active element. Without the guard the
  // field would close here (lib/systemMenuFocus.ts, installed in main.tsx).
  const field = await openCellField(page);
  await field.evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new FocusEvent("blur"));
  });
  await expect(field).toHaveCount(1);
  expect(await field.inputValue()).toBe("Vollkornbrot");
  await field.evaluate((el) => {
    window.dispatchEvent(new FocusEvent("focus"));
    el.dispatchEvent(new FocusEvent("focus"));
  });
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Vollkornbrot");
});
