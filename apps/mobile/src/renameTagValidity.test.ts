import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractLinksAndTags, isValidTagName, parseMarkdownAst, renameTagInText } from "@plainva/core";
import { normalizeRenameTarget, renameTagAcrossVault } from "@plainva/ui";

/**
 * Renaming a tag on the phone (finding 2026-12-28): the rename takes exactly the names the reading rule reads as one
 * whole tag afterwards, and the tags screen says why a name is refused. The desktop pins the same oracle in
 * apps/desktop/src/services/renameTagVault.test.ts.
 */

const SEED = { "a.md": "---\ntags: [work]\n---\nSee #work and #work/sub today.\n", "b.md": "Plain #work.\n" };

function vault() {
  const files = new Map(Object.entries(SEED));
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
  it("a name it takes is the tag the index reads afterwards, and the old one is gone", async () => {
    expect.hasAssertions();
    for (const name of ["job", "Work", "a/b", "y1984", "über"]) {
      expect(normalizeRenameTarget(`#${name}`, "work", isValidTagName), name).toEqual({ name });
      const v = vault();
      await renameTagAcrossVault(v.deps, "work", name);
      const a = indexed(v.files.get("a.md")!);
      expect([a.has(name), a.has(`${name}/sub`), indexed(v.files.get("b.md")!).has(name), a.has("work")], name).toEqual([true, true, true, false]);
    }
  });

  it("refuses a name the index would not read, which renamed anyway would take the tag out of the list", async () => {
    expect.hasAssertions();
    for (const name of ["📚", "books📚", "a.b", "c++", "1984"]) {
      expect(normalizeRenameTarget(name, "work", isValidTagName), name).toEqual({ refused: "invalid", name });
      const v = vault();
      await renameTagAcrossVault(v.deps, "work", name);
      expect(indexed(v.files.get("b.md")!).has(name), name).toBe(false);
    }
  });

  it("the tags screen says why a name was refused, instead of renaming in silence", () => {
    expect.hasAssertions();
    const source = readFileSync(new URL("./TagsScreen.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/refused === "invalid"[^\n]*tags\.renameInvalid/);
  });
});
