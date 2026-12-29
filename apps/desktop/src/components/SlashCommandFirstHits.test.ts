import { afterAll, describe, expect, it } from "vitest";
import i18n from "@plainva/ui/i18n";
import { filterSlashCommands } from "@plainva/ui";

/**
 * Date and time came into a menu people had learned (issue #223). They take no first hit from an older entry (review
 * tags-und-slash 1, B-F1): what `/e` + Enter, `/da` + Enter or `/no` + Enter picked before, it picks now, in every
 * language. Only a word of the new entries written out takes the first place: `/date` everywhere, and `/data`, which
 * is the word for date in Italian, Polish and Portuguese. Measured over the reviewer's inputs: every letter and pair.
 */

const LATER = new Set(["date", "time", "datetime"]);
const LANGUAGES = ["en", "de", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"];
const letters = "abcdefghijklmnopqrstuvwxyzäöüßéèàçñ";
const QUERIES = new Set<string>(["dat", "date", "datu", "datum", "tim", "time", "zei", "zeit", "uhr", "heu", "heute", "tod", "today", "now", "jetzt", "tag", "data", "day", "ora", "hora", "heure", "tijd", "godzina", "fecha", "et", "und", "and", "en"]);
for (const a of letters) {
  QUERIES.add(a);
  for (const b of letters) QUERIES.add(a + b);
}

afterAll(() => i18n.changeLanguage("en"));

describe("the slash menu's first hit, with date and time in it", () => {
  it("stays the older entry's, except where a word of the new ones is written out", async () => {
    expect.hasAssertions();
    const taken: string[] = [];
    for (const language of LANGUAGES) {
      await i18n.changeLanguage(language);
      for (const query of QUERIES) {
        const hits = filterSlashCommands(`/${query}`).map((hit) => String(hit.type));
        const older = hits.filter((type) => !LATER.has(type));
        if (older.length > 0 && hits[0] !== older[0]) taken.push(`${language} /${query} ${hits[0]}`);
      }
    }
    expect(taken.sort()).toEqual(
      [...LANGUAGES.map((language) => `${language} /date date`), "it /data date", "pl /data date", "pt-BR /data date"].sort(),
    );
  });

  it("finds the new entries by their words, and by the joining word of a title never", async () => {
    expect.hasAssertions();
    await i18n.changeLanguage("de");
    expect(filterSlashCommands("/heute").map((hit) => hit.type)).toEqual(["date", "datetime"]);
    expect(filterSlashCommands("/uhrzeit").map((hit) => hit.type)).toEqual(["time", "datetime"]);
    await i18n.changeLanguage("fr");
    expect(filterSlashCommands("/heure").map((hit) => hit.type)[0]).toBe("time");
    expect(filterSlashCommands("/et").map((hit) => hit.type)).not.toContain("datetime");
    // An older entry is found by every word of its title, as it always was: "Code en ligne" by "/en".
    expect(filterSlashCommands("/en").map((hit) => hit.type)).toContain("inlinecode");
    await i18n.changeLanguage("en");
    expect(filterSlashCommands("/and").map((hit) => hit.type)).not.toContain("datetime");
    // Behind the older entries of its section: "/ti" is Heading 1 (title) first, then the time.
    expect(filterSlashCommands("/ti").map((hit) => hit.type).slice(0, 2)).toEqual(["h1", "time"]);
  });
});
