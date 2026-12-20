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

/**
 * Every parse site left in such files, by the text of its line, each with its
 * reason (per site, not per file: a listed file cannot swap a manifest parse
 * for a secret's). A site is `JSON.parse` in any spelling (`JSON["parse"]`,
 * `(0, JSON.parse)`, `JSON.parse` passed on, `const { parse } = JSON`) and a
 * response body's `.json()`, which throws the same quoting message.
 */
const LISTED: Record<string, Array<{ site: string; why: string }>> = {
  "packages/ui/src/platform/credentials.ts": [
    { site: "return JSON.parse(raw) as T;", why: "parseStoredSecret itself: catches and throws the fixed error, no input in it" },
  ],
  "apps/mobile/src/platform/secureStore.ts": [
    { site: "return JSON.parse(value) as T;", why: "the phone's secret store: a damaged entry reads as null in a catch, nothing thrown" },
    { site: "return JSON.parse(legacy.value) as T;", why: "the legacy entry of the same store: in a catch that returns null" },
  ],
  "apps/mobile/src/platform/capacitorPlatform.ts": [
    { site: "return JSON.parse(value) as T;", why: "settings and browser secret fallback: each parse in a catch that returns undefined or null" },
    { site: "return JSON.parse(value) as T;", why: "the second of the two fallbacks, the same catch" },
  ],
  "apps/mobile/src/services/pim/pimOAuth.ts": [
    { site: 'try { held.push(nativeGrantClientId(JSON.parse(source ?? "null"))); } catch { /* not a stored grant */ }', why: "client id of a stored grant, inside try with an empty catch" },
  ],
  "apps/mobile/src/services/mobileSettingsSync.ts": [
    { site: "try { shape = parseManifest(JSON.parse(text)); } catch { /* guard below reports malformed */ }", why: "the key-free settings manifest, in a catch" },
    { site: "const shape = text ? parseManifest(JSON.parse(text)) : null;", why: "the key-free settings manifest: no secret in it" },
    { site: "const shape = parseManifest(JSON.parse(manifestText));", why: "the key-free settings manifest: no secret in it" },
  ],
  "apps/mobile/src/services/mobileWorkspaceSecurity.ts": [
    { site: "return value.value ? JSON.parse(value.value) as MobileWorkspaceStatus : null;", why: "the workspace status in Preferences: id, fingerprint, device name, no secret" },
  ],
  "apps/mobile/src/services/accountVaultTransfer.ts": [
    { site: "const body = await response.json() as { account_id?: string; email?: string };", why: "a provider's account reply after sign-in: id and address, no stored secret" },
    { site: 'const profile = p.provider === "drive" ? parseGoogleUserInfo(await res.json()) : parseMicrosoftMe(await res.json());', why: "a provider's profile reply: name and address, no stored secret" },
    { site: 'const profile = p.provider === "drive" ? parseGoogleUserInfo(await res.json()) : parseMicrosoftMe(await res.json());', why: "the same line, the other provider" },
  ],
  "apps/desktop/src/services/cloudAccounts.ts": [
    { site: "const profile = parseGoogleUserInfo(await res.json());", why: "a provider's profile reply: name and address, no stored secret" },
    { site: "const profile = parseGoogleUserInfo(await profileResponse.json());", why: "a provider's profile reply: name and address, no stored secret" },
    { site: "if (res.ok) email = parseDriveAboutIdentity(await res.json());", why: "a provider's identity reply: the address, no stored secret" },
    { site: "const profile = parseMicrosoftMe(await res.json());", why: "a provider's profile reply: name and address, no stored secret" },
    { site: "if (res.ok) email = parseDropboxAccountIdentity(await res.json());", why: "a provider's identity reply: the address, no stored secret" },
  ],
  "apps/desktop/src/services/pim/pimAccounts.ts": [
    { site: "? parseGoogleUserInfo(await profileResponse.json())", why: "a provider's profile reply: name and address, no stored secret" },
    { site: "const me = await res.json();", why: "a provider's profile reply: name and address, no stored secret" },
  ],
  "apps/desktop/src/services/encryptionSession.ts": [
    { site: "const parsed: unknown = JSON.parse(await raw.readTextFile(KEYFILE_SYNC_PATH));", why: "the keyfile, in a catch that returns null" },
  ],
  "apps/desktop/src/services/settingsProfile.ts": [
    { site: "return parseManifest(JSON.parse(text));", why: "the key-free settings manifest, in a catch that returns null" },
  ],
  "apps/desktop/src/ai/writeGateHarness.ts": [
    { site: "load: async (id) => (saved.has(id) ? readConversationRecord(JSON.parse(JSON.stringify(saved.get(id)))) : null),", why: "a test harness deep copy of its own records (JSON.stringify first), never a stored value" },
    { site: "save: async (record) => void saved.set(record.id, JSON.parse(JSON.stringify(record))),", why: "the same deep copy on save" },
  ],
  "packages/ui/src/ai/scriptSession.ts": [
    { site: "const value = JSON.parse(raw) as { seed?: unknown } | null;", why: "the script key seed, in a catch that returns null" },
  ],
  "packages/core/src/settingsSync/secretsBundle.ts": [
    { site: "parsed = JSON.parse(json);", why: "the secrets bundle, in a catch that returns null" },
  ],
  "packages/core/src/ai/skills/approvals.ts": [
    { site: "value = JSON.parse(raw) as typeof value;", why: "instruction approvals, in a catch that returns the empty set" },
  ],
  "packages/core/src/db/Schema.ts": [
    { site: 'return Number(JSON.parse(String(value ?? "{}")).count) || 0;', why: "a diagnostic count record, in a catch that returns 0" },
  ],
  "packages/core/src/workspace/catalog.ts": [
    { site: "parsed = JSON.parse(text);", why: "decrypted catalog: in a catch that throws a fixed error without the cause" },
  ],
  "packages/core/src/workspace/pvo1.ts": [
    { site: "parsed = JSON.parse(text);", why: "decrypted object: in a catch that throws a fixed error without the cause" },
  ],
  "packages/core/src/workspace/recoveryPackage.ts": [
    { site: "parsed = JSON.parse(text);", why: "the recovery package: in a catch that throws a fixed error without the cause" },
    { site: "payload = JSON.parse(payloadText) as WorkspaceRecoveryPackagePayload;", why: "its decrypted payload: in a catch that throws a fixed error without the cause" },
  ],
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

/** The source without its comments (a `//` only after a space or a line start, so URLs stay). */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " ")).replace(/(^|\s)\/\/[^\n]*/g, "$1");
}

const SITE = /\bJSON\s*(?:\?\.|\.)\s*parse\b|\bJSON\s*\[\s*["'`]parse["'`]\s*\]|\{[^}]*\bparse\b[^}]*\}\s*=\s*JSON\b|\.json\(\s*\)/g;

/** Each parse site of a file, as the trimmed text of its line in the source. */
function parseSites(text: string): string[] {
  const lines = text.split("\n");
  const stripped = code(text);
  return [...stripped.matchAll(SITE)].map((match) => lines[stripped.slice(0, match.index).split("\n").length - 1].trim());
}

describe("a stored secret's text is parsed without quoting it", () => {
  const files = SOURCES.flatMap((dir) => sourceFiles(join(ROOT, dir)));

  it("every parse site in a file that touches secrets is listed with its reason", () => {
    const found: Record<string, string[]> = {};
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (!TOUCHES_SECRETS.test(text)) continue;
      const sites = parseSites(text);
      if (sites.length > 0) found[relative(ROOT, file)] = sites.sort();
    }
    const listed = Object.fromEntries(Object.entries(LISTED).map(([file, sites]) => [file, sites.map(({ site }) => site).sort()]));
    expect(found).toEqual(listed);
    for (const sites of Object.values(LISTED)) for (const { why } of sites) expect(why.length).toBeGreaterThan(10);
  });

  it("the readers parse through parseStoredSecret", () => {
    for (const file of READERS) {
      const text = code(readFileSync(join(ROOT, file), "utf8"));
      expect(text, file).toMatch(/\bparseStoredSecret\s*(?:<[^>]*>)?\s*\(/);
      expect(parseSites(readFileSync(join(ROOT, file), "utf8")).sort(), file).toEqual((LISTED[file] ?? []).map(({ site }) => site).sort());
    }
  });

  it("a site counts in every spelling", () => {
    const spellings = [
      "JSON.parse(raw)", 'JSON["parse"](raw)', "JSON['parse'](raw)", "(0, JSON.parse)(raw)", "JSON?.parse(raw)",
      "items.map(JSON.parse)", "const { parse } = JSON;", "await res.json()", "JSON . parse(raw)",
    ];
    for (const spelling of spellings) expect(parseSites(spelling), spelling).toHaveLength(1);
    expect(parseSites("// JSON.parse(raw)\n/* JSON.parse(raw) */ const url = \"https://x.test/\";")).toEqual([]);
  });

  it("a parse failure is never kept as a cause: its words quote the input", () => {
    // Every `JSON.parse` whose failure is caught and thrown on as another error
    // throws it without `cause` (the message of the cause quotes the input).
    const carried: string[] = [];
    for (const file of files) {
      const text = code(readFileSync(file, "utf8"));
      for (let at = text.indexOf("JSON.parse("); at >= 0; at = text.indexOf("JSON.parse(", at + 1)) {
        const caught = text.indexOf("catch", at);
        const next = text.indexOf("JSON.parse(", at + 1);
        if (caught < 0 || caught - at > 400 || (next >= 0 && next < caught)) continue;
        const block = text.slice(caught, text.indexOf("}", text.indexOf("{", caught)));
        if (/\{\s*cause\b|\bcause\s*:/.test(block)) carried.push(`${relative(ROOT, file)}:${text.slice(0, at).split("\n").length}`);
      }
    }
    expect(carried).toEqual([]);
  });
});
