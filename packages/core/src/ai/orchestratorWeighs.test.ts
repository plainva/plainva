import { describe, expect, it } from "vitest";
import { appendTurn, startConversation } from "./conversation.js";
import type { AiEgress, EgressChunk } from "./egress.js";
import { runAgent, type ToolExecutor } from "./orchestrator.js";
import { BUILTIN_ENDPOINTS } from "./providers.js";
import { READ_CALL_CHARS, toolByName } from "./tools.js";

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

function run(steps: EgressChunk[][], executor: ToolExecutor, maxToolCalls: number) {
  return runAgent({
    conversation: appendTurn(startConversation("c", "s", ["search_vault", "read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at }),
    egress: scripted(steps),
    endpoint: anthropic,
    model: "m",
    executor,
    context: { privateContext: true, untrustedContext: true },
    limits: { maxSteps: 12, maxToolCalls, maxOutputTokens: 10_000 },
    now: () => at,
    newRequestId: () => "r",
  });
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

  it("only read_notes counts this way", () => {
    expect(toolByName("read_notes")!.weighs).toEqual({ arg: "maxChars", unit: READ_CALL_CHARS });
    expect(toolByName("read_note")!.weighs).toBeUndefined();
  });
});
