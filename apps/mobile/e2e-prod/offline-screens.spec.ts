import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * Every screen of the phone opens without a network, from the built bundle (performance plan L5).
 *
 * The screens load when they are first opened: each one is a chunk of the app's own bundle, never a file of another
 * host. Here everything that is not the app's own origin is refused, and every screen the navigation can restore is
 * opened in turn — through the session the app keeps (`plainva-nav-<vault>`), the way a restart brings a screen
 * back. A screen whose chunk did not load shows the area's failure; none may, none may stand empty (nothing drawn, or
 * only what the start screen draws — review of L5, 2026-11-25), and no script or style sheet may be asked of another
 * host or fail to load.
 *
 * The screens of unfinished input (a mail being written, a wizard) are never restored by the app; their chunks are
 * loaded on their own by `chunk-load.spec.ts`.
 *
 * Each screen must also be the one asked for: the app's session names it once the app runs, and it draws something
 * else than the screen before it, which a load that restored the session before the test's draws. A screen carries
 * no mark of its own, so this is as far as the test can prove it; the three of `SAME_AS_START` it cannot tell apart
 * from the start at all.
 */

const NAVIGATION = readFileSync(fileURLToPath(new URL("../src/navigation.ts", import.meta.url)), "utf8");
const NAV_KINDS = [...NAVIGATION.match(/export const NAV_KINDS = \[([^\]]*)\]/)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]!);
const INPUT_KINDS = new Set([...NAVIGATION.match(/export const INPUT_KINDS = new Set<NavKind>\(\[([^\]]*)\]/)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]!));
/** A path for the screens that open a file: files the test writes into the vault. */
const PATHS: Record<string, string> = { base: "Probe.base", imageviewer: "probe.png", folder: "" };
/**
 * Screens that rightly draw what the start draws, or leave: the vault's root folder is the list the notes tab shows,
 * and the screen of an account the vault has none of goes back on its own (`missing` in CloudAccountDetailScreen and
 * AccountServiceScreen) — this vault has no account.
 */
const SAME_AS_START = new Set(["folder", "cloudaccount", "accountservice"]);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/**
 * The session the next load restores. It is not written into the running page: the app writes its own navigation
 * 250 ms after a change and at the latest on `pagehide` (`sessionState.ts`), so a reload wrote the screen the app had
 * open over the test's — every time on the first screen, and under load on any of them, which then drew the start or,
 * unseen, the screen before (trace 2026-12-30). The test's init script writes it in the next document, before the app
 * reads it; the app's own write on `pagehide` stays as it is.
 */
const NEXT_NAV = "e2e-next-nav";

async function restore(page: Page, overlay: { kind: string; path: string }[]) {
  await page.evaluate(
    ([key, value]) => sessionStorage.setItem(key, value),
    [NEXT_NAV, JSON.stringify({ activeTab: "notes", stacks: {}, overlay })] as const,
  );
  await page.reload();
}

async function open(page: Page, kind: string) {
  await restore(page, [{ kind, path: PATHS[kind] ?? "" }]);
  await expect(page.locator("#root > *").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  return shown(page);
}

/**
 * The screen the app restored, as its own session names it once it is running: the last entry of the overlay. A load
 * that restored another session than the test's (trace 2026-12-30) names that one.
 */
function restored(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    try {
      const nav = JSON.parse(localStorage.getItem("plainva-nav-local") ?? "null") as { overlay?: { kind: string }[] } | null;
      return nav?.overlay?.at(-1)?.kind ?? null;
    } catch {
      return null;
    }
  });
}

/** Whether the screen comes to draw something else than `before` — a screen still loading can look like the last one. */
async function drawsOther(page: Page, before: string): Promise<boolean> {
  try {
    await expect.poll(() => shown(page), { timeout: 5000 }).not.toBe(before);
    return true;
  } catch {
    return false;
  }
}

/** What the app draws, as text and controls: a screen that renders nothing leaves this as the start screen's. */
function shown(page: Page): Promise<string> {
  return page.evaluate(() => {
    const root = document.getElementById("root");
    if (!root) return "";
    const controls = [...root.querySelectorAll("button, input, [role=button]")].map((el) => el.getAttribute("aria-label") ?? el.textContent ?? "").join("|");
    return `${root.innerText.trim()}\n${controls}`;
  });
}

test("every screen of the phone opens from the bundle without a network", async ({ page, context }) => {
  test.setTimeout(600_000);
  expect(NAV_KINDS.length).toBeGreaterThan(40);
  const origin = new URL(test.info().project.use.baseURL ?? "http://localhost:4174").origin;
  const foreign: string[] = [];
  const failed: string[] = [];
  const errors: string[] = [];
  await context.route((url) => url.origin !== origin, (route) => {
    foreign.push(route.request().url());
    return route.abort("internetdisconnected");
  });
  page.on("requestfailed", (request) => {
    // A load the next reload cut off (a part loaded ahead while the app idled) is no file that did not load. Chromium
    // names it net::ERR_ABORTED, WebKit "Load request cancelled" (trace 2026-12-30: RecentScreen-*.js, status -1).
    const cut = request.failure()?.errorText;
    if (cut === "net::ERR_ABORTED" || cut === "Load request cancelled") return;
    if (/\.(js|css|json)(\?|$)/.test(request.url()) && new URL(request.url()).origin === origin) failed.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(String(error.stack || error.message).slice(0, 300)));
  const sql = await installSqlBridge(context);
  try {
    await context.addInitScript((key) => {
      const next = sessionStorage.getItem(key);
      if (next !== null) {
        localStorage.setItem("plainva-nav-local", next);
        sessionStorage.removeItem(key);
      }
    }, NEXT_NAV);
    await context.addInitScript(() => {
      if (localStorage.getItem("CapacitorStorage.mobile-settings")) return;
      localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off", whatsNewSeen: "999" }));
    });
    await page.goto("/");
    await waitForVaultDirectory(page);
    await page.evaluate(async (png) => {
      const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
      await fs.writeFile({ path: "vault/Probe.base", data: "views:\n  - type: table\n    name: Table\n", directory: "DATA", encoding: "utf8", recursive: true });
      await fs.writeFile({ path: "vault/probe.png", data: png, directory: "DATA", recursive: true });
    }, PNG);
    await restore(page, []);
    await expect(page.locator("#root > *").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const start = await shown(page);
    const broken: string[] = [];
    const empty: string[] = [];
    const other: string[] = [];
    const asBefore: string[] = [];
    let before = start;
    for (const kind of NAV_KINDS.filter((k) => !INPUT_KINDS.has(k))) {
      const drawn = await open(page, kind);
      if ((await page.getByTestId("area-fallback").count()) > 0) broken.push(kind);
      else if ((drawn.trim().length === 0 || drawn === start) && !SAME_AS_START.has(kind)) empty.push(kind);
      else if (drawn === before && !SAME_AS_START.has(kind) && !(await drawsOther(page, before))) asBefore.push(kind);
      if (!SAME_AS_START.has(kind) && (await restored(page)) !== kind) other.push(`${kind} (${await restored(page)})`);
      before = await shown(page);
    }
    expect(broken, `screens that showed a failed area: ${broken.join(", ")}`).toEqual([]);
    expect(empty, `screens that stood empty: ${empty.join(", ")}`).toEqual([]);
    expect(other, `screens whose load restored another session: ${other.join(", ")}`).toEqual([]);
    expect(asBefore, `screens that drew the screen before them: ${asBefore.join(", ")}`).toEqual([]);
    expect(failed, `files of the bundle that did not load: ${failed.join(", ")}`).toEqual([]);
    expect(foreign.filter((url) => /\.(m?js|css)(\?|$)/.test(url)), "a script or style sheet asked of another host").toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await sql.close();
  }
});
