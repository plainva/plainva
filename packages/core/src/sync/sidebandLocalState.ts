/**
 * What this device holds for the settings sideband, as one fingerprint - read
 * without the network and without the keychain (plan L7b, the settings
 * writes).
 *
 * A WebDAV cycle that asks the vault folder's tag alone writes nothing, the
 * sideband included. Before that shortcut every cycle ran the sideband; now
 * the worker has to know, without the server, whether this device has
 * something for it: a changed setting or account list (the profile export),
 * a comment typed here, a keyfile made here, a cleanup the user asked for.
 * The worker keeps the fingerprint taken BEFORE each sideband run that went
 * through (the one its cycle read before the pull, where there is one - older
 * is allowed, younger never); any difference after that - a change the run
 * made itself, a change made while it ran, a change made since - sends the
 * next cycle to a full listing with the sideband. Read only for a target that
 * can answer a cycle on the tag alone, at most once a cycle.
 *
 * Not in it: a password typed for an account that already exists. It lives
 * in the keychain alone, and the keychain is never read for this (named in
 * `docs/engineering/Performance_Notes.md`, L7b).
 */
import type { IVaultAdapter } from "../vault/IVaultAdapter.js";
import { stableStringify } from "../settingsSync/profileFile.js";
import { DELETIONS_SYNC_PATH, ENCRYPTION_MANIFEST_PATH } from "../settingsSync/paths.js";

/** The sideband's local folder: profile copies, keyfile, comment files, member partitions. */
export const SIDEBAND_LOCAL_DIR = ".plainva/sync";

/**
 * Files in that folder the sideband runner does not write: the deletion
 * journal is the worker's own, the manifest is read from the remote only.
 */
const NOT_THE_RUNNERS = new Set<string>([DELETIONS_SYNC_PATH, ENCRYPTION_MANIFEST_PATH]);

/** How deep the folder is walked (`members/<id>/settings.*` is two below it). */
const MAX_DEPTH = 3;

export interface SidebandLocalParts {
  /**
   * The profile as this device would export it now, already in the port's
   * own normal form; null when the profile does not travel for this vault.
   */
  profile: Record<string, unknown> | null;
  /** Anything else the runner acts on from local state, e.g. a requested cleanup. */
  requests?: Record<string, unknown>;
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function digest(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

async function walk(vault: IVaultAdapter, dir: string, depth: number, out: Array<[string, string]>): Promise<void> {
  for (const entry of await vault.listDir(dir, false)) {
    const path = entry.path || `${dir}/${entry.name}`;
    if (entry.isDirectory) {
      if (depth < MAX_DEPTH) await walk(vault, path, depth + 1, out);
      continue;
    }
    if (NOT_THE_RUNNERS.has(path)) continue;
    out.push([path, await digest(await vault.readBinaryFile(path))]);
  }
}

/**
 * The fingerprint. Throws when the folder cannot be read; the worker counts
 * that as "something to write", never as "nothing".
 */
export async function sidebandLocalState(vault: IVaultAdapter, parts: SidebandLocalParts): Promise<string> {
  const files: Array<[string, string]> = [];
  if (await vault.exists(SIDEBAND_LOCAL_DIR)) await walk(vault, SIDEBAND_LOCAL_DIR, 1, files);
  files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const text = stableStringify({ profile: parts.profile, requests: parts.requests ?? {}, files });
  return digest(new TextEncoder().encode(text));
}
