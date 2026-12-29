// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { journalTimeOf } from "@plainva/core";
import { calendarDay, filterSlashCommands, getSlashCommands, setDayBoundary } from "@plainva/ui";

/**
 * Date and time from the slash menu (issue #223). Each writes plain text read from the clock at the moment of the
 * pick: the date as `@` Today writes it (local `YYYY-MM-DD`), the time as a journal entry is stamped (`HH:mm`).
 * The menu is shared; the phone's own pass is in apps/mobile/src/services/slashSupport.test.ts.
 */

type ApplyFn = (view: EditorView, completion: unknown, from: number, to: number) => void;

function applySlash(type: string, doc: string, from: number, to: number): { text: string; caret: number } {
  const view = new EditorView({ state: EditorState.create({ doc }) });
  const completion = getSlashCommands().find((c) => c.type === type)!;
  (completion.apply as ApplyFn)(view, completion, from, to);
  const result = { text: view.state.doc.toString(), caret: view.state.selection.main.head };
  view.destroy();
  return result;
}

afterEach(() => {
  vi.useRealTimers();
  setDayBoundary(0);
});

describe("slash date and time (issue #223)", () => {
  it("writes the local date, time, or both in place of the typed command, the caret behind them", () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    // A local moment, so the test reads the same in every zone: 5 March, 9:07 in the morning.
    vi.setSystemTime(new Date(2027, 2, 5, 9, 7, 42));
    expect(applySlash("date", "Met /date", 4, 9)).toEqual({ text: "Met 2027-03-05", caret: 14 });
    expect(applySlash("time", "Called at /time today", 10, 15)).toEqual({ text: "Called at 09:07 today", caret: 15 });
    expect(applySlash("datetime", "/today", 0, 6)).toEqual({ text: "2027-03-05 09:07", caret: 16 });
  });

  it("reads the clock when picked, not when the menu was built", () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 11, 31, 23, 59, 59));
    const listed = getSlashCommands().find((c) => c.type === "datetime")!;
    vi.setSystemTime(new Date(2028, 0, 1, 0, 0, 5));
    const view = new EditorView({ state: EditorState.create({ doc: "/dt" }) });
    (listed.apply as ApplyFn)(view, listed, 0, 3);
    expect(view.state.doc.toString()).toBe("2028-01-01 00:00");
    view.destroy();
  });

  it("writes the day and hour of the device's own zone, never UTC's", () => {
    expect.hasAssertions();
    const zone = process.env.TZ;
    try {
      // Node reads TZ again when it is set: in Auckland (UTC+13 in March) 20:30 UTC on the 4th is 09:30 on the 5th.
      process.env.TZ = "Pacific/Auckland";
      vi.useFakeTimers();
      vi.setSystemTime(new Date(Date.UTC(2027, 2, 4, 20, 30)));
      expect(applySlash("datetime", "/dt", 0, 3).text).toBe("2027-03-05 09:30");
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it("writes the day `@` Today writes and the time the journal stamps, at the edges of a day and a year", () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    for (const moment of [new Date(2026, 11, 31, 23, 59, 59, 999), new Date(2027, 0, 1, 0, 0), new Date(2027, 2, 28, 3, 0), new Date(2028, 1, 29, 12, 0), new Date(2027, 0, 2, 3, 4)]) {
      vi.setSystemTime(moment);
      expect(applySlash("datetime", "/dt", 0, 3).text, moment.toISOString()).toBe(`${calendarDay(moment)} ${journalTimeOf(moment)}`);
    }
  });

  it("writes the calendar day, not the diary day of the vault's \"day ends at\" (review tags-und-slash 2, B-F7)", () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    // The vault's day ends at 02:00: at 01:30 the diary still counts the day before, `@` Today and the menu do not.
    setDayBoundary(120);
    vi.setSystemTime(new Date(2027, 2, 6, 1, 30));
    expect(applySlash("date", "/date", 0, 5).text).toBe("2027-03-06");
    expect(applySlash("datetime", "/dt", 0, 3).text).toBe("2027-03-06 01:30");
  });

  it("is found by what someone types in English and in German", () => {
    expect.hasAssertions();
    const types = (query: string) => filterSlashCommands(query).map((c) => c.type);
    expect(types("/date")).toEqual(expect.arrayContaining(["date", "datetime"]));
    expect(types("/today")).toEqual(["date", "datetime"]);
    expect(types("/heute")).toEqual(["date", "datetime"]);
    expect(types("/uhrzeit")).toEqual(["time", "datetime"]);
    expect(types("/now")).toEqual(["time", "datetime"]);
    expect(types("/timestamp")).toEqual(["datetime"]);
  });
});
