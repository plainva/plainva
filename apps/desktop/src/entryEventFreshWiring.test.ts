import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The desktop wires the mark of fresh files (`createFilesFreshness`, packages/ui `filesFreshness.ts`) into one load
 * of a vault (second review of anker-wanduhr-je-geraet, N10). The mark and `underFilesFreshness` are tested on their
 * own (services/pim/entryEventFreshFiles.test.ts); a load of VaultContext is not mounted in a test, so this pins the
 * wiring at its source: without any one of these lines the write-back of entries writes right after the open again,
 * and no other test turns red. It reads text only: it shows that the lines are there and where, not what they do (third
 * review, F5; mutants that add a call beside them pass it). The run test comes with the follow-up strand that lifts the
 * sync setup out of `loadVault` into a service (`abgleich-start-als-dienst`).
 */
const source = readFileSync(path.join(__dirname, "contexts/VaultContext.tsx"), "utf8");
const pimRuntime = readFileSync(path.join(__dirname, "services/pim/pimRuntime.ts"), "utf8");

/** The text of VaultContext from `from` to the next `until`. */
function between(from: string, until: string): string {
  const start = source.indexOf(from);
  expect(start, `missing: ${from}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(until, start + from.length);
  return source.slice(start, end < 0 ? undefined : end);
}

describe("VaultContext wires the mark of fresh files into a load", () => {
  it("one mark per load, whose held-back run is the task hook", () => {
    expect.hasAssertions();
    expect(source.match(/createFilesFreshness\(/g)).toHaveLength(1);
    expect(source).toContain("const filesFresh = createFilesFreshness({ onReady: () => void runTaskSyncNow() });");
  });

  it("the write-back runs under it and passes on what it says", () => {
    expect.hasAssertions();
    expect(source.match(/runEntryEventSync\(/g)).toHaveLength(1);
    const run = between("const ev = await underFilesFreshness(filesFresh, (mayWrite) =>", "\n          );");
    expect(run).toMatch(/runEntryEventSync\(\{[\s\S]*\n\s+mayWrite,\n/);
  });

  it("each file worker is announced and reports its cycles", () => {
    expect.hasAssertions();
    expect(between("const startEncryptedWorkspace = async", "const { perfMeasure }")).toContain("filesFresh.expectFiles();");
    expect(between("const startPlainWorker = async (): Promise<SyncWorker | null> => {", "// The queue and the per-file records")).toContain("filesFresh.expectFiles();");
    expect(source).toContain("filesFresh.fileWorker(worker);");
    expect(source).toContain("filesFresh.fileWorker(fileWorker);");
    expect(source.match(/filesFresh\.fileWorker\(/g)).toHaveLength(2);
  });

  it("a worker that waits for the gate or for the folder's verdict is announced before the load settles (N12)", () => {
    expect.hasAssertions();
    const gate = between("if (deferWorkspaceReconcile || !syncGate.freeNow() || vaultSyncTaken(path)) {", "void syncGate.stoppable(");
    expect(gate).toContain("filesFresh.expectFiles();");
    const held = between("const fact = remoteFact!;", "heldStart = () =>");
    expect(held).toContain("filesFresh.expectFiles();");
    // A folder held for good has no file sync to wait for.
    expect(between("onHeld: (verdict) => {", "},")).toContain("filesFresh.noFiles();");
    // Settled after the setup, and only there.
    expect(source.match(/filesFresh\.settle\(\)/g)).toHaveLength(1);
    const settle = source.indexOf("filesFresh.settle();");
    expect(settle).toBeGreaterThan(source.indexOf("console.error(\"Failed to start SyncWorker\", e);"));
    expect(settle).toBeGreaterThan(source.indexOf("heldStart = () =>"));
  });

  it("a wake from sleep sets it waiting again, through the PIM worker's return", () => {
    expect.hasAssertions();
    expect(source).toContain("onResume: () => filesFresh.lapse() });");
    expect(pimRuntime).toContain("...(opts.onResume ? { onResume: opts.onResume } : {}),");
  });
});
