import { describe, expect, it } from "vitest";
import { type AnswerGrounding, type EgressManifest, type RunMeta } from "@plainva/core/ai";
import { answerLinksShown, conversationGrounding, unfoundedAmongShown } from "@plainva/ui/ai";

const unfoundedNoteCitations = (answer: string, grounding: AnswerGrounding) => unfoundedAmongShown(answerLinksShown(answer), grounding);

const source = (path: string, title: string, extra: Partial<EgressManifest["sources"][number]> = {}) => ({ path, title, tier: "evidence" as const, chars: 10, reasons: [], ...extra });

/** Review O7, R1: what the model had is what the whole conversation sent and read by then, not what one run packed. */
describe("conversationGrounding", () => {
  const run = (over: Partial<RunMeta>) => ({ sent: [], kept: [], ...over }) as unknown as RunMeta;
  const runs = [
    run({ sent: ["Projects/Website relaunch.md"], manifest: { sources: [source("Projects/Website relaunch.md", "Relaunch plan")] } as unknown as EgressManifest }),
    run({ sent: ["Areas/Roadmap.md"], read: ["Ideas.md"] }),
    run({ sent: ["Later.md"] }),
  ];

  it("a follow-up that cites a note of the first turn cites a note the model had", async () => {
    const grounding = conversationGrounding(runs, 1);
    expect(await unfoundedNoteCitations("As said [[Website relaunch]], see [[Relaunch plan]], [[Ideas]] and [[Roadmap]].", grounding)).toEqual([]);
  });

  it("counts no run after the one asked about", async () => {
    expect(await unfoundedNoteCitations("[[Later]]", conversationGrounding(runs, 1))).toEqual(["Later"]);
  });

  it("a run whose request reached no model still counts: its context goes with the next request (review O7, second round)", async () => {
    const unreached = [run({ sent: ["Ghost.md"], unreached: true }), run({ sent: [] })];
    expect(await unfoundedNoteCitations("[[Ghost]]", conversationGrounding(unreached, 1))).toEqual([]);
  });

  it("one run that read more than it listed makes the rest unknown", () => {
    expect(conversationGrounding([run({ readMore: true }), run({})], 1).readMore).toBe(true);
  });
});
