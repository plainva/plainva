import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CALIBRATED_NODE, runtimeRefusal } from "../scripts/perf/calibratedRuntime.js";

/**
 * The table budget measures under the runtime its weights were calibrated under (table seed 777756, 2026-12-09: the
 * gate ran under Node 22 against weights calibrated under Node 24, and a table at its edge ran out of memory there).
 */
describe("the table budget's runtime", () => {
  it("is one number, the major version of the calibration", () => {
    expect.hasAssertions();
    expect(readFileSync(new URL("../scripts/perf/table-budget.node-version", import.meta.url), "utf8")).toMatch(/^\d+\n$/);
    expect(Number.isInteger(CALIBRATED_NODE)).toBe(true);
  });

  it("is refused under another major version and taken under the calibrated one, whatever its minor", () => {
    expect.hasAssertions();
    expect(runtimeRefusal("24.22.3", 24)).toBeNull();
    expect(runtimeRefusal("24.0.0", 24)).toBeNull();
    expect(runtimeRefusal("22.23.5", 24)).toMatch(/calibrated under Node 24; this is Node 22\.23\.5/);
    expect(runtimeRefusal("25.1.0", 24)).not.toBeNull();
  });

  it("is what the gate runs: the search refuses to measure under another runtime unless asked to compare", async () => {
    expect.hasAssertions();
    const { runTableBudget } = await import("../scripts/perf/table-budget.js");
    const other = CALIBRATED_NODE + 1;
    const real = process.versions.node;
    Object.defineProperty(process.versions, "node", { value: `${other}.0.0`, configurable: true });
    const before = process.exitCode;
    const said: string[] = [];
    const error = console.error;
    console.error = (message: string) => void said.push(String(message));
    try {
      await runTableBudget(["--hunt", "1"]);
      expect(process.exitCode).toBe(2);
      expect(said.join("\n")).toMatch(`calibrated under Node ${CALIBRATED_NODE}`);
    } finally {
      console.error = error;
      process.exitCode = before;
      Object.defineProperty(process.versions, "node", { value: real, configurable: true });
    }
  });
});
