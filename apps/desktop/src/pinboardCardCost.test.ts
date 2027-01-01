import { describe, expect, it, vi } from "vitest";

/**
 * What a cut pinboard card scans (finding F12 of `aufgaben-im-eigenschaftenblock`,
 * follow-up point N1-3 of the first review of its follow-up): the ordinals of a
 * card come from a scan of its cut wherever the properties block ends alike in
 * the cut and in the note. Scanning the whole note gives the same numbers, so no
 * other test tells the two apart; it cost 116 ms a card at 6 MB on the UI thread.
 * This file counts what `scanTasks` is handed.
 */
const scanned = vi.hoisted(() => [] as number[]);
vi.mock("@plainva/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/core")>();
  return {
    ...actual,
    scanTasks: (content: string, ...rest: unknown[]) => {
      scanned.push(content.length);
      return (actual.scanTasks as (c: string, ...r: unknown[]) => ReturnType<typeof actual.scanTasks>)(content, ...rest);
    },
  };
});

import { CARD_TEXT_LIMIT, cardOf, taskOrdinalsBeforeCut } from "@plainva/ui";

const tail = "Ein Absatz Text.\n- [ ] Später\n".repeat(40_000);

describe("a cut pinboard card scans its cut, not its note (N1-3)", () => {
  it("scans no more than the cut where the block ends alike, with or without a block", () => {
    for (const head of ["---\ntitle: x\n---\n- [ ] A\n", "- [ ] A\n", "- [ ] A\n---\nnot a block\n---\n"]) {
      const content = head + "y".repeat(CARD_TEXT_LIMIT) + "\n" + tail;
      expect(content.length).toBeGreaterThan(5 * CARD_TEXT_LIMIT);
      scanned.length = 0;
      const card = cardOf({ content, tags: [], ctime: null });
      expect(card.content.length).toBe(CARD_TEXT_LIMIT);
      expect(scanned.length).toBeGreaterThan(0);
      expect(Math.max(...scanned)).toBeLessThanOrEqual(CARD_TEXT_LIMIT);
    }
  });

  it("scans nothing where the note's block closes behind the cut", () => {
    const content = "---\n- [ ] A\nlong: " + "y".repeat(CARD_TEXT_LIMIT) + "\n---\n" + tail;
    scanned.length = 0;
    expect([...taskOrdinalsBeforeCut(content, content.slice(0, CARD_TEXT_LIMIT))]).toEqual([]);
    expect(scanned).toEqual([]);
  });

  it("scans the note only where the cut reads a block the note does not", () => {
    // The cut ends in `---` of a `----` line: a closing fence to the cut, none to the note.
    const head = "---\n- [ ] A\n";
    const content = `${head}${"y".repeat(CARD_TEXT_LIMIT - head.length - 4)}\n----\n- [ ] B\n`;
    scanned.length = 0;
    expect([...taskOrdinalsBeforeCut(content, content.slice(0, CARD_TEXT_LIMIT))]).toEqual([[1, 0]]);
    expect(scanned).toEqual([content.length]);
  });
});
