import { getPlatformServices, PersonalDesignSync, personalDesignScope, type ISettingsStore } from "@plainva/ui";
import { getMobileSettings, updateMobileSettings } from "./mobileSettings";
import { getActiveVaultEntry } from "./vaultRegistry";
import { vaultEntryName } from "./vaultEntryName";
import { loadPart } from "@plainva/ui/partLoad";

export async function mobilePersonalDesign(vaultId: string, memberId: string | null = null, label = vaultId, store?: ISettingsStore): Promise<PersonalDesignSync> {
  return new PersonalDesignSync(store ?? await getPlatformServices().loadSettings(), personalDesignScope(vaultId, memberId), label,
    async () => getMobileSettings().customTheme, async design => { await updateMobileSettings({ customTheme: design }); });
}

export async function mobilePersonalDesignForEditor(): Promise<PersonalDesignSync> {
  const vault = await getActiveVaultEntry();
  const { loadMobileWorkspaceRuntime, getMobileWorkspaceStatus } = await loadPart(() => import("./mobileWorkspaceSecurity"));
  const runtime = await loadMobileWorkspaceRuntime(vault.id);
  if (!runtime && await getMobileWorkspaceStatus(vault.id)) throw new Error("workspace-locked");
  // Named as the app shows the vault, the same rule as the desktop's.
  return mobilePersonalDesign(vault.id, runtime?.memberId ?? null, vaultEntryName(vault.name));
}
