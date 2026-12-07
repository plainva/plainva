import { useId, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { settingNotSaved } from "../services/settingNotSaved";
import { useTranslation } from "react-i18next";
import { CalendarDays, ChevronDown, ChevronUp, Command, HelpCircle, SlidersHorizontal, ListChecks, Mail, MessageSquare, NotebookText, Search, Settings, Sparkles, Waypoints, ArrowUp, EyeOff, Settings as SettingsIcon, SquareArrowOutUpRight } from "lucide-react";
import {
  ICON,
  MenuSurface,
  MenuItem,
  MenuSeparator,
  MenuLabel,
  useHoldDrag,
  visibleAreas,
  moveArea,
  setAreaVisible,
  sanitizeAreaOrder,
  type AreaOrder,
  NEW_ITEMS,
  TODAY_ICON,
} from "@plainva/ui";
import { useVault } from "../contexts/VaultContext";
import { CALENDAR_TAB_PATH, COMMENTS_TAB_PATH, GRAPH_TAB_PATH, JOURNAL_TAB_PATH, MAIL_TAB_PATH, TASKS_TAB_PATH, TODAY_TAB_PATH } from "./graph/virtualPaths";
import {
  BAR_LAYOUT_CHANGED_EVENT,
  openBarSettings,
  barDef,
  loadBarLayout,
  saveBarLayout,
  RIBBON_AREA_IDS,
} from "@plainva/ui";

/**
 * App ribbon: the slim vertical action rail left of the sidebar, Obsidian-style.
 * It carries VAULT-WIDE actions that otherwise hide behind shortcuts.
 *
 * Since 2026-07-27 (plan § 2) the rail shares ONE model with both sidebars:
 * a single ordered list with a visible line, per vault, inherited from the
 * global default. Press and hold (~400 ms) lifts a button; a short click stays
 * a click; right-click carries the same actions without holding.
 *
 * The bottom group (help, settings) is deliberately outside that model — not a
 * runtime check but a structural fact, which is what keeps Settings and the
 * command palette reachable no matter what the user hides (E3). Hidden actions
 * stay available through the command palette.
 */

/** Derived, not written out again: a second hand-kept list of the same ids
 *  drifts the moment the rail gains an action — as it just did. */
type RibbonId = (typeof RIBBON_AREA_IDS)[number];
let cachedSpec: ReturnType<typeof barDef>["spec"] | null = null;
/**
 * Read on first use, not while this module LOADS (C20): reaching across a
 * package boundary at module-init time is the shape that shipped a white
 * window twice. Memoised — the bar definition is static.
 */
const spec = () => (cachedSpec ??= barDef("ribbon").spec);

export interface AppRibbonProps {
  onNewNote: () => void;
  onNewFolder: () => void;
  onNewBase: () => void;
  onQuickSwitcher: () => void;
  onDailyNote: () => void;
  onOpenGraph: () => void;
  onOpenTasks: () => void;
  /** Absent while no cloud account carries the service (gating, mockup 6). */
  onOpenCalendar?: () => void;
  onOpenMail?: () => void;
  /**
   * Not gated: comments hang on a vault, not on a cloud account. A plain vault
   * keeps them beside its own notes, so the overview always has an answer.
   */
  onOpenComments: () => void;
  /** The journal stream (plan Journal, J5) - like comments it hangs on the vault, not on an account. */
  onOpenJournal: () => void;
  /** "Today": one day on one surface (plan C5); absent in a test that does not ask for it. */
  onOpenToday?: () => void;
  /**
   * The AI companion (plan KI-Harness §19.1). Absent while the per-device
   * switch "Plainva AI (Beta)" is off — the rail then has no such button.
   */
  onOpenAi?: () => void;
  /** How many things of the AI wait for a decision (plan KI-Oberflächen K11): the button carries a dot and says the number. */
  aiWaiting?: number;
  /** Something of the AI asks for a look that no number counts — a question of the running conversation, a skill
   *  waiting for an approval (review O7, R3; F71): a dot, and the label says that something waits. */
  aiAttention?: boolean;
  /**
   * Pop a singleton view out into its own window (multi-window P2). Only the
   * four views have one: a rail button like "new note" is an action, and an
   * action has no place to be shown.
   */
  onOpenViewInNewWindow?: (path: string) => void;
  onCommandPalette: () => void;
  onShortcuts: () => void;
  onSettings: () => void;
}

interface RibbonAction {
  key: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  /** Virtual path, for the views that can live in their own window. */
  windowPath?: string;
  testId?: string;
  /** Something waits behind this button that no number counts (a question of the AI's conversation, a waiting skill): a dot on its corner. */
  dot?: boolean;
  /** How many things wait behind this button (the AI's "To decide", mockup M10): the number on its corner. */
  count?: number;
}

export function AppRibbon(props: AppRibbonProps) {
  const { t } = useTranslation();
  const { vaultPath } = useVault();
  const [layout, setLayout] = useState<AreaOrder>(() => sanitizeAreaOrder(undefined, spec()));
  const [overId, setOverId] = useState<RibbonId | null>(null);
  const [menuAt, setMenuAt] = useState<{ id: RibbonId; x: number; y: number } | null>(null);
  const railRef = useRef<HTMLElement | null>(null);

  // Identifies this surface in the change event, so it does not re-read the
  // store because of its own write. useId is stable per instance and pure —
  // a random id in the render body is not (react-hooks/purity).
  const source = useId();

  useEffect(() => {
    let alive = true;
    const read = (e?: Event) => {
      if (e && (e as CustomEvent<{ source?: string }>).detail?.source === source) return;
      void loadBarLayout("ribbon", vaultPath).then((v) => {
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

  const persist = useCallback(
    (next: AreaOrder) => {
      setLayout(next);
      void saveBarLayout("ribbon", vaultPath, next, source).catch(settingNotSaved("settings:bar-layout"));
    },
    [vaultPath, source],
  );

  /** Every action the rail COULD carry, keyed by id. Gated services are absent
   *  entirely — they cannot be arranged into a rail that has no such account. */
  const catalog: Partial<Record<RibbonId, RibbonAction>> = {
    // The four creation entries wear the "New …" catalog's words and icons
    // (Design-Runde E4) — the same the sidebar menu, the palette and the phone's
    // FAB show for the same thing.
    new: { key: "new", label: t(NEW_ITEMS.note.titleKey, { defaultValue: NEW_ITEMS.note.titleDefault }), icon: <NEW_ITEMS.note.icon size={ICON.head} />, run: props.onNewNote, testId: "ribbon-new" },
    // Same creation family as the "+" menu beside the search field, and the
    // same target rule: the selected folder, the selected file's parent, or the
    // vault root. The daily note ignores all that — it belongs in the folder
    // the settings name for it.
    newFolder: { key: "newFolder", label: t(NEW_ITEMS.folder.titleKey, { defaultValue: NEW_ITEMS.folder.titleDefault }), icon: <NEW_ITEMS.folder.icon size={ICON.head} />, run: props.onNewFolder, testId: "ribbon-new-folder" },
    newBase: { key: "newBase", label: t(NEW_ITEMS.base.titleKey, { defaultValue: NEW_ITEMS.base.titleDefault }), icon: <NEW_ITEMS.base.icon size={ICON.head} />, run: props.onNewBase, testId: "ribbon-new-base" },
    open: { key: "open", label: t("editor.openFile", { defaultValue: "Datei öffnen" }), icon: <Search size={ICON.head} />, run: props.onQuickSwitcher },
    daily: { key: "daily", label: t(NEW_ITEMS.daily.titleKey, { defaultValue: NEW_ITEMS.daily.titleDefault }), icon: <NEW_ITEMS.daily.icon size={ICON.head} />, run: props.onDailyNote },
    graph: { key: "graph", label: t("graph.open", { defaultValue: "Graph öffnen" }), icon: <Waypoints size={ICON.head} />, run: props.onOpenGraph, testId: "ribbon-graph", windowPath: GRAPH_TAB_PATH },
    tasks: { key: "tasks", label: t("tasks.openTasks", { defaultValue: "Aufgaben öffnen" }), icon: <ListChecks size={ICON.head} />, run: props.onOpenTasks, testId: "ribbon-tasks", windowPath: TASKS_TAB_PATH },
    ...(props.onOpenCalendar
      ? { calendar: { key: "calendar", label: t("pim.openCalendar", { defaultValue: "Kalender öffnen" }), icon: <CalendarDays size={ICON.head} />, run: props.onOpenCalendar, testId: "ribbon-calendar", windowPath: CALENDAR_TAB_PATH } }
      : {}),
    ...(props.onOpenMail
      ? { mail: { key: "mail", label: t("mail.openMail", { defaultValue: "E-Mail öffnen" }), icon: <Mail size={ICON.head} />, run: props.onOpenMail, testId: "ribbon-mail", windowPath: MAIL_TAB_PATH } }
      : {}),
    comments: { key: "comments", label: t("comments.commentOverview", { defaultValue: "Offene Kommentare" }), icon: <MessageSquare size={ICON.head} />, run: props.onOpenComments, testId: "ribbon-comments", windowPath: COMMENTS_TAB_PATH },
    journal: { key: "journal", label: t("journal.open", { defaultValue: "Journal öffnen" }), icon: <NotebookText size={ICON.head} />, run: props.onOpenJournal, testId: "ribbon-journal", windowPath: JOURNAL_TAB_PATH },
    // The phone's Today wears the sun in its bar; the desktop's button is the same surface.
    ...(props.onOpenToday
      ? { today: { key: "today", label: t("today.open", { defaultValue: "Heute öffnen" }), icon: <TODAY_ICON size={ICON.head} />, run: props.onOpenToday, testId: "ribbon-today", windowPath: TODAY_TAB_PATH } }
      : {}),
    palette: { key: "palette", label: t("palette.title", { defaultValue: "Befehls-Palette" }), icon: <Command size={ICON.head} />, run: props.onCommandPalette },
    ...(props.onOpenAi
      ? { ai: { key: "ai", label: props.aiWaiting ? `${t("ai.ask")} · ${t("ai.waitingCount", { count: props.aiWaiting })}` : props.aiAttention ? `${t("ai.ask")} · ${t("ai.waitingSomething")}` : t("ai.ask"), icon: <Sparkles size={ICON.head} />, run: props.onOpenAi, testId: "ribbon-ai", count: props.aiWaiting ?? 0, dot: !props.aiWaiting && Boolean(props.aiAttention) } }
      : {}),
  };

  const bottom: RibbonAction[] = [
    { key: "help", label: t("shortcuts.showShortcuts", { defaultValue: "Tastaturkürzel anzeigen" }), icon: <HelpCircle size={ICON.head} />, run: props.onShortcuts, testId: "ribbon-help" },
    { key: "settings", label: t("shortcuts.openSettings", { defaultValue: "Einstellungen öffnen" }), icon: <Settings size={ICON.head} />, run: props.onSettings, testId: "ribbon-settings" },
  ];

  // Whether areas are scrolled away above or below (c5 review, round 2): the column says so with a quiet chevron.
  const areasRef = useRef<HTMLDivElement | null>(null);
  const [hiddenAreas, setHiddenAreas] = useState<{ up: boolean; down: boolean }>({ up: false, down: false });
  const measureAreas = useCallback(() => {
    const el = areasRef.current;
    if (!el) return;
    const up = el.scrollTop > 1;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setHiddenAreas((prev) => (prev.up === up && prev.down === down ? prev : { up, down }));
  }, []);
  useEffect(() => {
    const el = areasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureAreas);
    observer.observe(el);
    measureAreas();
    return () => observer.disconnect();
  }, [measureAreas]);

  const shown = useMemo(
    () => (visibleAreas(layout) as RibbonId[]).filter((id) => catalog[id] !== undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, props.onOpenCalendar, props.onOpenMail, props.onOpenToday, props.onOpenAi, props.aiWaiting, props.aiAttention],
  );

  /** Which slot the pointer currently sits over (the rail is vertical). */
  const slotAt = useCallback((clientY: number): RibbonId | null => {
    const rail = railRef.current;
    if (!rail) return null;
    const buttons = Array.from(rail.querySelectorAll<HTMLElement>("[data-ribbon-key]"));
    for (const b of buttons) {
      const r = b.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return (b.dataset.ribbonKey as RibbonId) ?? null;
    }
    return null;
  }, []);

  const dropRef = useRef<RibbonId | null>(null);
  const { dragId, handlers, consumeDragClick } = useHoldDrag({
    onMove: (_id, ev) => {
      const target = slotAt(ev.clientY);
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

  const renderAction = (a: RibbonAction, sortable: boolean) => {
    const drag = sortable ? handlers(a.key) : null;
    const lifted = dragId === a.key;
    const isOver = sortable && overId === a.key && dragId !== null && dragId !== a.key;
    return (
      <button
        key={a.key}
        data-ribbon-key={sortable ? a.key : undefined}
        className={a.dot || a.count ? "pv-iconbtn pv-iconbtn--dot" : "pv-iconbtn"}
        aria-label={a.label}
        data-tip={a.label}
        data-testid={a.testId}
        {...(drag ?? {})}
        onClick={() => {
          if (sortable && consumeDragClick()) return;
          a.run();
        }}
        onContextMenu={
          sortable
            ? (e) => {
                drag?.onContextMenu();
                e.preventDefault();
                setMenuAt({ id: a.key as RibbonId, x: e.clientX, y: e.clientY });
              }
            : undefined
        }
        style={{
          width: 30,
          height: 30,
          opacity: lifted ? 0.85 : 1,
          boxShadow: lifted ? "var(--shadow-2)" : undefined,
          background: lifted ? "var(--bg-primary)" : undefined,
          borderTop: isOver ? "2px solid var(--accent-color)" : "2px solid transparent",
          touchAction: "none",
        }}
      >
        {a.icon}
        {a.count ? (
          <span className="pv-iconbtn-dot pv-iconbtn-dot--count" aria-hidden="true" data-testid={`${a.testId ?? a.key}-count`}>
            {a.count}
          </span>
        ) : (
          a.dot && <span className="pv-iconbtn-dot" aria-hidden="true" data-testid={`${a.testId ?? a.key}-dot`} />
        )}
      </button>
    );
  };

  return (
    <nav
      ref={railRef}
      className="pv-ribbon"
      aria-label={t("ribbon.aria", { defaultValue: "Aktionsleiste" })}
      style={{
        width: 42,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "var(--space-1)",
        padding: "var(--space-2) 0",
        background: "var(--bg-secondary)",
        borderRight: "1px solid var(--border-color-light)",
      }}
    >
      {/* The areas scroll in their own column when the window is shorter than the rail (review of c5, round 1,
          M-4): help and settings below them stay in reach at any height — the rail had no answer to a short window,
          and every area more pushed "Settings" under its end. */}
      <div style={{ position: "relative", flex: "1 1 auto", minHeight: 0, width: "100%", display: "flex", flexDirection: "column" }}>
      <div
        ref={areasRef}
        onScroll={measureAreas}
        data-testid="ribbon-areas"
        style={{
          flex: "1 1 auto",
          minHeight: 0,
          width: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "var(--space-1)",
          // Room for the focus ring of the first and last button, which the scrolling column would cut.
          paddingBlock: "var(--space-1)",
          overflowY: "auto",
          overflowX: "hidden",
          scrollbarWidth: "none",
        }}
      >
        {shown.map((id) => renderAction(catalog[id] as RibbonAction, true))}
        {/* Last of the top group, quiet: the way to arrange the rail itself
            (finding 2026-09-22). It was reachable only by right-clicking one of
            the buttons, which is a gesture one has to know about first. */}
        {renderAction(
          { key: "arrange", label: t("bars.arrange", { defaultValue: "Leisten anpassen …" }), icon: <SlidersHorizontal size={ICON.head} />, run: openBarSettings, testId: "ribbon-arrange" },
          false,
        )}
      </div>
      {/* After the column, so they are drawn over it without a layer of their own. */}
      {hiddenAreas.up && <ChevronUp aria-hidden="true" data-testid="ribbon-more-above" size={ICON.meta} style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", color: "var(--text-faint)", pointerEvents: "none" }} />}
      {hiddenAreas.down && <ChevronDown aria-hidden="true" data-testid="ribbon-more-below" size={ICON.meta} style={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", color: "var(--text-faint)", pointerEvents: "none" }} />}
      </div>
      {bottom.map((a) => renderAction(a, false))}

      {menuAt && (
        <MenuSurface
          open
          onClose={() => setMenuAt(null)}
          at={{ x: menuAt.x, y: menuAt.y }}
          minWidth={188}
          ariaLabel={catalog[menuAt.id]?.label ?? ""}
        >
          <MenuLabel>{catalog[menuAt.id]?.label ?? ""}</MenuLabel>
          {props.onOpenViewInNewWindow && catalog[menuAt.id]?.windowPath && (
            <>
              <MenuItem
                icon={<SquareArrowOutUpRight size={ICON.ui} />}
                data-testid="ribbon-menu-new-window"
                onClick={() => {
                  props.onOpenViewInNewWindow?.(catalog[menuAt.id]!.windowPath!);
                  setMenuAt(null);
                }}
              >
                {t("window.openInNewWindow")}
              </MenuItem>
              <MenuSeparator />
            </>
          )}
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
    </nav>
  );
}
