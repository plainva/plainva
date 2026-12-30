import { Suspense, useId, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type ButtonHTMLAttributes, type CSSProperties } from "react";
import { settingNotSaved } from "../services/settingNotSaved";
import { ChevronDown, Database, CalendarDays, Lightbulb, Link as LinkIcon, NotebookPen, Pen, Search, SlidersHorizontal, List, Sparkles, Waypoints, ArrowUp, EyeOff, Settings as SettingsIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import * as yaml from "yaml";
import { CalendarWidget } from "./CalendarWidget";
import { JournalSidebarSection } from "./journal/JournalSidebarSection";
import { BacklinksPanel } from "./BacklinksPanel";
import { PropertiesSection } from "./PropertiesSection";
import { OutlineSection } from "./OutlineSection";
import type { AiDockProps } from "./ai/AiDockSection";
import { activeDocument, type ActiveDoc } from "../services/activeDocument";
import { parseHeadings } from "../services/outline";
import { useVault } from "../contexts/VaultContext";
import { windowStateKey } from "../services/windowContext";
import { useDesktopAiSession } from "../services/ai/desktopAiLoader";
import {
  ICON,
  IconButton,
  EMPTY_NOTE_DATABASE_CONTEXT,
  hasNoteDatabaseContext,
  MenuSurface,
  MenuItem,
  MenuSeparator,
  MenuLabel,
  setPendingSearchJump,
  useHoldDrag,
  visibleAreas,
  moveArea,
  setAreaVisible,
  sanitizeAreaOrder,
  propertyPanelModel,
  frontmatterBlockOf,
  type AreaOrder,
  type NoteDatabaseContext,
  AreaBoundary,
} from "@plainva/ui";
import { noteHintsCount, relatedCount, useAiOn, useNoteHints, useRelatedNotes } from "@plainva/ui";
import type { RelatedJump } from "@plainva/ui/ai";
import { NoteDatabasesSection } from "./NoteDatabasesSection";
import { loadNoteDatabaseContextCached } from "../services/noteDatabaseContextCache";
import { useSidebarStep } from "../lib/sidebarStep";
import {
  BAR_LAYOUT_CHANGED_EVENT,
  openBarSettings,
  barDef,
  loadBarLayout,
  saveBarLayout,
} from "@plainva/ui";
import { deferredAiPart, deferredPart } from "../lib/deferredParts";

// The AI's parts of the column load with the harness (performance plan L5); none of them draws anything while the AI is off.
// The local graph of the open note loads with its section (performance plan L5).
const GraphContextSection = deferredPart(() => import("./graph/GraphContextSection").then((m) => m.GraphContextSection), { prefetch: true });
const AiDockSection = deferredPart(() => import("./ai/AiDockSection").then((m) => m.AiDockSection));
const NoteHintsList = deferredAiPart("NoteHintsList");
const NoteHintsMenu = deferredAiPart("NoteHintsMenu");
const RelatedNotesList = deferredAiPart("RelatedNotesList");
const RelatedNotesMenu = deferredAiPart("RelatedNotesMenu");

/**
 * What the properties section would show for this text, without mounting it
 * (regex + small YAML parse — no full markdown AST per keystroke, so the badge
 * stays light even while the section is collapsed).
 *
 * `shown` is the number at the head: the rows the section draws, counted by
 * the same model the section draws them from (R4). It used to be the number of
 * top-level keys, which counted keys the section hides and missed the rows it
 * adds. `present` answers a different question — is there anything of the
 * user's in the frontmatter at all — and decides whether the section appears.
 */
export function propertySectionCounts(content: string, aiOn = false): { present: number; shown: number } {
  const block = frontmatterBlockOf(content);
  if (!block) return { present: 0, shown: 0 };
  try {
    const o = yaml.parse(block);
    if (!o || typeof o !== "object" || Array.isArray(o)) return { present: 0, shown: 0 };
    const model = propertyPanelModel(o as Record<string, unknown>, { aiOn });
    return { present: model.userKeys.length, shown: model.shownCount };
  } catch {
    return { present: 0, shown: 0 };
  }
}

/** How long the editor's text has to rest before the calm hints look at it again (plan P8-3). */
const HINT_TEXT_SETTLE_MS = 400;

export type SectionId = "calendar" | "journal" | "outline" | "graph" | "databases" | "backlinks" | "related" | "hints" | "properties" | "ai";
let cachedSpec: ReturnType<typeof barDef>["spec"] | null = null;
/**
 * Read on first use, not while this module LOADS (C20): reaching across a
 * package boundary at module-init time is the shape that shipped a white
 * window twice. Memoised — the bar definition is static.
 */
const spec = () => (cachedSpec ??= barDef("rightSections").spec);
// Per window (multi-window C4): which context sections are open describes this
// window's view, and a second window is open in order to look at something
// else. The central window keeps the unscoped key.
const openKey = (id: SectionId) => windowStateKey(`plainva-right-panel-open-${id}`);

function readOpen(id: SectionId): boolean {
  const v = localStorage.getItem(openKey(id));
  if (v === null) return id === "calendar"; // default: only calendar open
  return v === "true";
}

interface RightSidebarProps {
  activePath: string | null;
  onOpenPath: (path: string, newTab?: boolean) => void;
  onOpenPathInSplit?: (path: string) => void;
  onSelectDate: (date: Date) => void;
  /** Opens the calendar tab focused on the given day (widget peek/menu). */
  onOpenCalendarDay?: (dayKey: string) => void;
  /** A click on a day of the calendar widget (CalendarWidget `onPickDay`). */
  onPickCalendarDay?: (date: Date, dayKey: string) => void;
  /** Opens the journal tab — "all days" of the journal section (plan Journal, J5). */
  onOpenJournal?: () => void;
  /** Opens the capture dialog for the sidebar's day (the pen in the journal head). */
  onCaptureJournal?: (date: Date | null) => void;
  loadMarkedDates: (dates: Date[]) => Promise<Set<string>>;
  /** Date of the open daily note (if any), highlighted with precedence over today. */
  activeDailyDate?: Date | null;
  refreshToken: number;
  /**
   * Which sections this window may show at all (finding 2026-09-01, D4 / E5):
   * an auxiliary window gets the note-bound ones — outline, graph, databases,
   * backlinks, properties — while the calendar stays with the central window,
   * whose owner services it needs. Order and visibility inside that set still
   * follow the shared bar layout. Omit for the central window (everything).
   */
  sections?: readonly SectionId[];
  /** The AI dock (plan KI-Harness §19.1, dress B); null while the AI is off or in a window without it. */
  ai?: AiDockProps | null;
}

type SectionHeadProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> & { icon: ReactNode; title: ReactNode; count?: ReactNode; chevronStyle?: CSSProperties; "data-section-head"?: string };

/**
 * The head of a column section — one element for every head, the sections' own and the one shown beside the
 * conversation (review O7, R2). A fixed grid — chevron, icon, title, count slot. The slot is there whether or not a
 * number is: the head is the same box at the same place, collapsed and expanded (R1).
 */
function SectionHead({ icon, title, count, chevronStyle, ...rest }: SectionHeadProps) {
  return (
    <button type="button" {...rest} className="pv-side-section-header">
      <ChevronDown size={ICON.ui} className="pv-side-section-glyph" style={chevronStyle} />
      <span className="pv-side-section-glyph">{icon}</span>
      <span className="pv-side-section-title">{title}</span>
      <span className="pv-side-section-count">{count}</span>
    </button>
  );
}

export function RightSidebar({ activePath, onOpenPath, onOpenPathInSplit, onSelectDate, onOpenCalendarDay, onPickCalendarDay, onOpenJournal, onCaptureJournal, loadMarkedDates, activeDailyDate, refreshToken, sections, ai }: RightSidebarProps) {
  const { t } = useTranslation();
  const { queryService, fileTreeVersion, vaultAdapter, vaultPath } = useVault();
  // Which sections are shown and in which order — per vault, inherited from the
  // global default until this vault is adapted (plan § 3).
  const [layout, setLayout] = useState<AreaOrder>(() => sanitizeAreaOrder(undefined, spec()));
  const [open, setOpen] = useState<Record<SectionId, boolean>>(() => ({
    calendar: readOpen("calendar"), journal: readOpen("journal"), outline: readOpen("outline"), graph: readOpen("graph"), databases: readOpen("databases"), backlinks: readOpen("backlinks"), related: readOpen("related"), hints: readOpen("hints"), properties: readOpen("properties"), ai: readOpen("ai"),
  }));
  const [counts, setCounts] = useState<{ backlinks: number; properties: number; propertiesPresent: number; outline: number }>({ backlinks: 0, properties: 0, propertiesPresent: 0, outline: 0 });
  /** Entries of the journal section's day — for the head's count, reported by the section itself. */
  const [journalCount, setJournalCount] = useState(0);
  const [menuAt, setMenuAt] = useState<{ id: SectionId; x: number; y: number } | null>(null);
  // Database context of the active note (plan P4). Same cached source as the
  // context line in the document head, so both always agree.
  const [dbContext, setDbContext] = useState<NoteDatabaseContext>(EMPTY_NOTE_DATABASE_CONTEXT);

  // Identifies this surface in the change event, so it does not re-read the
  // store because of its own write. useId is stable per instance and pure —
  // a random id in the render body is not (react-hooks/purity).
  const source = useId();

  useEffect(() => {
    let alive = true;
    const read = (e?: Event) => {
      if (e && (e as CustomEvent<{ source?: string }>).detail?.source === source) return;
      void loadBarLayout("rightSections", vaultPath).then((v) => {
        if (alive) setLayout(v);
      });
    };
    read();
    window.addEventListener(BAR_LAYOUT_CHANGED_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(BAR_LAYOUT_CHANGED_EVENT, read);
    };
  }, [vaultPath, source]);

  useEffect(() => {
    if (!activePath || !vaultAdapter || !queryService || !/\.md$/i.test(activePath)) {
      setDbContext(EMPTY_NOTE_DATABASE_CONTEXT);
      return;
    }
    let cancelled = false;
    void loadNoteDatabaseContextCached(vaultAdapter, queryService, activePath, fileTreeVersion).then((ctx) => {
      if (!cancelled) setDbContext(ctx);
    });
    return () => {
      cancelled = true;
    };
  }, [activePath, vaultAdapter, queryService, fileTreeVersion]);

  // How much room the panel has — drives both the cosmetic degradation (via the
  // data attribute) and the calendar's structural switch (plan P3).
  const { step, ref: rootRef } = useSidebarStep();

  // Live DOM node per section, used to map a pointer's Y position onto a target row.
  const sectionEls = useRef<Partial<Record<SectionId, HTMLElement>>>({});
  const [overId, setOverId] = useState<SectionId | null>(null);

  const toggle = (id: SectionId) => {
    setOpen((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      localStorage.setItem(openKey(id), String(next[id]));
      return next;
    });
  };

  // "Open properties" from the stale-note banner (OKF v0.2 plan P3a): App
  // un-collapses the sidebar, this expands the section — and remembers it the
  // way a click would, so the panel does not snap shut on the next note.
  // While the conversation holds the column, a section asked for by name stands
  // between the week and the conversation (review O7, R2): every way that opens
  // a section of the column has to show it, docked or not.
  const [beside, setBeside] = useState<SectionId | null>(null);
  const docked = Boolean(ai?.open);
  useEffect(() => {
    setBeside(null);
  }, [docked]);
  useEffect(() => {
    const onReveal = () => {
      setBeside("properties");
      setOpen((prev) => {
        if (prev.properties) return prev;
        localStorage.setItem(openKey("properties"), "true");
        return { ...prev, properties: true };
      });
    };
    window.addEventListener("plainva-reveal-properties", onReveal);
    return () => window.removeEventListener("plainva-reveal-properties", onReveal);
  }, []);

  const persist = useCallback(
    (next: AreaOrder) => {
      setLayout(next);
      void saveBarLayout("rightSections", vaultPath, next, source).catch(settingNotSaved("settings:bar-layout"));
    },
    [vaultPath, source],
  );

  const shown = useMemo(() => {
    const all = visibleAreas(layout) as SectionId[];
    return sections ? all.filter((id) => sections.includes(id)) : all;
  }, [layout, sections]);

  const sectionAtY = useCallback((clientY: number): SectionId | null => {
    for (const sid of shown) {
      const el = sectionEls.current[sid];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return sid;
    }
    return null;
  }, [shown]);

  // Press and hold on the header, then drag (plan E10). The handle is gone; it
  // lives on in Settings, where a list is being arranged rather than used.
  const dropRef = useRef<SectionId | null>(null);
  const { dragId, handlers, consumeDragClick } = useHoldDrag({
    onMove: (_id, ev) => {
      const target = sectionAtY(ev.clientY);
      dropRef.current = target;
      setOverId(target);
    },
    onDrop: (id) => {
      const to = dropRef.current;
      dropRef.current = null;
      setOverId(null);
      if (!to || to === id) return;
      const target = layout.order.indexOf(to);
      if (target >= 0) persist(moveArea(layout, id, target, spec()));
    },
    onCancel: () => {
      dropRef.current = null;
      setOverId(null);
    },
  });

  const setBacklinksCount = useCallback((n: number) => setCounts((c) => (c.backlinks === n ? c : { ...c, backlinks: n })), []);

  // Related notes (plan KI-Harness P2b-4): asked here, so the head's count and whether the section
  // shows hold while it is collapsed. Only the central window has search by meaning; elsewhere null.
  const related = useRelatedNotes(activePath);
  // Calm hints at the open note (plan KI-Harness P8-3): asked of the editor's text once typing rests, here, so the
  // head's count and whether the section shows hold while it is collapsed. Only the central window has the session.
  const [hintDoc, setHintDoc] = useState<{ path: string; content: string } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const take = (d: ActiveDoc) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setHintDoc(d.kind === "markdown" && d.path ? { path: d.path, content: d.content } : null), HINT_TEXT_SETTLE_MS);
    };
    take(activeDocument.get());
    const off = activeDocument.subscribe(take);
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, []);
  const hintSession = useDesktopAiSession();
  const hints = useNoteHints(hintSession, hintDoc?.path ?? null, hintDoc?.content ?? null);
  const jumpTo = (jump: RelatedJump) => {
    setPendingSearchJump(jump);
    onOpenPath(jump.path);
    window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: jump.path } }));
  };

  // Header badges stay accurate even while a section is collapsed: compute the
  // counts here (cheaply) instead of relying on the body components, which only
  // mount when their section is expanded.
  // The lifecycle rows count only where the panel shows them (plan Oberfläche O7, D11): while the AI is on, or the
  // note carries trust fields.
  const aiOn = useAiOn(hintSession);
  useEffect(() => {
    const update = (d: ActiveDoc) => setCounts((c) => {
      const props = d.kind === "markdown" ? propertySectionCounts(d.content, aiOn) : { present: 0, shown: 0 };
      const outline = d.kind === "markdown" ? parseHeadings(d.content).length : 0;
      return c.properties === props.shown && c.propertiesPresent === props.present && c.outline === outline
        ? c
        : { ...c, properties: props.shown, propertiesPresent: props.present, outline };
    });
    update(activeDocument.get());
    return activeDocument.subscribe(update);
  }, [aiOn]);

  useEffect(() => {
    let alive = true;
    if (queryService && activePath && /\.md$/i.test(activePath)) {
      queryService.getBacklinks(activePath, { visibleOnly: true })
        .then((l) => { if (alive) setBacklinksCount(l.length); })
        .catch(() => { if (alive) setBacklinksCount(0); });
    } else {
      setBacklinksCount(0);
    }
    return () => { alive = false; };
  }, [activePath, queryService, fileTreeVersion, setBacklinksCount]);

  const meta: Record<SectionId, { title: string; icon: ReactNode; count?: number; pad: boolean; action?: ReactNode }> = {
    calendar: { title: t("rightPanel.calendar", { defaultValue: "Kalender" }), icon: <CalendarDays size={ICON.ui} />, pad: false },
    journal: {
      title: t("rightPanel.journal"),
      icon: <NotebookPen size={ICON.ui} />,
      count: journalCount,
      pad: true,
      // The way to write is a button in the head, not a field in the column: a
      // 250-px column has no room for one, and the capture dialog is the one
      // place an entry is written (finding 2026-09-22).
      action: onCaptureJournal && (
        <IconButton
          label={t("journal.newEntry")}
          onClick={() => onCaptureJournal(activeDailyDate ?? null)}
          data-testid="right-journal-new"
        >
          <Pen size={ICON.ui} />
        </IconButton>
      ),
    },
    outline: { title: t("rightPanel.outline", { defaultValue: "Gliederung" }), icon: <List size={ICON.ui} />, count: counts.outline, pad: true },
    graph: { title: t("rightPanel.graph", { defaultValue: "Graph" }), icon: <Waypoints size={ICON.ui} />, pad: true },
    // The number of databases this note is a row of — the head says how many
    // blocks the section holds, like every other head.
    databases: { title: t("rightPanel.databases", { defaultValue: "Datenbanken" }), icon: <Database size={ICON.ui} />, count: dbContext.memberships.length, pad: true },
    backlinks: { title: t("rightPanel.backlinks", { defaultValue: "Backlinks" }), icon: <LinkIcon size={ICON.ui} />, count: counts.backlinks, pad: true },
    related: {
      title: t("rightPanel.related"),
      icon: <Search size={ICON.ui} />,
      count: relatedCount(related),
      pad: true,
      action: activePath && <RelatedNotesMenu path={activePath} answer={related} />,
    },
    hints: {
      title: t("rightPanel.hints"),
      icon: <Lightbulb size={ICON.ui} />,
      count: noteHintsCount(hints),
      pad: true,
      action: hintDoc && hintSession && <NoteHintsMenu session={hintSession} path={hintDoc.path} answer={hints} />,
    },
    properties: { title: t("rightPanel.properties", { defaultValue: "Eigenschaften" }), icon: <SlidersHorizontal size={ICON.ui} />, count: counts.properties, pad: true },
    // The head is the way in: it opens the conversation in the column's full height (plan Oberfläche O7), it does not
    // unfold a bounded copy of it among the sections.
    ai: { title: t("ai.title"), icon: <Sparkles size={ICON.ui} />, pad: false },
  };

  const renderBody = (id: SectionId) => {
    if (id === "calendar") {
      return <CalendarWidget weekRow={step === "minimal"} onOpenDaily={onSelectDate} onOpenCalendarDay={onOpenCalendarDay} onPickDay={onPickCalendarDay} onOpenNote={(p) => onOpenPath(p)} loadMarkedDates={loadMarkedDates} activeDate={activeDailyDate} refreshToken={refreshToken} />;
    }
    if (id === "journal") {
      // The journal of the day the sidebar is about: the open daily note's day, otherwise today.
      return onOpenJournal ? <JournalSidebarSection activeDate={activeDailyDate ?? null} onOpenPath={onOpenPath} onOpenJournal={onOpenJournal} onCount={setJournalCount} /> : null;
    }
    if (id === "outline") return <OutlineSection />;
    if (id === "graph") return <Suspense fallback={null}><GraphContextSection activePath={activePath} onOpenPath={onOpenPath} onOpenPathInSplit={onOpenPathInSplit} /></Suspense>;
    if (id === "databases") return <NoteDatabasesSection context={dbContext} activePath={activePath} onOpenPath={onOpenPath} />;
    if (id === "backlinks") return <BacklinksPanel activePath={activePath} onOpenPath={onOpenPath} embedded />;
    if (id === "related") return activePath ? <RelatedNotesList path={activePath} answer={related} onOpenNote={(path) => onOpenPath(path)} onJump={jumpTo} /> : null;
    if (id === "hints") return hintDoc && hintSession ? <NoteHintsList session={hintSession} path={hintDoc.path} answer={hints} onOpenNote={(path) => onOpenPath(path)} onJump={jumpTo} /> : null;
    return <PropertiesSection onOpenPath={onOpenPath} />;
  };

  /** A section with nothing to show disappears entirely (plan E6) — it used to
   *  keep a greyed-out header, which is why the panel felt cluttered with dead
   *  rows on notes that have no properties, backlinks or database membership. */
  const hasContent = (id: SectionId): boolean =>
    id === "calendar"
    // The journal head stays even on an empty day: it is where an entry is
    // WRITTEN, and a surface you reach for cannot disappear when it is empty.
    || (id === "journal" && Boolean(onOpenJournal))
    || (id === "graph" && Boolean(activePath && /\.md$/i.test(activePath)))
    || (id === "databases" && hasNoteDatabaseContext(dbContext))
    || (id === "outline" && counts.outline > 0)
    || (id === "backlinks" && counts.backlinks > 0)
    // Hints, or a paused note — the section is where its pause is lifted.
    || (id === "related" && (relatedCount(related) > 0 || related?.kind === "paused"))
    // The same for the calm hints (plan P8-3): hints, or a paused note.
    || (id === "hints" && (noteHintsCount(hints) > 0 || hints?.kind === "paused"))
    // Present, not shown: the two pinned lifecycle rows exist for every note,
    // and a note without any frontmatter of the user's keeps no section.
    || (id === "properties" && counts.propertiesPresent > 0)
    // The dock exists only while the AI is on, and only where its session runs.
    || (id === "ai" && Boolean(ai));

  // The conversation holds the column (plan Oberfläche O7, M6): the calendar above it as one week, the conversation in
  // the rest of the height; the other sections come back as they were when it closes. The week row is the calendar's
  // own narrow form — the same days, marks and actions as the month.
  if (ai?.open) {
    const week = shown.includes("calendar");
    return (
      <div ref={rootRef} className="pv-side-right pv-side-right--ai" data-side-step={step} data-testid="right-ai-column">
        {week && (
          <div className="pv-side-week" data-testid="right-week-strip">
            <AreaBoundary area="section:calendar" resetKey={activePath ?? ""} size="section">
              {() => <CalendarWidget weekRow onOpenDaily={onSelectDate} onOpenCalendarDay={onOpenCalendarDay} onPickDay={onPickCalendarDay} onOpenNote={(p) => onOpenPath(p)} loadMarkedDates={loadMarkedDates} activeDate={activeDailyDate} refreshToken={refreshToken} />}
            </AreaBoundary>
          </div>
        )}
        {beside && (
          <section className="pv-side-section" data-testid={`right-beside-${beside}`} style={{ borderBottom: "1px solid var(--border-color-light)", flexShrink: 0, maxHeight: "45%", overflow: "auto" }}>
            <SectionHead aria-expanded onClick={() => setBeside(null)} icon={meta[beside].icon} title={meta[beside].title} />
            <div className={meta[beside].pad ? "pv-side-section-body" : "pv-side-section-body pv-side-section-body--flush"}>
              <AreaBoundary area={`section:${beside}`} resetKey={activePath ?? ""} size="section">{() => renderBody(beside)}</AreaBoundary>
            </div>
          </section>
        )}
        <AreaBoundary area="section:ai" resetKey="" size="section">
          {() => <Suspense fallback={null}><AiDockSection {...ai} /></Suspense>}
        </AreaBoundary>
      </div>
    );
  }

  return (
    // The panel ALWAYS reserves its scrollbar's room (`.pv-side-right`), and
    // the step is read from this element's border box: a section that opens
    // and makes the panel scroll changes neither (finding 2026-10-06).
    <div
      ref={rootRef}
      className="custom-scrollbar pv-side-right"
      data-side-step={step}
      style={{ width: "100%", height: "100%", background: "var(--bg-secondary)", display: "flex", flexDirection: "column", minHeight: 0 }}
    >
      {shown.filter(hasContent).map((id) => {
        const m = meta[id];
        const drag = handlers(id);
        const isOpen = open[id];
        const isOver = overId === id && dragId !== null && dragId !== id;
        return (
          <section
            key={id}
            className="pv-side-section"
            ref={(el) => { if (el) sectionEls.current[id] = el; else delete sectionEls.current[id]; }}
            style={{ borderBottom: "1px solid var(--border-color-light)", borderTop: isOver ? "2px solid var(--accent-color)" : "2px solid transparent", opacity: dragId === id ? 0.6 : undefined }}
          >
            <div style={{ display: "flex", alignItems: "center", position: "relative" }}>
              <SectionHead
                {...drag}
                onClick={() => {
                  if (consumeDragClick()) return;
                  if (id === "ai") ai?.onOpen();
                  else toggle(id);
                }}
                onContextMenu={(e) => {
                  // A right-click means "menu", so the pending hold is dropped.
                  drag.onContextMenu();
                  e.preventDefault();
                  setMenuAt({ id, x: e.clientX, y: e.clientY });
                }}
                aria-expanded={id === "ai" ? false : isOpen}
                data-section-head={id}
                style={{ cursor: dragId === id ? "grabbing" : undefined }}
                icon={m.icon}
                title={m.title}
                count={m.count !== undefined && m.count > 0 ? <span className="pv-badge pv-badge--accent">{m.count}</span> : null}
                chevronStyle={{ transition: "transform var(--dur-2) var(--ease-1)", transform: isOpen && id !== "ai" ? "none" : "rotate(-90deg)" }}
              />
              {/* One action beside the head, outside the collapse button — a
                  button inside a button is invalid and stops working. */}
              {m.action}
            </div>
            {/* One boundary per section (stability plan R3): a section that
                fails stays a section; the editor beside it is not touched. */}
            {isOpen && id !== "ai" && <div className={m.pad ? "pv-side-section-body" : "pv-side-section-body pv-side-section-body--flush"}><AreaBoundary area={`section:${id}`} resetKey={activePath ?? ""} size="section">{() => renderBody(id)}</AreaBoundary></div>}
          </section>
        );
      })}

      {menuAt && (
        <MenuSurface
          open
          onClose={() => setMenuAt(null)}
          at={{ x: menuAt.x, y: menuAt.y }}
          minWidth={188}
          ariaLabel={meta[menuAt.id].title}
        >
          <MenuLabel>{meta[menuAt.id].title}</MenuLabel>
          <MenuItem
            icon={<ArrowUp size={ICON.ui} />}
            onClick={() => {
              persist(moveArea(layout, menuAt.id, 0, spec()));
              setMenuAt(null);
            }}
          >
            {t("bars.moveUp", { defaultValue: "Nach oben" })}
          </MenuItem>
          <MenuItem
            icon={<EyeOff size={ICON.ui} />}
            onClick={() => {
              persist(setAreaVisible(layout, menuAt.id, false, spec()));
              setMenuAt(null);
            }}
          >
            {t("bars.hide", { defaultValue: "Ausblenden" })}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<SettingsIcon size={ICON.ui} />}
            onClick={() => {
              openBarSettings();
              setMenuAt(null);
            }}
          >
            {t("bars.customize", { defaultValue: "Leisten anpassen…" })}
          </MenuItem>
        </MenuSurface>
      )}
    </div>
  );
}
