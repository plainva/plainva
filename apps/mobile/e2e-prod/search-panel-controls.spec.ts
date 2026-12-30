import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Every control of a note's find panel can be hit as itself, at every phone and tablet width, in reading and in
 * editing (finding 2026-12-29: on an iPhone 13 the close button lay over the right half of
 * "next", so a tap there closed the search instead of going to the next match).
 *
 * CodeMirror sets the close button absolutely in the panel's top right corner; the phone's touch optics made the
 * panel a wrapping row of 44 px controls that ran up to its right edge, under the close button. Which control won the
 * tap was the engine's choice (Chromium "next", WebKit the close button), so this judges the boxes, not a hit test:
 * no two controls overlap, and each lies whole inside the panel and the screen.
 */

const WIDTHS = [320, 360, 390, 412, 768];

async function openNote(page: Page) {
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async () => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    const text = "# Reader\n\n" + Array.from({ length: 30 }, (_, i) => `Paragraph ${i} with a needle in it.`).join("\n\n");
    await fs.writeFile({ path: "vault/Reader.md", data: text, directory: "DATA", encoding: "utf8", recursive: true });
  });
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20000 });
  const close = page.getByTestId("whats-new-close");
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.click();
  await page.locator(".m-swipe-front").filter({ has: page.getByText("Reader", { exact: true }) }).first().click();
  await expect(page.getByTestId("note-menu")).toBeVisible();
}

/** Pairs of controls whose boxes overlap, and controls not wholly inside the panel and the screen. */
const panelFaults = (page: Page) =>
  page.locator(".m-editor .cm-panel.cm-search").evaluate((panel) => {
    const name = (el: Element) => el.getAttribute("name") ?? el.tagName.toLowerCase();
    const controls = [...panel.querySelectorAll<HTMLElement>("input, button")]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0);
    const p = panel.getBoundingClientRect();
    const faults: string[] = [];
    controls.forEach(({ el, r }, i) => {
      if (r.left < p.left - 0.5 || r.right > p.right + 0.5 || r.top < p.top - 0.5 || r.bottom > p.bottom + 0.5) faults.push(`${name(el)} outside the panel`);
      if (r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5) faults.push(`${name(el)} outside the screen`);
      for (const { el: other, r: o } of controls.slice(i + 1)) {
        const w = Math.min(r.right, o.right) - Math.max(r.left, o.left);
        const h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
        if (w > 0.5 && h > 0.5) faults.push(`${name(el)} overlaps ${name(other)} by ${Math.round(w)}x${Math.round(h)}`);
      }
    });
    return { faults, controls: controls.map(({ el }) => name(el)) };
  });

for (const width of WIDTHS) {
  for (const mode of ["reading", "editing"] as const) {
    test(`the find panel's controls stand apart, at ${width} px, ${mode}`, async ({ page, context }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 844 });
      const sql = await installSqlBridge(context);
      await context.addInitScript(() => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" })));
      try {
        await openNote(page);
        // The note menu's Find opens the panel; in reading the editor is read-only, so it has no replace row.
        await page.getByTestId("note-menu").click();
        await page.locator(".m-sheet .m-row", { hasText: /^Find$/ }).click();
        const panel = page.locator(".m-editor .cm-panel.cm-search");
        await expect(panel).toBeVisible();
        if (mode === "editing") {
          // The pencil makes the text writable; the panel opened in reading stays as it was (Find is in the note menu,
          // which the editing bar does not carry, so the phone opens no panel with a replace row).
          await page.getByTestId("note-edit").click();
          await expect(page.locator(".m-editor .cm-content[contenteditable='true']")).toBeVisible();
        }
        await expect(panel).toBeVisible();
        const { faults, controls } = await panelFaults(page);
        // The panel is the one being judged: its field, next, previous and close are there in either mode.
        expect(controls).toEqual(expect.arrayContaining(["search", "next", "prev", "close"]));
        expect(faults).toEqual([]);
      } finally {
        await sql.close();
      }
    });
  }
}
