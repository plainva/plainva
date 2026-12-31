import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { MotionProbeWindow } from "./fixtures/motionProbe";

/**
 * "Motion" - System, On, Off - does the same in every engine (issue 245): the
 * phone has had the setting since D6, the desktop has it since 0.9.6, and both
 * draw through tokens.css and ui.css. Before, the setting reached only the
 * duration tokens; a spinner kept turning under "Off" and stopped under "On"
 * when the system asked to reduce motion. Runs in the WebKit editor
 * regression job and in the Chromium suite.
 */
async function loadProbe(page: Page) {
  await page.route("**/__motion", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module">
    await import('/e2e/fixtures/motionProbe.ts');</script></body></html>` }));
  await openProbePage(page, "/__motion", () => !!(window as unknown as MotionProbeWindow).motionProbe);
}

const read = (page: Page, pref: "system" | "on" | "off") =>
  page.evaluate((p) => (window as unknown as MotionProbeWindow).motionProbe.read(p), pref);

test("the system allows motion: System and On move, Off takes motion out", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await loadProbe(page);
  const system = await read(page, "system");
  expect(system).toMatchObject({ attribute: null, spin: "pv-ai-spin", reduced: false });
  expect(system.dur2).toBe("180ms");
  expect(await read(page, "on")).toMatchObject({ attribute: "on", dur2: "180ms", spin: "pv-ai-spin", reduced: false });
  expect(await read(page, "off")).toMatchObject({ attribute: "off", dur2: "0.01ms", spin: "none", reduced: true });
});

test("the system asks to reduce motion: System and Off stand still, On keeps motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loadProbe(page);
  expect(await read(page, "system")).toMatchObject({ attribute: null, dur2: "0.01ms", spin: "none", reduced: true });
  expect(await read(page, "off")).toMatchObject({ attribute: "off", dur2: "0.01ms", spin: "none", reduced: true });
  expect(await read(page, "on")).toMatchObject({ attribute: "on", dur2: "180ms", spin: "pv-ai-spin", reduced: false });
  // Back to System: the attribute goes, and the system decides again.
  expect(await read(page, "system")).toMatchObject({ attribute: null, dur2: "0.01ms", spin: "none", reduced: true });
});
