import { useEffect, useState } from "react";
import { SheetGrip } from "./SheetGrip";
import { useSheetGuard } from "../hooks/useSheetGuard";
import { useTranslation } from "react-i18next";
import { ChevronRight, CornerLeftUp, Folder, FolderPlus } from "lucide-react";
import { Banner, Button, ICON, TextInput } from "@plainva/ui";
import { cloudFolderName, errorText, useStableHandler } from "@plainva/ui";

/**
 * The folder name a typed text stands for. Names only - a slash would create a
 * chain the level-by-level descend cannot follow. It is taken out when the
 * name is USED, not on every key press: a field whose value is rewritten under
 * the keyboard loses a composition in progress (Japanese, Chinese, Korean)
 * the moment the rewrite changes anything.
 */
export function folderNameOf(typed: string): string {
  // Never "." or ".." either (review of 2026-12-28, F4): one rule with the desktop's picker.
  return cloudFolderName(typed);
}

/**
 * Cloud folder picker (#10): level-by-level navigation over a provider's remote
 * folders at connect time — the mobile sibling of the desktop sync folder
 * picker. Fed by a `listFolders(path)` built from the fresh credentials
 * (Drive/OneDrive/Dropbox after OAuth, S3 from the form). A level is listed
 * when the sheet opens and when it moves to another level, not when its
 * parent renders: `listFolders` is read when a level is listed, so a caller
 * that builds it anew on every render no longer lists the level again on
 * every render (review of 2026-12-20, F4). So a sheet must not outlive its
 * source: every caller mounts it per source (review of 2026-12-21) — the
 * connection run (`PendingConnectFolderPick`), the vault and provider of an
 * account page, or one connect form behind the sheet (`AddVaultScreen`).
 */
export function CloudFolderPickerSheet({
  title,
  listFolders,
  createFolder,
  onPick,
  onClose,
  allowRoot = false,
  rootDefault,
}: {
  title: string;
  listFolders: (path: string) => Promise<string[]>;
  /**
   * Optional "new folder" row (2026-07-13): creates the folder at the current
   * level and descends into it — the create-online-vault flow relies on it.
   */
  createFolder?: (path: string) => Promise<void>;
  onPick: (path: string) => void;
  onClose: () => void;
  /**
   * Whether the root itself is a valid pick, as on the desktop's
   * `SyncFolderPickerModal`: an S3 bucket root (empty prefix), or the connect
   * form's "browse" (`OnlineVaultSetup` there). An account's files never go to
   * the root of a OneDrive or Dropbox unseen (review of 2026-12-21, B4);
   * their root offers the default folder instead (`rootDefault`).
   */
  allowRoot?: boolean;
  /**
   * The default folder an empty pick binds (Drive, OneDrive, Dropbox:
   * `defaultCloudFolderName`): at the root the confirm button names it and
   * hands on the empty folder, as an earlier version bound it, as on the
   * desktop's picker (review of 2026-12-24, F-1). Never together with
   * `allowRoot`.
   */
  rootDefault?: string;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");
  // The rows belong to the folder they were listed for: under the next one
  // while it loads, a quick second tap would join a name of the old level to
  // the new path (finding 2026-12-19).
  const [listed, setListed] = useState<{ path: string; folders: string[] } | null>(null);
  // The newest lister, without listing again whenever a parent passes a new
  // function (review of 2026-12-20, F4): the listing follows the path only.
  const listing = useStableHandler(listFolders);
  const folders = listed?.path === path ? listed.folders : [];
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  // Typed and not yet saved is asked about (finding 2026-10-22).
  const close = useSheetGuard("cloud-folder-name", newName.trim() !== "", onClose);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const handleCreateFolder = async () => {
    if (!createFolder) return;
    const name = folderNameOf(newName);
    if (!name) return;
    if (folders.some((f) => f.toLowerCase() === name.toLowerCase())) {
      setCreateError(t("webDavPicker.folderExists"));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const next = path ? `${path}/${name}` : name;
      await createFolder(next);
      setNewName("");
      setPath(next); // descend: the fresh folder is the selection
    } catch (e) {
      setCreateError(errorText(e));
    } finally {
      setCreating(false);
    }
  };

  useEffect(() => {
    let stale = false;
    setLoading(true);
    setError(null);
    void listing(path)
      .then((l) => { if (!stale) setListed({ path, folders: l }); })
      .catch((e) => { if (!stale) setError(errorText(e)); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [path, listing]);
  // "Use this folder" only for a level whose listing came through, as on the
  // desktop (review of 2026-12-20, F1): picking a folder that could not be
  // read, or one whose listing is still on its way, connects to a folder
  // nobody has seen.
  // Never both (second review of 2026-12-24, F-E): the root of an account
  // with a default folder is that folder, not a root of its own. Said where
  // it shows, and the default folder wins, so the root binds what it names.
  useEffect(() => {
    if (allowRoot && rootDefault !== undefined) console.error("[%s] allowRoot and rootDefault never go together; the root is the default folder", "CloudFolderPickerSheet");
  }, [allowRoot, rootDefault]);
  const atRootDefault = rootDefault !== undefined && path === "";
  // The default folder itself, picked at the root by its name, is handed on
  // as the button at the root hands it (""), so both are stored alike and an
  // earlier vault's empty folder is never told apart from it (review of
  // 2026-12-24, condition b).
  const handedOn = rootDefault !== undefined && path === rootDefault ? "" : path;
  const usable = !loading && !error && listed?.path === path && (allowRoot || atRootDefault || path !== "");

  return (
    <div className="m-sheet-backdrop m-sheet-backdrop--dialog" onClick={close}>
      <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
        <SheetGrip onClose={close} />
        <p className="m-sheet-title">{title}</p>
        <p className="m-hint">/{path}</p>
        {path && (
          <button className="m-row" onClick={() => setPath(path.split("/").slice(0, -1).join("/"))}>
            <CornerLeftUp size={ICON.head} />
            <span>{t("webDavPicker.goUp")}</span>
          </button>
        )}
        {error && <Banner kind="error" rounded>{error}</Banner>}
        {loading && <p className="m-hint">{t("common.loading")}</p>}
        {!loading && !error && folders.length === 0 && (
          <p className="m-hint">{t("webDavPicker.emptyFolder")}</p>
        )}
        {folders.map((name) => (
          <button className="m-row" key={name} onClick={() => setPath(path ? `${path}/${name}` : name)}>
            <Folder className="m-accent" size={ICON.head} />
            <span>{name}</span>
            <ChevronRight className="m-chevron" size={ICON.head} />
          </button>
        ))}
        {createFolder && !loading && !error && (
          <>
            <div className="m-sheet-inputrow" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <FolderPlus className="m-accent" size={ICON.head} style={{ flexShrink: 0 }} />
              <TextInput
                data-testid="cloud-folder-new-name"
                style={{ flex: 1, minWidth: 0 }}
                placeholder={t("webDavPicker.newFolder")}
                value={newName}
                disabled={creating}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateFolder();
                }}
              />
              <Button
                variant="primary"
                disabled={creating || folderNameOf(newName).length === 0}
                onClick={() => void handleCreateFolder()}
              >
                {t("webDavPicker.createFolder")}
              </Button>
            </div>
            {createError && <Banner kind="error" rounded>{createError}</Banner>}
          </>
        )}
        <div className="m-btnrow">
          <Button variant="ghost" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={!usable} onClick={() => onPick(handedOn)}>
            {atRootDefault ? t("webDavPicker.useDefaultFolder", { name: rootDefault }) : t("webDavPicker.useFolder")}
          </Button>
        </div>
      </div>
    </div>
  );
}
