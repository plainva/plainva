// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { appendJournalEntry, type JournalFiles } from "@plainva/ui";
import { parseJournal } from "@plainva/core";
import {
  CAPTURES_RETENTION_MS,
  RUN_BEAT_MS,
  RUN_GONE_MS,
  capturesOnTheWayVaultPrefix,
  createCapturesOnTheWay,
  memoryCaptureLocks,
  type CapturesOnTheWay,
} from "./capturesOnTheWay";
import { collectPerVaultLocalStorageKeys } from "./vaultForget";

/**
 * The entries of Today's capture line kept outside the line until they are settled (follow-up reviews of the day
 * stream, FA, nachzug-5 and nachzug-5a): one key per entry under its vault's own prefix, the draft journal's rules —
 * forgotten with exactly its vault, dropped after seven days —, one owner at every moment, and signs of life from
 * every run with an entry on its way. Two windows are two runs over one storage and one lock manager, as the app's
 * windows share `localStorage` and `navigator.locks`.
 */
const ONE = "/vaults/one";
const TWO = "/vaults/two";
const DAY = "2026-11-11";
const AT = new Date(2026, 10, 11, 10, 15).getTime();
let clock = AT;
const made: CapturesOnTheWay[] = [];
const locks = memoryCaptureLocks(true);
function runOf(run: string, options: { shared?: boolean } = {}): CapturesOnTheWay {
  const store = createCapturesOnTheWay({ run, locks: options.shared === false ? memoryCaptureLocks(false) : locks, now: () => clock });
  made.push(store);
  return store;
}
const entry = (vaultPath: string, text: string, at = clock) => ({ vaultPath, dayKey: DAY, text, task: false, at });
const keysOf = (vaultPath: string) => Object.keys(localStorage).filter((k) => k.startsWith(capturesOnTheWayVaultPrefix(vaultPath)));
const deferred = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

afterEach(() => {
  for (const store of made.splice(0)) store.dispose();
  localStorage.clear();
  clock = AT;
  vi.useRealTimers();
});

describe("capturesOnTheWay", () => {
  it("keeps an entry until it is written; one that failed goes back into the line, or, the line gone, to its vault's window", async () => {
    expect.hasAssertions();
    const ways = runOf("main");
    const heard: string[] = [];
    const off = ways.onReturnedOnTheWay((e) => heard.push(`${e.vaultPath}: ${e.text}`));
    const written = ways.keepOnTheWay(entry(ONE, "geschrieben"));
    const back = ways.keepOnTheWay(entry(ONE, "zurück ins Feld"));
    const returned = ways.keepOnTheWay(entry(ONE, "Zeile weg"));
    ways.keepOnTheWay(entry(TWO, "anderer Vault"));
    expect(keysOf(ONE)).toHaveLength(3);
    expect(keysOf(TWO)).toHaveLength(1);
    // On its way: kept, but nothing to show — the line still has it.
    expect(await ways.claimOnTheWay(ONE, true)).toEqual([]);
    expect(await ways.writeOwned(written, ONE, async () => "written", () => true)).toBe("written");
    expect(await ways.writeOwned(back, ONE, async () => "failed", () => true)).toBe("back");
    expect(await ways.writeOwned(returned, ONE, async () => { throw new Error("disk"); }, () => false)).toBe("returned");
    off();
    expect(heard).toEqual(["/vaults/one: Zeile weg"]);
    expect((await ways.claimOnTheWay(ONE, false)).map((e) => e.text)).toEqual(["Zeile weg"]);
    expect(await ways.settleOnTheWay(returned, ONE)).toBe(true);
    expect(keysOf(ONE)).toEqual([]);
  });

  it("the central window takes over what a run that stopped left, never a live run's, and another window takes nothing", async () => {
    expect.hasAssertions();
    const aux = runOf("aux");
    const main = runOf("main");
    aux.keepOnTheWay(entry(ONE, "noch unterwegs, als das Fenster ging"));
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    clock += RUN_GONE_MS + 1;
    expect(await runOf("client").claimOnTheWay(ONE, false)).toEqual([]);
    const taken = await main.claimOnTheWay(ONE, true);
    expect(taken.map((e) => [e.text, e.owner, e.returned])).toEqual([["noch unterwegs, als das Fenster ging", "main", true]]);
    // Taken over, it is the central window's: answered there again, and looked at only once by the hook.
    expect((await main.claimOnTheWay(ONE, true)).map((e) => e.owner)).toEqual(["main"]);
  });

  it("never takes over an entry while its owner holds it — in the middle of its write, however long that takes (rule 1)", async () => {
    expect.hasAssertions();
    const aux = runOf("aux");
    const main = runOf("main");
    const id = aux.keepOnTheWay(entry(ONE, "langsam geschrieben"));
    aux.dispose(); // no timer of the auxiliary window runs: throttled, or its write simply slow
    const disk = deferred();
    const writing = aux.writeOwned(id, ONE, async () => { await disk.promise; return "written"; }, () => true);
    await Promise.resolve();
    clock += RUN_GONE_MS * 4;
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    disk.release();
    expect(await writing).toBe("written");
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    expect(keysOf(ONE)).toEqual([]);
  });

  it("an entry taken over is never written by the run that typed it, which lets go of it (rule 1)", async () => {
    expect.hasAssertions();
    const aux = runOf("aux");
    const main = runOf("main");
    const id = aux.keepOnTheWay(entry(ONE, "übergeben"));
    clock += RUN_GONE_MS + 1;
    expect(await main.claimOnTheWay(ONE, true)).toHaveLength(1);
    const write = vi.fn(async () => "written" as const);
    expect(await aux.writeOwned(id, ONE, write, () => true)).toBe("handed-over");
    expect(write).not.toHaveBeenCalled();
    // Nor does it settle it from its side: the entry is the dialog's.
    expect(await aux.settleOnTheWay(id, ONE)).toBe(false);
    expect(keysOf(ONE)).toHaveLength(1);
  });

  it("every run beats while an entry of its own is on its way, also a window without the offering hook (rule 2)", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const aux = runOf("aux");
    const main = runOf("main");
    const id = aux.keepOnTheWay(entry(ONE, "unterwegs"));
    for (let i = 0; i < 6; i++) {
      clock += RUN_BEAT_MS;
      vi.advanceTimersByTime(RUN_BEAT_MS);
    }
    // Thirty seconds on its way: still alive, nothing taken over.
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    await aux.writeOwned(id, ONE, async () => "written", () => true);
    const seen = localStorage.getItem("plainva-captures-run-aux");
    clock += RUN_BEAT_MS * 3;
    vi.advanceTimersByTime(RUN_BEAT_MS * 3);
    // Nothing on its way any more: it stops beating.
    expect(localStorage.getItem("plainva-captures-run-aux")).toBe(seen);
  });

  it("without a lock manager shared by the windows, takes over only at its start what stopped before it (v0.9.2's rule)", async () => {
    expect.hasAssertions();
    runOf("old").keepOnTheWay(entry(ONE, "vom letzten Start"));
    clock += 1_000;
    const main = runOf("main", { shared: false });
    const aux = runOf("aux", { shared: false });
    aux.keepOnTheWay(entry(ONE, "lebendes Fenster"));
    clock += RUN_GONE_MS * 4;
    expect(await main.claimOnTheWay(ONE, true, false)).toEqual([]);
    expect((await main.claimOnTheWay(ONE, true, true)).map((e) => e.text)).toEqual(["vom letzten Start"]);
  });

  it("drops what is older than the draft journal keeps a draft (seven days) — never an entry whose owner lives", async () => {
    expect.hasAssertions();
    const gone = runOf("gone");
    const old = gone.keepOnTheWay(entry(ONE, "alt", clock - CAPTURES_RETENTION_MS - 60_000));
    await gone.writeOwned(old, ONE, async () => "failed", () => false);
    gone.dispose();
    const ways = runOf("main");
    // The window's own: its dialog may be open, so it stays past the seven days while the window lives (second
    // review of nachzug-5a, F1).
    const mine = ways.keepOnTheWay(entry(ONE, "alt, eigenes", clock - CAPTURES_RETENTION_MS - 60_000));
    const fresh = ways.keepOnTheWay(entry(ONE, "frisch"));
    await ways.writeOwned(mine, ONE, async () => "failed", () => false);
    await ways.writeOwned(fresh, ONE, async () => "failed", () => false);
    clock += RUN_GONE_MS + 1;
    expect((await ways.claimOnTheWay(ONE, true)).map((e) => e.text)).toEqual(["alt, eigenes", "frisch"]);
    expect(keysOf(ONE)).toHaveLength(2);
  });

  it("moves the single list of v0.9.2 into one key per entry and removes it", async () => {
    expect.hasAssertions();
    const old = [
      { id: "old-1", run: "old", vaultPath: ONE, dayKey: DAY, text: "aus der alten Liste", task: false, at: clock - 60_000, returned: true },
      { id: "old-2", run: "old", vaultPath: TWO, dayKey: DAY, text: "auch", task: true, at: clock - 60_000, returned: false },
    ];
    localStorage.setItem("plainva:captures-on-the-way", JSON.stringify(old));
    const main = runOf("main");
    expect((await main.claimOnTheWay(ONE, true)).map((e) => e.text)).toEqual(["aus der alten Liste"]);
    expect(localStorage.getItem("plainva:captures-on-the-way")).toBeNull();
    expect((await main.claimOnTheWay(TWO, true)).map((e) => [e.text, e.task])).toEqual([["auch", true]]);
  });

  it("\"Forget this vault\" clears exactly this vault's entries, never a neighbour's whose path starts the same (rule 4)", async () => {
    expect.hasAssertions();
    const ways = runOf("main");
    const vaults = ["/v/Notes", "/v/Notes Archive", "/v/Notes/inner", "C:\\Vaults\\Notes", "C:\\Vaults\\Notes-2"];
    for (const v of vaults) ways.keepOnTheWay(entry(v, `in ${v}`));
    const all = Object.keys(localStorage);
    for (const v of vaults) {
      const forgotten = collectPerVaultLocalStorageKeys(v, all).filter((k) => k.startsWith("plainva-captures-on-the-way-"));
      expect(forgotten).toEqual(keysOf(v));
      expect(forgotten).toHaveLength(1);
    }
  });
});

/**
 * S1 of the first review of nachzug-5a, against the journal's real write path: the auxiliary window's line releases an
 * entry and beats no more (no timer of its own runs — throttled, or a window without the offering hook); its write
 * takes longer than the central window waits. Whatever the order of the dialog's save and the line's write, the note
 * holds the entry once.
 */
describe("one entry, two windows: one line in the note (S1, rules 1 and 8)", () => {
  const PATH = `Journal/${DAY}.md`;
  function filesOver(text: { value: string }, slow?: Promise<void>): JournalFiles {
    let gate = Promise.resolve();
    return {
      ensureDailyNote: async () => ({ path: PATH, created: false }),
      readTextFile: async () => text.value,
      writeTextFile: async (_p, next) => { text.value = next; },
      // The vault's chain: one change at a time, decided on the text it replaces.
      updateTextFile: (_p, change) => {
        const run = gate.then(async () => {
          const before = text.value;
          const next = change(before);
          if (next === null || next === before) return { before, text: before, changed: false, conflict: null };
          if (slow) await slow;
          text.value = next;
          return { before, text: next, changed: true, conflict: null };
        });
        gate = run.then(() => undefined, () => undefined);
        return run;
      },
    };
  }
  const entriesIn = (text: string) => parseJournal(text, { heading: "Journal" }).entries.map((e) => `${e.time} ${e.text}`);
  const write = (files: JournalFiles, text: string, owns: () => boolean) =>
    appendJournalEntry(files, { date: new Date(AT), now: new Date(AT), text, heading: "Journal", once: true, owns })
      .then((r) => (r.ok ? ("written" as const) : r.reason === "handed-over" ? ("handed-over" as const) : ("failed" as const)));

  for (const order of ["dialog first", "line first"] as const) {
    it(`the central window took it over while the line waited in its chain — ${order}`, async () => {
      expect.hasAssertions();
      const note = { value: "## Journal\n" };
      const files = filesOver(note);
      const aux = runOf("aux");
      const main = runOf("main");
      const id = aux.keepOnTheWay(entry(ONE, "eine Zeile"));
      aux.dispose();
      clock += RUN_GONE_MS + 1;
      const [offered] = await main.claimOnTheWay(ONE, true);
      expect(offered?.text).toBe("eine Zeile");
      const dialog = () => main.writeOwned(id, ONE, (owns) => write(files, "eine Zeile", owns));
      const line = () => aux.writeOwned(id, ONE, (owns) => write(files, "eine Zeile", owns), () => true);
      const outcomes = order === "dialog first" ? [await dialog(), await line()] : [await line(), await dialog()];
      expect(outcomes).toEqual(order === "dialog first" ? ["written", "handed-over"] : ["handed-over", "written"]);
      expect(entriesIn(note.value)).toEqual(["10:15 eine Zeile"]);
    });
  }

  it("what the person changed in the dialog is the one line; the line's own text is not written beside it", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const files = filesOver(note);
    const aux = runOf("aux");
    const main = runOf("main");
    const id = aux.keepOnTheWay(entry(ONE, "erster Wurf"));
    aux.dispose();
    clock += RUN_GONE_MS + 1;
    await main.claimOnTheWay(ONE, true);
    const both = await Promise.all([
      main.writeOwned(id, ONE, (owns) => write(files, "erster Wurf, im Dialog ergänzt", owns)),
      aux.writeOwned(id, ONE, (owns) => write(files, "erster Wurf", owns), () => true),
    ]);
    expect(both).toEqual(["written", "handed-over"]);
    expect(entriesIn(note.value)).toEqual(["10:15 erster Wurf, im Dialog ergänzt"]);
  });

  it("the line's write is slower than the central window's patience: nothing is taken over, the line writes it once", async () => {
    expect.hasAssertions();
    const disk = deferred();
    const note = { value: "## Journal\n" };
    const files = filesOver(note, disk.promise);
    const aux = runOf("aux");
    const main = runOf("main");
    const id = aux.keepOnTheWay(entry(ONE, "langsame Platte"));
    aux.dispose();
    const writing = aux.writeOwned(id, ONE, (owns) => write(files, "langsame Platte", owns), () => true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    clock += RUN_GONE_MS * 4;
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    disk.release();
    expect(await writing).toBe("written");
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    expect(entriesIn(note.value)).toEqual(["10:15 langsame Platte"]);
  });
});

/**
 * "Not there" is never "somebody else has it" (second review of nachzug-5a, S2, rules 1 to 3 and 7): only a key that
 * names another owner proves a takeover. The window's storage that refuses the copy, an entry dropped while its
 * dialog is open, a window that wrote and let go: the entry is written, once.
 */
describe("a missing or refused key is never a takeover (second review of nachzug-5a)", () => {
  const PATH = `Journal/${DAY}.md`;
  function chainOver(note: { value: string }): JournalFiles {
    let gate = Promise.resolve();
    return {
      ensureDailyNote: async () => ({ path: PATH, created: false }),
      readTextFile: async () => note.value,
      writeTextFile: async (_p, next) => { note.value = next; },
      updateTextFile: (_p, change) => {
        const run = gate.then(() => {
          const before = note.value;
          const next = change(before);
          if (next === null || next === before) return { before, text: before, changed: false, conflict: null };
          note.value = next;
          return { before, text: next, changed: true, conflict: null };
        });
        gate = run.then(() => undefined, () => undefined);
        return run;
      },
    };
  }
  const entriesIn = (text: string) => parseJournal(text, { heading: "Journal" }).entries.map((e) => `${e.time} ${e.text}`);
  const write = (files: JournalFiles, text: string, owns: () => boolean, once = false) =>
    appendJournalEntry(files, { date: new Date(AT), now: new Date(AT), text, heading: "Journal", owns, ...(once ? { once } : {}) })
      .then((r) => (r.ok ? ("written" as const) : r.reason === "handed-over" ? ("handed-over" as const) : ("failed" as const)));
  /** The window's storage refuses what `refuses` names, as a full quota does (`QuotaExceededError`). */
  function refusing(refuses: (key: string) => boolean) {
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (refuses(key)) throw new DOMException("full", "QuotaExceededError");
      return real.call(this, key, value);
    });
    return () => spy.mockRestore();
  }
  const isCapture = (key: string) => key.startsWith("plainva-captures-on-the-way-");

  it("the storage refuses the copy at Enter: the line writes the entry all the same, once (S2, rule 1)", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const main = runOf("main");
    const restore = refusing(isCapture);
    try {
      const id = main.keepOnTheWay(entry(ONE, "bei voller Ablage getippt"));
      expect(keysOf(ONE)).toEqual([]);
      expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), "bei voller Ablage getippt", owns), () => true)).toBe("written");
    } finally { restore(); }
    expect(entriesIn(note.value)).toEqual(["10:15 bei voller Ablage getippt"]);
  });

  it("a storage filled to its quota, and a pasted text longer than it still takes (the review's probes A1, A2)", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const main = runOf("main");
    // Fill the storage (jsdom: 5 MB, as the engines) until less than 100 000 characters fit.
    let i = 0;
    for (const size of [1_000_000, 100_000]) {
      const filler = "x".repeat(size);
      try { for (;;) localStorage.setItem(`f${i++}`, filler); } catch { /* full at this size */ }
    }
    const long = "y".repeat(200_000);
    const id = main.keepOnTheWay(entry(ONE, long));
    expect(keysOf(ONE)).toEqual([]);
    expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), long, owns), () => true)).toBe("written");
    // And full to the last character: a short one is refused as well, and written.
    for (const size of [10_000, 1_000, 100, 10, 1]) {
      const filler = "x".repeat(size);
      try { for (;;) localStorage.setItem(`f${i++}`, filler); } catch { /* full at this size */ }
    }
    const full = main.keepOnTheWay(entry(ONE, "bei voller Ablage"));
    expect(keysOf(ONE)).toEqual([]);
    expect(await main.writeOwned(full, ONE, (owns) => write(chainOver(note), "bei voller Ablage", owns), () => true)).toBe("written");
    expect(entriesIn(note.value)).toHaveLength(2);
  });

  it("refused, with the line gone: the entry still reaches its window's dialog, from the run's memory", async () => {
    expect.hasAssertions();
    const main = runOf("main");
    const heard: string[] = [];
    main.onReturnedOnTheWay((e) => heard.push(e.text));
    const restore = refusing(isCapture);
    try {
      const id = main.keepOnTheWay(entry(ONE, "Zeile weg, Ablage voll"));
      expect(await main.writeOwned(id, ONE, async () => "failed", () => false)).toBe("returned");
    } finally { restore(); }
    expect(heard).toEqual(["Zeile weg, Ablage voll"]);
  });

  it("an entry dropped while its dialog is open — \"Forget this vault\" — is written by the dialog's save, once (F1, rule 3)", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const aux = runOf("aux");
    const id = aux.keepOnTheWay(entry(ONE, "im Dialog"));
    aux.dispose();
    clock += RUN_GONE_MS + 1;
    const main = runOf("main");
    expect(await main.claimOnTheWay(ONE, true)).toHaveLength(1);
    for (const key of collectPerVaultLocalStorageKeys(ONE, Object.keys(localStorage))) localStorage.removeItem(key);
    expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), "im Dialog, ergänzt", owns, true))).toBe("written");
    // And a second save — the person pressed twice — finds it standing: one line.
    expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), "im Dialog, ergänzt", owns, true))).toBe("written");
    expect(entriesIn(note.value)).toEqual(["10:15 im Dialog, ergänzt"]);
  });

  it("seven days pass while the dialog is open and the beat claims again: saving writes it (the review's probe E1)", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const old = runOf("old");
    const id = old.keepOnTheWay(entry(ONE, "kurz vor dem Verfall", clock - CAPTURES_RETENTION_MS + 60_000));
    old.dispose();
    clock += RUN_GONE_MS + 1;
    const main = runOf("main");
    expect(await main.claimOnTheWay(ONE, true)).toHaveLength(1);
    clock += 120_000;
    await main.claimOnTheWay(ONE, true);
    expect(keysOf(ONE)).toHaveLength(1);
    expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), "kurz vor dem Verfall, ergänzt", owns, true))).toBe("written");
    expect(entriesIn(note.value)).toEqual(["10:15 kurz vor dem Verfall, ergänzt"]);
  });

  it("the central window saved what it took over: its mark names it, and the typing run lets go — also after the mark is the only trace", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const aux = runOf("aux");
    const id = aux.keepOnTheWay(entry(ONE, "übernommen"));
    aux.dispose();
    clock += RUN_GONE_MS + 1;
    const main = runOf("main");
    await main.claimOnTheWay(ONE, true);
    expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), "übernommen, geändert", owns, true))).toBe("written");
    // The mark is never offered again.
    expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    expect(await aux.writeOwned(id, ONE, (owns) => write(chainOver(note), "übernommen", owns), () => true)).toBe("handed-over");
    expect(entriesIn(note.value)).toEqual(["10:15 übernommen, geändert"]);
    // After the seven days the mark goes too.
    clock += CAPTURES_RETENTION_MS;
    await main.claimOnTheWay(ONE, true);
    expect(keysOf(ONE)).toEqual([]);
  });

  it("a takeover the storage does not take is none: the entry stays its owner's, which writes it", async () => {
    expect.hasAssertions();
    const note = { value: "## Journal\n" };
    const aux = runOf("aux");
    const id = aux.keepOnTheWay(entry(ONE, "nicht übernommen"));
    aux.dispose();
    clock += RUN_GONE_MS + 1;
    const main = runOf("main");
    const restore = refusing(isCapture);
    try {
      expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    } finally { restore(); }
    expect(await aux.writeOwned(id, ONE, (owns) => write(chainOver(note), "nicht übernommen", owns), () => true)).toBe("written");
    expect(entriesIn(note.value)).toEqual(["10:15 nicht übernommen"]);
  });

  it("the old list of v0.9.2 stays until each of its entries stands in a key of its own", async () => {
    expect.hasAssertions();
    const old = [{ id: "old-1", run: "old", vaultPath: ONE, dayKey: DAY, text: "aus der alten Liste", task: false, at: clock - 60_000, returned: true }];
    localStorage.setItem("plainva:captures-on-the-way", JSON.stringify(old));
    const main = runOf("main");
    const restore = refusing(isCapture);
    try {
      expect(await main.claimOnTheWay(ONE, true)).toEqual([]);
    } finally { restore(); }
    expect(localStorage.getItem("plainva:captures-on-the-way")).not.toBeNull();
    expect((await main.claimOnTheWay(ONE, true)).map((e) => e.text)).toEqual(["aus der alten Liste"]);
    expect(localStorage.getItem("plainva:captures-on-the-way")).toBeNull();
  });

  it("without shared locks, the typing window's write lands after the takeover: the dialog's save writes only what is not there (the review's F4)", async () => {
    expect.hasAssertions();
    for (const [text, expected] of [
      ["live im Nebenfenster", ["10:15 live im Nebenfenster"]],
      // A named limit: both texts stand (v0.9.2 wrote the unchanged one twice); nothing is lost.
      ["live im Nebenfenster, ergänzt", ["10:15 live im Nebenfenster", "10:15 live im Nebenfenster, ergänzt"]],
    ] as const) {
      localStorage.clear();
      const note = { value: "## Journal\n" };
      const aux = runOf(`aux-${text.length}`, { shared: false });
      const id = aux.keepOnTheWay(entry(ONE, "live im Nebenfenster"));
      aux.dispose();
      clock += 1_000;
      const main = runOf(`main-${text.length}`, { shared: false });
      // The typing window decided under its own owner; its write lands after the central window's start took it.
      const auxWrite = aux.writeOwned(id, ONE, async (owns) => {
        expect(owns()).toBe(true);
        const taken = await main.claimOnTheWay(ONE, true, true);
        expect(taken).toHaveLength(1);
        return write(chainOver(note), "live im Nebenfenster", () => true);
      }, () => true);
      expect(await auxWrite).toBe("written");
      expect(await main.writeOwned(id, ONE, (owns) => write(chainOver(note), text, owns, true))).toBe("written");
      expect(entriesIn(note.value)).toEqual(expected);
    }
  });
});
