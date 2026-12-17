import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mcpSession, turn } from "./mcpSessionHarness";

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
    expect(rule).toContain('turn.role !== "user" || last.userTurn !== record.conversation.turns.length - 1');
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
});
