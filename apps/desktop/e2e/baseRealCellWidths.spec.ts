import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { RealCellsWidthProbeWindow } from "./fixtures/realCellsWidthProbe";

// The database table with the REAL cell layer (useBaseCells), at the widths a
// view stores: beside a long paragraph, the proposal chip (ProposedValueChip),
// the button to a cell's comments and the editable rating each lie whole in
// their cell and a press at their middle reaches them, and the column is as
// wide with the long text as with a short one (review 2026-12-29, column
// widths round 3; the earlier probe drew a stand-in of the cell).
// Runs in Chromium and in WebKit (playwright.webkit.config.ts).

async function open(page: Page) {
  await page.route("**/__real_cell_widths", route => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0}#host{overflow:hidden}</style>
    </head><body><div id="host"></div><script type="module">
    import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;
    await import('/e2e/fixtures/realCellsWidthProbe.tsx');</script></body></html>` }));
  page.on("pageerror", error => console.log("Real cells probe:", error.message));
  await openProbePage(page, "/__real_cell_widths", () => !!(window as unknown as RealCellsWidthProbeWindow).realCellsWidthProbe);
}

test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1200, height: 800 }); await open(page); });

for (const extra of ["proposal", "comment"] as const) {
  for (const width of [60, 200]) {
    test(`the real ${extra} and rating beside a long paragraph are whole and pressable at width ${width}, and the column keeps its width`, async ({ page }) => {
      const measure = async (long: boolean) => {
        await page.evaluate(o => (window as unknown as RealCellsWidthProbeWindow).realCellsWidthProbe.mount(o), { widths: { notes: width, score: width }, extra, long, hostWidth: 1000 });
        const control = extra === "proposal" ? page.getByTestId("cell-proposed-notes") : page.getByTestId("cell-comments-notes");
        await expect(control).toBeVisible({ timeout: 15000 });
        await expect(page.locator('tbody tr').first().locator('td[data-col="score"] [role="radio"]')).toHaveCount(5);
        return page.evaluate(() => {
          const p = (window as unknown as RealCellsWidthProbeWindow).realCellsWidthProbe;
          return { notes: p.column("notes"), score: p.column("score"), lines: p.lines("notes"), controls: p.controls(["notes", "score"]) };
        });
      };
      const short = await measure(false);
      const long = await measure(true);
      console.log("ZZR", JSON.stringify({ browser: test.info().project.name, extra, width, short: { notes: short.notes, score: short.score }, long: { notes: long.notes, score: long.score, lines: long.lines }, controls: long.controls.map(c => `${c.col}:${c.name}:${c.width}:${c.inside ? "in" : "OUT"}:${c.hit ? "hit" : "MISS"}`) }));
      for (const m of [short, long]) {
        expect(m.controls.filter(c => c.col === "notes").length, "the notes cell draws its control").toBeGreaterThan(0);
        expect(m.controls.filter(c => c.col === "score").length, "five marks").toBe(5);
        for (const c of m.controls) {
          expect(c.inside, `${c.col} ${c.name} lies whole in its cell`).toBe(true);
          expect(c.hit, `${c.col} ${c.name} is reached at its middle`).toBe(true);
        }
      }
      expect(long.notes, "a long text does not widen the column").toBe(short.notes);
      expect(long.score).toBe(short.score);
      expect(long.notes).toBeGreaterThanOrEqual(width);
      // A comments button fits 200 px; the proposal chip keeps its words on one
      // line and the column takes what it needs, the same with any text beside it.
      if (width === 200 && extra === "comment") expect(long.notes).toBe(200);
      expect(long.lines, "the text wraps").toBeGreaterThan(1);
      // Where the control leaves the text too little room, the text takes a line of its own above it.
      if (extra === "proposal") expect(long.lines, "the text has the column's width, not what the chip leaves").toBeLessThan(20);
    });
  }
}
