import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { DateTimeProbeWindow } from "./fixtures/dateTimeProbe";

/**
 * A day and its time read whole in every engine (interface plan O2, review
 * c1-1 S-1: a joint cut out of a sample string swallowed a digit, "Mo., 014:05").
 * Runs in the WebKit editor regression job (the engine of the Linux shell, of
 * macOS and the iPhone) and in the Chromium suite (Android, WebView2): each
 * brings its own ICU and its own patterns.
 */
async function loadProbe(page: Page) {
  await page.route("**/__date_time", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module">
    await import('/e2e/fixtures/dateTimeProbe.ts');</script></body></html>` }));
  await openProbePage(page, "/__date_time", () => !!(window as unknown as DateTimeProbeWindow).dateTimeProbe);
}

test("every shape, language and hour cycle joins the day and its time whole", async ({ page }) => {
  await loadProbe(page);
  expect(await page.evaluate(() => (window as unknown as DateTimeProbeWindow).dateTimeProbe.jointFailures())).toEqual([]);
  // The snooze toast's shape, in the page's engine.
  const at = new Date(2026, 10, 9, 14, 5).getTime();
  expect(await page.evaluate(([t]) => (window as unknown as DateTimeProbeWindow).dateTimeProbe.dateTime(t, "de", "h23", "weekday"), [at] as const)).toBe("Mo., 14:05");
});

test("an hour mark on a 12-hour clock carries no word of the 24-hour one", async ({ page }) => {
  await loadProbe(page);
  // WebKit's German pattern says "2 Uhr PM".
  expect(await page.evaluate(() => (window as unknown as DateTimeProbeWindow).dateTimeProbe.hourMark(14, "de", "h12"))).toMatch(/^2\sPM$/);
  expect(await page.evaluate(() => (window as unknown as DateTimeProbeWindow).dateTimeProbe.hourMark(14, "de", "h23"))).toBe("14:00");
});
