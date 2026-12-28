import { describe, it, expect } from "vitest";
import { renameTagAcrossVault, normalizeRenameTarget } from "@plainva/ui";
import { contentHasTag, extractLinksAndTags, parseMarkdownAst, renameTagInText } from "@plainva/core";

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
  it("takes a name typed with the hash in front, and the name written is the one reported", () => {
    expect(normalizeRenameTarget("#job", "work")).toEqual({ name: "job" });
    // `##job` and ` #job` rename to `job`: the success message names what was written (review C-F3).
    expect(normalizeRenameTarget("##job", "work")).toEqual({ name: "job" });
    expect(normalizeRenameTarget(" #job", "work")).toEqual({ name: "job" });
  });
  it("refuses empty and unchanged names quietly; whether the notes take a name is the rename's to say", () => {
    expect(normalizeRenameTarget("   ", "work")).toEqual({ refused: "empty", name: "" });
    expect(normalizeRenameTarget("##", "work")).toEqual({ refused: "empty", name: "" });
    expect(normalizeRenameTarget("work", "work")).toEqual({ refused: "unchanged", name: "work" });
    expect(normalizeRenameTarget("#a.b", "work")).toEqual({ name: "a.b" });
  });
});

describe("rename, then read (finding 2026-12-28)", () => {
  const IN_TEXT = {
    "a.md": "---\ntags: [work]\n---\nSee #work and #work/sub today.\n",
    "b.md": "Plain #work.\n",
  };
  const ONLY_PROPERTIES = {
    "a.md": "---\ntags: [work, home]\n---\nNo tag in the text.\n",
    "b.md": "---\ntags:\n  - work/sub\n---\nNone here either.\n",
  };
  /** The tags the index reads from a note: the same parse and scan the indexer runs. */
  const indexed = (text: string) => new Set(extractLinksAndTags(parseMarkdownAst(text, { preserveObsidianSyntax: true }), text).tags.map((tag) => String(tag.name)));

  it("where the tag stands in the text, a name it takes is the tag the index reads afterwards, and the old one is gone", async () => {
    expect.hasAssertions();
    for (const name of ["job", "Work", "a/b", "y1984", "x_y", "über", "日本"]) {
      const v = vault(IN_TEXT);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toEqual({ notes: 2, failed: 0 });
      const a = indexed(v.files.get("a.md")!);
      const b = indexed(v.files.get("b.md")!);
      expect([a.has(name), a.has(`${name}/sub`), b.has(name)], name).toEqual([true, true, true]);
      expect([a.has("work"), a.has("work/sub"), b.has("work")], name).toEqual([false, false, false]);
    }
  });

  it("where the tag stands in the text, a name the text would not read is refused, and no note is written", async () => {
    expect.hasAssertions();
    for (const name of ["📚", "books📚", "❤️", "a.b", "c++", "x©", "1984", "a#b"]) {
      // What a rename to it would do: the body's tag is no longer read as `name` — it would leave the pane.
      expect(indexed(renameTagInText(IN_TEXT["b.md"], "work", name).content).has(name), name).toBe(false);
      const v = vault(IN_TEXT);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toMatchObject({ notes: 0, failed: 0, refused: "text" });
      expect(Object.fromEntries(v.files), name).toEqual(IN_TEXT);
    }
    // One note with the tag in the text holds back the notes that carry it only in their properties.
    const mixed = { ...ONLY_PROPERTIES, "c.md": "Plain #work.\n" };
    const v = vault(mixed);
    expect(await renameTagAcrossVault(v.deps, "work", "a.b")).toMatchObject({ notes: 0, failed: 0, refused: "text" });
    expect(Object.fromEntries(v.files)).toEqual(mixed);
  });

  it("where the tag stands only in the properties, every name they read as that tag is taken, as before", async () => {
    expect.hasAssertions();
    for (const name of ["📚buecher", "2024", "a.b", "c++", "job", "Work"]) {
      const v = vault(ONLY_PROPERTIES);
      expect(await renameTagAcrossVault(v.deps, "work", name), name).toEqual({ notes: 2, failed: 0 });
      const a = indexed(v.files.get("a.md")!);
      const b = indexed(v.files.get("b.md")!);
      expect([a.has(name), a.has("home"), b.has(`${name}/sub`), a.has("work"), b.has("work/sub")], name).toEqual([true, true, true, false, false]);
    }
  });

  it("where the properties would not read the name as this one tag, it is refused", async () => {
    expect.hasAssertions();
    const lineForm = { "a.md": "---\ntags: work\n---\nNo tag in the text.\n" };
    // Renamed anyway, `tags: a,b` is read as the two tags `a` and `b`.
    expect(indexed(renameTagInText(lineForm["a.md"], "work", "a,b").content)).toEqual(new Set(["a", "b"]));
    const v = vault(lineForm);
    expect(await renameTagAcrossVault(v.deps, "work", "a,b")).toEqual({ notes: 0, failed: 0, refused: "properties" });
    expect(Object.fromEntries(v.files)).toEqual(lineForm);
  });

  it("a note that changes between the check and the write is not written, and counted (review tags-und-slash 2, C-F6)", async () => {
    expect.hasAssertions();
    const files = new Map<string, string>([["a.md", "---\ntags: [work]\n---\nx\n"], ["b.md", "---\ntags: [work]\n---\ny\n"]]);
    let reads = 0;
    const deps = {
      findNotesWithTag: async () => [...files.keys()],
      readTextFile: async (p: string) => {
        reads += 1;
        // After the two reads of the check, b.md gains the tag in its text.
        if (reads === 3) files.set("b.md", "---\ntags: [work]\n---\ny #work\n");
        return files.get(p) ?? "";
      },
      writeTextFile: async (p: string, c: string) => { files.set(p, c); },
      rename: renameTagInText,
    };
    expect(await renameTagAcrossVault(deps, "work", "a.b")).toEqual({ notes: 1, failed: 1 });
    expect(files.get("b.md")).toBe("---\ntags: [work]\n---\ny #work\n");
  });

  it("a refusal in the text names the place, a child too, with the name it would have become (C-F7)", async () => {
    expect.hasAssertions();
    const v = vault({ "a.md": "---\ntags: [work]\n---\nNo tag.\n", "b.md": "See #work/sub.\n" });
    expect(await renameTagAcrossVault(v.deps, "work", "a.b")).toEqual({ notes: 0, failed: 0, refused: "text", refusedAt: { old: "work/sub", name: "a.b/sub" } });
    // `#2024/sub` is read: the child takes a name of digits (C-F5).
    expect(await renameTagAcrossVault(v.deps, "work", "2024")).toEqual({ notes: 2, failed: 0 });
    expect(v.files.get("b.md")).toBe("See #2024/sub.\n");
  });
});
