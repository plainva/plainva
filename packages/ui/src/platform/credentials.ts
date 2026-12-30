import { SignInLookupError } from "@plainva/core";

/**
 * Platform-neutral secret storage (ADR 0011). The desktop shell implements
 * this in its CredentialManager (OS keychain, with the credentials file only
 * on a device without one, ADR 0005); the mobile shell will use the iOS Keychain /
 * Android Keystore. Values are JSON-serializable credential objects keyed
 * by provider-and-vault-specific names.
 */
export interface ICredentialStore {
  /**
   * The secret under `key`, or `null` for "no entry". A store that cannot say
   * (a locked keychain, no D-Bus, a refused prompt) throws
   * `SecretStoreUnreadableError`; a damaged entry `StoredSecretDamagedError`.
   * Neither is ever "no entry" (finding 2026-12-28).
   */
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

/**
 * The store of secrets did not answer: a read cannot tell an entry from none,
 * a write or removal did not happen (finding 2026-12-28). It carries no word
 * of what the keychain said, and no `cause`: what a store throws may quote
 * what it read, and its texts change with the platform. Decide by the type
 * (`isSecretStoreUnreadable`), never by a text.
 */
export class SecretStoreUnreadableError extends Error {
  readonly code = "unreadable";
  constructor(readonly operation: "read" | "write" | "remove" = "read") {
    super(`the store of secrets did not answer (${operation})`);
    this.name = "SecretStoreUnreadableError";
  }
}

export function isSecretStoreUnreadable(error: unknown): error is SecretStoreUnreadableError {
  return error instanceof SecretStoreUnreadableError;
}

/** `JSON.parse` for the text of a stored secret: a damaged entry throws `StoredSecretDamagedError`, never the parser's own message. */
export function parseStoredSecret<T>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new StoredSecretDamagedError();
  }
}

/**
 * Whether a read of a stored secret failed without an answer: the store did
 * not answer, the entry is damaged, or a lookup said it could not read
 * (`SignInLookupError`, what `readSlot` throws). Such a read is never "no
 * entry" (finding 2026-12-28); by the type only, never by a text.
 */
export function isUnreadableSecret(error: unknown): boolean {
  return error instanceof SecretStoreUnreadableError || error instanceof StoredSecretDamagedError || error instanceof SignInLookupError;
}
