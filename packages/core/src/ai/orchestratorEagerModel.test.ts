import { describe, expect, it } from "vitest";
import { appendTurn, startConversation, type Conversation } from "./conversation.js";
import type { AiEgress, EgressChunk } from "./egress.js";
import { conversationAsWords, LIMIT_REACHED_NOTE, runAgent, type RunInput, type ToolExecutor } from "./orchestrator.js";
import { BUILTIN_ENDPOINTS, buildRequest, type HttpRequestSpec, type ProviderEndpoint } from "./providers.js";
import { toolByName } from "./tools.js";

/**
 * A run at its limit against a model that calls a tool whenever one can be called (finding 2026-12-04: a run
 * against Gemini ended at its limit with 24 calls and no answer). Such a model writes words only where the request
 * forbids every tool or offers none — so the request at the limit has to forbid them, in each protocol's own way.
 */

const endpoint = (id: string) => BUILTIN_ENDPOINTS.find((e) => e.id === id)!;
const at = "2026-12-06T10:00:00Z";

const sse = (events: unknown[], named?: (e: unknown) => string): EgressChunk[] => [
  { type: "open", status: 200 },
  { type: "data", text: events.map((d) => `${named ? `event: ${named(d)}\n` : ""}data: ${JSON.stringify(d)}\n\n`).join("") },
  { type: "done" },
];

let counter = 0;

/** An Anthropic answer: a call when `call`, else words. */
function anthropicAnswer(call: boolean): EgressChunk[] {
  counter++;
  const block = call
    ? [
        { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `t${counter}`, name: "search_vault", input: {} } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify({ query: `q${counter}` }) } },
      ]
    : [
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "From what I read: two things are open." } },
      ];
  return sse(
    [
      { type: "message_start", message: { usage: { input_tokens: 10 } } },
      ...block,
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage: { output_tokens: 4 } },
      { type: "message_stop" },
    ],
    (e) => (e as { type: string }).type,
  );
}

/** A Gemini answer: a call when `call`, else words. */
function geminiAnswer(call: boolean): EgressChunk[] {
  counter++;
  const part = call ? { functionCall: { name: "search_vault", args: { query: `q${counter}` } } } : { text: "From what I read: two things are open." };
  return sse([{ candidates: [{ content: { role: "model", parts: [part] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 } }]);
}

/** Whether a request lets the model call a tool: tools declared, and no switch that forbids them. */
function callable(spec: HttpRequestSpec): boolean {
  const body = spec.body as Record<string, unknown>;
  if (!body.tools) return false;
  const choice = body.tool_choice as { type?: string } | string | undefined;
  if (choice === "none" || (typeof choice === "object" && choice?.type === "none")) return false;
  const config = body.toolConfig as { functionCallingConfig?: { mode?: string } } | undefined;
  return config?.functionCallingConfig?.mode !== "NONE";
}

/**
 * A model that calls a tool whenever one is callable, and writes words only where none is. `refuseSwitch`: a server
 * that answers a request carrying the switch with HTTP 400.
 */
function eager(api: "anthropic" | "gemini", options: { refuseSwitch?: boolean; stubborn?: boolean } = {}): AiEgress & { specs: HttpRequestSpec[] } {
  const specs: HttpRequestSpec[] = [];
  return {
    specs,
    async send(_id: string, spec: HttpRequestSpec, onChunk: (c: EgressChunk) => void) {
      specs.push(spec);
      const body = spec.body as Record<string, unknown>;
      if (options.refuseSwitch && (body.tool_choice || body.toolConfig)) {
        onChunk({ type: "httpError", status: 400, body: '{"error":{"message":"tool_choice is not supported"}}' } as EgressChunk);
        return;
      }
      // `stubborn`: ignores the switch and calls whenever a tool is declared at all.
      const call = options.stubborn ? Boolean(body.tools) : callable(spec);
      for (const chunk of api === "anthropic" ? anthropicAnswer(call) : geminiAnswer(call)) onChunk(chunk);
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
  appendTurn(startConversation("c", "system", ["search_vault", "read_note"]), { role: "user", parts: [{ type: "text", text: "What is open for me?" }], at });

const executor: ToolExecutor = { execute: async (_tool, args) => ({ content: `Found: ${JSON.stringify(args)}` }) };

function run(egress: AiEgress, provider: ProviderEndpoint, more: Partial<RunInput> = {}) {
  return runAgent({
    conversation: base(),
    egress,
    endpoint: provider,
    model: "m",
    executor,
    context: { privateContext: true, untrustedContext: true },
    limits: { maxSteps: 12, maxToolCalls: 4, maxOutputTokens: 10_000 },
    answerAtLimit: true,
    now: () => at,
    newRequestId: () => "r",
    ...more,
  });
}

const lastAnswer = (conversation: Conversation) => {
  const last = conversation.turns.at(-1)!;
  return last.role === "assistant" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join("") : null;
};

describe("a model that calls a tool whenever it can, at the run's limit", () => {
  for (const [api, id] of [["anthropic", "anthropic"], ["gemini", "gemini"]] as const) {
    it(`answers in the one request at the limit, which forbids every tool (${id})`, async () => {
      const egress = eager(api);
      const result = await run(egress, endpoint(id));
      expect(result.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
      expect(lastAnswer(result.conversation)).toBe("From what I read: two things are open.");
      // Four calls ran in four requests, the fifth request found the limit, the sixth is the one at the limit.
      expect(egress.specs).toHaveLength(6);
      expect(result.atLimit!.tries).toEqual([{ shape: "no-tool", outcome: "answered" }]);
      expect(callable(egress.specs[5]!)).toBe(false);
      // The tools stay declared: the conversation that called them is read with them.
      expect((egress.specs[5]!.body as { tools?: unknown[] }).tools?.length).toBeGreaterThan(0);
      expect(JSON.stringify(egress.specs[5]!.body)).toContain(LIMIT_REACHED_NOTE);
    });
  }

  it("asks once more as words, with no tool, where a server refuses the switch", async () => {
    const egress = eager("anthropic", { refuseSwitch: true });
    const result = await run(egress, endpoint("anthropic"));
    expect(lastAnswer(result.conversation)).toBe("From what I read: two things are open.");
    expect(egress.specs).toHaveLength(7);
    expect(result.atLimit!.tries).toEqual([
      { shape: "no-tool", outcome: "failed", failure: expect.any(String), status: 400 },
      { shape: "text", outcome: "answered" },
    ]);
    const words = egress.specs[6]!.body as { tools?: unknown; messages: unknown };
    expect(words.tools).toBeUndefined();
    // What the run read goes with it: the model answers from it.
    expect(JSON.stringify(words.messages)).toContain("[Result of search_vault]\\nFound: ");
  });

  it("asks once more as words where the model calls in spite of the switch", async () => {
    const egress = eager("gemini", { stubborn: true });
    const result = await run(egress, endpoint("gemini"));
    expect(lastAnswer(result.conversation)).toBe("From what I read: two things are open.");
    expect(result.atLimit!.tries).toEqual([
      { shape: "no-tool", outcome: "calls-only" },
      { shape: "text", outcome: "answered" },
    ]);
    expect((egress.specs.at(-1)!.body as { tools?: unknown }).tools).toBeUndefined();
  });
});

describe("the switch that forbids every tool, in each protocol", () => {
  const conversation = appendTurn(
    appendTurn(base(), { role: "assistant", parts: [{ type: "tool_call", id: "a", name: "search_vault", args: { query: "x" } }], at }),
    { role: "user", parts: [{ type: "tool_result", callId: "a", name: "search_vault", content: "Found." }], at },
  );
  const noted = appendTurn(conversation, { role: "user", parts: [{ type: "text", text: LIMIT_REACHED_NOTE }], at });
  const tools = ["search_vault", "read_note"].map((name) => toolByName(name)!);
  const build = (id: string, toolChoice?: "none") =>
    buildRequest(endpoint(id), { model: "m", conversation: noted, tools, maxOutputTokens: 1000, ...(toolChoice ? { toolChoice } : {}) }).body as Record<string, unknown>;

  it("Anthropic: tool_choice none, the note after the tool result in the same user message", () => {
    const body = build("anthropic", "none");
    expect(body.tool_choice).toEqual({ type: "none" });
    expect((body.tools as unknown[]).length).toBe(2);
    const last = (body.messages as { role: string; content: { type: string; text?: string }[] }[]).at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content.map((c) => c.type)).toEqual(["tool_result", "text"]);
    expect(last.content[1]!.text).toBe(LIMIT_REACHED_NOTE);
  });

  it("OpenAI Responses: tool_choice none", () => {
    const body = build("openai", "none");
    expect(body.tool_choice).toBe("none");
    const input = body.input as { type?: string; role?: string }[];
    expect(input.at(-2)!.type).toBe("function_call_output");
    expect(input.at(-1)!.role).toBe("user");
  });

  it("OpenAI Chat and compatible servers: tool_choice none", () => {
    for (const id of ["openrouter", "ollama", "lmstudio"]) {
      const body = build(id, "none");
      expect(body.tool_choice).toBe("none");
      const messages = body.messages as { role: string }[];
      expect(messages.slice(-2).map((m) => m.role)).toEqual(["tool", "user"]);
    }
  });

  it("Gemini: toolConfig mode NONE, the note after the function response in the same content", () => {
    const body = build("gemini", "none");
    expect(body.toolConfig).toEqual({ functionCallingConfig: { mode: "NONE" } });
    const last = (body.contents as { role: string; parts: Record<string, unknown>[] }[]).at(-1)!;
    expect(last.role).toBe("user");
    expect(last.parts.map((part) => Object.keys(part)[0])).toEqual(["functionResponse", "text"]);
  });

  it("sends no switch without the request for it, nor where no tool goes", () => {
    for (const id of ["anthropic", "openai", "openrouter", "gemini"]) {
      const words = buildRequest(endpoint(id), { model: "m", conversation: conversationAsWords(noted), tools: [], maxOutputTokens: 1000, toolChoice: "none" }).body as Record<string, unknown>;
      expect(words.tools).toBeUndefined();
      for (const body of [build(id), words]) {
        expect(body.tool_choice).toBeUndefined();
        expect(body.toolConfig).toBeUndefined();
      }
    }
  });
});
