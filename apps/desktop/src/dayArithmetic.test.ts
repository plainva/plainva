import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { countIn, loadParser, scanDayArithmetic } from "../../../scripts/guards/dayArithmetic.mjs";
import { dayConstants, exportedConstants, readFile } from "../../../scripts/guards/dayConstants.mjs";

/**
 * A day runs from its local midnight to the next one (review of c5, round 1, 2026-12-01). A day the clock changes is
 * 23 or 25 hours long, so "start plus 24 hours" puts an appointment at 23:30 on the long day on no day at all and the
 * next day's first half hour on the short one. Which instants belong to a day — or to a run of days — comes from the
 * day keys (`packages/ui/src/lib/dayAgenda.ts`) and the grid's helpers (`timeGrid.ts`).
 *
 * The reading itself — every spelling of one day in milliseconds, folded from the syntax tree, each file parsed once;
 * the grid's "day start plus minutes · 60 000"; the places that must call the day helpers; and the named durations
 * that stay — lives in `scripts/guards/dayArithmetic.mjs`, so the phone's package runs the same reading
 * (`apps/mobile/src/dayArithmetic.test.ts`) and a change in either shell runs it in that shell's pre-commit.
 */
const ROOT = resolve(__dirname, "../../..");
const scan = await scanDayArithmetic(ROOT);
// The parser the build uses, loaded alone (all of vite would double the guard's memory).
const parseSync = await loadParser(ROOT);
const count = (code: string, opts?: Parameters<typeof countIn>[2]) => countIn(code, parseSync as never, opts).count;
const grid = (code: string) => countIn(code, parseSync as never).grid.length;

describe("a day is two day keys, never start plus 24 hours", () => {
  it("counts every spelling of one day in milliseconds against its named reason, and no name stands for nothing", () => {
    expect(scan.unnamed, "a day in milliseconds outside the named durations: take the day from the day keys (dayAgenda.ts) or name the duration in scripts/guards/dayArithmetic.mjs").toEqual([]);
    expect(scan.stale).toEqual([]);
  });

  it("makes no instant of a day's start plus minutes anywhere: the wall clock sets it (msAtDayMinute)", () => {
    expect(scan.grid).toEqual([]);
  });

  it("each place that answers which days a range holds calls the day helpers (whose own tests run on the days the clock changes)", () => {
    expect(scan.missing).toEqual([]);
  });

  it("sees every spelling: literals, products, sums, powers, calls, named constants and imports of every kind", () => {
    const DAY_MS = new Map([["DAY_MS", 86_400_000]]);
    const seen: Array<[string, string, Parameters<typeof countIn>[2]?]> = [
      ["literal", "const a = 86_400_000;"],
      ["exponent", "const a = 864e5;"],
      ["product", "const a = 24 * 60 * 60 * 1000;"],
      ["minutes", "const a = 1440 * 60_000;"],
      ["hours", "const a = 24 * 3600e3;"],
      ["named hour", "const HOUR = 3_600_000; const a = 24 * HOUR;"],
      ["import under another name", "import { DAY_MS as span } from './x'; const b = start + span;", { exported: DAY_MS }],
      ["chain", "const b = start + days * 24 * 60 * 60 * 1000;"],
      ["literals of a chain", "const WINDOW_DAYS = 14; const b = now + WINDOW_DAYS * 1440 * 60_000;"],
      ["later constant", "const b = start + n * 24 * HOUR; const HOUR = 3_600_000;"],
      // The reviewer's thirteen (c5 review, round 3, M-3: out/umwege.txt):
      ["U04 Number of a string", "const a = start + Number('86400000');"],
      ["U05 parseInt", "const a = start + parseInt('86400000', 10);"],
      ["U08 power", "const a = start + 864 * 10 ** 5;"],
      ["U09 Math.pow", "const a = start + 864 * Math.pow(10, 5);"],
      ["U10 half and half", "const HALF = 43_200_000; const a = start + HALF + HALF;"],
      ["U11 twelve hours twice", "const a = start + 12 * 3600e3 + 12 * 3600e3;"],
      ["U13 a parenthesized factor", "const HOUR = 3_600_000; const a = start + HOUR * (days * 24);"],
      ["U17 namespace import", "import * as k from './k'; const a = start + k.DAY_MS;", { exported: DAY_MS }],
      ["U19 default export", "import SPAN from './a'; const a = start + SPAN;", { file: "apps/x/b.ts", defaults: new Map([["apps/x/a.ts", 86_400_000]]) }],
      ["U21 a small function", "const hours = (n) => n * 3_600_000; const a = start + hours(24);"],
      ["U22 template literal", "const a = start + Number(`${864}e5`);"],
      ["U23 BigInt", "const a = BigInt(start) + 86_400_000n;"],
      ["U28 Date.UTC difference", "const DAY = Date.UTC(2020, 0, 2) - Date.UTC(2020, 0, 1); const a = start + DAY;"],
      ["U30 string concatenation", "const a = start + +('864' + '00000');"],
    ];
    for (const [name, code, opts] of seen) expect(count(code, opts), name).toBeGreaterThan(0);
    // U18: a re-export under another name, followed through the sources' exports.
    const files = [
      ["apps/x/a.ts", "export const DAY_MS = 86_400_000;"],
      ["apps/x/b.ts", "export { DAY_MS as SPAN } from './a';"],
      ["apps/x/c.ts", "import { SPAN } from './b'; const a = start + SPAN;"],
    ].map(([file, code]) => readFile(code!, file!, parseSync as never));
    const exports = exportedConstants(files);
    expect(dayConstants(files[2], exports).count, "U18").toBe(1);
    expect(count("const a = 60_000; const b = 3_600_000; const c = 172_800_000; const d = start + 3_600_000 + 60_000;")).toBe(0);
  });

  it("sees the grid's mistake in every spelling, and not where the clock sets the instant", () => {
    const red: Array<[string, string]> = [
      ["G01", "const s = dayStartMs + min * 60000;"],
      ["G02 reversed", "const s = min * 60_000 + dayStartMs;"],
      ["G03 6e4", "const s = dayStartMs + min * 6e4;"],
      ["G04 a named minute", "const MINUTE = 60_000; const s = dayStartMs + min * MINUTE;"],
      ["G05 another name", "const base = perDay[c].dayStartMs; const s = base + min * 60_000;"],
      ["G06 a helper", "const at = (a, m) => a + m * 60_000; const s = at(dayStartMs, min);"],
      ["G07 two lines", "const s = dayStartMs +\n  min * 60_000;"],
      ["G08 through a Date", "const s = new Date(dayStartMs).getTime() + min * 60_000;"],
      ["a day helper", "const s = localDayStart(day) + min * 60_000;"],
    ];
    for (const [name, code] of red) expect(grid(code), name).toBeGreaterThan(0);
    expect(grid("const d = new Date(dayStartMs); d.setMinutes(min); const s = d.getTime();"), "G09 the wall clock").toBe(0);
    // A parameter of the same spelling as a day start elsewhere in the file is that parameter, not the day start.
    expect(grid("function a(dayStartMs) { const startMs = msAtDayMinute(dayStartMs, 1); } function b(startMs, step) { return startMs + step * 60_000; }")).toBe(0);
    expect(grid("const startMs = localDayStart(day); function b(startMs, step) { return startMs + step * 60_000; }"), "a parameter shadows the file's day start").toBe(0);
    expect(grid("const startMs = localDayStart(day); function b(step) { return startMs + step * 60_000; }"), "the file's day start, used inside a function").toBeGreaterThan(0);
    expect(grid("const due = now + minutes * 60_000;"), "a duration from now").toBe(0);
  });
});
