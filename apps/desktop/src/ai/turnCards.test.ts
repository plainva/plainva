import { describe, expect, it } from "vitest";
import type { RunMeta } from "@plainva/core/ai";
import { answerSources, conversationGrounding, givenNotes, keepUnchanged, nextAnswerKey, parseAnswer, runIndexIn, SOURCES_SHOWN, stepsLineParts, stepsSummary, transcriptOf, turnCards, type TranscriptItem } from "@plainva/ui/ai";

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

  it("names each answer card after the message it answers, so a run under way has its key before it writes (B1)", () => {
    const user: TranscriptItem = { kind: "user", key: "u0", text: "Q", context: [] };
    // Before the run wrote anything: the card ahead of it is the first answer to u0.
    expect(nextAnswerKey(turnCards([user]))).toBe("cu0");
    const failed = turnCards([user, { kind: "run", key: "r0", run: run(0, { stop: "failed" }) }]);
    expect(failed.map((card) => card.key)).toEqual(["u0", "cu0"]);
    // Sent again after it failed: the second answer to u0, known before it writes, and the key its card then has.
    expect(nextAnswerKey(failed)).toBe("cu0-1");
    const again = turnCards([user, { kind: "run", key: "r0", run: run(0, { stop: "failed" }) }, { kind: "steps", key: "s1", steps: [{ id: "c1", name: "read_note", state: "open" }] }]);
    expect(again.map((card) => card.key)).toEqual(["u0", "cu0", "cu0-1"]);
    // The next message starts the count again.
    const next = turnCards([user, { kind: "run", key: "r0", run: run(0) }, { kind: "user", key: "u2", text: "And?", context: [] }]);
    expect(nextAnswerKey(next)).toBe("cu2");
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
    { id: "1", name: "read_note", state: "done" as const, gave: ["A.md"] },
    { id: "2", name: "read_note", state: "done" as const, gave: ["A.md"] },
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
    const summary = stepsSummary([{ id: "1", name: "read_notes", state: "done", gave: ["A.md", "B.md"] }], { readHashes: [{ path: "A.md", hash: "1" }, { path: "B.md", hash: "2" }] });
    expect(summary).toMatchObject({ notes: 2, more: 0 });
  });

  it("claims no number of notes it cannot know: a run under way, a record that kept none of them", () => {
    for (const run of [null, {}, { readHashes: [{ path: "Z.md", hash: "1" }] }]) {
      expect(stepsSummary(steps, run)).toEqual({ notes: 0, searches: 2, pages: 1, more: 3, failed: 2, declined: 1 });
    }
  });

  // Review ki-chat-1-turn-1, rule 7: a call counts once, and a note is "read" only where the model got its text. The
  // gate saw the note's text for every one of these tools (it is in `readHashes`); the model got only an outline, a
  // list of links, a history — or nothing at all.
  it.each(["get_outline", "open_in_app", "get_backlinks", "graph_neighborhood", "get_changes", "get_note_history", "query_base"])(
    "takes %s for one step and for no note read",
    (name) => {
      const run = { readHashes: [{ path: "Outline.md", hash: "1" }], read: ["Outline.md"] };
      const alone = [{ id: "1", name, state: "done" as const }];
      expect(stepsSummary(alone, run)).toEqual({ notes: 0, searches: 0, pages: 0, more: 1, failed: 0, declined: 0 });
      expect(stepsLineParts(stepsSummary(alone, run))).toEqual([{ key: "ai.turn.steps.only", count: 1 }]);
      expect(answerSources({ sent: [], manifest: undefined, ...run }, alone)).toEqual([]);
    },
  );

  it("takes a read_notes whose notes the window left out for a step, never for notes read", () => {
    const run = { readHashes: [{ path: "A.md", hash: "1" }, { path: "B.md", hash: "2" }], read: ["A.md", "B.md"] };
    // `gave` is what the answer carried: B was read by the gate, and cut to fit the model's window.
    const given = [{ id: "1", name: "read_notes", state: "done" as const, gave: ["A.md"] }];
    expect(stepsSummary(given, run)).toMatchObject({ notes: 1, more: 0 });
    expect(answerSources({ sent: [], manifest: undefined, ...run }, given).map((s) => s.path)).toEqual(["A.md"]);
    const none = [{ id: "1", name: "read_notes", state: "done" as const }];
    expect(stepsSummary(none, run)).toMatchObject({ notes: 0, more: 1 });
    expect(answerSources({ sent: [], manifest: undefined, ...run }, none)).toEqual([]);
  });

  it("calls other steps 'more' beside named ones, and simply steps alone", () => {
    expect(stepsLineParts({ notes: 2, searches: 0, pages: 0, more: 1, failed: 0, declined: 0 }).map((p) => p.key)).toEqual(["ai.turn.steps.notes", "ai.turn.steps.more"]);
    expect(stepsLineParts({ notes: 0, searches: 0, pages: 0, more: 3, failed: 1, declined: 0 })).toEqual([
      { key: "ai.turn.steps.only", count: 3 },
      { key: "ai.turn.steps.failed", count: 1 },
    ]);
  });
});

describe("the notes a run gave the model", () => {
  it("are what read_note read and what read_notes carried, never a failed answer, and only what the record keeps as read", () => {
    const steps = [
      { id: "1", name: "read_note", state: "done" as const, gave: ["A.md"] },
      { id: "2", name: "read_notes", state: "done" as const, gave: ["B.md", "A.md", "C.md"] },
      { id: "3", name: "read_note", state: "failed" as const, gave: ["D.md"] },
    ];
    expect(givenNotes(steps, { readHashes: [{ path: "A.md", hash: "1" }], read: ["B.md", "D.md"] })).toEqual(["A.md", "B.md"]);
    expect(givenNotes(steps, null)).toEqual([]);
  });
});

describe("the sources of an answer", () => {
  it("are the notes whose text the model got — sent, then given by a step —, each once; no picture, no mere hit", () => {
    const sources = answerSources(
      {
        sent: ["Projects/Offer.md"],
        manifest: { sources: [{ path: "Projects/Offer.md", title: "Offer" }, { path: "Assets/Board.jpg", title: "Board", image: true }] } as never,
        readHashes: [{ path: "Projects/Offer.md", hash: "1" }, { path: "Notes/Prices.md", hash: "2" }],
      },
      [{ id: "1", name: "read_note", state: "done", gave: ["Notes/Prices.md"] }],
    );
    expect(sources).toEqual([
      { path: "Projects/Offer.md", title: "Offer" },
      { path: "Notes/Prices.md", title: "Prices" },
    ]);
    // A hit of a search (in `read`, with no text) is no source.
    expect(answerSources({ sent: [], manifest: undefined, readHashes: undefined, read: ["Hit.md"] }, [{ id: "1", name: "search_vault", state: "done" }])).toEqual([]);
  });

  it("lie within what the source check counts as had: a chip is never 'neither sent nor read'", () => {
    const runs = [run(0, { sent: ["A.md"], read: ["B.md", "Hit.md"], readHashes: [{ path: "B.md", hash: "1" }] }), run(2, { sent: [], read: ["C.md"], readHashes: [{ path: "C.md", hash: "2" }] })];
    // The model named more than the record keeps (a note past its bound, a spelling of its own): no chip for it.
    const steps = [{ id: "1", name: "read_notes", state: "done" as const, gave: ["B.md", "C.md", "Hit.md", "Elsewhere.md"] }];
    runs.forEach((r, i) => {
      const had = conversationGrounding(runs, i);
      const known = new Set([...(had.sent ?? []), ...(had.read ?? [])]);
      for (const source of answerSources(r, steps)) expect(known.has(source.path)).toBe(true);
    });
    expect(answerSources(runs[0]!, steps).map((s) => s.path)).toEqual(["A.md", "B.md", "Hit.md"]);
  });

  it("names a note by its path where the run kept no title", () => {
    expect(answerSources({ sent: ["A/B.md"], manifest: undefined, readHashes: undefined }, [])).toEqual([{ path: "A/B.md", title: "B" }]);
    expect(SOURCES_SHOWN).toBe(5);
  });
});

describe("a table's alignment and source", () => {
  it("reads each column's alignment from the delimiter row and keeps the table's own lines", () => {
    const [table] = parseAnswer("| a | b | c | d |\n|:---|---:|:---:|---|\n| 1 | 2 | 3 | 4 |\n\nAfter.");
    expect(table).toMatchObject({ kind: "table", align: ["left", "right", "center", null], source: "| a | b | c | d |\n|:---|---:|:---:|---|\n| 1 | 2 | 3 | 4 |" });
  });
});

describe("a message on its way (review ki-chat-1-turn-1, H1)", () => {
  const record = (turns: { role: "user" | "assistant"; text: string }[], runs: RunMeta[]) =>
    ({ id: "c1", runs, conversation: { turns: turns.map((t) => ({ role: t.role, parts: [{ type: "text", text: t.text }] })) } }) as never;

  it("leaves the run before it above it, where it was before the message was sent", () => {
    const answered = [{ role: "user" as const, text: "One?" }, { role: "assistant" as const, text: "First." }];
    const runs = [run(0)];
    const before = transcriptOf(record(answered, runs));
    const sending = transcriptOf(record([...answered, { role: "user", text: "Two?" }], runs));
    expect(sending.map((item) => item.key)).toEqual(["u0", "a1", "r1", "u2"]);
    expect(before.map((item) => item.key)).toEqual(["u0", "a1", "r1"]);
  });

  it("keeps each card that says the same as the object drawn before", () => {
    const answered = [{ role: "user" as const, text: "One?" }, { role: "assistant" as const, text: "First." }];
    const first = turnCards(transcriptOf(record(answered, [run(0)])));
    // The record read anew: new objects that say the same.
    const again = turnCards(transcriptOf(record([...answered, { role: "user", text: "Two?" }], [run(0)])));
    const kept = keepUnchanged(again, first);
    expect(kept[0]).toBe(first[0]);
    expect(kept[1]).toBe(first[1]);
    expect(kept[2]).toBe(again[2]);
    // A card that changed is the new one.
    const changed = turnCards(transcriptOf(record([{ role: "user", text: "One?" }, { role: "assistant", text: "First, and more." }], [run(0)])));
    expect(keepUnchanged(changed, first)[1]).toBe(changed[1]);
    // Nothing changed: the list drawn before, itself.
    expect(keepUnchanged(turnCards(transcriptOf(record(answered, [run(0)]))), first)).toBe(first);
  });
});

describe("what a read_notes step gave (review ki-chat-1-turn-2, F6)", () => {
  it("is the notes its answer carried, never the ones it asked for: a note the limit left out is no source", () => {
    const record = {
      id: "c1",
      runs: [run(0, { read: ["A.md", "B.md"] })],
      conversation: {
        turns: [
          { role: "user", parts: [{ type: "text", text: "Read them." }] },
          { role: "assistant", parts: [{ type: "tool_call", id: "m1", name: "read_notes", args: { paths: ["A.md", "B.md", "C.md"] } }] },
          { role: "user", parts: [{ type: "tool_result", callId: "m1", name: "read_notes", content: "…", sources: ["A.md", "B.md"] }] },
          { role: "assistant", parts: [{ type: "text", text: "Read." }] },
        ],
      },
    } as never;
    const items = transcriptOf(record);
    const steps = items.flatMap((item) => (item.kind === "steps" ? item.steps : []));
    expect(steps.map((step) => step.gave)).toEqual([["A.md", "B.md"]]);
  });
});

describe("where a run stands in its record (review ki-chat-1-turn-2, F5)", () => {
  it("is found by the same object, and by one that says the same in a record read anew; -1 where none is", () => {
    const first = run(0);
    const second = run(2, { read: ["A.md"] });
    const record = { id: "c1", runs: [first, second], conversation: { turns: [] } } as never;
    expect(runIndexIn(record, second)).toBe(1);
    // A card kept from an earlier drawing holds the run as it was read then: another object, the same words.
    expect(runIndexIn(record, structuredClone(second))).toBe(1);
    expect(runIndexIn(record, run(4))).toBe(-1);
    expect(runIndexIn(null, second)).toBe(-1);
  });
});


describe("a turn sent again (review ki-gespraech-p1-nachzug-2, Erneut senden)", () => {
  type T = { role: "user" | "assistant"; text?: string; call?: string; result?: string };
  const record = (turns: T[], runs: RunMeta[]) =>
    ({
      id: "c1",
      runs,
      conversation: {
        turns: turns.map((t) =>
          t.call
            ? { role: t.role, parts: [{ type: "tool_call", id: t.call, name: "read_note", args: { path: "Projects/Offer.md" } }] }
            : t.result
              ? { role: t.role, parts: [{ type: "tool_result", callId: t.result, content: "text", isError: false }] }
              : { role: t.role, parts: [{ type: "text", text: t.text ?? "" }] },
        ),
      },
    }) as never;
  const view = (rec: never) =>
    turnCards(transcriptOf(rec)).map((card) =>
      card.kind === "user" ? { key: card.key, user: card.item.text } : { key: card.key, words: card.answers.map((a) => a.text), steps: card.steps.map((s) => s.id), stop: card.run?.stop ?? null },
    );
  const asked: T = { role: "user", text: "Where is the offer?" };
  const worked: T[] = [{ role: "assistant", call: "c1" }, { role: "user", result: "c1" }, { role: "assistant", text: "In the folder." }];

  it("puts the work of the run that went again under its own card, never under the one that failed", () => {
    expect(view(record([asked, ...worked], [run(0, { stop: "failed" }), run(0)]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: [], steps: [], stop: "failed" },
      { key: "cu0-1", words: ["In the folder."], steps: ["c1"], stop: "answered" },
    ]);
  });

  it("does so after it went again more than once: each failure its own empty card, the answer under the run that gave it", () => {
    expect(view(record([asked, ...worked], [run(0, { stop: "failed" }), run(0, { stop: "failed" }), run(0)]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: [], steps: [], stop: "failed" },
      { key: "cu0-1", words: [], steps: [], stop: "failed" },
      { key: "cu0-2", words: ["In the folder."], steps: ["c1"], stop: "answered" },
    ]);
  });

  it("keeps the last run that went again at its place before the next message, and the next answer under its own card", () => {
    const later: T[] = [{ role: "user", text: "And the rate?" }, { role: "assistant", text: "1,800." }];
    expect(view(record([asked, ...worked, ...later], [run(0, { stop: "failed" }), run(0), run(4)]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: [], steps: [], stop: "failed" },
      { key: "cu0-1", words: ["In the folder."], steps: ["c1"], stop: "answered" },
      { key: "u4", user: "And the rate?" },
      { key: "cu4", words: ["1,800."], steps: [], stop: "answered" },
    ]);
  });

  it("changes nothing for a turn that ran once: an answer at the limit, a run stopped, conversations from before B7", () => {
    // At the limit with a part of an answer.
    expect(view(record([asked, ...worked], [run(0, { stop: "limit" })]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: ["In the folder."], steps: ["c1"], stop: "limit" },
    ]);
    // Stopped after a step.
    expect(view(record([asked, worked[0]!, worked[1]!], [run(0, { stop: "cancelled" })]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: [], steps: ["c1"], stop: "cancelled" },
    ]);
    // Before B7 every run had a turn of its own, also a failed one after which the user asked anew.
    expect(view(record([asked, { role: "assistant", text: "Let me" }, { role: "user", text: "Again?" }, { role: "assistant", text: "Here." }], [run(0, { stop: "failed" }), run(2)]))).toEqual([
      { key: "u0", user: "Where is the offer?" },
      { key: "cu0", words: ["Let me"], steps: [], stop: "failed" },
      { key: "u2", user: "Again?" },
      { key: "cu2", words: ["Here."], steps: [], stop: "answered" },
    ]);
  });

  it("loses nothing: every word and every step stands in exactly one card", () => {
    const cards = view(record([asked, ...worked], [run(0, { stop: "failed" }), run(0, { stop: "failed" }), run(0)]));
    const answers = cards.flatMap((card) => ("words" in card ? card.words : []));
    const steps = cards.flatMap((card) => ("steps" in card ? card.steps : []));
    expect(answers).toEqual(["In the folder."]);
    expect(steps).toEqual(["c1"]);
    // Each run keeps a card of its own.
    expect(cards.filter((card) => "stop" in card).map((card) => ("stop" in card ? card.stop : null))).toEqual(["failed", "failed", "answered"]);
  });

  it("is a reading of the record only: its turns and runs are as they were", () => {
    const rec = record([asked, ...worked], [run(0, { stop: "failed" }), run(0)]) as unknown as { runs: RunMeta[]; conversation: unknown };
    const before = structuredClone(rec);
    transcriptOf(rec as never);
    turnCards(transcriptOf(rec as never));
    expect(rec).toEqual(before);
  });
});

describe("answers before any message of the user's (review ki-gespraech-p1-nachzug-2, N2)", () => {
  it("are named from the start, so the card ahead of the run has the key its card then has", () => {
    expect(nextAnswerKey([])).toBe("c");
    const first = turnCards([{ kind: "answer", key: "a0", text: "Hello." }, { kind: "run", key: "r0", run: run(0) }]);
    expect(first.map((card) => card.key)).toEqual(["c"]);
    expect(nextAnswerKey(first)).toBe("c-1");
    const second = turnCards([{ kind: "answer", key: "a0", text: "Hello." }, { kind: "run", key: "r0", run: run(0) }, { kind: "steps", key: "s1", steps: [{ id: "x", name: "read_note", state: "open" }] }]);
    expect(second.map((card) => card.key)).toEqual(["c", "c-1"]);
  });
});

describe("a turn sent again while its run is under way (review ki-gespraech-p1-nachzug-3, F1)", () => {
  type T = { role: "user" | "assistant"; text?: string; call?: string };
  const record = (turns: T[], runs: RunMeta[]) =>
    ({
      id: "c1",
      runs,
      conversation: {
        turns: turns.map((t) => (t.call ? { role: t.role, parts: [{ type: "tool_call", id: t.call, name: "read_note", args: { path: "A.md" } }] } : { role: t.role, parts: [{ type: "text", text: t.text ?? "" }] })),
      },
    }) as never;
  const view = (rec: never, underWay?: number) =>
    turnCards(transcriptOf(rec, underWay === undefined ? {} : { underWay })).map((card) =>
      card.kind === "user" ? card.key : `${card.key}:${card.steps.map((s) => s.id).join(",")}:${card.answers.map((a) => a.text).join("")}:${card.run?.stop ?? "-"}`,
    );
  const asked: T = { role: "user", text: "Where?" };

  it("puts what the run under way wrote under its own card, never under the failed run's", () => {
    const writing = record([asked, { role: "assistant", call: "c1" }], [run(0, { stop: "failed" })]);
    expect(view(writing, 0)).toEqual(["u0", "cu0:::failed", "cu0-1:c1::-"]);
    // Without the run under way it reads as before: a record never stored this way.
    expect(view(writing)).toEqual(["u0", "cu0:c1::failed"]);
  });

  it("changes nothing for a run under way that answers a new message, or a turn of another", () => {
    const answered = [asked, { role: "assistant" as const, text: "Here." }];
    const next = record([...answered, { role: "user", text: "And?" }, { role: "assistant", text: "So." }], [run(0)]);
    expect(view(next, 2)).toEqual(view(next));
    expect(view(next, 2)).toEqual(["u0", "cu0::Here.:answered", "u2", "cu2::So.:-"]);
  });
});

describe("a read of several notes in a run that reads one note at a time (review ki-gespraech-p1-nachzug-3, F5)", () => {
  const conversation = (results: unknown[]) =>
    ({
      id: "c1",
      runs: [],
      conversation: {
        turns: [
          { role: "user", parts: [{ type: "text", text: "Q" }] },
          { role: "assistant", parts: [{ type: "tool_call", id: "a", name: "read_notes", args: { paths: ["A.md", "B.md"] } }, { type: "tool_call", id: "b", name: "read_notes", args: { paths: ["C.md"] } }] },
          ...(results.length ? [{ role: "user", parts: results }] : []),
        ],
      },
    }) as never;
  /** As the view names the steps: with the calls of the run under way as it started them (`LiveRun.tools`). */
  const as = (...calls: [string, string][]) => calls.map(([id, name]) => ({ id, name }));
  const names = (rec: never, started?: { id: string; name: string }[]) => transcriptOf(rec, started === undefined ? {} : { started }).flatMap((item) => (item.kind === "steps" ? item.steps.map((step) => `${step.id}:${step.name}:${step.state}`) : []));

  it("is named the read of one note while it has not answered", () => {
    expect(names(conversation([]), as(["a", "read_note"], ["b", "read_note"]))).toEqual(["a:read_note:open", "b:read_note:open"]);
    expect(names(conversation([]))).toEqual(["a:read_notes:open", "b:read_notes:open"]);
    // A call the run has not started yet is named as the model called it until the run starts it.
    expect(names(conversation([]), as(["a", "read_note"]))).toEqual(["a:read_note:open", "b:read_notes:open"]);
  });

  it("keeps the name its answer gives it, and a call the run never let run keeps the name it was called by", () => {
    const results = [
      { type: "tool_result", callId: "a", name: "read_notes", content: "A", sources: ["A.md"], firstOnly: true },
      { type: "tool_result", callId: "b", name: "read_notes", content: "Not run: the user stopped the run.", isError: true },
    ];
    expect(names(conversation(results), as(["a", "read_note"], ["b", "read_note"]))).toEqual(["a:read_note:done", "b:read_notes:failed"]);
  });

  it("goes back to the name it was called by when it answers without reading: as the stored conversation names it (P2)", () => {
    // Arguments that do not hold: the call fails before it reads a note, and its answer carries no `firstOnly`.
    const failed = [{ type: "tool_result", callId: "a", name: "read_notes", content: "Invalid arguments: paths", isError: true }];
    expect(names(conversation([]), as(["a", "read_note"]))[0]).toBe("a:read_note:open");
    expect(names(conversation(failed), as(["a", "read_note"]))[0]).toBe("a:read_notes:failed");
    expect(names(conversation(failed))[0]).toBe("a:read_notes:failed");
  });

  it("is only a step of the run under way: an open read of an earlier run keeps its name (P3)", () => {
    const earlier = {
      id: "c1",
      runs: [],
      conversation: {
        turns: [
          { role: "user", parts: [{ type: "text", text: "Q" }] },
          { role: "assistant", parts: [{ type: "tool_call", id: "old", name: "read_notes", args: { paths: ["A.md"] } }] },
          { role: "user", parts: [{ type: "text", text: "Q2" }] },
          { role: "assistant", parts: [{ type: "tool_call", id: "new", name: "read_notes", args: { paths: ["B.md"] } }] },
        ],
      },
    } as never;
    // Only the run under way's own calls are named by it: a step of an earlier run is none of them.
    expect(names(earlier, as(["new", "read_note"]))).toEqual(["old:read_notes:open", "new:read_note:open"]);
  });

  it("keeps the name the model called it by where the run started it so: a call the run does not offer (nachzug-4, b)", () => {
    const refused = [{ type: "tool_result", callId: "a", name: "read_notes", content: "No such tool here.", isError: true }];
    expect(names(conversation([]), as(["a", "read_notes"]))[0]).toBe("a:read_notes:open");
    expect(names(conversation(refused), as(["a", "read_notes"]))[0]).toBe("a:read_notes:failed");
  });
});
