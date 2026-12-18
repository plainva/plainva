// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  DEFAULT_AI_APP_SETTINGS,
  effectivePolicy,
  notePolicyFrom,
  readConversationRecord,
  type AiEgress,
  type ConversationRecord,
  type EgressChunk,
  type LedgerEntry,
  type ToolExecutor,
} from "@plainva/core/ai";
import i18n from "@plainva/ui/i18n";
import { AiConversation, AiSession, AiSessionContext, type AiVaultHost } from "@plainva/ui/ai";

/**
 * The notice under a run that reached its limit, on the phone's AI screen (the desktop's twin:
 * apps/desktop/src/ai/AiRunLimit.test.tsx): under an answer it says the answer rests on what was read; without one,
 * that the model wrote none and how to ask instead.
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
        <AiConversation dress="screen" activeNote={null} onOpenNote={() => undefined} onOpenUrl={() => undefined} onOpenSettings={() => undefined} />
      </AiSessionContext.Provider>,
    );
  });
  return { session, container: host, sent };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const searches = (n: number): Call[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: "search_vault", args: { query: `q${i}` } }));

describe("the phone's notice at a run's limit", () => {
  it("under an answer at the limit: the answer rests on what was read", async () => {
    const { session, container } = await mounted([answer({ calls: searches(26) }), answer({ text: "Two things are open." })]);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    const text = container.textContent ?? "";
    expect(text).toContain("Two things are open.");
    expect(text).toContain(i18n.t("ai.stopped.limitAnswered"));
    expect(text).not.toContain(i18n.t("ai.stopped.limit"));
  });

  it("without an answer at the limit: the model wrote none", async () => {
    const failed = [{ type: "httpError", status: 500, body: "{}" } as EgressChunk];
    const { session, container } = await mounted([answer({ calls: searches(26) }), failed, failed]);
    await act(async () => void (await session.send("What is open for me?")));
    await settle();
    const text = container.textContent ?? "";
    expect(text).toContain(i18n.t("ai.stopped.limit"));
    expect(text).not.toContain(i18n.t("ai.stopped.limitAnswered"));
  });
});

describe("the phone's notice at a stated window (strand ai-window-answer)", () => {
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
