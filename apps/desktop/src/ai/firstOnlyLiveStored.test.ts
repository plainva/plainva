import { describe, expect, it } from "vitest";
import { appendTurn, BUILTIN_ENDPOINTS, calledToolName, DEFAULT_RUN_LIMITS, runAgent, startConversation, type Conversation, type ConversationRecord, type ToolExecutor } from "@plainva/core/ai";
import { transcriptOf, turnCards } from "@plainva/ui/ai";
import { fakeEgress, turn } from "./mcpSessionHarness";

/**
 * A read of several notes that reads the first one only (a run that does not answer at a stated window: a door, a
 * thread reply, a routine): what the card shows while the run is under way, against what it shows once stored
 * (review ki-gespraech-p1-nachzug-2, round 3, question of the coordination). The view is followed event by event as
 * `AiSession` builds it: the conversation's turns as they land (`transcriptOf`) and the run's live steps, named as
 * `tool_start` names them; a step stands as the live one while it runs and as the stored one before and after
 * (`AiConversation`: a stored step that is still open and running is drawn from the live list).
 */

type Live = { id: string; name: string; state: "running" | "done" | "failed" };

describe("a read of several notes that read the first one only", () => {
  it("is named and sourced alike while the run is under way and once it is stored", async () => {
    expect.hasAssertions();
    const { egress } = fakeEgress([
      turn({
        calls: [
          { id: "a", name: "read_notes", args: { paths: ["A.md", "B.md"] } },
          { id: "b", name: "read_notes", args: { paths: ["C.md", "D.md"] } },
        ],
      }),
      turn({ text: "A and C." }),
    ]);
    const executor: ToolExecutor = {
      async execute(_tool, args) {
        const paths = (args as { paths?: string[]; path?: string }).paths ?? [(args as { path: string }).path];
        return { content: paths.map((path) => `Text of ${path}`).join("\n"), sources: paths };
      },
    };
    const at = "2026-12-17T10:00:00Z";
    const conversation = appendTurn(startConversation("c", "system", ["read_note", "read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });

    let shown: Conversation = conversation;
    let live: Live[] = [];
    let named: { id: string; name: string }[] = [];
    const names = new Map<string, Set<string>>();
    const look = () => {
      const record = { id: "c", conversation: shown, runs: [] } as unknown as ConversationRecord;
      // As the view reads it while the run is under way: with the calls as the run will start them and started them
      // (`LiveRun.named`, `LiveRun.tools`).
      const stored = transcriptOf(record, { started: [...named, ...live] }).flatMap((item) => (item.kind === "steps" ? item.steps : []));
      const settled = new Set(stored.filter((step) => step.state !== "open").map((step) => step.id));
      const drawn = [
        ...stored.filter((step) => step.state !== "open" || !live.some((tool) => tool.id === step.id)).map((step) => [step.id, step.name] as const),
        ...live.filter((tool) => !settled.has(tool.id)).map((tool) => [tool.id, tool.name] as const),
      ];
      for (const [id, name] of drawn) names.set(id, new Set([...(names.get(id) ?? []), name]));
    };

    const result = await runAgent({
      conversation,
      egress,
      endpoint: BUILTIN_ENDPOINTS.find((e) => e.id === "anthropic")!,
      model: "m",
      executor,
      context: { privateContext: true, untrustedContext: true },
      limits: DEFAULT_RUN_LIMITS,
      answerAtLimit: true,
      // A door, a thread reply, a routine: no answer at the window, so a read of several notes reads the first one.
      window: 65_536,
      now: () => at,
      newRequestId: () => "r",
      onEvent(event) {
        if (event.type === "turn") {
          shown = event.conversation;
          if (event.shown) named = event.shown.map((call) => ({ id: call.id, name: calledToolName(call) }));
        } else if (event.type === "tool_start") live = [...live, { id: event.call.id, name: calledToolName(event.call), state: "running" }];
        else if (event.type === "tool_done") live = live.map((tool) => (tool.id === event.call.id ? { ...tool, state: event.outcome.isError ? "failed" : "done" } : tool));
        else return;
        look();
      },
    });
    expect(result.stop.kind).toBe("answered");

    // Stored: each a read of one note, the note it read its source.
    const record = { id: "c", conversation: result.conversation, runs: [] } as unknown as ConversationRecord;
    const steps = transcriptOf(record).flatMap((item) => (item.kind === "steps" ? item.steps : []));
    expect(steps.map((step) => [step.id, step.name, step.gave])).toEqual([
      ["a", "read_note", ["A.md"]],
      ["b", "read_note", ["C.md"]],
    ]);
    const [card] = turnCards(transcriptOf(record)).filter((c) => c.kind === "answer");
    expect(card && card.kind === "answer" ? card.steps.flatMap((step) => step.gave ?? []) : null).toEqual(["A.md", "C.md"]);

    // Under way: never under another name than the stored one.
    expect(Object.fromEntries([...names].map(([id, seen]) => [id, [...seen]]))).toEqual({ a: ["read_note"], b: ["read_note"] });
  });
});
