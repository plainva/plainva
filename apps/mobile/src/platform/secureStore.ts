import { Capacitor, registerPlugin } from "@capacitor/core";
import { Preferences } from "@capacitor/preferences";
import { parseStoredSecret, type ICredentialStore } from "@plainva/ui";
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

const nativeStore: ICredentialStore = {
  async readSecret<T>(key: string): Promise<T | null> {
    // A store that does not answer throws (the plugin rejects); a damaged
    // entry throws `StoredSecretDamagedError` — neither is "no entry", and
    // neither quotes what was read (finding 2026-12-28, H-F3).
    const { value } = await SecureStore.get({ key });
    if (value !== null) return parseStoredSecret<T>(value);
    // One-time migration: secrets written before the hardening live in
    // plain Preferences under "secret_<key>". A damaged one is not moved.
    const legacy = await Preferences.get({ key: legacyKey(key) });
    if (legacy.value === null) return null;
    const parsed = parseStoredSecret<T>(legacy.value);
    await SecureStore.set({ key, value: legacy.value });
    await Preferences.remove({ key: legacyKey(key) });
    return parsed;
  },
  async writeSecret<T>(key: string, value: T): Promise<void> {
    await SecureStore.set({ key, value: JSON.stringify(value) });
    await Preferences.remove({ key: legacyKey(key) });
  },
  async removeSecret(key: string): Promise<void> {
    await SecureStore.remove({ key });
    await Preferences.remove({ key: legacyKey(key) });
  },
};

export const secureCredentialStore: ICredentialStore = Capacitor.isNativePlatform()
  ? nativeStore
  : capacitorCredentialStore;
