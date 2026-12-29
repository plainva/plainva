// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { PathChange } from "./fileMoved";
import { createPathChangeReceiver, type PathChangeCount, type PathChangeMessage } from "./pathChangeOrder";

/**
 * The wait of each hole on its own (third review of the follow-up, H2): a
 * hole's wait began with the first hole of a held stretch, so a hole that
 * opened later was given up with it, its change only milliseconds on its way.
 * And past the wait after an answer, a number at or below it that is still
 * missing is not coming: it was told while the window did not listen.
 */

/** A receiver on a hand-driven clock that runs its timers in the order they are due; questions are answered by hand. */
function harness(waitMs = 1500) {
  const heard: Array<PathChange | null> = [];
  let now = 0;
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  const questions: Array<(count: PathChangeCount) => void> = [];
  const receive = createPathChangeReceiver({
    tell: (_vaultPath, change) => void heard.push(change),
    gap: () => void heard.push(null),
    schedule: (run, ms) => { const timer = { at: now + ms, run, live: true }; timers.push(timer); return timer; },
    cancel: (handle) => { (handle as { live: boolean }).live = false; },
    // A thenable that answers the moment `answer` is called, as the bus answers.
    askCount: () => ({ then: (ok: (count: PathChangeCount) => void) => { questions.push(ok); } }) as unknown as Promise<PathChangeCount>,
    now: () => now,
    waitMs,
  });
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((timer) => timer.live && timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = due.at;
      due.live = false;
      due.run();
    }
    now = until;
  };
  const told = () => heard.map((change) => (change === null ? "GAP" : change.kind === "moved" ? `${change.from}>${change.to}` : `rm ${change.path}`)).join(" ");
  return { receive, advance, questions, told };
}

const moved = (from: string, to: string): PathChange => ({ kind: "moved", from, to });
const msg = (n: number, change: PathChange): PathChangeMessage => ({ change, n, epoch: "e1" });

describe("each hole waits on its own (third review of the follow-up, H2)", () => {
  it("a hole that opens when an earlier one fills gets a wait of its own: its change, 300 ms on its way, is told", () => {
    expect.hasAssertions();
    const h = harness();
    h.receive.begin("/v");
    h.questions[0]({ epoch: "e1", n: 0 });
    h.receive("/v", "main", msg(1, moved("A", "B")));
    h.receive("/v", "main", msg(3, moved("C", "D")));
    h.advance(1300);
    h.receive("/v", "main", msg(5, moved("X", "Y")));
    h.advance(100);
    h.receive("/v", "main", msg(2, moved("B", "C")));
    h.advance(200);
    h.receive("/v", "main", msg(4, moved("Doc", "Archiv")));
    h.advance(3000);
    expect(h.told()).toBe("A>B B>C C>D Doc>Archiv X>Y");
  });

  it("the wait that ends gives up its own hole only: a later change, 10 ms on its way, is told", () => {
    expect.hasAssertions();
    const h = harness();
    h.receive.begin("/v");
    h.questions[0]({ epoch: "e1", n: 0 });
    h.receive("/v", "main", msg(1, moved("A", "B")));
    h.receive("/v", "main", msg(3, moved("C", "D")));
    h.advance(1495);
    h.receive("/v", "main", msg(5, moved("X", "Y")));
    h.advance(10);
    h.receive("/v", "main", msg(4, moved("Doc", "Archiv")));
    h.advance(3000);
    expect(h.told()).toBe("A>B GAP C>D Doc>Archiv X>Y");
  });

  it("a later hole that never fills is given up a wait after it became the first, not before", () => {
    expect.hasAssertions();
    const h = harness();
    h.receive.begin("/v");
    h.questions[0]({ epoch: "e1", n: 0 });
    h.receive("/v", "main", msg(1, moved("A", "B")));
    h.receive("/v", "main", msg(3, moved("C", "D")));
    h.receive("/v", "main", msg(5, moved("X", "Y")));
    h.advance(1500);
    expect(h.told()).toBe("A>B GAP C>D");
    h.advance(1499);
    expect(h.told()).toBe("A>B GAP C>D");
    h.advance(1);
    expect(h.told()).toBe("A>B GAP C>D GAP X>Y");
  });

  it("back in a vault, a number at or below the answer still missing when the wait after it ends is a gap at once; a swap after it is told (seed 10033)", () => {
    expect.hasAssertions();
    const h = harness();
    h.receive.begin("/v");
    h.questions[0]({ epoch: "e1", n: 0 });
    h.receive("/v", "main", msg(1, moved("A", "B")));
    h.receive("/v", "main", msg(2, moved("B", "C")));
    // Away and back: 3 and 5 were told while away, 4 was on its way.
    h.receive.begin("/v");
    h.receive("/v", "main", msg(4, moved("P", "Q")));
    h.questions[1]({ epoch: "e1", n: 6 });
    h.advance(100);
    h.receive("/v", "main", msg(6, moved("R", "S")));
    h.advance(1400);
    // The wait after the answer is over: 5 is not coming, 6 is told now, not a wait later.
    expect(h.told()).toBe("A>B B>C GAP P>Q GAP R>S");
    h.advance(1400);
    h.receive("/v", "main", msg(8, moved("Doc", "Archiv")));
    h.advance(150);
    h.receive("/v", "main", msg(7, moved("Doc", "Doc2")));
    h.advance(3000);
    expect(h.told()).toBe("A>B B>C GAP P>Q GAP R>S Doc>Doc2 Doc>Archiv");
  });

  it("past the wait after an answer, a missing number above it still gets its wait", () => {
    expect.hasAssertions();
    const h = harness();
    h.receive.begin("/v");
    h.receive("/v", "main", msg(4, moved("P", "Q")));
    h.questions[0]({ epoch: "e1", n: 5 });
    h.receive("/v", "main", msg(7, moved("R", "S")));
    h.advance(1500);
    // 5 is not coming (told before the window listened); 6 came after the answer and may be on its way.
    expect(h.told()).toBe("P>Q GAP");
    h.advance(100);
    h.receive("/v", "main", msg(6, moved("T", "U")));
    expect(h.told()).toBe("P>Q GAP T>U R>S");
  });
});
