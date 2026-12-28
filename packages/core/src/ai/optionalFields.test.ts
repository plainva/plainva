import { beforeEach, describe, expect, it } from "vitest";
import { appendTurn, startConversation } from "./conversation.js";
import { forgetRefusedFields, refusedOptionalField, runModelCall, type AiEgress, type EgressChunk } from "./egress.js";
import { BUILTIN_ENDPOINTS, OPTIONAL_BODY_FIELDS, type HttpRequestSpec, type ModelRequest } from "./providers.js";
import type { StreamEvent } from "./streams.js";

/**
 * A played OpenAI (Discussion #219): it refuses `prompt_cache_retention` the way the provider refuses an unsupported
 * value, for the models it is told to, and answers every other request. Nothing goes to a real provider.
 */
function playedOpenAi(options: { refuses: (body: Record<string, unknown>) => EgressChunk | null }): AiEgress & { sent: HttpRequestSpec[]; ids: string[] } {
  const sent: HttpRequestSpec[] = [];
  const ids: string[] = [];
  return {
    sent,
    ids,
    async send(id, spec, onChunk) {
      sent.push(spec);
      ids.push(id);
      const refusal = options.refuses(spec.body ?? {});
      if (refusal) {
        onChunk(refusal);
        return;
      }
      onChunk({ type: "open", status: 200 });
      onChunk({ type: "data", text: answer });
      onChunk({ type: "done" });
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

const sse = (...messages: unknown[]) => messages.map((data) => `data: ${JSON.stringify(data)}\n\n`).join("");
const answer = sse(
  { type: "response.output_text.delta", delta: "Answered." },
  { type: "response.completed", response: { usage: { input_tokens: 10, output_tokens: 2 }, output: [{ type: "message" }] } },
);
const openai = BUILTIN_ENDPOINTS.find((e) => e.id === "openai")!;
const conversation = appendTurn(startConversation("c", "system", []), { role: "user", parts: [{ type: "text", text: "Hello" }], at: "2026-12-28T10:00:00Z" });
const request = (model: string, cache = true): ModelRequest => ({ model, conversation, tools: [], maxOutputTokens: 100, cache });

/** The provider's error body for an unsupported value (shape of OpenAI's `invalid_request_error`). */
const unsupported = (param: string | null, message: string): EgressChunk => ({
  type: "httpError",
  status: 400,
  body: JSON.stringify({ error: { message, type: "invalid_request_error", param, code: "unsupported_value" } }),
});
const retentionRefused = unsupported("prompt_cache_retention", "Unsupported value: 'in_memory' is not supported with this model. Supported values are: '24h'.");

async function run(egress: AiEgress, req: ModelRequest) {
  const events: StreamEvent[] = [];
  const result = await runModelCall(egress, openai, req, (e) => events.push(e), { requestId: "r1" });
  const text = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("");
  return { result, text };
}

beforeEach(() => forgetRefusedFields());

describe("an optional field never costs the answer (Discussion #219)", () => {
  it("only the prompt-cache retention is optional, and only on the Responses protocol", () => {
    expect(OPTIONAL_BODY_FIELDS).toEqual({
      "anthropic-messages": [],
      "openai-responses": ["prompt_cache_retention"],
      "openai-chat": [],
      gemini: [],
      platform: [],
    });
  });

  it("a model that refuses the retention by name answers on a second request without it", async () => {
    const egress = playedOpenAi({ refuses: (body) => ("prompt_cache_retention" in body ? retentionRefused : null) });
    const { result, text } = await run(egress, request("gpt-5.5"));
    expect(text).toBe("Answered.");
    expect(result.failure).toBeUndefined();
    expect(result.stop).toBe("end");
    expect(egress.sent).toHaveLength(2);
    expect(egress.sent[0]!.body!.prompt_cache_retention).toBe("in_memory");
    expect("prompt_cache_retention" in egress.sent[1]!.body!).toBe(false);
    // Everything else goes unchanged: the same recipient, nothing kept at the provider, the same conversation.
    expect({ ...egress.sent[1]!, body: undefined }).toEqual({ ...egress.sent[0]!, body: undefined });
    const { prompt_cache_retention: _dropped, ...rest } = egress.sent[0]!.body!;
    expect(egress.sent[1]!.body).toEqual(rest);
    expect(egress.sent[1]!.body!.store).toBe(false);
    expect(egress.ids).toEqual(["r1", "r1"]);
  });

  it("a refusal that names the field only in its message counts too", async () => {
    const byMessage = unsupported(null, "Unsupported parameter: 'prompt_cache_retention' is not supported with this model.");
    const egress = playedOpenAi({ refuses: (body) => ("prompt_cache_retention" in body ? byMessage : null) });
    expect((await run(egress, request("gpt-5.6"))).text).toBe("Answered.");
    expect(egress.sent).toHaveLength(2);
  });

  it("after one refusal the field stays out for that model, and only for that model", async () => {
    const egress = playedOpenAi({ refuses: (body) => (body.model === "gpt-5.5" && "prompt_cache_retention" in body ? retentionRefused : null) });
    await run(egress, request("gpt-5.5"));
    await run(egress, request("gpt-5.5"));
    expect(egress.sent).toHaveLength(3);
    expect("prompt_cache_retention" in egress.sent[2]!.body!).toBe(false);
    await run(egress, request("gpt-5.4"));
    expect(egress.sent).toHaveLength(4);
    expect(egress.sent[3]!.body!.prompt_cache_retention).toBe("in_memory");
  });

  it("a 400 for another reason stays a failure, sent once", async () => {
    const other = unsupported("max_output_tokens", "Invalid 'max_output_tokens': integer above maximum value.");
    const egress = playedOpenAi({ refuses: () => other });
    const { result, text } = await run(egress, request("gpt-5.5"));
    expect(text).toBe("");
    expect(result.failure).toEqual({ kind: "refused_by_provider", status: 400, message: "Invalid 'max_output_tokens': integer above maximum value." });
    expect(egress.sent).toHaveLength(1);
  });

  it("a refusal naming the field is a failure when the request did not carry it", async () => {
    const egress = playedOpenAi({ refuses: () => retentionRefused });
    const { result } = await run(egress, request("gpt-5.5", false));
    expect(result.failure?.kind).toBe("refused_by_provider");
    expect(egress.sent).toHaveLength(1);
  });

  it("a refusal of the second request is that request's failure; nothing goes a third time", async () => {
    const egress = playedOpenAi({ refuses: (body) => ("prompt_cache_retention" in body ? retentionRefused : unsupported("input", "Invalid input.")) });
    const { result } = await run(egress, request("gpt-5.5"));
    expect(result.failure).toEqual({ kind: "refused_by_provider", status: 400, message: "Invalid input." });
    expect(egress.sent).toHaveLength(2);
  });

  it("only a refusal of the request counts: a 401, 429 or 500 naming the field is sent once", async () => {
    for (const status of [401, 403, 429, 500, 503]) {
      forgetRefusedFields();
      const chunk = { ...retentionRefused, status } as EgressChunk;
      const egress = playedOpenAi({ refuses: () => chunk });
      await run(egress, request("gpt-5.5"));
      expect(egress.sent, `status ${status}`).toHaveLength(1);
    }
  });

  it("a call cancelled while refused is not sent again", async () => {
    const controller = new AbortController();
    const egress = playedOpenAi({
      refuses: (body) => {
        controller.abort();
        return "prompt_cache_retention" in body ? retentionRefused : null;
      },
    });
    await runModelCall(egress, openai, request("gpt-5.5"), () => {}, { requestId: "r1", signal: controller.signal });
    expect(egress.sent).toHaveLength(1);
  });
});

/** An egress that plays the given chunks for every request, refusal or answer, in the order given. */
function scripted(chunks: (body: Record<string, unknown>) => EgressChunk[]): AiEgress & { sent: HttpRequestSpec[] } {
  const egress = playedOpenAi({ refuses: () => null });
  return {
    ...egress,
    async send(id, spec, onChunk) {
      egress.sent.push(spec);
      egress.ids.push(id);
      for (const chunk of chunks(spec.body ?? {})) onChunk(chunk);
    },
  };
}
const answered: EgressChunk[] = [{ type: "open", status: 200 }, { type: "data", text: answer }, { type: "done" }];
const carries = (body: Record<string, unknown> | undefined) => body !== undefined && "prompt_cache_retention" in body;

describe("the retry asks only what it must (review round 1)", () => {
  it("an error naming another parameter decides, even when its message quotes the field", async () => {
    const quoted = unsupported("input", "Invalid input: 'Hello prompt_cache_retention' contains a bad token.");
    const egress = playedOpenAi({ refuses: () => quoted });
    const { result } = await run(egress, request("gpt-5.4"));
    expect(result.failure).toEqual({ kind: "refused_by_provider", status: 400, message: "Invalid input: 'Hello prompt_cache_retention' contains a bad token." });
    expect(egress.sent).toHaveLength(1);
    // The model keeps the wish: the next request still carries it.
    const next = playedOpenAi({ refuses: () => null });
    await run(next, request("gpt-5.4"));
    expect(next.sent[0]!.body!.prompt_cache_retention).toBe("in_memory");
  });

  it("a refusal after part of the answer was heard is not sent again", async () => {
    const egress = scripted(() => [{ type: "open", status: 200 }, { type: "data", text: sse({ type: "response.output_text.delta", delta: "Part" }) }, retentionRefused]);
    await run(egress, request("gpt-5.5"));
    expect(egress.sent).toHaveLength(1);
  });

  it("a refusal that came with a stop is not sent again", async () => {
    const egress = scripted(() => [retentionRefused, { type: "cancelled" }]);
    const { result } = await run(egress, request("gpt-5.5"));
    expect(result.stop).toBe("cancelled");
    expect(egress.sent).toHaveLength(1);
  });

  it("the same model on another endpoint keeps the wish", async () => {
    await run(scripted((body) => (carries(body) ? [retentionRefused] : answered)), request("gpt-5.5"));
    const other = scripted(() => answered);
    await runModelCall(other, { ...openai, id: "openai-2" }, request("gpt-5.5"), () => {}, { requestId: "r2" });
    expect(other.sent[0]!.body!.prompt_cache_retention).toBe("in_memory");
  });

  it("the same endpoint at another base address keeps the wish", async () => {
    await run(scripted((body) => (carries(body) ? [retentionRefused] : answered)), request("gpt-5.5"));
    const other = scripted(() => answered);
    await runModelCall(other, { ...openai, baseUrl: "https://api.openai.com/v2" }, request("gpt-5.5"), () => {}, { requestId: "r2" });
    expect(other.sent[0]!.body!.prompt_cache_retention).toBe("in_memory");
  });
});

describe("refusedOptionalField", () => {
  it("names a field only from a 400 or 422 whose error names it", () => {
    const body = JSON.stringify({ error: { message: "nope", param: "prompt_cache_retention" } });
    expect(refusedOptionalField(400, body, ["prompt_cache_retention"])).toBe("prompt_cache_retention");
    expect(refusedOptionalField(422, body, ["prompt_cache_retention"])).toBe("prompt_cache_retention");
    expect(refusedOptionalField(400, body, [])).toBeNull();
    expect(refusedOptionalField(404, body, ["prompt_cache_retention"])).toBeNull();
    expect(refusedOptionalField(400, JSON.stringify({ error: { message: "bad", param: "store" } }), ["prompt_cache_retention"])).toBeNull();
    expect(refusedOptionalField(400, JSON.stringify({ error: { message: "prompt_cache_retention quoted", param: "input" } }), ["prompt_cache_retention"])).toBeNull();
    expect(refusedOptionalField(400, JSON.stringify({ error: { message: "prompt_cache_retention unsupported", param: null } }), ["prompt_cache_retention"])).toBe("prompt_cache_retention");
    expect(refusedOptionalField(400, "prompt_cache_retention is not supported", ["prompt_cache_retention"])).toBe("prompt_cache_retention");
    expect(refusedOptionalField(400, "", ["prompt_cache_retention"])).toBeNull();
  });
});
