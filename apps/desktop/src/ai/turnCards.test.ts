import { describe, expect, it } from "vitest";
import type { RunMeta } from "@plainva/core/ai";
import { answerSources, conversationGrounding, parseAnswer, SOURCES_SHOWN, stepsLineParts, stepsSummary, turnCards, type TranscriptItem } from "@plainva/ui/ai";

/** The pure rules behind the cards of the conversation (plan KI-Gespräch, package 1). */

const run = (userTurn: number, extra: Partial<RunMeta> = {}): RunMeta =>
  ({ userTurn, providerId: "anthropic", model: "m-1", sent: [], kept: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, steps: 1, stop: "answered", ...extra }) as RunMeta;

describe("turnCards", () => {
  it("makes one card per message and one per run, with the run's steps and words in it", () => {
    const items: TranscriptItem[] = [
      { kind: "user", key: "u0", text: "Q", context: [] },
      { kind: "answer", key: "a1", text: "Let me look.", at: "2026-12-07T09:00:00Z" },
      { kind: "steps", key: "s1", steps: [{ id: "c1", name: "read_note", state: "done" }] },
      { kind: "answer", key: "a3", text: "It stands.", at: "2026-12-07T09:01:00Z" },
      { kind: "run", key: "r3", run: run(0) },
      { kind: "user", key: "u4", text: "Again", context: [] },
    ];
    const cards = turnCards(items);
    expect(cards.map((card) => card.kind)).toEqual(["user", "answer", "user"]);
    const answer = cards[1]!;
    if (answer.kind !== "answer") throw new Error("not an answer");
    expect(answer.answers.map((a) => a.text)).toEqual(["Let me look.", "It stands."]);
    expect(answer.steps.map((s) => s.id)).toEqual(["c1"]);
    expect(answer.runKey).toBe("r3");
    expect(answer.at).toBe("2026-12-07T09:01:00Z");
  });

  it("gives each run of a turn sent again in place its own card", () => {
    const items: TranscriptItem[] = [
      { kind: "user", key: "u0", text: "Q", context: [] },
      { kind: "run", key: "r0", run: run(0, { stop: "failed" }) },
      { kind: "answer", key: "a1", text: "Now.", at: "2026-12-07T09:00:00Z" },
      { kind: "run", key: "r1", run: run(0) },
    ];
    const answers = turnCards(items).filter((card) => card.kind === "answer");
    expect(answers).toHaveLength(2);
    expect(answers.map((card) => (card.kind === "answer" ? card.runKey : null))).toEqual(["r0", "r1"]);
  });

  it("leaves the card of a run under way open: no run yet", () => {
    const cards = turnCards([
      { kind: "user", key: "u0", text: "Q", context: [] },
      { kind: "steps", key: "s1", steps: [{ id: "c1", name: "search_vault", state: "open" }] },
    ]);
    expect(cards[1]).toMatchObject({ kind: "answer", run: null, runKey: null });
  });
});

describe("the steps line", () => {
  const steps = [
    { id: "1", name: "read_note", state: "done" as const },
    { id: "2", name: "read_note", state: "done" as const },
    { id: "3", name: "search_vault", state: "done" as const },
    { id: "4", name: "web_search", state: "done" as const },
    { id: "5", name: "fetch_url", state: "declined" as const },
    { id: "6", name: "fetch_url", state: "done" as const },
    { id: "7", name: "get_tasks", state: "done" as const },
    { id: "8", name: "search_mail", state: "failed" as const },
    { id: "9", name: "read_note", state: "failed" as const },
  ];

  it("counts different notes with text, searches, pages and the rest; failures and refusals apart, never as read", () => {
    // The same note read in two calls (a cursor) is one note.
    const run = { readHashes: [{ path: "A.md", hash: "1" }, { path: "A.md", hash: "2" }] };
    expect(stepsSummary(steps, run)).toEqual({ notes: 1, searches: 2, pages: 1, more: 1, failed: 2, declined: 1 });
  });

  it("counts every note one call read, each once", () => {
    const summary = stepsSummary([{ id: "1", name: "read_notes", state: "done" }], { readHashes: [{ path: "A.md", hash: "1" }, { path: "B.md", hash: "2" }] });
    expect(summary).toMatchObject({ notes: 2, more: 0 });
  });

  it("claims no number of notes it cannot know: a run under way, an old record, a record that read past its bound", () => {
    for (const run of [null, {}, { readHashes: [{ path: "A.md", hash: "1" }], readUnhashed: true as const }]) {
      expect(stepsSummary(steps, run)).toEqual({ notes: 0, searches: 2, pages: 1, more: 3, failed: 2, declined: 1 });
    }
  });

  it("calls other steps 'more' beside named ones, and simply steps alone", () => {
    expect(stepsLineParts({ notes: 2, searches: 0, pages: 0, more: 1, failed: 0, declined: 0 }).map((p) => p.key)).toEqual(["ai.turn.steps.notes", "ai.turn.steps.more"]);
    expect(stepsLineParts({ notes: 0, searches: 0, pages: 0, more: 3, failed: 1, declined: 0 })).toEqual([
      { key: "ai.turn.steps.only", count: 3 },
      { key: "ai.turn.steps.failed", count: 1 },
    ]);
  });
});

describe("the sources of an answer", () => {
  it("are the notes whose text the model saw — sent, then given by a tool —, each once; no picture, no mere hit", () => {
    const sources = answerSources({
      sent: ["Projects/Offer.md"],
      manifest: { sources: [{ path: "Projects/Offer.md", title: "Offer" }, { path: "Assets/Board.jpg", title: "Board", image: true }] } as never,
      readHashes: [{ path: "Projects/Offer.md", hash: "1" }, { path: "Notes/Prices.md", hash: "2" }],
    });
    expect(sources).toEqual([
      { path: "Projects/Offer.md", title: "Offer" },
      { path: "Notes/Prices.md", title: "Prices" },
    ]);
    // A hit of a search (in `read`, with no text) is no source.
    expect(answerSources({ sent: [], manifest: undefined, readHashes: undefined, read: ["Hit.md"] } as never)).toEqual([]);
  });

  it("lie within what the source check counts as had: a chip is never 'neither sent nor read'", () => {
    const runs = [run(0, { sent: ["A.md"], read: ["B.md", "Hit.md"], readHashes: [{ path: "B.md", hash: "1" }] }), run(2, { sent: [], read: ["C.md"], readHashes: [{ path: "C.md", hash: "2" }] })];
    runs.forEach((r, i) => {
      const had = conversationGrounding(runs, i);
      const known = new Set([...(had.sent ?? []), ...(had.read ?? [])]);
      for (const source of answerSources(r)) expect(known.has(source.path)).toBe(true);
    });
    expect(answerSources(runs[0]!).map((s) => s.path)).toEqual(["A.md", "B.md"]);
  });

  it("names a note by its path where the run kept no title", () => {
    expect(answerSources({ sent: ["A/B.md"], manifest: undefined, readHashes: undefined })).toEqual([{ path: "A/B.md", title: "B" }]);
    expect(SOURCES_SHOWN).toBe(5);
  });
});

describe("a table's alignment and source", () => {
  it("reads each column's alignment from the delimiter row and keeps the table's own lines", () => {
    const [table] = parseAnswer("| a | b | c | d |\n|:---|---:|:---:|---|\n| 1 | 2 | 3 | 4 |\n\nAfter.");
    expect(table).toMatchObject({ kind: "table", align: ["left", "right", "center", null], source: "| a | b | c | d |\n|:---|---:|:---:|---|\n| 1 | 2 | 3 | 4 |" });
  });
});
