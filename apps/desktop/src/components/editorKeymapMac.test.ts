import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { selectLineStart, toggleBlockComment } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import { editorDefaultKeymap } from "../../../../packages/ui/src/components/editorKeymap";

/**
 * The editors' command keys on a Mac (maintainer decision 2026-12-31: "am Mac
 * freigeben; der Block-Kommentar bleibt auf Umschalt+Alt+A"). CodeMirror puts
 * the block comment on Shift+Ctrl+A there, which macOS means as "select to the
 * start of the paragraph"; an iPad or iPhone counts as a Mac to CodeMirror, so
 * this is the phone shell's rule as well. The test reads the list as CodeMirror
 * would on each platform; the key itself is pressed in WebKit by
 * `apps/mobile/e2e-prod/comment-key-mac.spec.ts`.
 */

/** A key name the way CodeMirror matches it: modifiers sorted, an upper-case letter as Shift plus the letter. */
function canonical(name: string): string {
  const parts = name.split(/-(?!$)/);
  let base = parts.pop() ?? "";
  const mods = new Set(parts.map((m) => (m === "Cmd" || m === "Meta" ? "Meta" : m === "Control" ? "Ctrl" : m)));
  if (/^[A-Z]$/.test(base)) {
    mods.add("Shift");
    base = base.toLowerCase();
  }
  return [...[...mods].sort(), base].join("-");
}

/** Which binding answers a canonical key on a platform, and with which command (Shift picks `shift`). */
function commandFor(bindings: readonly KeyBinding[], platform: "mac" | "other", key: string) {
  const want = canonical(key);
  for (const b of bindings) {
    const name = platform === "mac" ? (b.mac ?? b.key) : b.key;
    if (!name) continue;
    const resolved = name.replace(/\bMod\b/, platform === "mac" ? "Meta" : "Ctrl");
    if (canonical(resolved) === want && b.run) return b.run;
    if (b.shift && canonical(`Shift-${resolved}`) === want) return b.shift;
  }
  return undefined;
}

describe("the editors' command keys on a Mac", () => {
  it("Shift+Ctrl+A selects to the line start and inserts nothing", () => {
    expect.hasAssertions();
    expect(commandFor(editorDefaultKeymap, "mac", "Shift-Ctrl-a")).toBe(selectLineStart);
    // What a Playwright `Control+A` sends on Linux, an upper-case A without Shift: no comment either.
    expect(commandFor(editorDefaultKeymap, "mac", "Ctrl-A")).not.toBe(toggleBlockComment);
  });

  it("the block comment stays on Shift+Alt+A on every platform, and nowhere else", () => {
    expect.hasAssertions();
    expect(commandFor(editorDefaultKeymap, "mac", "Shift-Alt-a")).toBe(toggleBlockComment);
    expect(commandFor(editorDefaultKeymap, "other", "Shift-Alt-a")).toBe(toggleBlockComment);
    const names = editorDefaultKeymap.filter((b) => b.run === toggleBlockComment).flatMap((b) => [b.key, b.mac]);
    expect(names.filter(Boolean).map((n) => canonical(n as string))).toEqual(["Alt-Shift-a"]);
  });

  it("only the block comment differs from CodeMirror's default list", async () => {
    expect.hasAssertions();
    const { defaultKeymap } = await import("@codemirror/commands");
    expect(editorDefaultKeymap).toHaveLength(defaultKeymap.length);
    const changed = editorDefaultKeymap.filter((b, i) => b !== defaultKeymap[i]);
    expect(changed).toEqual([{ key: "Alt-A", run: toggleBlockComment }]);
  });

  it("no editor takes CodeMirror's default list beside this one", () => {
    expect.hasAssertions();
    const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
    const roots = ["packages/ui/src", "apps/desktop/src", "apps/mobile/src"].map((r) => join(REPO, r));
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) { walk(path); continue; }
        if (!/\.(ts|tsx)$/.test(entry) || /\.test\.tsx?$/.test(entry)) continue;
        const text = readFileSync(path, "utf8");
        const own = relative(REPO, path) === "packages/ui/src/components/editorKeymap.ts";
        if (!own && /import\s*\{[^}]*\bdefaultKeymap\b[^}]*\}\s*from\s*"@codemirror\/commands"/.test(text)) offenders.push(relative(REPO, path));
        if (/basicSetup\(\{/.test(text) && /basicSetup\(\{(?![^}]*defaultKeymap:\s*false)/.test(text)) offenders.push(`${relative(REPO, path)} (basicSetup with CodeMirror's keys)`);
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });
});
