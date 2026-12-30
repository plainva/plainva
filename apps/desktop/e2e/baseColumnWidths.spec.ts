import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import type { ColumnWidthsProbeWindow } from "./fixtures/columnWidthsProbe";

// The database table draws the column widths a view stores
// (views[i].plainva.widths): every column with a width is exactly that wide,
// also when several carry one, the others keep sizing by their content, and a
// table wider than its pane scrolls (Rückmeldung 2026-12-28 no. 4; before, the
// automatic layout spread the free space over every column and no stored width
// was drawn). An open cell editor and a head's buttons are never cut off by a
// narrow column (review 2026-12-28, A-H1), nor is a control a cell draws in
// place, the rating's marks or the disclosure of sub-items (review 2026-12-29,
// H1); a press on a column's grip that does not pull stores nothing (F1).
// Runs in Chromium and in WebKit (playwright.webkit.config.ts).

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
  mount: (o: { widths: Record<string, number>; hostWidth: number; selection?: boolean; columns?: string[]; editing?: string; subItems?: boolean; extra?: "comment" | "proposal"; extraCol?: string; title?: string; shortText?: boolean; emptyNotes?: boolean; ratingMax?: number }) => page.evaluate(o => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.mount(o), o),
  controls: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.controls()),
  cell: (col: string) => page.evaluate(c => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.cell(c), col),
  rated: () => page.evaluate(() => [...(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.rated]),
  drawn: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.drawn()),
  table: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.table()),
  editor: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.editor()),
  headButtonsCut: () => page.evaluate(() => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.headButtonsCut()),
  persisted: () => page.evaluate(() => [...(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.persisted]),
  setWidths: (w: Record<string, number>) => page.evaluate(w => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.setWidths(w), w),
  cellState: (col: string) => page.evaluate(c => (window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe.cellState(c), col),
});

/**
 * The drawn widths once the mount has drawn and holds still: every head
 * drawn, and two reads in a row the same. Read straight after mount(), WebKit
 * raced the first draw (review 2026-12-29, F2).
 */
async function settled(p: ReturnType<typeof probe>): Promise<Record<string, number>> {
  let last = "";
  await expect.poll(async () => {
    const d = await p.drawn();
    const now = JSON.stringify(d);
    const still = Object.keys(d).length > 0 && Object.values(d).every(w => w > 0) && now === last;
    last = now;
    return still;
  }).toBe(true);
  return p.drawn();
}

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
  const auto = await settled(p);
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
  const d = await settled(p);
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

for (const width of [60, 100]) {
  test(`a rating in a column of width ${width} is never cut off, and its fifth mark takes a press (review 2026-12-29, H1)`, async ({ page }) => {
    const p = probe(page);
    await p.mount({ widths: { score: width }, hostWidth: 1000, columns: ["file.name", "score", "status"] });
    const marks = page.locator('td[data-col="score"]').first().getByRole("radio");
    await expect(marks).toHaveCount(5);
    // The column widens for the marks, as it does for its head's buttons.
    await expect.poll(() => p.controls()).toEqual({ "score@1": 0, "score@2": 0 });
    const cell = (await page.locator('td[data-col="score"]').first().boundingBox())!;
    const fifth = (await marks.nth(4).boundingBox())!;
    expect(fifth.x + fifth.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
    await marks.nth(4).click();
    expect(await p.rated()).toEqual([5]);
    // Drawing the marks whole stores nothing.
    expect(await p.persisted()).toEqual([]);
  });
}

test("the first column of sub-items keeps its disclosure whole at the narrowest width (review 2026-12-29, H1)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { "file.name": 60 }, hostWidth: 1000, columns: ["file.name", "status"], subItems: true });
  await expect(page.locator('td[data-col="file.name"] button').first()).toBeVisible();
  await expect.poll(async () => Object.entries(await p.controls()).filter(([k, v]) => k.startsWith("file.name@") && v > 0)).toEqual([]);
});

test("a press on a column's grip that does not pull stores no width (review 2026-12-29, F1)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { "file.name": 200 }, hostWidth: 1000 });
  await expect.poll(async () => (await p.drawn())["file.name"]).toBe(200);
  const before = await settled(p);
  for (const col of ["status", "file.name"]) {
    const handle = page.locator(`th[data-col="${col}"] .base-col-resize`);
    const box = (await handle.boundingBox())!;
    for (const travel of [0, 2]) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      if (travel) await page.mouse.move(box.x + box.width / 2 + travel, box.y + box.height / 2);
      await page.mouse.up();
    }
  }
  expect(await p.persisted()).toEqual([]);
  expect(await p.drawn()).toEqual(before);
});

test("a cancelled pull stores nothing and draws the width it had (review 2026-12-29, F3)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { status: 200 }, hostWidth: 1000 });
  const handle = page.locator('th[data-col="status"] .base-col-resize');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2, { steps: 4 });
  expect((await p.drawn()).status).toBe(120);
  await handle.dispatchEvent("pointercancel");
  await page.mouse.up();
  expect(await p.persisted()).toEqual([]);
  expect((await p.drawn()).status).toBe(200);
});

test("a pull below the narrowest width stops there in what it draws and stores (review 2026-12-29, F2)", async ({ page }) => {
  const p = probe(page);
  // The pull ends far below the narrowest width: what is drawn is what is stored.
  await p.mount({ widths: { status: 200 }, hostWidth: 1000 });
  const handle = page.locator('th[data-col="status"] .base-col-resize');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 500, box.y + box.height / 2, { steps: 4 });
  const during = (await p.drawn()).status;
  await page.mouse.up();
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  const [saved] = await p.persisted();
  expect(saved.width).toBe((await p.drawn()).status);
  expect(saved.width).toBe(during);
  expect(saved.width).toBeGreaterThanOrEqual(60);
});

// A cell without a cap still does not widen its column for its TEXT: only the
// control beside it counts (coordination 2026-12-29). With a width, the column
// is exactly as wide with a long text as with a short one: the width, or what
// the control needs where that is more. Each case logs its numbers (ZZN) so
// the same measure can run against main's table (ZZN_MEASURE_ONLY).
const TITLES = {
  spaces: "A project title of about one hundred and twenty characters that goes on and on so that it must wrap in a column",
  nospaces: "Aprojecttitleofaboutonehundredandtwentycharacterswithoutanyspaceatallsothatnothingbutawrapanywherecanbreakittoallow",
};
const measureOnly = !!process.env.ZZN_MEASURE_ONLY;
type Case = { col: string; mount: (width: number | undefined, long: boolean) => Parameters<ReturnType<typeof probe>["mount"]>[0] };
const CASES: Record<string, Case> = {
  ...Object.fromEntries(Object.entries(TITLES).map(([name, title]) => [`the first column of sub-items with a long title (${name})`, {
    col: "file.name",
    mount: (width, long) => ({ widths: width ? { "file.name": width } : {}, hostWidth: 1000, columns: ["file.name", "status"], subItems: true, title: long ? title : undefined }),
  }])),
  ...Object.fromEntries((["comment", "proposal"] as const).map((extra) => [`a long paragraph beside a ${extra}`, {
    col: "notes",
    mount: (width, long) => ({ widths: width ? { notes: width } : {}, hostWidth: 1000, columns: ["file.name", "notes", "status"], extra, shortText: !long }),
  }])),
};
for (const width of [60, 200, undefined]) {
  for (const [name, c] of Object.entries(CASES)) {
    test(`${name} wraps and does not widen its column, width ${width ?? "none"} (coordination 2026-12-29)`, async ({ page, browserName }) => {
      const p = probe(page);
      const measure = async (long: boolean) => {
        await p.mount(c.mount(width, long));
        await page.locator(`td[data-col="${c.col}"] button`).first().waitFor({ state: "attached" });
        return { column: (await p.drawn())[c.col], lines: (await p.cell(c.col)).lines, cut: Object.values(await p.controls()).filter((v) => v > 0).length };
      };
      const short = await measure(false);
      const long = await measure(true);
      console.log("ZZN " + JSON.stringify({ browserName, case: name, width: width ?? null, short, long }));
      if (measureOnly) return;
      expect(long.cut, "no control cut off").toBe(0);
      if (width === undefined) return;
      expect(long.column, "the long text adds nothing to the column").toBe(short.column);
      expect(long.column).toBeGreaterThanOrEqual(width);
      if (width === 200) expect(long.column).toBe(200);
      expect(long.lines, "the text wraps").toBeGreaterThan(1);
    });
  }
}

/** Pull a column's edge by `dx` and let go; returns what was drawn just before release. */
async function pull(page: Page, p: ReturnType<typeof probe>, col: string, dx: number, release = true): Promise<number> {
  const handle = page.locator(`th[data-col="${col}"] .base-col-resize`);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, { steps: 4 });
  const during = (await p.drawn())[col];
  if (release) await page.mouse.up();
  return during;
}

// What a pull stores comes only from what the column always carries: its head's
// buttons, a rating's marks, the disclosure of sub-items. A proposal, a comments
// button and an open editor widen what is drawn while they are there, never what
// is stored (review 2026-12-29, F1: beside a proposal a pull to 60 stored 184).
for (const [label, extra] of [
  ["a proposal", { extra: "proposal" as const, shortText: true }],
  ["a comments button", { extra: "comment" as const, shortText: true }],
  ["an open editor", { editing: "notes" }],
] as const) {
  test(`beside ${label} a pull below the narrowest width stores what the column needs without it (review 2026-12-29, F1)`, async ({ page }) => {
    const p = probe(page);
    const columns = ["file.name", "notes", "status"];
    await p.mount({ widths: { notes: 200 }, hostWidth: 1000, columns });
    await settled(p);
    await pull(page, p, "notes", -500);
    await expect.poll(async () => (await p.persisted()).length).toBe(1);
    const plain = (await p.persisted())[0].width;

    await p.mount({ widths: { notes: 200 }, hostWidth: 1000, columns, ...extra });
    await settled(p);
    const during = await pull(page, p, "notes", -500);
    await expect.poll(async () => (await p.persisted()).length).toBe(1);
    const [saved] = await p.persisted();
    expect(saved).toEqual({ col: "notes", width: plain });
    if (label === "a proposal") expect(during, "the proposal still widens what is drawn").toBeGreaterThan(plain);
  });
}

test("a rating's marks count for what a pull stores, also with ten of them (review 2026-12-29, F1, F3)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { score: 60 }, hostWidth: 1000, columns: ["file.name", "score", "status"], ratingMax: 10 });
  const marks = page.locator('td[data-col="score"]').first().getByRole("radio");
  await expect(marks).toHaveCount(10);
  await expect.poll(() => p.controls()).toEqual({ "score@1": 0, "score@2": 0 });
  const cell = (await page.locator('td[data-col="score"]').first().boundingBox())!;
  const tenth = (await marks.nth(9).boundingBox())!;
  expect(tenth.x + tenth.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
  await marks.nth(9).click();
  expect(await p.rated()).toEqual([10]);
  const drawn = (await settled(p)).score;
  expect(drawn).toBeGreaterThan(200);
  await pull(page, p, "score", -40);
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  expect((await p.persisted())[0]).toEqual({ col: "score", width: drawn });
});

test("during a pull a cell with a control keeps its class and follows the width under the pointer (review 2026-12-29, F3)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { score: 300, notes: 200 }, hostWidth: 1200, columns: ["file.name", "score", "notes"] });
  await settled(p);
  await pull(page, p, "score", 60, false);
  const td = page.locator('td[data-col="score"]').first();
  await expect(td).toHaveClass(/base-cell--controls/);
  expect(await td.evaluate((el) => el.style.getPropertyValue("--base-col-w"))).toBe("360px");
  // The cell has no cap of its own: the column widens for its marks.
  expect(await td.evaluate((el) => el.style.maxWidth)).toBe("");
  await page.mouse.up();
  await expect.poll(() => p.persisted()).toEqual([{ col: "score", width: 360 }]);
});

test("a capped cell clips and wraps from the first move of a pull, before React draws it (review 2026-12-29, F4)", async ({ page }) => {
  const p = probe(page);
  // status has no width yet: its cells carry no cap until the pull gives one.
  await p.mount({ widths: {}, hostWidth: 1000, columns: ["file.name", "status", "notes"] });
  await settled(p);
  const td = page.locator('td[data-col="notes"]').first();
  expect(await td.evaluate((el) => [el.style.overflow, el.style.overflowWrap, el.style.whiteSpace])).toEqual(["", "", ""]);
  await pull(page, p, "notes", -80, false);
  // All of cappedCellStyle, as React sets it (white-space too: on the desktop
  // it draws nothing different, the DOM reads as a fresh draw; F-F, ML3).
  expect(await td.evaluate((el) => [el.style.overflow, el.style.overflowWrap, el.style.whiteSpace])).toEqual(["hidden", "anywhere", "normal"]);
  await page.mouse.up();
});

test("an empty cell with a proposal draws the chip alone, whole at the narrowest width (review 2026-12-29, F3)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { notes: 60 }, hostWidth: 1000, columns: ["file.name", "notes", "status"], extra: "proposal", emptyNotes: true });
  const td = page.locator('td[data-col="notes"]').first();
  const chip = td.locator(".base-cell-proposed");
  await expect(chip).toBeVisible();
  await expect.poll(async () => (await p.controls())["notes@1"]).toBe(0);
  // The empty text takes no line of its own above the chip.
  await expect(td.locator(".base-cell-text")).toBeHidden();
  const cell = (await td.boundingBox())!;
  const c = (await chip.boundingBox())!;
  expect(c.y - cell.y).toBeLessThan(cell.height / 2);
});

for (const how of ["Escape", "the window losing focus"] as const) {
  test(`${how} gives a running pull up: it stores nothing and draws the width it had (review 2026-12-29, F7)`, async ({ page }) => {
    const p = probe(page);
    await p.mount({ widths: { status: 200 }, hostWidth: 1000 });
    await settled(p);
    expect(await pull(page, p, "status", -80, false)).toBe(120);
    if (how === "Escape") await page.keyboard.press("Escape");
    else await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect((await p.drawn()).status).toBe(200);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect(await p.persisted()).toEqual([]);
    expect((await p.drawn()).status).toBe(200);
  });
}

// Oracle head against main for what a pull stores (review 2026-12-29, F1).
// main stored max(pulled, the width drawn at the release); the head measures
// the drawn width without what widens a column only while it is there (a
// proposal, a comments button, an open editor). So the two may differ only
// where such a thing stands in the pulled column, and there the head stores
// what the same pull stores without it. Everywhere else, every travel, both
// directions, the dead zone, a rating, the disclosure of sub-items: the same
// number as main.
test("oracle: a pull stores what main stored, except beside a proposal, a comments button or an open editor, where it stores what it stores without them (review 2026-12-29, F1)", async ({ page }) => {
  test.setTimeout(240_000);
  const p = probe(page);
  type Mount = Parameters<typeof p.mount>[0];
  const cases: { label: string; col: string; mount: Mount; transient: boolean }[] = [
    { label: "plain", col: "notes", mount: { widths: { notes: 200 }, hostWidth: 1000, columns: ["file.name", "notes", "status"] }, transient: false },
    { label: "unset", col: "notes", mount: { widths: {}, hostWidth: 1000, columns: ["file.name", "notes", "status"] }, transient: false },
    { label: "rating", col: "score", mount: { widths: { score: 200 }, hostWidth: 1000, columns: ["file.name", "score", "status"] }, transient: false },
    { label: "rating ten", col: "score", mount: { widths: { score: 300 }, hostWidth: 1000, columns: ["file.name", "score", "status"], ratingMax: 10 }, transient: false },
    { label: "sub-items", col: "file.name", mount: { widths: { "file.name": 200 }, hostWidth: 1000, columns: ["file.name", "notes", "status"], subItems: true }, transient: false },
    { label: "proposal", col: "notes", mount: { widths: { notes: 200 }, hostWidth: 1000, columns: ["file.name", "notes", "status"], extra: "proposal", shortText: true }, transient: true },
    { label: "comments", col: "notes", mount: { widths: { notes: 200 }, hostWidth: 1000, columns: ["file.name", "notes", "status"], extra: "comment", shortText: true }, transient: true },
    { label: "editor", col: "notes", mount: { widths: { notes: 200 }, hostWidth: 1000, columns: ["file.name", "notes", "status"], editing: "notes" }, transient: true },
  ];
  const travels = [-500, -120, -10, 2, 5, 60, 300];
  const plainOf = new Map<string, number | undefined>();
  const differs: string[] = [];
  for (const c of cases) {
    for (const dx of travels) {
      await p.mount(c.mount);
      const before = await settled(p);
      const startW = before[c.col];
      const during = await pull(page, p, c.col, dx);
      await page.waitForTimeout(100);
      const saved = (await p.persisted()).find((x) => x.col === c.col)?.width;
      const main = Math.abs(dx) < 3 ? undefined : Math.max(60, Math.round(startW + dx), Math.round(during));
      const key = `${c.col}:${JSON.stringify(c.mount.widths)}:${dx}`;
      if (!c.transient) {
        plainOf.set(key, saved);
        expect(saved, `${c.label} ${dx}`).toBe(main);
      } else {
        // Without the transient thing, the same column and pull.
        const plain = plainOf.get(key);
        expect(saved, `${c.label} ${dx}`).toBe(plain);
        if (saved !== main) differs.push(`${c.label} ${dx}: main ${main}, head ${saved}`);
      }
    }
  }
  console.log(`F1 oracle, head differs from main in: ${differs.join("; ") || "none"}`);
  // A proposal is wider than the narrowest width: a pull below it differs.
  expect(differs.some((d) => d.startsWith("proposal -500"))).toBe(true);
});

// A pull starts from the width that lasts: beside an open editor the column is
// drawn wider, and a pull of -120 from there stored 176 where the same pull
// without the editor stores 84 (review 2026-12-29, F1, head-against-main oracle).
test("beside an open editor a pull starts from the column's lasting width, not from the editor's (review 2026-12-29, F1)", async ({ page }) => {
  const p = probe(page);
  const columns = ["file.name", "notes", "status"];
  await p.mount({ widths: { notes: 200 }, hostWidth: 1000, columns });
  await settled(p);
  await pull(page, p, "notes", -120);
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  const plain = (await p.persisted())[0].width;

  await p.mount({ widths: { notes: 200 }, hostWidth: 1000, columns, editing: "notes" });
  const before = await settled(p);
  // Drawn at 296 for the editor: -120 from there would store 176.
  expect(before.notes - 120, "the editor widens what is drawn").toBeGreaterThan(plain);
  await pull(page, p, "notes", -120);
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  expect((await p.persisted())[0]).toEqual({ col: "notes", width: plain });
});

// A temporary part in ANOTHER column (an open editor, a proposal, a comments
// button) is no reason for the pulled edge to leave the pointer: the measure
// of the width a pull starts from and stores takes out only the pulled
// column's own. Taking out the others' too let a table that fits share its
// free room anew: an editor open in `notes`, a pull of +5 at `mail` drawn 369
// jumped to 407 and stored it where main stored 374 (review round 1 of the
// follow-up, F-A, the reviewer's case Y). Oracle: main, which measured the
// column as drawn - the same number, every kind, a table that fits and one
// wider than its pane, a column with and without a width.
test("a temporary part in another column leaves a pull as main had it: the edge follows the pointer and the drawn width is stored (review round 1 of the follow-up, F-A)", async ({ page }) => {
  test.setTimeout(300_000);
  const p = probe(page);
  type Mount = Parameters<typeof p.mount>[0];
  const others: [string, Partial<Mount>][] = [
    ["an editor in notes", { editing: "notes" }],
    ["an editor in tags", { editing: "tags" }],
    ["a proposal in notes", { extra: "proposal" }],
    ["a comments button in notes", { extra: "comment" }],
  ];
  const tables: [string, Partial<Mount>][] = [
    ["a table that fits", { widths: {}, hostWidth: 1000 }],
    ["a table that fits, the other column with a width", { widths: { notes: 60, tags: 60 }, hostWidth: 1000 }],
    ["a table wider than its pane", { widths: { notes: 700 }, hostWidth: 700 }],
  ];
  const wrong: string[] = [];
  for (const [other, extra] of others) for (const [table, t] of tables) for (const col of ["status", "file.name"]) for (const dx of [-120, 5, 60]) {
    const mount = { columns: ["file.name", "status", "notes", "tags"], ...t, ...extra } as Mount;
    await p.mount(mount);
    const before = await settled(p);
    const during = await pull(page, p, col, dx);
    await page.waitForTimeout(100);
    const saved = (await p.persisted()).find((x) => x.col === col)?.width;
    const pulled = Math.round(before[col] + dx);
    // What main stored: the pull, but no less than what is drawn at the release.
    const main = Math.max(60, pulled, Math.round(during));
    const label = `${other}, ${table}, pull ${col} ${dx}: drawn ${before[col]}, during ${during}, stored ${saved}, main ${main}`;
    // Out the edge goes with the pointer; in, it goes with it down to the
    // column's narrowest width and never moves out (a jump showed as 5 -> 491
    // from 362, or -120 -> 366).
    if (dx > 0 ? Math.abs(during - pulled) > 1 : during > before[col]) wrong.push(`edge left the pointer: ${label}`);
    if (saved !== main) wrong.push(label);
  }
  expect(wrong).toEqual([]);
});

// The comments button of the first column: the narrowest width of
// `file.name` is 60, the button made a pull below it store 65 (review round 1
// of the follow-up, F-F: the rule for .base-cell-comments in the measure was
// untested, mutant MF2).
test("a comments button in the first column does not count for what a pull below the narrowest width stores (review round 1 of the follow-up, F-F)", async ({ page }) => {
  const p = probe(page);
  const columns = ["file.name", "status", "notes"];
  await p.mount({ widths: { "file.name": 200 }, hostWidth: 1000, columns });
  await settled(p);
  await pull(page, p, "file.name", -500);
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  const plain = (await p.persisted())[0].width;

  await p.mount({ widths: { "file.name": 200 }, hostWidth: 1000, columns, extra: "comment", extraCol: "file.name", shortText: true });
  await settled(p);
  const during = await pull(page, p, "file.name", -500);
  await expect.poll(async () => (await p.persisted()).length).toBe(1);
  expect(during, "the button still widens what is drawn").toBeGreaterThan(plain);
  expect((await p.persisted())[0]).toEqual({ col: "file.name", width: plain });
});

// Escape draws the widths the view holds now, not those of the first render:
// widths saved while the pull runs (another window, a synced change) are what
// it goes back to (review round 1 of the follow-up, F-F: a frozen handler,
// mutant MA4, survived the suite).
test("Escape gives a pull up to the widths the view holds now, saved while it ran (review round 1 of the follow-up, F-F)", async ({ page }) => {
  const p = probe(page);
  await p.mount({ widths: { notes: 150 }, hostWidth: 1000, columns: ["file.name", "notes", "status"] });
  await settled(p);
  await pull(page, p, "notes", 40, false);
  await p.setWidths({ notes: 222, status: 90 });
  await page.waitForTimeout(100);
  await page.mouse.move(10, 10, { steps: 2 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(200);
  const d = await p.drawn();
  expect([d.notes, d.status]).toEqual([222, 90]);
  expect(await p.persisted()).toEqual([]);
});

// The first pull at a column WITHOUT a width whose cells hold a control: from
// the first move its cells read as a fresh draw at the pulled width does -
// the class that lays out text beside a control, no cap, the empty text taking
// no line (review round 1 of the follow-up, F-F: mutants DT4, DK3 and ML4
// survived; they act only where the column had no width).
for (const [label, mount] of [
  ["a rating", { columns: ["file.name", "score", "status"] }],
  ["a proposal beside a long text", { columns: ["file.name", "notes", "status"], extra: "proposal" as const }],
  ["a proposal in an empty cell", { columns: ["file.name", "notes", "status"], extra: "proposal" as const, emptyNotes: true }],
] as const) {
  test(`the first pull at a column without a width draws its cells with ${label} as a fresh draw at the pulled width (review round 1 of the follow-up, F-F)`, async ({ page }) => {
    const p = probe(page);
    const col = mount.columns[1];
    for (const dx of [-80, 200]) {
      await p.mount({ widths: {}, hostWidth: 1200, ...mount });
      await settled(p);
      await pull(page, p, col, dx, false);
      const during = await p.cellState(col);
      const width = (await p.drawn())[col];
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await p.mount({ widths: { [col]: width }, hostWidth: 1200, ...mount });
      await settled(p);
      expect(during, `${dx}: drawn ${width}`).toEqual(await p.cellState(col));
      expect(during.some((c) => c.includes("base-cell--controls")), `${dx}: a control cell`).toBe(true);
      // The empty text takes no line above the chip: not drawn at all, which a
      // comparison with a fresh draw cannot see if both lack the rule (DK3).
      if ("emptyNotes" in mount) expect(during[0].endsWith("| none"), `${dx}: ${during[0]}`).toBe(true);
    }
  });
}
