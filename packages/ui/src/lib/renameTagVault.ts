/**
 * Renaming a tag across the whole vault (S32).
 *
 * The rewriting itself is core's `renameTagInText`. What lives here is the part
 * that was hand-written in the desktop's tag tree and would otherwise be
 * hand-written a second time on the phone: which notes to touch, what to do
 * when one of them cannot be read, and what to report afterwards.
 *
 * Two decisions in particular are worth not re-deciding:
 *
 *  - A note that fails is SKIPPED, not fatal. Half a vault renamed is better
 *    than none, and the alternative — abort on the first locked or unreadable
 *    file — leaves the vault in exactly the same split state anyway, minus the
 *    work that did succeed.
 *  - The count reported is notes CHANGED, not notes examined. `findNotesWithTag`
 *    is an index lookup and the index can be a moment stale; a note that no
 *    longer carries the tag must not inflate the number the user is told.
 */
import { tagRenameRefusal, textRenameRefusal, updateVaultText, type TextUpdateFiles } from "@plainva/core";

/** The notes' files — a vault's chain, or a storage with nothing above it (`updateVaultText`) — and what the rename asks. */
export interface RenameTagDeps extends TextUpdateFiles {
  /** Index lookup: notes that carry the tag (or one of its children). */
  findNotesWithTag(tag: string): Promise<readonly string[]>;
  /** core's `renameTagInText`. */
  rename(content: string, from: string, to: string): { changed: boolean; content: string };
}

export interface RenameTagResult {
  /** Notes actually rewritten. */
  notes: number;
  /** Notes that could not be read or written; the rest still applied. */
  failed: number;
  /**
   * Set when a note would not read the tag with the new name where it read the
   * old one (core's `tagRenameRefusal`): then no note is renamed, and the person
   * is told why — the tag stands in a note's text, or in its properties.
   */
  refused?: "text" | "properties";
  /**
   * With `refused: "text"`: the tag as it stands in the text (a child such as `work/sub` too) and
   * the name it would have been written as there, both without `#` (review tags-und-slash 2, C-F7).
   */
  refusedAt?: { old: string; name: string };
}

export async function renameTagAcrossVault(
  deps: RenameTagDeps,
  fullTag: string,
  newName: string,
): Promise<RenameTagResult> {
  const candidates = await deps.findNotesWithTag(fullTag);
  // First every note is asked whether it takes the name; one that does not
  // stops the rename before anything is written, so no vault is left half on
  // a name it does not read. A note that cannot be read here is left to the
  // writing step, which counts it.
  for (const path of candidates) {
    let text: string;
    try {
      text = await deps.readTextFile(path);
    } catch {
      continue;
    }
    const refused = tagRenameRefusal(text, fullTag, newName);
    if (refused === "text") return { notes: 0, failed: 0, refused, refusedAt: textRenameRefusal(text, fullTag, newName) ?? { old: fullTag, name: newName } };
    if (refused) return { notes: 0, failed: 0, refused };
  }
  let notes = 0;
  let failed = 0;
  for (const path of candidates) {
    try {
      // The note is read where it is written, in one step: the rename writes
      // the file back whole, so a text from the index — or from a moment ago —
      // would silently revert what was changed since. A note changed in
      // between so that it no longer takes the name is not written, and counted.
      const update = await updateVaultText(deps, path, (fresh) => {
        if (tagRenameRefusal(fresh, fullTag, newName)) throw new Error("The note no longer takes the new name");
        const res = deps.rename(fresh, fullTag, newName);
        return res.changed ? res.content : null;
      });
      if (update.changed) notes += 1;
    } catch {
      failed += 1;
    }
  }
  return { notes, failed };
}

/** What a rename is asked to do: a name to rename to, or why there is nothing to do. */
export type RenameTarget = { name: string } | { refused: "empty" | "unchanged"; name: string };

/**
 * Is this a rename worth doing at all? Same answer on both shells: strip the
 * `#` the user may have typed in front (`##job` is `job`, the name that is
 * written and reported) and refuse the empty and the unchanged quietly — the
 * person asked for nothing. Whether the notes take the name is
 * `renameTagAcrossVault`'s to say: a tag only in properties can take names a
 * tag in the text cannot.
 */
export function normalizeRenameTarget(input: string, fullTag: string): RenameTarget {
  const name = input.trim().replace(/^#+/, "").trim();
  if (!name) return { refused: "empty", name };
  if (name === fullTag) return { refused: "unchanged", name };
  return { name };
}
