import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A read of a stored secret that fails is never "no entry" (finding
 * 2026-12-28): on the desktop a keychain that did not answer read as an empty
 * slot, and the settings sideband wrote another device's password over this
 * one's, the device's own OAuth client was replaced by the standard one, and
 * the repair's backup kept an unreadable slot as "was empty" for its rollback
 * to remove. The stores now throw (`SecretStoreUnreadableError`,
 * `StoredSecretDamagedError`, `SignInLookupError` from `readSlot`).
 *
 * This guard holds every place in both shells and the shared UI that turns
 * such a failure into "nothing" on a read of a secret: `.catch(() => null)`
 * (or `undefined`, `false`, `[]`, `""`, `{}`), `.then(x, () => null)`,
 * `.catch(reportingTo(…))` (which answers `undefined`), and a `try` around
 * the read whose `catch` returns one of them. Each one stands below with the
 * reason it cannot write, delete or publish anything on that answer, one
 * reason per place: a second place beside a decided one fails as well
 * (review of 2026-12-29, F1). A new one fails here: decide it explicitly
 * (rethrow, or `isUnreadableSecret`).
 */

const ROOT = join(__dirname, "..", "..", "..");
const SCANNED = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];

/** The reads of a stored secret, by the name they are called with. */
const SECRET_READS =
  /\b(readSecret|readSecretStrict|readSlot|getPimCredentials|getMailPassword|getMailRefreshToken|getAccountToken|get(?:WebDav|Drive|OneDrive|Dropbox|S3)Credentials|getStoredProvider|storedEnvelope|readDeviceAccess|observeSyncSlot|usableFileBinding|protectedSecrets\.read|accountCredentialStore\.read)\s*(?:<[^>]*>)?\(/;
const NOTHING = String.raw`(?:null|undefined|false|\[\]|""|\{\s*\})`;
const NO_ARGS = String.raw`\(\s*(?:_?\w*)?\s*(?::\s*unknown)?\s*\)`;
/** `.catch(() => null)`, `.then(x, () => null)` and `.catch(reportingTo(…))`, at the end of the statement that reads. */
const SWALLOWED = new RegExp(
  String.raw`\.catch\(\s*${NO_ARGS}\s*=>\s*${NOTHING}\s*\)|,\s*${NO_ARGS}\s*=>\s*${NOTHING}\s*\)|\.catch\(\s*reportingTo\(`,
  "g"
);
/** A `catch` whose block returns nothing at once, comments aside; the read is looked for in its `try`. */
const CAUGHT_TO_NOTHING = new RegExp(String.raw`\}\s*catch\s*(?:\(\s*\w*\s*\))?\s*\{\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*return\s+${NOTHING}\s*;`, "g");

/** `file → read → reasons`, one reason per place that swallows on purpose (a string: one place). */
const DECIDED: Record<string, Record<string, string | string[]>> = {
  "apps/desktop/src/services/accountPageFacts.ts": {
    getWebDavCredentials: "display: the account page leaves user and server out",
    getS3Credentials: "display: the account page leaves the access key and server out",
    getDropboxCredentials: "display: the account page leaves the app key out",
    getPimCredentials: "display: the account page leaves the calendar's user and server out",
  },
  "apps/mobile/src/services/accountPageFacts.ts": {
    getPimCredentials: "display: the account page leaves the calendar's user and server out",
  },
  "apps/desktop/src/services/pim/pimAccounts.ts": {
    getPimCredentials: "retiring a removed calendar's secret: falls back to the row's own address and user, which name the same binding",
  },
  "apps/mobile/src/services/pim/pimService.ts": {
    getPimCredentials: [
      "backfill of a row's address: skipped, the row stays as it is",
      "retiring a removed calendar's secret: falls back to the row's own address and user, which name the same binding",
    ],
  },
  "apps/mobile/src/services/cloudIdentityBackfill.ts": {
    getPimCredentials: "best-effort identity of a calendar card: on a failed read nothing is saved, the card stays as it is",
    getStoredProvider: "best-effort identity of the files card: on a failed read nothing is saved, the card stays as it is",
  },
  "apps/desktop/src/services/cloudAccounts.ts": {
    getPimCredentials: "best-effort identity of a calendar card: on a failed read nothing is saved, the card stays as it is",
    getDriveCredentials: "best-effort identity of the files card: on a failed read nothing is saved, the card stays as it is",
  },
  "packages/ui/src/mail/orphanedMailAccounts.ts": {
    readSlot: "evidence of an orphaned mailbox: a failed read is `null` (unknown), which never counts as absent (`isOrphanedMailAccount`)",
  },
  "apps/mobile/src/services/pim/pimOAuth.ts": {
    getPimCredentials: "chooses the sign-in sheet for a sign-in the person started; nothing is written on it",
  },
  "apps/mobile/src/screens/PimAccountsScreen.tsx": {
    getAccountToken: [
      "a calendar added by the person: without a readable shared grant the regular consent runs, it replaces nothing",
      "the same grant re-checked at the moment of use: unreadable runs the regular consent, it replaces nothing",
    ],
  },
  "apps/mobile/src/screens/AccountServiceScreen.tsx": {
    getStoredProvider: "display of the files service screen; connecting from there is the person's own sign-in",
  },
  "apps/mobile/src/services/oauthService.ts": {
    getStoredProvider: "chooses the sign-in sheet for a reconnect the person started; nothing is written on it",
  },
  "apps/mobile/src/services/accountBroker.ts": {
    getAccountToken: "whether a consent may be skipped: unreadable runs the consent, it replaces nothing",
  },
  "apps/mobile/src/services/accountLogin.ts": {
    getAccountToken: "whether \"Sign in once\" is offered: unreadable offers it, the person decides",
  },
  "packages/ui/src/lib/accountRepairCleanup.ts": {
    readSecret: "the rollback's own backup: unreadable throws `account-repair-secret-backup-missing` right after, nothing is restored from it",
  },
};

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "__fixtures__") out.push(...sources(path));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.startsWith("test-")) {
      out.push(path);
    }
  }
  return out;
}

/** Every place that swallows a failed read of a secret, as `file → read → count`. */
function swallowedReads(): Map<string, Map<string, number>> {
  const found = new Map<string, Map<string, number>>();
  const count = (path: string, read: string) => {
    const file = relative(ROOT, path).split(sep).join("/");
    const reads = found.get(file) ?? new Map<string, number>();
    reads.set(read, (reads.get(read) ?? 0) + 1);
    found.set(file, reads);
  };
  for (const dir of SCANNED) {
    for (const path of sources(join(ROOT, dir))) {
      const text = readFileSync(path, "utf8");
      for (const match of text.matchAll(SWALLOWED)) {
        const at = match.index ?? 0;
        const start = Math.max(text.lastIndexOf(";", at), text.lastIndexOf("{\n", at), text.lastIndexOf("}\n", at));
        const statement = text.slice(start + 1, at);
        // `, () => null)` is a swallow only as the second argument of `.then`.
        if (match[0].startsWith(",") && !statement.includes(".then(")) continue;
        const read = SECRET_READS.exec(statement)?.[1];
        if (read) count(path, read);
      }
      for (const match of text.matchAll(CAUGHT_TO_NOTHING)) {
        const at = match.index ?? 0;
        const tryAt = text.lastIndexOf("try {", at);
        if (tryAt < 0) continue;
        const read = SECRET_READS.exec(text.slice(tryAt, at))?.[1];
        if (read) count(path, read);
      }
    }
  }
  return found;
}

const places = (reasons: string | string[] | undefined) => (reasons === undefined ? 0 : typeof reasons === "string" ? 1 : reasons.length);

describe("a failed read of a stored secret is never swallowed into \"none\" unless decided", () => {
  it("names every place that does, with its reason", () => {
    const undecided: string[] = [];
    for (const [file, reads] of swallowedReads()) {
      for (const [read, n] of reads) if (places(DECIDED[file]?.[read]) < n) undecided.push(`${file}: ${read} (${n} places, ${places(DECIDED[file]?.[read])} decided)`);
    }
    expect(undecided).toEqual([]);
  });

  it("keeps no entry for a place that no longer swallows", () => {
    const found = swallowedReads();
    const stale = Object.entries(DECIDED).flatMap(([file, reads]) =>
      Object.entries(reads).filter(([read, reasons]) => (found.get(file)?.get(read) ?? 0) < places(reasons)).map(([read]) => `${file}: ${read}`));
    expect(stale).toEqual([]);
  });

  it("finds the shape it guards (self-test)", () => {
    expect("await credentialManager.readSecret(slot).catch(() => null)".match(SWALLOWED)).not.toBeNull();
    expect(SECRET_READS.test("credentialManager.readSecret<unknown>(slot)")).toBe(true);
    expect(SECRET_READS.test("getPimCredentials(vaultPath, id)")).toBe(true);
    expect("x.catch((error: unknown) => { throw new SignInLookupError(error); })".match(SWALLOWED)).toBeNull();
    expect("readSlot(store, slot).then((v) => v, () => null)".match(SWALLOWED)).not.toBeNull();
    expect("readSecret(slot).catch(reportingTo(\"x\"))".match(SWALLOWED)).not.toBeNull();
    expect("try {\n  return await readSecret(slot);\n} catch {\n  // gone\n  return false;\n}".match(CAUGHT_TO_NOTHING)).not.toBeNull();
    expect(SECRET_READS.test("protectedSecrets.read(key)")).toBe(true);
  });
});
