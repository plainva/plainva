import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Review B1b round 3: the phone's mail transport keeps its first load (`real ??= loadPart(…)`). A load that hit the
 * end of `loadPart` (20 s) is kept as a rejection: does every later mail call fail until the app restarts, even once
 * the module is there?
 */
const gate = vi.hoisted(() => {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
});
vi.mock("../../../packages/ui/src/mail/net/socketTransport", async () => {
  await gate.opened;
  return { createSocketMailTransport: () => ({ send: async () => "sent", deleteMessage: async () => "deleted" }) };
});

import { createLazySocketMailTransport } from "../../../packages/ui/src/mail/net/lazySocketTransport";
import { PART_LOAD_TIMEOUT_MS } from "../../../packages/ui/src/lib/partLoad";

afterEach(() => vi.useRealTimers());

describe("(review of B1b, round 3) lazy socket transport after a timed-out load", () => {
  it("first call times out, the module arrives, the next calls", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    const transport = createLazySocketMailTransport() as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const first = transport.send({}).then((v) => `ok:${String(v)}`, (e: Error) => `fail:${e.name}:${e.message}`);
    await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS + 1);
    const firstResult = await first;
    gate.open();
    await vi.advanceTimersByTimeAsync(10);
    vi.useRealTimers();
    const second = await transport.send({}).then((v) => `ok:${String(v)}`, (e: Error) => `fail:${e.name}:${e.message}`);
    const third = await transport.deleteMessage().then((v) => `ok:${JSON.stringify(v)}`, (e: Error) => `fail:${e.name}:${e.message}`);
    process.stdout.write(`PROBE socket-memo: first=${firstResult} | second=${second} | third=${third}\n`);
    expect(firstResult).toMatch(/^fail:PartLoadError/);
    // Only a load that arrived is kept: once the module is there, the next mail actions go through.
    expect(second).toBe("ok:sent");
    expect(third).toMatch(/^ok:/);
  });
});
