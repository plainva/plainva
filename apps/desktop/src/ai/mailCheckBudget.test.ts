import { describe, expect, it } from "vitest";
import { checkedOnce, engineBudgetFor, ENGINE_BUDGET_MAX_MS, ENGINE_BUDGET_MS, rightToLeftLetter } from "@plainva/ui/mail";
import { engineTestHooks, forgetCheckedMail } from "../../../../packages/ui/src/mail/engineTestHooks";
import { mailTooLongSinceAsked, TOO_LONG_TO_CHECK_BODY } from "@plainva/ui/ai";
import type { ConversationRecord } from "@plainva/core/ai";

/**
 * The check of a mail ends when it is done, not when a clock runs out (B7, the maintainer's decision (a), 27.11.): the
 * budget grows with the mail up to a generous limit, the answer is kept per mail, and a mail past the limit is said to
 * the person where they asked.
 */
describe("the time the check of a mail may take", () => {
  it("grows with the mail, for every width it is measured at, up to its limit", () => {
    expect.hasAssertions();
    const kb = (n: number) => "x".repeat(n * 1024);
    expect(engineBudgetFor(kb(0), [343, 760])).toBe(ENGINE_BUDGET_MS);
    expect(engineBudgetFor(kb(20), [343, 760])).toBe(ENGINE_BUDGET_MS + 20 * 500);
    // Five widths at the desktop take their share, three at the phone theirs.
    expect(engineBudgetFor(kb(20), [343, 500, 760, 900, 1200])).toBe(((ENGINE_BUDGET_MS + 20 * 500) * 5) / 2);
    expect(engineBudgetFor(kb(20), [343, 500, 760])).toBe(((ENGINE_BUDGET_MS + 20 * 500) * 3) / 2);
    // A huge mail meets the limit: a pass that never ends is the only thing it guards against.
    expect(engineBudgetFor(kb(5000), [343, 760])).toBe(ENGINE_BUDGET_MAX_MS);
  });
});

describe("the answer of the check, kept per mail", () => {
  it("is asked once for the same mail at the same widths, again for other widths or another reader document", async () => {
    expect.hasAssertions();
    forgetCheckedMail();
    const started = () => engineTestHooks.checks;
    const at = started();
    await checkedOnce("<p>one</p>", [343, 760]);
    await checkedOnce("<p>one</p>", [343, 760]);
    expect(started() - at).toBe(1);
    await checkedOnce("<p>one</p>", [343, 500, 760]);
    await checkedOnce("<p>two</p>", [343, 760]);
    expect(started() - at).toBe(3);
    forgetCheckedMail();
    await checkedOnce("<p>one</p>", [343, 760]);
    expect(started() - at).toBe(4);
  });

  it("is stopped only when nobody waits for it any more, and is then not kept (review B7-8, H-1)", async () => {
    expect.hasAssertions();
    forgetCheckedMail();
    const at = engineTestHooks.checks;
    const first = new AbortController();
    const a = checkedOnce("<p>shared</p>", [343, 760], first.signal);
    const b = checkedOnce("<p>shared</p>", [343, 760]);
    first.abort(new Error("stopped"));
    await expect(a).rejects.toThrow("stopped");
    // The other caller still gets the answer of the one shared measurement.
    await expect(b).resolves.toBeNull();
    expect(engineTestHooks.checks - at).toBe(1);
    // A caller already stopped starts nothing.
    await expect(checkedOnce("<p>other</p>", [343, 760], first.signal)).rejects.toThrow("stopped");
    expect(engineTestHooks.checks - at).toBe(1);
  });
});

describe("a mail too long to check, said where the person asked", () => {
  const record = (parts: ConversationRecord["conversation"]["turns"]) => ({ conversation: { turns: parts } }) as unknown as ConversationRecord;
  const user = (text: string) => ({ role: "user", parts: [{ type: "text", text }] });
  const tool = (content: string, finding?: string) => ({ role: "user", parts: [{ type: "tool_result", callId: "t1", name: "read_mail", content, ...(finding ? { finding } : {}) }] });

  it("is said after the question whose run met it, from the mark alone, and no more after the next question", () => {
    expect.hasAssertions();
    const met = [user("What does the mail say?"), { role: "assistant", parts: [{ type: "tool_call", id: "t1", name: "read_mail", args: {} }] }, tool("Message: x", "too_long_to_check")];
    // A mail that quotes the sentence sets nothing off: only Plainva's mark does (review B7-8, S-3).
    expect(mailTooLongSinceAsked(record([user("What does it say?"), tool(`Message: x\n\n${TOO_LONG_TO_CHECK_BODY}`)] as never))).toBe(false);
    expect(mailTooLongSinceAsked(record(met as never))).toBe(true);
    expect(mailTooLongSinceAsked(record([...met, user("Thanks.")] as never))).toBe(false);
    expect(mailTooLongSinceAsked(record([user("Hi"), tool("Subject: x\n\nHello")] as never))).toBe(false);
    expect(mailTooLongSinceAsked(null)).toBe(false);
  });
});

describe("which scripts run right to left (review B7-8, H-5)", () => {
  it("knows them from a list of Unicode scripts, the recent and the historic ones too, and none that runs left to right", () => {
    expect.hasAssertions();
    const rtl = ["א", "ا", "ܐ", "ހ", "ߊ", "ࠀ", "ࡀ", "\u{1E900}", "\u{10D00}", "\u{1E800}", "\u{10A60}", "\u{10900}", "\u{10C00}", "\u{10E80}"];
    for (const ch of rtl) expect(rightToLeftLetter(ch), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(true);
    const ltr = ["a", "Ж", "中", "あ", "अ", "٠", "\u{10D30}", "1", "־"];
    for (const ch of ltr) expect(rightToLeftLetter(ch), `U+${ch.codePointAt(0)!.toString(16)}`).toBe(false);
  });
});
