import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { oneWaySide, separatesWords } from "@plainva/ui/mail";

/**
 * One definition of what divides the assistant's words (B7, review B7-12, rule 1). The walk glues words across U+FEFF;
 * JavaScript's own white space class and `trim()` count it as white space. Where the pass decides on word boundaries or
 * on "this text holds no word", only Unicode's White_Space from `screenOrder.ts` may decide — a second definition let a
 * text of U+FEFF alone split a word the assistant gets whole (S-1 of the tenth round).
 */
const MAIL = resolve(__dirname, "../../../../packages/ui/src/mail");
/** JavaScript's white space classes in a regular expression, and trimming. */
const JS_WHITE = /\\s|\\S|\.trim(Start|End)?\(/;

/** Lines of `mailSanitize.ts` that read markup syntax — attribute values, style declarations, colours — never a mail's text. */
const MARKUP_SYNTAX = [
  "const DATA_IMAGE = ",
  "const HTTPS_URL = ",
  'if (name === "src" && value.trim()',
  'if (name === "style" && /url',
  "const SAFE_COLOUR = ",
  "// What `/<[a-z][^>]*",
  "if (/\\s(?:bgcolor|background)",
  "if (font >= 0 && /\\scolor",
  "const styles = /\\sstyle",
  "const text = canvas.text.trim()",
  "const background = canvas.background.trim()",
  "const link = canvas.link.trim()",
];

function offending(file: string, allowed: readonly string[]): string[] {
  return readFileSync(resolve(MAIL, file), "utf8")
    .split("\n")
    .map((line, n) => [line.trim(), n + 1] as const)
    .filter(([line]) => JS_WHITE.test(line) && !allowed.some((start) => line.startsWith(start)))
    .map(([line, n]) => `${file}:${n}: ${line}`);
}

describe("what divides the assistant's words has one definition (review B7-12, rule 1)", () => {
  it("the rule, the measurement and the walk use no white space of JavaScript's own", () => {
    expect([...offending("screenOrder.ts", []), ...offending("engineVisibility.ts", []), ...offending("mailSanitize.ts", MARKUP_SYNTAX)]).toEqual([]);
  });

  it("the allowed lines of markup syntax still stand as listed", () => {
    const source = readFileSync(resolve(MAIL, "mailSanitize.ts"), "utf8").split("\n").map((line) => line.trim());
    expect(MARKUP_SYNTAX.filter((start) => !source.some((line) => line.startsWith(start)))).toEqual([]);
  });

  it("U+FEFF and the characters of no width divide no word; White_Space does", () => {
    expect(["\uFEFF", "\u200B", "\u200C", "\u200D", "\u2060", "\u00AD", "\u200F", "a"].filter(separatesWords)).toEqual([]);
    expect([" ", "\u00A0", "\u2009", "\u200A", "\u2006", "\u202F", "\u3000", "\u0085", "\n", "\t"].every(separatesWords)).toBe(true);
  });
});

describe("an invisible mark is no letter (review B7-12, rule 3)", () => {
  it("numbers with a mark between them and no letter are not one-way", () => {
    expect(["12\u200F34", "\u0661\u0662\u061C\u0663\u0664", "9\u200F8\u200F7", "12\u200E34"].map(oneWaySide)).toEqual([null, null, null, null]);
  });

  it("a mark still parts the classes: one of the other side makes a text two-way", () => {
    expect([oneWaySide("ab\u200Fcd"), oneWaySide("\u05D0\u05D1\u200E\u05D2"), oneWaySide("\u05D0\u05D1 12\u200F34")]).toEqual([null, null, "rtl"]);
  });
});
