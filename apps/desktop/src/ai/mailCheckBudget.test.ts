import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkedOnce, engineBudgetFor, ENGINE_BUDGET_MAX_MS, ENGINE_BUDGET_MS, screenKind, writtenRightToLeft } from "@plainva/ui/mail";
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

describe("which characters run right to left (review B7-9, H-1)", () => {
  // The table is the Unicode data's (Bidi_Class R and AL, with the derived defaults for code points not yet assigned),
  // written by `scripts/gen-bidi-classes.pl`: the test writes it again from the data and compares.
  const perl = spawnSync("perl", ["-MUnicode::UCD", "-e", "1"]).status === 0;
  it.skipIf(!perl && !process.env.CI)("is the table the Unicode data gives", () => {
    expect.hasAssertions();
    const root = resolve(__dirname, "../../../..");
    const written = execFileSync("perl", ["scripts/gen-bidi-classes.pl", "--print"], { cwd: root, encoding: "utf8" });
    expect(readFileSync(resolve(root, "packages/ui/src/mail/bidiClasses.ts"), "utf8")).toBe(written);
  });

  it("knows the scripts the earlier list did not, Tatweel and the marks, and none that runs left to right", () => {
    expect.hasAssertions();
    // Meroitic Cursive and Hieroglyphs, Old Uyghur, Garay (Unicode 16, by the default of its block), Tatweel, RLM, ALM,
    // Hebrew, Arabic, Syriac, Thaana, N'Ko, Adlam, Mende Kikakui.
    const rtl = [0x109a0, 0x10980, 0x10f70, 0x10d40, 0x0640, 0x200f, 0x061c, 0x05d0, 0x0627, 0x0710, 0x0780, 0x07ca, 0x1e900, 0x1e800];
    for (const cp of rtl) expect(writtenRightToLeft(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe(true);
    const ltr = [0x61, 0x416, 0x4e2d, 0x3042, 0x905, 0x31, 0x0660, 0x10d30, 0x200e];
    for (const cp of ltr) expect(writtenRightToLeft(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe(false);
    // Digits of either kind are digits, compared only within their number.
    expect(screenKind("\u0660")).toBe("digit");
    expect(screenKind("7")).toBe("digit");
    expect(screenKind("\u0640")).toBe("rtl");
    expect(screenKind("a")).toBe("ltr");
    expect(screenKind("\u200f")).toBeNull();
    expect(screenKind("-")).toBeNull();
  });
});
