import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  activeIn,
  addFilterRules,
  addGroupWithRule,
  addTopFilterRule,
  buildUIFilterModel,
  withColumn,
  addView,
  alsoConfig,
  boardOrderAfterMove,
  duplicateView,
  enableSubItemsConfig,
  lineageBetween,
  loadBaseConfigText,
  moveTopFilterEntries,
  moveView,
  moveViewSortRule,
  patchAllViews,
  patchView,
  removeView,
  renameView,
  serializeBaseConfig,
  serializePropertyFilter,
  setViewFilters,
  setViewOrder,
  setViewSort,
  setViewSummary,
  setViewType,
  setViewWidth,
  setViewWipLimit,
  updateView,
  viewsOf,
  withDateColumn,
  writeBaseConfigChange,
  type BaseConfig,
  type BaseView,
  type ViewEdit,
} from "@plainva/ui";
import { activeOf, pinFixtures, type PinCtx } from "./baseViewEdits.pin.cases";
import { fileURLToPath } from "node:url";
import type { TextUpdateFiles } from "@plainva/core";

/**
 * The shared view edits (`baseViewEdits.ts`, R16) hold every view change of
 * both shells to the bytes main wrote before them (`baseViewEdits.pin.*`):
 * each case below is the call the shell makes now, under the name of the
 * handler it replaced, on the same fixtures and through the same write path.
 */

// The pin's write path, kept beside it: the pin test is not imported (it would run here too).
const GOLDEN = fileURLToPath(new URL("./baseViewEdits.pin.golden.json", import.meta.url));
const ELSEWHERE_FIXTURES = ["zettel", "odd", "board"];
interface PinRecord {
  written: string | null;
  change?: unknown;
  active?: number;
}
function memoryFile(path: string, text: string): TextUpdateFiles & { text: () => string } {
  let current = text;
  const at = (p: string) => {
    if (p !== path) throw new Error(`no file ${p}`);
  };
  return {
    readTextFile: async (p: string) => (at(p), current),
    writeTextFile: async (p: string, t: string) => {
      at(p);
      current = t;
    },
    text: () => current,
  } as TextUpdateFiles & { text: () => string };
}
function elsewhere(text: string): string {
  const cfg = loadBaseConfigText(text);
  return serializeBaseConfig({ ...cfg, views: [...viewsOf(cfg), { type: "table", name: "Elsewhere", order: ["file.name"] }] });
}

type Op = (cfg: BaseConfig, ctx: PinCtx) => ViewEdit | null;

const D = (ctx: PinCtx) => ({ fallback: { type: ctx.viewType } as BaseView });
const at = (cfg: BaseConfig, ctx: PinCtx) => activeIn(cfg, ctx.active, D(ctx).fallback);

const OPS: Record<string, Op> = {
  "desktop/addView board": (c, x) => addView(c, { type: "board", name: "Board" }, D(x)),
  "mobile/addView": (c, x) => {
    const view = viewsOf(c)[x.active];
    const order = Array.isArray(view?.order) ? view.order.map((col) => col.replace(/^note\./, "")) : [];
    return addView(c, { type: "table", name: "Neu: ?", order: ["file.name", ...order.filter((col) => !col.startsWith("file."))] });
  },
  "desktop/renameView": (c, x) => renameView(c, x.active, "  Umbenannt #1  ", D(x)),
  "desktop/renameView empty": (c, x) => renameView(c, x.active, "   ", D(x)),
  "mobile/renameView": (c, x) => renameView(c, x.active, "true"),
  "desktop/duplicateView": (c, x) => duplicateView(c, x.active, `${viewsOf(c, D(x).fallback)[x.active]?.name || "Table"} Kopie`, D(x)),
  "mobile/duplicateView": (c, x) => duplicateView(c, x.active, `${String(viewsOf(c)[x.active]?.name || "Tabelle")} Kopie`),
  "desktop/deleteView": (c, x) => removeView(c, x.active, x.active, D(x)),
  "desktop/deleteView first": (c, x) => removeView(c, 0, x.active, D(x)),
  "mobile/deleteView": (c, x) => removeView(c, x.active, x.active),
  "desktop/reorderView first to last": (c, x) => moveView(c, 0, viewsOf(c, D(x).fallback).length - 1, x.active, D(x)),
  "mobile/moveView up": (c, x) => moveView(c, x.active, x.active - 1, x.active),
  "desktop/reorderColumns": (c, x) => setViewOrder(c, at(c, x), ["status", "file.name", "Größe"], D(x)),
  "desktop/toggleColumn": (c, x) => setViewOrder(c, at(c, x), ["file.name", "neu"], D(x)),
  "mobile/setOrder": (c, x) => setViewOrder(c, x.active, ["file.name", "b", "a"]),
  "desktop/persistColumnWidth": (c, x) => setViewWidth(c, at(c, x), "status", 120, D(x)),
  "desktop/setSummary set": (c, x) => setViewSummary(c, at(c, x), "status", "Count", D(x)),
  "desktop/setSummary clear": (c, x) => setViewSummary(c, at(c, x), "status", null, D(x)),
  "desktop/setBoardGroupBy": (c, x) => patchView(c, at(c, x), { groupBy: "status" }, D(x)),
  "mobile/groupBy": (c, x) => patchView(c, x.active, { groupBy: "status" }),
  "desktop/setCoverImage set": (c, x) => patchView(c, at(c, x), { coverImage: "bild" }, D(x)),
  "desktop/setCoverImage clear": (c, x) => patchView(c, at(c, x), { coverImage: undefined }, D(x)),
  "mobile/coverImage set": (c, x) => patchView(c, x.active, { coverImage: "bild" }),
  "mobile/coverImage clear": (c, x) => patchView(c, x.active, { coverImage: undefined }),
  "desktop/setSortRules": (c, x) =>
    setViewSort(c, at(c, x), [{ property: "status", direction: "DESC" }, { property: "file.name", direction: "ASC" }], D(x)),
  "desktop/setSortRules clear": (c, x) => setViewSort(c, at(c, x), [], D(x)),
  "mobile/moveSortRule": (c, x) => {
    const sort = viewsOf(c)[x.active]?.sort;
    if (!Array.isArray(sort) || sort.length <= 1) return null;
    return moveViewSortRule(c, x.active, 1, 0);
  },
  "mobile/addFilterGroup": (c, x) =>
    setViewFilters(c, x.active, (v) => addGroupWithRule(v, "all", serializePropertyFilter({ column: "status", op: "notEmpty", value: "" }), "all")),
  "mobile/setFilterLogic any": (c, x) => setViewFilters(c, x.active, (v) => moveTopFilterEntries(v, "any")),
  "desktop/commitSetViewType": (c, x) => setViewType(c, at(c, x), "calendar", D(x)),
  "mobile/setType": (c, x) => setViewType(c, x.active, "board"),
  "desktop/setDateField": (c, x) => alsoConfig(patchView(c, at(c, x), { dateField: "faellig" }, D(x)), (n) => withDateColumn(n, "faellig")),
  "mobile/dateField": (c, x) => patchView(c, x.active, { dateField: "faellig" }),
  "desktop/setEndDateField set": (c, x) => alsoConfig(patchView(c, at(c, x), { endField: "ende" }, D(x)), (n) => withDateColumn(n, "ende")),
  "desktop/setEndDateField clear": (c, x) => patchView(c, at(c, x), { endField: undefined }, D(x)),
  "mobile/endField set": (c, x) => patchView(c, x.active, { endField: "ende" }),
  "mobile/endField clear": (c, x) => patchView(c, x.active, { endField: undefined }),
  "desktop/setDateFormat": (c, x) => patchView(c, at(c, x), { dateFormat: "iso" }, D(x)),
  "mobile/dateFormat default": (c, x) => patchView(c, x.active, { dateFormat: undefined }),
  "desktop/patchActiveView board": (c, x) =>
    patchView(c, at(c, x), { boardColorMode: "column", boardLaneBy: "prio", boardWipLimits: { offen: 3 } }, D(x)),
  "desktop/patchActiveView clear": (c, x) =>
    patchView(c, at(c, x), { boardColorMode: undefined, boardLaneBy: undefined, pinboardFilterBy: undefined }, D(x)),
  "desktop/patchActiveView pinboard": (c, x) => patchView(c, at(c, x), { pinboardFilterBy: "status", pinboardPinned: ["a.md"] }, D(x)),
  "mobile/patchActiveView pinboard": (c, x) =>
    viewsOf(c)[x.active] ? patchView(c, x.active, { pinboardOrder: ["b.md", "a.md"], pinboardPinned: undefined }) : null,
  "mobile/boardLaneBy": (c, x) => patchView(c, x.active, { boardLaneBy: "prio" }),
  "mobile/boardColorMode": (c, x) => patchView(c, x.active, { boardColorMode: "column" }),
  "mobile/boardWipLimits": (c, x) => setViewWipLimit(c, x.active, "offen", 2),
  "mobile/colorBy": (c, x) => patchView(c, x.active, { colorBy: "status" }),
  "desktop/boardColumnOrder": (c, x) =>
    updateView(c, at(c, x), (v) => {
      const stored = Array.isArray(v.boardColumnOrder) ? v.boardColumnOrder.map(String) : [];
      return { ...v, boardColumnOrder: boardOrderAfterMove(stored, ["b", "a"], ["b", "a", "c"]) };
    }, D(x)),
  "desktop/enableSubItems": (c, x) => {
    const { config, parentProperty } = enableSubItemsConfig(c, "DB/Aufgaben.base", { parentItem: "Übergeordnet", subItems: "Unterelemente" });
    return patchAllViews(config, { subItemsProperty: parentProperty }, x.active, D(x));
  },
  "desktop/setSubItemsProperty clear": (c, x) => patchAllViews(c, { subItemsProperty: undefined }, x.active, D(x)),
  "mobile/setSubItemsProperty": (c, x) => patchAllViews(c, { subItemsProperty: "parent" }, x.active),
  "mobile/toggleSortDirection": (c, x) => {
    const sort = viewsOf(c)[x.active]?.sort;
    if (!Array.isArray(sort) || sort.length === 0) return null;
    return patchView(c, x.active, { sort: sort.map((r, k) => (k === 0 ? { ...r, direction: r.direction === "DESC" ? "ASC" : "DESC" } : r)) });
  },
  "mobile/removeSortRule": (c, x) => {
    const sort = viewsOf(c)[x.active]?.sort;
    if (!Array.isArray(sort) || sort.length === 0) return null;
    return patchView(c, x.active, { sort: sort.filter((_, k) => k !== 0) });
  },
  "mobile/addSortRule": (c, x) =>
    updateView(c, x.active, (v) => ({ ...v, sort: [...(Array.isArray(v.sort) ? v.sort : []), { property: "file.mtime", direction: "ASC" }] })),
  "mobile/summary set": (c, x) => setViewSummary(c, x.active, "file.name", "Count"),
  "mobile/summary clear": (c, x) => setViewSummary(c, x.active, "status", null),
  "mobile/addFilterRules": (c, x) => {
    const model = buildUIFilterModel(viewsOf(c)[x.active] ?? {});
    const logic = model.hasEntries ? model.topLogic : "all";
    return setViewFilters(c, x.active, (v) =>
      addFilterRules(v, [{ column: "status", op: "==", value: "offen" }, { column: "prio", op: "==", value: "1" }], "any", logic),
    );
  },
  "mobile/requiredField date": (c, x) => {
    const fallback = { type: viewsOf(c)[x.active]?.type };
    const withCol = withColumn(c, "faellig", (col) => ({ ...col, input: "date" }));
    return patchView(withCol, activeIn(withCol, x.active, fallback), { dateField: "faellig" }, { fallback });
  },
  "desktop/addProperty": (c, x) => {
    const withCol = withColumn(c, "Neu", () => ({ input: "number" }));
    const i = at(withCol, x);
    return updateView(withCol, i, (v) => {
      const order = Array.isArray(v.order) && v.order.length > 0 ? v.order : ["file.name"];
      return { ...v, order: [...order.filter((col) => col !== "Neu"), "Neu"] };
    }, D(x));
  },
  "desktop/filters addTopFilterRule": (c, x) => {
    const fallback: BaseView = {};
    const i = activeIn(c, x.active, fallback);
    const model = buildUIFilterModel(viewsOf(c, fallback)[i]);
    return setViewFilters(c, i, (v) => addTopFilterRule(v, serializePropertyFilter({ column: "status", op: "==", value: "offen" }), model.hasEntries ? model.topLogic : "all"), { fallback });
  },
  "desktop/filters moveTopFilterEntries any": (c, x) => {
    const fallback: BaseView = {};
    return setViewFilters(c, activeIn(c, x.active, fallback), (v) => moveTopFilterEntries(v, "any"), { fallback });
  },
};

async function record(fixture: string, text: string, op: string, onFile: string): Promise<PinRecord> {
  const shown = loadBaseConfigText(text);
  const ctx = { active: activeOf(shown), viewType: "table" };
  const edit = OPS[op](shown, ctx);
  if (!edit) return { written: null };
  const files = memoryFile(`${fixture}.base`, onFile);
  await writeBaseConfigChange(files, `${fixture}.base`, shown, edit.config, { lineage: lineageBetween(shown, edit.config, edit.change) });
  // The handlers that did not move the view kept the screen where it was: no `active` in the record.
  const moves = edit.change !== undefined;
  return { written: files.text(), ...(edit.change ? { change: edit.change } : {}), ...(moves ? { active: edit.active } : {}) };
}

describe("shared view edits (R16)", () => {
  const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, PinRecord>;
  const fixtures = pinFixtures();

  it("cover every handler the pin records", () => {
    expect.hasAssertions();
    const pinned = new Set(Object.keys(golden).map((k) => k.split(" | ")[1]));
    expect(new Set(Object.keys(OPS))).toEqual(pinned);
  });

  it("write every case byte for byte as main did", async () => {
    expect.hasAssertions();
    const jobs: Array<Promise<void>> = [];
    const got: Record<string, PinRecord> = {};
    for (const [fixture, text] of Object.entries(fixtures)) {
      for (const op of Object.keys(OPS)) {
        jobs.push(record(fixture, text, op, text).then((r) => { got[`${fixture} | ${op}`] = r; }));
        if (ELSEWHERE_FIXTURES.includes(fixture)) {
          jobs.push(record(fixture, text, op, elsewhere(text)).then(
            (r) => { got[`${fixture} (elsewhere) | ${op}`] = r; },
            (e) => { got[`${fixture} (elsewhere) | ${op}`] = { written: `refused: ${(e as Error).name}` }; },
          ));
        }
      }
    }
    await Promise.all(jobs);
    for (const key of Object.keys(golden)) expect({ key, ...got[key] }).toEqual({ key, ...golden[key] });
  });

  it("change nothing they are handed, and say the text they make", () => {
    expect.hasAssertions();
    for (const text of Object.values(fixtures)) {
      const shown = loadBaseConfigText(text);
      const before = JSON.stringify(shown);
      for (const op of Object.values(OPS)) {
        const edit = op(shown, { active: activeOf(shown), viewType: "table" });
        if (edit) expect(edit.text).toBe(serializeBaseConfig(edit.config));
      }
      expect(JSON.stringify(shown)).toBe(before);
    }
  });

  it("keep a database's last view, and move nothing onto itself", () => {
    expect.hasAssertions();
    const one = loadBaseConfigText("views:\n  - type: table\n    name: A\n");
    expect(removeView(one, 0, 0)).toBeNull();
    expect(moveView(one, 0, 0, 0)).toBeNull();
    const two = loadBaseConfigText("views:\n  - type: table\n    name: A\n  - type: table\n    name: B\n");
    expect(moveView(two, 0, 2, 0)).toBeNull();
    expect(moveView(two, 0, -1, 0)).toBeNull();
    const moved = moveView(two, 0, 1, 1)!;
    expect(moved.config.views.map((v) => v.name)).toEqual(["B", "A"]);
    expect(moved.active).toBe(0);
  });

  it("a database without views holds the screen's view on the desktop, none on the phone", () => {
    expect.hasAssertions();
    const none = loadBaseConfigText("");
    expect(addView(none, { type: "board" }, { fallback: { type: "table" } }).config.views).toEqual([{ type: "table" }, { type: "board" }]);
    expect(addView(none, { type: "board" }).config.views).toEqual([{ type: "board" }]);
    expect(patchView(none, 0, { groupBy: "x" }).config.views).toEqual([]);
    expect(patchView(none, 0, { groupBy: "x" }, { fallback: { type: "table" } }).config.views).toEqual([{ type: "table", groupBy: "x" }]);
    expect(activeIn(none, 3, { type: "table" })).toBe(0);
  });

  it("keep what a filter helper changed, whether it answers the view or nothing", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("views:\n  - type: table\n    name: A\n");
    const rule = serializePropertyFilter({ column: "status", op: "==", value: "active" });
    const silent = setViewFilters(cfg, 0, (v) => {
      addTopFilterRule(v, rule, "all");
    });
    expect(silent.config.views[0].filters).toEqual({ and: [rule] });
    expect(setViewFilters(cfg, 0, (v) => addTopFilterRule(v, rule, "all")).config.views[0].filters).toEqual({ and: [rule] });
    expect(cfg.views[0].filters).toBeUndefined();
  });

  it("move the screen to the view before when the active one in the middle goes", () => {
    expect.hasAssertions();
    const four = loadBaseConfigText("views:\n  - type: table\n    name: A\n  - type: table\n    name: B\n  - type: table\n    name: C\n  - type: table\n    name: D\n");
    const edit = removeView(four, 1, 1)!;
    expect(edit.config.views.map((v) => v.name)).toEqual(["A", "C", "D"]);
    expect(edit.active).toBe(0);
  });

  // A stale active index (beyond the views) is kept within them. On main the
  // desktop's summary handler alone did not clamp: it wrote `- null` and an
  // extra view; the phone's "delete view" selected a view that is not there.
  it("write a summary on the shown view, not past the end, with a stale index (desktop)", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("views:\n  - type: table\n    name: Ende");
    const fallback = { type: "table" };
    const edit = setViewSummary(cfg, activeIn(cfg, 2, fallback), "status", "Unique", { fallback });
    expect(edit.config.views).toHaveLength(1);
    expect(edit.config.views[0].summaries).toEqual({ status: "Unique" });
    expect(edit.text).not.toContain("null");
    expect(edit.text).toContain("note.status: Unique");
  });

  it("select a view that is there after a delete with a stale index (phone)", () => {
    expect.hasAssertions();
    const two = loadBaseConfigText("views:\n  - type: table\n    name: A\n  - type: table\n    name: B\n");
    const edit = removeView(two, 5, 5)!;
    expect(edit.config.views.map((v) => v.name)).toEqual(["A", "B"]);
    expect(edit.active).toBe(1);
  });

  it("keep the screen on its view when one before it goes", () => {
    expect.hasAssertions();
    const four = loadBaseConfigText("views:\n  - type: table\n    name: A\n  - type: table\n    name: B\n  - type: table\n    name: C\n  - type: table\n    name: D\n");
    const edit = removeView(four, 0, 2)!;
    expect(edit.config.views.map((v) => v.name)).toEqual(["B", "C", "D"]);
    expect(edit.active).toBe(1);
    expect(removeView(four, 3, 0)!.active).toBe(0);
  });

  it("take a key away, not leave it set to nothing", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("views:\n  - type: cards\n    name: A\n    plainva:\n      coverImage: bild\n      summaries:\n        status: Count\n");
    const view = patchView(cfg, 0, { coverImage: undefined }).config.views[0];
    expect("coverImage" in view).toBe(false);
    const summed = setViewSummary(cfg, 0, "status", null).config.views[0];
    expect("summaries" in summed).toBe(false);
  });

  it("move a sort rule to the place asked", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("views:\n  - type: table\n    name: A\n    sort:\n      - property: note.a\n        direction: ASC\n      - property: note.b\n        direction: DESC\n      - property: note.c\n        direction: ASC\n");
    expect(moveViewSortRule(cfg, 0, 2, 0).config.views[0].sort?.map((r) => r.property)).toEqual(["c", "a", "b"]);
    expect(moveViewSortRule(cfg, 0, 0, 1).config.views[0].sort?.map((r) => r.property)).toEqual(["b", "a", "c"]);
    expect(moveViewSortRule(cfg, 0, 0, 3).config.views[0].sort).toBe(cfg.views[0].sort);
  });

  it("keep a date & time column what it is, and drop a card limit below one", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("properties:\n  note.when:\n    plainva:\n      input: datetime\n  note.text:\n    plainva:\n      input: text\nviews:\n  - type: table\n    name: A\n    plainva:\n      render: board\n      boardWipLimits:\n        a: 2\n");
    expect(withDateColumn(cfg, "when")).toBe(cfg);
    expect(withDateColumn(cfg, "text").columns.text.input).toBe("date");
    expect(setViewWipLimit(cfg, 0, "b", 0).config.views[0].boardWipLimits).toEqual({ a: 2 });
    expect(setViewWipLimit(cfg, 0, "a", null).config.views[0].boardWipLimits).toBeUndefined();
    expect(setViewWipLimit(cfg, 0, "b", 3).config.views[0].boardWipLimits).toEqual({ a: 2, b: 3 });
  });

  it("set one column's width beside the others, and remove it: the last one takes `widths` along (the phone's steps, 2026-12-29)", () => {
    expect.hasAssertions();
    const text = "views:\n  - type: table\n    name: A\n    order:\n      - file.name\n      - note.status\n    plainva:\n      widths:\n        file.name: 173\n";
    const cfg = loadBaseConfigText(text);
    // A step beside a width pulled on the desktop: that one stays as it was.
    const set = setViewWidth(cfg, 0, "status", 140).config;
    expect(set.views[0].widths).toEqual({ "file.name": 173, status: 140 });
    // Removed: what is left is the file as it was.
    const removed = setViewWidth(set, 0, "status", null).config;
    expect(serializeBaseConfig(removed)).toBe(serializeBaseConfig(cfg));
    // The last width removed: no empty `widths` stays behind, nor `plainva`.
    const none = setViewWidth(cfg, 0, "file.name", null).config;
    expect(none.views[0].widths).toBeUndefined();
    expect(serializeBaseConfig(none)).not.toContain("widths");
    expect(serializeBaseConfig(none)).not.toContain("plainva");
    // Removing a width the view does not keep changes nothing.
    expect(serializeBaseConfig(setViewWidth(cfg, 0, "status", null).config)).toBe(serializeBaseConfig(cfg));
  });

  it("give a column of any name its width: `__proto__` and `constructor` get an entry of their own", () => {
    expect.hasAssertions();
    const cfg = loadBaseConfigText("views:\n  - type: table\n    name: A\n");
    for (const column of ["__proto__", "constructor"]) {
      const widths = setViewWidth(cfg, 0, column, 80).config.views[0].widths!;
      expect(Object.keys(widths)).toEqual([column]);
      expect(Object.getPrototypeOf(widths)).toBe(Object.prototype);
      expect(serializeBaseConfig(setViewWidth(cfg, 0, column, 80).config)).toContain(`\n        ${column}: 80\n`);
      expect(setViewWidth(setViewWidth(cfg, 0, column, 80).config, 0, column, null).config.views[0].widths).toBeUndefined();
    }
  });

  it("take a width a legacy file kept at the view top level along when the widths change (legacyTop)", () => {
    expect.hasAssertions();
    const text = "views:\n  - type: table\n    name: A\n    widths:\n      status: 140\n";
    const cfg = loadBaseConfigText(text);
    expect(cfg.views[0].widths).toEqual({ status: 140 });
    // Unchanged: the file stays as it was.
    expect(serializeBaseConfig(cfg)).toBe(text);
    // "Automatic" on it: gone, and it does not come back from the old key on the next read.
    const auto = serializeBaseConfig(setViewWidth(cfg, 0, "status", null).config);
    expect(auto).not.toContain("widths");
    expect(loadBaseConfigText(auto).views[0].widths).toBeUndefined();
    // Another column's step: the old width moves into `plainva.widths`, one copy only.
    const other = serializeBaseConfig(setViewWidth(cfg, 0, "owner", 80).config);
    expect(other.match(/widths:/g)).toHaveLength(1);
    expect(loadBaseConfigText(other).views[0].widths).toEqual({ status: 140, owner: 80 });
    // A change elsewhere in the view leaves the old key as it was.
    expect(serializeBaseConfig(setViewSort(cfg, 0, [{ property: "status", direction: "ASC" }]).config)).toContain("    widths:\n      status: 140\n");
  });

  it("keep a top-level `widths` the reader never took as widths (a list, a text) when a width is set", () => {
    expect.hasAssertions();
    for (const value of ["[1, 2]", "wide", "140"]) {
      const text = `views:\n  - type: table\n    name: A\n    widths: ${value}\n`;
      const cfg = loadBaseConfigText(text);
      expect(cfg.views?.[0]?.widths, value).toBeUndefined();
      const out = serializeBaseConfig(setViewWidth(cfg, 0, "status", 80).config);
      // The field stays as the YAML wrote it (a flow list comes out as a block list, as on any change of the view).
      expect(YAML.parse(out).views[0].widths, value).toEqual(YAML.parse(text).views[0].widths);
      const sorted = serializeBaseConfig(setViewSort(cfg, 0, [{ property: "status", direction: "ASC" }]).config);
      expect(out.split("    plainva:")[0], value).toBe(sorted.split("    sort:")[0].split("    plainva:")[0]);
      expect(out, value).toContain("    plainva:\n      widths:\n        status: 80\n");
      expect(loadBaseConfigText(out).views?.[0]?.widths, value).toEqual({ status: 80 });
    }
  });
});
