import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { ColumnWidthsProbeWindow } from "./fixtures/columnWidthsProbe";

// The database table draws the column widths a view stores
// (views[i].plainva.widths): every column with a width is exactly that wide,
// also when several carry one, and a table wider than its pane scrolls
// (Rückmeldung 2026-12-28 no. 4; before, the automatic layout spread the free
// space over every column and no stored width was drawn). Runs in Chromium and
// in WebKit (playwright.webkit.config.ts).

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
  mount: (o: { widths: Record<string, number>; hostWidth: number; selection?: boolean }) => page.evaluate(o => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.mount(o), o),
  drawn: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.drawn()),
  table: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.table()),
  persisted: () => page.evaluate(() => [...(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.persisted]),
});

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1200, height: 800 }); await open(page); });

for (const selection of [false, true]) {
  test(`every stored width is drawn exactly, also when several are set${selection ? " (with the selection column)" : ""}`, async ({ page }) => {
    const p = probe(page);
    for (const widths of [{ status: 300 }, { "file.name": 200, status: 100, owner: 120, notes: 150 }, { "file.name": 160, notes: 240 }]) {
      await p.mount({ widths, hostWidth: 1000, selection });
      await expect.poll(async () => { const d = await p.drawn(); return Object.keys(widths).map(c => d[c]); }).toEqual(Object.values(widths));
      // The columns without a width take what is left, the table its pane;
      // with every column set, the table is as wide as its columns.
      const d = await p.drawn();
      const unset = ["file.name", "status", "owner", "notes"].filter(c => !(c in widths));
      for (const c of unset) expect(d[c], c).toBeGreaterThanOrEqual(120);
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
  expect(d.notes).toBe(120);
  expect((await p.table()).width).toBe(1320);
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
