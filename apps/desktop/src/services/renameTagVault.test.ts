import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { renameTagAcrossVault, normalizeRenameTarget } from "@plainva/ui";
import { contentHasTag, extractLinksAndTags, isValidTagName, parseMarkdownAst, renameTagInText } from "@plainva/core";

function vault(seed: Record<string, string>, unreadable: string[] = []) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    deps: {
      findNotesWithTag: async () => [...files.keys()],
      readTextFile: async (p: string) => {
        if (unreadable.includes(p)) throw new Error("locked");
        return files.get(p) ?? "";
      },
      writeTextFile: async (p: string, c: string) => { files.set(p, c); },
      rename: renameTagInText,
    },
  };
}

describe("renameTagAcrossVault", () => {
  it("rewrites frontmatter and inline occurrences", async () => {
    const v = vault({
      "a.md": "---\ntags: [work]\n---\n\nSee #work today.\n",
      "b.md": "Nothing here.\n",
    });
    const res = await renameTagAcrossVault(v.deps, "work", "job");
    expect(res.notes).toBe(1);
    expect(v.files.get("a.md")).toContain("job");
    expect(v.files.get("a.md")).not.toContain("#work");
    expect(v.files.get("b.md")).toBe("Nothing here.\n");
  });

  it("skips a note it cannot read and still renames the rest", async () => {
    const v = vault({ "a.md": "#work\n", "b.md": "#work\n" }, ["a.md"]);
    const res = await renameTagAcrossVault(v.deps, "work", "job");
    // Half a vault renamed beats none: aborting leaves the same split state
    // minus the work that did succeed.
    expect(res).toEqual({ notes: 1, failed: 1 });
    expect(v.files.get("b.md")).toContain("#job");
  });

  it("goes on past a note whose tag another value refers to, and counts it", async () => {
    // `other: *t` reads the same text as the tags: renamed in place it would change as well, and the writer
    // refuses that note. The search for the notes with the tag threw there, and nothing was renamed at all.
    const anchored = "---\ntags: &t work, home\nother: *t\n---\nx\n";
    const v = vault({ "a.md": anchored, "b.md": "---\ntags: work\n---\nx\n" });
    // The index's search (`findNotesWithTag`): every note whose text carries the tag.
    const deps = { ...v.deps, findNotesWithTag: async (tag: string) => [...v.files].filter(([, text]) => contentHasTag(text, tag)).map(([path]) => path) };
    expect(await renameTagAcrossVault(deps, "work", "job")).toEqual({ notes: 1, failed: 1 });
    expect(v.files.get("a.md")).toBe(anchored);
    expect(v.files.get("b.md")).toBe("---\ntags: job\n---\nx\n");
  });

  it("counts notes CHANGED, not notes examined", async () => {
    // The index can be a moment stale — a note that no longer carries the tag
    // must not inflate the number the user is told.
    const v = vault({ "a.md": "#work\n", "stale.md": "no tag anymore\n" });
    expect((await renameTagAcrossVault(v.deps, "work", "job")).notes).toBe(1);
  });
});

describe("normalizeRenameTarget", () => {
  it("accepts a name typed with a leading hash", () => {
    expect(normalizeRenameTarget("#job", "work", isValidTagName)).toEqual({ name: "job" });
  });
  it("refuses empty and unchanged names quietly, and says when a name cannot be a tag", () => {
    expect(normalizeRenameTarget("   ", "work", isValidTagName)).toEqual({ refused: "empty", name: "" });
    expect(normalizeRenameTarget("work", "work", isValidTagName)).toEqual({ refused: "unchanged", name: "work" });
    expect(normalizeRenameTarget("has space", "work", isValidTagName)).toEqual({ refused: "invalid", name: "has space" });
    expect(normalizeRenameTarget("#a.b", "work", isValidTagName)).toEqual({ refused: "invalid", name: "a.b" });
  });
});

describe("rename, then read (finding 2026-12-28)", () => {
  const SEED = {
    "a.md": "---\ntags: [work]\n---\nSee #work and #work/sub today.\n",
    "b.md": "Plain #work.\n",
  };
  /** The tags the index reads from a note: the same parse and scan the indexer runs. */
  const indexed = (text: string) => new Set(extractLinksAndTags(parseMarkdownAst(text, { preserveObsidianSyntax: true }), text).tags.map((tag) => String(tag.name)));

  it("a name it takes is the tag the index reads afterwards, and the old one is gone", async () => {
    expect.hasAssertions();
    for (const name of ["job", "Work", "a/b", "y1984", "x_y", "über", "日本"]) {
      const target = normalizeRenameTarget(name, "work", isValidTagName);
      expect(target, name).toEqual({ name });
      const v = vault(SEED);
      expect((await renameTagAcrossVault(v.deps, "work", name)).notes, name).toBe(2);
      const a = indexed(v.files.get("a.md")!);
      const b = indexed(v.files.get("b.md")!);
      expect([a.has(name), a.has(`${name}/sub`), b.has(name)], name).toEqual([true, true, true]);
      expect([a.has("work"), a.has("work/sub"), b.has("work")], name).toEqual([false, false, false]);
    }
  });

  it("a name it refuses is one the index would not read: renamed anyway, the tag would leave the pane", async () => {
    expect.hasAssertions();
    for (const name of ["📚", "books📚", "❤️", "a.b", "c++", "x©", "1984", "a#b"]) {
      expect(normalizeRenameTarget(name, "work", isValidTagName), name).toEqual({ refused: "invalid", name });
      // What the old check let through: the rename writes, and the body's tag is no longer read as `name`.
      const v = vault(SEED);
      await renameTagAcrossVault(v.deps, "work", name);
      expect(indexed(v.files.get("b.md")!).has(name), name).toBe(false);
    }
  });

  it("the tag tree says why a name was refused, instead of renaming in silence", () => {
    expect.hasAssertions();
    const source = readFileSync(new URL("../components/TagTree.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/refused === "invalid"[^\n]*tags\.renameInvalid/);
  });
});
