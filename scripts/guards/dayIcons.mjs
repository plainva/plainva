/**
 * The daily note never wears the sign of "Today" (maintainer, 2026-12-07: "Tageseintrag: Variante A bitte"). One
 * source in `packages/ui/src/lib/dayIcons.ts`: `TODAY_ICON` (the sun) and `DAILY_NOTE_ICON` (a calendar leaf with a
 * folded corner). Read from the syntax tree of both shells and the shared package:
 *  - no file takes the sun from lucide but the source itself and the places named in `SUN_ALLOWED` with why — so
 *    every "Today" reaches it through `TODAY_ICON`, and nothing else draws it unnoticed;
 *  - every daily-note place — an object or element that names the daily note (`id: "daily"`, `sidebar.newDaily`,
 *    `journal.dailyCard`) — gives its icon from `DAILY_NOTE_ICON` (or the "New" catalogue's daily entry, which is
 *    it) and never from `TODAY_ICON` or the sun.
 * Run by `apps/desktop/src/dayIcons.test.ts` and `apps/mobile/src/dayIcons.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
export const SUN_ALLOWED = {
  "packages/ui/src/lib/dayIcons.ts": "the one source: TODAY_ICON is the sun",
  "packages/ui/src/components/ui/DuePicker.tsx": "the due picker's 'Tomorrow' (reported to the maintainer on 2026-12-07; not a sign of a day surface)",
  "packages/ui/src/components/lucideIconData.ts": "the icon picker's catalogue: every lucide icon a note may wear",
  "apps/desktop/src/services/barLayoutMain.reference.ts": "a frozen copy of main's rail for the rail comparison test; its icons are never drawn",
};
const DAILY_KEYS = new Set(["sidebar.newDaily", "journal.dailyCard"]);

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
  for (const st of program.body) {
    if (st.type !== "ImportDeclaration") continue;
    for (const s of st.specifiers ?? []) {
      if (s.type !== "ImportSpecifier") continue;
      const name = s.imported?.name ?? s.imported?.value;
      local.set(s.local.name, name);
      if (st.source.value === "lucide-react" && (name === "Sun" || name === "SunIcon" || name === "LucideSun")) sunImport = true;
    }
  }
  const real = (names) => new Set([...names].map((n) => local.get(n) ?? n));
  const places = [];
  const namesDaily = (n) => {
    let hit = false;
    walk(n, (m) => {
      const v = str(m);
      if (v && DAILY_KEYS.has(v)) hit = true;
    });
    return hit;
  };
  walk(program, (n) => {
    // { id: "daily", …, icon } and { titleKey|labelKey: "sidebar.newDaily", …, icon }
    if (n.type === "ObjectExpression") {
      const props = n.properties.filter((p) => p.type === "Property" || p.type === "ObjectProperty");
      // `id: "daily"` is the daily note's bar area; `key: "daily"` only where the object speaks of the "New" catalogue's
      // daily entry (an AI skill's `key: "daily"` is the daily orientation, not the daily note).
      const text = code.slice(n.start, n.end);
      const daily = props.some((p) => (keyOf(p) === "id" && str(p.value) === "daily") || (keyOf(p) === "key" && str(p.value) === "daily" && /NEW_ITEMS\.daily|sidebar\.newDaily/.test(text)) || ((keyOf(p) === "labelKey" || keyOf(p) === "titleKey") && DAILY_KEYS.has(str(p.value))));
      const icon = props.find((p) => keyOf(p) === "icon");
      if (daily && icon) places.push({ line: code.slice(0, n.start).split("\n").length, names: real(namesIn(icon.value, code)) });
    }
    // <Row icon={…} title={t("journal.dailyCard", …)} /> and <MenuItem icon={…}>{t("sidebar.newDaily")}</MenuItem>
    if (n.type === "JSXElement") {
      const attrs = n.openingElement.attributes ?? [];
      const icon = attrs.find((a) => a.type === "JSXAttribute" && a.name?.name === "icon");
      if (!icon) return;
      const own = [...attrs.filter((a) => a !== icon), ...(n.children ?? []).filter((c) => c.type !== "JSXElement")];
      if (own.some((a) => namesDaily(a))) places.push({ line: code.slice(0, n.start).split("\n").length, names: real(namesIn(icon.value, code)) });
    }
  });
  return { sunImport, places };
}

/** A daily-note icon is right when it names the daily sign and never the sun or "Today". */
export const dailyIconRight = (names) => (names.has("DAILY_NOTE_ICON") || [...names].some((n) => /^NEW_ITEMS\.daily\.icon$/.test(n))) && !names.has("TODAY_ICON") && !names.has("Sun");

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "dist") continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

/** The whole reading: files that take the sun without a reason, daily-note places with a wrong icon, places seen. */
export function scanDayIcons(root, parseSync) {
  const sunUnnamed = [];
  const wrong = [];
  const seen = [];
  for (const dir of DIRS) {
    for (const path of sources(resolve(root, dir))) {
      const file = relative(root, path).split("\\").join("/");
      const code = readFileSync(path, "utf8");
      if (!/\bSun\b|newDaily|dailyCard|"daily"|DAILY_NOTE_ICON|TODAY_ICON/.test(code)) continue;
      const r = readDayIcons(code, file, parseSync);
      if (r.sunImport && !(file in SUN_ALLOWED)) sunUnnamed.push(file);
      if (file in SUN_ALLOWED) continue;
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
  return { sunUnnamed, wrong, seen, staleAllowed };
}
