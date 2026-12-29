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
/** Records what a tap hands to the system browser (as base-reference-chips.spec.ts). */
const captureOpen = () => {
  const w = window as Window & { __opened?: string[] };
  w.__opened = [];
  window.open = ((url?: string | URL) => {
    w.__opened!.push(String(url));
    return null;
  }) as typeof window.open;
};
const opened = (page: Page) => page.evaluate(() => (window as Window & { __opened?: string[] }).__opened ?? []);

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

test("in a narrow stored column a relation chip stays whole, and an e-mail or phone value wraps as on the desktop: all of it visible, inside its cell, and a tap opens it (review 2026-12-29, F6, F7)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  await context.addInitScript(captureOpen);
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
        const td = el.closest("td")!;
        const c = td.getBoundingClientRect();
        const b = el.getBoundingClientRect();
        const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
        return {
          what: `${el.dataset.testid} ${el.textContent}`,
          contact: el.dataset.testid === "cell-contact-link",
          inside: b.left >= c.left - 0.5 && b.right <= c.right + 0.5 && b.bottom <= c.bottom + 0.5,
          hit: !!hit && (hit === el || el.contains(hit)),
          // Nothing of the value is cut: its box holds all of its text.
          whole: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
          lines: Math.round(b.height / lh),
        };
      })
    );
    expect(controls).toHaveLength(5);
    expect(controls.filter((c) => !c.inside || !c.hit)).toEqual([]);
    const contacts = controls.filter((c) => c.contact);
    expect(contacts.filter((c) => !c.whole)).toEqual([]);
    // The long address takes more lines in 60 px, as on the desktop.
    expect(contacts.find((c) => c.what.includes("ada.lovelace"))!.lines).toBeGreaterThan(1);
    // A tap opens it.
    await page.locator('tr[data-row-title="Alpha"] [data-testid="cell-contact-link"]', { hasText: "ada.lovelace" }).click();
    await expect.poll(() => opened(page)).toContain("mailto:ada.lovelace.with.a.long.address@example.com");
  } finally {
    sql.close();
  }
});

test("in a column without a width an e-mail value stays one line and ellipsizes inside its cell, as before (review 2026-12-29, F6, F7)", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  const text = ["filters:", "  and:", '    - file.folder == "Projekte"', "properties:", "  note.mail:", "    plainva:", "      input: email",
    "views:", "  - type: table", "    name: Table", "    order:", "      - file.name", "      - note.mail", ""].join("\n");
  try {
    await open(page, [
      ["vault/Ohne.base", text],
      ["vault/Projekte/Alpha.md", `---\nmail: ${"ada.lovelace.with.an.address.longer.than.forty.percent".repeat(2)}@example.com\n---\n# Alpha\n`],
    ]);
    await page.getByText(/^Ohne$/).first().click();
    const link = page.locator('tr[data-row-title="Alpha"] [data-testid="cell-contact-link"]');
    await expect(link).toHaveCount(1, { timeout: 20000 });
    const m = await link.evaluate((el) => {
      const td = el.closest("td")!;
      const c = td.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      return { right: b.right <= c.right + 0.5, cut: el.scrollWidth > el.clientWidth + 1, ellipsis: getComputedStyle(el).textOverflow, oneLine: b.height < parseFloat(getComputedStyle(el).fontSize) * 2 };
    });
    expect(m).toEqual({ right: true, cut: true, ellipsis: "ellipsis", oneLine: true });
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

test("in a column with a width a long value wraps as on the desktop, so a link behind text stays visible and hit; a column without one stays one line (review 2026-12-29, F7)", async ({ page, context }) => {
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
    "    plainva:",
    "      widths:",
    "        status: 60",
    "",
  ].join("\n");
  try {
    await open(page, [
      ["vault/Umbruch.base", text],
      ["vault/Projekte/Alpha.md", "---\nstatus: Siehe https://ex.com dort\nowner: Siehe https://example.com/a/rather/long/path/that/runs/past/the/cell dort\n---\n# Alpha\n"],
      ["vault/Projekte/Beta.md", "---\nstatus: Siehe [[Alpha]] dort\nowner: kurz\n---\n# Beta\n"],
    ]);
    await page.getByText(/^Umbruch$/).first().click();
    await expect(page.locator('tr[data-row-title="Beta"] .pv-web-link')).toHaveCount(1, { timeout: 20000 });
    const m = await page.evaluate(() => {
      const out: Record<string, { visible: number; hit: boolean; lines: number }> = {};
      for (const tr of Array.from(document.querySelectorAll<HTMLElement>('[data-testid="m-basetable"] tbody tr[data-row-title]'))) {
        const tds = Array.from(tr.querySelectorAll<HTMLElement>("td"));
        tds.forEach((td, i) => {
          const el = td.querySelector<HTMLElement>(".pv-web-link");
          if (!el) return;
          const c = td.getBoundingClientRect();
          const inner = { left: c.left + parseFloat(getComputedStyle(td).paddingLeft), right: c.right - parseFloat(getComputedStyle(td).paddingRight) };
          const rects = Array.from(el.getClientRects());
          const visible = rects.reduce((sum, b) => sum + Math.max(0, Math.min(b.right, inner.right) - Math.max(b.left, inner.left)), 0);
          const first = rects.find((b) => Math.min(b.right, inner.right) - Math.max(b.left, inner.left) > 2) ?? rects[0];
          const x = Math.max(first.left, inner.left) + 2;
          const hit = document.elementFromPoint(x, first.top + first.height / 2);
          // The lines of the cell's own text: a cell is as tall as its row, so its height says nothing.
          const range = document.createRange();
          range.selectNodeContents(td);
          const tops = Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => r.top).sort((a, b) => a - b);
          const lines = tops.filter((t, j) => j === 0 || t - tops[j - 1] > 6).length;
          const text = td.textContent ?? "";
          out[`${tr.dataset.rowTitle}#${i}:${text.slice(0, 5)}`] = { visible: Math.round(visible), hit: !!hit && (hit === el || el.contains(hit)), lines };
        });
      }
      return out;
    });
    const entries = Object.entries(m);
    // Alpha's status (width 60) and owner (no width), Beta's status (width 60).
    expect(entries.length, JSON.stringify(m)).toBe(3);
    for (const [k, v] of entries) {
      if (k.startsWith("Alpha#2")) {
        // Without a width the cell stays one line, as before.
        expect(v.lines, k).toBe(1);
        continue;
      }
      expect(v.visible, k).toBeGreaterThan(10);
      expect(v.hit, k).toBe(true);
      expect(v.lines, k).toBeGreaterThan(1);
    }
  } finally {
    sql.close();
  }
});

// ── Setting a width on the phone (maintainer 2026-12-29, mockup
// Spaltenbreite_Telefon_setzen_2026-12-29): a tap on a column's head opens its
// sheet, whose steps write views[i].plainva.widths as the desktop's pull does.

async function readText(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (path) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    const file = await fs.readFile({ path, directory: "DATA" }).catch(() => null);
    if (!file) return null;
    if (file.data instanceof Blob) return new TextDecoder().decode(new Uint8Array(await file.data.arrayBuffer()));
    return typeof file.data === "string" ? file.data : null;
  }, path);
}
const notes: Array<[string, string]> = [
  ["vault/Projekte/Alpha.md", "---\nstatus: active\nowner: Ada\n---\n# Alpha\n"],
  ["vault/Projekte/Beta.md", "---\nstatus: paused\nowner: Grace\n---\n# Beta\n"],
];
const chip = (page: Page, name: string) => page.locator(".m-sheet .pv-chip", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) });

test("a tap on a column's head opens its sheet: a step writes the width, Automatic removes it, and nothing else in the file changes", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    const before = base(["file.name: 173"]);
    await open(page, [["vault/Breiten.base", before], ...notes]);
    await page.getByText(/^Breiten$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });

    await page.locator('th[data-col="status"] .m-th-button').click();
    await expect(page.locator(".m-sheet .m-sheet-title")).toHaveText(/status/i);
    await expect(page.locator(".m-sheet").getByText("Width in this view")).toBeVisible();
    await expect(chip(page, "Automatic")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".m-sheet").getByText("Applies to this view only.", { exact: false })).toBeVisible();

    // A step: the width beside the one pulled on the desktop, the rest of the file as it was.
    await chip(page, "Medium · 140").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toBe(base(["file.name: 173", "status: 140"]));
    await expect(chip(page, "Medium · 140")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await drawn(page)).status).toBe(140);

    // Another step replaces it.
    await chip(page, "Wide · 220").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toBe(base(["file.name: 173", "status: 220"]));

    // Automatic removes it: the file is byte for byte what it was.
    await chip(page, "Automatic").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toBe(before);
    await expect.poll(async () => (await drawn(page)).status).not.toBe(140);
    // Back to sizing by its content: the cell gets no cap (cappedCellStyle) any more.
    await expect(page.locator('tr[data-row-title="Alpha"] td').nth(1)).not.toHaveCSS("white-space", "normal");
    await expect(chip(page, "Automatic")).toHaveAttribute("aria-pressed", "true");
  } finally {
    sql.close();
  }
});

test("the name column's head opens a sheet with only its width: a desktop width shows as its own marked chip until a step replaces it, Automatic removes the last width", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    await open(page, [["vault/Breiten.base", base(["file.name: 173"])], ...notes]);
    await page.getByText(/^Breiten$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });

    await page.locator('th[data-col="file.name"] .m-th-button').click();
    await expect(page.locator(".m-sheet .m-sheet-title")).toHaveText("Column: Name");
    // Only the width: no field type, no rename.
    await expect(page.locator(".m-sheet .m-sectionlabel")).toHaveCount(1);
    const custom = page.locator(".m-sheet").getByTestId("column-width-custom");
    await expect(custom).toHaveText("Custom · 173 px");
    await expect(custom).toHaveClass(/is-on/);
    for (const name of ["Automatic", "Narrow · 80", "Medium · 140", "Wide · 220"]) await expect(chip(page, name)).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".m-sheet").getByText("A custom width, for example dragged on the desktop.", { exact: false })).toBeVisible();

    await chip(page, "Narrow · 80").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toBe(base(["file.name: 80"]));
    await expect(custom).toHaveCount(0);
    await expect.poll(async () => (await drawn(page))["file.name"]).toBe(80);

    // The last width removed: no `widths` (nor `plainva`) stays behind.
    await chip(page, "Automatic").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toBe(base([]));
    await expect(page.locator('th[data-col="file.name"]')).not.toHaveAttribute("style", /width/);
  } finally {
    sql.close();
  }
});

test("a pick the column already has writes nothing", async ({ page, context }) => {
  const sql = await installSqlBridge(context);
  await context.addInitScript(settings);
  try {
    // A comment as written by hand: any write of the whole file would drop or move it.
    const before = "# kept as written\n" + base(["status: 140"]);
    await open(page, [["vault/Breiten.base", before], ...notes]);
    await page.getByText(/^Breiten$/).first().click();
    await expect(page.locator('tr[data-row-title="Alpha"]')).toBeVisible({ timeout: 20000 });
    const closeSheet = () => page.locator(".m-sheet-backdrop").click({ position: { x: 8, y: 8 } });
    // The step the column has, and Automatic on the name column, which has no width.
    await page.locator('th[data-col="status"] .m-th-button').click();
    await expect(chip(page, "Medium · 140")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "Medium · 140").click();
    await closeSheet();
    await page.locator('th[data-col="file.name"] .m-th-button').click();
    await expect(chip(page, "Automatic")).toHaveAttribute("aria-pressed", "true");
    await chip(page, "Automatic").click();
    await closeSheet();
    // A write would be on its way within this time (the sheet writes on the tap).
    await page.waitForTimeout(1500);
    expect(await readText(page, "vault/Breiten.base")).toBe(before);
    // A real step writes its width. (The write of a view change re-serializes
    // the whole file in both shells, and a hand-written comment does not stay;
    // that is the shared write of every view change, reported apart.)
    await page.locator('th[data-col="status"] .m-th-button').click();
    await chip(page, "Wide · 220").click();
    await expect.poll(() => readText(page, "vault/Breiten.base")).toContain("        status: 220\n");
  } finally {
    sql.close();
  }
});

