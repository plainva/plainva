import { describe, expect, it } from "vitest";
import { GRAPH_MAILBOX_SLOTS, graphMailboxLoad, inGraphMailboxSlot } from "../src/pim/graphMailboxGate.ts";

/**
 * One gate of four per Microsoft mailbox, shared by mail and calendar (plan
 * `mail-abruf`, 2026-12-19): never more than four in flight for one mailbox,
 * two mailboxes independent, a task that throws or is aborted gives its place
 * back, and served in the order they waited, so a side under constant load
 * never starves the other.
 */

/** A task the test finishes by hand, recording how many were in flight for its mailbox when it ran. */
function controlled() {
  const tasks: Array<{ key: string; who: string; done: (fail?: boolean) => void }> = [];
  const started: string[] = [];
  let peak = new Map<string, number>();
  const live = new Map<string, number>();
  const run = (key: string, who: string, signal?: AbortSignal) =>
    inGraphMailboxSlot(
      key,
      () =>
        new Promise<string>((resolve, reject) => {
          live.set(key, (live.get(key) ?? 0) + 1);
          peak.set(key, Math.max(peak.get(key) ?? 0, live.get(key)!));
          started.push(who);
          tasks.push({
            key,
            who,
            done: (fail) => {
              live.set(key, live.get(key)! - 1);
              if (fail) reject(new Error(`${who} failed`));
              else resolve(who);
            },
          });
        }),
      signal
    );
  const finish = async (who: string, fail = false) => {
    const at = tasks.findIndex((t) => t.who === who);
    tasks.splice(at, 1)[0].done(fail);
    await settle();
  };
  return { run, started, finish, peak: () => peak, resetPeak: () => (peak = new Map()) };
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("the gate of a Microsoft mailbox (plan mail-abruf)", () => {
  it("lets four run for one mailbox and starts the fifth only when one of them ends", async () => {
    expect.hasAssertions();
    const c = controlled();
    const results = ["a", "b", "c", "d", "e"].map((who) => c.run("box", who));
    await settle();
    expect(GRAPH_MAILBOX_SLOTS).toBe(4);
    expect(c.started).toEqual(["a", "b", "c", "d"]);
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 4, waiting: 1 });
    await c.finish("b");
    expect(c.started).toEqual(["a", "b", "c", "d", "e"]);
    for (const who of ["a", "c", "d", "e"]) await c.finish(who);
    expect(await Promise.all(results)).toEqual(["a", "b", "c", "d", "e"]);
    expect(c.peak().get("box")).toBe(4);
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 0, waiting: 0 });
  });

  it("keeps two mailboxes apart: a full one never holds the other back", async () => {
    expect.hasAssertions();
    const c = controlled();
    for (let i = 0; i < 6; i++) void c.run("one", `one${i}`);
    for (let i = 0; i < 6; i++) void c.run("two", `two${i}`);
    await settle();
    expect(c.started.filter((w) => w.startsWith("one"))).toHaveLength(4);
    expect(c.started.filter((w) => w.startsWith("two"))).toHaveLength(4);
    for (let i = 0; i < 6; i++) await c.finish(`one${i}`);
    for (let i = 0; i < 6; i++) await c.finish(`two${i}`);
    expect(c.peak()).toEqual(new Map([["one", 4], ["two", 4]]));
  });

  it("gives the place of a task that throws to the next in line", async () => {
    expect.hasAssertions();
    const c = controlled();
    const failing = c.run("box", "a");
    for (const who of ["b", "c", "d", "e"]) void c.run("box", who);
    await settle();
    await c.finish("a", true);
    await expect(failing).rejects.toThrow("a failed");
    expect(c.started).toEqual(["a", "b", "c", "d", "e"]);
    for (const who of ["b", "c", "d", "e"]) await c.finish(who);
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 0, waiting: 0 });
  });

  it("lets a waiting task that is aborted leave the line without ever taking a place", async () => {
    expect.hasAssertions();
    const c = controlled();
    for (const who of ["a", "b", "c", "d"]) void c.run("box", who);
    const abort = new AbortController();
    const aborted = c.run("box", "gone", abort.signal);
    void c.run("box", "e");
    await settle();
    abort.abort(new Error("left the screen"));
    await expect(aborted).rejects.toThrow("left the screen");
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 4, waiting: 1 });
    await c.finish("a");
    expect(c.started).toEqual(["a", "b", "c", "d", "e"]);
    for (const who of ["b", "c", "d", "e"]) await c.finish(who);
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 0, waiting: 0 });
    // Aborted before it asked: it never joins the line.
    const early = new AbortController();
    early.abort(new Error("already gone"));
    await expect(c.run("box", "never", early.signal)).rejects.toThrow("already gone");
    expect(c.started).not.toContain("never");
  });

  it("serves in the order they waited: mail under constant load does not starve the calendar, and the calendar takes all four while mail rests", async () => {
    expect.hasAssertions();
    const c = controlled();
    // Mail keeps every place busy and queues a new request each time one of its requests ends.
    let n = 0;
    const running: string[] = [];
    const mail = () => {
      const who = `mail${n++}`;
      running.push(who);
      void c.run("box", who);
    };
    for (let i = 0; i < 8; i++) mail();
    await settle();
    void c.run("box", "calendar");
    // Four places busy, four mail requests ahead of the calendar: four ends start those four, the fifth starts the
    // calendar, however much mail keeps coming behind it.
    for (let ends = 0; ends < 5; ends++) {
      expect(c.started).not.toContain("calendar");
      await c.finish(running.shift()!);
      mail();
    }
    expect(c.started).toContain("calendar");
    expect(c.peak().get("box")).toBe(4);
    for (const who of running.splice(0)) await c.finish(who);
    await c.finish("calendar");
    expect(graphMailboxLoad("box")).toEqual({ inFlight: 0, waiting: 0 });
    // Mail rests: the calendar alone gets all four.
    c.resetPeak();
    const from = c.started.length;
    for (let i = 0; i < 5; i++) void c.run("box", `cal${i}`);
    await settle();
    expect(c.started.slice(from)).toEqual(["cal0", "cal1", "cal2", "cal3"]);
    expect(c.peak().get("box")).toBe(4);
  });
});
