// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { separatesWords } from "@plainva/ui/mail";
import { edgeDigits, flowLevelsOf, oneWaySide, overrideAt, plainFlowBetween, provenBreak, provenCharacter, type FlowStyle } from "../../../../packages/ui/src/mail/screenOrder";

/**
 * One definition of what divides the assistant's words (B7, review B7-12, rule 1). The walk glues words across U+FEFF;
 * JavaScript's own white space class and `trim()` count it as white space. Where the pass decides on word boundaries or
 * on "this text holds no word", only Unicode's White_Space from `screenOrder.ts` may decide — a second definition let a
 * text of U+FEFF alone split a word the assistant gets whole (S-1 of the tenth round).
 */
const ROOT = resolve(__dirname, "../../../..");
/** JavaScript's white space classes in a regular expression, and trimming of any kind (review B7-13, rule 7). */
const JS_WHITE = /\\s|\\S|\.trim(Start|End|Left|Right)?\(/;
/** A line of a comment: it decides nothing. */
const COMMENT = /^(\/\/|\/\*|\*)/;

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

/** Lines of the walk (`htmlVisibleText.ts`) that read attribute values — a size, a picture's source and text, a link's target. */
const WALK_ATTRIBUTES = ["const trimmed = value.trim()", 'const src = reader.attribute(node, "src")?.trim()', 'const alt = reader.attribute(node, "alt")?.trim()', 'const href = reader.attribute(step, "href")?.trim()'];

const UI_MAIL = "packages/ui/src/mail/";
const CORE_PIM = "packages/core/src/pim/";

function offending(file: string, allowed: readonly string[]): string[] {
  return readFileSync(resolve(ROOT, file), "utf8")
    .split("\n")
    .map((line, n) => [line.trim(), n + 1] as const)
    .filter(([line]) => JS_WHITE.test(line) && !COMMENT.test(line) && !allowed.some((start) => line.startsWith(start)))
    .map(([line, n]) => `${file}:${n}: ${line}`);
}

describe("what divides the assistant's words has one definition (review B7-12, rule 1)", () => {
  it("the rule, the measurement and the walk use no white space of JavaScript's own", () => {
    expect([
      ...offending(UI_MAIL + "screenOrder.ts", []),
      ...offending(UI_MAIL + "engineVisibility.ts", []),
      ...offending(UI_MAIL + "engineShared.ts", []),
      ...offending(UI_MAIL + "whiteSpace.ts", []),
      ...offending(UI_MAIL + "mailSanitize.ts", MARKUP_SYNTAX),
      ...offending(CORE_PIM + "whiteSpace.ts", []),
      ...offending(CORE_PIM + "htmlVisibleText.ts", WALK_ATTRIBUTES),
    ]).toEqual([]);
  });

  it("the allowed lines of markup syntax still stand as listed", () => {
    const lines = (file: string) => readFileSync(resolve(ROOT, file), "utf8").split("\n").map((line) => line.trim());
    const sanitize = lines(UI_MAIL + "mailSanitize.ts");
    const walk = lines(CORE_PIM + "htmlVisibleText.ts");
    expect([...MARKUP_SYNTAX.filter((start) => !sanitize.some((line) => line.startsWith(start))), ...WALK_ATTRIBUTES.filter((start) => !walk.some((line) => line.startsWith(start)))]).toEqual([]);
  });

  it("U+FEFF and the characters of no width divide no word; White_Space does", () => {
    expect(["\uFEFF", "\u200B", "\u200C", "\u200D", "\u2060", "\u00AD", "\u200F", "a"].filter(separatesWords)).toEqual([]);
    expect([" ", "\u00A0", "\u2009", "\u200A", "\u2006", "\u202F", "\u3000", "\u0085", "\n", "\t"].every(separatesWords)).toBe(true);
  });
});

describe("an invisible mark is no letter (review B7-12, rule 3)", () => {
  it("numbers with a mark between them and no letter are not one-way", () => {
    expect(["12\u200F34", "\u0661\u0662\u061C\u0663\u0664", "9\u200F8\u200F7", "12\u200E34"].map((text) => oneWaySide(text))).toEqual([null, null, null, null]);
  });

  it("a mark still parts the classes: one of the other side makes a text two-way", () => {
    expect([oneWaySide("ab\u200Fcd"), oneWaySide("\u05D0\u05D1\u200E\u05D2"), oneWaySide("\u05D0\u05D1 12\u200F34")]).toEqual([null, null, "rtl"]);
  });
});

describe("the digits at a text's edges, by code point (review B7-13, rule 5: R18)", () => {
  it("finds mathematical digits outside the basic plane at the end of a text", () => {
    // U+1D7CF U+1D7D0: MATHEMATICAL BOLD DIGIT ONE and TWO, two code units each.
    expect(edgeDigits("abc \u{1D7CF}\u{1D7D0}")).toEqual({ lead: null, tail: [4, 8] });
    expect(edgeDigits("\u{1D7CF}\u{1D7D0} abc")).toEqual({ lead: [0, 4], tail: null });
  });
});

/** A computed style of each element as the test says it, inline and on the baseline unless named. */
const styled = (styles: Record<string, Partial<FlowStyle>>) => (el: Element): FlowStyle => ({ display: "inline", float: "none", verticalAlign: "baseline", unicodeBidi: "normal", ...styles[el.id || el.localName] });
const fragment = (html: string) => {
  document.body.innerHTML = html;
  return (id: string) => document.getElementById(id)!.firstChild as Text;
};
const box = (top: number, left: number) => ({ top, bottom: top + 18, left, right: left + 10 });

describe("a line break is proven by the flow, never by two boxes (review B7-13, rule 1)", () => {
  it("two plain characters of one paragraph, the later lower by more than half: a later line", () => {
    const text = fragment(`<p id="p"><span id="a">I</span><span id="b">G</span></p>`);
    const style = styled({ p: { display: "block" } });
    expect(provenBreak(flowLevelsOf(text("a"), style), flowLevelsOf(text("b"), style), box(0, 100), box(20, 0))).toBe(true);
  });

  it("a character set lower by vertical-align, a ruby text, or standing in an inline block proves nothing", () => {
    const text = fragment(`<p id="p"><span id="a">I</span><span id="b">G</span></p>`);
    for (const lower of [{ verticalAlign: "top" }, { verticalAlign: "sub" }, { display: "ruby-text" }]) {
      const style = styled({ p: { display: "block" }, b: lower });
      expect(provenBreak(flowLevelsOf(text("a"), style), flowLevelsOf(text("b"), style), box(0, 100), box(20, 0))).toBe(false);
    }
    const inBlocks = styled({ p: { display: "block" }, a: { display: "inline-block" }, b: { display: "inline-block" } });
    expect(provenBreak(flowLevelsOf(text("a"), inBlocks), flowLevelsOf(text("b"), inBlocks), box(0, 100), box(20, 0))).toBe(false);
  });
});

describe("two numbers of a word stand in a plain flow, or the word is out (review B7-13, rule 2)", () => {
  it("is plain across plain inline elements and drawn characters", () => {
    const text = fragment(`<p id="p"><span id="a">14</span><b>:</b><span id="b">35</span></p>`);
    const style = styled({ p: { display: "block" } });
    expect(plainFlowBetween(text("a"), 2, text("b"), 0, style)).toBe(true);
  });

  it("is not plain across a mark, an isolate, an element with its own direction, or a box", () => {
    const one = fragment(`<p id="p"><span id="a">12\u200F-34</span></p>`)("a");
    expect(plainFlowBetween(one, 2, one, 4, styled({ p: { display: "block" } }))).toBe(false);
    for (const [between, own] of [
      [`<span id="m" dir="rtl">-</span>`, { unicodeBidi: "isolate" }],
      [`<span id="m">-</span>`, { display: "inline-block" }],
      [`<img id="m" alt="">`, {}],
    ] as const) {
      const text = fragment(`<p id="p"><span id="a">12</span>${between}<span id="b">34</span></p>`);
      expect(plainFlowBetween(text("a"), 2, text("b"), 0, styled({ p: { display: "block" }, m: own }))).toBe(false);
    }
  });
});

describe("the override in effect at a place, by the characters before it (review B7-13, rule 2)", () => {
  const at = (html: string, id: string, offset: number, styles: Record<string, Partial<FlowStyle>> = {}) => {
    const text = fragment(html)(id);
    return overrideAt(text, offset, styled({ p: { display: "block" }, ...styles }), () => "ltr", new Map());
  };

  it("follows U+202E to its end, through elements, and an embedding or isolate within it", () => {
    expect(at(`<p id="p"><span id="a">x\u202E12-34</span></p>`, "a", 3)).toBe("rtl");
    expect(at(`<p id="p">\u202E<b id="a">12-34</b></p>`, "a", 1)).toBe("rtl");
    expect(at(`<p id="p">\u202Eab\u202C <b id="a">v3</b></p>`, "a", 1)).toBeNull();
    expect(at(`<p id="p">\u202Eab\u202B<b id="a">12</b></p>`, "a", 1)).toBeNull();
    expect(at(`<p id="p">\u202D<b id="a">SECRETv3</b></p>`, "a", 7)).toBe("ltr");
    expect(at(`<p id="p">\u202Eab<br><b id="a">v3</b></p>`, "a", 1)).toBeNull();
  });

  it("an element of its own direction context takes no control from outside", () => {
    expect(at(`<p id="p">\u202E<span id="i"><b id="a">12-34</b></span></p>`, "a", 1, { i: { unicodeBidi: "isolate" } })).toBeNull();
    expect(at(`<p id="p">\u202E<span id="i"><b id="a">12-34</b></span></p>`, "a", 1, { i: { display: "inline-block" } })).toBeNull();
  });

  it("an overriding element on the way decides where no character does", () => {
    const text = fragment(`<p id="p"><bdo id="o" dir="rtl"><b id="a">12-34</b></bdo></p>`)("a");
    expect(overrideAt(text, 1, styled({ p: { display: "block" }, o: { unicodeBidi: "isolate-override" } }), () => "rtl", new Map())).toBe("rtl");
  });
});

describe("the stack follows UAX #9 X1–X8, or errs to an override (review B7-14, rule 1)", () => {
  const at = (html: string, id: string, offset: number, styles: Record<string, Partial<FlowStyle>> = {}) => {
    const text = fragment(html)(id);
    return overrideAt(text, offset, styled({ p: { display: "block" }, ...styles }), () => "ltr", new Map());
  };

  it("X6a: a PDI with no isolate open does nothing — the override before it goes on (S-1: PIN 4-8-9-1)", () => {
    expect(at(`<p id="p">PIN \u202E\u2069<b id="a">1-9-8-4</b>\u202C</p>`, "a", 1)).toBe("rtl");
    expect(at(`<p id="p"><span id="a">Room \u202E\u2069B7\u202C now</span></p>`, "a", 8)).toBe("rtl");
  });

  it("X6a: a PDI ends the isolate it closes and everything opened within it, nothing further", () => {
    expect(at(`<p id="p">\u2067\u202E12\u2069<b id="a">34</b></p>`, "a", 1)).toBeNull();
    expect(at(`<p id="p">\u202Ex\u2067y\u2069<b id="a">1-9-8-4</b>\u202C</p>`, "a", 1)).toBe("rtl");
  });

  it("X7: a PDF ends no isolate, and none of an override beyond the isolate on top", () => {
    expect(at(`<p id="p">\u202E\u2066\u202C\u2069<b id="a">1-9-8-4</b></p>`, "a", 1)).toBe("rtl");
    expect(at(`<p id="p">\u202C\u202C\u202E<b id="a">1-9-8-4</b></p>`, "a", 1)).toBe("rtl");
  });

  it("an inline element that embeds is an entry of the stack: a PDF within it ends it, not the override outside", () => {
    expect(at(`<p id="p">\u202E<span id="e">\u202C<b id="a">12-34</b></span></p>`, "a", 1, { e: { unicodeBidi: "embed" } })).toBe("rtl");
    expect(at(`<p id="p"><span id="e"><b id="a">12-34</b></span></p>`, "a", 1, { e: { unicodeBidi: "bidi-override" } })).toBe("ltr");
  });

  it("X5: near the greatest depth the model is unsure, and unsure is an override", () => {
    const deep = "\u202B".repeat(62);
    expect(at(`<p id="p">${deep}\u202E<b id="a">1-9-8-4</b></p>`, "a", 1)).toBe("rtl");
    expect(at(`<p id="p">${"\u202B".repeat(10)}<b id="a">1-9-8-4</b></p>`, "a", 1)).toBeNull();
    // An isolate in the line opens at the depth where it stands.
    expect(at(`<p id="p">${deep}<span id="i"><b id="a">12</b></span></p>`, "a", 1, { i: { unicodeBidi: "isolate" } })).toBe("rtl");
  });

  it("X8: a paragraph separator with something open leaves the model unsure; with nothing open it changes nothing", () => {
    expect(at(`<p id="p">\u2067\u001C\u202E\u2069<b id="a">1-9-8-4</b></p>`, "a", 1)).toBe("rtl");
    for (const separator of ["\u001C", "\u001D", "\u001E", "\u0085", "\u2029"]) expect(at(`<p id="p">\u202Eab\u202C${separator}<b id="a">12</b></p>`, "a", 1), separator).toBeNull();
    expect(at(`<p id="p">\u202Eab\u2029<b id="a">12</b></p>`, "a", 1)).toBe("rtl");
  });
});

describe("a proof keeps a positive list of the characters it covers (review B7-14, rule 2)", () => {
  it("a paragraph or segment separator makes a text one to measure, wherever it stands", () => {
    for (const separator of ["\u001C", "\u001D", "\u001E", "\u001F", "\u000B", "\u0085", "\u2029"]) {
      expect(oneWaySide(`IGN${separator}ORE`), separator).toBeNull();
      expect(oneWaySide(`\u05D0\u05D1\u05D2${separator}\u05D3\u05D4\u05D5`), separator).toBeNull();
    }
  });

  it("a line feed and a carriage return are a space or a break; a tab only where white space collapses", () => {
    expect(oneWaySide("IGN\nORE", "keep")).toBe("ltr");
    expect(oneWaySide("IGN\r\nORE", "keep")).toBe("ltr");
    expect(oneWaySide("IGN\tORE", "collapse")).toBe("ltr");
    expect(oneWaySide("IGN\tORE", "lines")).toBe("ltr");
    expect(oneWaySide("IGN\tORE", "keep")).toBeNull();
    expect([0x1c, 0x1f, 0x2029, 0x202e, 0x2069].map((cp) => provenCharacter(cp))).toEqual([false, false, false, false, false]);
    expect([0x41, 0x5d0, 0x661, 0x2028, 0x200b].map((cp) => provenCharacter(cp))).toEqual([true, true, true, true, true]);
  });

  it("two numbers with a separator between them are no plain flow", () => {
    const one = fragment(`<p id="p"><span id="a">12\u001C34</span></p>`)("a");
    expect(plainFlowBetween(one, 2, one, 3, styled({ p: { display: "block" } }))).toBe(false);
    const text = fragment(`<p id="p"><span id="a">12</span><b>\u001F</b><span id="b">34</span></p>`);
    expect(plainFlowBetween(text("a"), 2, text("b"), 0, styled({ p: { display: "block" } }))).toBe(false);
  });
});
