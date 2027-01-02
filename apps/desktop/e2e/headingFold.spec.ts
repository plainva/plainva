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

/**
 * What is typed at the visible end of a folded heading lands on the heading
 * (review 2026-12-31, F1): a click or tap right of the line, End, and a click
 * just behind the heading's text all put the caret there, never at the end of
 * the hidden section — which here ends behind a code fence, so a letter there
 * would have opened a fence that never closes.
 */
for (const how of ["lineEnd", "endKey", "afterText"] as const) {
  test(`typing at the end of a folded heading lands on it (${how})`, async ({ page }, testInfo) => {
    const touch = !!testInfo.project.use.hasTouch;
    // On a touch screen the arrow's 44 px hit area reaches over the heading's last letters: a tap there folds or opens, by design.
    test.skip(touch && how === "afterText", "the arrow's hit area");
    await loadProbe(page);
    const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
    await probe("mount", touch ? "mobile" : "desktop");
    const before = (await probe("text")) as string;
    const editor = page.locator(".cm-content");
    const arrow = editor.locator(".cm-md-heading-fold").nth(1);
    if (touch) await arrow.tap(); else await arrow.click();
    await expect(editor.getByText("Hidden plan line")).toHaveCount(0);
    const line = page.locator(".cm-line").nth(3);
    const box = (await line.boundingBox())!;
    if (how === "lineEnd") {
      if (touch) await page.touchscreen.tap(box.x + box.width - 4, box.y + box.height / 2);
      else await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
    } else if (how === "endKey") {
      await probe("caretTo", await probe("lineFrom", 4));
      await page.keyboard.press("End");
    } else {
      const at = await line.evaluate((el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let last: Text | null = null;
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? "").includes("Plan")) last = n as Text;
        const range = document.createRange();
        range.setStart(last!, last!.length - 1);
        range.setEnd(last!, last!.length);
        const r = range.getBoundingClientRect();
        return { x: r.right + 2, y: r.top + r.height / 2 };
      });
      if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.type("X");
    expect(await probe("text")).toBe(before.replace("## Plan\n", "## PlanX\n"));
    expect(await probe("folds")).toHaveLength(1);
  });
}

/**
 * A selection that is not empty keeps its ends (second review, H2): from the
 * line under a folded section, Shift-Left selects the line break only, and
 * Backspace deletes just that; Shift-End on the folded heading selects its
 * own text, and what is typed replaces only that.
 */
test("Shift-Left from the line under a folded section, then Backspace, deletes the line break only", async ({ page }, testInfo) => {
  const touch = !!testInfo.project.use.hasTouch;
  await loadProbe(page);
  const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
  await probe("mount", touch ? "mobile" : "desktop");
  const before = (await probe("text")) as string;
  const editor = page.locator(".cm-content");
  const arrow = editor.locator(".cm-md-heading-fold").nth(1);
  if (touch) await arrow.tap(); else await arrow.click();
  const [[, end]] = (await probe("folds")) as Array<[number, number]>;
  await probe("caretTo", end + 1);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Backspace");
  expect(await probe("text")).toBe(before.slice(0, end) + before.slice(end + 1));
});

test("Shift-End on a folded heading selects its text only, and typing keeps the hidden section", async ({ page }, testInfo) => {
  const touch = !!testInfo.project.use.hasTouch;
  await loadProbe(page);
  const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
  await probe("mount", touch ? "mobile" : "desktop");
  const before = (await probe("text")) as string;
  const editor = page.locator(".cm-content");
  const arrow = editor.locator(".cm-md-heading-fold").nth(1);
  if (touch) await arrow.tap(); else await arrow.click();
  await probe("caretTo", await probe("lineFrom", 4));
  await page.keyboard.press("Shift+End");
  await page.keyboard.type("Y");
  expect(await probe("text")).toBe(before.replace("## Plan\n", "Y\n"));
  expect(await probe("folds")).toHaveLength(1);
});

/**
 * A selection from the end of a folded heading over its placeholder (third
 * review of the fold caret, N4): Shift-Right there takes the hidden section
 * with it, and Backspace deletes it. That is the selection doing what it
 * shows, as in other editors — only while the placeholder is drawn selected.
 * Desktop: CodeMirror draws the selection; touch: the platform draws it
 * natively. Both must mark the placeholder.
 */
for (const touchInChromium of [false, true]) {
  test.describe(touchInChromium ? "with a touch screen" : "as configured", () => {
    if (touchInChromium) test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });
    test("Shift-Right from the end of a folded heading marks the placeholder as selected, and Backspace deletes what it marked", async ({ page, browserName }, testInfo) => {
      const touch = touchInChromium || !!testInfo.project.use.hasTouch;
      test.skip(touchInChromium && browserName !== "chromium", "the WebKit run has a touch screen already");
      await loadProbe(page);
      const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
      await probe("mount", touch ? "mobile" : "desktop");
      const before = (await probe("text")) as string;
      const editor = page.locator(".cm-content");
      const arrow = editor.locator(".cm-md-heading-fold").nth(1);
      if (touch) await arrow.tap(); else await arrow.click();
      const [[from, to]] = (await probe("folds")) as Array<[number, number]>;
      await probe("caretTo", await probe("lineFrom", 4));
      await page.keyboard.press("End");
      expect(await probe("head")).toBe(from);
      const placeholder = editor.locator(".cm-foldPlaceholder");
      await expect(placeholder).toHaveCount(1);
      const box = (await placeholder.boundingBox())!;
      // the inner part of the placeholder: the caret beside it blinks
      const clip = { x: box.x + 3, y: box.y + 2, width: Math.max(2, box.width - 6), height: Math.max(2, box.height - 4) };
      const unselected = await page.screenshot({ clip });
      await page.keyboard.press("Shift+ArrowRight");
      expect(await page.evaluate(() => { const s = getSelection(); return s ? [s.anchorNode !== null, s.isCollapsed] : null; })).toEqual([true, false]);
      await page.waitForTimeout(100);
      const selected = await page.screenshot({ clip });
      expect(selected.equals(unselected), "the placeholder looks selected").toBe(false);
      if (touch) {
        // the platform's own selection runs over the placeholder
        expect(await placeholder.evaluate((el) => getSelection()!.containsNode(el, true))).toBe(true);
      } else {
        const overlaps = await page.evaluate(([x, y, w, h]) => [...document.querySelectorAll(".cm-selectionBackground")].some((el) => {
          const r = el.getBoundingClientRect();
          return r.left < x + w && r.right > x && r.top < y + h && r.bottom > y;
        }), [clip.x, clip.y, clip.width, clip.height]);
        expect(overlaps).toBe(true);
      }
      await page.keyboard.press("Backspace");
      expect(await probe("text")).toBe(before.slice(0, from) + before.slice(to + 1));
    });
  });
}

/**
 * A native deletion at a DOM caret next to a folded heading's placeholder
 * (third review of the fold caret, F2): WebKit with an iPhone's screen and
 * Chromium with a touch screen delete the placeholder as a whole, and
 * CodeMirror reads that as typing over the fold's range. It deletes nothing
 * and opens the section, and the page shows what the note holds.
 */
test.describe("a native deletion beside the placeholder", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });
  for (const [where, command] of [["after", "delete"], ["before", "forwardDelete"]] as const) {
    test(`${command} with the caret ${where} the placeholder deletes nothing hidden: the section opens`, async ({ page }) => {
      await loadProbe(page);
      const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
      await probe("mount", "mobile");
      const before = (await probe("text")) as string;
      const editor = page.locator(".cm-content");
      await editor.locator(".cm-md-heading-fold").nth(1).tap();
      expect(await probe("folds")).toHaveLength(1);
      await editor.focus();
      const ran = await page.evaluate(([where, command]) => {
        const placeholder = document.querySelector(".cm-foldPlaceholder")!;
        const range = document.createRange();
        if (where === "after") range.setStartAfter(placeholder); else range.setStartBefore(placeholder);
        range.collapse(true);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
        return document.execCommand(command);
      }, [where, command] as const);
      expect(ran).toBe(true);
      await expect.poll(() => probe("folds")).toEqual([]);
      expect(await probe("text")).toBe(before);
      await expect(editor.getByText("Hidden plan line")).toBeVisible();
      await expect(editor.locator(".cm-foldPlaceholder")).toHaveCount(0);
    });
  }
});

/**
 * The Mac's keys at the end of a folded heading (third review of the fold
 * caret, H1 and D29). CodeMirror reads the platform when it loads, so the
 * page says it is a Mac before the probe loads. Ctrl-K and Cmd-Delete run to
 * the end of the visible line, which is the fold's end: they delete nothing
 * hidden and open the section instead. Cmd-Shift-Right selects the heading's
 * own text, as Shift-End does.
 */
test.describe("on a Mac", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" }); });
  });
  for (const keys of ["Control+k", "Meta+Delete"]) {
    test(`${keys} after End on a folded heading deletes nothing hidden: the section opens`, async ({ page }, testInfo) => {
      const touch = !!testInfo.project.use.hasTouch;
      await loadProbe(page);
      expect(await page.evaluate(() => navigator.platform)).toBe("MacIntel");
      const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
      await probe("mount", touch ? "mobile" : "desktop");
      const before = (await probe("text")) as string;
      const editor = page.locator(".cm-content");
      const arrow = editor.locator(".cm-md-heading-fold").nth(1);
      if (touch) await arrow.tap(); else await arrow.click();
      const [[from]] = (await probe("folds")) as Array<[number, number]>;
      await probe("caretTo", await probe("lineFrom", 4));
      await page.keyboard.press("End");
      expect(await probe("head")).toBe(from);
      await page.keyboard.press(keys);
      expect(await probe("text")).toBe(before);
      expect(await probe("folds")).toEqual([]);
      await expect(editor.getByText("Hidden plan line")).toBeVisible();
    });
  }
  test("Cmd-Shift-Right on a folded heading selects its text only, and typing keeps the hidden section", async ({ page }, testInfo) => {
    const touch = !!testInfo.project.use.hasTouch;
    await loadProbe(page);
    const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
    await probe("mount", touch ? "mobile" : "desktop");
    const before = (await probe("text")) as string;
    const editor = page.locator(".cm-content");
    const arrow = editor.locator(".cm-md-heading-fold").nth(1);
    if (touch) await arrow.tap(); else await arrow.click();
    await probe("caretTo", await probe("lineFrom", 4));
    await page.keyboard.press("Meta+Shift+ArrowRight");
    await page.keyboard.type("Y");
    expect(await probe("text")).toBe(before.replace("## Plan\n", "Y\n"));
    expect(await probe("folds")).toHaveLength(1);
  });
});

/**
 * An input method after a tap at the end of a folded heading (third review of
 * the fold caret, N6), in Chromium with a touch screen, through the DevTools
 * protocol. Once the editor has taken the tap's caret it stands at the end of
 * the heading's text, and the composition lands there, with the section shut.
 */
test.describe("an input method after a tap", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });
  test("a composition after a tap at the end of a folded heading lands on the heading", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "the input method is driven through the DevTools protocol");
    await loadProbe(page);
    const probe = (f: string, ...a: unknown[]) => page.evaluate(([f, a]) => ((window as HeadingFoldProbeWindow).headingFoldProbe as never as Record<string, (...x: unknown[]) => unknown>)[f as string]!(...(a as unknown[])), [f, a] as const);
    await probe("mount", "mobile");
    const before = (await probe("text")) as string;
    const editor = page.locator(".cm-content");
    await editor.locator(".cm-md-heading-fold").nth(1).tap();
    const [[from]] = (await probe("folds")) as Array<[number, number]>;
    const box = (await page.locator(".cm-line").nth(3).boundingBox())!;
    await page.touchscreen.tap(box.x + box.width - 4, box.y + box.height / 2);
    await expect.poll(() => probe("head")).toBe(from);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.insertText", { text: "日本" });
    await cdp.detach();
    await expect.poll(() => probe("text")).toBe(before.replace("## Plan\n", "## Plan日本\n"));
    expect(await probe("folds")).toHaveLength(1);
  });
});
