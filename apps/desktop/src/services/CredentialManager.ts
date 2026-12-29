import { load, Store } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { WebDavCredentials, S3Credentials } from "@plainva/core";
import { parseStoredSecret, readSlot, removeSlot, SECRETS_MARK_KEY_SLOT, SecretStoreUnreadableError, storeHoldsSecretsMarks, type ICredentialStore, type ISettingsStore } from "@plainva/ui";
import { isSecretsRecordKey } from "./markKeyHome";
import { legacySlot, slot, type SyncProvider } from "./keychainSlots";

/** The note of where the key of the secrets marks lives, in the settings store (`secure_store.rs`). */
/**
 * The settings file the app process keeps the note in (`SETTINGS_STORE` in
 * `secure_store.rs`, `STORE_KEY` of `settingsStore.ts`; a test holds the three
 * equal). Its own constant: it is read at every access to a secret, and must
 * not hang on what a test stands in for the settings module.
 */
export const SECRETS_NOTE_FILE = "plainva-settings.json";
const SETTINGS_STORE_FILE = SECRETS_NOTE_FILE;
const MARK_KEY_HOME = "settingsSyncSecretsMarkKeyHome";
/** Set while the credentials file is (or was) this device's home of secrets: the file wins once when the note moves. */
const FILE_WAS_HOME = "settingsSyncSecretsFileWasHome";
const FILE_INTO_KEYCHAIN_LOCK = "plainva-secrets-file-into-keychain";

/**
 * BYO Google Drive credentials as entered/stored on the desktop. clientId/clientSecret
 * come from the user's own OAuth "Desktop app" client (ADR 0006). refreshToken is filled
 * by the (maintainer-verified, native) loopback OAuth flow; it is absent until the vault
 * has been authorized. keychain binding follows ADR 0005 (A6).
 */
export interface DriveStoredCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken?: string;
  rootFolderName?: string;
}

/**
 * OneDrive credentials (public client, no secret; sync-provider plan 2026-07-04).
 * clientId is Plainva's central Entra app registration once it exists (M-A), or a
 * user-supplied one until then. refreshToken comes from the loopback OAuth flow and
 * is REWRITTEN whenever Microsoft rotates it (onTokensRefreshed persistence).
 */
export interface OneDriveStoredCredentials {
  clientId: string;
  refreshToken?: string;
  rootFolderName?: string;
}

/**
 * Dropbox credentials (public client, no secret). appKey is Plainva's central app
 * once registered (M-B), or a user-supplied one until then.
 */
export interface DropboxStoredCredentials {
  appKey: string;
  refreshToken?: string;
  rootPath?: string;
}

/**
 * Persists sync credentials outside the vault (ADR 0005). Credentials are stored in the
 * OS keychain (macOS Keychain, Windows Credential Manager, Linux Secret Service) via the
 * native `keychain_*` Tauri commands (A6). The plugin-store `credentials.bin` remains the
 * place of secrets on a device noted as having no keychain (e.g. a headless Linux box
 * without a running Secret Service; see the bridge below and ADR 0005, update of
 * 2026-12-28) and the migration source for credentials saved before the keychain
 * binding existed.
 *
 * NOTE (maintainer): the keychain path depends on native Rust code that was not verified
 * in the AI harness. The store fallback keeps the app functional regardless; verify the
 * native keychain path before release.
 */
export class CredentialManager implements ICredentialStore {
  // Lazy on purpose: the singleton below is created at module load, and an
  // eager `load()` would fire (and, without Tauri, reject unhandled) for
  // every importer — even sessions that never touch credentials.
  private storePromise: Promise<Store> | null = null;

  private store(): Promise<Store> {
    if (!this.storePromise) this.storePromise = load("credentials.bin");
    return this.storePromise;
  }

  private vaultKey(prefix: string, vaultPath: string): string {
    // The five callers below all pass "<provider>_credentials" (P6).
    return slot.files(vaultPath, prefix.replace("_credentials", "") as SyncProvider);
  }

  // --- keychain bridge ---
  //
  // "No entry" and "did not answer" are two answers (finding 2026-12-28).
  // The keychain command says which (`secure_store.rs`: `NoEntry` is `None`,
  // anything else an error); this bridge used to fold the error into "no
  // entry", so a locked keychain read as a signed-out account, and a write
  // during a dropout put the secret into the credentials file in plain text.
  //
  // Where secrets live is the device's note, kept by the app process with the
  // key of the secrets marks (`settingsSyncSecretsMarkKeyHome`, `mark_key` in
  // `secure_store.rs`), and nothing else -- no error text decides it:
  // - "keychain": only the keychain counts. When it does not answer, a read,
  //   a write and a removal throw `SecretStoreUnreadableError`; the file is
  //   neither read nor written then. A copy the file still holds (from before
  //   the keychain binding, or written by a version before this one during a
  //   dropout) is taken into the keychain at the next read that finds the
  //   keychain answering and the slot empty, as before.
  // - "file" (a system without a keychain, ADR 0005): the credentials file is
  //   the place, for reads and writes; the keychain is read only for what an
  //   older version put there, and its silence is no error.
  // - no note yet (a fresh install, before any vault opened): the app process
  //   is asked to decide it first (`decideHome`), exactly as at a vault open;
  //   where it cannot (marks exist and the keychain does not answer), the
  //   keychain is taken as the home and its silence stays an error.
  // The note moves from "file" to "keychain" only in the app process, once
  // the keychain takes and reads back the key (`move_to_keychain`); it never
  // falls back to "file" by itself. At the first access after the move, the
  // file's entries win once over the keychain's (`takeFileIntoKeychain`).

  /** The keychain's answer, or `{ answered: false }` when it did not give one. */
  private async keychainGet(key: string): Promise<{ answered: true; value: string | null } | { answered: false }> {
    try {
      return { answered: true, value: await invoke<string | null>("keychain_get", { key }) };
    } catch {
      return { answered: false };
    }
  }

  private async keychainSet(key: string, value: string): Promise<boolean> {
    try {
      await invoke("keychain_set", { key, value });
      return true;
    } catch {
      // silent: the answer is the result; `writeSecret` throws it for a keychain home.
      return false;
    }
  }

  private async keychainDelete(key: string): Promise<boolean> {
    try {
      await invoke("keychain_delete", { key });
      return true;
    } catch {
      // silent: the answer is the result; `removeSecret` throws it for a keychain home.
      return false;
    }
  }

  private async storeDelete(key: string): Promise<void> {
    const store = await this.store();
    await store.delete(key);
    await store.save();
  }

  private async notedHome(): Promise<"file" | "keychain" | null> {
    const settings = await load(SETTINGS_STORE_FILE);
    const noted = await settings.get<string>(MARK_KEY_HOME);
    return noted === "file" || noted === "keychain" ? noted : null;
  }

  /**
   * Asks the app process to decide and note the home, as `ensureMarkKeyHome`
   * does at a vault open: the same command with the same rule (`mark_key`),
   * so a first sign-in before any vault lands where the vault's would.
   */
  private async decideHome(): Promise<void> {
    const settings = await load(SETTINGS_STORE_FILE);
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    await this.secretsMarkKey(fresh, await storeHoldsSecretsMarks(settings as unknown as ISettingsStore, isSecretsRecordKey));
  }

  /**
   * Where this device keeps its secrets: only by the note (see above). A note
   * that cannot be read or decided is no "file": the keychain is then taken
   * as the home, and its silence an error.
   */
  private async home(): Promise<"file" | "keychain"> {
    let home: "file" | "keychain";
    try {
      const noted = await this.notedHome();
      if (noted) home = noted;
      else {
        await this.decideHome();
        home = (await this.notedHome()) ?? "keychain";
      }
    } catch {
      // silent: an undecided home is the keychain, whose silence the caller throws.
      home = "keychain";
    }
    const settings = await load(SETTINGS_STORE_FILE);
    if (home === "file") {
      if (!(await settings.get<boolean>(FILE_WAS_HOME))) {
        await settings.set(FILE_WAS_HOME, true);
        await settings.save();
      }
    } else if (await settings.get<boolean>(FILE_WAS_HOME)) {
      await this.takeFileIntoKeychain();
    }
    return home;
  }

  /**
   * The note moved from "file" to "keychain" (`move_to_keychain`): while the
   * file was the home it was the truth of this device, and an entry an older
   * version left in the keychain is older than the file's. So, once, every
   * entry of the file is written into the keychain over what stands there,
   * and only when all of them took it are they removed from the file and the
   * mark of the file's time lifted. The key of the marks is the app
   * process's and is left alone. One window at a time (Web Locks); a keychain
   * that does not answer meanwhile stops it, nothing removed, and the caller
   * throws -- the next access tries again.
   */
  private async takeFileIntoKeychain(): Promise<void> {
    const run = async () => {
      const settings = await load(SETTINGS_STORE_FILE);
      if (!(await settings.get<boolean>(FILE_WAS_HOME))) return;
      const store = await this.store();
      const keys = (await store.keys()).filter((key) => key !== SECRETS_MARK_KEY_SLOT);
      for (const key of keys) {
        const value = await store.get<unknown>(key);
        if (value === undefined || value === null) continue;
        if (!(await this.keychainSet(key, JSON.stringify(value)))) throw new SecretStoreUnreadableError("write");
      }
      for (const key of keys) await store.delete(key);
      await store.save();
      await settings.delete(FILE_WAS_HOME);
      await settings.save();
    };
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (locks) await locks.request(FILE_INTO_KEYCHAIN_LOCK, run);
    else await run();
  }

  // Generic secret primitives — public as the platform-neutral
  // ICredentialStore surface (ADR 0011); the typed provider methods
  // below stay the desktop-facing API.
  public async readSecret<T>(key: string): Promise<T | null> {
    if ((await this.home()) === "file") {
      const inFile = await (await this.store()).get<T>(key);
      if (inFile) return inFile;
      // What an older version put into the keychain of this device.
      const fromKeychain = await this.keychainGet(key);
      return fromKeychain.answered && fromKeychain.value ? parseStoredSecret<T>(fromKeychain.value) : null;
    }
    const fromKeychain = await this.keychainGet(key);
    if (!fromKeychain.answered) throw new SecretStoreUnreadableError("read");
    // A damaged entry throws a fixed error, never the parser's message: that quotes the secret (H-F3).
    if (fromKeychain.value) return parseStoredSecret<T>(fromKeychain.value);
    // Keychain reachable but empty: take a copy the file holds into it, if any.
    const legacy = await (await this.store()).get<T>(key);
    if (legacy) {
      const migrated = await this.keychainSet(key, JSON.stringify(legacy));
      if (migrated) await this.storeDelete(key);
      return legacy;
    }
    return null;
  }

  /** The key of the secrets marks (F67): the app process looks for it, makes
   * it from `fresh` where there is none and notes its one place, under the
   * lock every window shares (round fourteen, `secure_store.rs`). Throws when
   * the keychain where it lives does not answer.
   */
  public secretsMarkKey(fresh: string, marksOnDevice: boolean): Promise<string> {
    return invoke<string>("secrets_mark_key", { fresh, marksOnDevice });
  }

  /**
   * The read of the switch-over of the confirmed addresses (F57). Since the
   * finding of 2026-12-28 every `readSecret` keeps a keychain that does not
   * answer an error; kept as its own name for the switch-over's callers.
   */
  public readSecretStrict<T>(key: string): Promise<T | null> {
    return this.readSecret<T>(key);
  }

  public async writeSecret<T>(key: string, value: T): Promise<void> {
    if ((await this.home()) === "file") {
      const store = await this.store();
      await store.set(key, value);
      await store.save();
      // Marked again after the write: a write that began while the file was
      // the home and ended after another window took the file into the
      // keychain is taken in at the next access, and never loses to the copy
      // that window wrote there.
      const settings = await load(SETTINGS_STORE_FILE);
      await settings.set(FILE_WAS_HOME, true);
      await settings.save();
      // An older version's entry of this slot in the keychain is no longer it.
      await this.keychainDelete(key);
      return;
    }
    // A dropout of the keychain this device has never puts a secret into the
    // file in plain text: the write fails, and says so.
    if (!(await this.keychainSet(key, JSON.stringify(value)))) throw new SecretStoreUnreadableError("write");
    await this.storeDelete(key); // avoid a stale plaintext copy lingering in the store
  }

  public async removeSecret(key: string): Promise<void> {
    const home = await this.home();
    const removed = await this.keychainDelete(key);
    await this.storeDelete(key);
    // Gone from the file is not gone: a keychain that did not answer may still hold it.
    if (!removed && home === "keychain") throw new SecretStoreUnreadableError("remove");
  }

  // --- WebDAV ---

  public async getWebDavCredentials(vaultPath: string): Promise<WebDavCredentials | null> {
    return readSlot<WebDavCredentials>(this, slot.files(vaultPath, "webdav"), legacySlot.files(vaultPath, "webdav"));
  }

  public async saveWebDavCredentials(vaultPath: string, creds: WebDavCredentials): Promise<void> {
    await this.writeSecret(this.vaultKey("webdav_credentials", vaultPath), creds);
  }

  public async clearWebDavCredentials(vaultPath: string): Promise<void> {
    await removeSlot(this, slot.files(vaultPath, "webdav"), legacySlot.files(vaultPath, "webdav"));
  }

  // --- Google Drive (BYO) ---

  public async getDriveCredentials(vaultPath: string): Promise<DriveStoredCredentials | null> {
    return readSlot<DriveStoredCredentials>(this, slot.files(vaultPath, "drive"), legacySlot.files(vaultPath, "drive"));
  }

  public async saveDriveCredentials(vaultPath: string, creds: DriveStoredCredentials): Promise<void> {
    await this.writeSecret(this.vaultKey("drive_credentials", vaultPath), creds);
  }

  public async clearDriveCredentials(vaultPath: string): Promise<void> {
    await removeSlot(this, slot.files(vaultPath, "drive"), legacySlot.files(vaultPath, "drive"));
  }

  // --- S3-compatible object storage ---

  public async getS3Credentials(vaultPath: string): Promise<S3Credentials | null> {
    return readSlot<S3Credentials>(this, slot.files(vaultPath, "s3"), legacySlot.files(vaultPath, "s3"));
  }

  public async saveS3Credentials(vaultPath: string, creds: S3Credentials): Promise<void> {
    await this.writeSecret(this.vaultKey("s3_credentials", vaultPath), creds);
  }

  public async clearS3Credentials(vaultPath: string): Promise<void> {
    await removeSlot(this, slot.files(vaultPath, "s3"), legacySlot.files(vaultPath, "s3"));
  }

  // --- OneDrive ---

  public async getOneDriveCredentials(vaultPath: string): Promise<OneDriveStoredCredentials | null> {
    return readSlot<OneDriveStoredCredentials>(this, slot.files(vaultPath, "onedrive"), legacySlot.files(vaultPath, "onedrive"));
  }

  public async saveOneDriveCredentials(vaultPath: string, creds: OneDriveStoredCredentials): Promise<void> {
    await this.writeSecret(this.vaultKey("onedrive_credentials", vaultPath), creds);
  }

  public async clearOneDriveCredentials(vaultPath: string): Promise<void> {
    await removeSlot(this, slot.files(vaultPath, "onedrive"), legacySlot.files(vaultPath, "onedrive"));
  }

  // --- Dropbox ---

  public async getDropboxCredentials(vaultPath: string): Promise<DropboxStoredCredentials | null> {
    return readSlot<DropboxStoredCredentials>(this, slot.files(vaultPath, "dropbox"), legacySlot.files(vaultPath, "dropbox"));
  }

  public async saveDropboxCredentials(vaultPath: string, creds: DropboxStoredCredentials): Promise<void> {
    await this.writeSecret(this.vaultKey("dropbox_credentials", vaultPath), creds);
  }

  public async clearDropboxCredentials(vaultPath: string): Promise<void> {
    await removeSlot(this, slot.files(vaultPath, "dropbox"), legacySlot.files(vaultPath, "dropbox"));
  }

  // --- Diagnostics ---

  public async checkKeychainStatus(): Promise<'native' | 'fallback'> {
    try {
      await invoke("keychain_get", { key: "plainva_dummy_diagnostic_key" });
      return 'native';
    } catch {
      return 'fallback';
    }
  }
}


export const credentialManager = new CredentialManager();
