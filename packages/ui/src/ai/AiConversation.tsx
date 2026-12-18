import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, Ban, Check, ChevronDown, ChevronRight, CircleAlert, Eye, FilePlus2, FileText, Globe, GraduationCap, Info, Languages, ListTodo, LoaderCircle, MessageCircleQuestion, MoreHorizontal, PenLine, Pin, Plug, Plus, RotateCcw, Scissors, Send, Signature, Sparkles, Square, Zap } from "lucide-react";
import { addressOrigin, AI_PROFILE_IDS, answerCoverage, checkWebUrl, choiceOnDevice, comparableAddress, hasImages, hasWebTools, knownAddresses, localAnswerer, providerById, runsOnDevice, type ConversationRecord, type AnswerCoverage, type ModelFailure, type RunMcpQuestions, type RunMeta, type RunStop } from "@plainva/core/ai";
import { Banner } from "../components/ui/Banner";
import { Button } from "../components/ui/Button";
import { Chip } from "../components/ui/Chip";
import { EmptyState } from "../components/ui/EmptyState";
import { GrowingField } from "../components/ui/Field";
import { IconButton } from "../components/ui/IconButton";
import { MenuItem, MenuSeparator, MenuSurface } from "../components/ui/Menu";
import { cx } from "../components/ui/cx";
import { ICON } from "../lib/iconSizes";
import { useStableHandler } from "../lib/useStableHandler";
import { toast } from "../services/toastStore";
import { usePendingMore } from "./pendingMore";
import { AiAnswer } from "./AiAnswer";
import { AiCopyButton } from "./AiCopyButton";
import { AiTurnCard } from "./AiTurnCard";
import { AiContextLens } from "./AiContextLens";
import { AiEffectApproval } from "./AiEffectApproval";
import { AiExternalPrompt } from "./AiExternalPrompt";
import { AiMcpQuestion } from "./AiMcpQuestion";
import { AiPicture } from "./AiPicture";
import { AI_TRANSLATE_LANGUAGES, askMessage, runSuggestAction, type AiSuggestAction, type SelectionReader } from "./aiSelectionActions";
import { startableSkills } from "./aiSkills";
import { AiSendOverview } from "./AiSendOverview";
import { AiRunOverview } from "./AiRunOverview";
import { AiRunWrites, useDraftActions } from "./AiWriteCards";
import { openLearnSurface } from "./aiLearn";
import { startAiSkill } from "./aiStart";
import { conversationFailureText, departureNames, failureRecipient, failureSender } from "./aiSettingsModel";
import { aiSetupStep, requestAiSettingsIntent } from "./aiSetup";
import type { AiDress, AiSession } from "./aiSession";
import { externalFailureText, externalOverviewLines, externalPrompts, externalToolLabel, type ExternalPrompt } from "./externalTools";
import type { McpPromptReview } from "./mcpSession";
import { scriptToolLabel } from "./scriptsWorkshop";
import { runAnswered, runIndexIn, transcriptOf, type TranscriptItem } from "./transcript";
import { useTodayKey } from "../hooks/useTodayKey";
import { answerSources, keepUnchanged, nextAnswerKey, SOURCES_SHOWN, stepsLineParts, stepsSummary, turnCards, type AnswerCard, type TranscriptStep, type TurnCard } from "./turnCards";
import { cacheShareText } from "./usageLines";
import { useAiSession, useAiState } from "./useAiSession";

/** From this width the AI tab shows "View context" as a column of its own. */
const TAB_SIDE_MIN_WIDTH = 760;

/**
 * The conversation itself — the one view the companion window, the AI tab,
 * the phone's sheet and its screen all show (plan §19.1). What it says is
 * derived from the session; where it sits is the dress's business.
 *
 * Marking (ADR 0023, Art. 50): every conversation opens with the quiet line
 * naming the model and the provider — in every dress, never a banner to
 * dismiss. Each run ends with one line saying what was sent where.
 */
export interface AiConversationProps {
  dress: AiDress;
  /** The note open in the shell, for the context chip. */
  activeNote: { path: string; title: string } | null;
  onOpenNote: (target: string, kind?: "wiki" | "markdown") => void;
  /**
   * Opens a note this conversation just made — an answer kept as a note (plan
   * P4-6) — by its path. A shell with tabs opens it beside what is open, so
   * neither the conversation nor the user's place is replaced; without it the
   * note opens like any other.
   */
  onOpenCreated?: (path: string) => void;
  /**
   * Opens a web address after the shell asked. `composed`: the model put the
   * address together itself — it stood in none of the user's messages, notes
   * or results (plan KI-Harness P4), and the question says so.
   */
  onOpenUrl: (url: string, composed?: boolean) => void;
  onOpenSettings: () => void;
  /** The shell's note picker; the chosen note is pinned to the conversation. */
  onPickNote?: () => void;
  /** The editor's selection: while there is one, the selection actions are offered (plan P1.5). */
  selection?: SelectionReader;
  /**
   * What the dress shows under an empty conversation besides the invitation —
   * the phone's AI screen lists what waits and the last conversations there
   * (plan KI-Oberflächen K11).
   */
  start?: ReactNode;
  /**
   * Opens the skills and the memory — the last entry of the "Skills" menu of an empty conversation (F71 of release
   * 0.9.0), in every dress: the phone's screen, sheet and note segment lead to its conversations screen on "Skills",
   * the desktop's column, window and tab to the AI tab's skills. One way to them, from the one place skills are started.
   */
  onOpenSkills?: () => void;
}

const STOP_KEYS: Partial<Record<RunStop["kind"], string>> = {
  cancelled: "ai.stopped.cancelled",
  loop: "ai.stopped.loop",
  circuit_breaker: "ai.stopped.circuit",
  max_tokens: "ai.stopped.maxTokens",
  refusal: "ai.stopped.refusal",
};

/** Failures the settings can fix: the notice offers the way there. */
const SETUP_FAILURES = new Set<ModelFailure["kind"]>(["no_key", "invalid_key", "not_found", "unknown_endpoint", "platform_unavailable"]);
/** Nothing was sent because the conversation ran on this device and was to go to a cloud (ADR 0018). */
const isKeptOnDevice = (stop: RunStop): boolean => stop.kind === "failed" && stop.failure.kind === "kept_on_device";
/** Nothing was sent because the device is fully local and the model is not on it (ADR 0030). */
const isLocalOnly = (stop: RunStop): boolean => stop.kind === "failed" && stop.failure.kind === "local_only";
/** A rule that held, not something that went wrong: the notice is no error, and the words come back to the field. */
const isRuleHeld = (stop: RunStop): boolean => isKeptOnDevice(stop) || isLocalOnly(stop);

/** How a provider answers a picture its model cannot read (plan P4-5): it turns the request down. */
const PICTURE_REFUSALS = new Set<ModelFailure["kind"]>(["refused_by_provider", "provider_error"]);

/** Failures after which the same turn may simply go again (B7): nothing else is to be fixed first. */
const SEND_AGAIN_FAILURES = new Set<ModelFailure["kind"]>(["offline", "unreachable", "stream_broken", "rate_limited", "overloaded", "provider_error"]);

/** How long the field waits after a key before its draft is kept (B7). */
const COMPOSER_DRAFT_MS = 400;

/** The words of a question that comes back into a field that may hold words already: after them, not over them. */
export function withReturned(current: string, text: string): string {
  if (!current.trim()) return text;
  return current.includes(text) ? current : `${current}\n\n${text}`;
}

/**
 * The composer's draft (plan Umsetzung 0.9.x, B7): loaded when a conversation opens — `""` stands for one not begun —,
 * kept a moment after each key and when the conversation changes, and a question that went back into the field taken
 * in once. What was typed meanwhile stays first.
 */
function useComposerDraft(
  session: AiSession | null,
  state: ReturnType<typeof useAiState> | null,
  draft: string,
  setDraft: (update: (current: string) => string) => void,
  touchedRef: { current: boolean },
): void {
  const key = state?.active?.id ?? "";
  const ready = Boolean(session && state?.loaded && state.hasVault);
  const epoch = state?.vaultEpoch ?? 0;
  // What the field shows belongs to this conversation once its draft was read: nothing is kept for it before.
  const loadedFor = useRef<string | null>(null);
  // How many Delete alls of the vault there were when the draft was read (M1): one since, and nothing of before is kept.
  const since = useRef(0);
  const latest = useRef({ key, draft });
  // What the field holds now, for the moment a conversation is left (read in an effect's clean-up, never in render).
  useLayoutEffect(() => {
    latest.current = { key, draft };
  });
  useEffect(() => {
    if (!session || !ready) return;
    loadedFor.current = null;
    // Only what the person changes in THIS field is kept by it (B7, review M2): another surface of the same session
    // that shows the same conversation with an empty field does not write its emptiness over the words.
    touchedRef.current = false;
    let live = true;
    const own = `${epoch}:${key}`;
    void session.composerDraft(key).then((kept) => {
      if (!live) return;
      loadedFor.current = own;
      since.current = session.composerDraftEpoch();
      if (kept?.text) setDraft((current) => (current.trim() ? current : kept.text));
      if (kept && !key) session.restoreStartDrafts(kept);
      const back = session.takeReturned(key);
      if (back) {
        touchedRef.current = true;
        setDraft((current) => withReturned(current, back));
      }
    });
    return () => {
      live = false;
      // Leaving a conversation keeps what its field holds, where the person changed it here; the next one starts from its own.
      if (loadedFor.current === own && touchedRef.current) session.keepComposerDraft(key, latest.current.draft, since.current);
      loadedFor.current = null;
      touchedRef.current = false;
      setDraft(() => "");
    };
  }, [session, ready, key, epoch, setDraft, touchedRef]);
  const returned = state?.returned;
  useEffect(() => {
    if (!session || !returned || returned.conversationId !== key || loadedFor.current === null) return;
    const back = session.takeReturned(key);
    if (back) {
      touchedRef.current = true;
      setDraft((current) => withReturned(current, back));
    }
  }, [session, returned, key, setDraft, touchedRef]);
  useEffect(() => {
    if (!session || !ready || loadedFor.current !== `${epoch}:${key}` || !touchedRef.current) return;
    const timer = setTimeout(() => session.keepComposerDraft(key, draft, since.current), COMPOSER_DRAFT_MS);
    return () => clearTimeout(timer);
  }, [session, ready, key, epoch, draft, touchedRef]);
}

/**
 * A card that is drawn again only when something it shows changed (review ki-chat-1-turn-1, H1): a key in the field
 * or a word streamed into the run under way leaves every finished card as it stands. `deps` names everything the card
 * reads — its turn, its open parts, the state of its actions, the callbacks of the shell —; `draw` is called only when
 * one of them is another value than before, so whatever `draw` reads must be named in `deps`.
 */
const StableCard = memo(
  function StableCard({ draw }: { deps: readonly unknown[]; draw: () => ReactNode }) {
    return <>{draw()}</>;
  },
  (before, after) => before.deps.length === after.deps.length && before.deps.every((dep, i) => Object.is(dep, after.deps[i])),
);

const NO_SUBSCRIBE = () => () => {};

/**
 * "Keep as a note" at an answer: closed while a run goes. Asks the session only whether one goes, so a finished card is
 * not drawn again for each word of the run under way (H1).
 */
function AiCaptureButton({ label, busy, onCapture }: { label: string; busy: boolean; onCapture: () => void }) {
  const session = useAiSession();
  const running = useSyncExternalStore(session ? session.subscribe : NO_SUBSCRIBE, () => Boolean(session?.getState().live));
  return (
    <IconButton label={label} disabled={busy || running} onClick={onCapture} data-testid="ai-capture">
      <FilePlus2 size={ICON.ui} />
    </IconButton>
  );
}

/** The same value as before where it says the same (`signature`): what depends on it is not drawn again for a copy. */
function useSameAs<T>(value: T, signature: string): T {
  const [kept, setKept] = useState({ value, signature });
  if (kept.signature === signature) return kept.value;
  // Another signature: this value from now on (state adjusted while rendering, as React's docs show for props).
  setKept({ value, signature });
  return value;
}

/** Seconds of silence after which the line of a model on this device says where the thinking happens, and counts. */
export const WORKING_HERE_AFTER = 10;

/** Minutes and seconds, as a stopwatch shows them. */
const stopwatch = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * The line that says a run is under way. A model on this device may read for
 * minutes before its first word (plan KI-Harness P7, ADR 0030): after a few
 * seconds the line says where the thinking happens and counts along. The
 * count is hidden from a screen reader, which would otherwise read a number
 * every second; it hears the line once.
 */
/**
 * The mail is being checked (B7, decision (a)): which of its words the reader shows is measured before the assistant
 * reads it, and a long mail takes a while — said once it takes longer than a moment.
 */
function MailChecking() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 800);
    return () => clearTimeout(timer);
  }, []);
  return shown ? (
    <span className="pv-ai-overview-hint" role="status" data-testid="ai-mail-checking">
      {t("ai.mail.checking")}
    </span>
  ) : null;
}

/** Whether a tool's answer since the last question carries Plainva's finding that a mail was too long to check (review B7-8, S-3: the mark, never a search in the text). */
export function mailTooLongSinceAsked(record: ConversationRecord | null): boolean {
  return mailFindingSinceAsked(record, "too_long_to_check");
}

/** Whether a tool's answer since the last question carries Plainva's finding that the check of a mail failed (review B7-13, rule 4). */
export function mailCheckFailedSinceAsked(record: ConversationRecord | null): boolean {
  return mailFindingSinceAsked(record, "check_failed");
}

/** Whether a tool's answer since the last question carries this finding of Plainva's — by its mark, never by a search in the text. */
function mailFindingSinceAsked(record: ConversationRecord | null, finding: "too_long_to_check" | "check_failed"): boolean {
  if (!record) return false;
  const turns = record.conversation.turns;
  let last = turns.length - 1;
  while (last >= 0 && !(turns[last]!.role === "user" && turns[last]!.parts.some((part) => part.type === "text" && !("context" in part && part.context)))) last--;
  return turns.slice(Math.max(0, last)).some((turn) => turn.parts.some((part) => part.type === "tool_result" && part.finding === finding));
}

export function AiWorkingLine({ here }: { here: boolean }) {
  const { t } = useTranslation();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!here) return;
    // Counted from the clock, not from the ticks: a timer that is throttled or paused (a background window, a laptop
    // that slept) delivers fewer ticks than seconds passed, and a tick count would then show the wrong time.
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [here]);
  const counting = here && seconds >= WORKING_HERE_AFTER;
  return (
    <p className="pv-ai-working" data-testid={counting ? "ai-working-here" : "ai-working"}>
      <LoaderCircle size={ICON.meta} className="pv-ai-spin" aria-hidden="true" />
      {counting ? t("ai.workingHere") : t("ai.working")}
      {counting && <span aria-hidden="true">· {stopwatch(seconds)}</span>}
    </p>
  );
}

/**
 * The folder whose rule lets a change of the note at `path` go without asking (plan "KI direkt schreiben", W3), asked
 * of the vault's rules; null for none, and while it is asked.
 */
function useDirectFolder(session: AiSession | null, path: string | null): string | null {
  const [found, setFound] = useState<{ path: string; folder: string | null } | null>(null);
  useEffect(() => {
    if (!path || !session) return;
    let alive = true;
    void session.directFolder(path).then((folder) => {
      if (alive) setFound({ path, folder });
    });
    return () => {
      alive = false;
    };
  }, [session, path]);
  return found && found.path === path ? found.folder : null;
}

/**
 * Whether a folder of the vault lets changes go without asking (F71 of release 0.9.0); null while it is asked — the
 * marking line then says nothing about changes rather than more protection than is known.
 */
function useHasDirectFolders(session: AiSession | null, key: string): boolean | null {
  const [found, setFound] = useState<{ key: string; direct: boolean } | null>(null);
  useEffect(() => {
    if (!session) return;
    let alive = true;
    void session.hasDirectFolders().then((direct) => {
      if (alive) setFound({ key, direct });
    });
    return () => {
      alive = false;
    };
  }, [session, key]);
  return found?.key === key ? found.direct : null;
}

export function AiConversation(props: AiConversationProps) {
  const { dress, activeNote, selection, start } = props;
  // The shell's callbacks, steady across its renders (review ki-chat-1-turn-2, F1): a shell passes arrows made anew
  // each time it draws, and a card that names them would be drawn again with it. Each calls the shell's latest one;
  // an optional one stays absent where the shell gives none, as what it offers depends on it.
  const onOpenNote = useStableHandler((...args: Parameters<AiConversationProps["onOpenNote"]>) => props.onOpenNote(...args));
  const onOpenUrl = useStableHandler((...args: Parameters<AiConversationProps["onOpenUrl"]>) => props.onOpenUrl(...args));
  const onOpenSettings = useStableHandler(() => props.onOpenSettings());
  const openCreated = useStableHandler((path: string) => props.onOpenCreated?.(path));
  const onOpenCreated = props.onOpenCreated ? openCreated : undefined;
  const pickNote = useStableHandler(() => props.onPickNote?.());
  const onPickNote = props.onPickNote ? pickNote : undefined;
  const openSkills = useStableHandler(() => props.onOpenSkills?.());
  const onOpenSkills = props.onOpenSkills ? openSkills : undefined;
  const { t, i18n } = useTranslation();
  const session = useAiSession();
  const state = useAiState();
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  /** The run whose send overview is open under its line. */
  const [openRun, setOpenRun] = useState<string | null>(null);
  /** The run whose answer is being kept as a note right now. */
  const [capturing, setCapturing] = useState<number | null>(null);
  const modelButton = useRef<HTMLButtonElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const touch = dress === "sheet" || dress === "screen";
  /** "View context" over the thread (every dress but a wide tab, which keeps it as a column). */
  const [lensOpen, setLensOpen] = useState(false);
  // A callback ref: the root appears only once the session has loaded.
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!rootEl || dress !== "tab" || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWide((entry?.contentRect.width ?? 0) >= TAB_SIDE_MIN_WIDTH));
    observer.observe(rootEl);
    return () => observer.disconnect();
  }, [rootEl, dress]);
  const side = dress === "tab" && wide;
  // A selection in the editor offers the selection actions (plan P1.5). Polled, cheaply: the reader copies only the selected text.
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    if (!selection) return;
    const tick = () => setHasSelection(selection.has());
    tick();
    const timer = setInterval(tick, 1500);
    return () => clearInterval(timer);
  }, [selection]);
  const [translateOpen, setTranslateOpen] = useState(false);
  const translateAnchor = useRef<HTMLSpanElement>(null);
  /** A prompt of a foreign server the user chose (plan P4.5): its values are asked for, or its text waits to be read. */
  const [extPrompt, setExtPrompt] = useState<{ prompt: ExternalPrompt; review: McpPromptReview | null } | null>(null);
  const [extBusy, setExtBusy] = useState(false);
  /** The run whose "…" menu is open under its answer (plan KI-Oberflächen K8). */
  const [runMenu, setRunMenu] = useState<string | null>(null);
  const runMenuAnchor = useRef<HTMLSpanElement>(null);
  const [allSkillsOpen, setAllSkillsOpen] = useState(false);
  const allSkillsAnchor = useRef<HTMLSpanElement>(null);
  /** The notice whose provider's words are shown (plan K10): a new notice starts folded again. */
  const [noticeDetailsFor, setNoticeDetailsFor] = useState<unknown>(null);

  const active = state?.active ?? null;
  // The turn a run under way answers, until its record is stored: a turn sent again (B7) keeps its failed run's card
  // empty, and what the new run writes stands under the new run's card from its first step (review
  // ki-gespraech-p1-nachzug-3, F1).
  const underWay = state?.live && !state.live.stored && state.live.conversationId === active?.id ? (state.live.userTurn ?? null) : null;
  // The calls of the run under way as it will start them and as it started them: a step that has not answered is named
  // as its run names it (review ki-gespraech-p1-nachzug-4, b).
  const ownLive = state?.live && state.live.conversationId === active?.id ? state.live : null;
  const named = ownLive?.named;
  const tools = ownLive?.tools;
  const started = useMemo(() => (tools ? [...(named ?? []), ...tools] : null), [named, tools]);
  const items = useMemo(() => (active ? transcriptOf(active, { ...(underWay === null ? {} : { underWay }), ...(started ? { started } : {}) }) : []), [active, underWay, started]);
  // The transcript as cards: each message of the user's, each run's answer (plan KI-Gespräch, package 1).
  // Each card that says the same as at the last drawing stays the object it was, and is not drawn again (H1).
  const freshCards = useMemo(() => turnCards(items), [items]);
  const [drawnCards, setDrawnCards] = useState<readonly TurnCard[]>([]);
  const cards = useMemo(() => keepUnchanged(freshCards, drawnCards), [freshCards, drawnCards]);
  // The cards drawn now are what the next drawing compares with; the same list again changes nothing.
  if (cards !== drawnCards) setDrawnCards(cards);
  // The run under way before it wrote anything of its own: its card stands at once, under the key and in the place of
  // the card it becomes, so it stays one element when its first words come (review ki-gespraech-p1-nachzug-1, B1).
  const lastCard = cards.length ? cards[cards.length - 1]! : null;
  // Not once the run's own record is stored: its card is closed then, and a second, empty card would stand for a moment
  // until the run lets go of the screen (review ki-gespraech-p1-nachzug-2, N4).
  const liveRun = state?.live ?? null;
  const stored = liveRun?.stored === true;
  const ahead = liveRun !== null && !stored && (lastCard === null || lastCard.kind === "user" || lastCard.run !== null);
  const aheadKey = ahead ? nextAnswerKey(cards) : null;
  // Today on the calendar, from the one store every view shares (one timer, re-checked when the window comes back): a
  // held card that says "10:42" says the day as well once its day is over (review ki-gespraech-p1-nachzug-1, B2).
  const today = useTodayKey();
  const aheadCard = useMemo<AnswerCard | null>(() => (aheadKey === null ? null : { kind: "answer", key: aheadKey, steps: [], answers: [], run: null, runKey: null, at: null }), [aheadKey]);
  // The conversation's last run: in its "More" stands the way to learn from the whole of it (plan P6-2, mockup M7).
  const lastRunKey = useMemo(() => {
    for (let index = items.length - 1; index >= 0; index--) if (items[index]!.kind === "run") return items[index]!.key;
    return null;
  }, [items]);
  /** The cards whose steps line is open, and those whose sources are all shown. */
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(() => new Set());
  const [openSources, setOpenSources] = useState<ReadonlySet<string>>(() => new Set());
  // What is open belongs to its conversation: every conversation's first answer is "cu0", so a card's key alone would
  // carry an open steps line into the next conversation opened (review ki-gespraech-p1-nachzug-2, N3).
  const openKey = (key: string) => `${active?.id ?? ""}\u0000${key}`;
  // What was open in a conversation that is gone — deleted, or of another vault — goes with it (review
  // ki-gespraech-p1-nachzug-3, F4): the open conversation and those in the list keep theirs.
  const summaries = state?.summaries;
  const activeId = active?.id;
  useEffect(() => {
    const kept = new Set([...(summaries ?? []).map((summary) => summary.id), activeId ?? ""]);
    const prune = (open: ReadonlySet<string>) => {
      const left = [...open].filter((key) => kept.has(key.slice(0, key.indexOf("\u0000"))));
      return left.length === open.size ? open : new Set(left);
    };
    setOpenSteps(prune);
    setOpenSources(prune);
  }, [summaries, activeId]);
  // The addresses that stood in front of the model: a link to any other one, the model composed itself (plan P4).
  const knownNow = useMemo(() => (active ? knownAddresses(active.conversation) : null), [active]);
  // Kept while it says the same: a card that shows a link is drawn again only when what counts as known changed (H1).
  const known = useSameAs(knownNow, knownNow ? `${[...knownNow.user].join("\n")}\u0000${[...knownNow.source].join("\n")}` : "");
  // A page a run already asked for went out with the user's leave: a link to that very address tells nothing new.
  const requestedNow = useMemo(() => new Set((active?.runs ?? []).flatMap((run) => (run.web?.pages ?? []).map((page) => comparableAddress(page.url) ?? page.url))), [active]);
  const requested = useSameAs(requestedNow, [...requestedNow].join("\n"));
  const number = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const money = useMemo(() => new Intl.NumberFormat(i18n.language, { style: "currency", currency: "USD", maximumFractionDigits: 4 }), [i18n.language]);
  const replayDate = useMemo(() => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }), [i18n.language]);
  /** When the run a replay asks again was asked, in the reader's language. */
  const replayWhen = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : replayDate.format(date);
  };

  // Follow the answer while it streams, the way a reader would scroll. An empty conversation opens at its top (F71 of
  // release 0.9.0): what it shows is read from the top, and its start page arrives after this ran — a jump to the end
  // left it scrolled, its first card cut at the top edge.
  const liveText = state?.live?.text ?? "";
  const streaming = Boolean(state?.live);
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = items.length > 0 || streaming ? el.scrollHeight : 0;
  }, [items.length, streaming, liveText, state?.live?.tools.length, state?.consent, state?.effect, state?.question]);

  // The send overview is answered here: a door outside the conversation relies on the session knowing one is on screen.
  useEffect(() => session?.mountSurface(), [session]);
  // "Create" on a draft makes the thing and opens it, like a note the user made themselves.
  const draftActions = useDraftActions(session, onOpenCreated ?? onOpenNote);

  // The folder rule of the open note ("Change without asking", plan "KI direkt schreiben"): asked before any early return.
  const folderOfNote = useDirectFolder(session ?? null, activeNote?.path ?? null);
  // Asked again with each conversation and each vault: a rule written meanwhile counts from the next one on.
  const directFolders = useHasDirectFolders(session ?? null, `${state?.hasVault ? "vault" : "none"}:${state?.active?.id ?? "new"}`);
  // Each waiting card scrolls inside itself; its foot says when more lies above it (review of M8). Asked before any early return.
  const pendingRef = useRef<HTMLDivElement | null>(null);
  usePendingMore(pendingRef, Boolean(state?.consent || state?.effect || state?.question || extPrompt));
  // The field's draft per conversation, kept on this device (B7), and a question that went back into it.
  const draftTouchedRef = useRef(false);
  useComposerDraft(session ?? null, state ?? null, draft, setDraft, draftTouchedRef);
  if (!session || !state || !state.loaded) return null;

  if (!state.settings.enabled) {
    return (
      <div className={cx("pv-ai", touch && "pv-ai--touch")}>
        <EmptyState icon={<Sparkles size={ICON.empty} />} title={t("ai.empty.offTitle")} action={<Button variant="tonal" onClick={onOpenSettings}>{t("ai.empty.offAction")}</Button>}>
          {t("ai.empty.offBody")}
        </EmptyState>
      </div>
    );
  }

  const choice = session.choice();
  const provider = choice ? providerById(choice.providerId, state.settings.custom) : undefined;
  if (!choice || !provider) {
    return (
      <div className={cx("pv-ai", touch && "pv-ai--touch")}>
        {/* The step that is missing, in the words of the settings (mockup M3): a provider, or — with one there — the model
            new conversations start with. */}
        {aiSetupStep(state) === "model" ? (
          <EmptyState icon={<Sparkles size={ICON.empty} />} title={t("ai.setup.modelTitle")} action={<Button variant="tonal" onClick={onOpenSettings}>{t("ai.empty.setupAction")}</Button>} testId="ai-setup-model-missing">
            {t("ai.setup.modelBody", { profile: t(`ai.profile.${state.settings.defaultProfile}`) })}
          </EmptyState>
        ) : (
          <EmptyState icon={<Sparkles size={ICON.empty} />} title={t("ai.empty.setupTitle")} action={<Button variant="tonal" onClick={onOpenSettings}>{t("ai.empty.setupAction")}</Button>}>
            {/* The phone runs no server of its own (parity decision ai-local-servers): its way without a key is the system's model. */}
            {touch ? t("ai.empty.setupBodyPhone") : t("ai.empty.setupBody")}
          </EmptyState>
        )}
      </div>
    );
  }

  // Fully local (plan P7, ADR 0030): only a model on this device answers. A new conversation without one says what
  // is missing, with the way there; an open one that ran with a provider's model says that it rests.
  const localOnly = state.settings.localOnly;
  const rests = localOnly && !runsOnDevice(provider);
  /** Where a new conversation would start while the device is fully local: one of the user's own choices, or nowhere. */
  const localStart = localOnly ? localAnswerer(state.settings) : null;
  if (rests && !active) {
    return (
      <div className={cx("pv-ai", touch && "pv-ai--touch")} data-testid="ai-local-empty">
        <EmptyState icon={<Sparkles size={ICON.empty} />} title={t("ai.mode.emptyTitle")} action={<Button variant="tonal" onClick={onOpenSettings}>{t("ai.empty.setupAction")}</Button>}>
          {t("ai.mode.emptyBody")}
        </EmptyState>
      </div>
    );
  }

  const live = state.live;
  const running = Boolean(live);
  // A round of this run that is over stands in the transcript already: the live list shows what is still going on.
  const settled = new Set(items.flatMap((item) => (item.kind === "steps" ? item.steps.filter((step) => step.state !== "open").map((step) => step.id) : [])));
  // The call that waits for the user's answer has not started: its question stands for it, not a step that claims to run.
  const liveTools = (live?.tools ?? []).filter((tool) => tool.id !== state.effect?.id && !settled.has(tool.id));
  const pins = state.active?.pins ?? state.draftPins;
  const showActive = Boolean(activeNote) && !pins.includes(activeNote!.path);

  const consent = state.consent;
  const effect = state.effect;
  // A foreign server's question to the user (plan P9-4a): while it stands, nothing else is asked or sent.
  const question = state.question;
  // The internet (plan P4): what a new conversation could do on it, and whether the open one carries it.
  const webOffer = session.webOffer();
  // While the device is fully local the internet rests, also for a conversation that was started with it.
  const withWeb = active ? hasWebTools(active.conversation.tools) && state.web.enabled && !localOnly : state.draftWeb && Boolean(webOffer);
  const toggleWeb = () => {
    // Decided when a conversation starts: an open one may already carry notes that must never meet the internet.
    if (active) toast.info(t("ai.web.fixed"));
    else session.setDraftWeb(!state.draftWeb);
  };
  // The writing style (plan P9-3): offered where the user keeps one on this device; chosen per conversation, fixed from
  // its first message like the internet — the system prompt carries it.
  const styleFeatures = active ? (active.instructions?.style?.features ?? 0) : state.style.features.length;
  const withStyle = active ? styleFeatures > 0 : state.draftStyle && styleFeatures > 0;
  const toggleStyle = () => {
    if (active) toast.info(t("ai.style.fixed"));
    else session.setDraftStyle(!state.draftStyle);
  };
  // "Apply directly" (plan "KI direkt schreiben", W2): offered where this shell can write directly and the conversation
  // carries the writing tools; switched per conversation, also while it goes on. Where the open note's folder lets
  // changes go without asking, the chip says so — that holds there whether it is on or not.
  const directOffer = session.directOffer();
  const directOn = directOffer && (active ? state.directChats.includes(active.id) : state.draftDirect);
  const directFolder = directOffer ? folderOfNote : null;
  const toggleDirect = () => session.setDirect(!directOn);
  /** Takes back what a run changed directly — one note, or all of them —, and says what became of each. */
  const undoDirect = async (runIndex: number, path?: string) => {
    const report = await session.undoDirect(runIndex, path);
    if (report.undone.length) toast.success(t("ai.direct.undoneToast", { count: report.undone.length }));
    const name = (note: string) => note.slice(note.lastIndexOf("/") + 1).replace(/\.md$/i, "");
    for (const note of report.changed) toast.info(t("ai.direct.changedSince", { name: name(note) }), { label: t("ai.direct.compare"), run: () => session.showVersions(note) });
    for (const note of report.failed) toast.error(t("ai.direct.undoFailed", { name: name(note) }));
  };
  /** An address the model put together itself: it stood nowhere before the model wrote it. */
  const composed = (url: string) => (known ? addressOrigin(url, known) === "model" && !requested.has(comparableAddress(url) ?? "") : false);
  const urlNote = (url: string) => (composed(url) ? t("ai.linkBuilt") : null);
  const openAnswerUrl = (url: string) => onOpenUrl(url, composed(url));
  const hostOf = (url: string) => {
    const checked = checkWebUrl(url);
    return checked.ok ? checked.target.host : url;
  };
  /** A suggest action on the editor's selection: the answer lands in the note as a suggestion round. */
  const suggest = (action: AiSuggestAction, language?: string) => {
    const range = selection?.range();
    if (!range) {
      setHasSelection(false);
      return;
    }
    void runSuggestAction(session, t, { action, range, ...(language ? { language } : {}) });
  };
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([i18n.language], { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const canCapture = session.canCapture();
  /** "Keep as a note": the answer of one run goes into the vault, and the new note opens. */
  const capture = (userTurn: number) => {
    setCapturing(userTurn);
    void session
      .captureAnswer(userTurn)
      .then((outcome) => {
        if (outcome.kind === "captured") {
          // A note made from notes with a privacy rule carries that rule: said once, here, so it is no surprise later.
          toast.success(outcome.inherited?.length ? t("ai.capture.doneInherited", { name: outcome.title }) : t("ai.capture.done", { name: outcome.title }));
          (onOpenCreated ?? onOpenNote)(outcome.path);
        } else if (outcome.reason === "failed") {
          toast.error(t("ai.capture.failed", { reason: outcome.message ?? "" }));
        }
      })
      .finally(() => setCapturing(null));
  };
  // A routine runs beside this conversation (plan P8): one run at a time holds, so a message waits until it is done.
  const routine = state.routines.running;
  const ready = state.routines.ready;
  const send = () => {
    const text = draft.trim();
    if (!text || running || routine || consent || effect || question || !state.hasVault || rests) return;
    setDraft("");
    // Sent: its draft goes with it. Should nothing leave the device after all, the session puts the question back (B7).
    session.clearComposerDraft(state.active?.id ?? "");
    // Nothing sent because the overview was cancelled: the words come back to the field.
    void session.send(text).then((stop) => {
      if (stop === null) setDraft((current) => withReturned(current, text));
    });
  };
  // A conversation that ran on this device does not go to a cloud (ADR 0018): the way on is a new one, with the model that was chosen.
  const startAnew = () => {
    const chosen = session.choice();
    session.newConversation();
    if (chosen) void session.setChoice(chosen);
  };
  // A conversation that rests while the device is fully local (ADR 0030): the way on is a new one — it starts with the model that answers here.
  const startLocal = () => session.newConversation();
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // A soft keyboard has no Shift+Enter: on touch, Enter stays a line break and the button sends.
    if (!touch && event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  const providerLabel = (id: string) => providerById(id, state.settings.custom)?.label ?? id;
  const runLine = (run: RunMeta, coverage: AnswerCoverage | null) => {
    const tokens = run.usage.inputTokens + run.usage.cacheReadTokens + run.usage.cacheWriteTokens + run.usage.outputTokens;
    const parts = [t("ai.sentLine", { provider: providerLabel(run.providerId), count: run.sent.length, tokens: number.format(tokens) })];
    // How much of it came from the provider's cache, where it reports one (plan P9-6).
    const cached = cacheShareText(t, run.usage, number);
    if (cached) parts.push(cached);
    if (run.kept.length) parts.push(t("ai.keptLine", { count: run.kept.length }));
    // The pictures the message brought (plan P4-5).
    const pictures = run.manifest?.sources.filter((source) => source.image).length ?? 0;
    if (pictures) parts.push(t("ai.image.sentLine", { count: pictures }));
    // The entries of the memory that went along (plan P6): how many, never which.
    if (run.manifest?.memory?.entries) parts.push(t("ai.memory.sentLine", { count: run.manifest.memory.entries }));
    // The writing style that went along (plan P9-3): how many features, never which examples.
    if (run.manifest?.style?.features) parts.push(t("ai.style.sentLine", { count: run.manifest.style.features }));
    if (run.web?.pages.length) parts.push(t("ai.web.runPages", { count: run.web.pages.length }));
    if (run.web?.searches.length) parts.push(t("ai.web.runSearches", { count: run.web.searches.length }));
    // What it read of the user's mail (plan P4-4): a number, never a subject.
    if (run.reading?.messages) parts.push(t("ai.reading.messages", { count: run.reading.messages }));
    // What it asked of foreign servers (plan P4.5): how often, never what.
    if (run.mcp?.calls.length) parts.push(t("ai.ext.runCalls", { n: run.mcp.calls.length }));
    if (run.costUsd !== undefined) parts.push(`≈ ${money.format(run.costUsd)}`);
    if (coverage?.level) parts.push(t(`ai.coverage.${coverage.level}`));
    // The check for sources the conversation never had could not be made (review O7, fourth round): said, not taken for "none".
    if (run.unfoundedUnchecked) parts.push(t("ai.unfoundedUnchecked"));
    return parts.join(" · ");
  };
  /** The profile a choice is, by name: the foot's button says it instead of the model, which the marking line names (plan K7). */
  const profileOf = (model: { providerId: string; model: string }) =>
    AI_PROFILE_IDS.find((id) => {
      const profile = state.settings.profiles[id];
      return profile?.providerId === model.providerId && profile.model === model.model;
    });
  // A tool of a foreign server is named by the user's name for the server and the tool's own (plan P4.5); a script by its own name (plan P5.5).
  const toolLabel = (name: string) => externalToolLabel(t, name, state.mcp.servers) ?? scriptToolLabel(t, name) ?? t(`ai.tool.${name}`, { defaultValue: t("ai.tool.unknown") });
  /** How the questions of one call went (plan P9-4a): numbers, never what was asked or answered. */
  const questionsOf = (questions: RunMcpQuestions | undefined): string =>
    questions
      ? [
          questions.answered ? t("ai.ext.questions.answered", { count: questions.answered }) : "",
          questions.declined ? t("ai.ext.questions.declined", { count: questions.declined }) : "",
          questions.cancelled ? t("ai.ext.questions.cancelled", { count: questions.cancelled }) : "",
          questions.refused ? t("ai.ext.questions.refused", { count: questions.refused }) : "",
        ]
          .filter(Boolean)
          .join(", ")
      : "";
  /** What a run asked of foreign servers, as lines: who, what, how it ended — and how its questions to the user went. */
  const externalCallsOf = (run: RunMeta) =>
    (run.mcp?.calls ?? []).map((call) => {
      const line = `${state.mcp.servers.find((server) => server.id === call.server)?.label ?? call.server} · ${call.tool} · ${t(`ai.ext.outcome.${call.outcome}`, { defaultValue: call.outcome })}`;
      const asked = questionsOf(call.questions);
      return asked ? `${line} · ${asked}` : line;
    });
  /** Starts a prompt of a foreign server: at once where its text was approved before, else its text is shown first. */
  const startExternalPrompt = (prompt: ExternalPrompt, args: Record<string, string>) => {
    setExtBusy(true);
    void session
      .startMcpPrompt(prompt.serverId, prompt.name, args)
      .then((result) => {
        if (result.kind === "review") {
          setExtPrompt({ prompt, review: result.review });
          return;
        }
        setExtPrompt(null);
        if (result.kind === "blocked") toast.error(t("ai.ext.prompt.blocked", { server: prompt.server }));
        else if (result.kind === "empty") toast.error(t("ai.ext.prompt.empty"));
        else if (result.kind === "unavailable") toast.error(t("ai.ext.prompt.unavailable"));
        // Stopped on purpose — at a question of the server, by STOP, by leaving the conversation: nothing to say.
        else if (result.kind === "failed") toast.error(externalFailureText(t, result.failure));
      })
      .finally(() => setExtBusy(false));
  };
  /** One tool step as a line: running, done, failed — or not allowed, which is the user's answer and no failure (plan P4). */
  type StepLook = "running" | "open" | "done" | "failed" | "declined";
  const stepIcon = (state: StepLook) =>
    state === "running" ? (
      <LoaderCircle size={ICON.meta} className="pv-ai-spin" aria-hidden="true" />
    ) : state === "failed" ? (
      <CircleAlert size={ICON.meta} aria-hidden="true" />
    ) : state === "declined" ? (
      <Ban size={ICON.meta} aria-hidden="true" />
    ) : (
      <Check size={ICON.meta} aria-hidden="true" />
    );
  // A write the user let go directly (plan "KI direkt schreiben") says what became of it: written at once, or a
  // suggestion or a draft after all — not what the tool is called, which speaks of suggesting and drafting.
  const doneText = (name: string, effect?: "applied" | "fallback") =>
    effect === "applied"
      ? t(`ai.toolDirect.${name}`, { defaultValue: toolLabel(name) })
      : effect === "fallback"
        ? t(/^(propose_edit|set_property)$/.test(name) ? "ai.toolFallback.suggestion" : "ai.toolFallback.draft")
        : toolLabel(name);
  const stepText = (name: string, state: StepLook, effect?: "applied" | "fallback") =>
    state === "running"
      ? t("ai.toolRunning", { tool: toolLabel(name) })
      : state === "failed"
        ? t("ai.toolFailed", { tool: toolLabel(name) })
        : state === "declined"
          ? t("ai.toolDeclined", { tool: toolLabel(name) })
          : doneText(name, effect);

  /**
   * Who answered, for the card's head: the profile by name where the run's model is one, else the model; and the
   * provider too where it is another than the one the marking line names (plan KI-Gespräch, package 1).
   */
  const answeredBy = (model: { providerId: string; model: string }) => {
    const profile = profileOf(model);
    const name = profile ? t(`ai.profile.${profile}`) : model.model;
    return model.providerId === provider.id ? name : `${name} · ${providerLabel(model.providerId)}`;
  };
  const toggleIn = (set: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void, key: string) =>
    set((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  /** The steps of a card as the list they always were — shown when the steps line is opened. */
  const stepsList = (steps: { id: string; name: string; state: StepLook; effect?: "applied" | "fallback" }[], id: string) => (
    <ul className="pv-ai-steps" id={id}>
      {steps.map((step) => (
        <li key={step.id} className={cx("pv-ai-step", step.state === "failed" && "pv-ai-step--failed", step.state === "declined" && "pv-ai-step--declined", step.state === "running" && "pv-ai-step--open")}>
          {stepIcon(step.state)}
          <span>{stepText(step.name, step.state, step.effect)}</span>
          {step.name === "read_mail" && step.state === "running" && <MailChecking />}
        </li>
      ))}
    </ul>
  );
  /** The user's own message: a card on the accent pair with "You" and the time, the pinned notes as chips in it. */
  const userCard = (item: Extract<TranscriptItem, { kind: "user" }>) => {
    return (
      <AiTurnCard key={item.key} voice="user" name={t("ai.turn.you")} at={item.at ?? null} testId="ai-user-card">
        {item.context.length > 0 && (
          <div className="pv-ai-ctxline">
            {item.context.map((path) => (
              <span key={path} className="pv-ai-ctxchip">
                <FileText size={ICON.meta} aria-hidden="true" />
                {path.replace(/^.*\//, "").replace(/\.md$/i, "")}
              </span>
            ))}
          </div>
        )}
        {/* The pictures the message carried (plan P4-5), as they went. */}
        {item.images?.map((picture, i) => (
          <figure key={i} className="pv-ai-figure">
            <AiPicture picture={picture} alt={picture.name} />
            <figcaption>
              {picture.name}
              {/* Left out when the turn went again (B7): the picture stays in the conversation, it did not go. */}
              {item.imagesNotSent && (
                <span className="pv-ai-overview-hint" data-testid="ai-image-not-sent">
                  {" · "}
                  {t("ai.image.notSent")}
                </span>
              )}
            </figcaption>
          </figure>
        ))}
        {item.text && <div className="pv-ai-usertext">{item.text}</div>}
      </AiTurnCard>
    );
  };
  /**
   * An answer: one card with a head (Plainva AI, who answered, when), the steps in one line that opens to the list, the
   * answer's words, what the run laid down, and a foot with the sources as chips and the actions as icons (plan
   * KI-Gespräch, package 1). The card of the run under way shows the step that runs and the words as they come.
   */
  const answerCard = (card: AnswerCard | null, liveCard: boolean) => {
    const key = card?.key ?? "live";
    const run = card?.run ?? null;
    // A step that is still running is the live run's to show: listed from the transcript too, it would stand twice.
    const settledSteps = (card?.steps ?? []).filter((step) => step.state !== "open" || !live?.tools.some((tool) => tool.id === step.id));
    const steps: { id: string; name: string; state: StepLook; effect?: "applied" | "fallback" }[] = [...settledSteps, ...(liveCard ? liveTools : [])];
    const runningStep = liveCard ? liveTools.find((tool) => tool.state === "running") : undefined;
    const stepsOpen = openSteps.has(openKey(key));
    const listId = `pv-ai-steps-${key}`;
    // What the line counts: every step that ended, the live run's too; the one that runs is said by name instead.
    const ended: TranscriptStep[] = [...settledSteps, ...(liveCard ? liveTools.flatMap((tool) => (tool.state === "running" ? [] : [{ id: tool.id, name: tool.name, state: tool.state }])) : [])];
    const parts = stepsLineParts(stepsSummary(ended, run));
    const answer = card && card.answers.length ? card.answers[card.answers.length - 1]!.text : null;
    // What the card shows of the model's words, every part of it: copied as one (review ki-chat-1-turn-1, rule 8).
    const shownText = card && card.answers.length ? card.answers.map((part) => part.text).join("\n\n") : null;
    // While the run is under way the line names its step — the one that runs, else the last one that ended —, never a
    // count the run has not finished (rule 5); counted once the run is over.
    const lastStep = liveCard && !runningStep ? steps[steps.length - 1] : undefined;
    // An answer given at the run's limit carries the same actions as any answer.
    const answered = run ? (active ? runAnswered(active, run) : run.stop === "answered") : false;
    const manifest = run?.manifest;
    const by = run ? answeredBy(run) : answeredBy(choice);
    const runKey = card?.runKey ?? null;
    const open = runKey !== null && openRun === runKey;
    // A picture is no note an answer could cite (plan P4-5): what counts is the text that went.
    const noteSources = manifest ? manifest.sources.filter((s) => !s.image) : [];
    // A warning only where the answer names a note as its source that the conversation never had (plan Oberfläche
    // O7, E2): checked once as the run ended, over every text it gave (`RunMeta.unfounded`) — never while drawing.
    const unfounded = run?.unfounded ?? [];
    // Coverage after the answer (plan P2b-5): only where notes went, so a statement could have named one.
    const coverage = run && noteSources.some((s) => s.tier === "evidence" || s.tier === "card") && answer !== null ? answerCoverage(answer) : null;
    // The pages the run read (plan P4), whatever the answer says of them: the app's own list, so no source goes unnamed.
    const pagesRead = (run?.web?.pages ?? []).filter((page) => page.read);
    // Sources of an answer only where there is one (rule 4): a run that wrote nothing rests on nothing.
    const sources = run && shownText !== null ? answerSources(run, card?.steps ?? []) : [];
    const allSources = openSources.has(openKey(key));
    const shownSources = allSources ? sources : sources.slice(0, SOURCES_SHOWN);
    return (
      <AiTurnCard
        key={key}
        voice="answer"
        name={t("ai.turn.assistant")}
        mark={<Sparkles size={ICON.meta} aria-hidden="true" className="pv-ai-cardmark" />}
        by={by}
        at={liveCard ? null : (card?.at ?? null)}
        live={liveCard}
        testId="ai-answer-card"
      >
        {(steps.length > 0 || runningStep) && (
          <Button size="sm" variant="ghost" className="pv-ai-stepsline" aria-expanded={stepsOpen} aria-controls={stepsOpen ? listId : undefined} onClick={() => toggleIn(setOpenSteps, openKey(key))} data-testid="ai-steps-line">
            {runningStep ? <LoaderCircle size={ICON.meta} className="pv-ai-spin" aria-hidden="true" /> : (lastStep ? lastStep.state === "failed" : parts.some((part) => part.key === "ai.turn.steps.failed")) ? <CircleAlert size={ICON.meta} aria-hidden="true" className="pv-ai-stepsline-warn" /> : <Check size={ICON.meta} aria-hidden="true" />}
            <span>{runningStep ? stepText(runningStep.name, "running") : lastStep ? stepText(lastStep.name, lastStep.state, lastStep.effect) : parts.map((part) => t(part.key, { count: part.count })).join(" · ")}</span>
            <ChevronRight size={ICON.meta} aria-hidden="true" className={cx("pv-ai-stepsline-chev", stepsOpen && "is-open")} />
          </Button>
        )}
        {runningStep?.name === "read_mail" && !stepsOpen && <MailChecking />}
        {stepsOpen && stepsList(steps, listId)}
        {card?.answers.map((part) => (
          <AiAnswer key={part.key} text={part.text} onOpenNote={onOpenNote} onOpenUrl={openAnswerUrl} urlNote={urlNote} />
        ))}
        {liveCard &&
          (live?.text ? (
            <AiAnswer text={live.text} onOpenNote={onOpenNote} onOpenUrl={openAnswerUrl} urlNote={urlNote} />
          ) : (
            // While a page or a search waits for its answer, nothing is being thought: the question below is the state.
            !runningStep &&
            !effect &&
            !question &&
            // Each step waits anew: the line of a model on this device starts to count from its first second.
            live && <AiWorkingLine key={live.steps} here={runsOnDevice(provider)} />
          ))}
        {pagesRead.length > 0 && (
          <p className="pv-ai-websources" data-testid="ai-web-sources">
            <span className="pv-ai-websources-label">
              <Globe size={ICON.meta} aria-hidden="true" />
              {t("ai.web.sources")}
            </span>
            {pagesRead.map((page, i) => (
              <a
                key={`${i}:${page.url}`}
                href={page.url}
                className="pv-ai-link"
                onClick={(event) => {
                  event.preventDefault();
                  onOpenUrl(page.url);
                }}
              >
                {page.title ? `${page.title} — ${hostOf(page.url)}` : hostOf(page.url)}
              </a>
            ))}
          </p>
        )}
        {unfounded.length > 0 && (
          <p className="pv-ai-nocite" role="note" data-testid="ai-unfounded">
            {t("ai.unfounded", { count: unfounded.length, notes: unfounded.join(", ") })}
          </p>
        )}
        {/* Where "Send again" of a thread's or a selection's turn laid its answer, or why it stays here only (plan
            ki-erneut-senden-in-den-faden): kept with the run, so it reads the same after a reopening. */}
        {run && (run.delivered || run.undelivered) && (
          <p className="pv-ai-delivery" role="note" data-testid="ai-delivery" data-delivery={run.delivered ?? run.undelivered}>
            {run.delivered ? t(`ai.delivery.${run.delivered}`) : run.undelivered === "unchanged" ? t("ai.selection.unchanged") : t(`ai.delivery.${run.undelivered}`)}
          </p>
        )}
        {/* What the run laid down for the user to decide (plan P5): the notes that carry its proposals, and its drafts. */}
        {run?.writes && (
          <AiRunWrites
            writes={run.writes}
            state={state.drafts}
            canCreate={draftActions.canCreate}
            busy={draftActions.busy || running}
            onOpenNote={onOpenNote}
            onCreate={draftActions.create}
            onDiscard={draftActions.discard}
            taskList={draftActions.taskList}
            touch={touch}
            onUndo={(path) => void undoDirect(runIndexIn(session.getState().active, run), path)}
          />
        )}
        {run && runKey && (
          <footer className="pv-ai-cardfoot">
            {/* What the answer rests on, by name, each opening its note (plan KI-Gespräch, package 1; was the line
                "Based on …" of plan Oberfläche O7, M6). */}
            {sources.length > 0 && (
              <div className="pv-ai-sources" role="group" aria-label={t("ai.turn.sources")} data-testid="ai-sources">
                {shownSources.map((source) => (
                  // Named by its title as it reads (review ki-chat-1-turn-1, rule 9): a voice command saying what it sees reaches it.
                  <Chip key={source.path} size={chipSize} icon={<FileText size={ICON.meta} />} onClick={() => onOpenNote(source.path)} testId="ai-source">
                    {source.title}
                  </Chip>
                ))}
                {/* The rest behind "+N", and back again: named for a screen reader as what it opens (rule 9). */}
                {sources.length > SOURCES_SHOWN && (
                  <Chip
                    size={chipSize}
                    tone="muted"
                    onClick={() => toggleIn(setOpenSources, openKey(key))}
                    expanded={allSources}
                    ariaLabel={`${t("ai.turn.sources")}: ${allSources ? t("ai.overview.lessDetails") : t("ai.groundsMore", { count: sources.length - SOURCES_SHOWN })}`}
                    testId="ai-sources-more"
                  >
                    {allSources ? t("ai.overview.lessDetails") : t("ai.groundsMore", { count: sources.length - SOURCES_SHOWN })}
                  </Chip>
                )}
                {/* The run read more than its record keeps: said at the end of the whole list, in the words of the
                    details, so the chips never look more complete than they are. */}
                {(allSources || sources.length <= SOURCES_SHOWN) && (run.readMore || run.readUnhashed) && (
                  <span className="pv-ai-sources-beyond" data-testid="ai-sources-beyond">
                    {t("ai.snapshot.readBeyond")}
                  </span>
                )}
              </div>
            )}
            {/* What can be done with the answer, as icons at every answer: copy first, keep it as a note, and the rest
                in "More" — the same question to another model, learning from the conversation, the run's details. */}
            <div className="pv-ai-actbar" data-testid="ai-run-actions">
              {shownText !== null && answered && <AiCopyButton text={() => shownText} label={t("ai.copy")} testId="ai-copy" />}
              {/* The answer becomes a note of the vault, with what it rests on (plan P4-6): the user's own step, never the model's. */}
              {canCapture && answered && answer !== null && <AiCaptureButton label={t("ai.capture.action")} busy={capturing !== null} onCapture={() => capture(run.userTurn)} />}
              <span ref={runMenu === runKey ? runMenuAnchor : undefined}>
                <IconButton label={t("common.moreActions")} onClick={() => setRunMenu(runKey)} aria-haspopup="menu" data-testid="ai-run-more">
                  <MoreHorizontal size={ICON.ui} />
                </IconButton>
              </span>
            </div>
            {runMenu === runKey && (
              <MenuSurface open onClose={() => setRunMenu(null)} anchorRef={runMenuAnchor} ariaLabel={t("common.moreActions")}>
                {/* The same question to another model (plan P9-2): it lives in the run's details. */}
                {manifest && active && (
                  <MenuItem icon={<ArrowLeftRight size={ICON.ui} />} onSelect={() => { setRunMenu(null); setOpenRun(runKey); }} data-testid="ai-replay-menu">
                    {t("ai.snapshot.replayAction")}
                  </MenuItem>
                )}
                {/* What this conversation can teach (plan P6-2): the whole of it. */}
                {/* Only under the last answer (mockup KI-Oberflächen M7, kept by plan KI-Gespräch). */}
                {active && answered && runKey === lastRunKey && (
                  <MenuItem icon={<GraduationCap size={ICON.ui} />} disabled={running || state.learning !== null} onSelect={() => { setRunMenu(null); openLearnSurface({ kind: "learn", conversationId: active.id }); }} data-testid="ai-learn-open">
                    {t("ai.learn.action")}
                  </MenuItem>
                )}
                <MenuItem icon={<Info size={ICON.ui} />} active={open} onSelect={() => { setRunMenu(null); setOpenRun(open ? null : runKey); }} data-testid="ai-run-details">
                  {t("ai.details")}
                </MenuItem>
              </MenuSurface>
            )}
            {/* The run's details (plan Oberfläche O7, M6): to whom it went, what it cost and the rest — and, opened, the
                run's snapshot (plan P9-2): versions, tools, result, and the same question to another model. */}
            {open && <p className="pv-ai-runfull" data-testid="ai-run-full">{runLine(run, coverage)}</p>}
            {open && manifest && active && (
              <AiRunOverview
                record={active}
                run={run}
                manifest={manifest}
                onOpenNote={onOpenNote}
                touch={touch}
                coverage={coverage}
                web={run.web ?? null}
                reading={run.reading ?? null}
                onOpenUrl={(url) => onOpenUrl(url)}
                external={externalOverviewLines(t, manifest.more ?? [], state.mcp.servers)}
                externalCalls={externalCallsOf(run)}
              />
            )}
          </footer>
        )}
      </AiTurnCard>
    );
  };

  /**
   * Everything a finished answer card reads (H1): it is drawn again when one of these changes, and only then. A card
   * whose steps still run reads the live run's steps too.
   */
  const answerDeps = (card: AnswerCard): readonly unknown[] => {
    const runKey = card.runKey;
    return [
      card,
      card.steps.some((step) => step.state === "open") ? live?.tools : null,
      openSteps.has(openKey(card.key)),
      openSources.has(openKey(card.key)),
      runKey !== null && openRun === runKey,
      runKey !== null && runMenu === runKey,
      // "Learn" stands in the menu of the last answer only: read where the menu is open.
      runKey !== null && runMenu === runKey ? lastRunKey === runKey : null,
      // Of the conversation's record only what the card reads of it: whether its run answered, and the record itself
      // only while its details are open.
      active?.id,
      card.run && active ? runAnswered(active, card.run) : null,
      runKey !== null && openRun === runKey ? active : null,
      state.settings,
      provider.id,
      // A card without its run's record names the profile chosen now (review ki-chat-1-turn-2, F2).
      card.run ? null : `${choice.providerId}\u0000${choice.model}`,
      capturing !== null,
      // Its time says the day once the day is over (B2).
      today,
      // While a run goes, what a run laid down waits and the menu's "Learn" is closed: read only where the card has them.
      card.run?.writes || (runKey !== null && runMenu === runKey) ? running : null,
      canCapture,
      state.drafts,
      draftActions.busy,
      draftActions.canCreate,
      draftActions.taskList,
      state.learning,
      state.mcp.servers,
      t,
      i18n.language,
      touch,
      onOpenNote,
      onOpenUrl,
      onOpenCreated,
      known,
      requested,
    ];
  };

  /** A question that waits for the user's answer: shown above the composer, the field says why it is closed (plan K9). */
  const waiting = Boolean(consent || effect || question || (extPrompt && !consent && !effect && !question));
  // A server's prompt is this view's own state (`extPrompt`): it stays where it was started, or nobody could answer or cancel it.
  const inputHint = consent || effect || question ? t("ai.pending.answerFirst") : activeNote ? t("ai.placeholderNote", { title: activeNote.title }) : t("ai.placeholder");
  // Larger chips where a thumb taps them (plan K7): at least the touch target of the design language.
  const chipSize = touch ? "md" : "sm";
  const currentProfile = profileOf(choice);
  // The quick start (plan K7): the featured skills as chips, every startable one in the "All skills" menu.
  const allSkills = startableSkills(t, state.skills.entries);
  const featuredSkills = allSkills.filter((skill) => skill.featured);
  const skillsInMenu = [...featuredSkills, ...allSkills.filter((skill) => !skill.featured)];
  const serverPrompts = extPrompt || localOnly ? [] : externalPrompts(state.mcp.servers);
  // The "Skills" button of an empty conversation: its skills to start, and — where the dress leads there — always the
  // way to the skills and the memory themselves, also while no skill can be started (F71 of release 0.9.0).
  const quickStart = items.length === 0 && !live && !consent && state.hasVault && (skillsInMenu.length + serverPrompts.length > 0 || Boolean(onOpenSkills));
  const shownNotice = state.notice && state.notice.conversationId === (state.active?.id ?? state.notice.conversationId) ? state.notice : null;
  const notice = shownNotice?.stop ?? null;
  // Who the try went to (review B7-4, M-R4-1): the notice names that provider, also after the model was switched.
  const triedChoice = shownNotice?.choice ?? choice;
  const tried = providerById(triedChoice.providerId, state.settings.custom) ?? provider;
  // The conversation's last turn, where it may go again in place (B7): the user's own, whose latest run failed.
  const retryable = notice?.kind === "failed" && !shownNotice?.returned ? session.retryable(active) : null;
  // No answer came back (plan §19.4): the notes that match the question best stand in for it.
  const related = notice?.kind === "failed" ? (shownNotice?.related ?? []) : [];
  // A provider that turns a request down says so in its own words; where the conversation carries a picture, a model that reads none is the usual reason.
  const pictureRefused = notice?.kind === "failed" && PICTURE_REFUSALS.has(notice.failure.kind) && Boolean(active && hasImages(active.conversation));
  // A provider's own words stay behind "Details" (plan K10): the line says who refused, the words are there on request.
  const providerWords = notice?.kind === "failed" && (notice.failure.kind === "refused_by_provider" || notice.failure.kind === "provider_error") ? notice.failure.message : "";
  // At its limit a run either answered from what it read or wrote nothing after it: the notice says which (6.12.2026).
  const lastRun = active ? active.runs[active.runs.length - 1] : undefined;
  const limitAnswered = notice?.kind === "limit" && active !== null && active !== undefined && lastRun !== undefined && runAnswered(active, lastRun);
  const noticeText = notice
    ? notice.kind === "failed"
      ? providerWords
        ? t(notice.failure.kind === "refused_by_provider" ? "ai.error.refusedShort" : "ai.error.providerErrorShort", { provider: tried.label })
        : conversationFailureText(t, notice.failure, failureRecipient(tried), triedChoice.model, { returned: shownNotice?.returned === true, images: retryable?.images ?? 0, departedTo: departureNames(t, shownNotice?.departedTo ?? [], { provider: (id) => providerById(id, state.settings.custom)?.label ?? active?.runs.find((run) => run.providerId === id)?.manifest?.providerLabel ?? id, server: (id) => state.mcp.servers.find((server) => server.id === id)?.label ?? id }), locale: i18n.language })
      : // The answer had to leave results out to fit the model's stated window — at a limit, at the window, or results
        // of earlier turns in a later question: it says that it rests on part of what was read, never on all of it
        // (strand ai-window-answer).
        (notice.kind === "limit" || notice.kind === "answered") && notice.window
        ? t("ai.stopped.windowPartial", { model: triedChoice.model, window: notice.window.window, needed: notice.window.needed })
        : notice.kind === "limit"
          ? t(limitAnswered ? "ai.stopped.limitAnswered" : "ai.stopped.limit")
          : STOP_KEYS[notice.kind]
            ? t(STOP_KEYS[notice.kind]!)
            : null
    : null;
  const sender = notice?.kind === "failed" && !isRuleHeld(notice) ? failureSender(notice.failure, failureRecipient(tried)) : null;
  const noticeDetails = shownNotice !== null && noticeDetailsFor === shownNotice;
  /**
   * What a failure offers to do at once (B7): "Leave out the image" where the request was too large with pictures in the
   * turn, "Send again" where the question went back into the field because no connection stood, and "Send again" in
   * place where the request may have arrived. Never while a run is on its way.
   */
  const againAction = (failure: ModelFailure): { label: string; run: () => void; testId: string } | null => {
    if (running) return null;
    if (retryable && retryable.images > 0 && (failure.kind === "too_large" || failure.kind === "context_too_long")) {
      return { label: t("ai.error.leaveOutImage"), run: () => void session.retryLast({ withoutImages: true }), testId: "ai-notice-leave-image" };
    }
    if (shownNotice?.returned && failure.kind === "unreachable") return { label: t("ai.error.sendAgain"), run: send, testId: "ai-notice-send-again" };
    if (retryable && SEND_AGAIN_FAILURES.has(failure.kind)) return { label: t("ai.error.sendAgain"), run: () => void session.retryLast(), testId: "ai-notice-send-again" };
    return null;
  };
  /** The fix of a failure, where it is one dialog: the key of this provider, the model of this profile (plan K10). */
  const fixAction = (failure: ModelFailure): { label: string; run: () => void } | null => {
    if (failure.kind === "no_key" || failure.kind === "invalid_key") {
      return { label: failure.kind === "no_key" ? t("ai.settings.enterKey") : t("ai.error.newKey"), run: () => { requestAiSettingsIntent({ kind: "key", providerId: provider.id }); onOpenSettings(); } };
    }
    if (failure.kind === "not_found") {
      return { label: t("ai.settings.changeModel"), run: () => { requestAiSettingsIntent({ kind: "model", profile: currentProfile ?? state.settings.defaultProfile }); onOpenSettings(); } };
    }
    return null;
  };

  /** What a notice offers to do at once: the fix, sending again, the settings, a new conversation. */
  const noticeActions: ReactNode =
    notice === null ? undefined : notice.kind === "failed" && fixAction(notice.failure) ? (
      <Button size="sm" variant="secondary" onClick={fixAction(notice.failure)!.run} data-testid="ai-notice-fix">
        {fixAction(notice.failure)!.label}
      </Button>
    ) : notice.kind === "failed" && againAction(notice.failure) ? (
      <Button size="sm" variant="secondary" icon={<RotateCcw size={ICON.meta} />} onClick={againAction(notice.failure)!.run} data-testid={againAction(notice.failure)!.testId}>
        {againAction(notice.failure)!.label}
      </Button>
    ) : notice.kind === "failed" && SETUP_FAILURES.has(notice.failure.kind) ? (
      <Button size="sm" variant="secondary" onClick={onOpenSettings}>
        {t("ai.error.openSetup")}
      </Button>
    ) : isKeptOnDevice(notice) ? (
      <Button size="sm" variant="secondary" onClick={startAnew} data-testid="ai-kept-new">
        {t("ai.newConversation")}
      </Button>
    ) : isLocalOnly(notice) && !localStart ? (
      <Button size="sm" variant="secondary" onClick={onOpenSettings} data-testid="ai-local-setup">
        {t("ai.error.openSetup")}
      </Button>
    ) : undefined;
  /** What a notice says: its text, the provider's own words on request, and a picture's hint. */
  const noticeBody = (
    <>
      {noticeText}
      {providerWords && (
        <>
          {" "}
          <Button size="sm" variant="ghost" onClick={() => setNoticeDetailsFor(noticeDetails ? null : shownNotice)} aria-expanded={noticeDetails} data-testid="ai-notice-details">
            {t("ai.details")}
          </Button>
          {noticeDetails && <span className="pv-ai-overview-hint" data-testid="ai-notice-words">{providerWords}</span>}
        </>
      )}
      {/* The provider turned a message with a picture down (plan P4-5): often the model reads none. */}
      {pictureRefused && (
        <span className="pv-ai-overview-hint" data-testid="ai-picture-refused">
          {t("ai.image.refusedHint")}
        </span>
      )}
    </>
  );

  return (
    <div ref={setRootEl} className={cx("pv-ai", touch && "pv-ai--touch", `pv-ai--${dress}`, side && "pv-ai--withside")} data-testid="ai-conversation">
      {/* The quiet line of the mockup (plan KI-Gespräch, package 1): an icon and the words; the wording stays until a
          shorter one is released. */}
      <p className="pv-ai-marking">
        <span className="pv-ai-marking-main">
          <Info size={ICON.meta} aria-hidden="true" />
          {t("ai.marking", { model: choice.model, provider: provider.label })}
        </span>
        {/* A conversation that may use the internet says so for as long as it is open (plan P4). */}
        {active && withWeb && (
          <span className="pv-ai-marking-web" data-testid="ai-web-marking">
            {t("ai.web.marking")}
          </span>
        )}
        {/* And one that carries the user's writing style (plan P9-3): what it writes is the model's draft all the same. */}
        {active && withStyle && (
          <span className="pv-ai-marking-web" data-testid="ai-style-marking">
            {t("ai.style.marking", { count: styleFeatures })}
          </span>
        )}
        {/* "Apply directly" (plan "KI direkt schreiben"): said for as long as it is on, before the first message too —
            and what happens to a change while it is off, in the same place (F71 of release 0.9.0): one sentence about
            changes, the one that holds, never a second one in the conversation that contradicts it. It never claims
            more protection than the run gives: a run decides per note it writes, so where any folder of the vault lets
            changes go without asking, the sentence says so. Where nothing is proposed at all (an encrypted workspace,
            a conversation without writing tools) it says nothing. */}
        {directOn ? (
          <span className="pv-ai-marking-web" data-testid="ai-direct-marking">
            {t("ai.direct.marking")}
          </span>
        ) : (
          directOffer &&
          directFolders !== null && (
            <span className="pv-ai-marking-web" data-testid="ai-direct-off-marking">
              {directFolders ? t("ai.direct.markingOffFolders") : t("ai.direct.markingOff")}
            </span>
          )
        )}
        {/* Fully local (plan P7): said for as long as it holds, wherever a conversation is shown. */}
        {localOnly && !rests && (
          <span className="pv-ai-marking-web" data-testid="ai-local-marking">
            {t("ai.mode.marking")}
          </span>
        )}
      </p>

      {lensOpen && !side ? (
        <div className="pv-ai-thread">
          <AiContextLens
            question={draft}
            onClose={() => setLensOpen(false)}
            onOpenNote={onOpenNote}
            onSend={draft.trim() && !running && !consent && state.hasVault ? () => {
              setLensOpen(false);
              send();
            } : undefined}
            touch={touch}
          />
        </div>
      ) : (
      <div className="pv-ai-thread" ref={threadRef} aria-busy={running}>
        {/* A replay says where it comes from (plan P9-2): the question of which conversation, when and on which model — and how many of its notes changed since. */}
        {active?.replayOf && (
          <Banner
            kind="info"
            rounded
            icon={ArrowLeftRight}
            testId="ai-replay-head"
            actions={
              <Button size="sm" variant="ghost" onClick={() => void session.open(active.replayOf!.conversationId)} data-testid="ai-replay-original">
                {t("ai.replay.open")}
              </Button>
            }
          >
            {t("ai.replay.head", { title: active.replayOf.title, model: active.replayOf.model, when: replayWhen(active.replayOf.at) })}
            {active.replayOf.changed > 0 ? ` ${t("ai.replay.headChanged", { count: active.replayOf.changed })}` : ""}
          </Banner>
        )}
        {[...cards.map((card, n) => {
          if (card.kind === "user") return <StableCard key={card.key} deps={[card.item, t, i18n.language, today]} draw={() => userCard(card.item)} />;
          // The card of the run under way changes with each word: drawn as it comes, never held. It is a StableCard
          // too, so the card stays the same element when its run ends and a focus in it stays (review
          // ki-chat-1-turn-2, F3); the run under way and the questions that stand for its steps are in its deps, so each
          // word draws it.
          if (Boolean(live) && n === cards.length - 1 && card.run === null) return <StableCard key={card.key} deps={[live, effect, question, ...answerDeps(card)]} draw={() => answerCard(card, true)} />;
          // A run that ended without an answer, wrote nothing and took no step has no answer to show (rule 4): its notice
          // says what became of it. One that answered with nothing keeps its card — nothing else would say it ran.
          if (card.run && card.run.stop !== "answered" && card.answers.length === 0 && card.steps.length === 0) return null;
          return <StableCard key={card.key} deps={answerDeps(card)} draw={() => answerCard(card, false)} />;
        }),
        // The run under way before it wrote anything of its own: in the same list as the cards, so React keeps it (B1).
        live && aheadCard ? <StableCard key={aheadCard.key} deps={[live, effect, question, ...answerDeps(aheadCard)]} draw={() => answerCard(aheadCard, true)} /> : null]}
        {/* A mail too long to check which of its words the reader shows was not read (B7, decision (a)): said here, where the question was asked. */}
        {!live && mailTooLongSinceAsked(active) && (
          <p className="pv-ai-overview-hint" role="status" data-testid="ai-mail-too-long">
            {t("ai.mail.tooLongToCheck")}
          </p>
        )}
        {/* The check of a mail failed (review B7-13, rule 4): the assistant read none of it, and it is said as a failure of the check. */}
        {!live && mailCheckFailedSinceAsked(active) && (
          <p className="pv-ai-overview-hint" role="status" data-testid="ai-mail-check-failed">
            {t("ai.mail.checkFailed")}
          </p>
        )}
        {/* A skill reads its instructions before anything goes (Befunde 06.11., B6): the conversation says it is on its way. */}
        {state.preparing && !live && (
          <p className="pv-ai-working" role="status" data-testid="ai-preparing">
            <LoaderCircle size={ICON.meta} className="pv-ai-spin" aria-hidden="true" />
            {t("ai.preparingSkill")}
          </p>
        )}
        {/* An open conversation whose model is not on this device, while the device is fully local (plan P7): said
            before anyone types — no conversation changes its model silently. */}
        {rests && active && (
          <Banner
            kind="info"
            rounded
            actions={
              localStart ? (
                <Button size="sm" variant="secondary" onClick={startLocal} data-testid="ai-local-new">
                  {t("ai.newConversation")}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={onOpenSettings} data-testid="ai-local-setup">
                  {t("ai.error.openSetup")}
                </Button>
              )
            }
          >
            <span data-testid="ai-local-rests">{t("ai.mode.conversationRests", { model: choice.model, provider: provider.label })}</span>
          </Banner>
        )}
        {noticeText && !(rests && active && isLocalOnly(notice!)) && (notice!.kind === "failed" && !isRuleHeld(notice!) ? (
          // A failure is a card of the conversation with who failed in its head, and what can be done at once
          // (plan KI-Gespräch, package 1; B7: failures by class, "Send again").
          <AiTurnCard
            voice="error"
            mark={<CircleAlert size={ICON.meta} aria-hidden="true" />}
            name={sender ? <span className="pv-ai-sender" data-testid="ai-notice-sender">{t(`ai.error.sender.${sender}`)}</span> : null}
            testId="ai-error-card"
          >
            <div className="pv-ai-errtext">{noticeBody}</div>
            {noticeActions && <div className="pv-ai-erractions">{noticeActions}</div>}
          </AiTurnCard>
        ) : (
          <Banner
            // A conversation that stays on this device, a device that is fully local: a rule that held, not something that went wrong.
            kind="info"
            rounded
            actions={noticeActions}
          >
            {noticeBody}
          </Banner>
        ))}
        {related.length > 0 && (
          <section className="pv-ai-overview" aria-label={t("ai.offline.title")} data-testid="ai-related-notes">
            <span className="pv-ai-overview-hint">{t("ai.offline.title")}</span>
            <ul className="pv-ai-overview-sources">
              {related.map((note) => (
                <li key={note.path}>
                  <Button size="sm" variant="ghost" className="pv-ai-overview-note" onClick={() => onOpenNote(note.path)}>
                    {note.title}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!state.hasVault && <p className="pv-ai-overview-hint">{t("ai.empty.noVault")}</p>}
        {/* A routine runs beside this conversation (plan P8, ADR 0033): it only reads and asks nothing — said here,
            with STOP, because a message typed now would wait for it. */}
        {routine && (
          <Banner
            kind="info"
            rounded
            actions={
              <Button size="sm" variant="secondary" onClick={() => session.stop()} data-testid="ai-routine-stop">
                {t("ai.stop")}
              </Button>
            }
          >
            <span data-testid="ai-routine-running">{routine.log ? t("ai.routines.log.running", { name: routine.name }) : t("ai.routines.running", { name: routine.name })}</span>
          </Banner>
        )}
        {/* The note a routine left while the app was open: said once, with the way to it. */}
        {ready && !routine && (
          <Banner
            kind="success"
            rounded
            actions={
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onOpenNote(ready.note);
                    session.dismissRoutineReady();
                  }}
                  data-testid="ai-routine-open"
                >
                  {t("ai.routines.openNote")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => session.dismissRoutineReady()} data-testid="ai-routine-dismiss">
                  {t("common.close")}
                </Button>
              </>
            }
          >
            <span data-testid="ai-routine-ready">{t("ai.routines.ready", { name: ready.name })}</span>
          </Banner>
        )}
        {/* The greeting of an empty conversation, to the left like everything around it (F71 of release 0.9.0) — only
            where nothing else stands there: a start page that lists what waits says enough. Both come after what the
            person has to know now — a failure before the first answer, a skill on its way, a routine's notice —, which
            stands at the top of an empty conversation and is never pushed below a tall start page. */}
        {items.length === 0 && !live && !start && (
          <EmptyState className="pv-ai-hello" title={t("ai.empty.startTitle")} testId="ai-hello">
            {activeNote ? t("ai.empty.startBody") : t("ai.empty.startBodyVault")}
          </EmptyState>
        )}
        {/* What the dress adds to an empty conversation (plan K11): the phone lists what waits and the last conversations. */}
        {items.length === 0 && !live && start}
      </div>
      )}

      {/* A question that waits stands above the composer, never scrolled away (plan KI-Oberflächen K9) — in every dress,
          the dock too, which has the column's full height since plan Oberfläche O7. */}
      {waiting ? (
        <div className="pv-ai-pending" data-testid="ai-pending" ref={pendingRef}>
        {consent && (
          <AiSendOverview
            manifest={consent.manifest}
            growth={consent.growth}
            images={consent.images}
            blind={consent.blind}
            external={externalOverviewLines(t, consent.manifest.more ?? [], state.mcp.servers)}
            onSend={() => session.answerConsent(true)}
            onCancel={() => session.answerConsent(false)}
            onLeaveOut={(path) => session.leaveOutOfConsent(path)}
            onRedact={(path) => session.redactInConsent(path)}
            onOpenNote={onOpenNote}
            everyRequest={{ value: state.settings.confirmEveryRequest, onChange: (value) => void session.updateSettings((s) => ({ ...s, confirmEveryRequest: value })) }}
            touch={touch}
            {...(directOn ? { direct: "chat" as const } : {})}
          />
        )}
        {/* One page or one search waits for an answer (plan P4): asked where the send overview is asked. */}
        {effect && <AiEffectApproval request={effect} onAnswer={(answer) => session.answerEffect(answer)} touch={touch} />}
        {/* A foreign server asks the user something during a call or before a prompt (plan P9-4a): Plainva's card, the server's words quoted in it. */}
        {question && <AiMcpQuestion request={question} onAnswer={(answer) => session.answerQuestion(question.id, answer)} onOpenPage={() => void session.openQuestionPage(question.id)} touch={touch} />}
        {/* A prompt of a foreign server on its way in (plan P4.5): its values, then — the first time — its text, before anything is sent. */}
        {extPrompt && !consent && !effect && !question && (
          <AiExternalPrompt
            prompt={extPrompt.prompt}
            review={extPrompt.review}
            busy={extBusy || running}
            onStart={(args) => startExternalPrompt(extPrompt.prompt, args)}
            onSend={() => {
              const review = extPrompt.review;
              setExtPrompt(null);
              if (review) void session.sendMcpPrompt(review);
            }}
            onCancel={() => setExtPrompt(null)}
            touch={touch}
          />
        )}
        </div>
      ) : null}

      {side && (
        <aside className="pv-ai-side" aria-label={t("ai.lens.title")}>
          <AiContextLens question={draft} onOpenNote={onOpenNote} side />
        </aside>
      )}

      <div className="pv-ai-composer">
        {selection && hasSelection && !running && !consent && (
          <div className="pv-ai-chips pv-ai-selchips" role="group" aria-label={t("ai.selection.with")} data-testid="ai-selection-actions">
            <span className="pv-ai-selchips-label">{t("ai.selection.with")}</span>
            <Chip size="sm" icon={<PenLine size={ICON.meta} />} onClick={() => suggest("rewrite")}>
              {t("ai.selection.action.rewrite")}
            </Chip>
            <Chip size="sm" icon={<Scissors size={ICON.meta} />} onClick={() => suggest("shorten")}>
              {t("ai.selection.action.shorten")}
            </Chip>
            <span ref={translateAnchor}>
              <Chip size="sm" icon={<Languages size={ICON.meta} />} onClick={() => setTranslateOpen(true)}>
                {t("ai.selection.action.translate")}
              </Chip>
            </span>
            <Chip size="sm" icon={<ListTodo size={ICON.meta} />} onClick={() => suggest("tasks")}>
              {t("ai.selection.action.tasks")}
            </Chip>
            <Chip size="sm" icon={<MessageCircleQuestion size={ICON.meta} />} onClick={() => void session.send(askMessage("explain")!)}>
              {t("ai.selection.action.explain")}
            </Chip>
            <MenuSurface open={translateOpen} onClose={() => setTranslateOpen(false)} anchorRef={translateAnchor} ariaLabel={t("ai.selection.translateTo")}>
              {AI_TRANSLATE_LANGUAGES.map((language) => (
                <MenuItem
                  key={language.code}
                  onSelect={() => {
                    setTranslateOpen(false);
                    suggest("translate", language.name);
                  }}
                >
                  {languageName(language.code)}
                </MenuItem>
              ))}
            </MenuSurface>
          </div>
        )}
        {/* The conversation's switches first, whole, then what goes with it (F71 of release 0.9.0): a switch carries a
            state and is never cut at the edge; on a phone the row is one line, and what follows the switches may come
            in from the right. Every chip has one form; a switch that is on is filled with the accent pair and checked. */}
        <div className="pv-ai-chips pv-ai-chips--switches" aria-label={t("ai.context")} data-testid="ai-chips">
          {/* The conversation's options, named (plan KI-Oberflächen K7): before the first message they can be switched;
              afterwards the marking line says what holds. Only where the vault allows the internet, only where this
              device keeps a writing style. */}
          {!active && webOffer && (
            <Chip size={chipSize} icon={withWeb ? <Check size={ICON.meta} /> : <Globe size={ICON.meta} />} selected={withWeb} onClick={toggleWeb} disabled={running} tip={withWeb ? t("ai.web.toggleOn") : t("ai.web.toggleOff")} testId="ai-web-toggle">
              {t("ai.web.chip")}
            </Chip>
          )}
          {directOffer && (
            <Chip
              size={chipSize}
              icon={directOn || directFolder !== null ? <Check size={ICON.meta} /> : <Zap size={ICON.meta} />}
              selected={directOn || directFolder !== null}
              onClick={toggleDirect}
              tip={directOn ? t("ai.direct.toggleOn") : directFolder !== null ? t("ai.direct.folderTip") : t("ai.direct.toggleOff")}
              testId="ai-direct-toggle"
            >
              {directFolder !== null && !directOn ? t("ai.direct.chipFolder") : t("ai.direct.chip")}
            </Chip>
          )}
          {!active && state.style.features.length > 0 && (
            <Chip size={chipSize} icon={withStyle ? <Check size={ICON.meta} /> : <Signature size={ICON.meta} />} selected={withStyle} onClick={toggleStyle} disabled={running} tip={withStyle ? t("ai.style.toggleOn") : t("ai.style.toggleOff")} testId="ai-style-toggle">
              {t("ai.style.chip")}
            </Chip>
          )}
          {activeNote && showActive && !state.excludeActive && (
            <Chip size={chipSize} icon={<FileText size={ICON.meta} />} onRemove={() => session.setExcludeActive(true)} removeLabel={t("ai.removeContext")}>
              {activeNote.title}
            </Chip>
          )}
          {activeNote && showActive && state.excludeActive && (
            <Chip size={chipSize} tone="muted" icon={<Plus size={ICON.meta} />} onClick={() => session.setExcludeActive(false)}>
              {activeNote.title}
            </Chip>
          )}
          {pins.map((path) => (
            <Chip key={path} size={chipSize} icon={<Pin size={ICON.meta} />} onRemove={() => void session.unpin(path)} removeLabel={t("ai.removeContext")}>
              {path.replace(/^.*\//, "").replace(/\.md$/i, "")}
            </Chip>
          ))}
          {onPickNote && (
            <Chip size={chipSize} icon={<Plus size={ICON.meta} />} onClick={onPickNote} testId="ai-pin-note">
              {t("ai.pinNote")}
            </Chip>
          )}
          {!side && (
            <Chip size={chipSize} icon={<Eye size={ICON.meta} />} selected={lensOpen} onClick={() => setLensOpen((open) => !open)} testId="ai-lens-open">
              {t("ai.lens.chip")}
            </Chip>
          )}
        </div>
        {/* The field with its send button inside it (F71 of release 0.9.0): one line that grows with the text, as wide
            as everything above it. */}
        <div className="pv-ai-inputrow pv-ai-inputrow--box">
          <GrowingField
            className="pv-ai-input"
            value={draft}
            placeholder={inputHint}
            aria-label={inputHint}
            onChange={(event) => {
              draftTouchedRef.current = true;
              setDraft(event.target.value);
            }}
            onKeyDown={onKeyDown}
            data-testid="ai-input"
          />
          {running ? (
            <IconButton label={t("ai.stop")} onClick={() => session.stop()} data-testid="ai-stop">
              <Square size={touch ? ICON.touch : ICON.ui} />
            </IconButton>
          ) : (
            <IconButton className="pv-ai-send" label={t("ai.send")} active={Boolean(draft.trim()) && !rests && !routine} disabled={!draft.trim() || !state.hasVault || Boolean(consent) || rests || Boolean(routine)} onClick={send} data-testid="ai-send">
              <Send size={touch ? ICON.touch : ICON.ui} />
            </IconButton>
          )}
        </div>
        <div className="pv-ai-foot">
          {/* The skills behind one button (plan Oberfläche O7, D2): an empty conversation starts with one, the featured
              ones first, then every other startable one, then the prompts of foreign servers this vault uses (plan
              P4.5) — started by the user, like a skill, never by the model. */}
          {quickStart && (
            <span ref={allSkillsAnchor} className="pv-ai-foot-start">
              <Button size="sm" variant="ghost" icon={<Sparkles size={ICON.meta} />} onClick={() => setAllSkillsOpen(true)} aria-haspopup="menu" data-testid="ai-skills-open">
                {t("ai.skills.title")}
                <ChevronDown size={ICON.meta} aria-hidden="true" />
              </Button>
            </span>
          )}
          <MenuSurface open={quickStart && allSkillsOpen} onClose={() => setAllSkillsOpen(false)} anchorRef={allSkillsAnchor} ariaLabel={t("ai.skills.title")}>
            {skillsInMenu.map((skill, n) => (
              <Fragment key={skill.id}>
                {n === featuredSkills.length && n > 0 && <MenuSeparator />}
                <MenuItem icon={<skill.icon size={ICON.ui} />} onSelect={() => { setAllSkillsOpen(false); startAiSkill(session, t, skill); }} data-testid={skill.commandId.replace(/^ai-skill-/, "ai-skill-menu-")}>
                  {skill.title}
                </MenuItem>
              </Fragment>
            ))}
            {serverPrompts.length > 0 && skillsInMenu.length > 0 && <MenuSeparator />}
            {serverPrompts.map((prompt) => (
              <MenuItem
                key={`${prompt.serverId}/${prompt.name}`}
                icon={<Plug size={ICON.ui} />}
                onSelect={() => {
                  setAllSkillsOpen(false);
                  if (prompt.args.length) setExtPrompt({ prompt, review: null });
                  else startExternalPrompt(prompt, {});
                }}
                data-testid="ai-ext-prompt-item"
              >
                {`${prompt.server} · ${prompt.title}`}
              </MenuItem>
            ))}
            {/* The way to the skills and the memory themselves (F71 of release 0.9.0): the last entry of the one menu
                skills are started from, where the empty phone screen had a row of its own. */}
            {onOpenSkills && (
              <>
                {(skillsInMenu.length > 0 || serverPrompts.length > 0) && <MenuSeparator />}
                <MenuItem icon={<Sparkles size={ICON.ui} />} onSelect={() => { setAllSkillsOpen(false); onOpenSkills(); }} data-testid="ai-skills-manage">
                  {t("ai.start.skillsAndMemory")}
                </MenuItem>
              </>
            )}
          </MenuSurface>
          {/* The profile by name: the marking line names the model already (plan KI-Oberflächen K7). */}
          <Button ref={modelButton} size="sm" variant="ghost" onClick={() => setMenuOpen(true)} aria-haspopup="menu" disabled={running} data-tip={`${provider.label} · ${choice.model}`} data-testid="ai-profile-button">
            {/* Named as what it is (F71 of release 0.9.0): "Model: Balanced", not a word alone at the foot. */}
            {t("ai.profile.button", { profile: currentProfile ? t(`ai.profile.${currentProfile}`) : choice.model })}
            <ChevronDown size={ICON.meta} aria-hidden="true" />
          </Button>
          <MenuSurface open={menuOpen} onClose={() => setMenuOpen(false)} anchorRef={modelButton} ariaLabel={t("ai.settings.profiles")}>
            {AI_PROFILE_IDS.map((id) => {
              const profile = state.settings.profiles[id];
              // While the device is fully local, only the profiles whose model runs on it are a choice.
              if (!profile || (localOnly && !choiceOnDevice(state.settings, profile))) return null;
              const selected = profile.providerId === choice.providerId && profile.model === choice.model;
              return (
                <MenuItem key={id} active={selected} hint={`${providerLabel(profile.providerId)} · ${profile.model}`} onSelect={() => void session.setChoice(profile)}>
                  {t(`ai.profile.${id}`)}
                </MenuItem>
              );
            })}
          </MenuSurface>
        </div>
      </div>
    </div>
  );
}
