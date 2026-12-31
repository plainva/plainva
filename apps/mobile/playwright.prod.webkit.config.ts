import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.prod.config";

/**
 * The phone's production-build suite in WebKit, an iPhone's engine (iPhone 13), beside the Chromium one of
 * `playwright.prod.config.ts`. Not a CI job: run by hand (`npx playwright test -c playwright.prod.webkit.config.ts`
 * after the build of `smoke:prod`). Each test has a browser context of its own profile (`persistentContext`,
 * `e2e-prod/clockedTest.ts`); a test that needs what only Chromium's tools give (touch through the DevTools
 * protocol, the clipboard-write permission, the mouse wheel on a phone) says so and is skipped here.
 */
export default defineConfig<{ persistentContext: boolean }>({
  ...base,
  outputDir: "test-results/webkit",
  projects: [{ name: "mobile-webkit", use: { ...devices["iPhone 13"], persistentContext: true } }],
});
