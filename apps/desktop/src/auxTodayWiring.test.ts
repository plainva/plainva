import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The second window offers on "Today" what the central window offers (c5 review, rounds 1 and 2): a deletion goes
 * through the window's own cascade host — without one a request waited for ever — and "New event" stands only with a
 * calendar account. SOURCE assertions, like the anchor wiring's: AuxApp and AuxPane are joined by a few lines, and
 * mounting a second window's whole shell in jsdom would test that machinery rather than the wiring.
 */
const read = (rel: string) => readFileSync(join(__dirname, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

describe("Today in a second window", () => {
  it("mounts the cascade host every delete entry point of the window asks", () => {
    expect(read("AuxApp.tsx")).toMatch(/<CascadeDeleteHost\s+onDeleted=/);
  });

  it("offers \"New event\" only with a calendar account, as the central window", () => {
    const pane = read("components/AuxPane.tsx");
    expect(pane).toMatch(/useCloudServices\(/);
    expect(pane).toMatch(/onNewEvent=\{cloudServices\.calendar \?/);
    expect(read("AppShell.tsx")).toMatch(/onNewEvent=\{cloudServices\.calendar \? newEventOnDay : undefined\}/);
  });
});
