import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AreaBoundary, BacklinkSectionBody, backlinkSections, countWords, readStoredBacklinkView, reportVisible, isHiddenPropertyKey, propertyNameFixed, propertyPanelModel, renamePropertyType, tagColorAttrs, tagSegments, unreadablePropertiesBlock, useKeptResolution, writeStoredBacklinkView, type BacklinkSection, type BacklinkViewMode } from "@plainva/ui";
import { SheetGrip } from "../components/SheetGrip";
import { useTranslation } from "react-i18next";
import { ArrowUpDown, Check, ExternalLink, FileText, ListTree, Lock, MessageSquare, Pencil, PenLine, Plus } from "lucide-react";
import {
  appendVerification,
  errorText,
  formatActor,
  formatStampDate,
  generatedAtOf,
  getPlatformServices,
  type Heading,
  ICON,
  inferType,
  baseInputToType,
  coerceForType,
  defaultValueForType,
  loadPropertyTypes,
  setPropertyType,
  isPropertyType,
  parseHeadings,
  Segmented,
  toast,
  TRUST_LEVEL_I18N,
  trustLevelOf,
  backlinkContexts,
  contextChain,
  groupBacklinks,
  setPendingSearchJump,
  type BacklinkContext,
  BACKLINK_SORT_KEYS,
  Button,
  backlinkTitle,
  listSortLabelKey,
  nextBacklinkSort,
  readStoredBacklinkSort,
  sortBacklinks,
  writeStoredBacklinkSort,
  type BacklinkSort,
  type BacklinkSortKey,
  type GroupedBacklink,
} from "@plainva/ui";
import { useNoteHints, useRelatedNotes } from "@plainva/ui";
import { extractFrontmatter, noteBodyOf, OKF_STATUS_VALUES, type OkfStatus, parseMarkdownAst } from "@plainva/core";
import { mPrompt, mSelect } from "../services/mobileDialogs";
import { commitCellValue, renameNoteProperty, resolveGoverningBaseOf } from "../services/baseOps";
import { getMobileSettings, updateMobileSettings } from "../services/mobileSettings";
import { vaultOps, type MobileVault } from "../services/vaultService";
import { CellEditSheet, type CellEditTarget } from "../screens/base/CellEditSheet";
import { AddPropertySheet } from "./AddPropertySheet";
import { RowActionSheet } from "./RowActionSheet";
import { useLongPress } from "../lib/useLongPress";
import { NoteDatabasesSection } from "./NoteDatabasesSection";
import { useMobileAiEnabled } from "../services/ai/mobileAiPorts";
import { useMobileAiSession } from "../services/ai/mobileAiLoader";
import { SortSheet } from "./SortSheet";
import { VersionsPanel } from "./VersionsPanel";
import { deferredAiPart, deferredPart } from "../lib/deferredParts";

// The AI's parts of the sheet load with the harness (performance plan L5); none of them shows while the AI is off.
const NoteHintsActions = deferredAiPart("NoteHintsActions");
const NoteHintsList = deferredAiPart("NoteHintsList");
const RelatedNotesActions = deferredAiPart("RelatedNotesActions");
const RelatedNotesList = deferredAiPart("RelatedNotesList");
// The note's local graph loads with its tab.
const ContextGraph = deferredPart(() => import("./ContextGraph").then((m) => m.ContextGraph), { prefetch: true });
const NoteAiSegment = deferredPart(() => import("./NoteAiSegment").then((m) => m.NoteAiSegment));

export type ContextTab = "props" | "backlinks" | "related" | "hints" | "outline" | "databases" | "graph" | "history" | "ai";

/** OKF system fields stay read-only everywhere (desktop parity). */
const LOCKED = new Set(["type", "okf_version"]);

/** plainva:-namespace fields (icon, stripe color) are edited from the note ⋮
 * menu — they are presentation, not user properties. One rule for both
 * shells: `isHiddenPropertyKey` in the shared property-panel model. */
const isHiddenProp = isHiddenPropertyKey;

type GoverningBase = NonNullable<Awaited<ReturnType<typeof resolveGoverningBaseOf>>>;
/**
 * The last known governing database per note (`<vault>:<path>`), kept beyond
 * the sheet: opening it again on the same note has the answer on the first
 * frame, and a lookup that is still running never empties what was known
 * (plan Befunde 2026-10-06, R5 — the desktop's rule).
 */
const governingMemory = new Map<string, GoverningBase | null>();

/**
 * Note context sheet (M3E package C1 + mockup 4): the mobile counterpart of
 * the desktop right sidebar — ONE sheet with a segmented control:
 * Eigenschaften · Backlinks · Gliederung · Datenbanken · Graph · Verlauf.
 * Properties are
 * EDITABLE (shared .base cell editor + frontmatter updater); backlinks dedupe
 * with an ×N badge; the outline jumps the editor to a heading; the graph
 * segment renders the shared context scene with suggestion cards; history
 * embeds the versions panel (no stacked second sheet). File ACTIONS live in
 * the note's ⋮ menu, not here.
 *
 * From the expanded window class it is DOCKED as the third column (S14, M3
 * supporting pane) — the same six sections, the same code, without the
 * backdrop, the grip and the dismiss. That is the desktop's right sidebar: on
 * a phone it arrives over the work, on a wide window it stands beside it.
 */
export function NoteContextSheet({
  vault,
  path,
  initialTab = "props",
  onClose,
  onOpenNote,
  onJumpToLine,
  onRestored,
  onMutated,
  canWrite = true,
  canComment = false,
  commentCounts,
  onCommentProperty,
  docked = false,
  noteText,
}: {
  vault: MobileVault;
  path: string;
  initialTab?: ContextTab;
  onClose: () => void;
  onOpenNote: (path: string) => void;
  onJumpToLine: (line: number) => void;
  /** Reloads the editor after a version restore (package G). */
  onRestored: () => void;
  /** Called after a property write so the open editor reloads from disk —
   * otherwise its stale buffer overwrites the new frontmatter on save. */
  onMutated: () => void;
  /** False while the workspace grants no `content.write` (read-only or
   * comment-only membership). Offering an editor that cannot save is worse
   * than showing the value: the write fails at the vault adapter, not here. */
  canWrite?: boolean;
  /** True while the workspace grants `comment.create` (E2). */
  canComment?: boolean;
  /** Threads per frontmatter key - resolved by the note screen, which owns the
   * comment list and the alias trail. */
  commentCounts?: ReadonlyMap<string, number>;
  /** Opens the comments sheet with a fresh anchor on that property (E2). */
  onCommentProperty?: (key: string) => void;
  /** Third column instead of a sheet: no backdrop, no grip, no dismiss. */
  docked?: boolean;
  /** The note's text as its editor holds it (the note screen's document): the hints follow what is typed beside a
   * docked panel. Absent, the file's text as the sheet read it. */
  noteText?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<ContextTab>(initialTab);
  // The AI segment is the desktop dock's counterpart (plan KI-Harness §19.1): beside the note on a tablet, over it on a phone.
  const aiOn = useMobileAiEnabled();
  // Related notes (plan KI-Harness P2b-4): the desktop section's counterpart, a tab while the AI is on.
  const related = useRelatedNotes(aiOn ? path : null);
  // Calm hints at the open note (plan KI-Harness P8-3): the desktop section's counterpart, a tab while the AI is on.
  const [fileText, setFileText] = useState<string | null>(null);
  const aiSession = useMobileAiSession();
  const hintSession = aiOn ? aiSession : null;
  const hints = useNoteHints(hintSession, aiOn ? path : null, noteText ?? fileText);
  // The note's length, the desktop status bar's count: the body only, so the properties block is no words.
  const activeText = noteText ?? fileText;
  const wordCount = activeText === null ? null : countWords(noteBodyOf(activeText));
  const [props, setProps] = useState<Array<[string, unknown]>>([]);
  // A block that cannot be read as properties is said as such — the desktop's
  // panel asks the same question and says the same sentence (ADR 0009,
  // addendum 2026-10-22); the sheet showed no row at all and no word why.
  const [unreadable, setUnreadable] = useState(false);
  const [backlinks, setBacklinks] = useState<Array<GroupedBacklink & { places: BacklinkContext[]; sections: BacklinkSection[] }>>([]);
  const [backlinkView, setBacklinkView] = useState<BacklinkViewMode>(() => readStoredBacklinkView());
  const [backlinkVisible, setBacklinkVisible] = useState(20);
  const activeNoteTitle = useMemo(() => {
    const base = path.split(/[/\\]/).pop() ?? path;
    return base.replace(/\.md$/i, "");
  }, [path]);
  const toggleBacklinkView = () => {
    setBacklinkView((cur) => {
      const next: BacklinkViewMode = cur === "compact" ? "section" : "compact";
      writeStoredBacklinkView(next);
      return next;
    });
  };
  useEffect(() => {
    const onViewChanged = (event: Event) => {
      const detail = (event as CustomEvent<BacklinkViewMode>).detail;
      if (detail === "compact" || detail === "section") setBacklinkView(detail);
      else setBacklinkView(readStoredBacklinkView());
    };
    window.addEventListener("plainva-backlink-view-changed", onViewChanged);
    return () => window.removeEventListener("plainva-backlink-view-changed", onViewChanged);
  }, []);
  // The reader's order (finding 2026-09-19): the list had none — the query
  // carried no ORDER BY. Title A–Z unless chosen otherwise; the same
  // device-local memory the desktop panel reads.
  const [backlinkSort, setBacklinkSort] = useState<BacklinkSort>(() => readStoredBacklinkSort());
  const chooseBacklinkSort = (key: BacklinkSortKey) => {
    setBacklinkSort((current) => {
      const next = nextBacklinkSort(current, key);
      writeStoredBacklinkSort(next);
      return next;
    });
  };
  const orderedBacklinks = useMemo(() => sortBacklinks(backlinks, backlinkSort), [backlinks, backlinkSort]);
  // The order is chosen in the one sort sheet (E21), like search hits and the
  // folder view; it was a row of chips, a fourth spelling of the same choice.
  const [backlinkSortOpen, setBacklinkSortOpen] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<CellEditTarget | null>(null);
  const [tick, setTick] = useState(0);
  /* Row actions on touch (E2). A comment dot the way the desktop has it needs
     hover, which a finger does not have - and a second button INSIDE the
     editable row is invalid HTML: nested buttons kill the inner one (that is
     how the month grid ended up with nothing clickable in its day cell). So
     the row keeps its shape, a long press opens the actions, and the count is
     a plain span that both shapes can carry. */
  const [propSheet, setPropSheet] = useState<{ key: string; value: unknown; editable: boolean } | null>(null);
  const propPress = useLongPress<{ key: string; value: unknown; editable: boolean }>((row) => setPropSheet(row));

  useEffect(() => {
    setEdit(null); setAdding(false); setProps([]); setUnreadable(false); setBacklinkVisible(20);
  }, [vault, path]);

  // Which database governs this note — it decides which editor a property
  // opens and what the add sheet suggests. The answer is KEPT while it is
  // looked up again (R5): this used to start with `setGoverning(null)`, so a
  // tap on a property in the moment after the sheet opened got the editor of
  // an untyped value. It is looked up again after every write of the sheet's
  // own (`tick`) — a property can be what a database's filter asks for — and
  // an equal answer changes nothing.
  const governingKey = `${vault.vaultId}:${path}`;
  const resolveGoverning = useCallback(() => resolveGoverningBaseOf(vault, path), [vault, path]);
  const governing = useKeptResolution<GoverningBase>(governingKey, tick, resolveGoverning, governingMemory);

  useEffect(() => {
    let stale = false;
    void (async () => {
      // Properties come STRAIGHT from the file, not the index: after a commit
      // the index can lag a tick, and the panel must show the new key at once
      // (maintainer: the added property stayed invisible). Backlinks still
      // need the index — they span other notes.
      const text = await vaultOps.read(vault, path).catch(() => "");
      if (!stale) {
        setHeadings(parseHeadings(text));
        setFileText(text);
      }
      const fm = extractFrontmatter(parseMarkdownAst(text));
      const raw = (fm.success && fm.data ? fm.data : {}) as Record<string, unknown>;
      const rows = (Object.entries(raw) as Array<[string, unknown]>).filter(([k]) => !isHiddenProp(k));
      if (!stale) {
        setProps(rows);
        setUnreadable(unreadablePropertiesBlock(text, fm));
      }
    })();
    return () => {
      stale = true;
    };
  }, [vault, path, tick]);

  // Load backlinks lazily only when the backlinks tab is actually opened.
  useEffect(() => {
    if (tab !== "backlinks") return;
    let stale = false;
    void (async () => {
      const q = vault.queryService;
      if (!q) return;
      const links = await q.getBacklinks(path, { visibleOnly: true });
      const groupedAll = groupBacklinks(links);
      const bl: Array<GroupedBacklink & { places: BacklinkContext[]; sections: BacklinkSection[] }> = [];
      for (let i = 0; i < groupedAll.length; i++) {
        const g = groupedAll[i];
        let places: BacklinkContext[] = [];
        let sections: BacklinkSection[] = [];
        if (i < backlinkVisible && g.lines.length > 0) {
          const source = await vaultOps.read(vault, g.source_path).catch(() => null);
          if (source !== null) {
            if (backlinkView === "section") sections = backlinkSections(source, g.lines);
            else places = backlinkContexts(source, g.lines);
          }
        }
        bl.push({ ...g, places, sections });
      }
      if (!stale) setBacklinks(bl);
    })();
    return () => {
      stale = true;
    };
  }, [vault, path, tick, tab, backlinkView, backlinkVisible]);

  const valueText = (v: unknown): string => (Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v));
  // Tags are chips here as on the desktop (finding 2026-09-19): the row showed
  // them as one comma-joined text, so "Colour tags" had nothing to colour in the
  // phone's properties. Spans, not buttons - the row itself is the button that
  // opens the editor, and a button in a button is invalid HTML.
  const valueNode = (k: string, v: unknown): ReactNode => {
    if ((k !== "tags" && k !== "tag") || !Array.isArray(v) || v.length === 0) return valueText(v);
    return (
      <span className="pv-chips m-prop-tags" data-testid="prop-tags">
        {v.map((raw, i) => {
          const tag = String(raw).replace(/^#/, "");
          const { parent, leaf } = tagSegments(tag);
          return (
            <span className="pv-chip pv-chip--sm pv-chip-tag" key={`${tag}-${i}`} {...tagColorAttrs(tag)}>
              <span className="pv-chip-text">{parent && <span className="pv-tag-parent">{parent}</span>}{leaf}</span>
            </span>
          );
        })}
      </span>
    );
  };

  // OKF 0.2 trust signals (plan P3a) — the same shared derivation as the
  // desktop panel: a foreign-shaped `status` (a task database's `Offen`) keeps
  // its generic row and gets no lifecycle UI; the provenance families render
  // read-only, the two lifecycle keys stay editable.
  // Which keys are ordinary rows and which are the pinned lifecycle rows is the
  // shared `propertyPanelModel` — the same function the desktop panel and its
  // section count read, so the two shells cannot sort a key differently.
  // "Trust & provenance" only while the AI is on or the note carries such fields (plan Oberfläche O7, D11).
  const model = useMemo(() => propertyPanelModel(Object.fromEntries(props), { aiOn }), [props, aiOn]);
  const { trust, showStatusRow, showStaleRow } = model;
  const generic = new Set(model.genericKeys);
  const genericProps = props.filter(([k]) => generic.has(k));
  const trustLevel = trustLevelOf(trust);
  const generatedAt = generatedAtOf(trust);
  const actorWords = { person: t("trust.person"), process: t("trust.process") };
  const locale = i18n.language;
  const levelClass = trustLevel === "human-reviewed" ? " is-on" : trustLevel === "unverified" ? " pv-chip--muted" : "";
  const statusLabel = (s: OkfStatus) =>
    s === "draft" ? t("docHeader.statusDraft") : s === "deprecated" ? t("docHeader.statusDeprecated") : t("trust.statusStable");

  const writeTrust = (col: string, value: unknown) => {
    // An empty value deletes the key (delete-on-empty of the shared writer):
    // an empty `status:` is not "stable", it is noise.
    void commitCellValue(vault, path, col, value)
      .then(() => {
        setTick((n) => n + 1);
        onMutated();
      })
      .catch((e) => {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      });
  };

  // "Mark as reviewed" (OKF 0.2, plan P3b): appends `human:<name>` with the
  // current instant to `verified`. The name is asked for once per vault and
  // stays on this phone (D1, `verifierName` in the vault-scoped settings). It
  // is the one trust family the app writes for a person — and only what that
  // person just did; `generated`/`sources` remain the machine paths' stamps.
  const markReviewed = () => {
    void (async () => {
      let name = getMobileSettings().verifierName.trim();
      if (!name) {
        const res = await mPrompt({
          title: t("trust.verifierPromptTitle"),
          message: t("trust.verifierPromptBody"),
          placeholder: t("trust.verifierPlaceholder"),
        });
        if (res.cancelled) return;
        name = res.value.trim();
        if (!name) return;
        void updateMobileSettings({ verifierName: name }).catch((error: unknown) => reportVisible("settings:verifier-name", error, t("mobile.settingSaveFailed")));
      }
      const current = props.find(([k]) => k === "verified")?.[1];
      try {
        await commitCellValue(vault, path, "verified", appendVerification(current, name));
        setTick((n) => n + 1);
        onMutated();
        toast.success(t("trust.verifiedToast", { name }));
      } catch (e) {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      }
    })();
  };

  const pickStatus = () => {
    void (async () => {
      const value = await mSelect({
        title: t("trust.status"),
        options: [
          { value: "", label: t("trust.statusNone") },
          ...OKF_STATUS_VALUES.map((s) => ({ value: s, label: statusLabel(s) })),
        ],
        value: trust.status ?? "",
      });
      if (value === null) return;
      writeTrust("status", value);
    })();
  };

  const editProp = (key: string, value: unknown) => {
    const schema = governing?.columns?.[key];
    const input = baseInputToType(schema?.input) ?? loadPropertyTypes(vault.vaultId)[key] ?? inferType(value, key);
    setEdit({
      notePath: path,
      col: key,
      input,
      value,
      options: schema?.options ?? [],
      curated: schema?.options !== undefined,
      relationBase: schema?.relationBase, relationLimit: schema?.relationLimit,
    });
  };

  const addProp = () => setAdding(true);

  // A property of this note renamed (Sammelplan § 3.173 no. 2), as the
  // desktop's panel renames it in its name field: the name changes where it
  // stands, the value and the rest of the note stay, and a name the note has
  // already — in any casing — is refused and said. The vault's type of the
  // property follows the name, as on the desktop. The OKF keys keep theirs.
  const renamable = (key: string) => canWrite && !propertyNameFixed(key) && props.some(([k]) => k === key);
  const renameProp = (key: string) => {
    void (async () => {
      const { value, cancelled } = await mPrompt({ title: t("common.rename"), message: t("properties.renameInNoteHint"), initial: key });
      const name = value.trim();
      if (cancelled || !name || name === key) return;
      try {
        await renameNoteProperty(vault, path, key, name);
      } catch (e) {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        return;
      }
      renamePropertyType(vault.vaultId, key, name);
      setTick((n) => n + 1);
      onMutated();
    })();
  };

  return (
    <>
      <div
        className={docked ? "m-col m-col--context" : "m-sheet-backdrop"}
        onClick={docked ? undefined : onClose}
      >
        <div
          className={docked ? "m-context-panel" : "pv-sheet m-sheet"}
          onClick={docked ? undefined : (e) => e.stopPropagation()}
        >
          {!docked && <SheetGrip onClose={onClose} />}
          <div className="m-context-head">
            <p className="m-sheet-title">{path.split("/").pop()!.replace(/\.md$/i, "")}</p>
            {wordCount !== null && (
              <span className="m-context-words" data-testid="note-word-count">{t("mobile.noteWords", { count: wordCount })}</span>
            )}
          </div>
          <Segmented
            ariaLabel={t("mobile.noteContext")}
            options={[
              { value: "props", label: t("rightPanel.properties") },
              { value: "backlinks", label: t("rightPanel.backlinks") },
              ...(aiOn ? [{ value: "related", label: t("rightPanel.related") }] : []),
              ...(aiOn ? [{ value: "hints", label: t("rightPanel.hints") }] : []),
              { value: "outline", label: t("rightPanel.outline") },
              { value: "databases", label: t("rightPanel.databases") },
              { value: "graph", label: t("rightPanel.graph") },
              { value: "history", label: t("mobile.segHistory") },
              ...(aiOn ? [{ value: "ai", label: t("ai.title") }] : []),
            ]}
            value={tab}
            onChange={(v) => setTab(v as ContextTab)}
          />

          {/* Each segment an area of its own (stability plan R3), as each
              section of the desktop's right column: the segment control stays. */}
          <AreaBoundary area={`context:${tab}`} resetKey={tab} size="section">{() => (<>
          {tab === "props" && (
            <>
              {unreadable && <p className="m-hint" data-testid="props-unreadable">{t("properties.unreadableBlock")}</p>}
              {/* A note without properties says so, as the desktop's panel does
                  (open-items plan 3.144 no. 6: the sheet said nothing). */}
              {!unreadable && genericProps.length === 0 && <p className="m-hint" data-testid="props-none">{t("properties.noProperties")}</p>}
              {genericProps.map(([k, v]) => {
                const locked = LOCKED.has(k) || !canWrite;
                const row = { key: k, value: v, editable: !locked };
                const count = commentCounts?.get(k) ?? 0;
                // A long press offers what one does to the property: edit,
                // rename, remark — wherever there is something beside the tap.
                const press = (canComment && onCommentProperty) || renamable(k)
                  ? {
                      onPointerDown: () => propPress.start(row),
                      onPointerUp: propPress.clear,
                      onPointerLeave: propPress.clear,
                      onPointerCancel: propPress.clear,
                      onContextMenu: (e: { preventDefault: () => void }) => { e.preventDefault(); setPropSheet(row); },
                    }
                  : {};
                /* The badge is a SPAN on purpose: it sits inside a <button> row
                   as often as inside a <div> one, and a button in a button is
                   invalid HTML. It counts, it does not act. */
                const badge = count > 0 ? (
                  <span className="m-prop-comments" data-testid={`prop-comments-${k}`}>
                    <MessageSquare size={ICON.meta} />
                    {count}
                  </span>
                ) : null;
                return locked ? (
                  <div className="m-row m-row--static" key={k} {...press}>
                    <Lock className="m-chevron" size={ICON.meta} />
                    <span className="m-prop-key">{k === "okf_version" ? t("trust.okfVersion") : k}</span>
                    <span className="m-prop-val m-prop-val--wrap">{valueText(v)}</span>
                    {badge}
                  </div>
                ) : (
                  <button
                    className="m-row"
                    key={k}
                    onClick={() => { if (propPress.clicked()) editProp(k, v); }}
                    {...press}
                  >
                    <span className="m-prop-key">{k}</span>
                    <span className="m-prop-val m-prop-val--wrap">{valueNode(k, v)}</span>
                    {badge}
                  </button>
                );
              })}
              {model.trustShown && (
                <>
                  <div className="m-row m-row--static" data-testid="okf-trust-section">
                    <span className="m-prop-key">{t("trust.title")}</span>
                    <span className="m-prop-val">
                      <span className={`pv-chip pv-chip--sm${levelClass}`} data-testid="okf-trust-level" data-level={trustLevel}>
                        {t(TRUST_LEVEL_I18N[trustLevel])}
                      </span>
                    </span>
                  </div>
                  {generatedAt && (
                    <div className="m-row m-row--static">
                      <span className="m-prop-key">{t("trust.generated")}</span>
                      <span className="m-prop-val m-prop-val--wrap">
                        {trust.generated ? `${formatActor(trust.generated.by, actorWords)} · ` : ""}
                        {formatStampDate(generatedAt, locale)}
                      </span>
                    </div>
                  )}
                  {trust.verified.map((v, i) => (
                    <div className="m-row m-row--static" key={`${v.by}-${v.at}-${i}`}>
                      <span className="m-prop-key">{i === 0 ? t("trust.verified") : ""}</span>
                      <span className="m-prop-val m-prop-val--wrap">
                        {formatActor(v.by, actorWords)} · {formatStampDate(v.at, locale)}
                      </span>
                    </div>
                  ))}
                  {canWrite && (
                    <button className="m-row" data-testid="okf-mark-verified" onClick={markReviewed}>
                      <Check className="m-accent" size={ICON.head} />
                      <span>{t("trust.markVerified")}</span>
                    </button>
                  )}
                  {trust.sources.map((s, i) => {
                    const label = s.title ?? s.resource;
                    return /^https?:\/\//i.test(s.resource) ? (
                      <button
                        className="m-row"
                        key={`${s.resource}-${i}`}
                        onClick={() => {
                          void getPlatformServices().openExternal(s.resource);
                        }}
                      >
                        <span className="m-prop-key">{i === 0 ? t("trust.sources") : ""}</span>
                        <span className="m-prop-val">{label}</span>
                        <ExternalLink className="m-chevron" size={ICON.meta} />
                      </button>
                    ) : (
                      <div className="m-row m-row--static" key={`${s.resource}-${i}`}>
                        <span className="m-prop-key">{i === 0 ? t("trust.sources") : ""}</span>
                        <span className="m-prop-val">{label}</span>
                      </div>
                    );
                  })}
                </>
              )}
              {showStatusRow &&
                (canWrite ? (
                  <button className="m-row" data-testid="okf-status-row" onClick={pickStatus}>
                    <span className="m-prop-key">{t("trust.status")}</span>
                    <span className="m-prop-val">{trust.status ? statusLabel(trust.status) : t("trust.statusNone")}</span>
                  </button>
                ) : (
                  <div className="m-row m-row--static">
                    <Lock className="m-chevron" size={ICON.meta} />
                    <span className="m-prop-key">{t("trust.status")}</span>
                    <span className="m-prop-val">{trust.status ? statusLabel(trust.status) : t("trust.statusNone")}</span>
                  </div>
                ))}
              {showStaleRow &&
                (canWrite ? (
                  <button
                    className="m-row"
                    data-testid="okf-stale-row"
                    onClick={() => setEdit({ notePath: path, col: "stale_after", input: "date", value: trust.staleAfter ?? "", options: [] })}
                  >
                    <span className="m-prop-key">{t("trust.staleAfter")}</span>
                    <span className="m-prop-val">{trust.staleAfter ? formatStampDate(trust.staleAfter, locale) : t("trust.noDate")}</span>
                  </button>
                ) : (
                  <div className="m-row m-row--static">
                    <Lock className="m-chevron" size={ICON.meta} />
                    <span className="m-prop-key">{t("trust.staleAfter")}</span>
                    <span className="m-prop-val">{trust.staleAfter ? formatStampDate(trust.staleAfter, locale) : t("trust.noDate")}</span>
                  </div>
                ))}
              {canWrite && (
                <button className="m-row" onClick={addProp}>
                  <Plus className="m-accent" size={ICON.head} />
                  <span>{t("editor.addProperty")}</span>
                </button>
              )}
            </>
          )}

          {tab === "backlinks" &&
            (backlinks.length === 0 ? (
              <p className="m-hint">{t("mobile.noBacklinks")}</p>
            ) : (
              <>
              <div className="pv-bl-toolbar">
                <Button
                  variant="ghost"
                  data-testid="backlinks-view-toggle"
                  onClick={toggleBacklinkView}
                >
                  {backlinkView === "section"
                    ? t("backlinks.viewSection", { defaultValue: "Abschnitt" })
                    : t("backlinks.viewCompact", { defaultValue: "Kompakt" })}
                </Button>
                {orderedBacklinks.length > 1 && (
                  <Button
                    variant="ghost"
                    icon={<ArrowUpDown size={ICON.meta} />}
                    aria-haspopup="dialog"
                    data-tip={t("browse.sortBy")}
                    data-testid="backlinks-sort"
                    onClick={() => setBacklinkSortOpen(true)}
                  >
                    {t(listSortLabelKey(backlinkSort.key))}
                  </Button>
                )}
              </div>
              {orderedBacklinks.slice(0, backlinkVisible).map((b) => (
                <div key={b.source_path}>
                  <button
                    className="m-row"
                    data-testid="backlink-row"
                    onClick={() => {
                      onClose();
                      onOpenNote(b.source_path);
                    }}
                  >
                    <FileText size={ICON.head} />
                    <span>{backlinkTitle(b)}</span>
                    {b.count > 1 && <span className="m-badge-muted">×{b.count}</span>}
                  </button>
                  {backlinkView === "section"
                    ? b.sections.map((sec) => {
                        const chain = sec.headings.join(" › ");
                        return (
                          <div
                            key={sec.line}
                            className="pv-bl-section"
                            data-testid="backlink-section"
                            onClick={() => {
                              setPendingSearchJump({ path: b.source_path, line: sec.line, term: activeNoteTitle });
                              onClose();
                              onOpenNote(b.source_path);
                            }}
                          >
                            {chain && <div className="pv-bl-section-chain">{chain}</div>}
                            <BacklinkSectionBody markdown={sec.markdown} truncated={sec.truncated} highlight={activeNoteTitle} />
                          </div>
                        );
                      })
                    : b.places.map((ctx) => {
                        const chain = contextChain(ctx);
                        return (
                          <button
                            className="m-row m-row--place"
                            data-testid="backlink-place"
                            key={ctx.line}
                            onClick={() => {
                              setPendingSearchJump({ path: b.source_path, line: ctx.line, term: ctx.lineText });
                              onClose();
                              onOpenNote(b.source_path);
                            }}
                          >
                            <span className="m-backlink-place">
                              {chain && <span className="m-backlink-chain">{chain}</span>}
                              <span className="m-backlink-line">{ctx.lineText}</span>
                            </span>
                          </button>
                        );
                      })}
                </div>
              ))}
              {orderedBacklinks.length > backlinkVisible && (
                <Button variant="ghost" onClick={() => setBacklinkVisible((n) => n + 20)}>
                  {t("common.loadMore", { defaultValue: "Weitere laden" })} ({orderedBacklinks.length - backlinkVisible})
                </Button>
              )}
              </>
            ))}

          {tab === "outline" &&
            (headings.length === 0 ? (
              <p className="m-hint">{t("rightPanel.outlineEmpty")}</p>
            ) : (
              headings.map((h, i) => (
                <button
                  className="m-row"
                  key={`${h.line}-${i}`}
                  onClick={() => {
                    onClose();
                    onJumpToLine(h.line);
                  }}
                  style={{ paddingLeft: 16 + (h.level - 1) * 14 }}
                >
                  <ListTree className="m-accent" size={ICON.ui} style={{ flexShrink: 0 }} />
                  <span>{h.text}</span>
                </button>
              ))
            ))}

          {tab === "databases" && (
            <NoteDatabasesSection
              onOpenBase={(p) => {
                onClose();
                onOpenNote(p);
              }}
              onOpenNote={(p) => {
                onClose();
                onOpenNote(p);
              }}
              path={path}
              vault={vault}
            />
          )}

          {tab === "graph" && <Suspense fallback={null}><ContextGraph onOpenNote={onOpenNote} path={path} vault={vault} /></Suspense>}

          {tab === "related" && aiOn && (
            <>
              <RelatedNotesList
                path={path}
                answer={related}
                showStates
                onOpenNote={(target) => {
                  onClose();
                  onOpenNote(target);
                }}
                onJump={(jump) => {
                  onClose();
                  // The open note moves its editor; another note takes the jump when it opens.
                  if (jump.path === path) onJumpToLine(jump.line);
                  else {
                    setPendingSearchJump(jump);
                    onOpenNote(jump.path);
                  }
                }}
              />
              <RelatedNotesActions path={path} answer={related} />
            </>
          )}

          {tab === "hints" && hintSession && (
            <>
              <NoteHintsList
                session={hintSession}
                path={path}
                answer={hints}
                showStates
                onOpenNote={(target) => {
                  onClose();
                  onOpenNote(target);
                }}
                onJump={(jump) => {
                  onClose();
                  onJumpToLine(jump.line);
                }}
              />
              <NoteHintsActions session={hintSession} path={path} answer={hints} />
            </>
          )}

          {tab === "ai" && aiOn && <Suspense fallback={null}><NoteAiSegment onOpenNote={onOpenNote} path={path} vault={vault} /></Suspense>}

          {tab === "history" && (
            <VersionsPanel onDone={onClose} onRestored={onRestored} path={path} vault={vault} />
          )}
          </>)}</AreaBoundary>
        </div>
      </div>
      {adding && <AreaBoundary area="sheet:addProperty" size="dialog" resetKey={`${vault.vaultId}:${path}`} exit={{ label: t("common.close"), onExit: () => setAdding(false) }}><AddPropertySheet key={`${vault.vaultId}:${path}`} source={vault.queryService} columns={governing?.columns}
        registry={loadPropertyTypes(vault.vaultId)} existing={props.map(([key]) => key)} onClose={() => setAdding(false)}
        onAdd={(name, type) => {
          const schema = governing?.columns?.[name];
          setAdding(false);
          setEdit({ notePath: path, col: name, input: type, value: defaultValueForType(type), options: schema?.options ?? [],
            curated: schema?.options !== undefined, relationBase: schema?.relationBase, relationLimit: schema?.relationLimit });
        }} /></AreaBoundary>}
      {edit && (
        <AreaBoundary area="sheet:cellEdit" size="dialog" resetKey={`${vault.vaultId}:${edit.notePath}:${edit.col}`} exit={{ label: t("common.close"), onExit: () => setEdit(null) }}>
        <CellEditSheet key={`${vault.vaultId}:${edit.notePath}:${edit.col}`}
          onClose={() => setEdit(null)}
          onOpenNote={(p) => { setEdit(null); onClose(); onOpenNote(p); }}
          onRename={renamable(edit.col) ? () => { const key = edit.col; setEdit(null); renameProp(key); } : undefined}
          onCommit={(value) => {
            const target = edit;
            setEdit(null);
            // S20: this had no `.catch`. A failed write (read-only membership,
            // a locked file, a full disk) closed the sheet and left the old
            // value on screen — the user believed the change had landed.
            void commitCellValue(vault, target.notePath, target.col, isPropertyType(target.input) ? coerceForType(value, target.input) : value)
              .then(() => {
                if (isPropertyType(target.input)) setPropertyType(vault.vaultId, target.col, target.input);
                setTick((n) => n + 1);
                onMutated();
              })
              .catch((e) => {
                toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
              });
          }}
          rows={[]}
          target={edit}
          vault={vault}
        />
        </AreaBoundary>
      )}
      {backlinkSortOpen && (
        <AreaBoundary area="sheet:sort" size="dialog" exit={{ label: t("common.close"), onExit: () => setBacklinkSortOpen(false) }}>
        <SortSheet
          testId="backlinks-sort-sheet"
          title={t("browse.sortBy")}
          options={BACKLINK_SORT_KEYS.map((key) => ({ key, label: t(listSortLabelKey(key)) }))}
          active={backlinkSort.key}
          direction={t(backlinkSort.dir === "asc" ? "browse.sortAsc" : "browse.sortDesc")}
          ascending={backlinkSort.dir === "asc"}
          onChoose={chooseBacklinkSort}
          onClose={() => setBacklinkSortOpen(false)}
        />
        </AreaBoundary>
      )}
      {propSheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setPropSheet(null) }}>
        <RowActionSheet
          actions={[
            ...(propSheet.editable
              ? [{
                  icon: <Pencil size={ICON.head} />,
                  label: t("common.edit"),
                  onClick: () => { const row = propSheet; setPropSheet(null); editProp(row.key, row.value); },
                }]
              : []),
            ...(renamable(propSheet.key)
              ? [{
                  icon: <PenLine size={ICON.head} />,
                  label: t("common.rename"),
                  testId: "prop-rename",
                  onClick: () => { const key = propSheet.key; setPropSheet(null); renameProp(key); },
                }]
              : []),
            ...(canComment && onCommentProperty
              ? [{
                  icon: <MessageSquare size={ICON.head} />,
                  label: t("comments.commentOnProperty"),
                  testId: "prop-comment",
                  onClick: () => { const key = propSheet.key; setPropSheet(null); onCommentProperty(key); },
                }]
              : []),
          ]}
          onClose={() => setPropSheet(null)}
          title={propSheet.key}
        />
        </AreaBoundary>
      )}
    </>
  );
}
