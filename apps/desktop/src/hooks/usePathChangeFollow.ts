import { useEffect } from "react";
import { PATH_CHANGE_TABS_EVENT, type PathChangeDetail } from "../services/fileMoved";

/**
 * A window's tab strips follow every move, rename and removal that landed in
 * its vault, wherever it was asked for (issue #209): the central window, a
 * second full window and an auxiliary window alike. A moved path's tabs show
 * the new one; a removed path's tabs close, as in the window that deleted it.
 * A tab an editor claimed holds unsaved text: the editor carries it and
 * retargets the tab itself, or keeps it and says the file is gone.
 */
export function usePathChangeFollow(
  vaultPath: string | null,
  renameTabPrefix: (from: string, to: string, skip?: (path: string) => boolean) => void,
  closeTabsByPrefix: (prefix: string, keep?: (path: string) => boolean) => void,
): void {
  useEffect(() => {
    if (!vaultPath) return;
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<PathChangeDetail>).detail;
      if (!detail || detail.vaultPath !== vaultPath) return;
      const claimed = (path: string) => detail.claimed.has(path);
      if (detail.change.kind === "moved") renameTabPrefix(detail.change.from, detail.change.to, claimed);
      else closeTabsByPrefix(detail.change.path, claimed);
    };
    window.addEventListener(PATH_CHANGE_TABS_EVENT, onChange);
    return () => window.removeEventListener(PATH_CHANGE_TABS_EVENT, onChange);
  }, [vaultPath, renameTabPrefix, closeTabsByPrefix]);
}
