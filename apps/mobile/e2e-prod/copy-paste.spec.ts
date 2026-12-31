/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from "./clockedTest";
import { readVaultFile, waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Copy and paste on the phone give back the Markdown (issue #209), against the
 * production bundle: the reader's selection bar and the editor's own copy put
 * readable text and HTML on the clipboard, and a paste in Plainva gets the
 * Markdown of the passage back, character for character.
 *
 * Before: the selection bar wrote the readable text only, and a paste of it
 * came back without headings, links, tasks and indents.
 */
const NOTE = [
  "# Plan",
  "",
  "## Steps **now**",
  "",
  "- [ ] Call [[Anna|her]]",
  "  - Sub point with ==mark==",
  "    1. deeper",
  "- [x] Done",
  "",
  "END",
  "",
].join("\n");

async function open(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(() => {
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
  });
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (data) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: "vault/Copy.md", data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, NOTE);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: /^Copy/ }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toContainText("deeper", { timeout: 20_000 });
}

const doc = (page: Page) => page.evaluate(() => (document.querySelector(".m-editor .cm-content") as any).cmTile.root.view.state.doc.toString() as string);

/** Selects from the start of `from` to the end of `to` as the platform does after a long press; returns the selection in the source. */
async function selectText(page: Page, from: string, to: string) {
  await expect(async () => {
    await page.locator(".m-editor .cm-content").evaluate((el, [from, to]) => {
      const find = (text: string) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode, at = node.textContent?.indexOf(text) ?? -1;
          if (at >= 0) return { node, at };
        }
        throw new Error(`no "${text}"`);
      };
      const a = find(from), b = find(to);
      (el as HTMLElement).focus({ preventScroll: true });
      const range = document.createRange();
      range.setStart(a.node, a.at);
      range.setEnd(b.node, b.at + to.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    }, [from, to] as const);
    await expect(page.getByTestId("read-selection-bar")).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
  return page.evaluate(() => {
    const { from, to } = (document.querySelector(".m-editor .cm-content") as any).cmTile.root.view.state.selection.main;
    return { from: from as number, to: to as number };
  });
}

async function caretAtEnd(page: Page) {
  await page.evaluate(() => {
    const v = (document.querySelector(".m-editor .cm-content") as any).cmTile.root.view;
    v.focus();
    v.dispatch({ selection: { anchor: v.state.doc.length } });
  });
}

test("the reader's Copy, pasted while editing: the passage's Markdown, character for character", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the clipboard-write permission exists only in Chromium");
  await open(page);
  const sel = await selectText(page, "Steps", "deeper");
  expect(sel.to).toBeGreaterThan(sel.from);
  // Selected from the heading's first letter: the copy takes its hidden `## ` too (review 1, F9).
  expect(NOTE.slice(sel.from - 3, sel.from)).toBe("## ");
  const passage = NOTE.slice(sel.from - 3, sel.to);
  // The passage spans a heading, a task with a wiki link and a nested numbered list.
  expect(passage).toContain("- [ ] Call [[Anna|her]]");
  await page.getByTestId("read-selection-copy").click();
  // The bar writes the clipboard after the click; its message says the write is done.
  await expect(page.getByText("Copied", { exact: true })).toBeVisible();
  // Other programs get readable text, and the HTML.
  const plain = await page.evaluate(() => navigator.clipboard.readText());
  expect(plain).not.toContain("[[");
  expect(plain).toContain("her");

  // The pencil steps aside while a selection stands; the bar's Edit opens the note for writing.
  await page.getByTestId("read-selection-edit").click();
  await expect(page.locator('.m-editor .cm-content[contenteditable="true"]')).toBeVisible();
  await caretAtEnd(page);
  await page.keyboard.press("Control+v");
  await expect.poll(() => doc(page)).toBe(NOTE + passage);
  await expect.poll(() => readVaultFile(page, "Copy.md"), { timeout: 15_000 }).toBe(NOTE + passage);
});

test("copy and paste while editing, a selection that begins and ends inside a line", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "the clipboard-write permission exists only in Chromium");
  await open(page);
  await page.getByTestId("note-edit").click();
  await expect(page.locator('.m-editor .cm-content[contenteditable="true"]')).toBeVisible();
  const from = NOTE.indexOf("Call") + 2;
  const to = NOTE.indexOf("deeper") + 3;
  await page.evaluate(([a, b]) => {
    const v = (document.querySelector(".m-editor .cm-content") as any).cmTile.root.view;
    v.focus();
    v.dispatch({ selection: { anchor: a, head: b } });
  }, [from, to] as const);
  await page.keyboard.press("Control+c");
  await caretAtEnd(page);
  await page.keyboard.press("Control+v");
  await expect.poll(() => doc(page)).toBe(NOTE + NOTE.slice(from, to));
});
