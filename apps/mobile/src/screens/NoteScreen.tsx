import { getConflict, noteConflict, subscribeConflicts } from "../services/conflictState";
import { useReaderChrome } from "../hooks/useReaderChrome";
import { useIsNativeTabBarActive, useNativeFabOverride } from "../services/nativeTabBar";
import { listMobilePublicationFeedback } from "../services/mobileComments";
import { phoneTemplateVault } from "../services/templateVault";
import { vaultEntryName } from "../services/vaultEntryName";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  Bookmark,
  Check,
  Code,
  Sparkles,
  Database,
  FolderInput,
  MoreVertical,
  Paintbrush,
  PanelRight,
  Pencil,
  FileX,
  FilePlus2,
  Search,
  MessageSquare,
  Mail,
  Send,
  Paperclip,
  FileDown,
  Share2,
  Smile,
  Trash2,
  FileText,
  PenLine,
  SquareChevronRight,
  ListTree,
  Link2,
} from "lucide-react";
import { copyPhoneNoteLink } from "../services/noteLinkRoute";
import { Share } from "@capacitor/share";
import type { MailAttachment } from "@plainva/ui/mail";
import { getCanDock, subscribeWindowClass } from "../services/windowClass";
import { suggestedProperties, CommentOperationStatus, CommentDecisionReview, usePendingCommentOperations, captureCommentEditor, runVisibleCommentOperation, commentActionErrorKey, type CommentEditorSnapshot, useStableHandler, isCommentThreadOpen, COMMENT_JUMP_EVENT, takeCommentJump, type AnchorCellPlace, type AnchorFrameHint, type AnchorHighlight, Banner, Button, commentTaskReply, commentTaskTitle, commentTaskTrailer, createTaskInDatabase, EmptyState, errorText, Fab, formatStampDate, frontmatterBlockOf, getPlatformServices, ICON, IconButton, TextInput, markdownToPlainText, propertyAliasResolver, resolveOpenAction, saveNoteAsTemplateIn, staleSinceOf, toast, toAnchorFrameHint, trustSignalsFromBlock, adoptExternalMove, healMissingNote, movedChoiceBodyKey, movedFolderLabel, planMissingNote, renameBookmarksOnDisk, type KnownFileIdentity, type MissingFileOutcome, type MissingFileSearch, reportBackground, reportingTo, formatDateTime, formatTime } from "@plainva/ui";
import { addressesAi, useCommentThreadAi, vanishedGoneKey } from "@plainva/ui";
import { getVaultEntry } from "../services/vaultRegistry";
import { exportNoteAsMarkdown, mailNoteAsAttachment } from "../services/exportNote";
import { writeOverview } from "../services/indexOverviews";
import { sendTaskToProviderList } from "../services/pim/taskToProvider";
import { mConfirm } from "../services/mobileDialogs";
import { commentActionController, planCommentDecision, CommentActionNotStartedError, type CommentOperation, type CommentOperationInput, readParkedSuggestion, clearParkedSuggestion, type ParkedSuggestion, frontmatterKeys, isPlainvaManagedIndex, noteBodyOf, readFrontmatterPath, stripPlainvaIndexMarker, wikiTargetForPath, readIndexedIdentity, editorTextOf, vaultFolderIsThere } from "@plainva/core";
import { buildCommentAnchor, buildPropertyCommentAnchor, insertAnchorMarkers, mintAnchorMarkerId, propertyAnchorKey, resolveCommentAnchor, resolvePropertyAnchor, type WorkspaceCapability, type WorkspaceCommentAnchor, type WorkspaceCommentRecord, type WorkspacePropertyAnchorResolution, removeAnchorMarkers, stripWidgetAnchorMarkers, placeAnchorRange, repairAnchorMarkerPlacement } from "@plainva/core/workspace";
import { resolveGoverningBaseOf } from "../services/baseOps";
import { forgetKeptText, getLastPersistedText, isGoneUnder, keepTextShape, liftGoneUnder, markGoneUnder, noteSaver, NotTextFileError, rememberPersistedText, reportMoveFailure, vaultOps, vaultTextFiles, type MobileVault } from "../services/vaultService";
import { shareVaultFile } from "../services/shareFile";
import { getMobileSettings, updateMobileSettings } from "../services/mobileSettings";
import { mobileTemplateFolder } from "../services/templateAssignment";
import { TemplateTargetsSheet } from "./base/TemplateTargetsSheet";
import { openLink } from "../services/openLink";
import { configuredNoteType } from "../services/newNote";
import { mPrompt } from "../services/mobileDialogs";
import { confirmDeleteFile } from "../lib/deleteFile";
import { leaveForOtherFile } from "../lib/leaveForOtherFile";
import { adoptDraft, clearDraft, clearDraftIf, offerDraft, recordDraftNow, releaseLeftoverDrafts, takeLeftoverDrafts, type NoteDraft } from "../services/draftJournal";
import { AreaBoundary, forgetFreshNote, isFreshNote, keepTextBeside, newestConflictCopy } from "@plainva/ui";
import { NoteConflictCard } from "../components/NoteConflictCard";
import { ConflictCompareSheet } from "../components/ConflictCompareSheet";
import type { ContextTab } from "../components/NoteContextSheet";
import { deferredPart } from "../lib/deferredParts";
import { RowActionSheet } from "../components/RowActionSheet";
import { FolderPickerSheet } from "../components/FolderPickerSheet";
import { CommentsSheet } from "../components/CommentsSheet";
import { useCommentMute } from "../hooks/useCommentMute";
import { leaveGuarded } from "../hooks/useSheetGuard";
import { mobileCommentStore, listMobileComments, listMobileCommentAuthors, mobileCommentSelfId, mobileCommentStoreState, noteWorkspaceCapabilities, postMobileComment, MOBILE_COMMENT_CAPABILITIES } from "../services/mobileComments";
import { mobileCommentOperations } from "../services/commentOperations";
import { consumeNoteCommands, type NoteCommand } from "../services/noteCommands";
import { EditorHost } from "../EditorHost";
import { AppBar } from "../components/AppBar";
import { aiEnabled, focusAiNote, openAiSheet, useMobileAiEnabled } from "../services/ai/mobileAiPorts";
import { useMobileAiSession } from "../services/ai/mobileAiLoader";
import { FILE_MOVED_EVENT, FILE_REMOVED_EVENT, movedPathOf, removedWith, type FileMovedDetail, type FileRemovedDetail } from "../services/fileMoved";
import { NOTE_HISTORY_EVENT, takeNoteHistoryRequest } from "../services/noteHistoryRequest";
import { loadPart } from "@plainva/ui/partLoad";

// The note's context (properties, links, history, graph …) opens on a tap, or docks beside a wide note; it is no part
// of the first picture of a phone (package B1b). It is opened often, so it loads ahead while the app idles after the
// start, like the frequent screens, and its first opening does not wait. A failed load shows where it stands, and the
// next opening loads again.
// Its load failure draws as a section where it stands, as a sheet and docked alike (one part, one component).
const NoteContextSheet = deferredPart(() => import("../components/NoteContextSheet").then((m) => m.NoteContextSheet), { prefetch: true });

/** A property value as the anchor quote carries it (desktop parity). */
function propertyValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((v) => propertyValueText(v)).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value);
}

/**
 * Note view (M3E mockup 2/3): read-first. Reading shows back · title ·
 * bookmark · context · ⋮ plus a pencil FAB; editing collapses the bar to
 * back · title · tonal check. The context button opens the context sheet
 * (properties · backlinks · outline · graph · history — the mobile right
 * sidebar), so the former ⋮ entries for properties and version history
 * moved out of the menu (2026-07-16). The bookmark uses the same Bookmark
 * glyph as every other bookmark surface (tab bar, bookmark rows, desktop).
 * Remaining file actions (icon, stripe, source toggle, find, rename,
 * delete) live in the ⋮ sheet; property chips still open the sheet too.
 */
export function NoteScreen({
  vault,
  path,
  onBack,
  onOpenNote,
  onOpenTag,
  onRenamed,
  onComposeMail,
  onOpenCommands,
}: {
  vault: MobileVault;
  path: string;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  /** A tag pill in the note was tapped (finding 2026-09-19): push the notes that carry the tag. */
  onOpenTag?: (tag: string) => void;
  /** Retargets the open nav entry after a rename (path changes). */
  onRenamed: (newPath: string) => void;
  /** Opens Plainva's own composer with the note in it (S30). */
  onComposeMail?: (draft: { subject: string; body: string; attachments?: MailAttachment[]; to?: string; from?: string }) => void;
  /** Opens the command palette over this note; its note commands then act on it. */
  onOpenCommands?: () => void;
}) {
  const { t, i18n } = useTranslation();
  // "AI" in the reading selection, while the AI is on (plan KI-Harness P1.5).
  const aiOn = useMobileAiEnabled();
  const title = path.split("/").pop()!.replace(/\.md$/i, "");
  /* Where this note lives (N5.1). The target picture pairs it with "vor 2 Std.";
     the modification time is not read on this screen, so the bar carries the
     half it actually knows rather than a guess. */
  const folder = path.split("/").slice(0, -1).join("/");
  const [doc, setDoc] = useState<string | null>(null);
  // OKF 0.2 `stale_after` (plan P3a, D3): display only. Reads the loaded
  // document; a property write from the context sheet reloads it (onMutated).
  const staleSince = useMemo(
    () => (doc === null ? null : staleSinceOf(trustSignalsFromBlock(frontmatterBlockOf(doc)))),
    [doc]
  );
  const [loadError, setLoadError] = useState(false);
  /**
   * The name says text, the bytes do not (C15, S13 — the desktop's `notText`).
   * Nothing of such a file is shown: what the editor would hold is a lossy
   * decode, and its first save would destroy the file. It is offered to
   * another app instead, which knows what it is.
   */
  const [notText, setNotText] = useState(false);
  /** Counts the times a file shown as "not text" was loaded again because it changed. */
  const [loadAgain, setLoadAgain] = useState(0);
  /** The comparison of a file shown as "not text" with the text kept beside it. */
  const [notTextCompare, setNotTextCompare] = useState(false);
  /**
   * A note that could not be read is looked for first (issue 110, E9): the
   * phone's own vault is visible in the iOS Files app, and a note moved there
   * sits in another folder with the same content. `looking` while the search
   * runs; the candidates when none of them is certain; `settled` once the
   * missing state is the answer. `searching` while the vault-wide pass behind
   * that first answer still runs.
   */
  const [movedLookup, setMovedLookup] = useState<{ kind: "looking" } | { kind: "choose"; candidates: string[]; searching: boolean } | { kind: "settled"; searching: boolean } | null>(null);
  /** A failed load can be looked into: the lookup below runs for it. */
  const canLookForMoved = !!(vault.indexer && vault.db);
  /**
   * The file of a note with UNSAVED text vanished while it was open (issue
   * 110, E9): the text stays in the editor — and in the draft journal — and
   * the question sits above it. Nothing is written back to the old place
   * unless the reader says so.
   */
  // `deleted`: the vault's chain said the note was removed in the app (issue 209, first review F3).
  const [vanished, setVanished] = useState<{ kind: "checking" } | { kind: "ask"; candidates: string[]; searching: boolean } | { kind: "gone"; searching: boolean; deleted?: boolean } | null>(null);
  // Found gone or asked about, the saver writes nothing at the path but into
  // the note's own file (`markGoneUnder`, issue 209 H2).
  // `sawGoneRef`: this screen saw it; a later screen that opens the path
  // anew loads what lies there now and starts from that (`liftGoneUnder` at
  // the load), the earlier text staying in the draft journal.
  const sawGoneRef = useRef(false);
  // Another file lies at the note's old place now (issue 209, maintainer
  // 2026-12-21: "card with button"): the card says so and offers that file
  // instead of "Save here again". Looked at when the card shows, whenever the
  // vault's files change, and on the click.
  const [occupied, setOccupied] = useState(false);
  useEffect(() => {
    if (!vanished || vanished.kind === "checking") { setOccupied(false); return; }
    let stale = false;
    const look = () => { void vault.files.exists(path).then((there) => { if (!stale) setOccupied(there); }, () => {}); };
    look();
    window.addEventListener("m-vault-changed", look);
    window.addEventListener("plainva-file-ops", look);
    return () => { stale = true; window.removeEventListener("m-vault-changed", look); window.removeEventListener("plainva-file-ops", look); };
  }, [vanished, vault, path]);
  useEffect(() => {
    if (vanished && vanished.kind !== "checking") { sawGoneRef.current = true; markGoneUnder(vault, path); }
  }, [vanished, vault, path]);
  /** Content hash and modification time the index held at the last load or save. */
  const knownIdentityRef = useRef<KnownFileIdentity | null>(null);
  const [marked, setMarked] = useState(false);
  // The history may have been asked for before this screen was there ("Compare" after an AI "Undo"): it opens with it.
  const [info, setInfo] = useState<ContextTab | null>(() => (takeNoteHistoryRequest(vault.vaultId, path) ? "history" : null));
  // The context surface can stand beside the work (S14) — but only where a
  // third column FITS and only when it was asked for (finding 2026-08-21). It
  // used to appear from 840 px on its own, which is how a 10" tablet ended up
  // with three squeezed columns; the same button now docks and undocks it, and
  // below DOCK_MIN it opens the sheet exactly as on a phone.
  const canDock = useSyncExternalStore(subscribeWindowClass, getCanDock);
  const [dockPref, setDockPref] = useState(getMobileSettings().contextPanelDocked);
  const [headButton, setHeadButton] = useState(getMobileSettings().noteHeadButton);
  useEffect(() => {
    const onChanged = () => { setDockPref(getMobileSettings().contextPanelDocked); setHeadButton(getMobileSettings().noteHeadButton); };
    window.addEventListener("m-settings-changed", onChanged);
    return () => window.removeEventListener("m-settings-changed", onChanged);
  }, []);
  const docked = canDock && dockPref;
  const [menu, setMenu] = useState(false);
  /** "Target databases" of a template note: the sheet that assigns it to databases (parity base-template-assignment). */
  const [showTemplateTargets, setShowTemplateTargets] = useState(false);
  const isTemplateFile = path.toLowerCase().endsWith(".md") && path.startsWith(`${mobileTemplateFolder()}/`);
  const [moving, setMoving] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    const changed = (event: Event) => {
      const d = (event as CustomEvent<{ vaultId: string; path: string; text: string }>).detail;
      if (d.vaultId === vault.vaultId && d.path === path) setDoc(d.text);
    };
    window.addEventListener("m-editor-document", changed);
    return () => window.removeEventListener("m-editor-document", changed);
  }, [vault.vaultId, path]);
  // C4: live preview <-> raw markdown source (session mode, per note session).
  const [source, setSource] = useState(false);
  // Read-first (M4/E5): notes open rendered and read-only; the pencil FAB
  // flips into editing (and back), which also shows the keyboard toolbar.
  // A note just created here opens to be written in, whatever the setting
  // says (wish 2026-10-19, `freshNote.ts`; the desktop asks the same mark).
  const [editing, setEditing] = useState(() => isFreshNote(path) || getMobileSettings().defaultView === "edit");
  // Once the note is read rather than written - the user's choice, or a
  // workspace that does not allow writing - it is a note like any other.
  useEffect(() => {
    if (!editing) forgetFreshNote(path);
  }, [editing, path]);
  const [workspaceCapabilities, setWorkspaceCapabilities] = useState<WorkspaceCapability[] | null>(null);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  /** The draft on offer, for a load that finds the file turned into no text (it keeps the text beside it). */
  const offeredDraftRef = useRef<NoteDraft | null>(null);
  useEffect(() => { offeredDraftRef.current = draft; }, [draft]);
  /** Offers a load is keeping beside the file: a second load that fails meanwhile keeps them no second time. */
  const claimedOffersRef = useRef(new WeakSet<NoteDraft>());
  useEffect(() => {
    let stale = false;
    if (!vault.workspaceRuntime || !vault.workspaceState) { setWorkspaceCapabilities(null); return; }
    // Shared with the database, which asks the same before it offers a remark
    // on a property (finding 2026-09-04) - one computation, one answer.
    void noteWorkspaceCapabilities(vault, path).then((capabilities) => {
      if (stale || !capabilities) return;
      setWorkspaceCapabilities(capabilities);
      if (!capabilities.includes("content.write")) setEditing(false);
    }).catch(() => { if (!stale) { setWorkspaceCapabilities([]); setEditing(false); } });
    return () => { stale = true; };
  }, [vault, path, t]);
  const workspaceCanWrite = workspaceCapabilities === null || workspaceCapabilities.includes("content.write");
  /**
   * Comments and suggestions (D5).
   *
   * A vault without an encrypted workspace has no policy, so the capability set
   * falls back to what a plain vault can honestly grant. `commentTick` reloads
   * after every write: the records live in a sideband file, not in the note, so
   * nothing else would tell this screen that a reply arrived.
   */
  const [comments, setComments] = useState<WorkspaceCommentRecord[]>([]);
  const [commentNames, setCommentNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [commentsOpen, setCommentsOpen] = useState(false);
  /** The card a tap in the text named (finding 2026-09-03); the sheet opens on it. */
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  /** A property a database asked us to compose on, until the note's text is here. */
  const [pendingPropertyJump, setPendingPropertyJump] = useState<string | null>(null);
  /** The suggestion mode (V5): the editor holds the copy, this screen the band. */
  const [suggesting, setSuggesting] = useState(false);
  /** A copy in the vault database from before the app closed (C34) - offered on open, never restored by itself. */
  const [parked, setParked] = useState<ParkedSuggestion | null>(null);
  // How many change blocks the parked copy holds: counted with the diff, which loads with a parked copy (performance plan L5).
  const [parkedBlocks, setParkedBlocks] = useState(0);
  const [suggestCount, setSuggestCount] = useState(0);
  const [suggestNote, setSuggestNote] = useState("");
  // Stufe F: silenced or not. Null - and so no bell - while notifications are
  // off for the vault entirely.
  const commentMute = useCommentMute(path);

  /**
   * Landing on the card somebody pointed at (Stufe F, §6).
   *
   * The request may already be parked when this note mounts - a tapped
   * notification opened it, or the overview did - or it may arrive while the
   * note is open. Both open the sheet, which is where a card lives on the
   * phone; taking the request clears it, so a re-render cannot reopen the sheet
   * behind the user's back.
   */
  // Declared before the listener effect below, which bumps it when a round was sent (V5).
  const [commentTick, setCommentTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    const apply = () => {
      const jump = takeCommentJump(path);
      if (!jump) return;
      setCommentsOpen(true);
      // Landing on the named card, and on the property a database sent us to
      // (finding 2026-09-04). Until now the sheet only opened - the jump
      // carried a card the phone never selected.
      if (jump.commentId) setActiveCommentId(jump.commentId);
      else if (jump.property) setPendingPropertyJump(jump.property);
    };
    apply();
    window.addEventListener(COMMENT_JUMP_EVENT, apply);
    // The editor reports the suggestion mode's change count and its outcome (V5).
    const onChunks = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.path === path && d.vaultId === vault.vaultId) setSuggestCount(Number(d.count) || 0); };
    const onDone = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.path === path && d.vaultId === vault.vaultId) { setSuggesting(false); setSuggestCount(0); setSuggestNote(""); setCommentTick((n) => n + 1); } };
    window.addEventListener("m-editor-suggest-chunks", onChunks);
    window.addEventListener("m-editor-suggest-done", onDone);
    return () => {
      window.removeEventListener(COMMENT_JUMP_EVENT, apply);
      window.removeEventListener("m-editor-suggest-chunks", onChunks);
      window.removeEventListener("m-editor-suggest-done", onDone);
    };
  }, [path, vault.vaultId]);
  // Read once and kept: the device id does not change while a screen is open,
  // and null until it is here means nothing counts as addressed to you.
  const [commentSelfId, setCommentSelfId] = useState<string | null>(null);
  const commentCaps = workspaceCapabilities ?? MOBILE_COMMENT_CAPABILITIES;
  const canComment = commentCaps.includes("comment.create");
  const canSuggest = canComment && commentCaps.includes("comment.suggest");
  const [publicationComments, setPublicationComments] = useState<Awaited<ReturnType<typeof listMobilePublicationFeedback>>>([]);
  useEffect(() => {
    let stale = false;
    setPublicationComments([]);
    if (commentsOpen) void listMobilePublicationFeedback(vault, path)
      .then(entries => { if (!stale) setPublicationComments(entries); })
      .catch(() => { if (!stale) setPublicationComments([]); });
    return () => { stale = true; };
  }, [vault, path, commentsOpen, commentTick]);
  /**
   * Locked on this phone (N3): the keyfile is in the vault, the key is not.
   * The verbs stay - comment, suggest - and lead to the sheet, which says what
   * to do; nothing is posted. Re-read with the remarks: an unlock changes it.
   */
  const [commentsLocked, setCommentsLocked] = useState(false);
  const [legacyCommentsLocked, setLegacyCommentsLocked] = useState(false);
  const [commentHasOutbox, setCommentHasOutbox] = useState(false);
  useEffect(() => {
    let stale = false;
    void mobileCommentStoreState(vault).then((state) => {
      if (!stale) { setCommentsLocked(state.mode === "locked"); setLegacyCommentsLocked(state.legacyLocked === true); setCommentHasOutbox(state.hasOutbox); }
    }).catch(() => { if (!stale) { setCommentsLocked(false); setLegacyCommentsLocked(false); setCommentHasOutbox(false); } });
    return () => { stale = true; };
  }, [vault, path, commentTick]);
  const requestCommentUnlock = useCallback(() => window.dispatchEvent(new CustomEvent("m-comments-unlock")), []);
  useEffect(() => {
    let stale = false;
    void Promise.all([listMobileComments(vault, path), listMobileCommentAuthors(vault)])
      .then(([list, names]) => { if (!stale) { setComments(list); setCommentNames(names); } })
      .catch(() => { if (!stale) { setComments([]); setCommentNames(new Map()); } });
    return () => { stale = true; };
  }, [vault, path, commentTick]);
  // A sync cycle, the return to the foreground or a rename elsewhere says
  // "re-read" (N2): this note's path, or "*" for every note.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const changed = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (changed === path || changed === "*") setCommentTick((n) => n + 1);
    };
    window.addEventListener("plainva-workspace-comments-changed", onChanged);
    return () => window.removeEventListener("plainva-workspace-comments-changed", onChanged);
  }, [path]);
  useEffect(() => {
    let stale = false;
    void mobileCommentSelfId(vault)
      .then((id) => { if (!stale) setCommentSelfId(id); })
      .catch(() => { if (!stale) setCommentSelfId(null); });
    return () => { stale = true; };
  }, [vault]);
  /**
   * Property comments (E2) - the count per frontmatter key and the anchor a
   * fresh one carries.
   *
   * THREADS, not messages: a reply inherits its thread's anchor and carries
   * none of its own, so `propertyAnchorKey` is null for every reply and the
   * filter counts roots by construction. Counting messages would inflate one
   * busy discussion into the appearance of many separate remarks.
   *
   * The alias trail for a RENAMED key lives in the governing `.base`
   * (`previousKeys`), and it is loaded lazily: it only decides the fate of a
   * key that is already gone from the frontmatter. In the common case nothing
   * was renamed, and the walk over every `.base` of the vault never runs.
   */
  const [pendingPropertyAnchor, setPendingPropertyAnchor] = useState<WorkspaceCommentAnchor | null>(null);
  /**
   * Stufe E (E4): the range a widget was asked about, parked until the card is
   * posted.
   *
   * Kept apart from `pendingPropertyAnchor` on purpose: a property anchor is a
   * FINISHED record (its key and value are read the moment the sheet opens),
   * while a text anchor has to be built against the text as it stands at SUBMIT
   * time — the quote it carries is what makes it survive an edit.
   */
  const [pendingRange, setPendingRange] = useState<{ from: number; to: number; display?: AnchorFrameHint; anchor?: WorkspaceCommentAnchor } | null>(null);
  const [propertyAliasColumns, setPropertyAliasColumns] = useState<Record<string, unknown> | null>(null);
  const propertyAnchorKeys = useMemo(
    () => comments.map((c) => (c.anchor ? propertyAnchorKey(c.anchor) : null)),
    [comments],
  );
  const missingPropertyKey = useMemo(() => {
    if (doc === null) return false;
    const keys = new Set(frontmatterKeys(doc));
    return propertyAnchorKeys.some((k) => k !== null && !keys.has(k));
  }, [propertyAnchorKeys, doc]);
  useEffect(() => {
    let stale = false;
    if (!missingPropertyKey) { setPropertyAliasColumns(null); return; }
    void resolveGoverningBaseOf(vault, path)
      .then((base) => { if (!stale) setPropertyAliasColumns((base?.columns as Record<string, unknown>) ?? null); })
      .catch(() => { if (!stale) setPropertyAliasColumns(null); });
    return () => { stale = true; };
  }, [missingPropertyKey, vault, path]);
  const propertyResolutions = useMemo(() => {
    const map = new Map<string, WorkspacePropertyAnchorResolution>();
    if (doc === null) return map;
    const keys = new Set(frontmatterKeys(doc));
    const aliasOf = propertyAliasResolver(propertyAliasColumns ? [{ columns: propertyAliasColumns }] : []);
    comments.forEach((comment, i) => {
      const key = propertyAnchorKeys[i];
      if (!key) return;
      map.set(comment.commentId, resolvePropertyAnchor(key, (candidate) => keys.has(candidate), aliasOf));
    });
    return map;
  }, [comments, propertyAnchorKeys, doc, propertyAliasColumns]);
  // A suggestion that proposes the value of a property (plan KI-Harness P5-3): what it proposes and whether it still
  // fits the note — the same answer the desktop's editor gives its column, from the one shared function.
  const suggestedProps = useMemo(() => suggestedProperties(doc ?? "", comments), [doc, comments]);
  /**
   * Stufe E (E4): resolve every open comment against the text the editor shows.
   *
   * An ORPHAN contributes nothing - its passage is gone, and tinting an
   * arbitrary spot would be worse than tinting none; its card says so instead.
   * A widget-backed range carries a frame hint, because a mark can only paint
   * over text and a replaced range shows none.
   */
  /** Open suggestions drawn in the text (K5), remembered per vault like the desktop. */
  const [suggestionsInline, setSuggestionsInline] = useState(true);
  useEffect(() => {
    let alive = true;
    void getPlatformServices().loadSettings()
      .then((store) => store.get<boolean>(`commentInline_${vault.vaultId}`))
      .then((value) => { if (alive) setSuggestionsInline(value !== false); })
      .catch(() => {});
    return () => { alive = false; };
  }, [vault.vaultId]);
  /** Where each cell comment was found (V7): the sheet names the cell with it. */
  const cellPlaces = useMemo(() => {
    const out = new Map<string, AnchorCellPlace>();
    if (doc === null) return out;
    for (const comment of comments) {
      if (!comment.anchor || comment.anchor.display?.kind !== "tableCell") continue;
      const resolution = resolveCommentAnchor(doc, comment.anchor);
      if (resolution.status === "orphan" || !resolution.cell) continue;
      out.set(comment.commentId, { ...resolution.cell, moved: resolution.status === "moved" });
    }
    return out;
  }, [doc, comments]);
  // Widget anchors from before 2026-09-03 left a marker pair around the whole
  // table; a pair around a table keeps the parser from seeing one (V7). The
  // first look at the note with its comments takes the pair out - a normal
  // save, once per note, never in the suggestion mode, never read-only.
  const widgetMarkerCleanupRef = useRef<string | null>(null);
  useEffect(() => {
    if (doc === null || comments.length === 0 || !workspaceCanWrite || suggesting) return;
    const key = JSON.stringify([vault.vaultId, path]);
    if (widgetMarkerCleanupRef.current === key) return;
    let snapshot: CommentEditorSnapshot;
    try { snapshot = captureCommentEditor(vault.vaultId, path); } catch { return; }
    if (!snapshot.current() || !snapshot.edit) return;
    widgetMarkerCleanupRef.current = key;
    const stripped = stripWidgetAnchorMarkers(snapshot.text, comments.map((comment) => comment.anchor));
    /* Markers written before `placeAnchorRange` (finding 2026-09-03) move out
       of the block prefix - same repair as the desktop. */
    const repaired = repairAnchorMarkerPlacement(stripped.text);
    if (stripped.removed.length === 0 && repaired.edits.length === 0) return;
    const text = repaired.text;
    // An ordinary edit in the captured session, with its own save and draft.
    snapshot.edit(text);
  }, [doc, comments, path, vault, workspaceCanWrite, suggesting]);
  const toggleSuggestionsInline = () => {
    const next = !suggestionsInline;
    setSuggestionsInline(next);
    void getPlatformServices().loadSettings().then(async (store) => { await store.set(`commentInline_${vault.vaultId}`, next); await store.save(); }).catch(() => {});
  };
  const anchorHighlights = useMemo<readonly AnchorHighlight[]>(() => {
    if (doc === null) return [];
    const out: AnchorHighlight[] = [];
    for (const comment of comments) {
      if (comment.resolvedAt || !comment.anchor) continue;
      // A property anchor names a key, not a passage (desktop parity): read as text, its quote — a value — would be
      // found again somewhere in the prose and tint a sentence nobody commented on. A suggestion that proposes a
      // property is no passage either (plan KI-Harness P5-3): drawn here, a note's first property would stand as raw
      // YAML above its first line. The card names the property and its values.
      if (propertyAnchorKey(comment.anchor) || suggestedProps.has(comment.commentId)) continue;
      const resolution = resolveCommentAnchor(doc, comment.anchor);
      if (resolution.status === "orphan") continue;
      const open = comment.suggestion && comment.suggestionDecision?.status !== "conflict" && !comment.suggestion.appliedAt && !comment.suggestion.declinedAt ? comment.suggestion : null;
      out.push({
        commentId: comment.commentId, from: resolution.from, to: resolution.to,
        // The named card's range is drawn stronger (desktop parity, finding 2026-09-03).
        active: comment.commentId === activeCommentId,
        // The corner sits on the cell where it is TODAY (V7, desktop parity).
        frame: toAnchorFrameHint(comment.anchor.display, "cell" in resolution && resolution.cell ? { ...resolution.cell, moved: resolution.status === "moved" } : null),
        ...(suggestionsInline && open && !comment.anchor.display ? { suggestion: { replacement: open.replacement } } : {}),
      });
    }
    return out;
  }, [comments, doc, suggestionsInline, activeCommentId, suggestedProps]);
  const propertyCommentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of comments) {
      const res = propertyResolutions.get(comment.commentId);
      // An ORPHAN is left out - its key is gone from the frontmatter, so there
      // is no row to put a number on; the card in the comments sheet still
      // names it. A renamed one counts against the key that exists TODAY,
      // which is the row the reader sees.
      if (!res || res.status === "orphan") continue;
      // A proposed value that was accepted or declined is closed (plan KI-Harness P5-3): every answered proposal of
      // an assistant would otherwise leave its number on the row for good.
      if (comment.suggestion && comment.resolvedAt) continue;
      counts.set(res.key, (counts.get(res.key) ?? 0) + 1);
    }
    return counts;
  }, [comments, propertyResolutions]);
  /**
   * Starts a comment on a property row.
   *
   * The key IS the anchor; nothing is written into the Markdown. The marker id
   * is minted and never inserted - a marker pair inside the YAML frontmatter
   * would corrupt exactly the block the anchor depends on.
   */
  const startPropertyComment = (key: string) => {
    if (doc === null) return;
    setPendingPropertyAnchor(
      buildPropertyCommentAnchor(key, propertyValueText(readFrontmatterPath(doc, [key])), mintAnchorMarkerId(doc)),
    );
    setInfo(null);
    setCommentsOpen(true);
  };

  // The parked property request, once the note's text is here: the anchor
  // quotes the value, which is read from the document (finding 2026-09-04).
  useEffect(() => {
    if (!pendingPropertyJump || doc === null) return;
    startPropertyComment(pendingPropertyJump);
    setPendingPropertyJump(null);
    // `startPropertyComment` is re-created every render and reads only `doc`,
    // which this effect already depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPropertyJump, doc]);
  /**
   * A Plainva-managed overview is read-only until the reader says otherwise
   * (desktop parity). Without the guard the next auto-update run silently
   * overwrites whatever was typed here — which is the whole reason the marker
   * exists. The way out is named and one tap away, and it removes the marker:
   * the file becomes the user's and stops updating itself.
   */
  const managedIndex = /(^|\/)index\.md$/i.test(path) && doc !== null && isPlainvaManagedIndex(doc);
  useEffect(() => {
    let stale = false;
    void noteSaver.flush(path, vault).catch(() => {}).then(() => vaultOps.readEditor(vault, path))
      .then(async (text) => {
        if (stale) return;
        // A note that went from another screen with unsaved text, opened anew:
        // this screen holds what lies there now, and the earlier screen's
        // refused text goes from the saver (it stays in the draft journal).
        if (!sawGoneRef.current && isGoneUnder(vault, path)) {
          noteSaver.discard(path, vault);
          liftGoneUnder(vault, path);
        }
        setLoadError(false);
        setNotText(false);
        setDoc(text);
        // What was loaded, for the day the file vanishes (issue 110, E9).
        if (vault.db) {
          void readIndexedIdentity(vault.db, path)
            .then((identity) => { if (!stale && identity) knownIdentityRef.current = identity; })
            .catch(() => {});
        }
        // Draft recovery (package G): offer an unsaved draft that differs
        // from the file on disk — the shared rule, as on the desktop. The
        // journal holds it for the offer, apart from this run's saver, until
        // it is restored or discarded (open-items plan 3.125).
        const stored = await offerDraft(vault, path, text);
        // A draft is an editor's text. One journalled before the editor
        // stopped holding a note's byte order mark still starts with it;
        // restoring that as it is would write the mark twice.
        const d = stored && { ...stored, text: editorTextOf(stored.text) };
        if (stale || !d || d.text === text) return;
        setDraft(d);
      })
      .catch((error) => {
        if (stale) return;
        // Its name says text, its bytes do not: not shown, and not "missing".
        const refused = error instanceof NotTextFileError;
        setNotText(refused);
        // Otherwise the note is gone (a stale bookmark/recent, or deleted while
        // open) — show a friendly not-found body instead of a fatal unhandled
        // rejection.
        setLoadError(!refused);
        // A text the draft journal holds for it from an earlier run of the app
        // — an editor that held changes when the app went — is kept beside
        // the file as a conflict copy (finding 2026-10-11; the desktop's
        // editor does the same): it cannot go into the file, and the journal
        // offers a draft only for a file that loads. A draft of this run is
        // the saver's, which keeps its own text. And the card leads to the
        // newest copy beside the file — kept here or left by the sync — where
        // none is noted yet, as the desktop's banner does.
        //
        // A draft still on offer from when the file was text is kept beside
        // it as well, unless it is one just taken from the journal (an offer
        // of this run is held in an entry of its own, which is no leftover of
        // an earlier run, so it is kept from here). The offer is
        // taken down while it is kept — restored or discarded meanwhile, it
        // was kept a second time or against the reader's word — and comes
        // back if it could not be kept. A journal entry goes only while it is
        // still the draft that was kept (`clearDraftIf`).
        if (refused) {
          const offered = offeredDraftRef.current;
          const claim = offered && !claimedOffersRef.current.has(offered) ? offered : null;
          if (claim) {
            claimedOffersRef.current.add(claim);
            setDraft((current) => (current === claim ? null : current));
          }
          let taken: NoteDraft[] = [];
          let offerKept = false;
          void (async () => {
            const keep = async (text: string, kept: () => void) => {
              const { copy } = await keepTextBeside(vault.files, path, editorTextOf(text));
              kept();
              noteConflict(path, copy, vault.vaultId);
              try { await vault.reindexPaths([copy]); } catch (error) { /* a later index pass repairs the derived data */ reportBackground("index:paths", error); }
              toast.warning(t("dialogs.conflictSavedMsg", { path: copy }));
            };
            const leftovers = await takeLeftoverDrafts(vault, path);
            taken = [...leftovers];
            const isClaim = (stored: NoteDraft) => !!claim && stored.ts === claim.ts && stored.revision === claim.revision && stored.sessionId === claim.sessionId;
            for (const stored of leftovers) {
              await keep(stored.text, () => { taken = taken.filter((other) => other !== stored); if (isClaim(stored)) offerKept = true; });
              clearDraftIf(vault, path, stored);
            }
            if (claim && !leftovers.some(isClaim)) {
              await keep(claim.text, () => { offerKept = true; });
              clearDraftIf(vault, path, claim);
            }
            const newest = await newestConflictCopy(vault.files, path);
            if (!stale && newest && !getConflict(path)) noteConflict(path, newest, vault.vaultId);
          })().catch((keepError) => {
            // Not kept: the journal hands its draft out again, the offer comes
            // back, and a later load tries once more.
            if (taken.length > 0) releaseLeftoverDrafts(vault, path, taken);
            if (claim && !offerKept) {
              claimedOffersRef.current.delete(claim);
              setDraft((current) => current ?? claim);
            }
            console.error("[mobile] could not look beside the file that is no text", keepError);
          });
        }
      });
    void vaultOps.getBookmarks(vault).then((marks) => {
      if (!stale) setMarked(marks.some((m) => m.type === "file" && m.path === path));
    }).catch(() => { if (!stale) toast.error(t("sidebar.bookmarkSaveFailed")); });
    return () => {
      stale = true;
    };
  }, [vault, path, t, loadAgain]);

  // One match at the same modification time (a move keeps it): the screen
  // follows it and says where. Anything less certain: the reader picks. None:
  // the missing state — the stale index row is already gone. The first answer
  // comes from the parent folder; a vault-wide pass may still change it, and
  // the screen updates when it does.
  const followMoved = useStableHandler((to: string, movedOutside = true) => {
    // A move the sync made here is no move outside the app: the bar shows the new name.
    if (movedOutside) void getVaultEntry(vault.vaultId).catch(() => null).then((entry) => {
      toast.info(t("mobile.noteMovedFollowed", { folder: movedFolderLabel(to, vaultEntryName(entry?.name)) }));
    });
    onRenamed(to);
  });
  /**
   * What a move made in Plainva carries along — bookmarks, pinboard places,
   * the note's remarks — for a move made elsewhere, once it is proven or the
   * reader picked the file. Links in other notes stay as they are.
   */
  const adoptMove = useStableHandler(async (from: string, to: string) => {
    await adoptExternalMove({
      retargetBookmarks: (f, tt) => renameBookmarksOnDisk(vault.belowChain, f, tt),
      pinboard: { adapter: vault.files, queryService: vault.queryService },
      reindex: (paths) => vault.reindexPaths(paths),
    }, from, to);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  });
  /** One search for this note, shared with every other surface that asks. */
  const searchFor = useStableHandler((): Promise<MissingFileSearch> | null => {
    if (!vault.indexer || !vault.db) return null;
    return healMissingNote(path, { exists: (p) => vault.adapter.exists(p), db: vault.db, indexer: vault.indexer }, vault.vaultId,
      { known: knownIdentityRef.current, onProvenMove: adoptMove });
  });
  useEffect(() => {
    const search = loadError ? searchFor() : null;
    if (!search) {
      setMovedLookup(null);
      return;
    }
    let stale = false;
    setMovedLookup({ kind: "looking" });
    const apply = (outcome: MissingFileOutcome, searching: boolean) => {
      // Every answer but "present" changed the index (the stale row went,
      // the new place came in); the lists hear of it even when this screen
      // has gone meanwhile.
      if (outcome.kind !== "present") window.dispatchEvent(new CustomEvent("m-vault-changed"));
      if (stale) return;
      const step = planMissingNote(outcome, false);
      if (step.kind === "follow") {
        setMovedLookup(null);
        followMoved(step.to);
        return;
      }
      setMovedLookup(step.kind === "ask" ? { kind: "choose", candidates: step.candidates, searching } : { kind: "settled", searching });
    };
    const fail = () => {
      if (!stale) setMovedLookup((m) => (m && m.kind !== "looking" ? { ...m, searching: false } : { kind: "settled", searching: false }));
    };
    void search.then((found) => {
      apply(found.first, !!found.settled);
      found.settled?.then((outcome) => apply(outcome, false), fail);
    }, fail);
    return () => { stale = true; };
    // The lookup belongs to one failed load of one note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadError, path, vault]);

  // A save that landed tells what the file is now — kept for the day it
  // vanishes (issue 110, E9).
  useEffect(() => {
    const saved = (event: Event) => {
      const d = (event as CustomEvent<{ vaultId: string; path: string }>).detail;
      if (d.vaultId !== vault.vaultId || d.path !== path || !vault.db) return;
      // Another note saved under the name of this one, which went with unsaved
      // text: the question stands (issue 209, second review H2).
      if (isGoneUnder(vault, path)) return;
      setVanished(null);
      void readIndexedIdentity(vault.db, path).then((identity) => { if (identity) knownIdentityRef.current = identity; }).catch(() => {});
    };
    window.addEventListener("m-editor-save-confirmed", saved);
    return () => window.removeEventListener("m-editor-save-confirmed", saved);
  }, [vault, path]);

  // The file of the OPEN note vanished — the re-read on return, a pull or
  // sync removed it, or a save found it gone (issue 110, E9). A clean note
  // simply takes the failed load's way, which looks for it. A note with
  // unsaved text keeps it on screen and asks above it; if the file turns out
  // moved, the text is written to the NEW place first and the screen follows.
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []);
  const vanishTimerRef = useRef<number | null>(null);
  useEffect(() => () => { if (vanishTimerRef.current !== null) window.clearTimeout(vanishTimerRef.current); }, []);
  /** The editor's text right now, or null without an editor. */
  const liveText = (): string | null => {
    try {
      return captureCommentEditor(vault.vaultId, path).text;
    } catch {
      return null;
    }
  };
  /**
   * The moves heard while a carry is on its way (first review, F6): kept, in
   * order, instead of dropped, so a note renamed again before its text landed
   * (A to B to C) is followed to where it went.
   */
  const carryHeardRef = useRef<Array<{ from: string; to: string }> | null>(null);
  /** Writes the unsaved text to where the file lives now, then follows it there. */
  const carryAndFollow = useStableHandler(async (to: string, picked: boolean, movedOutside = true) => {
    const text = liveText();
    if (text === null || !aliveRef.current) return;
    // The new file holds what was last saved (its hash matched), so that is
    // the base the unsaved text applies to.
    const base = getLastPersistedText(vault, path);
    // Held still while it travels: a keystroke now would land at the old place.
    const wasEditing = editing;
    setEditing(false);
    noteSaver.discard(path, vault);
    const heard: Array<{ from: string; to: string }> = [];
    carryHeardRef.current = heard;
    let used = 0;
    /** Where the note at `at` went by the moves heard since `used`; null where another file arrived on its name. */
    const onward = (at: string): string | null => {
      let current = at;
      for (; used < heard.length; used++) {
        const move = heard[used];
        if (move.to === current || current.startsWith(`${move.to}/`)) return null;
        current = movedPathOf(current, move.from, move.to) ?? current;
      }
      return current;
    };
    const aim = (place: string) => {
      if (base !== null) rememberPersistedText(vault, place, base);
      // …and it is the same file, so it is saved in the same shape.
      keepTextShape(vault, path, place);
      noteSaver.schedule(vault, place, text);
    };
    let dest = to;
    aim(dest);
    try {
      for (let tries = 0; ; tries++) {
        try {
          await noteSaver.flush(dest, vault);
          break;
        } catch (error) {
          // Moved on while the text travelled: on to where THIS note went,
          // and only into a file that holds what this screen last saved —
          // never into another note's text. Otherwise the text stays here.
          const next = onward(dest);
          if (next === null || next === dest || tries >= 8 || base === null) throw error;
          const there = await vaultOps.readEditor(vault, next).catch(() => null);
          if (there !== base) throw error;
          noteSaver.discard(dest, vault);
          dest = next;
          aim(dest);
        }
      }
    } catch (e) {
      console.error("[NoteScreen] carrying the unsaved text to the moved file failed", e);
      noteSaver.discard(dest, vault);
      carryHeardRef.current = null;
      toast.error(t("editor.saveFailed"));
      setEditing(wasEditing);
      return;
    }
    // Moved on after the text landed: the screen follows the note there.
    const now = onward(dest) ?? dest;
    carryHeardRef.current = null;
    if (picked) await adoptMove(path, now);
    // The old place holds nothing any more; its journal entry is settled.
    clearDraft(vault, path);
    setVanished(null);
    followMoved(now, movedOutside);
  });
  // The sync moved the open note here (fileMoved.ts): the screen switches to
  // the new name directly, its unsaved text with it - never a save at the old
  // place, never the lookup for a file moved outside the app.
  // Any move or rename that landed in the app comes this way, a folder's too
  // (issue 209); the sync's own move is told twice (its engine and the
  // chain), and the second finds this screen already on its way.
  const followingRef = useRef<string | null>(null);
  useEffect(() => { followingRef.current = null; }, [path]);
  const followSyncMove = useStableHandler((event: Event) => {
    const moved = (event as CustomEvent<FileMovedDetail>).detail;
    if (!moved || moved.vaultId !== vault.vaultId) return;
    // A carry on its way follows it itself, once its text landed.
    if (carryHeardRef.current) { carryHeardRef.current.push({ from: moved.from, to: moved.to }); return; }
    const to = movedPathOf(path, moved.from, moved.to);
    if (to === null || followingRef.current === path) return;
    // The screen's card is up: what moves from its path is another note, and
    // this text never goes after it (first review of the deletion, F1). The
    // card stays at the old path.
    if (isGoneUnder(vault, path)) return;
    followingRef.current = path;
    if (vanishTimerRef.current !== null) { window.clearTimeout(vanishTimerRef.current); vanishTimerRef.current = null; }
    const text = liveText();
    const unsaved = noteSaver.hasPending(path, vault) || (text !== null && doc !== null && text !== (getLastPersistedText(vault, path) ?? doc));
    const from = path;
    if (unsaved) void carryAndFollow(to, false, false).finally(() => { if (followingRef.current === from) followingRef.current = null; });
    else followMoved(to, false);
  });
  useEffect(() => {
    window.addEventListener(FILE_MOVED_EVENT, followSyncMove);
    return () => window.removeEventListener(FILE_MOVED_EVENT, followSyncMove);
  }, [followSyncMove]);
  /** Whether this screen holds text its file does not have. */
  const holdsUnsaved = () => {
    const text = liveText();
    return noteSaver.hasPending(path, vault) || (text !== null && doc !== null && text !== (getLastPersistedText(vault, path) ?? doc));
  };
  // Removed in the app, whoever asked — its own menu, a list, a folder with
  // it, the assistant, the sync (issue 209, first review F3): with unsaved
  // text the screen stays, keeps it, and says the note is gone; nothing is
  // written back but by "Save here again". A clean screen finds its note
  // missing, as for any deletion.
  const followRemoval = useStableHandler((event: Event) => {
    const removed = (event as CustomEvent<FileRemovedDetail>).detail;
    if (!removed || removed.vaultId !== vault.vaultId || !removedWith(path, removed.path)) return;
    if (carryHeardRef.current) return;
    if (holdsUnsaved()) {
      if (vanishTimerRef.current !== null) { window.clearTimeout(vanishTimerRef.current); vanishTimerRef.current = null; }
      sawGoneRef.current = true;
      markGoneUnder(vault, path);
      setVanished({ kind: "gone", searching: false, deleted: true });
    } else noticeVanished();
  });
  useEffect(() => {
    window.addEventListener(FILE_REMOVED_EVENT, followRemoval);
    return () => window.removeEventListener(FILE_REMOVED_EVENT, followRemoval);
  }, [followRemoval]);
  /** "Save here again": the reader brings the file back where it was. */
  // "Open the other file": the screen loads anew at its path and shows the
  // file that lies there now. This screen's text is laid down in the draft
  // journal first, and the other file offers it in its banner; nothing is
  // written into that file without the reader's tap. When the journal cannot
  // hold the text, the screen stays and says the save failed.
  const openOtherFile = useStableHandler(async () => {
    const text = liveText();
    if (text === null) return;
    await leaveForOtherFile({
      record: () => recordDraftNow(vault, path, text, Date.now()),
      failed: (error) => {
        console.error("the text could not be kept in the draft journal", error);
        toast.error(t("editor.vanishedDraftFailed"));
      },
      leave: () => {
        // Nothing of this text is owed to the path any more: it lies in the
        // journal, and the saver forgets it before the mark is lifted, so no
        // save of it can reach the other file.
        sawGoneRef.current = false;
        noteSaver.discard(path, vault);
        liftGoneUnder(vault, path);
        setVanished(null);
        setOccupied(false);
        // The editor goes with its text, and the load mounts a new one with
        // the other file: the host takes its text only when it mounts.
        setDraft(null);
        setDoc(null);
        setReloadTick((n) => n + 1);
        setLoadAgain((n) => n + 1);
      },
    });
  });

  const restoreHere = useStableHandler(async () => {
    const text = liveText();
    if (text === null) return;
    // Not into a vault folder that is not there (review 2026-11-18): a picked
    // folder whose provider is away, a drive that went.
    if ((await vaultFolderIsThere(vault.files)) === false) {
      toast.error(t("editor.saveFailed"));
      return;
    }
    // Back where it was only where nothing lies there now: never over another
    // note made or put under the name meanwhile (issue 209, second review H2, F11).
    // Found taken at the click, the card says so and offers that file.
    if (await vault.files.exists(path)) {
      setOccupied(true);
      return;
    }
    try {
      // The plain write on purpose: the editor save refuses to recreate a
      // vanished file; this is the reader saying it should. In the shape the
      // file was read in — the text here is the editor's.
      await vaultOps.saveEditorText(vault, path, text);
    } catch (error) {
      console.error("saving the note back where it was failed", error);
      toast.error(t("editor.saveFailed"));
      return;
    }
    liftGoneUnder(vault, path);
    rememberPersistedText(vault, path, text);
    noteSaver.discard(path, vault);
    clearDraft(vault, path);
    setVanished(null);
    if (vault.db) {
      const identity = await readIndexedIdentity(vault.db, path).catch(() => null);
      if (identity) knownIdentityRef.current = identity;
    }
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  });
  const lookForVanishedFile = useStableHandler(async () => {
    if (!aliveRef.current || loadError || doc === null) return;
    // Another program's atomic save deletes and writes again — the file may
    // simply be back.
    if (await vault.adapter.exists(path).catch(() => true)) return;
    // A vault folder out of reach is no vanished note (review 2026-11-18).
    if ((await vaultFolderIsThere(vault.files)) === false) return;
    const text = liveText();
    const unsaved = noteSaver.hasPending(path, vault) || (text !== null && text !== (getLastPersistedText(vault, path) ?? doc));
    if (!unsaved) {
      // Nothing unsaved: the failed load's way — the screen looks for it.
      setDoc(null);
      setLoadError(true);
      return;
    }
    const search = searchFor();
    if (!search) return;
    setVanished({ kind: "checking" });
    const apply = (outcome: MissingFileOutcome, searching: boolean) => {
      if (outcome.kind !== "present") window.dispatchEvent(new CustomEvent("m-vault-changed"));
      if (!aliveRef.current) return;
      const step = planMissingNote(outcome, true);
      if (step.kind === "stay") setVanished(null);
      else if (step.kind === "follow") void carryAndFollow(step.to, false);
      else if (step.kind === "ask") setVanished({ kind: "ask", candidates: step.candidates, searching });
      else setVanished({ kind: "gone", searching });
    };
    try {
      const found = await search;
      apply(found.first, !!found.settled);
      found.settled?.then((outcome) => apply(outcome, false), () => setVanished((v) => (v && v.kind !== "checking" ? { ...v, searching: false } : v)));
    } catch {
      setVanished({ kind: "gone", searching: false });
    }
  });
  /**
   * Entry point for every report that the open file may be gone. Deferred a
   * moment: a deletion made in Plainva leaves this screen right after, and a
   * re-read indexes the other side of a move in the same breath. Once asked,
   * the question stands until the reader answers it.
   */
  const noticeVanished = useStableHandler(() => {
    if (vanishTimerRef.current !== null || loadError || vanished) return;
    vanishTimerRef.current = window.setTimeout(() => {
      vanishTimerRef.current = null;
      void lookForVanishedFile();
    }, 400);
  });

  // What a file IS can change while this screen shows it (finding 2026-10-11;
  // the desktop's editor does the same). A file shown as "not text" is loaded
  // again when it changes: saved as UTF-8 in another program, it shows as what
  // it is now. And a note that is open when its file turns into something that
  // is no text — the editor's re-read tells — is not left standing with a text
  // that is no longer the file's. Unsaved text goes to its save, which keeps
  // it beside the file (`kept`): then nothing of it is left to lose here.
  const noticeFileChanged = useStableHandler((event: Event) => {
    const d = (event as CustomEvent<{ vaultId?: string; path?: string; kept?: string }>).detail;
    if (d?.path !== path || (d.vaultId && d.vaultId !== vault.vaultId)) return;
    if (event.type === "m-external-update") {
      if (notText) setLoadAgain((n) => n + 1);
      return;
    }
    const text = liveText();
    if (!d.kept && (doc === null || noteSaver.hasPending(path, vault) || (text !== null && text !== (getLastPersistedText(vault, path) ?? doc)))) return;
    setEditing(false);
    setDoc(null);
    setNotText(true);
    // The load's own way, which also looks beside the file: a pull that
    // brought the other version leaves this phone's own beside it, and the
    // card leads there at once, as the desktop's banner does.
    setLoadAgain((n) => n + 1);
  });
  // …or while it is open: the request names this note, and the sheet opens at "History".
  useEffect(() => {
    const onHistory = (event: Event) => {
      const detail = (event as CustomEvent<{ vaultId?: string; path?: string }>).detail;
      if (detail?.vaultId === vault.vaultId && detail.path === path && takeNoteHistoryRequest(vault.vaultId, path)) setInfo("history");
    };
    window.addEventListener(NOTE_HISTORY_EVENT, onHistory);
    return () => window.removeEventListener(NOTE_HISTORY_EVENT, onHistory);
  }, [vault.vaultId, path]);
  useEffect(() => {
    window.addEventListener("m-external-update", noticeFileChanged);
    window.addEventListener("m-note-not-text", noticeFileChanged);
    return () => {
      window.removeEventListener("m-external-update", noticeFileChanged);
      window.removeEventListener("m-note-not-text", noticeFileChanged);
    };
  }, [noticeFileChanged]);
  /**
   * The note read again after the context sheet changed it — a property
   * written, a version restored. A restored version can be one that is no
   * text (finding 2026-10-11): then the screen shows the file as what it is
   * now, as the desktop's editor does after a restore, instead of the text
   * it held before. The restore saved what was typed first.
   */
  const readAgain = useStableHandler(() => {
    void vaultOps.readEditor(vault, path).then((text) => {
      // Text, whatever the screen showed before — as after a load: a version
      // restored from the docked pane can make a file text again.
      setLoadError(false);
      setNotText(false);
      setDoc(text);
      setReloadTick((n) => n + 1);
      // What was read, for the day the file vanishes (issue 110, E9), as the load keeps it.
      if (vault.db) {
        void readIndexedIdentity(vault.db, path)
          .then((identity) => { if (identity) knownIdentityRef.current = identity; })
          .catch(() => {});
      }
    }).catch((error) => {
      if (!(error instanceof NotTextFileError)) {
        console.error("[mobile] could not read the note again", error);
        return;
      }
      setEditing(false);
      setDoc(null);
      setNotText(true);
      // The load's own way, which also looks beside the file (the card).
      setLoadAgain((n) => n + 1);
    });
  });

  /** Regenerates this overview from the folder it belongs to. */
  const refreshManagedIndex = () => {
    void (async () => {
      try {
        await writeOverview(vault, path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
      } catch (e) {
        console.error("[mobile] refreshing the managed index failed", e);
        toast.error(t("writeFailed.overview", { reason: errorText(e) }));
      }
    })();
  };

  /** Hands the file back to the user: the marker goes, so do the auto-updates. */
  const unlockManagedIndex = () => {
    void (async () => {
      if (doc === null) return;
      const ok = await mConfirm({ title: t("indexMd.editAnyway"), message: t("indexMd.editAnywayConfirm") });
      if (!ok) return;
      const stripped = stripPlainvaIndexMarker(doc);
      await vaultOps.saveEditorText(vault, path, stripped);
      setDoc(stripped);
      setReloadTick((n) => n + 1);
      setEditing(true);
    })();
  };

  const editorEvent = (name: string) => window.dispatchEvent(new CustomEvent(name, { detail: { vaultId: vault.vaultId, path } }));

  useEffect(() => {
    setParked(null);
    const db = vault.db;
    if (!db || doc === null || suggesting) return;
    let alive = true;
    void readParkedSuggestion(db, path)
      .then(async (record) => {
        let blocks = 0;
        if (record) {
          const { parkedSuggestionBlocks } = await loadPart(async () => {
            const { parkedSuggestionBlocks } = await import("@plainva/ui");
            return { parkedSuggestionBlocks };
          });
          blocks = parkedSuggestionBlocks(record);
        }
        if (!alive) return;
        setParkedBlocks(blocks);
        setParked(record);
      })
      .catch(() => {});
    return () => { alive = false; };
    // The offer belongs to the note, not to every keystroke: re-read on path change only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, vault.db, doc === null]);

  /** Picks the parked copy up, rebased onto the note as it stands now (C34). */
  const resumeParked = async () => {
    if (!parked || doc === null) return;
    const { reconcileParkedSuggestion } = await loadPart(async () => {
      const { reconcileParkedSuggestion } = await import("@plainva/ui");
      return { reconcileParkedSuggestion };
    });
    const reconciled = reconcileParkedSuggestion(parked, doc);
    const note = reconciled.orphaned.length > 0
      ? [parked.note, ...reconciled.orphaned].filter((part) => part.trim()).join("\n")
      : parked.note;
    setParked(null);
    setSuggestNote(note);
    setEditing(true);
    setSuggesting(true);
    setSuggestCount(0);
    window.setTimeout(() => {
      editorEvent("m-editor-suggest-start");
      window.dispatchEvent(new CustomEvent("m-editor-suggest-note", { detail: { vaultId: vault.vaultId, path, note } }));
      window.dispatchEvent(new CustomEvent("m-editor-suggest-restore", { detail: { vaultId: vault.vaultId, path, copy: reconciled.copy } }));
    }, 0);
    if (reconciled.orphaned.length > 0) toast.info(t("comments.suggestParkedOrphaned", { n: reconciled.orphaned.length, count: reconciled.orphaned.length }));
  };
  const discardParked = () => {
    setParked(null);
    if (vault.db) void clearParkedSuggestion(vault.db, path).catch(reportingTo("suggestion:park"));
  };

  const rename = () => {
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("common.rename"),
        message: t("mobile.renamePrompt"),
        initial: title,
      });
      const trimmed = value?.trim();
      if (cancelled || !trimmed || trimmed === title) return;
      let newPath: string;
      try {
        newPath = await vaultOps.rename(vault, path, trimmed);
      } catch (e) {
        reportMoveFailure(e);
        return;
      }
      onRenamed(newPath);
    })();
  };

  const share = () => {
    void (async () => {
      const body = markdownToPlainText(noteBodyOf(doc ?? ""));
      try {
        await Share.share({ title, text: `${title}\n\n${body}`.trim(), dialogTitle: t("mobile.share") });
      } catch {
        /* user dismissed the share sheet, or no share target */
      }
    })();
  };

  const exportMarkdown = () => void exportNoteAsMarkdown(vault, path, t);

  /**
   * The note leaving as mail (S30). The desktop offers four ways and the phone
   * had none; the two that make sense with a touch keyboard are here.
   *
   * `mailto:` hands the note to whatever mail app the phone already has set
   * up — no account in Plainva required, which is the common case on a phone.
   * "Compose" goes to Plainva's own composer instead, where a signature, Cc
   * and attachments are available. Copying as rich text is deliberately absent:
   * a phone clipboard has no HTML flavour to paste into.
   */
  const noteBody = () => markdownToPlainText(noteBodyOf(doc ?? ""));

  // The mail module loads when a note is sent, not with the note (performance plan L5).
  const sendViaMailto = async () => {
    const { buildMailtoUrl } = await loadPart(async () => {
      const { buildMailtoUrl } = await import("@plainva/ui/mail");
      return { buildMailtoUrl };
    });
    const res = buildMailtoUrl(title, noteBody());
    if (res.truncated) toast.info(t("mail.mailtoTruncated"));
    void getPlatformServices().openExternal(res.url).catch(() => toast.error(t("mail.mailtoFailed")));
  };

  // A reply note brings its recipient and its mailbox (`to:`, `mailbox:`; E6),
  // as on the desktop — the phone opened an empty "To" and the first mailbox.
  const composeMail = async () => {
    const { noteMailPrefill } = await loadPart(async () => {
      const { noteMailPrefill } = await import("@plainva/ui/mail");
      return { noteMailPrefill };
    });
    onComposeMail?.({ subject: title, body: noteBody(), ...noteMailPrefill(doc ?? "") });
  };

  /** Live preview ↔ Markdown source; the editor owns the mode, this screen the label. */
  const toggleSource = () => {
    // A text file has one mode (C15/S14) — the menu leaves the entry out for it.
    if (resolveOpenAction(path) === "text") return;
    setSource((s) => {
      window.dispatchEvent(
        new CustomEvent("m-editor-set-mode", { detail: { vaultId: vault.vaultId, path, mode: s ? "live" : "source" } }),
      );
      return !s;
    });
  };

  const insertTemplate = () => window.dispatchEvent(new CustomEvent("plainva-open-template-picker"));

  // Parity gap template-authoring: the phone could USE templates but not make
  // one. The rules are the shared ones — the phone only supplies its own
  // template folder, because the two shells keep different settings models.
  const saveAsTemplate = () => {
    void (async () => {
      await noteSaver.flush(path, vault).catch(() => {});
      // A template that could not be written says so with its reason, as the
      // desktop says it (Sammelplan § 3.134 no. 3) — "Export failed." stood here.
      try {
        const saved = await saveNoteAsTemplateIn(vault.files, getMobileSettings().templateFolder, path);
        toast.info(t("editor.templateSaved", { name: saved.split("/").pop() }));
      } catch (e) {
        toast.error(t("writeFailed.newTemplate", { reason: errorText(e) }));
      }
    })();
  };

  // The command surface reaches the note through parked requests (S16,
  // services/noteCommands): the registry is a list of intents, and the screen
  // that owns the note is the only place that knows how to carry them out.
  // Every case calls the function the note's own menu or context button calls.
  const runNoteCommand = useStableHandler((command: NoteCommand) => {
    switch (command) {
      case "rename": return rename();
      case "toggle-edit": return setEditing((e) => !e);
      case "export": return exportMarkdown();
      case "toggle-source": return toggleSource();
      case "insert-template": return insertTemplate();
      case "save-as-template": return saveAsTemplate();
      case "mailto": return sendViaMailto();
      case "compose-mail": return composeMail();
      case "history": return setInfo("history");
    }
  });
  // Ready once the text is loaded: the editor mounts with it, and its effects
  // (session, listeners) have run by the time this one does.
  const commandsReady = doc !== null;
  useEffect(() => consumeNoteCommands(path, runNoteCommand, commandsReady), [path, runNoteCommand, commandsReady]);


  /**
   * A comment that became work (D11, desktop parity).
   *
   * The thread stays and gains a reply naming the task - the only honest link,
   * because the comment log is append-only and a body cannot be rewritten. It
   * stays OPEN too: promoting says "this became work", not "this is settled".
   *
   * The task goes through the SAME creation path as a promoted checkbox and as
   * "+ Entry", so a task born from a comment is not subtly unlike the others.
   */
  const promoteCommentToTask = async (comment: WorkspaceCommentRecord) => {
    const dbPath = getMobileSettings().taskDatabase.trim();
    if (!dbPath) {
      toast.info(t("tasks.promoteNoDb"));
      return;
    }
    const notes = vault.queryService
      ? (await vault.queryService.listNotes().catch(() => [])).map((n) => n.path)
      : [];
    const title = commentTaskTitle(comment.body, t("comments.commentTaskFallback"));
    // Through the vault's save, as the task view creates one: the index hears
    // of the note at once (finding 2026-10-12).
    const res = await createTaskInDatabase({
      adapter: vaultTextFiles(vault),
      dbPath,
      title,
      noteType: configuredNoteType(),
      templateVault: await phoneTemplateVault(),
      trailer: commentTaskTrailer({
        body: comment.body,
        quote: (comment.anchor as WorkspaceCommentAnchor | null)?.quote ?? null,
        noteTarget: wikiTargetForPath(path, notes),
        sourceLabel: t("comments.commentTaskSource"),
      }),
    });
    if (!res.ok) {
      toast.error(res.reason === "noFolder" ? t("tasks.promoteNoFolder") : t("tasks.promoteNoDb"));
      return;
    }
    // The new note exists now, so its own wiki target is computed against a
    // list that contains it - otherwise the reply names a target that could
    // collide with a note added a moment later.
    await postMobileComment(vault, {
      path,
      body: commentTaskReply(
        wikiTargetForPath(res.notePath, [...notes, res.notePath]),
        t("comments.commentTaskCreated"),
      ),
      parentCommentId: comment.commentId,
    });
    setCommentTick((n) => n + 1);
    // The word to the person first, the provider round trip behind it (K4).
    toast.info(t("comments.commentTaskCreated"), { label: t("comments.commentTaskOpen"), run: () => onOpenNote(res.notePath) });
    void sendTaskToProviderList(vault.files, dbPath, res.notePath, title)
      .catch((e) => toast.warning(errorText(e)));
  };

  const commentOperations = useMemo(() => mobileCommentOperations(vault), [vault]);
  // The assistant in this note's comment threads (plan KI-Harness P3-6); not where the remarks are sealed.
  const aiSession = useMobileAiSession();
  const threadAi = useCommentThreadAi(aiSession, path, { sealed: vault.workspaceRuntime !== null });
  const pendingCommentOperations = usePendingCommentOperations(commentOperations, vault.vaultId, path);
  const [decisionReview, setDecisionReview] = useState<{ path: string; vaultId: string; comment: WorkspaceCommentRecord; snapshot: CommentEditorSnapshot } | null>(null);
  const reportCommentFailure = useStableHandler((error: unknown) => {
    toast.error(commentActionErrorKey(error) ? t(commentActionErrorKey(error)!) : errorText(error));
  });
  const flushCommentSnapshot = useStableHandler(async () => {
    const initial = captureCommentEditor(vault.vaultId, path);
    await noteSaver.flush(path, vault);
    if (!(initial.alive?.() ?? initial.current())) throw new CommentActionNotStartedError();
    return captureCommentEditor(vault.vaultId, path);
  });
  const runCommentInput = useStableHandler(async (input: CommentOperationInput, snapshot: CommentEditorSnapshot) => {
    try { return await commentActionController(commentOperations).execute(input,
      (operation) => runVisibleCommentOperation(commentOperations, operation, snapshot)); }
    finally { pendingCommentOperations.refresh(); setCommentTick((n) => n + 1); }
  });
  const retryCommentOperation = useStableHandler(async (operation: CommentOperation) => {
    try {
      const snapshot = operation.text && !operation.receipt ? await flushCommentSnapshot() : undefined;
      if (!snapshot) await noteSaver.flush(path, vault);
      await commentActionController(commentOperations).resume(operation,
        (current) => runVisibleCommentOperation(commentOperations, current, snapshot));
    } catch (error) { reportCommentFailure(error); }
    finally { pendingCommentOperations.refresh(); setCommentTick((n) => n + 1); }
  });
  const reviewCommentDecision = useStableHandler(async (comment: WorkspaceCommentRecord) => {
    try {
      const snapshot = await flushCommentSnapshot();
      setDecisionReview({ path, vaultId: vault.vaultId, comment, snapshot });
    } catch (error) { reportCommentFailure(error); }
  });
  const confirmCommentDecision = useStableHandler(async (outcome: "applied" | "declined") => {
    if (!decisionReview || decisionReview.path !== path || decisionReview.vaultId !== vault.vaultId) return;
    try {
      await noteSaver.flush(path, vault);
      const { snapshot, comment } = decisionReview;
      await runCommentInput(planCommentDecision(path, snapshot.text, [comment], outcome, true), snapshot);
      setDecisionReview(null);
    } catch (error) { reportCommentFailure(error); }
  });
  const decideComments = useStableHandler(async (records: WorkspaceCommentRecord[], outcome: "applied" | "declined") => {
    if (!records.length) return;
    const conflict = records.find((c) => c.suggestionDecision?.status === "conflict");
    if (conflict) { await reviewCommentDecision(conflict); return; }
    try {
      const snapshot = await flushCommentSnapshot();
      await runCommentInput(planCommentDecision(path, snapshot.text, records, outcome), snapshot);
    } catch (error) { reportCommentFailure(error); }
  });
  const applySuggestion = useStableHandler((comment: WorkspaceCommentRecord, outcome: "applied" | "declined") => decideComments([comment], outcome));
  const applyRound = useStableHandler((batchId: string) => decideComments(comments.filter((c) => c.suggestionBatchId === batchId && c.suggestion && isCommentThreadOpen(c)), "applied"));
  const declineRound = useStableHandler((batchId: string) => decideComments(comments.filter((c) => c.suggestionBatchId === batchId && c.suggestion && isCommentThreadOpen(c)), "declined"));
  const deleteComment = useStableHandler(async (comment: WorkspaceCommentRecord) => {
    try {
      const snapshot = await flushCommentSnapshot();
      const intended = comment.anchor?.markerId && workspaceCanWrite && !comment.parentCommentId
        ? removeAnchorMarkers(snapshot.text, comment.anchor.markerId) : snapshot.text;
      await runCommentInput({ notePath: path, kind: "retract", text: intended === snapshot.text ? null : { before: snapshot.text, intended },
        markers: [{ path, body: "", retractsCommentId: comment.commentId, ...(comment.targetRevisionId ? { targetObjectId: comment.targetObjectId } : {}) }] }, snapshot);
    } catch (error) { reportCommentFailure(error); }
  });
  const resolveComment = useStableHandler(async (commentId: string) => {
    const target = comments.find((c) => c.commentId === commentId);
    try {
      const snapshot = await flushCommentSnapshot();
      await runCommentInput({ notePath: path, kind: "resolve", markers: [{ path, body: "", resolvedCommentId: commentId, ...(target?.targetRevisionId ? { targetObjectId: target.targetObjectId } : {}) }] }, snapshot);
    } catch (error) { reportCommentFailure(error); }
  });
  const postComment = useStableHandler(async (body: string, parentCommentId: string | null) => {
    const parkedRange = pendingRange;
    const parent = comments.find((comment) => comment.commentId === parentCommentId);
    const parkedProperty = pendingPropertyAnchor;
    const source = captureCommentEditor(vault.vaultId, path).text;
    const placed = parkedRange && (parkedRange.display ? parkedRange : placeAnchorRange(source, parkedRange.from, parkedRange.to));
    const selected = parentCommentId === null && placed
      ? parkedRange?.anchor ?? buildCommentAnchor(source, placed.from, placed.to, mintAnchorMarkerId(source), parkedRange?.display) : null;
    const snapshot = await flushCommentSnapshot();
    let anchor: WorkspaceCommentAnchor | null = null;
    let intended = snapshot.text;
    const property = parkedProperty && propertyAnchorKey(parkedProperty);
    if (parentCommentId === null && property) {
      anchor = buildPropertyCommentAnchor(property, propertyValueText(readFrontmatterPath(snapshot.text, [property])), mintAnchorMarkerId(snapshot.text));
    } else if (selected) {
      const resolved = resolveCommentAnchor(snapshot.text, selected);
      if (resolved.status === "orphan") throw new Error("comment-suggestion-orphan");
      anchor = buildCommentAnchor(snapshot.text, resolved.from, resolved.to, selected.markerId!, parkedRange?.display);
      if (workspaceCanWrite && !parkedRange?.display)
        intended = insertAnchorMarkers(snapshot.text, resolved.from, resolved.to, anchor.markerId!);
    }
    const operation = await runCommentInput({ notePath: path, kind: "post", text: intended === snapshot.text ? null : { before: snapshot.text, intended },
      markers: [{ path, body, parentCommentId, ...(parent?.targetRevisionId ? { targetObjectId: parent.targetObjectId } : {}), anchor }] }, snapshot);
    if (snapshot.alive?.()) {
      setPendingPropertyAnchor((value) => value === parkedProperty ? null : value);
      setPendingRange((value) => value === parkedRange ? null : value);
    }
    // "@AI" in the remark (plan KI-Harness P3-6): the assistant answers in the thread. Its send overview, when it asks, opens over this note.
    if (addressesAi(body, t("ai.title"))) focusAiNote(path);
    threadAi.answer({ commentId: operation.markers[0]!.identity.commentId, parentCommentId, body, quote: anchor?.quote ?? null }, { comments, names: commentNames, selfId: commentSelfId });
  });

  /**
   * Tapping a quote reveals its passage in the note (D6).
   *
   * Resolved here, against the text as it stands, and handed to the editor as
   * offsets - the same rule accepting a suggestion follows, for the same
   * reason. An orphaned anchor says so instead of scrolling somewhere
   * arbitrary, and the sheet closes so the passage is actually visible.
   */
  const revealAnchor = (comment: WorkspaceCommentRecord) => {
    if (!comment.anchor || doc === null) return;
    const resolution = resolveCommentAnchor(doc, comment.anchor);
    if (resolution.status === "orphan") {
      toast.error(t("comments.suggestionOrphan"));
      return;
    }
    // The sheet closes over a comment being written: ask first.
    leaveGuarded("comment-compose", () => {
      setCommentsOpen(false);
      window.dispatchEvent(new CustomEvent("m-editor-goto-range", {
        detail: { vaultId: vault.vaultId, path, from: resolution.from, to: resolution.to },
      }));
    });
  };

  const [readerBlocked, setReaderBlocked] = useState(false);
  /** The editor's find panel is open (see `readerOverlay`). */
  const [finding, setFinding] = useState(false);
  // The notice that part of the note is read as text stands at the top of the editor, as the find panel does (L14).
  const [readAsText, setReadAsText] = useState(false);
  const readerConflict = useSyncExternalStore(subscribeConflicts, () => getConflict(path));
  /** The load failed: no text on this screen, only its states ("Moved?", not found, not text). */
  const loadFailed = doc === null && (loadError || notText);
  // A floating bar is for reading under it. The failed-load states sit in the
  // flow below the bar instead — laid under it, they lost their icon and
  // title (issue 110: "Moved?" was the part that was hidden) — and so does a
  // vanished file's question, which must not scroll away with the bar.
  //
  // The find panel is the third case (TestFlight 2026-09-27): it stands at the
  // top of the EDITOR, and a floating bar means the editor starts at the top
  // of the screen. The panel was drawn over the bar and under the clock and
  // the Dynamic Island, its field and its close button out of reach. While it
  // is open the bar stands in the flow and the panel directly under it.
  const readerOverlay = !loadFailed && !vanished && !readerConflict && !editing && !suggesting && !draft && !managedIndex && !staleSince && !readAsText && !finding;
  const { chromeRef, away: chromeAway, tucked: chromeTucked, scroll: chromeScroll, pageStyle: chromeStyle, onFocusCapture: focusChrome, onBlurCapture: blurChrome } = useReaderChrome(vault.vaultId, path, readerOverlay, readerBlocked || menu || moving || !!info || commentsOpen || !!decisionReview, editing);
  const useNativeBar = useIsNativeTabBarActive();
  const showNotePencil = !editing && workspaceCanWrite && !managedIndex && !loadFailed && !chromeAway;
  useNativeFabOverride(
    showNotePencil
      ? { id: "note-edit", label: t("mobile.editNote"), icon: "pencil", standalone: true, onPress: () => setEditing(true) }
      : null,
    showNotePencil,
  );
  const page = (
    <div className="m-page m-page--note" data-reader-overlay={readerOverlay || undefined} style={chromeStyle}>
      {decisionReview && decisionReview.path === path && decisionReview.vaultId === vault.vaultId && <CommentDecisionReview comment={decisionReview.comment} text={decisionReview.snapshot.text} onDecision={confirmCommentDecision} onClose={() => setDecisionReview(null)} />}
      <div ref={chromeRef} className={`m-note-chrome${chromeAway ? " is-away" : ""}${chromeTucked ? " is-tucked" : ""}`} onFocusCapture={focusChrome} onBlurCapture={blurChrome}>
      <AppBar scrollState={chromeScroll} onBack={onBack} subtitle={folder} title={title} actions={<>{!editing && headButton !== "bookmark" && (
            // The first button is the reader's choice (F9): outline or backlinks
            // open the note details at that section; the bookmark moves to the menu.
            <IconButton
              data-testid="note-head-button"
              label={t(headButton === "outline" ? "rightPanel.outline" : "rightPanel.backlinks")}
              onClick={() => setInfo(headButton)}
            >
              {headButton === "outline" ? <ListTree size={ICON.head} /> : <Link2 size={ICON.head} />}
            </IconButton>
          )}
          {!editing && headButton === "bookmark" && (
            <IconButton
              label={t("mobile.toggleBookmark")}
              active={marked}
              onClick={() =>
                void vaultOps.toggleBookmark(vault, path).then((next) => setMarked(next))
              }
            >
              <Bookmark fill={marked ? "currentColor" : "none"} size={ICON.head} />
            </IconButton>
          )}
          {!editing && (
            <IconButton
              active={docked}
              label={t("mobile.noteContext")}
              data-testid="note-context"
              onClick={() => {
                // Wide enough for the column: the button IS the dock switch and
                // the choice is remembered. Narrower: it opens the sheet.
                if (canDock) void updateMobileSettings({ contextPanelDocked: !dockPref });
                else setInfo("props");
              }}
            >
              <PanelRight size={ICON.head} />
            </IconButton>
          )}
          {!editing && (
            <IconButton label={t("mobile.noteMenu")} data-testid="note-menu" onClick={() => setMenu(true)}>
              <MoreVertical size={ICON.head} />
            </IconButton>
          )}
          {editing && (
            <IconButton
              label={t("mobile.doneEditing")}
              active={true}
              data-testid="note-done"
              onClick={() => setEditing(false)}
            >
              <Check size={ICON.head} />
            </IconButton>
          )}</>} />
      {/* Everything that stands above the text lives INSIDE the chrome
          (finding 2026-09-19). In read mode the chrome floats over the note
          and the editor is inset by its MEASURED height - so a hint placed
          between the two was in nobody's measure: the parked-copy offer slid
          under the status bar when the bar had retreated, and sat hidden
          behind the bar, pushing the text down, when it had not. The overlay
          condition named three of these hints and forgot two. In here a hint
          is measured with the bar and retreats with it, whichever it is;
          `mobileLint.test.ts` keeps anything from standing between this
          block and the editor again. */}
      {!commentsOpen && <CommentOperationStatus operations={pendingCommentOperations.operations} failed={pendingCommentOperations.failed} onRetry={retryCommentOperation} onRefresh={pendingCommentOperations.refresh} currentText={doc ?? ""} />}
      {draft && (
        <div className="m-draftbanner">
          <span>
            {t("editor.draftBanner", {
              time: formatTime(draft.ts, { language: i18n.language, seconds: true }),
            })}
          </span>
          <span className="m-config-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                // Being kept beside a file that is no text this moment (the
                // banner goes with the next frame): once is enough.
                if (claimedOffersRef.current.has(draft)) return;
                const d = draft;
                setDraft(null);
                // Another text than one kept beside a file that is no text:
                // never written into that copy (the desktop does the same).
                // Let go in the write lane, after a keep of the typing still
                // under way there has set its copy, and before this text's save.
                void noteSaver.withWriteLock(path, vault, async () => forgetKeptText(vault, path));
                setDoc(d.text);
                setReloadTick((n) => n + 1);
                noteSaver.schedule(vault, path, d.text);
                // The text is this run's to save now: once the journal holds
                // it as such, the offer's own entry goes (3.125).
                void adoptDraft(vault, path, d);
              }}
            >
              {t("editor.draftRestore")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (claimedOffersRef.current.has(draft)) return;
                // Only the offered draft goes — this run's typing is its saver's.
                clearDraftIf(vault, path, draft);
                setDraft(null);
              }}
            >
              {t("editor.draftDiscard")}
            </Button>
          </span>
        </div>
      )}
      {managedIndex && (
        <div className="m-draftbanner" data-testid="managed-index-banner">
          <span>{t("indexMd.managedBanner")}</span>
          <span className="m-config-actions">
            <Button onClick={refreshManagedIndex} size="sm" variant="ghost">
              {t("indexMd.refreshNow")}
            </Button>
            <Button onClick={unlockManagedIndex} size="sm" variant="ghost">
              {t("indexMd.editAnyway")}
            </Button>
          </span>
        </div>
      )}
      {staleSince && (
        <div data-testid="okf-stale-banner">
          <Banner
            kind="warning"
            actions={
              <Button onClick={() => setInfo("props")} size="sm" variant="ghost">
                {t("trust.openProperties")}
              </Button>
            }
          >
            {t("trust.staleBanner", { date: formatStampDate(staleSince, i18n.language) })}
          </Banner>
        </div>
      )}
      {parked && !suggesting && doc !== null && (
        <Banner kind="info" rounded actions={<>
          <Button size="sm" variant="ghost" onClick={discardParked} data-testid="suggest-parked-discard">{t("comments.suggestDiscard")}</Button>
          <Button size="sm" variant="primary" onClick={resumeParked} data-testid="suggest-parked-resume">{t("comments.suggestParkedResume")}</Button>
        </>}>
          <strong>{t("comments.suggestParkedTitle")}</strong>
          <p className="m-hint" data-testid="suggest-parked">{t("comments.suggestParkedBody", { n: parkedBlocks, count: parkedBlocks, when: parked.savedAt ? formatDateTime(parked.savedAt, { language: i18n.language }) : "" })}</p>
        </Banner>
      )}
      {suggesting && (
          <div className="pv-suggest-band" role="status" data-testid="suggest-band">
            <PenLine size={ICON.head} />
            <span className="pv-suggest-band__text">
              <strong>{t("comments.suggestBandTitle")}</strong> {t("comments.suggestCount", { n: suggestCount })}
            </span>
            {/* One group, so the band can give note and discard a row of their own (ui.css). */}
            <span className="pv-suggest-band__more">
              <TextInput className="pv-suggest-band__note" value={suggestNote} placeholder={t("comments.suggestNotePlaceholder")} onChange={(event) => { setSuggestNote(event.target.value); window.dispatchEvent(new CustomEvent("m-editor-suggest-note", { detail: { vaultId: vault.vaultId, path, note: event.target.value } })); }} />
              <Button size="sm" variant="ghost" data-testid="suggest-discard" onClick={() => { editorEvent("m-editor-suggest-discard"); setSuggesting(false); setSuggestCount(0); setSuggestNote(""); }}>{t("comments.suggestDiscard")}</Button>
            </span>
            <Button className="pv-suggest-band__send" size="sm" variant="primary" data-testid="suggest-send" disabled={suggestCount === 0} onClick={() => { window.dispatchEvent(new CustomEvent("m-editor-suggest-send", { detail: { vaultId: vault.vaultId, path, note: suggestNote } })); }}>
              <span className="pv-suggest-band__long">{t("comments.suggestSend", { n: suggestCount })}</span>
              <span className="pv-suggest-band__short">{t("comments.suggestSendShort", { n: suggestCount })}</span>
            </Button>
          </div>
        )}
      {vanished && vanished.kind !== "checking" && doc !== null && (
        /* The file of this note vanished while it held unsaved text (issue
           110, E9): the text stays in the editor below, the question sits
           here. Picking a file carries the text there; "Save here again"
           brings the file back where it was. */
        <div data-testid="note-vanished">
          <Banner
            kind="warning"
            actions={
              <>
                {vanished.kind === "ask" && vanished.candidates.map((candidate) => (
                  <Button key={candidate} size="sm" variant="ghost" data-testid="note-vanished-candidate" onClick={() => { void carryAndFollow(candidate, true); }}>
                    {candidate}
                  </Button>
                ))}
                {occupied ? (
                  <Button size="sm" variant="ghost" data-testid="note-vanished-open-other" onClick={() => { void openOtherFile(); }}>
                    {t("editor.vanishedOpenOther")}
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" data-testid="note-vanished-restore" onClick={() => { void restoreHere(); }}>
                    {t("editor.vanishedRestore")}
                  </Button>
                )}
              </>
            }
          >
            {occupied ? t("editor.vanishedOccupied") : vanished.kind === "ask" ? t("editor.vanishedAsk") : t(vanishedGoneKey(vanished.deleted === true, false))}
            {vanished.searching && <> {t("editor.movedFileStillLooking")}</>}
          </Banner>
        </div>
      )}
      </div>
      {doc !== null && (
        <EditorHost
          onReaderBlockedChange={setReaderBlocked}
          onFindPanelChange={setFinding}
          onReadAsTextChange={setReadAsText}
          onVanished={noticeVanished}
          editable={(editing && workspaceCanWrite && !managedIndex) || suggesting}
          initialDoc={doc}
          key={`${path}#${reloadTick}`}
          canComment={canComment}
          anchorHighlights={anchorHighlights}
          onCommentAnchorRequest={(req) => {
            const source = captureCommentEditor(vault.vaultId, path).text;
            const placed = req.display ? req : placeAnchorRange(source, req.from, req.to);
            setPendingRange({ ...req, anchor: buildCommentAnchor(source, placed.from, placed.to, mintAnchorMarkerId(source), req.display) });
            setPendingPropertyAnchor(null); setCommentsOpen(true);
          }}
          onAskAi={aiOn ? () => openAiSheet(path) : undefined}
          onPassageSuggest={canSuggest && resolveOpenAction(path) !== "text" && !managedIndex && !suggesting ? () => {
            // Locked (N3): the verb leads to the explanation, not into a mode
            // whose send would fail a minute later.
            if (commentsLocked) { setCommentsOpen(true); return; }
            // The same entry as the note menu's "Suggest" (V5) — from the
            // selection instead of the menu; the copy keeps the marked range.
            setEditing(true);
            setSuggesting(true);
            setSuggestCount(0);
            window.setTimeout(() => editorEvent("m-editor-suggest-start"), 0);
          } : undefined}
          onEditAt={workspaceCanWrite && !managedIndex && !suggesting ? () => {
            // The marked range already belongs to the same editor session.
            // Enabling writing preserves it. A deferred jump can arrive after
            // the first keystrokes and replace them at stale source offsets.
            setEditing(true);
          } : undefined}
          onExitEdit={() => setEditing(false)}
          onAnchorActivate={(commentId) => { setActiveCommentId(commentId); setCommentsOpen(true); }}
          onSuggestionApply={workspaceCanWrite ? (commentId) => { const found = comments.find((c) => c.commentId === commentId); if (found) void applySuggestion(found, "applied"); } : undefined}
          onSuggestionDecline={canComment ? (commentId) => { const found = comments.find((c) => c.commentId === commentId); if (found) void applySuggestion(found, "declined"); } : undefined}
          onOpenNote={onOpenNote}
          onOpenTag={onOpenTag}
          path={path}
          vault={vault}
        />
      )}
      {!workspaceCanWrite && <div className="m-inline-notice">{workspaceCapabilities?.includes("comment.create") ? t("workspaceSecurity.commentOnly", { defaultValue: "Comment-only access — file content is read-only." }) : t("workspaceSecurity.readOnly", { defaultValue: "Read-only access — changes cannot be saved." })}</div>}
      {doc === null && loadError && movedLookup?.kind === "choose" && (
        /* Several files carry this note's content, or the only one was
           written at another time (issue 110, E9): the screen does not guess
           — the reader picks, and it follows that one. */
        <EmptyState
          action={
            <div role="group" aria-label={t("editor.movedFileAskTitle")} className="m-moved-choice">
              {movedLookup.candidates.map((candidate) => (
                <Button key={candidate} data-testid="note-moved-candidate" onClick={() => {
                  // The reader said which file it is: that move is as good as
                  // proven, and what Plainva stores about the note follows.
                  void adoptMove(path, candidate);
                  followMoved(candidate);
                }} variant="tonal">
                  {candidate}
                </Button>
              ))}
              <Button data-testid="note-missing-back" onClick={onBack} variant="ghost">
                {t("common.back")}
              </Button>
            </div>
          }
          icon={<FolderInput size={ICON.touch} />}
          title={t("editor.movedFileAskTitle")}
        >
          {t(movedChoiceBodyKey(movedLookup.candidates.length))}
          {movedLookup.searching && <p className="m-hint" data-testid="note-still-looking">{t("editor.movedFileStillLooking")}</p>}
        </EmptyState>
      )}
      {doc === null && loadError && (movedLookup?.kind === "settled" || !canLookForMoved) && (
        /* A note that is gone leaves nothing to do ON this screen — so the one
           action is off it. The tab bar could do it, but a pushed note covers
           the bar's own root and the reader would be guessing (N7). */
        <EmptyState
          action={
            <Button data-testid="note-missing-back" onClick={onBack} variant="tonal">
              {t("common.back")}
            </Button>
          }
          icon={<FileX size={ICON.touch} />}
        >
          {t("mobile.noteMissing")}
          {movedLookup?.kind === "settled" && movedLookup.searching && (
            // The parent folder had nothing; a vault-wide pass still looks,
            // and the screen follows if it finds the file (issue 110, E9).
            <p className="m-hint" data-testid="note-still-looking">{t("editor.movedFileStillLooking")}</p>
          )}
        </EmptyState>
      )}
      {doc === null && notText && readerConflict && (
        /* What the editor held when the file turned into no text is kept
           beside it (finding 2026-10-11): from here, this card is the way to
           it — and the comparison offers to put it in the file's place. */
        <NoteConflictCard conflict={readerConflict} path={path} vault={vault} onOpenCopy={() => onOpenNote(readerConflict.copyPath)} onShowDiff={() => setNotTextCompare(true)} />
      )}
      {doc === null && notText && readerConflict && notTextCompare && (
        <AreaBoundary area="sheet:conflictCompare" size="dialog" exit={{ label: t("common.close"), onExit: () => setNotTextCompare(false) }}>
        <ConflictCompareSheet
          vault={vault}
          conflictPath={readerConflict.copyPath}
          originalPath={path}
          onClose={() => setNotTextCompare(false)}
          onResolved={() => {
            setNotTextCompare(false);
            // The copy may have taken the file's place: it is text again.
            setLoadAgain((n) => n + 1);
          }}
        />
        </AreaBoundary>
      )}
      {doc === null && notText && (
        /* C15 (S13): the extension promised text, the bytes did not keep the
           promise. Showing it anyway would mean holding a lossy decode and
           writing that back on the first save — so the file is offered to
           another app instead, which knows what it is (the phone's way of
           "open in the default app": the share sheet, as for any attachment). */
        <EmptyState
          action={
            <div role="group" aria-label={t("editor.notTextTitle")} className="m-moved-choice">
              <Button data-testid="note-not-text-share" onClick={() => { void shareVaultFile(vault, path).catch(() => toast.warning(t("mobile.vaultExportFailed"))); }} variant="tonal">
                <Share2 size={ICON.ui} />
                {t("mobile.share")}
              </Button>
              <Button data-testid="note-not-text-back" onClick={onBack} variant="ghost">
                {t("common.back")}
              </Button>
            </div>
          }
          icon={<FileX size={ICON.touch} />}
          title={t("editor.notTextTitle")}
        >
          <span data-testid="note-not-text">{t("editor.notTextBody")}</span>
        </EmptyState>
      )}
      {/* Nothing to edit when the load failed: the pencil only switched the
          bar into editing, with no text under it. */}
      {!editing && workspaceCanWrite && !managedIndex && !loadFailed && !useNativeBar && (
        <Fab
          aria-label={t("mobile.editNote")}
          className={`m-fab-float m-note-pencil${chromeAway ? " is-away" : ""}`}
          data-testid="note-edit"
          data-reader-chrome=""
          onFocus={focusChrome} onBlur={blurChrome}
          icon={<Pencil size={ICON.touch} />}
          onClick={() => setEditing(true)}
        />
      )}

      {commentsOpen && (
        <AreaBoundary area="sheet:comments" size="dialog" exit={{ label: t("common.close"), onExit: () => { setCommentsOpen(false); setPendingPropertyAnchor(null); setPendingRange(null); } }}>
        <CommentsSheet
          publicationComments={publicationComments}
          operationStatus={<CommentOperationStatus operations={pendingCommentOperations.operations} failed={pendingCommentOperations.failed} onRetry={retryCommentOperation} onRefresh={pendingCommentOperations.refresh} currentText={doc ?? ""} />}
          muted={commentMute.muted ?? false}
          onToggleMute={commentMute.toggle}
          comments={comments}
          memberNames={commentNames}
          selfMemberId={commentSelfId}
          propertyResolutions={propertyResolutions}
          suggestedProperties={suggestedProps}
          canComment={canComment}
          canWrite={workspaceCanWrite}
          onClose={() => { setCommentsOpen(false); setPendingPropertyAnchor(null); setPendingRange(null); }}
          onSubmit={postComment}
          ai={threadAi.ai}
          onResolve={(commentId) => { void resolveComment(commentId); }}
          onReviewDecision={(comment) => { void reviewCommentDecision(comment); }}
          onPromoteToTask={(comment) => { void promoteCommentToTask(comment).catch((e) => toast.error(errorText(e))); }}
          canModerate={commentCaps.includes("workspace.manage")}
          onDelete={(comment) => { void deleteComment(comment).catch((e) => toast.error(errorText(e))); }}
          inlineSuggestions={suggestionsInline}
          onToggleInlineSuggestions={toggleSuggestionsInline}
          cellPlaces={cellPlaces}
          onApplyRound={(batchId) => { void applyRound(batchId).catch((e) => toast.error(errorText(e))); }}
          onDeclineRound={(batchId) => { void declineRound(batchId).catch((e) => toast.error(errorText(e))); }}
          onApplySuggestion={(comment) => { void applySuggestion(comment, "applied"); }}
          onDeclineSuggestion={(comment) => { void applySuggestion(comment, "declined"); }}
          activeCommentId={activeCommentId}
          locked={commentsLocked ? { onUnlock: requestCommentUnlock, workspace: commentHasOutbox } : undefined}
          legacyLocked={legacyCommentsLocked ? { onUnlock: () => window.dispatchEvent(new CustomEvent("m-comments-unlock", { detail: { legacy: true } })) } : undefined}
          onRetryPending={commentHasOutbox ? outboxId => { void mobileCommentStore(vault).retry(outboxId).catch(error => toast.error(errorText(error))); } : undefined}
          onDiscardPending={commentHasOutbox ? outboxId => { void mobileCommentStore(vault).discard(outboxId).catch(error => toast.error(errorText(error))); } : undefined}
          onRevealAnchor={revealAnchor}
          onOpenNote={(target: string, kind?: "wiki" | "markdown") => {
            // The phone's one opener, as for a link in the note itself (K4):
            // a link that leads nowhere says so instead of doing nothing.
            void openLink({ text: target, kind: kind ?? "wiki", sourcePath: path }, { vault, onOpenNote });
          }}
          onOpenUrl={(url) => { void getPlatformServices().openExternal(url); }}
        />
        </AreaBoundary>
      )}
      {showTemplateTargets && (
        <AreaBoundary area="sheet:templateTargets" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowTemplateTargets(false) }}>
          <TemplateTargetsSheet vault={vault} templatePath={path} onClose={() => setShowTemplateTargets(false)} />
        </AreaBoundary>
      )}
      {menu && (
        <AreaBoundary area="sheet:rowActions" size="dialog" exit={{ label: t("common.close"), onExit: () => setMenu(false) }}>
        <RowActionSheet
          title={title}
          onClose={() => setMenu(false)}
          actions={[
            // Ask AI about this note (plan KI-Harness §19.1): the sheet over the note, only while the switch is on.
            ...(aiEnabled() ? [{ icon: <Sparkles size={ICON.head} />, label: t("ai.ask"), onClick: () => { setMenu(false); openAiSheet(path); } }] : []),
            /*
             * A text file is not a note (C15/S14), so three of these entries do
             * not belong to it. Icon and colour WRITE `plainva` frontmatter into
             * the file — on a `.csv` that is not a preference, it is damage; the
             * OKF header would land in the first data row. "Markdown source"
             * would be a control that does nothing, because a text file has one
             * mode. The rest (find, rename, move, send, share, export, delete)
             * are file actions and stay.
             */
            // The bookmark stays one tap away when the bar's first button is another (F9).
            ...(headButton === "bookmark" ? [] : [{
              icon: <Bookmark fill={marked ? "currentColor" : "none"} size={ICON.head} />,
              label: t("mobile.toggleBookmark"),
              onClick: () => {
                setMenu(false);
                void vaultOps.toggleBookmark(vault, path).then((next) => setMarked(next));
              },
            }]),
            ...(resolveOpenAction(path) === "text" ? [] : [
            {
              icon: <Smile size={ICON.head} />,
              label: t("docHeader.changeIcon"),
              onClick: () => {
                setMenu(false);
                editorEvent("m-editor-pick-icon");
              },
            },
            {
              icon: <Paintbrush size={ICON.head} />,
              label: t("docHeader.changeColor"),
              onClick: () => {
                setMenu(false);
                editorEvent("m-editor-pick-color");
              },
            },
            {
              icon: <Code size={ICON.head} />,
              label: source ? t("editor.livePreview") : t("editor.sourceMode"),
              onClick: () => {
                setMenu(false);
                toggleSource();
              },
            },
            ]),
            // The suggestion mode (V5): type in a copy, send the changes as a
            // round. Needs the right to comment, not to write.
            ...(canSuggest && resolveOpenAction(path) !== "text" && !managedIndex && !suggesting ? [{
              icon: <PenLine size={ICON.head} />,
              label: t("comments.suggestMode"),
              onClick: () => {
                setMenu(false);
                setEditing(true);
                setSuggesting(true);
                setSuggestCount(0);
                // The editor must exist in edit shape before it takes the mode.
                window.setTimeout(() => editorEvent("m-editor-suggest-start"), 0);
              },
            }] : []),
            {
              icon: <Search size={ICON.head} />,
              label: t("search.find"),
              onClick: () => {
                setMenu(false);
                editorEvent("m-editor-find");
              },
            },
            /*
             * The door from an open note to the command palette (2026-10-06).
             * The palette is the search field, and the search field stood only
             * on the tab roots — so the commands that act on "the open note"
             * could be listed nowhere a note was open. The palette opens over
             * this note and its commands act on it.
             */
            ...(onOpenCommands ? [{
              icon: <SquareChevronRight size={ICON.head} />,
              label: t("search.commands"),
              testId: "note-commands",
              onClick: () => {
                setMenu(false);
                onOpenCommands();
              },
            }] : []),
            /*
             * Comments live behind the menu, not on a permanent button: on a
             * phone the note itself is the scarce surface, and most readings of
             * a note involve no comment at all. `comment.read` gates it because
             * a slice may hand out the text without the discussion around it.
             */
            ...(commentCaps.includes("comment.read") ? [{
              icon: <MessageSquare size={ICON.head} />,
              label: t("comments.comments"),
              onClick: () => {
                setMenu(false);
                setCommentsOpen(true);
              },
            }] : []),
            {
              icon: <Pencil size={ICON.head} />,
              label: t("common.rename"),
              onClick: () => {
                setMenu(false);
                rename();
              },
            },
            // Its address for other apps (F2): `plainva://open?…`.
            {
              icon: <Link2 size={ICON.head} />,
              label: t("noteLink.copy"),
              testId: "note-copy-link",
              onClick: () => {
                setMenu(false);
                void copyPhoneNoteLink(path);
              },
            },
            {
              icon: <FolderInput size={ICON.head} />,
              label: t("mobile.moveNote"),
              onClick: () => {
                setMenu(false);
                setMoving(true);
              },
            },
            {
              icon: <Mail size={ICON.head} />,
              label: t("mail.sendViaMailto"),
              onClick: () => {
                setMenu(false);
                void sendViaMailto();
              },
            },
            {
              icon: <Send size={ICON.head} />,
              label: t("mail.sendNoteViaEmail"),
              onClick: () => {
                setMenu(false);
                void composeMail();
              },
            },
            {
              /*
               * The note as a FILE on the mail, not as its body (S30 follow-up).
               * The composer could already attach; what was missing was a draft
               * that arrives with the file on it. Sends the saved Markdown, so
               * the recipient gets something that reopens as the note.
               */
              icon: <Paperclip size={ICON.head} />,
              label: t("mail.sendNoteAsAttachment"),
              onClick: () => {
                setMenu(false);
                void mailNoteAsAttachment(vault, path, title, t).then((a) => {
                  if (a) onComposeMail?.({ subject: title, body: "", attachments: [a] });
                });
              },
            },
            {
              icon: <Share2 size={ICON.head} />,
              label: t("mobile.share"),
              onClick: () => {
                setMenu(false);
                share();
              },
            },
            {
              // The way IN, next to the way out (feedback round 2026-09-01, T4):
              // "save as template" stood here alone, and the only place to insert
              // one was a slash command behind the keyboard bar's plus — which is
              // where the tester looked and did not find it. Same picker.
              icon: <FileText size={ICON.head} />,
              label: t("shortcuts.insertTemplate"),
              onClick: () => {
                setMenu(false);
                insertTemplate();
              },
            },
            ...(isTemplateFile
              ? [{
                  icon: <Database size={ICON.head} />,
                  label: t("editor.templateTargets"),
                  onClick: () => {
                    setMenu(false);
                    setShowTemplateTargets(true);
                  },
                }]
              : []),
            {
              icon: <FilePlus2 size={ICON.head} />,
              label: t("editor.saveAsTemplate"),
              onClick: () => {
                setMenu(false);
                saveAsTemplate();
              },
            },
            {
              // Sharing the TEXT (above) cannot be printed or reopened as the
              // note; handing over the FILE can — the system sheet then offers
              // Print, Save to Files and every editor installed. That is the
              // phone's print/PDF/export, and it is one action instead of three
              // half-built ones (S42).
              icon: <FileDown size={ICON.head} />,
              label: t("editor.exportMarkdown"),
              onClick: () => {
                setMenu(false);
                exportMarkdown();
              },
            },
            {
              icon: <Trash2 size={ICON.head} />,
              label: t("common.delete"),
              danger: true,
              onClick: () => {
                setMenu(false);
                void confirmDeleteFile(vault, path, title, t).then((ok) => {
                  // Unsaved text keeps the screen open, saying the note is gone (`followRemoval`).
                  if (ok && !holdsUnsaved()) onBack();
                });
              },
            },
          ]}
        />
        </AreaBoundary>
      )}

      {moving && (
        <AreaBoundary area="sheet:folderPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setMoving(false) }}>
        <FolderPickerSheet
          onClose={() => setMoving(false)}
          onPick={(folder) => {
            void vaultOps.moveNote(vault, path, folder).then((newPath) => {
              if (newPath !== path) onRenamed(newPath);
            }, reportMoveFailure);
          }}
          title={t("mobile.moveTitle")}
          vault={vault}
        />
        </AreaBoundary>
      )}

      {info && !docked && (
        <AreaBoundary area="sheet:noteContext" size="dialog" exit={{ label: t("common.close"), onExit: () => setInfo(null) }}>
        <Suspense fallback={null}><NoteContextSheet
          canComment={canComment}
          canWrite={workspaceCanWrite}
          commentCounts={propertyCommentCounts}
          initialTab={info}
          onClose={() => setInfo(null)}
          onCommentProperty={startPropertyComment}
          onMutated={readAgain}
          onJumpToLine={(line) =>
            window.dispatchEvent(new CustomEvent("m-editor-goto-line", { detail: { vaultId: vault.vaultId, path, line } }))
          }
          onOpenNote={onOpenNote}
          noteText={doc}
          onRestored={readAgain}
          path={path}
          vault={vault}
        /></Suspense>
        </AreaBoundary>
      )}
    </div>
  );

  if (!docked) return page;
  // Work and context side by side (M3 supporting pane). The panel is the same
  // component, told to dock — a second implementation would drift within a
  // release, and the six sections are the point, not the container.
  return (
    <div className="m-worksplit">
      {page}
      <AreaBoundary area="pane:noteContext" size="section" exit={{ label: t("common.close"), onExit: () => setInfo(null) }}>
      <Suspense fallback={null}><NoteContextSheet
        canComment={canComment}
        canWrite={workspaceCanWrite}
        commentCounts={propertyCommentCounts}
        docked
        initialTab={info ?? "props"}
        key={info ?? "props"}
        onClose={() => setInfo(null)}
        onCommentProperty={startPropertyComment}
        onMutated={readAgain}
        onJumpToLine={(line) =>
          window.dispatchEvent(new CustomEvent("m-editor-goto-line", { detail: { vaultId: vault.vaultId, path, line } }))
        }
        onOpenNote={onOpenNote}
        noteText={doc}
        onRestored={readAgain}
        path={path}
        vault={vault}
      /></Suspense>
      </AreaBoundary>
    </div>
  );
}
