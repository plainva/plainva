import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

/**
 * Plan L7b, the settings writes: a WebDAV cycle that asks the vault folder's
 * tag alone runs no settings sideband, so the worker asks the runner for a
 * fingerprint of what this device holds for it (`SettingsSyncRunner.localState`).
 * A runner without one counts as always having something to write - safe,
 * but it costs every cycle on the tag alone. So both runners of the product
 * carry it, in both shells, and it reads neither the network nor the keychain:
 * no master key, no keyring, no secrets port, no credential slot.
 */
const ROOT = resolve(__dirname, "../../..");
const RUNNERS = [
  { file: "apps/desktop/src/services/settingsProfile.ts", runner: "DesktopSidebandRunner", steps: "desktopSidebandSteps" },
  { file: "apps/mobile/src/services/mobileSettingsSync.ts", runner: "MobileSidebandRunner", steps: "sidebandSteps" },
];
const KEYCHAIN = /loadCachedMasterKey|loadKeyring|SecretsPort|secretsPort|exportBundle|credential|readSecret|keychain_|SecureStore|steps\.secrets|\.secrets\(\)|download\(|target\./;

beforeEach(() => {
  expect.hasAssertions();
});

/** The body of the first `{ … }` after `start`, braces counted. */
function bodyAfter(text: string, start: number): string {
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  throw new Error("unbalanced braces");
}

describe("both sideband runners say what waits without the network or the keychain (plan L7b)", () => {
  for (const { file, runner, steps } of RUNNERS) {
    it(`${runner} hands the worker the steps' fingerprint`, () => {
      const text = readFileSync(resolve(ROOT, file), "utf8");
      const cls = bodyAfter(text, text.indexOf(`class ${runner} implements SettingsSyncRunner`));
      expect(cls).toMatch(/\n {2}localState\(vault: IVaultAdapter\): Promise<string> \{\n {4}return this\.steps\.localState\(vault\);\n {2}\}/);
      const fn = bodyAfter(text, text.indexOf(`function ${steps}(`));
      const at = fn.indexOf("async localState(");
      expect(at).toBeGreaterThan(0);
      const body = bodyAfter(fn, at);
      expect(body).toContain("sidebandLocalState(raw,");
      expect(body).not.toMatch(KEYCHAIN);
    });
  }
});
