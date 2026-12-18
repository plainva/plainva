import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_RUN_LIMITS, readConversationRecord } from "@plainva/core/ai";
import { answeringOf, THREAD_REPLY_LIMITS, transcriptOf, turnCards, turnMayGoAgain } from "@plainva/ui/ai";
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

describe("the name of a step, while its run goes and once it is stored (review ki-gespraech-p1-nachzug-4, b)", () => {
  const NOTES = { "A.md": "# A\n\nAlpha note.\n", "B.md": "# B\n\nBeta note.\n" };
  const windowed = { providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string };
  type Session = Awaited<ReturnType<typeof memorySession>>["s"];
  /** Every name each step is drawn with while the run goes, read as the view reads it (`AiConversation`). */
  const drawn = (s: Session) => {
    const names = new Map<string, Set<string>>();
    const stop = s.subscribe(() => {
      const { active, live } = s.getState();
      if (!active) return;
      const own = live && live.conversationId === active.id ? live : null;
      const underWay = own && !own.stored ? (own.userTurn ?? null) : null;
      for (const item of transcriptOf(active, { ...(underWay === null ? {} : { underWay }), ...(own ? { started: [...(own.named ?? []), ...own.tools] } : {}) }))
        if (item.kind === "steps") for (const step of item.steps) names.set(step.id, new Set([...(names.get(step.id) ?? []), step.name]));
    });
    return { names, stop };
  };
  /** The names of the steps once the conversation is opened again: as it is stored. */
  const storedNames = async (s: Session) => {
    const id = s.getState().active!.id;
    s.newConversation();
    await s.open(id);
    return new Map(transcriptOf(s.getState().active!).flatMap((item) => (item.kind === "steps" ? item.steps.map((step) => [step.id, `${step.name}:${step.state}`] as const) : [])));
  };
  const readBoth = turn({ calls: [{ id: "rn", name: "read_notes", args: { paths: ["A.md", "B.md"] } }] });

  it("is the one the model called it by, live and stored, where the run does not offer the tool it called", async () => {
    expect.hasAssertions();
    // A thread reply at a stated window reads one note at a time and is not offered read_notes; the model calls it anyway.
    const { s, fake } = await memorySession([readBoth, turn({ text: "A says alpha." })], memoryVault(NOTES), windowed);
    const watch = drawn(s);
    await s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: null, thread: [], question: "What do A and B say?" });
    watch.stop();
    expect(JSON.stringify(fake.sent[0]!.body)).not.toContain('"read_notes"');
    expect(watch.names.get("rn")).toEqual(new Set(["read_notes"]));
    expect((await storedNames(s)).get("rn")).toBe("read_notes:failed");
  });

  it("is the one it is stored with, live and stored, in a run sent again", async () => {
    expect.hasAssertions();
    const failed = [{ type: "failed" as const, code: "network", message: "offline" }];
    const { s } = await memorySession([failed, readBoth, turn({ text: "Alpha and beta." })], memoryVault(NOTES), windowed);
    expect((await s.send("What do A and B say?"))?.kind).toBe("failed");
    const watch = drawn(s);
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "answered" }));
    watch.stop();
    expect(watch.names.get("rn")).toEqual(new Set(["read_notes"]));
    expect((await storedNames(s)).get("rn")).toBe("read_notes:done");
  });

  it("is the read of one note from the turn that calls it, live and stored, in a door's turn sent again at a window stated since (nachzug-5, F3)", async () => {
    expect.hasAssertions();
    // A thread reply made where no window was stated carries read_notes; the model's window is stated before "Send
    // again", which runs as the door went: it does not answer at the window, so read_notes reads the first note only.
    const failed = [{ type: "failed" as const, code: "network", message: "offline" }];
    const { s, fake } = await memorySession([failed, readBoth, turn({ text: "A says alpha." })], memoryVault(NOTES), CLOUD);
    expect((await s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: null, thread: [], question: "What do A and B say?" })).kind).toBe("refused");
    const inner = s as unknown as { set: (patch: unknown) => void };
    const settings = s.getState().settings;
    inner.set({ settings: { ...settings, profiles: { ...settings.profiles, balanced: windowed } } });
    const watch = drawn(s);
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "answered" }));
    watch.stop();
    expect(JSON.stringify(fake.sent[1]!.body)).toContain('"read_notes"');
    // Named as it runs from the moment its turn stands, while it waits for its start too: never "several notes".
    expect(watch.names.get("rn")).toEqual(new Set(["read_note"]));
    expect((await storedNames(s)).get("rn")).toBe("read_note:done");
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
    expect(answeringOf(null)).toEqual({ answerAtLimit: true, answerAtWindow: true });
    expect(answeringOf("door")).toEqual({});
    expect(answeringOf("detached")).toEqual({});
    expect(answeringOf("routine")).toEqual({});
  });
});

describe("\"Send again\" of a turn a door started (review ki-gespraech-p1-nachzug-4, a)", () => {
  const NOTES = { "A.md": "# A\n\nAlpha note.\n" };
  const failed = [{ type: "failed" as const, code: "network", message: "offline" }];
  const bodyOf = (spec: { body?: unknown }) => (typeof spec.body === "string" ? JSON.parse(spec.body) : spec.body) as Record<string, unknown>;
  const search = (i: number) => turn({ calls: [{ id: `r${i}`, name: "search_vault", args: { query: `q${i}` } }] });
  const script = () => [failed, ...Array.from({ length: 12 }, (_, i) => search(i)), turn({ text: "From what I read." })];
  type Session = Awaited<ReturnType<typeof memorySession>>["s"];
  const reopen = async (s: Session) => {
    const id = s.getState().active!.id;
    s.newConversation();
    await s.open(id);
  };

  it("runs within the door's limits and ends at them as the door does, also once the conversation is opened again", async () => {
    expect.hasAssertions();
    const { s, fake } = await memorySession(script(), memoryVault(NOTES), CLOUD);
    expect((await s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: null, thread: [], question: "What does A say?" })).kind).not.toBe("answered");
    expect(s.getState().active!.runs.map((run) => [run.stop, run.origin, run.limits])).toEqual([["failed", "door", THREAD_REPLY_LIMITS]]);
    await reopen(s);
    expect(await s.retryLast()).toEqual({ kind: "limit", which: "maxSteps" });
    // The failed request and the door's six steps; no request for an answer from what was read, as the door's own run.
    expect(fake.sent.length).toBe(1 + THREAD_REPLY_LIMITS.maxSteps);
    expect(fake.sent.every((spec) => bodyOf(spec).tool_choice === undefined)).toBe(true);
    expect(s.getState().active!.runs.map((run) => [run.stop, run.origin, run.limits])).toEqual([
      ["failed", "door", THREAD_REPLY_LIMITS],
      ["limit", "door", THREAD_REPLY_LIMITS],
    ]);
  });

  it("goes as it always did where the record does not say how the turn went: stored before it was kept", async () => {
    expect.hasAssertions();
    const { s, fake } = await memorySession(script(), memoryVault(NOTES), CLOUD);
    await s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: null, thread: [], question: "What does A say?" });
    const inner = s as unknown as { set: (patch: unknown) => void };
    const active = s.getState().active!;
    inner.set({ active: { ...active, runs: active.runs.map(({ origin: _origin, limits: _limits, ...run }) => run) } });
    expect(await s.retryLast()).toEqual({ kind: "limit", which: "maxSteps" });
    // The default twelve steps and the request for an answer, as "Send again" went before the record kept either.
    expect(fake.sent.length).toBe(1 + 12 + 1);
    expect(bodyOf(fake.sent[fake.sent.length - 1]!).tool_choice).toEqual({ type: "none" });
    const runs = s.getState().active!.runs;
    expect(runs[runs.length - 1]).not.toHaveProperty("origin");
  });

  it("keeps nothing of the kind for the conversation with the user: its runs have no origin, and the default limits are none", async () => {
    expect.hasAssertions();
    const { s } = await memorySession([failed, turn({ text: "Alpha." })], memoryVault(NOTES), CLOUD);
    await s.send("What does A say?");
    await s.retryLast();
    const runs = s.getState().active!.runs;
    expect(runs.map((run) => run.stop)).toEqual(["failed", "answered"]);
    for (const run of runs) {
      expect(run).not.toHaveProperty("origin");
      expect(run).not.toHaveProperty("limits");
    }
  });
});

describe("the limits a record keeps for \"Send again\" (review ki-gespraech-p1-nachzug-5, F2 and F5)", () => {
  /** A run's limits as a record on the device holds them, read back as the session reads every record. */
  const readBack = async (limits: unknown) => {
    const { s } = await memorySession([[{ type: "failed", code: "network", message: "offline" }]], memoryVault({}), CLOUD);
    await s.send("Q");
    const raw = JSON.parse(JSON.stringify(s.getState().active)) as { runs: Record<string, unknown>[] };
    raw.runs[0]!.limits = limits;
    return readConversationRecord(raw)?.runs[0]?.limits ?? null;
  };

  it("are kept to the default ones at most: no turn sent again runs with more than the conversation with the user", async () => {
    expect.hasAssertions();
    expect(await readBack({ maxSteps: 1_000_000, maxToolCalls: 1_000_000, maxOutputTokens: 1_000_000_000 })).toEqual(DEFAULT_RUN_LIMITS);
    expect(await readBack({ maxSteps: 6, maxToolCalls: 1_000, maxOutputTokens: 4_000 })).toEqual({ maxSteps: 6, maxToolCalls: DEFAULT_RUN_LIMITS.maxToolCalls, maxOutputTokens: 4_000 });
    expect(await readBack(THREAD_REPLY_LIMITS)).toEqual(THREAD_REPLY_LIMITS);
  });

  it("are read whole or not at all, from one step, no tool call and one token of output up", async () => {
    expect.hasAssertions();
    expect(await readBack({ maxSteps: 1, maxToolCalls: 0, maxOutputTokens: 1 })).toEqual({ maxSteps: 1, maxToolCalls: 0, maxOutputTokens: 1 });
    expect(await readBack({ maxSteps: 0, maxToolCalls: 0, maxOutputTokens: 1 })).toBeNull();
    expect(await readBack({ maxSteps: 1, maxToolCalls: -1, maxOutputTokens: 1 })).toBeNull();
    expect(await readBack({ maxSteps: 1, maxToolCalls: 0, maxOutputTokens: 0 })).toBeNull();
    expect(await readBack({ maxSteps: 6 })).toBeNull();
    expect(await readBack({ maxSteps: 6.5, maxToolCalls: 8, maxOutputTokens: 4_000 })).toBeNull();
  });
});
