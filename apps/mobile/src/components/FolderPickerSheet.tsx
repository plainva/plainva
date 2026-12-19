import { useEffect, useState } from "react";
import { SheetGrip } from "./SheetGrip";
import { useTranslation } from "react-i18next";
import { ChevronRight, CornerLeftUp, Folder } from "lucide-react";
import { vaultOps, type MobileVault } from "../services/vaultService";
import { Button, ICON } from "@plainva/ui";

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
  const [path, setPath] = useState("");
  // The rows belong to the folder they were listed for. Shown under the next
  // one while it loads, a quick second tap joined a name of the old level to
  // the new path, and "Use this folder" picked a folder that does not exist
  // (finding 2026-12-19, the desktop picker's class).
  const [listed, setListed] = useState<{ path: string; folders: string[] } | null>(null);
  const folders = listed?.path === path ? listed.folders : null;

  useEffect(() => {
    let stale = false;
    void vaultOps.listFolder(vault, path).then((l) => {
      if (!stale) setListed({ path, folders: l.folders.filter((x) => { const next = path ? `${path}/${x.name}` : x.name; return next !== excludePrefix && !next.startsWith(`${excludePrefix}/`); }).map((x) => x.name) });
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
        {folders === null && <p className="m-hint">{t("common.loading")}</p>}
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
