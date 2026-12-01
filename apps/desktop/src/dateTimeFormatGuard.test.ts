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
 * new exception is a change a reviewer sees.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const RULE = "plainva/date-time-through-formatter";

/** Every place a date or time is formatted for something other than a person's eyes, with its number of lines. */
const EXCEPTIONS: Record<string, { lines: number; why: string }> = {
  "packages/ui/src/lib/momentFormat.ts": { lines: 2, why: "Moment-style tokens of templates and daily-note file names: written into files" },
  "packages/ui/src/lib/taskCapture.ts": { lines: 1, why: "weekday names to RECOGNISE in typed text: compared, never shown" },
  "packages/ui/src/lib/commentExport.ts": { lines: 1, why: "the default date of a comment export: written into the exported file" },
  "packages/ui/src/ai/aiSituation.ts": { lines: 1, why: "the weekday the assistant is told, in English: text for the model, not for a person" },
  "packages/ui/src/mail/mailOut.ts": { lines: 2, why: "the quoted header of a reply or a forward: written into the outgoing mail" },
};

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

/** Surfaces another branch is rebuilding (phase B, B7): exempt by name until it lands, then moved over. */
const PENDING = [
  "apps/desktop/src/components/mail/MailView.tsx",
  "apps/desktop/src/components/ai/AiTabView.tsx",
  "apps/mobile/src/screens/MailListScreen.tsx",
  "apps/mobile/src/screens/MailMessageScreen.tsx",
  "packages/ui/src/ai/AiConversation.tsx",
  "packages/ui/src/ai/aiSession.ts",
  "packages/ui/src/ai/routineView.ts",
];

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "node_modules" || name === "dist") continue;
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function ruleOf(configs: Linter.Config[]) {
  for (const config of configs) {
    const rule = config.plugins?.plainva?.rules?.["date-time-through-formatter"];
    if (rule) return rule;
  }
  throw new Error("the rule is not in eslint.config.mjs");
}

async function lint(code: string, file = "packages/ui/src/sample.tsx"): Promise<string[]> {
  const configs = (await import(/* @vite-ignore */ resolve(root, "eslint.config.mjs"))).default as Linter.Config[];
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      ...[(await import("typescript-eslint")).default.configs.base].flat() as Linter.Config[],
      { files: ["**/*.{ts,tsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, plugins: { plainva: { rules: { "date-time-through-formatter": ruleOf(configs) } } }, rules: { [RULE]: "error" } },
    ],
  });
  const [result] = await eslint.lintText(code, { filePath: resolve(root, file) });
  return result!.messages.map((m) => m.ruleId ?? m.message);
}

describe("date/time formatter guard", () => {
  it("is switched on for both shells and the shared UI, and off only for the formatter itself", () => {
    const config = readFileSync(resolve(root, "eslint.config.mjs"), "utf8");
    const block = config.slice(config.indexOf("PENDING — the mail") - 900, config.indexOf('"plainva/date-time-through-formatter": "error"'));
    for (const glob of ["packages/ui/src/**/*.{ts,tsx}", "apps/desktop/src/**/*.{ts,tsx}", "apps/mobile/src/**/*.{ts,tsx}"]) expect(block).toContain(glob);
    expect(block).toContain('"packages/ui/src/lib/dateTimeFormat.ts"');
    const ignored = [...block.matchAll(/^\s+"((?:apps|packages)\/[^"*]+\.tsx?)",$/gm)].map((m) => m[1]);
    expect(ignored.sort()).toEqual(["packages/ui/src/lib/dateTimeFormat.ts", ...PENDING].sort());
  });

  it("finds a formatting of one's own", async () => {
    expect(await lint(`export const a = new Intl.DateTimeFormat("de", { hour: "2-digit" }).format(new Date(0));`)).toEqual([RULE]);
    expect(await lint(`export const a = Intl.DateTimeFormat("de").format(0);`)).toEqual([RULE]);
    expect(await lint(`export const a = new Intl.RelativeTimeFormat("de").format(-1, "day");`)).toEqual([RULE]);
    expect(await lint(`export const a = (d: Date) => d.toLocaleDateString();`)).toEqual([RULE]);
    expect(await lint(`export const a = (d: Date) => d.toLocaleTimeString("en", { hour: "numeric" });`)).toEqual([RULE]);
    expect(await lint(`export const a = new Date(0).toLocaleString();`)).toEqual([RULE]);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "EEEE, d. MMMM");`)).toEqual([RULE]);
    expect(await lint(`import { format as f } from "date-fns";\nexport const a = (d: Date, p: string) => f(d, p);`)).toEqual([RULE]);
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <span>{minutesToTime(m)}</span>;`)).toEqual([RULE]);
    expect(await lint(`import { minutesToHHMM } from "@plainva/ui";\nexport const a = (t: (k: string, o: object) => string, m: number) => t("pim.dueAt", { time: minutesToHHMM(m) });`)).toEqual([RULE]);
  });

  it("leaves machine values and the runtime's own questions alone", async () => {
    expect(await lint(`export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;`)).toEqual([]);
    expect(await lint(`export const zone = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();`)).toEqual([]);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "yyyy-MM-dd");`)).toEqual([]);
    expect(await lint(`import { format } from "date-fns";\nexport const a = (d: Date) => format(d, "HH:mm");`)).toEqual([]);
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const value = (m: number) => ({ startTime: minutesToTime(m) });`)).toEqual([]);
    // A machine "HH:mm" handed to a prop (a time input's start value) is no shown text.
    expect(await lint(`import { minutesToTime } from "@plainva/ui";\nexport const A = ({ m }: { m: number }) => <input type="time" defaultValue={minutesToTime(m)} />;`)).toEqual([]);
    expect(await lint(`export const a = (n: number) => n.toLocaleString("de");`)).toEqual([]);
    expect(await lint(`export const a = (d: Date) => d.toISOString();`)).toEqual([]);
  });

  it("allows an exception only with its reason, and only where this list names it", () => {
    const found = new Map<string, number>();
    for (const base of ["packages/ui/src", "apps/desktop/src", "apps/mobile/src"]) {
      for (const file of sources(resolve(root, base))) {
        for (const comment of commentsOf(file)) {
          const directive = directiveOf(comment.text);
          if (!directive || !directive.rules.includes(RULE)) continue;
          const rel = relative(root, file).replace(/\\/g, "/");
          expect(directive.kind, `${rel}:${comment.line} turns the rule off for more than one line`).toBe("eslint-disable-next-line");
          expect(directive.reason.length, `${rel}:${comment.line} turns the rule off without a reason`).toBeGreaterThanOrEqual(20);
          found.set(rel, (found.get(rel) ?? 0) + 1);
        }
      }
    }
    expect(Object.fromEntries([...found].sort())).toEqual(Object.fromEntries(Object.entries(EXCEPTIONS).map(([file, e]) => [file, e.lines]).sort()));
    // The number the report names: every exception line carries its reason.
    expect([...found.values()].reduce((a, b) => a + b, 0)).toBe(7);
  });

  it("reads a directive and its reason from a comment", () => {
    expect(directiveOf(`// eslint-disable-next-line ${RULE} -- written into a file name`)).toEqual({ kind: "eslint-disable-next-line", rules: [RULE], reason: "written into a file name" });
    expect(directiveOf(`/* eslint-disable ${RULE}, no-console */`)).toEqual({ kind: "eslint-disable", rules: [RULE, "no-console"], reason: "" });
    expect(directiveOf("// an ordinary remark")).toBeNull();
  });
});
