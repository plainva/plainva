import { describe, expect, it } from "vitest";
import { extractLinksAndTags, parseMarkdownAst, renameTagInText } from "@plainva/core";
import { normalizeRenameTarget, renameTagAcrossVault } from "@plainva/ui";

/**
 * Renaming a tag on the phone (finding 2026-12-28): a rename takes a name only where every note that carries the tag
 * reads it afterwards as that tag — in the text by the reading rule, in the properties by their own reading. The desktop
 * pins the same oracle in apps/desktop/src/services/renameTagVault.test.ts; what the tags screen shows,
 * TagsScreenRenameRefusal.test.tsx.
 */

const IN_TEXT = { "a.md": "---\ntags: [work]\n---\nSee #work and #work/sub today.\n", "b.md": "Plain #work.\n" };
const ONLY_PROPERTIES = { "a.md": "---\ntags: [work, home]\n---\nNo tag in the text.\n", "b.md": "---\ntags:\n  - work/sub\n---\nNone.\n" };

function vault(seed: Record<string, string>) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    deps: {
      findNotesWithTag: async () => [...files.keys()],
      readTextFile: async (path: string) => files.get(path) ?? "",
      writeTextFile: async (path: string, content: string) => { files.set(path, content); },
      rename: renameTagInText,
    },
  };
}
const indexed = (text: string) => new Set(extractLinksAndTags(parseMarkdownAst(text, { preserveObsidianSyntax: true }), text).tags.map((tag) => String(tag.name)));

describe("renaming a tag on the phone", () => {
  it("where the tag stands in the text, a name it takes is the tag the index reads afterwards, and the old one is gone", async () => {
    expect.hasAssertions();
    for (const name of ["job", "Work", "a/b", "y1984", "über"]) {
      expect(normalizeRenameTarget(`#${name}`, "work"), name).toEqual({ name });
      const v = vault(IN_TEXT);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toEqual({ notes: 2, failed: 0 });
      const a = indexed(v.files.get("a.md")!);
      expect([a.has(name), a.has(`${name}/sub`), indexed(v.files.get("b.md")!).has(name), a.has("work")], name).toEqual([true, true, true, false]);
    }
  });

  it("where the tag stands in the text, a name the text would not read is refused, and nothing is written", async () => {
    expect.hasAssertions();
    for (const name of ["📚", "books📚", "a.b", "c++", "1984"]) {
      expect(indexed(renameTagInText(IN_TEXT["b.md"], "work", name).content).has(name), name).toBe(false);
      const v = vault(IN_TEXT);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toMatchObject({ notes: 0, failed: 0, refused: "text" });
      expect(Object.fromEntries(v.files), name).toEqual(IN_TEXT);
    }
  });

  it("where the tag stands only in the properties, every name they read as that tag is taken", async () => {
    expect.hasAssertions();
    for (const name of ["📚buecher", "2024", "a.b"]) {
      const v = vault(ONLY_PROPERTIES);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toEqual({ notes: 2, failed: 0 });
      expect([indexed(v.files.get("a.md")!).has(name), indexed(v.files.get("b.md")!).has(`${name}/sub`)], name).toEqual([true, true]);
    }
    const lineForm = { "a.md": "---\ntags: work\n---\nNone.\n" };
    const v = vault(lineForm);
    expect(await renameTagAcrossVault(v.deps, "work", "a,b")).toEqual({ notes: 0, failed: 0, refused: "properties" });
    expect(Object.fromEntries(v.files)).toEqual(lineForm);
  });
});
