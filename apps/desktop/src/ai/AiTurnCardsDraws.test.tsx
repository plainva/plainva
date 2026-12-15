// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { AiConversation, AiSessionContext, type AiSession } from "@plainva/ui/ai";
import type { AiTurnCardProps } from "../../../../packages/ui/src/ai/AiTurnCard";
import { mcpSession, turn } from "./mcpSessionHarness";

/**
 * Typing does not draw the conversation again (review ki-chat-1-turn-1, H1): a key in the field of a long conversation
 * used to draw every card of it anew, and with the cards of package 1 that cost twice what it did before them. Each
 * finished card is drawn again only when something it shows changed. Counted at the card's own building block, which
 * every card of the conversation is drawn with.
 */

const draws = vi.hoisted(() => ({ user: 0, answer: 0, error: 0, words: new Map<string, number>() }));
vi.mock("../../../../packages/ui/src/ai/AiAnswer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../packages/ui/src/ai/AiAnswer")>();
  return {
    ...actual,
    AiAnswer: (props: Parameters<typeof actual.AiAnswer>[0]) => {
      draws.words.set(props.text, (draws.words.get(props.text) ?? 0) + 1);
      return actual.AiAnswer(props);
    },
  };
});
vi.mock("../../../../packages/ui/src/ai/AiTurnCard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../packages/ui/src/ai/AiTurnCard")>();
  return {
    ...actual,
    AiTurnCard: (props: AiTurnCardProps) => {
      if (!props.live) draws[props.voice]++;
      return actual.AiTurnCard(props);
    },
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const settle = async () => {
  await act(async () => {
    for (let turns = 0; turns < 12; turns++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

/** Draws the conversation the way a shell does: with callbacks it makes anew each time it draws. */
async function draw(session: AiSession, onOpenNote: (target: string) => void = () => undefined): Promise<void> {
  await act(async () => {
    root!.render(
      <AiSessionContext.Provider value={session}>
        <AiConversation dress="dock" activeNote={null} onOpenNote={(target) => onOpenNote(target)} onOpenUrl={() => undefined} onOpenSettings={() => undefined} onPickNote={() => undefined} />
      </AiSessionContext.Provider>,
    );
  });
}

async function show(session: AiSession): Promise<void> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await draw(session);
}

/** Sets the session's state as its own steps would: for what no scripted step of this test reaches. */
const setState = (session: AiSession, patch: Record<string, unknown>) => act(() => (session as unknown as { set(patch: Record<string, unknown>): void }).set(patch));

/** Types into the field the way a person does: one key, one change. */
async function type(words: string): Promise<void> {
  const field = document.body.querySelector('[data-testid="ai-input"]') as HTMLTextAreaElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  for (const key of words) {
    await act(async () => {
      setValue.call(field, field.value + key);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

describe("a key in the field, a message sent", () => {
  it("draws no finished card again: neither a message nor an answer", async () => {
    const answer = "## Status\n\nThe rate stands.\n\n```js\nconst rate = 1800;\n```\n\n| Item | Days |\n|---|---:|\n| Design | 3 |";
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: answer }), turn({ text: answer })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    await act(async () => void (await s.send("And the rate?")));
    await settle();
    expect(document.body.querySelectorAll('[data-testid="ai-answer-card"]')).toHaveLength(2);
    expect(document.body.querySelectorAll('[data-testid="ai-user-card"]')).toHaveLength(2);

    draws.user = 0;
    draws.answer = 0;
    await type("When does the offer run out?");
    expect((document.body.querySelector('[data-testid="ai-input"]') as HTMLTextAreaElement).value).toBe("When does the offer run out?");
    // The send button follows the words — the field is drawn —, the cards above it are not.
    expect(document.body.querySelector('[data-testid="ai-send"]')!.hasAttribute("disabled")).toBe(false);
    expect(draws).toMatchObject({ user: 0, answer: 0 });
  });

  it("is matched by a message sent: the cards before it are not drawn again, only the new ones", async () => {
    const { s } = await mcpSession([turn({ text: "First." }), turn({ text: "Second." }), turn({ text: "Third." })]);
    await show(s);
    await act(async () => void (await s.send("One?")));
    await settle();
    await act(async () => void (await s.send("Two?")));
    await settle();
    draws.user = 0;
    draws.words.clear();
    await act(async () => void (await s.send("Three?")));
    await settle();
    expect(document.body.querySelectorAll('[data-testid="ai-answer-card"]')).toHaveLength(3);
    // The new message once, and the new answer as it comes and settles — never the answers before it.
    expect(draws.user).toBe(1);
    expect(draws.words.get("First.") ?? 0).toBe(0);
    expect(draws.words.get("Second.") ?? 0).toBe(0);
    expect(draws.words.get("Third.") ?? 0).toBeGreaterThan(0);
  });

  it("still draws a card again when what it shows changes: its steps line opened", async () => {
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    draws.answer = 0;
    await act(async () => {
      (document.body.querySelector('[data-testid="ai-steps-line"]') as HTMLElement).click();
    });
    expect(draws.answer).toBe(1);
    expect(document.body.querySelectorAll(".pv-ai-step")).toHaveLength(1);
  });

  it("draws no finished card again when the shell draws itself with new callbacks, and a card still calls the newest (F1)", async () => {
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    draws.user = 0;
    draws.answer = 0;
    draws.words.clear();
    const opened: string[] = [];
    await draw(s, (target) => opened.push(`newest:${target}`));
    expect(draws).toMatchObject({ user: 0, answer: 0 });
    expect(draws.words.get("It stands.") ?? 0).toBe(0);
    await act(async () => {
      (document.body.querySelector('[data-testid="ai-source"]') as HTMLElement).click();
    });
    expect(opened).toEqual(["newest:Projects/Offer.md"]);
  });

  it("draws a card that names no run of its own again when another model is chosen (F2)", async () => {
    const { s } = await mcpSession([turn({ text: "It stands." })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    // A conversation kept before its runs were recorded: its answer names the model chosen now.
    await setState(s, { active: { ...s.getState().active!, runs: [] } });
    const head = () => document.body.querySelector('[data-testid="ai-answer-card"] .pv-ai-cardhead')!.textContent ?? "";
    expect(head()).toContain("Balanced");
    // Another model of the same provider: nothing else the card reads changes with it.
    await act(async () => void (await s.setChoice({ providerId: "anthropic", model: "m-other" })));
    await settle();
    expect(head()).toContain("m-other");
    expect(head()).not.toContain("Balanced");
  });

  it("keeps the card of a run that ends: a focus in it stays where it was (F3)", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })], { hold: (call) => (call === 1 ? held : undefined) });
    await show(s);
    let sent: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sent = s.send("What does the offer say?");
    });
    await settle();
    const line = document.body.querySelector('[data-testid="ai-steps-line"]') as HTMLElement;
    expect(line).not.toBeNull();
    line.focus();
    expect(document.activeElement).toBe(line);
    await act(async () => {
      release();
      await sent;
    });
    await settle();
    expect(document.body.querySelector('[data-testid="ai-answer-card"] .pv-ai-answer')).not.toBeNull();
    expect(document.activeElement).toBe(line);
    expect(line.isConnected).toBe(true);
  });

  it("draws a finished card again when the drafts change or the language does (F7)", async () => {
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    draws.answer = 0;
    await setState(s, { drafts: { ...s.getState().drafts } });
    expect(draws.answer).toBe(1);
    draws.answer = 0;
    await act(async () => void (await i18n.changeLanguage("de")));
    try {
      expect(draws.answer).toBeGreaterThan(0);
      expect(document.body.querySelector('[data-testid="ai-steps-line"]')!.textContent).toContain("1 Notiz gelesen");
    } finally {
      await act(async () => void (await i18n.changeLanguage("en")));
    }
  });
});

