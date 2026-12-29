import React, { useCallback, useEffect, useRef, useState } from "react";
import { Folder, FolderPlus, CornerLeftUp, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ICON, Modal, useDiscardGuard } from "@plainva/ui";
import { Button } from "@plainva/ui";
import { cloudFolderName, errorText } from "@plainva/ui";

/**
 * Provider-agnostic remote-folder picker for the sync settings (2026-07-06):
 * Google Drive / OneDrive / Dropbox / S3 get the same "browse instead of
 * typing" flow WebDAV always had. The provider specifics live entirely in the
 * injected `listFolders` (the core adapters' ISyncTarget.listFolders); the
 * modal only walks names level by level. Click descends, the footer button
 * picks the CURRENT folder ("a/b/c" — no leading slash; the caller formats
 * provider-style).
 */
interface SyncFolderPickerModalProps {
  /** Child folder NAMES one level below `path` ("" = root). */
  listFolders: (path: string) => Promise<string[]>;
  /** Display label of the root level (bucket name, "OneDrive", …). */
  rootLabel: string;
  /** Whether the root itself is a valid pick (S3: empty prefix = bucket root). */
  allowRoot?: boolean;
  /**
   * The default folder an empty pick binds (Drive, OneDrive, Dropbox:
   * `defaultCloudFolderName`): at the root the confirm button names it and
   * hands on the empty folder, as an earlier version bound it (review of
   * 2026-12-24, F-1). Never together with `allowRoot`.
   */
  rootDefault?: string;
  /**
   * Optional "new folder" row (2026-07-13): creates `path` at the current level
   * (the core adapters' ISyncTarget.createFolder) and descends into it, so the
   * fresh folder is the selection. The create-online-vault flow relies on it.
   */
  createFolder?: (path: string) => Promise<void>;
  onSelect: (path: string) => void;
  onCancel: () => void;
  /** Dialog title; defaults to the sync wording ("Select Vault Folder"). */
  title?: string;
  /**
   * What is being listed (the vault's path, …). Only a change of it starts the
   * browsing again at the root — never a new `listFolders` function: callers
   * build that inline on every render.
   */
  sourceKey?: string;
  /**
   * What a level that cannot be listed says. A cloud picker keeps the
   * provider's reason (the default); a picker of the vault or the device
   * passes `folderListFailureText`, one sentence in both shells, the reason
   * in the diagnostics log (review of 2026-12-20, F2).
   */
  listErrorText?: (err: unknown) => string;
}

export const SyncFolderPickerModal: React.FC<SyncFolderPickerModalProps> = ({
  listFolders,
  rootLabel,
  allowRoot = false,
  rootDefault,
  createFolder,
  onSelect,
  onCancel,
  title,
  sourceKey,
  listErrorText = errorText,
}) => {
  const { t } = useTranslation();
  const [segments, setSegments] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  // A new folder's name typed and not yet created is asked about (finding 2026-10-22).
  const cancel = useDiscardGuard(newName.trim() !== "", onCancel);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // The folder walked into survives the parent rendering again (finding
  // 2026-12-19: SettingsModal passes a new `listFolders` on every render, the
  // reload of the root it caused took the person back to the root, and "Use
  // this folder" then picked the vault root, silently). The function is read
  // through a ref; what counts as a new source is `sourceKey`.
  const listRef = useRef(listFolders);
  const errorTextRef = useRef(listErrorText);
  useEffect(() => {
    listRef.current = listFolders;
    errorTextRef.current = listErrorText;
  });
  // Only the latest listing asked for may land: a slow answer for the root
  // that comes after the person walked into a folder takes nothing back.
  const latest = useRef(0);

  const load = useCallback(async (next: string[]) => {
    const mine = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const names = await listRef.current(next.join("/"));
      if (mine !== latest.current) return;
      setFolders(names);
      setSegments(next);
    } catch (e) {
      // The folder that could not be read is where the person stands, as on
      // the phone: the path names it, and "Up" leads back to its parent
      // (review of 2026-12-20, F1). Before, the list went and only "Cancel"
      // was left.
      if (mine !== latest.current) return;
      setError(errorTextRef.current(e));
      setFolders([]);
      setSegments(next);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load([]);
  }, [load, sourceKey]);

  // Never both (second review of 2026-12-24, F-E): the root of an account
  // with a default folder is that folder, not a root of its own. Said where
  // it shows, and the default folder wins, so the root binds what it names.
  useEffect(() => {
    if (allowRoot && rootDefault !== undefined) console.error("[%s] allowRoot and rootDefault never go together; the root is the default folder", "SyncFolderPickerModal");
  }, [allowRoot, rootDefault]);

  const currentPath = segments.join("/");
  const atRootDefault = rootDefault !== undefined && segments.length === 0;
  // The default folder itself, picked at the root by its name, is handed on
  // as the button at the root hands it (""), as on the phone's sheet (review
  // of 2026-12-24, condition b).
  const handedOn = rootDefault !== undefined && currentPath === rootDefault ? "" : currentPath;
  const canUse = !loading && !error && (allowRoot || atRootDefault || segments.length > 0);

  // "New folder" row (2026-07-13): create at the current level, then descend
  // into it — the fresh folder IS the selection the footer button confirms.
  const handleCreateFolder = async () => {
    if (!createFolder) return;
    // A name, never "." or ".." (the level itself or the one above; review
    // of 2026-12-28, F4) and never a chain of them.
    const name = cloudFolderName(newName);
    if (!name) return;
    if (folders.some((f) => f.toLowerCase() === name.toLowerCase())) {
      setCreateError(t("webDavPicker.folderExists"));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      await createFolder([...segments, name].join("/"));
      setNewName("");
      await load([...segments, name]);
    } catch (e) {
      setCreateError(errorText(e));
    } finally {
      setCreating(false);
    }
  };

  const rowStyle: React.CSSProperties = {
    padding: "var(--space-2)", borderBottom: "1px solid var(--border-color)", cursor: "pointer",
    display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-md)",
  };

  return (
    <Modal
      onClose={cancel}
      title={title ?? t("webDavPicker.title")}
      size="lg"
      footer={
        <>
          <Button onClick={cancel}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            icon={<Check size={ICON.ui} />}
            disabled={!canUse}
            onClick={() => onSelect(handedOn)}
          >
            {atRootDefault ? t("webDavPicker.useDefaultFolder", { name: rootDefault }) : t("webDavPicker.useFolder")}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", height: "min(52vh, 520px)" }}>
        {error && (
          <div style={{ padding: "var(--space-2)", background: "var(--error-bg)", color: "var(--error-text)", borderRadius: "var(--radius-sm)", fontSize: "var(--text-md)", overflowWrap: "anywhere" }}>
            {error}
          </div>
        )}

        <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)", wordBreak: "break-all", background: "var(--bg-secondary)", padding: "var(--space-2)", borderRadius: "var(--radius-sm)" }}>
          {rootLabel}
          {currentPath ? ` / ${currentPath}` : ""}
        </div>

        {loading && <div>{t("webDavPicker.loading")}</div>}

        {!loading && (
          <div style={{ border: "1px solid var(--border-color)", borderRadius: "var(--radius-sm)", background: "var(--bg-secondary)", overflowY: "auto", flex: 1 }}>
            {segments.length > 0 && (
              <div
                onClick={() => void load(segments.slice(0, -1))}
                className="pv-rowhover"
                style={rowStyle}
              >
                <CornerLeftUp size={ICON.ui} color="var(--text-muted)" />
                <span style={{ color: "var(--text-muted)" }}>{t("webDavPicker.goUp")}</span>
              </div>
            )}

            <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {folders.map((name) => (
                <li
                  key={name}
                  onClick={() => void load([...segments, name])}
                  className="pv-rowhover"
                  style={rowStyle}
                >
                  <Folder size={ICON.ui} color="var(--accent-color)" />
                  {name}
                </li>
              ))}
              {folders.length === 0 && !error && (
                <div style={{ padding: "var(--space-4)", color: "var(--text-muted)", textAlign: "center", fontSize: "var(--text-md)" }}>
                  {t("webDavPicker.emptyFolder")}
                </div>
              )}
            </ul>
          </div>
        )}

        {createFolder && !loading && !error && (
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <FolderPlus size={ICON.ui} color="var(--accent-color)" style={{ flexShrink: 0 }} />
              <input
                className="pv-field"
                style={{ flex: 1, minWidth: 0 }}
                placeholder={t("webDavPicker.newFolder")}
                value={newName}
                disabled={creating}
                onChange={(e) => {
                  // Names only — a slash would create a chain the descend below
                  // cannot follow level by level.
                  setNewName(e.target.value.replace(/[/\\]/g, ""));
                  setCreateError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateFolder();
                }}
              />
              <Button
                disabled={creating || cloudFolderName(newName).length === 0}
                onClick={() => void handleCreateFolder()}
              >
                {t("webDavPicker.createFolder")}
              </Button>
            </div>
            {createError && (
              <div style={{ marginTop: "4px", fontSize: "var(--text-sm)", color: "var(--error-text)", overflowWrap: "anywhere" }}>
                {createError}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
