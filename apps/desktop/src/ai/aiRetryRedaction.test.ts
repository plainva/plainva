/**
 * "Send again" never sends whole what a first send of the same turn would now leave out or redact (review of
 * ki-erneut-senden-in-den-faden, round 2): a source redacted since the try failed — in this window or in another, the
 * choice as it is stored —, the open note's property that is the vault's mood property now. The turn is refused whole,
 * nothing goes out, the turn stays as it was. Measured at the outcome: the requests the provider got and the notice.
 */
import { describe, expect, it } from "vitest";
import { aiFailureText } from "@plainva/ui/ai";
import i18n from "@plainva/ui/i18n";
import type { AiSession } from "@plainva/ui/ai";
import { CLOUD, LOCAL, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault } from "./memorySessionHarness";

const FAILED = [{ type: "failed" as const, code: "network", message: "offline" }];
const IBAN = "DE89 3704 0044 0532 0130 00";
const PAYS = `# A\n\nPay to ${IBAN}.\n`;
const REDACTED = { kind: "retry_refused", reason: "redactedSince" } as const;
const MOOD = { kind: "retry_refused", reason: "moodChanged" } as const;
const UNREADABLE = { kind: "retry_refused", reason: "unreadable" } as const;

type Inner = { vault: Record<string, unknown> & { conversations: { load(id: string): Promise<Record<string, unknown> | null>; save(r: unknown): Promise<void> } } };
const inner = (s: AiSession) => s as unknown as Inner;
const held = (s: AiSession) => JSON.stringify({ turns: s.getState().active?.conversation.turns, runs: s.getState().active?.runs.length });

async function pinned(files: Record<string, string>, model = CLOUD) {
  const v = memoryVault(files);
  const session = await memorySession([FAILED, turn({ text: "A says it." })], v, model);
  await session.s.pin("A.md");
  return { ...session, v };
}

describe("\"Send again\" sends nothing whole that the conversation redacts now (review ki-erneut-senden-in-den-faden, round 2)", () => {
  it("goes, the number whole as it went, where nothing was redacted since (the measure of the refusals below)", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).toContain(IBAN);
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
  });

  it("refuses a note redacted in this window after the failure: nothing goes, the turn stays", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    await s.toggleRedact("A.md");
    const before = held(s);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: REDACTED });
    expect(fake.sent).toHaveLength(1);
    expect(held(s)).toBe(before);
    expect(s.getState().notice?.stop).toEqual({ kind: "failed", failure: REDACTED });
  });

  it("refuses a note redacted in another window: the choice is read as it is stored, not as this window last saw it", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    const id = s.getState().active!.id;
    const conversations = inner(s).vault.conversations;
    const stored = await conversations.load(id);
    await conversations.save({ ...stored, redact: ["A.md"] });
    expect(s.getState().active?.redact ?? []).toEqual([]);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: REDACTED });
    expect(fake.sent).toHaveLength(1);
  });

  it("refuses where the stored conversation cannot be read, and says it could not check", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    inner(s).vault.conversations.load = async () => {
      throw new Error("unreadable");
    };
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: UNREADABLE });
    expect(fake.sent).toHaveLength(1);
  });

  it("refuses where the stored conversation is not there or damaged (the store reads it as nothing), and says it could not check", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    inner(s).vault.conversations.load = async () => null;
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: UNREADABLE });
    expect(fake.sent).toHaveLength(1);
  });

  it("goes where the note went redacted already, or where only a note with nothing to redact is redacted since", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS, "B.md": "# B\n\nNothing to hide.\n" });
    await s.toggleRedact("A.md");
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).not.toContain(IBAN);
    await s.toggleRedact("B.md");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(JSON.stringify(fake.sent[1]!.body)).not.toContain(IBAN);
  });

  it("goes where a source of the turn is redacted since but carried nothing to redact (review regel-tor-2, F7)", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS, "B.md": "# B\n\nNothing to hide.\n" });
    await s.pin("B.md");
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).toContain("Nothing to hide.");
    await s.toggleRedact("B.md");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
  });

  it("refuses where the stored file is damaged, as the store reads it (review regel-tor-2, F3)", async () => {
    expect.hasAssertions();
    const { s, fake, v } = await pinned({ "A.md": PAYS });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    const id = s.getState().active!.id;
    const file = [...v.appData.files.keys()].find((path) => path.endsWith(`/conversations/${id}.json`));
    expect(file).toBeDefined();
    v.appData.files.set(file!, "{ damaged");
    expect(await inner(s).vault.conversations.load(id)).toBeNull();
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: UNREADABLE });
    expect(fake.sent).toHaveLength(1);
  });

  it("refuses a gist of a note another window redacts since: the stored choice is asked, not this window's (review regel-tor-2, F8)", async () => {
    expect.hasAssertions();
    const AREA = "Work area: the payment plan";
    const v = memoryVault({ "Work/A.md": "# A\n\nalpha text\n", "Work/B.md": `# B\n\nPay to ${IBAN}.\n` });
    const { s, fake } = await memorySession([FAILED, turn({ text: "ok" })], v, CLOUD);
    inner(s).vault.gists = () => ({
      section: async () => null,
      note: async () => null,
      area: async (area: string) => (area === "Work" ? AREA : null),
      vault: async () => null,
      notes: async () => [...v.disk.keys()].filter((path) => path.startsWith("Work/")).map((path) => ({ path, text: v.disk.get(path) ?? null })),
    });
    await s.pin("Work/A.md");
    expect(await s.send("What does A say?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).toContain(AREA);
    expect(JSON.stringify(fake.sent[0]!.body)).not.toContain(IBAN);
    // Another window redacts B: only the stored conversation knows it; this window's choice is empty.
    const id = s.getState().active!.id;
    const conversations = inner(s).vault.conversations;
    await conversations.save({ ...(await conversations.load(id)), redact: ["Work/B.md"] });
    expect(s.getState().active?.redact ?? []).toEqual([]);
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: expect.objectContaining({ kind: "retry_refused" }) });
    expect(fake.sent).toHaveLength(1);
  });

  it("reads the stored choice after this window's write of it, while that write is still on its way (review regel-tor-2, F12)", async () => {
    expect.hasAssertions();
    const { s, fake } = await pinned({ "A.md": PAYS, "B.md": "# B\n\nNothing to hide.\n" });
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    // A store that, while a write is on its way, reads the conversation as not there (a file being replaced).
    const conversations = inner(s).vault.conversations;
    const { load, save } = { load: conversations.load.bind(conversations), save: conversations.save.bind(conversations) };
    // The test holds the write open and lets it go itself: no clock, no waiting.
    let writing = 0;
    let release: () => void = () => {};
    const held = new Promise<void>((done) => (release = done));
    let started: () => void = () => {};
    const begun = new Promise<void>((done) => (started = done));
    conversations.save = async (record: unknown) => {
      writing += 1;
      started();
      await held;
      await save(record);
      writing -= 1;
    };
    conversations.load = async (id: string) => (writing > 0 ? null : load(id));
    const toggled = s.toggleRedact("B.md");
    await begun;
    // Asked while the write hangs; then the write is let go. "Send again" waited for it, read the choice it made,
    // and goes (B carried nothing to redact); without the wait it would have read no conversation.
    const retried = s.retryLast();
    // One turn of the event loop: every step of "Send again" that does not wait for the write is done by then.
    await new Promise((next) => setTimeout(next, 0));
    expect(writing).toBe(1);
    release();
    expect(await retried).toEqual({ kind: "answered" });
    await toggled;
    expect(fake.sent).toHaveLength(2);
  });

  it("lets a second \"Send again\" go where the redaction came back: the turn went redacted as its first run built it", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": PAYS });
    const { s, fake } = await memorySession([FAILED, FAILED, turn({ text: "A says it." })], v, CLOUD);
    await s.pin("A.md");
    await s.toggleRedact("A.md");
    expect(await s.send("Where do I pay?")).toEqual(expect.objectContaining({ kind: "failed" }));
    // No longer redacted: the retry goes as the turn went, redacted, and fails again.
    await s.toggleRedact("A.md");
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(fake.sent).toHaveLength(2);
    // Redacted again: the turn's parts are those its first run built, redacted, and go again.
    await s.toggleRedact("A.md");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(JSON.stringify(fake.sent[2]!.body)).not.toContain(IBAN);
  });
});

describe("\"Send again\" leaves the open note's mood out as a first send does now (review ki-erneut-senden-in-den-faden, round 2)", () => {
  for (const model of [CLOUD, LOCAL]) {
    it(`refuses a property that is the vault's mood property since the failure, for ${model === CLOUD ? "a cloud" : "a model on this device"}`, async () => {
      expect.hasAssertions();
      const v = memoryVault({ "A.md": "---\nenergy: low\n---\n# A\n\nA day.\n" });
      const { s, fake } = await memorySession([FAILED, turn({ text: "A says it." })], v, model);
      let moodKey: string | null = null;
      inner(s).vault.situation = async () => ({
        now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09",
        active: { path: "A.md", title: "A", kind: "note", properties: { energy: "low" } },
        moodKey, tabs: [], tasks: [], events: [], dailyNote: null,
      });
      expect(await s.send("How was the day?")).toEqual(expect.objectContaining({ kind: "failed" }));
      expect(JSON.stringify(fake.sent[0]!.body)).toContain("energy: low");
      moodKey = "energy";
      const before = held(s);
      expect(await s.retryLast()).toEqual({ kind: "failed", failure: MOOD });
      expect(fake.sent).toHaveLength(1);
      expect(held(s)).toBe(before);
    });
  }

  for (const model of [CLOUD, LOCAL]) {
    it(`sees each property after a value of several lines (review ki-erneut-senden-regel-tor-2, H1), for ${model === CLOUD ? "a cloud" : "a model on this device"}`, async () => {
      expect.hasAssertions();
      const v = memoryVault({ "A.md": "---\nsummary: |\n  short text\nfeeling: tired\n---\n# A\n\nA day.\n" });
      const { s, fake } = await memorySession([FAILED, turn({ text: "A says it." })], v, model);
      let moodKey: string | null = null;
      inner(s).vault.situation = async () => ({
        now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09",
        active: { path: "A.md", title: "A", kind: "note", properties: { summary: "short text\n", feeling: "tired" } },
        moodKey, tabs: [{ path: "A.md", title: "A" }], tasks: [], events: [], dailyNote: null,
      });
      expect(await s.send("How was the day?")).toEqual(expect.objectContaining({ kind: "failed" }));
      expect(JSON.stringify(fake.sent[0]!.body)).toContain("feeling: tired");
      moodKey = "feeling";
      expect(await s.retryLast()).toEqual({ kind: "failed", failure: MOOD });
      expect(fake.sent).toHaveLength(1);
    });
  }

  it("lets a value that reads like a mood property go unchanged: the keys the build carried are asked, not the text", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": "---\nsummary: |\n  first\n  mood: fine\nproject: Film\n---\n# A\n\nA day.\n" });
    const { s, fake } = await memorySession([FAILED, turn({ text: "A says it." })], v, CLOUD);
    inner(s).vault.situation = async () => ({
      now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09",
      active: { path: "A.md", title: "A", kind: "note", properties: { summary: "first\nmood: fine\n", project: "Film" } },
      moodKey: null, tabs: [], tasks: [], events: [], dailyNote: null,
    });
    expect(await s.send("How was the day?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(JSON.stringify(fake.sent[0]!.body)).toContain("mood: fine");
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
  });

  it("goes where the mood property is unchanged, and refuses where the situation cannot be read now", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": "---\nenergy: low\n---\n# A\n\nA day.\n" });
    const { s, fake } = await memorySession([FAILED, FAILED, turn({ text: "A says it." })], v, CLOUD);
    let readable = true;
    inner(s).vault.situation = async () => {
      if (!readable) throw new Error("no situation");
      return {
        now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09",
        active: { path: "A.md", title: "A", kind: "note", properties: { energy: "low" } },
        moodKey: "focus", tabs: [], tasks: [], events: [], dailyNote: null,
      };
    };
    expect(await s.send("How was the day?")).toEqual(expect.objectContaining({ kind: "failed" }));
    expect(await s.retryLast()).toEqual(expect.objectContaining({ kind: "failed", failure: expect.not.objectContaining({ kind: "retry_refused" }) }));
    expect(fake.sent).toHaveLength(2);
    readable = false;
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: UNREADABLE });
    expect(fake.sent).toHaveLength(2);
  });
});

describe("\"Send again\" says why in the words that were set free for it (review ki-erneut-senden-in-den-faden, round 2)", () => {
  it("says the mood where the mood and the redaction both changed since the failure: the mood is asked first", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": `---\nenergy: low\n---\n# A\n\nPay to ${IBAN}.\n` });
    const { s, fake } = await memorySession([FAILED, turn({ text: "A says it." })], v, CLOUD);
    let moodKey: string | null = null;
    inner(s).vault.situation = async () => ({
      now: "2026-10-09 10:00", weekday: "Friday", calendarDay: "2026-10-09", journalDay: "2026-10-09",
      active: { path: "A.md", title: "A", kind: "note", properties: { energy: "low" } },
      moodKey, tabs: [], tasks: [], events: [], dailyNote: null,
    });
    await s.pin("A.md");
    expect(await s.send("How was the day?")).toEqual(expect.objectContaining({ kind: "failed" }));
    moodKey = "energy";
    await s.toggleRedact("A.md");
    expect(await s.retryLast()).toEqual({ kind: "failed", failure: MOOD });
    expect(fake.sent).toHaveLength(1);
  });

  it("names each reason by its own key, in the words set free for it", async () => {
    expect.hasAssertions();
    await i18n.changeLanguage("en");
    const t = i18n.t.bind(i18n) as unknown as (key: string, options?: Record<string, unknown>) => string;
    const line = (failure: typeof REDACTED | typeof MOOD | typeof UNREADABLE) => aiFailureText(t, failure, "Provider");
    expect(line(REDACTED)).toBe(t("ai.retry.refused.redacted"));
    expect(line(MOOD)).toBe(t("ai.retry.refused.mood"));
    expect(line(UNREADABLE)).toBe(t("ai.retry.refused.unreadable"));
    expect(line(REDACTED)).toBe("Since this question, you have set more to be redacted in this conversation. Ask the question again and it is sent redacted as well.");
    expect(line(MOOD)).toBe("Since this question, you changed which property counts as the mood. Ask the question again and the new setting applies.");
    expect(line(UNREADABLE)).toBe("Plainva could not check what may go to a model now. Ask the question again.");
  });
});
