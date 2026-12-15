import { describe, expect, it } from "vitest";
import { dailyNoteExcerpt, EXCERPT_CHARS, EXCERPT_READ_CHARS } from "@plainva/ui";
import { within } from "../../../../packages/core/test/helpers/timeBudget";

/** The daily note's first words on Today's card (plan "Heute als Tagesstrom"): what Today does not show already. */
describe("dailyNoteExcerpt", () => {
  it("leaves out the front matter, the headings and the journal section, and keeps the words", () => {
    expect.hasAssertions();
    const note = [
      "---", "tags: [daily]", "---",
      "# Montag, 7. Dezember",
      "Schwerpunkt heute: **Release 0.9.2** vorbereiten.",
      "## Journal",
      "- 08:40 Angebot für Müller geprüft",
      "- 10:15 Bildschirmfotos sortiert",
      "### unter dem Journal",
      "- auch Journal",
      "## Notizen",
      "- [ ] Offene Punkte aus der [[Wochenplanung|Planung]] durchgehen ^ab12cd",
      "> Zitat mit [Link](https://example.com)",
    ].join("\n");
    expect(dailyNoteExcerpt(note, "Journal")).toBe("Schwerpunkt heute: Release 0.9.2 vorbereiten. Offene Punkte aus der Planung durchgehen Zitat mit Link");
  });

  it("says nothing for an empty note, a note of only headings and journal, and skips code and embeds", () => {
    expect.hasAssertions();
    expect(dailyNoteExcerpt("", "Journal")).toBe("");
    expect(dailyNoteExcerpt("---\na: 1\n---\n# Tag\n## Journal\n- 09:00 x\n", "Journal")).toBe("");
    expect(dailyNoteExcerpt("```\ncode\n```\n![[bild.png]]\n---\nText", "Journal")).toBe("Text");
  });

  it("stops at its length and reads only the start of a long note", () => {
    expect.hasAssertions();
    const long = `${"Wort ".repeat(5000)}`;
    const excerpt = dailyNoteExcerpt(long, "Journal");
    expect(excerpt.length).toBeLessThanOrEqual(EXCERPT_CHARS);
    expect(excerpt.endsWith("…")).toBe(true);
    // Words after the read window never show, however short the start is.
    expect(dailyNoteExcerpt(`${"\n".repeat(EXCERPT_READ_CHARS)}spät`, "Journal")).toBe("");
  });

  it("matches the journal heading as the vault names it, in any case", () => {
    expect.hasAssertions();
    expect(dailyNoteExcerpt("## Tagebuch\n- 09:00 x\n## Rest\nbleibt", "tagebuch")).toBe("bleibt");
  });

  it("never shows what is hidden — Obsidian and HTML comments, also over lines — nor a callout's mark or a formula (review, round 1, rule 9)", () => {
    expect.hasAssertions();
    expect(dailyNoteExcerpt("Sichtbar %% geheim %% weiter", "Journal")).toBe("Sichtbar weiter");
    expect(dailyNoteExcerpt("Vorn %% Beginn\nnoch geheim\nEnde %% hinten", "Journal")).toBe("Vorn hinten");
    expect(dailyNoteExcerpt("%%\nganz geheim\n%%\nDanach", "Journal")).toBe("Danach");
    expect(dailyNoteExcerpt("A <!-- still --> B", "Journal")).toBe("A B");
    expect(dailyNoteExcerpt("<!--\nverborgen\n-->\nSichtbar", "Journal")).toBe("Sichtbar");
    expect(dailyNoteExcerpt("> [!note] Titel des Hinweises\n> Inhalt", "Journal")).toBe("Titel des Hinweises Inhalt");
    expect(dailyNoteExcerpt("> [!tip]- Zugeklappt", "Journal")).toBe("Zugeklappt");
    expect(dailyNoteExcerpt("$$ x^2 $$\nText", "Journal")).toBe("Text");
    expect(dailyNoteExcerpt("$$\nx^2 + y^2\n$$\nNach der Formel", "Journal")).toBe("Nach der Formel");
    expect(dailyNoteExcerpt("Inline $$x^2$$ Formel", "Journal")).toBe("Inline Formel");
  });

  it("reads a comment mark in code as code: it swallows nothing after it (review of the day stream, round 2, F5)", () => {
    expect.hasAssertions();
    // In a fenced block: the block stays out, the words after it stay in.
    expect(dailyNoteExcerpt("```\nx %% y\n```\nDanach", "Journal")).toBe("Danach");
    expect(dailyNoteExcerpt("~~~html\n<!-- Vorlage\n~~~\nDanach", "Journal")).toBe("Danach");
    // In inline code, of one or more backticks.
    expect(dailyNoteExcerpt("Rechne `a %% b` aus\nZweite Zeile", "Journal")).toBe("Rechne a %% b aus Zweite Zeile");
    expect(dailyNoteExcerpt("Ein ``<!--`` Zeichen\nweiter", "Journal")).toBe("Ein <!-- Zeichen weiter");
    // A real comment after the code still hides, and a lone backtick opens no code.
    expect(dailyNoteExcerpt("`%%` und %% geheim %% offen", "Journal")).toBe("%% und offen");
    expect(dailyNoteExcerpt("Ein ` allein %% geheim %% sichtbar", "Journal")).toBe("Ein ` allein sichtbar");
    // A fence inside a comment is the comment's.
    expect(dailyNoteExcerpt("%%\n```\n%%\nSichtbar", "Journal")).toBe("Sichtbar");
  });

  it("finds code blocks by the one fence rule: a longer fence holds a shorter one, a fence in a quote or a callout is one (follow-up review, N6)", () => {
    expect.hasAssertions();
    // A fence of four holds a fence of three: the inner one neither ends the block nor lets a mark out.
    expect(dailyNoteExcerpt("````\n```\nx %% y\n```\n````\nDanach", "Journal")).toBe("Danach");
    // In a quote and in a callout: the code stays out, the words around it stay in.
    expect(dailyNoteExcerpt("> Zitat\n> ```\n> a <!-- b\n> ```\nDanach", "Journal")).toBe("Zitat Danach");
    expect(dailyNoteExcerpt("> [!note] Hinweis\n> ```\n> %% nicht geheim\n> ```\n> Text", "Journal")).toBe("Hinweis Text");
  });

  it("stays linear on comment marks that never close", () => {
    expect.hasAssertions();
    const text = `${"%% ".repeat(20_000)}\n${"<!-- ".repeat(20_000)}`;
    // The budget through the shared helper, scaled to the core the test runs on (time-budgets.test.ts).
    expect(within(200, () => dailyNoteExcerpt(text, "Journal"))).toBe("");
  });
});
