import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeText, type PimEventRow } from "@plainva/core";
import { FILES_FRESHNESS_CAP_MS, createFilesFreshness, readEntryEvents, runEntryEventSync, underFilesFreshness, type EntryEventSyncDeps, type FileCycleSource, type FilesFreshness } from "@plainva/ui";

/**
 * The write-back of entries put in the calendar writes only once the notes here are as fresh as the file sync can
 * make them (anker-wanduhr-je-geraet, part 1 of the coordination's variant, 2026-12-31): after a file cycle has ENDED
 * that began since the vault opened or the app came back. Right after an open the calendar's first cycle often ends
 * first; a write then was made of the note as it lay here, and where another device had meanwhile filled in the same
 * anchor in another zone, the file sync made a conflict copy of it.
 */

const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

const AT = "2027-03-11T19:00:00Z";
const TS = Date.parse(AT);
const HOUR = 3_600_000;

const note = (over: { start?: string; date?: string; at?: string } = {}) =>
  [
    "---",
    `termin: ${over.date ?? "2027-03-11T20:00"}`,
    "plainva:",
    "  events:",
    "    - uid: e1",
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

const row = (ts: number): PimEventRow =>
  ({ uid: "e1", accountId: "acc-1", calendarId: "primary", allDay: false, start: { ts }, end: { ts: ts + HOUR } }) as unknown as PimEventRow;

describe("createFilesFreshness", () => {
  const clock = () => {
    let t = 1_000;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  };
  const YEAR = 365 * 86_400_000;
  /** One file cycle, begun and ended as the worker says it; failed or not is not said. */
  const cycle = (mark: FilesFreshness) => mark.cycleEnded(mark.cycleStarted());

  it("holds writes while the vault opens, and lets them through where no file sync runs", () => {
    expect.hasAssertions();
    let ready = 0;
    const mark = createFilesFreshness({ onReady: () => ready++ });
    expect(mark.state()).toBe("opening");
    expect(mark.mayWrite()).toBe(false);
    mark.heldBack();
    mark.settle();
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
    expect(ready).toBe(1);
    // A return does not make a vault without file sync wait.
    mark.lapse();
    expect(mark.mayWrite()).toBe(true);
  });

  it("waits for a cycle that began from the opening on, and a failed one counts", () => {
    expect.hasAssertions();
    const c = clock();
    let ready = 0;
    const mark = createFilesFreshness({ now: c.now, onReady: () => ready++ });
    mark.expectFiles();
    mark.settle();
    expect(mark.state()).toBe("waiting");
    mark.heldBack();
    c.advance(500);
    // The worker says nothing about how the cycle went: offline, a refused sign-in, a provider's error all end it.
    cycle(mark);
    expect(mark.mayWrite()).toBe(true);
    expect(ready).toBe(1);
  });

  it("falls back to waiting when the app comes back, and a cycle running at the return does not count", () => {
    expect.hasAssertions();
    const c = clock();
    const mark = createFilesFreshness({ now: c.now });
    mark.expectFiles();
    cycle(mark);
    expect(mark.state()).toBe("fresh");
    const running = mark.cycleStarted();
    c.advance(60_000);
    mark.lapse();
    expect(mark.mayWrite()).toBe(false);
    mark.cycleEnded(running);
    expect(mark.mayWrite()).toBe(false);
    cycle(mark);
    expect(mark.mayWrite()).toBe(true);
  });

  it("a return while it still waits: the cycle running then does not count either", () => {
    expect.hasAssertions();
    const mark = createFilesFreshness();
    mark.expectFiles();
    const running = mark.cycleStarted();
    mark.lapse();
    mark.cycleEnded(running);
    expect(mark.state()).toBe("waiting");
    cycle(mark);
    expect(mark.state()).toBe("fresh");
  });

  it("a cycle whose start was not said does not count", () => {
    expect.hasAssertions();
    const mark = createFilesFreshness();
    mark.expectFiles();
    mark.cycleEnded(undefined);
    expect(mark.state()).toBe("waiting");
  });

  it("calls onReady once per held-back run, not for every cycle", () => {
    expect.hasAssertions();
    const c = clock();
    let ready = 0;
    const mark = createFilesFreshness({ now: c.now, onReady: () => ready++ });
    mark.expectFiles();
    cycle(mark);
    cycle(mark);
    expect(ready).toBe(0);
    mark.lapse();
    mark.heldBack();
    cycle(mark);
    expect(ready).toBe(1);
  });

  it("lets writes through after the cap where a file sync was built and never ends a cycle", () => {
    expect.hasAssertions();
    const c = clock();
    const mark = createFilesFreshness({ now: c.now });
    mark.expectFiles();
    c.advance(FILES_FRESHNESS_CAP_MS - 1);
    expect(mark.mayWrite()).toBe(false);
    c.advance(1);
    expect(mark.mayWrite()).toBe(true);
  });

  describe("compares no wall-clock times: a clock put right never holds longer", () => {
    it("the clock goes back a year right after the open: the next cycle that ends makes it fresh, and the cap holds no longer than ten minutes", () => {
      expect.hasAssertions();
      const c = clock();
      const mark = createFilesFreshness({ now: c.now });
      mark.expectFiles();
      c.advance(-YEAR);
      // A wait that comes out negative counts as ended: as without the mark, never "writes nothing".
      expect(mark.mayWrite()).toBe(true);
      cycle(mark);
      expect(mark.state()).toBe("fresh");

      const other = createFilesFreshness({ now: c.now });
      other.expectFiles();
      c.advance(-YEAR);
      cycle(other);
      expect(other.state()).toBe("fresh");
    });

    it("the clock goes back a year after a return: the cap does not hold either", () => {
      expect.hasAssertions();
      const c = clock();
      const mark = createFilesFreshness({ now: c.now });
      mark.expectFiles();
      cycle(mark);
      mark.lapse();
      expect(mark.mayWrite()).toBe(false);
      c.advance(-YEAR);
      expect(mark.mayWrite()).toBe(true);
    });

    it("the clock goes ahead: the cap ends at once, as without the mark", () => {
      expect.hasAssertions();
      const c = clock();
      const mark = createFilesFreshness({ now: c.now });
      mark.expectFiles();
      c.advance(YEAR);
      expect(mark.mayWrite()).toBe(true);
    });

    it("the clock jumps while a cycle runs: that cycle still counts at its end", () => {
      expect.hasAssertions();
      for (const jump of [-YEAR, YEAR]) {
        const c = clock();
        const mark = createFilesFreshness({ now: c.now });
        mark.expectFiles();
        const running = mark.cycleStarted();
        c.advance(jump);
        mark.cycleEnded(running);
        expect(mark.state()).toBe("fresh");
      }
    });

    it("a return while a cycle runs, the clock gone back meanwhile: that cycle does not count, the next one does", () => {
      expect.hasAssertions();
      const c = clock();
      const mark = createFilesFreshness({ now: c.now });
      mark.expectFiles();
      cycle(mark);
      const running = mark.cycleStarted();
      c.advance(-YEAR);
      mark.lapse();
      mark.cycleEnded(running);
      expect(mark.state()).toBe("waiting");
      cycle(mark);
      expect(mark.state()).toBe("fresh");
    });
  });
});

/**
 * One device: its notes, the text it last exchanged with the file provider (the merge base), its zone and its mark.
 * `fileCycle` is a file sync cycle as the worker runs it: pull (a three-way merge where both sides changed; a
 * conflict where the merge has one), then push; it ends the cycle on the mark, failed or not.
 */
class Device {
  text: string;
  base: string;
  writes = 0;
  deferred = 0;
  conflicts = 0;
  readonly mark: FilesFreshness;
  constructor(
    readonly zone: string,
    start: string,
    now: () => number,
  ) {
    this.text = start;
    this.base = start;
    this.mark = createFilesFreshness({ now });
  }
  /** The vault opens: with a file sync, its worker says so; without one (the shells' settle), nothing to wait for. */
  open(withFiles = true): void {
    if (withFiles) this.mark.expectFiles();
    else this.mark.settle();
  }
  async calendar(rows: PimEventRow[]): Promise<void> {
    process.env.TZ = this.zone;
    const deps: EntryEventSyncDeps = {
      adapter: {
        readTextFile: async () => this.text,
        writeTextFile: async (_p: string, c: string) => {
          this.writes++;
          this.text = c;
        },
      } as never,
      db: { query: async () => [{ path: "a.md", value: JSON.stringify({ events: readEntryEvents(this.text) }) }] },
      cache: {
        listAccounts: async () => [{ id: "acc-1", enabled: true, provider: "google" }],
        getEventByUid: async () => rows[0] ?? null,
        missingEventVerdict: async () => "asked",
      },
      window: { startDay: "2026-07-01", endDay: "2027-12-31" },
      zone: this.zone,
      yieldTurn: async () => {},
      mayWrite: this.mark.mayWrite(),
    };
    const res = await runEntryEventSync(deps);
    expect(res.errors).toEqual([]);
    this.deferred += res.deferred;
    if (res.deferred > 0) this.mark.heldBack();
  }
  fileCycle(server: { text: string }, reachable = true): void {
    const started = this.mark.cycleStarted();
    if (reachable) {
      if (server.text !== this.base) {
        if (this.text === this.base) this.text = server.text;
        else {
          const merged = mergeText(this.base, this.text, server.text);
          if (merged.hasConflicts) this.conflicts++;
          this.text = merged.mergedText;
        }
        this.base = server.text;
      }
      if (this.text !== this.base) {
        server.text = this.text;
        this.base = this.text;
      }
    }
    this.mark.cycleEnded(started);
  }
}

describe("the write-back waits for a fresh file cycle", () => {
  const now = () => 5_000;
  const legacy = note();

  it("A fills `at` in and uploads; B opens in another zone: no write of B's, no conflict copy", async () => {
    expect.hasAssertions();
    const server = { text: legacy };
    const a = new Device("Europe/Berlin", legacy, now);
    const b = new Device("Asia/Tokyo", legacy, now);
    a.open();
    a.fileCycle(server);
    await a.calendar([row(TS)]);
    a.fileCycle(server);
    expect(a.writes).toBe(1);
    expect(server.text).toBe(note({ at: AT }));

    // B opens with the old note; its calendar's first cycle ends before its first file cycle.
    b.open();
    await b.calendar([row(TS)]);
    expect(b.deferred).toBe(1);
    b.fileCycle(server);
    await b.calendar([row(TS)]);
    expect(b.writes).toBe(0);
    expect(b.conflicts).toBe(0);
    expect(b.text).toBe(server.text);
  });

  it("without the wait the same order gives the conflict copy the wait removes", async () => {
    expect.hasAssertions();
    const server = { text: legacy };
    const a = new Device("Europe/Berlin", legacy, now);
    const b = new Device("Asia/Tokyo", legacy, now);
    a.open(false);
    await a.calendar([row(TS)]);
    a.fileCycle(server);
    b.open(false);
    await b.calendar([row(TS)]);
    b.fileCycle(server);
    expect(b.writes).toBe(1);
    expect(b.conflicts).toBe(1);
  });

  it("B opens without a network: after the failed first cycle it writes as before", async () => {
    expect.hasAssertions();
    const server = { text: legacy };
    const b = new Device("Asia/Tokyo", legacy, now);
    b.open();
    await b.calendar([row(TS)]);
    expect(b.writes).toBe(0);
    b.fileCycle(server, false);
    await b.calendar([row(TS)]);
    // As without the wait: in Tokyo the anchor without `at` moves to the wall clock here, `at` in the same write.
    expect(b.writes).toBe(1);
    expect(b.text).toBe(note({ date: "2027-03-12T04:00", start: "2027-03-12 04:00", at: AT }));
  });

  it("a real move on a device that runs is never held back", async () => {
    expect.hasAssertions();
    const server = { text: note({ at: AT }) };
    const a = new Device("Europe/Berlin", server.text, now);
    a.open();
    a.fileCycle(server);
    // The appointment moves an hour; the next calendar cycle writes it, no file cycle in between.
    await a.calendar([row(TS + HOUR)]);
    expect(a.deferred).toBe(0);
    expect(a.text).toBe(note({ date: "2027-03-11T21:00", start: "2027-03-11 21:00", at: "2027-03-11T20:00:00Z" }));
  });

  it("back from the background, B waits again for the file cycle that brings A's write", async () => {
    expect.hasAssertions();
    const server = { text: legacy };
    const a = new Device("Europe/Berlin", legacy, now);
    const b = new Device("Asia/Tokyo", legacy, now);
    b.open();
    b.fileCycle(server);
    // B goes away before its calendar ever ran; A fills in and uploads meanwhile.
    a.open();
    a.fileCycle(server);
    await a.calendar([row(TS)]);
    a.fileCycle(server);
    b.mark.lapse();
    await b.calendar([row(TS)]);
    expect(b.deferred).toBe(1);
    b.fileCycle(server);
    await b.calendar([row(TS)]);
    expect(b.writes).toBe(0);
    expect(b.conflicts).toBe(0);
  });
});

describe("runEntryEventSync with `mayWrite: false`", () => {
  it("judges every note and puts its questions down, writes none, and leaves the fill budget untouched", async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const files = new Map([
      ["fill.md", note()],
      ["move.md", note({ at: AT }).replace("uid: e1", "uid: e3")],
      ["gone.md", note({ at: AT }).replace("uid: e1", "uid: e2")],
    ]);
    const asked: string[] = [];
    const rows = new Map([
      ["e1", row(TS)],
      ["e3", { ...row(TS + HOUR), uid: "e3" } as PimEventRow],
    ]);
    const deps = (mayWrite: boolean): EntryEventSyncDeps => ({
      adapter: {
        readTextFile: async (p: string) => files.get(p)!,
        writeTextFile: async (p: string, c: string) => void files.set(p, c),
      } as never,
      db: { query: async () => [...files].map(([path, text]) => ({ path, value: JSON.stringify({ events: readEntryEvents(text) }) })) },
      cache: {
        listAccounts: async () => [{ id: "acc-1", enabled: true, provider: "google" }],
        getEventByUid: async (_a: string, _c: string, uid: string) => rows.get(uid) ?? null,
        missingEventVerdict: async (_a: string, _c: string, uid: string) => {
          asked.push(uid);
          return "gone";
        },
      },
      window: { startDay: "2026-07-01", endDay: "2027-12-31" },
      zone: "Europe/Berlin",
      yieldTurn: async () => {},
      fillBudgetMs: 0,
      mayWrite,
    });
    const before = new Map(files);
    const held = await runEntryEventSync(deps(false));
    expect(held.deferred).toBe(3);
    expect(held.fillsLeft).toBe(0);
    expect(held.changedNotes).toEqual([]);
    expect(files).toEqual(before);
    expect(asked).toEqual(["e2"]);
    const written = await runEntryEventSync(deps(true));
    expect(written.deferred).toBe(0);
    // The move and the dropped anchor are written; the fill waits for its budget, as without the mark.
    expect(written.changedNotes.sort()).toEqual(["gone.md", "move.md"]);
    expect(written.fillsLeft).toBe(1);
  });
});

describe("the mark after the second review (anker-wanduhr-je-geraet, N11 to N14)", () => {
  /** A clock and a timer the test turns by hand: `advance` runs what falls due. */
  const time = () => {
    let t = 1_000;
    let timers: Array<{ at: number; run: () => void; id: number }> = [];
    let next = 0;
    const advance = (ms: number) => {
      const until = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = Math.max(t, due.at);
        due.run();
      }
      t = until;
    };
    return {
      now: () => t,
      setTimer: (run: () => void, ms: number) => {
        const id = ++next;
        timers.push({ at: t + ms, run, id });
        return id;
      },
      clearTimer: (id: unknown) => {
        timers = timers.filter((x) => x.id !== id);
      },
      advance,
      pending: () => timers.length,
    };
  };
  const MIN = 60_000;

  it("a return while it still waits starts the wait anew: ten minutes from the return, not from the open (N12)", () => {
    expect.hasAssertions();
    const c = time();
    const mark = createFilesFreshness(c);
    mark.expectFiles();
    c.advance(3 * MIN);
    // In the background from 3 to 15 minutes; the first cycle still runs.
    c.advance(12 * MIN);
    mark.lapse();
    expect(mark.mayWrite()).toBe(false);
    c.advance(FILES_FRESHNESS_CAP_MS - 1);
    expect(mark.mayWrite()).toBe(false);
    c.advance(1);
    expect(mark.mayWrite()).toBe(true);
  });

  it("a worker announced after another: a cycle the first one began before does not count (N14)", () => {
    expect.hasAssertions();
    const mark = createFilesFreshness();
    mark.expectFiles();
    const first = mark.cycleStarted();
    mark.expectFiles();
    mark.cycleEnded(first);
    expect(mark.state()).toBe("waiting");
    mark.cycleEnded(mark.cycleStarted());
    expect(mark.state()).toBe("fresh");
  });

  it("the cap runs on a monotonic clock: the wall clock put back or ahead does not move it (N13)", () => {
    expect.hasAssertions();
    let mono = 50_000;
    const perf = vi.spyOn(performance, "now").mockImplementation(() => mono);
    const wall = vi.spyOn(Date, "now");
    try {
      const mark = createFilesFreshness();
      mark.expectFiles();
      wall.mockReturnValue(Date.parse("2026-12-31T10:00:00Z") - 5 * MIN);
      mono += FILES_FRESHNESS_CAP_MS - 1;
      expect(mark.mayWrite()).toBe(false);
      wall.mockReturnValue(Date.parse("2027-12-31T10:00:00Z"));
      expect(mark.mayWrite()).toBe(false);
      mono += 1;
      expect(mark.mayWrite()).toBe(true);
    } finally {
      perf.mockRestore();
      wall.mockRestore();
    }
  });

  it("a run held back while it waits is run again at the cap, once, without another cycle (N11)", () => {
    expect.hasAssertions();
    const c = time();
    let ready = 0;
    const mark = createFilesFreshness({ ...c, onReady: () => ready++ });
    mark.expectFiles();
    c.advance(MIN);
    mark.heldBack();
    c.advance(FILES_FRESHNESS_CAP_MS - MIN - 1);
    expect(ready).toBe(0);
    c.advance(1);
    expect(ready).toBe(1);
    expect(mark.mayWrite()).toBe(true);
    c.advance(FILES_FRESHNESS_CAP_MS);
    expect(ready).toBe(1);
  });

  it("a return moves the cap a held-back run waits for; a cycle that ends first runs it then, and the timer goes", () => {
    expect.hasAssertions();
    const c = time();
    let ready = 0;
    const mark = createFilesFreshness({ ...c, onReady: () => ready++ });
    mark.expectFiles();
    mark.heldBack();
    c.advance(8 * MIN);
    mark.lapse();
    c.advance(2 * MIN);
    expect(ready).toBe(0);
    c.advance(FILES_FRESHNESS_CAP_MS - 2 * MIN);
    expect(ready).toBe(1);
    mark.lapse();
    mark.heldBack();
    mark.cycleEnded(mark.cycleStarted());
    expect(ready).toBe(2);
    expect(c.pending()).toBe(0);
  });

  it("a stopped worker is no file sync to wait for: its wait ends, a return waits for nothing (N11)", () => {
    expect.hasAssertions();
    const worker: FileCycleSource = { halted: false };
    const mark = createFilesFreshness();
    mark.expectFiles();
    mark.fileWorker(worker);
    // Built and not started yet: it may still bring a cycle.
    expect(mark.mayWrite()).toBe(false);
    worker.onCycleEnd!({ started: worker.onCycleStart!() });
    expect(mark.state()).toBe("fresh");
    // Paused in the session, or ended after an error it does not retry.
    (worker as { halted: boolean }).halted = true;
    mark.lapse();
    expect(mark.state()).toBe("fresh");
    expect(mark.mayWrite()).toBe(true);
    // A worker that stops while the mark waits for it ends the wait.
    const next: FileCycleSource = { halted: false };
    mark.expectFiles();
    mark.fileWorker(next);
    expect(mark.mayWrite()).toBe(false);
    (next as { halted: boolean }).halted = true;
    expect(mark.mayWrite()).toBe(true);
  });

  it("a new announce forgets the worker before it: a stopped one no longer lets writes through", () => {
    expect.hasAssertions();
    const old: FileCycleSource = { halted: true };
    const mark = createFilesFreshness();
    mark.expectFiles();
    mark.fileWorker(old);
    expect(mark.mayWrite()).toBe(true);
    mark.expectFiles();
    expect(mark.mayWrite()).toBe(false);
  });

  it("a folder held for good is nothing to wait for (`noFiles`), and a held-back run runs then", () => {
    expect.hasAssertions();
    let ready = 0;
    const mark = createFilesFreshness({ onReady: () => ready++ });
    mark.expectFiles();
    mark.settle();
    mark.heldBack();
    expect(mark.mayWrite()).toBe(false);
    mark.noFiles();
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
    expect(ready).toBe(1);
  });

  it("the hooks it gives a worker report the worker's own cycles", () => {
    expect.hasAssertions();
    const worker: FileCycleSource = { halted: false };
    const mark = createFilesFreshness();
    mark.expectFiles();
    mark.fileWorker(worker);
    const begun = worker.onCycleStart!();
    mark.lapse();
    worker.onCycleEnd!({ started: begun });
    expect(mark.state()).toBe("waiting");
    worker.onCycleEnd!({ started: worker.onCycleStart!() });
    expect(mark.state()).toBe("fresh");
  });
});

describe("underFilesFreshness: one run of the write-back under the mark, as both shells run it", () => {
  it("tells the run whether it may write, and has a held-back run made again once it may", async () => {
    expect.hasAssertions();
    const asked: boolean[] = [];
    let ready = 0;
    const mark = createFilesFreshness({ onReady: () => ready++ });
    const run = async (mayWrite: boolean) => {
      asked.push(mayWrite);
      return { deferred: mayWrite ? 0 : 1 };
    };
    await underFilesFreshness(mark, run);
    mark.settle();
    expect(ready).toBe(1);
    await underFilesFreshness(mark, run);
    expect(ready).toBe(1);
    expect(asked).toEqual([false, true]);
  });

  it("without a mark it writes as before", async () => {
    expect.hasAssertions();
    const asked: boolean[] = [];
    await underFilesFreshness(null, async (mayWrite) => {
      asked.push(mayWrite);
      return { deferred: 0 };
    });
    expect(asked).toEqual([true]);
  });
});
