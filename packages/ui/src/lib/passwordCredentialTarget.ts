import { sameStoredValue } from "@plainva/core";
import { PasswordChangeError, type PasswordChangeTarget } from "./accountPasswordChange";
import type { CloudServiceId } from "./cloudAccounts";
import type { ProtectedSecretStore } from "./passwordChangeJournal";
import { withoutSignOutMark } from "./accountSignOut";
import { parseStoredSecret } from "../platform/credentials";

/** A snapshot includes only the secret and the fields that bind it to its
 * endpoint. Cosmetic account metadata remains owned by its normal editor. */
export function createPasswordCredentialTarget<T, B>(opts: {
  service: CloudServiceId;
  key: string;
  store: ProtectedSecretStore;
  read(): Promise<T | null>;
  readBinding(): Promise<B>;
  withPassword(value: T, password: string): T;
  verify(value: T, binding: B, password: string): Promise<void>;
  /**
   * Runs the write — the one step that changes what the credential signs in
   * with — inside what its owner must hold for it (the phone holds the vault's
   * sync across it: `withVaultSyncStopped`). Called once per write.
   */
  around?(write: () => Promise<void>): Promise<void>;
}): PasswordChangeTarget {
  const source = async () => {
    const credential = await opts.read();
    if (credential === null) throw new PasswordChangeError("missing", opts.service);
    return { credential, binding: await opts.readBinding() };
  };
  type Source = Awaited<ReturnType<typeof source>>;
  const parse = (value: string) => parseStoredSecret<Source>(value);
  return {
    service: opts.service,
    read: async () => JSON.stringify(await source()),
    withPassword: (previous, password) => {
      const value = parse(previous);
      // A new password signs the account in again: the sign-out mark goes with it (at the top or under `creds`).
      const credential = withoutSignOutMark(withoutSignOutMark(opts.withPassword(value.credential, password)), "creds");
      return JSON.stringify({ ...value, credential });
    },
    verify: async (password, previous) => {
      const value = parse(previous);
      await opts.verify(value.credential, value.binding, password);
    },
    write: (expected, next) => (opts.around ? opts.around(() => write(expected, next)) : write(expected, next)),
  };
  async function write(expected: string, next: string): Promise<void> {
    const current = await source();
    if (!sameStoredValue(current, parse(expected))) throw new PasswordChangeError("changed", opts.service);
    const replacement = parse(next);
    if (!sameStoredValue(current.binding, replacement.binding)) throw new PasswordChangeError("changed", opts.service);
    const raw = await opts.store.read(opts.key);
    if (raw === null || !sameStoredValue(parseStoredSecret(raw), current.credential)
      || !sameStoredValue(await opts.readBinding(), current.binding)) throw new PasswordChangeError("changed", opts.service);
    if (!await opts.store.compareAndSet(opts.key, raw, JSON.stringify(replacement.credential))) throw new PasswordChangeError("changed", opts.service);
  }
}
