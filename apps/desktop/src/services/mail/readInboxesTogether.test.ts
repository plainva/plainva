import { describe, expect, it } from "vitest";
import { INBOX_READS_AT_ONCE, readInboxesTogether } from "@plainva/ui/mail";

/**
 * "All inboxes" read one mailbox after the other in both shells, so the merged
 * list waited for the sum of all of them (plan `mail-abruf`, 2026-12-18). The
 * mailboxes are now asked together — and the answers still come back in the
 * order of the accounts, because the merge and the error lines read that
 * order: whichever mailbox answers first, the list and the lines are the same.
 */

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("readInboxesTogether", () => {
  it("asks the mailboxes together and keeps the order of the accounts", async () => {
    expect.hasAssertions();
    let inFlight = 0;
    let peak = 0;
    const started: string[] = [];
    // The first account is the slowest: in the old loop everything waited for it.
    const delays: Record<string, number> = { a: 40, b: 5, c: 20, d: 1, e: 10, f: 2 };
    const answers = await readInboxesTogether(Object.keys(delays), async (id) => {
      started.push(id);
      inFlight++;
      peak = Math.max(peak, inFlight);
      await wait(delays[id]);
      inFlight--;
      return id.toUpperCase();
    });
    expect(answers).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(peak).toBe(INBOX_READS_AT_ONCE);
    // Before the first (slow) answer, the others had already been asked.
    expect(started.slice(0, INBOX_READS_AT_ONCE)).toEqual(["a", "b", "c", "d"]);
  });

  it("an empty list of accounts asks nothing", async () => {
    expect.hasAssertions();
    let asked = 0;
    expect(await readInboxesTogether([], async () => ++asked)).toEqual([]);
    expect(asked).toBe(0);
  });
});
