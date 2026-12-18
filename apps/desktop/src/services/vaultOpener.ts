import { invoke } from "@tauri-apps/api/core";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Open or reveal an item of the vault in the operating system — the one place
 * that hands a vault path to `plugin-opener` (guard
 * `vaultFilesystemGuard.test.ts`).
 *
 * The opener goes through the Windows Shell, which reads a name that ends in a
 * dot or a space as the name without them: `a.md.` would open, or show, its
 * neighbour `a.md`. Such an item is refused before the opener is asked
 * (`checked_shell_reads_another_item`, the same rule as the trash in
 * `checked_fs.rs`); on Linux and macOS it is an ordinary name and opens.
 */
export class VaultItemNotOpenable extends Error {
  constructor(readonly relPath: string) {
    super(`the system cannot open ${relPath} safely: its name ends in a dot or a space`);
    this.name = "VaultItemNotOpenable";
  }
}

/** Fails closed: an answer that is not `false` counts as "reads another item". */
async function refuseAnotherItem(relPath: string): Promise<void> {
  const answer = await invoke<unknown>("checked_shell_reads_another_item", { relPath }).catch(() => true);
  if (answer !== false) throw new VaultItemNotOpenable(relPath);
}

export async function openVaultItem(vaultPath: string, relPath: string): Promise<void> {
  await refuseAnotherItem(relPath);
  const { openPath } = await loadPart(() => import("@tauri-apps/plugin-opener"));
  await openPath(`${vaultPath}/${relPath}`);
}

export async function revealVaultItem(vaultPath: string, relPath: string): Promise<void> {
  await refuseAnotherItem(relPath);
  const { revealItemInDir } = await loadPart(() => import("@tauri-apps/plugin-opener"));
  await revealItemInDir(`${vaultPath}/${relPath}`);
}
