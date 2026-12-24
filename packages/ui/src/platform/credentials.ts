/**
 * Platform-neutral secret storage (ADR 0011). The desktop shell implements
 * this in its CredentialManager (OS keychain with an encrypted-store
 * fallback, ADR 0005); the mobile shell will use the iOS Keychain /
 * Android Keystore. Values are JSON-serializable credential objects keyed
 * by provider-and-vault-specific names.
 */
export interface ICredentialStore {
  readSecret<T>(key: string): Promise<T | null>;
  writeSecret<T>(key: string, value: T): Promise<void>;
  removeSecret(key: string): Promise<void>;
}

/**
 * A stored secret whose text could not be read back: the entry is damaged.
 * It carries no word of what was read (second review of `anmelde-urteil`,
 * H-F3): `JSON.parse` quotes the start of its input in its message, and for a
 * stored sign-in that is the start of a password, which then went on into the
 * calendar cache and the diagnostics line.
 */
export class StoredSecretDamagedError extends Error {
  readonly code = "damaged";
  constructor() {
    super("stored secret is damaged");
    this.name = "StoredSecretDamagedError";
  }
}

/** `JSON.parse` for the text of a stored secret: a damaged entry throws `StoredSecretDamagedError`, never the parser's own message. */
export function parseStoredSecret<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new StoredSecretDamagedError();
  }
}
