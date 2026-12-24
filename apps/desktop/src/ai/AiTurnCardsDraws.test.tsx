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

describe("the card of the run under way follows what it shows (review ki-gespraech-p1-nachzug-1, N1)", () => {
  const q = (selector: string) => document.body.querySelector(selector);

  /** A run whose second model call waits until the test lets it go: one step done, the answer not yet there. */
  async function heldRun() {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })], { hold: (call) => (call === 1 ? held : undefined) });
    await show(s);
    let sent: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sent = s.send("What does the offer say?");
    });
    await settle();
    expect(s.getState().live).not.toBeNull();
    const finish = async () => {
      await act(async () => {
        release();
        await sent;
      });
      await settle();
    };
    return { s, finish };
  }

  it("opens its steps line", async () => {
    const { finish } = await heldRun();
    const line = q('[data-testid="ai-steps-line"]') as HTMLElement;
    expect(line.getAttribute("aria-expanded")).toBe("false");
    await act(async () => line.click());
    expect((q('[data-testid="ai-steps-line"]') as HTMLElement).getAttribute("aria-expanded")).toBe("true");
    expect(document.body.querySelectorAll(".pv-ai-step").length).toBeGreaterThan(0);
    await finish();
  });

  it("speaks the language chosen now", async () => {
    const { finish } = await heldRun();
    const before = q('[data-testid="ai-steps-line"]')!.textContent;
    await act(async () => void (await i18n.changeLanguage("de")));
    try {
      expect(q('[data-testid="ai-steps-line"]')!.textContent).not.toBe(before);
    } finally {
      await act(async () => void (await i18n.changeLanguage("en")));
    }
    await finish();
  });

  it("names the model chosen now", async () => {
    const { s, finish } = await heldRun();
    const head = () => q('[data-testid="ai-answer-card"] .pv-ai-cardhead')!.textContent ?? "";
    expect(head()).toContain("Balanced");
    await act(async () => void (await s.setChoice({ providerId: "anthropic", model: "m-other" })));
    await settle();
    expect(head()).toContain("m-other");
    await finish();
  });

  it("shows the words that stream and a step that begins", async () => {
    const { s, finish } = await heldRun();
    const live = s.getState().live!;
    await setState(s, { live: { ...live, text: "Partial words" } });
    expect(q('[data-testid="ai-answer-card"]')!.textContent).toContain("Partial words");
    await setState(s, { live: { ...s.getState().live!, text: "", tools: [...live.tools, { id: "r9", name: "search_notes", state: "running" }] } });
    expect(q('[data-testid="ai-steps-line"] .pv-ai-spin')).not.toBeNull();
    await finish();
  });

  it("shows a step that begins and ends while the words stay the same", async () => {
    const { s, finish } = await heldRun();
    const live = s.getState().live!;
    const line = () => q('[data-testid="ai-steps-line"]')!.textContent ?? "";
    const before = line();
    await setState(s, { live: { ...live, tools: [...live.tools, { id: "r9", name: "search_notes", state: "running" }] } });
    expect(q('[data-testid="ai-steps-line"] .pv-ai-spin')).not.toBeNull();
    const running = line();
    expect(running).not.toBe(before);
    await setState(s, { live: { ...s.getState().live!, tools: s.getState().live!.tools.map((tool) => (tool.id === "r9" ? { ...tool, state: "done" } : tool)) } });
    expect(q('[data-testid="ai-steps-line"] .pv-ai-spin')).toBeNull();
    expect(line()).not.toBe(running);
    await finish();
  });

  it("keeps the words it shows when the shell draws again, and ends with the answer", async () => {
    const { s, finish } = await heldRun();
    await setState(s, { live: { ...s.getState().live!, text: "Before the shell draws" } });
    await draw(s);
    expect(q('[data-testid="ai-answer-card"]')!.textContent).toContain("Before the shell draws");
    await finish();
    expect(q('[data-testid="ai-answer-card"]')!.textContent).toContain("It stands.");
  });
});

describe("the card of a run that has written nothing yet (review ki-gespraech-p1-nachzug-1, B1)", () => {
  it("is the card it becomes: a focus in its steps line stays when its first step lands and when the run ends", async () => {
    let releaseFirst: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    const second = new Promise<void>((resolve) => (releaseSecond = resolve));
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })], {
      hold: (call) => (call === 0 ? first : call === 1 ? second : undefined),
    });
    await show(s);
    let sent: Promise<unknown> = Promise.resolve();
    await act(async () => {
      sent = s.send("What does the offer say?");
    });
    await settle();
    // Nothing of the run in the transcript yet: the last card is the question, the answer's card stands ahead of it.
    expect(document.body.querySelectorAll('[data-testid="ai-user-card"]')).toHaveLength(1);
    const live = s.getState().live!;
    await setState(s, { live: { ...live, tools: [{ id: "r0", name: "search_notes", state: "running" }] } });
    const line = document.body.querySelector('[data-testid="ai-steps-line"]') as HTMLElement;
    line.focus();
    expect(document.activeElement).toBe(line);

    // The first step lands in the transcript: the card is one of the cards now, and the same element.
    await act(async () => releaseFirst());
    await settle();
    expect(s.getState().live).not.toBeNull();
    expect(s.getState().active!.conversation.turns.length).toBeGreaterThan(1);
    expect(line.isConnected).toBe(true);
    expect(document.activeElement).toBe(line);

    // The run ends: still the same element.
    await act(async () => {
      releaseSecond();
      await sent;
    });
    await settle();
    expect(s.getState().live).toBeNull();
    expect(document.body.querySelector('[data-testid="ai-answer-card"]')!.textContent).toContain("It stands.");
    expect(line.isConnected).toBe(true);
    expect(document.activeElement).toBe(line);
  });
});

describe("a held card after midnight (review ki-gespraech-p1-nachzug-1, B2)", () => {
  // Both nights the clock is put back or forward in Berlin: the day still turns at midnight, once.
  for (const [night, before] of [
    ["the night the clocks go back", "2026-10-24T23:58:00+02:00"],
    ["the night the clocks go forward", "2026-03-28T23:58:00+01:00"],
  ] as const) {
    it(`says the day once its day is over, drawing each card exactly once (${night})`, async () => {
      const zone = process.env.TZ;
      process.env.TZ = "Europe/Berlin";
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date(before));
      try {
        const { s, clock } = await mcpSession([turn({ text: "It stands." })]);
        clock.at = Date.parse(before);
        await show(s);
        await act(async () => void (await s.send("What does the offer say?")));
        await settle();
        const time = (id: string) => document.body.querySelector(`[data-testid="${id}"] time`)!.textContent;
        expect(time("ai-answer-card")).toBe("23:58");
        expect(time("ai-user-card")).toBe("23:58");
        draws.user = 0;
        draws.answer = 0;
        await act(async () => void vi.advanceTimersByTime(3 * 60_000));
        await settle();
        // Past midnight the time says its day too, and each card was drawn for it once.
        expect(time("ai-answer-card")).not.toBe("23:58");
        expect(time("ai-answer-card")).toContain("23:58");
        expect(time("ai-user-card")).not.toBe("23:58");
        expect(draws).toMatchObject({ user: 1, answer: 1 });
        // On through the hour the clock moves: no other day, no other drawing.
        await act(async () => void vi.advanceTimersByTime(4 * 3_600_000));
        await settle();
        expect(draws).toMatchObject({ user: 1, answer: 1 });
      } finally {
        vi.useRealTimers();
        process.env.TZ = zone;
      }
    });
  }
});

describe("what is open in a conversation (review ki-gespraech-p1-nachzug-2, N3)", () => {
  it("stays with that conversation: another one opens with its steps closed, and the first finds them open again", async () => {
    const read = (path: string) => turn({ calls: [{ id: `r-${path}`, name: "read_note", args: { path } }] });
    const { s } = await mcpSession([read("Projects/Offer.md"), turn({ text: "It stands." }), read("Projects/Plan.md"), turn({ text: "It holds." })]);
    await show(s);
    const line = () => document.body.querySelector('[data-testid="ai-steps-line"]') as HTMLElement;
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    const first = s.getState().active!.id;
    await act(async () => line().click());
    expect(line().getAttribute("aria-expanded")).toBe("true");

    await act(async () => s.newConversation());
    await settle();
    await act(async () => void (await s.send("What does the plan say?")));
    await settle();
    expect(s.getState().active!.id).not.toBe(first);
    // Its first answer has the key the first conversation's had; what was open there is not open here.
    expect(line().getAttribute("aria-expanded")).toBe("false");

    await act(async () => void (await s.open(first)));
    await settle();
    expect(line().getAttribute("aria-expanded")).toBe("true");
  });
});

describe("the end of a run (review ki-gespraech-p1-nachzug-2, N4)", () => {
  it("never shows two answer cards for one run, not for a moment", async () => {
    const { s } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })]);
    await show(s);
    const seen: number[] = [];
    const observer = new MutationObserver(() => seen.push(document.body.querySelectorAll('[data-testid="ai-answer-card"]').length));
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      await act(async () => void (await s.send("What does the offer say?")));
      await settle();
    } finally {
      observer.disconnect();
    }
    expect(s.getState().live).toBeNull();
    expect(seen.length).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBe(1);
    expect(document.body.querySelectorAll('[data-testid="ai-answer-card"]')).toHaveLength(1);
  });
});

describe("the card of a turn sent again (review ki-gespraech-p1-nachzug-2, N1 and Erneut senden)", () => {
  it("is the card the run's work then stands in: a focus in its steps line stays through its first step and its end", async () => {
    let releaseFirst: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    const first = new Promise<void>((resolve) => (releaseFirst = resolve));
    const second = new Promise<void>((resolve) => (releaseSecond = resolve));
    // The first run fails before a model answered; the turn goes again, its two requests held.
    const { s } = await mcpSession(
      [[{ type: "failed", code: "network", message: "offline" }], turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "It stands." })],
      { hold: (call) => (call === 1 ? first : call === 2 ? second : undefined) },
    );
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    expect(s.retryable()).not.toBeNull();
    let again: Promise<unknown> = Promise.resolve();
    await act(async () => {
      again = s.retryLast();
    });
    await settle();
    expect(s.getState().live).not.toBeNull();
    const live = s.getState().live!;
    await setState(s, { live: { ...live, tools: [{ id: "r0", name: "search_notes", state: "running" }] } });
    const lines = () => [...document.body.querySelectorAll('[data-testid="ai-steps-line"]')];
    expect(lines()).toHaveLength(1);
    const line = lines()[0] as HTMLElement;
    line.focus();
    expect(document.activeElement).toBe(line);

    // Its first step lands: the steps stand in the card ahead, never in the failed run's — while the run is under way
    // too (review ki-gespraech-p1-nachzug-3, F1): one answer card, the failed run's empty one not drawn.
    await act(async () => releaseFirst());
    await settle();
    expect(s.getState().live).not.toBeNull();
    expect(s.getState().active!.conversation.turns.length).toBeGreaterThan(1);
    expect(line.isConnected).toBe(true);
    expect(document.activeElement).toBe(line);
    expect(document.body.querySelectorAll('[data-testid="ai-answer-card"]')).toHaveLength(1);
    expect(line.closest('[data-testid="ai-answer-card"]')).toBe(document.body.querySelector('[data-testid="ai-answer-card"]'));

    await act(async () => {
      releaseSecond();
      await again;
    });
    await settle();
    expect(s.getState().live).toBeNull();
    expect(s.getState().active!.runs.map((run) => run.stop)).toEqual(["failed", "answered"]);
    const cards = [...document.body.querySelectorAll('[data-testid="ai-answer-card"]')];
    expect(cards.filter((card) => card.textContent?.includes("It stands."))).toHaveLength(1);
    expect(line.isConnected).toBe(true);
    expect(document.activeElement).toBe(line);
    expect(line.closest('[data-testid="ai-answer-card"]')!.textContent).toContain("It stands.");
  });
});

describe("what was open in a conversation that is gone (review ki-gespraech-p1-nachzug-3, F4 and P4)", () => {
  it("goes with it, and the open conversation keeps its own while the list does not name it", async () => {
    const read = (path: string) => turn({ calls: [{ id: `r-${path}`, name: "read_note", args: { path } }] });
    const { s } = await mcpSession([read("Projects/Offer.md"), turn({ text: "It stands." }), read("Projects/Plan.md"), turn({ text: "It holds." })]);
    await show(s);
    const line = () => document.body.querySelector('[data-testid="ai-steps-line"]') as HTMLElement;
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    const first = s.getState().active!.id;
    await act(async () => line().click());
    expect(line().getAttribute("aria-expanded")).toBe("true");

    // A list that does not name the open conversation (a listing that failed, one not listed yet): it keeps its own.
    const before = s.getState().summaries;
    await setState(s, { summaries: [] });
    await settle();
    expect(line().getAttribute("aria-expanded")).toBe("true");
    await setState(s, { summaries: before });

    await act(async () => s.newConversation());
    await settle();
    await act(async () => void (await s.send("What does the plan say?")));
    await settle();
    const listed = s.getState().summaries;
    expect(listed.some((summary) => summary.id === first)).toBe(true);
    // The first conversation leaves the list while another is open: what was open in it goes.
    await setState(s, { summaries: listed.filter((summary) => summary.id !== first) });
    await settle();
    await setState(s, { summaries: listed });
    await act(async () => void (await s.open(first)));
    await settle();
    expect(line().getAttribute("aria-expanded")).toBe("false");
  });
});

describe("the steps line of a run that reads one note at a time (review ki-gespraech-p1-nachzug-3, P5; nachzug-4, b)", () => {
  it("names a read of several notes that has not answered as its run started it", async () => {
    const { s } = await mcpSession([turn({ text: "It stands." })]);
    await show(s);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    const record = s.getState().active!;
    // The run under way has called read_notes, and the call has not answered yet.
    const calling = { role: "assistant", parts: [{ type: "tool_call", id: "rn", name: "read_notes", args: { paths: ["Projects/Offer.md", "Projects/Plan.md"] } }] };
    const userTurn = record.conversation.turns.length;
    const active = { ...record, conversation: { ...record.conversation, turns: [...record.conversation.turns, { role: "user", parts: [{ type: "text", text: "And the plan?" }] }, calling] } };
    // As the run started the call (`LiveRun.tools`): the read of one note it is, or the name the model called it by.
    // Or as its turn says the run will start it (`LiveRun.named`), before it starts it.
    const steps = async (startedAs: string | null, namedAs?: string) => {
      await setState(s, { active, live: { conversationId: record.id, text: "", tools: startedAs ? [{ id: "rn", name: startedAs, state: "running" }] : [], ...(namedAs ? { named: [{ id: "rn", name: namedAs }] } : {}), steps: 1, userTurn } });
      await settle();
      const lines = [...document.body.querySelectorAll('[data-testid="ai-steps-line"]')] as HTMLElement[];
      const last = lines[lines.length - 1]!;
      if (last.getAttribute("aria-expanded") !== "true") await act(async () => last.click());
      const drawn = [...document.body.querySelectorAll(".pv-ai-step")].map((step) => step.textContent ?? "");
      return drawn[drawn.length - 1];
    };
    expect(await steps("read_note")).toContain("Reading a note");
    expect(await steps("read_notes")).toContain("Reading several notes");
    expect(await steps(null)).toContain("Reading several notes");
    expect(await steps(null, "read_note")).toContain("Reading a note");
    await setState(s, { live: null, active: record });
  });
});
