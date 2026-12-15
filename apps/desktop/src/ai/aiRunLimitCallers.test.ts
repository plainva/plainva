import { describe, expect, it } from "vitest";
import { LIMIT_REACHED_NOTE } from "@plainva/core/ai";
import { toolNames, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault } from "./memorySessionHarness";
import { ownSkill, routineSession, routineVault } from "./routineSessionHarness";
import { clearDiagnosticsForTests, getDiagnostics } from "@plainva/ui";

/**
 * Who answers at a run's limit: only the conversation with the user. A routine, a door (a comment thread) and a
 * regression run of a skill end at their limits as they always did — no request at the limit goes out for them.
 * The request at the limit always carries the note to the model, so a request that carries it is one too many.
 */

const searches = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `c${i}`, name: "search_vault", args: { query: `offer ${i}` } }));
const said = (specs: readonly unknown[]) => specs.filter((spec) => JSON.stringify(spec).includes(LIMIT_REACHED_NOTE.slice(0, 40)));
const SKILL = ".agent/skills/offer-check/SKILL.md";
const SCENARIOS_FILE = ".agent/skills/offer-check/tests/scenarios.json";
const OFFER_CHECK = "---\nname: offer-check\ndescription: Checks an offer against last year's rates. Use when an offer is open.\nallowed-tools: search_vault read_note\n---\n\nLook up each rate under Projects/ and say which differ.\n";
const SCENARIOS = JSON.stringify({ version: 1, scenarios: [{ id: "rates", message: "Check the offer." }] });
const NOTES = { "Projects/Offer.md": "# Offer\n\nFor Northwind, 1,800 euros a day.\n" };

describe("a run at its limit outside the conversation with the user", () => {
  it("the conversation itself does answer at its limit — the note goes out once", async () => {
    const { s, fake } = await memorySession([turn({ calls: searches(25) }), turn({ text: "From what I read: the offer." })], memoryVault(NOTES));
    await s.send("What is open?");
    expect(said(fake.sent)).toHaveLength(1);
    expect(s.getState().notice?.stop).toEqual({ kind: "limit", which: "maxToolCalls" });
  });

  it("where no request at the limit answers, the diagnostics say how each ended — with none of what went", async () => {
    clearDiagnosticsForTests();
    const failure = [{ type: "httpError", status: 400, body: '{"error":{"message":"offer 3 is secret"}}' }] as Parameters<typeof memorySession>[0][number];
    const { s, fake } = await memorySession([turn({ calls: searches(25) }), failure, turn({ text: "" })], memoryVault(NOTES));
    await s.send("What is open?");
    expect(fake.sent).toHaveLength(3);
    const lines = getDiagnostics().filter((entry) => entry.source === "ai").map((entry) => entry.message);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^run limit maxToolCalls, provider anthropic: no answer \(no-tool: failed \w+ 400; text: empty\)$/);
    expect(lines[0]).not.toMatch(/offer|secret|Northwind/i);
  });

  it("a comment thread (a door) asks nothing more at its limit", async () => {
    const { s, fake } = await memorySession([turn({ calls: searches(9) }), turn({ text: "never asked" })], memoryVault(NOTES));
    const outcome = await s.replyInThread({ path: "Projects/Offer.md", rootCommentId: "n1", quote: null, thread: [], question: "What is open?" });
    expect(outcome.kind).not.toBe("replied");
    expect(fake.sent).toHaveLength(1);
    expect(said(fake.sent)).toEqual([]);
  });

  it("a regression run of a skill at a stated window reads one note at a time, whatever the skill allows (0.9.2)", async () => {
    const reading = OFFER_CHECK.replace("allowed-tools: search_vault read_note", "allowed-tools: search_vault read_note read_notes");
    const vault = memoryVault({ ...NOTES, [SKILL]: reading, [SCENARIOS_FILE]: SCENARIOS });
    const windowed = { providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string };
    const { s, fake } = await memorySession([turn({ text: "The rates match." })], vault, windowed);
    for (const entry of (await s.refreshSkills()).filter((candidate) => candidate.source.origin === "vault" && candidate.status !== "active")) {
      expect(await s.approveSource(entry.source.id, Object.fromEntries(entry.source.files.map((file) => [file.path, file.sha256])))).toBeNull();
    }
    expect(await s.testSkills([".agent/skills/offer-check"], { maxCostUsd: null })).toMatchObject({ kind: "done" });
    expect(toolNames(fake.sent[0])).toContain("read_note");
    expect(toolNames(fake.sent[0])).not.toContain("read_notes");
  });

  it("a regression run of a skill asks nothing more at its limit", async () => {
    const vault = memoryVault({ ...NOTES, [SKILL]: OFFER_CHECK, [SCENARIOS_FILE]: SCENARIOS });
    const { s, fake } = await memorySession([turn({ calls: searches(13) }), turn({ text: "never asked" })], vault);
    for (const entry of (await s.refreshSkills()).filter((candidate) => candidate.source.origin === "vault" && candidate.status !== "active")) {
      expect(await s.approveSource(entry.source.id, Object.fromEntries(entry.source.files.map((file) => [file.path, file.sha256])))).toBeNull();
    }
    expect(await s.testSkills([".agent/skills/offer-check"], { maxCostUsd: null })).toMatchObject({ kind: "done" });
    expect(fake.sent).toHaveLength(1);
    expect(said(fake.sent)).toEqual([]);
  });

  it("a routine whose skill names read_notes reads one note at a time at a stated window, and several at once without one (review ai-window-answer round 1, M6b)", async () => {
    const reading = ownSkill("lookback", "search_vault read_note read_notes");
    const tools = async (model?: { providerId: string; model: string }) => {
      const h = await routineSession([turn({ text: "Nothing new." })], routineVault({ ...NOTES, ".agent/skills/lookback/SKILL.md": reading }), model ? { model } : {});
      for (const entry of (await h.s.refreshSkills()).filter((candidate) => candidate.source.origin === "vault" && candidate.status !== "active")) {
        expect(await h.s.approveSource(entry.source.id, Object.fromEntries(entry.source.files.map((file) => [file.path, file.sha256])))).toBeNull();
      }
      const { routine } = await h.setUp({ skill: ".agent/skills/lookback" });
      await h.s.runRoutine(routine.id);
      expect(h.sent.length).toBeGreaterThan(0);
      return toolNames(h.sent[0]);
    };
    const windowed = await tools({ providerId: "anthropic", model: "m-1", contextTokens: 65_536 } as { providerId: string; model: string });
    expect(windowed).toContain("read_note");
    expect(windowed).not.toContain("read_notes");
    expect(await tools()).toContain("read_notes");
  });

  it("a routine asks nothing more at its limit", async () => {
    const h = await routineSession([turn({ calls: searches(13) }), turn({ text: "never asked" }), turn({ calls: searches(13) }), turn({ text: "never asked" })], routineVault(NOTES));
    const { routine } = await h.setUp();
    await h.s.runRoutine(routine.id);
    expect(h.sent.length).toBeGreaterThan(0);
    expect(said(h.sent)).toEqual([]);
  });
});
