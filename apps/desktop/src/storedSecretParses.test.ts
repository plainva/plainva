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
    { site: "const status = value.value ? JSON.parse(value.value) as MobileWorkspaceStatus : null;", why: "the workspace status in Preferences: id, fingerprint, device name, no secret" },
    { site: "stored = JSON.parse(value.value) as MobileWorkspaceStatus;", why: "the same status, cut where it lies at the open (review B1): in a catch that returns false" },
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

/**
 * The source without its comments, every other character in its place. A
 * comment starts only outside a string (`"…// …"` is no comment), so the
 * text after it stays visible to the guard; strings and template literals are
 * kept as they are.
 */
function code(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) {
        if (text[j] === "\\") j++;
        else if (c !== "`" && text[j] === "\n") break;
        j++;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // A regular expression literal: its quotes open no string (review F-E1:
    // `/'/` hid the rest of its line). A `/` starts one where an operand is
    // expected, after punctuation or a keyword, never after a value.
    if (c === "/" && text[i + 1] !== "/" && text[i + 1] !== "*" && startsRegex(text, i)) {
      let j = i + 1;
      let inClass = false;
      while (j < text.length && text[j] !== "\n") {
        if (text[j] === "\\") j++;
        else if (text[j] === "[") inClass = true;
        else if (text[j] === "]") inClass = false;
        else if (text[j] === "/" && !inClass) break;
        j++;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    // `//` after a space, a line start or punctuation; not inside `https://`.
    if (c === "/" && text[i + 1] === "/" && !/[\w:]/.test(text[i - 1] ?? "")) {
      const end = text.indexOf("\n", i);
      const stop = end < 0 ? text.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Whether a `/` at `at` opens a regular expression literal rather than dividing. */
function startsRegex(text: string, at: number): boolean {
  let k = at - 1;
  while (k >= 0 && /\s/.test(text[k]!)) k--;
  if (k < 0) return true;
  if (/[(,=:[!&|?{};+\-*%<>~^]/.test(text[k]!)) return true;
  const word = /[A-Za-z_$][\w$]*$/.exec(text.slice(Math.max(0, k - 11), k + 1))?.[0];
  return word !== undefined && ["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"].includes(word);
}

/** `JSON` (and `JSON5`, which quotes the same), also reached through `globalThis`. */
const J = String.raw`(?:\bglobalThis\s*(?:\?\.|\.)\s*JSON5?\b|\bglobalThis\s*\[\s*["'${"`"}]JSON5?["'${"`"}]\s*\]|\bJSON5?\b)`;
const SITE = new RegExp(
  [
    String.raw`${J}\s*(?:\?\.|\.)\s*parse\b`, // JSON.parse, JSON?.parse, globalThis.JSON.parse
    String.raw`${J}\s*\[`, // JSON["parse"], JSON[name]
    String.raw`\{[^}]*\bparse\b[^}]*\}\s*=\s*${J}`, // const { parse } = JSON
    String.raw`=\s*${J}(?!\s*(?:\?\.|\.|\[))`, // const J = JSON
    String.raw`(?:\?\.|\.)\s*json\s*(?:\?\.\s*)?\(\s*\)`, // res.json(), res.json (), res.json?.()
    String.raw`\[\s*["'${"`"}]json["'${"`"}]\s*\]\s*(?:\?\.\s*)?\(`, // res["json"]()
    String.raw`(?:\?\.|\.)\s*json\s*(?:\?\.|\.)\s*(?:call|apply|bind)\b`, // res.json.call(res), Response.prototype.json.bind(r)
    String.raw`\{[^}]*\bjson\b[^}]*\}\s*=\s*(?!>)`, // const { json } = response
  ].join("|"),
  "g",
);

/** Each parse site of a file, as the trimmed text of its line in the source. */
function parseSites(text: string): string[] {
  const lines = text.split("\n");
  const stripped = code(text);
  return [...stripped.matchAll(SITE)].map((match) => lines[stripped.slice(0, match.index).split("\n").length - 1].trim());
}

/** The body of the block that opens at the first `{` at or after `from`, braces counted. */
function blockAt(text: string, from: number): string {
  const open = text.indexOf("{", from);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

/** `text` as a pattern that matches it literally: every character a regular expression gives a meaning is escaped. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/**
 * Whether a catch block carries what it caught into another error: as its
 * `cause` (in any spelling), inside an `AggregateError`, or with the caught
 * error's message in the new error's text.
 */
function carriesCaught(catchClause: string): boolean {
  const binding = /^catch\s*\(\s*([A-Za-z_$][\w$]*)/.exec(catchClause)?.[1];
  const body = blockAt(catchClause, 0);
  if (/\{\s*cause\b|\bcause\s*:|\.cause\s*=|\bAggregateError\b/.test(body)) return true;
  if (!binding) return false;
  const name = literal(binding);
  for (const thrown of body.matchAll(/\bthrow\b[^;]*|new\s+\w*Error\s*\([^;]*/g)) {
    if (new RegExp(String.raw`(?:\$\{\s*|String\(\s*|\+\s*)${name}(?![\w$])|(?<![\w$])${name}\s*(?:\?\.|\.)\s*(?:message|stack)\b`).test(thrown[0])) return true;
  }
  return false;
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
      "const J = JSON;", "globalThis.JSON.parse(raw)", "globalThis['JSON'].parse(raw)", "JSON[name](raw)",
      "await res.json ()", "await res['json']()", "await res.json?.()", "const j = globalThis.JSON;",
      // Review F-E1.
      "const { json } = response; await json();", "await response.json.call(response)", "response.json.bind(response)()",
      "Response.prototype.json.call(r)", "JSON5.parse(raw)", "const x = /'/.test(a); JSON.parse(raw);",
      'const x = /"/; JSON.parse(raw);', "if (/[/'\"]/.test(a)) JSON.parse(raw);",
    ];
    for (const spelling of spellings) expect(parseSites(spelling), spelling).toHaveLength(1);
    expect(parseSites("// JSON.parse(raw)\n/* JSON.parse(raw) */ const url = \"https://x.test/\";")).toEqual([]);
    // A `//` inside a string hides nothing after it.
    expect(parseSites('const a = "x // y"; JSON.parse(raw);')).toHaveLength(1);
    expect(parseSites("const a = `x // y`; JSON.parse(raw);")).toHaveLength(1);
    // A quote inside a regular expression opens no string: a comment after it stays a comment.
    expect(parseSites("const x = /'/; // JSON.parse(raw)")).toEqual([]);
    expect(parseSites("const x = /\"/.test(a); /* JSON.parse(raw) */ const y = 1;")).toEqual([]);
    // A division is no regular expression: what follows it stays code.
    expect(parseSites("const r = a / b; const s = 'x'; JSON.parse(raw); const t = c / d;")).toHaveLength(1);
    expect(parseSites("const r = (a) / 2 / 'x'.length; JSON.parse(raw);")).toHaveLength(1);
    expect(parseSites('const a = "/* y"; JSON.parse(raw); const b = "*/";')).toHaveLength(1);
  });

  it("a parse failure is never kept as a cause: its words quote the input", () => {
    // Every parse site whose failure is caught and thrown on as another error
    // throws it without the caught error: no \`cause\`, no \`AggregateError\`,
    // not its message in the new text.
    const carried: string[] = [];
    for (const file of files) {
      const text = code(readFileSync(file, "utf8"));
      for (const match of text.matchAll(SITE)) {
        const at = match.index;
        const caught = text.indexOf("catch", at);
        SITE.lastIndex = 0;
        const after = text.slice(at + match[0].length);
        const next = after.search(SITE);
        if (caught < 0 || caught - at > 400 || (next >= 0 && at + match[0].length + next < caught)) continue;
        if (carriesCaught(text.slice(caught))) carried.push(`${relative(ROOT, file)}:${text.slice(0, at).split("\n").length}`);
      }
    }
    expect(carried).toEqual([]);
  });

  it("a catch block that carries what it caught is seen in every spelling", () => {
    const carrying = [
      "catch (e) { throw new Error('bad', { cause: e }); }",
      "catch (e) { const err = new Error('bad'); err.cause = e; throw err; }",
      "catch (e) { if (x) { log(); } throw new Error('bad', { cause: e }); }",
      "catch (e) { throw new Error(`bad: ${e.message}`); }",
      "catch (e) { throw new Error('bad: ' + e); }",
      "catch (e) { throw new Error(String(e)); }",
      "catch (e) { throw new AggregateError([e], 'bad'); }",
      "catch (err) { throw err; }".replace("throw err", "throw new TypeError(err?.message)"),
      // A binding with a `$` is matched as written, not as a pattern of its own, and ends where an identifier ends
      // (`\b` sees no end after a `$`).
      "catch ($e) { throw new Error(`bad: ${$e.message}`); }",
      "catch (e$) { throw new Error('bad: ' + e$); }",
    ];
    for (const clause of carrying) expect(carriesCaught(clause), clause).toBe(true);
    const clean = [
      "catch { throw new StoredSecretDamagedError(); }",
      "catch (e) { throw new StoredSecretDamagedError(); }",
      "catch (e) { console.error('x'); return null; }",
    ];
    for (const clause of clean) expect(carriesCaught(clause), clause).toBe(false);
  });
});
