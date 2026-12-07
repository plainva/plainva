import { describe, it, expect } from "vitest";
import { APP_LANGUAGES, DEFAULT_LANGUAGE, getLatestWhatsNew } from "@plainva/ui";
import { sourceMap, sourceTexts, type SourceText } from "./test-sourceTree";

// Locale parity guard (plan Base-Erweiterungen W1/P8; generalized for N languages
// in plan Sprachen 2026-07-04): every i18n key used in the source must exist in
// EVERY locale file, and all files must carry the same key set. Without this, a
// missing key silently falls back to the inline defaultValue or the fallback
// language and the UI shows mixed languages.
//
// Plural handling: i18next resolves "key" via CLDR-suffixed variants
// ("key_one"/"key_few"/…), and languages legitimately differ in WHICH variants
// they need (zh/ja: only _other; pl: one/few/many/other). The comparison
// therefore normalizes plural suffixes to their base key; per language, at
// least the categories reported by Intl.PluralRules must be present (supersets
// are allowed, so files stay valid across ICU versions).

const LOCALES_DIR = "packages/ui/src/locales";
// t() usage lives in the desktop app, the shared UI package AND the phone.
// The phone was missing here until S43, and it cost exactly what you would
// expect: 1054 keys nobody checked, fifteen of which did not exist and rendered
// their German `defaultValue` in all ten languages — eleven of those the
// accessible names of the editor toolbar, which is what a screen reader speaks.
// The locale files are shared, so the guard has to cover every shell that reads
// them.
const SCAN_ROOTS = ["apps/desktop/src", "packages/ui/src", "apps/mobile/src"];
// Reachability needs one root more than t() usage does: core declares i18n key
// prefixes as DATA (an import source's `guideKey`), so a key can be perfectly
// alive without any shell naming it.
const KEY_LITERAL_ROOTS = [...SCAN_ROOTS, "packages/core/src"];

const PLURAL_SUFFIXES = ["zero", "one", "two", "few", "many", "other"] as const;
const PLURAL_RE = new RegExp(`_(${PLURAL_SUFFIXES.join("|")})$`);

// Both directions of the check and both describes below read the same trees
// and the same ten bundles; each is read once (Befunde 2026-09-24, Z2).
const bundles = sourceMap([LOCALES_DIR], "json");
const parsedLocales = new Map<string, Record<string, unknown>>();

function localeFiles(): string[] {
  return [...bundles.keys()]
    .map((rel) => rel.slice(LOCALES_DIR.length + 1))
    .filter((name) => !name.includes("/"))
    .sort();
}

function loadLocale(file: string): Record<string, unknown> {
  let parsed = parsedLocales.get(file);
  if (!parsed) {
    const text = bundles.get(`${LOCALES_DIR}/${file}`);
    if (text === undefined) throw new Error(`no locale bundle ${LOCALES_DIR}/${file}`);
    parsed = JSON.parse(text) as Record<string, unknown>;
    parsedLocales.set(file, parsed);
  }
  return parsed;
}

let shipped: readonly SourceText[] | undefined;
/** The shipped sources under the given roots, from one read of all four. */
function sourcesUnder(roots: readonly string[]): string[] {
  shipped ??= sourceTexts(KEY_LITERAL_ROOTS, "shipped");
  return shipped.filter((f) => roots.some((root) => f.rel.startsWith(`${root}/`))).map((f) => f.text);
}

// Literal keys only ("ns.key…"); template-literal keys (dynamic view names) are
// intentionally not covered and must be guarded by their own tests.
function collectUsedKeys(): Set<string> {
  const keys = new Set<string>();
  const re = /\bt\(\s*["']([a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+)["']/g;
  // The agent view's sentence builders (plan P9-7) take the key second: a literal, or a choice between literals.
  const sentences = /\b(?:saidSentence|sentenceString|sentence)\(\s*t\s*,\s*((?:[^,()"'`]|"[^"]*"|'[^']*')+),/g;
  const literal = /["']([a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+)["']/g;
  for (const text of sourcesUnder(SCAN_ROOTS)) {
    for (const m of text.matchAll(re)) keys.add(m[1]);
    for (const m of text.matchAll(sentences)) for (const k of m[1].matchAll(literal)) keys.add(k[1]);
  }
  return keys;
}

function flattenKeys(obj: Record<string, unknown>, prefix = "", out: Map<string, string> = new Map()): Map<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object" && !Array.isArray(v)) flattenKeys(v as Record<string, unknown>, `${prefix}${k}.`, out);
    else out.set(`${prefix}${k}`, String(v));
  }
  return out;
}

/** "ns.key_one" -> { base: "ns.key", plural: "one" }; non-plural keys keep base = key. */
function splitPlural(key: string): { base: string; plural: string | null } {
  const m = PLURAL_RE.exec(key);
  return m ? { base: key.slice(0, -m[0].length), plural: m[1] } : { base: key, plural: null };
}

function baseKeys(flat: Map<string, string>): Set<string> {
  return new Set([...flat.keys()].map((k) => splitPlural(k).base));
}

/**
 * Keys built at runtime. Prefixes and suffixes have to be recognised, or the
 * unreachable check turns into a machine for deleting live strings:
 *
 *   t(`import.sources.${id}`)          — literal PREFIX, variable tail
 *   t(`${needs.guideKey}.step1`)       — variable head, literal SUFFIX
 *   t("noteEmbed." + outcome)         — concatenated PREFIX, variable tail
 *
 * Both are derived from the source rather than hard-coded, so a new dynamic
 * family needs no edit here and nobody has to remember that its keys look dead.
 */
function dynamicKeyShapes(text: string): { prefixes: string[]; suffixes: string[] } {
  const prefixes = new Set<string>();
  const suffixes = new Set<string>();
  for (const m of text.matchAll(/\bt\(\s*`([^`]*\$\{[^`]*)`/g)) {
    const lit = m[1];
    const head = lit.split("${")[0];
    if (head && /[.\u005f]/.test(head) && /^[a-zA-Z]/.test(head)) prefixes.add(head);
    const tail = lit.slice(lit.lastIndexOf("}") + 1);
    if (tail.startsWith(".") && /^[.a-zA-Z0-9_]+$/.test(tail)) suffixes.add(tail);
  }
  for (const m of text.matchAll(/\bt\(\s*["']([a-zA-Z][a-zA-Z0-9_.]*[._])["']\s*\+/g)) {
    prefixes.add(m[1]);
  }
  // A key a helper builds and hands to t() later (`deviceStateKey`,
  // `profileAreaKey`, …): a template that starts with a namespace and part of
  // a key. Four of them went as "unreachable" on 04.08. and the screen showed
  // `settingsSync.diagRunning` (F53 of release 0.9.0). A bare namespace
  // (`comments.${…}`, a file name) excuses nothing.
  for (const m of text.matchAll(/`([a-zA-Z][a-zA-Z0-9]*\.[a-zA-Z0-9_.]*[a-zA-Z_.])\$\{/g)) {
    if (/^[a-zA-Z0-9]+\.$/.test(m[1])) continue;
    prefixes.add(m[1]);
  }
  return { prefixes: [...prefixes], suffixes: [...suffixes] };
}

function placeholders(value: string): Set<string> {
  return new Set([...value.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]));
}

describe("locale parity", () => {
  const files = localeFiles();
  const locales = new Map(files.map((f) => [f.replace(/\.json$/, ""), flattenKeys(loadLocale(f))]));
  const reference = locales.get(DEFAULT_LANGUAGE)!;
  const referenceBases = baseKeys(reference);

  it("language registry and locale files match 1:1", () => {
    const registry = APP_LANGUAGES.map((l) => l.code).sort();
    expect([...locales.keys()].sort()).toEqual(registry);
  });

  it("all locales contain the same base key set", () => {
    for (const [lang, flat] of locales) {
      if (lang === DEFAULT_LANGUAGE) continue;
      const bases = baseKeys(flat);
      const missing = [...referenceBases].filter((k) => !bases.has(k)).sort();
      const extra = [...bases].filter((k) => !referenceBases.has(k)).sort();
      expect({ lang, missing, extra }).toEqual({ lang, missing: [], extra: [] });
    }
  });

  it("localizes every runtime note-embed error in every language", () => {
    for (const [lang, flat] of locales) {
      const missing = ["missing", "ambiguous", "depth", "unreadable"]
        .filter((outcome) => !flat.get(`noteEmbed.${outcome}`));
      expect({ lang, missing }).toEqual({ lang, missing: [] });
    }
  });

  it("retains keys reached through concatenated translation prefixes", () => {
    expect(dynamicKeyShapes('t("noteEmbed." + outcome, { target })').prefixes).toEqual(["noteEmbed."]);
    expect(dynamicKeyShapes('const label = "noteEmbed." + outcome').prefixes).toEqual([]);
  });

  it("plural keys carry at least the language's plural categories", () => {
    // Plural bases = keys that exist with a suffix in the reference locale.
    const pluralBases = new Set(
      [...reference.keys()].map(splitPlural).filter((s) => s.plural).map((s) => s.base)
    );
    expect(pluralBases.size).toBeGreaterThan(0); // sanity: wizardMatches et al.
    for (const [lang, flat] of locales) {
      const required = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
      const missing: string[] = [];
      for (const base of pluralBases) {
        for (const category of required) {
          if (!flat.has(`${base}_${category}`)) missing.push(`${base}_${category}`);
        }
      }
      expect({ lang, missing: missing.sort() }).toEqual({ lang, missing: [] });
    }
  });

  it("interpolation placeholders match the reference locale", () => {
    // Exact keys must use exactly the reference's placeholders; extra plural
    // variants (categories the reference language lacks) must stay within the
    // union of the reference base's placeholders — "_one" may drop {{count}},
    // but no locale may invent or misspell a token.
    const unionByBase = new Map<string, Set<string>>();
    for (const [key, value] of reference) {
      const { base } = splitPlural(key);
      const set = unionByBase.get(base) ?? new Set();
      for (const p of placeholders(value)) set.add(p);
      unionByBase.set(base, set);
    }
    for (const [lang, flat] of locales) {
      if (lang === DEFAULT_LANGUAGE) continue;
      const broken: string[] = [];
      for (const [key, value] of flat) {
        const own = placeholders(value);
        const refValue = reference.get(key);
        if (refValue !== undefined) {
          const expected = placeholders(refValue);
          const same = own.size === expected.size && [...own].every((p) => expected.has(p));
          if (!same) broken.push(key);
        } else {
          const allowed = unionByBase.get(splitPlural(key).base) ?? new Set();
          if (![...own].every((p) => allowed.has(p))) broken.push(key);
        }
      }
      expect({ lang, broken: broken.sort() }).toEqual({ lang, broken: [] });
    }
  });

  it("every t() key used in src exists in every locale", () => {
    const used = collectUsedKeys();
    expect(used.size).toBeGreaterThan(50); // sanity: the scan actually found the app's keys
    const missing: string[] = [];
    for (const [lang, flat] of locales) {
      const bases = baseKeys(flat);
      for (const key of used) {
        if (!flat.has(key) && !bases.has(key)) missing.push(`${lang}: ${key}`);
      }
    }
    expect(missing.sort()).toEqual([]);
  });

  // The other direction: words for screens that no longer exist. Two features
  // were deleted and their text stayed — the per-provider sync forms the cloud
  // accounts wizard replaced, and the content-encryption system removed as dead
  // code — leaving 234 keys, better than two thousand strings across ten
  // languages, that every future translation pass would have carried. A key
  // reached only at runtime (t(`ns.${id}`)) counts as used; everything else has
  // to appear literally somewhere, or it is not a string the app can show.
  // It reads all four source trees. They come from the shared snapshot
  // (test-sourceTree.ts), read once for this file: opening their ~1 300 files
  // one by one, right after the check above had opened most of them, ran this
  // test past its 20 s limit in loaded hooks (Befunde 2026-09-24, Z2).
  it("no locale key is unreachable", () => {
    const text = sourcesUnder(KEY_LITERAL_ROOTS).join("\n");
    const { prefixes, suffixes } = dynamicKeyShapes(text);
    expect(prefixes.length).toBeGreaterThan(10); // sanity: the scan sees the runtime families
    expect(suffixes.length).toBeGreaterThan(0);

    // Searching every key in the whole source text cost one full pass per key —
    // 4,400 passes over 12 MB, 25–37 s once another suite ran beside it. But a
    // key only consists of key characters, so every occurrence lies inside one
    // maximal run of them: the distinct runs, joined by a character no key
    // contains, answer exactly the same question on a tenth of the bytes, and
    // a key written as its own literal is found by one set lookup.
    const keyChars = [...new Set([...referenceBases].join(""))].map((c) => c.replace(/[\\\]^-]/g, "\\$&")).join("");
    const runs = new Set(text.match(new RegExp(`[${keyChars}]+`, "g")) ?? []);
    const haystack = [...runs].join("\n");
    const named = (literal: string) => runs.has(literal) || haystack.includes(literal);

    const unreachable = [...referenceBases]
      .filter((k) => !named(k))
      .filter((k) => !prefixes.some((p) => k.startsWith(p)))
      // A literal suffix only counts when the parent path is itself named in the
      // source — otherwise ".label" would excuse every orphan ending in .label.
      .filter((k) => !suffixes.some((sfx) => k.endsWith(sfx) && named(k.slice(0, -sfx.length))))
      .sort();
    expect(unreachable).toEqual([]);
  });

  // The release highlights are the one place where a NUMBER in code and TEXTS in
  // i18n have to be changed together: the catalog says how many bullets a release
  // has, and both dialogs render `highlight1..N` from it. Get that pair wrong and
  // the dialog silently drops a bullet (count too low) or shows an empty one
  // (count too high) — in whichever languages were forgotten. The keys are flat,
  // not versioned, so this can only ever describe the newest catalog entry.
  it("the newest release catalog entry has exactly its highlights in every locale", () => {
    const { highlights } = getLatestWhatsNew();
    const count = highlights.length;
    expect(count).toBeGreaterThan(0);

    const problems: string[] = [];
    for (const [lang, flat] of locales) {
      for (let i = 1; i <= count; i++) {
        // Each highlight is a PAIR: a headline and one sentence. A missing
        // headline would leave a card with a description and no name.
        for (const key of [`whatsNew.highlight${i}Title`, `whatsNew.highlight${i}`]) {
          const value = flat.get(key);
          if (typeof value !== "string" || value.trim() === "") {
            problems.push(`${lang}: ${key} missing or empty`);
          }
        }
      }
      // One past the end must NOT exist, or a release left a stale bullet behind
      // that no dialog will ever show.
      for (const key of [`whatsNew.highlight${count + 1}`, `whatsNew.highlight${count + 1}Title`]) {
        if (flat.has(key)) {
          problems.push(`${lang}: ${key} is stale (catalog says ${count})`);
        }
      }
    }
    expect(problems.sort()).toEqual([]);
  });
});

/**
 * D8 (2026-08-20): guard against a string that carries the ENGLISH text into
 * every locale file.
 *
 * The key exists everywhere, so localeParity above is happy and i18next serves
 * it without a fallback — the surface simply speaks English in nine languages
 * and nothing says so. That is how 33 `workspaceSecurity.*` strings (whole
 * sentences among them: "Vault opened. Choose the action again to continue.")
 * shipped untranslated: the security area is the one place where a reader who
 * does not speak English is asked to decide about keys and access.
 *
 * The signal is NOT "identical to English" — that describes every product name
 * and every loanword. It is "identical in nearly every language, while at least
 * one language DID translate it": a string one locale rendered is by definition
 * renderable, so the others forgot rather than decided. Deliberately no length
 * filter (short labels like "Manage" and "Access" were part of the defect).
 *
 * The list below freezes what is legitimate today — mostly cases where only
 * ja/zh translate and the Latin-script languages keep the loanword ("Bucket",
 * "Endpoint", "Agenda"), plus product names. It only ever shrinks; a new entry
 * needs a reason in the same commit.
 */
const VERBATIM_THRESHOLD = 6;

const VERBATIM_ALLOWED = new Set<string>([
  // How a line of Today's day stream is spoken (plan "Heute als Tagesstrom"): only placeholders and punctuation, which
  // most languages write alike; ja, zh-CN and fr carry their own marks.
  "today.a11yRow",
  // "+n" after the notes an answer rests on (plan Oberfläche O7): a sign and a number, the same in every script.
  "ai.groundsMore",
  // The setup's second answer (plan Oberfläche O7, M7) is a list of provider names, which are names in every language.
  "ai.setup.kind.cloud",
  // Import sources and their formats (F53 of release 0.9.0): product names and file formats, the same in every language.
  "import.sources.bear",
  "import.sources.notesnook",
  "import.sources.tana",
  "import.sources.workflowy",
  "import.formats.bear",
  "import.formats.joplin",
  "import.formats.roam_research",
  "import.formats.tana",
  "import.formats.tiddlywiki",
  "import.formats.workflowy",
  // Who an AI notice comes from (plan KI-Oberflächen K10): "Plainva" is the product's name in every language.
  "ai.error.sender.plainva",
  // The internet chip of a conversation (plan KI-Oberflächen K7): "Internet" is the word in most languages.
  "ai.web.chip",
  // The AI profile that transcribes (plan KI-Harness P1.5): "Audio" is the word in de, es, fr, it, nl and pl too.
  "ai.profile.audio",
  // A product name (the MCP settings row of plan KI-Harness §17.3): the same in every language.
  "ai.mcp.package",
  // A running AI tool: the tool's own (translated) name and an ellipsis.
  "ai.toolRunning",
  // An external agent's setting and where it stands (plan KI-Harness P9-7): the agent's own two words joined by a
  // colon — French and the CJK languages write their own colon, the others this one.
  "ai.agent.config.value",
  // Related notes (plan KI-Harness P2b-4): two sections and the arrow between them, nothing to translate.
  "ai.related.pair",
  // The assistant's way onto the internet (plan KI-Harness P4): "Internet" is the word in de, es, fr, it, nl, pl
  // and pt-BR too — the row of the send overview and the heading in the vault's settings.
  "ai.overview.web",
  "ai.web.settings.title",
  // A reserved example domain as the field's placeholder: an address, not a word.
  "ai.web.settings.sitePlaceholder",
  // The Cc row on the card of a drafted mail (plan KI-Harness P5-6): the abbreviation the composer's own row
  // carries (`mail.cc`, below) — "Cc" in every Latin-script language but pl, and in ja.
  "ai.write.draft.cc",
  // An input of a script in its approval (plan KI-Harness P5.5): its name, its kind and whether it is required —
  // three placeholders and their punctuation; the words they stand for are translated where they are defined.
  "ai.scripts.inputLine",
  "ai.scripts.inputLineDescribed",
  // A routine's schedule and the line of a model it can be given (plan KI-Harness P8): placeholders and their
  // punctuation — the days and the time, the profile, the provider and the model; the words come from what fills them.
  "ai.routines.form.profile",
  "ai.routines.schedule",
  // A run's snapshot and its replay (plan KI-Harness P9-2): a tool's (translated) name and how often it was called,
  // and the title of a replay — the original's title and the model, a separator between. No word to translate.
  "ai.snapshot.toolCount",
  "ai.replay.title",
  // Two placeholders and a separator; there is no word in it to translate.
  "background.trayNextInVault",
  // The artifact kind and the worker's raw sentence, joined by a colon - the
  // fallback for a cause the catalogue does not know (finding 2026-09-03).
  "workspaceSecurity.quarantineReason.unknown.explain",
  "cloudAccounts.familyAol",
  "cloudAccounts.familyApple",
  "cloudAccounts.familyDropbox",
  "cloudAccounts.familyFastmail",
  "cloudAccounts.familyGoogle",
  "cloudAccounts.familyKoofr",
  "cloudAccounts.familyMailboxorg",
  "cloudAccounts.familyMailru",
  "cloudAccounts.familyMicrosoft",
  "cloudAccounts.familyNextcloud",
  "cloudAccounts.familyPcloud",
  "cloudAccounts.familyWebdav",
  "cloudAccounts.familyYahoo",
  "cloudAccounts.familyYandex",
  "cloudAccounts.familyZoho",
  "common.ok",
  "database.dateFormatIso",
  "database.tag",
  "editor.calloutBug",
  "editor.calloutInfo",
  "editor.slashEmoji",
  "editor.slashSecCallouts",
  "editor.tagCount",
  "emojiPicker.modeEmoji",
  "fileTree.groupVault",
  "graph.connectTitle",
  "import.formats.evernote",
  "import.formats.google_keep",
  "import.formats.simplenote",
  "import.sources.evernote",
  "import.sources.google_keep",
  // Product name and file-format names are language-neutral.
  "import.sources.joplin",
  "import.sources.logseq",
  "import.sources.notion_api",
  "import.sources.notion_file",
  "import.sources.obsidian",
  "import.sources.simplenote",
  // Compact metadata label: the identifier abbreviation is intentionally ID.
  "tasks.metadata.taskId",
  "mail.captureWithEml",
  "mail.cc",
  "mail.reportJunk",
  "mobile.s3AccessKeyId",
  "mobile.s3Bucket",
  "mobile.s3Endpoint",
  "mobile.s3SecretAccessKey",
  "pim.blockLengthMinutes",
  "pim.viewAgenda",
  "properties.type_url",
  "search.opPath",
  "search.opTag",
  "settings.providerDrive",
  "settings.providerDropbox",
  "settings.providerOneDrive",
  "settings.providerWebDav",
  "settings.s3Bucket",
  "settings.s3Endpoint",
  "settings.sectionApp",
  "settings.sectionVault",
  "settings.storedAccessVault",
  "shortcuts.modCtrl",
  "shortcuts.noteFoldMac",
  "sync.syncingCount",
  "themes.names.catppuccin",
  "themes.names.gruvbox",
  "themes.names.lcars",
  "themes.names.nord",
  "themes.names.solarized",
  "themes.variants.darmok",
  "themes.variants.make-it-so",
  "themes.variants.qapla",
  "themes.variants.resistance",
  "themes.variants.space-frontier",
  "themes.variants.tea",
  // "Tag" is the app's own established term in de/fr/nl/pt-BR and the singular of
  // pl "Tagi" - the slice rule field names the same thing the sidebar already
  // calls a tag, so translating it here would invent a second word for one idea.
  "workspaceSecurity.ruleField.tag",
  "workspaceSecurity.slice",
  "workspaceSecurity.slices",
// count: 81
]);

describe("verbatim English carry-over (D8)", () => {
  const flattenValues = (obj: unknown, prefix = ""): Array<[string, string]> => {
    if (!obj || typeof obj !== "object") return [];
    return Object.entries(obj as Record<string, unknown>).flatMap(([key, value]) =>
      value && typeof value === "object"
        ? flattenValues(value, `${prefix}${key}.`)
        : typeof value === "string"
          ? ([[`${prefix}${key}`, value]] as Array<[string, string]>)
          : []
    );
  };

  const readLocale = (lang: string): Record<string, unknown> => loadLocale(`${lang}.json`);

  const others = APP_LANGUAGES.map((l) => l.code).filter((code) => code !== DEFAULT_LANGUAGE);

  /** How many of the other languages leave `key` byte-identical to English. */
  const countVerbatim = (): Map<string, number> => {
    const english = flattenValues(readLocale(DEFAULT_LANGUAGE));
    const counts = new Map<string, number>();
    for (const lang of others) {
      const flat = new Map(flattenValues(readLocale(lang)));
      for (const [key, value] of english) {
        if (flat.get(key) === value) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  };

  it("no new string is carried over untranslated into nearly every language", () => {
    const offenders = [...countVerbatim()]
      .filter(([key, n]) => n >= VERBATIM_THRESHOLD && !VERBATIM_ALLOWED.has(key))
      .map(([key, n]) => `${key} (${n}/${others.length} verbatim)`);
    expect(offenders.sort()).toEqual([]);
  });

  it("the allowlist has no stale entries", () => {
    const counts = countVerbatim();
    const stale = [...VERBATIM_ALLOWED].filter((key) => (counts.get(key) ?? 0) < VERBATIM_THRESHOLD);
    expect(stale.sort()).toEqual([]);
  });
});
