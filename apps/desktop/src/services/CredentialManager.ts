import { load, Store } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { WebDavCredentials, S3Credentials } from "@plainva/core";
import { parseStoredSecret, readSlot, removeSlot, SecretStoreUnreadableError, storeHoldsSecretsMarks, type ICredentialStore, type ISettingsStore } from "@plainva/ui";
import { isSecretsRecordKey } from "./markKeyHome";
import { legacySlot, slot, type SyncProvider } from "./keychainSlots";

/**
 * The settings file the app process keeps the note in (`SETTINGS_STORE` in
 * `secure_store.rs`, `STORE_KEY` of `settingsStore.ts`; a test holds the three
 * equal). Its own constant: it is read at every access to a secret, and must
 * not hang on what a test stands in for the settings module.
 */
export const SECRETS_NOTE_FILE = "plainva-settings.json";
const SETTINGS_STORE_FILE = SECRETS_NOTE_FILE;
/** The note of where the key of the secrets marks lives, in the settings store (`secure_store.rs`). */
const MARK_KEY_HOME = "settingsSyncSecretsMarkKeyHome";
/** The most asks of one window for the move of the note (`askForMove`); the app process's `MoveGate` counts its own tries. */
const MOVE_ASKS = 3;
/** The app process's refusals of a save over a file it did not read (`CREDENTIALS_UNREAD`, `SETTINGS_UNREAD` in `secure_store.rs`). */
const FILE_NOT_READ = {
  credentials: "the credentials file was not read; nothing was written",
  settings: "the settings file was not read; nothing was written",
} as const;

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
 * native `keychain_*` Tauri commands (A6). The plugin-store `credentials.bin` remains a
 * fallback where the keychain did not answer when the key of the secrets marks was made
 * (the note "file": a headless Linux box without a running Secret Service, D-Bus not
 * ready at login; see the bridge below and ADR 0005, update of 2026-12-28) and the
 * migration source for credentials saved before the keychain binding existed.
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
    if (!this.storePromise) {
      // A credentials file that cannot be loaded is a store of secrets that did
      // not answer, never the plugin's text with its path (review of 2026-12-29,
      // F7); the next access loads it again.
      this.storePromise = load("credentials.bin").catch(() => {
        this.storePromise = null;
        throw new SecretStoreUnreadableError("read");
      });
    }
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
  // How the two answers are taken is the device's note, kept by the app
  // process with the key of the secrets marks (`settingsSyncSecretsMarkKeyHome`,
  // `mark_key` in `secure_store.rs`), and nothing else -- no error text decides it:
  // - "keychain": only the keychain counts. When it does not answer, a read,
  //   a write and a removal throw `SecretStoreUnreadableError`; the file is
  //   neither read nor written then. A copy the file still holds (from before
  //   the keychain binding, or written by a version before this one during a
  //   dropout) is taken into the keychain at the next read that finds the
  //   keychain answering and the slot empty, as before.
  // - "file": the keychain did not answer when the key of the marks was made,
  //   which says nothing about the passwords (review of 2026-12-29, H1). Reads,
  //   writes and removals are those of the version before this one
  //   (`d35eed76b`): the keychain first, the file only where it did not answer
  //   (`readAsBefore`, `writeAsBefore`; `removeSecret` throws only under
  //   "keychain"). The note moves to "keychain" only in the app process, once
  //   the keychain takes and reads back the key (`move_to_keychain`); each
  //   window asks for it (`askForMove`), and no entry moves with the note.
  // - no note yet (a fresh install, before any vault opened): the app process
  //   is asked to decide it first (`askAppProcess`), exactly as at a vault open;
  //   where it cannot (marks exist and the keychain does not answer), the
  //   keychain is taken as the home and its silence stays an error.

  /** The keychain's answer, or `{ answered: false }` when it did not give one. */
  private async keychainGet(key: string): Promise<{ answered: true; value: string | null } | { answered: false }> {
    try {
      const value = await invoke<string | null>("keychain_get", { key });
      this.answers += 1;
      return { answered: true, value };
    } catch {
      return { answered: false };
    }
  }

  private async keychainSet(key: string, value: string): Promise<boolean> {
    try {
      await invoke("keychain_set", { key, value });
      this.answers += 1;
      return true;
    } catch {
      // silent: the answer is the result; `writeSecret` throws it for a keychain home.
      return false;
    }
  }

  private async keychainDelete(key: string): Promise<boolean> {
    try {
      await invoke("keychain_delete", { key });
      this.answers += 1;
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

  /** Asks the app process for the key of the marks, which decides and notes the home where there is no note (`mark_key`). */
  private async askAppProcess(): Promise<void> {
    const settings = await load(SETTINGS_STORE_FILE);
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    await this.secretsMarkKey(fresh, await storeHoldsSecretsMarks(settings as unknown as ISettingsStore, isSecretsRecordKey));
  }

  // How often this window asked for the move of the note, and the keychain answers it had seen then.
  private moveAsks = 0;
  private answersAtAsk = -1;
  private answers = 0;

  /**
   * Under the note "file": asks the app process for the move of the note to
   * the keychain (`mark_key_moving`, whose `MoveGate` decides whether it is
   * tried), at the first access of this window and again after the keychain
   * has answered since, at most `MOVE_ASKS` times. Without this the move came
   * only with a vault not yet switched over, 0.8.7 records or the secrets
   * sync (review of 2026-12-29, H1). A failed ask changes nothing: the note
   * stays, and the access goes on as before.
   */
  private async askForMove(): Promise<"file" | "keychain"> {
    if (this.moveAsks >= MOVE_ASKS || this.answers === this.answersAtAsk) return "file";
    this.moveAsks += 1;
    this.answersAtAsk = this.answers;
    try {
      await this.askAppProcess();
      return (await this.notedHome()) ?? "file";
    } catch {
      // silent: taken as "file", which reads and writes as before (the keychain first); the next answer asks again.
      return "file";
    }
  }

  /**
   * How this device takes the keychain's answers: only by the note (see
   * above). A note that cannot be read or decided is no "file": the keychain
   * is then taken as the home, and its silence an error. Every load of the
   * settings file is inside a `try` here, so none of its errors, with the
   * plugin's text and path, reaches a caller (review of 2026-12-29, F7).
   */
  private async home(): Promise<"file" | "keychain"> {
    let noted: "file" | "keychain" | null;
    try {
      noted = await this.notedHome();
      if (!noted) {
        await this.askAppProcess();
        return (await this.notedHome()) ?? "keychain";
      }
    } catch {
      // silent: an undecided home is the keychain, whose silence the caller throws.
      return "keychain";
    }
    return noted === "file" ? this.askForMove() : noted;
  }

  // Generic secret primitives — public as the platform-neutral
  // ICredentialStore surface (ADR 0011); the typed provider methods
  // below stay the desktop-facing API.
  public async readSecret<T>(key: string): Promise<T | null> {
    if ((await this.home()) === "file") return this.readAsBefore<T>(key);
    const fromKeychain = await this.keychainGet(key);
    if (!fromKeychain.answered) throw new SecretStoreUnreadableError("read");
    // A damaged entry throws a fixed error, never the parser's message: that quotes the secret (H-F3).
    if (fromKeychain.value) return parseStoredSecret<T>(fromKeychain.value);
    return this.takeInFileCopy<T>(key);
  }

  /** Keychain reachable but empty: take a copy the file holds into it, if any (as before the keychain binding). */
  private async takeInFileCopy<T>(key: string): Promise<T | null> {
    const legacy = await (await this.store()).get<T>(key);
    if (legacy) {
      const migrated = await this.keychainSet(key, JSON.stringify(legacy));
      if (migrated) await this.storeDelete(key);
      return legacy;
    }
    return null;
  }

  /**
   * The read of `d35eed76b` under the note "file": the keychain first; where
   * it does not answer, the file's copy or nothing (ADR 0005, limit c).
   */
  private async readAsBefore<T>(key: string): Promise<T | null> {
    const fromKeychain = await this.keychainGet(key);
    if (fromKeychain.answered) {
      if (fromKeychain.value) return parseStoredSecret<T>(fromKeychain.value);
      return this.takeInFileCopy<T>(key);
    }
    const value = await (await this.store()).get<T>(key);
    return value || null;
  }

  /** The key of the secrets marks (F67): the app process looks for it, makes
   * it from `fresh` where there is none and notes its one place, under the
   * lock every window shares (round fourteen, `secure_store.rs`). Throws when
   * the keychain where it lives does not answer, and with
   * `SecretStoreUnreadableError` when the app process refused to save over a
   * credentials or settings file the store plugin did not read (review of
   * 2026-12-29, N1: `unread_on_disk`): nothing was written, and the person
   * reads the same sentence as for a silent keychain.
   */
  public async secretsMarkKey(fresh: string, marksOnDevice: boolean): Promise<string> {
    try {
      return await invoke<string>("secrets_mark_key", { fresh, marksOnDevice });
    } catch (error) {
      if (error === FILE_NOT_READ.credentials || error === FILE_NOT_READ.settings) throw new SecretStoreUnreadableError("read");
      throw error;
    }
  }

  /**
   * The read of the switch-over of the confirmed addresses (F57). Under the
   * note "keychain" it is `readSecret`, whose keychain that does not answer
   * is an error since the finding of 2026-12-28; under "file" the read of
   * `d35eed76b`.
   */
  public async readSecretStrict<T>(key: string): Promise<T | null> {
    if ((await this.home()) !== "file") return this.readSecret<T>(key);
    // As `d35eed76b` read it under the note "file": a copy the file holds stays there.
    const fromKeychain = await this.keychainGet(key);
    if (!fromKeychain.answered) return ((await (await this.store()).get<T>(key)) || null) as T | null;
    if (fromKeychain.value) return parseStoredSecret<T>(fromKeychain.value);
    return ((await (await this.store()).get<T>(key)) ?? null) as T | null;
  }

  public async writeSecret<T>(key: string, value: T): Promise<void> {
    if ((await this.home()) === "file") return this.writeAsBefore(key, value);
    // A dropout of the keychain this device has never puts a secret into the
    // file in plain text: the write fails, and says so.
    if (!(await this.keychainSet(key, JSON.stringify(value)))) throw new SecretStoreUnreadableError("write");
    await this.storeDelete(key); // avoid a stale plaintext copy lingering in the store
  }

  /** The write of `d35eed76b` under the note "file": the keychain first, the file only where it did not take it. */
  private async writeAsBefore<T>(key: string, value: T): Promise<void> {
    if (await this.keychainSet(key, JSON.stringify(value))) {
      await this.storeDelete(key); // avoid a stale plaintext copy lingering in the store
      return;
    }
    const store = await this.store();
    await store.set(key, value);
    await store.save();
  }

  public async removeSecret(key: string): Promise<void> {
    const home = await this.home();
    const removed = await this.keychainDelete(key);
    await this.storeDelete(key);
    // Gone from the file is not gone: a keychain that did not answer may still hold it.
    // Under the note "file" as before (`d35eed76b`): the removal from the file is the answer.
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
