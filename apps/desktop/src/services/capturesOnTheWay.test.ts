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

  it("drops what is older than the draft journal keeps a draft (seven days)", async () => {
    expect.hasAssertions();
    const ways = runOf("main");
    const old = ways.keepOnTheWay(entry(ONE, "alt", clock - CAPTURES_RETENTION_MS - 60_000));
    const fresh = ways.keepOnTheWay(entry(ONE, "frisch"));
    await ways.writeOwned(old, ONE, async () => "failed", () => false);
    await ways.writeOwned(fresh, ONE, async () => "failed", () => false);
    expect((await ways.claimOnTheWay(ONE, false)).map((e) => e.text)).toEqual(["frisch"]);
    expect(keysOf(ONE)).toHaveLength(1);
  });

  it("moves the single list of v0.9.2 into one key per entry and removes it", async () => {
    expect.hasAssertions();
    const old = [
      { id: "old-1", run: "old", vaultPath: ONE, dayKey: DAY, text: "aus der alten Liste", task: false, at: clock, returned: true },
      { id: "old-2", run: "old", vaultPath: TWO, dayKey: DAY, text: "auch", task: true, at: clock, returned: false },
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
