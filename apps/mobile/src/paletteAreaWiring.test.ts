import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The phone's palette opens each area by its own tab (plan C5: "Open Today" on both shells; review of c5, round 1,
 * mutation R23: "Open Today" wired to the journal stayed green). A SOURCE assertion, like the anchor wiring's: the
 * command registry and `tapTab` have their own tests, the fault would live in the one line of App.tsx that joins
 * them, and mounting the whole app shell in jsdom to press a palette entry would test that machinery instead.
 */
const SRC = fileURLToPath(new URL(".", import.meta.url));
const app = readFileSync(join(SRC, "App.tsx"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the phone's palette opens each area by its own tab", () => {
  it("wires every open-<area> handler to the tab of that area", () => {
    const pairs = [...app.matchAll(/\bopen([A-Z][a-z]+):\s*openTab\("([a-z]+)"\)/g)].map(([, handler, tab]) => [handler.toLowerCase(), tab]);
    expect(pairs.map(([handler]) => handler)).toEqual(expect.arrayContaining(["today", "journal", "tasks", "calendar", "mail", "graph"]));
    for (const [handler, tab] of pairs) expect(tab, `open${handler} opens the tab "${tab}"`).toBe(handler);
  });
});
