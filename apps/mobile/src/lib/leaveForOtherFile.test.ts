import { describe, expect, it, vi } from "vitest";
import { leaveForOtherFile } from "./leaveForOtherFile";

describe("leaveForOtherFile", () => {
  it("leaves for the other file only once the journal holds the text", async () => {
    expect.hasAssertions();
    const order: string[] = [];
    const left = await leaveForOtherFile({
      record: async () => { await Promise.resolve(); order.push("recorded"); },
      failed: () => order.push("failed"),
      leave: () => order.push("left"),
    });
    expect(left).toBe(true);
    expect(order).toEqual(["recorded", "left"]);
  });

  it("stays, and says so, when the journal cannot hold the text", async () => {
    expect.hasAssertions();
    const leave = vi.fn();
    const failed = vi.fn();
    const left = await leaveForOtherFile({ record: async () => { throw new Error("No space left on device"); }, failed, leave });
    expect(left).toBe(false);
    expect(failed).toHaveBeenCalledOnce();
    expect(leave).not.toHaveBeenCalled();
  });
});
