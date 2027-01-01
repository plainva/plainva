import { afterEach, describe, expect, it } from "vitest";
import { ENTRY_EVENT_FILL_BUDGET_MS, ENTRY_EVENT_FILL_SLICE_MS, readEntryEvents, runEntryEventSync, type EntryEventSyncDeps } from "@plainva/ui";
import { DevicePimTarget, type DevicePimPort, type PimEventRow } from "@plainva/core";

/**
 * The write-back judges a timed appointment with a fixed instant by the anchor's `at` (anker-wanduhr-je-geraet,
 * variant B, part 2): the same instant writes nothing in whatever zone the device is, a moved one writes the date,
 * `start` and `at`, and an anchor written before `at` existed gets it filled in once, within a budget per run.
 */

const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

const AT = "2027-03-11T19:00:00Z";
const TS = Date.parse(AT);
const HOUR = 3_600_000;

/** A note with one anchor on `start` (Berlin's wall clock of `AT`), with `at` where given. */
const note = (uid: string, over: { start?: string; date?: string; at?: string } = {}) =>
  [
    "---",
    `termin: ${over.date ?? "2027-03-11T20:00"}`,
    "plainva:",
    "  events:",
    `    - uid: ${uid}`,
    "      account: acc-1",
    "      calendar: primary",
    "      dateField: termin",
    `      start: ${over.start ?? "2027-03-11 20:00"}`,
    ...(over.at ? [`      at: ${over.at}`] : []),
    "---",
    "",
    "# Entry",
    "",
  ].join("\n");

/** A row of `uid` at the instant `ts`, zone-independent unless a zone is named (a floating time read there). */
const row = (uid: string, ts: number, wallZone?: string): PimEventRow =>
  ({ uid, accountId: "acc-1", calendarId: "primary", allDay: false, start: { ts }, end: { ts: ts + HOUR }, ...(wallZone ? { wallZone } : {}) }) as unknown as PimEventRow;

/** A vault of notes (path → text) and the rows the cache holds, with the anchors the index reads from the texts. */
function vault(notes: Record<string, string>, rows: PimEventRow[], over: Partial<EntryEventSyncDeps> = {}) {
  const files = new Map(Object.entries(notes));
  const writes: string[] = [];
  const deps: EntryEventSyncDeps = {
    adapter: {
      readTextFile: async (p: string) => {
        const v = files.get(p);
        if (v === undefined) throw new Error("not found");
        return v;
      },
      writeTextFile: async (p: string, c: string) => {
        writes.push(p);
        files.set(p, c);
      },
    } as never,
    db: {
      query: async () => [...files].map(([path, text]) => ({ path, value: JSON.stringify({ events: readEntryEvents(text) }) })),
    },
    cache: {
      listAccounts: async () => [{ id: "acc-1", enabled: true, provider: "google" }],
      getEventByUid: async (_a: string, _c: string, uid: string) => rows.find((r) => r.uid === uid) ?? null,
      missingEventVerdict: async () => "asked",
    },
    window: { startDay: "2026-07-01", endDay: "2027-12-31" },
    now: () => 1_000,
    yieldTurn: async () => {},
    ...over,
  };
  return { files, writes, deps };
}

describe("an anchor with `at` (anker-wanduhr-je-geraet, variant B)", () => {
  it("is not written in another zone while the instant holds: a flight, a second device", async () => {
    expect.hasAssertions();
    for (const zone of ["Europe/Berlin", "Asia/Tokyo", "America/Los_Angeles", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      process.env.TZ = zone;
      const text = note("e1", { at: AT });
      const { files, writes, deps } = vault({ "a.md": text }, [row("e1", TS + 30_000)]);
      const res = await runEntryEventSync({ ...deps, zone });
      expect(res.errors, zone).toEqual([]);
      expect(writes, zone).toEqual([]);
      expect(files.get("a.md"), zone).toBe(text);
    }
  });

  it("writes the date, `start` and `at` when the instant moved, read in the wall clock here", async () => {
    expect.hasAssertions();
    process.env.TZ = "Asia/Tokyo";
    const { files, deps } = vault({ "a.md": note("e1", { at: AT }) }, [row("e1", TS + 2 * HOUR)]);
    await runEntryEventSync({ ...deps, zone: "Asia/Tokyo" });
    // 21:00 UTC is 06:00 the next day in Tokyo.
    expect(files.get("a.md")).toBe(note("e1", { date: "2027-03-12T06:00", start: "2027-03-12 06:00", at: "2027-03-11T21:00:00Z" }));
  });

  it("is a move even where the wall clock here is the anchor's start", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    // The anchor says 20:00 Berlin, its `at` 18:00 UTC (written by a device an hour off); the row is at 19:00 UTC.
    const { files, deps } = vault({ "a.md": note("e1", { at: "2027-03-11T18:00:00Z" }) }, [row("e1", TS)]);
    await runEntryEventSync({ ...deps, zone: "Europe/Berlin" });
    expect(files.get("a.md")).toBe(note("e1", { at: AT }));
  });

  it("a floating row is judged by its wall clock, and a write drops `at`", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const quiet = note("e1", { at: AT });
    const same = vault({ "a.md": quiet }, [row("e1", TS, "Europe/Berlin")]);
    await runEntryEventSync({ ...same.deps, zone: "Europe/Berlin" });
    expect(same.writes).toEqual([]);
    const moved = vault({ "a.md": quiet }, [row("e1", TS + HOUR, "Europe/Berlin")]);
    await runEntryEventSync({ ...moved.deps, zone: "Europe/Berlin" });
    expect(moved.files.get("a.md")).toBe(note("e1", { date: "2027-03-11T21:00", start: "2027-03-11 21:00" }));
  });
});

describe("an anchor written before `at` existed", () => {
  it("gets `at` filled in where the wall clock here is its start: one line more, the date untouched", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const { files, writes, deps } = vault({ "a.md": note("e1") }, [row("e1", TS)]);
    const res = await runEntryEventSync({ ...deps, zone: "Europe/Berlin" });
    expect(res.changedNotes).toEqual(["a.md"]);
    expect(files.get("a.md")).toBe(note("e1", { at: AT }));
    // The next run finds nothing to do, here and in another zone.
    for (const zone of ["Europe/Berlin", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      await runEntryEventSync({ ...deps, zone });
    }
    expect(writes).toEqual(["a.md"]);
  });

  it("moves as before where the wall clock here differs, `at` in the same write", async () => {
    expect.hasAssertions();
    process.env.TZ = "Asia/Tokyo";
    const { files, deps } = vault({ "a.md": note("e1") }, [row("e1", TS)]);
    await runEntryEventSync({ ...deps, zone: "Asia/Tokyo" });
    expect(files.get("a.md")).toBe(note("e1", { date: "2027-03-12T04:00", start: "2027-03-12 04:00", at: AT }));
  });

  it("gets no `at` from a floating or all-day row, nor from a CalDAV row stored before the cache knew its zone", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const floating = vault({ "a.md": note("e1") }, [row("e1", TS, "Europe/Berlin")]);
    await runEntryEventSync({ ...floating.deps, zone: "Europe/Berlin" });
    expect(floating.writes).toEqual([]);
    const unknown = vault({ "a.md": note("e1") }, [{ ...row("e1", TS), wallZone: null } as unknown as PimEventRow], {
      cache: {
        listAccounts: async () => [{ id: "acc-1", enabled: true, provider: "caldav" }],
        getEventByUid: async () => ({ ...row("e1", TS), wallZone: null }) as unknown as PimEventRow,
        missingEventVerdict: async () => "asked",
      },
    });
    await runEntryEventSync({ ...unknown.deps, zone: "Europe/Berlin" });
    expect(unknown.writes).toEqual([]);
  });

  it("is left alone where the note got another `at` meanwhile", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const theirs = note("e1", { at: "2027-03-11T18:00:00Z" });
    const { files, deps } = vault({ "a.md": note("e1") }, [row("e1", TS)]);
    // The index read the note without `at`; on disk another device has written one since.
    files.set("a.md", theirs);
    deps.db = { query: async () => [{ path: "a.md", value: JSON.stringify({ events: readEntryEvents(note("e1")) }) }] };
    await runEntryEventSync({ ...deps, zone: "Europe/Berlin" });
    expect(files.get("a.md")).toBe(theirs);
  });
});

describe("the fill budget", () => {
  /** Notes `n00.md` … that only lack `at`, and a clock on which each write costs `cost`. */
  function legacy(n: number, cost: number) {
    process.env.TZ = "Europe/Berlin";
    const notes: Record<string, string> = {};
    const rows: PimEventRow[] = [];
    // Inserted in reverse, so the order the run takes is the order of the paths, not of the index.
    for (let i = n - 1; i >= 0; i--) {
      notes[`n${String(i).padStart(2, "0")}.md`] = note(`e${i}`);
      rows.push(row(`e${i}`, TS));
    }
    let t = 0;
    const v = vault(notes, rows);
    const write = v.deps.adapter.writeTextFile.bind(v.deps.adapter);
    v.deps.adapter.writeTextFile = async (p: string, c: string) => {
      t += cost;
      await write(p, c);
    };
    return { ...v, deps: { ...v.deps, zone: "Europe/Berlin", workClock: () => t } };
  }

  it("is the coordination's start value", () => {
    expect.hasAssertions();
    expect(ENTRY_EVENT_FILL_BUDGET_MS).toBe(2000);
  });

  it("fills in the order of the paths until it is spent, and the next run goes on where it stopped", async () => {
    expect.hasAssertions();
    const { writes, deps } = legacy(5, 1000);
    const first = await runEntryEventSync(deps);
    expect(writes).toEqual(["n00.md", "n01.md"]);
    expect(first.fillsLeft).toBe(3);
    const second = await runEntryEventSync(deps);
    expect(writes).toEqual(["n00.md", "n01.md", "n02.md", "n03.md"]);
    expect(second.fillsLeft).toBe(1);
    const third = await runEntryEventSync(deps);
    expect(writes).toHaveLength(5);
    expect(third.fillsLeft).toBe(0);
    await runEntryEventSync(deps);
    expect(writes).toHaveLength(5);
  });

  it("does not hold back a move or a dropped anchor, nor the fill that rides along in their write", async () => {
    expect.hasAssertions();
    const { files, writes, deps } = legacy(3, 1000);
    // n02 also carries a second anchor whose appointment moved.
    files.set(
      "n02.md",
      note("e2").replace("      start: 2027-03-11 20:00\n", "      start: 2027-03-11 20:00\n    - uid: m\n      account: acc-1\n      calendar: primary\n      dateField: other\n      start: 2027-03-11 20:00\n").replace("termin:", "other: 2027-03-11T20:00\ntermin:")
    );
    const rows = [row("e0", TS), row("e1", TS), row("e2", TS), row("m", TS + HOUR)];
    deps.cache.getEventByUid = async (_a, _c, uid) => rows.find((r) => r.uid === uid) ?? null;
    const res = await runEntryEventSync({ ...deps, fillBudgetMs: 0 });
    expect(writes).toEqual(["n02.md"]);
    expect(res.fillsLeft).toBe(2);
    const text = files.get("n02.md")!;
    expect(text).toContain("other: 2027-03-11T21:00");
    expect(text).toContain(`      start: 2027-03-11 20:00\n      at: ${AT}\n`);
    expect(text).toContain(`      start: 2027-03-11 21:00\n      at: 2027-03-11T20:00:00Z\n`);
  });

  it("gives the turn away every slice of filling, not after every note", async () => {
    expect.hasAssertions();
    expect(ENTRY_EVENT_FILL_SLICE_MS).toBe(10);
    // 1 ms a note: a turn after every tenth.
    const fast = legacy(30, 1);
    let turns = 0;
    await runEntryEventSync({ ...fast.deps, yieldTurn: async () => void turns++ });
    expect(fast.writes).toHaveLength(30);
    expect(turns).toBe(3);
    // A note that takes longer than a slice: a turn after each.
    const slow = legacy(3, 50);
    turns = 0;
    await runEntryEventSync({ ...slow.deps, yieldTurn: async () => void turns++ });
    expect(turns).toBe(3);
  });

  it("counts the turns it gives away against the budget", async () => {
    expect.hasAssertions();
    const { writes, deps } = legacy(5, 1);
    let t = 0;
    // Each write costs nothing, each turn given away 1 000 ms on the clock.
    const res = await runEntryEventSync({ ...deps, workClock: () => t, yieldTurn: async () => void (t += 1000) });
    // A turn is only given after a slice of work: with no time spent writing there is none, and all five are filled.
    expect(writes).toHaveLength(5);
    expect(res.fillsLeft).toBe(0);
    const slow = legacy(5, 10);
    let u = 0;
    const clockOf = slow.deps.workClock;
    const res2 = await runEntryEventSync({ ...slow.deps, workClock: () => clockOf() + u, yieldTurn: async () => void (u += 1000) });
    // 10 ms of writing, then a turn of 1 000 ms, and so on: the budget of 2 000 ms is spent after the second note's turn.
    expect(slow.writes).toEqual(["n00.md", "n01.md"]);
    expect(res2.fillsLeft).toBe(3);
  });
});

describe("the fill writes `at` and nothing else", () => {
  const forms: Record<string, string> = {
    plain: note("e1"),
    comments: note("e1")
      .replace("termin: 2027-03-11T20:00\n", "termin: 2027-03-11T20:00 # the appointment\n# a line commented out: termin: 2026-01-01\n")
      .replace("      calendar: primary\n", "      calendar: primary # work\n"),
    quotes: note("e1").replace("termin: 2027-03-11T20:00", 'termin: "2027-03-11T20:00"').replace("start: 2027-03-11 20:00", "start: '2027-03-11 20:00'").replace("account: acc-1", 'account: "acc-1"'),
    crlf: note("e1").replace(/\n/g, "\r\n"),
    order: note("e1").replace(
      "    - uid: e1\n      account: acc-1\n      calendar: primary\n      dateField: termin\n      start: 2027-03-11 20:00\n",
      "    - start: 2027-03-11 20:00\n      dateField: termin\n      uid: e1\n      calendar: primary\n      account: acc-1\n"
    ),
  };

  for (const [name, text] of Object.entries(forms))
    it(`in a note written ${name === "plain" ? "plainly" : `with ${name}`}: one line more behind the anchor's last key`, async () => {
      expect.hasAssertions();
      process.env.TZ = "Europe/Berlin";
      const { files, deps } = vault({ "a.md": text }, [row("e1", TS)]);
      await runEntryEventSync({ ...deps, zone: "Europe/Berlin" });
      const eol = name === "crlf" ? "\r\n" : "\n";
      const lines = text.split(eol);
      // The anchor's last key is the last line before the closing `---`.
      const close = lines.indexOf("---", 1);
      const expected = [...lines.slice(0, close), `      at: ${AT}`, ...lines.slice(close)].join(eol);
      expect(files.get("a.md")).toBe(expected);
    });
});

describe("the fill goes through the vault's change, not past it", () => {
  it("is made of the text the change hands it: an open editor's unsaved words stay", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const { deps } = vault({ "a.md": note("e1") }, [row("e1", TS)]);
    // The chain hands the change the text with what is typed in the editor; a write past it would lose that.
    const typed = note("e1").replace("# Entry\n", "# Entry\n\nTyped, not yet saved.\n");
    let after: string | null = null;
    deps.adapter = {
      readTextFile: async () => note("e1"),
      writeTextFile: async () => {
        throw new Error("written past the change");
      },
      updateTextFile: async (_p: string, change: (text: string) => string | null) => {
        after = change(typed);
        return { before: typed, text: after ?? typed, changed: after !== null };
      },
    } as never;
    const res = await runEntryEventSync({ ...deps, zone: "Europe/Berlin" });
    expect(res.errors).toEqual([]);
    expect(after).toBe(note("e1", { at: AT }).replace("# Entry\n", "# Entry\n\nTyped, not yet saved.\n"));
  });
});

describe("filling `at` in writes the `at` line alone (first review of anker-wanduhr-je-geraet, N3)", () => {
  it("a date with seconds stays as written: only `at` is added (R26)", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const text = note("e1", { date: "2027-03-11T20:00:00" });
    const v = vault({ "a.md": text }, [row("e1", TS)]);
    const res = await runEntryEventSync(v.deps);
    expect(res.errors).toEqual([]);
    expect(v.files.get("a.md")).toBe(note("e1", { date: "2027-03-11T20:00:00", at: AT }));
  });

  it("in flow style `at` goes after the keys there, not before them, also where the item is written anew (R17)", async () => {
    expect.hasAssertions();
    const keys = "uid: e1, account: acc-1, calendar: primary, dateField: termin, start: 2027-03-11 20:00";
    const forms = [
      ["---", "termin: 2027-03-11T20:00", "plainva:", "  events:", `    - {${keys}}`, "---", "", "# Entry", ""].join("\n"),
      ["---", "termin: 2027-03-11T20:00", "plainva:", `  events: [{${keys}}]`, "---", "", "# Entry", ""].join("\n"),
    ];
    // Berlin fills `at` in; Tokyo writes the old way (date, `start` and `at` in one write).
    for (const zone of ["Europe/Berlin", "Asia/Tokyo"]) {
      for (const text of forms) {
        process.env.TZ = zone;
        const v = vault({ "a.md": text }, [row("e1", TS)]);
        await runEntryEventSync(v.deps);
        const item = v.files.get("a.md")!.split("\n").find((l) => l.includes("uid: e1"))!;
        expect(item, `${zone}: ${item}`).toMatch(/\{uid: e1, account: acc-1, calendar: primary, dateField: termin, start: [^,}]+, at: 2027-03-11T19:00:00Z\}/);
      }
    }
  });

  it("a fill that cannot be written is named, and the run goes on with the others (R28)", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const v = vault({ "a.md": note("e1"), "b.md": note("e1") }, [row("e1", TS)]);
    const write = v.deps.adapter.writeTextFile.bind(v.deps.adapter);
    (v.deps.adapter as { writeTextFile: (p: string, c: string) => Promise<void> }).writeTextFile = async (p, c) => {
      if (p === "a.md") throw new Error("EACCES: read-only");
      return write(p, c);
    };
    const res = await runEntryEventSync(v.deps);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain("a.md");
    expect(res.changedNotes).toEqual(["b.md"]);
    expect(v.files.get("b.md")).toBe(note("e1", { at: AT }));
  });

  it("fills in the order of the paths, whatever order the index gives them in (R24)", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const v = vault({ "b.md": note("e1"), "c.md": note("e1"), "a.md": note("e1") }, [row("e1", TS)]);
    await runEntryEventSync(v.deps);
    expect(v.writes).toEqual(["a.md", "b.md", "c.md"]);
  });
});

describe("the device calendar on a phone, an event without a zone of its own (first review, N8)", () => {
  /** EventKit's reading of a floating 20:00 on 11 March in the zone the phone is in now. */
  const floatingAt20 = () => new Date(2027, 2, 11, 20, 0).getTime();
  async function deviceRow(floating: boolean) {
    const port = {
      supportsReminders: false,
      listCollections: async () => [],
      events: async () => [{ id: "e1", title: "x", startTs: floatingAt20(), endTs: floatingAt20() + HOUR, allDay: false, version: "v1", ...(floating ? { floating: true } : {}) }],
    } as unknown as DevicePimPort;
    const { events } = await new DevicePimTarget(port).pullEvents("primary", 0, Number.MAX_SAFE_INTEGER);
    return { ...events[0]!, accountId: "acc-1" } as unknown as PimEventRow;
  }
  const device = { listAccounts: async () => [{ id: "acc-1", enabled: true, provider: "device" }] };

  it("a change of zone without a move writes nothing, and no `at`, in either zone", async () => {
    expect.hasAssertions();
    const files: Record<string, string> = { "a.md": note("e1") };
    for (const zone of ["Europe/Berlin", "Asia/Tokyo", "America/Los_Angeles", "Europe/Berlin"]) {
      process.env.TZ = zone;
      const v = vault(files, [await deviceRow(true)]);
      v.deps.cache = { ...v.deps.cache, ...device };
      const res = await runEntryEventSync(v.deps);
      expect(res.errors).toEqual([]);
      expect(v.writes, zone).toEqual([]);
      files["a.md"] = v.files.get("a.md")!;
    }
    expect(files["a.md"]).toBe(note("e1"));
  });

  it("without the mark the same reading would be a fixed instant: `at` written, then a move at every change of zone", async () => {
    expect.hasAssertions();
    const files: Record<string, string> = { "a.md": note("e1") };
    const written: string[] = [];
    for (const zone of ["Europe/Berlin", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      const v = vault(files, [await deviceRow(false)]);
      v.deps.cache = { ...v.deps.cache, ...device };
      await runEntryEventSync(v.deps);
      written.push(...v.writes.map((p) => `${zone}:${p}`));
      files["a.md"] = v.files.get("a.md")!;
    }
    expect(written).toEqual(["Europe/Berlin:a.md", "Asia/Tokyo:a.md"]);
  });
});
