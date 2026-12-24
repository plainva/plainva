import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CornerLeftUp, File as FileIcon, Folder } from "lucide-react";
import { Banner, ICON, folderListFailureText } from "@plainva/ui";
import { SheetGrip } from "./SheetGrip";
import type { MobileVault } from "../services/vaultService";

/**
 * Picking a file to attach to a message (S28).
 *
 * On a phone the vault IS the filesystem the user can reach — there is no
 * desktop file dialog, and everything that arrives on the device (a saved
 * attachment, a photo inserted into a note) already lands there. So the picker
 * browses the vault rather than asking the platform for an arbitrary path.
 *
 * Unlike the folder and template pickers it lists EVERY file, not just `.md`:
 * the whole point is attaching the PDF or the image.
 */
export function AttachPickSheet({
  vault,
  onPick,
  onClose,
}: {
  vault: MobileVault;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // The place and the rows belong to the vault they were taken in (review of
  // 2026-12-21, B5, as in `FolderPickerSheet`): after a switch, a file of the
  // old vault's list handed its path to the new vault. By its id: the vault
  // object may be built anew on a render; every vault the app builds has one.
  const [at, setAt] = useState<{ vaultId: string | undefined; path: string }>({ vaultId: vault.vaultId, path: "" });
  const path = at.vaultId === vault.vaultId ? at.path : "";
  const setPath = (next: string) => setAt({ vaultId: vault.vaultId, path: next });
  // The rows belong to the folder they were listed for (finding 2026-12-19, the
  // folder pickers' class): shown under the next one while it loads, a quick
  // second tap joined a folder of the old level to the new path, and a file of
  // the old level was offered under the new one.
  type Listing = { folders: string[]; files: Array<{ name: string; path: string }> };
  const [listed, setListed] = useState<{ vaultId: string | undefined; path: string; listing: Listing | null; error: string | null } | null>(null);
  const shown = listed?.path === path && listed.vaultId === vault.vaultId ? listed : null;
  const folders = shown?.listing?.folders ?? [];
  const files = shown?.listing?.files ?? [];

  useEffect(() => {
    let stale = false;
    const vaultId = vault.vaultId;
    vault.files
      .listDir(path)
      .then((entries) => {
        if (stale) return;
        setListed({
          vaultId,
          path,
          error: null,
          listing: {
            folders: entries
              .filter((e) => e.isDirectory && !e.name.startsWith("."))
              .map((e) => e.name)
              .sort(),
            files: entries
              .filter((e) => !e.isDirectory && !e.name.startsWith("."))
              .map((e) => ({ name: e.name, path: e.path }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          },
        });
      })
      .catch((e: unknown) => {
        if (!stale) setListed({ vaultId, path, listing: null, error: folderListFailureText(e) });
      });
    return () => {
      stale = true;
    };
  }, [vault, path]);

  return (
    <div className="m-sheet-backdrop m-sheet-backdrop--dialog" onClick={onClose}>
      <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
        <SheetGrip onClose={onClose} />
        <p className="m-sheet-title">{t("mail.attachFile")}</p>
        <p className="m-hint">/{path}</p>
        {path && (
          <button className="m-row" onClick={() => setPath(path.split("/").slice(0, -1).join("/"))} type="button">
            <CornerLeftUp size={ICON.head} />
            <span>{t("webDavPicker.goUp")}</span>
          </button>
        )}
        {shown === null && <p className="m-hint">{t("common.loading")}</p>}
        {shown?.error && <Banner kind="error" rounded>{shown.error}</Banner>}
        {shown?.listing && folders.length === 0 && files.length === 0 && (
          <p className="m-hint">{t("webDavPicker.emptyFolder")}</p>
        )}
        {folders.map((name) => (
          <button
            className="m-row"
            key={`d:${name}`}
            onClick={() => setPath(path ? `${path}/${name}` : name)}
            type="button"
          >
            <Folder className="m-accent" size={ICON.head} />
            <span>{name}</span>
          </button>
        ))}
        {files.map((f) => (
          <button className="m-row" key={f.path} onClick={() => onPick(f.path)} type="button">
            <FileIcon size={ICON.head} />
            <span>{f.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
