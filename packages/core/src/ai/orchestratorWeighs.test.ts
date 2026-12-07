import { describe, expect, it } from "vitest";
import { appendTurn, startConversation } from "./conversation.js";
import type { AiEgress, EgressChunk } from "./egress.js";
import { runAgent, WINDOW_FULL, type RunLimits, type ToolExecutor } from "./orchestrator.js";
import { BUILTIN_ENDPOINTS } from "./providers.js";
import { ROUTINE_RUN_LIMITS } from "./routines.js";
import { SKILL_TEST_RUN_LIMITS } from "./skills/regression.js";
import { assistantSystemPrompt } from "./chat.js";
import { READ_CALL_CHARS, toolByName } from "./tools.js";
import { estimateRequestTokens } from "./window.js";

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
