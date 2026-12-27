import React, { useEffect, useLayoutEffect, useState, useRef, useCallback, useMemo } from "react";
import { flushSync } from "react-dom";
import { isBaseConfigPath, reportingTo, suggestionRoundEnds, suggestionToSend, type SuggestionToSend, formatDateTime } from "@plainva/ui";
import { BookOpen, Code, Pencil, ArrowLeft, ArrowRight, MoreVertical, Bookmark, Trash2, FoldHorizontal, UnfoldHorizontal, Copy, History, ClipboardCopy, Link2, FolderOpen, FolderTree, Printer, FileDown, ExternalLink, Database, Mail, Paperclip, FileX, FolderInput, MessageSquare, PenLine } from "lucide-react";
import { printFailedReporter, printFromMenu } from "../services/printView";
import { createReaderPrint, type PrintViewState } from "../services/printWhenReady";
import { EditorView } from '@codemirror/view';
import { getSettingsStore } from "../services/settingsStore";
import { templateVaultOf } from "../services/dailyNotes";
import { attachmentFolderKey, commentAnchorsKey, commentColumnKey, commentInlineKey, taskDatabaseKey, useVault } from "../contexts/VaultContext";
import { useTranslation } from "react-i18next";
import { CustomDatePicker } from "./DatePicker";
import { TableSizePicker } from "./TableSizePicker";
import { TableContextMenu, type TableMenuAction, type TableAlignValue } from "./TableContextMenu";
import { Button, buildMarkdownTable, deleteColumn, deleteRow, ICON, insertColumn, insertRow, pasteWithoutText, planPaste, planTableInsertion, tableInRange, setColumnAlign,
  CommentOperationStatus, CommentDecisionReview, usePendingCommentOperations, observeCompletedCommentRounds, runVisibleCommentOperation, commentActionErrorKey, type CommentEditorSnapshot,
  commentTaskReply, commentTaskTitle, commentTaskTrailer, createTaskInDatabase, errorText, importAttachment, useStableHandler,
  adoptExternalMove, healMissingNote, movedChoiceBodyKey, movedFolderLabel, planMissingNote, type KnownFileIdentity, type MissingFileSearch,
  type AnchorFrameHint, type AnchorHighlight, reconcileParkedSuggestion, parkedSuggestionBlocks, suggestionBase } from "@plainva/ui";
import { MarkdownReader } from "./MarkdownReader";
import { registerTabDocument, type TransferredDocument } from "../services/tabTransfer";
import { TabTransferError } from "../services/tabTransferError";
import { parkEditorSuggestion, clearEditorSuggestion } from "../services/editorSuggestionPark";
import { AreaBoundary, askDiscard, preloadEditorMenu, ReadAsTextNotice, readSourceSelection, type ReadAsTextState } from "@plainva/ui";
import { DocumentHeaderRead } from "./DocumentHeaderRead";
import { NoteDatabaseBar } from "./NoteDatabaseBar";
import { isVirtualPath } from "./graph/virtualPaths";
import { loadNoteDatabaseContextCached } from "../services/noteDatabaseContextCache";
import { applyTextShape, conflictCopyLabel, editorTextOf, inShapeOf, keepTextBeside, newestConflictCopy, openEditorText, resolveOpenAction, writeEditorSave, isVanishedFileFailure, KeepBesideFailedError, type KeptText, type LinkKind } from "@plainva/ui";
import { ANCHOR_JUMP_EVENT, consumePendingAnchorJump, jumpToLineTop, selectAndCenter, resolveAnchor, copyLineLink, type LineLinkMode } from "@plainva/ui";
import { copyDesktopNoteLink, desktopVaultLinkName } from "../services/noteLinkReceiver";
import { registerLineLinkEditor } from "../services/editorLineLinks";
import { openLink } from "../services/openLink";
import { EMPTY_NOTE_DATABASE_CONTEXT, noteDisplayName, type NoteDatabaseContext } from "@plainva/ui";
import { answerEditorPathProbe, vanishedGoneKey } from "@plainva/ui";
import { EmojiPicker, type EmojiPickerLabels } from "./EmojiPicker";
import { docIconValue, editedNoteProperties, withNoteColor, withNoteIcon } from "@plainva/ui";
import { ColorPopover } from "./ColorPopover";
import { frontmatterBlockOf, plainvaMetaFromBlock, propertyAliasResolver, stripFrontmatter, toAnchorFrameHint } from "@plainva/ui";
import { Banner, formatStampDate, staleSinceOf, trustBadgeOf, trustSignalsFromBlock } from "@plainva/ui";
import { commentActionController, planCommentDecision, CommentActionNotStartedError, type CommentOperation, type CommentOperationInput, wikiTargetForPath, isPlainvaManagedIndex, stripPlainvaIndexMarker, frontmatterKeys, readFrontmatterPath, type VaultFileInfo, readParkedSuggestion, type ParkedSuggestion, type CommentStoreState, checkedContentPath } from "@plainva/core";
import { insertAnchorMarkers, removeAnchorMarkers, buildCommentAnchor, buildPropertyCommentAnchor, mintAnchorMarkerId, propertyAnchorKey, resolveCommentAnchor, resolvePropertyAnchor, type WorkspaceCommentAnchor, type WorkspaceCommentAnchorResolution, type WorkspaceCommentRecord, type WorkspacePolicyMember, type WorkspacePropertyAnchorResolution, createWorkspaceObjectId, MAX_ANCHOR_QUOTE_BYTES, stripWidgetAnchorMarkers, placeAnchorRange, repairAnchorMarkerPlacement } from "@plainva/core/workspace";
import { WorkspaceCommentsColumn } from "./workspace/WorkspaceCommentsColumn";
import { useCommentMute } from "../hooks/useCommentMute";
import { COMMENT_JUMP_EVENT, takeCommentJump } from "@plainva/ui";
import { Button as UiButton, TextInput } from "@plainva/ui";
import { IconButton, isCommentThreadOpen, suggestedProperties } from "@plainva/ui";
import { useAiSession, useCommentThreadAi } from "@plainva/ui/ai";
import { BasePicker } from "./BasePicker";
import { generateIndexForFolder } from "../services/indexMd";
import { resolveGoverningBase } from "../services/baseSchema";
import { useDocumentIcons } from "../hooks/useDocumentIcons";
import { useWikiResolver } from "../hooks/useWikiResolver";
import { activeDocument, type DocChannel } from "../services/activeDocument";
import { setEditorRangeReader, setEditorSelectionReader } from "../services/editorSelection";
import { appConfirm, appPrompt } from "../services/appDialogs";
import { toast } from "@plainva/ui";
import { dirtyStore, saveLabelFor, useDirtyPaths } from "../services/dirtyStore";
import { openVaultItem, revealVaultItem, VaultItemNotOpenable } from "../services/vaultOpener";
import { openExternalUrl as openUrl } from "../services/openExternal";
import { readFile } from "@tauri-apps/plugin-fs";
import { noteEmbedPlugin } from "./NoteEmbedPlugin";
import { AiSelectionButton } from "./ai/AiSelectionButton";
import { createTasksQueryHost } from "./TasksQueryPlugin";
import { createInlineBaseHost } from "./InlineBasePlugin";
import { createQueryBlockHost } from "./QueryBlockPlugin";
import { MenuSurface, MenuItem, MenuSeparator, MenuLabel } from "@plainva/ui";
import { isOwnerWindow } from "../services/windowContext";
import { applyIndexChanges, duplicateFile, promptRenameFile } from "../services/fileActions";
import { retargetDesktopBookmarks } from "../services/bookmarks";
import { FILE_MOVED_EVENT, PATH_CHANGE_EDITORS_EVENT, followNote, holdWhileCarrying, isCarrying, pathAfter, type FileMovedDetail, type PathChangeDetail } from "../services/fileMoved";
import { sendTaskToProviderList } from "../services/pim/taskToProvider";
import { getTemplateFolder } from "../services/newItemFlow";
import { getConfiguredNoteType } from "../services/newNote";
import { TemplateTargetsModal } from "./TemplateTargetsModal";
import { rememberSessionViewMode, resolveViewModeForPath, type EditorViewMode } from "../services/viewModeDefault";
import { notifyFileOps } from "../services/indexMdAutoUpdate";
import { requestSaveFlush, type SaveFlushRequest } from "../services/saveFlush";
import { onBeforeLeaving } from "../services/beforeLeaving";
import { SplitButton, type SplitDirection } from "./SplitButton";
import { applySelectionFormat, baseEmbedText, createInlineBase, folderOf, SelectionToolbar, type FormatAction, type SelectionToolbarPosition } from "@plainva/ui";
import { BlockMenu } from "./BlockMenu";
import { applyBlockAction, performBlockMove, type BlockAction } from "@plainva/ui";
import { createEditorSession, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import { consumePendingSearchJump, takeTemplateCaret, resolveSearchJump, findSourceTextRange, type SearchJump, findTextRange, selectAndRevealRange } from "@plainva/ui";
import { setHtmlCheckboxChecked, toggleTaskAtIndex } from "@plainva/ui";
import { decideDirtyExternalUpdate } from "@plainva/ui";
import { setWikiResolver, type WikiTargetSet } from "@plainva/ui";
import { parkTreeReveal } from "@plainva/ui";
import { imageMimeType } from "@plainva/ui";
import { openContextMenu } from "../services/contextMenuStore";
import { pendingWriteFor, withPendingWrite, waitForPendingWrites } from "../services/pendingWrites";
import { frontmatterSpan, isNotTextFileError, readIndexedIdentity, vaultFolderIsThere, VaultFileNotFoundError, type MissingFileOutcome } from "@plainva/core";
import { EditorSaveLifetime } from "../services/editorSaveLifetime";
import { propertyCommentStore } from "../services/propertyComments";
import { editorCommandTarget } from "../services/editorCommandTarget";
import { recallScrollTop, rememberScrollTop } from "@plainva/ui";
import { createSaveRetryTimer, type SaveRetryState } from "../services/saveRetryTimer";
import { adoptLeftNoteSave } from "../services/leftNoteSaves";
import { leftNoteSaveDue } from "../services/leftNoteSaveDue";
import { vaultAppName, vaultLabel } from "../services/vaultNames";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Text shown in the composer for a property comment, and the anchor quote.
 *
 * A frontmatter value may be a scalar, a list, or a nested map. A map has no
 * short reading, so it yields "" and the anchor falls back to the KEY - the
 * honest label for "commented on this property", not an invented excerpt.
 */
function propertyValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((v) => propertyValueText(v)).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value);
}

/** A carry that writes nothing: where the note went, or that it is the note there, is not proven (issue #209). */
class CarryRefused extends Error {}

export const Editor: React.FC<{
  activePath: string | null;
  onOpenPath?: (path: string, newTab: boolean) => void;
  onNavigateBack?: () => void;
  onNavigateForward?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  onDelete?: () => void;
  /**
   * Closes this tab — and only that (issue 110). The states that show no note
   * (missing, "Moved?", not text) offer it; they used to wire their "Close tab"
   * button to `onDelete`, which asked "Really delete …?" instead.
   */
  onCloseTab?: () => void;
  /** Tab retarget after the ⋮-menu rename (wired to the layout's renameTabPrefix). */
  onRenamed?: (oldPath: string, newPath: string) => void;
  onSplit?: (direction: SplitDirection) => void;
  activeSplitDirection?: SplitDirection;
  isActivePane?: boolean;
  /** Compact peek variant (Base-UX2 P5): hides the nav/toolbar row — the peek modal supplies its own actions. */
  peek?: boolean;
  /** Scoped live-document channel (a floating peek passes its own so its inline
   * Properties bind to the peek note, not the main pane). Defaults to the global. */
  docChannel?: DocChannel;
  /**
   * The editor of a new pinboard entry (plan Befunde 2026-09-24, E14). The
   * window around it names the destination and carries the title, so the
   * database context line would only repeat the draft's timestamp name, and
   * the comment column's switch has nothing to open yet.
   */
  newEntry?: boolean;
}> = ({ activePath, onOpenPath, onNavigateBack, onNavigateForward, canGoBack, canGoForward, isBookmarked, onToggleBookmark, onDelete, onCloseTab, onRenamed, onSplit, activeSplitDirection, isActivePane = true, peek = false, docChannel, newEntry = false }) => {
  const vaultContext = useVault();
  // Broadcast editor commands (slash menu, template insert) reach the editor
  // the person is working in — not every mounted one (editorCommandTarget).
  const [commandId] = useState(() => editorCommandTarget.newId());
  const isActivePaneRef = useRef(isActivePane);
  useEffect(() => editorCommandTarget.mount(commandId), [commandId]);
  useEffect(() => {
    isActivePaneRef.current = isActivePane;
    // Activating a pane is choosing where to work, the same as a click into
    // its text: the later of the two wins.
    if (isActivePane) editorCommandTarget.focus(commandId);
  }, [isActivePane, commandId]);
  const isCommandTarget = useCallback(() => editorCommandTarget.is(commandId, isActivePaneRef.current), [commandId]);
  // A pinboard draft this editor shows is never taken for what a crash left
  // behind (plan Befunde 2026-09-24, E15): the clean-up asks every editor.
  const shownRef = useRef({ vaultKey: vaultContext.vaultPath ?? null, path: activePath ?? null });
  useEffect(() => { shownRef.current = { vaultKey: vaultContext.vaultPath ?? null, path: activePath ?? null }; }, [vaultContext.vaultPath, activePath]);
  useEffect(() => answerEditorPathProbe(() => shownRef.current), []);
  // Live-document channel this editor publishes to. A scoped channel (peek) drives
  // its own inline Properties; only the editor that owns the GLOBAL channel touches
  // the shared sidebar/status-bar selection stats.
  const channel = docChannel ?? activeDocument;
  const ownsGlobalStats = channel === activeDocument;
  const { vaultPath, queryService, vaultAdapter, indexer, pimRuntime, triggerFileTreeUpdate, workspaceSecurityStatus, getWorkspaceCapabilities, listWorkspaceComments, listPublicationComments, listWorkspaceMembers, getCommentSelfId, postWorkspaceComment, commentOperations, retryWorkspaceComment, discardWorkspaceComment, getCommentStoreState } = vaultContext;
  const { t, i18n } = useTranslation();
  // Performance telemetry removed to reduce console noise
  const [content, setContent] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Whether the last failed save said the file is gone while the vault folder
  // is there (`isVanishedFileFailure`) — the one failure that starts the
  // search for a moved or deleted note (review 2026-11-18).
  const saveFailedVanishedRef = useRef(false);
  // The tab strip's dirty dot reads this store; the save label reads it too.
  const dirtyPaths = useDirtyPaths();
  const [workspaceCapabilities, setWorkspaceCapabilities] = useState<Awaited<ReturnType<typeof getWorkspaceCapabilities>>>(null);
  const [workspaceComments, setWorkspaceComments] = useState<Awaited<ReturnType<typeof listWorkspaceComments>>>([]);
  const [publicationComments, setPublicationComments] = useState<Awaited<ReturnType<typeof listPublicationComments>>>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspacePolicyMember[]>([]);
  const [commentSelfId, setCommentSelfId] = useState<string | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  /** A property a database asked us to compose on, until the note's text is here. */
  const [pendingPropertyJump, setPendingPropertyJump] = useState<string | null>(null);
  /**
   * Whether the comment column is on screen (K3, decision E2).
   *
   * Three voices, in order: what the person did in THIS note (an explicit
   * toggle, a click on a tinted passage, a comment request from a widget),
   * then what they last chose for this vault, then the note itself - open when
   * it carries open threads, closed when it does not. The first voice is
   * session state and resets with the note, so the vault choice keeps winning
   * for every note opened afterwards.
   */
  const [commentColumnSession, setCommentColumnSession] = useState<"open" | "closed" | null>(null);
  const [commentColumnPref, setCommentColumnPref] = useState<"open" | "closed" | null>(null);
  /**
   * The suggestion mode (plan Vorschlagsmodus, V2): the person edits a copy,
   * the file stays the base, nothing is saved until "send" turns the change
   * blocks into a proposal round. A copy with unsent changes is parked per
   * note when the note is left and restored when it is opened again
   * The local parked copy also survives a restart. Auxiliary windows delegate
   * its writes to the database owner, like every other durable mutation.
   */
  const [suggesting, setSuggesting] = useState(false);
  const suggestingRef = useRef(false);
  const [suggestCount, setSuggestCount] = useState(0);
  const [suggestNote, setSuggestNote] = useState("");
  /** A copy found in the vault database on opening the note (C34) - offered, not restored by itself. */
  const [storedPark, setStoredPark] = useState<ParkedSuggestion | null>(null);
  const parkWriteTimer = useRef<number | null>(null);
  /**
   * Writes the copy to the vault database, debounced (C34). Persisting is what
   * lets the copy outlive the app; the in-memory park stays the fast path.
   */
  /** The copy the timer below will write, so the way out can write it at once (O3). */
  const parkPending = useRef<(() => Promise<void>) | null>(null);
  const schedulePark = (path: string, base: string | null, copy: string, note: string) => {
    if (parkWriteTimer.current !== null) window.clearTimeout(parkWriteTimer.current);
    const write = async () => {
      parkWriteTimer.current = null;
      parkPending.current = null;
      const db = vaultContext.queryService?.db;
      if (!db || base === null) return;
      await parkEditorSuggestion(db, { path, base, copy, note, savedAt: new Date().toISOString() }, vaultPath).catch(reportingTo("suggestions:park"));
    };
    parkPending.current = write;
    parkWriteTimer.current = window.setTimeout(() => void write(), 500);
  };
  // The way out of the window or the app (A7, O3): the save due a second after
  // the last keystroke and the parked copy due half a second after the last
  // change happen now, and the window waits for them (`beforeLeaving.ts`).
  useEffect(() => onBeforeLeaving(async () => {
    const park = parkPending.current;
    if (park) {
      if (parkWriteTimer.current !== null) window.clearTimeout(parkWriteTimer.current);
      await park();
    }
    if (activePath) await requestSaveFlush(activePath, vaultPath ?? undefined);
  }), [activePath, vaultPath]);
  const forgetPark = (path: string) => {
    if (parkWriteTimer.current !== null) { window.clearTimeout(parkWriteTimer.current); parkWriteTimer.current = null; }
    parkPending.current = null;
    const db = vaultContext.queryService?.db;
    if (db) void clearEditorSuggestion(db, path, vaultPath).catch(reportingTo("suggestions:unpark"));
  };
  const suggestParkRef = useRef(new Map<string, { copy: string; note: string; base?: string }>());
  /** Open suggestions drawn in the text (K5, decision E4: on by default), remembered per vault. */
  const [suggestionsInline, setSuggestionsInline] = useState(true);
  // Stufe F: whether this note is silenced. Null - and therefore no bell in the
  // column - while notifications are off for the vault entirely.
  const commentMute = useCommentMute(vaultPath, activePath);
  // The quote a NEW comment would attach to. Held as text, not as a range: the
  // selection moves on every keystroke, and re-rendering the editor that often
  // is the fan-out class this project has fought before. Only a changed quote
  // reaches React.
  const [selectionQuote, setSelectionQuote] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<EditorViewMode>(() => resolveViewModeForPath(activePath));
  // What a waiting print reads on each look (`printWhenReady`): the note, the view, whether this pane is the active one.
  const printStateRef = useRef<PrintViewState>({ path: activePath ?? null, mode: viewMode, active: isActivePane, loading: true });
  useLayoutEffect(() => {
    printStateRef.current = { path: activePath ?? null, mode: viewMode, active: isActivePane, loading: isLoading };
  });
  // Remembers the last editing sub-mode (live/source) so Mod+E restores it when
  // toggling back out of reading mode (default: live preview).
  const lastEditModeRef = useRef<EditorViewMode>("live");
  // Readable line length (#1): "narrow" centers the text column like the read view;
  // "full" uses the whole pane. Persisted globally (like Obsidian's setting).
  const [editorWidth, setEditorWidth] = useState<'narrow' | 'full'>(
    () => (localStorage.getItem('plainva-editor-width') === 'full' ? 'full' : 'narrow')
  );

  // Managed index.md files are read-only with a banner (plan UI-UX P11): the
  // generator owns the body; "Trotzdem bearbeiten" strips the marker and the
  // file becomes a normal, manually maintained note.
  const isIndexFile = !!activePath && (activePath.split(/[/\\]/).pop() ?? "").toLowerCase() === "index.md";
  const managedIndex = isIndexFile && isPlainvaManagedIndex(content);
  // Path -> custom document icon, drawn in front of the listing links (read mode).
  const docIcons = useDocumentIcons();

  // Every file opens in the configured default view mode unless the user
  // manually switched the mode for it during this session (E1, plan
  // 2026-07-07). The managed-index guard below still wins.
  /**
   * A text file is not a note (C15). It has exactly one way to be shown — the
   * plain editor — so the three view modes do not apply: read mode would run a
   * `.csv` through the markdown renderer, and "source" versus "live" is a
   * distinction that only exists for markdown. The mode buttons are hidden and
   * the mode is pinned, the same shape the managed index.md guard below uses.
   */
  const isPlainText = !!activePath && resolveOpenAction(activePath) === "text";

  useEffect(() => {
    setViewMode(isPlainText ? "live" : resolveViewModeForPath(activePath));
  }, [activePath, isPlainText]);

  // Asked in EVERY vault, not only in an encrypted workspace (N0, finding
  // 2026-09-07): the context answers the plain vault's four capabilities since
  // Stufe D, but this gate still switched the whole column off without a
  // workspace - the desktop never showed what the phone had all along.
  // `workspaceSecurityStatus` stays a dependency: unlocking changes the answer.
  useEffect(() => {
    let active = true;
    if (!activePath) { setWorkspaceCapabilities(null); return; }
    void getWorkspaceCapabilities(activePath).then((value) => { if (active) setWorkspaceCapabilities(value); }).catch(() => { if (active) setWorkspaceCapabilities([]); });
    return () => { active = false; };
  }, [activePath, getWorkspaceCapabilities, workspaceSecurityStatus]);
  /**
   * How the store holds remarks right now (N3): `locked` is the one state the
   * column explains instead of listing nothing, and `hasOutbox` decides whether
   * a card can offer retry and discard at all. Re-read with the note, after an
   * unlock, and whenever the remarks changed.
   */
  const [commentStoreState, setCommentStoreState] = useState<CommentStoreState | null>(null);
  useEffect(() => {
    let active = true;
    if (!activePath) { setCommentStoreState(null); return; }
    const read = () => void getCommentStoreState().then((value) => { if (active) setCommentStoreState(value); }).catch(() => { if (active) setCommentStoreState(null); });
    read();
    window.addEventListener("plainva-encryption-changed", read);
    window.addEventListener("plainva-workspace-comments-changed", read);
    return () => { active = false; window.removeEventListener("plainva-encryption-changed", read); window.removeEventListener("plainva-workspace-comments-changed", read); };
  }, [activePath, getCommentStoreState, workspaceSecurityStatus]);
  const commentsLocked = commentStoreState?.mode === "locked";
  // The way out of `locked`, from the column: the unlock prompt, even if it
  // was dismissed once this session - this time the person asked for it.
  const requestCommentUnlock = useCallback(() => {
    if (commentStoreState?.hasOutbox) window.dispatchEvent(new CustomEvent("plainva-open-sync-settings", { detail: { area: "security" } }));
    else window.dispatchEvent(new CustomEvent("plainva-encryption-locked", { detail: { vaultPath, force: true } }));
  }, [vaultPath, commentStoreState?.hasOutbox]);
  const workspaceReadOnly = workspaceCapabilities !== null && !workspaceCapabilities.includes("content.write");
  const workspaceCanComment = workspaceCapabilities?.includes("comment.create") === true;
  const workspaceCanSuggest = workspaceCanComment && workspaceCapabilities?.includes("comment.suggest") === true;
  const workspaceCanReadComments = workspaceCapabilities?.includes("comment.read") === true;
  const commentsAccessible = workspaceCanReadComments || commentsLocked;
  useEffect(() => {
    if (!activePath || !workspaceCanReadComments) { setWorkspaceComments([]); return; }
    const refresh = () => void listWorkspaceComments(activePath).then(setWorkspaceComments).catch(() => setWorkspaceComments([]));
    // "*" is every note (N2): a sync cycle or a foreign file in the folder.
    const listener = (event: Event) => { const path = (event as CustomEvent<{ path: string }>).detail?.path; if (path === activePath || path === "*") refresh(); };
    refresh(); window.addEventListener("plainva-workspace-comments-changed", listener);
    return () => window.removeEventListener("plainva-workspace-comments-changed", listener);
  }, [activePath, listWorkspaceComments, workspaceCanReadComments]);

  /**
   * Landing on the card somebody pointed at (Stufe F, §6).
   *
   * Two triggers, one handler: the request may already be parked when this note
   * mounts (a notification opened it, or the overview did), or it may arrive
   * while the note is already open. Both end in the same place, and taking the
   * request clears it - a card that re-selects itself on every render could
   * never be deselected by clicking it.
   */
  useEffect(() => {
    if (!activePath) return;
    const apply = () => {
      const jump = takeCommentJump(activePath);
      if (!jump) return;
      setCommentColumnSession("open");
      if (jump.commentId) { setActiveCommentId(jump.commentId); return; }
      // A request from a database names a PROPERTY, not a card: there is no
      // thread yet, the composer is the destination (finding 2026-09-04). The
      // quote it shows is read from the note, so it waits for the content.
      if (jump.property) setPendingPropertyJump(jump.property);
    };
    apply();
    window.addEventListener(COMMENT_JUMP_EVENT, apply);
    return () => window.removeEventListener(COMMENT_JUMP_EVENT, apply);
  }, [activePath]);

  /**
   * What the recipients of this note's publications wrote back (D7).
   *
   * Its own effect rather than a second call inside the one above: these
   * records live in other workspaces, arrive over the publication's own store,
   * and must not be able to take this note's comments down with them. No
   * listener either - nothing in this vault changes them; they change when a
   * recipient publishes, which this side learns on the next refresh.
   */
  useEffect(() => {
    let active = true;
    if (!activePath || !workspaceCanReadComments) { setPublicationComments([]); return; }
    void listPublicationComments(activePath)
      .then((entries) => { if (active) setPublicationComments(entries); })
      .catch(() => { if (active) setPublicationComments([]); });
    return () => { active = false; };
  }, [activePath, listPublicationComments, workspaceCanReadComments]);

  useEffect(() => {
    let active = true;
    if (!workspaceCanReadComments) { setWorkspaceMembers([]); return; }
    const read = () => void listWorkspaceMembers().then((members) => { if (active) setWorkspaceMembers(members); }).catch(() => { if (active) setWorkspaceMembers([]); });
    read();
    // A device whose file just arrived (N2) brings its name with it: the
    // byline must not read "unknown" until the note is reopened.
    window.addEventListener("plainva-workspace-comments-changed", read);
    return () => { active = false; window.removeEventListener("plainva-workspace-comments-changed", read); };
  }, [listWorkspaceMembers, workspaceCanReadComments]);

  useEffect(() => {
    let active = true;
    if (!workspaceCanReadComments) { setCommentSelfId(null); return; }
    void getCommentSelfId().then((id) => { if (active) setCommentSelfId(id); }).catch(() => { if (active) setCommentSelfId(null); });
    return () => { active = false; };
  }, [getCommentSelfId, workspaceCanReadComments]);

  // A name is a CLAIM the policy carries, not a verified identity - the card
  // keeps the member id reachable, so nobody has to take the name on faith.
  const memberNames = useMemo(() => new Map(workspaceMembers.map((member) => [member.memberId, member.displayName])), [workspaceMembers]);
  // The assistant in this note's comment threads (plan KI-Harness P3-6); not where the remarks are sealed.
  const threadAi = useCommentThreadAi(useAiSession(), activePath, { sealed: workspaceSecurityStatus !== null });

  /**
   * Where each anchored comment currently lands, in RAW offsets - which is what
   * the editor document holds, so a resolution feeds a decoration directly.
   * Recomputed whenever the text or the comment list changes: that is what makes
   * a comment survive an edit above it without storing a position.
   */
  // Two anchor vocabularies, two maps. A text anchor resolves to a RANGE in the
  // body; a property anchor (Stufe E, E2) resolves to a KEY in the frontmatter
  // and has no range at all. Folding them into one map would force every reader
  // to cast, and the text resolver's quote fallback would happily re-find a
  // property's value somewhere in the prose - attaching the comment to a
  // sentence nobody commented on.
  const anchorResolutions = useMemo(() => {
    const map = new Map<string, WorkspaceCommentAnchorResolution>();
    for (const comment of workspaceComments) {
      if (!comment.anchor || propertyAnchorKey(comment.anchor)) continue;
      map.set(comment.commentId, resolveCommentAnchor(content, comment.anchor as WorkspaceCommentAnchor));
    }
    return map;
  }, [workspaceComments, content]);

  // A suggestion that proposes the value of a property (plan KI-Harness P5-3): which ones do, what they propose, and
  // whether the proposal still fits the note. One that says its property at its anchor belongs to the property
  // vocabulary above — nothing is drawn for it in the text —, but it IS a passage, the property's entry, and only the
  // entry can tell that the value changed since. The cards read this instead of showing a line of YAML.
  const suggestedProps = useMemo(() => suggestedProperties(content, workspaceComments), [workspaceComments, content]);

  // The rename trail lives on the `.base` column (plan Stufe E, section 5:
  // "Der Anker zieht mit"), so the alias source is the base governing this note.
  // A note outside any base simply has no trail - a renamed key then orphans,
  // which is the honest answer rather than a guess.
  const [governingColumns, setGoverningColumns] = useState<Record<string, unknown> | null>(null);
  // A `.base` edit bumps the tree version and clears the resolver's cache, so a
  // freshly renamed column reaches the comment cards without reopening the note.
  const governingVersion = vaultContext.fileTreeVersion;
  useEffect(() => {
    let alive = true;
    setGoverningColumns(null);
    if (!activePath || !queryService || !vaultAdapter) return;
    resolveGoverningBase(activePath, queryService, vaultAdapter)
      .then((base) => { if (alive) setGoverningColumns((base?.columns as Record<string, unknown>) ?? null); })
      .catch(() => { if (alive) setGoverningColumns(null); });
    return () => { alive = false; };
  }, [activePath, queryService, vaultAdapter, governingVersion]);

  const propertyResolutions = useMemo(() => {
    const map = new Map<string, WorkspacePropertyAnchorResolution>();
    const anchored = workspaceComments.filter((c) => c.anchor && propertyAnchorKey(c.anchor));
    if (anchored.length === 0) return map;
    const keys = new Set(frontmatterKeys(content));
    const aliasOf = propertyAliasResolver(governingColumns ? [{ columns: governingColumns }] : []);
    for (const comment of anchored) {
      const key = propertyAnchorKey(comment.anchor!);
      if (!key) continue;
      map.set(comment.commentId, resolvePropertyAnchor(key, (candidate) => keys.has(candidate), aliasOf));
    }
    return map;
  }, [workspaceComments, content, governingColumns]);

  /**
   * Thread count per frontmatter key, for the dot on the property row.
   *
   * THREADS, not messages: a reply inherits its thread's anchor and carries none
   * of its own, so `propertyAnchorKey` is null for every reply and the filter
   * counts roots by construction. Counting messages would inflate one busy
   * discussion into the appearance of many separate remarks.
   *
   * An ORPHAN is left out - its key is gone from the frontmatter, so there is no
   * row to put a number on; the card in the column still shows it. A renamed one
   * counts against the key that exists TODAY, which is the row the reader sees.
   */
  const propertyCommentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of workspaceComments) {
      const key = comment.anchor ? propertyAnchorKey(comment.anchor) : null;
      if (!key) continue;
      const res = propertyResolutions.get(comment.commentId);
      if (!res || res.status === "orphan") continue;
      // A proposed value that was accepted or declined is closed (plan KI-Harness P5-3): every answered proposal of
      // an assistant would otherwise leave its number on the row for good.
      if (comment.suggestion && comment.resolvedAt) continue;
      counts.set(res.key, (counts.get(res.key) ?? 0) + 1);
    }
    return counts;
  }, [workspaceComments, propertyResolutions]);

  useEffect(() => {
    if (managedIndex && viewMode !== 'read') setViewMode('read');
  }, [managedIndex, viewMode]);

  const refreshManagedIndex = async () => {
    if (!activePath || !vaultAdapter || !queryService) return;
    try {
      const folder = activePath.includes("/") ? activePath.slice(0, activePath.lastIndexOf("/")) : "";
      const heading = folder ? folder.split("/").pop()! : (vaultPath ? await vaultAppName(vaultPath) : "Vault");
      await generateIndexForFolder({ adapter: vaultAdapter, queryService, folder, heading, subfoldersHeading: t("indexMd.subfoldersHeading"), skipBackup: true });
      // Only the folder's index.md changed — reindex just that (Issue #9).
      if (indexer) applyIndexChanges(indexer, { added: [folder ? `${folder}/index.md` : "index.md"] }).then(() => triggerFileTreeUpdate()).catch(() => {});
      window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path: activePath } }));
    } catch (e) {
      // Said with its reason, as the phone says it: it ended in the console.
      console.error("[Editor] refreshing the managed index failed", e);
      toast.error(t("writeFailed.overview", { reason: errorText(e) }));
    }
  };

  const unlockManagedIndex = async () => {
    if (!activePath || !vaultAdapter) return;
    const ok = await appConfirm({ title: t("indexMd.editAnyway"), message: t("indexMd.editAnywayConfirm"), kind: "warning" });
    if (!ok) return;
    try {
      const stripped = stripPlainvaIndexMarker(content);
      // `content` is what the editor holds; the overview leaves in the shape
      // its file has, as on the phone (`saveEditorText` there). It used to be
      // written as it stood — `\n` throughout, and without the file's mark
      // (finding 2026-10-09).
      await vaultAdapter.writeTextFile(activePath, inShapeOf(await vaultAdapter.readTextFile(activePath), stripped));
      setContent(stripped);
      setViewMode('live');
      rememberSessionViewMode(activePath, 'live');
    } catch (e) {
      console.error("[Editor] removing the managed marker failed", e);
    }
  };
  const toggleWidth = () => setEditorWidth(w => {
    const next = w === 'narrow' ? 'full' : 'narrow';
    try { localStorage.setItem('plainva-editor-width', next); } catch { /* ignore */ }
    return next;
  });
  const [showMenu, setShowMenu] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  // ---- ⋮-menu file actions (plan UI-Menüs 2026-07-05, P4) -------------------
  // Rename/duplicate share the file-tree implementation (services/fileActions);
  // the editor adds the prompt/toast shell around it.
  const handleMenuRename = async () => {
    if (!activePath || !vaultAdapter) return;
    await promptRenameFile(activePath, {
      adapter: vaultAdapter,
      queryService: queryService ?? null,
      indexer: indexer ?? null,
      t,
      prompt: appPrompt,
      toast,
      // Write any pending debounced save FIRST — after the rename it would
      // resurrect the old path (same handshake the version restore uses).
      flush: requestSaveFlush,
      templateFolder: () => (vaultPath ? getTemplateFolder(vaultPath) : Promise.resolve(undefined)),
      onRenamed,
      refresh: triggerFileTreeUpdate,
      notify: notifyFileOps,
    });
  };

  const handleMenuDuplicate = async () => {
    if (!activePath || !vaultAdapter) return;
    try {
      await requestSaveFlush(activePath);
      const copy = await duplicateFile(vaultAdapter, activePath, t("fileTree.copySuffix"));
      if (indexer) await applyIndexChanges(indexer, { added: [copy] });
      triggerFileTreeUpdate();
      notifyFileOps([{ type: "create", path: copy }]);
      onOpenPath?.(copy, true);
    } catch (err) {
      console.error("[Editor] duplicate failed", err);
      toast.error(t("dialogs.createErrorMsg", { error: errorText(err) }));
    }
  };

  const handleMenuCopyPath = async () => {
    if (!activePath) return;
    try {
      await navigator.clipboard.writeText(activePath);
      toast.info(t("fileTree.pathCopied", "Pfad kopiert."));
    } catch (err) {
      // silent: no "copied" notice appears, which is what the person sees; nothing was changed.
      console.warn("[Editor] copying the path failed", err);
    }
  };

  const handleMenuReveal = async () => {
    if (!activePath || !vaultPath) return;
    try {
      await revealVaultItem(vaultPath, activePath);
    } catch (err) {
      console.warn("[Editor] reveal in file manager failed", err);
      toast.error(err instanceof VaultItemNotOpenable ? t("mobile.openAttachmentFailed") : errorText(err));
    }
  };

  // Hand the note to the OS default handler for its type (e.g. Byword for
  // `.md`) — plain-Markdown interop, requested in issue #6. The file watcher
  // picks up external edits, so changes flow back into Plainva automatically.
  const handleMenuOpenInDefaultApp = async () => {
    if (!activePath || !vaultPath) return;
    try {
      await openVaultItem(vaultPath, activePath);
    } catch (err) {
      console.warn("[Editor] open in default app failed", err);
      toast.error(err instanceof VaultItemNotOpenable ? t("mobile.openAttachmentFailed") : errorText(err));
    }
  };

  // In-app counterpart of "reveal in file manager": expand + select the file
  // in Plainva's own tree. Park + event: App un-collapses the sidebar /
  // switches to the files tab on the event; a mounted tree handles it live,
  // an unmounted one consumes the parked path when it mounts (lib/treeReveal).
  // The tree deliberately never auto-reveals on opening a file — only this
  // explicit menu action does.
  const handleMenuRevealInTree = () => {
    if (!activePath) return;
    parkTreeReveal(activePath);
    window.dispatchEvent(new CustomEvent("plainva-reveal-folder", { detail: { path: activePath } }));
  };
  /**
   * Move this note into its own window (multi-window P1).
   *
   * Announced rather than executed here: the owner window holds the window list
   * and the tab layout, and it is the only place that can both open the window
   * and close the tab this note came from. In an auxiliary window the editor is
   * already IN its own window — the entry is hidden there.
   */
  const handleMenuOpenInNewWindow = () => {
    if (!activePath) return;
    window.dispatchEvent(new CustomEvent("plainva-open-in-new-window", { detail: { path: activePath } }));
  };
  const [tablePicker, setTablePicker] = useState<{ x: number; y: number; pos: number } | null>(null);
  // `@` mention -> "Datum wählen…" opens the calendar at the caret (#4).
  const [dateMention, setDateMention] = useState<{ x: number; y: number; pos: number } | null>(null);
  // `/`-menu "Datenbank einbetten" opens the .base picker; embed lands at `pos` (#8).
  const [basePicker, setBasePicker] = useState<{ pos: number } | null>(null);
  // "Ziel-Datenbanken…" dialog of a template note (plan Vorlagen-Datenbank-
  // Zuordnung P3); the ⋮ entry only shows for notes inside the template folder.
  const [showTemplateTargets, setShowTemplateTargets] = useState(false);
  const [isTemplateFile, setIsTemplateFile] = useState(false);
  useEffect(() => {
    let alive = true;
    setShowTemplateTargets(false);
    if (!vaultPath || !activePath || !activePath.toLowerCase().endsWith(".md")) {
      setIsTemplateFile(false);
      return;
    }
    getTemplateFolder(vaultPath)
      .then((folder) => {
        if (alive) setIsTemplateFile(activePath.startsWith(folder + "/"));
      })
      .catch(() => {
        if (alive) setIsTemplateFile(false);
      });
    return () => {
      alive = false;
    };
  }, [activePath, vaultPath]);
  /**
   * May a comment write its anchor pair into the Markdown (Stufe D, SD2)?
   *
   * Default ON: an anchor that survives an edit is the point of anchoring. Off,
   * the comment still keeps its quote and still resolves - it just drifts once
   * the passage around it changes, which is the trade somebody makes who does
   * not want HTML comments in their files.
   */
  const [commentAnchorsEnabled, setCommentAnchorsEnabled] = useState(true);
  useEffect(() => {
    if (!vaultPath) { setCommentColumnPref(null); return; }
    let alive = true;
    void getSettingsStore()
      .then((store) => store.get<"open" | "closed">(commentColumnKey(vaultPath)))
      .then((value) => { if (alive) setCommentColumnPref(value === "open" || value === "closed" ? value : null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [vaultPath]);
  useEffect(() => {
    if (!vaultPath) { setSuggestionsInline(true); return; }
    let alive = true;
    void getSettingsStore()
      .then((store) => store.get<boolean>(commentInlineKey(vaultPath)))
      .then((value) => { if (alive) setSuggestionsInline(value !== false); })
      .catch(() => {});
    return () => { alive = false; };
  }, [vaultPath]);
  const toggleSuggestionsInline = useCallback(() => {
    const next = !suggestionsInline;
    setSuggestionsInline(next);
    if (vaultPath) void getSettingsStore().then((store) => store.set(commentInlineKey(vaultPath), next).then(() => store.save())).catch(() => {});
  }, [suggestionsInline, vaultPath]);
  // A new note starts without a session voice - the vault choice or the note
  // itself decides again.
  useEffect(() => { setCommentColumnSession(null); }, [activePath]);
  const openCommentThreads = useMemo(
    () => workspaceComments.filter((comment) => !comment.parentCommentId && !comment.resolvedCommentId && isCommentThreadOpen(comment)).length,
    [workspaceComments],
  );
  // A peek starts without the column (finding 2026-09-03): it is a glance at a
  // note, and a column that the vault preference or an open thread forced
  // open took half of it. Its switch is a session choice - a peek never
  // rewrites the preference the main pane keeps.
  const commentColumnOpen = commentsAccessible && (commentColumnSession ?? (peek ? "closed" : commentColumnPref ?? (openCommentThreads > 0 ? "open" : "closed"))) === "open";
  /** A remark or reply is typed in the column and not sent (reported by the column). */
  const commentDraftRef = useRef(false);
  const onCommentDraftChange = useCallback((dirty: boolean) => { commentDraftRef.current = dirty; }, []);
  const applyCommentColumnToggle = useCallback(() => {
    const next = commentColumnOpen ? "closed" : "open";
    setCommentColumnSession(next);
    if (peek) return;
    setCommentColumnPref(next);
    if (vaultPath) void getSettingsStore().then((store) => store.set(commentColumnKey(vaultPath), next).then(() => store.save())).catch(() => {});
  }, [commentColumnOpen, vaultPath, peek]);
  // Taking the column away over a typed remark asks first.
  const toggleCommentColumn = useCallback(() => {
    if (commentColumnOpen && commentDraftRef.current) {
      void askDiscard().then((discard) => { if (discard) applyCommentColumnToggle(); });
      return;
    }
    applyCommentColumnToggle();
  }, [commentColumnOpen, applyCommentColumnToggle]);
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    const read = () => {
      void getSettingsStore()
        .then((store) => store.get<boolean>(commentAnchorsKey(vaultPath)))
        .then((value) => {
          if (alive) setCommentAnchorsEnabled(value !== false);
        })
        .catch(() => {});
    };
    read();
    window.addEventListener("plainva-features-saved", read);
    return () => {
      alive = false;
      window.removeEventListener("plainva-features-saved", read);
    };
  }, [vaultPath]);
  // Floating formatting toolbar over a non-empty selection (#5).
  const [selToolbar, setSelToolbar] = useState<SelectionToolbarPosition | null>(null);
  // What the editor reads as text (L14, `ReadAsTextNotice`): its own decision, heard at every scan of the note.
  const [readAsTextState, setReadAsTextState] = useState<ReadAsTextState | null>(null);
  // Block handle menu (#7): opened from a block's drag grip.
  const [blockMenu, setBlockMenu] = useState<{ x: number; y: number; from: number } | null>(null);
  // Document icon / header-color pickers (W3), anchored where the user clicked.
  const [iconPicker, setIconPicker] = useState<{ x: number; y: number } | null>(null);
  const [colorPicker, setColorPicker] = useState<{ x: number; y: number } | null>(null);
  // Emoji-into-text picker (/emoji), anchored at the caret.
  const [emojiTextPicker, setEmojiTextPicker] = useState<{ x: number; y: number } | null>(null);
  const [tableMenu, setTableMenu] = useState<{
    x: number; y: number; from: number; to: number;
    kind: "header" | "body"; rowIndex: number; colIndex: number; align: TableAlignValue;
  } | null>(null);
  const saveTimeoutRef = useRef<number | null>(null);
  // A failed save is tried again by itself, by the rule the phone keeps
  // (`saveRetryTimer.ts`, decided 2026-11-17); the status says it is planned.
  const [saveRetryState, setSaveRetryState] = useState<SaveRetryState>("idle");
  // One timer for the pane's whole life (a lazy state, so it is made once).
  const [saveRetry] = useState(() => createSaveRetryTimer(setSaveRetryState));
  const contentSyncTimeoutRef = useRef<number | null>(null);
  // Every asynchronous save keeps the identity and refs of its original note.
  const saveState = useMemo(() => new EditorSaveLifetime(vaultPath, activePath, vaultAdapter), [vaultPath, activePath, vaultAdapter]);
  // The last on-disk content this editor knowingly produced or adopted (own
  // save, load, external adopt, auto-merge, restore); null before the first
  // load. Lets the external-update handler tell the watcher echo of our OWN
  // save apart from a genuine external change while the user keeps typing —
  // writing a .CONFLICT for that echo was the spurious-conflict bug.
  // A sync conflict preserved the editor text in a .CONFLICT file; the target
  // file on disk now holds the OTHER side. Shown as a persistent banner (a
  // transient toast is too easy to miss for a "your text lives elsewhere now").
  /** Set when the file could not be read — rendered as a state, not as text. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /**
   * What became of a file that could not be read (issue 110, E9): `checking`
   * while it is looked for, `ambiguous` with the files that carry its content
   * when none of them is certain, `settled` once the missing state is the
   * answer. `searching` while the vault-wide pass behind that first answer
   * still runs. A certain match never lands here — the tab follows it instead.
   */
  const [missingLookup, setMissingLookup] = useState<{ kind: "checking" } | { kind: "ambiguous"; candidates: string[]; searching: boolean } | { kind: "settled"; searching: boolean } | null>(null);
  /**
   * The file of a note with UNSAVED text vanished while the note was open
   * (issue 110, E9). The text stays in the editor — and in the draft journal —
   * and the question sits above it; nothing is written back to the old place
   * unless the reader says so.
   */
  // `deleted`: the vault's chain said the file was removed in Plainva (issue #209, first review F3) — no move outside to look for.
  const [vanished, setVanished] = useState<{ kind: "checking" } | { kind: "ask"; candidates: string[]; searching: boolean } | { kind: "gone"; searching: boolean; deleted?: boolean } | null>(null);
  // Another file lies at the note's old place now (issue #209, maintainer
  // 2026-12-21: "card with button"): the card says so and offers that file
  // instead of "Save here again". Looked at when the card shows, whenever the
  // vault's files change or this path is written elsewhere, and on the click.
  const [occupied, setOccupied] = useState(false);
  /**
   * Content hash and modification time the index held for this file at the
   * last load or save. By the time an open note learns that its file
   * vanished, the watcher has usually removed the row that carried them.
   */
  const knownIdentityRef = useRef<KnownFileIdentity | null>(null);
  // Found gone or asked about — by a deletion, a failed save or the watcher —
  // the editor writes nothing at the path but into its own file (`goneUnder`).
  useEffect(() => {
    if (vanished && vanished.kind !== "checking") saveState.update({ goneUnder: true });
  }, [vanished, saveState]);
  /** A clean note whose file vanished reloads, and the failed load looks for it. */
  const [reloadNonce, setReloadNonce] = useState(0);
  /** The vanish check, defined further down; a failed save asks it too. */
  const vanishCheckRef = useRef<((path: string) => void) | null>(null);
  /**
   * A file whose NAME says text and whose bytes say otherwise (C15, S13). The
   * extension is a claim: a rotated `.log` or a dump called `.csv` decodes to a
   * lossy string, and saving that string back destroys the file. So it is not
   * shown as text at all — the system app gets the offer instead.
   */
  const [notText, setNotText] = useState(false);
  /** The same, for the listener that hears of a change to the file. */
  const notTextRef = useRef(false);
  useEffect(() => { notTextRef.current = notText; }, [notText]);
  /** What a load that ends in "not text" looks up beside the file (filled further down, after the load). */
  const lookBesideRef = useRef<(path: string, alive: () => boolean) => void>(() => {});
  const [conflictInfo, setConflictInfo] = useState<{ conflictPath: string; working?: boolean; foreignCopySnapshot?: string | null } | null>(null);
  // Crash/draft recovery (P2.4): a journal snapshot survived that never made
  // it to disk — offered in a banner, applied only on explicit user action.
  const [draftOffer, setDraftOffer] = useState<{ text: string; savedAt: number; revision: number; sessionId?: string } | null>(null);
  // The CodeMirror session lives OUTSIDE React (P1/P2, Gesamtplan
  // Editor-Stabilitaet 2026-07-05): one instance per open file, mounted into
  // this container; React re-renders never touch or reconfigure it.
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<EditorSession | null>(null);
  // Resolver set for unresolved-link styling (maintainer 2026-07-18): pushed
  // into the CM view via a StateEffect; the ref lets the session-creation
  // effect seed a freshly created view without re-running on every resolver bump.
  const wikiResolver = useWikiResolver();
  const wikiResolverRef = useRef<WikiTargetSet | null>(null);
  useEffect(() => {
    wikiResolverRef.current = wikiResolver;
    const view = sessionRef.current?.view;
    if (view) view.dispatch({ effects: setWikiResolver.of(wikiResolver) });
  }, [wikiResolver]);
  // Mirror of `content` for effects that must read the latest value without
  // depending on it (the mount effect below), plus the loaded-file guard that
  // prevents mounting a session with the PREVIOUS file's text during a switch.
  const contentRef = useRef<string>("");
  const loadedPathRef = useRef<string | null>(null);
  // Scroll container around the read view / editor. Used to scope outline
  // navigation to this pane's read view instead of a document-wide id lookup
  // (which would hit the first/left pane in a split — #4).
  const readScrollRef = useRef<HTMLDivElement>(null);
  // The print that waits for the read view (`printWhenReady`), one per pane.
  const [readerPrint] = useState(createReaderPrint);
  useEffect(() => () => readerPrint.cancel(), [readerPrint]);

  useLayoutEffect(() => {
    saveState.activate();
    return () => {
      saveRetry.cancel();
      saveState.deactivate();
    };
  }, [saveState, saveRetry]);

  // ---- Save pipeline (P2) --------------------------------------------------
  // The session reports real edits via onDocChanged; the text is read from the
  // view AT SAVE TIME (never from a stale closure). The read-mode properties
  // fallback saves a fixed string instead.
  const persistText = async (val: string) => {
    if (saveState.transferFrozen) throw new Error("The note is being transferred to another window");
    if (!activePath || !vaultAdapter) throw new Error("No writable note is open");
    const path = activePath, draftVault = vaultPath ?? "";
    const revAtSave = saveState.revision;
    const shape = saveState.shape;
    const current = () => saveState.isActive();
    // Closing captures the final buffer even before the 400-ms journal timer.
    // Confirmations only clear the draft of this particular editor lifetime.
    const journal = loadPart(() => import("../services/draftJournal")).then(async ({ recordDraft }) => {
      if (!draftVault) return;
      await recordDraft(draftVault, path, val, revAtSave, saveState.id);
      // Kept there: a left save may give way once the entry is gone (`leftNoteSaveDue`).
      saveState.update({ journaledRevision: Math.max(saveState.journaledRevision, revAtSave) });
    }).catch((error) => { console.error("Could not journal the pending note save", error); });
    // The file turned into no text while this editor held changes — another
    // program saved it in another encoding, or a pull brought such a version
    // (finding 2026-10-11). Nothing was written over it: the text lies beside
    // it as a conflict copy (`writeEditorSave`), the way a conflict keeps one,
    // and the editor shows the file as what it is now; the comparison offers to
    // take the copy in its place. (The phone's saver does the same.)
    const adoptKept = async (kept: KeptText, earlier: KeptText | null) => {
      // What is still scheduled for this revision goes, as when the buffer
      // adopts the disk: a save timer that fired after the next load kept
      // the same text once more, or wrote it over a version that is text
      // again. The timers are the pane's: once it shows another file,
      // they are that file's.
      if (current() && saveState.revision === revAtSave) {
        if (saveTimeoutRef.current !== null) { window.clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
      }
      // Typing that goes on is kept into the same copy (`keepTextBeside`).
      saveState.update({ kept });
      // This revision is done with; a save of it still under way gives up
      // and drops its journal entry (above).
      saveState.update({ savedRevision: revAtSave });
      saveState.update({ discardedRevision: Math.max(saveState.discardedRevision, revAtSave) });
      const sameRevision = saveState.revision === revAtSave;
      if (sameRevision) {
        saveState.update({ dirty: false });
        dirtyStore.set(path, false, saveState.id);
      }
      if (draftVault) {
        const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
        await clearDraft(draftVault, path, revAtSave, saveState.id);
        // A draft restored from the journal is in this text now, as on a save.
        const recovered = saveState.recoveredDraft;
        if (recovered && sameRevision) {
          await clearDraft(draftVault, path, recovered.revision, recovered.sessionId);
          saveState.update({ recoveredDraft: null });
        }
      }
      triggerFileTreeUpdate([kept.copy]);
      // Said wherever the editor went meanwhile — once per copy.
      if (kept.copy !== earlier?.copy) toast.warning(t("dialogs.conflictSavedMsg", { path: conflictCopyLabel(kept.copy, i18n.language) }));
      if (current()) {
        setSaveError(null);
        setConflictInfo({ conflictPath: kept.copy });
        // Typing that came after this revision — also while the journal
        // entry was cleared just now — is the next save's: it is kept the
        // same way. Otherwise nothing is left to save here.
        if (saveState.revision === revAtSave) {
          loadedPathRef.current = null;
          setNotText(true);
          setContent("");
        }
      }
    };
    await withPendingWrite(draftVault, path, async () => {
      await journal;
      if (revAtSave < saveState.savedRevision || revAtSave <= saveState.discardedRevision) {
        // Behind what was saved, or given up — adopted from the disk, kept
        // beside a file that is no text —: the snapshot just journaled for it
        // is obsolete as well. Left there, it was offered or kept once more.
        if (draftVault) {
          const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
          await clearDraft(draftVault, path, revAtSave, saveState.id);
        }
        return;
      }
      saveState.update({ activeWrites: saveState.activeWrites + 1 });
      if (current()) { setIsSaving(true); setSaveError(null); }
      // This save takes the place of a retry still planned.
      if (current()) saveRetry.starting();
      try {
        // The file went while this editor held unsaved text (issue #209,
        // second review H2): from then on nothing is written at the path by
        // itself. A file there now may be another note under the name — and a
        // new one is often empty or fresh from a template, so not even a file
        // word for word as last saved proves it is this one. Only "Save here
        // again" writes, where nothing lies.
        if (saveState.goneUnder) throw new VaultFileNotFoundError(path);
        // One save, the phone's own (`writeEditorSave` in @plainva/ui,
        // stability plan R6): no write of an unchanged text (finding
        // 2026-10-08), the text in the shape its file was read in and the
        // disk's answer read back into the editor's text (ONE text space, the
        // core's textFileShape.ts), the chain's three-way merge, and a file
        // that turned into no text kept beside instead of written over.
        const earlier = saveState.kept;
        const outcome = await writeEditorSave({
          files: vaultAdapter, path, text: val, base: saveState.baseInput, persisted: saveState.persisted, shape, kept: earlier, keep: keepTextBeside,
        });
        // It went through: the next failure waits one second again.
        if (current()) saveRetry.reset();
        if (outcome.kind === "kept-beside") {
          await adoptKept(outcome.kept, earlier);
          return;
        }
        const unchanged = outcome.kind === "unchanged";
        const conflictSession = outcome.kind === "written" ? outcome.session : null;
        const confirmed = outcome.kind === "written" ? outcome.stored : val;
        if (outcome.kind === "written" && vaultAdapter.writeEditorText && current()) {
          setConflictInfo(conflictSession ? { conflictPath: conflictSession.workingCopyPath, working: true, foreignCopySnapshot: conflictSession.foreignCopySnapshot } : null);
        }
        const stored = confirmed;
        saveState.update({ baseInput: val });
        saveState.update({ savedRevision: revAtSave });
        saveState.update({ persisted: stored });
        // The file took this text: a copy kept beside it before holds another
        // text, and is never written into again.
        if (!unchanged) saveState.update({ kept: null });
        const sameRevision = saveState.revision === revAtSave;
        if (sameRevision) dirtyStore.set(path, false, saveState.id);
        if (current() && sameRevision) {
          const session = sessionRef.current;
          const live = session?.view.state.doc.toString() ?? contentRef.current;
          if (live === val) {
            session?.applyExternalText(stored);
            contentRef.current = stored;
            setContent(stored);
            saveState.update({ baseInput: stored });
            saveState.update({ dirty: false });
            dirtyStore.set(path, false, saveState.id);
            // Nothing was written, so nothing was learnt about a conflict.
            if (!conflictSession && !unchanged) setConflictInfo(null);
          }
        }
        if (draftVault) {
          // The file is written: a journal entry that cannot be cleared now (its module did not load, the journal
          // refused) is no failed save. It stays, and the next save of this note clears it (review of B1b, round 2).
          try {
            const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
            await clearDraft(draftVault, path, revAtSave, saveState.id);
            const recovered = saveState.recoveredDraft;
            if (recovered && sameRevision) {
              await clearDraft(draftVault, path, recovered.revision, recovered.sessionId);
              saveState.update({ recoveredDraft: null });
            }
          } catch (error) {
            console.error("Could not clear the journal entry of a saved note", error);
          }
        }
        // No file was touched: no index to refresh, and no "saved" to announce.
        if (unchanged) return;
        // The note is committed even if refreshing its derived index fails.
        try {
          if (indexer) {
            const storedPath = conflictSession?.workingCopyPath ?? path;
            let info: VaultFileInfo;
            try { info = await vaultAdapter.getFileInfo(storedPath); }
            catch { info = { path: storedPath, name: storedPath.split(/[/\\]/).pop()!, isDirectory: false, mtime: Date.now(), size: stored.length }; }
            const metaChanged = await indexer.indexFile(info);
            if (metaChanged) triggerFileTreeUpdate([path]);
          }
          window.dispatchEvent(new CustomEvent("plainva-note-saved", { detail: { path, vaultPath: draftVault } }));
        } catch (error) { console.error("Could not refresh the saved note index", error); }
      } catch (error) {
        // The file is no text and not even a copy beside it could be written:
        // the text stays in the editor and its journal, and the failed save
        // says why the file did not take it.
        if (error instanceof KeepBesideFailedError) {
          console.error("Could not keep the unsaved text beside the file", error.cause);
          if (current()) setSaveError(t("editor.notTextTitle"));
          throw error.notText;
        }
        const e = error as Error & { conflictPath?: string };
        console.error("Failed to save file", error);
        if (current()) {
          saveFailedVanishedRef.current = isVanishedFileFailure(error);
          // In the app's words (`errorText`): a module that did not load is not the browser's sentence.
          setSaveError(errorText(error));
          // Tried again by itself (`saveRetry.ts`) — not after a failure that is
          // surely final, and after about five minutes the timer rests until the
          // person types, saves or comes back to the window.
          saveRetry.failed(
            error,
            () => saveState.isActive() && loadedPathRef.current === path && saveState.dirty && !saveState.transferFrozen,
            () => void persistText(sessionRef.current?.view.state.doc.toString() ?? contentRef.current).catch(() => {}),
          );
          if (e.name === "ConflictError") {
            setConflictInfo({ conflictPath: e.conflictPath ?? "" });
            toast.warning(t("dialogs.conflictSavedMsg", { path: e.conflictPath ? conflictCopyLabel(e.conflictPath, i18n.language) : ".CONFLICT" }));
          }
        } else if (draftVault && !saveState.transferFrozen && !saveState.goneUnder && saveState.revision === revAtSave) {
          // The pane left this note — another note, the tab or the pane
          // closed — and its last try failed: the save is tried again by
          // itself beside the pane (`leftNoteSaves.ts`), as the phone's saver
          // does, until it goes through, the note is open again or the vault
          // closes. The text stays in the draft journal all along.
          // Before each try it asks whether the text is still owed: no
          // editor holds the note again — in this window, or in another one
          // (`leftNoteSaveDue`: the journal's newest entry is still this
          // text, the file still what this editor last knew).
          adoptLeftNoteSave({
            vaultPath: draftVault,
            path,
            epoch: saveState.epoch,
            retry: () => persistText(val),
            stillDue: async () => !saveState.isActive() && !EditorSaveLifetime.holds(draftVault, path) && !saveState.transferFrozen
              && saveState.revision === revAtSave && revAtSave > saveState.savedRevision && revAtSave > saveState.discardedRevision
              && await leftNoteSaveDue(
                { path, sessionId: saveState.id, revision: revAtSave, journaled: saveState.journaledRevision >= revAtSave, persisted: saveState.persisted },
                {
                  newestDraft: () => loadPart(() => import("../services/draftJournal")).then(({ readDraftStrict }) => readDraftStrict(draftVault, path)),
                  readTextFile: (p) => vaultAdapter.readTextFile(p),
                },
              ),
          }, error);
        }
        throw error;
      } finally {
        saveState.update({ activeWrites: saveState.activeWrites - 1 });
        if (current()) setIsSaving(saveState.activeWrites > 0);
      }
    });
  };

  const scheduleSave = (text: string | (() => string)) => {
    const getText = typeof text === "string" ? () => text : text;
    if (saveState.transferFrozen) return;
    // The person typed: their save comes in a second, and a failure after it waits one second again.
    saveRetry.reset();
    if (saveTimeoutRef.current) window.clearTimeout(saveTimeoutRef.current);
    if (!activePath || !vaultAdapter) return;
    const rev = saveState.nextRevision();
    saveTimeoutRef.current = window.setTimeout(() => {
      saveTimeoutRef.current = null;
      void persistText(getText()).catch(() => {});
    }, 1000); // 1s debounce
    // Draft journal (P2.4, R6): the dirty buffer is snapshotted while the
    // typing goes on — at most every 400 ms, also when it never pauses (the
    // shared writer, `draftJournal.ts` in @plainva/ui) — so a hard crash
    // between keystroke and save loses at most that window. A save that
    // covers the revision takes the buffered snapshot back and clears the
    // entry up to the revision it wrote; newer snapshots survive (latest wins).
    //
    // The snapshot is bound to THIS note (reviews of 2026-11-11 and -12):
    // - a text handed as a value (a read-mode edit, a ticked box) already is
    //   this note's text and is written as it is, whatever the pane does next —
    //   read mode has no editor session whose teardown would journal it;
    // - a getter like `liveText` reads whatever the pane shows when it is
    //   called, and the writer calls it up to an interval later. Once this
    //   editor lifetime no longer holds the note — another file loaded into the
    //   pane, the note moved on, the pane closed — it answers null and the
    //   snapshot is dropped, never written under this note's name; the live
    //   editor's teardown journals the final text itself (`persistText`).
    if (vaultPath) {
      const draftVault = vaultPath;
      const draftPath = activePath;
      const holds = () => saveState.isActive() && loadedPathRef.current === draftPath;
      const snapshot = typeof text === "string" ? text : () => (holds() ? text() : null);
      void loadPart(() => import("../services/draftJournal"))
        .then(({ writeDraft }) => writeDraft(draftVault, draftPath, snapshot, rev, saveState.id))
        .catch(() => {});
    }
  };

  // Session callback: a real (non-external) edit happened in the view.
  const onDocChanged = (view: EditorView) => {
    if (saveState.transferFrozen) return;
    // In the suggestion mode the view holds a COPY (V2): nothing is dirty,
    // nothing is saved, nothing is journaled - the copy is parked instead.
    if (suggestingRef.current) {
      if (activePath) {
        const copy = view.state.doc.toString();
        const base = suggestionBase(view.state);
        suggestParkRef.current.set(activePath, { copy, note: suggestNote, base: base ?? undefined });
        schedulePark(activePath, base, copy, suggestNote);
      }
      return;
    }
    saveState.update({ dirty: true });
    contentRef.current = view.state.doc.toString();
    if (activePath) dirtyStore.set(activePath, true, saveState.id);
    // E3: debounce the React-state mirror — the status bar / properties panel
    // and the read mode read from `content`, the editor itself never does, so
    // typing no longer re-renders this component per keystroke. Very large
    // documents mirror less often (P2.10): doc.toString() allocates the WHOLE
    // document per tick, a visible stall in the multi-MB range.
    const mirrorDelay = view.state.doc.length > 512_000 ? 2000 : 150;
    if (contentSyncTimeoutRef.current) window.clearTimeout(contentSyncTimeoutRef.current);
    contentSyncTimeoutRef.current = window.setTimeout(() => {
      contentSyncTimeoutRef.current = null;
      setContent(view.state.doc.toString());
    }, mirrorDelay);
    scheduleSave(() => view.state.doc.toString());
  };

  // Read-mode properties edits have no editor view; save the given text as-is.
  const applyNonViewEdit = (val: string) => {
    if (saveState.transferFrozen) return;
    if (val === contentRef.current) return;
    saveState.update({ dirty: true });
    if (activePath) dirtyStore.set(activePath, true, saveState.id);
    contentRef.current = val;
    setContent(val);
    scheduleSave(val);
  };

  // Read-mode task checkbox clicked (P3.1): flip the matching [ ]/[x] marker
  // in the source and run it through the normal save pipeline.
  const handleToggleTask = (index: number, checked: boolean) => {
    const result = toggleTaskAtIndex(contentRef.current, index, checked);
    if (result.changed) applyNonViewEdit(result.content);
  };
  /**
   * "Edit query" on a ```tasks block in the reading view (plan Tasks-Abfragen,
   * T5): back to writing, with the caret at the end of that line of the query
   * — the block then shows its text, as with the caret in it while writing.
   */
  const handleEditAtLine = (line: number) => {
    const next = lastEditModeRef.current || "live";
    setViewMode(next);
    if (activePath) rememberSessionViewMode(activePath, next);
    // Two frames: one for React to commit the mode, one for the editor to lay out.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const view = sessionRef.current?.view;
      if (!view) return;
      const target = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: target.to }, scrollIntoView: true });
      view.focus();
    }));
  };
  /** A box written as HTML — a checklist in a table cell (finding 2026-09-22). */
  const handleToggleHtmlBox = (index: number, checked: boolean) => {
    const result = setHtmlCheckboxChecked(contentRef.current, index, checked);
    if (result.changed) applyNonViewEdit(result.content);
  };

  // Print / save as PDF (P3.10): always prints the READ view — from live or
  // source mode the editor switches to read first (the CM surface with its
  // widgets does not print usefully), and the print waits until the read view
  // is drawn whole (`printWhenReady`): never a fixed number of frames, never
  // another note, and a read view that does not come says so.
  const handleMenuPrint = () => {
    if (viewMode !== "read") setViewMode("read");
    const say = printFailedReporter(t);
    readerPrint.request({
      state: () => printStateRef.current,
      findReader: () => readScrollRef.current?.querySelector<HTMLElement>(".markdown-reader") ?? null,
      print: (reader) => printFromMenu(reader, say),
      failed: () => say(new Error("the read view was not drawn in time")),
    });
  };

  // "Export as Markdown…" (issue #6): saved-state copy via the OS save dialog.
  const handleMenuExportMarkdown = () => {
    if (!activePath || !vaultAdapter) return;
    void loadPart(() => import("../services/exportNote"))
      .then(({ exportNoteAsMarkdown }) => exportNoteAsMarkdown(vaultAdapter, activePath))
      .catch((e) => { console.error("[Editor] markdown export failed", e); toast.error(t("editor.exportFailed")); });
  };

  // Send via email (mail-client E5): the LIVE document (view = source of truth)
  // opens the compose dialog — inline as the body, or as a .md attachment.
  const currentDocText = () => sessionRef.current?.view?.state.doc.toString() ?? "";
  const noteTitleFromPath = () => (activePath?.split("/").pop() ?? "").replace(/\.md$/i, "");
  const handleMenuSendMail = () => {
    if (!activePath) return;
    // Strip the YAML frontmatter from the body (it must not travel in the mail)
    // and lift a reply-as-note `to:` into the recipient field and its
    // `mailbox:` into the sender (E6).
    const text = currentDocText();
    const subject = noteTitleFromPath();
    void loadPart(() => import("@plainva/ui/mail")).then(({ noteMailPrefill }) => {
      const { to, from } = noteMailPrefill(text);
      window.dispatchEvent(new CustomEvent("plainva-compose-mail", { detail: { subject, markdown: stripFrontmatter(text), to, fromAddress: from } }));
    });
  };
  const handleMenuSendMailAttachment = () => {
    if (!activePath) return;
    const bytes = new TextEncoder().encode(currentDocText());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const name = activePath.split("/").pop() ?? "note.md";
    window.dispatchEvent(
      new CustomEvent("plainva-compose-mail", {
        detail: { subject: noteTitleFromPath(), markdown: "", attachments: [{ name, mime: "text/markdown", contentBase64: btoa(bin) }] },
      })
    );
  };

  const openExternalUrl = (url: string) => {
    openUrl(url).catch((err) => {
      toast.error(t("dialogs.openWebLinkErrorMsg", { error: err }));
    });
  };

  // Frontmatter edits from the properties panel. The CURRENT text comes from
  // the view (the source of truth while an editor is mounted) — the `content`
  // state may lag behind by the E3 debounce and would yield stale offsets.
  //
  // Only what stands in front of the note's text is exchanged: the properties
  // block, and with it a byte order mark the note starts with. A block that got
  // its first entry, lost its last one or merely changed is one and the same
  // step — and the empty block `---` on `---` is a block here like anywhere
  // else: it used to count as none, so the next entry landed in a second block
  // on top of it.
  const handlePropertiesChange = (newContent: string) => {
    const view = sessionRef.current?.view;
    if (view) {
      const current = view.state.doc.toString();
      const oldBlock = frontmatterSpan(current);
      const newBlock = frontmatterSpan(newContent);
      const headEnd = (text: string, block: typeof oldBlock) => block?.end ?? (text.charCodeAt(0) === 0xfeff ? 1 : 0);

      if (current.trim() === "") {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: newContent },
          selection: { anchor: newContent.length }
        });
      } else if (oldBlock || newBlock) {
        view.dispatch({
          changes: { from: 0, to: headEnd(current, oldBlock), insert: newContent.slice(0, headEnd(newContent, newBlock)) }
        });
      } else {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: newContent }
        });
      }
    } else {
      applyNonViewEdit(newContent);
    }
  };

  // Publish the live document to the shared channel (status bar + right-sidebar
  // Properties read from it) and bridge frontmatter edits back into this editor.
  useEffect(() => {
    // The GLOBAL channel is only driven by the focused pane (status bar +
    // right-sidebar Properties), so split panes don't fight over it. A scoped
    // channel (a floating peek) always publishes — it drives its own inline
    // Properties, independent of pane focus.
    if (ownsGlobalStats && !isActivePane) return;
    // A file shown as "not text" is no document to count, to read properties
    // of or to write them into (finding 2026-10-11): the status bar named it
    // UTF-8, and the Properties column wrote into it — which only keeps one
    // more copy beside it.
    const isDocument = !!activePath && !notText;
    channel.set({ path: activePath, content: isDocument ? content : "", kind: isDocument ? "markdown" : "none" });
  }, [activePath, content, notText, isActivePane, channel, ownsGlobalStats]);
  // Register a stable wrapper so the channel doesn't need re-registration on
  // every render (handlePropertiesChange is a fresh closure each time).
  const handlePropertiesChangeRef = useRef(handlePropertiesChange);
  useLayoutEffect(() => { handlePropertiesChangeRef.current = handlePropertiesChange; });
  useEffect(() => {
    if (ownsGlobalStats && !isActivePane) return;
    channel.registerApplyFrontmatter((c) => handlePropertiesChangeRef.current(c));
    return () => channel.registerApplyFrontmatter(null);
  }, [isActivePane, channel, ownsGlobalStats]);

  // Document icon + header color (W3): derived from the frontmatter block only,
  // so body edits on every keystroke don't re-parse YAML.
  const fmBlock = frontmatterBlockOf(content);
  const docMeta = React.useMemo(() => plainvaMetaFromBlock(fmBlock), [fmBlock]);
  // OKF 0.2 trust signals (plan P3a): the lifecycle badge in the read header
  // and the stale banner derive from the same block as the doc meta.
  const trustSignals = React.useMemo(() => trustSignalsFromBlock(fmBlock), [fmBlock]);
  const trustBadge = React.useMemo(() => trustBadgeOf(trustSignals), [trustSignals]);
  const staleSince = React.useMemo(() => staleSinceOf(trustSignals), [trustSignals]);
  const badgeTexts = React.useMemo(
    () => ({ statusDraft: t("docHeader.statusDraft"), statusDeprecated: t("docHeader.statusDeprecated") }),
    [t]
  );

  // Database context (plan P4): which database this note is a row of, its
  // parent and its sub-items. Derived from `.base` sources + the link index,
  // never written back; cached per (path, index version) so switching notes
  // does not re-parse every base. A failure leaves the bar hidden.
  const [dbContext, setDbContext] = useState<NoteDatabaseContext>(EMPTY_NOTE_DATABASE_CONTEXT);
  // Read as three values, not as `vaultContext`: the context object is a new
  // identity on every provider render, which would rebuild the context (and
  // re-parse every `.base`) on unrelated state changes.
  const { vaultAdapter: dbCtxAdapter, queryService: dbCtxQuery, fileTreeVersion: dbCtxVersion } = vaultContext;
  useEffect(() => {
    const adapter = dbCtxAdapter;
    const queryService = dbCtxQuery;
    const fileTreeVersion = dbCtxVersion;
    if (!activePath || !adapter || !queryService || isVirtualPath(activePath) || isBaseConfigPath(activePath)) {
      setDbContext(EMPTY_NOTE_DATABASE_CONTEXT);
      return;
    }
    let cancelled = false;
    void loadNoteDatabaseContextCached(adapter, queryService, activePath, fileTreeVersion).then((ctx) => {
      if (!cancelled) setDbContext(ctx);
    });
    return () => {
      cancelled = true;
    };
  }, [activePath, dbCtxAdapter, dbCtxQuery, dbCtxVersion]);

  // Current document text: the mounted view is the source of truth; the
  // `content` state (used in read mode) may lag by the E3 sync debounce.
  const currentText = () => sessionRef.current?.view.state.doc.toString() ?? content;

  // The note's icon and colour: written into the text this editor holds, by
  // the shared rules (`withNoteIcon`, `withNoteColor`) the phone's editor
  // follows too. A note that refuses the change — a block at its top that is
  // no YAML map — is said by `editedNoteProperties`; two handlers of their own
  // caught that here and wrote it to the console (finding 2026-10-09).
  const applyNoteProperties = (change: (text: string) => string) => {
    const next = editedNoteProperties(currentText(), change);
    if (next !== null) handlePropertiesChange(next);
  };

  // Slash commands `/icon` + `/header color` fire window events; anchor the
  // picker at the caret (fallback: top-left of the pane). The editor the
  // person works in answers (editorCommandTarget) — a pinboard entry window
  // is not the active pane, and the pane behind it must not take its `/icon`.
  useEffect(() => {
    const anchorAtCursor = (): { x: number; y: number } => {
      const view = sessionRef.current?.view;
      if (view) {
        const coords = view.coordsAtPos(view.state.selection.main.head);
        if (coords) return { x: coords.left, y: coords.bottom + 6 };
      }
      const rect = readScrollRef.current?.getBoundingClientRect();
      return { x: (rect?.left ?? 100) + 32, y: (rect?.top ?? 100) + 48 };
    };
    const onOpenIcon = () => { if (isCommandTarget()) setIconPicker(anchorAtCursor()); };
    const onOpenColor = () => { if (isCommandTarget()) setColorPicker(anchorAtCursor()); };
    const onOpenEmoji = () => { if (isCommandTarget()) setEmojiTextPicker(anchorAtCursor()); };
    window.addEventListener("plainva-open-icon-picker", onOpenIcon);
    window.addEventListener("plainva-open-header-color", onOpenColor);
    window.addEventListener("plainva-open-emoji-picker", onOpenEmoji);
    return () => {
      window.removeEventListener("plainva-open-icon-picker", onOpenIcon);
      window.removeEventListener("plainva-open-header-color", onOpenColor);
      window.removeEventListener("plainva-open-emoji-picker", onOpenEmoji);
    };
  }, [isCommandTarget]);

  const emojiPickerLabels: EmojiPickerLabels = {
    searchPlaceholder: t("emojiPicker.search"),
    clearSearch: t("sidebar.clearSearch"),
    recent: t("emojiPicker.recent"),
    remove: t("emojiPicker.remove"),
    noResults: t("emojiPicker.noResults"),
    modeEmoji: t("emojiPicker.modeEmoji"),
    modeIcons: t("emojiPicker.modeIcons"),
    tint: t("emojiPicker.tint"),
    tintDefault: t("emojiPicker.tintDefault"),
    tintCustom: t("emojiPicker.tintCustom"),
    categories: {
      smileys: t("emojiPicker.catSmileys"),
      people: t("emojiPicker.catPeople"),
      animals: t("emojiPicker.catAnimals"),
      food: t("emojiPicker.catFood"),
      activities: t("emojiPicker.catActivities"),
      travel: t("emojiPicker.catTravel"),
      objects: t("emojiPicker.catObjects"),
      symbols: t("emojiPicker.catSymbols"),
    },
    iconCategories: {
      knowledge: t("emojiPicker.iconCategories.knowledge"),
      work: t("emojiPicker.iconCategories.work"),
      tech: t("emojiPicker.iconCategories.tech"),
      people: t("emojiPicker.iconCategories.people"),
      media: t("emojiPicker.iconCategories.media"),
      life: t("emojiPicker.iconCategories.life"),
      nature: t("emojiPicker.iconCategories.nature"),
      travel: t("emojiPicker.iconCategories.travel"),
      finance: t("emojiPicker.iconCategories.finance"),
      symbols: t("emojiPicker.iconCategories.symbols"),
    },
  };

  useEffect(() => {
    const handleInsertText = (e: Event) => {
      // One editor takes the text (editorCommandTarget): with a pinboard entry
      // open over an embedded board, the host note took the template too.
      if (!isCommandTarget()) return;
      const customEvent = e as CustomEvent<{ text: string; cursorOffset?: number }>;
      const view = sessionRef.current?.view;
      if (view) {
        const textToInsert = customEvent.detail.text;
        const { cursorOffset } = customEvent.detail;
        const selection = view.state.selection.main;
        view.dispatch({
          changes: {
            from: selection.from,
            to: selection.to,
            insert: textToInsert,
          },
          // A template can mark the caret with {{cursor}}; otherwise land at the end.
          selection: { anchor: selection.from + (cursorOffset ?? textToInsert.length) },
        });
        view.focus();
      }
    };
    window.addEventListener("plainva-insert-text", handleInsertText);
    return () => window.removeEventListener("plainva-insert-text", handleInsertText);
  }, [isCommandTarget]);

  // Open the graphical table size picker at the caret (triggered by /table).
  useEffect(() => {
    const openPicker = () => {
      if (!isCommandTarget()) return;
      const view = sessionRef.current?.view;
      if (!view) return;
      const pos = view.state.selection.main.head;
      const coords = view.coordsAtPos(pos);
      setTablePicker({ x: coords?.left ?? 240, y: coords?.bottom ?? 160, pos });
    };
    window.addEventListener("plainva-open-table-picker", openPicker);
    return () => window.removeEventListener("plainva-open-table-picker", openPicker);
  }, [isCommandTarget]);

  // Jump to a heading (outline click, #10). Only the active pane responds so a
  // split doesn't scroll both editors; live/source scroll the CodeMirror view,
  // read mode scrolls the heading element within THIS pane's container (#4).
  // Returns false when the place is not there yet (read view not painted,
  // session not mounted) so a caller may retry a frame later.
  const jumpToHeading = useCallback((line?: number, slug?: string): boolean => {
    if (viewMode === 'read') {
      const root = readScrollRef.current?.querySelector(".markdown-reader");
      if (!root) return false;
      const escaped = slug?.replace(/["\\]/g, "\\$&");
      const selector = escaped ? `[id="${escaped}"]` : `[data-source-line="${line}"]`;
      const el = Array.from(root.querySelectorAll(selector)).find((element) => element.closest(".markdown-reader") === root);
      if (!el) return false;
      (el as HTMLElement).scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    }
    const view = sessionRef.current?.view;
    if (!view || !line) return false;
    jumpToLineTop(view, line, { focus: true });
    return true;
  }, [viewMode]);
  useEffect(() => {
    const onGoto = (e: Event) => {
      if (!isActivePane) return;
      const detail = (e as CustomEvent).detail || {};
      jumpToHeading(detail.line as number | undefined, detail.slug as string | undefined);
    };
    window.addEventListener("plainva-goto-heading", onGoto);
    return () => window.removeEventListener("plainva-goto-heading", onGoto);
  }, [isActivePane, jumpToHeading]);

  // An anchor link (issue #92): `[[Note#Heading]]`, `[[#Heading]]`,
  // `[text](#heading)`, `[[Note#^block]]`. Resolved against THIS pane's
  // text — the literal heading, then the GitHub slug, then the block id — and
  // taken to the outline's own jump. A miss says so; before this a click on
  // `[[#Heading]]` did nothing at all. Retries a few frames, because the
  // note may still be painting when the park is consumed.
  const anchorRafRef = useRef(0);
  const applyAnchor = useCallback((anchor: string) => {
    const text = sessionRef.current?.view.state.doc.toString() ?? contentRef.current;
    const hit = resolveAnchor(text, anchor);
    if (!hit) {
      toast.warning(t("dialogs.anchorNotFoundMsg", { anchor: anchor.replace(/^#/, ""), defaultValue: 'Section "{{anchor}}" not found.' }));
      return;
    }
    cancelAnimationFrame(anchorRafRef.current);
    const tick = (left: number) => {
      if (jumpToHeading(hit.line, hit.slug ?? undefined) || left <= 0) return;
      anchorRafRef.current = requestAnimationFrame(() => tick(left - 1));
    };
    tick(60);
  }, [jumpToHeading, t]);
  useEffect(() => {
    if (!isActivePane) return;
    const onAnchor = (e: Event) => {
      const d = (e as CustomEvent).detail as { path?: string } | undefined;
      if (!d?.path || d.path !== activePath) return;
      const a = consumePendingAnchorJump(d.path);
      if (a) applyAnchor(a);
    };
    window.addEventListener(ANCHOR_JUMP_EVENT, onAnchor);
    return () => window.removeEventListener(ANCHOR_JUMP_EVENT, onAnchor);
  }, [isActivePane, activePath, applyAnchor]);
  useEffect(() => {
    if (!isActivePane || isLoading || !activePath) return;
    const a = consumePendingAnchorJump(activePath);
    if (!a) return;
    let tries = 120;
    const wait = () => {
      if (loadedPathRef.current !== activePath && tries-- > 0) { anchorRafRef.current = requestAnimationFrame(wait); return; }
      applyAnchor(a);
    };
    anchorRafRef.current = requestAnimationFrame(wait);
  }, [isActivePane, isLoading, activePath, applyAnchor]);
  useEffect(() => () => cancelAnimationFrame(anchorRafRef.current), []);

  // Print via the command palette (P3.10): the palette dispatches one window
  // event; only the active pane prints, like the outline jump above.
  useEffect(() => {
    const onPrint = () => { if (isActivePane) handleMenuPrint(); };
    window.addEventListener("plainva-print-active", onPrint);
    return () => window.removeEventListener("plainva-print-active", onPrint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActivePane, viewMode]);

  // Toggle the view mode from the global keyboard shortcuts: Mod+E flips
  // reading↔editing (restoring the last edit sub-mode), Mod+Shift+E flips live
  // preview↔source. Only the active pane reacts; managed OKF index.md stays
  // locked to reading.
  useEffect(() => {
    const onToggle = (e: Event) => {
      // A plain text file has one mode; the shortcuts must not reach past the
      // hidden buttons and put a `.csv` into the markdown reader.
      if (!isActivePane || managedIndex || isPlainText) return;
      const axis = (e as CustomEvent).detail?.axis as "read" | "source" | undefined;
      let next: EditorViewMode | null = null;
      if (axis === "read") {
        if (viewMode === "read") next = lastEditModeRef.current || "live";
        else { lastEditModeRef.current = viewMode; next = "read"; }
      } else if (axis === "source") {
        next = viewMode === "source" ? "live" : "source";
      }
      if (next && next !== viewMode) {
        setViewMode(next);
        if (activePath) rememberSessionViewMode(activePath, next);
      }
    };
    window.addEventListener("plainva-toggle-view-mode", onToggle);
    return () => window.removeEventListener("plainva-toggle-view-mode", onToggle);
  }, [isActivePane, managedIndex, isPlainText, viewMode, activePath]);

  // Rename the active note from the global F2 shortcut (mirrors the ⋮ menu,
  // including the save-flush + link-update chain).
  useEffect(() => {
    const onRename = () => { if (isActivePane) void handleMenuRename(); };
    window.addEventListener("plainva-rename-active", onRename);
    return () => window.removeEventListener("plainva-rename-active", onRename);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActivePane]);

  // Open the calendar at the caret when the @-menu's "Datum wählen…" is chosen.
  useEffect(() => {
    const open = (e: Event) => {
      const pos = (e as CustomEvent).detail?.pos as number | undefined;
      const view = sessionRef.current?.view;
      if (!view || pos == null) return;
      const coords = view.coordsAtPos(Math.min(pos, view.state.doc.length));
      setDateMention({ x: coords?.left ?? 240, y: coords?.bottom ?? 160, pos });
    };
    window.addEventListener("plainva-open-date-mention", open);
    return () => window.removeEventListener("plainva-open-date-mention", open);
  }, []);

  // Insert the chosen date as a dynamic `@YYYY-MM-DD` token at the saved caret.
  const handleDateMentionSelect = (iso: string) => {
    const view = sessionRef.current?.view;
    if (view && dateMention) {
      const pos = Math.min(dateMention.pos, view.state.doc.length);
      const token = `@${iso}`;
      view.dispatch({ changes: { from: pos, insert: token }, selection: { anchor: pos + token.length }, userEvent: "input" });
      view.focus();
    }
    setDateMention(null);
  };

  // Insert a `![[path]]` base embed at a document position (#8).
  const embedBaseAtPos = (basePath: string, pos: number) => {
    const view = sessionRef.current?.view;
    if (!view) return;
    const p = Math.min(pos, view.state.doc.length);
    const text = baseEmbedText(basePath);
    view.dispatch({ changes: { from: p, insert: text }, selection: { anchor: p + text.length }, userEvent: "input" });
    view.focus();
  };

  // Create a new inline `.base` in the current note's folder and embed it.
  const createAndEmbedBase = useCallback(async (pos: number) => {
    if (!vaultAdapter || !indexer || !activePath) return;
    try {
      const folder = folderOf(activePath);
      const newPath = await createInlineBase(vaultAdapter, folder, t("editor.inlineBaseDefaultName", { defaultValue: "Datenbank" }), t("database.viewTable", { defaultValue: "Table" }));
      await applyIndexChanges(indexer, { added: [newPath] });
      triggerFileTreeUpdate();
      embedBaseAtPos(newPath, pos);
    } catch (e) {
      // Said with its reason, in both shells (Sammelplan § 3.63 no. 1): it ended in the console.
      console.error("Failed to create inline base", e);
      toast.error(t("writeFailed.newDatabase", { reason: errorText(e) }));
    }
  }, [vaultAdapter, indexer, activePath, t, triggerFileTreeUpdate]);

  // Open the .base picker (/ menu) or create one directly (@ / slash "new base").
  useEffect(() => {
    const openPicker = (e: Event) => { if (isCommandTarget()) setBasePicker({ pos: (e as CustomEvent).detail?.pos ?? 0 }); };
    const createBase = (e: Event) => { if (isCommandTarget()) void createAndEmbedBase((e as CustomEvent).detail?.pos ?? 0); };
    window.addEventListener("plainva-open-base-picker", openPicker);
    window.addEventListener("plainva-create-inline-base", createBase);
    return () => {
      window.removeEventListener("plainva-open-base-picker", openPicker);
      window.removeEventListener("plainva-create-inline-base", createBase);
    };
  }, [createAndEmbedBase, isCommandTarget]);

  // Wrap the current selection with Markdown markers (selection toolbar, #5).
  // Selection toolbar (#5). Inline formats TOGGLE: applying again removes the
  // markers instead of stacking them (feedback). Link always wraps.
  const applyFormat = (action: FormatAction) => {
    const view = sessionRef.current?.view;
    if (!view) return;
    // Shared with the phone since S18: the six actions must not differ.
    applySelectionFormat(view, action, () =>
      toast.info(t("editor.fmtMultilineLink", { defaultValue: "Links können nur innerhalb einer Zeile erstellt werden." })),
    );
  };

  useEffect(() => {
    const onConflict = (event: Event) => {
      const detail = (event as CustomEvent<{ view?: EditorView }>).detail;
      if (detail?.view !== sessionRef.current?.view) return;
      toast.info(t("editor.blockFormatConflict", { defaultValue: "Eine Zeile kann nicht gleichzeitig Überschrift und Aufgabe sein. Nutze Fett für einen hervorgehobenen Aufgabentitel." }));
    };
    window.addEventListener("plainva-editor-block-format-conflict", onConflict);
    return () => window.removeEventListener("plainva-editor-block-format-conflict", onConflict);
  }, [t]);

  // Open a clicked in-app link. Shared by the wiki-link plugin, the rendered
  // table-cell links (tableLinkHandlers) and the comments beside the note.
  //
  // `kind` says how the link is written (issue #61). What follows from it is
  // the desktop's one opener's to say (`services/openLink`): a wiki link names
  // a note, and where none answers the note is offered; a Markdown link is
  // read from this note's folder first, and a path that leads nowhere is a
  // missing file — never a new note called `../_resources/x.mp3.md`.
  const openWikiTarget = async (linkText: string, newTab: boolean, kind?: LinkKind, anchor?: string | null) => {
    if (!onOpenPath) return;
    await openLink(
      { text: linkText, kind: kind === "markdown" ? "markdown" : "wiki", sourcePath: activePath ?? undefined, anchor },
      { queryService, vaultAdapter, onOpenPath, newTab, onSameNoteAnchor: applyAnchor, t },
    );
  };

  // Block handle menu + drag reorder (#7).
  useEffect(() => {
    const onMenu = (e: Event) => {
      const d = (e as CustomEvent).detail as { from: number; x: number; y: number };
      setBlockMenu({ from: d.from, x: d.x, y: d.y });
    };
    const onMove = (e: Event) => {
      const d = (e as CustomEvent).detail as { from: number; targetFrom: number };
      const view = sessionRef.current?.view;
      if (!view) return;
      // Shared with the mobile shell (R1.2): list-separator guards included.
      performBlockMove(view, d.from, d.targetFrom);
    };
    window.addEventListener("plainva-open-block-menu", onMenu);
    window.addEventListener("plainva-move-block", onMove);
    return () => {
      window.removeEventListener("plainva-open-block-menu", onMenu);
      window.removeEventListener("plainva-move-block", onMove);
    };
  }, []);

  // "Copy link" / "Copy block link" at a line (F2): from the block menu and
  // the right-click menu. The id a block needs is typed into this editor.
  const copyLinkAt = useStableHandler(async (pos: number, mode: LineLinkMode) => {
    const view = sessionRef.current?.view;
    if (!view || !activePath) return;
    const notes = queryService ? await queryService.listNotes().then((list) => list.map((n) => n.path)).catch(() => [] as string[]) : [];
    if (sessionRef.current?.view !== view) return;
    await copyLineLink(view, pos, mode, { notePath: activePath, vaultName: desktopVaultLinkName(vaultPath), wikiName: wikiTargetForPath(activePath, [...notes, activePath]) });
  });

  const handleBlockAction = (action: BlockAction) => {
    const view = sessionRef.current?.view;
    if (view && blockMenu) applyBlockAction(view, blockMenu.from, action);
    setBlockMenu(null);
    view?.focus();
  };

  // Smart paste (#10), OS file drop (P3.2) and the file picker (#56) share one
  // import: the file is copied into the attachment folder, images embed as
  // ![[…]], everything else links as [[…]]. Dropped, copied and picked files
  // keep their original name (numbered on collision); clipboard bitmaps arrive
  // without one and get a timestamp. The naming and the reference live in
  // @plainva/ui so the phone produces the same thing — it used to write
  // `![[Report.pdf]]` and draw a broken image for it.
  const importBytesAtSelection = async (file: { name: string; mime: string; bytes: Uint8Array }) => {
    const view = sessionRef.current?.view;
    if (!view || !vaultAdapter || !activePath) return;
    try {
      // The folder is a setting now (S17). It used to be "beside the note",
      // which scatters attachments across every folder that ever received one
      // and leaves them behind when the note moves. An empty setting keeps the
      // old behaviour on purpose.
      const configured = (await getSettingsStore().then((st) => st.get<string>(attachmentFolderKey(vaultPath ?? "")))) ?? "Attachments";
      const { path, insert } = await importAttachment(
        file,
        { configuredFolder: configured, noteFolder: folderOf(activePath) },
        {
          exists: (candidate) => vaultAdapter.exists(candidate),
          createDir: (dir) => vaultAdapter.createDir(dir),
          writeBinaryFile: (p, bytes) => vaultAdapter.writeBinaryFile(p, bytes),
        },
      );
      if (indexer) { await indexer.indexPath(path); triggerFileTreeUpdate([path]); }
      const sel = view.state.selection.main;
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: "input" });
    } catch (e) {
      console.error("Failed to import file", e);
      toast.error(t("editor.fileImportFailed", { name: file.name || "?" }));
    }
  };

  const importFileAtSelection = async (file: File) =>
    importBytesAtSelection({ name: file.name || "", mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });

  /**
   * Attach a file from the computer (issue #56). Until now dragging from the
   * file manager was the ONLY way to get an arbitrary file into a note — a
   * gesture nobody discovers from inside the app, and one that a maximised
   * window makes awkward.
   *
   * The dialog gives paths, not File objects, so the bytes come from plugin-fs
   * and the MIME type is left empty on purpose: importAttachment falls back to
   * the file extension, which is the only signal a path carries.
   */
  const attachFile = useStableHandler(async () => {
    if (!vaultAdapter || !activePath) return;
    let picked: string | string[] | null;
    try {
      const { open } = await loadPart(() => import("@tauri-apps/plugin-dialog"));
      picked = await open({ multiple: true, title: t("editor.attachFile", { defaultValue: "Datei anhängen…" }) });
    } catch (e) {
      console.error("Failed to open the file dialog", e);
      return;
    }
    if (!picked) return; // Dismissed.
    const paths = Array.isArray(picked) ? picked : [picked];
    for (const p of paths) {
      const name = p.split(/[/\\]/).pop() ?? p;
      try {
        const bytes = await readFile(p);
        await importBytesAtSelection({ name, mime: "", bytes });
      } catch (e) {
        console.error("Failed to read the picked file", e);
        toast.error(t("editor.attachFileFailed", { name, error: errorText(e) }));
      }
    }
  });

  // The slash command reaches every mounted editor, so only the focused pane
  // may answer — in a split the file would otherwise land wherever the first
  // listener happened to be. Its own effect (rather than a line in the picker
  // effect above) because `attachFile` is declared down here: a const is not
  // hoisted, and reading it earlier is a runtime error, not a lint nicety.
  useEffect(() => {
    const onAttachFile = () => { if (isCommandTarget()) void attachFile(); };
    window.addEventListener("plainva-attach-file", onAttachFile);
    return () => window.removeEventListener("plainva-attach-file", onAttachFile);
  }, [isCommandTarget, attachFile]);

  const handlePaste = (event: ClipboardEvent, view: EditorView): boolean => {
    const cd = event.clipboardData;
    if (!cd) return false;
    const sel = view.state.selection.main;
    // The decision is shared with the phone (S17) so a paste means the same
    // thing on both; only the storing differs.
    const plan = planPaste(Array.from(cd.files || []), cd.getData("text/plain"), {
      empty: sel.empty,
      text: view.state.sliceDoc(sel.from, sel.to),
    });
    if (plan.kind === "file" && vaultAdapter && activePath) {
      event.preventDefault();
      void importFileAtSelection(plan.file);
      return true;
    }
    if (plan.kind === "link") {
      event.preventDefault();
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert: plan.insert }, selection: { anchor: sel.from + plan.insert.length }, userEvent: "input" });
      return true;
    }
    // HTML and no text (issue #214): its text, the way a text paste goes.
    return pasteWithoutText(event, view);
  };

  // OS file drop into the editor (P3.2): the sibling of smart paste — every
  // switcher tries dragging a file from the Explorer as one of the first
  // things. Text drags (CodeMirror selection drags) carry no files.
  const handleDrop = (event: DragEvent, view: EditorView): boolean => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 0 || !vaultAdapter || !activePath) return false;
    event.preventDefault();
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos != null) view.dispatch({ selection: { anchor: pos } });
    void (async () => {
      for (const file of files) {
        await importFileAtSelection(file);
      }
    })();
    return true;
  };

  // Insert a GFM table of the chosen size at the saved caret position.
  const handleTableSelect = (rows: number, cols: number) => {
    const view = sessionRef.current?.view;
    if (view && tablePicker) {
      const pos = Math.min(tablePicker.pos, view.state.doc.length);
      const docLen = view.state.doc.length;
      const built = buildMarkdownTable(rows, cols, t("editor.tableColumn", { defaultValue: "Spalte" }));
      const prev = pos >= 1 ? view.state.sliceDoc(pos - 1, pos) : "";
      const prevPrev = pos >= 2 ? view.state.sliceDoc(pos - 2, pos - 1) : "";
      const next = pos < docLen ? view.state.sliceDoc(pos, pos + 1) : "";
      const nextNext = pos + 1 < docLen ? view.state.sliceDoc(pos + 1, pos + 2) : "";
      const { insert, caretOffset } = planTableInsertion(built.text, prev, prevPrev, next, nextNext);
      // Land the caret on the line after the table so it renders as a widget
      // right away (TS3: cells are edited by clicking them, not the raw source).
      const caret = Math.min(pos + caretOffset, docLen + insert.length);
      view.dispatch({
        changes: { from: pos, insert },
        selection: { anchor: caret },
        userEvent: "input",
      });
      view.focus();
    }
    setTablePicker(null);
  };

  // Open the table row/column context menu (dispatched by the live table widget
  // on right-click). Coordinates are viewport-relative.
  useEffect(() => {
    const open = (e: Event) => {
      const d = (e as CustomEvent).detail as {
        x: number; y: number; from: number; to: number;
        kind: "header" | "body"; rowIndex: number; colIndex: number; align: TableAlignValue;
      };
      setTableMenu(d);
    };
    window.addEventListener("plainva-open-table-menu", open);
    return () => window.removeEventListener("plainva-open-table-menu", open);
  }, []);

  /**
   * The widget the reader asked to comment on (Stufe E, E1).
   *
   * A widget click carries no text selection, and selecting the widget's range
   * instead would flip live preview back to raw Markdown - the very view the
   * reader was pointing at. So the target is parked here and `postComment`
   * prefers it over the live selection.
   */
  const commentTargetRef = useRef<{ from: number; to: number; display: AnchorFrameHint; anchor?: WorkspaceCommentAnchor } | null>(null);
  /** Frontmatter key a comment was started on, parked until the composer posts. */
  const propertyTargetRef = useRef<string | null>(null);

  /**
   * Start a comment on a frontmatter property (plan Stufe E, section E2).
   *
   * The Properties panel is NOT rendered by this editor - the right sidebar and
   * a peek window render it - so the request arrives through
   * `propertyCommentStore`, which compares its path against ours before it lets
   * anything through.
   *
   * Parks the KEY, not a range: a property has none, and the two routes must not
   * be folded together (see `postComment`).
   */
  const requestPropertyComment = useCallback((key: string) => {
    propertyTargetRef.current = key;
    commentTargetRef.current = null;
    const value = readFrontmatterPath(contentRef.current, [key]);
    const shown = propertyValueText(value);
    // The column shows a quote to compose against. A value that has no short
    // reading leaves the key, which is what the anchor stores too.
    setSelectionQuote(shown.length > 0 ? shown : key);
  }, []);

  // Publish the counts of the note we show, keyed BY that path: a peek on
  // another note must never inherit them. Publishing is a no-op on unchanged
  // input, so this effect cannot loop through the subscribers.
  useEffect(() => {
    if (!activePath || !workspaceCanReadComments) {
      propertyCommentStore.clear();
      return;
    }
    propertyCommentStore.publish(activePath, propertyCommentCounts, workspaceCanComment && !workspaceReadOnly);
  }, [activePath, workspaceCanReadComments, workspaceCanComment, workspaceReadOnly, propertyCommentCounts]);

  useEffect(() => {
    propertyCommentStore.registerRequest(requestPropertyComment);
    return () => propertyCommentStore.registerRequest(null);
  }, [requestPropertyComment]);

  // The parked property request (finding 2026-09-04), once the note's text is
  // here: the composer quotes the value, and quoting the key because the file
  // had not loaded yet would be a worse first impression than one frame later.
  useEffect(() => {
    if (!pendingPropertyJump || content.length === 0) return;
    requestPropertyComment(pendingPropertyJump);
    setPendingPropertyJump(null);
  }, [pendingPropertyJump, content, requestPropertyComment]);

  // A closed editor leaves no counts behind: the panel outlives it (the sidebar
  // keeps rendering), and a stale number would point at a note nobody has open.
  useEffect(() => () => propertyCommentStore.clear(), []);

  const requestWidgetComment = useCallback((req: { from: number; to: number; display: AnchorFrameHint }) => {
    const view = sessionRef.current?.view;
    const source = view?.state.doc.toString();
    commentTargetRef.current = source === undefined ? req : { ...req, anchor: buildCommentAnchor(source, req.from, req.to, mintAnchorMarkerId(source), req.display) };
    // The column shows a quote to compose against; a widget has none of its own,
    // so it borrows the Markdown it replaces.
    if (view) setSelectionQuote(view.state.sliceDoc(req.from, Math.min(req.to, req.from + 120)));
    // The compose box lives in the column: asking to comment opens it (K3).
    setCommentColumnSession("open");
  }, []);

  // Apply a context-menu action. The model is re-parsed from the current
  // document (the source of truth) so the mutation always targets fresh state.
  const handleTableMenuAction = (action: TableMenuAction) => {
    const view = sessionRef.current?.view;
    if (view && tableMenu) {
      const { from, to, kind, rowIndex, colIndex } = tableMenu;
      const safeTo = Math.min(to, view.state.doc.length);
      // Comment on the cell (Stufe E, E1). No model parse: the anchor covers the
      // table's source range, the coordinates only say which cell to frame.
      if (action === "cell-comment") {
        requestWidgetComment({ from, to: safeTo, display: { kind: "tableCell", row: kind === "header" ? 0 : rowIndex + 1, column: colIndex } });
        setTableMenu(null);
        return;
      }
      // Delete the whole table (requirement #9): drop the table's source range plus
      // one trailing newline so no empty line is left behind. No model parse needed.
      if (action === "table-delete") {
        let end = safeTo;
        if (end < view.state.doc.length && view.state.sliceDoc(end, end + 1) === "\n") end++;
        view.dispatch({ changes: { from, to: end, insert: "" }, userEvent: "input" });
        view.focus();
        setTableMenu(null);
        return;
      }
      const table = tableInRange(view.state, from, safeTo);
      const model = table.model;
      if (model) {
        let next = model;
        switch (action) {
          case "row-above": next = insertRow(model, kind === "header" ? 0 : rowIndex); break;
          case "row-below": next = insertRow(model, kind === "header" ? 0 : rowIndex + 1); break;
          case "row-delete": next = deleteRow(model, rowIndex); break;
          case "col-left": next = insertColumn(model, colIndex); break;
          case "col-right": next = insertColumn(model, colIndex + 1); break;
          case "col-delete": next = deleteColumn(model, colIndex); break;
          case "align-left": next = setColumnAlign(model, colIndex, "left"); break;
          case "align-center": next = setColumnAlign(model, colIndex, "center"); break;
          case "align-right": next = setColumnAlign(model, colIndex, "right"); break;
        }
        // Nothing is written where the range is no longer a table that can be written in place.
        const text = table.write(next);
        if (text !== null) view.dispatch({ changes: { from, to: safeTo, insert: text }, userEvent: "input" });
        view.focus();
      }
    }
    setTableMenu(null);
  };

  // Keep the mirror in sync for effects that read the latest content without
  // depending on it (declared BEFORE the session mount effect: layout effects
  // run in declaration order).
  useLayoutEffect(() => { contentRef.current = content; });

  // Jump-to-match from the sidebar search (plan Suche P5/O1). The click parks
  // the request in the searchJump store — this pane may not even be mounted
  // yet (lazy Editor, first file open). Two consumers pick it up one-shot:
  // the poke event (already-mounted pane, incl. "file already open") and the
  // load effect below (pane mounted/switched after the click). Execution
  // retries per animation frame until content is loaded and painted; the
  // selection itself is the highlight.
  const searchJumpRafRef = useRef(0);
  const viewModeRef = useRef(viewMode);
  useEffect(() => { viewModeRef.current = viewMode; });
  const startSearchJump = useStableHandler((jump: SearchJump) => {
    cancelAnimationFrame(searchJumpRafRef.current);
    const tick = (attemptsLeft: number) => {
      if (attemptsLeft <= 0) return;
      const retry = () => { searchJumpRafRef.current = requestAnimationFrame(() => tick(attemptsLeft - 1)); };
      if (loadedPathRef.current !== jump.path) return retry();
      if (viewModeRef.current === 'read') {
        // The read view has no lines; a backlink's jump (P7) carries the line
        // text as its term for exactly this case.
        if (!jump.term) return;
        const root = readScrollRef.current;
        const addressed = resolveSearchJump(contentRef.current, jump);
        if (jump.from !== undefined && !addressed) { toast.info(t("searchResults.changed")); return; }
        const range = root ? (addressed && (jump.from !== undefined || jump.line !== undefined) ? findSourceTextRange(root, addressed.from, addressed.to, contentRef.current) : findTextRange(root, jump.term)) : null;
        if (!range) return retry(); // read view may not have painted yet
        selectAndRevealRange(range);
        return;
      }
      const view = sessionRef.current?.view;
      if (!view) return retry(); // session mounts in a layout effect
      // A backlink names its line (P7); the search names a term.
      const match = resolveSearchJump(view.state.doc.toString(), jump);
      if (!match) { if (jump.from !== undefined) toast.info(t("searchResults.changed")); return; }
      selectAndCenter(view, match.from, match.to);
      view.focus();
    };
    // A result click can also commit navigation state and replace reader text
    // nodes. Select after that commit so the native range survives the click.
    searchJumpRafRef.current = requestAnimationFrame(() => tick(120));
  });
  useEffect(() => {
    if (!isActivePane) return;
    const onSearchJump = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string } | undefined;
      const jump = consumePendingSearchJump(detail?.path ?? null);
      if (jump) startSearchJump(jump);
    };
    window.addEventListener('plainva-search-jump', onSearchJump);
    return () => window.removeEventListener('plainva-search-jump', onSearchJump);
  }, [isActivePane, startSearchJump]);
  useEffect(() => {
    if (!isActivePane || isLoading || !activePath) return;
    const jump = consumePendingSearchJump(activePath);
    if (jump) startSearchJump(jump);
  }, [isActivePane, isLoading, activePath, startSearchJump]);
  useEffect(() => () => cancelAnimationFrame(searchJumpRafRef.current), []);

  // `{{cursor}}` of a template the note was just created from (plan
  // Vorlagen-Engine, P3). Same two consumers and the same retry loop as the
  // search jump above — the pane is usually mounted only AFTER the file was
  // written. Read mode has no caret, so the jump simply does not apply there.
  //
  // Who is handed the caret, and whether the text gets the keyboard with it,
  // is one rule (`takeTemplateCaret`): the pane the person works in, and a
  // window for the note it shows — both with the keyboard (decision E5).
  const caretRafRef = useRef(0);
  const startTemplateCaret = (caret: { path: string; offset: number; focus: boolean }) => {
    cancelAnimationFrame(caretRafRef.current);
    const tick = (attemptsLeft: number) => {
      if (attemptsLeft <= 0) return;
      const retry = () => { caretRafRef.current = requestAnimationFrame(() => tick(attemptsLeft - 1)); };
      if (loadedPathRef.current !== caret.path) return retry();
      if (viewModeRef.current === 'read') return;
      const view = sessionRef.current?.view;
      if (!view) return retry();
      // A place in the text this editor holds: `parkTemplateCaret` counted it
      // over from the file as it was written. Clamped all the same — the file
      // may have changed between that write and this load.
      const pos = Math.min(Math.max(caret.offset, 0), view.state.doc.length);
      selectAndCenter(view, pos);
      if (caret.focus) view.focus();
    };
    tick(120);
  };
  // The poke names a note a pane is about to show. The peek window does not
  // listen: it would take the caret of a note that is opening in a tab.
  useEffect(() => {
    if (!isActivePane) return;
    const onCaret = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string } | undefined;
      const caret = takeTemplateCaret(detail?.path ?? null, "pane");
      if (caret) startTemplateCaret(caret);
    };
    window.addEventListener('plainva-template-caret', onCaret);
    return () => window.removeEventListener('plainva-template-caret', onCaret);
  }, [isActivePane]);
  // The note this editor shows, once it is loaded. A window's editor asks here
  // too, and it is never the active pane: the peek window, where a database
  // opens the entry it has just made, and the pinboard's entry window (nothing
  // is parked for its draft on this shell; it places its caret from the draft).
  const caretSurface = isActivePane ? "pane" : peek ? "preview" : null;
  useEffect(() => {
    if (!caretSurface || isLoading || !activePath) return;
    const caret = takeTemplateCaret(activePath, caretSurface);
    if (caret) startTemplateCaret(caret);
  }, [caretSurface, isLoading, activePath]);
  useEffect(() => () => cancelAnimationFrame(caretRafRef.current), []);

  // A new path starts without a remembered identity; a reload of the same path
  // (the vanish check below) keeps the one it had.
  useEffect(() => { knownIdentityRef.current = null; setVanished(null); }, [activePath]);

  // Load content when activePath changes
  useEffect(() => {
    if (!vaultAdapter || !activePath) {
      loadedPathRef.current = null;
      saveState.update({ persisted: null });
      setContent("");
      setIsLoading(false);
      setSaveError(null);
      return;
    }

    let isMounted = true;
    loadedPathRef.current = null;
    saveState.update({ persisted: null });
    setIsLoading(true);
    setLoadError(null);
    setNotText(false);
    setConflictInfo(null);
    setDraftOffer(null);
    // Wait for an in-flight write to this file (P1.7) — loading mid-write
    // would show the pre-write content and re-save it over the newer text.
    const inFlight = pendingWriteFor(vaultPath ?? "", activePath);
    const readAfterWrites = Promise.resolve(inFlight).catch(() => {}).then(async () => {
      const conflict = await vaultAdapter.getConflictSession?.(activePath);
      if (isMounted && conflict) setConflictInfo({ conflictPath: conflict.workingCopyPath, working: true, foreignCopySnapshot: conflict.foreignCopySnapshot });
      return vaultAdapter.readTextFile(conflict?.workingCopyPath ?? activePath);
    });
    readAfterWrites.then(text => {
      if (isMounted) {
        loadedPathRef.current = activePath;
        // One rule for both shells (C15, S13; finding 2026-10-08): the editor
        // gets `\n` text without a byte order mark, the save gets the shape to
        // put back — the file's own, for a note as for any other text file
        // (since 2026-10-09) — and a file whose bytes do not agree with its
        // name is not shown at all. The check runs on the decoded text we
        // already hold: a 0x00 byte decodes to U+0000, so this is the same
        // evidence without a second read.
        const opened = openEditorText(activePath, text);
        if (!opened) {
          setNotText(true);
          setIsLoading(false);
          lookBesideRef.current(activePath, () => isMounted);
          return;
        }
        saveState.update({ shape: opened.shape });
        // A new buffer from here: a copy kept beside the file for the one
        // before holds another text, and is never written into again. Here,
        // not where the load began — a save of that buffer still queued, which
        // the load waited for, kept into that buffer's copy, and may have said
        // "not text" for a file that is text again by now.
        saveState.update({ kept: null });
        setNotText(false);
        const normalized = opened.text;
        // The freshly loaded disk state counts as "our" persisted baseline.
        saveState.update({ persisted: normalized });
        saveState.update({ baseInput: normalized });
        contentRef.current = normalized;
        setContent(normalized);
        setIsLoading(false);
        if (vaultAdapter.acknowledgeExternalUpdate) {
          vaultAdapter.acknowledgeExternalUpdate(activePath).catch(console.error);
        }
        // Crash/draft recovery (P2.4): a surviving journal snapshot that
        // differs from the disk state means an edit never made it to disk
        // (crash or failed save) — offer it in a banner, never auto-apply.
        if (vaultPath) {
          // Offered through the shared journal's offer (3.125): an entry of this
          // editor's own session — a reload of the same note in this pane keeps
          // the session — is lifted into a session of its own first, so the
          // next save cannot take the offer with it.
          void loadPart(() => import("../services/draftJournal")).then(async ({ offerDraft }) => {
            const draft = await offerDraft(vaultPath, activePath, normalized, saveState.id);
            // A draft is an editor's text. One journalled before the editor
            // stopped holding a note's byte order mark still starts with it;
            // restoring that as it is would write the mark twice.
            const draftText = draft ? editorTextOf(draft.text) : null;
            if (isMounted && draft && draftText !== null && draftText !== normalized) {
              setDraftOffer({ text: draftText, savedAt: draft.savedAt, revision: draft.revision, sessionId: draft.sessionId });
            }
          }).catch(() => {});
        }
      }
    }).catch(e => {
      // The file lies there, and its bytes are not UTF-8 — a `.csv` Excel
      // saved in Windows-1252, a note in UTF-16 (finding 2026-10-11). The
      // vault's read refuses it with either kind of text reader, in this
      // window and in an auxiliary one, and the same state shows as for a
      // file the first bytes gave away above. The desktop used to end here in
      // "This file no longer exists": its reader refuses such bytes, and every
      // failed load counted as a missing file.
      if (isNotTextFileError(e)) {
        if (isMounted) {
          setNotText(true);
          setContent("");
          setIsLoading(false);
          lookBesideRef.current(activePath, () => isMounted);
        }
        return;
      }
      console.error("Failed to load file content:", e);
      if (isMounted) {
        // A missing file is a STATE, never content (issue #34): the error text
        // used to land in the editor buffer, so the next keystroke made the
        // autosave write "Fehler beim Laden der Datei." to disk — recreating a
        // deleted note with the error message as its body. `loadedPathRef`
        // stays null, which keeps the save path shut.
        setLoadError(errorText(e));
        setContent("");
        setIsLoading(false);
      }
    });

    return () => { isMounted = false; };
    // `reloadNonce`: a clean note whose file vanished while open loads again,
    // and the failed load looks for the file (issue 110, E9).
  }, [vaultAdapter, activePath, vaultPath, saveState, reloadNonce]);

  // A file that loaded as "not text" (finding 2026-10-11): the way to what
  // lies beside it, after every load — the banner leads to the newest
  // conflict copy of it, kept here or left by the sync (`newestConflictCopy`;
  // the phone's card the same way) —, and a text the draft journal holds for
  // it from an earlier run of the app. That one belongs to an editor that
  // held changes when the app went; it cannot go into the file, and the
  // journal offers a draft only for a file that loads as text. Kept beside
  // it, once. A draft of this run belongs to an editor that is still open —
  // this one, another pane, another window — and that editor keeps its own
  // text when it saves; only the main window, which began the run, looks.
  //
  // Called by the load, which knows when (a reload can end in "not text"
  // without the state ever reading anything else); the latest render's
  // values are kept here, as for the session (`sessionDepsRef`).
  useLayoutEffect(() => {
    lookBesideRef.current = (path, alive) => {
      if (!vaultPath || !vaultAdapter) return;
      const vault = vaultPath, files = vaultAdapter;
      void (async () => {
        if (isOwnerWindow()) {
          const { clearDraft, releaseLeftoverDrafts, takeLeftoverDrafts } = await loadPart(() => import("../services/draftJournal"));
          const leftovers = await takeLeftoverDrafts(vault, path);
          for (const [at, draft] of leftovers.entries()) {
            try {
              // In the editor's shape, as the phone keeps it: an older journal may hold a mark or `\r\n`.
              const kept = await keepTextBeside(files, path, editorTextOf(draft.text));
              await clearDraft(vault, path, draft.revision, draft.sessionId);
              triggerFileTreeUpdate([kept.copy]);
              toast.warning(t("dialogs.conflictSavedMsg", { path: conflictCopyLabel(kept.copy, i18n.language) }));
            } catch (error) {
              // Not kept: handed out again at the next look, this one and those after it.
              releaseLeftoverDrafts(vault, path, leftovers.slice(at));
              throw error;
            }
          }
        }
        const newest = await newestConflictCopy(files, path);
        if (alive() && newest) setConflictInfo({ conflictPath: newest });
      })().catch((error) => console.error("Could not look beside the file that is no text", error));
    };
  });

  // The identity of what was just loaded, kept for the day the file vanishes.
  useEffect(() => {
    if (isLoading || loadError || !activePath || loadedPathRef.current !== activePath || !queryService?.db) return;
    let stale = false;
    void readIndexedIdentity(queryService.db, activePath)
      .then((identity) => { if (!stale && identity) knownIdentityRef.current = identity; })
      .catch(() => {});
    return () => { stale = true; };
  }, [isLoading, loadError, activePath, queryService]);

  // A file that could not be read is looked for before the missing state is
  // shown (issue 110, E9) — moved outside Plainva, it sits somewhere else
  // with the same content. One match at the same modification time (a move
  // keeps it): the tab follows and says where. Anything less certain: the
  // card asks. None: the missing state, and the index row is already gone
  // (searchMissingFile removes it once the file is PROVEN missing). The first
  // answer comes from the parent folder; a vault-wide pass may still change
  // it, and the surface updates when it does.
  const followMovedFile = useStableHandler((from: string, to: string, movedOutside = true) => {
    // Every surface that shows an editor can navigate; one that could not
    // would be left "looking" forever, so it settles on the missing state.
    if (!onRenamed && !onOpenPath) {
      setMissingLookup({ kind: "settled", searching: false });
      return;
    }
    // A move the sync made here is no move outside Plainva: the tab shows the new name.
    if (movedOutside) toast.info(t("editor.movedFileFollowed", {
      defaultValue: "Moved outside Plainva. The tab now shows the file in {{folder}}.",
      folder: movedFolderLabel(to, vaultLabel(vaultPath ?? "")),
    }));
    // A surface without tab retargeting (the peek window, an auxiliary
    // window's pane) opens the file where it lives now instead.
    if (onRenamed) onRenamed(from, to);
    else onOpenPath?.(to, false);
  });
  /**
   * What a move made in Plainva carries along — bookmarks, pinboard places,
   * the note's remarks — for a move made elsewhere, once it is proven or the
   * reader picked the file. Links in other notes stay as they are.
   */
  const adoptMove = useStableHandler(async (from: string, to: string) => {
    if (!vaultAdapter) return;
    await adoptExternalMove({
      retargetBookmarks: (f, tt) => retargetDesktopBookmarks(vaultAdapter, f, tt),
      pinboard: { adapter: vaultAdapter, queryService },
      reindex: async (paths) => { if (indexer) await applyIndexChanges(indexer, { added: paths }); },
    }, from, to);
  });
  /** One search for this path, shared with every other surface that asks. */
  const searchFor = useStableHandler((path: string): Promise<MissingFileSearch> | null => {
    if (!vaultAdapter || !indexer || !queryService?.db) return null;
    return healMissingNote(path, { exists: (p) => vaultAdapter.exists(p), db: queryService.db, indexer }, vaultPath ?? "",
      { known: knownIdentityRef.current, onProvenMove: adoptMove });
  });
  /** A failed load can be looked into: the lookup below runs for it. */
  const canLookForMissing = !!(activePath && vaultAdapter && indexer && queryService?.db);
  useEffect(() => {
    const path = activePath;
    const search = loadError && path ? searchFor(path) : null;
    if (!search || !path) {
      setMissingLookup(null);
      return;
    }
    let stale = false;
    setMissingLookup({ kind: "checking" });
    const apply = (outcome: MissingFileOutcome, searching: boolean) => {
      // Every answer but "present" changed the index (the stale row went,
      // the new place came in), and the tree hears of it even when this
      // editor has moved on meanwhile. Structural: a move made in another
      // app may have created or emptied folders, which the tree lists from
      // the disk.
      if (outcome.kind !== "present") triggerFileTreeUpdate();
      if (stale) return;
      const step = planMissingNote(outcome, false);
      if (step.kind === "follow") {
        followMovedFile(path, step.to);
        return;
      }
      setMissingLookup(step.kind === "ask" ? { kind: "ambiguous", candidates: step.candidates, searching } : { kind: "settled", searching });
    };
    const fail = (e: unknown) => {
      console.warn("[Editor] looking for a missing file failed", e);
      if (!stale) setMissingLookup((m) => (m && m.kind !== "checking" ? { ...m, searching: false } : { kind: "settled", searching: false }));
    };
    void search.then((found) => {
      apply(found.first, !!found.settled);
      found.settled?.then((outcome) => apply(outcome, false), fail);
    }, fail);
    return () => { stale = true; };
    // The lookup belongs to one failed load of one path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadError, activePath]);

  // The file of an OPEN note vanished — the watcher, a reconcile or sync
  // removed it, or a save found it gone (issue 110, E9). A clean note simply
  // loads again, and the failed load above looks for it. A note with unsaved
  // text keeps it on screen and asks above it; if the file turns out moved,
  // the text is written to the NEW place first and the tab follows.
  const aliveRef = useRef(true);
  const activePathRef = useRef(activePath);
  useEffect(() => { activePathRef.current = activePath; }, [activePath]);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  const vanishTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (vanishTimerRef.current !== null) window.clearTimeout(vanishTimerRef.current); }, []);
  const liveText = () => sessionRef.current?.view.state.doc.toString() ?? contentRef.current;
  /**
   * Writes the unsaved text to where the file lives now, then follows it there.
   * `since` is the number the heard move has on this window's record
   * (`PathChangeDetail.seq`); without it the text goes to `to` and nowhere else.
   */
  const carryAndFollow = useStableHandler(async (from: string, to: string, picked: boolean, movedOutside = true, since?: number) => {
    if (!vaultAdapter || !aliveRef.current) return;
    if (saveTimeoutRef.current !== null) { window.clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    const shape = saveState.shape;
    const draft = liveText();
    const text = shape ? applyTextShape(draft, shape) : draft;
    const persisted = saveState.persisted;
    // The new file holds what was last saved (its hash matched), so that is
    // the base the unsaved text applies to; a different disk merges or keeps
    // a conflict copy, as every editor save does.
    const base = persisted === null ? null : shape ? applyTextShape(persisted, shape) : persisted;
    // Held still while it travels: a keystroke now would land at the old place.
    sessionRef.current?.setEditable(false);
    // And the tab with it: retargeted now, by the rename that moved the file or
    // by the window hearing of it, it would unmount this editor mid-write (issue #209).
    const release = holdWhileCarrying(from);
    // Where the text goes: `to`, as the heard move says, or where THIS note
    // went by the changes heard after that move (renamed again on the way, A
    // to B to C; issue #209) — never where a name went (first review, H1: an
    // older move of another note away from `to` led the text into that note).
    // A place only the record points to must hold, word for word, what this
    // editor last saved before anything is written there: a carry never
    // merges into another note's text. Unproven, nothing is written, no
    // journal entry is settled, and the text stays here, unsaved.
    const placeNow = () => (since === undefined || !vaultPath ? to : followNote(vaultPath, to, { seq: since }));
    let dest: string | null = placeNow();
    try {
      for (let tries = 0; ; tries++) {
        if (dest === null) throw new CarryRefused("Where the note went is not proven");
        const target: string = dest;
        try {
          await withPendingWrite(vaultPath ?? "", target, async () => {
            if (target !== to) {
              const disk = await vaultAdapter.readTextFile(target);
              if (base === null || disk !== base) throw new CarryRefused("The file at the note's new place is not the note this editor holds");
            }
            if (vaultAdapter.writeEditorText) {
              await vaultAdapter.writeEditorText(target, text, base);
            } else {
              const disk = await vaultAdapter.readTextFile(target);
              if (base !== null && disk !== base && disk !== text) throw new Error("The file changed at its new place");
              await vaultAdapter.writeTextFile(target, text);
            }
          });
          break;
        } catch (error) {
          if (error instanceof CarryRefused) throw error;
          const later = placeNow();
          if (later === dest || tries >= 8) throw error;
          dest = later;
        }
      }
      if (indexer) await applyIndexChanges(indexer, { added: [dest] }).catch(() => {});
    } catch (e) {
      console.error("[Editor] carrying the unsaved text to the moved file failed", e);
      release();
      toast.error(t("editor.saveFailed"));
      sessionRef.current?.setEditable(!workspaceReadOnly && !saveState.transferFrozen);
      return;
    }
    const landed: string = dest;
    // Moved on again after the text landed (B to C before the tab followed,
    // first review F2): the text went with the note, and so does the tab.
    const now = placeNow() ?? landed;
    release();
    if (picked) await adoptMove(from, now);
    // The old place holds nothing any more; its journal entry is settled.
    saveState.update({ dirty: false });
    dirtyStore.set(from, false, saveState.id);
    if (vaultPath) {
      // Under the new places too: a move in Plainva took this editor's older
      // snapshots there (`relocateDrafts`), and the text they hold has landed.
      // Each clear is for this editor's own session and revision only.
      void loadPart(() => import("../services/draftJournal")).then(async ({ clearDraft }) => {
        for (const place of new Set([from, to, landed, now])) await clearDraft(vaultPath, place, saveState.revision, saveState.id);
      }).catch(() => {});
    }
    setVanished(null);
    followMovedFile(from, now, movedOutside);
  });
  // The sync moved the open file here (fileMoved.ts): the editor switches to
  // the new name directly, its unsaved text with it - never a save at the old
  // place, never the lookup for a file moved outside Plainva.
  useEffect(() => {
    const onMoved = (event: Event) => {
      const moved = (event as CustomEvent<FileMovedDetail>).detail;
      if (!moved || moved.from !== activePathRef.current || (vaultPath && moved.vaultPath !== vaultPath)) return;
      // The chain told the same move already, and this editor is on its way.
      if (isCarrying(moved.from)) return;
      // A tab with a card no longer holds the file at its path: what moves from
      // there is another note, and this text never goes after it (first review
      // of the deletion, F1). The card stays at the old path.
      if (saveState.goneUnder) return;
      if (vanishTimerRef.current !== null) { window.clearTimeout(vanishTimerRef.current); vanishTimerRef.current = null; }
      if (saveState.dirty) void carryAndFollow(moved.from, moved.to, false, false);
      else followMovedFile(moved.from, moved.to, false);
    };
    window.addEventListener(FILE_MOVED_EVENT, onMoved);
    return () => window.removeEventListener(FILE_MOVED_EVENT, onMoved);
  }, [vaultPath, saveState, carryAndFollow, followMovedFile]);
  // A move, rename or removal landed in the vault, asked for in this window or
  // another (issue #209). A clean editor is left to its tab strip, which
  // retargets or closes the tab; one with unsaved text claims its path: on a
  // move it carries the text to the new place and follows, never a save at the
  // old place and never the note "moved outside Plainva"; on a removal it
  // keeps the text, and the vanish check says the file is gone. A surface
  // without a tab of its own (the peek) follows by itself.
  useEffect(() => {
    const onPathChange = (event: Event) => {
      const detail = (event as CustomEvent<PathChangeDetail>).detail;
      const path = activePathRef.current;
      if (!detail || !path || (vaultPath && detail.vaultPath !== vaultPath)) return;
      const next = pathAfter(path, detail.change);
      if (next === undefined) return;
      if (isCarrying(path)) { detail.claimed.add(path); return; }
      if (next === null) {
        // Removed with unsaved text: the tab stays, the text with it, and the
        // vanish check says the file is gone ("Save here again" only on the
        // reader's word; the chain refuses to recreate it on its own).
        // Deleted in Plainva, as the chain says: nothing to look for.
        if (saveState.dirty) {
          detail.claimed.add(path);
          if (vanishTimerRef.current !== null) { window.clearTimeout(vanishTimerRef.current); vanishTimerRef.current = null; }
          saveState.update({ goneUnder: true });
          setVanished({ kind: "gone", searching: false, deleted: true });
        }
        return;
      }
      // Moved from a path this tab no longer holds (its card is up): another
      // note moved, not this one. The tab is claimed, so it stays with its
      // card at the old path, and nothing is carried (first review of the
      // deletion, F1).
      if (saveState.goneUnder) { detail.claimed.add(path); return; }
      if (vanishTimerRef.current !== null) { window.clearTimeout(vanishTimerRef.current); vanishTimerRef.current = null; }
      if (saveState.dirty) {
        detail.claimed.add(path);
        void carryAndFollow(path, next, false, false, detail.seq);
      } else if (!onRenamed) {
        detail.claimed.add(path);
        followMovedFile(path, next, false);
      }
    };
    window.addEventListener(PATH_CHANGE_EDITORS_EVENT, onPathChange);
    return () => window.removeEventListener(PATH_CHANGE_EDITORS_EVENT, onPathChange);
  }, [vaultPath, saveState, carryAndFollow, followMovedFile, onRenamed]);
  /** "Save here again": the reader brings the file back where it was. */
  useEffect(() => {
    const path = activePath;
    if (!vanished || vanished.kind === "checking" || !path || !vaultAdapter) { setOccupied(false); return; }
    let stale = false;
    const look = () => {
      void vaultAdapter.exists(path).then((there) => { if (!stale) setOccupied(there); }, () => {});
    };
    look();
    const onUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string; vaultPath?: string }>).detail;
      if (!detail || detail.path === path) look();
    };
    window.addEventListener("plainva-external-update", onUpdate);
    window.addEventListener("plainva-file-restored", onUpdate);
    window.addEventListener("plainva-file-ops", look);
    return () => {
      stale = true;
      window.removeEventListener("plainva-external-update", onUpdate);
      window.removeEventListener("plainva-file-restored", onUpdate);
      window.removeEventListener("plainva-file-ops", look);
    };
  }, [vanished, activePath, vaultAdapter, vaultContext.fileTreeVersion]);

  // "Open the other file": the tab closes and the file that lies there now
  // opens in its place. This editor's text is laid down in the draft journal
  // first, and the other file offers it in its banner; nothing is written into
  // that file without the reader's click. When the journal cannot hold the
  // text, the tab stays and says the save failed.
  const openOtherFile = useStableHandler(async () => {
    const path = activePath;
    if (!path) return;
    try {
      const { recordDraft } = await loadPart(() => import("../services/draftJournal"));
      await recordDraft(vaultPath ?? "", path, liveText(), saveState.revision, saveState.id);
    } catch (error) {
      console.error("[Editor] the text could not be kept in the draft journal", error);
      toast.error(t("editor.vanishedDraftFailed"));
      return;
    }
    if (saveTimeoutRef.current !== null) { window.clearTimeout(saveTimeoutRef.current); saveTimeoutRef.current = null; }
    // The close commits before the open: the pane keys its editor by path, and
    // a close and an open of the same path in one render would keep this very
    // editor — its card and its text — instead of loading the other file.
    flushSync(() => { onCloseTab?.(); });
    onOpenPath?.(path, false);
  });

  const restoreHere = useStableHandler(async () => {
    const path = activePath;
    if (!vaultAdapter || !path) return;
    // Not into a vault folder that is not there: on Linux and macOS a drive
    // that went leaves its empty mount point, and a note written there would
    // lie hidden under the drive once it is back (review 2026-11-18).
    if ((await vaultFolderIsThere(vaultAdapter)) === false) {
      toast.error(t("editor.saveFailed"));
      return;
    }
    // Back where it was only where nothing lies there now: never over another
    // note made or put under the name meanwhile (issue #209, second review H2).
    // Found taken at the click, the card says so and offers that file.
    if (await vaultAdapter.exists(path)) {
      if (saveState.isActive()) setOccupied(true);
      return;
    }
    const shape = saveState.shape;
    const draft = liveText();
    try {
      // The plain write on purpose: the editor save refuses to recreate a
      // vanished file; this is the reader saying it should.
      await withPendingWrite(vaultPath ?? "", path, () => vaultAdapter.writeTextFile(path, shape ? applyTextShape(draft, shape) : draft));
      if (indexer) await applyIndexChanges(indexer, { added: [path] }).catch(() => {});
    } catch (e) {
      console.error("[Editor] saving the vanished file back failed", e);
      toast.error(t("editor.saveFailed"));
      return;
    }
    saveState.update({ goneUnder: false });
    saveState.update({ persisted: draft });
    saveState.update({ baseInput: draft });
    saveState.update({ dirty: false });
    dirtyStore.set(path, false, saveState.id);
    setSaveError(null);
    setVanished(null);
    if (queryService?.db) {
      const identity = await readIndexedIdentity(queryService.db, path).catch(() => null);
      if (identity) knownIdentityRef.current = identity;
    }
    if (vaultPath) {
      void loadPart(() => import("../services/draftJournal")).then(({ clearDraft }) => clearDraft(vaultPath, path, saveState.revision, saveState.id)).catch(() => {});
    }
    triggerFileTreeUpdate([path]);
  });
  const lookForVanishedFile = useStableHandler(async (path: string) => {
    if (!vaultAdapter || path !== activePath || !aliveRef.current || loadError) return;
    // Another program's atomic save deletes and writes again — the file may
    // simply be back.
    if (await vaultAdapter.exists(path).catch(() => true)) return;
    // A vault folder out of reach is no vanished note (review 2026-11-18).
    if ((await vaultFolderIsThere(vaultAdapter)) === false) return;
    if (!aliveRef.current || path !== activePath) return;
    if (!saveState.dirty) {
      // Nothing unsaved: the load's own way — it fails, and looks.
      setReloadNonce((n) => n + 1);
      return;
    }
    const search = searchFor(path);
    if (!search) return;
    setVanished({ kind: "checking" });
    const apply = (outcome: MissingFileOutcome, searching: boolean) => {
      if (outcome.kind !== "present") triggerFileTreeUpdate();
      if (!aliveRef.current || path !== activePathRef.current) return;
      const step = planMissingNote(outcome, true);
      if (step.kind === "stay") {
        // Back after all: the failed save is simply made again.
        setVanished(null);
        scheduleSave(liveText);
      } else if (step.kind === "follow") {
        void carryAndFollow(path, step.to, false);
      } else if (step.kind === "ask") {
        setVanished({ kind: "ask", candidates: step.candidates, searching });
      } else {
        setVanished({ kind: "gone", searching });
      }
    };
    try {
      const found = await search;
      apply(found.first, !!found.settled);
      found.settled?.then((outcome) => apply(outcome, false), () => setVanished((v) => (v && v.kind !== "checking" ? { ...v, searching: false } : v)));
    } catch (e) {
      console.warn("[Editor] looking for a vanished file failed", e);
      setVanished({ kind: "gone", searching: false });
    }
  });
  /**
   * Entry point for every report that the open file may be gone. Deferred a
   * moment: a deletion made in Plainva closes this tab right after, and a
   * watcher batch indexes the other side of a move in the same breath.
   */
  const noticeVanished = useStableHandler((path: string) => {
    // Once asked, the question stands until the reader answers it; the saves
    // that keep failing meanwhile do not search again.
    if (path !== activePath || vanishTimerRef.current !== null || loadError || vanished) return;
    vanishTimerRef.current = window.setTimeout(() => {
      vanishTimerRef.current = null;
      void lookForVanishedFile(path);
    }, 400);
  });
  useEffect(() => { vanishCheckRef.current = noticeVanished; return () => { vanishCheckRef.current = null; }; }, [noticeVanished]);
  // A save that failed because the file is gone hands over to the vanish
  // check: the editor save refuses to write it back at the old place. Only
  // that failure: a vault folder out of reach is tried again, not looked for.
  useEffect(() => {
    const path = activePath;
    if (!saveError || !saveFailedVanishedRef.current || !path || !vaultAdapter) return;
    let stale = false;
    void vaultAdapter.exists(path).then((there) => { if (!stale && !there) noticeVanished(path); }).catch(() => {});
    return () => { stale = true; };
  }, [saveError, activePath, vaultAdapter, noticeVanished]);
  // A save that landed: the file is there — a vanished-file question is
  // answered — and what the index holds for it now is what it knows.
  useEffect(() => {
    const onSaved = (event: Event) => {
      const d = (event as CustomEvent<{ path?: string; vaultPath?: string }>).detail;
      if (!activePath || d?.path !== activePath || (d.vaultPath !== undefined && d.vaultPath !== (vaultPath ?? ""))) return;
      // Another note saved under the name of this one, which went with unsaved
      // text: the question stands (issue #209, second review H2).
      if (saveState.goneUnder) return;
      setVanished(null);
      if (queryService?.db) {
        void readIndexedIdentity(queryService.db, activePath).then((identity) => { if (identity) knownIdentityRef.current = identity; }).catch(() => {});
      }
    };
    window.addEventListener("plainva-note-saved", onSaved);
    return () => window.removeEventListener("plainva-note-saved", onSaved);
  }, [activePath, vaultPath, queryService, saveState]);

  // Listen for external updates
  useEffect(() => {
    // Adopt externally produced text WITHOUT replacing the whole document
    // (P5 jitter fix): identical content is a full no-op (the local watcher
    // also sees our own saves, and sync cycles often rewrite unchanged files),
    // otherwise the session dispatches only the changed range — annotated as
    // external (no dirty/save loop) and excluded from the undo history (E4),
    // with caret/scroll surviving instead of a full-doc rebuild jump.
    const applyExternalText = (text: string, reason: string) => {
      const session = sessionRef.current;
      if (session) {
        if (!session.applyExternalText(text)) {
          console.log(`[Editor] ${reason} for ${activePath} matches the editor content — nothing to reload`);
          return;
        }
        console.log(`[Editor] adopting ${reason} for ${activePath} as a minimal range change`);
      } else {
        // Read mode has no CodeMirror session and re-parses the WHOLE markdown
        // on a content change. Identical disk content (the 15 s no-op sync
        // tick / the watcher echo of our own save) must be a no-op here too —
        // otherwise the re-parse remounts the Mermaid diagram and it flickers.
        // (Live mode already gets this guard from session.applyExternalText.)
        if (text === contentRef.current) {
          console.log(`[Editor] ${reason} for ${activePath} matches the read view — nothing to reload`);
          return;
        }
        console.log(`[Editor] adopting ${reason} for ${activePath}`);
      }
      contentRef.current = text;
      setContent(text);
    };

    const current = () => saveState.isActive() && !saveState.transferFrozen;
    const handleExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ path: string; vaultPath?: string }>).detail;
      if (!activePath || !vaultAdapter || detail.path !== activePath
        || (detail.vaultPath && detail.vaultPath !== vaultPath)) return;
      const path = activePath;
      // Nothing of a file shown as "not text" is held here. When it changes —
      // saved as UTF-8 in the other program, say — it is loaded anew, and
      // shows as what it is now.
      if (notTextRef.current) {
        setReloadNonce((n) => n + 1);
        return;
      }
      const capturedSession = sessionRef.current;
      void withPendingWrite(vaultPath ?? "", path, async () => {
        // The file went while this editor held unsaved text: what lies there
        // now may be another note (issue #209, second review H2). Nothing of
        // this editor goes into it, not even as a conflict copy of it, and
        // nothing of it comes here either: neither its conflict session nor
        // its text shape, which a later "Save here again" would write with
        // (first review of the deletion, F4).
        if (!current() || sessionRef.current !== capturedSession || saveState.goneUnder) return;
        const conflict = await vaultAdapter.getConflictSession?.(path);
        if (!current() || saveState.goneUnder) return;
        setConflictInfo(conflict ? { conflictPath: conflict.workingCopyPath, working: true, foreignCopySnapshot: conflict.foreignCopySnapshot } : null);
        const raw = await vaultAdapter.readTextFile(conflict?.workingCopyPath ?? path);
        if (!current() || sessionRef.current !== capturedSession || saveState.goneUnder) return;
        // The shape is that of the file as it lies there NOW: another program
        // may have changed the line ends along with the text, and neither the
        // next save nor a conflict copy beside the file may turn them back.
        const reopened = openEditorText(path, raw);
        if (reopened) saveState.update({ shape: reopened.shape });
        const disk = editorTextOf(raw);
        const draft = capturedSession?.view.state.doc.toString() ?? contentRef.current;
        const revision = saveState.revision;
        const action = saveState.dirty
          ? decideDirtyExternalUpdate({ disk, draft, lastPersisted: saveState.persisted }) : "realign";
        if (action === "own-echo") return;
        if (action !== "realign") {
          if (!vaultAdapter.preserveConflict) throw new Error("Conflict-safe editing is unavailable; the pending draft has been retained");
          const shape = saveState.shape;
          const kept = await vaultAdapter.preserveConflict(path, shape ? applyTextShape(draft, shape) : draft, "editor-external");
          if (current()) setConflictInfo({ conflictPath: kept.workingCopyPath, working: true, foreignCopySnapshot: kept.foreignCopySnapshot });
          // The scheduled save still owns any typing that arrived while
          // preserving. It will update this same working copy.
          return;
        }
        if (!current() || sessionRef.current !== capturedSession || saveState.revision !== revision
          || (capturedSession?.view.state.doc.toString() ?? contentRef.current) !== draft) return;
        if (saveTimeoutRef.current !== null) {
          window.clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        // Already queued snapshots of this revision are obsolete only AFTER
        // its preservation succeeded and the same buffer adopted the disk.
        saveState.update({ discardedRevision: revision });
        saveState.update({ baseInput: disk });
        saveState.update({ persisted: disk });
        // The buffer holds the file's text now: a copy kept beside it before
        // holds another, and is never written into again.
        saveState.update({ kept: null });
        applyExternalText(disk, "external modification");
        saveState.update({ dirty: false });
        dirtyStore.set(path, false, saveState.id);
        if (vaultPath) {
          const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
          await clearDraft(vaultPath, path, revision, saveState.id);
        }
        await vaultAdapter.acknowledgeExternalUpdate?.(path);
      }).catch(async (error) => {
        if (!current()) return;
        // Another program saved the open file in another encoding: it is no
        // text any more. With nothing unsaved the load's own way says so. A
        // changed text goes to the save now, which keeps it beside the file
        // as a conflict copy — the file stays as the other program left it.
        if (isNotTextFileError(error)) {
          if (saveState.dirty) void persistText(sessionRef.current?.view.state.doc.toString() ?? contentRef.current).catch(() => {});
          else setReloadNonce((n) => n + 1);
          return;
        }
        // The file is gone — moved or deleted outside Plainva, or by sync
        // (issue 110, E9). That is not a failed save; the vanish check takes
        // over. Asked by existence, because a client window's error comes
        // over the bus without its class.
        if (!(await vaultAdapter.exists(path).catch(() => true)) && (await vaultFolderIsThere(vaultAdapter)) !== false) {
          vanishCheckRef.current?.(path);
          return;
        }
        console.error("[Editor] external update could not be completed", error);
        if (current()) setSaveError(errorText(error));
      });
    };

    // A merge notification is a disk update, not permission to replace a
    // newer buffer synchronously while its original save is still finishing.
    const handleAutoMerged = handleExternalUpdate;

    const handleFlushRequest = (e: Event) => {
      const request = (e as CustomEvent<SaveFlushRequest>).detail;
      if (request.path !== activePath || (request.vaultPath !== undefined && request.vaultPath !== vaultPath)) return;
      // Before a deletion, a tab with a card has nothing to save: its file is
      // gone, and its text lies in the tab and the journal. It does not hold
      // the deletion up (first review of the deletion, F2; the phone's saver
      // drops such an entry the same way).
      if (request.forDeletion && saveState.goneUnder) return;
      const flush = async () => {
        if (saveState.transferFrozen) throw new Error("The note is being transferred to another window");
        // Asked to save now (Ctrl+S, a step that needs the note on disk, the
        // way out of the app): once at once, never behind a planned retry.
        saveRetry.reset();
        while (current()) {
          if (saveTimeoutRef.current !== null) {
            window.clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
          }
          if (!saveState.dirty) break;
          const view = sessionRef.current?.view;
          await persistText(view ? view.state.doc.toString() : contentRef.current);
        }
        if (activePath) await waitForPendingWrites(activePath, vaultPath ?? "");
      };
      request.waitUntil(flush());
    };

    const handleFileRestored = handleExternalUpdate;
    const handleReloadFile = (e: Event) => {
      const { path } = (e as CustomEvent<{ path: string }>).detail;
      if (path !== activePath || !vaultAdapter) return;
      if (saveState.dirty) {
        toast.warning(t("tabMenu.reloadDirty"));
        return;
      }
      handleExternalUpdate(e);
    };

    window.addEventListener("plainva-external-update", handleExternalUpdate);
    window.addEventListener("plainva-auto-merged", handleAutoMerged);
    window.addEventListener("plainva-flush-pending-save", handleFlushRequest);
    window.addEventListener("plainva-file-restored", handleFileRestored);
    window.addEventListener("plainva-reload-file", handleReloadFile);
    return () => {
      window.removeEventListener("plainva-external-update", handleExternalUpdate);
      window.removeEventListener("plainva-auto-merged", handleAutoMerged);
      window.removeEventListener("plainva-flush-pending-save", handleFlushRequest);
      window.removeEventListener("plainva-file-restored", handleFileRestored);
      window.removeEventListener("plainva-reload-file", handleReloadFile);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, vaultAdapter, saveState]);

  // ---- CodeMirror session (P1/P2) ------------------------------------------
  // Mutable host bindings for the session's stable extensions. Refreshed on
  // every render, BEFORE the mount effect below (declaration order). This is
  // the latest-ref pattern: deliberately no dependency array, nothing is
  // called here — only stored for the session to read later.
  const sessionDepsRef = useRef<EditorSessionDeps>(null as unknown as EditorSessionDeps);
  // The ```tasks blocks of this editor (plan Tasks-Abfragen, T4): one host for
  // all of them, drawn again whenever the vault context changes.
  const [tasksQueryHost] = useState(() => createTasksQueryHost());
  useEffect(() => {
    tasksQueryHost.update({ i18n, vaultContext, notePath: activePath ?? "", onOpenPath });
  }, [tasksQueryHost, i18n, vaultContext, activePath, onOpenPath]);
  const [inlineBaseHost] = useState(() => createInlineBaseHost());
  useEffect(() => {
    inlineBaseHost.update({ i18n, vaultContext, notePath: activePath ?? "", onOpenPath });
  }, [inlineBaseHost, i18n, vaultContext, activePath, onOpenPath]);
  const [queryBlockHost] = useState(() => createQueryBlockHost());
  useEffect(() => {
    queryBlockHost.update({
      i18n,
      queryService,
      readFile: vaultAdapter ? (p) => vaultAdapter.readTextFile(p) : undefined,
      refreshKey: vaultContext.fileTreeVersion,
      onOpenPath,
    });
  }, [queryBlockHost, i18n, queryService, vaultAdapter, vaultContext.fileTreeVersion, onOpenPath]);
  // The pill on an inline suggestion (K5) reaches the accept/decline handlers
  // through this ref: they are declared further down (they need the anchor
  // resolutions), and a closure taken here would read them before their line.
  const suggestionActionsRef = useRef<{ apply: (comment: WorkspaceCommentRecord) => void; decline: (comment: WorkspaceCommentRecord) => void } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    sessionDepsRef.current = {
      queryService,
      vaultContext,
      hostPath: activePath ?? undefined,
      onOpenPath,
      openWikiTarget: (target, newTab, kind, anchor) => { void openWikiTarget(target, newTab, kind, anchor); },
      // A tag pill (finding 2026-09-19): the shell opens its tag pane on the tag;
      // an auxiliary window routes it to the window that has one (auxBridge).
      onOpenTag: (tag) => window.dispatchEvent(new CustomEvent("plainva-open-tag", { detail: { tag } })),
      openExternalUrl,
      handlePaste,
      handleDrop,
      onDocChanged,
      onReadAsText: setReadAsTextState,
      onSelectionToolbar: setSelToolbar,
      // Selection counts for the status bar (P3.9): only the focused pane that
      // owns the global channel publishes, so split panes (and floating peeks)
      // don't fight over the shared channel.
      onSelectionStats: (stats) => { if (ownsGlobalStats && isActivePane) activeDocument.setSelectionStats(stats); },
      onSelectionRange: (range) => {
        // Only a CHANGED quote is worth a render - see the state declaration.
        const view = sessionRef.current?.view;
        const next = range && view ? view.state.sliceDoc(range.from, Math.min(range.to, range.from + 120)) : null;
        setSelectionQuote((previous) => (previous === next ? previous : next));
      },
      // A click on a tinted passage names its card - and brings the column
      // back if it was hidden (K3).
      onAnchorActivate: (commentId) => { setActiveCommentId(commentId); setCommentColumnSession("open"); },
      // Whether a widget may offer a comment bubble at all: the right to
      // comment, not the right to write (K2, same gate as the cell menu).
      commentAnchorsEnabled: () => workspaceCanComment,
      onCommentAnchorRequest: (req) => requestWidgetComment(req),
      // The pill on an inline suggestion (K5): accepting is a write, declining
      // only closes the thread - the same rights the card asks for.
      onSuggestionChunks: (count) => setSuggestCount(count),
      onSuggestionApply: workspaceReadOnly ? undefined : (commentId) => { const found = workspaceComments.find((c) => c.commentId === commentId); if (found) suggestionActionsRef.current?.apply(found); },
      onSuggestionDecline: workspaceCanComment ? (commentId) => { const found = workspaceComments.find((c) => c.commentId === commentId); if (found) suggestionActionsRef.current?.decline(found); } : undefined,
      onPickIcon: setIconPicker,
      onPickColor: setColorPicker,
      // Shell capabilities injected into the shared session (ADR 0011).
      // A name a note embeds: checked against the vault's listing where its shape is unusual (F2 review).
      readBinaryFile: async (absolutePath) => {
        const root = (vaultPath ?? "").replace(/\\/g, "/").replace(/\/$/, "") + "/";
        const normalized = absolutePath.replace(/\\/g, "/");
        // Inside the vault the read goes through its canonical root (a name ending in a dot or a space named its
        // neighbour on Windows); only a picture outside the vault is read by its absolute path.
        if (vaultAdapter && normalized.startsWith(root)) {
          const relative = normalized.slice(root.length);
          await checkedContentPath(relative, (folder) => vaultAdapter.listDir(folder, false));
          return vaultAdapter.readBinaryFile(relative);
        }
        return readFile(absolutePath);
      },
      // The `[[Note#` completion lists that note's headings (issue #92).
      readNote: (p) => (vaultAdapter ? vaultAdapter.readTextFile(p).catch(() => null) : Promise.resolve(null)),
      // Where an embed may point (P3, Build-91 feedback): beside the note or,
      // as Obsidian writes it, by bare basename anywhere in the vault.
      imageLookup: () => ({
        notePath: activePath ?? "",
        resolveByName: (name) => vaultContext.queryService?.findByFileName(name, activePath ?? undefined) ?? Promise.resolve(null),
      }),
      onOpenImage: (absolutePath: string) => { const root = (vaultPath ?? "").replace(/\\/g, "/").replace(/\/$/, "") + "/"; if (absolutePath.startsWith(root)) onOpenPath?.(absolutePath.slice(root.length), false); },
      onImageContext: (e, absolutePath) => {
        const root = (vaultPath ?? "").replace(/\\/g, "/").replace(/\/$/, "") + "/";
        // The picture's place in the vault, for "Explain image" (plan KI-Harness P4-5): its path, and this note.
        const relative = absolutePath.startsWith(root) ? absolutePath.slice(root.length) : null;
        return openContextMenu({
          x: e.clientX, y: e.clientY, selection: "", editable: null,
          image: {
            open: () => { if (relative) onOpenPath?.(relative, false); },
            loadBytes: () => (relative && vaultAdapter ? vaultAdapter.readBinaryFile(relative) : readFile(absolutePath)),
            filename: absolutePath.split(/[/\\]/).pop() ?? "image",
            mime: imageMimeType(absolutePath),
            ...(relative ? { place: { path: relative, ...(activePath ? { notePath: activePath } : {}) } } : {}),
          },
        });
      },
      buildNoteEmbedExtension: (context, isLive) => noteEmbedPlugin(context, isLive),
      tasksQueryHost,
      inlineBaseHost,
      queryBlockHost,
    };
  });

  // Losing pane focus / switching files / closing the pane clears the
  // published selection — the fresh session starts unselected. A scoped-channel
  // editor (peek) never touches the global selection stats.
  useEffect(() => {
    if (!ownsGlobalStats || isActivePane) return;
    activeDocument.setSelectionStats(null);
  }, [isActivePane, ownsGlobalStats]);
  useEffect(() => { if (ownsGlobalStats) activeDocument.setSelectionStats(null); }, [activePath, ownsGlobalStats]);
  useEffect(() => () => { if (ownsGlobalStats) activeDocument.setSelectionStats(null); }, [ownsGlobalStats]);

  // `{{selection}}` reads the marked text from the ACTIVE pane, on demand
  // (plan Vorlagen-Engine P5). A reader rather than a published value: the
  // selection changes on every cursor move, the token is asked for once.
  useEffect(() => {
    if (!ownsGlobalStats || !isActivePane) return;
    setEditorSelectionReader(() => {
      const view = sessionRef.current?.view;
      if (!view) return null;
      return view.state.selection.ranges
        .filter((r) => !r.empty)
        .map((r) => view.state.sliceDoc(r.from, r.to))
        .join("\n") || null;
    });
    // The AI's selection door needs the place too (plan KI-Harness P1.5).
    setEditorRangeReader(() => {
      const view = sessionRef.current?.view;
      if (!view || !activePath) return null;
      const { from, to } = view.state.selection.main;
      return { path: activePath, from, to, text: view.state.sliceDoc(from, to), doc: view.state.doc.toString() };
    });
    return () => {
      setEditorSelectionReader(null);
      setEditorRangeReader(null);
    };
  }, [ownsGlobalStats, isActivePane, activePath]);

  // One CodeMirror session per open file: created when the pane shows an
  // editor (live/source) with loaded content, destroyed on file switch / read
  // mode / unmount. A language switch rebuilds it (localized header labels).
  // A file that turns into no text while it is open ends its session as well
  // (finding 2026-10-11): kept alive behind the "not text" state, a command
  // such as "Insert template" still typed into it, and its save kept that.
  const isReadMode = viewMode === 'read';
  useLayoutEffect(() => {
    if (isLoading || isReadMode || notText || !activePath || loadedPathRef.current !== activePath) return;
    const parent = editorContainerRef.current;
    if (!parent) return;
    // The menu's copy, cut and paste run inside their click once the editor stands (review 4 of issue #209).
    void preloadEditorMenu();
    const session = createEditorSession({
      parent,
      doc: contentRef.current,
      mode: viewMode === 'source' ? 'source' : 'live',
      // A text file is not a note (C15, S14) — same rule that decided it opens
      // here at all, asked once more for how.
      plainTextFile: activePath && resolveOpenAction(activePath) === "text" ? activePath : undefined,
      vaultPath: vaultPath || "",
      i18n,
      headerTexts: {
        addIcon: t("docHeader.addIcon"),
        addColor: t("docHeader.addColor"),
        changeIcon: t("docHeader.changeIcon"),
        changeColor: t("docHeader.changeColor"),
        statusDraft: t("docHeader.statusDraft"),
        statusDeprecated: t("docHeader.statusDeprecated"),
      },
      deps: sessionDepsRef,
    });
    sessionRef.current = session;
    const offLineLinks = registerLineLinkEditor(session.view, (pos, mode) => void copyLinkAt(pos, mode));
    session.setEditable(!workspaceReadOnly && !saveState.transferFrozen);
    // Where you were (feedback round 2026-09-01, A5/E7): the scroll position
    // per file, device-local, restored once the view has laid the document
    // out, and remembered on the way out and while scrolling.
    const scrollKey = vaultPath && activePath ? { vault: vaultPath, path: activePath } : null;
    const remembered = scrollKey ? recallScrollTop(scrollKey.vault, scrollKey.path) : null;
    if (remembered !== null) {
      requestAnimationFrame(() => {
        if (sessionRef.current === session) session.view.scrollDOM.scrollTop = remembered;
      });
    }
    let scrollTimer: number | null = null;
    const onScroll = () => {
      if (!scrollKey) return;
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        scrollTimer = null;
        rememberScrollTop(scrollKey.vault, scrollKey.path, session.view.scrollDOM.scrollTop);
      }, 400);
    };
    session.view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    // Seed the freshly created view with the current resolver set so unresolved
    // links style immediately instead of only after the next resolver bump.
    if (wikiResolverRef.current) session.view.dispatch({ effects: setWikiResolver.of(wikiResolverRef.current) });
    return () => {
      // Flush pending debounced work with the final text so (a) the read view
      // renders fresh content immediately and (b) the last edit window is
      // never lost on file switch / unmount. persistText is the closure of
      // THIS mount, so a pending save still targets the file it belongs to.
      const text = session.view.state.doc.toString();
      if (contentSyncTimeoutRef.current) {
        window.clearTimeout(contentSyncTimeoutRef.current);
        contentSyncTimeoutRef.current = null;
        setContent(text);
        contentRef.current = text;
      }
      // The pane shows another note, or goes: a retry planned for this one does not come.
      saveRetry.cancel();
      if (saveState.dirty && !saveState.transferFrozen) {
        if (saveTimeoutRef.current !== null) window.clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
        // One last try with the final text; if it fails, it is tried again
        // beside the pane (`leftNoteSaves.ts`), and the text stays in the journal.
        void persistText(text).catch(() => {});
      }
      // The journal's buffer for this note ends with the pane's hold on it: the
      // save just started journals the final text itself (`persistText`).
      const dropVault = vaultPath, dropPath = activePath;
      if (dropVault && dropPath) void loadPart(() => import("../services/draftJournal")).then(({ dropDraft }) => dropDraft(dropVault, dropPath, saveState.id)).catch(() => {});
      session.view.scrollDOM.removeEventListener("scroll", onScroll);
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      if (scrollKey) rememberScrollTop(scrollKey.vault, scrollKey.path, session.view.scrollDOM.scrollTop);
      sessionRef.current = null;
      offLineLinks();
      session.destroy();
    };
    // viewMode is handled by setMode below (the compartment swap keeps the
    // syntax tree); content is owned by the view while mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isReadMode, notText, activePath, vaultPath, i18n.language, workspaceReadOnly]);

  useEffect(() => { sessionRef.current?.setEditable(!workspaceReadOnly && !saveState.transferFrozen); }, [workspaceReadOnly, saveState]);

  // Push the resolved ranges into the editor. An orphan contributes nothing -
  // its card says so instead; tinting a random place would be worse than none.
  // A card names a place; picking it brings the place into view (finding
  // 2026-09-03). The read view scrolls its marked element, the editor its
  // resolved range; a remark without a place (whole note, orphan) only selects.
  const editorRootRef = useRef<HTMLDivElement>(null);
  const selectCommentFromColumn = useCallback((commentId: string | null) => {
    setActiveCommentId(commentId);
    if (!commentId) return;
    if (isReadMode) {
      editorRootRef.current?.querySelector<HTMLElement>(`[data-comment-id="${commentId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const resolution = anchorResolutions.get(commentId);
    const view = sessionRef.current?.view;
    if (!view || !resolution || resolution.status === "orphan") return;
    view.dispatch({ effects: EditorView.scrollIntoView(Math.min(resolution.from, view.state.doc.length), { y: "center" }) });
  }, [anchorResolutions, isReadMode]);
  // The same list feeds the editor's tints and frames AND the read view's
  // (Sammelplan C28): one resolution, two renderers, no drift between them.
  const anchorHighlights = useMemo(() => {
    const highlights: AnchorHighlight[] = [];
    for (const comment of workspaceComments) {
      if (comment.resolvedAt) continue;
      // A suggestion that proposes a property is no passage of the text (plan KI-Harness P5-3): its card names the
      // property and its values. Drawn here, the first property of a note would stand as raw YAML above its first line.
      if (suggestedProps.has(comment.commentId)) continue;
      const resolution = anchorResolutions.get(comment.commentId);
      if (!resolution || resolution.status === "orphan") continue;
      // A widget covers the range: the tint would have no text to paint on, so
      // the widget draws a frame instead (Stufe E, E1).
      // An open proposal is drawn in the text while the switch is on (K5):
      // struck passage, proposed wording behind it. A decided one is a plain
      // tint again - the thread is closed, the text says what it says.
      const open = comment.suggestion && comment.suggestionDecision?.status !== "conflict" && !comment.suggestion.appliedAt && !comment.suggestion.declinedAt ? comment.suggestion : null;
      highlights.push({
        commentId: comment.commentId, from: resolution.from, to: resolution.to, active: comment.commentId === activeCommentId,
        // A cell is drawn where the resolution FOUND it (V7): a row inserted
        // above moved it, and the corner has to sit on the cell, not on the
        // coordinates the writer saw.
        frame: toAnchorFrameHint(comment.anchor?.display, "cell" in resolution && resolution.cell ? { ...resolution.cell, moved: resolution.status === "moved" } : null),
        ...(suggestionsInline && open && !comment.anchor?.display ? { suggestion: { replacement: open.replacement } } : {}),
      });
    }
    return highlights;
  }, [workspaceComments, anchorResolutions, activeCommentId, suggestionsInline, suggestedProps]);
  // Widget anchors written before 2026-09-03 left a marker pair around the
  // whole table or picture, and a pair around a table keeps the parser from
  // seeing a table (finding 2026-09-03, V7). The pair does nothing for such
  // an anchor, so the first look at the note with its comments takes it out -
  // an ordinary edit through the editor, versioned like any other. Once per
  // note, never in the suggestion mode (that edits a copy), never read-only.
  const widgetMarkerCleanupRef = useRef<string | null>(null);
  useEffect(() => {
    const view = sessionRef.current?.view;
    if (!view || !activePath || workspaceComments.length === 0 || workspaceReadOnly || suggesting) return;
    if (widgetMarkerCleanupRef.current === activePath) return;
    widgetMarkerCleanupRef.current = activePath;
    const doc = view.state.doc.toString();
    const { removed } = stripWidgetAnchorMarkers(doc, workspaceComments.map((comment) => comment.anchor as WorkspaceCommentAnchor | null));
    const changes: Array<{ from: number; to: number; insert: string }> = [];
    for (const id of removed) {
      for (const marker of [`<!--pv#${id}-->`, `<!--/pv#${id}-->`]) {
        for (let at = doc.indexOf(marker); at >= 0; at = doc.indexOf(marker, at + marker.length)) changes.push({ from: at, to: at + marker.length, insert: "" });
      }
    }
    if (changes.length > 0) view.dispatch({ changes, userEvent: "delete" });
    // Markers written before `placeAnchorRange` (finding 2026-09-03) move out
    // of the block prefix - the list item gets its bullet back.
    const repair = repairAnchorMarkerPlacement(view.state.doc.toString());
    if (repair.edits.length > 0) view.dispatch({ changes: repair.edits, userEvent: "input" });
  }, [workspaceComments, activePath, workspaceReadOnly, suggesting]);
  useEffect(() => {
    const session = sessionRef.current;
    if (!session) return;
    session.setAnchorHighlights(anchorHighlights);
  }, [anchorHighlights, viewMode, isLoading]);

  /**
   * Attaches a comment, minting the marker pair when the member may write.
   *
   * A comment-only member gets the SOFT anchor alone (quote plus context):
   * inserting markers would be a content write, which that capability does not
   * carry. Resolution stages 2 and 3 are built for exactly that case.
   */
  /**
   * A comment that became work (D11).
   *
   * The thread stays where it is and gains a reply naming the task - the only
   * honest link, because the comment log is append-only and an existing body
   * cannot be rewritten. It also stays OPEN: promoting says "this became work",
   * not "this is settled", and closing it automatically would hide the very
   * reply that explains where the work went.
   *
   * The task is created through the SAME path as every other task (S30): the
   * database's template, its storage folder and its checkbox pre-fill all
   * apply, so a task born from a comment is not subtly unlike the rest.
   */
  // Stable so the callbacks below do not re-create on every render: the wiki
  // opener itself is a plain function of the component.
  // A link in a comment says how it is written, like one in the note.
  const openNoteFromComment = useStableHandler((target: string, kind?: "wiki" | "markdown") => { void openWikiTarget(target, false, kind ?? "wiki"); });
  const promoteCommentToTask = useCallback(async (comment: WorkspaceCommentRecord) => {
    if (!activePath || !vaultAdapter || !vaultPath) return;
    const store = await getSettingsStore();
    const dbPath = ((await store.get<string>(taskDatabaseKey(vaultPath))) ?? "").trim();
    if (!dbPath) {
      toast.info(t("tasks.promoteNoDb"));
      return;
    }
    const allNotePaths = queryService ? (await queryService.listNotes()).map((n) => n.path) : [];
    const title = commentTaskTitle(comment.body, t("comments.commentTaskFallback"));
    const res = await createTaskInDatabase({
      adapter: vaultAdapter,
      dbPath,
      title,
      // The vault's type, as the task view writes it; it was a fixed `Task` (finding 2026-10-21).
      noteType: await getConfiguredNoteType(vaultPath),
      templateVault: await templateVaultOf(vaultPath),
      trailer: commentTaskTrailer({
        body: comment.body,
        quote: (comment.anchor as WorkspaceCommentAnchor | null)?.quote ?? null,
        noteTarget: wikiTargetForPath(activePath, allNotePaths),
        sourceLabel: t("comments.commentTaskSource"),
      }),
    });
    if (!res.ok) {
      toast.error(res.reason === "noFolder" ? t("tasks.promoteNoFolder") : t("tasks.promoteNoDb"));
      return;
    }
    if (indexer) await applyIndexChanges(indexer, { added: [res.notePath] }).catch(() => undefined);
    triggerFileTreeUpdate([res.notePath]);
    // The new note is in the vault now, so its own wiki target has to be
    // computed against a list that contains it - otherwise the reply links to
    // a name that could collide with a note added a moment later.
    const taskTarget = wikiTargetForPath(res.notePath, [...allNotePaths, res.notePath]);
    const reply = commentTaskReply(taskTarget, t("comments.commentTaskCreated"));
    // The reply and the word to the person come FIRST (K4, finding
    // 2026-09-03): both used to wait behind the provider round trip below, so
    // the feedback for a click was the last thing to arrive. The reply goes
    // through the outbox (K6) and is on the card at once.
    await postWorkspaceComment(activePath, reply, comment.commentId, null);
    // Not the checkbox wording ("moved"): nothing moved here. The comment is
    // still where it was, and saying otherwise would send the user looking for
    // a passage that never left. The action opens the task it just made.
    toast.info(t("comments.commentTaskCreated"), { label: t("comments.commentTaskOpen"), run: () => openNoteFromComment(taskTarget) });
    // ...and, like every other task in that database, on to the provider list
    // it names (C4/S17) - in the background. A failure there never costs the
    // note or the reply, both are already written; it gets its own word.
    void sendTaskToProviderList({ adapter: vaultAdapter, dbPath, notePath: res.notePath, title, pimRuntime })
      .catch((error) => toast.warning(errorText(error)));
  }, [activePath, vaultAdapter, vaultPath, queryService, indexer, pimRuntime, triggerFileTreeUpdate, postWorkspaceComment, openNoteFromComment, t]);

  const pendingCommentOperations = usePendingCommentOperations(commentOperations, vaultPath, activePath);
  const [decisionReview, setDecisionReview] = useState<{ path: string; vaultPath: string; comment: WorkspaceCommentRecord; snapshot: CommentEditorSnapshot } | null>(null);

  const captureCommentSnapshot = useStableHandler((): CommentEditorSnapshot => {
    const session = sessionRef.current;
    const revision = saveState.revision;
    const persisted = saveState.persisted;
    const text = session?.view.state.doc.toString() ?? contentRef.current;
    const current = () => saveState.isActive() && sessionRef.current === session && saveState.revision === revision
      && (session?.view.state.doc.toString() ?? contentRef.current) === text && !suggestingRef.current;
    return { text, current, adopt: (confirmed) => {
      if (!saveState.isActive() || sessionRef.current !== session || saveState.savedRevision > revision || suggestingRef.current
        || (saveState.persisted !== persisted && saveState.persisted !== confirmed)) return;
      // Later typing retains its original merge base; only our persisted echo
      // moves forward. A newer completed save already owns its own receipt.
      saveState.update({ persisted: confirmed });
      if (!current()) return;
      session?.applyExternalText(confirmed);
      contentRef.current = confirmed;
      setContent(confirmed);
      saveState.update({ baseInput: confirmed, dirty: false });
      if (activePath) dirtyStore.set(activePath, false, saveState.id);
    } };
  });
  const flushCommentSnapshot = useStableHandler(async (): Promise<CommentEditorSnapshot> => {
    if (!activePath || !vaultPath || !commentOperations || suggestingRef.current) throw new Error("comment-editor-unavailable");
    const session = sessionRef.current;
    await requestSaveFlush(activePath, vaultPath);
    if (!saveState.isActive() || sessionRef.current !== session || suggestingRef.current) throw new CommentActionNotStartedError();
    return captureCommentSnapshot();
  });
  const runCommentInput = useStableHandler(async (input: CommentOperationInput, snapshot: CommentEditorSnapshot) => {
    if (!commentOperations) throw new Error("comments-unavailable");
    try {
      return await commentActionController(commentOperations).execute(input,
        (operation) => runVisibleCommentOperation(commentOperations, operation, snapshot));
    } finally { pendingCommentOperations.refresh(); }
  });
  const reportCommentFailure = useStableHandler((error: unknown) => {
    toast.error(commentActionErrorKey(error) ? t(commentActionErrorKey(error)!) : errorText(error));
  });
  const retryCommentOperation = useStableHandler(async (operation: CommentOperation) => {
    if (!commentOperations) return;
    try {
      const snapshot = operation.text && !operation.receipt ? await flushCommentSnapshot() : undefined;
      if (!snapshot && activePath) await requestSaveFlush(activePath, vaultPath ?? undefined);
      await commentActionController(commentOperations).resume(operation,
        (current) => runVisibleCommentOperation(commentOperations, current, snapshot));
    } catch (error) { reportCommentFailure(error); }
    finally { pendingCommentOperations.refresh(); }
  });
  const reviewCommentDecision = useStableHandler(async (comment: WorkspaceCommentRecord) => {
    try {
      const snapshot = await flushCommentSnapshot();
      if (activePath && vaultPath) setDecisionReview({ path: activePath, vaultPath, comment, snapshot });
    } catch (error) { reportCommentFailure(error); }
  });
  const confirmCommentDecision = useStableHandler(async (outcome: "applied" | "declined") => {
    if (!decisionReview || decisionReview.path !== activePath || decisionReview.vaultPath !== vaultPath) return;
    try {
      await requestSaveFlush(decisionReview.path, decisionReview.vaultPath);
      const { snapshot, comment } = decisionReview;
      await runCommentInput(planCommentDecision(decisionReview.path, snapshot.text, [comment], outcome, true), snapshot);
      setDecisionReview(null);
    } catch (error) { reportCommentFailure(error); }
  });

  const postComment = useStableHandler(async (body: string, parentCommentId: string | null, suggestion: { replacement: string } | null = null) => {
    if (!activePath) return;
    const parent = workspaceComments.find((comment) => comment.commentId === parentCommentId);
    const parkedProperty = propertyTargetRef.current;
    const parked = commentTargetRef.current;
    const view = sessionRef.current?.view;
    const source = view?.state.doc.toString() ?? contentRef.current;
    const range = parked ?? view?.state.selection.main;
    const placed = range && (parked?.display ? range : placeAnchorRange(source, range.from, range.to));
    const selected = parentCommentId === null && parkedProperty === null && placed && placed.from !== placed.to
      ? parked?.anchor ?? buildCommentAnchor(source, placed.from, placed.to, mintAnchorMarkerId(source), parked?.display) : null;
    const snapshot = await flushCommentSnapshot();
    let anchor: WorkspaceCommentAnchor | null = null;
    let intended = snapshot.text;
    if (parentCommentId === null && parkedProperty !== null) {
      if (suggestion) throw new Error("workspace-suggestion-needs-selection");
      anchor = buildPropertyCommentAnchor(parkedProperty, propertyValueText(readFrontmatterPath(snapshot.text, [parkedProperty])), mintAnchorMarkerId(snapshot.text));
    } else if (selected) {
      const resolved = resolveCommentAnchor(snapshot.text, selected);
      if (resolved.status === "orphan") throw new Error("comment-suggestion-orphan");
      anchor = buildCommentAnchor(snapshot.text, resolved.from, resolved.to, selected.markerId!, parked?.display);
      // Properties and widgets keep soft anchors: HTML markers would corrupt
      // YAML or the widget's block syntax. Read-only notes also stay untouched.
      if (!workspaceReadOnly && commentAnchorsEnabled && !parked?.display)
        intended = insertAnchorMarkers(snapshot.text, resolved.from, resolved.to, anchor.markerId!);
    }
    if (suggestion && !anchor?.quote) throw new Error("workspace-suggestion-needs-selection");
    const operation = await runCommentInput({ notePath: activePath, kind: "post", text: intended === snapshot.text ? null : { before: snapshot.text, intended },
      markers: [{ path: activePath, body, parentCommentId, ...(parent?.targetRevisionId ? { targetObjectId: parent.targetObjectId } : {}), anchor, suggestion }] }, snapshot);
    if (snapshot.current() || (saveState.isActive() && sessionRef.current?.view === view)) {
      if (propertyTargetRef.current === parkedProperty) propertyTargetRef.current = null;
      if (commentTargetRef.current === parked) commentTargetRef.current = null;
    }
    // "@AI" in the remark (plan KI-Harness P3-6): the assistant answers in the thread.
    if (!suggestion) threadAi.answer({ commentId: operation.markers[0]!.identity.commentId, parentCommentId, body, quote: anchor?.quote ?? null }, { comments: workspaceComments, names: memberNames, selfId: commentSelfId });
  });
  const decideComments = useStableHandler(async (comments: WorkspaceCommentRecord[], outcome: "applied" | "declined") => {
    if (!activePath || !comments.length) return;
    const conflict = comments.find((c) => c.suggestionDecision?.status === "conflict");
    if (conflict) { await reviewCommentDecision(conflict); return; }
    try {
      const snapshot = await flushCommentSnapshot();
      await runCommentInput(planCommentDecision(activePath, snapshot.text, comments, outcome), snapshot);
    } catch (error) { reportCommentFailure(error); }
  });
  const applySuggestion = useStableHandler((comment: WorkspaceCommentRecord) => decideComments([comment], "applied"));
  const declineSuggestion = useStableHandler((comment: WorkspaceCommentRecord) => decideComments([comment], "declined"));
  const applyRound = useStableHandler((batchId: string) => decideComments(workspaceComments.filter((c) => c.suggestionBatchId === batchId && c.suggestion && isCommentThreadOpen(c)), "applied"));
  const declineRound = useStableHandler((batchId: string) => decideComments(workspaceComments.filter((c) => c.suggestionBatchId === batchId && c.suggestion && isCommentThreadOpen(c)), "declined"));
  const deleteComment = useStableHandler(async (comment: WorkspaceCommentRecord) => {
    if (!activePath) return;
    try {
      const snapshot = await flushCommentSnapshot();
      const intended = comment.anchor?.markerId && !workspaceReadOnly && !comment.parentCommentId
        ? removeAnchorMarkers(snapshot.text, comment.anchor.markerId) : snapshot.text;
      await runCommentInput({ notePath: activePath, kind: "retract", text: intended === snapshot.text ? null : { before: snapshot.text, intended },
        markers: [{ path: activePath, body: "", retractsCommentId: comment.commentId, ...(comment.targetRevisionId ? { targetObjectId: comment.targetObjectId } : {}) }] }, snapshot);
    } catch (error) { reportCommentFailure(error); }
  });
  const resolveComment = useStableHandler(async (commentId: string) => {
    if (!activePath) return;
    const target = workspaceComments.find((c) => c.commentId === commentId);
    try {
      const snapshot = await flushCommentSnapshot();
      await runCommentInput({ notePath: activePath, kind: "resolve", markers: [{ path: activePath, body: "", resolvedCommentId: commentId, ...(target?.targetRevisionId ? { targetObjectId: target.targetObjectId } : {}) }] }, snapshot);
    } catch (error) { reportCommentFailure(error); }
  });

  useLayoutEffect(() => {
    suggestionActionsRef.current = { apply: (comment) => { void applySuggestion(comment); }, decline: (comment) => { void declineSuggestion(comment); } };
  });

  const startSuggesting = useStableHandler(async () => {
    const session = sessionRef.current;
    if (!session || !activePath || !workspaceCanSuggest) return;
    // Locked (N3): the verb stays and leads to the explanation - the column
    // opens and says what to do - rather than into a mode whose send would
    // fail a minute later.
    if (commentsLocked) { setCommentColumnSession("open"); toast.info(t("comments.commentsLockedToast")); return; }
    try { await flushCommentSnapshot(); }
    catch (error) { reportCommentFailure(error); return; }
    if (viewMode === "source") { setViewMode("live"); rememberSessionViewMode(activePath, "live"); }
    suggestingRef.current = true;
    setSuggesting(true);
    session.setSuggesting(true);
    const parked = suggestParkRef.current.get(activePath);
    if (parked) {
      const view = session.view;
      if (parked.copy !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: parked.copy } });
      setSuggestNote(parked.note);
    }
  });

  const stopSuggesting = useCallback(() => {
    suggestingRef.current = false;
    setSuggesting(false);
    setSuggestCount(0);
    setSuggestNote("");
    sessionRef.current?.setSuggesting(false);
  }, []);

  const discardSuggestions = useCallback(async () => {
    if (!activePath) return;
    if (suggestCount > 0) {
      const ok = await appConfirm({ title: t("comments.suggestDiscard"), message: t("comments.suggestDiscardConfirm", { n: suggestCount }), kind: "warning" });
      if (!ok) return;
    }
    suggestParkRef.current.delete(activePath);
    forgetPark(activePath);
    stopSuggesting();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, suggestCount, stopSuggesting, t]);

  /**
   * One round: every change block between base and copy becomes a proposal
   * record with the round's id, its position and the sentence for the round.
   * The base's text of a block is the anchor's quote (an empty one is an
   * insertion point), the copy's text its replacement. Nothing is written
   * into the note - not even a marker pair - until somebody accepts.
   */
  const currentSuggestNote = useRef(suggestNote);
  useLayoutEffect(() => { currentSuggestNote.current = suggestNote; });
  const finishCommentRound = useStableHandler((operation: CommentOperation) => {
    const session = sessionRef.current;
    if (!session || !activePath || !suggestingRef.current || !saveState.isActive()) return;
    const notePath = activePath;
    void suggestionRoundEnds({
      session,
      operation,
      notePath,
      note: () => currentSuggestNote.current,
      current: () => sessionRef.current === session && suggestingRef.current && saveState.isActive(),
    }).then((ends) => {
      if (!ends) return;
      suggestParkRef.current.delete(notePath);
      forgetPark(notePath);
      stopSuggesting();
    }, reportingTo("suggestion:round"));
  });
  useEffect(() => {
    if (!commentOperations || !vaultPath || !activePath) return;
    return observeCompletedCommentRounds(commentOperations, vaultPath, activePath, finishCommentRound);
  }, [commentOperations, vaultPath, activePath, finishCommentRound]);
  const sendSuggestions = useStableHandler(async () => {
    const session = sessionRef.current;
    if (!session || !activePath || !commentOperations) return;
    // The proposal of this moment, from the word diff — waited for, never a coarser stand-in (review of L5).
    let planned: SuggestionToSend;
    try { planned = await suggestionToSend(session, MAX_ANCHOR_QUOTE_BYTES); } catch (error) { reportCommentFailure(error); return; }
    if (planned.kind === "nothing") { toast.info(t("comments.suggestNothing")); return; }
    if (planned.kind === "tooLarge") { toast.warning(t("comments.suggestTooLarge")); return; }
    const { copy, base, chunks } = planned;
    const capturedNote = suggestNote;
    const current = () => saveState.isActive() && sessionRef.current === session && suggestingRef.current
      && session.view.state.doc.toString() === copy && currentSuggestNote.current === capturedNote;
    const batchId = createWorkspaceObjectId();
    const markers = chunks.map((chunk, index) => ({ path: activePath, body: "", parentCommentId: null,
      anchor: buildCommentAnchor(base, chunk.fromA, chunk.toA, mintAnchorMarkerId(base)),
      suggestion: { replacement: chunk.replacement }, batch: { batchId, index, note: capturedNote.trim() || null } }));
    try {
      await commentActionController(commentOperations).execute({ notePath: activePath, kind: "post", markers },
        (operation) => runVisibleCommentOperation(commentOperations, operation, { text: copy, current, adopt: () => {} }));
      if (current()) {
        suggestParkRef.current.delete(activePath);
        forgetPark(activePath);
        stopSuggesting();
      }
      toast.info(t("comments.suggestSent", { n: markers.length }));
    } catch (error) { reportCommentFailure(error); }
    finally { pendingCommentOperations.refresh(); }
  });

  // A note left in the mode keeps its copy parked (F5); a note opened with a
  // parked copy comes back in the mode. The session is rebuilt per note, so
  // the restore runs after that effect, with the same triggers.
  useEffect(() => {
    if (isLoading || isReadMode || !activePath) return;
    if (suggestParkRef.current.has(activePath) && !suggestingRef.current) { void startSuggesting(); return; }
    // No copy in memory: the vault database may hold one from before the app
    // was closed (C34). It is OFFERED, never restored on its own - the note may
    // have changed since, and the reader decides whether the round still holds.
    const db = vaultContext.queryService?.db;
    if (!db || suggestingRef.current) return;
    let alive = true;
    void readParkedSuggestion(db, activePath).then((record) => { if (alive) setStoredPark(record); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading, isReadMode, activePath]);
  useEffect(() => { setStoredPark(null); }, [activePath]);
  useEffect(() => {
    if (!suggestingRef.current || !activePath) return;
    // The in-memory park already holds the copy and its base; no need to ask
    // the session (an effect must not read what a later effect assigns).
    const parked = suggestParkRef.current.get(activePath);
    if (!parked) return;
    schedulePark(activePath, parked.base ?? null, parked.copy, suggestNote);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestNote]);

  /** Picks the parked copy up, rebased onto the note as it stands now (C34). */
  const resumeParked = useCallback(() => {
    const session = sessionRef.current;
    if (!session || !activePath || !storedPark) return;
    const reconciled = reconcileParkedSuggestion(storedPark, session.view.state.doc.toString());
    const note = reconciled.orphaned.length > 0
      ? [storedPark.note, ...reconciled.orphaned].filter((part) => part.trim()).join("\n")
      : storedPark.note;
    suggestParkRef.current.set(activePath, { copy: reconciled.copy, note, base: session.view.state.doc.toString() });
    setStoredPark(null);
    void startSuggesting();
    if (reconciled.orphaned.length > 0) toast.info(t("comments.suggestParkedOrphaned", { n: reconciled.orphaned.length, count: reconciled.orphaned.length }));
  }, [activePath, storedPark, startSuggesting, t]);
  const discardParked = useCallback(() => {
    if (!activePath) return;
    forgetPark(activePath);
    setStoredPark(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath]);
  useEffect(() => () => {
    // The session goes with the note; the flag must not outlive it.
    suggestingRef.current = false;
    setSuggesting(false);
    setSuggestCount(0);
  }, [activePath]);

  // Live <-> source switches swap ONE compartment — the parser state survives,
  // so nothing collapses or jumps.
  useEffect(() => {
    if (isReadMode) return;
    sessionRef.current?.setMode(viewMode === 'source' ? 'source' : 'live');
  }, [viewMode, isReadMode]);

  // Coming back to the window tries a save that rested after its last retry
  // (`saveRetry.ts`): the drive, the right or the other program may be gone.
  const wakeRestingSave = useStableHandler(() => {
    if (!saveRetry.resting || !activePath || loadedPathRef.current !== activePath) return;
    if (!saveState.isActive() || !saveState.dirty || saveState.transferFrozen) return;
    saveRetry.reset();
    void persistText(sessionRef.current?.view.state.doc.toString() ?? contentRef.current).catch(() => {});
  });
  useEffect(() => {
    window.addEventListener("focus", wakeRestingSave);
    return () => window.removeEventListener("focus", wakeRestingSave);
  }, [wakeRestingSave]);

  const captureTabDocument = useStableHandler(async () => {
    if (!activePath || !vaultPath || loadedPathRef.current !== activePath || !saveState.isActive() || saveState.transferFrozen) throw new Error("The source editor is unavailable");
    saveState.setTransferFrozen(true);
    sessionRef.current?.setEditable(false);
    saveRetry.cancel();
    for (const timer of [saveTimeoutRef, contentSyncTimeoutRef, parkWriteTimer]) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    }
    // What the journal buffered of this editor goes unwritten: the transfer
    // journals the text itself, below, or the other window takes it.
    void loadPart(() => import("../services/draftJournal")).then(({ dropDraft }) => dropDraft(vaultPath, activePath, saveState.id)).catch(() => {});
    const finish = async (accepted: boolean) => {
      if (accepted) {
        saveState.update({ dirty: false });
        dirtyStore.set(activePath, false, saveState.id);
        const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
        await clearDraft(vaultPath, activePath, saveState.revision, saveState.id);
      } else {
        saveState.setTransferFrozen(false);
        if (saveState.isActive()) {
          sessionRef.current?.setEditable(!workspaceReadOnly);
          if (saveState.dirty) scheduleSave(() => contentRef.current);
        }
      }
    };
    try {
      await waitForPendingWrites(activePath, vaultPath);
      if (!saveState.isActive()) throw new Error("The source editor closed");
      const session = sessionRef.current;
      const selection = session?.view.state.selection.main;
      const proposal = suggestingRef.current && session ? {
        copy: session.view.state.doc.toString(), note: suggestNote,
        base: suggestionBase(session.view.state) ?? undefined,
      } : undefined;
      if (proposal) {
        const db = vaultContext.queryService?.db;
        if (!db || proposal.base === undefined) throw new Error("The suggestion cannot be preserved");
        await parkEditorSuggestion(db, { path: activePath, base: proposal.base, copy: proposal.copy, note: proposal.note, savedAt: new Date().toISOString() }, vaultPath);
      }
      const text = proposal ? contentRef.current : session?.view.state.doc.toString() ?? contentRef.current;
      const { recordDraft } = await loadPart(() => import("../services/draftJournal"));
      await recordDraft(vaultPath, activePath, text, saveState.revision, saveState.id);
      return { document: {
        text, base: saveState.baseInput, shape: saveState.shape, viewMode,
        selection: selection ? { anchor: selection.anchor, head: selection.head } : readScrollRef.current ? readSourceSelection(readScrollRef.current, text) : null,
        scrollTop: session?.view.scrollDOM.scrollTop ?? readScrollRef.current?.scrollTop ?? 0,
        ...(proposal ? { suggestion: proposal } : {}),
      }, finish };
    } catch (error) { await finish(false); throw error; }
  });

  const adoptTabDocument = useStableHandler(async (document: TransferredDocument, transferId: string) => {
    if (!activePath || !vaultPath || !saveState.isActive() || saveState.transferFrozen || suggestingRef.current
      || saveState.dirty && contentRef.current !== document.text) throw new TabTransferError("other-changes", "The target editor has other pending changes");
    await waitForPendingWrites(activePath, vaultPath);
    if (!saveState.isActive()) throw new Error("The target editor closed");
    const dirty = document.text !== saveState.persisted;
    // Keep incoming changes based on their original disk version. A concurrent
    // disk edit will pass through the ordinary merge-on-save path.
    saveState.setTransferFrozen(true);
    saveState.update({ baseInput: document.base, shape: document.shape });
    contentRef.current = document.text;
    setContent(document.text);
    sessionRef.current?.applyExternalText(document.text);
    setViewMode(document.viewMode);
    rememberSessionViewMode(activePath, document.viewMode);
    saveState.recover({ revision: 0, sessionId: `transfer:${transferId}` });
    try {
      // A view-mode change can replace CodeMirror with the reader. A receipt
      // follows the committed destination view, not just setState().
      for (let attempt = 0; ; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 30));
        if (!saveState.isActive()) throw new Error("The target editor closed");
        if (document.viewMode === "read" ? !!readScrollRef.current?.querySelector(".markdown-reader") : !!sessionRef.current) break;
        if (attempt > 300) throw new TabTransferError("view-not-ready", "The target view did not become ready");
      }
      const session = sessionRef.current;
      if (document.suggestion && session) {
        const proposal = document.suggestion;
        const db = vaultContext.queryService?.db;
        if (!db) throw new Error("The target suggestion store is unavailable");
        await parkEditorSuggestion(db, { path: activePath, base: proposal.base ?? document.text, copy: proposal.copy, note: proposal.note, savedAt: new Date().toISOString() }, vaultPath);
        session.applyExternalText(proposal.base ?? document.text);
        suggestingRef.current = true; setSuggesting(true); setSuggestNote(proposal.note);
        session.setSuggesting(true);
        session.view.dispatch({ changes: { from: 0, to: session.view.state.doc.length, insert: proposal.copy } });
      }
      if (document.selection) {
        const { anchor, head } = document.selection;
        if (document.viewMode !== "read" && session) {
          const length = session.view.state.doc.length;
          session.view.dispatch({ selection: { anchor: Math.min(anchor, length), head: Math.min(head, length) } });
        } else if (readScrollRef.current) {
          const range = findSourceTextRange(readScrollRef.current, Math.min(anchor, head), Math.max(anchor, head), document.text);
          if (range) selectAndRevealRange(range);
        }
      }
      if (document.viewMode === "read" && readScrollRef.current) readScrollRef.current.scrollTop = document.scrollTop;
      else if (session) session.view.scrollDOM.scrollTop = document.scrollTop;
      saveState.update({ dirty });
      dirtyStore.set(activePath, dirty, saveState.id);
      if (!dirty) {
        const { clearDraft } = await loadPart(() => import("../services/draftJournal"));
        await clearDraft(vaultPath, activePath, 0, `transfer:${transferId}`);
        saveState.update({ recoveredDraft: null });
      }
    } finally {
      saveState.setTransferFrozen(false);
      if (saveState.isActive()) {
        sessionRef.current?.setEditable(!workspaceReadOnly);
        if (saveState.dirty && !suggestingRef.current) scheduleSave(() => contentRef.current);
      }
    }
  });

  useEffect(() => {
    if (!vaultPath || !activePath || isLoading || loadError || notText || loadedPathRef.current !== activePath) return;
    return registerTabDocument(vaultPath, activePath, { capture: captureTabDocument, adopt: adoptTabDocument });
  }, [vaultPath, activePath, isLoading, loadError, notText, captureTabDocument, adoptTabDocument]);

  if (!activePath) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-muted)" }}>
        {t("editor.noActiveFileDesc")}
      </div>
    );
  }

  return (
    <div ref={editorRootRef} onFocusCapture={() => editorCommandTarget.focus(commandId)} style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, position: "relative" }}>
      {/* The peek hides the toolbar, so the column's switch floats over the
          note's top right until the column is open - which has its own X.
          A new pinboard entry has nothing to comment on yet, and the phone's
          entry page offers no comments either. */}
      {peek && !newEntry && commentsAccessible && !commentColumnOpen && (
        <IconButton
          label={t("comments.commentColumnShow")}
          onClick={toggleCommentColumn}
          className="pv-comment-toggle pv-comment-toggle--peek"
          data-testid="peek-comments-toggle"
        >
          <MessageSquare size={ICON.ui} />
          {openCommentThreads > 0 && <span className="pv-badge pv-badge--accent pv-comment-toggle__badge">{openCommentThreads}</span>}
        </IconButton>
      )}
      {!commentColumnOpen && <CommentOperationStatus operations={pendingCommentOperations.operations} failed={pendingCommentOperations.failed} onRetry={retryCommentOperation} onRefresh={pendingCommentOperations.refresh} currentText={content} />}
      {decisionReview && decisionReview.path === activePath && decisionReview.vaultPath === vaultPath && <CommentDecisionReview comment={decisionReview.comment} text={decisionReview.snapshot.text} onDecision={confirmCommentDecision} onClose={() => setDecisionReview(null)} />}
      {workspaceReadOnly && <div className="pv-banner pv-banner--info">{workspaceCanComment ? t("workspaceSecurity.commentOnly", { defaultValue: "Comment-only access — file content is read-only." }) : t("workspaceSecurity.readOnly", { defaultValue: "Read-only access — changes cannot be saved." })}</div>}
      {!peek && (
      <div className="pv-appbar pv-appbar--split" data-testid="editor-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          <button
            onClick={onNavigateBack}
            disabled={!canGoBack}
            className="pv-iconbtn"
            aria-label={t("editor.back")} data-tip={t("editor.back")}
          >
            <ArrowLeft size={ICON.head} />
          </button>
          <button
            onClick={onNavigateForward}
            disabled={!canGoForward}
            className="pv-iconbtn"
            aria-label={t("editor.forward")} data-tip={t("editor.forward")}
          >
            <ArrowRight size={ICON.head} />
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          {(() => {
            const label = saveLabelFor({ writing: isSaving, failed: !isSaving && !!saveError, dirty: !!activePath && dirtyPaths.has(activePath) });
            // "Trying again" only while a try is planned; once the retries rest, why.
            const failedText = saveRetryState === "planned" ? t("editor.saveRetrying") : t("editor.saveFailed");
            const failedTip = saveRetryState === "resting" && saveError ? t("editor.saveFailedWhy", { reason: saveError }) : saveError || "";
            return (
              <span style={{ fontSize: "var(--text-ui)", color: label === "failed" ? "var(--error-text)" : "var(--text-muted)" }} data-tip={failedTip} data-testid="editor-save-state" data-state={label}>
                {label === "saving" ? t("editor.saving") : label === "failed" ? failedText : t("editor.saved")}
              </span>
            );
          })()}
          {!isPlainText && <div style={{ display: "flex", alignItems: "center", gap: "0.2rem", background: "var(--bg-secondary)", borderRadius: "var(--radius-xs)", padding: "2px" }}>
            <button
              onClick={() => { setViewMode('read'); rememberSessionViewMode(activePath, 'read'); }}
              aria-label={t("editor.readMode")} data-tip={t("editor.readMode")}
              className="pv-iconbtn"
              style={{ background: viewMode === 'read' ? 'var(--bg-primary)' : 'transparent', color: viewMode === 'read' ? 'var(--accent-color)' : 'var(--text-muted)', boxShadow: viewMode === 'read' ? 'var(--shadow-1)' : 'none' }}
            >
              <BookOpen size={ICON.ui} />
            </button>
            <button
              onClick={() => { if (!managedIndex) { setViewMode('live'); rememberSessionViewMode(activePath, 'live'); } }}
              aria-label={managedIndex ? t("indexMd.managedBanner") : t("editor.livePreview")} data-tip={managedIndex ? t("indexMd.managedBanner") : t("editor.livePreview")}
              className="pv-iconbtn"
              style={{ opacity: managedIndex ? 0.45 : 1, background: viewMode === 'live' ? 'var(--bg-primary)' : 'transparent', color: viewMode === 'live' ? 'var(--accent-color)' : 'var(--text-muted)', boxShadow: viewMode === 'live' ? 'var(--shadow-1)' : 'none' }}
            >
              <Pencil size={ICON.ui} />
            </button>
            <button
              onClick={() => { if (!managedIndex) { setViewMode('source'); rememberSessionViewMode(activePath, 'source'); } }}
              aria-label={managedIndex ? t("indexMd.managedBanner") : t("editor.sourceMode")} data-tip={managedIndex ? t("indexMd.managedBanner") : t("editor.sourceMode")}
              className="pv-iconbtn"
              style={{ opacity: managedIndex ? 0.45 : 1, background: viewMode === 'source' ? 'var(--bg-primary)' : 'transparent', color: viewMode === 'source' ? 'var(--accent-color)' : 'var(--text-muted)', boxShadow: viewMode === 'source' ? 'var(--shadow-1)' : 'none' }}
            >
              <Code size={ICON.ui} />
            </button>
            {/* The suggestion mode (V2) sits with the views: it changes what
                typing MEANS, not where the text goes. Amber, not the accent -
                the band below says the same in words. */}
            {workspaceCanSuggest && !managedIndex && (
              <IconButton
                label={t("comments.suggestMode")}
                active={suggesting}
                onClick={() => { if (suggesting) void discardSuggestions(); else void startSuggesting(); }}
                data-testid="editor-suggest-mode"
                style={suggesting ? { background: "var(--warning-bg)", color: "var(--warning-text)" } : undefined}
              >
                <PenLine size={ICON.ui} />
              </IconButton>
            )}
          </div>}

          {commentsAccessible && (
            <IconButton
              label={commentColumnOpen ? t("comments.commentColumnHide") : t("comments.commentColumnShow")}
              active={commentColumnOpen}
              onClick={toggleCommentColumn}
              className="pv-comment-toggle"
              data-testid="editor-comments-toggle"
            >
              <MessageSquare size={ICON.ui} />
              {openCommentThreads > 0 && <span className="pv-badge pv-badge--accent pv-comment-toggle__badge">{openCommentThreads}</span>}
            </IconButton>
          )}
          <button
            onClick={toggleWidth}
            data-tip={editorWidth === 'narrow' ? t("editor.widthFull", { defaultValue: "Volle Breite" }) : t("editor.widthNarrow", { defaultValue: "Lesbare Breite" })}
            aria-label={editorWidth === 'narrow' ? t("editor.widthFull", { defaultValue: "Volle Breite" }) : t("editor.widthNarrow", { defaultValue: "Lesbare Breite" })}
            className="pv-iconbtn"
          >
            {editorWidth === 'narrow' ? <UnfoldHorizontal size={ICON.ui} /> : <FoldHorizontal size={ICON.ui} />}
          </button>

          <SplitButton onSplit={onSplit} activeDirection={activeSplitDirection} />
          <div style={{ position: "relative" }}>
            <button
              ref={menuBtnRef}
              onClick={() => setShowMenu(!showMenu)}
              data-tip={t("editor.menu", { defaultValue: "Menu" })}
              aria-label={t("editor.menu", { defaultValue: "Menu" })}
              aria-haspopup="menu"
              aria-expanded={showMenu}
              data-testid="editor-menu-btn"
              className="pv-iconbtn"
            >
              <MoreVertical size={ICON.ui} />
            </button>
            {/* Grouped ⋮ menu on the shared MenuSurface (plan UI-Menüs P4). */}
            <MenuSurface
              open={showMenu}
              onClose={() => setShowMenu(false)}
              anchorRef={menuBtnRef}
              align="right"
              minWidth={230}
              ariaLabel={t("editor.menu", { defaultValue: "Menu" })}
            >
              <MenuLabel>{t("fileTree.groupFile", "Datei")}</MenuLabel>
              <MenuItem icon={<Pencil size={ICON.ui} />} data-testid="editor-menu-rename" onSelect={() => { void handleMenuRename(); }}>
                {t("common.rename", { defaultValue: "Umbenennen" })}
              </MenuItem>
              <MenuItem icon={<Copy size={ICON.ui} />} onSelect={() => { void handleMenuDuplicate(); }}>
                {t("fileTree.duplicate")}
              </MenuItem>
              {/* The way in beside the palette and the slash command (T4 parity):
                  the phone's menu gained it, the desktop's should not lack it. */}
              <MenuItem icon={<FileDown size={ICON.ui} />} data-testid="editor-menu-insert-template" onSelect={() => window.dispatchEvent(new CustomEvent("plainva-open-template-picker"))}>
                {t("shortcuts.insertTemplate")}
              </MenuItem>
              {isTemplateFile && (
                <MenuItem icon={<Database size={ICON.ui} />} data-testid="editor-menu-template-targets" onSelect={() => setShowTemplateTargets(true)}>
                  {t("editor.templateTargets", "Ziel-Datenbanken…")}
                </MenuItem>
              )}
              {onToggleBookmark && (
                <MenuItem icon={<Bookmark size={ICON.ui} fill={isBookmarked ? "currentColor" : "none"} />} onSelect={onToggleBookmark}>
                  {isBookmarked ? t("editor.removeBookmark", { defaultValue: "Lesezeichen entfernen" }) : t("editor.addBookmark", { defaultValue: "Lesezeichen hinzufügen" })}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem
                icon={<History size={ICON.ui} />}
                data-testid="editor-menu-version-history"
                onSelect={() => { if (activePath) window.dispatchEvent(new CustomEvent("plainva-show-version-history", { detail: { path: activePath } })); }}
              >
                {t("fileTree.versionHistory")}
              </MenuItem>
              <MenuItem icon={<ClipboardCopy size={ICON.ui} />} onSelect={() => { void handleMenuCopyPath(); }}>
                {t("fileTree.copyPath")}
              </MenuItem>
              <MenuItem icon={<Link2 size={ICON.ui} />} data-testid="editor-menu-copy-link" onSelect={() => { if (activePath) copyDesktopNoteLink(vaultPath, activePath); }}>
                {t("noteLink.copy")}
              </MenuItem>
              <MenuItem icon={<FolderTree size={ICON.ui} />} data-testid="editor-menu-reveal-tree" onSelect={handleMenuRevealInTree}>
                {t("editor.revealInTree")}
              </MenuItem>
              {isOwnerWindow() && (
                <MenuItem icon={<ExternalLink size={ICON.ui} />} data-testid="editor-menu-new-window" onSelect={handleMenuOpenInNewWindow}>
                  {t("window.openInNewWindow")}
                </MenuItem>
              )}
              <MenuItem icon={<FolderOpen size={ICON.ui} />} onSelect={() => { void handleMenuReveal(); }}>
                {t("editor.revealInFileManager", "Im Dateimanager anzeigen")}
              </MenuItem>
              <MenuItem icon={<ExternalLink size={ICON.ui} />} onSelect={() => { void handleMenuOpenInDefaultApp(); }}>
                {t("editor.openInDefaultApp")}
              </MenuItem>
              <MenuSeparator />
              {/* Issue #56: dragging from the file manager used to be the only
                  way in, and nothing in the app said so. */}
              <MenuItem icon={<Paperclip size={ICON.ui} />} data-testid="editor-menu-attach-file" onSelect={() => { void attachFile(); }}>
                {t("editor.attachFile", { defaultValue: "Datei anhängen…" })}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Printer size={ICON.ui} />} onSelect={handleMenuPrint}>
                {t("editor.print")}
              </MenuItem>
              <MenuItem icon={<FileDown size={ICON.ui} />} onSelect={handleMenuExportMarkdown}>
                {t("editor.exportMarkdown", "Als Markdown exportieren…")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Mail size={ICON.ui} />} data-testid="editor-menu-send-mail" onSelect={handleMenuSendMail}>
                {t("mail.sendNoteViaEmail", { defaultValue: "Per Mail verschicken" })}
              </MenuItem>
              <MenuItem icon={<Paperclip size={ICON.ui} />} data-testid="editor-menu-send-mail-attachment" onSelect={handleMenuSendMailAttachment}>
                {t("mail.sendNoteAsAttachment", { defaultValue: "Per Mail als Anhang" })}
              </MenuItem>
              {onDelete && (
                <>
                  <MenuSeparator />
                  <MenuItem danger icon={<Trash2 size={ICON.ui} />} onSelect={onDelete}>
                    {t("editor.delete", { defaultValue: "Löschen" })}
                  </MenuItem>
                </>
              )}
            </MenuSurface>
          </div>
        </div>
      </div>
      )}

      {showTemplateTargets && activePath && (
        <AreaBoundary area="dialog:templateTargets" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowTemplateTargets(false) }}><TemplateTargetsModal templatePath={activePath} onClose={() => setShowTemplateTargets(false)} /></AreaBoundary>
      )}

      {/* Part of the note is read as text (L14): said over the note in both modes; the button goes to its first place in the editor. */}
      {!notText && (
        <ReadAsTextNotice state={isReadMode ? undefined : readAsTextState} content={isReadMode ? content : undefined} onJump={isReadMode ? undefined : (offset) => {
          const view = sessionRef.current?.view;
          if (!view) return;
          jumpToLineTop(view, view.state.doc.lineAt(Math.min(offset, view.state.doc.length)).number, { focus: true });
        }} />
      )}

      {staleSince && (
        // OKF 0.2 `stale_after` (plan P3a, D3): display only — nothing is
        // written, nothing is blocked; the one action opens the properties.
        <div data-testid="okf-stale-banner">
          <Banner
            kind="warning"
            actions={
              <button
                type="button"
                className="pv-btn pv-btn--secondary pv-btn--sm"
                onClick={() => window.dispatchEvent(new CustomEvent("plainva-reveal-properties"))}
              >
                {t("trust.openProperties")}
              </button>
            }
          >
            {t("trust.staleBanner", { date: formatStampDate(staleSince, i18n.language) })}
          </Banner>
        </div>
      )}

      {vanished && vanished.kind !== "checking" && activePath && (
        // The file of this note vanished while it held unsaved text (issue
        // 110, E9): the text stays here, the question sits above it. Picking
        // a file carries the text there; "Save here again" brings the file
        // back where it was. Nothing is written until the reader decides.
        <div data-testid="editor-vanished">
          <Banner
            kind="warning"
            actions={
              <>
                {vanished.kind === "ask" && vanished.candidates.map((candidate) => (
                  <Button key={candidate} size="sm" variant="secondary" data-testid="editor-vanished-candidate" onClick={() => { void carryAndFollow(activePath, candidate, true); }}>
                    {candidate}
                  </Button>
                ))}
                {occupied ? (
                  <Button size="sm" variant="secondary" data-testid="editor-vanished-open-other" onClick={() => { void openOtherFile(); }}>
                    {t("editor.vanishedOpenOther")}
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" data-testid="editor-vanished-restore" onClick={() => { void restoreHere(); }}>
                    {t("editor.vanishedRestore")}
                  </Button>
                )}
              </>
            }
          >
            {occupied ? t("editor.vanishedOccupied") : vanished.kind === "ask" ? t("editor.vanishedAsk") : t(vanishedGoneKey(vanished.deleted === true, !!vaultContext.syncWorker))}
            {vanished.searching && <> {t("editor.movedFileStillLooking")}</>}
          </Banner>
        </div>
      )}

      {conflictInfo && (
        // The shared Banner (P1, Build-91 feedback): this strip carried its own
        // flex-wrap by hand while the primitive the phone uses had none — the
        // same card was unreadable there. One strip, one layout rule.
        <Banner
          kind="warning"
          actions={
            <>
              {conflictInfo.conflictPath && (
                <button
                  type="button"
                  className="pv-btn pv-btn--secondary pv-btn--sm"
                  onClick={() => window.dispatchEvent(new CustomEvent("plainva-resolve-conflict", { detail: { path: conflictInfo.conflictPath } }))}
                >
                  {t("conflict.resolveAction")}
                </button>
              )}
              {conflictInfo.conflictPath && onOpenPath && (
                <button type="button" className="pv-btn pv-btn--secondary pv-btn--sm" onClick={() => onOpenPath(conflictInfo.conflictPath, true)}>
                  {t("editor.conflictOpenCopy")}
                </button>
              )}
              <button type="button" className="pv-btn pv-btn--secondary pv-btn--sm" onClick={() => setConflictInfo(null)}>
                {t("common.dismiss")}
              </button>
            </>
          }
        >
          {conflictInfo.working ? t("conflict.workingCopy") : conflictInfo.conflictPath
            // The copy as a person reads it; its file name - what the file
            // tree shows - is the tooltip (finding X10, review 2026-11-10).
            ? <span data-testid="editor-conflict-copy" data-tip={conflictInfo.conflictPath.split("/").pop()}>{t("editor.conflictBanner", { path: conflictCopyLabel(conflictInfo.conflictPath, i18n.language) })}</span>
            : t("editor.conflictBannerNoPath")}
          {conflictInfo.foreignCopySnapshot && <><br />{t("conflict.workingCopyChanged")}</>}
        </Banner>
      )}

      {draftOffer && (
        <div role="alert" style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", padding: "0.5rem 1rem", borderBottom: "1px solid var(--warning-border)", background: "var(--warning-bg)", color: "var(--warning-text)", fontSize: "var(--text-ui)" }}>
          <span style={{ flex: 1, minWidth: 180 }}>
            {t("editor.draftBanner", { time: formatDateTime(draftOffer.savedAt, { language: i18n.language }) })}
          </span>
          <button
            type="button"
            className="pv-btn pv-btn--secondary pv-btn--sm"
            onClick={() => {
              const offer = draftOffer;
              setDraftOffer(null);
              // Another text than one kept beside a file that is no text: it
              // is never written into that copy (`keepTextBeside`). Let go in
              // the write lane, after a keep of the typing still under way
              // there has set its copy, and before this text's own save.
              if (activePath) void withPendingWrite(vaultPath ?? "", activePath, async () => { saveState.update({ kept: null }); });
              const view = sessionRef.current?.view;
              if (view) {
                saveState.recover(offer);
                // A plain user-visible edit: dirty + autosave + undoable.
                view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: offer.text } });
              } else {
                saveState.recover(offer);
                applyNonViewEdit(offer.text);
              }
            }}
          >
            {t("editor.draftRestore")}
          </button>
          <button
            type="button"
            className="pv-btn pv-btn--secondary pv-btn--sm"
            onClick={() => {
              setDraftOffer(null);
              if (activePath && vaultPath) {
                void loadPart(() => import("../services/draftJournal"))
                  .then(({ clearDraft }) => clearDraft(vaultPath, activePath, draftOffer!.revision, draftOffer!.sessionId))
                  .catch(() => {});
              }
            }}
          >
            {t("editor.draftDiscard")}
          </button>
        </div>
      )}

      {storedPark && !suggesting && !isReadMode && (
        <div className="pv-suggest-band" role="status" data-testid="suggest-parked">
          <PenLine size={ICON.ui} />
          <span className="pv-suggest-band__text">
            <strong>{t("comments.suggestParkedTitle")}</strong>{" "}
            {t("comments.suggestParkedBody", { n: parkedSuggestionBlocks(storedPark), count: parkedSuggestionBlocks(storedPark), when: storedPark.savedAt ? formatDateTime(storedPark.savedAt, { language: i18n.language }) : "" })}
          </span>
          <Button size="sm" variant="ghost" onClick={discardParked} data-testid="suggest-parked-discard">{t("comments.suggestDiscard")}</Button>
          <Button size="sm" variant="primary" onClick={resumeParked} data-testid="suggest-parked-resume">{t("comments.suggestParkedResume")}</Button>
        </div>
      )}
      {suggesting && (
        <div className="pv-suggest-band" role="status" data-testid="suggest-band">
          <PenLine size={ICON.ui} />
          <span className="pv-suggest-band__text">
            <strong>{t("comments.suggestBandTitle")}</strong> {t("comments.suggestBandBody")} {t("comments.suggestCount", { n: suggestCount })}
          </span>
          {/* Note and discard are one group, so a narrow pane can give them a
              row of their own (finding 2026-09-19; the rule lives in ui.css). */}
          <span className="pv-suggest-band__more">
            <TextInput className="pv-suggest-band__note" value={suggestNote} placeholder={t("comments.suggestNotePlaceholder")} onChange={(event) => setSuggestNote(event.target.value)} />
            <UiButton size="sm" variant="ghost" onClick={() => { void discardSuggestions(); }}>{t("comments.suggestDiscard")}</UiButton>
          </span>
          <UiButton className="pv-suggest-band__send" size="sm" variant="primary" disabled={suggestCount === 0} onClick={() => { void sendSuggestions(); }} data-testid="suggest-send">
            <span className="pv-suggest-band__long">{t("comments.suggestSend", { n: suggestCount })}</span>
            <span className="pv-suggest-band__short">{t("comments.suggestSendShort", { n: suggestCount })}</span>
          </UiButton>
        </div>
      )}
      <div className={commentsAccessible ? "pv-comment-layout" : undefined} style={commentsAccessible ? undefined : { display: "contents" }}>
      <div ref={readScrollRef} style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, background: "var(--bg-primary)", overflowY: viewMode === 'read' ? "auto" : "hidden" }}>
        {/* A note that is no text shows that in the read view as well: the
            reader would show an empty note in its place. */}
        {viewMode === 'read' && !notText ? (
          <>
            {managedIndex && (
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap", padding: "0.5rem 1rem", borderBottom: "1px solid var(--border-color)", background: "var(--bg-secondary)", fontSize: "var(--text-ui)", color: "var(--text-muted)" }}>
                <span style={{ flex: 1, minWidth: 180 }}>{t("indexMd.managedBanner")}</span>
                <button type="button" className="pv-btn pv-btn--secondary pv-btn--sm" onClick={() => void refreshManagedIndex()}>{t("indexMd.refreshNow")}</button>
                <button type="button" className="pv-btn pv-btn--secondary pv-btn--sm" onClick={() => void unlockManagedIndex()}>{t("indexMd.editAnyway")}</button>
              </div>
            )}
            <DocumentHeaderRead meta={docMeta} fullWidth={editorWidth === 'full'} badge={trustBadge} badgeTexts={badgeTexts} />
            {!newEntry && <AreaBoundary area="editor:databaseBar" size="strip"><NoteDatabaseBar
              context={dbContext}
              title={activePath ? noteDisplayName(activePath) : ""}
              fullWidth={editorWidth === 'full'}
              onOpenPath={(p) => onOpenPath?.(p, false)}
            /></AreaBoundary>}
            <div className={managedIndex ? "pv-index-doc" : undefined}>
              <MarkdownReader
                content={content}
                onOpenPath={onOpenPath}
                fullWidth={editorWidth === 'full'}
                sourcePath={activePath ?? undefined}
                docIcons={docIcons}
                showLinkIcons={managedIndex}
                onToggleTask={managedIndex ? undefined : handleToggleTask}
                onToggleHtmlBox={managedIndex ? undefined : handleToggleHtmlBox}
                onEditAtLine={managedIndex ? undefined : handleEditAtLine}
                anchors={anchorHighlights}
                onActivateAnchor={setActiveCommentId}
              />
            </div>
          </>
        ) : isLoading ? (
          <div style={{ padding: "2rem", color: "var(--text-faint)" }}>{t("editor.loadingFile")}</div>
        ) : notText ? (
          // C15 (S13): the extension promised text, the bytes did not keep the
          // promise. Showing it anyway would mean holding a lossy decode and
          // writing that back on the first save — so the file is offered to
          // the system app instead, which knows what it is.
          <div data-testid="editor-not-text" style={{ padding: "2rem", color: "var(--text-muted)", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-2)", textAlign: "center" }}>
            <FileX size={ICON.empty} style={{ color: "var(--text-faint)" }} />
            <strong style={{ fontSize: "var(--text-md)", color: "var(--text-main)" }}>{t("editor.notTextTitle")}</strong>
            <code style={{ fontSize: "var(--text-sm)" }}>{activePath}</code>
            <p style={{ margin: 0, fontSize: "var(--text-md)", maxWidth: "42ch" }}>{t("editor.notTextBody")}</p>
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", justifyContent: "center" }}>
              <Button variant="primary" onClick={() => { void handleMenuOpenInDefaultApp(); }}>
                {t("editor.openInDefaultApp")}
              </Button>
              {onCloseTab && (
                <Button variant="secondary" onClick={onCloseTab}>
                  {t("editor.missingFileCloseTab")}
                </Button>
              )}
            </div>
          </div>
        ) : loadError && canLookForMissing && (missingLookup === null || missingLookup.kind === "checking") ? (
          // Looking for the file first (issue 110, E9): a moved note must not
          // flash "no longer exists" before the tab follows it — not even for
          // the one frame between the failed load and the lookup's start.
          <div style={{ padding: "2rem", color: "var(--text-faint)" }}>{t("editor.loadingFile")}</div>
        ) : loadError && missingLookup?.kind === "ambiguous" ? (
          // Several files carry this note's content, or the only one was
          // written at another time (issue 110, E9): the tab does not guess —
          // the reader picks, and the tab follows that one.
          <div data-testid="editor-moved-choice" style={{ padding: "2rem", color: "var(--text-muted)", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-2)", textAlign: "center" }}>
            <FolderInput size={ICON.empty} style={{ color: "var(--text-faint)" }} />
            <strong style={{ fontSize: "var(--text-md)", color: "var(--text-main)" }}>{t("editor.movedFileAskTitle")}</strong>
            <code style={{ fontSize: "var(--text-sm)" }}>{activePath}</code>
            <p style={{ margin: 0, fontSize: "var(--text-md)", maxWidth: "42ch" }}>{t(movedChoiceBodyKey(missingLookup.candidates.length))}</p>
            <div role="group" aria-label={t("editor.movedFileAskTitle")} style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", alignItems: "stretch" }}>
              {missingLookup.candidates.map((candidate) => (
                <Button key={candidate} variant="secondary" data-testid="editor-moved-candidate" onClick={() => {
                  if (!activePath) return;
                  // The reader said which file it is: that move is as good as
                  // proven, and what Plainva stores about the note follows.
                  void adoptMove(activePath, candidate);
                  followMovedFile(activePath, candidate);
                }}>
                  {candidate}
                </Button>
              ))}
            </div>
            {missingLookup.searching && (
              <p data-testid="editor-still-looking" style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-faint)" }}>{t("editor.movedFileStillLooking")}</p>
            )}
            {onCloseTab && (
              <Button variant="ghost" onClick={onCloseTab}>
                {t("editor.missingFileCloseTab")}
              </Button>
            )}
          </div>
        ) : loadError ? (
          // Issue #34: phantom rows in a stale index (typically after a deletion
          // made outside Plainva) used to open an editor whose CONTENT was the
          // error message. It is a state now. The row that led here is already
          // gone when this shows: the lookup above removes it without a click
          // once the file is proven missing (issue 110, E9). Before that, a
          // "Remove from index" button did it, and only when clicked.
          <div data-testid="editor-missing-file" style={{ padding: "2rem", color: "var(--text-muted)", display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-2)", textAlign: "center" }}>
            <FileX size={ICON.empty} style={{ color: "var(--text-faint)" }} />
            <strong style={{ fontSize: "var(--text-md)", color: "var(--text-main)" }}>{t("editor.missingFileTitle")}</strong>
            <code style={{ fontSize: "var(--text-sm)" }}>{activePath}</code>
            <p style={{ margin: 0, fontSize: "var(--text-md)", maxWidth: "42ch" }}>{t("editor.missingFileBody")}</p>
            {missingLookup?.kind === "settled" && missingLookup.searching && (
              // The parent folder had nothing; a vault-wide pass still looks,
              // and the tab follows if it finds the file (issue 110, E9).
              <p data-testid="editor-still-looking" style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-faint)" }}>{t("editor.movedFileStillLooking")}</p>
            )}
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", justifyContent: "center" }}>
              {onCloseTab && (
                <Button variant="primary" onClick={onCloseTab}>
                  {t("editor.missingFileCloseTab")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          // The editor session (P1/P2) mounts CodeMirror into this container;
          // React only ever touches the div's attributes, never the editor.
          // The database context line sits ABOVE it as a plain React sibling —
          // the editor container itself must stay untouched by React.
          <>
            {!newEntry && <AreaBoundary area="editor:databaseBar" size="strip"><NoteDatabaseBar
              context={dbContext}
              title={activePath ? noteDisplayName(activePath) : ""}
              fullWidth={editorWidth === 'full'}
              onOpenPath={(p) => onOpenPath?.(p, false)}
            /></AreaBoundary>}
          <div
            ref={editorContainerRef}
            // Readable line length (#1): center the text column when narrow.
            className={editorWidth === 'narrow' ? 'pv-cm-narrow' : undefined}
            // No overflow here: CodeMirror's own .cm-scroller handles scrolling,
            // and the wrapper (above) is overflow:hidden in editor mode, so there
            // is exactly one scroll container per view — no nested scrollbars (#4).
            style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, fontSize: 'var(--content-font-size, 16px)' }}
          />
          </>
        )}
      </div>
      {/* Beside the text, an area of its own (stability plan R3): the comments
          column, the database line and every popup of the editor can fail
          without taking the editor and its unsaved text along. */}
      {commentColumnOpen && (
        <AreaBoundary area="editor:comments" size="section" exit={{ label: t("common.close"), onExit: toggleCommentColumn }}>
        <WorkspaceCommentsColumn
          operationStatus={<CommentOperationStatus operations={pendingCommentOperations.operations} failed={pendingCommentOperations.failed} onRetry={retryCommentOperation} onRefresh={pendingCommentOperations.refresh} currentText={content} />}
          onClose={toggleCommentColumn}
          onDraftChange={onCommentDraftChange}
          notePath={activePath ?? undefined}
          onOpenNote={openNoteFromComment}
          onOpenUrl={(url) => { void openExternalUrl(url); }}
          comments={workspaceComments}
          publicationComments={publicationComments}
          memberNames={memberNames}
          selfMemberId={commentSelfId}
          resolutions={anchorResolutions}
          propertyResolutions={propertyResolutions}
          suggestedProperties={suggestedProps}
          canComment={workspaceCanComment}
          activeCommentId={activeCommentId}
          selectionQuote={selectionQuote}
          onSelect={selectCommentFromColumn}
          onSubmit={postComment}
          ai={threadAi.ai}
          canWrite={!workspaceReadOnly}
          canModerate={workspaceCapabilities?.includes("workspace.manage") === true}
          onDelete={(comment) => { void deleteComment(comment); }}
          inlineSuggestions={suggestionsInline}
          onToggleInlineSuggestions={toggleSuggestionsInline}
          onApplyRound={(batchId) => { void applyRound(batchId); }}
          onDeclineRound={(batchId) => { void declineRound(batchId); }}
          onReviewDecision={(comment) => { void reviewCommentDecision(comment); }}
          onApplySuggestion={(comment) => { void applySuggestion(comment); }}
          onDeclineSuggestion={(comment) => { void declineSuggestion(comment); }}
          onPromoteToTask={(comment) => { void promoteCommentToTask(comment).catch((error) => toast.error(errorText(error))); }}
          onResolve={(commentId) => { void resolveComment(commentId); }}
          onRetryPending={commentStoreState?.hasOutbox ? (outboxId) => { void retryWorkspaceComment(outboxId).catch((error) => toast.error(errorText(error))); } : undefined}
          onDiscardPending={commentStoreState?.hasOutbox ? (outboxId) => { void discardWorkspaceComment(outboxId).catch((error) => toast.error(errorText(error))); } : undefined}
          locked={commentsLocked ? { onUnlock: requestCommentUnlock, workspace: commentStoreState?.hasOutbox } : undefined}
          legacyLocked={commentStoreState?.legacyLocked ? { onUnlock: () => window.dispatchEvent(new CustomEvent("plainva-encryption-locked", { detail: { vaultPath, force: true } })) } : undefined}
          muted={commentMute.muted ?? false}
          onToggleMute={commentMute.toggle}
        />
        </AreaBoundary>
      )}
      </div>

      {tablePicker && (
        <AreaBoundary area="editor:tablePicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setTablePicker(null) }}>
        <TableSizePicker
          x={tablePicker.x}
          y={tablePicker.y}
          onSelect={handleTableSelect}
          onClose={() => setTablePicker(null)}
        />
        </AreaBoundary>
      )}

      {iconPicker && (
        <AreaBoundary area="editor:iconPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setIconPicker(null) }}>
        <EmojiPicker
          x={iconPicker.x}
          y={iconPicker.y}
          labels={emojiPickerLabels}
          showRemove={!!docMeta.icon}
          onSelect={(emoji) => { applyNoteProperties((text) => withNoteIcon(text, emoji, null)); setIconPicker(null); }}
          onSelectIcon={(name, color) => { applyNoteProperties((text) => withNoteIcon(text, docIconValue(name), color)); setIconPicker(null); }}
          onRemove={() => { applyNoteProperties((text) => withNoteIcon(text, null, null)); setIconPicker(null); }}
          onClose={() => setIconPicker(null)}
        />
        </AreaBoundary>
      )}

      {emojiTextPicker && (
        <AreaBoundary area="editor:emojiPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setEmojiTextPicker(null) }}>
        <EmojiPicker
          x={emojiTextPicker.x}
          y={emojiTextPicker.y}
          labels={emojiPickerLabels}
          emojiOnly
          onSelect={(emoji) => {
            const view = sessionRef.current?.view;
            if (view) {
              const sel = view.state.selection.main;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: emoji },
                selection: { anchor: sel.from + emoji.length },
                userEvent: "input.type",
              });
              view.focus();
            }
            setEmojiTextPicker(null);
          }}
          onSelectIcon={() => setEmojiTextPicker(null)}
          onClose={() => setEmojiTextPicker(null)}
        />
        </AreaBoundary>
      )}

      {colorPicker && (
        <AreaBoundary area="editor:colorPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setColorPicker(null) }}>
        <ColorPopover
          x={colorPicker.x}
          y={colorPicker.y}
          value={docMeta.headerColor}
          onSelect={(color, { close }) => { applyNoteProperties((text) => withNoteColor(text, color)); if (close) setColorPicker(null); }}
          onRemove={() => { applyNoteProperties((text) => withNoteColor(text, null)); setColorPicker(null); }}
          onClose={() => setColorPicker(null)}
        />
        </AreaBoundary>
      )}

      {dateMention && (
        <AreaBoundary area="editor:datePicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setDateMention(null) }}>
        <div
          className="pv-popover--fixed"
          style={{ left: dateMention.x, top: dateMention.y, minWidth: "180px", visibility: "visible" }}
        >
          <CustomDatePicker
            value=""
            autoOpen
            onChange={handleDateMentionSelect}
            onClose={() => setDateMention(null)}
          />
        </div>
        </AreaBoundary>
      )}

      {basePicker && (
        <AreaBoundary area="editor:basePicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setBasePicker(null) }}>
        <BasePicker
          onPick={(path) => { embedBaseAtPos(path, basePicker.pos); setBasePicker(null); }}
          onCreate={() => { const pos = basePicker.pos; setBasePicker(null); void createAndEmbedBase(pos); }}
          onClose={() => setBasePicker(null)}
        />
        </AreaBoundary>
      )}

      {viewMode !== 'read' && selToolbar && (
        <AreaBoundary area="editor:selectionToolbar" size="quiet">
        <SelectionToolbar {...selToolbar} onAction={applyFormat} extra={<AiSelectionButton />} />
        </AreaBoundary>
      )}

      {blockMenu && (
        <AreaBoundary area="editor:blockMenu" size="dialog" exit={{ label: t("common.close"), onExit: () => setBlockMenu(null) }}>
        <BlockMenu
          x={blockMenu.x}
          y={blockMenu.y}
          onAction={handleBlockAction}
          onCopyLink={(mode) => { const from = blockMenu.from; setBlockMenu(null); void copyLinkAt(from, mode); }}
          onClose={() => setBlockMenu(null)}
        />
        </AreaBoundary>
      )}

      {tableMenu && (
        <AreaBoundary area="editor:tableMenu" size="dialog" exit={{ label: t("common.close"), onExit: () => setTableMenu(null) }}>
        <TableContextMenu
          x={tableMenu.x}
          y={tableMenu.y}
          kind={tableMenu.kind}
          align={tableMenu.align}
          // The right the menu asks for is "may comment", as on the phone -
          // not "may write" (finding 2026-09-03, K2): a Commenter has no
          // content.write and lost the entry; the anchor setting only decides
          // whether a hard marker is written, not whether one may comment.
          // A cell that already carries a comment offers no second one (V7):
          // the corner leads to the thread, a reply goes there.
          canComment={workspaceCanComment && !anchorHighlights.some((h) => h.frame?.kind === "tableCell" && h.frame.row === (tableMenu.kind === "header" ? 0 : tableMenu.rowIndex + 1) && h.frame.column === tableMenu.colIndex && h.from >= tableMenu.from && h.to <= tableMenu.to)}
          onAction={handleTableMenuAction}
          onClose={() => setTableMenu(null)}
        />
        </AreaBoundary>
      )}
    </div>
  );
};
