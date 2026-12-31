import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint, type Linter } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The guard of the one date/time formatter (interface plan O2): the lint rule
 * `plainva/date-time-through-formatter` in eslint.config.mjs. This test holds
 * the rule to what it must catch and to what it must leave alone, and keeps
 * its exceptions a short, reasoned list: every line that turns the rule off
 * says why after "--", and the list of such places is written down here, so a
 * new exception is a change a reviewer sees. It also holds the configuration
 * (asked through ESLint itself, never read as text) and the files that wait
 * for another branch.
 *
 * Every way round the rule the first review found (review c1-1, M-3) is a case
 * below: caught, or a named gap with its reason (GAPS).
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const RULE = "plainva/date-time-through-formatter";
const TREES = ["packages/ui/src", "apps/desktop/src", "apps/mobile/src", "packages/core/src"];

/** Every place a date or time is formatted for something other than a person's eyes, with its number of lines. */
const EXCEPTIONS: Record<string, { lines: number; why: string }> = {
  "packages/ui/src/lib/momentFormat.ts": { lines: 2, why: "Moment-style tokens of templates and daily-note file names: written into files" },
  "packages/ui/src/lib/taskCapture.ts": { lines: 1, why: "weekday names to RECOGNISE in typed text: compared, never shown" },
  "packages/ui/src/lib/commentExport.ts": { lines: 1, why: "the default date of a comment export: written into the exported file" },
  "packages/ui/src/ai/aiSituation.ts": { lines: 1, why: "the weekday the assistant is told, in English: text for the model, not for a person" },
  "packages/ui/src/mail/mailOut.ts": { lines: 2, why: "the quoted header of a reply or a forward: written into the outgoing mail" },
  "packages/ui/src/lib/backlinks.ts": { lines: 1, why: "Intl.Segmenter cuts a backlink's excerpt between graphemes: no date or time at all" },
};

/**
 * Surfaces another branch is rebuilding: exempt by name until it lands, then
 * moved over. Each says what it waits for, how many places the rule finds in it
 * today (a file that no longer needs the exemption, or gains a formatting of
 * its own, turns this test red), and the places in it that WRITE and must
 * become reasoned exceptions — not be moved onto the formatter — when it is
 * resolved (review c1-1, M-4).
 */
const PENDING: Record<string, { waitsFor: string; findings: number; writes?: { line: string; why: string }[] }> = {
  "apps/desktop/src/components/mail/MailView.tsx": {
    waitsFor: "B7 (feature/b7-ai-conversation): the mail surfaces are being rebuilt",
    findings: 3,
    writes: [{ line: "toLocaleString(i18n.language)", why: "the quoted header of a reply: written into the outgoing mail" }],
  },
  "apps/desktop/src/components/ai/AiTabView.tsx": { waitsFor: "B7 (feature/b7-ai-conversation): the AI conversation is being rebuilt", findings: 1 },
  "apps/mobile/src/screens/MailMessageScreen.tsx": {
    waitsFor: "B7 (feature/b7-ai-conversation): the mail surfaces are being rebuilt",
    findings: 1,
    writes: [{ line: "toLocaleString(i18n.language)", why: "the quoted header of a reply: written into the outgoing mail" }],
  },
  "packages/ui/src/ai/AiConversation.tsx": { waitsFor: "B7 (feature/b7-ai-conversation): the AI conversation is being rebuilt", findings: 1 },
  "packages/ui/src/ai/aiSession.ts": {
    waitsFor: "B7 (feature/b7-ai-conversation): the AI session is being rebuilt",
    findings: 1,
    writes: [{ line: 'toLocaleDateString("en-US", { weekday: "long" })', why: "the weekday the assistant is told: text for the model, not for a person" }],
  },
  "packages/ui/src/ai/routineView.ts": { waitsFor: "B7 (feature/b7-ai-conversation): the AI routines are being rebuilt", findings: 6 },
};

/**
 * Ways round the rule it does not follow, each with why. A gap is named, not
 * hidden: the cases below hold that each is still not caught, so closing one
 * means moving it to the caught cases.
 */
const GAPS: { name: string; file: string; code: string; why: string }[] = [
  {
    name: "a clock built by hand",
    file: "apps/desktop/src/components/zzGuard.tsx",
    code: `export const A = ({ d }: { d: Date }) => <span>{\`\${String(d.getHours()).padStart(2, "0")}:\${String(d.getMinutes()).padStart(2, "0")}\`}</span>;`,
    why: "the same digits build the machine \"HH:mm\" every write path needs; the rule cannot tell the shown one from the written one",
  },
  {
    name: "toISOString().slice shown",
    file: "apps/desktop/src/components/zzGuard.tsx",
    code: `export const A = ({ d }: { d: Date }) => <span>{d.toISOString().slice(11, 16)}</span>;`,
    why: "an ISO cut is a machine value in every other place (day keys, file names); shown it is UTC, which a reviewer sees",
  },
  {
    name: "toJSON().slice shown",
    file: "apps/desktop/src/components/zzGuard.tsx",
    code: `export const A = ({ d }: { d: Date }) => <span>{d.toJSON().slice(0, 10)}</span>;`,
    why: "toJSON is toISOString under another name: the same machine value the day keys and file names are cut from, UTC when shown",
  },
  {
    name: "an own wrapper kept in a memo",
    file: "packages/ui/src/components/zzGuard.tsx",
    code: `import { useMemo } from "react";\nimport { formatTime } from "../lib/dateTimeFormat";\nexport const A = ({ at, lang }: { at: number; lang: string }) => { const own = (x: number) => formatTime(x, { language: lang }); const s = useMemo(() => own(at), [at]); return <span>{s}</span>; };`,
    why: "the rule follows the formatter's names, its aliases and its namespace; what a function of one's own returns it would have to infer across calls, and the wrapper itself formats while drawing",
  },
  {
    name: "a clock text held in a promise",
    file: "packages/ui/src/components/zzGuard.tsx",
    code: `import { formatTime } from "../lib/dateTimeFormat";\nexport const A = ({ at, lang }: { at: number; lang: string }) => { const later = Promise.resolve().then(() => formatTime(at, { language: lang })); return <span>{String(later)}</span>; };`,
    why: "a promise's text reaches the screen only through a state or a setter, and there the rule sees it; a promise awaited for a write or a toast is no view",
  },
  {
    name: "Function with a body that is no literal",
    file: "packages/ui/src/lib/zzGuard.ts",
    code: `export const a = (body: string) => Function(body)();`,
    why: "code built at run time cannot be read by a lint rule; a body that is a literal and names Intl or a date's own text is caught",
  },
  {
    name: "an own function that formats with moment tokens",
    file: "packages/ui/src/lib/zzGuard.ts",
    code: `import { formatMoment } from "./momentFormat";\nexport const a = (d: Date) => formatMoment(d, "dddd, D. MMMM");`,
    why: "momentFormat writes file names and templates; its own Intl lines are reasoned exceptions, and what a caller does with the text is beyond a lint rule",
  },
];

/** The comments of a source file, from its syntax tree (never by a pattern over the text). */
function commentsOf(path: string): { text: string; line: number }[] {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const seen = new Set<number>();
  const out: { text: string; line: number }[] = [];
  const visit = (node: ts.Node) => {
    for (const range of [...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? [])]) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      out.push({ text: text.slice(range.pos, range.end), line: source.getLineAndCharacterOfPosition(range.pos).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // Comments before the end of the file (after the last statement) hang on the end token.
  for (const range of ts.getLeadingCommentRanges(text, source.endOfFileToken.getFullStart()) ?? []) {
    if (!seen.has(range.pos)) out.push({ text: text.slice(range.pos, range.end), line: source.getLineAndCharacterOfPosition(range.pos).line + 1 });
  }
  return out;
}

/** An ESLint directive in a comment: its kind, its rules, and the reason after "--". */
function directiveOf(comment: string): { kind: string; rules: string[]; reason: string } | null {
  const body = comment.replace(/^\/\/|^\/\*|\*\/$/g, "").trim();
  const [head, ...rest] = body.split("--");
  const words = head!.trim().split(/\s+/);
  if (!words[0]?.startsWith("eslint-disable") && words[0] !== "eslint") return null;
  return { kind: words[0]!, rules: words.slice(1).join(" ").split(",").map((r) => r.trim()).filter(Boolean), reason: rest.join("--").trim() };
}

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules" || name === "dist") continue;
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const configs = async () => (await import(/* @vite-ignore */ resolve(root, "eslint.config.mjs"))).default as Linter.Config[];

async function plugin() {
  for (const config of await configs()) {
    if (config.plugins?.plainva?.rules?.["date-time-through-formatter"]) return config.plugins.plainva;
  }
  throw new Error("the rule is not in eslint.config.mjs");
}

// A TypeScript program over files that exist only here: the rule is typed (a
// Date's toLocaleString from a number's, a re-export of date-fns), and a typed
// lint needs a program. The library and package files are read once.
const realFiles = new Map<string, ts.SourceFile | undefined>();
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
  types: [],
};
function programOver(files: Record<string, string>): ts.Program {
  const host = ts.createCompilerHost(OPTIONS, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError) => {
    if (name in files) return ts.createSourceFile(name, files[name]!, language, true, name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    if (!realFiles.has(name)) realFiles.set(name, read(name, language, onError));
    return realFiles.get(name);
  };
  const exists = host.fileExists.bind(host);
  host.fileExists = (name) => name in files || exists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => files[name] ?? readFile(name);
  return ts.createProgram(Object.keys(files), OPTIONS, host);
}

/** The rule's findings on `code` as the file `file`, typed; `more` are other files it may import. */
async function lint(code: string, file = "packages/ui/src/sample.tsx", more: Record<string, string> = {}): Promise<string[]> {
  const path = resolve(root, file);
  const files = { [path]: code, ...Object.fromEntries(Object.entries(more).map(([rel, text]) => [resolve(root, rel), text])) };
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      ...([(await import("typescript-eslint")).default.configs.base].flat() as Linter.Config[]),
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true }, programs: [programOver(files)] } },
        plugins: { plainva: await plugin() },
        rules: { [RULE]: "error" },
      },
    ],
  });
  const [result] = await eslint.lintText(code, { filePath: path });
  return result!.messages.map((m) => m.ruleId ?? `FATAL ${m.message}`);
}

const caught = [RULE];

describe("date/time formatter guard", () => {
  it("is on for every source file of both shells, the shared UI and the core — asked of ESLint, so a later block that turns it off is seen", async () => {
    const eslint = new ESLint({ cwd: root });
    const off: string[] = [];
    let on = 0;
    for (const base of TREES) {
      for (const file of sources(resolve(root, base))) {
        const rel = relative(root, file).replace(/\\/g, "/");
        const config = (await eslint.calculateConfigForFile(file)) as Linter.Config | undefined;
        const severity = config?.rules?.[RULE];
        const level = Array.isArray(severity) ? severity[0] : severity;
        if (level === 2 || level === "error") on++;
        else off.push(rel);
      }
    }
    expect(off.sort()).toEqual(["packages/ui/src/lib/dateTimeFormat.ts", ...Object.keys(PENDING)].sort());
    expect(on).toBeGreaterThan(1000);
  }, 120_000);

  it("finds a formatting of one's own", async () => {
    expect(await lint(`export const a = new Intl.DateTimeFormat("de", { hour: "2-digit" }).format(new Date(0));`)).toEqual(caught);
    expect(await lint(`export const a = Intl.DateTimeFormat("de").format(0);`)).toEqual(caught);
    expect(await lint(`export const a = new Intl.RelativeTimeFormat("de").format(-1, "day");`)).toEqual(caught);
    expect(await lint(`export const a = (d: Date) => d.toLocaleDateString();`)).toEqual(caught);
    expect(await lint(`export const a = (d: Date) => d.toLocaleTimeString("en", { hour: "numeric" });`)).toEqual(caught);
    expect(await lint(`export const a = new Date(0).toLocaleString();`)).toEqual(caught);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "EEEE, d. MMMM");`)).toEqual(caught);
    expect(await lint(`import { format as f } from "date-fns";\nexport const a = (d: Date, p: string) => f(d, p);`)).toEqual(caught);
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <span>{minutesToTime(m)}</span>;`)).toEqual(caught);
    expect(await lint(`import { minutesToHHMM } from "@plainva/ui";\nexport const a = (t: (k: string, o: object) => string, m: number) => t("pim.dueAt", { time: minutesToHHMM(m) });`)).toEqual(caught);
  });

  // Review c1-1, M-3: every way round the first rule, each a case.
  const BYPASSES: [string, string, string][] = [
    ["Intl via variable", "packages/ui/src/lib/zzGuard.ts", `const DTF = Intl.DateTimeFormat;\nexport const a = new DTF("de", { hour: "2-digit" }).format(new Date(0));`],
    ["Intl destructured", "packages/ui/src/lib/zzGuard.ts", `const { DateTimeFormat } = Intl;\nexport const a = new DateTimeFormat("de").format(new Date(0));`],
    ["Intl alias object", "packages/ui/src/lib/zzGuard.ts", `const I = Intl;\nexport const a = new I.DateTimeFormat("de").format(new Date(0));`],
    ["Intl computed", "packages/ui/src/lib/zzGuard.ts", `export const a = new Intl["DateTimeFormat"]("de").format(new Date(0));`],
    ["globalThis.Intl", "packages/ui/src/lib/zzGuard.ts", `export const a = new globalThis.Intl.DateTimeFormat("de").format(new Date(0));`],
    ["Intl.DateTimeFormat.call", "packages/ui/src/lib/zzGuard.ts", `export const a = Intl.DateTimeFormat.call(null, "de").format(new Date(0));`],
    ["RelativeTimeFormat via var", "packages/ui/src/lib/zzGuard.ts", `const R = Intl.RelativeTimeFormat;\nexport const a = new R("de").format(-1, "day");`],
    ["formatToParts on own DTF via var", "apps/desktop/src/zzGuard.ts", `const make = Intl.DateTimeFormat;\nexport const a = make("en", { hour: "numeric" }).formatToParts(new Date(0));`],
    ["toLocaleString on any", "apps/mobile/src/zzGuard.ts", `export const a = (d: any) => d.toLocaleString();`],
    ["toLocaleString on Date|number", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date | number) => d.toLocaleString();`],
    ["toLocaleString on unknown cast", "apps/mobile/src/zzGuard.ts", `export const a = (d: unknown) => (d as { toLocaleString(): string }).toLocaleString();`],
    ["Date.prototype.toLocaleString.call", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => Date.prototype.toLocaleString.call(d);`],
    ["toLocaleDateString.call", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => Date.prototype.toLocaleDateString.call(d, "de");`],
    ["toLocaleTimeString via bracket", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => d["toLocaleTimeString"]("de");`],
    ["toLocaleTimeString via var", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => { const f = d.toLocaleTimeString; return f.call(d); };`],
    ["toDateString shown", "apps/desktop/src/components/zzGuard.tsx", `export const A = ({ d }: { d: Date }) => <span>{d.toDateString()}</span>;`],
    ["toUTCString shown", "apps/desktop/src/components/zzGuard.tsx", `export const A = ({ d }: { d: Date }) => <span>{d.toUTCString()}</span>;`],
    ["toTimeString shown", "apps/desktop/src/components/zzGuard.tsx", `export const A = ({ d }: { d: Date }) => <span>{d.toTimeString()}</span>;`],
    ["String(date) shown", "apps/desktop/src/components/zzGuard.tsx", `export const A = ({ d }: { d: Date }) => <span>{String(d)}</span>;`],
    ["template literal date in t()", "packages/ui/src/components/zzGuard.tsx", `export const a = (t: (k: string, o: object) => string, d: Date) => t("x", { when: \`\${d}\` });`],
    ["date-fns format MMM (letters)", "packages/ui/src/lib/zzGuard.ts", `import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "d MMM yyyy");`],
    ["date-fns format hh:mm (12 hours)", "packages/ui/src/lib/zzGuard.ts", `import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "hh:mm");`],
    ["date-fns namespace", "packages/ui/src/lib/zzGuard.ts", `import * as dfns from "date-fns";\nexport const a = (d: Date) => dfns.format(d, "EEEE, d. MMMM");`],
    ["date-fns subpath", "packages/ui/src/lib/zzGuard.ts", `import { format } from "date-fns/format";\nexport const a = (d: Date) => format(d, "EEEE");`],
    ["minutesToTime shown via variable", "apps/desktop/src/components/zzGuard.tsx", `import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => { const s = minutesToTime(m); return <span>{s}</span>; };`],
    ["minutesToTime in data-tip", "apps/desktop/src/components/zzGuard.tsx", `import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <span data-tip={minutesToTime(m)} />;`],
    ["minutesToTime in aria-label", "apps/desktop/src/components/zzGuard.tsx", `import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <span aria-label={minutesToTime(m)} />;`],
    ["minutesToTime in title", "apps/desktop/src/components/zzGuard.tsx", `import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <span title={minutesToTime(m)} />;`],
    ["minutesToTime in i18n.t", "apps/desktop/src/components/zzGuard.tsx", `import { minutesToTime } from "@plainva/ui";\nimport i18n from "i18next";\nexport const a = (m: number) => i18n.t("x", { time: minutesToTime(m) });`],
    ["in packages/core", "packages/core/src/zzGuard.ts", `export const a = new Intl.DateTimeFormat("de").format(new Date(0));`],
    // Review c1-2, M-3: the ways round that the second round found.
    ["a date's key the rule cannot read", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => (d as unknown as { toLocaleTimeString(): string })["toLocale" + "TimeString"]();`],
    ["Reflect.get on a date", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date) => (Reflect.get(d, "toLocaleString") as () => string).call(d);`],
    ["Reflect.get with a key the rule cannot read", "apps/mobile/src/zzGuard.ts", `export const a = (d: Date, k: string) => Reflect.get(d, k);`],
    ["the global object with a key the rule cannot read", "packages/ui/src/lib/zzGuard.ts", `export const a = (globalThis as unknown as Record<string, unknown>)["In" + "tl"];`],
    ["the global object with Intl in a constant", "packages/ui/src/lib/zzGuard.ts", `const K = "Intl";\nexport const a = new (globalThis as unknown as Record<string, typeof Intl>)[K]!.DateTimeFormat("de").format(0);`],
    ["a date's method in a constant", "apps/mobile/src/zzGuard.ts", `const M = "toLocaleTimeString";\nexport const a = (d: Date) => d[M]();`],
    ["Function(\"return Intl\")", "packages/ui/src/lib/zzGuard.ts", `export const a = Function("return Intl")();`],
    ["new Function with toLocale", "packages/ui/src/lib/zzGuard.ts", `export const a = new Function("d", "return d.toLocaleString()");`],
  ];
  for (const [name, file, code] of BYPASSES) {
    it(`catches: ${name}`, async () => {
      expect(await lint(code, file)).toContain(RULE);
    });
  }

  it("catches a re-export of date-fns of one's own", async () => {
    const reexport = { "packages/ui/src/lib/zzDates.ts": `export { format as showDate } from "date-fns";` };
    expect(await lint(`import { showDate } from "./zzDates";\nexport const a = (d: Date) => showDate(d, "EEEE");`, "packages/ui/src/lib/zzGuard.ts", reexport)).toEqual(caught);
  });

  for (const gap of GAPS) {
    it(`a named gap, still open: ${gap.name}`, async () => {
      expect(gap.why.length).toBeGreaterThan(40);
      expect(await lint(gap.code, gap.file)).toEqual([]);
    });
  }

  it("finds a clock time that is kept past the drawing (review c1-1, M-1)", async () => {
    const head = `import { useEffect, useMemo, useState } from "react";\nimport { formatTime, formatEventWhen, useDateTimeFormat } from "@plainva/ui";\n`;
    // In a memo or an effect without the hour cycle among its dependencies.
    expect(await lint(`${head}export const A = ({ at, lang }: { at: number; lang: string }) => { const s = useMemo(() => formatTime(at, { language: lang }), [at, lang]); return <span>{s}</span>; };`)).toEqual(caught);
    expect(await lint(`${head}export const A = ({ e, lang }: { e: never; lang: string }) => { const s = useMemo(() => formatEventWhen(e, lang), [e, lang]); return <span>{s}</span>; };`)).toEqual(caught);
    expect(await lint(`${head}export const A = ({ rows, lang }: { rows: number[]; lang: string }) => { const [s, set] = useState<string[]>([]); useEffect(() => { set(rows.map((r) => formatTime(r, { language: lang }))); }, [rows, lang]); return <span>{s}</span>; };`)).toEqual(caught);
    // A setter or a map holds the text.
    expect(await lint(`${head}export const A = ({ lang }: { lang: string }) => { const [s, setS] = useState(""); return <button onClick={() => setS(formatTime(Date.now(), { language: lang }))}>{s}</button>; };`)).toEqual(caught);
    expect(await lint(`${head}const seen = new Map<string, string>();\nexport const note = (k: string, lang: string) => { seen.set(k, formatTime(Date.now(), { language: lang })); };`)).toEqual(caught);
    expect(await lint(`${head}export const A = ({ lang }: { lang: string }) => { const [s] = useState(() => formatTime(Date.now(), { language: lang })); return <span>{s}</span>; };`)).toEqual(caught);
  });

  // Review c1-2, M-3 and rule 4: the call under every name, and every place that keeps it. Each case is caught by this
  // rule alone (react-hooks/exhaustive-deps is a warning and does not count).
  const KEPT: [string, string][] = [
    ["a namespace's formatter in a state", `import * as F from "@plainva/ui";\nexport const A = ({ at, lang }: { at: number; lang: string }) => { const [s] = useState(() => F.formatTime(at, { language: lang })); return <span>{s}</span>; };`],
    ["an alias in a memo", `const ft = formatTime;\nexport const A = ({ at, lang }: { at: number; lang: string }) => { const s = useMemo(() => ft(at, { language: lang }), [at, lang]); return <span>{s}</span>; };`],
    ["an alias of a namespace's formatter in a memo", `import * as F from "@plainva/ui";\nconst ft = F.formatTime;\nexport const A = ({ at, lang }: { at: number; lang: string }) => { const s = useMemo(() => ft(at, { language: lang }), [at, lang]); return <span>{s}</span>; };`],
    ["the hook's formatter in a memo without it", `export const A = ({ at }: { at: number }) => { const fmt = useDateTimeFormat(); const s = useMemo(() => fmt.time(at), [at]); return <span>{s}</span>; };`],
    ["the hook's member in a memo without it", `export const A = ({ at }: { at: number }) => { const { time } = useDateTimeFormat(); const s = useMemo(() => time(at), [at]); return <span>{s}</span>; };`],
    ["a name hourCycle that is not the cycle", `export const A = ({ at, lang }: { at: number; lang: string }) => { const hourCycle = "anything"; const s = useMemo(() => formatTime(at, { language: lang }), [at, lang, hourCycle]); return <span>{s}</span>; };`],
    ["a ref's first value", `export const A = ({ at, lang }: { at: number; lang: string }) => { const r = useRef(formatTime(at, { language: lang })); return <span>{r.current}</span>; };`],
    ["a ref's value set while drawing", `export const A = ({ at, lang }: { at: number; lang: string }) => { const r = useRef(""); r.current = formatTime(at, { language: lang }); return null; };`],
    ["a state's first value, not through a function", `export const A = ({ at, lang }: { at: number; lang: string }) => { const [s] = useState(formatTime(at, { language: lang })); return <span>{s}</span>; };`],
    ["a reducer's first value", `export const A = ({ at, lang }: { at: number; lang: string }) => { const [s] = useReducer((x: string) => x, formatTime(at, { language: lang })); return <span>{s}</span>; };`],
    ["a list outside every function", `const kept: string[] = [];\nexport const A = ({ at, lang }: { at: number; lang: string }) => { kept.push(formatTime(at, { language: lang })); return null; };`],
    ["a new map", `export const A = ({ at, lang }: { at: number; lang: string }) => { const m = new Map([["k", formatTime(at, { language: lang })]]); return <span>{m.get("k")}</span>; };`],
    ["a context's value", `const Ctx = createContext("");\nexport const A = ({ at, lang }: { at: number; lang: string }) => <Ctx.Provider value={formatTime(at, { language: lang })}>{null}</Ctx.Provider>;`],
  ];
  const keptHead = `import { createContext, useCallback, useMemo, useReducer, useRef, useState } from "react";\nimport { formatTime, useDateTimeFormat } from "@plainva/ui";\n`;
  for (const [name, code] of KEPT) {
    it(`finds a kept clock time: ${name}`, async () => {
      expect(await lint(`${keptHead}${code}`)).toEqual(caught);
    });
  }

  it("leaves the hook's formatter alone where the dependencies follow the cycle", async () => {
    const cases = [
      `export const A = ({ at }: { at: number }) => { const fmt = useDateTimeFormat(); const s = useMemo(() => fmt.time(at), [at, fmt]); return <span>{s}</span>; };`,
      `export const A = ({ at }: { at: number }) => { const fmt = useDateTimeFormat(); const s = useMemo(() => fmt.time(at), [at, fmt.hourCycle]); return <span>{s}</span>; };`,
      `export const A = ({ at }: { at: number }) => { const { time } = useDateTimeFormat(); const s = useMemo(() => time(at), [at, time]); return <span>{s}</span>; };`,
      `export const A = ({ at, lang }: { at: number; lang: string }) => { const { hourCycle } = useDateTimeFormat(); const s = useMemo(() => formatTime(at, { language: lang }), [at, lang, hourCycle]); return <span>{s}</span>; };`,
      `export const A = ({ at }: { at: number }) => { const fmt = useDateTimeFormat(); return <span>{fmt.time(at)}</span>; };`,
      // A callback formats when it is called, while drawing.
      `export const A = ({ at, lang }: { at: number; lang: string }) => { const f = useCallback(() => formatTime(at, { language: lang }), [lang]); return <span>{f()}</span>; };`,
      // A key of one's own in a constant on the global object (a test bridge) is no Intl.
      `const KEY = "__plainvaBridge";\nexport const b = (globalThis as Record<string, unknown>)[KEY];`,
    ];
    for (const code of cases) expect(await lint(`${keptHead}${code}`), code).toEqual([]);
    const head = `import { useEffect, useMemo, useState } from "react";\nimport { formatTime, formatEventWhen, useDateTimeFormat } from "@plainva/ui";\n`;
    // Left alone: the hour cycle among the dependencies, a function the memo hands out (it formats when called), a toast, drawing.
    expect(await lint(`${head}export const A = ({ at, lang }: { at: number; lang: string }) => { const { hourCycle } = useDateTimeFormat(); const s = useMemo(() => formatTime(at, { language: lang }), [at, lang, hourCycle]); return <span>{s}</span>; };`), `${head}export const A = ({ at, lang }: { at: number; lang: string }) => { const { hourCycle } = useDateTimeFormat(); const s = useMemo(() => formatTime(at, { language: lang }), [at, lang, hourCycle]); return <span>{s}</span>; };`).toEqual([]);
    expect(await lint(`${head}export const A = ({ at, lang }: { at: number; lang: string }) => { const f = useMemo(() => ({ format: (x: number) => formatTime(x, { language: lang }) }), [lang]); return <span>{f.format(at)}</span>; };`), `${head}export const A = ({ at, lang }: { at: number; lang: string }) => { const f = useMemo(() => ({ format: (x: number) => formatTime(x, { language: lang }) }), [lang]); return <span>{f.format(at)}</span>; };`).toEqual([]);
    expect(await lint(`${head}declare const toast: { info(text: string): void };\nexport const A = ({ lang }: { lang: string }) => { useEffect(() => { toast.info(formatTime(Date.now(), { language: lang })); }, [lang]); return null; };`), `${head}declare const toast: { info(text: string): void };\nexport const A = ({ lang }: { lang: string }) => { useEffect(() => { toast.info(formatTime(Date.now(), { language: lang })); }, [lang]); return null; };`).toEqual([]);
    expect(await lint(`${head}export const A = ({ at, lang }: { at: number; lang: string }) => <span>{formatTime(at, { language: lang })}</span>;`), `${head}export const A = ({ at, lang }: { at: number; lang: string }) => <span>{formatTime(at, { language: lang })}</span>;`).toEqual([]);
  });

  it("leaves machine values and the runtime's own questions alone", async () => {
    expect(await lint(`export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;`), `export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;`).toEqual([]);
    expect(await lint(`export const zone = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();`), `export const zone = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();`).toEqual([]);
    expect(await lint(`export const known = Intl.DateTimeFormat.supportedLocalesOf(["de"]);`), `export const known = Intl.DateTimeFormat.supportedLocalesOf(["de"]);`).toEqual([]);
    expect(await lint(`export const n = new Intl.NumberFormat("de").format(3);`), `export const n = new Intl.NumberFormat("de").format(3);`).toEqual([]);
    expect(await lint(`export const L = (Intl as unknown as { ListFormat?: unknown }).ListFormat;`), `export const L = (Intl as unknown as { ListFormat?: unknown }).ListFormat;`).toEqual([]);
    expect(await lint(`export const f = (n: Intl.NumberFormat) => n.format(1);`), `export const f = (n: Intl.NumberFormat) => n.format(1);`).toEqual([]);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "yyyy-MM-dd");`), `import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "yyyy-MM-dd");`).toEqual([]);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "HH:mm");`), `import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "HH:mm");`).toEqual([]);
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const value = (m: number) => ({ startTime: minutesToTime(m) });`), `import { minutesToTime } from "@plainva/ui";\nexport const value = (m: number) => ({ startTime: minutesToTime(m) });`).toEqual([]);
    // A machine "HH:mm" handed to a prop (a time input's start value) is no shown text.
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <input type="time" defaultValue={minutesToTime(m)} />;`), `import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <input type="time" defaultValue={minutesToTime(m)} />;`).toEqual([]);
    expect(await lint(`export const a = (n: number) => n.toLocaleString("de");`), `export const a = (n: number) => n.toLocaleString("de");`).toEqual([]);
    expect(await lint(`export const a = (n: bigint) => n.toLocaleString("de");`), `export const a = (n: bigint) => n.toLocaleString("de");`).toEqual([]);
    expect(await lint(`export const a = (d: Date) => d.toISOString();`), `export const a = (d: Date) => d.toISOString();`).toEqual([]);
    // Compared or written, a Date's own text is a machine value.
    expect(await lint(`export const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();`), `export const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();`).toEqual([]);
    expect(await lint(`export const header = (d: Date) => \`Date: \${d.toUTCString()}\`;`), `export const header = (d: Date) => \`Date: \${d.toUTCString()}\`;`).toEqual([]);
    expect(await lint(`export const key = (d: Date) => String(d);`), `export const key = (d: Date) => String(d);`).toEqual([]);
  });

  it("allows an exception only with its reason and its rule's name, and only where this list names it", () => {
    const found = new Map<string, number>();
    for (const base of TREES) {
      for (const file of sources(resolve(root, base))) {
        const rel = relative(root, file).replace(/\\/g, "/");
        for (const comment of commentsOf(file)) {
          const directive = directiveOf(comment.text);
          if (!directive) continue;
          // An inline configuration comment may set the rule's level for the whole file.
          expect(directive.kind === "eslint" && comment.text.includes(RULE), `${rel}:${comment.line} configures the rule in a comment`).toBe(false);
          // A switch-off without a rule's name turns every rule off, this one too (review c1-1, B8c).
          expect(directive.kind === "eslint" || directive.rules.length > 0, `${rel}:${comment.line} turns every rule off`).toBe(true);
          if (!directive.rules.includes(RULE)) continue;
          expect(directive.kind, `${rel}:${comment.line} turns the rule off for more than one line`).toBe("eslint-disable-next-line");
          expect(directive.reason.length, `${rel}:${comment.line} turns the rule off without a reason`).toBeGreaterThanOrEqual(20);
          found.set(rel, (found.get(rel) ?? 0) + 1);
        }
      }
    }
    expect(Object.fromEntries([...found].sort())).toEqual(Object.fromEntries(Object.entries(EXCEPTIONS).map(([file, e]) => [file, e.lines]).sort()));
    // The number the report names: every exception line carries its reason.
    expect([...found.values()].reduce((a, b) => a + b, 0)).toBe(8);
  });

  it("holds each waiting file to what it waits for: its findings counted, its writing places named", async () => {
    // The repository's own configuration, with the rule switched on for the waiting files.
    const own = await configs();
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: [
        ...own,
        {
          files: Object.keys(PENDING),
          languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: root } },
          plugins: { plainva: await plugin() },
          rules: { [RULE]: "error" },
        },
      ],
    });
    for (const [file, wait] of Object.entries(PENDING)) {
      expect(wait.waitsFor.length, file).toBeGreaterThan(20);
      const [result] = await eslint.lintFiles([resolve(root, file)]);
      const lines = result!.messages.filter((m) => m.ruleId === RULE).map((m) => m.line);
      expect(lines.length, `${file}: findings of the rule (the exemption is still needed, nothing new came)`).toBe(wait.findings);
      const text = readFileSync(resolve(root, file), "utf8").split("\n");
      for (const write of wait.writes ?? []) {
        expect(write.why.length).toBeGreaterThan(20);
        expect(lines.some((line) => text[line - 1]!.includes(write.line)), `${file}: the writing place "${write.line}" is among the findings`).toBe(true);
      }
    }
  }, 300_000);

  it("reads a directive and its reason from a comment", () => {
    expect(directiveOf(`// eslint-disable-next-line ${RULE} -- written into a file name`)).toEqual({ kind: "eslint-disable-next-line", rules: [RULE], reason: "written into a file name" });
    expect(directiveOf(`/* eslint-disable ${RULE}, no-console */`)).toEqual({ kind: "eslint-disable", rules: [RULE, "no-console"], reason: "" });
    expect(directiveOf("// eslint-disable-next-line")).toEqual({ kind: "eslint-disable-next-line", rules: [], reason: "" });
    expect(directiveOf("// an ordinary remark")).toBeNull();
  });
});
