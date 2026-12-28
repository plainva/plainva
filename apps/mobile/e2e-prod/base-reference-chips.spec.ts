import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * On the phone the values of a relation or link column are chips that open
 * their note with one tap, as on the desktop; a chip whose note does not
 * exist is drawn broken and leads nowhere; a tap beside the chips is the
 * cell's and opens the picker. An e-mail or phone value opens with one tap
 * (Rückmeldung 2026-12-28 no. 6; the URL column: external-link-scheme.spec.ts).
 * The same holds for a card of the gallery, where the property sits inside the
 * card's own tap target.
 */

const settings = () => {
  const w = window as Window & { __opened?: string[] };
  w.__opened = [];
  window.open = ((url?: string | URL) => {
    w.__opened!.push(String(url));
    return null;
  }) as typeof window.open;
  localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
};
const opened = (page: Page) => page.evaluate(() => (window as Window & { __opened?: string[] }).__opened);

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

const projects = [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "properties:",
  "  note.kunde:",
  "    plainva:",
  "      input: relation",
  "  note.mail:",
  "    plainva:",
  "      input: email",
  "  note.phone:",
  "    plainva:",
  "      input: phone",
  "views:",
  "  - type: table",
  "    name: Table",
  "    order:",
  "      - file.name",
  "      - note.kunde",
  "      - note.mail",
  "      - note.phone",
  "",
].join("\n");

const files: Array<[string, string]> = [
  ["vault/Cockpit.base", projects],
  ["vault/Kunden/ACME.md", "# ACME\n\nThe customer note, reached from the chip.\n"],
  ["vault/Kunden/Globex.md", "# Globex\n\nThe second customer.\n"],
  ["vault/Projekte/Alpha.md", '---\nkunde:\n  - "[[ACME]]"\n  - "[[Globex]]"\nmail: ada@example.com\nphone: "+49 30 1234"\n---\n# Alpha\n'],
  ["vault/Projekte/Beta.md", '---\nkunde: "[[Nobody]]"\n---\n# Beta\n'],
];

test("a relation chip opens its note, beside it the picker opens, a missing note's chip leads nowhere", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, files);
    await page.getByText(/^Cockpit$/).first().click();
    const row = (name: string) => page.locator(`tr[data-row-title="${name}"]`);
    await expect(row("Alpha")).toBeVisible({ timeout: 20000 });
    const cell = row("Alpha").locator("td").nth(1);
    await expect(cell.getByTestId("cell-link-chip")).toHaveText(["ACME", "Globex"]);

    // A missing note: a broken chip, not a way anywhere; the cell around it still opens the picker.
    await expect(row("Beta").locator("td").nth(1).getByTestId("cell-link-chip-broken")).toHaveText("Nobody", { timeout: 10000 });
    await expect(row("Beta").locator("td").nth(1).getByTestId("cell-link-chip")).toHaveCount(0);
    await row("Beta").locator("td").nth(1).getByTestId("cell-link-chip-broken").click();
    const picker = page.locator(".m-sheet").filter({ hasText: "kunde" });
    await expect(picker).toBeVisible({ timeout: 10000 });
    await page.locator(".m-sheet-backdrop").last().click({ position: { x: 5, y: 5 } });
    await expect(picker).toHaveCount(0);

    // Beside the chips: the cell's picker, as before.
    const box = (await cell.boundingBox())!;
    await cell.click({ position: { x: box.width - 3, y: box.height / 2 } });
    await expect(picker).toBeVisible({ timeout: 10000 });
    await page.locator(".m-sheet-backdrop").last().click({ position: { x: 5, y: 5 } });
    await expect(picker).toHaveCount(0);

    // E-mail and phone: one tap, no sheet.
    await row("Alpha").locator("td").nth(2).getByTestId("cell-contact-link").click();
    await row("Alpha").locator("td").nth(3).getByTestId("cell-contact-link").click();
    await expect(page.locator(".m-sheet")).toHaveCount(0);
    await expect.poll(() => opened(page)).toEqual(["mailto:ada@example.com", "tel:+49 30 1234"]);

    // The chip itself: the note opens. Nothing was written to the project.
    await cell.getByTestId("cell-link-chip").filter({ hasText: "Globex" }).click();
    await expect(page.locator(".cm-content")).toContainText("The second customer.", { timeout: 15000 });
    const alpha = await page.evaluate(async () => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Projekte/Alpha.md", directory: "DATA", encoding: "utf8" })).data));
    expect(alpha).toBe('---\nkunde:\n  - "[[ACME]]"\n  - "[[Globex]]"\nmail: ada@example.com\nphone: "+49 30 1234"\n---\n# Alpha\n');
  } finally {
    sql.close();
  }
});

test("on a gallery card the relation chip opens its note too", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ...files.filter(([p]) => p !== "vault/Cockpit.base"),
      ["vault/Cockpit.base", projects.replace("  - type: table\n    name: Table", "  - type: cards\n    name: Cards")],
    ]);
    await page.getByText(/^Cockpit$/).first().click();
    const chip = page.getByTestId("cell-link-chip").filter({ hasText: "ACME" });
    await expect(chip).toBeVisible({ timeout: 20000 });
    await chip.click();
    await expect(page.locator(".cm-content")).toContainText("The customer note, reached from the chip.", { timeout: 15000 });
  } finally {
    sql.close();
  }
});

test("an untyped column reads by its schema as on the desktop: a link stays a text link, an address stays text", async ({ page, context }) => {
  // Review 2026-12-28 (B-F1, B-F2): the phone took the type from the value, so
  // an untyped `[[Nobody]]` became a chip that looked whole and did nothing,
  // and an untyped address opened with one tap where the desktop shows text.
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Lose.base", ["filters:", "  and:", '    - file.folder == "Projekte"', "views:", "  - type: table", "    name: Table", "    order:", "      - file.name", "      - note.ref", "      - note.mail", ""].join("\n")],
      ["vault/Kunden/ACME.md", "# ACME\n\nThe customer note, reached from the text link.\n"],
      ["vault/Projekte/Alpha.md", '---\nref: "[[ACME]]"\nmail: ada@example.com\n---\n# Alpha\n'],
    ]);
    await page.getByText(/^Lose$/).first().click();
    const row = page.locator('tr[data-row-title="Alpha"]');
    await expect(row).toBeVisible({ timeout: 20000 });
    const ref = row.locator("td").nth(1);
    await expect(ref.locator(".pv-web-link")).toHaveText("ACME");
    await expect(ref.getByTestId("cell-link-chip")).toHaveCount(0);
    await expect(ref.getByTestId("cell-link-chip-broken")).toHaveCount(0);
    await expect(row.locator("td").nth(2).getByTestId("cell-contact-link")).toHaveCount(0);
    await ref.locator(".pv-web-link").click();
    await expect(page.locator(".cm-content")).toContainText("The customer note, reached from the text link.", { timeout: 15000 });
    expect(await opened(page)).toEqual([]);
  } finally {
    sql.close();
  }
});

const listFiles = (page: Page) =>
  page.evaluate(async () => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    const out: string[] = [];
    const walk = async (dir: string) => {
      for (const f of (await fs.readdir({ path: dir, directory: "DATA" })).files) {
        const p = `${dir}/${f.name}`;
        if (f.type === "directory") await walk(p);
        else out.push(p);
      }
    };
    await walk("vault");
    return out;
  });

test("an untyped [[link]] to a missing note creates and opens it, as on the desktop; an empty input reads as no type", async ({ page, context }) => {
  // Review 2026-12-28 (F1, F3): a text link to a missing note creates it, as a
  // link in a note does and as the desktop's cell does (e2e/base.spec.ts).
  // `input: ""` in a hand-written .base is no type, and a `list` column's
  // single value keeps its links, as on the desktop.
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Leer.base", ["filters:", "  and:", '    - file.folder == "Projekte"', "properties:", "  note.leer:", "    plainva:", '      input: ""', "  note.liste:", "    plainva:", "      input: list", "views:", "  - type: table", "    name: Table", "    order:", "      - file.name", "      - note.ref", "      - note.leer", "      - note.liste", ""].join("\n")],
      ["vault/Kunden/ACME.md", "# ACME\n"],
      ["vault/Projekte/Alpha.md", '---\nref: "[[Fehlt]]"\nleer: "[[ACME]]"\nliste: "[[ACME]]"\n---\n# Alpha\n'],
    ]);
    await page.getByText(/^Leer$/).first().click();
    const row = page.locator('tr[data-row-title="Alpha"]');
    await expect(row).toBeVisible({ timeout: 20000 });
    await expect(row.locator("td").nth(2).locator(".pv-web-link")).toHaveText("ACME");
    await expect(row.locator("td").nth(3).locator(".pv-web-link")).toHaveText("ACME");
    const before = await listFiles(page);
    expect(before.filter((p) => /Fehlt\.md$/.test(p))).toEqual([]);
    await row.locator("td").nth(1).locator(".pv-web-link", { hasText: "Fehlt" }).click();
    await expect.poll(async () => (await listFiles(page)).filter((p) => /Fehlt\.md$/.test(p))).toHaveLength(1);
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 15000 });
    const alpha = await page.evaluate(async () => String((await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Projekte/Alpha.md", directory: "DATA", encoding: "utf8" })).data));
    expect(alpha).toBe('---\nref: "[[Fehlt]]"\nleer: "[[ACME]]"\nliste: "[[ACME]]"\n---\n# Alpha\n');
  } finally {
    sql.close();
  }
});
