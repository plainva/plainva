// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { AiConversation, AiSessionContext, COPIED_MS, type AiDress, type AiSession } from "@plainva/ui/ai";
import { mcpSession, NOTES, turn } from "./mcpSessionHarness";

/**
 * The conversation as cards (plan KI-Gespräch, package 1, direction 2 of the mockup KI_Gespraech_2026-12-07): the
 * user's message and each answer a card with a head, the steps in one line that opens to the list, the sources as
 * chips that open their notes, the actions as icons with copy first — in every dress of the one component. The phone's
 * twin with its own session: apps/mobile/src/aiTurnCards.test.tsx.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(async () => {
  await i18n.changeLanguage("en");
  for (let i = 1; i <= 7; i++) NOTES[`P/N${i}.md`] = `# N${i}\n\nText ${i}.`;
  NOTES["P/Outline.md"] = "# Outline\n\n## A\n\nThe body the outline does not give.\n\n## B\n";
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = async () => {
  await act(async () => {
    for (let turns = 0; turns < 12; turns++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const q = (id: string) => document.body.querySelector(`[data-testid="${id}"]`);
const all = (id: string) => Array.from(document.body.querySelectorAll(`[data-testid="${id}"]`));
const text = (el: Element | null | undefined) => el?.textContent ?? "";
const click = async (el: Element | null | undefined) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
};

async function show(session: AiSession, dress: AiDress, onOpenNote: (target: string) => void = () => undefined): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AiSessionContext.Provider value={session}>
        <AiConversation dress={dress} activeNote={null} onOpenNote={onOpenNote} onOpenUrl={() => undefined} onOpenSettings={() => undefined} />
      </AiSessionContext.Provider>,
    );
  });
  return host;
}

/** A run that reads the offer, searches once and answers with a heading, code and a table. */
const ANSWER = "## Offer\n\nThe rate stands.\n\n```js\nconst rate = 1800;\n```\n\n| Item | Days |\n|---|---:|\n| Design | 3 |\n| Build | 12 |";
const reading = () => [
  turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }, { id: "s1", name: "search_vault", args: { query: "rate" } }] }),
  turn({ text: ANSWER }),
];

describe.each<AiDress>(["dock", "window", "tab", "sheet", "screen"])("a turn as cards in the %s", (dress) => {
  it("draws the message and the answer as cards with a head, the steps in one line, the sources and the actions", async () => {
    const { s } = await mcpSession(reading());
    await show(s, dress);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    // The user's card: "You" in its head, the words below.
    const mine = all("ai-user-card");
    expect(mine).toHaveLength(1);
    expect(text(mine[0]!.querySelector(".pv-ai-cardhead"))).toContain("You");
    expect(text(mine[0])).toContain("What does the offer say?");
    // The answer's card: "Plainva AI" and the profile in its head.
    const cards = all("ai-answer-card");
    expect(cards).toHaveLength(1);
    const head = cards[0]!.querySelector(".pv-ai-cardhead")!;
    expect(text(head)).toContain("Plainva AI");
    expect(text(head)).toContain("Balanced");
    // The steps in one line; opened, the list they always were.
    const line = q("ai-steps-line")!;
    expect(text(line)).toBe("1 note read · 1 search");
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(cards[0]!.querySelector(".pv-ai-steps")).toBeNull();
    await click(line);
    expect(q("ai-steps-line")!.getAttribute("aria-expanded")).toBe("true");
    expect(cards[0]!.querySelectorAll(".pv-ai-step")).toHaveLength(2);
    // A heading with a size of its own.
    expect(cards[0]!.querySelector(".pv-ai-heading--lg")?.textContent).toBe("Offer");
    // The sources: the note the tool read whole, by name.
    expect(all("ai-source").map(text)).toEqual(["Offer"]);
    // The actions: copy first, as icons named for a screen reader.
    const actions = Array.from(q("ai-run-actions")!.querySelectorAll("button"));
    // (Keep as a note needs a shell that can write the note; this session has none.)
    expect(actions.map((b) => b.getAttribute("data-testid"))).toEqual(["ai-copy", "ai-run-more"]);
    for (const action of actions) expect(action.getAttribute("aria-label")).toBeTruthy();
  });
});

describe("the parts of an answer card", () => {
  it("opens the note of a source chip", async () => {
    const opened = vi.fn();
    const { s } = await mcpSession(reading());
    await show(s, "dock", opened);
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    await click(q("ai-source"));
    expect(opened).toHaveBeenCalledWith("Projects/Offer.md");
  });

  it("copies code and the table as Markdown, each with a check that goes again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText }, onLine: true });
    const { s } = await mcpSession(reading());
    await show(s, "window");
    await act(async () => void (await s.send("What does the offer say?")));
    await settle();
    expect(text(q("ai-code")!.querySelector(".pv-ai-codelang"))).toBe("js");
    await click(q("ai-code-copy"));
    expect(writeText).toHaveBeenLastCalledWith("const rate = 1800;");
    expect(q("ai-code-copy")!.getAttribute("aria-label")).toBe("Copied");
    // A screen reader hears it once.
    expect(text(q("ai-code-copy")!.nextElementSibling)).toBe("Copied");
    await act(async () => void vi.advanceTimersByTime(COPIED_MS + 10));
    expect(q("ai-code-copy")!.getAttribute("aria-label")).toBe("Copy code");
    expect(text(q("ai-table")!.querySelector(".pv-ai-tablefoot"))).toContain("2 rows");
    // The column the delimiter row aligns right stands right.
    expect(q("ai-table")!.querySelectorAll(".pv-ai-cell--right")).toHaveLength(3);
    await click(q("ai-table-copy"));
    expect(writeText).toHaveBeenLastCalledWith("| Item | Days |\n|---|---:|\n| Design | 3 |\n| Build | 12 |");
  });

  it("puts every answer's actions under it, not only the last one's", async () => {
    const { s } = await mcpSession([turn({ text: "First." }), turn({ text: "Second." })]);
    await show(s, "dock");
    await act(async () => void (await s.send("One?")));
    await settle();
    await act(async () => void (await s.send("Two?")));
    await settle();
    expect(all("ai-answer-card")).toHaveLength(2);
    expect(all("ai-copy")).toHaveLength(2);
    expect(all("ai-run-more")).toHaveLength(2);
  });

  it("names the provider in the head of an answer that came from another than the marking line names", async () => {
    const { s } = await mcpSession([turn({ text: "From Anthropic." })], { profiles: { balanced: { providerId: "anthropic", model: "m-1" }, local: { providerId: "ollama", model: "granite" } } });
    await show(s, "tab");
    await act(async () => void (await s.send("Hello?")));
    await settle();
    expect(text(q("ai-card-by"))).toBe("Balanced");
    await act(async () => void (await s.setChoice({ providerId: "ollama", model: "granite" })));
    await settle();
    expect(text(q("ai-card-by"))).toBe("Balanced · Anthropic");
  });

  it("draws a failure as a card that names who failed, with the way on", async () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: true });
    const { s } = await mcpSession([[{ type: "httpError", status: 401, body: "" }]] as never);
    await show(s, "screen");
    await act(async () => void (await s.send("What is the offer?")));
    await settle();
    const card = q("ai-error-card")!;
    expect(card.getAttribute("role")).toBe("alert");
    expect(text(card.querySelector(".pv-ai-cardhead"))).toBe("Provider");
    expect(card.querySelector('[data-testid="ai-notice-fix"]')).not.toBeNull();
    // Nothing came back: no answer card stands over the failure (review ki-chat-1-turn-1, rule 4).
    expect(all("ai-answer-card")).toHaveLength(0);
  });
});

/** Review ki-chat-1-turn-1, rules 4 and 7–10. */
describe("what a card says it rests on, and what it copies", () => {
  it("takes a lone outline for one step and names no note it never gave the model (rule 7)", async () => {
    const { s } = await mcpSession([turn({ calls: [{ id: "o1", name: "get_outline", args: { path: "P/Outline.md" } }] }), turn({ text: "It has two sections." })]);
    await show(s, "dock");
    await act(async () => void (await s.send("What sections?")));
    await settle();
    // The gate saw the note's text; the model got its headings.
    expect(s.getState().active!.runs[s.getState().active!.runs.length - 1]!.readHashes?.map((read) => read.path)).toEqual(["P/Outline.md"]);
    expect(text(q("ai-steps-line"))).toBe("1 step");
    expect(all("ai-source")).toHaveLength(0);
  });

  it("names its sources by their titles, folds the rest behind \"+N\" and back (rules 7 and 9)", async () => {
    const paths = [1, 2, 3, 4, 5, 6, 7].map((i) => `P/N${i}.md`);
    const { s } = await mcpSession([turn({ calls: [{ id: "m1", name: "read_notes", args: { paths } }] }), turn({ text: "All read." })]);
    await show(s, "dock");
    await act(async () => void (await s.send("Read them all")));
    await settle();
    expect(text(q("ai-steps-line"))).toBe("7 notes read");
    expect(all("ai-source").map(text)).toEqual(["N1", "N2", "N3", "N4", "N5"]);
    // A chip's name is what it reads, never its path.
    for (const chip of all("ai-source")) expect(chip.getAttribute("aria-label")).toBeNull();
    const more = q("ai-sources-more")!;
    expect(text(more)).toBe("+2");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.getAttribute("aria-label")).toBe("Sources of this answer: +2");
    await click(more);
    expect(all("ai-source")).toHaveLength(7);
    expect(q("ai-sources-more")!.getAttribute("aria-expanded")).toBe("true");
    expect(text(q("ai-sources-more"))).toBe("Less");
    await click(q("ai-sources-more"));
    expect(all("ai-source")).toHaveLength(5);
    expect(q("ai-sources-more")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("says at the end of the chips that the run read more than its record keeps (rule 10)", async () => {
    const paths = [1, 2, 3, 4, 5, 6, 7].map((i) => `P/N${i}.md`);
    const { s } = await mcpSession([turn({ calls: [{ id: "m1", name: "read_notes", args: { paths } }] }), turn({ text: "All read." }), turn({ text: "Short." })]);
    await act(async () => void (await s.send("Read them all")));
    await settle();
    // A record that read past its bound, as a run over 200 notes keeps it.
    s.getState().active!.runs[s.getState().active!.runs.length - 1]!.readUnhashed = true;
    await show(s, "dock");
    await settle();
    // Folded, the hint waits for the whole list; at its end once opened.
    expect(q("ai-sources-beyond")).toBeNull();
    await click(q("ai-sources-more"));
    const beyond = q("ai-sources-beyond")!;
    expect(text(beyond)).toBe(i18n.t("ai.snapshot.readBeyond"));
    expect(beyond.parentElement!.lastElementChild).toBe(beyond);
  });

  it("copies every part of the words it shows: text, a tool, text (rule 8)", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText }, onLine: true });
    const { s } = await mcpSession([turn({ text: "First part.", calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), turn({ text: "Second part." })]);
    await show(s, "dock");
    await act(async () => void (await s.send("Both?")));
    await settle();
    expect(all("ai-answer-card")).toHaveLength(1);
    await click(q("ai-copy"));
    expect(writeText).toHaveBeenLastCalledWith("First part.\n\nSecond part.");
  });
});
