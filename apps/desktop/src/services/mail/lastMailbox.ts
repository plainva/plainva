/**
 * The folder the desktop last showed for a mailbox (plan `mail-abruf`,
 * 2026-12-18) — the twin of the phone's remembered place (`mailPlace.ts`).
 *
 * The desktop's list waited for the folder list from the network (connection,
 * TLS, sign-in, LIST; for Microsoft one folder request after another) before it
 * showed anything, even when the folder's last page lay on this device. The
 * phone shows it at once, because it remembers where it was. The desktop now
 * does too: the folder is a name the server listed before, so the copy read
 * under it is the copy of that folder, and the folder list still decides —
 * when it no longer names the folder, the inbox is shown, as before.
 *
 * In this device's local storage, never in the settings: a folder name is
 * this device's place, not a preference that travels. Unreadable storage is
 * "nothing remembered", never an error.
 */

const key = (vaultPath: string, accountId: string) => `plainva-mail-last-mailbox:${JSON.stringify([vaultPath, accountId])}`;

/**
 * The start of every key of one vault ("Forget this vault", `vaultForget.ts`):
 * it ends after the vault's encoded path and the comma, so `/v/Notes` never
 * takes `/v/Notes Archive`'s places.
 */
export function rememberedMailboxVaultPrefix(vaultPath: string): string {
  return `plainva-mail-last-mailbox:${JSON.stringify([vaultPath]).slice(0, -1)},`;
}

export function rememberedMailbox(vaultPath: string, accountId: string): string | null {
  if (!vaultPath || !accountId) return null;
  try {
    return localStorage.getItem(key(vaultPath, accountId)) || null;
  } catch {
    return null;
  }
}

export function rememberMailbox(vaultPath: string, accountId: string, mailbox: string): void {
  if (!vaultPath || !accountId || !mailbox) return;
  try {
    if (localStorage.getItem(key(vaultPath, accountId)) !== mailbox) localStorage.setItem(key(vaultPath, accountId), mailbox);
  } catch {
    /* a full or locked storage forgets the place; nothing else depends on it */
  }
}

/**
 * Removing a mailbox on this device takes its remembered folder with it
 * (`noteAccountRemovedLocally`, which every removal of a mailbox here passes):
 * the key is under the account's id, which nothing ever uses again, so it
 * would only lie in the storage.
 */
export function forgetRememberedMailbox(vaultPath: string, accountId: string): void {
  if (!vaultPath || !accountId) return;
  try {
    localStorage.removeItem(key(vaultPath, accountId));
  } catch {
    /* unreadable storage holds nothing to forget */
  }
}
