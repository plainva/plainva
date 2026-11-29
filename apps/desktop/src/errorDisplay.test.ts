import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A failure is shown in the app's words (review of B1b, round 3): every display of an error — a toast, a component's
 * error state — goes through `errorText`, never through an error's own `.message`. A part of the bundle that did not
 * load would otherwise read "part load timed out after 20000 ms", in English; a Tauri command would read nothing.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
/** Places whose `.message` is the app's own sentence, made a line above. */
const OWN_SENTENCE = new Set(["packages/ui/src/lib/closeDeadline.ts"]);
const DISPLAY = /\b(?:set[A-Z]\w*(?:Error|Problem|Msg|Message)\w*|setError|setState|toast\.(?:error|warning|info))\(/g;
const RAW = /\b(?:e|err|error|\w+Error)\??\.message\b|as Error\)\??\.message|\bString\((?:e|err|error|reason)\)/;

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "e2e") yield* sources(path);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name)) yield path;
  }
}

/** The text of the call's arguments: from its `(` to the matching `)`. */
function argumentsAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

describe("a failure is shown in the app's words", () => {
  it("no toast and no error state shows an error's own message", () => {
    expect.hasAssertions();
    const raw: string[] = [];
    for (const dir of DIRS) {
      for (const file of sources(join(ROOT, dir))) {
        const rel = relative(ROOT, file).split("\\").join("/");
        if (OWN_SENTENCE.has(rel)) continue;
        const text = readFileSync(file, "utf8");
        for (const match of text.matchAll(DISPLAY)) {
          const args = argumentsAt(text, match.index! + match[0].length - 1);
          // A diagnostics line or a console line is no display.
          const shown = args.replace(/(?:logDiagnostic|console\.\w+)\([^;]*\);?/g, "");
          if (RAW.test(shown)) raw.push(`${rel}:${text.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(raw, "show it through errorText(error)").toEqual([]);
  });
});
