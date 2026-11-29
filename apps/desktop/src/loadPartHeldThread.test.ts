import { access, readFile as readFileCb } from "node:fs";
import { MessageChannel } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadPart, PART_LOAD_LATE_MS, PART_LOAD_TIMEOUT_MS } from "@plainva/ui/partLoad";

/**
 * Review B1b round 3: the end of `loadPart` is wall-clock time. What if the main thread is held longer than the end
 * while a load is under way whose module is (or becomes) ready during the hold?
 */
function block(ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) { /* the main thread is busy (a huge note read, a frozen WebView) */ }
}

async function outcome(load: () => Promise<string>, timeoutMs: number, blockMs: number): Promise<string> {
  const started = loadPart(load, { timeoutMs });
  block(blockMs);
  try {
    return `resolved:${await started}`;
  } catch (error) {
    return `rejected:${(error as Error).name}:${(error as Error).message}`;
  }
}

describe("(review of B1b, round 3) loadPart and a held main thread", () => {
  it("module ready at once (microtask), thread held past the end", async () => {
    expect.hasAssertions();
    const r = await outcome(() => Promise.resolve("module"), 2000, 2500);
    process.stdout.write(`PROBE clock microtask: ${r}\n`);
    // Time the app could not react in does not count: the module that arrived is taken.
    expect(r).toBe("resolved:module");
  });
  it("module ready in the next task (setTimeout 0), thread held past the end", async () => {
    expect.hasAssertions();
    const r = await outcome(() => new Promise((res) => setTimeout(() => res("module"), 0)), 2000, 2500);
    process.stdout.write(`PROBE clock next-task: ${r}\n`);
    // Time the app could not react in does not count: the module that arrived is taken.
    expect(r).toBe("resolved:module");
  });
  it("module fetched from disk (I/O completes during the hold), thread held past the end", async () => {
    expect.hasAssertions();
    const r = await outcome(() => readFile(__filename, "utf8").then(() => "module"), 2000, 2500);
    process.stdout.write(`PROBE clock io: ${r}\n`);
    // Time the app could not react in does not count: the module that arrived is taken.
    expect(r).toBe("resolved:module");
  });
  it("module ready via setImmediate, thread held past the end", async () => {
    expect.hasAssertions();
    const r = await outcome(() => new Promise((res) => setImmediate(() => res("module"))), 2000, 2500);
    process.stdout.write(`PROBE clock immediate: ${r}\n`);
    // Time the app could not react in does not count: the module that arrived is taken.
    expect(r).toBe("resolved:module");
  });
  it("the real end (20 s), disk I/O, thread held 25 s", async () => {
    expect.hasAssertions();
    const r = await outcome(() => readFile(__filename, "utf8").then(() => "module"), PART_LOAD_TIMEOUT_MS, 25_000);
    process.stdout.write(`PROBE clock io-real: ${r}\n`);
    // Time the app could not react in does not count: the module that arrived is taken.
    expect(r).toBe("resolved:module");
  }, 60_000);

  it("a load that really hangs still ends, while the app can react", async () => {
    expect.hasAssertions();
    const r = await outcome(() => new Promise<string>(() => undefined), 200, 0);
    expect(r).toBe("rejected:PartLoadError:part load timed out after 20000 ms");
  });

  it("a module that arrived 200 ms into a hold past the end is taken, not dropped", async () => {
    expect.hasAssertions();
    // One I/O answer that was ready during the hold, as a module arrives in a WebView, is taken.
    const r = await outcome(() => new Promise<string>((resolve) => access(__filename, () => resolve("module"))), 2000, 2200);
    expect(r).toBe("resolved:module");
  });

  it("after a held thread the new wait has its own end: a load that hangs ends soon after, not at the upper bound (60 s, past the test's own limit)", async () => {
    expect.hasAssertions();
    const pending = loadPart(() => new Promise<string>(() => undefined), { timeoutMs: 100, maxMs: 60_000 });
    block(400);
    const r = await pending.then((v) => `resolved:${v}`, (e: Error) => `rejected:${e.name}`);
    expect(r).toBe("rejected:PartLoadError");
  });

  it("a thread held again and again cannot keep a hanging load open past the upper bound", async () => {
    expect.hasAssertions();
    const pending = loadPart(() => new Promise<string>(() => undefined), { timeoutMs: 50, maxMs: 600 });
    const holds = setInterval(() => block(320), 40);
    const r = await pending.then((v) => `resolved:${v}`, (e: Error) => `rejected:${e.name}`);
    clearInterval(holds);
    expect(r).toBe("rejected:PartLoadError");
  }, 20_000);

  it("only the wait started anew takes it: the thread was held long, and the module comes a while after it woke", async () => {
    expect.hasAssertions();
    // Ends due at 400 ms; held 1 000 ms; the module comes 200 ms after the hold. Without the new wait the end that is
    // due refuses; the new wait (400 ms from waking) takes it.
    const pending = loadPart(() => new Promise<string>((resolve) => setTimeout(() => resolve("module"), 1_200)), { timeoutMs: 400 });
    block(1_000);
    const r = await pending.then((v) => `resolved:${v}`, (e: Error) => `rejected:${e.name}`);
    expect(r).toBe("resolved:module");
  });

  // The thread is held until 150 ms past the end: under PART_LOAD_LATE_MS, so the wait does not start anew. The module's
  // answer arrived during the hold as a task (as an import's does in a WebView), so it waits behind the end's timer:
  // only the one turn more takes it.
  const arrivals: Record<string, () => Promise<string>> = {
    "disk I/O": () => new Promise((resolve) => access(__filename, () => resolve("module"))),
    "a message port": () =>
      new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.on("message", () => {
          channel.port1.close();
          resolve("module");
        });
        channel.port2.postMessage(1);
      }),
  };
  for (const [way, load] of Object.entries(arrivals)) {
    it(`a module that arrived over ${way} before the end runs is taken (held 150 ms past the end, no new wait)`, async () => {
      expect.hasAssertions();
      expect(PART_LOAD_LATE_MS).toBeGreaterThan(150);
      // Start in the loop's check phase: the next turn runs the due timer before it reads the answer that waits, as a
      // WebView does with a task that waits behind the timer. (Started from the poll phase, the answer would run first.)
      await new Promise<void>((resolve) => setImmediate(resolve));
      const r = await outcome(load, 400, 550);
      expect(r).toBe("resolved:module");
    });
  }

  // The threshold: the timer fires `late` ms after it was due, and the module comes 300 ms after the thread is free.
  // Under PART_LOAD_LATE_MS the end stands (the module is too late); at or over it the wait starts anew and takes it.
  for (const [late, expected] of [[200, "rejected:PartLoadError"], [300, "resolved:module"]] as const) {
    it(`the threshold holds: the end fires ${late} ms late, the module comes 300 ms after -> ${expected}`, async () => {
      expect.hasAssertions();
      const T = 1_000;
      const t0 = Date.now();
      let arrive: (v: string) => void = () => undefined;
      const result = loadPart(() => new Promise<string>((resolve) => (arrive = resolve)), { timeoutMs: T }).then(
        (v) => `resolved:${v}`,
        (e: Error) => `rejected:${e.name}`,
      );
      setTimeout(() => {
        block(t0 + T + late - Date.now());
        setTimeout(() => readFileCb(__filename, () => arrive("module")), 300);
      }, 800);
      expect(await result).toBe(expected);
    }, 10_000);
  }
});
