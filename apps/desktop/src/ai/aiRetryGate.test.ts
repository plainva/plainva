/**
 * "Send again" passes the gate a first send of the same turn would pass now (review ki-erneut-senden-regel-tor): it
 * never carries more than such a send would. A rule set between the failure and the click, a link to a note kept back
 * since, a change to another recipient: the request is refused whole, nothing goes out, nothing is written, the turn
 * stays as it was. Measured at the outcome — the requests the provider got, the thread, the suggestions, the notice.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AiSession } from "@plainva/ui/ai";
import { CLOUD, LOCAL, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault, type MemoryVault } from "./memorySessionHarness";

const FAILED = [{ type: "failed" as const, code: "network", message: "offline" }];
const SECRET = "the salary is 4,200";
const PLAIN = `# A\n\n${SECRET}\n`;
const DENIED = `---\nplainva:\n  ai:\n    cloud: deny\n---\n# A\n\n${SECRET}\n`;

type Inner = { set: (patch: unknown) => void; vault: Record<string, unknown> };
const inner = (s: AiSession) => s as unknown as Inner;

/** What the conversation holds of its turns and runs: "Send again" refused leaves it as it was. */
const held = (s: AiSession) => JSON.stringify({ turns: s.getState().active?.conversation.turns, runs: s.getState().active?.runs.length });

/** The failure the notice of the open conversation says, if any. */
function noticed(s: AiSession) {
  const notice = s.getState().notice;
  return notice && notice.conversationId === s.getState().active?.id && notice.stop.kind === "failed" ? notice.stop.failure : null;
}

/** The conversation a door or a selection made, opened as the history opens it. */
async function opened(s: AiSession): Promise<void> {
  if (s.getState().active) return;
  const id = s.getState().summaries[0]?.id;
  if (id) await s.open(id);
}

async function door(v: MemoryVault, script = [FAILED, turn({ text: "A says it." })]) {
  const session = await memorySession(script, v, CLOUD);
  const outcome = await session.s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: SECRET, thread: [], question: "What does it say?" });
  expect(outcome.kind).toBe("refused");
  await opened(session.s);
  return session;
}

async function pinned(v: MemoryVault, script = [FAILED, turn({ text: "A says it." })], model = CLOUD) {
  const session = await memorySession(script, v, model);
  await session.s.pin("A.md");
  expect(await session.s.send("What does A say?")).toEqual(expect.objectContaining({ kind: "failed" }));
  return session;
}

async function selection(v: MemoryVault) {
  const session = await memorySession([FAILED, turn({ text: "A rewritten passage." })], v, CLOUD);
  const proposals: unknown[] = [];
  inner(session.s).vault.propose = async (round: unknown) => void proposals.push(round);
  const from = PLAIN.indexOf(SECRET);
  const outcome = await session.s.proposeForSelection({ action: "rewrite", range: { path: "A.md", from, to: from + SECRET.length, text: SECRET, doc: PLAIN } });
  expect(outcome.kind).toBe("refused");
  await opened(session.s);
  return { ...session, proposals };
}

describe("\"Send again\" passes the gate a first send would pass now (review ki-erneut-senden-regel-tor)", () => {
  it("goes as before where nothing changed since the try failed (the measure of every refusal below)", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
    expect(JSON.stringify(fake.sent[1]!.body)).toContain(SECRET);
  });

  it("(a) at a thread's door: a rule set after the failure keeps the passage in, nothing is posted, the turn stays", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await door(v);
    const before = held(s);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied", surface: "thread" } });
    expect(fake.sent).toHaveLength(1);
    expect(v.replies).toEqual([]);
    expect(held(s)).toBe(before);
    expect(noticed(s)).toEqual({ kind: "retry_refused", reason: "denied", surface: "thread" });
  });

  it("(a) in the conversation with the user: a pinned note whose rule was set since is not sent again", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    const before = held(s);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(fake.sent).toHaveLength(1);
    expect(held(s)).toBe(before);
    expect(noticed(s)).toEqual({ kind: "retry_refused", reason: "denied" });
  });

  it("lets a turn go again whose try left a kept-back pin out: a first send would leave it out too", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": DENIED, "C.md": "# C\n\ngamma\n" });
    const { s, fake } = await memorySession([FAILED, turn({ text: "C says gamma." })], v, CLOUD);
    await s.pin("A.md");
    await s.pin("C.md");
    expect(await s.send("What do A and C say?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).not.toContain(SECRET);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(JSON.stringify(fake.sent[1]!.body)).not.toContain(SECRET);
    expect(JSON.stringify(fake.sent[1]!.body)).toContain("gamma");
  });

  it("(a) at a thread's door about the note as a whole: no passage went, and the note's rule refuses as the first send does", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await memorySession([FAILED, turn({ text: "It is a note." })], v, CLOUD);
    expect((await s.replyInThread({ path: "A.md", rootCommentId: "n1", quote: null, thread: [], question: "What is this?" })).kind).toBe("refused");
    await opened(s);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied", surface: "thread" } });
    expect(fake.sent).toHaveLength(1);
  });

  it("(a) of a selection: the passage of a note kept back since goes nowhere, and no suggestion is laid down", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake, proposals } = await selection(v);
    const before = held(s);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied", surface: "selection" } });
    expect(fake.sent).toHaveLength(1);
    expect(proposals).toEqual([]);
    expect(held(s)).toBe(before);
  });

  for (const origin of ["routine", "detached"] as const) {
    it(`(a) of a turn a ${origin === "routine" ? "routine" : "regression run"} started: the same gate`, async () => {
      expect.hasAssertions();
      const v = memoryVault({ "A.md": PLAIN });
      const { s, fake } = await pinned(v);
      const a = s.getState().active!;
      inner(s).set({ active: { ...a, runs: a.runs.map((run) => ({ ...run, origin })) } });
      v.disk.set("A.md", DENIED);
      expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
      expect(fake.sent).toHaveLength(1);
    });
  }

  it("(a) a rule set while the send overview waits on the user holds too", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake, overviews } = await pinned(v);
    const settings = s.getState().settings;
    inner(s).set({ settings: { ...settings, confirmEveryRequest: true } });
    const asked = overviews.length;
    // Set the moment the overview was answered; the session reads that answer only after this.
    s.subscribe(() => {
      if (overviews.length > asked) v.disk.set("A.md", DENIED);
    });
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(overviews.length).toBe(asked + 1);
    expect(fake.sent).toHaveLength(1);
  });

  it("(a) a rule set before the click refuses before anyone is asked: no send overview for what cannot go", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake, overviews } = await pinned(v);
    const settings = s.getState().settings;
    inner(s).set({ settings: { ...settings, confirmEveryRequest: true } });
    const asked = overviews.length;
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(overviews.length).toBe(asked);
    expect(fake.sent).toHaveLength(1);
  });

  it("(a) a rule that cannot be read keeps the note in", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    const policy = inner(s).vault.policy as { policyOf: (path: string, text?: string) => Promise<unknown> };
    inner(s).vault.policy = { ...policy, policyOf: async () => Promise.reject(new Error("unreadable")) };
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(fake.sent).toHaveLength(1);
  });

  it("(a) a link to a note kept back since refuses at a cloud, as a first send would withhold it — and not at a model on this device", async () => {
    expect.hasAssertions();
    const files = { "A.md": "# A\n\nRates as in [[B]].\n", "B.md": `# B\n\n${SECRET}\n` };
    const cloud = memoryVault(files);
    const atCloud = await pinned(cloud);
    expect(JSON.stringify(atCloud.fake.sent[0]!.body)).toContain("[[B]]");
    cloud.disk.set("B.md", `---\nplainva:\n  ai:\n    cloud: deny\n---\n# B\n\n${SECRET}\n`);
    expect(await atCloud.s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(atCloud.fake.sent).toHaveLength(1);

    const here = memoryVault(files);
    const onDevice = await pinned(here, [FAILED, turn({ text: "A says it." })], LOCAL);
    here.disk.set("B.md", `---\nplainva:\n  ai:\n    cloud: deny\n---\n# B\n\n${SECRET}\n`);
    expect(await onDevice.s.retryLast()).toEqual({ kind: "answered" });
    expect(onDevice.fake.sent).toHaveLength(2);
  });

  it("(b) a rule that held before, a first try on this device, then a cloud: kept on the device, nothing sent", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": DENIED });
    const { s, fake } = await pinned(v, [FAILED, turn({ text: "A says it." })], LOCAL);
    expect(JSON.stringify(fake.sent[0]!.body)).toContain(SECRET);
    await s.setChoice(CLOUD);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "kept_on_device" } });
    expect(fake.sent).toHaveLength(1);
  });

  it("(d) from one cloud model to another: a rule set since refuses; without one the turn goes", async () => {
    expect.hasAssertions();
    const other = { providerId: "anthropic", model: "m-2" };
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    await s.setChoice(other);
    v.disk.set("A.md", DENIED);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(fake.sent).toHaveLength(1);

    const w = memoryVault({ "A.md": PLAIN });
    const free = await pinned(w);
    await free.s.setChoice(other);
    expect(await free.s.retryLast()).toEqual({ kind: "answered" });
    expect(free.fake.sent[1]!.body).toEqual(expect.objectContaining({ model: "m-2" }));
  });

  it("refuses a thread's turn in an encrypted workspace, as its first send is; the conversation with the user goes on", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await door(v);
    inner(s).vault.encrypted = () => true;
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "encrypted", surface: "thread" } });
    expect(fake.sent).toHaveLength(1);
    expect(v.replies).toEqual([]);

    const w = memoryVault({ "A.md": PLAIN });
    const chat = await pinned(w);
    inner(chat.s).vault.encrypted = () => true;
    expect(await chat.s.retryLast()).toEqual({ kind: "answered" });
  });
});

describe("\"Send again\" after the first review of its gate (review ki-erneut-senden-regel-tor-1)", () => {
  const SITUATION = { now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09", active: null, tabs: [], tasks: [], events: [], dailyNote: null };
  const AREA = "Work area: hiring plan for the Lisbon office";
  const DENY = (body: string) => `---\nplainva:\n  ai:\n    cloud: deny\n---\n${body}`;
  const bodyOf = (fake: { sent: { body?: unknown }[] }, i: number) => JSON.stringify(fake.sent[i]?.body ?? {});

  it("(M2) an area's gist whose note was kept back since: refused, as a first send leaves the gist out", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "Work/A.md": "# A\n\nalpha text\n", "Work/B.md": "# B\n\nLisbon hiring plan\n" });
    const { s, fake } = await memorySession([FAILED, turn({ text: "ok" })], v, CLOUD);
    inner(s).vault.gists = () => ({
      section: async () => null,
      note: async () => null,
      area: async (area: string) => (area === "Work" ? AREA : null),
      vault: async () => null,
      notes: async () => [...v.disk.keys()].filter((path) => path.startsWith("Work/")).map((path) => ({ path, text: v.disk.get(path) ?? null })),
    });
    await s.pin("Work/A.md");
    await s.send("What does A say?");
    expect(bodyOf(fake, 0)).toContain(AREA);
    const before = held(s);
    v.disk.set("Work/B.md", DENY("# B\n\nLisbon hiring plan\n"));
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(fake.sent).toHaveLength(1);
    expect(held(s)).toBe(before);
    // Taken back, the rule lets the same turn go (M3: the turn stays one that may go again).
    v.disk.set("Work/B.md", "# B\n\nLisbon hiring plan\n");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(bodyOf(fake, 1)).toContain(AREA);
  });

  it("(F1) text selected in the editor makes no selection's action of a conversation: in an encrypted workspace it goes again on this device", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": "# A\n\nalpha beta gamma\n" });
    const { s, fake } = await memorySession([FAILED, turn({ text: "ok" })], v, LOCAL);
    inner(s).vault.situation = async () => ({ ...SITUATION, active: { path: "A.md", title: "A", kind: "note" as const, selection: "beta" } });
    await s.send("What is selected?");
    expect(s.getState().active?.runs[0]?.manifest?.dataClasses).toContain("selection");
    inner(s).vault.encrypted = () => true;
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
  });

  it("(F2) a selection whose passage links a note kept back since: refused in the selection's words for it", async () => {
    expect.hasAssertions();
    const text = "# A\n\nRates as in [[B]].\n";
    const v = memoryVault({ "A.md": text, "B.md": "# B\n\nsecret\n" });
    const session = await memorySession([FAILED, turn({ text: "A rewritten passage." })], v, CLOUD);
    inner(session.s).vault.propose = async () => {};
    const passage = "Rates as in [[B]].";
    const from = text.indexOf(passage);
    expect((await session.s.proposeForSelection({ action: "rewrite", range: { path: "A.md", from, to: from + passage.length, text: passage, doc: text } })).kind).toBe("refused");
    await opened(session.s);
    v.disk.set("B.md", DENY("# B\n\nsecret\n"));
    expect(await session.s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "withheld", surface: "selection" } });
    expect(session.fake.sent).toHaveLength(1);
  });

  it("(F3) a rule the open note holds in the editor, not saved yet, counts as a first send counts it", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    // The shell reads the open note as the editor holds it: the rule is typed, the file not saved.
    const reading = inner(s).vault.readNote as (path: string) => Promise<{ path: string; title: string; text: string } | null>;
    inner(s).vault.readNote = async (path: string) => (path === "A.md" ? { path, title: "A", text: DENIED } : reading(path));
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: { kind: "retry_refused", reason: "denied" } });
    expect(fake.sent).toHaveLength(1);
    expect(v.disk.get("A.md")).toBe(PLAIN);
  });

  it("(F6) a refusal leaves the notice of another conversation opened meanwhile as it is", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PLAIN });
    const { s, fake } = await pinned(v);
    v.disk.set("A.md", DENIED);
    // While the gate reads the note, the user opens another conversation.
    const reading = inner(s).vault.readNote as (path: string) => Promise<unknown>;
    inner(s).vault.readNote = async (path: string) => {
      s.newConversation();
      return reading(path);
    };
    expect(await s.retryLast()).toBeNull();
    expect(s.getState().notice).toBeNull();
    expect(fake.sent).toHaveLength(1);
  });
});

describe("the guard over the request of \"Send again\" (review ki-erneut-senden-regel-tor)", () => {
  it("sends only after the gate, and awaits nothing between the gate and the request", () => {
    expect.hasAssertions();
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../packages/ui/src/ai/aiSession.ts"), "utf8");
    const start = source.indexOf("    if (retry) {\n      // The same turn once more");
    expect(start).toBeGreaterThan(0);
    const sends = source.indexOf("      return this.execute({", start);
    const branch = source.slice(start, sends);
    // Asked before the overview and after it; the one request of the branch comes after the second.
    expect(branch.match(/await this\.retryRefusal\(/g)).toHaveLength(2);
    const last = branch.lastIndexOf("await this.retryRefusal(");
    const after = branch.slice(branch.indexOf("\n", last));
    expect(after).not.toMatch(/\bawait\b/);
    expect(after).toContain("return this.refuseRetry(");
    // The branch makes no other request: the only `execute` in it is the one after the gate.
    expect(branch).not.toMatch(/this\.execute\(|runAgent\(|egress\.send\(/);
    // Nor does `execute` await anything before it hands the request to the model (review ki-erneut-senden-regel-tor, F7).
    const execute = source.indexOf("  private async execute(input: {");
    const request = source.indexOf("await runAgent(", execute);
    expect(execute).toBeGreaterThan(0);
    expect(request).toBeGreaterThan(execute);
    expect(source.slice(execute, request)).not.toMatch(/\bawait\b/);
  });
});
