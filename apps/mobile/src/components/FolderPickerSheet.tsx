import { useEffect, useState } from "react";
import { SheetGrip } from "./SheetGrip";
import { useTranslation } from "react-i18next";
import { ChevronRight, CornerLeftUp, Folder } from "lucide-react";
import { vaultOps, type MobileVault } from "../services/vaultService";
import { Banner, Button, ICON, folderListFailureText } from "@plainva/ui";

/**
 * Vault-internal folder picker (R3.3): level-by-level navigation over the
 * live folder listing — the mobile sibling of the desktop folder picker.
 * Used by the path settings (P6) and the .base source editor (P7).
 */
export function FolderPickerSheet({
  vault,
  title,
  onPick,
  onClose,
  excludePrefix,
}: {
  vault: MobileVault;
  title: string;
  onPick: (path: string) => void;
  onClose: () => void;
  excludePrefix?: string;
}) {
  const { t } = useTranslation();
  // The path belongs to the vault it was walked in (review of 2026-12-20): a
  // vault switched while the sheet is open is listed from its root, never at
  // a path of the old vault; the rows below wait for that listing.
  // By its id: the vault object may be built anew on a render. Every vault
  // the app builds has one (`MobileVault.vaultId` is required); an object
  // without it is no vault, and its switch would go unseen.
  const [at, setAt] = useState<{ vaultId: string | undefined; path: string }>({ vaultId: vault.vaultId, path: "" });
  const path = at.vaultId === vault.vaultId ? at.path : "";
  const setPath = (next: string) => setAt({ vaultId: vault.vaultId, path: next });
  // The rows belong to the folder they were listed for. Shown under the next
  // one while it loads, a quick second tap joined a name of the old level to
  // the new path, and "Use this folder" picked a folder that does not exist
  // (finding 2026-12-19, the desktop picker's class).
  // A listing that fails says so, as in the cloud picker; before, the sheet
  // showed "Loading..." for good and the rejection went unhandled.
  // And to the vault they were listed in: after a switch both paths are "",
  // and the old vault's root rows stood under the new one until its listing
  // came (review of 2026-12-21).
  const [listed, setListed] = useState<{ vaultId: string | undefined; path: string; folders: string[] | null; error: string | null } | null>(null);
  const shown = listed?.path === path && listed.vaultId === vault.vaultId ? listed : null;
  const folders = shown?.folders ?? null;

  useEffect(() => {
    let stale = false;
    const vaultId = vault.vaultId;
    vaultOps
      .listFolder(vault, path)
      .then((l) => {
        if (stale) return;
        const kept = l.folders
          .map((x) => x.name)
          .filter((name) => {
            if (excludePrefix === undefined) return true;
            const next = path ? `${path}/${name}` : name;
            return next !== excludePrefix && !next.startsWith(`${excludePrefix}/`);
          });
        setListed({ vaultId, path, folders: kept, error: null });
      })
      .catch((e: unknown) => {
        if (!stale) setListed({ vaultId, path, folders: null, error: folderListFailureText(e) });
      });
    return () => {
      stale = true;
    };
  }, [vault, path, excludePrefix]);

  return (
    <div className="m-sheet-backdrop m-sheet-backdrop--dialog" onClick={onClose}>
      <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
        <SheetGrip onClose={onClose} />
        <p className="m-sheet-title">{title}</p>
        <p className="m-hint">/{path}</p>
        {path && (
          <button
            className="m-row"
            onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}
          >
            <CornerLeftUp size={ICON.head} />
            <span>{t("webDavPicker.goUp")}</span>
          </button>
        )}
        {shown === null && <p className="m-hint">{t("common.loading")}</p>}
        {shown?.error && <Banner kind="error" rounded>{shown.error}</Banner>}
        {folders?.length === 0 && <p className="m-hint">{t("webDavPicker.emptyFolder")}</p>}
        {folders?.map((name) => (
          <button
            className="m-row"
            key={name}
            onClick={() => setPath(path ? `${path}/${name}` : name)}
          >
            <Folder className="m-accent" size={ICON.head} />
            <span>{name}</span>
            <ChevronRight className="m-chevron" size={ICON.head} />
          </button>
        ))}
        <div className="m-btnrow">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            // Only for a level whose listing came through, as on the desktop
            // (review of 2026-12-20, F1).
            disabled={!shown || shown.error !== null}
            onClick={() => {
              onPick(path);
              onClose();
            }}
          >
            {t("webDavPicker.useFolder")}
          </Button>
        </div>
      </div>
    </div>
  );
}
