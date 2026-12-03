/**
 * What a surface shows of the calendar follows the cache AND the writes on their way (issue 119; c5 review, rounds 1
 * to 3). The one way is `useShownEventRange` (packages/ui/src/pim/pendingEventWrites.ts). A file that calls
 * `listShownEvents` or the phone's `listShownPimEvents` itself — under any local name, through a namespace import —
 * must listen to both signals in the same file, on the target they come to:
 *  - desktop: `pendingEventWrites.subscribe(` and `window.addEventListener("plainva-pim-changed", …)`;
 *  - phone: `usePimTick(`, `onPimChanged(` or `window.addEventListener("m-pim-changed", …)`.
 * The definitions themselves are the way, not callers. Read from the syntax tree; a file whose text never names the
 * two readers is not parsed at all (a reader cannot be called without its name standing in the file — the one way
 * around it, a computed member `ui["listShown" + "Events"]`, is named in the tests as the guard's limit).
 *
 * Run by `apps/desktop/src/shownEventsFollowWrites.test.ts` and `apps/mobile/src/shownEventsFollowWrites.test.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
export const DEFINITIONS = new Set(["packages/ui/src/pim/pendingEventWrites.ts", "apps/mobile/src/services/pim/pimService.ts"]);
const READERS = new Set(["listShownEvents", "listShownPimEvents"]);
const WINDOW = new Set(["window", "globalThis", "self"]);

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key in node) {
    if (key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child === "object") walk(child, visit);
    } else if (typeof value.type === "string") walk(value, visit);
  }
}

/** What a file does: whether it calls a reader, and which signals it really listens to, on which target. */
export function readFollow(code, file, parseSync) {
  const program = parseSync(file, code).program;
  const imported = new Map();
  const namespaces = new Set();
  for (const st of program.body) {
    if (st.type !== "ImportDeclaration") continue;
    for (const s of st.specifiers ?? []) {
      if (s.type === "ImportSpecifier") imported.set(s.local.name, s.imported?.name ?? s.imported?.value);
      if (s.type === "ImportNamespaceSpecifier") namespaces.add(s.local.name);
    }
  }
  const nameOf = (n) => {
    if (n?.type === "Identifier") return imported.get(n.name) ?? n.name;
    // A call through a namespace import: `ui.listShownEvents(…)`.
    if (n?.type === "MemberExpression" && !n.computed && n.object?.type === "Identifier" && namespaces.has(n.object.name)) return n.property?.name ?? null;
    return null;
  };
  let calls = false;
  let store = false;
  const events = new Set();
  let phoneTick = false;
  walk(program, (n) => {
    if (n.type !== "CallExpression") return;
    const callee = n.callee;
    const args = n.arguments ?? [];
    const called = nameOf(callee);
    if (READERS.has(called)) calls = true;
    if (called === "usePimTick" || called === "onPimChanged") phoneTick = true;
    if (callee?.type === "MemberExpression" && !callee.computed) {
      const prop = callee.property?.name;
      if (prop === "subscribe" && nameOf(callee.object) === "pendingEventWrites") store = true;
      const first = args[0];
      // The runtime's change comes to the window: a listener on the document or an element hears nothing.
      const onWindow = callee.object?.type === "Identifier" ? WINDOW.has(callee.object.name) : false;
      if (prop === "addEventListener" && onWindow && first && (first.type === "Literal" || first.type === "StringLiteral") && typeof first.value === "string") events.add(first.value);
    }
  });
  return { calls, store, events, phoneTick };
}

export const follows = (file, r) => (file.startsWith("apps/mobile/") ? r.phoneTick || r.events.has("m-pim-changed") : r.store && r.events.has("plainva-pim-changed"));

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "dist" || name === "testing") continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** The callers of a reader under `root` and those that do not follow both signals. */
export function scanShownEvents(root, parseSync) {
  const deaf = [];
  let callers = 0;
  for (const dir of DIRS) {
    for (const path of sources(resolve(root, dir))) {
      const file = relative(root, path).split("\\").join("/");
      if (DEFINITIONS.has(file)) continue;
      const code = readFileSync(path, "utf8");
      if (!code.includes("listShownEvents") && !code.includes("listShownPimEvents")) continue;
      const r = readFollow(code, file, parseSync);
      if (!r.calls) continue;
      callers += 1;
      if (!follows(file, r)) deaf.push(file);
    }
  }
  return { deaf, callers };
}
