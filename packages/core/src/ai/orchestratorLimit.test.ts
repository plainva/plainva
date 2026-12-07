import { describe, expect, it } from "vitest";
import { appendTurn, openToolCalls, startConversation, type Conversation, type ToolCallPart, type ToolResultPart } from "./conversation.js";
import type { AiEgress, EgressChunk } from "./egress.js";
import { budgetNote, LIMIT_REACHED_NOTE, runAgent, type RunEvent, type RunInput, type ToolExecutor } from "./orchestrator.js";
import { BUILTIN_ENDPOINTS, buildRequest, type HttpRequestSpec } from "./providers.js";
import { fitsWindow } from "./window.js";
import { toolByName } from "./tools.js";

/**
 * A run at its limit (`answerAtLimit`): one more request, whose calls never run, to answer from what was read; the
 * model told of its budget at 80 %; the calls the limit kept from running marked as such. Without the switch, a run
 * ends at its limit exactly as it always did.
 */

const anthropic = BUILTIN_ENDPOINTS.find((e) => e.id === "anthropic")!;
const at = "2026-12-03T10:00:00Z";

type Call = { id: string; name: string; args: unknown };

/** One Anthropic answer as an SSE transcript: optional text, optional tool calls. */
function answer(opts: { text?: string; calls?: Call[]; thinking?: string; refusal?: boolean }): EgressChunk[] {
  const events: Array<[string, unknown]> = [["message_start", { type: "message_start", message: { usage: { input_tokens: 10 } } }]];
  let index = 0;
  if (opts.thinking) {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "thinking", thinking: "" } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: opts.thinking } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "signature_delta", signature: "sig" } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    index++;
  }
  if (opts.text) {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: opts.text } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    index++;
  }
  for (const call of opts.calls ?? []) {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    index++;
  }
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason: opts.refusal ? "refusal" : opts.calls?.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 4 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return [{ type: "open", status: 200 }, { type: "data", text: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }, { type: "done" }];
}

const failure: EgressChunk[] = [{ type: "httpError", status: 500, body: "{}" } as EgressChunk];

/** An egress that answers from a script and keeps every request it was given. */
function recording(answers: EgressChunk[][], onSend?: (n: number) => void): AiEgress & { specs: HttpRequestSpec[] } {
  const specs: HttpRequestSpec[] = [];
  return {
    specs,
    async send(_id: string, spec: HttpRequestSpec, onChunk: (c: EgressChunk) => void) {
      const next = answers[specs.length] ?? [{ type: "failed", code: "network", message: "script ended" } as EgressChunk];
      specs.push(spec);
      onSend?.(specs.length);
      for (const chunk of next) onChunk(chunk);
    },
    async cancel() {},
    async setKey() {},
    async hasKey() {
      return true;
    },
    async deleteKey() {},
    async addEndpoint() {
      return true;
    },
    async removeEndpoint() {},
  };
}

const base = (): Conversation =>
  appendTurn(startConversation("c", "system", ["search_vault", "read_note"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });

const ran: string[] = [];
const executor: ToolExecutor = {
  async execute(tool, args) {
    ran.push(`${tool.name} ${JSON.stringify(args)}`);
    return { content: `${tool.name} done` };
  },
};

const search = (i: number): Call => ({ id: `c${i}`, name: "search_vault", args: { query: `q${i}` } });

async function run(egress: AiEgress, more: Partial<RunInput> = {}) {
  ran.length = 0;
  const events: RunEvent[] = [];
  const result = await runAgent({
    conversation: base(),
    egress,
    endpoint: anthropic,
    model: "m",
    executor,
    context: { privateContext: true, untrustedContext: true },
    now: () => at,
    newRequestId: () => "r",
    onEvent: (event) => events.push(event),
    ...more,
  });
  return { result, events };
}

/** The words of the last message a request sends, as the Anthropic codec writes them. */
function lastWords(spec: HttpRequestSpec): string {
  const messages = (spec.body as { messages: { role: string; content: { type: string; text?: string; content?: string }[] }[] }).messages;
  return messages.at(-1)!.content.map((c) => c.text ?? c.content ?? "").join("\n");
}

const allWords = (spec: HttpRequestSpec) => JSON.stringify((spec.body as { messages: unknown }).messages);

describe("a run at its tool-call limit (answerAtLimit)", () => {
  const limits = { maxSteps: 8, maxToolCalls: 2, maxOutputTokens: 1000 };

  it("asks once more, runs nothing of it, keeps its answer and still ends at the limit", async () => {
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "Two things are open; I could not look at q3." })]);
    const { result } = await run(egress, { limits, answerAtLimit: true });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(egress.specs).toHaveLength(2);
    expect(ran.map((line) => JSON.parse(line.slice("search_vault ".length)).query)).toEqual(["q1", "q2"]);
    const turns = result.conversation.turns;
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(turns.at(-1)!.parts).toEqual([{ type: "text", text: "Two things are open; I could not look at q3." }]);
    // The call the limit kept back: marked, and it tells the model what to do now.
    const results = turns[2]!.parts as ToolResultPart[];
    expect(results.map((r) => r.notRun)).toEqual([undefined, undefined, "limit"]);
    // What is stored is what it always said; the note to the model goes with the last request only.
    expect(results[2]!.content).toBe("Not run: the tool-call limit of this run is reached.");
    expect(lastWords(egress.specs[1]!)).toContain(LIMIT_REACHED_NOTE);
    expect(JSON.stringify(result.conversation)).not.toContain("no more tools can run");
    // The next request of the same conversation does not hear it again.
    const next = appendTurn(result.conversation, { role: "user", parts: [{ type: "text", text: "And then?" }], at });
    expect(JSON.stringify(buildRequest(anthropic, { model: "m", conversation: next, tools: next.tools.map((name) => toolByName(name)!), maxOutputTokens: 1000 }).body)).not.toContain("no more tools can run");
    // The last request goes the same way as every other: same endpoint, same model, the same tools listed.
    expect(egress.specs[1]!.url).toBe(egress.specs[0]!.url);
    expect((egress.specs[1]!.body as { model: string }).model).toBe("m");
    expect(JSON.stringify((egress.specs[1]!.body as { tools: unknown }).tools)).toBe(JSON.stringify((egress.specs[0]!.body as { tools: unknown }).tools));
    expect(result.usage.steps).toBe(2);
  });

  it("runs no call the model writes in the last request, and keeps only its words", async () => {
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "What I found.", calls: [search(9)] })]);
    const { result, events } = await run(egress, { limits, answerAtLimit: true });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(egress.specs).toHaveLength(2);
    expect(ran).toHaveLength(2);
    expect(result.conversation.turns.at(-1)!.parts).toEqual([{ type: "text", text: "What I found." }]);
    expect(events.some((e) => e.type === "tool_start" && e.call.id === "c9")).toBe(false);
    expect(events.some((e) => e.type === "model" && e.event.type === "tool_call" && e.event.call.id === "c9")).toBe(false);
    // No call stays open in what is stored: the user's next message goes out valid in every codec.
    const next = appendTurn(result.conversation, { role: "user", parts: [{ type: "text", text: "And then?" }], at });
    expect(openToolCalls(result.conversation)).toEqual([]);
    const calls = next.turns.flatMap((t) => t.parts.filter((p): p is ToolCallPart => p.type === "tool_call").map((p) => p.id));
    const answered = next.turns.flatMap((t) => t.parts.filter((p): p is ToolResultPart => p.type === "tool_result").map((p) => p.callId));
    expect([...answered].sort()).toEqual([...calls].sort());
    const tools = next.tools.map((name) => toolByName(name)!);
    for (const endpoint of BUILTIN_ENDPOINTS.filter((e) => ["anthropic", "openai", "gemini", "openrouter"].includes(e.id))) {
      const spec = buildRequest(endpoint, { model: "m", conversation: next, tools, maxOutputTokens: 1000 });
      expect(JSON.stringify(spec.body)).not.toContain('"c9"');
      expect(JSON.stringify(spec.body)).toContain("And then?");
    }
  });

  it("asks once more as words where the request at the limit brings none — and never a fourth time", async () => {
    for (const first of [answer({ calls: [search(9)] }), failure, answer({ thinking: "Let me think." })]) {
      const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), first, answer({ calls: [search(8)] }), answer({ text: "never asked" })]);
      const { result } = await run(egress, { limits, answerAtLimit: true });
      expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
      expect(egress.specs).toHaveLength(3);
      // The second request offers no tool at all and carries what was read as words.
      const body = egress.specs[2]!.body as { tools?: unknown; messages: unknown };
      expect(body.tools).toBeUndefined();
      expect(JSON.stringify(body.messages)).toContain("[Result of search_vault]");
      expect(JSON.stringify(body.messages)).not.toContain("tool_use");
      expect(result.conversation.turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
      expect(openToolCalls(result.conversation)).toEqual([]);
      expect(ran).toHaveLength(2);
      expect(result.atLimit!.tries.map((t) => t.shape)).toEqual(["no-tool", "text"]);
    }
  });

  it("says, without any of its content, how each request at the limit ended", async () => {
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), failure, answer({ thinking: "Hmm." })]);
    const { result } = await run(egress, { limits, answerAtLimit: true });
    expect(result.atLimit).toEqual({
      which: "maxToolCalls",
      tries: [
        { shape: "no-tool", outcome: "failed", failure: expect.any(String), status: 500 },
        { shape: "text", outcome: "empty" },
      ],
    });
  });

  it("ends as STOP where the user stops during the last request, and keeps nothing of it", async () => {
    const controller = new AbortController();
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "Half an answer" })], (n) => {
      if (n === 2) controller.abort();
    });
    const { result } = await run(egress, { limits, answerAtLimit: true, signal: controller.signal });
    expect(result.stop).toEqual({ kind: "cancelled" });
    expect(egress.specs).toHaveLength(2);
    expect(result.conversation.turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
  });

  it("keeps nothing of requests at the limit that refuse, fail or only think — and asks no more after a refusal", async () => {
    const refusal = answer({ text: "I will not.", refusal: true });
    const cases: [EgressChunk[][], number][] = [
      [[refusal, answer({ text: "never asked" })], 2],
      [[failure, failure, answer({ text: "never asked" })], 3],
      [[answer({ thinking: "Let me think." }), answer({ thinking: "Still thinking." }), answer({ text: "never asked" })], 3],
    ];
    for (const [tail, requests] of cases) {
      const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), ...tail]);
      const { result } = await run(egress, { limits, answerAtLimit: true });
      expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
      expect(egress.specs).toHaveLength(requests);
      expect(result.conversation.turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
    }
  });

  it("ends as STOP where the user stops during the second request at the limit", async () => {
    const controller = new AbortController();
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), failure, answer({ text: "Half" })], (n) => {
      if (n === 3) controller.abort();
    });
    const { result } = await run(egress, { limits, answerAtLimit: true, signal: controller.signal });
    expect(result.stop).toEqual({ kind: "cancelled" });
    expect(egress.specs).toHaveLength(3);
    expect(result.conversation.turns.map((t) => t.role)).toEqual(["user", "assistant", "user"]);
  });

  it("fits the last request to the stated window: results it would not hold are left out for the model, kept as stored (review ai-run-limit-3)", async () => {
    // Long results: the first request fits the window, the last one with them would not.
    const big: ToolExecutor = { execute: async () => ({ content: "x".repeat(40_000) }) };
    const tools = ["search_vault", "read_note"].map((name) => toolByName(name)!);
    const window = fitsWindow(base(), tools, 1_000_000).needed + 2_000;
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "From what fits." })]);
    const { result } = await run(egress, { limits, answerAtLimit: true, answerAtWindow: true, window, executor: big });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls", window: { needed: expect.any(Number), window } });
    expect(egress.specs).toHaveLength(2);
    expect(JSON.stringify(egress.specs[1]!.body)).not.toContain("x".repeat(40_000));
    expect(result.atLimit!.tries).toEqual([{ shape: "no-tool", outcome: "answered" }]);
    // Stored as they came; the two the model never saw are marked so.
    const results = result.conversation.turns[2]!.parts as ToolResultPart[];
    expect(results.map((r) => r.content.length)).toEqual([40_000, 40_000, "Not run: the tool-call limit of this run is reached.".length]);
    expect(results.map((r) => r.leftOut)).toEqual(["window", "window", undefined]);
  });

  it("where the conversation with its tools does not fit even with every result left out, asks once as words, which carry no tools", async () => {
    const big: ToolExecutor = { execute: async () => ({ content: "x".repeat(40_000) }) };
    const window = fitsWindow(base(), ["search_vault", "read_note"].map((name) => toolByName(name)!), 1_000_000).needed + 10;
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "As words." })]);
    const { result } = await run(egress, { limits, answerAtLimit: true, answerAtWindow: true, window, executor: big });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls", window: { needed: expect.any(Number), window } });
    expect(egress.specs).toHaveLength(2);
    expect(egress.specs[1]!.body).not.toHaveProperty("tools");
    expect(JSON.stringify(egress.specs[1]!.body)).not.toContain("x".repeat(40_000));
    expect(result.atLimit!.tries).toEqual([
      { shape: "no-tool", outcome: "window" },
      { shape: "text", outcome: "answered" },
    ]);
  });

  it("without answerAtWindow sends no last request that does not fit the stated window, as before", async () => {
    const big: ToolExecutor = { execute: async () => ({ content: "x".repeat(40_000) }) };
    const window = fitsWindow(base(), ["search_vault", "read_note"].map((name) => toolByName(name)!), 1_000_000).needed + 2_000;
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "never asked" })]);
    const { result } = await run(egress, { limits, answerAtLimit: true, window, executor: big });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(egress.specs).toHaveLength(1);
    expect(result.atLimit!.tries).toEqual([
      { shape: "no-tool", outcome: "window" },
      { shape: "text", outcome: "window" },
    ]);
  });

  it("without the switch ends at the limit exactly as it always did: one request, no mark, no note", async () => {
    const egress = recording([answer({ calls: [search(1), search(2), search(3)] }), answer({ text: "never asked" })]);
    const { result, events } = await run(egress, { limits });
    expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(egress.specs).toHaveLength(1);
    const results = result.conversation.turns.at(-1)!.parts as ToolResultPart[];
    expect(results[2]).toEqual({ type: "tool_result", callId: "c3", name: "search_vault", content: "Not run: the tool-call limit of this run is reached.", isError: true });
    expect(result.usage).toMatchObject({ steps: 1, toolCalls: 2 });
    expect(events.filter((e) => e.type === "budget_warning").map((e) => e.type === "budget_warning" && e.which)).toEqual(["maxToolCalls"]);
  });
});

describe("a run at its step limit (answerAtLimit)", () => {
  const limits = { maxSteps: 2, maxToolCalls: 20, maxOutputTokens: 1000 };

  it("asks once more with the note in the request, keeps the answer and ends at the limit", async () => {
    const egress = recording([answer({ calls: [search(1)] }), answer({ calls: [search(2)] }), answer({ text: "From what I read: …" })]);
    const { result, events } = await run(egress, { limits, answerAtLimit: true });
    expect(result.stop).toEqual({ kind: "limit", which: "maxSteps" });
    expect(egress.specs).toHaveLength(3);
    expect(lastWords(egress.specs[2]!)).toContain(LIMIT_REACHED_NOTE);
    // Nor does any conversation the run hands out while it runs carry it.
    expect(events.some((e) => e.type === "turn" && JSON.stringify(e.conversation).includes(LIMIT_REACHED_NOTE))).toBe(false);
    expect(result.conversation.turns.at(-1)!.parts).toEqual([{ type: "text", text: "From what I read: …" }]);
    // The note is the run's word to the model, sent and not stored: the user never wrote it.
    expect(JSON.stringify(result.conversation)).not.toContain(LIMIT_REACHED_NOTE);
    expect(result.usage.steps).toBe(3);
  });

  it("ends without an answer where both requests at the limit fail, with nothing asked a third time", async () => {
    const egress = recording([answer({ calls: [search(1)] }), answer({ calls: [search(2)] }), failure, failure, answer({ text: "never asked" })]);
    const { result } = await run(egress, { limits, answerAtLimit: true });
    expect(result.stop).toEqual({ kind: "limit", which: "maxSteps" });
    expect(egress.specs).toHaveLength(4);
    expect(result.conversation.turns.at(-1)!.role).toBe("user");
  });

  it("without the switch ends before a third request, as it always did", async () => {
    const egress = recording([answer({ calls: [search(1)] }), answer({ calls: [search(2)] }), answer({ text: "never asked" })]);
    const { result } = await run(egress, { limits });
    expect(result.stop).toEqual({ kind: "limit", which: "maxSteps" });
    expect(egress.specs).toHaveLength(2);
    expect(result.usage.steps).toBe(2);
  });
});

describe("the budget of a run, told to the model", () => {
  it("is said once per limit at 80 %, in the next request, and only with the switch", async () => {
    const limits = { maxSteps: 5, maxToolCalls: 5, maxOutputTokens: 100_000 };
    const script = () => recording([1, 2, 3, 4].map((i) => answer({ calls: [search(i)] })).concat([answer({ text: "Done." })]));
    const on = script();
    const { result } = await run(on, { limits, answerAtLimit: true });
    expect(result.stop).toEqual({ kind: "answered" });
    const said = on.specs.map((spec) => allWords(spec));
    const toolNote = budgetNote("maxToolCalls", 4, 5);
    const stepNote = budgetNote("maxSteps", 4, 5);
    // Four tool calls of five reach 80 % after the fourth request; four steps of five as the fourth goes out.
    expect(said.map((words) => words.includes(toolNote))).toEqual([false, false, false, false, true]);
    expect(said.map((words) => words.includes(stepNote))).toEqual([false, false, false, false, true]);
    expect(said.every((words) => words.split(toolNote).length <= 2 && words.split(stepNote).length <= 2)).toBe(true);
    expect(JSON.stringify(result.conversation)).not.toContain("Budget of this run");

    const off = script();
    await run(off, { limits });
    expect(off.specs.some((spec) => allWords(spec).includes("Budget of this run"))).toBe(false);
  });
});
