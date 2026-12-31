import { describe, expect, it } from "vitest";
import { extractLinksAndTags, linkSpansIn, parseMarkdownAst } from "@plainva/core";
import { backlinkContexts, backlinkPlaces, excerptSegments, EXCERPT_AROUND_CHARS, EXCERPT_OWN_CHARS, type BacklinkTarget } from "@plainva/ui";

/**
 * A backlink's place with its surroundings (issue #239, both shells): the line
 * before and after the link's line, the link marked where the index says it
 * stands, cut where lines are long, from one reading of the note.
 */
const note = [
  "---",                                   // 1
  "related: \"[[Target]]\"",               // 2
  "---",                                   // 3
  "# Project",                             // 4
  "We met on Monday.",                     // 5
  "The plan is in [[Target|the target]] and [[Other]].", // 6
  "It ships next week.",                   // 7
  "",                                      // 8
  "## Tasks",                              // 9
  "- Parent item",                         // 10
  "  - [ ] Read [Target](Target.md) first", // 11
  "  - Sibling item",                      // 12
  "",                                      // 13
  "```",                                   // 14
  "code [[Target]]",                       // 15
  "```",                                   // 16
  "Alone [[Target]]",                      // 17
  "",                                      // 18
  "",                                      // 19
  "Far away",                              // 20
].join("\n");

const wiki: BacklinkTarget[] = [{ target: "Target", type: "wikilink" }];
const md: BacklinkTarget[] = [{ target: "Target.md", type: "markdown-link" }];
const targets = (line: number): BacklinkTarget[] => (line === 11 ? md : wiki);
const text = (n: number) => backlinkPlaces(note, [n], targets)[0]!.excerpt.map((l) => l.text);

describe("backlinkPlaces", () => {
  it("shows the line before and after the link's line, the link marked", () => {
    const [place] = backlinkPlaces(note, [6], targets);
    expect(place!.headings).toEqual(["Project"]);
    expect(place!.excerpt.map((l) => [l.own, l.text])).toEqual([
      [false, "We met on Monday."],
      [true, "The plan is in [[Target|the target]] and [[Other]]."],
      [false, "It ships next week."],
    ]);
    const own = place!.excerpt[1]!;
    expect(excerptSegments(own)).toEqual([
      { text: "The plan is in ", mark: false },
      { text: "[[Target|the target]]", mark: true },
      { text: " and [[Other]].", mark: false },
    ]);
  });

  it("marks a Markdown link by its kind and leaves the list marker and the task box off", () => {
    const own = backlinkPlaces(note, [11], targets)[0]!.excerpt.find((l) => l.own)!;
    expect(own.text).toBe("Read [Target](Target.md) first");
    expect(excerptSegments(own).filter((s) => s.mark).map((s) => s.text)).toEqual(["[Target](Target.md)"]);
    // A wiki target of the same name is another row of the index: nothing marked.
    const asWiki = backlinkPlaces(note, [11], () => wiki)[0]!.excerpt.find((l) => l.own)!;
    expect(asWiki.marks).toEqual([]);
  });

  it("leaves out the line before where it is the list parent the chain already names", () => {
    const place = backlinkPlaces(note, [11], targets)[0]!;
    expect(place.listParents).toEqual(["Parent item"]);
    expect(place.excerpt.map((l) => l.text)).toEqual(["Read [Target](Target.md) first", "Sibling item"]);
  });

  it("stops at a heading, a code fence, the properties block and more than one blank line", () => {
    // Line 5 has the heading above it: no line before.
    expect(text(5)).toEqual(["We met on Monday.", "The plan is in [[Target|the target]] and [[Other]]."]);
    // Line 7: a blank line, then the heading — nothing after.
    expect(text(7)[text(7).length - 1]).toBe("It ships next week.");
    // Line 17: the fence above it, two blank lines below it.
    expect(text(17)).toEqual(["Alone [[Target]]"]);
    // Line 4, the heading: the properties block above it is no surrounding.
    expect(text(4)[0]).toBe("# Project");
  });

  it("cuts a long own line around the link and a long line around it to a short stretch", () => {
    const long = `${"word ".repeat(120)}[[Target]]${" tail".repeat(120)}`;
    const before = "b".repeat(EXCERPT_AROUND_CHARS + 50);
    const after = "a".repeat(EXCERPT_AROUND_CHARS + 50);
    const [place] = backlinkPlaces([before, long, after].join("\n"), [2], () => wiki);
    const [b, own, a] = place!.excerpt;
    expect(own!.text.length).toBeLessThanOrEqual(EXCERPT_OWN_CHARS);
    expect(own!.cutStart).toBe(true);
    expect(own!.cutEnd).toBe(true);
    expect(excerptSegments(own!).filter((s) => s.mark).map((s) => s.text)).toEqual(["[[Target]]"]);
    expect(b!.text.length).toBe(EXCERPT_AROUND_CHARS);
    expect(b!.cutStart).toBe(true);
    expect(a!.text.length).toBe(EXCERPT_AROUND_CHARS);
    expect(a!.cutEnd).toBe(true);
  });

  it("keeps the context backlinkContexts gives, so the AI tools and the panels read one place alike", () => {
    const lines = [5, 6, 11, 17];
    const places = backlinkPlaces(note, lines, targets);
    expect(places.map(({ excerpt: _excerpt, ...context }) => context)).toEqual(backlinkContexts(note, lines));
  });

  it("gives nothing for no lines", () => {
    expect(backlinkPlaces(note, [], targets)).toEqual([]);
  });
});

describe("linkSpansIn", () => {
  it("names each link as the index does", () => {
    const line = "See [[Target#Part|alias]], ![[Pic.png]] and [x](Folder/Target.md#h).";
    const indexed = extractLinksAndTags(parseMarkdownAst(line), line).links.map((l) => [l.type, l.target]);
    const spans = linkSpansIn(line);
    expect(spans.map((s) => [s.type, s.target])).toEqual(indexed);
    expect(spans.map((s) => line.slice(s.from, s.to))).toEqual(["[[Target#Part|alias]]", "![[Pic.png]]", "[x](Folder/Target.md#h)"]);
  });

  it("finds no link in code", () => {
    expect(linkSpansIn("`[[Target]]` and ``[a](b.md)``")).toEqual([]);
  });
});
