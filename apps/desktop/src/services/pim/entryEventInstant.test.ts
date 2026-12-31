import { afterEach, describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { anchorInstant, createEntryEvent, instantText, judgeAnchorInstant, readEntryEvents, rowHasFixedInstant, type InstantRow } from "@plainva/ui";

/**
 * The instant an entry's appointment starts at, kept in the anchor (anker-wanduhr-je-geraet, variant B): only a
 * move of the instant is a move. Two devices in two zones, or one after a flight, read the same instant as different
 * wall clocks and wrote the note back and forth on every cycle (19 writes in 10 rounds at a fixed appointment).
 */

const at19 = "2027-03-11T19:00:00Z";
const ts19 = Date.parse(at19);
/** A timed row, zone-independent unless a `wallZone` is given. */
const fixed = (ts: number, wallZone: string | null = ""): InstantRow => ({ allDay: false, start: { ts }, wallZone });
/** A timed row no zone was ever recorded for. */
const noZone = (ts: number): InstantRow => ({ allDay: false, start: { ts } });

describe("the form of `at`", () => {
  it("is an ISO instant in UTC to the minute, and reads back as itself", () => {
    expect.hasAssertions();
    expect(instantText(ts19)).toBe(at19);
    expect(instantText(ts19 + 59_999)).toBe(at19);
    expect(anchorInstant({ at: at19 })).toBe(ts19);
  });

  it("counts anything else as no `at`, never as an error", () => {
    expect.hasAssertions();
    for (const at of [undefined, null, 1773255600000, "", "2027-03-11T19:00Z", "2027-03-11T19:00:30Z", "2027-03-11T20:00:00+01:00", "2027-03-11T19:00:00", "2027-02-30T19:00:00Z", "soon", {}, [at19]]) {
      expect(anchorInstant({ at }), JSON.stringify(at)).toBeUndefined();
    }
  });
});

describe("rowHasFixedInstant", () => {
  it("is a timed row whose instants hold in every zone", () => {
    expect.hasAssertions();
    expect(rowHasFixedInstant(fixed(ts19, ""), false)).toBe(true);
    expect(rowHasFixedInstant(fixed(ts19, null), true)).toBe(true);
    expect(rowHasFixedInstant(noZone(ts19), true)).toBe(true);
  });

  it("is not an all-day row, a floating one, or one of a provider with floating times stored before the cache knew", () => {
    expect.hasAssertions();
    expect(rowHasFixedInstant({ allDay: true, start: { ts: ts19 }, wallZone: "" }, true)).toBe(false);
    expect(rowHasFixedInstant(fixed(ts19, "Europe/Berlin"), true)).toBe(false);
    expect(rowHasFixedInstant(fixed(ts19, "?"), true)).toBe(false);
    expect(rowHasFixedInstant(fixed(ts19, null), false)).toBe(false);
    expect(rowHasFixedInstant(noZone(ts19), false)).toBe(false);
    expect(rowHasFixedInstant({ allDay: false, start: {}, wallZone: "" }, true)).toBe(false);
  });
});

describe("judgeAnchorInstant", () => {
  const anchor = (over: { start?: string; at?: unknown } = {}) => ({ start: "2027-03-11 20:00", at: at19, ...over });

  it("writes nothing when the instant is the anchor's, whatever the wall clock reads here (a flight, a second device)", () => {
    expect.hasAssertions();
    expect(judgeAnchorInstant(anchor(), fixed(ts19), "2027-03-12 04:00", false)).toEqual({ kind: "same" });
    expect(judgeAnchorInstant(anchor(), fixed(ts19), "2027-03-11 20:00", false)).toEqual({ kind: "same" });
    // Seconds a provider sends are not a move.
    expect(judgeAnchorInstant(anchor(), fixed(ts19 + 30_000), "2027-03-12 04:00", false)).toEqual({ kind: "same" });
  });

  it("calls a moved instant a move, and gives the new `at`", () => {
    expect.hasAssertions();
    // Moved by an hour, and read here in the wall clock the anchor already holds: still a move.
    expect(judgeAnchorInstant(anchor(), fixed(ts19 + 3_600_000), "2027-03-11 20:00", false)).toEqual({ kind: "moved", at: "2027-03-11T20:00:00Z" });
    expect(judgeAnchorInstant(anchor(), fixed(ts19 + 60_000), "2027-03-11 20:01", false)).toEqual({ kind: "moved", at: "2027-03-11T19:01:00Z" });
  });

  it("without `at`: fills it in where the wall clock agrees, and moves as before where it does not", () => {
    expect.hasAssertions();
    expect(judgeAnchorInstant(anchor({ at: undefined }), fixed(ts19), "2027-03-11 20:00", false)).toEqual({ kind: "fill", at: at19 });
    expect(judgeAnchorInstant(anchor({ at: undefined }), fixed(ts19), "2027-03-12 04:00", false)).toEqual({ kind: "legacy", at: at19 });
    // A malformed `at` is no `at`.
    expect(judgeAnchorInstant(anchor({ at: "2027-03-11 19:00" }), fixed(ts19), "2027-03-11 20:00", false)).toEqual({ kind: "fill", at: at19 });
  });

  it("never infers `at` from `start`: a floating or all-day row is judged by its wall clock, `at` or not", () => {
    expect.hasAssertions();
    expect(judgeAnchorInstant(anchor(), fixed(ts19, "Asia/Tokyo"), "2027-03-12 04:00", false)).toEqual({ kind: "wall" });
    expect(judgeAnchorInstant(anchor({ at: undefined }), fixed(ts19, "Europe/Berlin"), "2027-03-11 20:00", false)).toEqual({ kind: "wall" });
    expect(judgeAnchorInstant(anchor({ start: "2027-03-11" }), { allDay: true, start: { ts: Date.parse("2027-03-11T00:00:00Z") }, wallZone: "" }, "2027-03-11", true)).toEqual({ kind: "wall" });
  });

  it("judges a row stored before the cache knew its zone by its instant only where the provider has fixed times", () => {
    expect.hasAssertions();
    expect(judgeAnchorInstant(anchor(), fixed(ts19, null), "2027-03-12 04:00", true)).toEqual({ kind: "same" });
    expect(judgeAnchorInstant(anchor(), fixed(ts19, null), "2027-03-12 04:00", false)).toEqual({ kind: "wall" });
  });
});

describe("`at` comes only from a row whose instant is fixed and read (condition 2)", () => {
  const anchor = { start: "2027-03-11 20:00" };

  it("never from a marked row: asked again, or not known", () => {
    expect.hasAssertions();
    for (const mark of ["?", "?1", "?2"]) {
      for (const providerFixed of [false, true]) {
        expect(judgeAnchorInstant(anchor, fixed(ts19, mark), "2027-03-11 20:00", providerFixed), mark).toEqual({ kind: "wall" });
      }
    }
  });

  it("never from a row without a zone at a provider with floating times", () => {
    expect.hasAssertions();
    expect(judgeAnchorInstant(anchor, fixed(ts19, null), "2027-03-11 20:00", false)).toEqual({ kind: "wall" });
    expect(judgeAnchorInstant(anchor, noZone(ts19), "2027-03-11 20:00", false)).toEqual({ kind: "wall" });
  });

  it("never from a row without a start instant", () => {
    expect.hasAssertions();
    for (const ts of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(judgeAnchorInstant(anchor, { allDay: false, start: { ts }, wallZone: "" }, "2027-03-11 20:00", true)).toEqual({ kind: "wall" });
    }
    // Without a row there is nothing to judge: the verdict takes one, and the sync asks only for a row it found
    // (part 2 tests that a missing row writes no `at`).
  });
});

describe("an `at` changed by hand (condition 3)", () => {
  it("that is no longer in the written form counts as no `at`, never as an instant", () => {
    expect.hasAssertions();
    for (const at of ["2027-03-11T20:00:00+01:00", "2027-03-11 19:00", "2027-03-11T19:00Z", " 2027-03-11T19:00:00Z", "2027-03-11T19:00:00z"]) {
      expect(anchorInstant({ at }), at).toBeUndefined();
      // Judged as an anchor without `at`: the wall clock here against `start`, never this text as an instant.
      expect(judgeAnchorInstant({ start: "2027-03-11 20:00", at }, fixed(ts19), "2027-03-11 20:00", false)).toEqual({ kind: "fill", at: at19 });
    }
  });

  it("that matches the row, with a `start` changed by hand, writes nothing: the person changed the note, not the appointment", () => {
    expect.hasAssertions();
    for (const start of ["2027-03-14 09:00", "2027-03-11", "later", ""]) {
      expect(judgeAnchorInstant({ start, at: at19 }, fixed(ts19), "2027-03-11 20:00", false), start).toEqual({ kind: "same" });
    }
  });
});

describe("createEntryEvent writes `at`", () => {
  const adapter = () => {
    const files = new Map<string, string>([["Entry.md", "---\ndue: 2027-03-11T20:00\n---\n\n# Entry\n"]]);
    return {
      files,
      readTextFile: async (p: string) => files.get(p)!,
      writeTextFile: async (p: string, c: string) => void files.set(p, c),
    };
  };

  it("for a timed entry, the instant it creates the appointment at", async () => {
    expect.hasAssertions();
    const a = adapter();
    let created: { start: { ts?: number } } | undefined;
    await createEntryEvent({
      adapter: a as never,
      createEvent: async (_key, draft) => ((created = draft as never), { uid: "evt-1" }),
      calendarKey: "acc-1 primary",
      notePath: "Entry.md",
      title: "Entry",
      day: "2027-03-11",
      minutes: 20 * 60,
      dateField: "due",
    });
    const [anchorRead] = readEntryEvents(a.files.get("Entry.md")!);
    expect(anchorRead).toMatchObject({ uid: "evt-1", start: "2027-03-11 20:00", at: instantText(created!.start.ts!) });
    expect(anchorInstant(anchorRead!)).toBe(created!.start.ts);
  });

  it("for an all-day entry, none", async () => {
    expect.hasAssertions();
    const a = adapter();
    await createEntryEvent({
      adapter: a as never,
      createEvent: async () => ({ uid: "evt-2" }),
      calendarKey: "acc-1 primary",
      notePath: "Entry.md",
      title: "Entry",
      day: "2027-03-11",
      dateField: "due",
    });
    const [anchorRead] = readEntryEvents(a.files.get("Entry.md")!);
    expect(anchorRead).toMatchObject({ uid: "evt-2", start: "2027-03-11" });
    expect("at" in anchorRead!).toBe(false);
  });

  it("keeps the `at` of the anchors already there, as an older version does", async () => {
    expect.hasAssertions();
    const a = adapter();
    a.files.set("Entry.md", `---\ndue: 2027-03-11T20:00\nplainva:\n  events:\n    - uid: "old"\n      account: acc-1\n      calendar: primary\n      dateField: due\n      start: "2027-03-11 20:00"\n      at: "${at19}"\n---\n\n# Entry\n`);
    await createEntryEvent({
      adapter: a as never,
      createEvent: async () => ({ uid: "evt-3" }),
      calendarKey: "acc-1 primary",
      notePath: "Entry.md",
      title: "Entry",
      day: "2027-03-12",
      dateField: "due",
    });
    const anchors = readEntryEvents(a.files.get("Entry.md")!);
    expect(anchors.map((x) => [x.uid, x.at])).toEqual([["old", at19], ["evt-3", undefined]]);
  });
});

describe("the example of the file format reference", () => {
  const HOME = process.env.TZ;
  afterEach(() => {
    process.env.TZ = HOME;
  });
  const DOCS_USER = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "docs", "user");

  it("is what createEntryEvent writes, byte for byte, in every language", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const files = new Map<string, string>([["Entry.md", "---\ndue: 2027-03-11T20:00\n---\n"]]);
    await createEntryEvent({
      adapter: { readTextFile: async (p: string) => files.get(p)!, writeTextFile: async (p: string, c: string) => void files.set(p, c) } as never,
      createEvent: async () => ({ uid: "7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37" }),
      calendarKey: "3f9c21ab personal",
      notePath: "Entry.md",
      title: "Entry",
      day: "2027-03-11",
      minutes: 20 * 60,
      dateField: "due",
    });
    const written = files.get("Entry.md")!;
    const block = written.slice(written.indexOf("plainva:"), written.lastIndexOf("---"));
    const langs = readdirSync(DOCS_USER).filter((d) => statSync(join(DOCS_USER, d)).isDirectory());
    expect(langs).toHaveLength(10);
    for (const lang of langs) {
      const page = readFileSync(join(DOCS_USER, lang, "File_Format_Reference.md"), "utf8");
      expect(page, lang).toContain("```yaml\n" + block + "```");
    }
  });
});
