import { describe, expect, it } from "vitest";
import { parseMarkdownTree, readAsTextParts, type MarkdownTreeNode } from "@plainva/core";
import { defuseRemoteImages, findMediaEmbeds, isRemoteImageAddress } from "@plainva/ui";
import { buildEmailNoteContent, buildReplyNoteContent, type MailMessage } from "@plainva/ui/mail";

/**
 * A picture from the web in a message's text, filed into a note (open-items
 * plan 3.79, decision E1). The editor and the reading view load a picture a
 * note embeds from the web (`apps/desktop/e2e/parse-budget.spec.ts`), so a
 * sender could see each opening of the filed note. The text Plainva writes
 * from a message makes such a picture a link; everything else stays.
 */

/** Every picture with an address on the web that the editor's finder or the reading view's parser would load. */
function remotePictures(text: string): string[] {
  const found = findMediaEmbeds(text).filter((embed) => isRemoteImageAddress(embed.target)).map((embed) => embed.target);
  const definitions = new Map<string, string>();
  const references: string[] = [];
  const walk = (node: MarkdownTreeNode & { identifier?: string }) => {
    if (node.type === "image" && node.url && isRemoteImageAddress(node.url)) found.push(node.url);
    if (node.type === "definition" && node.identifier && node.url) definitions.set(node.identifier, node.url);
    if (node.type === "imageReference" && node.identifier) references.push(node.identifier);
    for (const child of node.children ?? []) walk(child);
  };
  walk(parseMarkdownTree(text));
  for (const id of references) {
    const url = definitions.get(id);
    if (url && isRemoteImageAddress(url)) found.push(url);
  }
  return found;
}

const CASES: Array<[string, string, string]> = [
  ["a picture with words", "Look: ![pixel](https://t.example/p.png) here", "Look: [pixel](https://t.example/p.png) here"],
  ["a picture without words", "![](https://t.example/p.png)", "[https://t.example/p.png](https://t.example/p.png)"],
  ["a picture with a title", '![a](https://t.example/p.png "T")', '[a](https://t.example/p.png "T")'],
  ["a picture in angle brackets", "![a](<https://t.example/a b.png>)", "[a](<https://t.example/a b.png>)"],
  ["an embed in the editor's form", "![[https://t.example/p.png]]", "[https://t.example/p.png](https://t.example/p.png)"],
  ["an embed with a width", "![[https://t.example/p.png|300]]", "[https://t.example/p.png](https://t.example/p.png)"],
  ["a picture by reference", "![x][r]\n\n[r]: https://t.example/p.png", "[x][r]\n\n[r]: https://t.example/p.png"],
  ["a picture by reference without words", "![][r]\n\n[r]: https://t.example/p.png", "[https://t.example/p.png](https://t.example/p.png)\n\n[r]: https://t.example/p.png"],
  ["a picture by protocol-relative address", "![x](//t.example/p.png)", "[x](//t.example/p.png)"],
  ["a picture in a quote and a list", "> - ![x](http://t.example/p.gif)", "> - [x](http://t.example/p.gif)"],
  ["a bang in front of a bang", "!![x](https://t.example/p.png)", "[x](https://t.example/p.png)"],
  ["a sound from the web", "![](https://t.example/s.mp3)", "[https://t.example/s.mp3](https://t.example/s.mp3)"],
  ["a picture without words whose address holds Markdown", "![](https://t.example/a_b*(1).png)", "[https://t.example/a\\_b\\*(1).png](<https://t.example/a_b*(1).png>)"],
];

const KEPT: Array<[string, string]> = [
  ["a picture from the vault", "![x](attachments/p.png) and ![[p.png]]"],
  ["a picture written as data", "![x](data:image/png;base64,AAAA)"],
  ["a picture in inline code", "`![x](https://t.example/p.png)`"],
  ["a picture in fenced code", "```\n![x](https://t.example/p.png)\n```"],
  ["an escaped bang", "\\![x](https://t.example/p.png)"],
  ["a link", "[x](https://t.example/p.png) and <https://t.example>"],
  ["HTML, which no view of a note draws", '<img src="https://t.example/p.png">'],
  ["lists, quotes, headings, wiki links and tags", "# Hello\n\n- one\n- [[Note]]\n\n> quoted #tag"],
];

describe("defuseRemoteImages", () => {
  it.each(CASES)("makes %s a link", (_name, input, expected) => {
    expect(remotePictures(input).length).toBeGreaterThan(0);
    const out = defuseRemoteImages(input);
    expect(out).toBe(expected);
    expect(remotePictures(out)).toEqual([]);
  });

  it.each(KEPT)("leaves %s as it is", (_name, input) => {
    expect(defuseRemoteImages(input)).toBe(input);
  });

  it("leaves no picture from the web in a text made to hide one", () => {
    const tricky = [
      "!!![a](https://t.example/1.png)",
      "![![a](https://t.example/2.png)](https://t.example/3.png)",
      "![a](https://t.example/4.png)![b](https://t.example/5.png)",
      "![[https://t.example/6.png]]![[https://t.example/7.png]]",
      "*![a](https://t.example/8.png)*",
      "| ![a](https://t.example/9.png) |\n|---|\n| ![b](https://t.example/10.png) |",
    ].join("\n\n");
    expect(remotePictures(defuseRemoteImages(tricky))).toEqual([]);
  });
});

const MESSAGE: MailMessage = {
  id: "7",
  uidValidity: 1,
  providerMessageId: "<m@example.org>",
  subject: "Newsletter",
  from: "Sender <s@example.org>",
  to: "me@example.org",
  dateTs: Date.UTC(2026, 9, 1, 12),
  text: "Hello,\n\n![](https://tracker.example.org/open.png?id=42)\n\n- one\n- ![logo](https://tracker.example.org/logo.png)\n",
  html: null,
  attachments: [],
};

describe("the notes Plainva writes from a message", () => {
  it("files a mail with its pictures from the web as links", () => {
    const note = buildEmailNoteContent(MESSAGE, "acc", "INBOX", "2026-10-01");
    expect(note).toContain("Hello,\n\n[https://tracker.example.org/open.png?id=42](https://tracker.example.org/open.png?id=42)\n\n- one\n- [logo](https://tracker.example.org/logo.png)\n");
    expect(remotePictures(note)).toEqual([]);
  });

  it("quotes them as links in a reply note", () => {
    const note = buildReplyNoteContent(MESSAGE, "2026-10-01");
    expect(note).toContain("> [https://tracker.example.org/open.png?id=42](https://tracker.example.org/open.png?id=42)");
    expect(note).toContain("> - [logo](https://tracker.example.org/logo.png)");
    expect(remotePictures(note)).toEqual([]);
  });
});

describe("a very large message text", () => {
  it("reads a block the note's budget reads as text in pieces: a picture in its code stays, one outside becomes a link", () => {
    expect.hasAssertions();
    // A code block in a long list, read as text (review of L14, round three): it lost the `!` of the picture in it.
    const items = Array.from({ length: 12_000 }, (_, i) => `- item ${i} **b** _c_ \`d\` [[Other${i}]] <e> &amp; ~~s~~ words`).join("\n");
    const text = `# Mail\n\n${items}\n\n  \`\`\`\n  ![chart](https://e.example.org/in-code.png)\n  \`\`\`\n- picture ![x](https://e.example.org/out.png)\n`;
    expect(readAsTextParts(text).ranges.some((range) => range.block), "read as text").toBe(true);
    const out = defuseRemoteImages(text);
    expect(out).toContain("  ![chart](https://e.example.org/in-code.png)\n");
    expect(out).toContain("- picture [x](https://e.example.org/out.png)\n");
  });

  it("leaves no picture from the web in a part it cannot read, on the device that files it or any other", () => {
    expect.hasAssertions();
    // A forwarded thread filed on the phone kept its tracking picture where the phone's budget left the part unread;
    // the desktop reads that part and loaded the picture on opening, and so did the phone once the thread was
    // shortened (review of L14, round four).
    const picture = "![logo](https://tracker.example.com/open.png?id=42)";
    const reference = "![logo][track]";
    const line = (i: number, depth: number, at: number) => `${"> ".repeat(depth)}On a day someone wrote line ${i} about the plan and more words${i === at ? ` ${picture} ${reference}` : ""}`;
    const forms: Record<string, (n: number) => string> = {
      thread: (n) => Array.from({ length: n }, (_, i) => line(i, 1 + Math.floor((i % 400) / 50), n - 5)).join("\n"),
      quote: (n) => Array.from({ length: n }, (_, i) => line(i, 1, n - 5)).join("\n"),
      paragraph: (n) => Array.from({ length: n }, (_, i) => line(i, 0, n - 5)).join("\n"),
    };
    for (const [name, make] of Object.entries(forms)) {
      const text = `Hello,\n\nsee below.\n\n${make(12_000)}\n\n[track]: https://tracker.example.com/ref.png\n`;
      const at = text.indexOf(picture);
      expect(readAsTextParts(text).unread.some((range) => range.from <= at && at < range.to), `${name}: unread on the phone`).toBe(true);
      const out = defuseRemoteImages(text);
      expect(out, name).not.toContain(picture);
      expect(out, name).not.toContain(reference);
      expect(out, name).toContain("[logo](https://tracker.example.com/open.png?id=42)");
      // Read whole — as another device or a shorter note reads it — nothing of it is a picture from the web.
      expect(findMediaEmbeds(out).filter((embed) => /^https?:/.test(embed.target)), name).toEqual([]);
    }
  });

  it("makes every picture sign in a part not read harmless, but where its own reading shows a target that is not on the web", () => {
    expect.hasAssertions();
    // Seven spellings the reading view loads were left as pictures in a part not read (review of the note's budget,
    // round five): a picture in a link, brackets in its words, its address on the next line, a reference picture over
    // two lines, an entity and a backslash in the scheme, a parenthesis in its title.
    const fromTheWeb = [
      "[![badge](https://t.example/1.png)](https://site.example)",
      "![a [b] c](https://t.example/2.png)",
      "![x](\n> https://t.example/3.png)",
      "![x\n> y][r2]",
      "![x](https&#58;//t.example/5.png)",
      "![x](https\\://t.example/6.png)",
      '![x](https://t.example/7.png "t (1)")',
    ];
    const harmless = ["![d](data:image/png;base64,AAAA)", "![c](cid:part1@mail)", "![v](pictures/a%20b.png)", "![[local.png]]", "![w](<pictures/a b.png> \"t\")"];
    const body = Array.from({ length: 12_000 }, (_, i) => `> On a day someone wrote line ${i} about the plan and more words`);
    body.splice(11_990, 0, "> BEGIN", ...[...fromTheWeb, ...harmless].map((picture) => `> ${picture} words`), "> END");
    const text = `Hello,\n\n${body.join("\n")}\n\n[r2]: https://t.example/4.png\n`;
    const begin = text.indexOf("> BEGIN");
    expect(readAsTextParts(text).unread.some((range) => range.from <= begin && text.indexOf("> END") < range.to), "unread on the phone").toBe(true);
    const out = defuseRemoteImages(text);
    // Read on its own, with the definition — as a device that reads the part reads it: no picture from the web.
    const stretch = out.slice(out.indexOf("> BEGIN"), out.indexOf("> END")) + "\n\n[r2]: https://t.example/4.png\n";
    const remote: string[] = [];
    const kept: string[] = [];
    const definitions = new Map<string, string>();
    const walk = (node: MarkdownTreeNode & { identifier?: string; url?: string }) => {
      if (node.type === "definition" && node.identifier && node.url) definitions.set(node.identifier, node.url);
      for (const child of node.children ?? []) walk(child as typeof node);
    };
    const pictures = (node: MarkdownTreeNode & { identifier?: string; url?: string }) => {
      const url = node.type === "image" ? node.url : node.type === "imageReference" && node.identifier ? definitions.get(node.identifier) : undefined;
      if (url !== undefined) (/^(?:https?:)?\/\//i.test(url) ? remote : kept).push(url);
      for (const child of node.children ?? []) pictures(child as typeof node);
    };
    const tree = parseMarkdownTree(stretch) as MarkdownTreeNode & { identifier?: string; url?: string };
    walk(tree);
    pictures(tree);
    expect(remote).toEqual([]);
    expect(kept.sort()).toEqual(["data:image/png;base64,AAAA", "pictures/a b.png", "pictures/a%20b.png"]);
    // A part of the message (`cid:`) is a link, as everywhere in a filed mail: no scheme but `data:` is a picture.
    expect(out).toContain("> [c](cid:part1@mail) words");
    expect(out).toContain("> ![[local.png]] words");
  });
});
