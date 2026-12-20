// @vitest-environment node
/**
 * Every place in both shells where a value from a keychain or a secret store
 * could meet a bare `JSON.parse` (finding 2026-12-19, `geheimnis-im-parse-fehler`).
 *
 * `JSON.parse` quotes its input in its message — V8 a window of it, JavaScriptCore
 * the offending word — and for a stored sign-in that is the start of a password
 * or a token. A stored secret's text is therefore parsed through
 * `parseStoredSecret` (`packages/ui/src/platform/credentials.ts`), which throws
 * a fixed `StoredSecretDamagedError`. In a file that touches a secret store, a
 * remaining `JSON.parse` stands here with its reason; a new one fails until it
 * is either `parseStoredSecret` or listed with why its input is no secret or
 * its error carries no text. The same discipline as `baseConfigWriters.test.ts`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const SOURCES = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src"];

/** What makes a file one that reads (or decrypts) a secret. */
const TOUCHES_SECRETS =
  /readSecret|credentialManager|secureCredentialStore|protectedSecrets|accountCredentialStore|ProtectedSecretStore|keychain|ICredentialStore|SecureStorage|secureStore|aeadDecrypt/;

/** The bare parses left in such files, each with its count and reason. */
const LISTED: Record<string, { count: number; why: string }> = {
  "packages/ui/src/platform/credentials.ts": { count: 1, why: "parseStoredSecret itself: catches and throws the fixed error, no input in it" },
  "apps/mobile/src/platform/secureStore.ts": { count: 2, why: "the phone's secret store: a damaged entry (or legacy entry) reads as null in a catch, nothing thrown" },
  "apps/mobile/src/platform/capacitorPlatform.ts": { count: 2, why: "settings and browser secret fallback: each parse in a catch that returns undefined or null" },
  "apps/mobile/src/services/pim/pimOAuth.ts": { count: 1, why: "client id of a stored grant, inside try with an empty catch" },
  "apps/mobile/src/services/mobileSettingsSync.ts": { count: 3, why: "the settings manifest (key-free state); one in a catch, two parse a manifest that holds no secret" },
  "apps/mobile/src/services/mobileWorkspaceSecurity.ts": { count: 1, why: "the workspace status in Preferences: id, fingerprint, device name, no secret" },
  "apps/desktop/src/services/encryptionSession.ts": { count: 1, why: "the keyfile, in a catch that returns null" },
  "apps/desktop/src/services/settingsProfile.ts": { count: 1, why: "the key-free settings manifest, in a catch that returns null" },
  "apps/desktop/src/ai/writeGateHarness.ts": { count: 2, why: "a test harness deep copy of its own records (JSON.stringify first), never a stored value" },
  "packages/ui/src/ai/scriptSession.ts": { count: 1, why: "the script key seed, in a catch that returns null" },
  "packages/core/src/settingsSync/secretsBundle.ts": { count: 1, why: "the secrets bundle, in a catch that returns null" },
  "packages/core/src/ai/skills/approvals.ts": { count: 1, why: "instruction approvals, in a catch that returns the empty set" },
  "packages/core/src/db/Schema.ts": { count: 1, why: "a diagnostic count record, in a catch that returns 0" },
  "packages/core/src/workspace/catalog.ts": { count: 1, why: "decrypted catalog: in a catch that throws a fixed error without the cause" },
  "packages/core/src/workspace/pvo1.ts": { count: 1, why: "decrypted object: in a catch that throws a fixed error without the cause" },
  "packages/core/src/workspace/recoveryPackage.ts": { count: 2, why: "recovery package and its decrypted payload: catches that throw fixed errors without the cause" },
};

/** The readers that must parse through `parseStoredSecret` (each named in the finding). */
const READERS = [
  "apps/desktop/src/services/CredentialManager.ts",
  "apps/desktop/src/services/accountBroker.ts",
  "apps/desktop/src/services/accountCredentialStore.ts",
  "apps/desktop/src/services/workspaceSecurity/workspaceKeychain.ts",
  "apps/mobile/src/services/accountBroker.ts",
  "apps/mobile/src/services/accountCredentialStore.ts",
  "apps/mobile/src/services/mobileSettingsSync.ts",
  "packages/ui/src/lib/accountCredentials.ts",
  "packages/ui/src/lib/accountGrantMigration.ts",
  "packages/ui/src/lib/accountSignOut.ts",
  "packages/ui/src/lib/passwordChangeJournal.ts",
  "packages/ui/src/lib/passwordCredentialTarget.ts",
  "packages/ui/src/lib/protectedCredentialUpdate.ts",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "e2e" || entry.name === "node_modules" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.startsWith("test-") ? [path] : [];
  });
}

const bareParses = (text: string) => (text.match(/\bJSON\.parse\(/g) ?? []).length;

describe("a stored secret's text is parsed without quoting it", () => {
  const files = SOURCES.flatMap((dir) => sourceFiles(join(ROOT, dir)));

  it("every bare parse in a file that touches secrets is listed with its reason", () => {
    const found: Record<string, number> = {};
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (!TOUCHES_SECRETS.test(text)) continue;
      const count = bareParses(text);
      if (count > 0) found[relative(ROOT, file)] = count;
    }
    const listed = Object.fromEntries(Object.entries(LISTED).map(([file, { count }]) => [file, count]));
    expect(found).toEqual(listed);
    for (const { why } of Object.values(LISTED)) expect(why.length).toBeGreaterThan(10);
  });

  it("the readers parse through parseStoredSecret", () => {
    for (const file of READERS) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect(text, file).toMatch(/\bparseStoredSecret\b/);
      expect(bareParses(text), file).toBe(LISTED[file]?.count ?? 0);
    }
  });
});
