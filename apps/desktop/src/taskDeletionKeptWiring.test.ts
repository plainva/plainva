import { describe, expect, it } from "vitest";
import { code } from "@plainva/ui/testing/sourceFacts";

/**
 * `aufgaben-loeschung-ueber-neustart`: a confirmed deletion whose window has
 * closed is kept on the device only if the shell hands the deletion module the
 * vault's own PIM data. Both shells wire it in the one place they start the
 * module, bound to the vault it is started for: an order is kept in the
 * vault it was confirmed in and carried out by that vault's reconcile alone.
 */
const SHELLS: Array<{ rel: string; cache: string; vault: string }> = [
  { rel: "apps/desktop/src/contexts/VaultContext.tsx", cache: "pimRuntime.cache", vault: "path" },
  { rel: "apps/mobile/src/services/pim/taskSyncRuntime.ts", cache: "w.cache", vault: "w.vault.vaultId" },
];

describe("both shells keep a confirmed task deletion over the end of the session", () => {
  it.each(SHELLS)("$rel keeps it in the vault's PIM data, bound to the vault", ({ rel, cache, vault }) => {
    const file = code(rel);
    const starts = file.callsOf("initTaskDeletion");
    expect(starts, `one start of the deletion module — ${file.where}`).toHaveLength(1);
    const deps = file.within(starts);
    const record = deps.propertiesOf("recordArmed");
    expect(record, `recordArmed is wired — ${file.where}`).toHaveLength(1);
    const kept = deps.within(record).callsOf("recordConfirmedTaskDeletions");
    expect(kept.map((c) => c.args[0]?.getText()), `into ${cache}`).toEqual([cache]);
    const bound = deps.propertiesOf("vault");
    expect(bound.map((p) => p.value.getText()), `bound to ${vault}`).toEqual([vault]);
  });
});
