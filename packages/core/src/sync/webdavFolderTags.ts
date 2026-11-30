/**
 * Whether a WebDAV server's folder tags tell every change below them, so a
 * sync cycle may ask the vault folder's tag alone (`PROPFIND`, `Depth: 0`)
 * instead of listing everything (plan L7b, decisions of the maintainer of
 * 2026-11-27 and 2026-11-28: a foreign change may arrive at most one minute
 * later than with a full listing every cycle, and nothing may be lost).
 *
 * Nextcloud and ownCloud change a folder's entity tag with every change
 * anywhere below it. Most other servers do not: a folder there has no tag,
 * or one that follows the folder's time on disk (Apache mod_dav, Synology),
 * which moves when an entry right inside it comes or goes and not when a
 * file below is written anew. So the property is never assumed from a
 * server's name; it is earned from the server's own full listings, and every
 * later full listing tests it again.
 *
 * **The ancestor test.** Two full listings in a row are compared on every
 * level: for each file edited, created or deleted and each folder created or
 * deleted, every folder above it — up to the vault folder — must carry
 * another tag than before. One such folder with the same tag is a
 * suspect, proven or not by asking again (below). A folder whose tag moved
 * while nothing below it changed is noise: no contradiction, but the
 * session's clean pairs start again.
 *
 * **Earning trust.** The evidence: `PAIRS_NEEDED` clean pairs with
 * changes, together covering an edit, a creation, a deletion and a folder
 * created or deleted, each inside a folder where the vault has folders, and
 * a change as deep as the vault goes. A clean pair has no noise, no folder
 * without a tag, and no entry the server marks as mounted (`oc:permissions`
 * with "M": external storage, an incoming share), since a mount's changes
 * past WebDAV are seen only by a deep listing. The evidence is kept for the
 * server (origin, vault path, account) across doubts and restarts; on top
 * of it, every session needs `SESSION_PAIRS_NEEDED` clean pair of its own,
 * and the mount marks of every listing are checked anew.
 *
 * **Keeping it.** While trusted, a full listing is preceded by a probe of
 * the vault folder's tag. Where that probe saw the tag of the last listing
 * and the listing right after it shows changes, the probes may have missed
 * them: a doubt (a save in between explains it too). This also costs the
 * trust of a server that notices changes past WebDAV only when listed
 * deeply, each time such a change shows.
 *
 * **Losing it.** Only a proven contradiction takes the trust back for good
 * (decision of the maintainer, 2026-11-27: "only proven"). A listing is not
 * one snapshot, and another device may save between a probe and a listing,
 * so what a listing alone shows is a doubt: the session's clean pairs are
 * gone, the evidence stays, and one new clean pair brings the trust back;
 * nothing new is stored. A doubt from the
 * ancestor test becomes proof only when the folder, asked again on its own
 * after the listing, still carries its old tag while the change below it
 * is still there as listed (`Suspect`, checked by the target): an honest
 * server has moved that folder's tag by then. A probe that saw the old tag
 * before a listing with changes stays a doubt, since a save in between
 * explains it. A proven contradiction empties the evidence and is stored
 * for the host in the vault's sync state; it survives restarts and holds
 * for every account and path of that vault there. The evidence is stored
 * for the server it was earned at; the trust of a session never is.
 */

export const PAIRS_NEEDED = 3;

/**
 * Clean pairs a session needs before it rests on evidence already earned
 * (stored, or earned before a doubt): one, so a doubt or a restart costs
 * the fresh pair and not what the server has shown (decision of the
 * maintainer, 2026-11-28: "first improve").
 */
export const SESSION_PAIRS_NEEDED = 1;

/** Prefix of the stored evidence, one key per server (origin, vault path, account). */
export const FOLDER_TAGS_EVIDENCE_KEY = "webdav-folder-tags:evidence:v1:";

/** What a server has shown, as stored (`FolderTagLedger.evidence`). */
export interface FolderTagEvidence {
  /** The kinds of change it showed right, inside folders. */
  kinds: string[];
  /** The deepest level a change it showed right lay at. */
  depth: number;
  /** Clean pairs with changes, at most `PAIRS_NEEDED`. */
  pairs: number;
}

/** Prefix of the stored contradictions, one key per host. */
export const FOLDER_TAGS_REFUTED_KEY = "webdav-folder-tags:refuted:v1:";

/** One full listing as the ledger compares it. */
export interface FolderTagListing {
  /** Every file below the vault folder, by vault-relative path, with its tag as listed. */
  files: ReadonlyMap<string, string>;
  /** Every folder, by vault-relative path ("" is the vault folder), with its tag as listed (undefined: none). */
  folders: ReadonlyMap<string, string | undefined>;
  /** Whether the listing asked for mount marks and an entry carries one; undefined where it did not ask. */
  mounted: boolean | undefined;
}

type ChangeKind = "edit" | "create" | "delete" | "folder";

/**
 * A folder above a change that kept its tag in the listing: proof once the
 * folder, asked again, still has `was` and the changed entry is still as
 * listed (`entryTag`; null for an entry the listing no longer had).
 */
export interface Suspect {
  folder: string;
  was: string;
  entry: string;
  entryIsFolder: boolean;
  entryTag: string | null;
}

/** What a listing told: nothing against the property, a doubt, or suspects to ask again. */
export type Observation = { kind: "fine" } | { kind: "doubt" } | { kind: "suspect"; suspects: Suspect[] };

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const depthOf = (path: string) => (path === "" ? 0 : path.split("/").length);

export class FolderTagLedger {
  private last: FolderTagListing | null = null;
  /** Clean pairs with changes the server ever showed right (kept across doubts and, by the store, restarts). */
  private pairs = 0;
  private kinds = new Set<ChangeKind>();
  /** The deepest level of a change shown right (0: none). */
  private depth = 0;
  /** Clean pairs since the last doubt, restart or listing that told nothing. */
  private sessionPairs = 0;
  private refutedFlag: boolean;
  /** Set when the evidence grew; the target stores it and clears this. */
  evidenceChanged = false;

  constructor(refuted = false, evidence?: FolderTagEvidence) {
    this.refutedFlag = refuted;
    if (!refuted && evidence) {
      for (const kind of evidence.kinds) if (kind === "edit" || kind === "create" || kind === "delete" || kind === "folder") this.kinds.add(kind);
      this.depth = Number.isInteger(evidence.depth) && evidence.depth > 0 ? evidence.depth : 0;
      this.pairs = Number.isInteger(evidence.pairs) && evidence.pairs > 0 ? Math.min(evidence.pairs, PAIRS_NEEDED) : 0;
    }
  }

  /** What the server has shown, to store; none once refuted. */
  get evidence(): FolderTagEvidence | null {
    if (this.refutedFlag) return null;
    return { kinds: [...this.kinds].sort(), depth: this.depth, pairs: this.pairs };
  }

  /** Whether a contradiction was ever seen (here or, by the store, before). */
  get refuted(): boolean {
    return this.refutedFlag;
  }

  /** The vault folder's tag in the last full listing. */
  get rootTag(): string | undefined {
    return this.last?.folders.get("");
  }

  /** Whether a listing may ask for mount marks: only a server whose vault folder has a tag can earn trust. */
  get candidate(): boolean {
    return !this.refutedFlag && (this.rootTag !== undefined || this.pairs > 0);
  }

  /** Whether the vault folder's tag is shown to follow every change below it. */
  get trusted(): boolean {
    if (this.refutedFlag || !this.last || this.rootTag === undefined || this.last.mounted !== false) return false;
    if (this.pairs < PAIRS_NEEDED || this.sessionPairs < SESSION_PAIRS_NEEDED) return false;
    // A vault that grew deeper than any change the server has shown right asks for new evidence.
    const maxDepth = Math.max(0, ...[...this.last.files.keys(), ...this.last.folders.keys()].map(depthOf));
    if (this.depth < maxDepth) return false;
    const hasFolders = [...this.last.folders.keys()].some((path) => path !== "");
    const needed: ChangeKind[] = hasFolders ? ["edit", "create", "delete", "folder"] : ["edit", "create", "delete"];
    return needed.every((kind) => this.kinds.has(kind));
  }

  /** A doubt: the fresh pairs are gone, what the server has shown stays. */
  private restart(): void {
    this.sessionPairs = 0;
  }

  /**
   * Takes in a full listing. `probedTag` is the vault folder's tag a probe
   * saw right before it, where one was made. Returns "contradiction" where
   * the listing disproves the property (the caller stores it).
   */
  observe(now: FolderTagListing, probedTag?: string): Observation {
    const before = this.last;
    this.last = now;
    if (this.refutedFlag || !before) return { kind: "fine" };
    const changed: Array<{ path: string; kind: ChangeKind }> = [];
    for (const [path, tag] of now.files) {
      const was = before.files.get(path);
      if (was === undefined) changed.push({ path, kind: "create" });
      else if (was !== tag) changed.push({ path, kind: "edit" });
    }
    for (const path of before.files.keys()) if (!now.files.has(path)) changed.push({ path, kind: "delete" });
    for (const path of now.folders.keys()) if (!before.folders.has(path)) changed.push({ path, kind: "folder" });
    for (const path of before.folders.keys()) if (!now.folders.has(path)) changed.push({ path, kind: "folder" });

    if (changed.length > 0 && probedTag !== undefined && probedTag === before.folders.get("")) {
      // A save between the probe and the listing explains it: a doubt.
      this.restart();
      return { kind: "doubt" };
    }
    // Every folder above a change, in both listings, with a change below it.
    const affected = new Map<string, { path: string; kind: ChangeKind }>();
    for (const change of changed) {
      for (let folder = parentOf(change.path); ; folder = parentOf(folder)) {
        if (!affected.has(folder)) affected.set(folder, change);
        if (folder === "") break;
      }
    }
    const suspects: Suspect[] = [];
    let untagged = false;
    let noise = false;
    for (const [folder, tag] of now.folders) {
      if (!before.folders.has(folder)) continue;
      const was = before.folders.get(folder);
      if (tag === undefined || was === undefined) {
        untagged = true;
        continue;
      }
      const below = affected.get(folder);
      if (below) {
        if (tag === was) {
          const deleted = below.kind === "delete" || (below.kind === "folder" && !now.folders.has(below.path));
          suspects.push({
            folder,
            was,
            entry: below.path,
            entryIsFolder: below.kind === "folder",
            entryTag: deleted ? null : below.kind === "folder" ? (now.folders.get(below.path) ?? "") : now.files.get(below.path)!,
          });
        }
      } else if (tag !== was) {
        noise = true;
      }
    }
    if (suspects.length > 0) {
      this.restart();
      return { kind: "suspect", suspects };
    }
    if (untagged || noise || now.mounted !== false || before.mounted !== false) {
      this.restart();
      return { kind: "fine" };
    }
    // A clean pair: tagged, no noise, no mount, nothing against the property.
    this.sessionPairs++;
    if (changed.length === 0) return { kind: "fine" };
    const was = { kinds: this.kinds.size, depth: this.depth, pairs: this.pairs };
    const maxDepth = Math.max(0, ...[...now.files.keys(), ...now.folders.keys(), ...before.files.keys()].map(depthOf));
    const inside = Math.min(2, maxDepth);
    for (const { path, kind } of changed) {
      if (depthOf(path) >= inside) this.kinds.add(kind);
      this.depth = Math.max(this.depth, depthOf(path));
    }
    this.pairs = Math.min(PAIRS_NEEDED, this.pairs + 1);
    if (this.kinds.size !== was.kinds || this.depth !== was.depth || this.pairs !== was.pairs) this.evidenceChanged = true;
    return { kind: "fine" };
  }

  /** A suspect asked again held: the server's tags do not follow every change, for good; its evidence is gone. */
  refute(): void {
    this.refutedFlag = true;
    this.sessionPairs = 0;
    this.pairs = 0;
    this.kinds.clear();
    this.depth = 0;
    this.evidenceChanged = true;
  }
}
