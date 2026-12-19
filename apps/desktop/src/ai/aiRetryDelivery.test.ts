/**
 * "Send again" of a thread's or a selection's turn lays its answer where the turn's first send would have (plan
 * ki-erneut-senden-in-den-faden, decision "A, in den Faden"): into the thread, or as a suggestion into the note —
 * only where that place is provably still the one the question was asked at. Else the answer stays in the
 * conversation, and the line under it says why. Measured at the outcome: what was posted where, the suggestions laid
 * down, and what the run keeps, live and after the conversation is opened again from the history.
 */
import { readConversationRecord, type RunMeta } from "@plainva/core/ai";
import type { WorkspaceCommentRecord } from "@plainva/core/workspace";
import { describe, expect, it } from "vitest";
import { threadReplyRequest, type AiSession } from "@plainva/ui/ai";
import { CLOUD, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault, type MemoryVault } from "./memorySessionHarness";

const FAILED = [{ type: "failed" as const, code: "network", message: "offline" }];
const PASSAGE = "the contract renews itself";
const NOTE = `# A\n\nWe agreed: ${PASSAGE}.\n`;
const ANSWER = "Yes, every year.";

type Inner = { vault: Record<string, unknown> };
const inner = (s: AiSession) => s as unknown as Inner;

function remark(commentId: string, over: Partial<WorkspaceCommentRecord> = {}): WorkspaceCommentRecord {
  return {
    commentId, targetObjectId: "A.md", parentCommentId: null, authorMemberId: "me", authorDeviceId: "me", body: "-", anchor: null,
    createdAt: "2026-10-09T09:00:00.000Z", suggestion: null, resolvedCommentId: null, resolvedAt: null, ...over,
  } as WorkspaceCommentRecord;
}

/** The thread at question time: Anna's remark, and the user's question under it. */
const ROOT = remark("r1", { body: "Does it renew?", authorMemberId: "anna" });
const QUESTION = remark("q1", { parentCommentId: "r1", body: "@AI does it?" });

/** The last of a list. */
const last = <T>(list: readonly T[]): T => list[list.length - 1]!;

/** The last run of the open conversation. */
const lastRun = (s: AiSession): RunMeta => last(s.getState().active!.runs);

/** A thread's question whose first send failed; the thread the host reads, and every reply it posted with its thread. */
async function failedThread(v: MemoryVault, script = [FAILED, turn({ text: ANSWER })], asked: WorkspaceCommentRecord[] = [ROOT, QUESTION]) {
  const session = await memorySession(script, v, CLOUD);
  const thread = { records: asked };
  const posted: { parentCommentId: string; body: string }[] = [];
  inner(session.s).vault.threadComments = async () => thread.records;
  inner(session.s).vault.reply = async (reply: { parentCommentId: string; body: string }) => void posted.push({ parentCommentId: reply.parentCommentId, body: reply.body });
  const request = threadReplyRequest({ path: "A.md", comments: thread.records, posted: { commentId: "q1", parentCommentId: "r1", body: "@AI does it?", quote: null }, names: new Map(), selfId: "me", label: "AI" });
  expect((await session.s.replyInThread(request)).kind).toBe("refused");
  const id = session.s.getState().summaries[0]!.id;
  await session.s.open(id);
  return { ...session, thread, posted, id };
}

/** A selection's rewrite whose first send failed; every suggestion round laid down. */
async function failedSelection(v: MemoryVault, answer = `A new passage: ${PASSAGE} each year`) {
  const session = await memorySession([FAILED, turn({ text: answer })], v, CLOUD);
  const rounds: { path: string; chunks: unknown[] }[] = [];
  inner(session.s).vault.propose = async (round: { path: string; chunks: unknown[] }) => void rounds.push(round);
  const from = NOTE.indexOf(PASSAGE);
  const outcome = await session.s.proposeForSelection({ action: "rewrite", range: { path: "A.md", from, to: from + PASSAGE.length, text: PASSAGE, doc: NOTE } });
  expect(outcome.kind).toBe("refused");
  await session.s.open(session.s.getState().summaries[0]!.id);
  return { ...session, rounds };
}

/** The conversation as the history gives it back on the same device after a restart: from what was stored. */
async function reopened(v: MemoryVault, id: string): Promise<RunMeta> {
  const again = await memorySession([], v, CLOUD);
  await again.s.open(id);
  const runs = again.s.getState().active!.runs;
  // What was stored reads as a record of its own, field by field.
  const read = readConversationRecord(JSON.parse(JSON.stringify(again.s.getState().active)));
  expect(last(read?.runs ?? [])).toEqual(last(runs));
  return last(runs);
}

describe("\"Send again\" of a thread's turn answers in the thread (plan ki-erneut-senden-in-den-faden)", () => {
  it("asks with the thread as it stood, the question among it, whether or not the surface held it yet", () => {
    expect.hasAssertions();
    const posted = { commentId: "q1", parentCommentId: "r1", body: "@AI does it?", quote: null };
    expect(threadReplyRequest({ path: "A.md", comments: [ROOT], posted, names: new Map(), selfId: "me", label: "AI" }).remarks).toEqual(["q1", "r1"]);
    expect(threadReplyRequest({ path: "A.md", comments: [ROOT, QUESTION], posted, names: new Map(), selfId: "me", label: "AI" }).remarks).toEqual(["q1", "r1"]);
    // A new thread is the question alone.
    expect(threadReplyRequest({ path: "A.md", comments: [], posted: { ...posted, commentId: "n1", parentCommentId: null }, names: new Map(), selfId: "me", label: "AI" }).remarks).toEqual(["n1"]);
  });

  it("posts the answer into its thread once, and the run says so, live and after reopening", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted, id } = await failedThread(v);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([{ parentCommentId: "r1", body: ANSWER }]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ delivered: "thread" }));
    expect(lastRun(s)).not.toHaveProperty("undelivered");
    expect(await reopened(v, id)).toEqual(expect.objectContaining({ delivered: "thread" }));
  });

  it("keeps its place through a retry that failed again, and posts with the one that answers", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v, [FAILED, FAILED, turn({ text: ANSWER })]);
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(posted).toEqual([]);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([{ parentCommentId: "r1", body: ANSWER }]);
  });

  const kept: [string, string, (t: { records: WorkspaceCommentRecord[] }, v: MemoryVault) => void][] = [
    ["resolved since", "resolved", (t) => void (t.records = [{ ...ROOT, resolvedAt: "2026-10-09T09:30:00.000Z" }, QUESTION])],
    ["written on since", "movedOn", (t) => void (t.records = [ROOT, QUESTION, remark("x1", { parentCommentId: "r1", body: "Never mind." })])],
    ["a remark of it removed since", "movedOn", (t) => void (t.records = [ROOT])],
    // As many remarks as at question time, one of them another (review ki-erneut-senden-in-den-faden-1, m2).
    // A reply to a reply is the thread's too (F4).
    ["answered under a reply since", "movedOn", (t) => void (t.records = [ROOT, QUESTION, remark("x3", { parentCommentId: "q1", body: "Under the question." })])],
    ["a remark of it removed and another written since", "movedOn", (t) => void (t.records = [ROOT, remark("x2", { parentCommentId: "r1", body: "Instead." })])],
    ["its first remark gone", "gone", (t) => void (t.records = [QUESTION])],
    ["its note deleted", "gone", (_t, v) => void v.disk.delete("A.md")],
  ];
  for (const [what, reason, change] of kept) {
    it(`keeps the answer here when the thread was ${what} — nothing posted, the run says "${reason}"`, async () => {
      expect.hasAssertions();
      const v = memoryVault({ "A.md": NOTE });
      const { s, posted, thread, id } = await failedThread(v);
      change(thread, v);
      expect(await s.retryLast()).toEqual({ kind: "answered" });
      expect(posted).toEqual([]);
      expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: reason }));
      expect(lastRun(s)).not.toHaveProperty("delivered");
      // The answer itself stands in the conversation.
      expect(JSON.stringify(last(s.getState().active!.conversation.turns))).toContain(ANSWER);
      expect(await reopened(v, id)).toEqual(expect.objectContaining({ undelivered: reason }));
    });
  }

  it("keeps the answer here when the thread's latest remark was removed since: the thread is another one now", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const later = remark("z1", { parentCommentId: "r1", body: "One more thing." });
    const { s, posted, thread } = await failedThread(v, [FAILED, turn({ text: ANSWER })], [ROOT, QUESTION, later]);
    thread.records = [ROOT, QUESTION];
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "movedOn" }));
  });

  it("posts nothing when another vault opens while the thread is being read", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    const other = memoryVault({ "A.md": NOTE });
    inner(s).vault.threadComments = async () => {
      inner(s).vault = other.host as unknown as Record<string, unknown>;
      return [ROOT, QUESTION];
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "vault" }));
  });

  it("posts nothing when the workspace becomes encrypted while the thread is being read", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    inner(s).vault.threadComments = async () => {
      inner(s).vault.encrypted = () => true;
      return [ROOT, QUESTION];
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "unsure" }));
  });

  it("keeps the answer here when the thread cannot be read — never posts into a thread it did not see", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    inner(s).vault.threadComments = async () => {
      throw new Error("store locked");
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "unsure" }));
  });

  it("says so when the thread would not take the reply, and keeps it here", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s } = await failedThread(v);
    inner(s).vault.reply = async () => {
      throw new Error("comment-operation-running");
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "postFailed" }));
  });

  it("does not post where the workspace became encrypted since: its remarks cannot name the AI", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    inner(s).vault.encrypted = () => true;
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(posted).toEqual([]);
  });

  it("does not guess after a restart: the place of a door's turn is known to the session that asked, so the answer stays here", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { id } = await failedThread(v);
    const again = await memorySession([turn({ text: ANSWER })], v, CLOUD);
    const posted: unknown[] = [];
    inner(again.s).vault.threadComments = async () => [ROOT, QUESTION];
    inner(again.s).vault.reply = async (reply: unknown) => void posted.push(reply);
    await again.s.open(id);
    expect(await again.s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(again.s)).toEqual(expect.objectContaining({ undelivered: "unsure" }));
  });

  it("posts nothing through another vault's host: the answer stays here, and the run says another vault is open", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    // The open vault's host is another one now; the thread was asked in the first.
    const other = memoryVault({ "A.md": NOTE });
    (other.host as unknown as Record<string, unknown>).threadComments = async () => [ROOT, QUESTION];
    inner(s).vault = other.host as unknown as Record<string, unknown>;
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(other.replies).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "vault" }));
  });

  it("adds nothing to a turn of the conversation with the user", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s } = await memorySession([FAILED, turn({ text: ANSWER })], v, CLOUD);
    expect(await s.send("What does A say?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(lastRun(s)).not.toHaveProperty("delivered");
    expect(lastRun(s)).not.toHaveProperty("undelivered");
  });
});

describe("\"Send again\" of a selection's turn lays its suggestion into the note (plan ki-erneut-senden-in-den-faden)", () => {
  it("lays the round on the note as it is now, and the run says so", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, rounds } = await failedSelection(v);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toHaveLength(1);
    expect(rounds[0]!.path).toBe("A.md");
    expect(lastRun(s)).toEqual(expect.objectContaining({ delivered: "selection" }));
  });

  it("lays it where the passage moved to, as the first send does", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, rounds } = await failedSelection(v);
    v.disk.set("A.md", `# A\n\nA new first line.\n\nWe agreed: ${PASSAGE}.\n`);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toHaveLength(1);
  });

  it("keeps the text here when the passage changed since", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, rounds } = await failedSelection(v);
    v.disk.set("A.md", "# A\n\nWe agreed on something else.\n");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "changed" }));
  });

  it("keeps the text here when the note is gone, rather than laying it on the text the editor once held", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, rounds } = await failedSelection(v);
    v.disk.delete("A.md");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "gone" }));
  });

  it("says the answer would change nothing, in the words the first send uses", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, rounds } = await failedSelection(v, PASSAGE);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "unchanged" }));
  });
});

describe("the place is the failed turn's, not its conversation's (review ki-erneut-senden-in-den-faden-1, S1)", () => {
  const DENIED = `---\nplainva:\n  ai:\n    cloud: deny\n---\n${NOTE}`;
  const places = (s: AiSession) => (s as unknown as { deliveries: Map<string, unknown> }).deliveries.size;

  it("P1: a later question typed in the conversation fails, and its \"Send again\" posts nothing into the thread", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v, [FAILED, FAILED, turn({ text: "FOLLOW-UP ANSWER" })]);
    expect(await s.send("Unrelated: what is 2+2?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(places(s)).toBe(0);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).not.toHaveProperty("delivered");
    expect(lastRun(s)).not.toHaveProperty("undelivered");
  });

  it("P2: a later question answered, a third one failed: its \"Send again\" posts nothing into the thread", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v, [FAILED, turn({ text: "SECOND" }), FAILED, turn({ text: "THIRD ANSWER" })]);
    expect(await s.send("Something else first")).toEqual(expect.objectContaining({ kind: "answered" }));
    expect(await s.send("And a third question")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).not.toHaveProperty("delivered");
  });

  it("P3: a later question at a selection's conversation fails: its \"Send again\" lays no suggestion", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const session = await memorySession([FAILED, FAILED, turn({ text: `Totally: ${PASSAGE} — explained at length` })], v, CLOUD);
    const rounds: unknown[] = [];
    inner(session.s).vault.propose = async (round: unknown) => void rounds.push(round);
    const from = NOTE.indexOf(PASSAGE);
    expect((await session.s.proposeForSelection({ action: "rewrite", range: { path: "A.md", from, to: from + PASSAGE.length, text: PASSAGE, doc: NOTE } })).kind).toBe("refused");
    await session.s.open(session.s.getState().summaries[0]!.id);
    expect(await session.s.send("Why did you rewrite it like that?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(await session.s.retryLast()).toEqual({ kind: "answered" });
    expect(rounds).toEqual([]);
    expect(lastRun(session.s)).not.toHaveProperty("delivered");
  });

  it("keeps the place through a refusal by the rules: once the rule is taken back, the answer goes into the thread", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed", failure: expect.objectContaining({ kind: "retry_refused" }) }));
    v.disk.set("A.md", NOTE);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([{ parentCommentId: "r1", body: ANSWER }]);
  });

  it("drops the place when the user types anew after a refusal: nothing goes into the thread", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v, [FAILED, turn({ text: "NEW ANSWER" })]);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed", failure: expect.objectContaining({ kind: "retry_refused" }) }));
    v.disk.set("A.md", NOTE);
    expect(places(s)).toBe(1);
    expect(await s.send("Let me ask it another way.")).toEqual(expect.objectContaining({ kind: "answered" }));
    expect(places(s)).toBe(0);
    expect(posted).toEqual([]);
  });

  it("lays nothing at a place kept for another turn of the conversation, however it came to be kept", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted, id } = await failedThread(v, [FAILED, FAILED, turn({ text: "FOLLOW-UP ANSWER" })]);
    const deliveries = (s as unknown as { deliveries: Map<string, unknown> }).deliveries;
    const kept = deliveries.get(id);
    expect(await s.send("Unrelated: what is 2+2?")).toEqual(expect.objectContaining({ kind: "failed" }));
    // The second guard alone: the door's place put back, as no way of the session puts it.
    deliveries.set(id, kept);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(deliveries.size).toBe(0);
  });

  it("takes the place out once it was used: one answer per place (m9)", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    expect(places(s)).toBe(1);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toHaveLength(1);
    expect(places(s)).toBe(0);
  });

  it("posts nothing where a \"Delete all\" was counted since the question (m7)", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    // The conversation itself goes with a Delete all; the count is the place's own second guard, asked here alone.
    const clears = (s as unknown as { clears: Map<unknown, number> }).clears;
    const key = [...clears.keys()][0] ?? "vault-memory";
    clears.set(key, (clears.get(key) ?? 0) + 1);
    const outcome = await s.retryLast();
    expect(posted).toEqual([]);
    if (outcome?.kind === "answered") expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "unsure" }));
    else expect(outcome).toBeNull();
  });
});

describe("the line says why where reading or writing failed (review ki-erneut-senden-in-den-faden-1, M3, F1, F2)", () => {
  it("says \"unsure\", not \"gone\", where the note is there but would not read", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    const host = inner(s).vault as { readNote: (path: string) => Promise<unknown> };
    const readNote = host.readNote;
    let reads = 0;
    // The run's own read goes; the delivery's read finds nothing although the file is there.
    host.readNote = async (path: string) => (++reads > 1 && path === "A.md" ? null : readNote(path));
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toEqual([]);
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "unsure" }));
  });

  it("says the suggestion would not go into the note where laying it failed", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s } = await failedSelection(v);
    inner(s).vault.propose = async () => {
      throw new Error("comments are not available in this vault");
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(lastRun(s)).toEqual(expect.objectContaining({ undelivered: "proposeFailed" }));
  });

  it("keeps what was posted said as posted where the line cannot be stored, and posts it never again (F1)", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s, posted } = await failedThread(v);
    const store = inner(s).vault.conversations as { save: (record: unknown) => Promise<void> };
    const save = store.save.bind(store);
    store.save = async (record: unknown) => {
      if (posted.length) throw new Error("disk full");
      await save(record);
    };
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(posted).toHaveLength(1);
    expect(lastRun(s)).toEqual(expect.objectContaining({ delivered: "thread" }));
    expect(await s.retryLast()).toBeNull();
    expect(posted).toHaveLength(1);
  });
});

describe("what the history keeps of it", () => {
  it("reads a run's delivery field by field: an unknown value drops, the run stays", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": NOTE });
    const { s } = await memorySession([turn({ text: ANSWER })], v, CLOUD);
    await s.send("Hello?");
    const stored = JSON.parse(JSON.stringify(s.getState().active)) as { runs: Record<string, unknown>[] };
    const run = stored.runs[0]!;
    stored.runs = [{ ...run, delivered: "thread" }, { ...run, undelivered: "movedOn" }, { ...run, delivered: "mail", undelivered: "elsewhere" }];
    const runs = readConversationRecord(stored)?.runs ?? [];
    expect(runs).toHaveLength(3);
    expect(runs[0]).toEqual(expect.objectContaining({ delivered: "thread" }));
    expect(runs[1]).toEqual(expect.objectContaining({ undelivered: "movedOn" }));
    expect(runs[2]).not.toHaveProperty("delivered");
    expect(runs[2]).not.toHaveProperty("undelivered");
    // A record of today reads without them, as before.
    expect(readConversationRecord(JSON.parse(JSON.stringify(s.getState().active)))?.runs[0]).not.toHaveProperty("delivered");
  });
});
