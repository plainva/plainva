// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationRecord } from "@plainva/core/ai";

/**
 * A failure of the mail check is a failure, not a finding about the mail (review B7-13, rule 4). The measurement is made
 * to throw as a wrong index at a text's edge did in round 11 (`digitAt` without its bounds, the reviewer's R17), and
 * its part to fail loading: the mail is held back either way, the model is told the check failed — not that the mail
 * cannot be shown safely —, the conversation says so with a mark of its own, and the failure goes into the diagnostics.
 */
const engine = vi.hoisted(() => ({ fail: "throw" as "throw" | "load" }));
vi.mock("../../../../packages/ui/src/mail/engineVisibility", () => {
  if (engine.fail === "load") throw new TypeError("Failed to fetch dynamically imported module: engineVisibility.js");
  return {
    engineHiddenWords: async () => {
      throw new RangeError("Invalid code point NaN");
    },
  };
});

const { CHECK_FAILED_BODY, readableBodyInEngine, UNREADABLE_BODY } = await import("../../../../packages/ui/src/ai/quarantineText");
const { clearDiagnosticsForTests, getDiagnostics } = await import("../../../../packages/ui/src/services/diagnosticsLog");
const { mailCheckFailedSinceAsked, mailTooLongSinceAsked } = await import("../../../../packages/ui/src/ai/AiConversation");
const { forgetCheckedMail } = await import("../../../../packages/ui/src/mail/engineTestHooks");

const MAIL = { html: "<p>Hello Dana, the code is 1234.</p>", text: null };

beforeEach(() => {
  clearDiagnosticsForTests();
  forgetCheckedMail();
  vi.resetModules();
});

describe("a measurement that throws (review B7-13, rule 4)", () => {
  it("holds the mail back, tells the model the check failed, and reports it", async () => {
    engine.fail = "throw";
    const read = await readableBodyInEngine(MAIL, 10_000);
    expect(read).toEqual({ text: CHECK_FAILED_BODY, links: [], truncated: false, finding: "check_failed" });
    expect(read.text).not.toBe(UNREADABLE_BODY);
    expect(read.text).not.toContain("Hello");
    expect(getDiagnostics().filter((entry) => entry.source === "ai:mail-check").map((entry) => entry.message)).toEqual(["RangeError: Invalid code point NaN"]);
  });

  it("does the same when the measurement's part does not load (rule 6)", async () => {
    engine.fail = "load";
    const fresh = await import("../../../../packages/ui/src/ai/quarantineText");
    const diagnostics = await import("../../../../packages/ui/src/services/diagnosticsLog");
    const read = await fresh.readableBodyInEngine(MAIL, 10_000);
    expect(read).toEqual({ text: fresh.CHECK_FAILED_BODY, links: [], truncated: false, finding: "check_failed" });
    expect(diagnostics.getDiagnostics().filter((entry) => entry.source === "ai:mail-check")).toHaveLength(1);
  });
});

describe("a conversation with a failed check (review B7-13, rule 4)", () => {
  const record = (finding: string) =>
    ({
      conversation: {
        turns: [
          { role: "user", parts: [{ type: "text", text: "What does the mail say?" }] },
          { role: "assistant", parts: [{ type: "tool_result", finding }] },
        ],
      },
    }) as unknown as ConversationRecord;

  it("shows its own notice, not the one of a mail too long to check", () => {
    expect([mailCheckFailedSinceAsked(record("check_failed")), mailTooLongSinceAsked(record("check_failed"))]).toEqual([true, false]);
    expect([mailCheckFailedSinceAsked(record("too_long_to_check")), mailTooLongSinceAsked(record("too_long_to_check"))]).toEqual([false, true]);
  });
});
