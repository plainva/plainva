import { test, expect, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";

/**
 * The phone's database table draws the column widths a view stores
 * (views[i].plainva.widths) — the same layout the desktop table uses
 * (tableColumnLayout): each column with a width is exactly that wide, also
 * when several carry one, and a table wider than the screen scrolls; the
 * columns without one keep sizing by their content. Before (Rückmeldung
 * 2026-12-28 no. 4) the phone did not read them at all.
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

const base = (widths: string[]) => [
  "filters:",
  "  and:",
  '    - file.folder == "Projekte"',
  "views:",
  "  - type: table",
  "    name: Table",
  "    order:",
  "      - file.name",
  "      - note.status",
  "      - note.owner",
  ...(widths.length ? ["    plainva:", "      widths:", ...widths.map((w) => `        ${w}`)] : []),
  "",
].join("\n");

const drawn = (page: Page) =>
  page.evaluate(() => {
    const out: Record<string, number> = {};
    for (const th of Array.from(document.querySelectorAll<HTMLElement>('[data-testid="m-basetable"] th[data-col]'))) out[th.dataset.col!] = Math.round(th.getBoundingClientRect().width);
    return out;
  });

test("stored column widths are drawn exactly, several at once, and a wide table scrolls", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Breiten.base", base(["file.name: 150", "status: 90", "owner: 260"])],
      ["vault/Ohne.base", base([])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada with a rather long name\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Breiten$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    await expect.poll(() => drawn(page)).toEqual({ "file.name": 150, status: 90, owner: 260 });
    // 500 px of columns on a 412 px screen: the table is as wide as its columns and scrolls.
    const table = page.getByTestId("m-basetable");
    expect(Math.round((await table.boundingBox())!.width)).toBe(500);
    expect(await page.locator(".m-basetable-wrap").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  } finally {
    sql.close();
  }
});

test("without stored widths the phone table keeps its automatic layout", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Ohne.base", base([])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada\n---\n# Alpha\n"],
    ]);
    await page.getByText(/^Ohne$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    expect(await page.getByTestId("m-basetable").evaluate((el) => getComputedStyle(el).tableLayout)).toBe("auto");
  } finally {
    sql.close();
  }
});

test("with one stored width the other columns keep sizing by their content and the table fits the screen", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Eine.base", base(["owner: 120"])],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada with a rather long name that would widen the column\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Eine$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    // The stored width holds against the long owner; it is not spread over the screen.
    await expect.poll(async () => (await drawn(page)).owner).toBe(120);
    const d = await drawn(page);
    const wrap = page.locator(".m-basetable-wrap");
    expect(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth), "no sideways scroll").toBe(false);
    expect(Math.round((await page.getByTestId("m-basetable").boundingBox())!.width)).toBe(await wrap.evaluate((el) => el.clientWidth));
    // The other columns take the rest of the screen between them.
    expect(d["file.name"] + d.status + d.owner).toBe(Math.round((await page.getByTestId("m-basetable").boundingBox())!.width));
  } finally {
    sql.close();
  }
});

const longLabel = (w: string[]) => base(w).replace("      - note.owner", "      - note.owner\n      - note.a_rather_long_property_name");
const narrowFiles = (name: string, w: string[]): Array<[string, string]> => [
  [`vault/${name}.base`, longLabel(w)],
  ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada with a rather long name\na_rather_long_property_name: x\n---\n# Alpha\n"],
];

test("narrow stored widths hold exactly: a table narrower than the screen is as wide as its columns, a long label does not widen its head (review 2026-12-29, F5)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, narrowFiles("Schmal", ["file.name: 80", "status: 70", "owner: 90", "a_rather_long_property_name: 70"]));
    await page.getByText(/^Schmal$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    await expect.poll(() => drawn(page)).toEqual({ "file.name": 80, status: 70, owner: 90, a_rather_long_property_name: 70 });
    expect(Math.round((await page.getByTestId("m-basetable").boundingBox())!.width)).toBe(310);
  } finally {
    sql.close();
  }
});

test("set columns wider than the screen beside unset ones are not squeezed, the table scrolls (review 2026-12-29, F5)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, narrowFiles("Zuviel", ["status: 200", "owner: 260"]));
    await page.getByText(/^Zuviel$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    await expect.poll(async () => { const d = await drawn(page); return [d.status, d.owner]; }).toEqual([200, 260]);
    expect(await page.locator(".m-basetable-wrap").evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  } finally {
    sql.close();
  }
});

test("a parent's disclosure stays whole in a first column of the narrowest width (review 2026-12-29, H1)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [
      ["vault/Kinder.base", base(["file.name: 60"]).replace("    plainva:", "    plainva:\n      subItemsProperty: parent")],
      ["vault/Projekte/Alpha.md", "---\nstatus: active\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", '---\nstatus: paused\nparent: "[[Alpha]]"\n---\n# Beta\n'],
    ]);
    await page.getByText(/^Kinder$/).first().click();
    const cell = page.locator('tr[data-row-title="Alpha"] td').first();
    const toggle = cell.locator("button");
    await expect(toggle).toBeVisible({ timeout: 20000 });
    const c = (await cell.boundingBox())!;
    const b = (await toggle.boundingBox())!;
    expect(b.x + b.width, "the disclosure ends inside its cell").toBeLessThanOrEqual(c.x + c.width + 0.5);
  } finally {
    sql.close();
  }
});

test("in a narrow stored column a relation chip and an e-mail or phone link stay whole and are hit (review 2026-12-29, F6)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  const linked = [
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
    "    plainva:",
    "      widths:",
    "        kunde: 60",
    "        mail: 60",
    "        phone: 60",
    "",
  ].join("\n");
  try {
    await open(page, [
      ["vault/Links.base", linked],
      ["vault/Kunden/ACME.md", "# ACME\n"],
      ["vault/Kunden/Kunde mit einem sehr langen Namen GmbH.md", "# Lang\n"],
      ["vault/Projekte/Alpha.md", '---\nkunde:\n  - "[[ACME]]"\n  - "[[Kunde mit einem sehr langen Namen GmbH]]"\nmail: ada.lovelace.with.a.long.address@example.com\nphone: "+49 30 1234 5678 90"\n---\n# Alpha\n'],
      ["vault/Projekte/Beta.md", '---\nkunde: "[[Nobody]]"\n---\n# Beta\n'],
    ]);
    await page.getByText(/^Links$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"] [data-testid="cell-contact-link"]')).toHaveCount(2, { timeout: 20000 });
    await expect.poll(async () => (await drawn(page)).mail).toBe(60);
    const controls = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-testid="m-basetable"] [data-testid^="cell-link-chip"], [data-testid="m-basetable"] [data-testid="cell-contact-link"]')).map((el) => {
        el.scrollIntoView({ block: "center", inline: "center" });
        const c = el.closest("td")!.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return { what: `${el.dataset.testid} ${el.textContent}`, inside: b.left >= c.left - 0.5 && b.right <= c.right + 0.5, hit: !!hit && (hit === el || el.contains(hit)) };
      })
    );
    expect(controls).toHaveLength(5);
    expect(controls.filter((c) => !c.inside || !c.hit)).toEqual([]);
  } finally {
    sql.close();
  }
});

test("a link inside a text value draws as on main: inline in its line, visible and hit, also when the value is longer than its cell (review 2026-12-29, F6)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  const text = [
    "filters:",
    "  and:",
    '    - file.folder == "Projekte"',
    "views:",
    "  - type: table",
    "    name: Table",
    "    order:",
    "      - file.name",
    "      - note.status",
    "      - note.owner",
    "",
  ].join("\n");
  try {
    await open(page, [
      ["vault/Fliesstext.base", text],
      ["vault/Projekte/Alpha.md", "---\nstatus: Siehe https://example.com/a/rather/long/path/that/runs/past/the/cell und mehr\nowner: Siehe [[Beta]] dort\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: kurz https://example.com\nowner: Bei [Ada](https://example.com/ada) nachlesen\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Fliesstext$/).first().click();
    // InlineTextLinks draws a web, a Markdown and a wiki link alike as .pv-web-link.
    await expect(page.locator('tr[data-row-title="Alpha"] .pv-web-link')).toHaveCount(2, { timeout: 20000 });
    const links = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-testid="m-basetable"] td .pv-web-link')).map((el) => {
        const td = el.closest("td")!;
        const c = td.getBoundingClientRect();
        const b = el.getClientRects()[0];
        const visible = Math.max(0, Math.min(b.right, c.right - parseFloat(getComputedStyle(td).paddingRight)) - Math.max(b.left, c.left));
        const hit = document.elementFromPoint(b.left + Math.min(visible, b.width) / 2, b.top + b.height / 2);
        return { what: el.textContent, display: getComputedStyle(el).display, visible: Math.round(visible), hit: !!hit && (hit === el || el.contains(hit)) };
      })
    );
    expect(links.length).toBe(4);
    for (const l of links) {
      // An inline link, as main draws it: it shares its line with the text around it.
      expect(l.display, l.what ?? "").toBe("inline");
      expect(l.visible, l.what ?? "").toBeGreaterThan(10);
      expect(l.hit, l.what ?? "").toBe(true);
    }
  } finally {
    sql.close();
  }
});
