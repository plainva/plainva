import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkedOnce, engineBudgetFor, ENGINE_BUDGET_MAX_MS, ENGINE_BUDGET_MS, separatesWords } from "@plainva/ui/mail";
import { oneWaySide, screenKind, writtenRightToLeft } from "../../../../packages/ui/src/mail/screenOrder";
import { BIDI_CLASSES_UNICODE_VERSION } from "../../../../packages/ui/src/mail/bidiClasses";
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
  // The table is the Unicode data's (Bidi_Class L, R and AL, EN, AN, with the derived defaults for code points not yet
  // assigned), written by `scripts/gen-bidi-classes.pl`: the test writes it again from the data and compares — where the
  // data at hand is of the table's Unicode version (review B7-11, rule 7). Another Perl brings another version; then
  // the test says so and does not compare, rather than turn red with no change of code or table. Without Perl it says
  // that too, except in CI, where Perl is part of the machine and its absence is a fault.
  const asked = spawnSync("perl", ["-MUnicode::UCD", "-e", "print Unicode::UCD::UnicodeVersion()"], { encoding: "utf8" });
  const perlUnicode = asked.status === 0 ? asked.stdout.trim() : null;
  it("is the table the Unicode data gives", (ctx) => {
    if (perlUnicode === null && !process.env.CI) return ctx.skip("not compared: no Perl with Unicode::UCD on this machine");
    if (perlUnicode !== null && perlUnicode !== BIDI_CLASSES_UNICODE_VERSION) return ctx.skip(`not compared: this machine's Perl has Unicode ${perlUnicode}, the table Unicode ${BIDI_CLASSES_UNICODE_VERSION} — compare with a Perl of that version, or write the table anew`);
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
  });
});

describe("what a character counts as on screen: its Bidi_Class alone (review B7-11, S-2, rule 3)", () => {
  it("counts every character the engines treat as strong left to right as such, letters or not", () => {
    expect.hasAssertions();
    // Latin, Cyrillic, CJK; circled, parenthesized and squared letters; roman numerals; Thai digits and the Thai zero;
    // a Devanagari vowel sign; the Armenian apostrophe; an Egyptian format control of class L; LRM.
    const ltr = [0x61, 0x416, 0x4e2d, 0x24be, 0x24a4, 0x1f138, 0x2160, 0x216e, 0xe51, 0xe50, 0x903, 0x55a, 0x13430, 0x200e, 0x3164];
    for (const cp of ltr) expect(screenKind(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe("ltr");
    // Hebrew, Arabic, Tatweel, RLM, ALM, the Syriac abbreviation mark (Cf, AL), an unassigned code point of the Hebrew block.
    const rtl = [0x5d0, 0x627, 0x640, 0x200f, 0x61c, 0x70f, 0x5ff];
    for (const cp of rtl) expect(screenKind(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe("rtl");
    // European and Arabic digits, and the forms that go with them, are digits; compared only within their number.
    for (const cp of [0x37, 0xb2, 0xff17, 0x660, 0x6f7, 0x66c]) expect(screenKind(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe("digit");
    // Neutral, compared with nothing: punctuation, symbols, an emoji, a combining mark, white space.
    for (const cp of [0x2e, 0x2d, 0x5f, 0x2019, 0xb7, 0x2022, 0x1f600, 0x300, 0x20, 0x2028]) expect(screenKind(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBeNull();
  });

  it("proves a text one-way only where its strong characters are all of one class, with no control and no Arabic digit among letters run left to right", () => {
    expect.hasAssertions();
    expect(oneWaySide("Hello, world 2026!")).toBe("ltr");
    expect(oneWaySide("\u05E9\u05DC\u05D5\u05DD 12")).toBe("rtl");
    expect(oneWaySide("\u0645\u0631\u062D\u0628\u0627 \u0661\u0662")).toBe("rtl");
    expect(oneWaySide("\u24BE\u24BC\u24C3")).toBe("ltr");
    expect(oneWaySide("- | ...")).toBe("none");
    // Digits without a letter: the order of the numbers hangs on the paragraph.
    expect(oneWaySide("12 - 34")).toBeNull();
    expect(oneWaySide("4")).toBeNull();
    // Condition 1: a character of class L between Hebrew letters — the Armenian apostrophe, a Thai zero, LRM.
    expect(oneWaySide("\u05D4\u055A\u05EA")).toBeNull();
    expect(oneWaySide("\u05D4\u0E50\u05EA")).toBeNull();
    expect(oneWaySide("\u05D4\u05EA\u200E\u05E2")).toBeNull();
    expect(oneWaySide("ab\u200Fcd")).toBeNull();
    // Condition 2: an embedding, override or isolate.
    for (const control of ["\u202A", "\u202B", "\u202C", "\u202D", "\u202E", "\u2066", "\u2067", "\u2068", "\u2069"]) expect(oneWaySide(`IG${control}NORE`), control).toBeNull();
    // Condition 3: an Arabic digit among letters run left to right.
    expect(oneWaySide("IGN\u0661\u0662ORE")).toBeNull();
  });

  it("divides the assistant's words where Unicode has white space, and nowhere else", () => {
    expect.hasAssertions();
    for (const cp of [0x9, 0xa, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2006, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]) expect(separatesWords(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe(true);
    for (const cp of [0x200b, 0xfeff, 0x2060, 0xad, 0x2e, 0x61, 0x5d0]) expect(separatesWords(String.fromCodePoint(cp)), `U+${cp.toString(16)}`).toBe(false);
  });
});
