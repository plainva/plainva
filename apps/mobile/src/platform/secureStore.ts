import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { parseStoredSecret, SecretStoreUnreadableError, type ICredentialStore } from "@plainva/ui";
import { capacitorCredentialStore } from "./capacitorPlatform";

/**
 * Keystore-hardened ICredentialStore (M3): natively the SecureStore plugin
 * (AndroidKeyStore AES/GCM on Android, the Keychain on iOS since P7) with a
 * one-time transparent migration of legacy Preferences secrets. The plain
 * web dev server keeps the Preferences fallback — same trust level as the
 * desktop's store fallback.
 */

interface SecureStoreNative {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

const SecureStore = registerPlugin<SecureStoreNative>("SecureStore");

const legacyKey = (key: string) => `secret_${key}`;

/**
 * The native store's refusal (the plugin rejects: Android "secure store read
 * failed", iOS any status but errSecItemNotFound) is the same answer as the
 * desktop's keychain that did not answer: `SecretStoreUnreadableError`, so
 * both shells show the same sentence and keep the same cards (review of
 * 2026-12-29, F2). The plugin's text is dropped, as on the desktop.
 */
async function native<T>(operation: "read" | "write" | "remove", call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch {
    // The plugin's own text is dropped on purpose: it is no answer the app can show.
    throw new SecretStoreUnreadableError(operation);
  }
}

const nativeStore: ICredentialStore = {
  async readSecret<T>(key: string): Promise<T | null> {
    // A store that does not answer throws `SecretStoreUnreadableError`; a
    // damaged entry throws `StoredSecretDamagedError` — neither is "no entry",
    // and neither quotes what was read (finding 2026-12-28, H-F3).
    const { value } = await native("read", () => SecureStore.get({ key }));
    if (value !== null) return parseStoredSecret<T>(value);
    // One-time migration: secrets written before the hardening live in
    // plain Preferences under "secret_<key>". A damaged one is not moved.
    const legacy = await Preferences.get({ key: legacyKey(key) });
    if (legacy.value === null) return null;
    const legacyValue = legacy.value;
    const parsed = parseStoredSecret<T>(legacyValue);
    await native("write", () => SecureStore.set({ key, value: legacyValue }));
    await Preferences.remove({ key: legacyKey(key) });
    return parsed;
  },
  async writeSecret<T>(key: string, value: T): Promise<void> {
    await native("write", () => SecureStore.set({ key, value: JSON.stringify(value) }));
    await Preferences.remove({ key: legacyKey(key) });
  },
  async removeSecret(key: string): Promise<void> {
    await native("remove", () => SecureStore.remove({ key }));
    await Preferences.remove({ key: legacyKey(key) });
  },
};

export const secureCredentialStore: ICredentialStore = Capacitor.isNativePlatform()
  ? nativeStore
  : capacitorCredentialStore;
