import { readContentBinary, reportingTo, suggestionRoundEnds, suggestionToSend } from "@plainva/ui";
import { chromeScrollPublisher, getChromeScroll, readerScrollSource, resetChromeScroll, scrolledToEnd } from "./services/chromeScroll";
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { SheetGrip } from "./components/SheetGrip";
import { createPhoneTasksQueryHost } from "./components/phoneTasksQueryHost";
import { createPhoneQueryBlockHost } from "./components/phoneQueryBlockHost";
import { useTranslation } from "react-i18next";
import i18n from "@plainva/ui/i18n";
import { mobileCommentOperations } from "./services/commentOperations";
import {
  Bold,
  Camera as CameraIcon,
  CheckSquare,
  ChevronsDownUp,
  Database as DatabaseIcon,
  Copy,
  Heading,
  Italic,
  Link2,
  List,
  Minus,
  MoveDown,
  MoveUp,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Trash2,
  Undo2,
  MessageSquarePlus,
  PenLine,
  Pencil,
  Sparkles,
  TextSelect,
  Image as ImageIcon,
  Paperclip,
  IndentDecrease,
  IndentIncrease,
  Keyboard,
  KeyboardOff,
  Code as CodeIcon,
  Highlighter,
  Link as LinkIcon,
} from "lucide-react";
import { copyPhoneLineLink } from "./services/noteLinkRoute";
import { answerEditorPathProbe, noteEmbedPreview, resolveNoteEmbed, registerCommentEditor, observeCompletedCommentRounds, runVisibleCommentOperation, commentActionErrorKey, applySelectionFormat, ANCHOR_JUMP_EVENT, consumePendingAnchorJump, requestAnchorJump, resolveAnchor, type AnchorFrameHint, type AnchorHighlight, baseEmbedText, createInlineBase, folderOf, resolveOpenAction, pasteWithoutText, planPaste, importAttachment, errorText, useStableHandler, applyBlockAction, type BlockAction, type BlockTarget, buildMarkdownTable, buildNoteEmbedCoreExtension, buildWikiTargetSet, embedTargetKindOf, isEditorInteractive, mountFileEmbedCard, Button, Chip, consumePendingSearchJump, consumePendingTemplateCaret, templateInsertInEditor, createEditorSession, cycleHeading, deleteColumn, deleteRow, DockedToolbar, type EditorSession, type EditorSessionDeps, resolveSearchJump, getPlatformServices, ICON, IconButton, insertColumn, jumpToLineTop, selectAndCenter, insertRow, insertWikiLink, markdownToPlainText, openFindPanel, openSlashMenu, performBlockMove, planTableInsertion, redo, setColumnAlign, setWikiResolver, type TemplateItem, TextInput, toggleInlineMark, toggleLinePrefix, undo, shiftListIndent, ReadAsTextNotice, type ReadAsTextState, tableInRange, writeNoteCopy, copyStart } from "@plainva/ui";
import { Camera, MediaTypeSelection } from "@capacitor/camera";
import { selectNoteFragment, commentActionController, CommentActionNotStartedError, noteBodyOf, writeParkedSuggestion, clearParkedSuggestion } from "@plainva/core";
import { buildCommentAnchor, createWorkspaceObjectId, mintAnchorMarkerId, MAX_ANCHOR_QUOTE_BYTES } from "@plainva/core/workspace";
import { EMBED_ROWS, scopedEmbedRows } from "./services/baseOps";
import { ColorPickSheet } from "./components/ColorPickSheet";
import { TableMenuSheet, type TableMenuAction } from "./components/TableMenuSheet";
import { ReaderSelectionDock } from "./components/ReaderSelectionDock";
import { usePointerHeld } from "./lib/usePointerHeld";
import { selectionWordName } from "./lib/selectionWordName";
import { TemplatePickSheet } from "./components/TemplatePickSheet";
import {
  editorDiskText,
  getLastPersistedText,
  isGoneUnder,
  noteSaver,
  rememberPersistedText,
  rememberCommentWrite,
  vaultOps,
  type MobileVault,
} from "./services/vaultService";
import { AreaBoundary, decideDirtyExternalUpdate, textDirectionOf, toast } from "@plainva/ui";
import { imageExplainer } from "@plainva/ui";
import { getConflict, noteConflict, subscribeConflicts } from "./services/conflictState";
import { ConflictCompareSheet } from "./components/ConflictCompareSheet";
import { NoteConflictCard } from "./components/NoteConflictCard";
import { syncSoon } from "./services/syncService";
import { mActions } from "./services/mobileDialogs";
import { openLink } from "./services/openLink";
import { applyTemplateInteractive } from "./services/templateInteractive";
import { setEditorRangeReader, setEditorSelectionReader } from "./services/editorSelection";
import { getMobileSettings } from "./services/mobileSettings";
import { phoneTemplateVault } from "./services/templateVault";
import { availablePhotoPath, cameraErrorMessage, isCameraCancellation, mediaResultBytes } from "./services/photoCapture";
import { pickDeviceFiles } from "./services/pickFiles";
import { editedNoteProperties, recallScrollTop, rememberScrollTop, withNoteColor, withNoteIcon } from "@plainva/ui";
import { readDrawnSelection, readerCopyText, readSelectionVerbs, selectAll, type DrawnSelection, type SelectionToolbarPosition } from "@plainva/ui";
import { flushDraftOf } from "./services/draftJournal";
import { deferredPart } from "./lib/deferredParts";

// The emoji and icon picker loads when it opens (performance plan L5).
const EmojiPickSheet = deferredPart(() => import("./components/EmojiPickSheet").then((m) => m.EmojiPickSheet));

/**
 * Mounts the SHARED CodeMirror session (@plainva/ui, ADR 0011) against the
 * sandbox vault (M2). Same deps-ref pattern as the desktop Editor; saves are
 * write-through plus an incremental index update. M4: notes open READ-ONLY
 * (contentEditable off — live preview stays fully rendered) and editing
 * adds a fixed keyboard toolbar with the shared touch commands.
 */
/** The scroll position is remembered once the finger has settled — a debounce, not a hold (the gesture lint reads a literal 300–800 ms beside onPointerDown as a hold timer). */
const SCROLL_SETTLE_MS = 400;

export function EditorHost({
  vault,
  path,
  initialDoc,
  onOpenNote,
  onOpenTag,
  editable,
  canComment,
  onCommentAnchorRequest,
  onPassageSuggest,
  onAskAi,
  onEditAt,
  onExitEdit,
  anchorHighlights,
  onAnchorActivate,
  onSuggestionApply,
  onSuggestionDecline,
  onReaderBlockedChange,
  onFindPanelChange,
  onReadAsTextChange,
  onVanished,
}: {
  vault: MobileVault;
  path: string;
  initialDoc: string;
  onOpenNote: (path: string) => void;
  /** A tag pill was tapped while reading (finding 2026-09-19): the screen pushes the tag's notes. */
  onOpenTag?: (tag: string) => void;
  editable: boolean;
  /** Stufe E (E1): this note accepts comments, so widgets offer the affordance. */
  canComment?: boolean;
  /** A widget was asked to be commented on. The screen owns the comment sheet. */
  /** A widget — or, since C26, a selected passage (no `display`) — was asked to be commented on. The screen owns the comment sheet. */
  onCommentAnchorRequest?: (req: { from: number; to: number; display?: AnchorFrameHint }) => void;
  /** The reader chose "Suggest" over a selection (C26): the screen switches into the suggestion mode. */
  onPassageSuggest?: () => void;
  /** The AI is on: "AI" in the reading selection opens the AI sheet with the passage (plan KI-Harness P1.5). */
  onAskAi?: () => void;
  /**
   * The reader chose "Edit" over a selection (P5, Build-91 feedback): the
   * screen switches to writing with the cursor at that range. Absent when the
   * note cannot be written.
   */
  onEditAt?: (range: { from: number; to: number }) => void;
  /**
   * Hiding the keyboard via the toolbar button switches back to reading view
   * so the user leaves editing in one tap.
   */
  onExitEdit?: () => void;
  /**
   * Stufe E (E4): resolved comment ranges to tint and frame.
   *
   * The screen owns the comments, so it owns the resolution too; the host only
   * pushes the result into the session. `sessionRef` is internal, which is why
   * this arrives as a prop rather than the screen reaching for the view.
   */
  anchorHighlights?: readonly AnchorHighlight[];
  /**
   * A tap on a tinted passage or a proposal names its card (finding
   * 2026-09-03): the screen owns the sheet and opens it there. Unset, a tap
   * did nothing on the phone while the desktop selected the card.
   */
  onAnchorActivate?: (commentId: string) => void;
  /**
   * The inline pill's accept and decline. Absent when this device may not
   * write (accept) or comment (decline) - the pill then shows no button, as
   * the session's `canApply`/`canDecline` read exactly this.
   */
  onSuggestionApply?: (commentId: string) => void;
  onSuggestionDecline?: (commentId: string) => void;
  onReaderBlockedChange?: (blocked: boolean) => void;
  /**
   * The find panel is open. It stands at the top of the editor, and in read
   * mode the editor starts under the status bar with the note's controls
   * floating over it - so the page has to give the panel a place of its own.
   */
  onFindPanelChange?: (open: boolean) => void;
  /**
   * The note's notice that part of it is read as text shows (L14,
   * `ReadAsTextNotice`). It stands at the top of the editor as the find panel
   * does, so the page gives it a place of its own: the controls floating over
   * the editor in read mode covered it and took its taps.
   */
  onReadAsTextChange?: (shown: boolean) => void;
  /**
   * The file under this editor is gone — moved or deleted outside Plainva, or
   * by sync, while the note was open (issue 110, E9). The screen looks for it.
   */
  onVanished?: () => void;
}) {
  const { t } = useTranslation();
  // A pinboard draft this editor shows is never taken for what a crash left
  // behind (plan Befunde 2026-09-24, E15): the clean-up asks every editor.
  useEffect(() => answerEditorPathProbe(() => ({ vaultKey: vault.vaultId, path })), [vault.vaultId, path]);
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<EditorSession | null>(null);
  // What the editor reads as text (L14, `ReadAsTextNotice`): its own decision, heard at every scan of the note.
  const [readAsTextState, setReadAsTextState] = useState<ReadAsTextState | null>(null);
  const highlightsRef = useRef<readonly AnchorHighlight[]>([]);
  const editableRef = useRef(editable);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const onVanishedRef = useRef(onVanished);
  useEffect(() => { onVanishedRef.current = onVanished; }, [onVanished]);
  /** True while the view holds the suggestion mode's copy (V5): no saving. */
  const suggestingRef = useRef(false);
  // Block-handle menu (R1.2): the grip tap dispatches a window event (shared
  // blockHandles plugin); this host renders it as a bottom sheet.
  const [blockMenuFrom, setBlockMenuFrom] = useState<number | null>(null);
  // S5: the conflict banner's state lives outside this component, so closing
  // and reopening the note does not make an unresolved conflict disappear.
  const conflict = useSyncExternalStore(subscribeConflicts, () => getConflict(path));
  const [conflictDiff, setConflictDiff] = useState(false);
  // Slash-command sheets (R3.4): the shared plugin fires the same picker
  // events as on the desktop; this host renders them as bottom sheets.
  const [tableSheet, setTableSheet] = useState<{ pos: number } | null>(null);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [templatePick, setTemplatePick] = useState<{ pos: number } | null>(null);
  // C3: cell long-press menu of the live table widget + the @-mention date pick.
  const [tableMenu, setTableMenu] = useState<{
    from: number;
    to: number;
    kind: "header" | "body";
    rowIndex: number;
    colIndex: number;
    cellCommented: boolean;
  } | null>(null);
  const [dateMention, setDateMention] = useState<{ pos: number } | null>(null);
  const [dateValue, setDateValue] = useState("");
  // C3: emoji sheet serves both text emoji (/emoji) and the document icon
  // (header widget + /icon); the color sheet drives plainva.header_color.
  const [emojiPick, setEmojiPick] = useState<"emoji" | "icon" | null>(null);
  // What the selection contains (S17). The editor also reports WHERE it is;
  // that position becomes the selection toolbar in S18, so it is not stored
  // here yet — state nothing reads is the thing this redesign keeps deleting.
  const [selectionStats, setSelectionStats] = useState<{ chars: number; words: number } | null>(null);
  // The keyboard toolbar's two context buttons (W1, W2): indent/outdent while
  // the caret is in a list, and a fixed button that puts the keyboard away or
  // brings it back - the note stays in writing mode either way (F7).
  const [caretInList, setCaretInList] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  // Where the selection sits, so the formatting toolbar can stand over it
  // (S18). The same component the desktop uses — six actions, one definition.
  const [selectionAt, setSelectionAt] = useState<SelectionToolbarPosition | null>(null);
  /** The main selection as document offsets — what a passage comment is anchored to (C26). */
  const [selectionRange, setSelectionRange] = useState<{ from: number; to: number } | null>(null);
  /**
   * A selection in drawn content of the reader (GitHub issue 118, 26.11.): a
   * table cell, an embedded note, any widget. CodeMirror does not take it as
   * its selection, so the bar below follows it on its own, from the DOM — on
   * every selection change and on every update of the view (review of 02.12.,
   * F1: a widget rebuilt under the selection takes it away silently).
   */
  const [drawnSelection, setDrawnSelection] = useState<DrawnSelection | null>(null);
  // The session reports it (`onDrawnSelection`); a new note or editing starts without one.
  useEffect(() => { setDrawnSelection(null); }, [editable, path]);
  // The reader's bar stands over a selection of the source that CodeMirror
  // holds (it then reports where), or over one in drawn content; the second
  // has no source range, so only the clipboard verbs.
  const sourceSelection = !!selectionRange && !!selectionAt;
  const readBarShown = sourceSelection || !!drawnSelection;
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    onFindPanelChange?.(finding);
    return () => onFindPanelChange?.(false);
  }, [finding, onFindPanelChange]);
  useEffect(() => {
    onReaderBlockedChange?.(!!conflict || conflictDiff || blockMenuFrom !== null || !!selectionRange && selectionRange.from !== selectionRange.to || !!drawnSelection);
    return () => onReaderBlockedChange?.(false);
  }, [conflict, conflictDiff, blockMenuFrom, selectionRange, drawnSelection, onReaderBlockedChange]);
  /**
   * The unsent copy outlives the app (C34): written to the vault database,
   * debounced, while the mode is on; cleared on send and discard. The note's
   * sentence arrives from the screen as an event, so one record carries both.
   */
  const suggestNoteRef = useRef("");
  const parkTimerRef = useRef<number | null>(null);
  const schedulePark = useCallback(() => {
    if (parkTimerRef.current !== null) window.clearTimeout(parkTimerRef.current);
    parkTimerRef.current = window.setTimeout(() => {
      parkTimerRef.current = null;
      const session = sessionRef.current;
      const db = vault.db;
      if (!session || !db || !suggestingRef.current) return;
      const base = session.suggestionBase();
      if (base === null) return;
      void writeParkedSuggestion(db, { path, base, copy: session.view.state.doc.toString(), note: suggestNoteRef.current, savedAt: new Date().toISOString() }).catch(reportingTo("suggestion:park"));
    }, 500);
  }, [path, vault]);
  const forgetPark = useCallback(() => {
    if (parkTimerRef.current !== null) { window.clearTimeout(parkTimerRef.current); parkTimerRef.current = null; }
    if (vault.db) void clearParkedSuggestion(vault.db, path).catch(reportingTo("suggestion:park"));
  }, [path, vault]);
  // The .base picker of the insert menu (S19): the slash entry existed and
  // did nothing, because it fires an event only the desktop listened to.
  const [basePick, setBasePick] = useState<{ pos: number } | null>(null);
  /** A `.csv` or `.py` opened as text (C15, S14) — not a note. */
  const isPlainText = resolveOpenAction(path) === "text";
  /**
   * Whether the docked formatting bar is on screen. It is `position: fixed`
   * at the bottom edge, so the editor has to end above it — but ONLY while
   * it is there. The reserve used to be unconditional, which left a dead
   * strip of `--m-docked-h` under every note in read mode and under every
   * plain-text file (maintainer finding 2026-08-24: content cut off at the
   * bottom). One flag decides both the bar and its reserve, so the two can
   * no longer drift apart.
   */
  const showEditToolbar = editable && !isPlainText;
  // The actions over a selection stand docked at the bottom on the phone
  // (GitHub issue 118, Fassung A): the reader's bar while reading, and while a
  // plain text file is edited — which has no editing toolbar — the AI alone,
  // as 0.9.1's floating bar offered it there (review of 07.12., F7).
  const readDockShown = !editable && readBarShown;
  const textAiDockShown = editable && isPlainText && !!selectionRange && !!onAskAi;
  const selectionDockShown = readDockShown || textAiDockShown;
  const selectionDockRef = useRef<HTMLDivElement | null>(null);
  const [selectionDockHeight, setSelectionDockHeight] = useState(0);
  useLayoutEffect(() => {
    containerRef.current?.style.setProperty("--m-read-dock-h", `${Math.round(selectionDockHeight)}px`);
  }, [selectionDockHeight]);
  // Whether a finger or the mouse is down: while a selection is dragged the
  // engine scrolls at the edge of the view on its own, and the note does not
  // scroll on top of it (review of 07.12., F2: twice the engine's speed).
  const pointer = usePointerHeld();
  // A selection never lies under the bar (review of 07.12., H1): when its end
  // would, the note scrolls it above the bar — the room below the last line
  // is kept free for that while the bar stands. Measured before the frame is
  // painted, so the end is never shown cut off for a frame (F10).
  useLayoutEffect(() => {
    if (!selectionDockShown || selectionDockHeight <= 0) return;
    const keepAbove = () => {
      const bar = selectionDockRef.current, scroller = sessionRef.current?.view.scrollDOM;
      const selection = window.getSelection();
      if (!bar || !scroller || !selection || selection.rangeCount === 0 || selection.isCollapsed) return;
      const rects = selection.getRangeAt(0).getClientRects();
      const end = rects.length ? rects[rects.length - 1] : selection.getRangeAt(0).getBoundingClientRect();
      const limit = bar.getBoundingClientRect().top - 8;
      // Everything still on screen below that line counts as under the bar,
      // the partly shown last line too (F1); only an end beyond the screen
      // (Select all) is not pulled up to the top.
      if (end.bottom > limit && end.top < window.innerHeight) scroller.scrollTop += end.bottom - limit;
    };
    // While the selection is being dragged, once, when it is let go.
    if (pointer.isHeld()) {
      let frame = 0;
      const cancel = pointer.whenReleased(() => { frame = requestAnimationFrame(keepAbove); });
      return () => { cancel(); cancelAnimationFrame(frame); };
    }
    keepAbove();
  }, [selectionDockShown, selectionDockHeight, selectionRange, drawnSelection, pointer]);
  const [bases, setBases] = useState<{ path: string; title: string }[]>([]);
  const [colorPick, setColorPick] = useState(false);
  /**
   * A pasted, dropped or picked file (S17, issue #55): stored in the vault's
   * attachment folder and referenced at the caret — the same destination a
   * photo goes to, so a screenshot pasted here and a photo taken there end up
   * together.
   *
   * It used to be images only, and it showed in two ways that made anything
   * else unusable: every file was renamed `Image-<stamp>.<ext>` (a PDF included)
   * and every reference was written as an EMBED, which draws a broken image for
   * a document. Now the name comes from the file when it has one — a clipboard
   * bitmap does not, and only then does the timestamp step in — and only images
   * get `![[…]]`. This is the desktop's rule; it just never reached the phone.
   */
  const importFileAtCaret = useStableHandler(async (file: File, at: number) => {
    try {
      const { insert, path: written } = await importAttachment(
        { name: file.name || "", mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
        {
          configuredFolder: getMobileSettings().attachmentFolder,
          // Falls back to "beside the note" when the setting is empty, which is
          // what the shared helper documents. The phone used to pass "" here,
          // so an empty setting dropped attachments in the vault root instead.
          noteFolder: folderOf(path),
        },
        {
          exists: (c) => vault.files.exists(c),
          createDir: (dir) => vault.files.createDir(dir),
          writeBinaryFile: (p, bytes) => vault.files.writeBinaryFile(p, bytes),
        },
      );
      // The index hears of the file now, not at the next full scan (finding 2026-10-12).
      void vault.reindexPaths([written]);
      const view = sessionRef.current?.view;
      if (view) {
        const pos = Math.min(at, view.state.doc.length);
        view.dispatch({
          changes: { from: pos, insert },
          selection: { anchor: pos + insert.length },
          userEvent: "input",
        });
      }
      syncSoon();
    } catch (error) {
      console.error("[EditorHost] importing a file failed", error);
      toast.error(t("mobile.fileInsertFailed", {
        defaultValue: "The file could not be added: {{error}}",
        error: errorText(error),
      }));
    }
  });

  /**
   * Go to an anchor in THIS note (issue #92): the literal heading, then the
   * GitHub slug, then a block id — the same resolver the desktop uses — and
   * the same selection-plus-scroll the outline sheet's line jump does. A miss
   * says so; before this a tap on `[[#Heading]]` did nothing.
   */
  const jumpAnchor = useStableHandler((anchor: string) => {
    const view = sessionRef.current?.view;
    if (!view) return;
    const hit = resolveAnchor(view.state.doc.toString(), anchor);
    if (!hit) {
      toast.warning(t("dialogs.anchorNotFoundMsg", { anchor: anchor.replace(/^#/, ""), defaultValue: "Section \"{{anchor}}\" not found." }));
      return;
    }
    jumpToLineTop(view, hit.line);
  });
  useEffect(() => {
    const onAnchor = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string } | undefined;
      if (!detail?.path || detail.path !== path) return;
      const a = consumePendingAnchorJump(path);
      if (a) jumpAnchor(a);
    };
    window.addEventListener(ANCHOR_JUMP_EVENT, onAnchor);
    return () => window.removeEventListener(ANCHOR_JUMP_EVENT, onAnchor);
  }, [path, jumpAnchor]);

  const depsRef = useRef<EditorSessionDeps>(null as unknown as EditorSessionDeps);
  // The ```tasks blocks of this note (plan Tasks-Abfragen, T6): one host for
  // all of them, drawn again when the mode or the note changes.
  const [tasksQueryHost] = useState(() => createPhoneTasksQueryHost());
  useEffect(() => {
    tasksQueryHost.update({ vault, notePath: path, editable, onOpenNote, onEditAt });
  }, [tasksQueryHost, vault, path, editable, onOpenNote, onEditAt]);
  const [queryBlockHost] = useState(() => createPhoneQueryBlockHost());
  useEffect(() => {
    queryBlockHost.update({ vault, onOpenNote, onEditAt });
  }, [queryBlockHost, vault, onOpenNote, onEditAt]);
  useLayoutEffect(() => {
    depsRef.current = {
      queryService: vault.queryService,
      // The `[[Note#` completion lists that note's headings (issue #92).
      readNote: (p) => vaultOps.read(vault, p).catch(() => null),
      vaultContext: null,
      hostPath: path,
      // Stufe E (E4): without these two the selection bubble is INERT on the
      // phone - the shared session asks the deps whether anchors are on, and a
      // missing getter reads as "off". `canComment` already carries the same
      // condition the desktop feeds its widgets (capability plus the per-vault
      // setting), so the affordance appears in exactly the same places.
      commentAnchorsEnabled: () => canComment === true && getMobileSettings().commentAnchors,
      onCommentAnchorRequest: (req) => onCommentAnchorRequest?.(req),
      onAnchorActivate: (commentId) => onAnchorActivate?.(commentId),
      onSuggestionApply: onSuggestionApply ? (commentId) => onSuggestionApply(commentId) : undefined,
      onSuggestionDecline: onSuggestionDecline ? (commentId) => onSuggestionDecline(commentId) : undefined,
      onOpenPath: (p) => onOpenNote(p),
      onOpenTag: (tag) => onOpenTag?.(tag),
      openWikiTarget: (rawTarget, _newTab, kind, anchorArg) => {
        // What a tap on a link does is the phone's one opener's to say
        // (`services/openLink`): open, show a folder, offer the note, or say
        // that nothing is there. `[[#Heading]]` is a place HERE.
        void openLink(
          { text: rawTarget, kind: kind === "markdown" ? "markdown" : "wiki", sourcePath: path, anchor: anchorArg },
          { vault, onOpenNote, onSameNoteAnchor: jumpAnchor },
        );
      },
      openExternalUrl: (url) => {
        // Route external URLs (table-cell / embed links) through platform
        // services (@capacitor/browser). window.open does NOT reliably reach
        // the system browser inside the native WebView (see main.tsx).
        void getPlatformServices().openExternal(url);
      },
      // Smart paste (S17): an image on the clipboard becomes an attachment
      // plus an embed, a bare URL over a selection becomes a link around it.
      // The DECISION is shared with the desktop; only the storing differs.
      handlePaste: (event, view) => {
        const cd = event.clipboardData;
        if (!cd) return false;
        const sel = view.state.selection.main;
        const plan = planPaste(Array.from(cd.files || []), cd.getData("text/plain"), {
          empty: sel.empty,
          text: view.state.sliceDoc(sel.from, sel.to),
        });
        if (plan.kind === "file") {
          event.preventDefault();
          void importFileAtCaret(plan.file, sel.head);
          return true;
        }
        if (plan.kind === "link") {
          event.preventDefault();
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: plan.insert },
            selection: { anchor: sel.from + plan.insert.length },
            userEvent: "input",
          });
          return true;
        }
        // HTML and no text (issue 214): its text, the way a text paste goes.
        return pasteWithoutText(event, view);
      },
      // A drop carries files on Android too (a share into the WebView, a
      // file-manager drag in split screen). Same treatment as a pasted file;
      // anything without files falls through to CodeMirror's own text drop.
      // Any type, like the desktop: dropping is meaningless on a phone but not
      // on a tablet in split screen, and two rules for one gesture are harder
      // to explain than one.
      handleDrop: (event, view) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.length === 0) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
        void (async () => {
          for (const file of files) await importFileAtCaret(file, pos);
        })();
        return true;
      },
      onDocChanged: (view) => {
        // The suggestion mode edits a COPY (plan Vorschlagsmodus, V5): nothing
        // is saved while it is on; sending turns the blocks into records.
        if (suggestingRef.current) return;
        // Save coordinator (hardening P2, finding M1): the pending text now
        // lives OUTSIDE this component — single-flight, latest-write-wins,
        // retry on failure, flushed on background/vault switch. The old
        // fire-and-forget dropped the text before the write confirmed.
        noteSaver.schedule(vault, path, view.state.doc.toString());
        window.dispatchEvent(new CustomEvent("m-editor-document", { detail: { vaultId: vault.vaultId, path, text: view.state.doc.toString() } }));
      },
      onReadAsText: (found) => setReadAsTextState(found),
      onSuggestionChunks: (count) => {
        window.dispatchEvent(new CustomEvent("m-editor-suggest-chunks", { detail: { vaultId: vault.vaultId, path, count } }));
        schedulePark();
      },
      onSelectionToolbar: (at) => setSelectionAt(at),
      onSelectionRange: (range) => setSelectionRange(range),
      onDrawnSelection: (selection) => setDrawnSelection(editableRef.current ? null : selection),
      onFindPanel: (open) => setFinding(open),
      onSelectionStats: (stats) => setSelectionStats(stats),
      onCaretInList: (inList) => setCaretInList(inList),
      // C3: the header widget's icon/stripe buttons open the mobile sheets.
      onPickIcon: () => setEmojiPick("icon"),
      onPickColor: () => setColorPick(true),
      onOpenImage: (absolutePath) => onOpenNote(absolutePath.replace(/^\/+/, "")),
      onImageContext: (_event, absolutePath, fromAction) => {
        // A long press on the picture stays native (including iOS Live Text).
        // The explicit action has its own menu, also usable with a mouse.
        if (!fromAction) return false;
        // An action, not a one-row choice list with an empty ring (E20).
        // "Explain image" (plan KI-Harness P4-5) is offered while the AI is on: the picture goes with this note's rules in force.
        const explain = imageExplainer();
        const picture = absolutePath.replace(/^\/+/, "");
        void mActions({
          title: t("contextMenu.openImage"),
          options: [
            { value: "open", label: t("contextMenu.openImage") },
            ...(explain
              ? [
                  { value: "explain", label: t("ai.image.action") },
                  // "Make a note of it" (plan KI-Harness P7): the same door with another task.
                  { value: "note", label: t("ai.image.noteAction") },
                ]
              : []),
          ],
        }).then((choice) => {
          if (choice === "open") onOpenNote(picture);
          else if (choice === "explain") void explain?.({ path: picture, notePath: path });
          else if (choice === "note") void explain?.({ path: picture, notePath: path }, "note");
        });
        return true;
      },
      // A name a note embeds: checked against the vault's listing where its shape is unusual (F2 review).
      readBinaryFile: (absolutePath) =>
        readContentBinary(vault.adapter, absolutePath.replace(/^\/+/, "")),
      // Where an embed may point (P3, Build-91 feedback): beside the note, in
      // the attachment folder, or — as Obsidian writes it — by bare basename
      // anywhere in the vault; the wiki resolver already knows attachments.
      imageLookup: () => ({
        notePath: path,
        attachmentFolder: getMobileSettings().attachmentFolder,
        resolveByName: (name) => vaultOps.resolveWikiTarget(vault, name, path, "wiki"),
      }),
      // Note embeds (package H): the shared CM core scans ![[...]] lines;
      // mobile renders a tappable preview card — note text stripped to
      // plain prose, .base as a database card, both opening their target.
      tasksQueryHost,
      queryBlockHost,
      buildNoteEmbedExtension: (_ctx, isLive) =>
        buildNoteEmbedCoreExtension(
          {
            render: (container, target) => {
              let stale = false;
              container.classList.add("m-embed");
              void (async () => {
                // An embed shows the file the same text opens as a link.
                const resolvedTarget = await resolveNoteEmbed(target, path, {
                  resolve: (name, from) => vaultOps.resolveWikiTarget(vault, name, from, "wiki"),
                });
                const resolved = resolvedTarget.status === "found" ? resolvedTarget.path : null;
                if (stale) return;
                // A file that is no note (a PDF, an archive, a spreadsheet) is a
                // card with "Open", never text read from its bytes (plan
                // Rückmeldungen 05.11., P4) — the desktop's EmbeddedNote does the same.
                if (resolved && embedTargetKindOf(resolved) !== "note") {
                  const info = await vault.files.getFileInfo(resolved).catch(() => null);
                  if (stale) return;
                  mountFileEmbedCard(container, { path: resolved, size: info ? info.size : null, onOpen: onOpenNote });
                  return;
                }
                const card = document.createElement("button");
                card.type = "button";
                card.className = "pv-card pv-card--embed m-embed-card";
                if (!resolved) {
                  card.classList.add("is-missing");
                  // Never "found" here (no path): narrowed so the checker sees the texts it reaches (F53).
                  card.textContent = t("noteEmbed." + (resolvedTarget.status === "found" ? "missing" : resolvedTarget.status), { target });
                  container.appendChild(card);
                  return;
                }
                const path0 = resolved;
                const head = document.createElement("span");
                head.className = "m-embed-title";
                // Note text in a card (issue 111): each block runs the way its
                // first strong character says, by the editor's rule. Set before
                // the text lands; the body follows once it is read.
                head.textContent = path0.split("/").pop()!.replace(/\.(md|base)$/i, "");
                head.dir = textDirectionOf(head.textContent);
                card.appendChild(head);
                if (!/\.base$/i.test(path0)) {
                  try {
                    const text = await vaultOps.read(vault, path0);
                    if (stale) return;
                    const body = document.createElement("span");
                    body.className = "m-embed-body";
                    const fragment = selectNoteFragment(text, resolvedTarget.status === "found" ? resolvedTarget.anchor : null);
                    if (fragment.status === "found") {
                      const preview = await noteEmbedPreview(fragment.text, path0, {
                        resolve: (name, from) => vaultOps.resolveWikiTarget(vault, name, from, "wiki"),
                        read: (candidate) => vaultOps.read(vault, candidate),
                        message: (kind, nestedTarget) => t("noteEmbed." + kind, { target: nestedTarget }),
                      });
                      if (stale) return;
                      const prose = markdownToPlainText(preview);
                      body.textContent = fragment.kind === "note" ? prose.slice(0, 280) : prose;
                      body.dir = textDirectionOf(body.textContent);
                      if (fragment.kind !== "note") body.classList.add("m-embed-body--fragment");
                    } else {
                      card.classList.add("is-missing");
                      body.textContent = t("noteEmbed." + fragment.status, { target });
                    }
                    card.appendChild(body);
                  } catch {
                    card.appendChild(document.createTextNode(t("noteEmbed.unreadable", { target })));
                  }
                } else {
                  card.classList.add("is-base");
                  // An embedded database shows ITS rows for THIS note (S23):
                  // the project note lists its tasks. The scope is the shared
                  // one the desktop uses — automatic when the two bases are
                  // related, plus any explicit "this note" filter.
                  try {
                    const rows = await scopedEmbedRows(vault, path0, path);
                    if (stale) return;
                    for (const r of rows.slice(0, EMBED_ROWS)) {
                      const line = document.createElement("button");
                      line.className = "m-embed-row";
                      line.textContent = r.title;
                      line.dir = textDirectionOf(r.title);
                      line.addEventListener("click", (ev) => {
                        ev.stopPropagation();
                        onOpenNote(r.path);
                      });
                      card.appendChild(line);
                    }
                    if (rows.length > EMBED_ROWS) {
                      const more = document.createElement("span");
                      more.className = "m-embed-more";
                      more.textContent = `+${rows.length - EMBED_ROWS}`;
                      card.appendChild(more);
                    }
                  } catch {
                    /* an unreadable base stays a plain card */
                  }
                }
                card.addEventListener("click", () => {
                  onOpenNote(path0);
                  if (resolvedTarget.status === "found" && resolvedTarget.anchor) requestAnchorJump(path0, resolvedTarget.anchor);
                });
                container.appendChild(card);
              })();
              return () => {
                stale = true;
              };
            },
          },
          isLive,
        ),
    };
  });

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;
    const session = createEditorSession({
      parent,
      doc: initialDoc,
      mode: "live",
      // Same rule as the desktop (C15, S14): a `.csv` is text, not a note, and
      // the two shells must not disagree about what it IS.
      plainTextFile: resolveOpenAction(path) === "text" ? path : undefined,
      // The ＋ Icon/＋ Farbstreifen buttons live in the note ⋮ menu on mobile.
      headerAddActions: false,
      vaultPath: "",
      // A copy from this note is filed under its vault: "Forget this vault" clears it (issue 209).
      copyVault: vault.vaultId,
      i18n,
      headerTexts: {
        addIcon: t("docHeader.addIcon"),
        addColor: t("docHeader.addColor"),
        changeIcon: t("docHeader.changeIcon"),
        changeColor: t("docHeader.changeColor"),
        statusDraft: t("docHeader.statusDraft"),
        statusDeprecated: t("docHeader.statusDeprecated"),
      },
      deps: depsRef,
      // Read-first (M4): the session's editable facet blocks input for real —
      // flipping the raw contenteditable attribute was rewritten by CM on the
      // next update, so a tap re-opened the keyboard (finding 2026-07-11).
      editable: editableRef.current,
      // Native selection handles + virtual-keyboard smartness (2026-07-16).
      touchInput: true,
    });
    sessionRef.current = session;
    // A link that opened this note with an anchor (issue #92) parked it under
    // the path; take it once the view has laid the document out.
    const parkedAnchor = consumePendingAnchorJump(path);
    if (parkedAnchor) requestAnimationFrame(() => { if (sessionRef.current === session) jumpAnchor(parkedAnchor); });
    // Where you were (feedback round 2026-09-01, A5/E7): the scroll position
    // per file, device-local, restored once the view has laid the document
    // out, and remembered on the way out and while scrolling.
    const remembered = recallScrollTop(vault.vaultId, path);
    if (remembered !== null) {
      requestAnimationFrame(() => {
        if (sessionRef.current === session) { session.view.scrollDOM.scrollTop = remembered; publishScroll(remembered, true); }
      });
    }
    const chromeSource = readerScrollSource(vault.vaultId, path);
    const publishScroll = chromeScrollPublisher(chromeSource);
    publishScroll(session.view.scrollDOM.scrollTop);
    let scrollTimer: number | null = null;
    const onScroll = () => {
      publishScroll(session.view.scrollDOM.scrollTop, false, scrolledToEnd(session.view.scrollDOM));
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        scrollTimer = null;
        rememberScrollTop(vault.vaultId, path, session.view.scrollDOM.scrollTop);
      }, SCROLL_SETTLE_MS);
    };
    session.view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
    // A fresh session starts blank, so the frames have to be re-applied here -
    // the effect below only fires when the LIST changes, and remounting the
    // host (key change on note switch) does not change it.
    session.setAnchorHighlights(highlightsRef.current);
    // {{selection}} in a template reads from HERE (plan Vorlagen-Engine P6):
    // the reader is registered, never the text — see editorSelection.ts.
    setEditorSelectionReader(() => {
      const view = sessionRef.current?.view;
      if (!view) return null;
      const { from, to } = view.state.selection.main;
      return from === to ? null : view.state.sliceDoc(from, to);
    });
    // The AI's selection door needs the place too (plan KI-Harness P1.5).
    setEditorRangeReader(() => {
      const view = sessionRef.current?.view;
      if (!view) return null;
      const { from, to } = view.state.selection.main;
      return { path, from, to, text: view.state.sliceDoc(from, to), doc: view.state.doc.toString() };
    });
    // Unresolved-link styling (maintainer 2026-07-18): push the set of existing
    // targets into the shared wiki plugin so links to not-yet-created notes read
    // muted (dashed). Same field the desktop editor feeds.
    void vault.queryService?.getDocumentTitles().then((map) => {
      if (sessionRef.current?.view !== session.view) return;
      const files: { title: string; path: string }[] = [];
      map.forEach((v, p) => files.push({ title: v.title, path: p }));
      session.view.dispatch({ effects: setWikiResolver.of(buildWikiTargetSet(files)) });
    }).catch(() => {});
    // The load-time snapshot IS the persisted disk state for this path (the
    // rare draft-restore case self-corrects on the first save). Needed by the
    // external-update guard below to tell our own echo from foreign content.
    if (!noteSaver.hasPending(path, vault)) rememberPersistedText(vault, path, initialDoc);
    // Search jump (P4): a parked jump from the search tab selects and
    // reveals the first occurrence once the session exists (rAF so the
    // first layout pass has happened before scrolling).
    const jump = consumePendingSearchJump(path);
    if (jump) {
      requestAnimationFrame(() => {
        const view = sessionRef.current?.view;
        if (!view) return;
        const m = resolveSearchJump(view.state.doc.toString(), jump);
        if (m) {
          // The read-only content is focusable without opening the keyboard.
          // Let CodeMirror own its native selection while the viewport changes;
          // an unfocused DOM range is discarded by the next layout update.
          if (!editableRef.current) view.focus();
          selectAndCenter(view, m.from, m.to);
        } else if (jump.from !== undefined) {
          toast.info(t("searchResults.changed"));
        }
      });
    }
    // {{cursor}} of a template a note was just created from (plan
    // Vorlagen-Engine P6). Same park-store as the desktop: the note is written
    // and opened before this editor exists, so the offset waits here — as a
    // place in the text this editor holds (`parkTemplateCaret`).
    const caret = consumePendingTemplateCaret(path);
    if (caret) {
      requestAnimationFrame(() => {
        const view = sessionRef.current?.view;
        if (!view) return;
        const at = Math.min(caret.offset, view.state.doc.length);
        selectAndCenter(view, at);
      });
    }

    // External-update guard (2026-07-16, desktop 3e parity): a sync pull or
    // auto-merge that rewrote THIS note used to be ignored entirely — the
    // events were dispatched but nobody listened, so the next debounced save
    // silently overwrote the foreign version, and the worker's reconcile
    // preserved a stale typing-pause snapshot as .CONFLICT instead.
    const handleExternalUpdate = () => noteSaver.withWriteLock(path, vault, async () => {
      const s = session;
      if (sessionRef.current !== s) return;
      // The file went while this editor held unsaved text (issue 209): what
      // lies under the name now is another file, never a version of this
      // note — no conflict copy of this text beside it, no realigning to it.
      if (isGoneUnder(vault, path)) return;
      let disk: string;
      try {
        disk = await vaultOps.readEditor(vault, path);
      } catch (error) {
        // Gone from under us (issue 110, E9): the screen looks for the file —
        // the text in this editor stays until it knows where it goes.
        if (!(await vault.adapter.exists(path).catch(() => true))) onVanishedRef.current?.();
        // Still there, and no text any more: another program — or a pull —
        // put the file there in another encoding (asked by the refusal's
        // code). The screen says what the file is now; what was typed and not
        // saved stays here, and its save says why it is refused.
        else if ((error as { code?: string } | null)?.code === "NOT_TEXT_FILE") window.dispatchEvent(new CustomEvent("m-note-not-text", { detail: { vaultId: vault.vaultId, path } }));
        return;
      }
      if (sessionRef.current !== s) return;
      const draft = s.view.state.doc.toString();
      const lastPersisted = getLastPersistedText(vault, path);
      const dirty =
        noteSaver.hasPending(path, vault) || (lastPersisted !== null && draft !== lastPersisted);
      if (!dirty) {
        // Clean buffer: realign to whatever reached the disk.
        if (disk !== draft) {
          s.applyExternalText(disk);
          window.dispatchEvent(new CustomEvent("m-editor-document", { detail: { vaultId: vault.vaultId, path, text: disk } }));
          rememberPersistedText(vault, path, disk);
        }
        return;
      }
      const action = decideDirtyExternalUpdate({ disk, draft, lastPersisted });
      if (action === "realign") {
        rememberPersistedText(vault, path, disk);
        return;
      }
      if (action === "own-echo") return; // our own save came back; keep typing
      // Keep editing the durable local copy. A delayed observer must neither
      // replace newer typing nor cancel the queued save that carries it.
      try {
        if (!vault.files.preserveConflict) throw new Error("Conflict-safe editing is unavailable");
        // The copy is a file like the one it stands beside: in that file's shape.
        const conflictSession = await vault.files.preserveConflict(path, editorDiskText(vault, path, draft), "editor-external");
        noteConflict(path, conflictSession.workingCopyPath, vault.vaultId, conflictSession);
      } catch (e) {
        console.error("[EditorHost] preserving conflict copy failed", e);
        // Nothing was preserved, so a banner pointing at a copy would lie.
        toast.error(t("mobile.conflictPreserveFailed"));
        return;
      }
    });
    const onExternalUpdate = (ev: Event) => {
      if ((ev as CustomEvent).detail?.path !== path || ((ev as CustomEvent).detail?.vaultId && (ev as CustomEvent).detail.vaultId !== vault.vaultId)) return;
      void handleExternalUpdate().catch((e) => console.error("[EditorHost] external update failed", e));
    };
    const onAutoMerged = onExternalUpdate;
    const onSaveConfirmed = (ev: Event) => {
      const d = (ev as CustomEvent<{ vaultId: string; path: string; input: string; stored: string; revision: number }>).detail;
      if (d.vaultId !== vault.vaultId || d.path !== path || sessionRef.current !== session
        || noteSaver.getRevision(path, vault) !== d.revision || session.view.state.doc.toString() !== d.input) return;
      session.applyExternalText(d.stored);
      rememberPersistedText(vault, path, d.stored);
      window.dispatchEvent(new CustomEvent("m-editor-document", { detail: { vaultId: vault.vaultId, path, text: d.stored } }));
    };
    const stopObservingRounds = observeCompletedCommentRounds(mobileCommentOperations(vault), vault.vaultId, path, (operation) => {
      if (sessionRef.current !== session || !suggestingRef.current) return;
      void suggestionRoundEnds({
        session,
        operation,
        notePath: path,
        note: () => suggestNoteRef.current,
        current: () => sessionRef.current === session && suggestingRef.current,
      }).then((ends) => {
        if (!ends) return;
        suggestingRef.current = false;
        session.setSuggesting(false);
        forgetPark();
        window.dispatchEvent(new CustomEvent("m-editor-suggest-done", { detail: { vaultId: vault.vaultId, path, sent: operation.markers.length } }));
      }, reportingTo("suggestion:round"));
    });
    const unregisterCommentEditor = registerCommentEditor(vault.vaultId, path, () => {
      const revision = noteSaver.getRevision(path, vault);
      const text = session.view.state.doc.toString();
      const persisted = getLastPersistedText(vault, path);
      const alive = () => sessionRef.current === session;
      const current = () => alive() && !suggestingRef.current && noteSaver.getRevision(path, vault) === revision
        && session.view.state.doc.toString() === text;
      return { text, alive, current, edit: (next) => {
        if (!current()) throw new CommentActionNotStartedError();
        session.view.dispatch({ changes: { from: 0, to: session.view.state.doc.length, insert: next } });
      }, adopt: (confirmed) => {
        if (!alive() || suggestingRef.current) return;
        const latest = getLastPersistedText(vault, path);
        if (latest !== persisted && latest !== confirmed) return;
        rememberCommentWrite(vault, path, confirmed);
        if (!current()) return;
        session.applyExternalText(confirmed);
        rememberPersistedText(vault, path, confirmed);
        window.dispatchEvent(new CustomEvent("m-editor-document", { detail: { vaultId: vault.vaultId, path, text: confirmed } }));
      } };
    });
    window.addEventListener("m-external-update", onExternalUpdate);
    window.addEventListener("m-auto-merged", onAutoMerged);
    window.addEventListener("m-editor-save-confirmed", onSaveConfirmed);


    return () => {
      window.removeEventListener("m-external-update", onExternalUpdate);
      window.removeEventListener("m-auto-merged", onAutoMerged);
      window.removeEventListener("m-editor-save-confirmed", onSaveConfirmed);
      unregisterCommentEditor();
      stopObservingRounds();
      // The newest snapshot into the journal at once, then the save: leaving
      // never waits for the journal's interval (maintainer 17.11.).
      flushDraftOf(vault, path);
      // The coordinator already owns the pending text — flush it now; the
      // write survives this unmount (it is not tied to component lifetime).
      void noteSaver.flush(path, vault).catch(() => {});
      setEditorSelectionReader(null);
      setEditorRangeReader(null);
      session.view.scrollDOM.removeEventListener("scroll", onScroll);
      if (getChromeScroll().source === chromeSource) resetChromeScroll();
      if (scrollTimer !== null) window.clearTimeout(scrollTimer);
      rememberScrollTop(vault.vaultId, path, session.view.scrollDOM.scrollTop);
      sessionRef.current = null;
      session.destroy();
    };
    // The same path in another vault is a different editor session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.vaultId, path, t]);

  // C3: the shared live-preview widgets dispatch these; only one editor is
  // ever mounted on mobile, so the events need no path guard.
  useEffect(() => {
    const onTableMenu = (e: Event) => {
      // The table menu edits the table: in read mode the long press stays the
      // system's, to select text (GitHub issue 118). The widget asks the same.
      const view = sessionRef.current?.view;
      if (!view || !isEditorInteractive(view.state)) return;
      const d = (e as CustomEvent).detail as {
        from: number;
        to: number;
        kind: "header" | "body";
        rowIndex: number;
        colIndex: number;
      };
      // Whether the cell already carries a comment is read HERE, in the
      // handler, not during render (V7): a cell with a comment offers no
      // second one - its corner leads to the thread.
      const row = d.kind === "header" ? 0 : d.rowIndex + 1;
      const cellCommented = highlightsRef.current.some((h) => h.frame?.kind === "tableCell" && h.frame.row === row && h.frame.column === d.colIndex && h.from >= d.from && h.to <= d.to);
      setTableMenu({ from: d.from, to: d.to, kind: d.kind, rowIndex: d.rowIndex, colIndex: d.colIndex, cellCommented });
    };
    const onDateMention = (e: Event) => {
      const pos = ((e as CustomEvent).detail as { pos?: number } | undefined)?.pos;
      if (pos == null) return;
      setDateValue(new Date().toISOString().slice(0, 10));
      setDateMention({ pos });
    };
    const onEmoji = () => setEmojiPick("emoji");
    const onIcon = () => setEmojiPick("icon");
    const onColor = () => setColorPick(true);
    // The slash command shares its event with the desktop (issue #56). Without
    // a listener here the entry would render and do nothing — which is why the
    // shell declares such gaps in slashSupport rather than shipping a dead row.
    const onAttachFile = () => {
      const at = sessionRef.current?.view.state.selection.main.head;
      if (at === undefined) return;
      void (async () => {
        for (const file of await pickDeviceFiles()) await importFileAtCaret(file, at);
      })();
    };
    window.addEventListener("plainva-open-table-menu", onTableMenu);
    window.addEventListener("plainva-open-date-mention", onDateMention);
    window.addEventListener("plainva-open-emoji-picker", onEmoji);
    window.addEventListener("plainva-open-icon-picker", onIcon);
    window.addEventListener("plainva-open-header-color", onColor);
    window.addEventListener("plainva-attach-file", onAttachFile);
    return () => {
      window.removeEventListener("plainva-open-table-menu", onTableMenu);
      window.removeEventListener("plainva-open-date-mention", onDateMention);
      window.removeEventListener("plainva-open-emoji-picker", onEmoji);
      window.removeEventListener("plainva-open-icon-picker", onIcon);
      window.removeEventListener("plainva-open-header-color", onColor);
      window.removeEventListener("plainva-attach-file", onAttachFile);
    };
  }, [importFileAtCaret]);

  // The note's icon and colour: written into the live document by the shared
  // rules (`withNoteIcon`, `withNoteColor`), the desktop's `applyNoteProperties`
  // contract. A note that refuses the change — a block at its top that is no
  // YAML map — is said by `editedNoteProperties`; it used to go to the console
  // and the pick did nothing (finding 2026-10-09).
  const applyPlainva = (change: (text: string) => string) => {
    const view = sessionRef.current?.view;
    if (!view) return;
    const next = editedNoteProperties(view.state.doc.toString(), change);
    if (next === null) return;
    // Deliberately NO userEvent: the shared frontmatterProtectPlugin rejects
    // user-initiated ("input") changes inside the frontmatter — this
    // programmatic metadata write must pass the filter (the desktop
    // properties path dispatches the same way).
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
  };

  const handleEmojiPick = (char: string, color?: string | null) => {
    const mode = emojiPick;
    setEmojiPick(null);
    const view = sessionRef.current?.view;
    if (!view) return;
    if (mode === "emoji") {
      const range = view.state.selection.main;
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: char },
        selection: { anchor: range.from + char.length },
        userEvent: "input",
      });
      view.focus();
    } else {
      // An icon may carry a tint (P4.2). Without one the stale colour is
      // cleared, exactly as the desktop's pick does.
      applyPlainva((text) => withNoteIcon(text, char, color || null));
    }
  };

  // Desktop handleTableMenuAction contract: re-parse the table from the live
  // document (source of truth), run the shared mutation, write the slice back.
  const handleTableAction = (action: TableMenuAction) => {
    const view = sessionRef.current?.view;
    if (view && tableMenu) {
      const { from, to, kind, rowIndex, colIndex } = tableMenu;
      const safeTo = Math.min(to, view.state.doc.length);
      // The cell is the table's comment affordance - a widget click carries no
      // text selection, so the menu hands the range and the coordinates over.
      if (action === "cell-comment") {
        onCommentAnchorRequest?.({ from, to: safeTo, display: { kind: "tableCell", row: kind === "header" ? 0 : rowIndex + 1, column: colIndex } });
        setTableMenu(null);
        return;
      }
      if (action === "table-delete") {
        let end = safeTo;
        if (end < view.state.doc.length && view.state.sliceDoc(end, end + 1) === "\n") end++;
        view.dispatch({ changes: { from, to: end, insert: "" }, userEvent: "input" });
      } else {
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
        }
      }
    }
    setTableMenu(null);
  };

  // Desktop handleDateMentionSelect contract: insert @YYYY-MM-DD at the caret.
  const insertMentionDate = () => {
    const view = sessionRef.current?.view;
    if (view && dateMention && dateValue) {
      const pos = Math.min(dateMention.pos, view.state.doc.length);
      const token = `@${dateValue}`;
      view.dispatch({
        changes: { from: pos, insert: token },
        selection: { anchor: pos + token.length },
        userEvent: "input",
      });
      view.focus();
    }
    setDateMention(null);
  };

  // Context-sheet requests (C1/C4): outline jump, mode toggle, in-note search.
  useEffect(() => {
    let starting: Promise<void> = Promise.resolve();
    let startGeneration = 0;
    const onSuggestNote = (e: Event) => {
      const hit = forThisNote(e);
      if (!hit) return;
      suggestNoteRef.current = typeof hit.detail.note === "string" ? hit.detail.note : "";
      schedulePark();
    };
    // A parked copy comes back into the mode (C34): the mode has started on
    // the note as it stands (that is the base), and the copy - rebased by the
    // screen - replaces the text.
    const onSuggestRestore = (e: Event) => {
      const hit = forThisNote(e);
      if (!hit || typeof hit.detail.copy !== "string") return;
      const view = hit.view;
      const copy = hit.detail.copy;
      void starting.then(() => {
        if (sessionRef.current?.view !== view || !suggestingRef.current) return;
        if (view.state.doc.toString() !== copy) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: copy } });
      }).catch(() => {});
    };
    const forThisNote = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string; vaultId?: string } | undefined;
      const view = sessionRef.current?.view;
      return view && detail?.path === path && (!detail.vaultId || detail.vaultId === vault.vaultId) ? { view, detail: detail as Record<string, unknown> } : null;
    };
    const onGoto = (e: Event) => {
      const hit = forThisNote(e);
      const line = hit && (hit.detail.line as number | undefined);
      if (!hit || !line) return;
      jumpToLineTop(hit.view, line);
    };
    /**
     * Jump to a comment's passage (Stufe D, D6).
     *
     * The sheet has already resolved the anchor against the CURRENT text and
     * hands over offsets - resolving here would mean a second, possibly
     * different answer for the same anchor. Selecting rather than only
     * scrolling is deliberate: on a phone the passage has to be findable
     * without a mouse pointer to trace it.
     */
    const onGotoRange = (e: Event) => {
      const hit = forThisNote(e);
      if (!hit) return;
      const len = hit.view.state.doc.length;
      const from = Math.min(Math.max((hit.detail.from as number | undefined) ?? -1, 0), len);
      const to = Math.min(Math.max((hit.detail.to as number | undefined) ?? -1, from), len);
      if (from === to) return;
      selectAndCenter(hit.view, from, to);
    };
    const onSetMode = (e: Event) => {
      const hit = forThisNote(e);
      const mode = hit && (hit.detail.mode as "live" | "source" | undefined);
      if (hit && mode) sessionRef.current?.setMode(mode);
    };
    // The suggestion mode (V5): the note screen holds the band and the
    // buttons; the editor holds the copy. Start, discard and send arrive as
    // events, the count of change blocks and the outcome go back the same way.
    const onSuggestStart = (e: Event) => {
      const hit = forThisNote(e);
      const session = sessionRef.current;
      if (!hit || !session) return;
      const generation = ++startGeneration;
      starting = (async () => {
        await noteSaver.flush(path, vault);
        if (sessionRef.current !== session || generation !== startGeneration) throw new CommentActionNotStartedError();
        suggestingRef.current = true;
        session.setSuggesting(true);
      })();
      void starting.catch((error) => {
        toast.error(commentActionErrorKey(error) ? t(commentActionErrorKey(error)!) : errorText(error));
        if (sessionRef.current === session && generation === startGeneration)
          window.dispatchEvent(new CustomEvent("m-editor-suggest-done", { detail: { vaultId: vault.vaultId, path } }));
      });
    };
    const onSuggestDiscard = (e: Event) => {
      if (!forThisNote(e)) return;
      startGeneration++;
      suggestingRef.current = false;
      sessionRef.current?.setSuggesting(false);
      forgetPark();
    };
    const onSuggestSend = (e: Event) => {
      const hit = forThisNote(e);
      const session = sessionRef.current;
      if (!hit || !session) return;
      const note = typeof hit.detail.note === "string" ? hit.detail.note : "";
      // The proposal of this moment, from the word diff — waited for, never a coarser stand-in (review of L5).
      const proposal = suggestionToSend(session, MAX_ANCHOR_QUOTE_BYTES);
      void (async () => {
        try {
          await starting;
          const planned = await proposal;
          if (planned.kind === "nothing") { toast.info(t("comments.suggestNothing")); return; }
          if (planned.kind === "tooLarge") { toast.warning(t("comments.suggestTooLarge")); return; }
          const { copy, base, chunks } = planned;
          const current = () => sessionRef.current === session && suggestingRef.current
            && session.view.state.doc.toString() === copy && suggestNoteRef.current === note;
          const batchId = createWorkspaceObjectId();
          const markers = chunks.map((chunk, index) => ({ path, body: "", parentCommentId: null,
            anchor: buildCommentAnchor(base, chunk.fromA, chunk.toA, mintAnchorMarkerId(base)),
            suggestion: { replacement: chunk.replacement }, batch: { batchId, index, note: note.trim() || null } }));
          const service = mobileCommentOperations(vault);
          await commentActionController(service).execute({ notePath: path, kind: "post", markers },
            (operation) => runVisibleCommentOperation(service, operation, { text: copy, current, adopt: () => {} }));
          if (current()) {
            suggestingRef.current = false;
            session.setSuggesting(false);
            forgetPark();
            window.dispatchEvent(new CustomEvent("m-editor-suggest-done", { detail: { vaultId: vault.vaultId, path, sent: markers.length } }));
          }
          toast.info(t("comments.suggestSent", { n: markers.length }));
        } catch (error) { toast.error(commentActionErrorKey(error) ? t(commentActionErrorKey(error)!) : errorText(error)); }
      })();
    };
    const onFind = (e: Event) => {
      const hit = forThisNote(e);
      if (hit) openFindPanel(hit.view);
    };
    // Note ⋮ menu (mockup 2): icon / stripe pickers open from outside.
    const onPickIcon = (e: Event) => {
      if (forThisNote(e)) setEmojiPick("icon");
    };
    const onPickColor = (e: Event) => {
      if (forThisNote(e)) setColorPick(true);
    };
    window.addEventListener("m-editor-goto-line", onGoto);
    window.addEventListener("m-editor-goto-range", onGotoRange);
    window.addEventListener("m-editor-set-mode", onSetMode);
    window.addEventListener("m-editor-suggest-start", onSuggestStart);
    window.addEventListener("m-editor-suggest-discard", onSuggestDiscard);
    window.addEventListener("m-editor-suggest-send", onSuggestSend);
    window.addEventListener("m-editor-suggest-note", onSuggestNote);
    window.addEventListener("m-editor-suggest-restore", onSuggestRestore);
    window.addEventListener("m-editor-find", onFind);
    window.addEventListener("m-editor-pick-icon", onPickIcon);
    window.addEventListener("m-editor-pick-color", onPickColor);
    return () => {
      window.removeEventListener("m-editor-goto-line", onGoto);
      window.removeEventListener("m-editor-goto-range", onGotoRange);
      window.removeEventListener("m-editor-set-mode", onSetMode);
      window.removeEventListener("m-editor-suggest-start", onSuggestStart);
      window.removeEventListener("m-editor-suggest-discard", onSuggestDiscard);
      window.removeEventListener("m-editor-suggest-send", onSuggestSend);
      window.removeEventListener("m-editor-suggest-note", onSuggestNote);
      window.removeEventListener("m-editor-suggest-restore", onSuggestRestore);
      window.removeEventListener("m-editor-find", onFind);
      window.removeEventListener("m-editor-pick-icon", onPickIcon);
      window.removeEventListener("m-editor-pick-color", onPickColor);
    };
  }, [path, vault, t, forgetPark, schedulePark]);

  // Read-first (M4): the editable facet keeps the live preview fully
  // rendered while blocking the keyboard; entering edit mode focuses.
  useEffect(() => {
    editableRef.current = editable;
    const session = sessionRef.current;
    if (!session) return;
    session.setEditable(editable);
    if (editable) {
      // An untouched caret sits at 0 — inside the hidden frontmatter, where
      // typing (and the slash menu) would land invisibly. Start at the end.
      const view = session.view;
      const sel = view.state.selection.main;
      if (sel.empty && sel.head === 0) {
        view.dispatch({ selection: { anchor: view.state.doc.length } });
      }
      view.focus();
    }
  }, [editable]);

  // Stufe E (E4): push the resolved ranges into the session. The screen resolves
  // them (it owns the comments); an orphan never reaches here, because tinting a
  // random place would be worse than tinting none.
  useEffect(() => {
    /* The ref is written HERE, not during render: a session that is rebuilt
       without the host remounting reads it at mount and would otherwise start
       blank. On the very first mount this effect runs right after that one, so
       an empty read is corrected a tick later. */
    highlightsRef.current = anchorHighlights ?? [];
    sessionRef.current?.setAnchorHighlights(anchorHighlights ?? []);
  }, [anchorHighlights]);

  useEffect(() => {
    const onConflict = (event: Event) => {
      const detail = (event as CustomEvent<{ view?: EditorSession["view"] }>).detail;
      if (detail?.view !== sessionRef.current?.view) return;
      toast.info(t("editor.blockFormatConflict", { defaultValue: "A line cannot be both a heading and a task. Use bold for a prominent task title." }));
    };
    window.addEventListener("plainva-editor-block-format-conflict", onConflict);
    return () => window.removeEventListener("plainva-editor-block-format-conflict", onConflict);
  }, [t]);

  // Block-handle events (R1.2): the shared plugin dispatches window events;
  // the desktop editor listens too, but only one shell is ever mounted.
  useEffect(() => {
    const onMenu = (e: Event) => {
      if (!sessionRef.current) return;
      const d = (e as CustomEvent).detail as { from: number };
      setBlockMenuFrom(d.from);
    };
    const onMove = (e: Event) => {
      const view = sessionRef.current?.view;
      if (!view) return;
      const d = (e as CustomEvent).detail as { from: number; targetFrom: number };
      performBlockMove(view, d.from, d.targetFrom);
    };
    window.addEventListener("plainva-open-block-menu", onMenu);
    window.addEventListener("plainva-move-block", onMove);
    // Slash pickers (R3.4): "table" and "insert template" clear the typed
    // /query and hand over the insert position through these events.
    const onTablePicker = (e: Event) => {
      if (!sessionRef.current) return;
      const pos = (e as CustomEvent).detail?.pos;
      setTableRows(3);
      setTableCols(3);
      setTableSheet({ pos: typeof pos === "number" ? pos : sessionRef.current.view.state.selection.main.head });
    };
    const onTemplatePicker = (e: Event) => {
      if (!sessionRef.current) return;
      const pos = (e as CustomEvent).detail?.pos;
      setTemplatePick({ pos: typeof pos === "number" ? pos : sessionRef.current.view.state.selection.main.head });
    };
    window.addEventListener("plainva-open-table-picker", onTablePicker);
    window.addEventListener("plainva-open-template-picker", onTemplatePicker);
    return () => {
      window.removeEventListener("plainva-open-block-menu", onMenu);
      window.removeEventListener("plainva-move-block", onMove);
      window.removeEventListener("plainva-open-table-picker", onTablePicker);
      window.removeEventListener("plainva-open-template-picker", onTemplatePicker);
    };
  }, []);

  const runBlockAction = (action: BlockAction) => {
    const view = sessionRef.current?.view;
    const from = blockMenuFrom;
    setBlockMenuFrom(null);
    if (view && from !== null) applyBlockAction(view, from, action);
  };

  const runLineLink = (mode: "url" | "wiki") => {
    const view = sessionRef.current?.view;
    const from = blockMenuFrom;
    setBlockMenuFrom(null);
    if (view && from !== null) void copyPhoneLineLink(view, from, mode, vault, path);
  };

  const run = (fn: (v: NonNullable<EditorSession["view"]>) => unknown) => {
    const view = sessionRef.current?.view;
    if (view) fn(view);
  };

  // GFM table at the picked position (desktop handleTableSelect logic — the
  // shared widget renders it as soon as the caret lands past the block).
  const insertTable = () => {
    const view = sessionRef.current?.view;
    const at = tableSheet?.pos ?? null;
    setTableSheet(null);
    if (!view || at === null) return;
    const docLen = view.state.doc.length;
    const pos = Math.min(at, docLen);
    const built = buildMarkdownTable(tableRows, tableCols, t("editor.tableColumn", { defaultValue: "Spalte" }));
    const prev = pos >= 1 ? view.state.sliceDoc(pos - 1, pos) : "";
    const prevPrev = pos >= 2 ? view.state.sliceDoc(pos - 2, pos - 1) : "";
    const next = pos < docLen ? view.state.sliceDoc(pos, pos + 1) : "";
    const nextNext = pos + 1 < docLen ? view.state.sliceDoc(pos + 1, pos + 2) : "";
    const { insert, caretOffset } = planTableInsertion(built.text, prev, prevPrev, next, nextNext);
    view.dispatch({
      changes: { from: pos, insert },
      selection: { anchor: Math.min(pos + caretOffset, docLen + insert.length) },
      userEvent: "input",
    });
    view.focus();
  };

  // Insert a template's body at the picked position: frontmatter stripped,
  // placeholders interpolated against THIS note, questions asked in one sheet.
  const insertTemplate = (item: TemplateItem) => {
    const at = templatePick?.pos ?? null;
    setTemplatePick(null);
    void (async () => {
      const raw = await vaultOps.read(vault, item.path);
      const stem = (path.split("/").pop() ?? "").replace(/\.md$/i, "");
      // The template's own frontmatter would be inert garbage mid-document, so
      // it is stripped. Every question is asked in ONE sheet (plan
      // Vorlagen-Engine P6) — the old loop asked one prompt per placeholder,
      // and cancelling the third left the first two answered with no way back.
      // The vault's pieces (`{{vault}}`, `{{daily±N}}`, the week start) and
      // the clipboard are added by the pipeline.
      const body = noteBodyOf(raw);
      const answered = await applyTemplateInteractive(body, {
        title: stem,
        now: new Date(),
        folder: path.split("/").slice(0, -1).join("/"),
        vaultName: (await phoneTemplateVault()).name,
        hostPath: path,
      });
      if (!answered) return; // cancelled → nothing is inserted
      // What the editor takes: the text as it holds one, and the caret as a
      // place in that text — a template from Windows counts with `\r\n`.
      const { text, cursor } = templateInsertInEditor(answered);
      const view = sessionRef.current?.view;
      if (!view || at === null) return;
      const pos = Math.min(at, view.state.doc.length);
      view.dispatch({
        changes: { from: pos, insert: text },
        selection: { anchor: pos + (cursor ?? text.length) },
        userEvent: "input",
      });
      view.focus();
    })();
  };

  /** Inserts the embed snippet for a `.base` at a position (S19). */
  const embedBaseAt = (basePath: string, pos: number) => {
    const view = sessionRef.current?.view;
    if (!view) return;
    const at = Math.min(pos, view.state.doc.length);
    const text = baseEmbedText(basePath);
    view.dispatch({
      changes: { from: at, insert: text },
      selection: { anchor: at + text.length },
      userEvent: "input",
    });
  };

  // The two insert-menu entries that were dead on the phone (S19). Both write
  // the same file the desktop writes — the shared helper, not a second one.
  useEffect(() => {
    const openPicker = (e: Event) => {
      const pos = (e as CustomEvent).detail?.pos ?? 0;
      void vault.queryService?.listBases().then((rows) => {
        setBases(rows);
        setBasePick({ pos });
      }).catch(() => setBasePick({ pos }));
    };
    const createBase = (e: Event) => {
      const pos = (e as CustomEvent).detail?.pos ?? 0;
      void (async () => {
        try {
          const folder = folderOf(path);
          const created = await createInlineBase(
            vault.files,
            folder,
            t("editor.inlineBaseDefaultName", { defaultValue: "Datenbank" }),
            t("database.viewTable", { defaultValue: "Table" }),
          );
          await vault.reindexPaths([created]);
          embedBaseAt(created, pos);
          syncSoon();
        } catch (error) {
          // Said with its reason, in both shells (Sammelplan § 3.63 no. 1): a
          // refusal — a member without write access in an encrypted workspace —
          // ended in the console.
          console.error("[EditorHost] creating an inline base failed", error);
          toast.error(t("writeFailed.newDatabase", { reason: errorText(error) }));
        }
      })();
    };
    window.addEventListener("plainva-open-base-picker", openPicker);
    window.addEventListener("plainva-create-inline-base", createBase);
    return () => {
      window.removeEventListener("plainva-open-base-picker", openPicker);
      window.removeEventListener("plainva-create-inline-base", createBase);
    };
  });

  // P2: camera/gallery photo lands as an attachment in the vault and embeds
  // at the cursor; the queueing chain syncs it like any other file.
  //
  // Issue #56 adds a third way: a file from the device. That is why the sheet
  // is no longer titled "Add photo" — a photo was all it could do. The picker
  // is a plain <input type="file">, the same one the import wizard uses: on
  // Android and iOS that IS the system document picker, and it needs no new
  // native dependency. AttachPickSheet was not an option — it deliberately
  // searches the VAULT, so it can only offer what is already inside.
  const insertPhoto = () => {
    const insertAt = sessionRef.current?.view.state.selection.main.head;
    if (insertAt === undefined) return;
    void (async () => {
      // Three things one can do (E20): nothing preselected — the camera used
      // to wear a filled ring, as if it were a setting already in force.
      const source = await mActions({
        title: t("mobile.insertSource", { defaultValue: "Insert" }),
        options: [
          { value: "camera", label: t("mobile.takePhoto", { defaultValue: "Take photo" }), icon: <CameraIcon size={ICON.head} /> },
          { value: "gallery", label: t("mobile.choosePhoto", { defaultValue: "Choose from library" }), icon: <ImageIcon size={ICON.head} /> },
          { value: "file", label: t("mobile.pickFile", { defaultValue: "File from device…" }), icon: <Paperclip size={ICON.head} /> },
        ],
      });
      if (!source) return;
      if (source === "file") {
        // No cancel EVENT exists for a file input on either platform, so an
        // empty selection IS the dismissal (see importService).
        for (const file of await pickDeviceFiles()) await importFileAtCaret(file, insertAt);
        return;
      }
      try {
        const photo = source === "camera"
          ? await Camera.takePhoto({ quality: 85, includeMetadata: true })
          : (await Camera.chooseFromGallery({
              mediaType: MediaTypeSelection.Photo,
              allowMultipleSelection: false,
              includeMetadata: true,
              quality: 85,
            })).results[0];
        if (!photo) return;
        const bytes = await mediaResultBytes(photo);
        const name = await availablePhotoPath((candidate) => vault.files.exists(candidate), photo);
        await vault.files.writeBinaryFile(name, bytes);
        void vault.reindexPaths([name]);
        run((view) => {
          const pos = Math.min(insertAt, view.state.doc.length);
          const embed = `![[${name}]]`;
          view.dispatch({
            changes: { from: pos, insert: embed },
            selection: { anchor: pos + embed.length },
            userEvent: "input",
          });
          view.focus();
        });
        syncSoon();
      } catch (error) {
        if (isCameraCancellation(error)) return;
        console.error("[EditorHost] inserting a photo failed", error);
        toast.error(t("mobile.photoInsertFailed", {
          defaultValue: "The photo could not be added: {{error}}",
          error: cameraErrorMessage(error),
        }));
      }
    })();
  };

  return (
    <>
      {/* S5: a conflict is an END STATE, so it stays on screen until the user
          acts on it (`NoteConflictCard`). */}
      {conflict && (
        <NoteConflictCard conflict={conflict} path={path} vault={vault} onOpenCopy={() => onOpenNote(conflict.copyPath)} onShowDiff={() => setConflictDiff(true)} />
      )}
      {/* Part of the note is read as text (L14): said over the note, with a way to its first place. */}
      <ReadAsTextNotice state={readAsTextState} onShownChange={onReadAsTextChange} onJump={(offset) => {
        const view = sessionRef.current?.view;
        if (!view) return;
        jumpToLineTop(view, view.state.doc.lineAt(Math.min(offset, view.state.doc.length)).number);
      }} />
      <div
        className={`m-editor${showEditToolbar ? " is-docked" : ""}${selectionDockShown ? " is-selection-docked" : ""}`}
        ref={containerRef}
        onFocusCapture={() => setEditorFocused(true)}
        onBlurCapture={() => { queueMicrotask(() => setEditorFocused(!!containerRef.current?.contains(document.activeElement))); }}
        onPointerDown={(event) => {
          if (editable || !onEditAt || !event.isPrimary) {
            pointerDownRef.current = null;
            return;
          }
          pointerDownRef.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          if (editable || !onEditAt || !event.isPrimary) return;
          const down = pointerDownRef.current;
          pointerDownRef.current = null;
          if (!down) return;
          // Ignore drags/scroll gestures.
          if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 12) {
            lastTapRef.current = null;
            return;
          }
          // Ignore interactive elements and embedded blocks so taps there keep their own behavior.
          const target = event.target instanceof Element ? event.target : null;
          if (target?.closest("a, button, input, textarea, select, [role='button'], .pv-query-block, .pv-inline-base, .cm-link, .pv-wiki-link, .pv-tag-pill")) {
            lastTapRef.current = null;
            return;
          }
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) {
            lastTapRef.current = null;
            return;
          }
          // Track two pointerup taps manually because iOS WKWebView often suppresses or delays dblclick.
          const now = Date.now();
          const prev = lastTapRef.current;
          if (prev && now - prev.time <= 320 && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 28) {
            lastTapRef.current = null;
            const view = sessionRef.current?.view;
            if (!view) return;
            const coordsPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            const pos = coordsPos ?? view.state.doc.length;
            // Set caret before flipping editable, since NoteScreen's onEditAt preserves the current selection.
            view.dispatch({ selection: { anchor: pos } });
            onEditAt({ from: pos, to: pos });
          } else {
            lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
          }
        }}
        onContextMenu={(event) => {
          if (editable) return;
          const selection = window.getSelection();
          // The reader provides its own clipboard actions. A second native
          // callout covers wrapped authoring actions, while cancelling only
          // this event preserves the platform's extendable selection handles.
          if (selection && !selection.isCollapsed && selection.anchorNode && event.currentTarget.contains(selection.anchorNode)) {
            event.preventDefault();
          }
        }}
      />
      {/* The native WebView does not always offer a system clipboard callout
          for CodeMirror's read-only selection. Explicit clipboard actions work
          for every note; authoring actions still depend on its rights.
          preventDefault preserves the selected source range through the tap.
          Over a selection nothing of Plainva floats on the phone (GitHub issue
          118, Fassung A of 03.12.): the system's own menu stands there, and
          below it the last lines. The reader's actions dock at the bottom, in
          the place and shape of the tab bar, while something is selected.
          The word under each symbol has a key of its own (editor.selectionWord*),
          so a shorter word for this bar can be set per language without touching
          the full word, which the button keeps as its accessible name (short
          words approved 07.12.2026; equal slots, a word that does not fit is
          cut with an ellipsis). */}
      {!editable && readBarShown && readSelectionVerbs({
        canCopy: true,
        canComment: canComment === true && sourceSelection,
        hasComment: !!onCommentAnchorRequest,
        hasSuggest: !!onPassageSuggest,
        canEdit: !!onEditAt && sourceSelection,
        hasAi: !!onAskAi && sourceSelection,
      }).length > 0 && (
        <AreaBoundary area="editor:readSelectionBar" size="quiet"><ReaderSelectionDock aria-label={t("editor.selectionActions")} ref={selectionDockRef} onHeight={setSelectionDockHeight}>
          <button
            type="button"
            className="pv-iconbtn m-selverb"
            data-testid="read-selection-copy"
            aria-label={t("contextMenu.copy")}
            data-tip={t("contextMenu.copy")}
            onClick={() => {
              const view = sessionRef.current?.view;
              if (!view) return;
              // A selection that touches drawn content copies what is shown
              // selected. A bar raised for drawn content never falls back to
              // a source selection it does not show (review of 02.12., F1).
              const drawn = readDrawnSelection(view.contentDOM);
              const { from: selFrom, to } = view.state.selection.main;
              const asNote = resolveOpenAction(path) !== "text";
              // As the editor's own copy: a passage selected from a heading's first letter takes its marks where they are not drawn (copyStart: the reader, not while editing).
              const live = view.contentDOM.getAttribute("data-pv-live-preview") === "true";
              const from = asNote && live && selFrom < to ? copyStart(view.state, selFrom, to, view) : selFrom;
              const selected = view.state.sliceDoc(from, to);
              const text = readerCopyText({
                drawn,
                barOverSource: sourceSelection,
                sourceText: from === to ? null : asNote ? markdownToPlainText(selected) : selected,
              });
              if (text === null) { if (!drawn) setDrawnSelection(null); return; }
              // A passage of a note copies as the editor's own copy does (issue 209): readable
              // text and HTML, and a paste in Plainva gets the Markdown back. Drawn content copies what it shows.
              const written = !drawn && asNote ? writeNoteCopy(selected, vault.vaultId, selFrom - from) : navigator.clipboard.writeText(text);
              void written
                .then(() => toast.info(t("editor.copied")))
                .catch(() => toast.error(t("contextMenu.copyFailed")));
            }}
          >
            <Copy size={ICON.ui} />
            <span>{t("contextMenu.copy")}</span>
          </button>
          <button
            type="button"
            className="pv-iconbtn m-selverb"
            data-testid="read-selection-all"
            {...selectionWordName(t("shortcuts.selectAll"), t("editor.selectionWordSelectAll"))}
            data-tip={t("shortcuts.selectAll")}
            onClick={() => {
              const view = sessionRef.current?.view;
              if (!view) return;
              view.focus();
              selectAll(view);
            }}
          >
            <TextSelect size={ICON.ui} />
            <span>{t("editor.selectionWordSelectAll")}</span>
          </button>
          {sourceSelection && canComment && onCommentAnchorRequest && (
            <button
              type="button"
              className="pv-iconbtn m-selverb"
              data-testid="read-selection-comment"
              {...selectionWordName(t("comments.comment"), t("editor.selectionWordComment"))}
              data-tip={t("comments.comment")}
              onClick={() => {
                const range = selectionRange;
                if (!range) return;
                setSelectionAt(null);
                onCommentAnchorRequest({ from: range.from, to: range.to });
              }}
            >
              <MessageSquarePlus size={ICON.ui} />
              <span>{t("editor.selectionWordComment")}</span>
            </button>
          )}
          {sourceSelection && onEditAt && (
            <button
              type="button"
              className="pv-iconbtn m-selverb"
              data-testid="read-selection-edit"
              {...selectionWordName(t("common.edit"), t("editor.selectionWordEdit"))}
              data-tip={t("common.edit")}
              onClick={() => {
                const range = selectionRange;
                if (!range) return;
                setSelectionAt(null);
                onEditAt({ from: range.from, to: range.to });
              }}
            >
              <Pencil size={ICON.ui} />
              <span>{t("editor.selectionWordEdit")}</span>
            </button>
          )}
          {sourceSelection && canComment && onPassageSuggest && (
            <button
              type="button"
              className="pv-iconbtn m-selverb"
              data-testid="read-selection-suggest"
              {...selectionWordName(t("comments.suggestMode"), t("editor.selectionWordSuggest"))}
              data-tip={t("comments.suggestMode")}
              onClick={() => {
                setSelectionAt(null);
                onPassageSuggest();
              }}
            >
              <PenLine size={ICON.ui} />
              <span>{t("editor.selectionWordSuggest")}</span>
            </button>
          )}
          {sourceSelection && onAskAi && (
            <button
              type="button"
              className="pv-iconbtn m-selverb"
              data-testid="read-selection-ai"
              aria-label={t("ai.selection.menu")}
              data-tip={t("ai.selection.menu")}
              onClick={() => {
                // The selection stays in the editor: the AI sheet reads it for its actions.
                setSelectionAt(null);
                onAskAi();
              }}
            >
              <Sparkles size={ICON.ui} />
              <span>{t("ai.selection.menu")}</span>
            </button>
          )}
        </ReaderSelectionDock></AreaBoundary>
      )}
      {textAiDockShown && (
        <AreaBoundary area="editor:textSelectionBar" size="quiet"><ReaderSelectionDock aria-label={t("editor.selectionActions")} data-testid="text-selection-bar" ref={selectionDockRef} onHeight={setSelectionDockHeight}>
          <button
            type="button"
            className="pv-iconbtn m-selverb"
            data-testid="selection-ai"
            aria-label={t("ai.selection.menu")}
            data-tip={t("ai.selection.menu")}
            onClick={() => onAskAi?.()}
          >
            <Sparkles size={ICON.ui} />
            <span>{t("ai.selection.menu")}</span>
          </button>
        </ReaderSelectionDock></AreaBoundary>
      )}
      {/* What is selected, where the editor reports it (S17). The desktop says
          this in the status bar; the phone has no status bar, and the toolbar
          is where the eye already is while editing. */}
      {/* Text files (C15, S14) get no markdown toolbar: bold and a slash menu on
          a `.csv` are actions its file type cannot carry. Selection counts stay
          — those are about text, not about Markdown. */}
      {editable && (
        <>
        {selectionStats && (
          <p className="m-selstats">
            {/* The desktop's own words, already translated ten times over. */}
            {selectionStats.words} {t("statusbar.words")} · {selectionStats.chars}{" "}
            {t("statusbar.chars")}
          </p>
        )}
        {/* A press on the toolbar must not take the focus from the text: in a
            Chromium WebView a tapped button takes it, the editor blurs and the
            keyboard drops after every formatting tap (found while building W1). */}
        {showEditToolbar && <DockedToolbar aria-label={t("mobile.editToolbar")} className="m-edit-toolbar" onMouseDown={(e) => e.preventDefault()}>
          {/* Insert menu (slash commands) sits FIRST and reads as a ＋ — the
              trailing "/" glyph was unintuitive (maintainer feedback). */}
          <button aria-label={t("mobile.insertMenu")} className="is-primary" onClick={() => run(openSlashMenu)}>
            <Plus size={ICON.head} />
          </button>
          {/* Only in a list (W2): right after "+", where the thumb already is. */}
          {caretInList && (
            <>
              <button aria-label={t("mobile.outdentLine")} data-testid="toolbar-outdent" onClick={() => run((v) => shiftListIndent(v, -1))}>
                <IndentDecrease size={ICON.head} />
              </button>
              <button aria-label={t("mobile.indentLine")} data-testid="toolbar-indent" onClick={() => run((v) => shiftListIndent(v, 1))}>
                <IndentIncrease size={ICON.head} />
              </button>
            </>
          )}
          <button aria-label={t("editor.fmtBold")} onClick={() => run((v) => toggleInlineMark(v, "**"))}>
            <Bold size={ICON.head} />
          </button>
          <button aria-label={t("editor.fmtItalic")} onClick={() => run((v) => toggleInlineMark(v, "*"))}>
            <Italic size={ICON.head} />
          </button>
          <button aria-label={t("editor.fmtStrike")} onClick={() => run((v) => toggleInlineMark(v, "~~"))}>
            <Strikethrough size={ICON.head} />
          </button>
          {/* Over a selection nothing of Plainva floats on the phone (GitHub
              issue 118, Fassung A of 03.12.): the system's own menu stands
              there. What the floating bar offered besides these comes into
              this bar while something is selected. */}
          {selectionRange && (
            <>
              <button aria-label={t("editor.fmtCode")} data-testid="toolbar-code" onClick={() => run((v) => applySelectionFormat(v, "code", () => toast.info(t("editor.fmtMultilineLink"))))}>
                <CodeIcon size={ICON.head} />
              </button>
              <button aria-label={t("editor.fmtHighlight")} data-testid="toolbar-highlight" onClick={() => run((v) => applySelectionFormat(v, "highlight", () => toast.info(t("editor.fmtMultilineLink"))))}>
                <Highlighter size={ICON.head} />
              </button>
              <button aria-label={t("editor.fmtLink")} data-testid="toolbar-link" onClick={() => run((v) => applySelectionFormat(v, "link", () => toast.info(t("editor.fmtMultilineLink"))))}>
                <LinkIcon size={ICON.head} />
              </button>
              {onAskAi && (
                <button aria-label={t("ai.selection.menu")} data-testid="selection-ai" onClick={() => onAskAi()}>
                  <Sparkles size={ICON.head} />
                </button>
              )}
            </>
          )}
          <button aria-label={t("editor.fmtHeading")} onClick={() => run(cycleHeading)}>
            <Heading size={ICON.head} />
          </button>
          <button aria-label={t("editor.slashBulletList")} onClick={() => run((v) => toggleLinePrefix(v, "- "))}>
            <List size={ICON.head} />
          </button>
          <button aria-label={t("editor.slashCheckbox")} onClick={() => run((v) => toggleLinePrefix(v, "- [ ] "))}>
            <CheckSquare size={ICON.head} />
          </button>
          <button aria-label={t("editor.slashQuote")} onClick={() => run((v) => toggleLinePrefix(v, "> "))}>
            <Quote size={ICON.head} />
          </button>
          <button aria-label={t("editor.slashWikiLink")} onClick={() => run(insertWikiLink)}>
            <Link2 size={ICON.head} />
          </button>
          <button aria-label={t("mobile.photoSource")} onClick={insertPhoto}>
            <CameraIcon size={ICON.head} />
          </button>
          <button aria-label={t("common.undo")} onClick={() => run(undo)}>
            <Undo2 size={ICON.head} />
          </button>
          <button aria-label={t("common.redo")} onClick={() => run(redo)}>
            <Redo2 size={ICON.head} />
          </button>
          {/* Fixed at the end, outside the scrolling run (W1, S1): hiding the
              keyboard returns directly to reading view. */}
          <button
            aria-label={editorFocused ? t("mobile.keyboardHide") : t("mobile.keyboardShow")}
            className="m-edit-toolbar-end"
            data-testid="toolbar-keyboard"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const view = sessionRef.current?.view;
              if (!view) return;
              if (editorFocused) {
                view.contentDOM.blur();
                onExitEdit?.();
              } else {
                view.focus();
              }
            }}
          >
            {editorFocused ? <KeyboardOff size={ICON.head} /> : <Keyboard size={ICON.head} />}
          </button>
        </DockedToolbar>}
        </>
      )}

      {/* S5: "what is different" — the same read-only diff the browser shows
          for a conflict copy, so there is one definition of that answer. */}
      {conflict && conflictDiff && (
        <AreaBoundary area="sheet:conflictCompare" size="dialog" exit={{ label: t("common.close"), onExit: () => setConflictDiff(false) }}>
        <ConflictCompareSheet
          vault={vault}
          conflictPath={conflict.copyPath}
          originalPath={path}
          onClose={() => setConflictDiff(false)}
          onResolved={() => setConflictDiff(false)}
        />
        </AreaBoundary>
      )}
      {tableSheet && (
        <div className="m-sheet-backdrop" onClick={() => setTableSheet(null)}>
          <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setTableSheet(null)} />
            <p className="m-sheet-title">{t("editor.slashTable")}</p>
            <Stepper
              label={t("mobile.tableCols")}
              onChange={setTableCols}
              value={tableCols}
            />
            <Stepper
              label={t("mobile.tableRows")}
              onChange={setTableRows}
              value={tableRows}
            />
            <div className="m-btnrow">
              <Button variant="ghost" onClick={() => setTableSheet(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="primary" onClick={insertTable}>
                {t("mobile.insert")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {tableMenu && (
        <AreaBoundary area="sheet:tableMenu" size="dialog" exit={{ label: t("common.close"), onExit: () => setTableMenu(null) }}>
        <TableMenuSheet
          // A cell that already carries a comment offers no second one (V7).
          canComment={canComment && !tableMenu.cellCommented}
          onAction={handleTableAction}
          onClose={() => setTableMenu(null)}
        />
        </AreaBoundary>
      )}

      {emojiPick && (
        <AreaBoundary area="sheet:emoji" size="dialog" exit={{ label: t("common.close"), onExit: () => setEmojiPick(null) }}>
        <Suspense fallback={null}><EmojiPickSheet
          onClose={() => setEmojiPick(null)}
          onPick={handleEmojiPick}
          onRemove={
            emojiPick === "icon"
              ? () => {
                  setEmojiPick(null);
                  applyPlainva((text) => withNoteIcon(text, null, null));
                }
              : undefined
          }
          showRemove={emojiPick === "icon"}
          title={emojiPick === "icon" ? t("docHeader.addIcon") : t("editor.slashEmoji")}
        /></Suspense>
        </AreaBoundary>
      )}

      {colorPick && (
        <AreaBoundary area="sheet:color" size="dialog" exit={{ label: t("common.close"), onExit: () => setColorPick(false) }}>
        <ColorPickSheet
          onClose={() => setColorPick(false)}
          onPick={(hex) => {
            setColorPick(false);
            applyPlainva((text) => withNoteColor(text, hex));
          }}
          onRemove={() => {
            setColorPick(false);
            applyPlainva((text) => withNoteColor(text, null));
          }}
        />
        </AreaBoundary>
      )}

      {dateMention && (
        <div className="m-sheet-backdrop" onClick={() => setDateMention(null)}>
          <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setDateMention(null)} />
            <p className="m-sheet-title">{t("editor.atDatePick")}</p>
            <div className="m-field">
              <TextInput onChange={(e) => setDateValue(e.target.value)} type="date" value={dateValue} />
            </div>
            <div className="m-btnrow">
              <Button variant="ghost" onClick={() => setDateMention(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="primary" onClick={insertMentionDate}>
                {t("mobile.insert")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {templatePick && (
        <AreaBoundary area="sheet:template" size="dialog" exit={{ label: t("common.close"), onExit: () => setTemplatePick(null) }}>
        <TemplatePickSheet
          onClose={() => setTemplatePick(null)}
          onPick={insertTemplate}
          title={t("editor.slashTemplate")}
          vault={vault}
        />
        </AreaBoundary>
      )}

      {basePick && (
        <div className="m-sheet-backdrop" onClick={() => setBasePick(null)}>
          <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setBasePick(null)} />
            <p className="m-sheet-title">{t("editor.slashEmbedBase")}</p>
            {bases.length === 0 ? (
              <p className="m-hint">{t("sidebar.noDatabases")}</p>
            ) : (
              bases.map((b) => (
                <button
                  className="m-row"
                  key={b.path}
                  onClick={() => {
                    const at = basePick.pos;
                    setBasePick(null);
                    embedBaseAt(b.path, at);
                  }}
                >
                  <DatabaseIcon size={ICON.head} />
                  <span className="m-row-txt">
                    <b>{b.title}</b>
                    <span>{b.path}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {blockMenuFrom !== null && (
        <div className="m-sheet-backdrop" onClick={() => setBlockMenuFrom(null)}>
          <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
            <p className="m-sheet-title">{t("block.menuTitle")}</p>
            <p className="m-sectionlabel">{t("block.turnInto")}</p>
            <div className="m-turninto">
              {(
                [
                  ["paragraph", t("block.paragraph")],
                  ["h1", t("block.h1")],
                  ["h2", t("block.h2")],
                  ["h3", t("block.h3")],
                  ["bullet", t("block.bullet")],
                  ["numbered", t("block.numbered")],
                  ["task", t("block.task")],
                  ["quote", t("block.quote")],
                  ["code", t("block.code")],
                ] as Array<[BlockTarget, string]>
              ).map(([target, label]) => (
                <Chip key={target} onClick={() => runBlockAction({ kind: "turn", target })}>
                  {label}
                </Chip>
              ))}
            </div>
            <button className="m-row" onClick={() => runBlockAction({ kind: "move-up" })}>
              <MoveUp size={ICON.ui} />
              <span>{t("block.moveUp")}</span>
            </button>
            <button className="m-row" onClick={() => runBlockAction({ kind: "move-down" })}>
              <MoveDown size={ICON.ui} />
              <span>{t("block.moveDown")}</span>
            </button>
            {/* Folding has existed since #10, but only through a keymap — on a
                phone that means never. It belongs where the block's other
                actions already are (S18). */}
            <button className="m-row" onClick={() => runBlockAction({ kind: "fold" })}>
              <ChevronsDownUp size={ICON.ui} />
              <span>{t("block.fold")}</span>
            </button>
            <button className="m-row" onClick={() => runBlockAction({ kind: "duplicate" })}>
              <Copy size={ICON.ui} />
              <span>{t("block.duplicate")}</span>
            </button>
            {/* Links to this block (F2): the address for other apps, the wiki link for other notes. */}
            <button className="m-row" data-testid="block-copy-link" onClick={() => runLineLink("url")}>
              <Link2 size={ICON.ui} />
              <span>{t("noteLink.copy")}</span>
            </button>
            <button className="m-row" data-testid="block-copy-block-link" onClick={() => runLineLink("wiki")}>
              <Link2 size={ICON.ui} />
              <span>{t("noteLink.copyBlock")}</span>
            </button>
            {/* The app's own "select all" (P5, Build-91 feedback) — the whole
                note, not the lines the platform's callout could reach. */}
            <button
              className="m-row"
              data-testid="block-select-all"
              onClick={() => {
                setBlockMenuFrom(null);
                run((v) => selectAll(v));
              }}
            >
              <TextSelect size={ICON.ui} />
              <span>{t("shortcuts.selectAll")}</span>
            </button>
            <button className="m-row m-danger" onClick={() => runBlockAction({ kind: "delete" })}>
              <Trash2 size={ICON.ui} />
              <span>{t("block.delete")}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Row/column count control of the table sheet (1–10). */
function Stepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="m-row m-row--static">
      <span>{label}</span>
      <span className="m-stepper">
        <IconButton label={`${label} −`} disabled={value <= 1} onClick={() => onChange(value - 1)}>
          <Minus size={ICON.head} />
        </IconButton>
        <span className="m-stepper-num">{value}</span>
        <IconButton label={`${label} +`} disabled={value >= 10} onClick={() => onChange(value + 1)}>
          <Plus size={ICON.head} />
        </IconButton>
      </span>
    </div>
  );
}
