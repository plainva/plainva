/**
 * The `test` every E2E spec of this app imports (stability plan R9): Playwright's
 * own, plus a fixed clock. Before each test the page's Date is set to start at
 * TEST_NOW (scripts/test-clock.mjs, `installPageDate`) and runs on from there;
 * the zone is the config's `timezoneId`. On the runner side, `testNow()` is the
 * same moment as the page's `new Date()`, so a value the test computes and a
 * value the app shows agree. Only Date moves: timers and event time stamps stay
 * real. A test that is about one moment sets it with `page.clock`
 * (`setFixedTime`, `install`, …); the first such call hands the page over to
 * Playwright's clock, on the real Date.
 *
 * The one escape: a test that is about the REAL clock says
 * `test.use({ testClock: "real" })` and why.
 *
 * `persistentContext`, set by the WebKit project only (`playwright.prod.webkit.config.ts`): each test runs in a
 * browser context of its own profile, removed after the test. Playwright's short-lived WebKit context on Linux does
 * not store a Blob in IndexedDB ("Error preparing Blob/File data to be stored in object store"), where the web
 * shell's file storage keeps bytes; an iPhone writes them natively (measured 2026-12-30: 18 tests red only for that).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, type BrowserContext } from "@playwright/test";
import { TEST_HOUR_CYCLE, TEST_NOW_MS, installPageDate, pinDefaultHourCycle, realDateNow, releasePageDate } from "../../../scripts/test-clock.mjs";

export * from "@playwright/test";

let anchor: { testMs: number; realMs: number } | null = null;

/** The test's "now" on the runner side: TEST_NOW plus the time this test has run. */
export function testNow(): Date {
  if (!anchor) throw new Error("testNow(): only inside a test that runs on the fixed clock");
  return new Date(anchor.testMs + (realDateNow() - anchor.realMs));
}

const CLOCK_METHODS = ["install", "setFixedTime", "setSystemTime", "fastForward", "runFor", "pauseAt", "resume"] as const;

/** Before the test's first own clock call, the page gets its real Date back for Playwright's clock to wrap. */
function handOverOnFirstClockCall(context: BrowserContext): void {
  const clock = context.clock as unknown as Record<string, (...args: unknown[]) => Promise<void>>;
  let handedOver = false;
  for (const name of CLOCK_METHODS) {
    const own = clock[name].bind(clock);
    clock[name] = async (...args: unknown[]) => {
      if (!handedOver) {
        handedOver = true;
        await context.addInitScript(releasePageDate);
        for (const page of context.pages()) await page.evaluate(releasePageDate).catch(() => undefined);
      }
      return own(...args);
    };
  }
}

export const test = base.extend<{ testClock: "fixed" | "real"; deviceHourCycle: "h12" | "h23"; persistentContext: boolean; installTestClock: void }>({
  testClock: ["fixed", { option: true }],
  persistentContext: [false, { option: true }],
  context: async ({ context, persistentContext, playwright, browserName, baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, timezoneId, locale }, use) => {
    if (!persistentContext) {
      await use(context);
      return;
    }
    const profile = mkdtempSync(join(tmpdir(), "plainva-e2e-profile-"));
    const own = await playwright[browserName].launchPersistentContext(profile, { baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, timezoneId, locale });
    try {
      await use(own);
    } finally {
      await own.close();
      rmSync(profile, { recursive: true, force: true });
    }
  },
  // A persistent context opens with a page of its own; a second one would run behind it, as a tab in the background.
  page: async ({ page, context, persistentContext }, use) => {
    if (!persistentContext) {
      await use(page);
      return;
    }
    const first = context.pages().find((p) => p !== page);
    await page.close();
    await use(first ?? (await context.newPage()));
  },
  // The device's 12/24-hour setting where no native side answers (interface plan O2): 24 hours unless a spec says 12.
  deviceHourCycle: [TEST_HOUR_CYCLE, { option: true }],
  installTestClock: [
    async ({ context, testClock, deviceHourCycle }, use) => {
      // The device's 12/24-hour setting where no native side answers: pinned like the zone (test-clock.mjs).
      await context.addInitScript(pinDefaultHourCycle, deviceHourCycle);
      if (testClock === "real") {
        anchor = null;
        await use();
        return;
      }
      anchor = { testMs: TEST_NOW_MS, realMs: realDateNow() };
      await context.addInitScript(installPageDate, anchor);
      handOverOnFirstClockCall(context);
      await use();
      anchor = null;
    },
    { auto: true },
  ],
});
