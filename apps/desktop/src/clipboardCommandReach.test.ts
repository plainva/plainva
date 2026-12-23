// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Who can ask `read_clipboard_text`, the system's clipboard text under Linux (issue #214,
 * `src-tauri/src/clipboard_read.rs`).
 *
 * Tauri 2 checks an app's own command against capabilities only when the app declares an app ACL
 * manifest (`tauri_build::Attributes::app_manifest`), or when the request comes from a remote origin
 * (tauri 2.12, `webview/mod.rs`, "remote content can never reach custom commands unless an explicit
 * `remote` capability has been configured for them"). This app declares none, so every window of the
 * app's own origin can ask it — the central window, the client windows and the capture window alike,
 * as for every app command — and a page or a frame of any other origin cannot: no capability opens a
 * `remote` origin. The IPC bridge itself (`__TAURI_INTERNALS__`) is set up in a web view's main frame
 * only (`for_main_frame_only: true`), so an embedded frame has no way to call even from inside.
 *
 * This pins both halves. A capability with `remote` urls would let that origin read the clipboard
 * through this command; an app manifest would cut the command off from every window unless listed.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const TAURI = join(HERE, "../src-tauri");
const capabilities = readdirSync(join(TAURI, "capabilities")).filter((f) => f.endsWith(".json"));

describe("read_clipboard_text is reached by the app's own windows only (issue #214)", () => {
  it("is a command of the app's handler", () => {
    expect.hasAssertions();
    expect(readFileSync(join(TAURI, "src/lib.rs"), "utf8")).toMatch(/^\s*clipboard_read::read_clipboard_text,$/m);
  });

  it("no capability opens the app to a remote origin", () => {
    expect.hasAssertions();
    expect(capabilities.length).toBeGreaterThanOrEqual(4);
    for (const file of capabilities) {
      const capability = JSON.parse(readFileSync(join(TAURI, "capabilities", file), "utf8")) as Record<string, unknown>;
      expect(capability, file).not.toHaveProperty("remote");
    }
  });

  it("the app declares no ACL manifest, so the command is not cut off from its windows", () => {
    expect.hasAssertions();
    const build = readFileSync(join(TAURI, "build.rs"), "utf8");
    expect(build).toMatch(/tauri_build::build\(\);/);
    expect(build).not.toMatch(/app_manifest|AppManifest/);
  });

  it("only the app's own code runs in a main frame: no inline script, no eval, no script or frame from elsewhere", () => {
    expect.hasAssertions();
    // The command is not bound to a person's action; what keeps it from a note's content is this policy.
    // A note's HTML is drawn in the main frame, and with it no `<script>`, no `onclick=`, no `javascript:` runs;
    // a frame of another origin is not loaded at all (frames fall back to `default-src 'self'`).
    const confs = readdirSync(TAURI).filter((f) => /^tauri.*\.conf\.json$/.test(f));
    expect(confs).toContain("tauri.conf.json");
    for (const file of confs) {
      const security = (JSON.parse(readFileSync(join(TAURI, file), "utf8")) as { app?: { security?: Record<string, unknown> } }).app?.security ?? {};
      if (file !== "tauri.conf.json") {
        expect(security, `${file} sets no policy of its own`).not.toHaveProperty("csp");
        expect(security, file).not.toHaveProperty("devCsp");
        expect(security, file).not.toHaveProperty("dangerousDisableAssetCspModification");
        continue;
      }
      const directives = new Map(String(security.csp).split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([name, ...values]) => [name!, values]));
      expect(directives.get("default-src")).toEqual(["'self'"]);
      expect(directives.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
      expect(directives.has("frame-src")).toBe(false);
      expect(directives.has("child-src")).toBe(false);
      expect(security).not.toHaveProperty("devCsp");
      expect(security).not.toHaveProperty("dangerousDisableAssetCspModification");
    }
  });

  it("reads text only and says nothing about it: no log line, no clipboard words in an error", () => {
    expect.hasAssertions();
    const rust = readFileSync(join(TAURI, "src/clipboard_read.rs"), "utf8").split("#[cfg(test)]")[0]!;
    expect(rust).not.toMatch(/println!|eprintln!|log::|tracing::|dbg!/);
    expect(rust).not.toMatch(/request_image|request_uris|request_rich_text|wait_for/);
    expect(rust).toMatch(/request_text\(/);
    // Every error is one of a few fixed texts: no `format!`, nothing of the clipboard in it.
    const errors = [...rust.matchAll(/Err\(/g)].length;
    const fixed = [...rust.matchAll(/Err\((?:"[a-z ]+"\.to_string\(\)|_)\)/g)].length;
    expect(errors).toBeGreaterThanOrEqual(3);
    expect(fixed).toBe(errors);
    expect(rust).not.toMatch(/format!/);
  });
});
