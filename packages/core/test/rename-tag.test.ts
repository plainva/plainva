import { describe, it, expect } from "vitest";
import { renameTagInText, isValidTagName, contentHasTag, tagRenameRefusal, textRenameRefusal } from "../src/vault/renameTag.ts";

describe("renameTagInText", () => {
  it("renames inline body tags and their subtags", () => {
    const r = renameTagInText("# N\nDo #work and #work/urgent today", "work", "job");
    expect(r.changed).toBe(true);
    expect(r.content).toBe("# N\nDo #job and #job/urgent today");
  });

  it("leaves an unrelated tag whose LATER segment is the name (#area/work)", () => {
    const r = renameTagInText("#area/work here", "work", "job");
    expect(r.changed).toBe(false);
    expect(r.content).toBe("#area/work here");
  });

  it("leaves a longer tag that merely starts with the name (#workflow)", () => {
    expect(renameTagInText("#workflow tag", "work", "job").changed).toBe(false);
  });

  it("renames frontmatter tags in an inline array", () => {
    const r = renameTagInText("---\ntags: [work, home]\n---\nbody", "work", "job");
    expect(r.changed).toBe(true);
    expect(r.content).toContain("job");
    expect(r.content).not.toContain("work");
    expect(r.content).toContain("body");
  });

  it("renames frontmatter tags in a block list and the body inline together", () => {
    const src = "---\ntags:\n  - work\n  - other\n---\nSee #work.";
    const r = renameTagInText(src, "work", "job");
    expect(r.changed).toBe(true);
    expect(r.content).toContain("- job");
    expect(r.content).toContain("- other");
    expect(r.content).toContain("See #job.");
  });

  it("leaves a #old inside a frontmatter string value alone", () => {
    const r = renameTagInText('---\ntitle: "meeting #work notes"\n---\nbody', "work", "job");
    expect(r.changed).toBe(false);
  });

  it("renames a body tag behind an empty properties block, rule or not", () => {
    // `---` on `---` was read as a block that ran to the next rule: the tags
    // in between counted as its text and were left alone.
    const r = renameTagInText("---\n---\nDo #work today.\n\n---\n\nAnd #work/later.\n", "work", "job");
    expect(r.content).toBe("---\n---\nDo #job today.\n\n---\n\nAnd #job/later.\n");
    expect(contentHasTag("---\r\n---\r\n#work\r\n\r\n---\r\n", "work")).toBe(true);
  });

  it("is a no-op when the tag is absent or the names are equal", () => {
    expect(renameTagInText("nothing here", "work", "job").changed).toBe(false);
    expect(renameTagInText("#work", "work", "work").changed).toBe(false);
  });

  it("contentHasTag detects inline, subtag and frontmatter occurrences", () => {
    expect(contentHasTag("do #work now", "work")).toBe(true);
    expect(contentHasTag("do #work/urgent now", "work")).toBe(true);
    expect(contentHasTag("---\ntags: [work]\n---\nx", "work")).toBe(true);
    expect(contentHasTag("#workflow only", "work")).toBe(false);
    expect(contentHasTag("nothing", "work")).toBe(false);
  });

  it("isValidTagName rejects empty and whitespace names", () => {
    expect(isValidTagName("job")).toBe(true);
    expect(isValidTagName("#job")).toBe(true);
    expect(isValidTagName("")).toBe(false);
    expect(isValidTagName("two words")).toBe(false);
  });

  it("isValidTagName takes exactly the names the reading rule reads as one whole tag", () => {
    // What the rule reads (tagRule.ts): letters, digits, `_`, `-` and `/`, not digits alone.
    for (const name of ["job", "Job", "a/b", "a/b/c", "y1984", "x_y", "work-2", "über", "日本", "#job"]) expect(isValidTagName(name), name).toBe(true);
    // `#a.b` reads as the tag `a` and text, `#📚` and `#1984` as no tag: a rename to them lost the tag (finding 2026-12-28).
    for (const name of ["📚", "books📚", "❤️", "a.b", "c++", "x©", "1984", "a#b", "##", "a,b", "a b", "\tjob\nx"]) expect(isValidTagName(name), name).toBe(false);
  });

  it("tagRenameRefusal asks the place the tag stands: the text by the rule, the properties by their own reading", () => {
    expect.hasAssertions();
    const inText = "---\ntags: [work]\n---\nSee #work.\n";
    const childInText = "See #work/sub.\n";
    const onlyProperties = "---\ntags: [work, home]\n---\nNo tag here.\n";
    const lineForm = "---\ntags: work\n---\nNo tag here.\n";
    // In the text, only what the rule reads as one whole tag.
    for (const name of ["📚buecher", "2024", "a.b", "c++"]) {
      expect(tagRenameRefusal(inText, "work", name), name).toBe("text");
      // A child is asked for what it becomes: `#2024/sub` is read, `#a.b/sub` is not (review 2, C-F5).
      expect(tagRenameRefusal(childInText, "work", name), name).toBe(name === "2024" ? null : "text");
      // Only in the properties: they read the name as the tag, as they did before 2026-12-28 (review C-F2).
      expect(tagRenameRefusal(onlyProperties, "work", name), name).toBeNull();
    }
    for (const name of ["job", "Work", "a/b", "über"]) expect(tagRenameRefusal(inText, "work", name), name).toBeNull();
    // A comma in a line of properties makes two tags: not this one tag.
    expect(tagRenameRefusal(lineForm, "work", "a,b")).toBe("properties");
    expect(tagRenameRefusal(lineForm, "work", "a.b")).toBeNull();
    // A note that does not carry the tag, and the unchanged name, refuse nothing.
    expect(tagRenameRefusal("Plain #other.\n", "work", "a.b")).toBeNull();
    expect(tagRenameRefusal(inText, "work", "work")).toBeNull();
  });

  it("blank space is refused everywhere, in the properties too (review tags-und-slash 2, C-F10)", () => {
    expect.hasAssertions();
    const forms = ["---\ntags: work\n---\nText.\n", "---\ntags:\n  - work\n---\nText.\n", "---\ntags: [work]\n---\nText.\n"];
    for (const note of forms) {
      for (const name of ["my books", "my\tbooks", "my\u00a0books", "my\u3000books"]) {
        expect(tagRenameRefusal(note, "work", name), `${JSON.stringify(note)} → ${JSON.stringify(name)}`).toBe("properties");
      }
      expect(tagRenameRefusal(note, "work", "books"), note).toBeNull();
    }
    // A note that does not carry the tag is not asked.
    expect(tagRenameRefusal("---\ntags: [home]\n---\nText.\n", "work", "my books")).toBeNull();
    expect(tagRenameRefusal("See #work.\n", "work", "my books")).toBe("text");
  });

  it("the text is the body below the properties: a `#work` in a property's value is not the text (review 2, C-F12)", () => {
    expect.hasAssertions();
    const note = "---\ntitle: Notizen zu #work\ntags: [work]\n---\nNo tag here.\n";
    expect(textRenameRefusal(note, "work", "a.b")).toBeNull();
    expect(tagRenameRefusal(note, "work", "a.b")).toBeNull();
  });

  it("textRenameRefusal names the place that refuses, with the name it would be written as (review 2, C-F7)", () => {
    expect.hasAssertions();
    expect(textRenameRefusal("See #work/sub.\n", "work", "a.b")).toEqual({ old: "work/sub", name: "a.b/sub" });
    expect(textRenameRefusal("See #work and #work/sub.\n", "work", "a.b")).toEqual({ old: "work", name: "a.b" });
    expect(textRenameRefusal("See #work/sub.\n", "work", "2024")).toBeNull();
    expect(textRenameRefusal("See #2024.\n", "work", "a.b")).toBeNull();
  });
});

/**
 * A tag is renamed as the index reads it (ADR 0009, addendum 2026-10-22). The
 * index lists a number among the tags (`- 2024`) as the tag `2024`, as it is
 * written, and a text with commas directly under the key (`tags: a, b`) as its
 * parts; a rename that compared whole texts passed both by, and the old tag
 * stayed in the tree for that note.
 */
describe("renameTagInText finds a tag as the index reads it", () => {
  it("renames a number among the tags, as it is written", () => {
    expect(renameTagInText("---\ntags:\n  - 2024\n  - journal\n---\nbody", "2024", "year/2024")).toEqual({
      changed: true,
      content: "---\ntags:\n  - year/2024\n  - journal\n---\nbody",
    });
    expect(renameTagInText("---\ntags: [1.10, 1.1]\n---\nbody", "1.10", "v1.10").content).toBe("---\ntags: [v1.10, 1.1]\n---\nbody");
    expect(renameTagInText("---\ntags: 2024\n---\nbody", "2024", "year").content).toBe("---\ntags: year\n---\nbody");
    expect(contentHasTag("---\ntags: [2024]\n---\nx", "2024")).toBe(true);
  });

  it("renames a part of a text with commas where it stands in it, and its children", () => {
    expect(renameTagInText("---\ntags: work, home\n---\nbody", "work", "job").content).toBe("---\ntags: job, home\n---\nbody");
    expect(renameTagInText("---\ntags: home,  work/urgent ,x\n---\nbody", "work", "job").content).toBe("---\ntags: home,  job/urgent ,x\n---\nbody");
    expect(renameTagInText("---\ntags: workflow, home\n---\nbody", "work", "job").changed).toBe(false);
    expect(contentHasTag("---\ntags: a, work\n---\nx", "work")).toBe(true);
  });

  it("leaves an entry of a list whole, commas and all: the index reads it as one tag", () => {
    expect(renameTagInText('---\ntags: ["work, home"]\n---\nbody', "work", "job").changed).toBe(false);
  });

  it("writes a text over several lines anew, on one line, and quotes a new name YAML would read as a number", () => {
    expect(renameTagInText("---\ntags: work,\n  home\n---\nbody", "work", "job").content).toBe("---\ntags: job, home\n---\nbody");
    expect(renameTagInText("---\ntags:\n  - 2024\n---\nbody", "2024", "2025").content).toBe('---\ntags:\n  - "2025"\n---\nbody');
    expect(renameTagInText("---\ntags:\n  - journal\n---\nbody", "journal", "2024").content).toBe('---\ntags:\n  - "2024"\n---\nbody');
  });

  it("leaves the singular `tag` key alone: the index reads no tags from it, nor does Obsidian since 1.9 (open-items plan 3.144 no. 4)", () => {
    expect(renameTagInText("---\ntag: work, home\n---\nbody", "work", "job").changed).toBe(false);
    expect(renameTagInText("---\ntag:\n  - 2024\n---\nbody", "2024", "year").changed).toBe(false);
    expect(renameTagInText("---\ntag: work/a\n---\nbody", "work", "job").changed).toBe(false);
  });

  it("finds a tag another value of the block refers to, which cannot be renamed where it stands", () => {
    // `other: *t` reads the same text: renamed in place, it would change as well, and the writer refuses that.
    // The probe threw, and the search over the vault stopped at this note — for every other note too.
    const anchored = "---\ntags: &t work, home\nother: *t\n---\nx";
    expect(() => renameTagInText(anchored, "work", "job")).toThrow(/is shared through a YAML anchor and cannot be changed where it stands/);
    expect(contentHasTag(anchored, "work")).toBe(true);
    expect(contentHasTag(anchored, "play")).toBe(false);
    expect(contentHasTag("---\ntags: [&y 2024]\nyear: *y\n---\nx", "2024")).toBe(true);
  });
});
