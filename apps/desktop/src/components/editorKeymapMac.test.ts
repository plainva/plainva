import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { selectLineStart, toggleBlockComment, toggleComment } from "@codemirror/commands";
import type { KeyBinding } from "@codemirror/view";
import { editorDefaultKeymap } from "../../../../packages/ui/src/components/editorKeymap";

/**
 * The editors' command keys on a Mac (maintainer decision 2026-12-31: "am Mac
 * freigeben; der Block-Kommentar bleibt auf Umschalt+Alt+A"). CodeMirror puts
 * the block comment on Shift+Ctrl+A there, which macOS means as "select to the
 * start of the paragraph"; an iPad or iPhone counts as a Mac to CodeMirror, so
 * this is the phone shell's rule as well. On a Mac an Option combination types
 * the layout's character and never reaches a binding (`runHandlers` in
 * `@codemirror/view`), so there the block comment comes from Cmd+/. The test
 * reads the list as CodeMirror would on each platform, with that rule; the
 * handler itself answers the keys in WebKit in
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

/**
 * Which binding answers a canonical key on a platform, and with which command (Shift picks `shift`). On a Mac a
 * letter with Option and without Ctrl or Cmd is a typed character (CodeMirror does not look its base name up), so
 * no binding answers it there.
 */
function commandFor(bindings: readonly KeyBinding[], platform: "mac" | "other", key: string) {
  const want = canonical(key);
  const mods = want.split("-").slice(0, -1);
  const letter = /^[a-z]$/.test(want.split("-").pop() ?? "");
  if (platform === "mac" && letter && mods.includes("Alt") && !mods.includes("Ctrl") && !mods.includes("Meta")) return undefined;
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

  it("the block comment's entry is Shift+Alt+A everywhere; on a Mac that key types, and Cmd+/ comments", () => {
    expect.hasAssertions();
    expect(commandFor(editorDefaultKeymap, "other", "Shift-Alt-a")).toBe(toggleBlockComment);
    expect(commandFor(editorDefaultKeymap, "mac", "Shift-Alt-a")).toBeUndefined();
    expect(commandFor(editorDefaultKeymap, "mac", "Meta-/")).toBe(toggleComment);
    expect(commandFor(editorDefaultKeymap, "other", "Ctrl-/")).toBe(toggleComment);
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
