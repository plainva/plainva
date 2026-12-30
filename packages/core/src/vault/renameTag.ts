import { frontmatterSpan, renameFrontmatterTag } from "../frontmatter-surgical.js";
import type { MarkdownAst } from "../markdown-ast.js";
import { extractFrontmatter } from "../metadata-extractor.js";
import { findInlineTags, findInlineTagsInSource } from "../tagRule.js";

const SENTINEL = "\u0000pv-tag-probe";

/**
 * Vault-wide tag rename (B6) — pure text side, following the renameProperty
 * pattern: rewrite both the frontmatter `tags:`/`tag:` entries (format-preserving)
 * and the inline `#tag` occurrences in the body, for the exact tag and its
 * children (`old/sub` -> `new/sub`). Never touches an unrelated tag whose later
 * segment happens to be the old name (`#parent/old` stays). The caller writes the
 * changed notes back through the atomic + backup chain.
 */

/**
 * True when a string can be a tag's new name: written as `#name`, the reading rule
 * (`tagRule.ts`) reads exactly one tag from it, and that tag is the whole name. A
 * leading `#` the person typed is not part of the name.
 *
 * The rule is asked, not copied: until 2026-12-28 this only refused an empty name
 * and whitespace, so a rename to `📚`, `a.b` or `c++` was written into every note
 * and the tag then left the tag pane — `#a.b` reads as the tag `a` followed by
 * text, `#📚` as no tag at all. Whatever the rule reads, a rename may write.
 */
export function isValidTagName(name: string): boolean {
  const n = name.replace(/^#/, "").trim();
  if (n.length === 0) return false;
  const read = findInlineTags(`#${n}`);
  return read.length === 1 && read[0].name === n;
}

/**
 * Why a note refuses a rename to `to`, or null where it takes it: renamed, the
 * note must read the tag where it read the old one — `text` where the old tag
 * (or a `from/sub` child) stands in the body and the reading rule would not read
 * `#to` there as one whole tag (`isValidTagName`); `properties` where the
 * properties, renamed, would no longer read their tags as the old ones with the
 * new name (a comma in `tags: work` makes two).
 *
 * The two places read differently, and each is asked by its own reading: the
 * properties read any text as a tag (`metadata-extractor.ts`), the text only what
 * the rule reads. A tag that stands only in the properties can therefore take
 * `📚buecher`, `2024` or `a.b`, as it could before 2026-12-28; a tag that also
 * stands in the text cannot (review tags-und-slash 1, C-F2).
 */
export function tagRenameRefusal(content: string, from: string, to: string): "text" | "properties" | null {
  const o = from.replace(/^#/, "").trim();
  const n = to.replace(/^#/, "").trim();
  if (!o || !n || o === n) return null;
  if (textRenameRefusal(content, o, n)) return "text";
  const before = propertyTags(content);
  if (!before.some((tag) => tag === o || tag.startsWith(o + "/"))) return null;
  // Blank space (a tab, U+00A0, U+3000 too) is never a tag's name, in the properties either: the
  // rule reads none, and the line form `tags: my books` is two tags to other readers (review
  // tags-und-slash 2, C-F10).
  if (/\s/u.test(n)) return "properties";
  let renamed: string;
  try {
    renamed = renameFrontmatterTag(content, o, n).content;
  } catch {
    // A tag the properties cannot rename where it stands (`tags: &t …`): the
    // writing step refuses that note and counts it; it holds back no other.
    return null;
  }
  const after = new Set(propertyTags(renamed));
  const expected = new Set(before.map((tag) => (tag === o ? n : tag.startsWith(o + "/") ? n + tag.slice(o.length) : tag)));
  return after.size === expected.size && [...expected].every((tag) => after.has(tag)) ? null : "properties";
}

/**
 * Where the text of a note would no longer read a rename to `to` as its tag: the first place
 * the old tag or one of its children stands, with the name it would be written as there (`old`,
 * `name`, without `#`), or null. Each place is asked for what it would become: `#work/sub` to
 * `2024` becomes `#2024/sub`, which the text reads (review tags-und-slash 2, C-F5).
 */
export function textRenameRefusal(content: string, from: string, to: string): { old: string; name: string } | null {
  const o = from.replace(/^#/, "").trim();
  const n = to.replace(/^#/, "").trim();
  if (!o || !n || o === n) return null;
  const bodyStart = frontmatterSpan(content)?.end ?? 0;
  for (const tag of findInlineTagsInSource(content.slice(bodyStart))) {
    if (tag.name !== o && !tag.name.startsWith(o + "/")) continue;
    const name = n + tag.name.slice(o.length);
    if (!isValidTagName(name)) return { old: tag.name, name };
  }
  return null;
}

/**
 * The tags the index reads from a note's properties: its block, handed to the
 * index's own reader of properties (`extractFrontmatter`) as the parser hands
 * it on. The body is not parsed for it, so nothing here reads through the note
 * budget.
 */
function propertyTags(content: string): string[] {
  const span = frontmatterSpan(content);
  if (!span) return [];
  const read = extractFrontmatter({ type: "root", children: [{ type: "yaml", value: span.yaml }] } as unknown as MarkdownAst);
  return read.success && read.data?.tags ? read.data.tags.map(String) : [];
}

export function renameTagInText(
  content: string,
  oldTag: string,
  newTag: string
): { content: string; changed: boolean } {
  const o = oldTag.replace(/^#/, "").trim();
  const n = newTag.replace(/^#/, "").trim();
  if (!o || !n || o === n) return { content, changed: false };

  // 1. Frontmatter tags — format-preserving, via the YAML document.
  const fm = renameFrontmatterTag(content, o, n);
  let out = fm.content;
  let changed = fm.changed;

  // 2. Inline `#tag` in the BODY only (a frontmatter string value that contains
  //    "#old" is not a tag and stays untouched). What counts as a tag is the
  //    index's rule (tagRule.ts): until 2026-09-19 this step had its own, which
  //    also rewrote `[[#old]]` and `[text](#old)` - links to a heading - and
  //    code. The old name must be the tag or its full first segment(s): `old`
  //    and `old/sub`, never `parent/old` and never `older`.
  const bodyStart = frontmatterSpan(out)?.end ?? 0;
  const fmPart = out.slice(0, bodyStart);
  const body = out.slice(bodyStart);
  let newBody = body;
  const tags = findInlineTagsInSource(body);
  for (let i = tags.length - 1; i >= 0; i--) {
    const tag = tags[i];
    if (tag.name !== o && !tag.name.startsWith(o + "/")) continue;
    const at = tag.from + 1;
    newBody = newBody.slice(0, at) + n + newBody.slice(at + o.length);
  }
  if (newBody !== body) {
    out = fmPart + newBody;
    changed = true;
  }

  return { content: out, changed };
}

/** True when the note carries the tag (exact or a `tag/sub` child), in the body
 *  or the frontmatter — used to pick the candidate notes to rewrite.
 *
 *  A note whose tag cannot be renamed where it stands — one another value of
 *  the block refers to (`tags: &t work, home` and `other: *t`) — carries it
 *  too: the rename of that note fails and is counted. The probe threw, and the
 *  search over the vault stopped at that note, for every other note as well. */
export function contentHasTag(content: string, tag: string): boolean {
  const o = tag.replace(/^#/, "").trim();
  if (!o) return false;
  try {
    return renameTagInText(content, o, o + SENTINEL).changed;
  } catch {
    // The writer refuses only an entry it was about to change: the tag is there.
    return true;
  }
}
