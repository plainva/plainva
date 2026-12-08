/**
 * Which components of BOTH shells draw a field that holds typed text for a write — a capture or an edit — and
 * whether each asks before that text goes (c5 review, rounds 2 and 3, rule 3). Read with the parser the build uses,
 * so a comment, a string or a renamed import never counts as a guard.
 *
 * A component counts as guarded when its own body calls one of the guard hooks (`useDiscardGuard` on the desktop,
 * `useLeaveGuard`/`useSheetGuard` on the phone) or draws a `Modal` with `unsaved={…}`. A DELEGATE draws the field
 * for state its host holds (the journal day section draws the host's edit): then every component that draws the
 * delegate — or calls it, for a delegate that builds rows — is held to the rule instead. Used by `apps/desktop/src/dialogGuardCoverage.test.ts` and
 * `apps/mobile/src/captureGuardCoverage.test.ts`, so a change in either shell runs it in that shell's pre-commit.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const FIELDS = ["JournalCaptureField", "TaskCaptureField"];
export const GUARDS = ["useDiscardGuard", "useLeaveGuard", "useSheetGuard"];
export const SHELL_DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];

/** Components that draw a field for state their HOST holds: each component drawing them answers for it. */
export const CAPTURE_DELEGATES = {
  JournalDaySection: "draws the edit of the journal actions its host owns (the phone's Today journal section)",
  // Called, not drawn: it returns a day-stream line whose edit is the host's journal actions (both Today surfaces).
  journalStreamRow: "builds the day stream's journal line, whose edit belongs to the journal actions its host owns (Today on both shells)",
};
/** "file::Component" → "<test file> :: <test name>": the test that proves it loses nothing typed. */
export const CAPTURE_EXEMPT = {
  "apps/desktop/src/QuickCaptureApp.tsx::QuickCaptureApp": "apps/desktop/src/quickCaptureApp.test.tsx :: shows a refusal here and keeps what was typed",
};

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => child && typeof child === "object" && walk(child, visit));
    else if (value && typeof value === "object" && typeof value.type === "string") walk(value, visit);
  }
}

const jsxName = (n) => (n?.type === "JSXIdentifier" ? n.name : n?.type === "JSXMemberExpression" ? jsxName(n.property) : null);
const calleeName = (c) => (c?.type === "Identifier" ? c.name : c?.type === "MemberExpression" && !c.computed ? c.property?.name : null);

/** Top-level components of one file: their name, the JSX they draw, the hooks they call. */
export function componentsOf(code, file, parseSync) {
  const program = parseSync(file, code).program;
  const imported = new Map();
  for (const st of program.body) {
    if (st.type !== "ImportDeclaration") continue;
    for (const s of st.specifiers ?? []) if (s.type === "ImportSpecifier") imported.set(s.local.name, s.imported.name ?? s.imported.value);
  }
  const real = (name) => imported.get(name) ?? name;
  const out = [];
  const take = (name, body) => {
    const draws = new Set();
    const calls = new Set();
    let unsavedModal = false;
    walk(body, (n) => {
      if (n.type === "JSXOpeningElement") {
        const el = real(jsxName(n.name));
        if (el) draws.add(el);
        if (el === "Modal" && (n.attributes ?? []).some((a) => a.type === "JSXAttribute" && a.name?.name === "unsaved")) unsavedModal = true;
      }
      if (n.type === "CallExpression") {
        const c = calleeName(n.callee);
        if (c) calls.add(real(c));
      }
    });
    out.push({ name, draws, calls, guarded: unsavedModal || GUARDS.some((g) => calls.has(g)) });
  };
  for (let st of program.body) {
    if (st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration") st = st.declaration ?? st;
    if (!st) continue;
    if (st.type === "FunctionDeclaration" && st.id) take(st.id.name, st.body);
    if (st.type === "VariableDeclaration") {
      for (const d of st.declarations) {
        const init = d.init?.type === "CallExpression" ? d.init.arguments?.[0] : d.init; // memo(…), forwardRef(…)
        if (d.id?.type === "Identifier" && init && (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression")) take(d.id.name, init.body);
      }
    }
  }
  return out;
}

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "dist") continue;
      sources(path, out);
    } else if (name.endsWith(".tsx") && !/\.test\.tsx$/.test(name)) out.push(path);
  }
  return out;
}

/**
 * Every component of both shells that draws a capture or edit field, and those that drop it without a question.
 * `delegates`: component name → why its HOST holds the text (each component drawing it is then held to the rule).
 * `exempt`: "file::Component" → the reason it loses nothing typed.
 */
export function captureGuardFindings(root, parseSync, { delegates = {}, exempt = {} } = {}) {
  const all = [];
  const names = [...FIELDS, ...Object.keys(delegates)];
  for (const dir of SHELL_DIRS) {
    for (const path of sources(join(root, dir))) {
      const rel = relative(root, path).split("\\").join("/");
      const code = readFileSync(path, "utf8");
      // A component can only draw a field or a delegate its text names (a renamed import still names it): the rest is
      // not parsed at all.
      if (!names.some((n) => code.includes(n))) continue;
      for (const c of componentsOf(code, rel, parseSync)) all.push({ ...c, id: `${rel}::${c.name}` });
    }
  }
  const holders = new Set([...FIELDS]);
  const found = [];
  const unguarded = [];
  for (const c of all) {
    // A delegate counts where it is drawn and where it is called (a builder of rows such as `journalStreamRow`).
    const fields = [...[...c.draws].filter((d) => holders.has(d) || d in delegates), ...[...c.calls].filter((d) => d in delegates)];
    if (fields.length === 0) continue;
    const ownField = fields.some((f) => FIELDS.includes(f));
    if (ownField && c.name in delegates) continue; // the delegate itself: its hosts answer for it
    found.push(c.id);
    if (!c.guarded && !(c.id in exempt)) unguarded.push(c.id);
  }
  const delegatesDrawn = Object.keys(delegates).filter((d) => all.some((c) => c.name === d && [...c.draws].some((x) => FIELDS.includes(x))));
  return { found, unguarded, delegatesDrawn };
}
