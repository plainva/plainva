import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Where a shell builds a CalDAV target, its objects are expanded off the main
 * thread (`sharedCalDavExpander`, packages/ui/src/pim/caldavExpander.ts): the
 * target a cycle pulls through gets the session's expander, on the desktop
 * and on the phone. A target built without it only lists calendars and task
 * lists, or reads the access it confirmed, while an account is connected:
 * none of those expands an object.
 */
const root = join(__dirname, "..", "..", "..");
const FILES = [
  "apps/desktop/src/services/pim/pimRuntime.ts",
  "apps/desktop/src/services/pim/pimAccounts.ts",
  "apps/mobile/src/services/pim/pimService.ts",
  "apps/mobile/src/services/accountPassword.ts",
];

describe("the CalDAV expander in both shells", () => {
  it("is given to every target a cycle pulls through; a target without it only lists", () => {
    const withExpander: string[] = [];
    for (const file of FILES) {
      const text = readFileSync(join(root, file), "utf8");
      for (const line of text.split("\n").filter((l) => l.includes("CalDavPimTarget("))) {
        const where = `${file}: ${line.trim().slice(0, 90)}`;
        if (/expander: (targets\.)?sharedCalDavExpander\(\)/.test(line)) {
          withExpander.push(file);
          continue;
        }
        // Without the expander: listing on the spot, or a name used only to list and to read the confirmed access.
        if (/\)\.listCalendars\(\)/.test(line)) continue;
        const name = /const (\w+) = new /.exec(line)?.[1];
        expect(name, where).toBeTruthy();
        // Within the function it is built in: up to the next line that closes a top-level block.
        const from = text.indexOf(line);
        const end = text.indexOf("\n}", from);
        const body = text.slice(from, end < 0 ? undefined : end);
        const uses = [...body.matchAll(new RegExp(`\\b${name}\\b(\\??\\.\\w+)?`, "g"))].map((m) => m[1] ?? "").filter((u) => u !== "");
        expect(uses.every((u) => /^\??\.(listCalendars|listTaskLists|confirmedAccess)$/.test(u)), `${where}: ${uses.join(" ")}`).toBe(true);
      }
    }
    expect(withExpander.sort()).toEqual(["apps/desktop/src/services/pim/pimRuntime.ts", "apps/mobile/src/services/pim/pimService.ts"]);
  });
});

describe("the shells' worker builds", () => {
  // Without it a worker carried the whole package entry it imported from: the
  // CalDAV expansion worker 607 KB instead of 256 KB, the editor's scan 493 KB
  // instead of 216 KB, the key derivation 482 KB instead of 30 KB (2026-12-28).
  it("resolve a named import of a package entry to its module, as the page does", () => {
    for (const shell of ["apps/desktop", "apps/mobile"]) {
      const config = readFileSync(join(root, shell, "vite.config.ts"), "utf8");
      expect(/worker:\s*\{[^}]*plugins:\s*\(\)\s*=>\s*\[packageBarrels\(\),/.test(config), shell).toBe(true);
    }
  });
});
