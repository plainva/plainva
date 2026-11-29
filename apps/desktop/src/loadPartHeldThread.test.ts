import { access } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadPart, PART_LOAD_TIMEOUT_MS } from "@plainva/ui/partLoad";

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

});

