import { describe, expect, it } from "vitest";
import { CHAT_TOOL_NAMES, THREAD_REPLY_LIMITS } from "@plainva/ui/ai";
import { HABITS, measure } from "./aiRunReachHarness";

/**
 * The broad question from the finding of 2026-12-04 ends with an answer before any limit (plan ai-run-limit-3): a
 * model that reads every hit of its searches reads them in a few read_notes calls instead of one read_note per note.
 * On main the same models meet the limit of 24 calls or of 12 steps.
 */
describe("a broad question over the vault, within the run's limits", () => {
  for (const habit of HABITS) {
    it(`answers before any limit: ${habit.name}`, async () => {
      const reach = await measure(500, habit);
      expect(reach.end).toBe("answered");
      // Every hit of its four searches was read: the answer rests on all of them.
      expect(reach.notesRead).toBeGreaterThanOrEqual(30);
      expect(reach.calls).toBeLessThan(24);
    });
  }

  it("reads no more than its calls could read one by one, and reads the notes whole", async () => {
    for (const habit of HABITS) {
      const reach = await measure(500, habit);
      // A read_notes call counts one call per 20 000 characters it returns: the run's calls stay within the limit, and
      // what it read stays within what 24 read_note calls of at most 20 000 characters each could read.
      expect(reach.calls, habit.name).toBeLessThanOrEqual(24);
      expect(reach.readChars, habit.name).toBeLessThanOrEqual(24 * 20_000);
      // The notes come whole: the shared limit is not split ten ways into beginnings.
      expect(reach.notesWhole, habit.name).toBe(reach.notesRead);
    }
  });

  it("on main's tools, the same models meet a limit", async () => {
    const oneByOne = CHAT_TOOL_NAMES.filter((name) => name !== "read_notes");
    for (const habit of HABITS) expect((await measure(500, habit, oneByOne)).end, habit.name).toMatch(/^limit /);
  });

  it("keeps the thread reply's own limits, which the orchestrator's tests hold with read_notes (review ai-run-limit-3, F7)", () => {
    expect(THREAD_REPLY_LIMITS).toEqual({ maxSteps: 6, maxToolCalls: 8, maxOutputTokens: 4_000 });
  });
});

/**
 * A model on this device with a stated window (review ai-run-limit-3, H1): a read never ends the run at the window where
 * reading one note at a time lets it answer. read_notes returns no more than the window still holds.
 */
describe("a broad question within a stated window", () => {
  const oneByOne = CHAT_TOOL_NAMES.filter((name) => name !== "read_notes");
  const cases: { window: number; long: boolean }[] = [
    { window: 16_384, long: false },
    { window: 32_768, long: false },
    { window: 65_536, long: false },
    { window: 32_768, long: true },
    { window: 65_536, long: true },
  ];
  for (const { window, long } of cases) {
    it(`answers wherever one note at a time answers: window ${window}, ${long ? "notes of 3 to 30 KB" : "notes of 0.5 to 5 KB"}`, async () => {
      for (const habit of HABITS) {
        const main = await measure(500, habit, oneByOne, { window, long });
        const head = await measure(500, habit, CHAT_TOOL_NAMES, { window, long });
        if (main.answeredAny) expect(head.answeredAny, `${habit.name}: main ${main.end}, here ${head.end}`).toBe(true);
        if (head.end === "failed window_too_small") expect(main.end, habit.name).toBe("failed window_too_small");
      }
    });
  }
});
