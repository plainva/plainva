import { SignInLookupError } from "@plainva/core";
import { hasStoredAccountGrant, type StoredAccountToken } from "./tokenBroker";
import { logDiagnosticCounted } from "../services/diagnosticsLog";

/**
 * Reading a stored sign-in where a failed read must not pass for "none"
 * (finding 2026-12-18). A keychain that does not answer a moment after the app
 * woke up made the desktop open a vault without its file sync, silently, and
 * made a card read "sign in" although its sign-in was intact. A failed read is
 * asked once more after a short wait — the usual dropout is over by then — and
 * if it still fails, it is said as what it is: unreadable, never absent.
 */

/** How long a failed read waits before it is asked once more. */
export const STORED_SIGN_IN_RETRY_MS = 1000;

export type StoredSignInRead<T> = { value: T | null; unreadable?: undefined } | { value: null; unreadable: SignInLookupError };

/** One read, once more on failure; the second failure comes back as `unreadable`, logged without its value. */
export async function readStoredSignIn<T>(
  what: string,
  read: () => Promise<T | null | undefined>,
  opts: { wait?: (ms: number) => Promise<void> } = {},
): Promise<StoredSignInRead<T>> {
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  try {
    return { value: (await read()) ?? null };
  } catch {
    await wait(STORED_SIGN_IN_RETRY_MS);
    try {
      return { value: (await read()) ?? null };
    } catch (error) {
      const unreadable = new SignInLookupError(error);
      logDiagnosticCounted("signin", `verdict=transient reason=lookup what=${what} (the stored sign-in could not be read; not shown as missing)`);
      return { value: null, unreadable };
    }
  }
}

/**
 * Whether a Google/Microsoft card's own sign-in is on this device, for its
 * state (`cardSignInState`). Unreadable reads as there — the same rule as an
 * unreadable service slot (`deviceSignIn`): the card then says what its
 * services' last real attempts said, and a sign-in that stays unreadable is
 * named by the calendar worker (`SIGN_IN_UNREADABLE`).
 */
export async function cardGrantHere(read: () => Promise<StoredAccountToken | null | undefined>, opts: { wait?: (ms: number) => Promise<void> } = {}): Promise<boolean> {
  const got = await readStoredSignIn("card", read, opts);
  return got.unreadable ? true : hasStoredAccountGrant(got.value);
}

/**
 * Whether a grant of the card covers a service, for "Check account"
 * (`AccountCheckPorts.covered`). Unreadable is no answer (`null`): the check
 * then asks the service itself, and its row says what really happened,
 * instead of "not granted" for a sign-in nobody could read.
 */
export async function grantPresentHere(read: () => Promise<unknown>, opts: { wait?: (ms: number) => Promise<void> } = {}): Promise<boolean | null> {
  const got = await readStoredSignIn("grant", read, opts);
  return got.unreadable ? null : !!got.value;
}
