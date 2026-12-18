import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { answeringOf, transcriptOf, turnCards, turnMayGoAgain } from "@plainva/ui/ai";
import { CLOUD, mcpSession, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault } from "./memorySessionHarness";

/**
 * A second run of the same user turn is "Send again" in place, and nothing else (review ki-gespraech-p1-nachzug-2).
 * The cards rest on that: `transcriptOf` ends a run that went again right at its turn, because "Send again" is only
 * offered while the turn is the conversation's last — the run before it wrote nothing. A run record does not say
 * which turns it wrote, so the rule is held here, where it would have to be broken: on the source (the one place a
 * run is given a turn that is not new, and the one caller that asks for it) and in the session.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..", "..");
const read = (...parts: string[]) => readFileSync(join(repo, ...parts), "utf8");
/** Code without its comments: a rule that prose can satisfy or break is none. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const session = code(read("packages", "ui", "src", "ai", "aiSession.ts"));
/** The body of a method of the session, up to the next member. */
const body = (head: string) => {
  const start = session.indexOf(head);
  expect(start).toBeGreaterThan(-1);
  const rest = session.slice(start + head.length);
  const end = rest.search(/\n {2}(?:async |private |public |get |set |static )?[a-zA-Z]+\(/);
  return rest.slice(0, end === -1 ? undefined : end);
};

describe("a second run of a user turn", () => {
  it("is given a turn that is not new in one place only: the turn that is sent again", () => {
    const given = session.match(/const userTurn = [^;]+;/g) ?? [];
    expect(given).toEqual(["const userTurn = retry ? retry.userTurn : record.conversation.turns.length;"]);
  });

  it("is asked for by \"Send again\" alone, and only while the turn is the conversation's last", () => {
    // Every place that hands a turn to go again: the method behind "Send again", and the step that passes it on.
    const asks = session.match(/retry: \{ userTurn: [a-zA-Z.]+/g) ?? [];
    expect(asks).toEqual(["retry: { userTurn: last.userTurn", "retry: { userTurn: retry.userTurn"]);
    const again = body("async retryLast(");
    expect(again).toContain("retry: { userTurn: last.userTurn");
    expect(again).toContain("const last = this.retryable(record);");
    const passOn = session.indexOf("retry: { userTurn: retry.userTurn");
    expect(session.lastIndexOf("private async runMessage(", passOn)).toBeGreaterThan(session.lastIndexOf("async retryLast(", passOn));
    // The turn may go again only while it is the last one, and the user's own.
    const rule = body("retryable(record: ConversationRecord | null = this.state.active)");
    expect(rule).toContain("turnMayGoAgain(record, last.userTurn)");
  });

  it("is not made after a failed run that wrote a turn: that run keeps its turn, and nothing goes again", async () => {
    expect.hasAssertions();
    const { s, fake } = await mcpSession([turn({ calls: [{ id: "r1", name: "read_note", args: { path: "Projects/Offer.md" } }] }), [{ type: "failed", code: "network", message: "offline" }]]);
    const first = await s.send("What does the offer say?");
    expect(first?.kind).toBe("failed");
    const record = s.getState().active!;
    expect(record.conversation.turns.length).toBeGreaterThan(1);
    expect(s.retryable()).toBeNull();
    expect(await s.retryLast()).toBeNull();
    expect(s.getState().active!.runs).toHaveLength(1);
    expect(fake.sent).toHaveLength(2);
  });

  it("is refused where it is made, whoever asks for it, once the turn is no longer the conversation's last (nachzug-3, F2)", async () => {
    expect.hasAssertions();
    const { s, fake } = await mcpSession([turn({ text: "In the folder." })]);
    expect((await s.send("Where is the offer?"))?.kind).toBe("answered");
    const record = s.getState().active!;
    expect(turnMayGoAgain(record, 0)).toBe(false);
    // The private way in, as a later caller would take it: past `retryable`, straight to where a run is made.
    const inner = s as unknown as { vault: unknown; runMessage: (...args: unknown[]) => Promise<unknown> };
    const again = await inner.runMessage("Where is the offer?", inner.vault, { providerId: record.providerId, model: record.model }, { retry: { userTurn: 0, withoutImages: false, of: record.runs[0] } });
    expect(again).toBeNull();
    expect(s.getState().active!.runs).toHaveLength(1);
    expect(fake.sent).toHaveLength(1);
  });

  it("is allowed for the conversation's last turn while it is the user's own and no tool's answer", () => {
    const record = (turns: { role: "user" | "assistant"; parts: unknown[] }[]) => ({ conversation: { turns } }) as never;
    const asked = { role: "user" as const, parts: [{ type: "text", text: "Q" }] };
    expect(turnMayGoAgain(record([asked]), 0)).toBe(true);
    expect(turnMayGoAgain(record([asked, { role: "assistant", parts: [{ type: "text", text: "A" }] }]), 0)).toBe(false);
    expect(turnMayGoAgain(record([asked, { role: "assistant", parts: [] }, asked]), 0)).toBe(false);
    expect(turnMayGoAgain(record([asked, { role: "assistant", parts: [{ type: "tool_call", id: "c", name: "x", args: {} }] }, { role: "user", parts: [{ type: "tool_result", callId: "c", content: "r" }] }]), 2)).toBe(false);
    expect(turnMayGoAgain(record([]), 0)).toBe(false);
  });
});

describe("a run that reads one note at a time (review ki-gespraech-p1-nachzug-3, F5)", () => {
  const NOTES = { "Projects/Offer.md": "# Offer\n\nFor Northwind, 1,800 euros a day.\n" };
  const windowed = { providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string };
  const seen = (s: { subscribe: (listener: () => void) => () => void; getState: () => { live: { oneAtATime?: true } | null } }) => {
    const marks: (boolean | null)[] = [];
    const stop = s.subscribe(() => {
      const live = s.getState().live;
      marks.push(live ? live.oneAtATime === true : null);
    });
    return { marks: () => marks.filter((mark): mark is boolean => mark !== null), stop };
  };

  it("is said so by the run under way: a door at a stated window is, the conversation with the user is not", async () => {
    expect.hasAssertions();
    const { s } = await memorySession([turn({ text: "It renews." }), turn({ text: "It renews." })], memoryVault(NOTES), windowed);
    const door = seen(s as never);
    await s.replyInThread({ path: "Projects/Offer.md", rootCommentId: "n1", quote: null, thread: [], question: "Does it renew?" });
    door.stop();
    expect(door.marks().length).toBeGreaterThan(0);
    expect(new Set(door.marks())).toEqual(new Set([true]));

    const chat = seen(s as never);
    await s.send("Does it renew?");
    chat.stop();
    expect(chat.marks().length).toBeGreaterThan(0);
    expect(new Set(chat.marks())).toEqual(new Set([false]));
  });
});

describe("what a run answers at (review ki-gespraech-p1-nachzug-3, M1)", () => {
  const NOTES = { "Projects/Offer.md": "# Offer\n\nFor Northwind, 1,800 euros a day.\n" };
  const windowed = { providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string };

  it("is the same for \"Send again\" of a turn as for its first send: at its limit and at a stated window", async () => {
    expect.hasAssertions();
    const { s } = await memorySession([[{ type: "failed", code: "network", message: "offline" }], turn({ text: "1,800 euros a day." })], memoryVault(NOTES), windowed);
    // What each run of the conversation is made with, as the session hands it on.
    const inner = s as unknown as { execute: (input: { answerAtLimit?: boolean; answerAtWindow?: boolean; retry?: unknown }) => Promise<unknown> };
    const execute = inner.execute.bind(s);
    const made: { again: boolean; limit: boolean; window: boolean }[] = [];
    inner.execute = (input) => {
      made.push({ again: Boolean(input.retry), limit: input.answerAtLimit === true, window: input.answerAtWindow === true });
      return execute(input);
    };
    expect((await s.send("What does the offer cost?"))?.kind).toBe("failed");
    expect(s.retryable()).not.toBeNull();
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "answered" }));
    expect(made).toEqual([
      { again: false, limit: true, window: true },
      { again: true, limit: true, window: true },
    ]);
  });

  // What "Send again" answers at, read where it shows: in the requests the provider gets and on the cards
  // (review ki-gespraech-p1-nachzug-4, F1). A run that is not handed on what it answers at sends one request less
  // at its limit and reads only the first note at a window, whatever the session says it asked for.
  const failed = [{ type: "failed" as const, code: "network", message: "offline" }];
  const NOTE_SET = { "A.md": "# A\n\nAlpha note.\n", "B.md": "# B\n\nBeta note.\n", "C.md": "# C\n\nGamma note.\n" };
  const bodyOf = (spec: { body?: unknown }) => (typeof spec.body === "string" ? JSON.parse(spec.body) : spec.body) as Record<string, unknown>;
  type Session = Awaited<ReturnType<typeof memorySession>>["s"];
  const cardsOf = (record: NonNullable<ReturnType<Session["getState"]>["active"]>) =>
    turnCards(transcriptOf(record)).map((card) =>
      card.kind === "user" ? "user" : `${card.run ? card.run.stop : "no run"}:${card.steps.map((step) => step.name).join(",")}:${card.answers.map((answer) => answer.text).join("|")}`,
    );
  const reopened = async (s: Session) => {
    const id = s.getState().active!.id;
    s.newConversation();
    await s.open(id);
    return s.getState().active!;
  };

  it("shows in what \"Send again\" asks and answers at its limit: the answer request, and the answer under its own card", async () => {
    expect.hasAssertions();
    const search = (i: number) => turn({ calls: [{ id: `r${i}`, name: "search_vault", args: { query: `q${i}` } }] });
    const { s, fake } = await memorySession([failed, ...Array.from({ length: 12 }, (_, i) => search(i)), turn({ text: "From what I read: alpha." }), turn({ text: "NEVER ASKED" })], memoryVault(NOTE_SET), CLOUD);
    expect((await s.send("What does A say?"))?.kind).toBe("failed");
    expect(await s.retryLast()).toEqual({ kind: "limit", which: "maxSteps" });
    // The failed request, twelve tool steps, and the request for an answer from what was read, which offers no tool.
    expect(fake.sent.length).toBe(14);
    expect(bodyOf(fake.sent[13]!).tool_choice).toEqual({ type: "none" });
    expect(fake.sent.slice(1, 13).every((spec) => bodyOf(spec).tool_choice === undefined)).toBe(true);
    const searches = Array.from({ length: 12 }, () => "search_vault").join(",");
    const cards = ["user", "failed::", `limit:${searches}:From what I read: alpha.`];
    expect(cardsOf(s.getState().active!)).toEqual(cards);
    expect(cardsOf(await reopened(s))).toEqual(cards);
  });

  it("shows in what \"Send again\" reads at a stated window: every note asked for, in one step", async () => {
    expect.hasAssertions();
    const windowedModel = { providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string };
    const { s } = await memorySession([failed, turn({ calls: [{ id: "rn1", name: "read_notes", args: { paths: ["A.md", "B.md", "C.md"] } }] }), turn({ text: "Alpha, beta, gamma." })], memoryVault(NOTE_SET), windowedModel);
    expect((await s.send("What do A, B and C say?"))?.kind).toBe("failed");
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "answered" }));
    const results = s.getState().active!.conversation.turns.flatMap((t) => t.parts.filter((part) => part.type === "tool_result")) as { firstOnly?: boolean; sources?: string[] }[];
    expect(results.map((result) => ({ firstOnly: result.firstOnly === true, sources: result.sources }))).toEqual([{ firstOnly: false, sources: ["A.md", "B.md", "C.md"] }]);
    const cards = ["user", "failed::", "answered:read_notes:Alpha, beta, gamma."];
    expect(cardsOf(s.getState().active!)).toEqual(cards);
    expect(cardsOf(await reopened(s))).toEqual(cards);
  });

  it("is nothing for a door, a thread reply, a routine or a regression run", () => {
    expect(answeringOf({ door: false, detached: false, routine: false })).toEqual({ answerAtLimit: true, answerAtWindow: true });
    expect(answeringOf({ door: true, detached: false, routine: false })).toEqual({});
    expect(answeringOf({ door: false, detached: true, routine: false })).toEqual({});
    expect(answeringOf({ door: false, detached: false, routine: true })).toEqual({});
  });

  it("is given to every run of a conversation from one place", () => {
    // Both runs a conversation makes — a new turn and a turn sent again — take what they answer at from `answeringOf`.
    const run = body("private async runMessage(");
    expect(run.match(/this\.execute\(/g)).toHaveLength(2);
    expect(run.match(/\.\.\.answering,/g)).toHaveLength(2);
    expect(run).not.toMatch(/answerAtLimit|answerAtWindow: true/);
  });
});
