// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

/**
 * The owner's chain numbers each change it tells the other windows, in the
 * order they landed, per vault (second review, F8): the receiver orders by
 * that number, so a broadcast without it would be told as the bus delivers.
 */
const sent = vi.hoisted(() => [] as Array<{ channel: string; payload: any; vaultPath: string }>);
vi.mock("./windowBus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./windowBus")>()),
  getWindowBus: async () => ({ broadcast: async (channel: string, payload: unknown, vaultPath: string) => void sent.push({ channel, payload, vaultPath }) }),
}));
vi.mock("./draftJournal", () => ({ relocateDrafts: async () => {} }));

import { desktopChainPorts } from "./vaultChainPorts";
import { stampPathChange } from "./pathChangeOrder";

describe("the chain numbers what it tells the other windows (second review, F8)", () => {
  it("numbers each vault's changes from one, in landing order, under one load of the window", async () => {
    expect.hasAssertions();
    const ports = (vaultPath: string) => desktopChainPorts({ vaultPath, confirm: async () => true } as never);
    const v = ports("/broadcast-v"), w = ports("/broadcast-w");
    v.onPathChanged!({ kind: "moved", from: "A.md", to: "B.md" });
    w.onPathChanged!({ kind: "removed", path: "X.md" });
    v.onPathChanged!({ kind: "moved", from: "B.md", to: "C.md" });
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    const told = sent.filter((s) => s.channel === "path-changed").map((s) => [s.vaultPath, s.payload.n, s.payload.change]);
    expect(told).toEqual([
      ["/broadcast-v", 1, { kind: "moved", from: "A.md", to: "B.md" }],
      ["/broadcast-w", 1, { kind: "removed", path: "X.md" }],
      ["/broadcast-v", 2, { kind: "moved", from: "B.md", to: "C.md" }],
    ]);
    const epochs = new Set(sent.map((s) => s.payload.epoch));
    expect(epochs.size).toBe(1);
    expect([...epochs][0]).toEqual(expect.any(String));
    // The stamp itself counts on for the vault.
    expect(stampPathChange("/broadcast-v", { kind: "removed", path: "C.md" }).n).toBe(3);
  });
});
