import { describe, expect, it } from "vitest";
import { dailyNoteExcerpt, EXCERPT_CHARS, EXCERPT_READ_CHARS } from "@plainva/ui";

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
});
