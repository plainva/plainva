// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followNoteIn, type HeardChange, type PathChange } from "./fileMoved";
import { createPathChangeReceiver, pathChangeCount, pathUntouchedSince, stampPathChange, type PathChangeCount, type PathChangeMessage } from "./pathChangeOrder";

/**
 * The owner's changes over the bus, told in the order they landed (second
 * review, F8): Tauri spawns every `emit` as its own task, so two broadcasts of
 * one window can arrive swapped, and the trail is only sound in landing order.
 */

/** A receiver on a hand-driven clock: `heard` is what the window was told, a gap as `null`. */
function receiver(waitMs = 1500, askCount?: (vaultPath: string) => Promise<PathChangeCount>) {
  const heard: Array<{ vaultPath: string; change: PathChange | null }> = [];
  let now = 0;
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  const receive = createPathChangeReceiver({
    tell: (vaultPath, change) => void heard.push({ vaultPath, change }),
    gap: (vaultPath) => void heard.push({ vaultPath, change: null }),
    schedule: (run, ms) => { const timer = { at: now + ms, run, live: true }; timers.push(timer); return timer; },
    cancel: (handle) => { (handle as { live: boolean }).live = false; },
    askCount,
    now: () => now,
    waitMs,
  });
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers) if (timer.live && timer.at <= now) { timer.live = false; timer.run(); }
  };
  return { heard, receive, advance };
}

const moved = (from: string, to: string): PathChange => ({ kind: "moved", from, to });
const msg = (n: number, change: PathChange, epoch = "e1"): PathChangeMessage => ({ change, n, epoch });

describe("the owner's changes are told in the order they landed (second review, F8)", () => {
  it("holds a change that comes early until the one before it arrives", () => {
    expect.hasAssertions();
    const { heard, receive } = receiver();
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md")]);
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), moved("B.md", "C.md"), moved("C.md", "D.md")]);
  });

  it("leaves a gap where a change never comes, and goes on in order", () => {
    expect.hasAssertions();
    const { heard, receive, advance } = receiver();
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/v", "main", msg(4, moved("X.md", "Y.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    advance(1499);
    expect(heard).toHaveLength(1);
    advance(1);
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), null, moved("C.md", "D.md"), moved("X.md", "Y.md")]);
    // The lost one, coming after all: a gap, not told.
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    expect(heard.slice(4).map((h) => h.change)).toEqual([null]);
    // And the count goes on from there.
    receive("/v", "main", msg(5, moved("Y.md", "Z.md")));
    expect(heard[heard.length - 1]?.change).toEqual(moved("Y.md", "Z.md"));
  });

  it("tells a change heard twice once", () => {
    expect.hasAssertions();
    const { heard, receive } = receiver();
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    // Told already, delivered again: nothing new, and no gap either - a gap
    // would refuse every trail across it (two listeners of one window each
    // hand the receiver the same broadcast).
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), moved("B.md", "C.md"), moved("C.md", "D.md")]);
  });

  it("puts the very first two a window hears in order too: every count starts at 1", () => {
    expect.hasAssertions();
    const { heard, receive } = receiver();
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    expect(heard).toEqual([]);
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), moved("B.md", "C.md")]);
  });

  it("a window that began to listen after the sender told changes and gets no answer to its question waits for them once, then goes on after a gap", () => {
    expect.hasAssertions();
    const { heard, receive, advance } = receiver();
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    advance(1500);
    expect(heard.map((h) => h.change)).toEqual([null, moved("E.md", "F.md")]);
    receive("/v", "main", msg(6, moved("F.md", "G.md")));
    expect(heard[heard.length - 1]?.change).toEqual(moved("F.md", "G.md"));
  });

  /** A receiver that asked when it began to listen; `answer` lands the owner's count at the clock's now. */
  function asking() {
    let answer!: (count: PathChangeCount) => void;
    let asked = 0;
    const r = receiver(1500, () => { asked++; return new Promise((resolve) => { answer = resolve; }); });
    const receive = r.receive as ReturnType<typeof createPathChangeReceiver>;
    return { ...r, receive, answer: async (n: number, epoch = "e1") => { answer({ epoch, n }); await Promise.resolve(); await Promise.resolve(); }, asked: () => asked };
  }

  it("asks where the sender's count stands when it begins to listen, and once the wait since the answer is over tells what comes next at once (first review of the follow-up, H1)", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer, asked } = asking();
    receive.begin("/v");
    expect(asked()).toBe(1);
    await answer(4);
    advance(1500);
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("E.md", "F.md")]);
    receive("/v", "main", msg(7, moved("G.md", "H.md")));
    receive("/v", "main", msg(6, moved("F.md", "G.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("E.md", "F.md"), moved("F.md", "G.md"), moved("G.md", "H.md")]);
  });

  it("never gives up a number that may still be on its way: one below the answer that comes after it is told, in order (second review of the follow-up, H1)", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    receive("/v", "main", msg(6, moved("X.md", "Y.md")));
    await answer(6);
    advance(150);
    // Told before the answer, delivered after it: on its way, not before the window listened.
    receive("/v", "main", msg(5, moved("Doc.md", "Archiv.md")));
    expect(heard).toEqual([]);
    expect(receive.holding("/v")).toBe(true);
    advance(1350);
    expect(heard.map((h) => h.change)).toEqual([moved("Doc.md", "Archiv.md"), moved("X.md", "Y.md")]);
  });

  it("the reviewer's seed 11243: n=2 heard before n=1 in a window listening from the start, both told, in order, no gap (second review of the follow-up, H1)", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    advance(5);
    await answer(0);
    advance(111);
    receive("/v", "main", msg(2, moved("B.md", "D.md")));
    advance(3);
    receive("/v", "main", msg(1, { kind: "removed", path: "D.md" }));
    advance(99);
    receive("/v", "main", msg(3, { kind: "removed", path: "Dir/E.md" }));
    advance(60);
    receive("/v", "main", msg(4, moved("Dir/E.md", "B.md")));
    expect(heard.map((h) => h.change)).toEqual([{ kind: "removed", path: "D.md" }, moved("B.md", "D.md"), { kind: "removed", path: "Dir/E.md" }, moved("Dir/E.md", "B.md")]);
  });

  it("from the answer on when nothing below it came: no gap, the ones before came before it listened", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    await answer(4);
    advance(10);
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    expect(heard).toEqual([]);
    advance(1490);
    expect(heard.map((h) => h.change)).toEqual([moved("E.md", "F.md")]);
  });

  it("with nothing told before it listened, nothing can be on its way: the first change at once, and the first two in order", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    await answer(0);
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    advance(150);
    expect(heard).toEqual([]);
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), moved("B.md", "C.md")]);
  });

  it("holds what it hears while the question is open, and goes on from the answer", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    advance(100);
    await answer(5);
    expect(heard).toEqual([]);
    advance(1500);
    expect(heard.map((h) => h.change)).toEqual([moved("E.md", "F.md")]);
    receive("/v", "main", msg(6, moved("F.md", "G.md")));
    expect(heard[heard.length - 1]?.change).toEqual(moved("F.md", "G.md"));
  });

  it("without an answer, under another load, or with no question, the wait ends as for a change that never comes", async () => {
    expect.hasAssertions();
    for (const run of ["none", "other", "unasked"] as const) {
      const { heard, receive, advance, answer } = asking();
      if (run !== "unasked") receive.begin("/v");
      receive("/v", "main", msg(5, moved("E.md", "F.md")));
      if (run === "other") await answer(4, "e0");
      advance(1499);
      expect(heard).toEqual([]);
      advance(1);
      expect(heard.map((h) => h.change)).toEqual([null, moved("E.md", "F.md")]);
    }
  });

  it("back in a vault it left, asks again and goes on from the answer, a gap for what it missed (second review of the follow-up, F-C)", async () => {
    expect.hasAssertions();
    const { heard, receive, advance, answer } = asking();
    receive.begin("/v");
    await answer(0);
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive.begin("/v");
    await answer(4);
    advance(1500);
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    expect(heard.map((h) => h.change)).toEqual([moved("A.md", "B.md"), null, moved("E.md", "F.md")]);
  });

  it("says up to which change its record is sure, never past a gap", async () => {
    expect.hasAssertions();
    const { receive, advance, answer } = asking();
    expect(receive.coveredMark("/v")).toBeNull();
    receive.begin("/v");
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    await answer(3);
    // Waiting for what may be on its way: only the start is sure.
    expect(receive.coveredMark("/v")).toEqual({ epoch: "e1", n: 0 });
    advance(1500);
    expect(receive.coveredMark("/v")).toEqual({ epoch: "e1", n: 3 });
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    advance(1500);
    expect(receive.coveredMark("/v")).toEqual({ epoch: "e1", n: 3 });
  });

  it("says while it holds a change of a vault back, and when none waits any more", async () => {
    expect.hasAssertions();
    const { receive, advance } = receiver();
    const r = receive as ReturnType<typeof createPathChangeReceiver>;
    expect(r.holding("/v")).toBe(false);
    await r.settled("/v");
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    expect(r.holding("/v")).toBe(true);
    expect(r.holding("/w")).toBe(false);
    let settled = false;
    void r.settled("/v").then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    await Promise.resolve();
    expect(settled).toBe(true);
    expect(r.holding("/v")).toBe(false);
    receive("/v", "main", msg(5, moved("E.md", "F.md")));
    let afterGap = false;
    void r.settled("/v").then(() => { afterGap = true; });
    advance(1500);
    await Promise.resolve();
    expect(afterGap).toBe(true);
  });

  it("tells a run of changes it held back as one, in order (all in the record before the first is said)", () => {
    expect.hasAssertions();
    const runs: PathChange[][] = [];
    const single: PathChange[] = [];
    const receive = createPathChangeReceiver({
      tell: (_v, change) => void single.push(change),
      tellAll: (_v, changes) => void runs.push([...changes]),
      gap: () => {},
      schedule: () => null,
      cancel: () => {},
    });
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/v", "main", msg(3, moved("C.md", "D.md")));
    receive("/v", "main", msg(4, moved("D.md", "E.md")));
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    expect(single).toEqual([moved("A.md", "B.md")]);
    expect(runs).toEqual([[moved("B.md", "C.md"), moved("C.md", "D.md"), moved("D.md", "E.md")]]);
  });

  it("the sender says its count per vault, under the epoch it stamps", () => {
    expect.hasAssertions();
    const first = stampPathChange("/count-a", moved("A.md", "B.md"));
    stampPathChange("/count-a", moved("B.md", "C.md"));
    stampPathChange("/count-b", moved("P.md", "Q.md"));
    expect(pathChangeCount("/count-a")).toEqual({ epoch: first.epoch, n: 2 });
    expect(pathChangeCount("/count-b")).toEqual({ epoch: first.epoch, n: 1 });
    expect(pathChangeCount("/count-none")).toEqual({ epoch: first.epoch, n: 0 });
  });

  it("the sender says whether a change since a number touched a path: moved from it, onto it, with its folder, or removed (second review of the follow-up, F-A)", () => {
    expect.hasAssertions();
    const vault = "/untouched";
    const { epoch, n: before } = pathChangeCount(vault);
    stampPathChange(vault, moved("Doc.md", "Archiv.md"));
    stampPathChange(vault, moved("New.md", "Doc2.md"));
    stampPathChange(vault, moved("Dir", "Dir2"));
    stampPathChange(vault, { kind: "removed", path: "Gone.md" });
    const untouched = (path: string, n = before) => pathUntouchedSince(vault, path, epoch, n);
    expect(untouched("Other.md")).toBe(true);
    expect([untouched("Doc.md"), untouched("Archiv.md"), untouched("Doc2.md"), untouched("Dir/E.md"), untouched("Dir2/E.md"), untouched("Gone.md")]).toEqual([false, false, false, false, false, false]);
    // Since the last of them: nothing touched it.
    expect(untouched("Doc.md", before + 4)).toBe(true);
    // Not known: another load, a number it never told, older than it keeps.
    expect([pathUntouchedSince(vault, "Other.md", "another", before), untouched("Other.md", before + 5), untouched("Other.md", -1)]).toEqual([false, false, false]);
    for (let i = 0; i < 600; i++) stampPathChange(vault, moved(`T${i}.md`, `U${i}.md`));
    expect(untouched("Other.md")).toBe(false);
    expect(untouched("Other.md", before + 500)).toBe(true);
    // It keeps the last 512: from the one before the oldest kept it knows, below that not (third review of the follow-up, P6).
    const count = pathChangeCount(vault).n;
    expect([untouched("Other.md", count - 512), untouched("Other.md", count - 513)]).toEqual([true, false]);
  });

  it("counts each vault and each load of the sender on its own", () => {
    expect.hasAssertions();
    const { heard, receive } = receiver();
    receive("/v", "main", msg(1, moved("A.md", "B.md")));
    receive("/w", "main", msg(1, moved("P.md", "Q.md")));
    receive("/v", "main", msg(2, moved("B.md", "C.md")));
    // The owner loaded again: its count starts anew.
    receive("/v", "main", msg(1, moved("C.md", "D.md"), "e2"));
    expect(heard.map((h) => [h.vaultPath, h.change])).toEqual([
      ["/v", moved("A.md", "B.md")], ["/w", moved("P.md", "Q.md")], ["/v", moved("B.md", "C.md")], ["/v", moved("C.md", "D.md")],
    ]);
  });

  it("puts a gap before a change it cannot order", () => {
    expect.hasAssertions();
    const { heard, receive } = receiver();
    receive("/v", "main", { change: moved("A.md", "B.md") });
    expect(heard.map((h) => h.change)).toEqual([null, moved("A.md", "B.md")]);
  });
});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

describe("over the bus, the trail alone never points at another note: swapped, late and lost changes, and notes with the same text", () => {
  it("over 2000 random histories", () => {
    expect.hasAssertions();
    const NAMES = ["A.md", "B.md", "C.md", "D.md", "E.md", "F.md"];
    let followed = 0, refused = 0, swapped = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const random = rng(seed * 7919);
      const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];
      // Notes by identity; every text is the same, so no identity check could tell them apart.
      let notes: Array<{ id: number; path: string }> = [];
      let nextId = 1;
      const sent: Array<{ n: number; change: PathChange; noteId: number | null; to: string | null }> = [];
      // Where every note stood after each change: a change lost at the end, with
      // none after it, is nothing a receiver can know of (the bus reorders, it
      // does not lose; a loss stands here for a change far too late).
      const after: Array<Array<{ id: number; path: string }>> = [];
      for (let i = 0; i < 4; i++) if (!notes.some((n) => n.path === NAMES[i])) notes.push({ id: nextId++, path: NAMES[i] });
      for (let i = 0; i < 25; i++) {
        const r = random();
        if (r < 0.2) {
          const path = pick(NAMES);
          if (!notes.some((n) => n.path === path)) notes.push({ id: nextId++, path });
        } else if (r < 0.8 && notes.length) {
          const note = pick(notes);
          const to = pick(NAMES);
          if (notes.some((n) => n.path === to)) continue;
          const from = note.path;
          note.path = to;
          sent.push({ n: sent.length + 1, change: moved(from, to), noteId: note.id, to });
          after.push(notes.map((n) => ({ ...n })));
        } else if (notes.length) {
          const note = pick(notes);
          notes = notes.filter((n) => n !== note);
          sent.push({ n: sent.length + 1, change: { kind: "removed", path: note.path }, noteId: null, to: null });
          after.push(notes.map((n) => ({ ...n })));
        }
      }
      // The bus: each message late by a random spell, some far past the wait, some never.
      const deliveries = sent.flatMap((m, i) => (random() < 0.05 ? [] : [{ m, at: i * 10 + Math.floor(random() * (random() < 0.1 ? 4000 : 60)) }]));
      deliveries.sort((a, b) => a.at - b.at);
      if (deliveries.some((d, i) => i > 0 && d.m.n < deliveries[i - 1].m.n)) swapped++;
      const log: HeardChange[] = [];
      const toldAt = new Map<number, number>();
      let clock = 0;
      const pending: Array<{ at: number; run: () => void; live: boolean }> = [];
      const receive = createPathChangeReceiver({
        tell: (vaultPath, change) => {
          log.push({ seq: log.length + 1, at: clock, vaultPath, change });
          const original = sent.find((m) => m.change === change);
          if (original) toldAt.set(original.n, log.length);
        },
        gap: (vaultPath) => void log.push({ seq: log.length + 1, at: clock, vaultPath, change: null }),
        schedule: (run, ms) => { const timer = { at: clock + ms, run, live: true }; pending.push(timer); return timer; },
        cancel: (handle) => { (handle as { live: boolean }).live = false; },
      });
      const runTimers = (until: number) => {
        for (const timer of pending.sort((a, b) => a.at - b.at)) if (timer.live && timer.at <= until) { clock = timer.at; timer.live = false; timer.run(); }
      };
      for (const delivery of deliveries) {
        runTimers(delivery.at);
        clock = delivery.at;
        receive("/v", "main", { change: delivery.m.change, n: delivery.m.n, epoch: "e" });
      }
      runTimers(Number.POSITIVE_INFINITY);
      // What the receiver can know: the world as it stood at the last change it was given.
      const lastGiven = deliveries.reduce((most, d) => Math.max(most, d.m.n), 0);
      const known = lastGiven === 0 ? [] : after[lastGiven - 1];
      // For every move the window was told: where does the trail say that note is now?
      for (const m of sent) {
        if (m.noteId === null || m.to === null || m.n > lastGiven) continue;
        const seq = toldAt.get(m.n);
        if (seq === undefined) continue;
        const place = followNoteIn(log, "/v", m.to, { seq });
        if (place === null) { refused++; continue; }
        const there = known.find((n) => n.path === place);
        if (!there) continue; // a missing file: the chain refuses the write
        followed++;
        expect(there.id, `seed ${seed}, move ${m.n}`).toBe(m.noteId);
      }
    }
    expect(swapped).toBeGreaterThan(500);
    expect(followed).toBeGreaterThan(1000);
    expect(refused).toBeGreaterThan(100);
  });
});
