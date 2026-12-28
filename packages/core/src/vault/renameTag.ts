import { frontmatterSpan, renameFrontmatterTag } from "../frontmatter-surgical.js";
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
