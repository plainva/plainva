// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  appendTurn,
  DEFAULT_AI_APP_SETTINGS,
  EMPTY_USAGE,
  effectivePolicy,
  notePolicyFrom,
  readConversationRecord,
  startConversation,
  type AiEgress,
  type ConversationRecord,
  type EgressChunk,
  type LedgerEntry,
  type ToolExecutor,
} from "@plainva/core/ai";
import i18n from "@plainva/ui/i18n";
import { AiConversation, AiSession, AiSessionContext, runAnswered, transcriptOf, type AiVaultHost } from "@plainva/ui/ai";

/**
 * A conversation that reaches its limit (default 24 tool calls) answers from what it read, and the calls the limit
 * kept from running are no failed steps: the list shows what ran and what failed, the notice of the limit stays.
 * The surface is shared, so both shells show the same.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await i18n.changeLanguage("en");
});

type Call = { id: string; name: string; args: unknown };

function answer(opts: { text?: string; calls?: Call[] }): EgressChunk[] {
  const events: Array<[string, unknown]> = [["message_start", { type: "message_start", message: { usage: { input_tokens: 10 } } }]];
  let index = 0;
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
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason: opts.calls?.length ? "tool_use" : "end_turn" }, usage: { output_tokens: 4 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return [{ type: "open", status: 200 }, { type: "data", text: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }, { type: "done" }];
}

/** Searching fails for "broken" — a real failure —, and works for anything else. */
const executor: ToolExecutor = {
  async execute(_tool, args) {
    const query = (args as { query?: string }).query;
    if (query === "big") return { content: "y".repeat(60_000) };
    return query === "broken" ? { content: "The index could not be read.", isError: true } : { content: `Found nothing for ${query}.` };
  },
};

async function mounted(script: EgressChunk[][], window?: number) {
  const saved = new Map<string, ConversationRecord>();
  let ledger: LedgerEntry[] = [];
  const policyOf = async (path: string) => effectivePolicy(path, notePolicyFrom({}), []);
  const vault: AiVaultHost = {
    conversations: {
      list: async () => [],
      load: async (id) => (saved.has(id) ? readConversationRecord(JSON.parse(JSON.stringify(saved.get(id)))) : null),
      save: async (record) => void saved.set(record.id, JSON.parse(JSON.stringify(record))),
      remove: async (id) => void saved.delete(id),
      removeAll: async () => saved.clear(),
    },
    ledger: { load: async () => ledger, save: async (entries) => void (ledger = [...entries]) },
    activeNote: async () => null,
    readNote: async () => null,
    situation: async () => ({ now: "2026-12-03 10:00", weekday: "Thursday", calendarDay: "2026-12-03", journalDay: "2026-12-03", active: null, tabs: [], tasks: [], events: [], dailyNote: null }),
    candidates: async () => [],
    policy: { policyOf, resolveLink: async () => null },
    tools: () => ({ names: ["search_vault"], executor }),
  };
  const sent: unknown[] = [];
  const egress: AiEgress = {
    async send(_id, spec, onChunk) {
      sent.push(spec);
      for (const chunk of script.shift() ?? [{ type: "failed", code: "network", message: "offline" }]) onChunk(chunk);
    },
    async cancel() {},
    async setKey() {},
    hasKey: async () => true,
    async deleteKey() {},
    addEndpoint: async () => true,
    async removeEndpoint() {},
  };
  let ids = 0;
  let stored: unknown = { ...DEFAULT_AI_APP_SETTINGS, enabled: true, providers: ["anthropic"], profiles: { balanced: { providerId: "anthropic", model: "m-1", ...(window ? { contextTokens: window } : {}) } } };
  const session = new AiSession({
    egress,
    loadSettings: async () => stored,
    saveSettings: async (settings) => void (stored = settings),
    defaults: DEFAULT_AI_APP_SETTINGS,
    language: () => "English",
    today: () => "2026-12-03",
    now: () => new Date("2026-12-03T10:00:00Z"),
    newId: () => `id${++ids}`,
    label: (key, vars) => i18n.t(key, vars),
  });
  await session.load();
  await session.attachVault(vault);
  session.subscribe(() => {
    if (session.getState().consent) session.answerConsent(true);
  });
  await i18n.changeLanguage("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AiSessionContext.Provider value={session}>
        <AiConversation dress="window" activeNote={null} onOpenNote={() => undefined} onOpenUrl={() => undefined} onOpenSettings={() => undefined} />
      </AiSessionContext.Provider>,
    );
  });
  return { session, container: host, sent };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

describe("a conversation at its limit", () => {
  it("answers from what it read; calls the limit kept back are not listed as failed, a real failure is", async () => {
    // 26 searches in one turn: the first fails, 23 more run, two are kept back by the limit of 24.
    const calls: Call[] = [{ id: "c0", name: "search_vault", args: { query: "broken" } }, ...Array.from({ length: 25 }, (_, i) => ({ id: `c${i + 1}`, name: "search_vault", args: { query: `q${i + 1}` } }))];
    const { session, container, sent } = await mounted([answer({ calls }), answer({ text: "Three things are open. I could not look at q24 and q25." })]);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    expect(sent).toHaveLength(2);
    const text = container.textContent ?? "";
    expect(text).toContain("Three things are open. I could not look at q24 and q25.");
    // Under an answer at the limit: the answer rests on what was read, not "no answer".
    expect(text).toContain(i18n.t("ai.stopped.limitAnswered"));
    expect(text).not.toContain(i18n.t("ai.stopped.limit"));
    // The steps line says one failed; opened, the list names it once (plan KI-Gespräch, package 1).
    expect(container.querySelector('[data-testid="ai-steps-line"]')!.textContent).toContain(i18n.t("ai.turn.steps.failed", { count: 1 }));
    act(() => (container.querySelector('[data-testid="ai-steps-line"]') as HTMLElement).click());
    const failed = i18n.t("ai.toolFailed", { tool: i18n.t("ai.tool.search_vault") });
    expect((container.textContent ?? "").split(failed).length - 1).toBe(1);
    expect(session.getState().notice?.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    // An answer at the limit carries what any answer carries: copy it, learn from it, the run's menu.
    expect(container.querySelector('[data-testid="ai-copy"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-run-more"]')).not.toBeNull();
    act(() => (container.querySelector('[data-testid="ai-run-more"]') as HTMLElement).click());
    expect(document.body.querySelector('[data-testid="ai-learn-open"]')).not.toBeNull();
  });

  it("without an answer at the limit, offers nothing to do with one", async () => {
    const calls: Call[] = Array.from({ length: 26 }, (_, i) => ({ id: `c${i}`, name: "search_vault", args: { query: `q${i}` } }));
    // Both requests at the limit fail: the run ends at its limit with no answer.
    const failed = [{ type: "httpError", status: 500, body: "{}" } as EgressChunk];
    const { session, container, sent } = await mounted([answer({ calls }), failed, failed]);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    expect(sent).toHaveLength(3);
    expect(session.getState().notice?.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
    expect(container.textContent ?? "").toContain(i18n.t("ai.stopped.limit"));
    expect(container.textContent ?? "").not.toContain(i18n.t("ai.stopped.limitAnswered"));
    expect(container.querySelector('[data-testid="ai-copy"]')).toBeNull();
    expect(container.querySelector('[data-testid="ai-capture"]')).toBeNull();
    // The run's details stay within reach (plan KI-Gespräch, package 1: "More" at every run); learning from an answer does not.
    act(() => (container.querySelector('[data-testid="ai-run-more"]') as HTMLElement).click());
    expect(document.body.querySelector('[data-testid="ai-run-details"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="ai-learn-open"]')).toBeNull();
  });
});

describe("a conversation stored before the mark existed", () => {
  it("loads, and shows its kept-back calls as it did: failed", () => {
    const at = "2026-11-30T10:00:00Z";
    let conversation = appendTurn(startConversation("old", "system", ["search_vault"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });
    conversation = appendTurn(conversation, {
      role: "assistant",
      parts: [
        { type: "tool_call", id: "a", name: "search_vault", args: { query: "one" } },
        { type: "tool_call", id: "b", name: "search_vault", args: { query: "two" } },
      ],
      at,
    });
    conversation = appendTurn(conversation, {
      role: "user",
      parts: [
        { type: "tool_result", callId: "a", name: "search_vault", content: "Found it." },
        { type: "tool_result", callId: "b", name: "search_vault", content: "Not run: the tool-call limit of this run is reached.", isError: true },
      ],
      at,
    });
    const stored = { version: 1, id: "old", title: "Old", createdAt: at, updatedAt: at, providerId: "anthropic", model: "m-1", conversation, usage: EMPTY_USAGE, runs: [], pins: [] };
    const record = readConversationRecord(JSON.parse(JSON.stringify(stored)));
    expect(record).not.toBeNull();
    const steps = transcriptOf(record!).flatMap((item) => (item.kind === "steps" ? item.steps : []));
    expect(steps.map((step) => [step.id, step.state])).toEqual([
      ["a", "done"],
      ["b", "failed"],
    ]);
  });
});

describe("a read of several notes that read the first one only (review ai-run-limit-3, round 3, F3)", () => {
  it("is shown as the read of one note, never of several", () => {
    const at = "2026-12-07T10:00:00Z";
    let conversation = appendTurn(startConversation("old", "system", ["read_notes"]), { role: "user", parts: [{ type: "text", text: "What is open?" }], at });
    conversation = appendTurn(conversation, {
      role: "assistant",
      parts: [
        { type: "tool_call", id: "a", name: "read_notes", args: { paths: ["A.md", "B.md"] } },
        { type: "tool_call", id: "b", name: "read_notes", args: { paths: ["C.md", "D.md"] } },
      ],
      at,
    });
    conversation = appendTurn(conversation, {
      role: "user",
      parts: [
        { type: "tool_result", callId: "a", name: "read_notes", content: "A", sources: ["A.md"], firstOnly: true },
        { type: "tool_result", callId: "b", name: "read_notes", content: "C D", sources: ["C.md", "D.md"] },
      ],
      at,
    });
    const stored = { version: 1, id: "old", title: "Old", createdAt: at, updatedAt: at, providerId: "anthropic", model: "m-1", conversation, usage: EMPTY_USAGE, runs: [], pins: [] };
    const record = readConversationRecord(JSON.parse(JSON.stringify(stored)));
    const steps = transcriptOf(record!).flatMap((item) => (item.kind === "steps" ? item.steps : []));
    expect(steps.map((step) => [step.id, step.name, step.state])).toEqual([
      ["a", "read_note", "done"],
      ["b", "read_notes", "done"],
    ]);
  });
});

describe("a turn sent again in place after a run at its limit (B7)", () => {
  it("credits the answer only to the latest run of the turn, not to the one the limit stopped", () => {
    const run = (stop: string) => ({ userTurn: 0, providerId: "p", model: "m", sent: [], kept: [], usage: EMPTY_USAGE, steps: 1, stop });
    const limited = run("limit");
    const again = run("answered");
    const record = {
      conversation: {
        turns: [
          { role: "user", parts: [{ type: "text", text: "Q" }] },
          { role: "assistant", parts: [{ type: "text", text: "the second run's answer" }] },
        ],
      },
      runs: [limited, again],
    } as unknown as ConversationRecord;
    expect(runAnswered(record, again)).toBe(true);
    expect(runAnswered(record, limited)).toBe(false);
    // Alone, the same run at its limit with that last turn answered.
    expect(runAnswered({ ...record, runs: [limited] } as ConversationRecord, limited)).toBe(true);
  });
});

describe("a conversation at a stated window (strand ai-window-answer)", () => {
  // The model's window as stated in its profile: 8 192 tokens. One search returns 60 000 characters.
  const partial = (needed: number) => i18n.t("ai.stopped.windowPartial", { model: "m-1", window: 8192, needed });
  const neededOf = (stop: unknown) => (stop as { window: { needed: number } }).window.needed;

  it("answers from what fits where a result carries the next request over the window, and says it rests on part of what was read", async () => {
    const { session, container, sent } = await mounted([answer({ calls: [{ id: "c1", name: "search_vault", args: { query: "big" } }] }), answer({ text: "From what fits." })], 8192);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    expect(sent).toHaveLength(2);
    const stop = session.getState().notice?.stop;
    expect(stop).toMatchObject({ kind: "limit", which: "window", window: { window: 8192 } });
    const text = container.textContent ?? "";
    expect(text).toContain("From what fits.");
    expect(text).toContain(partial(neededOf(stop)));
    expect(text).not.toContain(i18n.t("ai.stopped.limitAnswered"));
  });

  it("answers the next question too, and says the same under it (review round 2, H2-1)", async () => {
    const { session, container, sent } = await mounted([answer({ calls: [{ id: "c1", name: "search_vault", args: { query: "big" } }] }), answer({ text: "From what fits." }), answer({ text: "In short." })], 8192);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    await act(async () => void (await session.send("Sum that up in three sentences.")));
    await settle();
    expect(sent).toHaveLength(3);
    const stop = session.getState().notice?.stop;
    expect(stop).toMatchObject({ kind: "answered", window: { window: 8192 } });
    const text = container.textContent ?? "";
    expect(text).toContain("In short.");
    expect(text).toContain(partial(neededOf(stop)));
  });

  it("says the window under an answer at the call limit that had to leave a result out, not that it rests on all it read (review round 2, X09)", async () => {
    const calls = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}`, name: "search_vault", args: { query: i === 0 ? "big" : `q${i}` } }));
    const { session, container } = await mounted([answer({ calls }), answer({ text: "From what fits." })], 8192);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    const stop = session.getState().notice?.stop;
    expect(stop).toMatchObject({ kind: "limit", which: "maxToolCalls", window: { window: 8192 } });
    const text = container.textContent ?? "";
    expect(text).toContain("From what fits.");
    expect(text).toContain(partial(neededOf(stop)));
    expect(text).not.toContain(i18n.t("ai.stopped.limitAnswered"));
  });

  it("says nothing under an answer that left nothing out", async () => {
    const { session, container } = await mounted([answer({ calls: [{ id: "c1", name: "search_vault", args: { query: "small" } }] }), answer({ text: "All of it." })], 8192);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    expect(session.getState().notice).toBeNull();
    const text = container.textContent ?? "";
    expect(text).toContain("All of it.");
    expect(text).not.toContain(partial(0).slice(0, 30));
  });
});
