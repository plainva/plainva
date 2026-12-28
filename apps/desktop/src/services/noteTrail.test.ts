// @vitest-environment node
import { describe, expect, it } from "vitest";
import { followNoteIn, pathAfter, type HeardChange, type PathChange } from "./fileMoved";

/**
 * A carried text goes only where its own note went (issue #209, first review
 * H1): `followNoteIn` follows a note from the change that put it at a path,
 * by the changes heard after it, and gives up (`null`) where that is not
 * proven. The editor writes at a place the record points to only when the
 * file there holds what it last saved, word for word (`Editor.tsx`,
 * `carryAndFollow`). This oracle plays random sequences of renames, folder
 * moves, deletions and new notes against a model that knows each note by its
 * identity, and checks the one thing that must never happen: the text of one
 * note written into another.
 */

type Note = { id: number; path: string; text: string };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const FOLDERS = ["A", "B", "A/Sub", "C"];
const NAMES = ["Notiz.md", "Alt.md", "Entwurf.md", "Ideen.md", "X.md"];

/** One vault, one record of what this window heard, in order. */
class World {
  notes: Note[] = [];
  log: HeardChange[] = [];
  private seq = 0;
  private nextId = 1;
  constructor(readonly random: () => number) {}
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.random() * list.length)]; }
  at(path: string): Note | undefined { return this.notes.find((n) => n.path === path); }
  taken(path: string): boolean {
    return this.notes.some((n) => n.path === path || n.path.startsWith(`${path}/`) || path.startsWith(`${n.path}/`));
  }
  tell(change: PathChange): number {
    this.log.push({ seq: ++this.seq, at: this.seq, vaultPath: "/v", change });
    const told = this.seq;
    // A window hears many changes twice (the bus and the chain both say it).
    if (this.random() < 0.3) this.log.push({ seq: ++this.seq, at: this.seq, vaultPath: "/v", change });
    return told;
  }
  create(): void {
    const path = `${this.pick(FOLDERS)}/${this.pick(NAMES)}`;
    if (this.taken(path)) return;
    const id = this.nextId++;
    // Every note's text is its own: two notes never read the same.
    this.notes.push({ id, path, text: `note ${id}` });
  }
  /** A rename or move of one note; returns the move's number and the note, or null. */
  moveNote(): { seq: number; note: Note; to: string } | null {
    if (!this.notes.length) return null;
    const note = this.pick(this.notes);
    const to = `${this.pick(FOLDERS)}/${this.pick(NAMES)}`;
    if (this.taken(to)) return null;
    const from = note.path;
    note.path = to;
    return { seq: this.tell({ kind: "moved", from, to }), note, to };
  }
  /** A folder's move: every note under it moves; returns the move's number and one moved note, or null. */
  moveFolder(): { seq: number; note: Note; to: string } | null {
    const from = this.pick(FOLDERS);
    const to = this.pick(["Archiv", "Archiv/Alt", "D", "B"]);
    if (from === to || to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) return null;
    const under = this.notes.filter((n) => n.path.startsWith(`${from}/`));
    if (!under.length || this.notes.some((n) => n.path.startsWith(`${to}/`) || n.path === to)) return null;
    for (const n of under) n.path = to + n.path.slice(from.length);
    const seq = this.tell({ kind: "moved", from, to });
    const note = this.pick(under);
    return { seq, note, to: note.path };
  }
  remove(): void {
    if (!this.notes.length) return;
    if (this.random() < 0.3) {
      const folder = this.pick(FOLDERS);
      if (!this.notes.some((n) => n.path.startsWith(`${folder}/`))) return;
      this.notes = this.notes.filter((n) => !n.path.startsWith(`${folder}/`));
      this.tell({ kind: "removed", path: folder });
      return;
    }
    const note = this.pick(this.notes);
    this.notes = this.notes.filter((n) => n !== note);
    this.tell({ kind: "removed", path: note.path });
  }
  step(): { seq: number; note: Note; to: string } | null {
    const r = this.random();
    if (r < 0.3) { this.create(); return null; }
    if (r < 0.6) return this.moveNote();
    if (r < 0.75) return this.moveFolder();
    this.remove();
    return null;
  }
}

/** What the editor of `note` does when it heard the move numbered `seq` to `to`, with the record heard so far. */
function carry(world: World, heard: readonly HeardChange[], seq: number, to: string, base: string): { wrote: string | null; derived: boolean } {
  const place = followNoteIn(heard, "/v", to, { seq });
  if (place === null) return { wrote: null, derived: false };
  const there = world.at(place);
  if (!there) return { wrote: null, derived: place !== to };          // the chain refuses a write to a missing file
  if (place !== to && there.text !== base) return { wrote: null, derived: true }; // not the note the editor holds
  return { wrote: place, derived: place !== to };
}

describe("a carried text lands only in its own note", () => {
  it("when the window heard every change: never in another note, over 3000 random sequences", () => {
    expect.hasAssertions();
    let carried = 0, refused = 0, followed = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const world = new World(rng(seed));
      for (let i = 0; i < 6; i++) world.create();
      for (let i = 0; i < 40; i++) {
        const moved = world.step();
        if (!moved) continue;
        const { seq, note, to } = moved;
        const base = note.text;
        // The carry is slow: more changes land before it writes, all heard.
        for (let k = Math.floor(world.pick([0, 1, 2, 5]) as number); k > 0; k--) world.step();
        const outcome = carry(world, world.log, seq, to, base);
        if (outcome.wrote === null) { refused++; continue; }
        carried++;
        if (outcome.derived) followed++;
        // The one invariant: the file written is the note the text belongs to.
        expect(world.at(outcome.wrote)?.id, `seed ${seed}`).toBe(note.id);
      }
    }
    // The oracle exercised all three outcomes.
    expect(carried).toBeGreaterThan(100);
    expect(followed).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(20);
  });

  it("when the window has not heard the latest changes yet: a place only the record points to is never another note", () => {
    expect.hasAssertions();
    let atReported = 0, checked = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const world = new World(rng(seed * 7919));
      for (let i = 0; i < 6; i++) world.create();
      for (let i = 0; i < 40; i++) {
        const moved = world.step();
        if (!moved) continue;
        const { seq, note, to } = moved;
        for (let k = Math.floor(world.pick([1, 2, 4]) as number); k > 0; k--) world.step();
        // Heard up to some point between the move and now.
        const heardUpTo = seq + Math.floor(world.pick([0, 1, 2]) as number);
        const outcome = carry(world, world.log.filter((e) => e.seq <= heardUpTo), seq, to, note.text);
        if (outcome.wrote === null) continue;
        if (outcome.derived) { checked++; expect(world.at(outcome.wrote)?.id, `seed ${seed}`).toBe(note.id); }
        else if (world.at(outcome.wrote)?.id !== note.id) atReported++;
      }
    }
    // The named limit: at the reported place itself (`to`), with the note gone
    // on unheard and another note moved there unheard, the editor writes as it
    // always did — a merge against what it last saved (counted in
    // `atReported`, the limit the base had too). What this test proves is the
    // derived place, and it saw enough of them.
    expect(checked).toBeGreaterThan(20);
    expect(atReported).toBeLessThan(checked * 100);
  });

  it("a record trimmed past the move, by the trail alone: never another note, and nothing proven once the move is gone (first review, H1 notes)", () => {
    expect.hasAssertions();
    const KEPT = 512; // HEARD_MAX in fileMoved.ts
    let trimmed = 0, followed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const world = new World(rng(seed * 104729));
      for (let i = 0; i < 6; i++) world.create();
      const moves: Array<{ seq: number; note: Note; to: string }> = [];
      for (let i = 0; i < 900; i++) {
        const moved = world.step();
        if (moved) moves.push(moved);
      }
      const record = world.log.slice(-KEPT);
      expect(record.length).toBe(KEPT);
      for (const { seq, note, to } of moves) {
        const place = followNoteIn(record, "/v", to, { seq });
        if (record[0].seq > seq + 1) { trimmed++; expect(place, `seed ${seed}`).toBeNull(); continue; }
        // No identity check here: the trail alone must not point into another note.
        if (place !== null && place !== to && world.at(place)) { followed++; expect(world.at(place)?.id, `seed ${seed}`).toBe(note.id); }
      }
    }
    expect(trimmed).toBeGreaterThan(100);
    expect(followed).toBeGreaterThan(20);
  });

  it("a gap where the record was trimmed breaks the trail, even when what is left reads unbroken", () => {
    expect.hasAssertions();
    // Heard: A to B (1), B removed (2), another note X to B (3) — then 512
    // more, so 1 to 3 are trimmed away. What is left moves B on to C.
    const log: HeardChange[] = [];
    let seq = 3;
    for (let i = 0; i < 511; i++) log.push({ seq: ++seq, at: seq, vaultPath: "/v", change: { kind: "moved", from: `Other/${i}.md`, to: `Other/${i + 1}.md` } });
    log.push({ seq: ++seq, at: seq, vaultPath: "/v", change: { kind: "moved", from: "B.md", to: "C.md" } });
    expect(log).toHaveLength(512);
    // C is X, not the note that went from A to B: nothing is proven.
    expect(followNoteIn(log, "/v", "B.md", { seq: 1 })).toBeNull();
    // With the whole record, the removal ends the trail as well.
    const whole: HeardChange[] = [
      { seq: 1, at: 1, vaultPath: "/v", change: { kind: "moved", from: "A.md", to: "B.md" } },
      { seq: 2, at: 2, vaultPath: "/v", change: { kind: "removed", path: "B.md" } },
      { seq: 3, at: 3, vaultPath: "/v", change: { kind: "moved", from: "X.md", to: "B.md" } },
      ...log,
    ];
    expect(followNoteIn(whole, "/v", "B.md", { seq: 1 })).toBeNull();
  });

  it("a record trimmed within one millisecond is not complete at that millisecond (second review, F9)", () => {
    expect.hasAssertions();
    // A tab handed over at T (another window's clock). At T, this window
    // heard the note removed - and then 512 more changes in the same
    // millisecond (a sync's burst), so the removal was trimmed away. What is
    // left starts at T as well and never touches the note.
    const T = 1000;
    const log: HeardChange[] = [];
    let seq = 1; // 1: the removal at T, trimmed
    for (let i = 0; i < 512; i++) log.push({ seq: ++seq, at: T, vaultPath: "/v", change: { kind: "moved", from: `Other/${i}.md`, to: `Other/${i + 1}.md` } });
    expect(log).toHaveLength(512);
    expect(followNoteIn(log, "/v", "Notiz.md", { at: T })).toBeNull();
    // A record that kept a change from before T reaches back far enough.
    const reaching = [{ seq: 1, at: T - 1, vaultPath: "/v", change: { kind: "moved", from: "Elsewhere.md", to: "Far.md" } } as HeardChange, ...log.slice(1)];
    expect(reaching).toHaveLength(512);
    expect(followNoteIn(reaching, "/v", "Notiz.md", { at: T })).toBe("Notiz.md");
    // A record that was never trimmed proves the point whatever its first entry says.
    expect(followNoteIn(log.slice(0, 10), "/v", "Notiz.md", { at: T })).toBe("Notiz.md");
  });

  it("a window that loaded again knows nothing from before: a point before its record proves nothing (first review, H1 notes)", () => {
    expect.hasAssertions();
    let before = 0, followed = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const world = new World(rng(seed * 6007));
      for (let i = 0; i < 6; i++) world.create();
      for (let i = 0; i < 10; i++) world.step();
      if (!world.notes.length) continue;
      // Another window takes the tab of `note` now; changes go on.
      const note = world.pick(world.notes);
      const path = note.path;
      const capturedAt = world.log.length ? world.log[world.log.length - 1].at + 1 : 1;
      for (let i = 0; i < 12; i++) world.step();
      // This window loaded again at some point: it heard only what came after.
      const last = world.log.length ? world.log[world.log.length - 1].at : 0;
      const loadedAt = Math.floor(world.random() * (last + 2));
      const record = world.log.filter((e) => e.at >= loadedAt);
      const place = followNoteIn(record, "/v", path, { at: capturedAt }, loadedAt);
      if (capturedAt < loadedAt) { before++; expect(place, `seed ${seed}`).toBeNull(); continue; }
      if (place !== null && place !== path && world.at(place)) { followed++; expect(world.at(place)?.id, `seed ${seed}`).toBe(note.id); }
    }
    expect(before).toBeGreaterThan(100);
    expect(followed).toBeGreaterThan(20);
  });

  it("the reviewer's order: an older move of another note away from the name is not followed", () => {
    expect.hasAssertions();
    const log: HeardChange[] = [];
    const tell = (change: PathChange) => { log.push({ seq: log.length + 1, at: log.length + 1, vaultPath: "/v", change }); return log.length; };
    tell({ kind: "moved", from: "Notiz.md", to: "Alt.md" });          // R
    const since = tell({ kind: "moved", from: "Entwurf.md", to: "Notiz.md" }); // X, the editor's note
    expect(followNoteIn(log, "/v", "Notiz.md", { seq: since })).toBe("Notiz.md");
    // And the folder variant of the same.
    tell({ kind: "moved", from: "Projekt", to: "Archiv/Projekt" });
    const later = tell({ kind: "moved", from: "Inbox/X.md", to: "Projekt/X.md" });
    expect(followNoteIn(log, "/v", "Projekt/X.md", { seq: later })).toBe("Projekt/X.md");
  });

  it("the same move told twice is one move, and the trail goes on", () => {
    expect.hasAssertions();
    const log: HeardChange[] = [];
    const tell = (change: PathChange) => { log.push({ seq: log.length + 1, at: log.length + 1, vaultPath: "/v", change }); return log.length; };
    const since = tell({ kind: "moved", from: "Doc.md", to: "B.md" });
    tell({ kind: "moved", from: "Doc.md", to: "B.md" });
    tell({ kind: "moved", from: "B.md", to: "C.md" });
    tell({ kind: "moved", from: "B.md", to: "C.md" });
    expect(followNoteIn(log, "/v", "B.md", { seq: since })).toBe("C.md");
    // A folder's move told twice, too.
    const inFolder = tell({ kind: "moved", from: "Box", to: "Archiv/Box" });
    tell({ kind: "moved", from: "Box", to: "Archiv/Box" });
    expect(followNoteIn(log, "/v", "Archiv/Box/F.md", { seq: inFolder })).toBe("Archiv/Box/F.md");
    // But another file moving onto the name is no repeat.
    tell({ kind: "moved", from: "Other.md", to: "C.md" });
    expect(followNoteIn(log, "/v", "B.md", { seq: since })).toBeNull();
  });

  it("a removal of the note, or another file arriving on its name, ends the trail", () => {
    expect.hasAssertions();
    const log: HeardChange[] = [];
    const tell = (change: PathChange) => { log.push({ seq: log.length + 1, at: log.length + 1, vaultPath: "/v", change }); return log.length; };
    const since = tell({ kind: "moved", from: "A.md", to: "B.md" });
    tell({ kind: "removed", path: "B.md" });
    expect(followNoteIn(log, "/v", "B.md", { seq: since })).toBeNull();
    const again = tell({ kind: "moved", from: "C.md", to: "D.md" });
    tell({ kind: "moved", from: "E.md", to: "D.md" });
    expect(followNoteIn(log, "/v", "D.md", { seq: again })).toBeNull();
    // A folder removed with the note in it.
    const inFolder = tell({ kind: "moved", from: "F.md", to: "Box/F.md" });
    tell({ kind: "removed", path: "Box" });
    expect(followNoteIn(log, "/v", "Box/F.md", { seq: inFolder })).toBeNull();
    expect(pathAfter("Box/F.md", { kind: "removed", path: "Box" })).toBeNull();
  });
});

describe("a move the chain took the journal along for is not moved again by its file operation (first review, F4)", () => {
  it("answers yes once per told move, and only for that vault and that move", async () => {
    expect.hasAssertions();
    const { noteChainRelocated, takeChainRelocated } = await import("./fileMoved");
    noteChainRelocated("/v", "A.md", "B.md", 1_000);
    noteChainRelocated("/v", "B.md", "A.md", 1_001);
    noteChainRelocated("/v", "A.md", "B.md", 1_002);
    expect(takeChainRelocated("/w", "A.md", "B.md", 1_010)).toBe(false);
    expect(takeChainRelocated("/v", "A.md", "B.md", 1_010)).toBe(true);
    expect(takeChainRelocated("/v", "B.md", "A.md", 1_010)).toBe(true);
    expect(takeChainRelocated("/v", "A.md", "B.md", 1_010)).toBe(true);
    // A move the chain never told (no chain under it) is relocated by its file operation.
    expect(takeChainRelocated("/v", "A.md", "B.md", 1_010)).toBe(false);
    // And a told move that never reported itself is forgotten after a minute.
    noteChainRelocated("/v", "C.md", "D.md", 2_000);
    expect(takeChainRelocated("/v", "C.md", "D.md", 70_000)).toBe(false);
  });
});
