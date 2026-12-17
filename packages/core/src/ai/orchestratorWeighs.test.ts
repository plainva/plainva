import { describe, expect, it } from "vitest";
import { appendTurn, startConversation, type Conversation, type ToolResultPart } from "./conversation.js";
import type { AiEgress, EgressChunk } from "./egress.js";
import { LIMIT_REACHED_NOTE, ONE_AT_A_TIME_CHARS, oneAtATime, runAgent, WINDOW_FULL, WINDOW_LEFT_OUT, type RunLimits, type ToolExecutor } from "./orchestrator.js";
import { BUILTIN_ENDPOINTS } from "./providers.js";
import { ROUTINE_RUN_LIMITS } from "./routines.js";
import { SKILL_TEST_RUN_LIMITS } from "./skills/regression.js";
import { assistantSystemPrompt } from "./chat.js";
import { READ_CALL_CHARS, toolByName } from "./tools.js";
import { estimatePromptTokens } from "./platform.js";
import { estimateRequestTokens, fitsWindow, WINDOW_ANSWER_ROOM, WINDOW_CALL_ROOM, WINDOW_READ_RESERVE } from "./window.js";

/**
 * A tool that counts by what it returns (`ToolManifest.weighs`, plan ai-run-limit-3): read_notes reads several notes
 * in one call and counts one call per 20 000 characters it returns; what it may return is capped to the calls the run
 * has left. A run reads at most what its calls could read with read_note one by one.
 */

const at = "2026-12-06T10:00:00Z";
const anthropic = BUILTIN_ENDPOINTS.find((e) => e.id === "anthropic")!;

function turn(calls: { name: string; args: unknown }[] | null): EgressChunk[] {
  const events: Array<[string, unknown]> = [["message_start", { type: "message_start", message: { usage: { input_tokens: 10 } } }]];
  if (!calls) {
    events.push(["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index: 0 }]);
  }
  (calls ?? []).forEach((call, index) => {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: `c${index}-${Math.random()}`, name: call.name, input: {} } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
  });
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason: calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 4 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return [{ type: "open", status: 200 }, { type: "data", text: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }, { type: "done" }];
}

function scripted(steps: EgressChunk[][]): AiEgress {
  return {
    async send(_id, _spec, onChunk) {
      for (const chunk of steps.shift() ?? turn(null)) onChunk(chunk);
    },
    async cancel() {},
    async setKey() {},
    hasKey: async () => true,
    async deleteKey() {},
    addEndpoint: async () => true,
    async removeEndpoint() {},
  };
}

/** Answers read_notes with as many characters as it may return (its `maxChars`), search with a line. */
function reader(asked: number[]): ToolExecutor {
  return {
    async execute(tool, args) {
      if (tool.name !== "read_notes") return { content: "Found." };
      const max = (args as { maxChars: number }).maxChars;
      asked.push(max);
      return { content: "x".repeat(max) };
    },
  };
}

function run(steps: EgressChunk[][] | AiEgress, executor: ToolExecutor, maxToolCalls: number, more: { limits?: RunLimits; window?: number; tools?: string[] } = {}) {
  return runAgent({
    conversation: appendTurn(startConversation("c", "s", more.tools ?? ["search_vault", "read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
    egress: Array.isArray(steps) ? scripted(steps) : steps,
    endpoint: anthropic,
    model: "m",
    executor,
    context: { privateContext: true, untrustedContext: true },
    limits: more.limits ?? { maxSteps: 12, maxToolCalls, maxOutputTokens: 10_000 },
    ...(more.window ? { window: more.window } : {}),
    answerAtLimit: true,
    answerAtWindow: true,
    now: () => at,
    newRequestId: () => "r",
  });
}

/** A model that reads as much as it may at every step: one read_notes for 80 000 characters, never an answer. */
function greedy(): AiEgress {
  let n = 0;
  return {
    async send(_id, spec, onChunk) {
      const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
      const may = Boolean(body.tools) && body.tool_choice?.type !== "none";
      for (const chunk of turn(may ? [{ name: "read_notes", args: { paths: [`a${n++}.md`], maxChars: 4 * READ_CALL_CHARS } }] : null)) onChunk(chunk);
    },
    async cancel() {},
    async setKey() {},
    hasKey: async () => true,
    async deleteKey() {},
    addEndpoint: async () => true,
    async removeEndpoint() {},
  };
}

describe("read_notes counts by what it returns", () => {
  it("counts one call per 20 000 characters it returned", async () => {
    const asked: number[] = [];
    const result = await run([turn([{ name: "read_notes", args: { paths: ["a.md"], maxChars: 3 * READ_CALL_CHARS } }])], reader(asked), 24);
    expect(asked).toEqual([3 * READ_CALL_CHARS]);
    expect(result.stop).toEqual({ kind: "answered" });
    expect(result.usage.toolCalls).toBe(3);
  });

  it("returns no more than the run's calls have left, and the limit holds after it", async () => {
    const asked: number[] = [];
    // Two searches leave two of four calls: the read may return 40 000 characters, not the 80 000 asked for.
    const result = await run(
      [
        turn([
          { name: "search_vault", args: { query: "a" } },
          { name: "search_vault", args: { query: "b" } },
        ]),
        turn([{ name: "read_notes", args: { paths: ["a.md"], maxChars: 4 * READ_CALL_CHARS } }]),
        turn([{ name: "search_vault", args: { query: "c" } }]),
      ],
      reader(asked),
      4,
    );
    expect(asked).toEqual([2 * READ_CALL_CHARS]);
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(result.usage.toolCalls).toBe(4);
  });

  it("a short answer counts as one call, like read_note", async () => {
    const short: ToolExecutor = { execute: async () => ({ content: "a short note" }) };
    const result = await run([turn([{ name: "read_notes", args: { paths: ["a.md"] } }])], short, 24);
    expect(result.usage.toolCalls).toBe(1);
  });

  it("is counted by what it returned, never less — even past what the run had left (review ai-run-limit-3, F3, M14)", async () => {
    // A tool that returns more than it was given is counted for all of it; the next call meets the limit.
    const over: ToolExecutor = { execute: async (tool, args) => ({ content: tool.name === "read_notes" ? "x".repeat((args as { maxChars: number }).maxChars + 30_000) : "Found." }) };
    const result = await run(
      [turn([{ name: "search_vault", args: { query: "a" } }, { name: "search_vault", args: { query: "b" } }, { name: "search_vault", args: { query: "c" } }]), turn([{ name: "read_notes", args: { paths: ["a.md"] } }])],
      over,
      4,
    );
    // One call was left: 20 000 asked, 50 000 returned, three calls counted.
    expect(result.usage.toolCalls).toBe(6);
  });

  it("is counted and capped the same when called through call_tool (review ai-run-limit-3, M12)", async () => {
    const asked: number[] = [];
    const result = await run(
      [turn(Array.from({ length: 7 }, (_, i) => ({ name: "call_tool", args: { name: "read_notes", args: { paths: [`a${i}.md`], maxChars: 4 * READ_CALL_CHARS } } })))],
      reader(asked),
      24,
      { tools: ["find_tools", "call_tool", "search_vault", "read_notes"] },
    );
    expect(asked).toEqual(Array(6).fill(4 * READ_CALL_CHARS));
    expect(result.usage.toolCalls).toBe(24);
    expect(result.stop).toMatchObject({ kind: "limit", which: "maxToolCalls" });
    // The cap binds through call_tool as well: two searches leave two of four calls, so 40 000, not the 80 000 asked.
    const capped: number[] = [];
    await run(
      [
        turn([
          { name: "search_vault", args: { query: "a" } },
          { name: "search_vault", args: { query: "b" } },
        ]),
        turn([{ name: "call_tool", args: { name: "read_notes", args: { paths: ["a.md"], maxChars: 4 * READ_CALL_CHARS } } }]),
      ],
      reader(capped),
      4,
      { tools: ["find_tools", "call_tool", "search_vault", "read_notes"] },
    );
    expect(capped).toEqual([2 * READ_CALL_CHARS]);
  });

  for (const [name, limits] of [
    ["a routine", ROUTINE_RUN_LIMITS],
    ["a skill test run", SKILL_TEST_RUN_LIMITS],
    ["a thread reply", { maxSteps: 6, maxToolCalls: 8, maxOutputTokens: 4_000 }],
  ] as const) {
    it(`keeps the limits of ${name} with read_notes (${limits.maxSteps} steps, ${limits.maxToolCalls} calls; review ai-run-limit-3, F7)`, async () => {
      const asked: number[] = [];
      const result = await run(greedy(), reader(asked), limits.maxToolCalls, { limits });
      expect(result.usage.toolCalls).toBeLessThanOrEqual(limits.maxToolCalls);
      expect(asked.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(limits.maxToolCalls * READ_CALL_CHARS);
      // Steps: the run's own, and the requests at the limit.
      expect(result.usage.steps).toBeLessThanOrEqual(limits.maxSteps + 2);
    });
  }

  it("only read_notes counts this way", () => {
    expect(toolByName("read_notes")!.weighs).toEqual({ arg: "maxChars", unit: READ_CALL_CHARS, window: "windowTokens" });
    expect(toolByName("read_note")!.weighs).toBeUndefined();
  });
});

describe("read_notes within a stated window (review ai-run-limit-3, H1)", () => {
  /** Answers read_notes with as many characters as the window lets it, the way the vault tool does. */
  function windowed(seen: { maxChars: number; windowTokens?: number }[]): ToolExecutor {
    return {
      async execute(tool, args) {
        if (tool.name !== "read_notes") return { content: "Found." };
        const a = args as { maxChars: number; windowTokens?: number };
        seen.push(a);
        return { content: "x".repeat(Math.min(a.maxChars, a.windowTokens === undefined ? Infinity : Math.floor(a.windowTokens * 3.2))) };
      },
    };
  }
  /** Reads three times, then answers; counts what each request would take of the window. */
  function threeReads(peaks: number[]): AiEgress {
    let n = 0;
    return {
      async send(_id, spec, onChunk) {
        peaks.push(JSON.stringify(spec.body).length);
        const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
        const may = Boolean(body.tools) && body.tool_choice?.type !== "none";
        for (const chunk of turn(may && n < 3 ? [{ name: "read_notes", args: { paths: [`a${n++}.md`] } }] : null)) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
  }

  it("returns no more than the window holds, keeps the next request in it, and answers", async () => {
    const seen: { maxChars: number; windowTokens?: number }[] = [];
    const result = await run(threeReads([]), windowed(seen), 24, { window: 16_384 });
    expect(result.stop).toEqual({ kind: "answered" });
    expect(seen[0]!.windowTokens).toBeGreaterThan(10_000);
    expect(seen[0]!.windowTokens).toBeLessThan(16_384);
    // After the first read has filled it, the next ones are not run: the window holds no more.
    const results = result.conversation.turns.flatMap((t) => t.parts).filter((p) => p.type === "tool_result");
    expect(results.slice(1).map((p) => (p as { content: string }).content)).toEqual([WINDOW_FULL, WINDOW_FULL]);
    expect(results.every((p) => !(p as { isError?: boolean }).isError)).toBe(true);
    expect(estimateRequestTokens(result.conversation, [toolByName("search_vault")!, toolByName("read_notes")!])).toBeLessThanOrEqual(16_384);
  });

  it("keeps free exactly the reserve, the words to the model and room for each call still to run in the step (review round 2, X01, X02, X12)", async () => {
    // Fixed call ids: the request before the read is known to the token.
    const step = [
      { type: "tool_call" as const, id: "r1", name: "read_notes", args: { paths: ["a.md"] } },
      { type: "tool_call" as const, id: "s1", name: "search_vault", args: { query: "q" } },
    ];
    const fixed = (calls: { id: string; name: string; args: unknown }[] | null): EgressChunk[] => {
      const events: Array<[string, unknown]> = [["message_start", { type: "message_start", message: { usage: { input_tokens: 10 } } }]];
      if (!calls) {
        events.push(["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }]);
        events.push(["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } }]);
        events.push(["content_block_stop", { type: "content_block_stop", index: 0 }]);
      }
      (calls ?? []).forEach((call, index) => {
        events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } }]);
        events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } }]);
        events.push(["content_block_stop", { type: "content_block_stop", index }]);
      });
      events.push(["message_delta", { type: "message_delta", delta: { stop_reason: calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 4 } }]);
      events.push(["message_stop", { type: "message_stop" }]);
      return [{ type: "open", status: 200 }, { type: "data", text: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }, { type: "done" }];
    };
    const tools = [toolByName("search_vault")!, toolByName("read_notes")!];
    const question = appendTurn(startConversation("c", "s", ["search_vault", "read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });
    const before = appendTurn(question, { role: "assistant", parts: step, at });
    const seen: { maxChars: number; windowTokens?: number }[] = [];
    await run([fixed(step), fixed(null)], windowed(seen), 24, { window: 16_384 });
    // The read runs first of two calls in its step: one call still to run; the words at a limit are kept free too.
    const expected = 16_384 - fitsWindow(before, tools, 16_384).needed - estimatePromptTokens(LIMIT_REACHED_NOTE) - WINDOW_READ_RESERVE - WINDOW_CALL_ROOM;
    expect(seen[0]!.windowTokens).toBe(expected);
  });

  it("is told nothing of a window where none is stated", async () => {
    const seen: { maxChars: number; windowTokens?: number }[] = [];
    await run(threeReads([]), windowed(seen), 24);
    expect(seen.every((a) => a.windowTokens === undefined)).toBe(true);
  });
});

describe("the system prompt (review ai-run-limit-3, M24)", () => {
  it("tells a conversation with read_notes to prefer it to one read_note per note", () => {
    expect(assistantSystemPrompt({ language: "English", today: "2026-12-06", tools: ["read_note", "read_notes"] })).toContain("read_notes reads several whole notes in one call");
    expect(assistantSystemPrompt({ language: "English", today: "2026-12-06", tools: ["read_note"] })).not.toContain("read_notes");
  });
});

describe("a stated window, whatever tool fills it (review ai-run-limit-3, H1 as a class)", () => {
  /** Plays calls step by step, then answers; keeps every request it was sent. */
  function played(steps: { name: string; args: unknown }[][], sent: unknown[]): AiEgress {
    return {
      async send(_id, spec, onChunk) {
        sent.push(spec.body);
        const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
        const may = Boolean(body.tools) && body.tool_choice?.type !== "none";
        for (const chunk of turn(may ? (steps.shift() ?? null) : null)) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
  }
  /** search_vault answers with as many characters as its query says. */
  const sized: ToolExecutor = { execute: async (_tool, args) => ({ content: "y".repeat(Number((args as { query: string }).query)) }) };
  const results = (conversation: Conversation) => conversation.turns.flatMap((t) => t.parts).filter((p): p is ToolResultPart => p.type === "tool_result");

  it("answers from what fits where a result would carry the next request over the window, and keeps the result as it came", async () => {
    const sent: unknown[] = [];
    const result = await run(played([[{ name: "search_vault", args: { query: "2000" } }], [{ name: "search_vault", args: { query: "60000" } }]], sent), sized, 24, { window: 8_192 });
    // The window is said as the cause, with what the request would have taken.
    expect(result.stop).toEqual({ kind: "limit", which: "window", window: { needed: expect.any(Number), window: 8_192 } });
    expect((result.stop as { window: { needed: number } }).window.needed).toBeGreaterThan(8_192);
    expect(result.atLimit?.tries.map((t) => t.outcome)).toEqual(["answered"]);
    // The last request went out with the large result left out, said so to the model, and fits the window.
    const last = JSON.stringify(sent[sent.length - 1]);
    expect(last).toContain(WINDOW_LEFT_OUT.slice(1, 40));
    expect(last).not.toContain("y".repeat(60000));
    expect(last).toContain("y".repeat(2000));
    expect(last.length / 3.2).toBeLessThan(8_192);
    // Stored as it came; marked as never seen by the model.
    const stored = results(result.conversation);
    expect(stored.map((p) => p.content.length)).toEqual([2000, 60000]);
    expect(stored.map((p) => p.leftOut)).toEqual([undefined, "window"]);
    // The answer is the run's last turn.
    expect(result.conversation.turns[result.conversation.turns.length - 1]).toMatchObject({ role: "assistant", parts: [{ type: "text", text: "Done." }] });
  });

  it("leaves out first what the model never saw, before a larger result it read already", async () => {
    const sent: unknown[] = [];
    const result = await run(played([[{ name: "search_vault", args: { query: "30000" } }], [{ name: "search_vault", args: { query: "25000" } }]], sent), sized, 24, { window: 16_384 });
    expect(result.stop).toMatchObject({ kind: "limit", which: "window" });
    expect(results(result.conversation).map((p) => p.leftOut)).toEqual([undefined, "window"]);
    expect(JSON.stringify(sent[sent.length - 1])).toContain("y".repeat(30000));
  });

  it("fits the request at the call limit too, where it would not fit the window as it is", async () => {
    const sent: unknown[] = [];
    // One call allowed: the first search runs, the second is not run, and the request at the limit would not fit.
    const result = await run(played([[{ name: "search_vault", args: { query: "20000" } }, { name: "search_vault", args: { query: "20001" } }]], sent), sized, 1, { window: 6_000 });
    // A result was left out: the notice says the window, not that the answer rests on all the run read.
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls", window: { needed: expect.any(Number), window: 6_000 } });
    expect(result.atLimit?.tries.map((t) => t.outcome)).toEqual(["answered"]);
    expect(results(result.conversation).map((p) => p.leftOut)).toEqual(["window", undefined]);
    expect(JSON.stringify(sent[sent.length - 1])).not.toContain("y".repeat(20000));
  });

  it("keeps a result the model saw as a source when it has to leave it out too; only one it never saw is marked", async () => {
    // The window holds the request with the first result, and not one word more: at the window both results go.
    const tools = [toolByName("search_vault")!, toolByName("read_notes")!];
    const first = appendTurn(
      appendTurn(startConversation("c", "s", ["search_vault", "read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
      { role: "assistant", parts: [{ type: "tool_call", id: "c0-0.12345678901234567", name: "search_vault", args: { query: "20000" } }], at },
    );
    const seen = appendTurn(first, { role: "user", parts: [{ type: "tool_result", callId: "c0-0.12345678901234567", name: "search_vault", content: "y".repeat(20000) }], at });
    const window = estimateRequestTokens(seen, tools) + 256 + 30;
    const sent: unknown[] = [];
    const result = await run(played([[{ name: "search_vault", args: { query: "20000" } }], [{ name: "search_vault", args: { query: "2000" } }]], sent), sized, 24, { window });
    expect(result.stop).toMatchObject({ kind: "limit", which: "window" });
    const last = JSON.stringify(sent[sent.length - 1]);
    expect(last).not.toContain("y".repeat(2000));
    expect(last.split("Left out: this result no longer fits").length - 1).toBe(2);
    // The first result went out before: it stays a source. The second never did.
    expect(results(result.conversation).map((p) => p.leftOut)).toEqual([undefined, "window"]);
  });

  it("marks a result only where no request of the run carried it — a later, smaller form may carry what the first left out", async () => {
    // Many tools: their descriptions take more of the window than the result does. The first form (with the tools)
    // has to leave the result out; the model says nothing there; the words-only form, without the tools, carries it.
    const names = ["search_vault", "read_note", "read_notes", "get_outline", "query_base", "get_tasks", "get_backlinks", "graph_neighborhood", "get_recent", "get_calendar", "get_event"].filter((name) => toolByName(name));
    const tools = names.map((name) => toolByName(name)!);
    const empty = appendTurn(startConversation("c", "s", names), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });
    const toolTokens = estimateRequestTokens(empty, tools) - estimateRequestTokens(empty, []);
    const size = Math.floor((toolTokens / 2) * 3.2);
    const callId = "c0-0.12345678901234567";
    const stepped = appendTurn(appendTurn(empty, { role: "assistant", parts: [{ type: "tool_call", id: callId, name: "search_vault", args: { query: String(size) } }], at }), {
      role: "user",
      parts: [{ type: "tool_result", callId, name: "search_vault", content: WINDOW_LEFT_OUT }],
      at,
    });
    const window = estimateRequestTokens(appendTurn(stepped, { role: "user", parts: [{ type: "text", text: "This run has reached its limit: no more tools can run. Answer the user now from what you have read so far, and say briefly what you could not look at." }], at }), tools) + 256 + 20;
    const sent: unknown[] = [];
    let first = true;
    const quietFirst: AiEgress = {
      async send(_id, spec, onChunk) {
        sent.push(spec.body);
        const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
        const chunks = !body.tools ? turn(null) : body.tool_choice?.type === "none" ? turn([]) : first ? ((first = false), turn([{ name: "search_vault", args: { query: String(size) } }])) : turn(null);
        for (const chunk of chunks) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
    const result = await run(quietFirst, sized, 24, { window, tools: names });
    expect(result.atLimit?.which).toBe("window");
    expect(result.atLimit?.tries.map((t) => `${t.shape}:${t.outcome}`)).toEqual(["no-tool:empty", "text:answered"]);
    // The first form left it out, the words carried it: the answer rests on it, and it is no unseen result.
    expect(JSON.stringify(sent[1])).not.toContain("y".repeat(size));
    expect(JSON.stringify(sent[2])).toContain("y".repeat(size));
    expect(results(result.conversation).map((p) => p.leftOut)).toEqual([undefined]);
    // Nothing was left out of the request that answered: no window is said under it (review round 2, F2).
    expect(result.stop).toEqual({ kind: "limit", which: "window" });
  });

  it("ends at the window without an answer as main does there: the request did not fit", async () => {
    const silent: AiEgress = {
      async send(_id, spec, onChunk) {
        const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
        const may = Boolean(body.tools) && body.tool_choice?.type !== "none";
        // Calls while it may; at the window, no words at all.
        const chunks = may ? turn([{ name: "search_vault", args: { query: "60000" } }]) : turn([]);
        for (const chunk of chunks) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
    const result = await run(silent, sized, 24, { window: 8_192 });
    expect(result.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small", window: 8_192 } });
    expect(result.atLimit?.which).toBe("window");
  });

  it("meets the window as main does without answerAtWindow: no answer at the window, no request fitted at a limit", async () => {
    const result = await runAgent({
      conversation: appendTurn(startConversation("c", "s", ["search_vault"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
      egress: played([[{ name: "search_vault", args: { query: "2000" } }], [{ name: "search_vault", args: { query: "60000" } }]], []),
      endpoint: anthropic,
      model: "m",
      executor: sized,
      context: { privateContext: true, untrustedContext: true },
      limits: { maxSteps: 12, maxToolCalls: 24, maxOutputTokens: 10_000 },
      window: 8_192,
      answerAtLimit: true,
      now: () => at,
      newRequestId: () => "r",
    });
    expect(result.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small" } });
    // It never took the way of a limit: no request at the window, nothing fitted.
    expect(result.atLimit).toBeUndefined();
    expect(results(result.conversation).every((p) => p.leftOut === undefined)).toBe(true);
  });

  it("fails as before where nothing was read and the question alone does not fit", async () => {
    const result = await run(played([], []), sized, 24, { window: 200 });
    expect(result.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small" } });
    // Not by way of a limit: a run that read nothing has nothing to answer from.
    expect(result.atLimit).toBeUndefined();
  });

  it("changes nothing without a stated window, and nothing for a run that does not answer at its limit", async () => {
    const free = await run(played([[{ name: "search_vault", args: { query: "60000" } }]], []), sized, 24);
    expect(free.stop).toEqual({ kind: "answered" });
    // A routine (no answer at the limit) fails at the window as before.
    const routine = await runAgent({
      conversation: appendTurn(startConversation("c", "s", ["search_vault"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
      egress: played([[{ name: "search_vault", args: { query: "60000" } }]], []),
      endpoint: anthropic,
      model: "m",
      executor: sized,
      context: { privateContext: true, untrustedContext: true },
      limits: ROUTINE_RUN_LIMITS,
      window: 8_192,
      now: () => at,
      newRequestId: () => "r",
    });
    expect(routine.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small" } });
  });
});

describe("read_notes at a stated window in a run that does not answer there (review ai-run-limit-3 rounds 2 and 3)", () => {
  const results = (conversation: Conversation) => conversation.turns.flatMap((t) => t.parts).filter((p): p is ToolResultPart => p.type === "tool_result");
  const ran: string[] = [];
  const asked: unknown[] = [];
  const counting: ToolExecutor = {
    async execute(tool, args) {
      ran.push(tool.name);
      asked.push(args);
      return { content: "Found.", sources: ["a.md"] };
    },
  };
  function scriptedBodies(steps: { name: string; args: unknown }[][], sent: { tools?: { name: string }[] }[]): AiEgress {
    return {
      async send(_id, spec, onChunk) {
        sent.push(spec.body as { tools?: { name: string }[] });
        for (const chunk of turn(steps.shift() ?? null)) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
  }
  const reach = async (window: number | undefined, answerAtWindow: boolean, tools: string[], more: string[], calls: { name: string; args: unknown }[]) => {
    ran.length = 0;
    asked.length = 0;
    const sent: { tools?: { name: string }[] }[] = [];
    const result = await runAgent({
      conversation: appendTurn(startConversation("c", "s", tools, more), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
      egress: scriptedBodies([calls], sent),
      endpoint: anthropic,
      model: "m",
      executor: counting,
      context: { privateContext: true, untrustedContext: true },
      limits: { maxSteps: 12, maxToolCalls: 24, maxOutputTokens: 10_000 },
      ...(window ? { window } : {}),
      answerAtLimit: true,
      ...(answerAtWindow ? { answerAtWindow: true } : {}),
      now: () => at,
      newRequestId: () => "r",
    });
    return { result, sent, ran: [...ran] };
  };
  const direct = { name: "read_notes", args: { paths: ["a.md", "c.md", "d.md"] } };
  const dispatched = { name: "call_tool", args: { name: "read_notes", args: { paths: ["b.md"] } } };

  it("reads the first note only through every door: by its name or through call_tool, as one of its own tools or a further one", async () => {
    for (const [tools, more, calls] of [
      [["find_tools", "call_tool", "search_vault", "read_notes"], [], [direct, dispatched]],
      [["find_tools", "call_tool", "search_vault"], ["read_notes"], [dispatched]],
    ] as const) {
      const { result, ran } = await reach(65_536, false, [...tools], [...more], [...calls]);
      // It ran — at read_note's characters, its first path, no window of its own (round 3, F2 and F3).
      expect(ran).toEqual(calls.map(() => "read_notes"));
      const first = calls.map((c) => ("paths" in c.args ? c.args.paths : c.args.args.paths));
      expect(asked).toEqual(first.map((paths) => ({ paths: [paths[0]], maxChars: ONE_AT_A_TIME_CHARS })));
      const answers = results(result.conversation);
      // The model is told how to read the rest; a source stays a source.
      expect(answers.map((p) => p.content)).toEqual(first.map((paths) => `Found.\n\n${oneAtATime(paths.slice(1))}`));
      expect(answers.map((p) => p.sources)).toEqual(first.map(() => ["a.md"]));
      // Shown as the read of one note it was (round 3, F3).
      expect(answers.every((p) => p.firstOnly === true)).toBe(true);
      expect(answers.every((p) => !p.isError)).toBe(true);
      // One call each, as read_note would have counted, and the run answers.
      expect(result.usage.toolCalls).toBe(calls.length);
      expect(result.stop).toEqual({ kind: "answered" });
    }
  });

  it("names the paths left to read one at a time, and none where there are none", () => {
    expect(oneAtATime(["x.md", "y z.md"])).toContain('read_note: "x.md", "y z.md".');
    expect(oneAtATime([])).not.toContain("read_note:");
  });

  it("keeps a smaller character limit the model asked for", async () => {
    await reach(65_536, false, ["search_vault", "read_notes"], [], [{ name: "read_notes", args: { paths: ["a.md", "b.md"], maxChars: 3_000 } }]);
    expect(asked).toEqual([{ paths: ["a.md"], maxChars: 3_000 }]);
  });

  it("keeps the conversation's fixed tool list: the request still names it (ADR 0018)", async () => {
    const { sent } = await reach(65_536, false, ["search_vault", "read_notes"], [], [direct]);
    expect(sent[0]!.tools?.map((t) => t.name)).toEqual(["search_vault", "read_notes"]);
  });

  it("runs as before without a stated window, and where a run answers at the window", async () => {
    for (const [window, answerAtWindow] of [
      [undefined, false],
      [65_536, true],
    ] as const) {
      const { ran } = await reach(window, answerAtWindow, ["find_tools", "call_tool", "search_vault", "read_notes"], [], [direct, dispatched]);
      expect(ran).toEqual(["read_notes", "read_notes"]);
      // Every path it was asked for.
      expect(asked.map((a) => (a as { paths: string[] }).paths)).toEqual([["a.md", "c.md", "d.md"], ["b.md"]]);
    }
  });
});

describe("the next question in a conversation over its window (strand ai-window-answer)", () => {
  const results = (conversation: Conversation) => conversation.turns.flatMap((t) => t.parts).filter((p): p is ToolResultPart => p.type === "tool_result");
  /** Plays calls step by step while tools may be called, then answers; keeps every request it was sent. */
  function played(steps: { name: string; args: unknown }[][], sent: string[]): AiEgress {
    return {
      async send(_id, spec, onChunk) {
        sent.push(JSON.stringify(spec.body));
        const body = spec.body as { tool_choice?: { type?: string }; tools?: unknown[] };
        const may = Boolean(body.tools) && body.tool_choice?.type !== "none";
        for (const chunk of turn(may ? (steps.shift() ?? null) : null)) onChunk(chunk);
      },
      async cancel() {},
      async setKey() {},
      hasKey: async () => true,
      async deleteKey() {},
      addEndpoint: async () => true,
      async removeEndpoint() {},
    };
  }
  /** search_vault answers with as many characters as its query says; read_notes with what it may return. */
  const windowAsked: number[] = [];
  const sized: ToolExecutor = {
    execute: async (tool, args) => {
      if (tool.name === "read_notes") {
        windowAsked.push(Number((args as { windowTokens?: number }).windowTokens ?? 0));
        return { content: "z".repeat(2_000), sources: ["n.md"] };
      }
      return { content: "y".repeat(Number((args as { query: string }).query)) };
    },
  };
  const next = (conversation: Conversation, text = "Danke. Fass das bitte in drei Sätzen zusammen.") => appendTurn(conversation, { role: "user", parts: [{ type: "text", text }], at });
  function again(conversation: Conversation, egress: AiEgress, options: { window?: number; answerAtWindow?: boolean; maxToolCalls?: number } = {}) {
    return runAgent({
      conversation,
      egress,
      endpoint: anthropic,
      model: "m",
      executor: sized,
      context: { privateContext: true, untrustedContext: true },
      limits: { maxSteps: 12, maxToolCalls: options.maxToolCalls ?? 24, maxOutputTokens: 10_000 },
      ...(options.window ? { window: options.window } : {}),
      answerAtLimit: true,
      ...(options.answerAtWindow === false ? {} : { answerAtWindow: true }),
      now: () => at,
      newRequestId: () => "r",
    });
  }
  /** A first turn that had to leave a result out to answer at the window of 8 192 tokens. */
  async function overItsWindow(): Promise<Conversation> {
    const first = await run(played([[{ name: "search_vault", args: { query: "2000" } }], [{ name: "search_vault", args: { query: "60000" } }]], []), sized, 24, { window: 8_192 });
    expect(first.stop).toMatchObject({ kind: "limit", which: "window", window: { window: 8_192 } });
    return first.conversation;
  }

  it("answers the next question after an answer that had to leave results out, as main does (review round 2, H2-1)", async () => {
    const sent: string[] = [];
    const conversation = next(await overItsWindow());
    const result = await again(conversation, played([], sent), { window: 8_192 });
    // It answers; the notice says that the answer rests on part of what was read.
    expect(result.stop).toEqual({ kind: "answered", window: { needed: expect.any(Number), window: 8_192 } });
    expect((result.stop as { window: { needed: number } }).window.needed).toBeGreaterThan(8_192);
    expect(result.atLimit).toBeUndefined();
    // The earlier result went out left out, the newest words whole; the request fits.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(WINDOW_LEFT_OUT.slice(1, 40));
    expect(sent[0]).not.toContain("y".repeat(60000));
    expect(sent[0]).toContain("drei Sätzen");
    expect(sent[0]!.length / 3.2).toBeLessThan(8_192);
    // Stored as it came: every result whole, and no new mark — the model saw them when they came.
    expect(results(result.conversation).map((p) => [p.content.length, p.leftOut])).toEqual([
      [2000, undefined],
      [60000, "window"],
    ]);
  });

  it("sends everything again to a later turn whose window holds it, or where none is stated", async () => {
    const conversation = next(await overItsWindow());
    for (const window of [131_072, undefined]) {
      const sent: string[] = [];
      const result = await again(conversation, played([], sent), window ? { window } : {});
      expect(result.stop).toEqual({ kind: "answered" });
      expect(sent[0]).toContain("y".repeat(60000));
      expect(sent[0]).not.toContain(WINDOW_LEFT_OUT.slice(1, 40));
    }
  });

  it("leaves out the largest earlier result first, and no more than it must", async () => {
    const sent: string[] = [];
    const first = await run(played([[{ name: "search_vault", args: { query: "6000" } }], [{ name: "search_vault", args: { query: "9000" } }]], []), sized, 24);
    expect(first.stop).toEqual({ kind: "answered" });
    const result = await again(next(first.conversation), played([], sent), { window: 4_000 });
    expect(result.stop).toMatchObject({ kind: "answered", window: { window: 4_000 } });
    expect(sent[0]).toContain("y".repeat(6000));
    expect(sent[0]).not.toContain("y".repeat(9000));
  });

  /**
   * What a request sent to Anthropic takes of a window, counted from the body as it went out — not from the
   * orchestrator's own measure, so a shortcut in that measure cannot hide a request over the window (review
   * ai-window-answer round 2, N1).
   */
  function sentTokens(json: string): number {
    const body = JSON.parse(json) as { system?: unknown; messages: { content: unknown }[]; tools?: { name: string; description?: string; input_schema?: unknown }[] };
    const system = typeof body.system === "string" ? body.system : Array.isArray(body.system) ? (body.system as { text?: string }[]).map((x) => x.text ?? "").join("") : "";
    let tokens = estimatePromptTokens(system) + 4;
    for (const message of body.messages) {
      tokens += 4;
      const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content as Record<string, unknown>[]);
      for (const block of blocks) {
        if (block.type === "text") tokens += estimatePromptTokens(String(block.text));
        else if (block.type === "tool_use") tokens += estimatePromptTokens(String(block.name)) + estimatePromptTokens(JSON.stringify(block.input ?? {})) + 4;
        else if (block.type === "tool_result") tokens += estimatePromptTokens(typeof block.content === "string" ? block.content : (block.content as { text?: string }[]).map((c) => c.text ?? "").join("")) + 4;
      }
    }
    for (const tool of body.tools ?? []) tokens += estimatePromptTokens(tool.name) + estimatePromptTokens(tool.description ?? "") + estimatePromptTokens(JSON.stringify(tool.input_schema ?? {})) + 12;
    return tokens + WINDOW_ANSWER_ROOM;
  }

  it("never sends a request over the window, however many results give way (review ai-window-answer round 2, N1)", async () => {
    // Earlier turns that read results of many sizes; then the next question, alone and with a call limit, at windows
    // that make one to all of them give way.
    const first = await run(played([[{ name: "search_vault", args: { query: "3000" } }, { name: "search_vault", args: { query: "5200" } }], [{ name: "search_vault", args: { query: "7100" } }, { name: "search_vault", args: { query: "900" } }], [{ name: "search_vault", args: { query: "4400" } }]], []), sized, 24);
    expect(first.stop).toEqual({ kind: "answered" });
    const conversation = next(first.conversation);
    let fitted = 0;
    let answered = 0;
    for (let window = 2_500; window <= 9_000; window += 37) {
      for (const atLimit of [false, true]) {
        const sent: string[] = [];
        const steps = atLimit ? [[{ name: "search_vault", args: { query: "1500" } }, { name: "search_vault", args: { query: "1" } }]] : [];
        const result = await again(conversation, played(steps, sent), atLimit ? { window, maxToolCalls: 1 } : { window });
        for (const request of sent) expect(sentTokens(request), `window ${window}${atLimit ? ", at the call limit" : ""}`).toBeLessThanOrEqual(window);
        fitted += sent.filter((request) => request.includes(WINDOW_LEFT_OUT.slice(1, 40))).length;
        answered += Number(result.stop.kind === "answered" || result.stop.kind === "limit");
      }
    }
    // The lanes reach the fitting: many requests went out with results left out, and most runs answered.
    expect(fitted).toBeGreaterThan(100);
    expect(answered).toBeGreaterThan(200);
  });

  it("sends a request that takes exactly the window as it is, and fits one that takes a token more (review ai-window-answer round 2, N2)", async () => {
    const first = await run(played([[{ name: "search_vault", args: { query: "6000" } }]], []), sized, 24);
    expect(first.stop).toEqual({ kind: "answered" });
    const conversation = next(first.conversation);
    // What the next question takes, as the run itself says it where it has to leave the result out.
    const over = await again(conversation, played([], []), { window: 2_000 });
    const needed = (over.stop as { window: { needed: number } }).window.needed;
    expect(needed).toBeGreaterThan(2_000);
    const exactly: string[] = [];
    expect((await again(conversation, played([], exactly), { window: needed })).stop).toEqual({ kind: "answered" });
    expect(exactly[0]).toContain("y".repeat(6000));
    expect(sentTokens(exactly[0]!)).toBe(needed);
    const short: string[] = [];
    expect((await again(conversation, played([], short), { window: needed - 1 })).stop).toEqual({ kind: "answered", window: { needed, window: needed - 1 } });
    expect(short[0]).not.toContain("y".repeat(6000));
    // The same at a limit, where the request is fitted without asking first whether it fits as it is.
    const limited = (window: number, sent: string[]) => again(conversation, played([[{ name: "search_vault", args: { query: "1500" } }, { name: "search_vault", args: { query: "1" } }]], sent), { window, maxToolCalls: 1 });
    const atLimit = (await limited(2_000, [])).stop as { window: { needed: number } };
    expect(atLimit).toMatchObject({ kind: "limit", which: "maxToolCalls" });
    const neededAtLimit = atLimit.window.needed;
    const whole: string[] = [];
    expect((await limited(neededAtLimit, whole)).stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(whole.at(-1)).toContain("y".repeat(6000));
    // The body joins the note to the turn before it, so it counts one turn less than the run does.
    expect(sentTokens(whole.at(-1)!)).toBeLessThanOrEqual(neededAtLimit);
    const fitted: string[] = [];
    expect((await limited(neededAtLimit - 1, fitted)).stop).toEqual({ kind: "limit", which: "maxToolCalls", window: { needed: neededAtLimit, window: neededAtLimit - 1 } });
    expect(fitted.at(-1)).not.toContain("y".repeat(6000));
  });

  it("at a limit, leaves out an earlier turn's result before one the run read itself", async () => {
    // An earlier turn read 15 000 characters; this one reads 15 000 more and meets its call limit.
    const first = await run(played([[{ name: "search_vault", args: { query: "15000" } }]], []), sized, 24);
    expect(first.stop).toEqual({ kind: "answered" });
    const sent: string[] = [];
    const result = await again(next(first.conversation), played([[{ name: "search_vault", args: { query: "15001" } }, { name: "search_vault", args: { query: "1" } }]], sent), { window: 8_192, maxToolCalls: 1 });
    expect(result.stop).toMatchObject({ kind: "limit", which: "maxToolCalls", window: { window: 8_192 } });
    // The earlier result gave way; what the run read itself went out, and is no unseen result.
    expect(sent.at(-1)).toContain("y".repeat(15001));
    expect(sent.at(-1)!.split("Left out: this result no longer fits").length - 1).toBe(1);
    expect(sent.at(-1)!.length / 3.2).toBeLessThan(8_192);
    expect(results(result.conversation).map((p) => [p.content.length, p.leftOut])).toEqual([
      [15000, undefined],
      [15001, undefined],
      [expect.any(Number), undefined],
    ]);
  });

  it("says nothing where the next question fits as it is", async () => {
    const first = await run(played([[{ name: "search_vault", args: { query: "2000" } }]], []), sized, 24, { window: 8_192 });
    expect(first.stop).toEqual({ kind: "answered" });
    const sent: string[] = [];
    const result = await again(next(first.conversation), played([], sent), { window: 8_192 });
    expect(result.stop).toEqual({ kind: "answered" });
    expect(sent[0]).not.toContain(WINDOW_LEFT_OUT.slice(1, 40));
  });

  it("answers after a model with a smaller window took over the conversation (review round 3, F1)", async () => {
    // Begun without a window: it read much. Then a model with a window of 8 192 tokens answers the next question.
    const first = await run(played([[{ name: "search_vault", args: { query: "40000" } }], [{ name: "search_vault", args: { query: "30000" } }]], []), sized, 24);
    expect(first.stop).toEqual({ kind: "answered" });
    const sent: string[] = [];
    const result = await again(next(first.conversation), played([], sent), { window: 8_192 });
    expect(result.stop).toMatchObject({ kind: "answered", window: { window: 8_192 } });
    expect(sent[0]!.length / 3.2).toBeLessThan(8_192);
  });

  it("reads on in the next question: the earlier results give way to what it reads now", async () => {
    windowAsked.length = 0;
    const sent: string[] = [];
    const conversation = next(await overItsWindow(), "Und was steht in n.md?");
    const result = await again(conversation, played([[{ name: "read_notes", args: { paths: ["n.md"] } }]], sent), { window: 8_192 });
    // The read ran with room the earlier results would have taken — they give way — and the run answered.
    expect(windowAsked).toHaveLength(1);
    expect(windowAsked[0]).toBeGreaterThan(1_000);
    expect(results(result.conversation).at(-1)?.content).toBe("z".repeat(2_000));
    expect(result.stop).toMatchObject({ kind: "answered", window: { window: 8_192 } });
    expect(sent.at(-1)).toContain("z".repeat(2_000));
  });

  it("fails the next question as main does without answerAtWindow", async () => {
    const result = await again(next(await overItsWindow()), played([], []), { window: 8_192, answerAtWindow: false });
    expect(result.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small", window: 8_192 } });
  });

  it("fails as main does where the question does not fit even with every earlier result left out", async () => {
    const result = await again(next(await overItsWindow(), "w ".repeat(20_000)), played([], []), { window: 8_192 });
    expect(result.stop).toMatchObject({ kind: "failed", failure: { kind: "window_too_small", window: 8_192 } });
    expect(result.atLimit).toBeUndefined();
  });

  it("sends the run's words to the model with the request at the window (review round 2, F7)", async () => {
    const sent: string[] = [];
    // Four of five calls in one step: the budget is said; the next request does not fit, and the run answers at the window.
    const steps = [
      [
        { name: "search_vault", args: { query: "100" } },
        { name: "search_vault", args: { query: "101" } },
        { name: "search_vault", args: { query: "102" } },
        { name: "search_vault", args: { query: "60000" } },
      ],
    ];
    const result = await run(played(steps, sent), sized, 5, { window: 8_192 });
    expect(result.stop).toMatchObject({ kind: "limit", which: "window" });
    expect(sent.at(-1)).toContain("Budget of this run: 4 of 5 tool calls used.");
  });

  it("sends the run's words to the model with one request only, with a window and without (review ai-window-answer round 1, M8)", async () => {
    for (const window of [undefined, 32_768]) {
      const sent: string[] = [];
      // Four of five calls in the first step: the budget is said with the next request, and not again after it.
      const steps = [
        [
          { name: "search_vault", args: { query: "100" } },
          { name: "search_vault", args: { query: "101" } },
          { name: "search_vault", args: { query: "102" } },
          { name: "search_vault", args: { query: "103" } },
        ],
        [{ name: "search_vault", args: { query: "104" } }],
      ];
      await run(played(steps, sent), sized, 5, window ? { window } : {});
      const told = sent.filter((body) => body.includes("Budget of this run: 4 of 5 tool calls used."));
      expect(told, String(window)).toHaveLength(1);
      expect(sent.indexOf(told[0]!), String(window)).toBe(1);
    }
  });

  it("marks nothing where the run does not answer at the window (review round 3, F4)", async () => {
    // One call allowed; its result carries the request at the call limit over the window, so none goes out.
    const result = await again(
      appendTurn(startConversation("c", "s", ["search_vault"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
      played([[{ name: "search_vault", args: { query: "60000" } }, { name: "search_vault", args: { query: "1" } }]], []),
      { window: 8_192, answerAtWindow: false, maxToolCalls: 1 },
    );
    expect(result.atLimit?.which).toBe("maxToolCalls");
    expect(result.atLimit?.tries.every((t) => t.outcome === "window")).toBe(true);
    expect(results(result.conversation).every((p) => p.leftOut === undefined)).toBe(true);
  });
});

