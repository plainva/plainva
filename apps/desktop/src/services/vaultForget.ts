import { editorCopyVaultPrefix, forgetEditorCopies, taskViewStateKey, forgetTaskViewState, SET_ASIDE_MARKER, SET_ASIDE_NOTE } from "@plainva/ui";
import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, readDir, remove } from "@tauri-apps/plugin-fs";
import { getSettingsStore } from "./settingsStore";
import { indexDbFileName } from "./indexDbPath";
import { backupZipDestKey, defaultZipDestination, vaultFolderName } from "./backupPolicy";
import { zipNamePattern } from "./vaultZipBackup";
import { credentialManager } from "./CredentialManager";
import { allVaultSlots, vaultSlotIds } from "./keychainSlots";
import { rememberedMailboxVaultPrefix } from "./mail/lastMailbox";
import { forgetVaultName } from "./vaultNames";
import { capturesOnTheWayVaultPrefix } from "./capturesOnTheWay";
import { isPartLoadFailure, loadPart } from "@plainva/ui/partLoad";

/**
 * "Forget this vault" (splash remove dialog, maintainer decision E1
 * 2026-07-09): removing a recent vault used to drop only the list entry —
 * the index DB, ~20 per-vault settings keys, the window layout and even the
 * sync credentials survived, so re-opening the same folder was fully
 * recognized. This service deletes every piece of per-vault app data OUTSIDE
 * the vault folder; the vault folder itself (notes, `.plainva/` with pins,
 * bookmarks and snapshot backups) is deliberately never touched — those are
 * the user's files. Automatic ZIP backups in app-data are only removed on
 * explicit opt-in (they are the safety net).
 *
 * Every step is best-effort: a locked DB (another instance) or a missing
 * folder must not stop the remaining cleanup. Errors are collected and
 * reported, not thrown.
 */

const b64 = (p: string) => btoa(unescape(encodeURIComponent(p)));

/** Store-key suffix shared by EVERY per-vault settings key (`<name>_<b64(path)>`). */
export function perVaultStoreSuffix(vaultPath: string): string {
  return `_${b64(vaultPath)}`;
}

/**
 * localStorage keys belonging to the vault. Prefix-matched so per-file
 * variants (e.g. base view state) are covered too.
 *
 * Where the start is wanted (review of nachzug-5a, rule 4; existing, not
 * rebuilt): `plainva-layout-` (a window's label follows), `plainva-base-active-view-`
 * (`:<file>.base` follows), `plainva-left-sections-` (`-order`, `-open-<id>`)
 * and `plainva-expanded-` (`-<window>`). The others are one key per vault, and
 * their prefix also takes a vault whose path starts with this one's
 * (`/v/Notes` takes `/v/Notes Archive`'s view state): view state only, named
 * and left as it is. Today's entries on their way are matched exactly (below).
 */
export function collectPerVaultLocalStorageKeys(vaultPath: string, allKeys: string[]): string[] {
  const prefixes = [
    `plainva-layout-${vaultPath}`,
    `recentPaths-${vaultPath}`,
    `plainva-base-active-view-${vaultPath}`,
    `plainva-base-subitems-${vaultPath}`,
    `plainva-prop-types::${vaultPath}`,
    `plainva-left-sections-${vaultPath}`,
    `plainva-mail-cols-${vaultPath}`,
    `plainva-mail-threads-${vaultPath}`,
    // Auxiliary windows: which ones were open, and their per-window split
    // layout (the `plainva-layout-` prefix above already covers the latter).
    `plainva-windows-${vaultPath}`,
    // Pre-existing gap, same class as the line above: the file tree kept its
    // expanded folders across a "forget this vault" and handed them to the
    // next vault opened at that path.
    `plainva-expanded-${vaultPath}`,
    // Feedback round 2026-09-01, P7: scroll position per file, the last open
    // note, and which profile change was already announced — all per vault.
    `plainva-scroll-${vaultPath}`,
    `plainva-last-open-${vaultPath}`,
    `plainva-profile-announced-${vaultPath}`,
  ];
  // Today's journal entries kept until they are written (`capturesOnTheWay.ts`): a forgotten vault's text must not be
  // offered to a new vault at the same place (review of the day stream follow-up 4, F4) — and only this vault's: their
  // prefix ends after the vault's encoded path, so forgetting `/v/Notes` leaves `/v/Notes Archive`'s unwritten text
  // alone (review of nachzug-5a, F1).
  const captures = capturesOnTheWayVaultPrefix(vaultPath);
  // A passage copied in the vault, kept so a paste in Plainva gets its Markdown back (issue #209, `editorClipboard.ts`).
  const copies = editorCopyVaultPrefix(vaultPath);
  // The mail folder last shown per account (`lastMailbox.ts`, plan `mail-abruf`): matched to the end of the vault's
  // encoded path like the entries above, so a vault whose path starts with this one's keeps its places.
  const mailPlaces = rememberedMailboxVaultPrefix(vaultPath);
  return allKeys.filter((k) => k === taskViewStateKey(vaultPath) || k.startsWith(captures) || k.startsWith(copies) || k.startsWith(mailPlaces) || prefixes.some((p) => k === p || k.startsWith(p)));
}

/**
 * Whether Plainva still holds settings or view state for a vault at this path
 * — a vault removed from the recent list keeps them unless it was forgotten.
 * A new vault made at that place would inherit them (review of O8,
 * 2026-11-17), so the tour skips such a place. Reads only.
 */
export async function vaultHasAppData(vaultPath: string): Promise<boolean> {
  try {
    const all: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k !== null) all.push(k);
    }
    if (collectPerVaultLocalStorageKeys(vaultPath, all).length > 0) return true;
  } catch { /* no localStorage: the settings store still answers */ }
  try {
    const suffix = perVaultStoreSuffix(vaultPath);
    return (await (await getSettingsStore()).keys()).some((key) => key.endsWith(suffix));
  } catch {
    return false;
  }
}

export interface ForgetVaultResult {
  ok: boolean;
  errors: string[];
  /**
   * A step that a later one depends on failed, so the later one was left out (review of B1b, round 3): the vault
   * stays in the list, and forgetting it again finishes the work.
   */
  kept: boolean;
}

/**
 * Every keychain slot this vault owns, in both name shapes (E2, P6).
 *
 * Until now "forget this vault" cleared the provider credentials and left
 * everything else behind: the calendar and mailbox passwords, the per-account
 * OAuth tokens of the broker, the settings-sync master-key cache. Re-opening
 * the same folder found them again, and a folder that was never re-opened kept
 * them forever — the maintainer's keychain still holds `mkcache_` for a vault
 * path that no longer exists (2026-08-10).
 *
 * The names are derived from what the SETTINGS store knows (`vaultSlotIds`), so
 * this has to run before the settings sweep deletes its own sources.
 *
 * Exported for the test: the derivation is the part that can silently miss a
 * slot, and a missed slot is a credential that outlives its vault.
 */
export async function collectVaultKeychainSlots(vaultPath: string): Promise<string[]> {
  // Both name shapes (P6): a vault opened before the rename can still hold the
  // old ones, and a migration that could not finish leaves them behind on
  // purpose. Forgetting a vault has to reach either.
  return allVaultSlots(vaultPath, await vaultSlotIds(vaultPath));
}

/**
 * The vault's index database in app-data (+ WAL/SHM sidecars), and every copy
 * the start set aside as damaged (`setAsideIndexDatabase`) — they hold the
 * notes' text too — wherever it lay. A fresh open of the same path then starts
 * with a clean index, exactly like a never-seen vault.
 */
export async function forgetIndexDatabases(vaultPath: string): Promise<void> {
  const dir = await join(await appDataDir(), "index");
  const name = await indexDbFileName(vaultPath);
  const base = await join(dir, name);
  for (const p of [base, `${base}-wal`, `${base}-shm`]) {
    if (await exists(p)) await remove(p);
  }
  // And every copy the start set aside as damaged (`setAsideIndexDatabase`): it holds the notes' text too.
  const names = await readDir(dir).then((entries) => entries.map((entry) => entry.name), () => [] as string[]);
  for (const entry of names) {
    // Every copy, and the note of a run that stopped: left behind, it would set the next database of this name aside.
    if (entry.startsWith(name + SET_ASIDE_MARKER) || entry === name + SET_ASIDE_NOTE) await remove(await join(dir, entry));
  }
  // A vault whose index stayed in its own `.plainva/` (the app-data folder
  // could not be used) had a damaged one set aside there. Only those copies
  // go; the folder is the vault's.
  const inVault = await join(vaultPath, ".plainva");
  const inVaultNames = await readDir(inVault).then((entries) => entries.map((entry) => entry.name), () => [] as string[]);
  for (const entry of inVaultNames) {
    if (entry.startsWith(`vault.db${SET_ASIDE_MARKER}`) || entry === `vault.db${SET_ASIDE_NOTE}`) await remove(await join(inVault, entry));
  }
}

/**
 * The encrypted workspace's own keys (finding 2026-08-30).
 *
 * "Forget this vault" swept the account slots and left the workspace runtime
 * behind: the device key of an encrypted workspace, in the OS keychain, for a
 * vault the user believes they just removed. Exactly the class of leftover the
 * 2026-08-19 sweep was written against, one family further down.
 *
 * The publication slots (S4b) are worse than the runtime slot, because they are
 * not derivable: their ids live in `workspace_publication` inside the index DB,
 * which this service deletes moments later. So they are read here, from the
 * still-present database, and the read failing must not cost us the runtime
 * slot - hence the inner catch rather than one try around both.
 *
 * Exported for the test: the ordering is the part that can silently miss a
 * slot, and a missed publication slot is a publisher admin key nobody can find
 * again (the keychain cannot be enumerated).
 */
export async function forgetWorkspaceCredentials(vaultPath: string): Promise<void> {
  const { clearWorkspaceRuntime, clearPublicationRuntimes } = await loadPart(() => import(
    "./workspaceSecurity/workspaceKeychain"
  ));
  let publicationIds: string[] = [];
  const dbPath = await join(await appDataDir(), "index", await indexDbFileName(vaultPath));
  // A module of the read that did not load (package B1b): the runtime slot is still cleared below, and then the step
  // fails, so the index database — where the publication ids live — is kept for the next try.
  let unreadIds: unknown = null;
  if (await exists(dbPath)) {
    let db: { initialize(): Promise<void>; close(): Promise<void> } | null = null;
    try {
      const { TauriDatabaseAdapter } = await loadPart(() => import("../adapters/TauriDatabaseAdapter"));
      const { SqlWorkspaceStateStore } = await loadPart(async () => {
        const { SqlWorkspaceStateStore } = await import("@plainva/core/workspace");
        return { SqlWorkspaceStateStore };
      });
      const adapter = new TauriDatabaseAdapter(`sqlite:${dbPath}`);
      db = adapter;
      await adapter.initialize();
      publicationIds = (await new SqlWorkspaceStateStore(adapter).listPublications()).map(
        (record) => record.publicationId
      );
    } catch (e) {
      if (isPartLoadFailure(e)) unreadIds = e;
      // A vault that never had a workspace has no such table, and a locked DB
      // is somebody else's problem - neither may stop the runtime slot below.
      console.warn("[vaultForget] could not read publication ids", e);
    } finally {
      // Owner-only close: no window holds this vault open at the splash.
      await db?.close().catch(() => {});
    }
  }
  await clearPublicationRuntimes(vaultPath, publicationIds);
  await clearWorkspaceRuntime(vaultPath);
  if (unreadIds) throw unreadIds;
}

export async function forgetVaultData(
  vaultPath: string,
  opts: { deleteZipBackups: boolean }
): Promise<ForgetVaultResult> {
  forgetTaskViewState(vaultPath);
  const errors: string[] = [];
  const attempt = async (what: string, fn: () => Promise<void>): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (e) {
      console.error(`[vaultForget] ${what} failed for ${vaultPath}`, e);
      errors.push(what);
      return false;
    }
  };

  // ZIP backups first: the custom-destination setting is read from the store
  // BEFORE the store purge below deletes it.
  if (opts.deleteZipBackups) {
    await attempt("zip-backups", async () => {
      const store = await getSettingsStore();
      const custom = ((await store.get<string>(backupZipDestKey(vaultPath))) ?? "").trim();
      const def = await defaultZipDestination(vaultPath);
      // The default destination folder exists exclusively for this vault
      // (name + path hash) — remove it as a whole.
      if (await exists(def)) await remove(def, { recursive: true });
      // A custom destination may be a shared user/NAS folder: delete ONLY
      // files matching our strict zip name pattern, never the folder.
      if (custom && custom !== def && (await exists(custom))) {
        const pattern = zipNamePattern(vaultFolderName(vaultPath));
        for (const entry of await readDir(custom)) {
          if (!entry.isDirectory && pattern.test(entry.name)) {
            await remove(await join(custom, entry.name));
          }
        }
      }
    });
  }

  // The workspace's own device key and the admin key of every publication.
  // Runs BEFORE `index-db`: the publication ids live in that database, and the
  // keychain cannot be enumerated to find a slot whose id is gone.
  const credentialsForgotten = await attempt("workspace-credentials", () => forgetWorkspaceCredentials(vaultPath));

  // Index DB in app-data (+ WAL/SHM sidecars). A fresh open of the same path
  // then starts with a clean index, exactly like a never-seen vault. Kept when
  // the keys above could not all be found: the publication ids live in it, and a
  // later "forget" reads them from there (review of B1b, round 2).
  if (credentialsForgotten) await attempt("index-db", () => forgetIndexDatabases(vaultPath));
  else errors.push("index-db");

  // Crash-recovery draft journal (P2.4) — note text snapshots live in
  // app-data and must not survive "forget app data".
  await attempt("draft-journal", async () => {
    const { removeVaultDrafts } = await loadPart(() => import("./draftJournal"));
    const { removeLegacyCommentOperations } = await loadPart(() => import("./commentOperationLegacy"));
    await removeLegacyCommentOperations(vaultPath);
    await removeVaultDrafts(vaultPath);
  });

  // AI conversations and the usage ledger (plan KI-Harness P1a) live in
  // app-data per vault, never in the vault — "forget app data" includes them.
  await attempt("ai-conversations", async () => {
    const { forgetAiVaultData } = await loadPart(() => import("./ai/desktopAi"));
    await forgetAiVaultData(vaultPath);
  });

  // Content-E2E connection pin (`e2eState_<b64(connectionId)>`): keyed by the
  // connection fingerprint (provider + remote root), NOT the vault path, so the
  // suffix sweep below misses it. Derive the connection id from the still-present
  // cloud-account records and drop the pin — otherwise re-connecting the same
  // provider+folder reanimates `knownEncrypted:true` and the fail-closed guard
  // bricks the sync (maintainer teardown bug, 2026-07-22). Must run BEFORE the
  // settings sweep, which deletes the cloud-account records it reads.
  const encryptionForgotten = await attempt("encryption-state", async () => {
    const { getActiveConnectionId } = await loadPart(() => import("./settingsProfile"));
    const connectionId = await getActiveConnectionId(vaultPath);
    if (connectionId) {
      const { clearConnectionState } = await loadPart(() => import("./encryptionManifest"));
      await clearConnectionState(connectionId);
    }
  });

  // Account, calendar, mailbox and master-key-cache slots (E2). Like the
  // encryption pin above this reads the settings store, so it runs BEFORE the
  // sweep that deletes those records.
  await attempt("account-credentials", async () => {
    const slots = await collectVaultKeychainSlots(vaultPath);
    const results = await Promise.allSettled(slots.map((slot) => credentialManager.removeSecret(slot)));
    if (results.some((r) => r.status === "rejected")) throw new Error("account credential cleanup incomplete");
  });

  // Every per-vault settings key — matched by the shared `_<b64(path)>`
  // suffix so future per-vault keys are covered without a registry.
  // The settings hold the cloud-account records the encryption pin is found by: when that step failed they stay, for
  // the next "forget" to find the pin (review of B1b, round 3).
  if (encryptionForgotten) {
    await attempt("settings", async () => {
      const store = await getSettingsStore();
      const suffix = perVaultStoreSuffix(vaultPath);
      for (const key of await store.keys()) {
        if (key.endsWith(suffix)) await store.delete(key);
      }
      await store.save();
    });
  } else errors.push("settings");

  // Window/layout & view state in localStorage.
  await attempt("local-storage", async () => {
    const all: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k !== null) all.push(k);
    }
    for (const k of collectPerVaultLocalStorageKeys(vaultPath, all)) {
      window.localStorage.removeItem(k);
    }
    // And this window's memory of a copy made in the vault (issue #209).
    forgetEditorCopies(vaultPath);
  });

  // Sync credentials of all five providers (keyed per vault in the OS
  // keychain / credentials.bin fallback).
  // The S3 and WebDAV credentials are part of what the connection id is made of (the encryption pin's key): when that
  // step failed they stay, for the next "forget" to find the pin (review of B1b, round 4).
  if (encryptionForgotten) {
    await attempt("credentials", async () => {
      const results = await Promise.allSettled([
        credentialManager.clearWebDavCredentials(vaultPath),
        credentialManager.clearDriveCredentials(vaultPath),
        credentialManager.clearS3Credentials(vaultPath),
        credentialManager.clearOneDriveCredentials(vaultPath),
        credentialManager.clearDropboxCredentials(vaultPath),
      ]);
      if (results.some((r) => r.status === "rejected")) throw new Error("credential cleanup incomplete");
    });
  } else errors.push("credentials");

  return { ok: errors.length === 0, errors, kept: !credentialsForgotten || !encryptionForgotten };
}

/**
 * "Forget this vault", wherever it is asked — the start screen's remove dialog
 * and the vault's own page in the settings (Sammelplan § 3.169 Nr. 3): every
 * piece of per-vault app data goes (`forgetVaultData`), the vault leaves the
 * list of known vaults, and the name it had in Plainva goes with it. The
 * folder with the notes is never touched. One function, so the two places
 * cannot come to forget different things.
 */
/** What the person is told after a "forget" (start screen and settings say the same): one place, one rule. */
export function forgetNotice(result: ForgetVaultResult): { tone: "info" | "warning"; key: string; what?: string } {
  if (result.kept) return { tone: "warning", key: "splash.removeForgetKept" };
  if (result.ok) return { tone: "info", key: "splash.removeForgotten" };
  return { tone: "warning", key: "splash.removeForgetPartial", what: result.errors.join(", ") };
}

export async function forgetVaultEverywhere(
  vaultPath: string,
  opts: { deleteZipBackups: boolean },
  removeRecentVault: (vaultPath: string) => Promise<void>,
): Promise<ForgetVaultResult> {
  const result = await forgetVaultData(vaultPath, opts);
  // Forgetting is whole, or it stays repeatable: a vault whose later steps were left out stays in the list.
  if (result.kept) return result;
  await removeRecentVault(vaultPath);
  forgetVaultName(vaultPath);
  return result;
}
