import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Printing to a file stays in the smoke build (src-tauri/src/print_native.rs).
 *
 * The native smoke cannot drive a print panel, so a build with the cargo
 * feature `print-smoke` lets the page name a PDF file the next print goes
 * to, without a panel. No other build may: a page that can write a PDF of
 * the open note anywhere on disk without the person seeing a panel is not
 * something a release ships. This test turns the commit red that lets the
 * feature into any other build — a default feature, a feature that pulls it
 * in, a Tauri configuration (release, Labs, AppImage, signing …), a package
 * script, any workflow but the native smoke, or a gate in the Rust code that
 * is not the feature itself.
 */

const DESKTOP = resolve(__dirname, "..");
const REPO = resolve(DESKTOP, "../..");
const TAURI = join(DESKTOP, "src-tauri");
const FEATURE = "print-smoke";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

function tomlSection(toml: string, header: string): string[] {
  const lines = toml.split("\n");
  const start = lines.findIndex((line) => line.trim() === `[${header}]`);
  if (start < 0) return [];
  const end = lines.findIndex((line, i) => i > start && /^\s*\[/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).filter((line) => line.trim() && !line.trim().startsWith("#"));
}

describe("printing to a file stays in the smoke build", () => {
  it("is a feature of its own that nothing turns on", () => {
    const features = tomlSection(read(join(TAURI, "Cargo.toml")), "features");
    expect(features.filter((line) => line.trim().startsWith(`${FEATURE} `)).map((l) => l.trim())).toEqual([`${FEATURE} = []`]);
    const enabling = features.filter((line) => line.includes(`"${FEATURE}"`));
    expect(enabling, `no feature (and no default) enables ${FEATURE}`).toEqual([]);
  });

  it("is named by no Tauri configuration and no package script", () => {
    const configs = readdirSync(TAURI).filter((name) => /^tauri.*\.json$/.test(name));
    expect(configs).toContain("tauri.conf.json");
    expect(configs).toContain("tauri.labs.conf.json");
    for (const name of [...configs.map((c) => join(TAURI, c)), join(DESKTOP, "package.json"), join(REPO, "package.json")]) {
      expect(read(name), name).not.toContain(FEATURE);
    }
  });

  it("is built only by the native smoke workflow, on Linux and macOS", () => {
    const dir = join(REPO, ".github/workflows");
    const naming = readdirSync(dir).filter((name) => read(join(dir, name)).includes(FEATURE));
    expect(naming).toEqual(["native-smoke.yml"]);
    const builds = read(join(dir, "native-smoke.yml"))
      .split("\n")
      .filter((line) => line.includes(FEATURE) && !line.trim().startsWith("#"));
    expect(builds).toHaveLength(2);
    for (const line of builds) expect(line).toMatch(/tauri build --debug /);
  });

  it("gates its Rust code on the feature, never on debug_assertions", () => {
    const source = read(join(TAURI, "src/print_native.rs"));
    const lines = source.split("\n");
    const gated = (marker: string) => {
      const at = lines.findIndex((line) => line.trim().startsWith(marker));
      expect(at, marker).toBeGreaterThan(0);
      return lines[at - 1]!.trim();
    };
    expect(gated("pub mod smoke")).toBe(`#[cfg(feature = "${FEATURE}")]`);
    expect(gated("pub mod linux_smoke")).toBe(`#[cfg(all(target_os = "linux", feature = "${FEATURE}"))]`);
    expect(source).not.toMatch(/debug_assertions/);
    // Outside print_native.rs, only the Linux install in lib.rs uses it, behind the same gate.
    const lib = read(join(TAURI, "src/lib.rs")).split("\n");
    const uses = lib.map((line, i) => [line, i] as const).filter(([line]) => line.includes("linux_smoke") || line.includes("print_native::smoke::"));
    for (const [, i] of uses) expect(lib.slice(Math.max(0, i - 3), i).join("\n")).toContain(`feature = "${FEATURE}"`);
  });
});
