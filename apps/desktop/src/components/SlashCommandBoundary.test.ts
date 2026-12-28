// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { slashCommandCompletion } from "@plainva/ui";

/**
 * Where a `/` opens the slash menu (review tags-und-slash 1, B-F2): at the start of a line, after a space or a bracket,
 * and after a character of a script written without spaces — never inside a word, where `Code/Text` + Enter removed
 * `/Text` and `Nacht/Tag` + Enter wrote a date. Asked for (the phone's ＋, Ctrl+Space), it opens anywhere. The phone
 * runs the same source: apps/mobile/src/services/slashSupport.test.ts.
 */

function opens(doc: string, explicit = false): boolean {
  const state = EditorState.create({ doc });
  return slashCommandCompletion(new CompletionContext(state, doc.length, explicit)) !== null;
}

describe("where a slash opens the menu", () => {
  it("not inside a word, whatever its letters", () => {
    expect.hasAssertions();
    for (const doc of ["Code/Text", "Nacht/Tag", "Datum/Uhrzeit", "date/time", "and/or", "a1/x", "2024/12", "über/da", "año/h", "Ελλάδα/t", "Москва/д", "हिन्दी/x"]) {
      expect(opens(doc), doc).toBe(false);
    }
  });

  it("at the start of a line, after a space, a tab or a bracket, as before", () => {
    expect.hasAssertions();
    for (const doc of ["/", "/date", "Met /date", "a\n/h1", "x\t/da", "(/da", "[/time", "- /task", "> /quote", "**/b", "_/x", "https:/"]) {
      expect(opens(doc), doc).toBe(true);
    }
  });

  it("after a character of a script written without spaces between words", () => {
    expect.hasAssertions();
    for (const doc of ["今日は/date", "テスト/time", "ひらがな/x", "コーヒー/x", "中文/heute", "日期/date", "ภาษาไทย/x", "𠀀/x"]) {
      expect(opens(doc), doc).toBe(true);
    }
  });

  it("after an emoji that ends in a variation selector or a keycap, and after a mark on such a script's character (review 2, B-F6)", () => {
    expect.hasAssertions();
    for (const doc of ["❤️/date", "☺️/x", "1️⃣/x", "Text ❤️/da", "か\u3099/x", "😀/x", "👍🏽/x"]) expect(opens(doc), doc).toBe(true);
    // A mark on a letter of a word still continues the word.
    for (const doc of ["e\u0301/x", "Cafe\u0301/da", "हिन्दी/x"]) expect(opens(doc), doc).toBe(false);
  });

  it("anywhere when it is asked for: the phone's ＋ and Ctrl+Space", () => {
    expect.hasAssertions();
    for (const doc of ["Code/", "Nacht/Tag", "date/time"]) expect(opens(doc, true), doc).toBe(true);
  });
});
