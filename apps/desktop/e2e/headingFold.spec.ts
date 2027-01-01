import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { HeadingFoldProbeWindow } from "./fixtures/headingFoldProbe";

/**
 * The fold arrow at a heading (issue #242), in Chromium and, through
 * playwright.webkit.config.ts, in WebKit with a touch screen: it stands after
 * every top-level heading with something under it, a tap folds the section up
 * to the next heading of the same or a higher level, the text never changes,
 * the phone gets a hit area of 44 px, and a jump into a folded section opens it.
 */
async function loadProbe(page: Page) {
  await page.route("**/__heading_fold", route => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%}#host{height:760px;width:100%;}</style>
    </head><body><div id="host"></div><script type="module">
    import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
    await import('/e2e/fixtures/headingFoldProbe.ts');</script></body></html>` }));
  await openProbePage(page, "/__heading_fold", () => !!(window as HeadingFoldProbeWindow).headingFoldProbe);
}

for (const shell of ["desktop", "mobile"] as const) {
  test(`${shell}: a heading's arrow folds its section and opens it again, the note unchanged`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await loadProbe(page);
    await page.evaluate(s => (window as HeadingFoldProbeWindow).headingFoldProbe.mount(s), shell);
    const before = await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.text());
    const editor = page.locator(".cm-content");
    // Project, Plan, Notes, Last, Archive — the fenced `# not a heading` and the empty section have none.
    const arrows = editor.locator(".cm-md-heading-fold");
    await expect(arrows).toHaveCount(5);
    await expect(editor.getByText("Hidden plan line")).toBeVisible();

    const plan = arrows.nth(1);
    await plan.click();
    await expect(plan).toHaveAttribute("aria-expanded", "false");
    await expect(editor.getByText("Hidden plan line")).toHaveCount(0);
    await expect(editor.getByText("Notes line")).toBeVisible();
    expect(await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.text())).toBe(before);

    await plan.click();
    await expect(plan).toHaveAttribute("aria-expanded", "true");
    await expect(editor.getByText("Hidden plan line")).toBeVisible();

    // A level-1 section folds everything down to the next level-1 heading.
    await arrows.first().click();
    await expect(editor.getByText("Notes line")).toHaveCount(0);
    await expect(editor.getByText("Archive line")).toBeVisible();
    // A jump to a heading inside it opens it.
    await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.jump(10));
    await expect(editor.getByText("Notes line")).toBeVisible();
    expect(await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.folds())).toEqual([]);
    expect(await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.text())).toBe(before);
    expect(errors).toEqual([]);
  });
}

test("mobile: the arrow's hit area is a finger's 44 px without growing the heading's line", async ({ page }) => {
  await loadProbe(page);
  await page.evaluate(() => (window as HeadingFoldProbeWindow).headingFoldProbe.mount("mobile"));
  const arrow = page.locator(".cm-md-heading-fold").nth(1);
  const box = await arrow.boundingBox();
  expect(box).not.toBeNull();
  const hit = await arrow.evaluate((el) => {
    const after = getComputedStyle(el, "::after");
    const glyph = el.getBoundingClientRect();
    const inset = -parseFloat(after.top);
    return { width: glyph.width + 2 * inset, height: glyph.height + 2 * inset };
  });
  expect(hit.width).toBeGreaterThanOrEqual(44);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  // A press 18 px beside the glyph still meets the arrow.
  const cx = box!.x + box!.width / 2, cy = box!.y + box!.height / 2;
  const reached = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest(".cm-md-heading-fold") !== null, [cx + 18, cy]);
  expect(reached).toBe(true);
  // The line keeps its height: a heading with the arrow is as tall as one of its level without.
  const withArrow = await page.locator(".cm-line").filter({ hasText: /^Notes$/ }).boundingBox();
  const without = await page.locator(".cm-line").filter({ hasText: /^Empty$/ }).boundingBox();
  expect(withArrow).not.toBeNull();
  expect(without).not.toBeNull();
  expect(Math.abs(withArrow!.height - without!.height)).toBeLessThanOrEqual(1);
});
