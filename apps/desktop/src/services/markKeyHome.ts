/**
 * The names of the secrets records in `plainva-settings.json` (F67): the
 * current ones and the ones 0.8.7 reads. Their own module so that
 * `CredentialManager` can ask whether this device holds marks without
 * importing the secrets port (which imports it).
 */
export const META_PREFIX = "settingsSyncSecretMarks_";
export const LEGACY_META_PREFIX = "settingsSyncSecretMeta_";

/** Whether a settings key is a secrets record, current or of 0.8.7. */
export const isSecretsRecordKey = (key: string): boolean => key.startsWith(META_PREFIX) || key.startsWith(LEGACY_META_PREFIX);
