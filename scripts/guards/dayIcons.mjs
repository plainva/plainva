/**
 * The daily note never wears the sign of "Today" (maintainer, 2026-12-07: "Tageseintrag: Variante A bitte"). One
 * source in `packages/ui/src/lib/dayIcons.ts`: `TODAY_ICON` (the sun) and `DAILY_NOTE_ICON` (a calendar leaf with a
 * folded corner). Read from the syntax tree of both shells and the shared package:
 *  - no file takes the sun from lucide (`lucide-react` or `lucide`) — under any name, through a namespace (also behind a
 *    cast), the `icons` map, a deep import (`.js`, `.mjs`) or a re-export, nor names it as a string (`"lucide:sun"`,
 *    `name="sun"` on an element taken from lucide) — but the source itself and the places named in `SUN_ALLOWED` with why; so
 *    every "Today" reaches it through `TODAY_ICON`, and nothing else draws it unnoticed;
 *  - every daily-note place — an object or element whose properties or text (but its handlers) name the daily note
 *    by one of its words (`DAILY_KEYS`) or by the "New" catalogue's daily entry — gives its icon from `DAILY_NOTE_ICON`
 *    (or that entry, which is it) and never from `TODAY_ICON` or the sun; in every file, those in `SUN_ALLOWED`
 *    included. A handler that creates a daily note (`run`, `onSelect`) names no place;
 *  - no file of the app imports from the folders it skips (`testing`, `__tests__`, `__fixtures__`), statically or by
 *    `import()`, so what lies there is never drawn unread.
 * Named limits, not read: a member reached through a variable key (`L[k]`, `icons[name]`); the sun taken by
 * destructuring (`const { Sun: D } = L`) or from an awaited import (`(await import("lucide-react")).Sun`); a
 * `<DynamicIcon name="sun">` whose element comes from a file of the app that re-exports it from lucide; a daily-note
 * label held in a constant of another name; an icon given as a child instead of `icon=`; an import from a skipped
 * folder by a package path or a template string rather than a relative string; a new guard file not yet added to git
 * (the hooks choose nothing for it). Of the list of shared inputs (scripts/shared-inputs.json): its coverage test reads
 * only relative string paths to the root scripts/, not `join(ROOT, "scripts", …)`; the workflows under .github that
 * desktop tests read are not in it (review daily-icon-nachzug-2-2, F2, F3, F5, F6, F7).
 * Not read here: the native launcher shortcuts (Swift, Android XML). They are held by
 * `apps/mobile/src/launcherShortcuts.test.ts`, which checks that the daily-note shortcut carries no sun.
 * Run by `apps/desktop/src/dayIcons.test.ts` and `apps/mobile/src/dayIcons.test.tsx`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
export const SUN_ALLOWED = {
  "packages/ui/src/lib/dayIcons.ts": "the one source: TODAY_ICON is the sun",
  "packages/ui/src/components/ui/DuePicker.tsx": "the due picker's 'Tomorrow' (reported to the maintainer on 2026-12-07; not a sign of a day surface)",
  "packages/ui/src/components/lucideIconData.ts": "the icon picker's catalogue: every lucide icon a note may wear",
};
/** The words that name the daily note in the UI (`packages/ui/src/locales`): a place that says one of them is a daily-note place. */
export const DAILY_KEYS = new Set(["sidebar.newDaily", "journal.dailyCard", "mobile.todayDailyCard"]);
// Both packages: the React one and `lucide` itself, a dependency of ui and desktop (review daily-icon-nachzug-1, 2).
const LUCIDE = /^lucide(-react)?(\/|$)/;
// A deep path to the sun's own module, `.js` or `.mjs` (review daily-icon-nachzug-1, 2).
const DEEP_SUN = /\/sun(\.m?js)?$/i;
/** Strings that name the sun to a component that draws an icon by name: `icon="lucide:sun"`, `<DynamicIcon name="sun">`. */
const SUN_STRINGS = new Set(["lucide:sun"]);
const SUN_NAMES = new Set(["Sun", "SunIcon", "LucideSun"]);
/** Folders that hold frozen copies and test helpers, never drawn by the app (as the sister guard dayArithmetic.mjs). */
const SKIPPED_DIRS = new Set(["node_modules", "dist", "testing", "__tests__", "__fixtures__"]);
/** What a file of the app must never import from: the skipped folders above, so code there is never drawn unread. */
const SKIPPED_IMPORT = /(^|\/)(testing|__tests__|__fixtures__)(\/|$)/;
/** A handler (`run`, `onSelect`, `onClick`) only does something; every other property or attribute may say what a place is. */
const isHandler = (key, value) =>
  (key === "run" || /^on[A-Z]/.test(key ?? "")) &&
  // Only a function is a handler (review daily-icon-nachzug-2-2, F1): `onLabel: "sidebar.newDaily"` still names a place.
  (value == null || /Function|ArrowFunction/.test(value.type ?? "") || (value.type === "JSXExpressionContainer" && /Function/.test(value.expression?.type ?? "")));
/** `(D as any).Sun`, `D!.Sun`, `(D).Sun`: the object behind a cast. */
const unwrap = (n) => (n && (n.type === "TSAsExpression" || n.type === "TSNonNullExpression" || n.type === "TSSatisfiesExpression" || n.type === "ParenthesizedExpression" || n.type === "TSTypeAssertion") ? unwrap(n.expression) : n);

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const key in node) {
    if (key === "type" || key === "start" || key === "end") continue;
    const v = node[key];
    if (v === null || typeof v !== "object") continue;
    if (Array.isArray(v)) {
      for (const c of v) if (c && typeof c === "object") walk(c, visit, node);
    } else if (typeof v.type === "string") walk(v, visit, node);
  }
}
const str = (n) => (n && (n.type === "Literal" || n.type === "StringLiteral") && typeof n.value === "string" ? n.value : null);
const keyOf = (p) => p.key?.name ?? str(p.key);

/** Names a value refers to: identifiers, JSX element names, member chains (`NEW_ITEMS.daily.icon`). */
function namesIn(node, code) {
  const out = new Set();
  walk(node, (n) => {
    if (n.type === "Identifier" || n.type === "JSXIdentifier") out.add(n.name);
    if (n.type === "MemberExpression" || n.type === "JSXMemberExpression") out.add(code.slice(n.start, n.end));
  });
  return out;
}

/** One file: does it take the sun from lucide; its daily-note places and what each one's icon names. */
export function readDayIcons(code, file, parseSync) {
  const program = parseSync(file, code).program;
  let sunImport = false;
  const local = new Map();
  // Every way a file can take the sun from lucide (review daily-icon-1, follow-up 2): a named import under any name, a
  // namespace or default import (`L.Sun`), the `icons` map (`icons.Sun`), a deep import (`lucide-react/…/sun`), a
  // re-export (`export { Sun } from`, `export * from`).
  const holders = new Set();
  /** Local names bound to something from lucide: only such an element draws an icon from `name="sun"` (F3). */
  const fromLucideLocal = new Set();
  let skippedImport = null;
  for (const st of program.body) {
    const src = st.source?.value;
    const fromLucide = typeof src === "string" && LUCIDE.test(src);
    if (typeof src === "string" && src.startsWith(".") && SKIPPED_IMPORT.test(src)) skippedImport = src;
    // A deep path to the sun, imported or re-exported (`export { default as X } from "lucide-react/…/icons/sun"`).
    if (fromLucide && DEEP_SUN.test(src)) sunImport = true;
    if (st.type === "ImportDeclaration") {
      for (const s of st.specifiers ?? []) {
        if (fromLucide) fromLucideLocal.add(s.local.name);
        if (s.type === "ImportSpecifier") {
          const name = s.imported?.name ?? s.imported?.value;
          local.set(s.local.name, name);
          if (fromLucide && SUN_NAMES.has(name)) sunImport = true;
          if (fromLucide && name === "icons") holders.add(s.local.name);
        } else if (fromLucide) holders.add(s.local.name);
      }
    }
    if (st.type === "ExportNamedDeclaration" && fromLucide && (st.specifiers ?? []).some((s) => SUN_NAMES.has(s.local?.name ?? s.local?.value))) sunImport = true;
    if (st.type === "ExportAllDeclaration" && fromLucide) sunImport = true;
  }
  walk(program, (n) => {
    // A dynamic `import("../testing/x")` is an import from a skipped folder as well (F1).
    if (n.type === "ImportExpression" && typeof str(n.source) === "string" && str(n.source).startsWith(".") && SKIPPED_IMPORT.test(str(n.source))) skippedImport = str(n.source);
    if ((n.type === "MemberExpression" || n.type === "JSXMemberExpression") && n.object && holders.has(unwrap(n.object)?.name)) {
      const prop = n.property?.name ?? str(n.property);
      if (SUN_NAMES.has(prop)) sunImport = true;
    }
    // The sun named as a string: `"lucide:sun"` anywhere, `name="sun"` on an element that draws an icon by name.
    if (SUN_STRINGS.has(str(n) ?? "")) sunImport = true;
    if (n.type === "JSXOpeningElement" && (fromLucideLocal.has(n.name?.name) || holders.has(n.name?.object?.name))) {
      // `name="sun"` and `name={"sun"}` alike.
      const valueOf = (v) => str(v) ?? (v?.type === "JSXExpressionContainer" ? str(v.expression) : null);
      for (const a of n.attributes ?? []) if (a.type === "JSXAttribute" && a.name?.name === "name" && valueOf(a.value)?.toLowerCase() === "sun") sunImport = true;
    }
  });
  // Named, not read: a member reached through a variable key (`L[k]`, `icons[name]`) cannot be read without running.
  const real = (names) => new Set([...names].map((n) => local.get(n) ?? n));
  const places = [];
  // A place names the daily note through one of its words (a string literal) or the "New" catalogue's daily entry.
  const namesDaily = (n) => {
    let hit = /NEW_ITEMS\.daily\b/.test(code.slice(n.start, n.end));
    walk(n, (m) => {
      const v = str(m);
      if (v && DAILY_KEYS.has(v)) hit = true;
    });
    return hit;
  };
  walk(program, (n) => {
    // An object with an icon whose other properties name the daily note: { labelKey|titleKey|label: "sidebar.newDaily",
    // icon }, { key: "daily", label: t(NEW_ITEMS.daily.titleKey), icon }. An id "daily" alone is no daily note (a
    // repetition "daily", the AI's daily orientation).
    if (n.type === "ObjectExpression") {
      const props = n.properties.filter((p) => p.type === "Property" || p.type === "ObjectProperty");
      const icon = props.find((p) => keyOf(p) === "icon");
      // Every neighbour but a handler (review daily-icon-nachzug-2-1, H3): `tip`, `ariaLabel`, `descKey`, `hint` say it too.
      if (icon && props.some((p) => p !== icon && !isHandler(keyOf(p), p.value) && namesDaily(p.value))) places.push({ line: code.slice(0, n.start).split("\n").length, names: real(namesIn(icon.value, code)) });
    }
    // <Row icon={…} title={t("journal.dailyCard", …)} />, <MenuItem icon={…}>{t("sidebar.newDaily")}</MenuItem>,
    // <MenuItem icon={…}>{t(NEW_ITEMS.daily.titleKey)}</MenuItem>
    if (n.type === "JSXElement") {
      const attrs = n.openingElement.attributes ?? [];
      const icon = attrs.find((a) => a.type === "JSXAttribute" && a.name?.name === "icon");
      if (!icon) return;
      // What the element says, not what it does: a handler attribute that creates a daily note names no place.
      const own = [...attrs.filter((a) => a !== icon && !isHandler(a.name?.name, a.value)), ...(n.children ?? []).filter((c) => c.type !== "JSXElement")];
      if (own.some((a) => namesDaily(a))) places.push({ line: code.slice(0, n.start).split("\n").length, names: real(namesIn(icon.value, code)) });
    }
  });
  return { sunImport, places, skippedImport };
}

/** A daily-note icon is right when it names the daily sign and never the sun or "Today". */
export const dailyIconRight = (names) => (names.has("DAILY_NOTE_ICON") || [...names].some((n) => /^NEW_ITEMS\.daily\.icon$/.test(n))) && !names.has("TODAY_ICON") && !names.has("Sun");

/**
 * What a file must contain to be parsed at all, built from the same lists the reading uses so the two cannot part
 * (review daily-icon-nachzug-2-1, H2: `\bSun\b` missed `SunIcon` and `LucideSun`): every name of the sun, the icons
 * map, a deep path, a re-export of all, the sun as a string or a name in either quote, the skipped folders (also a
 * folder index, `"../testing"`), and the daily note's words.
 */
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const PREFILTER = new RegExp(
  [
    `\\b(?:${[...SUN_NAMES].join("|")})\\b`,
    "\\bicons\\b",
    "lucide(?:-react)?\\/",
    // `export *`, `export*`, `export  *`, `export\n*` (review daily-icon-nachzug-2-2, S3).
    "export\\s*\\*",
    ...[...SUN_STRINGS].map(escape),
    "name=\\{?[\"']sun[\"']",
    "(?:testing|__tests__|__fixtures__)[\\/\"']",
    ...[...DAILY_KEYS].map((k) => escape(k.split(".").pop())),
    "DailyCard",
    "NEW_ITEMS\\.daily",
    "DAILY_NOTE_ICON",
    "TODAY_ICON",
  ].join("|"),
);

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (SKIPPED_DIRS.has(name)) continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** The whole reading: files that take the sun without a reason, daily-note places with a wrong icon, places seen. */
export function scanDayIcons(root, parseSync) {
  const sunUnnamed = [];
  const skippedImports = [];
  const wrong = [];
  const seen = [];
  for (const dir of DIRS) {
    for (const path of sources(resolve(root, dir))) {
      const file = relative(root, path).split("\\").join("/");
      const code = readFileSync(path, "utf8");
      // Only what can take the sun or name the daily note is parsed (review daily-icon-nachzug-1, 6): every file that
      // imports lucide was parsed, about five times the old time. `Sun` covers every named, namespaced, re-exported and
      // cast way; the rest are the icons map, a deep path, a re-export of all, the sun as a string, the skipped folders.
      if (!PREFILTER.test(code)) continue;
      const r = readDayIcons(code, file, parseSync);
      // SUN_ALLOWED frees a file from the sun rule only: a daily-note place there is held like any other.
      if (r.sunImport && !(file in SUN_ALLOWED)) sunUnnamed.push(file);
      if (r.skippedImport) skippedImports.push(`${file} (${r.skippedImport})`);
      for (const p of r.places) {
        seen.push(`${file}:${p.line}`);
        if (!dailyIconRight(p.names)) wrong.push(`${file}:${p.line} (${[...p.names].join(", ")})`);
      }
    }
  }
  const staleAllowed = Object.keys(SUN_ALLOWED).filter((f) => {
    try {
      return !/\bSun\b/.test(readFileSync(resolve(root, f), "utf8"));
    } catch {
      return true;
    }
  });
  return { sunUnnamed, wrong, seen, staleAllowed, skippedImports };
}
