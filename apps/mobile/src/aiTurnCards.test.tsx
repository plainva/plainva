// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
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
 * The conversation as cards on the phone (plan KI-Gespräch, package 1; the desktop's twin with all five dresses:
 * apps/desktop/src/ai/AiTurnCards.test.tsx): in the sheet and on the screen the message and the answer are cards with
 * a head, the steps one line, the actions icons with copy first — targets of at least 40 px come from the touch
 * density, which the shell sets (`--control-md`).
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
    return query === "broken" ? { content: "The index could not be read.", isError: true } : { content: `Found nothing for ${query}.` };
  },
};

async function mounted(script: EgressChunk[][], dress: "sheet" | "screen") {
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
  let stored: unknown = { ...DEFAULT_AI_APP_SETTINGS, enabled: true, providers: ["anthropic"], profiles: { balanced: { providerId: "anthropic", model: "m-1" } } };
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
        <AiConversation dress={dress} activeNote={null} onOpenNote={() => undefined} onOpenUrl={() => undefined} onOpenSettings={() => undefined} />
      </AiSessionContext.Provider>,
    );
  });
  return { session, container: host, sent };
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

describe.each(["sheet", "screen"] as const)("a turn as cards in the phone's %s", (dress) => {
  it("draws the message and the answer as cards, the steps in one line and copy first under the answer", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText }, onLine: true });
    try {
      const { session, container } = await mounted([answer({ calls: [{ id: "c1", name: "search_vault", args: { query: "offer" } }] }), answer({ text: "## Open\n\nTwo things." })], dress);
      await act(async () => void (await session.send("What is open?")));
      await settle();
      expect(container.querySelector(".pv-ai--touch")).not.toBeNull();
      const mine = container.querySelectorAll('[data-testid="ai-user-card"]');
      expect(mine).toHaveLength(1);
      expect(mine[0]!.querySelector(".pv-ai-cardhead")!.textContent).toContain("You");
      const card = container.querySelector('[data-testid="ai-answer-card"]')!;
      expect(card.querySelector(".pv-ai-cardhead")!.textContent).toContain("Plainva AI");
      expect(container.querySelector('[data-testid="ai-steps-line"]')!.textContent).toBe("1 search");
      expect(card.querySelector(".pv-ai-heading--lg")!.textContent).toBe("Open");
      const actions = Array.from(container.querySelector('[data-testid="ai-run-actions"]')!.querySelectorAll("button"));
      expect(actions[0]!.getAttribute("data-testid")).toBe("ai-copy");
      // Icons of the shared IconButton at its full size: the touch density makes them 44 px (`--control-md`).
      for (const action of actions) expect(action.classList.contains("pv-iconbtn--sm")).toBe(false);
      await act(async () => actions[0]!.click());
      await settle();
      expect(writeText).toHaveBeenCalledWith("## Open\n\nTwo things.");
      expect(container.querySelector('[data-testid="ai-copy"]')!.getAttribute("aria-label")).toBe("Copied");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
