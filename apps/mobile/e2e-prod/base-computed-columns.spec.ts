import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * A computed column is never edited and never written (review 2026-12-29,
 * F6). Executed on `main` before the fix: a tap on a formula or a rollup cell
 * of the table opened the cell sheet, and its OK wrote `formula.dbl: "99"`
 * and `offen: 99` into the note. Now neither the table nor the list opens an
 * editor for them, the note keeps every byte, and a selection does not offer
 * them to set. The desktop's twin is in apps/desktop/e2e/base.spec.ts ("formula
 * and rollup cells open no editor").
 */

const settings = () => localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));

async function open(page: Page, files: Array<[string, string]>) {
  await page.goto("/");
  await waitForVaultDirectory(page);
  await page.evaluate(async (entries) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    for (const [path, data] of entries) await fs.writeFile({ path, data, directory: "DATA", encoding: "utf8", recursive: true });
  }, files);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible();
  const close = page.getByTestId("whats-new-close");
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.click();
}

const read = (page: Page, path: string) =>
  page.evaluate(async (p) => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: p, directory: "DATA", encoding: "utf8" })).data), path);

const base = (view: string) => [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "formulas:",
  "  dbl: 'prio * 2'",
  "properties:",
  "  note.offen:",
  "    plainva:",
  "      rollup:",
  "        through: kunde",
  "        of: prio",
  "        fn: count",
  "views:",
  `  - type: ${view}`,
  "    name: V",
  "    order:",
  "      - file.name",
  "      - note.prio",
  "      - formula.dbl",
  "      - note.offen",
  "",
].join("\n");

const ALPHA = '---\nprio: 3\nkunde: "[[Beta]]"\n---\n# Alpha\n';
const files = (view: string): Array<[string, string]> => [
  ["vault/V.base", base(view)],
  ["vault/Projekte/Alpha.md", ALPHA],
  ["vault/Projekte/Beta.md", "---\nprio: 1\n---\n# Beta\n"],
];

test("table: a formula cell and a rollup cell open no sheet and leave the note alone", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, files("table"));
    await page.getByText(/^V$/).first().click();
    const row = page.locator("table tbody tr").filter({ hasText: "Alpha" }).first();
    await expect(row).toBeVisible({ timeout: 20000 });
    const cells = row.locator("td:not(.pv-selcol)");
    // The proof the test can see a sheet at all: the plain property opens one.
    await cells.nth(1).click();
    await expect(page.locator(".m-sheet")).toBeVisible({ timeout: 10000 });
    await page.locator(".m-sheet-backdrop").last().click({ position: { x: 5, y: 5 } });
    await expect(page.locator(".m-sheet")).toHaveCount(0);
    // formula.dbl and offen: computed, whatever they show here.
    await expect(cells).toHaveCount(4);
    for (const i of [2, 3]) {
      await cells.nth(i).click();
      await page.waitForTimeout(400);
      await expect(page.locator(".m-sheet")).toHaveCount(0);
    }
    expect(await read(page, "vault/Projekte/Alpha.md")).toBe(ALPHA);
  } finally {
    sql.close();
  }
});

test("list: the formula and rollup fields open no sheet, and a selection does not offer them to set", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, files("list"));
    await page.getByText(/^V$/).first().click();
    const alpha = page.locator('[data-row-title="Alpha"]');
    await expect(alpha).toBeVisible({ timeout: 20000 });
    for (const col of ["formula.dbl", "offen"]) {
      const field = alpha.locator(`[data-col="${col}"]`);
      await expect(field).toHaveCount(1);
      await field.click();
      await page.waitForTimeout(400);
      await expect(page.locator(".m-sheet")).toHaveCount(0);
    }
    expect(await read(page, "vault/Projekte/Alpha.md")).toBe(ALPHA);

    const box = (await alpha.locator(".m-row-main").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await page.getByTestId("base-sheet-select-many").click();
    await expect(page.getByText("1 selected")).toBeVisible();
    await page.getByTestId("base-sel-setvalue").click();
    const title = page.getByText("Set a value on one entry", { exact: true });
    await expect(title).toBeVisible({ timeout: 10000 });
    const picker = page.locator("div").filter({ has: title }).last();
    // The plain property is offered; the formula and the rollup are not.
    await expect(picker.getByRole("button", { name: /^prio/i })).toHaveCount(1);
    await expect(picker.getByRole("button", { name: /dbl|offen/i })).toHaveCount(0);
  } finally {
    sql.close();
  }
});

/*
 * The drags write too: a board card carried to another column writes its
 * group column, a timeline edge its date column. Grouped by a rollup, or
 * placed by a rollup's date, that column is computed, and the one write of
 * the screen (`writeCell`) refuses it: the card and the bar go back to
 * where the note puts them, and the note keeps every byte (review
 * 2026-12-29, F6 follow-up).
 */
const KUNDE_ACME = "---\nseit: 2026-11-09\n---\n# ACME\n";
const PROJECT = (end: string) => `---\nkunde: "[[ACME]]"\nende: ${end}\n---\n# Alpha\n`;
const rollupBase = (view: string[]) => [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "properties:",
  "  note.kunde:",
  "    plainva:",
  "      input: relation",
  "  note.anzahl:",
  "    plainva:",
  "      rollup:",
  "        through: kunde",
  "        of: seit",
  "        fn: count",
  "  note.kseit:",
  "    plainva:",
  "      rollup:",
  "        through: kunde",
  "        of: seit",
  "        fn: earliest",
  "  note.ende:",
  "    plainva:",
  "      input: date",
  "views:",
  "  - type: table",
  "    name: V",
  "    order:",
  "      - file.name",
  "      - note.anzahl",
  "      - note.kseit",
  "      - note.ende",
  "    plainva:",
  ...view.map((l) => `      ${l}`),
  "",
].join("\n");

async function cdpTouch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => ({ x, y, radiusX: 10, radiusY: 10, force: 1 });
  return {
    down: (x: number, y: number) => cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point(x, y)] }),
    async moveTo(fromX: number, fromY: number, x: number, y: number, steps = 12) {
      for (let i = 1; i <= steps; i++) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(fromX + ((x - fromX) * i) / steps, fromY + ((y - fromY) * i) / steps)] });
        await page.waitForTimeout(16);
      }
    },
    up: () => cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
    close: () => cdp.detach(),
  };
}

test("board grouped by a rollup: a card carried to another column goes back, and the note is not written", async ({ page, context, browserName }) => {
  // The card is carried by a touch drag through the DevTools protocol
  // (newCDPSession), which only Chromium has; WebKit fails before the drag
  // starts, at the head and on main alike (review round 1 of the follow-up, F-G).
  test.skip(browserName !== "chromium", "touch drag needs the Chromium DevTools protocol");
  test.setTimeout(60_000);
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    const alpha = PROJECT("2026-11-13");
    await open(page, [
      ["vault/V.base", rollupBase(["render: board", "groupBy: anzahl"])],
      ["vault/Kunden/ACME.md", KUNDE_ACME],
      ["vault/Projekte/Alpha.md", alpha],
      ["vault/Projekte/Beta.md", "---\nende: 2026-11-12\n---\n# Beta\n"],
    ]);
    await page.getByText(/^V$/).first().click();
    const card = page.locator('.m-basecard[data-row-title="Alpha"]');
    await expect(card).toBeVisible({ timeout: 20000 });
    const from = await card.getAttribute("data-group-key");
    const other = page.locator(`[data-board-key]:not([data-board-key="${from}"])`).first();
    await expect(other).toBeVisible();
    const box = (await card.boundingBox())!;
    const target = (await other.boundingBox())!;
    const finger = await cdpTouch(page);
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await finger.down(at.x, at.y);
    await page.waitForTimeout(750);
    await finger.moveTo(at.x, at.y, target.x + target.width / 2, target.y + Math.min(target.height / 2, 120));
    await finger.up();
    await finger.close();
    await page.waitForTimeout(1500);
    expect(await read(page, "vault/Projekte/Alpha.md")).toBe(alpha);
    await expect(card).toHaveAttribute("data-group-key", from!);
  } finally {
    sql.close();
  }
});

test("timeline placed by a rollup's date: dragging the start edge writes nothing", async ({ page, context }) => {
  test.setTimeout(60_000);
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    const alpha = PROJECT("2026-11-13");
    await open(page, [
      ["vault/V.base", rollupBase(["render: timeline", "dateField: kseit", "endField: ende"])],
      ["vault/Kunden/ACME.md", KUNDE_ACME],
      ["vault/Projekte/Alpha.md", alpha],
    ]);
    await page.getByText(/^V$/).first().click();
    const handle = page.locator('[data-testid="base-tl-handle-start"][data-row-path="Projekte/Alpha.md"]');
    await expect(handle).toBeVisible({ timeout: 20000 });
    await handle.scrollIntoViewIfNeeded();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 90, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
    expect(await read(page, "vault/Projekte/Alpha.md")).toBe(alpha);
  } finally {
    sql.close();
  }
});
