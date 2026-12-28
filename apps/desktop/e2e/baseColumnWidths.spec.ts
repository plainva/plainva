import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { ColumnWidthsProbeWindow } from "./fixtures/columnWidthsProbe";

// The database table draws the column widths a view stores
// (views[i].plainva.widths): every column with a width is exactly that wide,
// also when several carry one, the others keep sizing by their content, and a
// table wider than its pane scrolls (Rückmeldung 2026-12-28 no. 4; before, the
// automatic layout spread the free space over every column and no stored width
// was drawn). An open cell editor and a head's buttons are never cut off by a
// narrow column (review 2026-12-28, A-H1). Runs in Chromium and in WebKit
// (playwright.webkit.config.ts).

async function open(page: Page) {
  await page.route("**/__column_widths", route => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}#host{overflow:hidden}</style>
    </head><body><div id="host"></div><script type="module">
    import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
    await import('/e2e/fixtures/columnWidthsProbe.tsx');</script></body></html>` }));
  page.on("pageerror", error => console.log("Column widths probe:", error.message));
  await openProbePage(page, "/__column_widths", () => !!(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe);
}
const probe = (page: Page) => ({
  mount: (o: { widths: Record<string, number>; hostWidth: number; selection?: boolean; columns?: string[]; editing?: string }) => page.evaluate(o => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.mount(o), o),
  drawn: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.drawn()),
  table: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.table()),
  editor: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.editor()),
  headButtonsCut: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.headButtonsCut()),
  persisted: () => page.evaluate(() => [...(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.persisted]),
});

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1200, height: 800 }); await open(page); });

for (const selection of [false, true]) {
  test(`every stored width is drawn exactly, also when several are set${selection ? " (with the selection column)" : ""}`, async ({ page }) => {
    const p = probe(page);
    for (const widths of [{ status: 300 }, { "file.name": 200, status: 140, owner: 150, notes: 160 }, { "file.name": 160, notes: 240 }]) {
      await p.mount({ widths, hostWidth: 1000, selection });
      await expect.poll(async () => { const d = await p.drawn(); return Object.keys(widths).map(c => d[c]); }).toEqual(Object.values(widths));
      // The columns without a width take what is left, the table its pane;
      // with every column set, the table is as wide as its columns.
      const unset = ["file.name", "status", "owner", "notes"].filter(c => !(c in widths));
      const sum = Object.values(widths).reduce((a, b) => a + b, 0);
      const table = (await p.table()).width;
      if (unset.length) expect(table).toBe(1000);
      else {
        const sel = await page.evaluate(() => Math.round(document.querySelector("th.pv-selcol")?.getBoundingClientRect().width ?? 0));
        expect(table, "as wide as its columns").toBe(sum + sel);
        expect(sel > 0).toBe(selection);
      }
    }
  });
}

test("a table whose widths exceed the pane scrolls instead of squeezing", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { "file.name": 400, status: 400, owner: 400 }, hostWidth: 1000 });
  await expect.poll(async () => (await p.drawn()).status).toBe(400);
  const d = await p.drawn();
  expect([d["file.name"], d.owner]).toEqual([400, 400]);
  expect(d.notes, "the column without a width keeps its content's narrowest form").toBeGreaterThan(0);
  expect((await p.table()).width).toBe(1200 + d.notes);
  expect(await page.locator(".custom-scrollbar").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
});

test("with one stored width the other columns keep sizing by their content and the table fits its pane", async ({ page }) => {
  const p = probe(page);
  // Before (review 2026-12-28, A-F1) one stored width turned the table fixed:
  // every other column got an equal share of at least 120 px and a table of
  // seven columns scrolled sideways where the automatic layout had fitted.
  // (The heads of the six other columns need about 780 px for their buttons,
  // so the pane is 1200 px: 400 + 780 fit.)
  const columns = ["file.name", "status", "owner", "tags", "kunde", "due", "notes"];
  await p.mount({ widths: {}, hostWidth: 1200, columns });
  const auto = await p.drawn();
  await p.mount({ widths: { notes: 400 }, hostWidth: 1200, columns });
  await expect.poll(async () => (await p.drawn()).notes).toBe(400);
  const d = await p.drawn();
  expect((await p.table()).width).toBe(1200);
  expect(await page.locator(".custom-scrollbar").evaluate(el => el.scrollWidth > el.clientWidth), "no sideways scroll").toBe(false);
  // The others keep the order of their content widths from the automatic layout.
  const others = columns.filter(c => c !== "notes");
  expect([...others].sort((a, b) => d[a] - d[b])).toEqual([...others].sort((a, b) => auto[a] - auto[b]));
});

for (const c of [
  { label: "a column without a width beside a stored one", widths: { notes: 400 }, editing: "tags" },
  { label: "a relation column without a width beside a stored one", widths: { notes: 400 }, editing: "kunde" },
  { label: "a tags column pulled to 100 px", widths: { tags: 100 }, editing: "tags" },
  { label: "a relation column pulled to 140 px", widths: { kunde: 140 }, editing: "kunde" },
  { label: "a tags column pulled to the minimum", widths: { tags: 60 }, editing: "tags" },
]) {
  test(`an open cell editor is never cut off by its column: ${c.label}`, async ({ page }) => {
    const p = probe(page);
    const columns = ["file.name", "status", "owner", "tags", "kunde", "due", "notes"];
    await p.mount({ widths: c.widths, hostWidth: 1000, columns, editing: c.editing });
    await expect.poll(() => p.editor()).not.toBeNull();
    const e = (await p.editor())!;
    // The editor keeps its own width (at least 170 px, base.css); the column
    // widens for it rather than cutting it (review 2026-12-28, A-H1).
    expect(e.editorWidth).toBeGreaterThanOrEqual(170);
    expect(e.cutByCell).toBe(0);
    expect(e.insideCell, JSON.stringify(e)).toBe(true);
    expect(e.editorRight).toBeLessThanOrEqual(e.paneRight);
    // Another stored width stays exact while a cell is edited.
    if ("notes" in c.widths) expect((await p.drawn()).notes).toBe(400);
  });
}

test("a head keeps its buttons whole, also at the narrowest width, and a resize persists what it draws", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { status: 60 }, hostWidth: 1000 });
  await expect.poll(() => p.headButtonsCut()).toEqual({ status: 0, owner: 0, notes: 0 });
  // Pull owner far below what its head needs: the column stops at the head's
  // buttons and that is the width stored, so the file says what is drawn.
  const handle = page.locator('th[data-col="owner"] .base-col-resize');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 400, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  const [saved] = await p.persisted();
  expect(saved.col).toBe("owner");
  expect(saved.width).toBe((await p.drawn()).owner);
  expect((await p.headButtonsCut()).owner).toBe(0);
});

test("without a stored width the table keeps sizing columns by their content", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: {}, hostWidth: 1000 });
  const d = await p.drawn();
  expect(d.status).toBeLessThan(d.notes);
  expect((await p.table()).width).toBe(1000);
});

test("a resize draws the width under the pointer and persists what it drew", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { "file.name": 200, notes: 300 }, hostWidth: 1000 });
  const handle = page.locator('th[data-col="status"] .base-col-resize');
  const box = (await handle.boundingBox())!;
  const before = (await p.drawn()).status;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 4 });
  expect((await p.drawn()).status).toBe(before + 60);
  await page.mouse.up();
  await expect.poll(() => p.persisted()).toEqual([{ col: "status", width: before + 60 }]);
  const d = await p.drawn();
  expect([d["file.name"], d.status, d.notes]).toEqual([200, before + 60, 300]);
});
