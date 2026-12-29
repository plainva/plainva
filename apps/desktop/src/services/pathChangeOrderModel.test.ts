// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followNoteIn, pathAfter, type HeardChange, type PathChange } from "./fileMoved";
import { createPathChangeReceiver } from "./pathChangeOrder";

/**
 * A model of an auxiliary window (first review of the follow-up, after the
 * reviewer's model): it hears the owner's path changes over a bus that
 * delays, swaps, doubles and loses messages, and may begin to listen late.
 * Its tabs follow what it is told (clean: retarget, dirty: carry by the
 * trail), and autosave writes at the tab's path, waiting while a change is
 * held back (`pathChangesHeld`). A wrong write is text written into another
 * note. Compared: the receiver, asking for the owner's count when it begins
 * to listen, against
 * the changes told as they are delivered. `PV_MODEL_RUNS` sets the runs per
 * profile (300 by default).
 */

type Note = { id: number; path: string };
type Op = { t: number; change: PathChange | null; create?: string };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const NAMES = ["A.md", "B.md", "C.md", "D.md", "Dir/E.md", "Dir/F.md", "Dir2/G.md", "H.md"];

interface Stats {
  runs: number; told: number; wrongWrite: number; wrongCarry: number; wrongSave: number; stuck: number;
  staleClean: number; refusedCarry: number; okCarry: number; lagOver100: number; lagMax: number;
  examples: string[];
}
const empty = (): Stats => ({ runs: 0, told: 0, wrongWrite: 0, wrongCarry: 0, wrongSave: 0, stuck: 0, staleClean: 0, refusedCarry: 0, okCarry: 0, lagOver100: 0, lagMax: 0, examples: [] });

interface Profile { name: string; pSwap: number; pLate: number; pDup: number; pLost: number; lateListen: boolean; burst: boolean; pace?: number }

async function simulate(seed: number, profile: Profile, mode: "head" | "delivered", stats: Stats) {
  const random = rng(seed * 2654435761);
  const pick = <T,>(l: readonly T[]) => l[Math.floor(random() * l.length)];
  // --- the owner's history ---
  let notes: Note[] = [];
  let nextId = 1;
  for (const p of NAMES.slice(0, 6)) notes.push({ id: nextId++, path: p });
  const ops: Op[] = [];
  const world: Note[][] = []; // world after op i
  let t = 0;
  const free = (p: string) => !notes.some((n) => n.path === p || n.path.startsWith(`${p}/`) || p.startsWith(`${n.path}/`));
  for (let i = 0; i < 30; i++) {
    t += profile.burst && random() < 0.5 ? 0 : 1 + Math.floor(random() * (profile.pace ?? 40));
    const r = random();
    let op: Op | null = null;
    if (r < 0.15) {
      const p = pick(NAMES);
      if (free(p)) { notes.push({ id: nextId++, path: p }); op = { t, change: null, create: p }; }
    } else if (r < 0.25) {
      // a folder move
      const from = pick(["Dir", "Dir2", "Dir3"]);
      const to = pick(["Dir", "Dir2", "Dir3"]);
      if (from !== to && notes.some((n) => n.path.startsWith(`${from}/`)) && !notes.some((n) => n.path.startsWith(`${to}/`))) {
        for (const n of notes) if (n.path.startsWith(`${from}/`)) n.path = to + n.path.slice(from.length);
        op = { t, change: { kind: "moved", from, to } };
      }
    } else if (r < 0.85 && notes.length) {
      const n = pick(notes);
      const to = pick(NAMES);
      if (to !== n.path && free(to)) { const from = n.path; n.path = to; op = { t, change: { kind: "moved", from, to } }; }
    } else if (notes.length) {
      const n = pick(notes);
      notes = notes.filter((x) => x !== n);
      op = { t, change: { kind: "removed", path: n.path } };
    }
    if (op) { ops.push(op); world.push(notes.map((x) => ({ ...x }))); }
  }
  const worldAt = (time: number): Note[] => {
    let last = -1;
    for (let i = 0; i < ops.length; i++) if (ops[i].t <= time) last = i;
    return last < 0 ? NAMES.slice(0, 6).map((p, i) => ({ id: i + 1, path: p })) : world[last];
  };
  // --- the bus ---
  const changes = ops.map((o, i) => ({ o, i })).filter((x) => x.o.change !== null);
  const listenFrom = profile.lateListen ? Math.floor(random() * Math.min(5, changes.length)) : 0;
  const listenAt = listenFrom > 0 ? changes[listenFrom - 1].o.t : -1;
  type Delivery = { at: number; n: number; change: PathChange; sentAt: number };
  const deliveries: Delivery[] = [];
  changes.forEach((c, k) => {
    if (k < listenFrom) return;
    if (random() < profile.pLost) return;
    const delay = () => (random() < profile.pLate ? 1600 + Math.floor(random() * 3000) : random() < profile.pSwap ? Math.floor(random() * 5) : 0);
    deliveries.push({ at: c.o.t + delay(), n: k + 1, change: c.o.change!, sentAt: c.o.t });
    if (random() < profile.pDup) deliveries.push({ at: c.o.t + delay(), n: k + 1, change: c.o.change!, sentAt: c.o.t });
  });
  // stable by time, then by emit order unless swapped
  deliveries.sort((a, b) => a.at - b.at || (random() < 0.5 ? -1 : 1));
  // --- the auxiliary window ---
  const start = worldAt(listenAt);
  // `through`: a carry followed the note's trail up to this record entry; the
  // changes up to it reach the editor while it carries, and pass it by (`isCarrying`).
  type Tab = { id: number; path: string; dirty: boolean; state: "open" | "stuck" | "closed"; through?: number };
  const tabs: Tab[] = start.map((n) => ({ id: n.id, path: n.path, dirty: random() < 0.6, state: "open" as const }));
  const log: HeardChange[] = [];
  let clock = 0;
  const follow = followNoteIn;
  const bad = (what: string) => { if (stats.examples.length < 6) stats.examples.push(`${profile.name} seed ${seed}: ${what}`); };
  const logChange = (change: PathChange) => { log.push({ seq: log.length + 1, at: clock, vaultPath: "/v", change }); return log.length; };
  const onTell = (change: PathChange, seq = logChange(change)) => {
    stats.told++;
    const now = worldAt(clock);
    for (const tab of tabs) {
      if (tab.state !== "open") continue;
      if (tab.through !== undefined && seq <= tab.through) continue;
      const next = pathAfter(tab.path, change);
      if (next === undefined) continue;
      if (next === null) { if (tab.dirty) { tab.state = "stuck"; stats.stuck++; } else tab.state = "closed"; continue; }
      if (!tab.dirty) { tab.path = next; continue; }
      // carry: to `next` (written without identity check), or where the trail says (identity checked)
      const dest = follow(log, "/v", next, { seq });
      if (dest === null) { tab.state = "stuck"; stats.refusedCarry++; continue; }
      const there = now.find((n) => n.path === dest);
      if (!there) { tab.state = "stuck"; stats.refusedCarry++; continue; }
      if (there.id !== tab.id) {
        if (dest !== next) { tab.state = "stuck"; stats.refusedCarry++; continue; }
        stats.wrongWrite++; stats.wrongCarry++; bad(`${mode} carry of note ${tab.id} into note ${there.id} at ${dest} (t=${clock})`);
        tab.state = "stuck"; continue;
      }
      stats.okCarry++;
      tab.path = dest;
      tab.through = log.length;
    }
  };
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  // The owner answers a window's question for its count a few milliseconds
  // later, with the changes it told by then.
  const toldBy = (time: number) => changes.filter((c) => c.o.t <= time).length;
  const receiver = createPathChangeReceiver({
    tell: (_v, change) => onTell(change),
    // A run released together is in the record before the first is said (`tellPathChanges`).
    tellAll: (_v, run) => { const seqs = run.map(logChange); run.forEach((change, i) => onTell(change, seqs[i])); },
    gap: () => void log.push({ seq: log.length + 1, at: clock, vaultPath: "/v", change: null }),
    schedule: (run, ms) => { const tm = { at: clock + ms, run, live: true }; timers.push(tm); return tm; },
    cancel: (h) => { (h as { live: boolean }).live = false; },
    askCount: () => new Promise((resolve) => {
      const tm = { at: clock + 2 + Math.floor(random() * 20), run: () => resolve({ epoch: "e", n: toldBy(tm.at) }), live: true };
      timers.push(tm);
    }),
    now: () => clock,
  });
  const receive = mode === "head" ? receiver : (_v: string, _f: string, m: { change: PathChange }) => onTell(m.change);
  const held = () => mode === "head" && receiver.holding("/v");
  // autosaves of dirty tabs at random moments
  const saves: number[] = [];
  for (let i = 0; i < 6; i++) saves.push(Math.floor(random() * ((ops[ops.length - 1]?.t ?? 0) + 2500)));
  for (const op of ops) if (random() < 0.3) saves.push(op.t + Math.floor(random() * 1500));
  for (let i = saves.length - 1; i >= 0; i--) if (saves[i] <= listenAt) saves.splice(i, 1);
  saves.sort((a, b) => a - b);
  const autosave = (): boolean => {
    // A save waits while a change is held back: it comes again shortly.
    if (held()) return false;
    const now = worldAt(clock);
    for (const tab of tabs) {
      if (tab.state !== "open" || !tab.dirty) continue;
      const there = now.find((n) => n.path === tab.path);
      if (!there) { tab.state = "stuck"; stats.stuck++; continue; }
      if (there.id !== tab.id) { stats.wrongWrite++; stats.wrongSave++; bad(`${mode} autosave of note ${tab.id} into note ${there.id} at ${tab.path} (t=${clock})`); tab.state = "stuck"; }
    }
    return true;
  };
  const save = () => { if (!autosave()) timers.push({ at: clock + 100, run: save, live: true }); };
  type Ev = { at: number; kind: number; run: () => void };
  const events: Ev[] = [
    ...deliveries.map((d, i) => ({ at: d.at, kind: 0, i, run: () => { receive("/v", "main", { change: d.change, n: d.n, epoch: "e" }); } })),
    ...saves.map((s) => ({ at: s, kind: 1, run: save })),
    // It asks where the owner's count stands the moment it begins to listen.
    ...(mode === "head" ? [{ at: Math.max(0, listenAt), kind: -1, run: () => receiver.begin("/v") }] : []),
  ];
  events.sort((a, b) => a.at - b.at || a.kind - b.kind);
  const toldBefore = () => stats.told;
  // A promise's answer lands in a microtask: the model runs it at once.
  const runTimers = async (until: number) => {
    for (;;) {
      const due = timers.filter((tm) => tm.live && tm.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) return;
      clock = due.at; due.live = false; due.run();
      await Promise.resolve();
    }
  };
  for (const ev of events) {
    await runTimers(ev.at);
    clock = ev.at;
    const before = toldBefore();
    ev.run();
    await Promise.resolve();
    void before;
  }
  await runTimers(Number.POSITIVE_INFINITY);
  // lag: for head, when each first delivery was told; approximate by the timers' firing
  clock = 1e9;
  autosave();
  const finalWorld = worldAt(1e9);
  for (const tab of tabs) {
    if (tab.state !== "open" || tab.dirty) continue;
    const there = finalWorld.find((n) => n.id === tab.id);
    if (there && there.path !== tab.path) stats.staleClean++;
  }
  stats.runs++;
}

describe("a model of an auxiliary window: the order of the owner's path changes over the bus", () => {
  const profiles: Profile[] = [
    { name: "in-order", pSwap: 0, pLate: 0, pDup: 0, pLost: 0, lateListen: false, burst: false },
    { name: "swap", pSwap: 0.6, pLate: 0, pDup: 0, pLost: 0, lateListen: false, burst: true },
    { name: "swap+dup", pSwap: 0.6, pLate: 0, pDup: 0.3, pLost: 0, lateListen: false, burst: true },
    { name: "late", pSwap: 0.3, pLate: 0.08, pDup: 0.1, pLost: 0, lateListen: false, burst: true },
    { name: "lost", pSwap: 0.3, pLate: 0, pDup: 0.1, pLost: 0.08, lateListen: false, burst: true },
    { name: "late-listen", pSwap: 0, pLate: 0, pDup: 0, pLost: 0, lateListen: true, burst: false },
    { name: "late-listen+swap", pSwap: 0.6, pLate: 0.03, pDup: 0.1, pLost: 0.03, lateListen: true, burst: true },
    { name: "human-late-listen", pSwap: 0, pLate: 0, pDup: 0, pLost: 0, lateListen: true, burst: false, pace: 4000 },
    { name: "human-swap", pSwap: 0.6, pLate: 0, pDup: 0.1, pLost: 0, lateListen: false, burst: true, pace: 4000 },
    { name: "human-jank", pSwap: 0.6, pLate: 0.02, pDup: 0.1, pLost: 0, lateListen: false, burst: true, pace: 4000 },
    { name: "human-late-listen+swap", pSwap: 0.6, pLate: 0, pDup: 0.1, pLost: 0, lateListen: true, burst: true, pace: 4000 },
  ];
  it("writes no text into another note where the changes come in order, also for a window that began to listen late, and never more often than told as delivered where none comes too late", async () => {
    expect.hasAssertions();
    const runs = Number(process.env.PV_MODEL_RUNS ?? 300);
    const lines: string[] = [];
    for (const p of profiles) {
      const res = { head: empty(), delivered: empty() };
      for (const mode of ["head", "delivered"] as const) for (let seed = 1; seed <= runs; seed++) await simulate(seed, p, mode, res[mode]);
      lines.push(`${p.name}: ${res.head.wrongWrite} wrong writes against ${res.delivered.wrongWrite} told as delivered${res.head.examples.length ? `; ${res.head.examples[0]}` : ""}`);
      if (!p.pSwap && !p.pLate && !p.pLost) expect(res.head.wrongWrite, lines[lines.length - 1]).toBe(0);
      // Named limit (F1): a change that comes later than the wait, or never,
      // is not told, and a tab with unsaved text stays at the old name.
      if (!p.pLate && !p.pLost) expect(res.head.wrongWrite, lines[lines.length - 1]).toBeLessThanOrEqual(res.delivered.wrongWrite);
    }
    if (process.env.PV_MODEL_OUT) console.log(lines.join("\n"));
  }, 120_000);
});
