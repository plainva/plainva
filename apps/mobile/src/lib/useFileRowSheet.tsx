import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { copyPhoneNoteLink } from "../services/noteLinkRoute";
import { CheckSquare, Database, FileText, Folder } from "lucide-react";
import { AreaBoundary, bookmarkKey, fileRowActions, ICON, isBaseConfigPath, isLargeDeletion, pickRowActions, toast, type RowActionSpec } from "@plainva/ui";
import { SheetGrip } from "../components/SheetGrip";
import { FolderPickerSheet } from "../components/FolderPickerSheet";
import { VersionsPanel } from "../components/VersionsPanel";
import type { SwipeAction } from "../components/SwipeRow";
import { countFolderFiles, countVaultFiles } from "./folderDeletion";
import { confirmDeleteFile } from "./deleteFile";
import { useLongPress } from "./useLongPress";
import { mConfirm, mPrompt } from "../services/mobileDialogs";
import { generateOverviewForFolder, overviewState, type FolderIndexState } from "../services/indexOverviews";
import { reportMoveFailure, vaultOps, type MobileVault } from "../services/vaultService";

/**
 * What a file, folder or database row can do on the phone — ONE place for
 * every list that shows such rows (plan Rückmeldungen 2026-10-24, E8).
 *
 * This lived inside the folder browser, which was the only list of vault rows.
 * The home screen's "Recent" and "Bookmarks" now open full lists of the same
 * rows, and a row there must answer a tap, a hold and a swipe exactly as it
 * does in the file list — otherwise the same note would be a different thing
 * depending on which list it is read from. So the browser's row grammar moved
 * here unchanged: the sheet a hold opens, the swipe subset, and the handlers
 * behind both. The entries themselves still come from the one shared list
 * (`fileRowActions`, Design-Runde E2) that the desktop's context menu reads.
 */

/**
 * What kind of row a vault path is: a note (`.md`), a database (`.base` and nothing else), a folder, or any other
 * file (a picture, a PDF, a CSV). Only a `.base` is ever opened as a database (review home-bookmark-chips-1,
 * 2026-12-07: a CSV opened as one had its view settings written over it); another file opens through the one router
 * (`openNote` → `routeVaultPath`) and carries a file's verbs: it can be deleted, never configured.
 */
export type FileRowKind = "note" | "folder" | "base" | "file";

export interface FileRowSheetTarget {
  path: string;
  title: string;
  isFolder?: boolean;
  isBase?: boolean;
  /** An attachment (picture, PDF, ...): opened by the list's own handler. */
  attachment?: { isImage: boolean };
  /** A file that is neither a note nor a database (kind "file"): opened through the router, never as a database. */
  isFile?: boolean;
  /**
   * A bookmark whose target is gone: nothing can be opened or done to it but leaving the list, so the sheet offers
   * only "Remove bookmark" — otherwise a dead bookmark could not be got rid of where it stands (Home's chips).
   */
  missing?: boolean;
}

export function fileRowKind(path: string, isFolder = false): FileRowKind {
  if (isFolder) return "folder";
  if (/\.md$/i.test(path)) return "note";
  return isBaseConfigPath(path) ? "base" : "file";
}

/** The kind a sheet target stands for, from its flags. */
function sheetKind(s: FileRowSheetTarget): FileRowKind {
  return s.isFolder ? "folder" : s.isBase ? "base" : s.isFile || s.attachment ? "file" : "note";
}

export function useFileRowSheet({
  vault,
  bump,
  onOpenNote,
  onOpenFolder,
  onOpenBase,
  onOpenAttachment,
  onSelectMany,
  onRemoveFromList,
}: {
  vault: MobileVault;
  bump: number;
  onOpenNote: (path: string) => void;
  onOpenFolder: (path: string) => void;
  /** Defaults to `onOpenNote`, whose router sends a database to its screen. */
  onOpenBase?: (path: string) => void;
  /** Lists that show attachments: what "Open" does for one. */
  onOpenAttachment?: (path: string, isImage: boolean) => void;
  /** The sheet's first entry where the list can select several (S22). */
  onSelectMany?: (path: string) => void;
  /** "Remove from list" for a list that is not the vault itself (Recent). */
  onRemoveFromList?: (path: string) => void;
}) {
  const { t } = useTranslation();
  const openBase = onOpenBase ?? onOpenNote;
  const [bookmarked, setBookmarked] = useState(new Set<string>());
  useEffect(() => {
    let alive = true;
    const read = () => void vaultOps.getBookmarks(vault).then((entries) => { if (alive) setBookmarked(new Set(entries.map(bookmarkKey))); }).catch(() => { if (alive) toast.error(t("sidebar.bookmarkSaveFailed")); });
    read(); window.addEventListener("m-bookmarks-changed", read);
    return () => { alive = false; window.removeEventListener("m-bookmarks-changed", read); };
  }, [vault, bump, t]);
  const [sheet, setSheet] = useState<FileRowSheetTarget | null>(null);
  const downOnBackdrop = useRef(false);
  // A press that began on the backdrop and ended elsewhere leaves no click, and the flag would stand (follow-up 7): a
  // sheet closed by Back and the next one opened by a hold would take the hold's release for a tap on its backdrop.
  // Each sheet starts with it down.
  useEffect(() => {
    downOnBackdrop.current = false;
  }, [sheet]);
  /**
   * Which overview action the open folder sheet offers — read when it opens,
   * not held for the whole listing: the answer is a file read per folder, and
   * a sheet is one folder. `null` while unknown and for a folder whose
   * index.md is the user's own, where nothing is offered at all.
   */
  const [sheetIndex, setSheetIndex] = useState<FolderIndexState | null>(null);
  /** The version history of a file (the desktop's "Version history…" on any file row). */
  const [history, setHistory] = useState<{ path: string; title: string } | null>(null);
  const [movePick, setMovePick] = useState<{ path: string; title: string; isFolder?: boolean } | null>(null);
  // S22: holding a row opens what that row can do — on EVERY kind of row.
  //
  // "One gesture, one meaning" was the stated rule, and in one and the same
  // list it was broken: holding a note began multi-select while holding a
  // folder or a database opened its sheet. Which of the two you got depended
  // on what you happened to be holding. Selecting several is now the sheet's
  // first entry, so it is named rather than guessed at, and the gesture means
  // the same thing everywhere.
  const press = useLongPress<{ path: string; title: string }>((x) => setSheet(x));
  const folderPress = useLongPress<{ path: string; title: string }>((x) =>
    setSheet({ ...x, isFolder: true }),
  );
  const filePress = useLongPress<{ path: string; title: string }>((x) => setSheet({ ...x, isFile: true }));
  const basePress = useLongPress<{ path: string; title: string }>((x) =>
    setSheet({ ...x, isBase: true }),
  );
  useEffect(() => {
    if (!sheet?.isFolder) return void setSheetIndex(null);
    let stale = false;
    setSheetIndex(null);
    void overviewState(vault, sheet.path).then((state) => {
      if (!stale) setSheetIndex(state);
    });
    return () => {
      stale = true;
    };
  }, [sheet, vault]);

  const renameFolder = (target: { path: string; title: string }) => {
    setSheet(null);
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("mobile.vaultRename"),
        message: t("mobile.renamePrompt"),
        initial: target.title,
      });
      const trimmed = value?.trim();
      if (cancelled || !trimmed || trimmed === target.title) return;
      await vaultOps.renameFolder(vault, target.path, trimmed).catch(reportMoveFailure);
    })();
  };

  const deleteFolder = (target: { path: string; title: string }) => {
    setSheet(null);
    void (async () => {
      // S4/E1: count first. A phone has no trash, so the number and the
      // sentence about what cannot be restored have to arrive BEFORE the tap —
      // afterwards there is nowhere to walk them back.
      const entries = await vault.files.listDir(target.path, true).catch(() => []);
      const count = countFolderFiles(entries);
      // An empty folder has nothing to lose, so it keeps the plain question —
      // a warning about unrecoverable files would be noise there.
      const ok = await mConfirm(
        count === 0
          ? {
              title: t("mobile.deleteFolder"),
              message: t("mobile.deleteFolderConfirm", { name: target.title }),
              danger: true,
              confirmLabel: t("common.delete"),
            }
          : {
              title: t("mobile.deleteFolderTitle", { name: target.title, count }),
              message: t("mobile.deleteFolderWarn"),
              danger: true,
              confirmLabel: t("mobile.deleteFilesAction", { count }),
            },
      );
      if (!ok) return;
      const total = await countVaultFiles(vault.queryService);
      if (isLargeDeletion(count, total)) {
        const sure = await mConfirm({
          title: t("dialogs.deleteLargeTitle"),
          message: t("dialogs.deleteLargeMsg", { count, total }),
          danger: true,
          confirmLabel: t("dialogs.deleteLargeConfirm"),
        });
        if (!sure) return;
      }
      try {
        await vaultOps.removeFolder(vault, target.path, { confirmed: true });
      } catch (error) {
        // Said as every other deletion says it (F6 of release 0.9.0, review
        // 17.11.): it went to the diagnostics only, as an unhandled rejection.
        console.error("mobile folder delete failed", target.path, error);
        toast.error(t("dialogs.bulkErrorsMsg", { count: 1, names: target.title }));
        // Part of the folder may be gone: the index and the views look again.
        void vault.indexer?.indexVaultFull("folder delete failed in the app").catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed) */ });
        window.dispatchEvent(new CustomEvent("m-vault-changed"));
      }
    })();
  };

  // Browsable move target (2026-07-17): the FolderPickerSheet walks the live
  // file system, so freshly created EMPTY folders are valid destinations — the
  // old index-backed getAllFolders() list could never offer them.
  const startMove = (target: { path: string; title: string; isFolder?: boolean }) => {
    setSheet(null);
    setMovePick(target);
  };

  const duplicateNote = (target: { path: string; title: string }) => {
    setSheet(null);
    void vaultOps.duplicateNote(vault, target.path).then((copy) => onOpenNote(copy));
  };

  const bookmarkNote = (target: { path: string; title: string }, type: "file" | "folder" = "file") => {
    setSheet(null);
    void vaultOps.toggleBookmark(vault, target.path, type).catch(() => toast.error(t("sidebar.bookmarkSaveFailed")));
  };

  const renameNote = (target: { path: string; title: string }) => {
    setSheet(null);
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("mobile.vaultRename"),
        message: t("mobile.renamePrompt"),
        initial: target.title,
      });
      const trimmed = value?.trim();
      if (cancelled || !trimmed || trimmed === target.title) return;
      await vaultOps.rename(vault, target.path, trimmed).catch(reportMoveFailure);
    })();
  };

  const deleteNote = (target: { path: string; title: string }) => {
    setSheet(null);
    // Cascade-aware shared delete flow (plan Kaskadenloeschung): relation
    // targets get the cascade sheet, plain notes keep the slim confirm.
    void confirmDeleteFile(vault, target.path, target.title, t);
  };

  const removeFromList = onRemoveFromList
    ? (target: { path: string }) => {
        setSheet(null);
        onRemoveFromList(target.path);
      }
    : undefined;

  /**
   * What a row can do — the one list both shells read (Design-Runde E2). The
   * sheet shows all of it, the swipe its `swipe` subset, the desktop's context
   * menu the same entries in the same order. A base is a file with fewer
   * verbs; folders also keep their overview action.
   */
  const rowActionsFor = (target: { path: string; title: string }, kind: FileRowKind, index: FolderIndexState | null = null): RowActionSpec[] => {
    const closeThen = (fn: () => void) => () => {
      setSheet(null);
      fn();
    };
    if (kind === "folder") {
      // `index` is the sheet's own reading of the overview state (loaded when
      // it opens); the swipe passes none and offers no overview.
      return fileRowActions(t, {
        isFolder: true,
        bookmarked: bookmarked.has(bookmarkKey({ type: "folder", path: target.path })),
        bookmark: () => bookmarkNote(target, "folder"),
        rename: () => renameFolder(target),
        move: () => startMove({ ...target, isFolder: true }),
        overview: index !== null && index !== "manual" ? closeThen(() => void generateOverviewForFolder(vault, target.path)) : undefined,
        overviewExists: index === "managed",
        delete: () => deleteFolder(target),
      });
    }
    if (kind === "base" || kind === "file") {
      // A bookmarked database or file leaves the bookmarks the way a note does (Home's chips, 2026-12-07).
      const baseKey = bookmarkKey({ type: "file", path: target.path });
      return fileRowActions(t, {
        ...(bookmarked.has(baseKey) ? { bookmarked: true, bookmark: () => bookmarkNote(target) } : {}),
        versionHistory: closeThen(() => setHistory({ path: target.path, title: target.title })),
        copyLink: closeThen(() => void copyPhoneNoteLink(target.path)),
        removeFromList: removeFromList && (() => removeFromList(target)),
        delete: closeThen(() => void confirmDeleteFile(vault, target.path, target.title, t)),
      });
    }
    return fileRowActions(t, {
      rename: () => renameNote(target),
      duplicate: () => duplicateNote(target),
      move: () => startMove(target),
      bookmarked: bookmarked.has(bookmarkKey({ type: "file", path: target.path })),
      bookmark: () => bookmarkNote(target),
      versionHistory: closeThen(() => setHistory({ path: target.path, title: target.title })),
      copyLink: closeThen(() => void copyPhoneNoteLink(target.path)),
      removeFromList: removeFromList && (() => removeFromList(target)),
      delete: () => deleteNote(target),
    });
  };
  /** The swipe primitive wants elements, the list carries icon components. */
  const asSheet = (list: RowActionSpec[]): SwipeAction[] =>
    list.map((a) => ({ icon: <a.icon size={ICON.head} />, label: a.label, danger: a.danger, onClick: a.run }));
  /**
   * What a swipe on the row offers: a note and a database their `swipe`
   * subset, a folder the same two its sheet ends with (round 3, E3) — one
   * definition, two ways to reach it.
   */
  const swipeFor = (target: { path: string; title: string }, kind: FileRowKind): SwipeAction[] =>
    asSheet(
      kind === "folder"
        ? pickRowActions(rowActionsFor(target, "folder"), ["rename", "delete"])
        // A database's and a file's swipe stays the one action it always was (review home-bookmark-chips-1, F3):
        // their sheet's "Remove bookmark" is no swipe.
        : rowActionsFor(target, kind).filter((a) => a.swipe && (kind === "note" || a.id !== "bookmark")),
    );

  const sheetLayer: ReactNode = (
    <>
      {sheet && (
        <div
          className="m-sheet-backdrop"
          // Closed by a tap that BEGAN on the backdrop (review home-bookmark-chips-1, F7): the release of the hold that
          // opened the sheet lands on the backdrop as a click and closed it again at once.
          onPointerDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
          onClick={(e) => {
            const began = downOnBackdrop.current;
            downOnBackdrop.current = false;
            if (began && e.target === e.currentTarget) setSheet(null);
          }}
        >
          <div className="pv-sheet m-sheet" role="dialog" aria-modal="true" aria-label={sheet.title} data-testid="file-row-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setSheet(null)} />
            <p className="m-sheet-title">{sheet.title}</p>
            {/* First, because it is the one action that changes what the LIST
                does rather than what this row does — and because it used to be
                the gesture itself, with no name anywhere (S22). A list that
                cannot select several (Recent, Bookmarks) does not offer it. */}
            {onSelectMany && !sheet.missing && (
              <button
                className="m-row"
                data-testid="sheet-select-many"
                onClick={() => {
                  const s = sheet;
                  setSheet(null);
                  onSelectMany(s.path);
                }}
              >
                <CheckSquare size={ICON.head} />
                <span>{t("mobile.selectMany", { defaultValue: "Mehrere auswählen" })}</span>
              </button>
            )}
            {!sheet.missing && <button
              className="m-row"
              data-testid="sheet-open"
              onClick={() => {
                const s = sheet;
                setSheet(null);
                // One way in per kind (review home-bookmark-chips-1, F2): a database through openBase, a folder
                // as a folder, every other file through the router — never a picture or a CSV as a database.
                if (s.attachment && onOpenAttachment) onOpenAttachment(s.path, s.attachment.isImage);
                else if (s.isBase && isBaseConfigPath(s.path)) openBase(s.path);
                else if (s.isFolder) onOpenFolder(s.path);
                else onOpenNote(s.path);
              }}
            >
              {sheet.isBase ? <Database size={ICON.head} /> : sheet.isFolder ? <Folder size={ICON.head} /> : <FileText size={ICON.head} />}
              <span>{t("mobile.sheetOpen")}</span>
            </button>}
            {/* The row's actions, from the ONE list both shells read (Design-
                Runde E2): the same entries, words and order as the desktop's
                context menu and the swipe on this row. The delete sits last,
                behind its hairline, because the list says so. */}
            {(sheet.missing
              ? pickRowActions(rowActionsFor(sheet, sheetKind(sheet)), ["bookmark"])
              : rowActionsFor(sheet, sheetKind(sheet), sheetIndex)).map((a, i, all) => (
              <button
                key={a.id}
                className={a.danger ? "m-row m-danger" : "m-row"}
                data-sheet-sep={a.danger && !all[i - 1]?.danger ? "" : undefined}
                data-testid={a.id === "overview" ? "sheet-overview" : `sheet-${a.id}`}
                onClick={a.run}
              >
                <a.icon size={ICON.head} />
                <span>{a.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {history && (
        <div className="m-sheet-backdrop" onClick={() => setHistory(null)}>
          <div className="pv-sheet m-sheet" data-testid="file-history-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setHistory(null)} />
            <p className="m-sheet-title">{history.title}</p>
            <VersionsPanel
              key={history.path}
              vault={vault}
              path={history.path}
              onDone={() => setHistory(null)}
              onRestored={() => window.dispatchEvent(new CustomEvent("m-vault-changed"))}
            />
          </div>
        </div>
      )}

      {movePick && (
        <AreaBoundary area="sheet:folderPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setMovePick(null) }}>
        <FolderPickerSheet
          vault={vault}
          title={t("mobile.moveNoteTo", { name: movePick.title })}
          excludePrefix={movePick.isFolder ? movePick.path : undefined}
          onPick={(dest) => {
            const target = movePick;
            setMovePick(null);
            void (target.isFolder
              ? vaultOps.moveFolder(vault, target.path, dest ? `${dest}/${target.path.split("/").pop()}` : target.path.split("/").pop()!)
              : vaultOps.moveNote(vault, target.path, dest)).catch(reportMoveFailure);
          }}
          onClose={() => setMovePick(null)}
        />
        </AreaBoundary>
      )}
    </>
  );

  const attachmentPress = useLongPress<{ path: string; title: string; isImage: boolean }>((x) =>
    setSheet({ path: x.path, title: x.title, attachment: { isImage: x.isImage } }),
  );

  /** The press a row of this kind holds with. */
  const pressFor = (kind: FileRowKind) => (kind === "folder" ? folderPress : kind === "base" ? basePress : kind === "file" ? filePress : press);
  return { sheet, setSheet, press, folderPress, basePress, filePress, attachmentPress, pressFor, rowActionsFor, asSheet, swipeFor, sheetLayer };
}
