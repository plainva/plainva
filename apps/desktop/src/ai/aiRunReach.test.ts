import { describe, expect, it } from "vitest";
import { CHAT_TOOL_NAMES, THREAD_REPLY_LIMITS } from "@plainva/ui/ai";
import { DOOR_HABITS, HABITS, measure } from "./aiRunReachHarness";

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

/**
 * Habits that read past a full read_notes (review ai-run-limit-3, H1 through a second door): following a cut note's
 * cursor with read_note, reading one by one after the window is full, mixing read_notes with read_note and a search.
 * No tool's result ends a run at the window where main's tools with the same habit answer: the run answers from what
 * fits, as at a limit.
 */
describe("readers past a full read_notes, within a stated window", () => {
  const oneByOne = CHAT_TOOL_NAMES.filter((name) => name !== "read_notes");
  const cases: { window: number; size: number; long: boolean }[] = [
    { window: 16_384, size: 500, long: false },
    { window: 32_768, size: 500, long: false },
    { window: 32_768, size: 5000, long: false },
    { window: 65_536, size: 500, long: false },
    { window: 32_768, size: 500, long: true },
    { window: 65_536, size: 500, long: true },
  ];
  for (const { window, size, long } of cases) {
    it(`answers wherever main's tools answer: window ${window}, ${size} notes${long ? " of 3 to 30 KB" : ""}`, async () => {
      for (const habit of DOOR_HABITS) {
        const main = await measure(size, habit, oneByOne, { window, long });
        const head = await measure(size, habit, CHAT_TOOL_NAMES, { window, long });
        if (main.answeredAny) expect(head.answeredAny, `${habit}: main ${main.end}, here ${head.end}`).toBe(true);
        // Having read, a run never ends at the window without an answer.
        expect(head.end, habit).not.toBe("failed window_too_small");
      }
    });
  }
});

/**
 * A run that does not answer at a stated window and carries read_notes in its fixed list (review ai-run-limit-3, rounds
 * 2 and 3): read_notes reads the first note there, as read_note would, and the model is told to read the rest one at a
 * time. It reads as far per call as main's tools and answers wherever they answer; a model that asked for all notes
 * in one step reads the rest in the next one: one step more, never a call more.
 */
describe("a run that reads one note at a time at a stated window, read_notes in its list", () => {
  const oneByOne = CHAT_TOOL_NAMES.filter((name) => name !== "read_notes");
  for (const window of [16_384, 32_768, 65_536]) {
    it(`needs no call more than main's tools, and at most one step more: window ${window}`, async () => {
      for (const habit of HABITS) {
        const main = await measure(500, habit, oneByOne, { window, answerAtWindow: false });
        const here = await measure(500, habit, CHAT_TOOL_NAMES, { window, answerAtWindow: false });
        if (main.answeredAny) expect(here.answeredAny, `${habit.name}: main ${main.end}, here ${here.end}`).toBe(true);
        expect(here.calls, habit.name).toBeLessThanOrEqual(main.calls);
        expect(here.steps, habit.name).toBeLessThanOrEqual(main.steps + 1);
      }
    });
  }
});

