import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { AreaBoundary, EmptyState, requestCalendarDay, requestCalendarNewEventDay, requestNew, toast } from "@plainva/ui";
import { useDailyNoteAction } from "../hooks/useDailyNoteAction";
import { useCloudServices } from "../hooks/useCloudServices";
import { useVault } from "../contexts/VaultContext";
import { COMPARISON_PREFIX } from "../services/comparisonWindow";
const ComparisonWindow = deferredPart(() => import("./ComparisonWindow").then((m) => m.ComparisonWindow));
import { AI_TAB_PATH, CALENDAR_TAB_PATH, COMMENTS_TAB_PATH, GRAPH_TAB_PATH, JOURNAL_TAB_PATH, MAIL_TAB_PATH, TASKS_TAB_PATH, TODAY_TAB_PATH, tabAreaName } from "./graph/virtualPaths";
import { deferredPart } from "../lib/deferredParts";

const Editor = deferredPart(() => import("./Editor").then((m) => m.Editor));
const BaseViewer = deferredPart(() => import("./BaseViewer").then((m) => m.BaseViewer));
const VaultGraphView = deferredPart(() => import("./graph/VaultGraphView").then((m) => m.VaultGraphView));
const TasksView = deferredPart(() => import("./tasks/TasksView").then((m) => m.TasksView));
const CalendarView = deferredPart(() => import("./pimcal/CalendarView").then((m) => m.CalendarView));
const MailView = deferredPart(() => import("./mail/MailView").then((m) => m.MailView));
const CommentsOverview = deferredPart(() => import("./comments/CommentsOverview").then((m) => m.CommentsOverview));
const JournalView = deferredPart(() => import("./journal/JournalView").then((m) => m.JournalView));
const TodayView = deferredPart(() => import("./today/TodayView").then((m) => m.TodayView));

interface Props {
  path: string;
  onCloseTab: () => void;
  /** True for the pane the user last worked in — drives the status channel. */
  isActivePane: boolean;
  onOpenPath: (path: string) => void;
  /** Open in the OTHER pane of this window (graph "open in split"). */
  onOpenInSplit?: (path: string) => void;
  onToggleBookmark?: (path: string) => void;
  isBookmarked?: boolean;
  /** Split this window's editor area; absent when the window is already split. */
  onSplit?: (direction: "vertical" | "horizontal") => void;
  activeSplitDirection?: "vertical" | "horizontal";
}

/**
 * What one pane of an auxiliary window shows (multi-window P4).
 *
 * The same switch the central window makes, minus the chrome an auxiliary
 * window does not have: no image viewer toolbar wired to bookmarks and
 * cascade delete, no peek. Extracted from `AuxApp` so the shell stays about
 * panes, tabs and the bus, and the content mapping lives in one place.
 */
export function AuxPane({ path, onCloseTab, isActivePane, onOpenPath, onOpenInSplit, onToggleBookmark, isBookmarked, onSplit, activeSplitDirection }: Props) {
  const { t } = useTranslation();
  const fallback = <EmptyState>{t("common.loading")}</EmptyState>;
  const openDailyHere = useDailyNoteAction((p) => onOpenPath(p));
  // "New event" only with a calendar account, as in the central window (review of c5, round 1).
  const { vaultPath, pimRuntime } = useVault();
  const cloudServices = useCloudServices(vaultPath, pimRuntime);

  // One boundary per tab, as in the central window (stability plan R3).
  return (
    <AreaBoundary area={tabAreaName(path)} resetKey={path} exit={{ label: t("tabMenu.close"), onExit: onCloseTab }}>{() => (
    <Suspense fallback={fallback}>
      {path.startsWith(COMPARISON_PREFIX) ? <ComparisonWindow key={path} path={path} onClose={onCloseTab} /> : path === GRAPH_TAB_PATH ? (
        <VaultGraphView
          onOpenPath={(p) => onOpenPath(p)}
          onOpenInSplit={(p) => (onOpenInSplit ?? onOpenPath)(p)}
          onToggleBookmark={onToggleBookmark}
        />
      ) : path === TASKS_TAB_PATH ? (
        <TasksView onOpenPath={(p) => onOpenPath(p)} />
      ) : path === CALENDAR_TAB_PATH ? (
        <CalendarView onOpenPath={(p) => onOpenPath(p)} isActivePane={isActivePane} />
      ) : path === MAIL_TAB_PATH ? (
        <MailView onOpenPath={(p) => onOpenPath(p)} isActivePane={isActivePane} />
      ) : path === COMMENTS_TAB_PATH ? (
        <CommentsOverview onOpenPath={(p) => onOpenPath(p)} />
      ) : path === JOURNAL_TAB_PATH ? (
        <JournalView onOpenPath={(p) => onOpenPath(p)} />
      ) : path === TODAY_TAB_PATH ? (
        // The day of THIS window's vault. An appointment and a new one go to
        // this window's calendar tab; the daily note opens here as well.
        <TodayView
          onOpenPath={(p) => onOpenPath(p)}
          onOpenInSplit={onOpenInSplit}
          onOpenDaily={(d) => void openDailyHere(d)}
          onOpenEvent={(dayKey, e) => {
            requestCalendarDay(dayKey, { event: { accountId: e.accountId, calendarId: e.calendarId, uid: e.uid, startTs: e.start.ts } });
            onOpenPath(CALENDAR_TAB_PATH);
          }}
          onOpenJournal={() => onOpenPath(JOURNAL_TAB_PATH)}
          onNewEvent={cloudServices.calendar ? (dayKey) => {
            requestCalendarDay(dayKey);
            requestCalendarNewEventDay(dayKey);
            onOpenPath(CALENDAR_TAB_PATH);
            requestNew("event");
          } : undefined}
          onHandoverTask={(text) => {
            onOpenPath(TASKS_TAB_PATH);
            requestNew("task", text);
            toast.info(t("journal.handoverTask"));
          }}
        />
      ) : path === AI_TAB_PATH ? (
        // AI v1 runs in the central window: it owns the write paths, and the
        // native egress answers no other window. Said, not silently drawn as a note.
        <EmptyState>{t("ai.empty.mainWindowOnly")}</EmptyState>
      ) : path.endsWith(".base") ? (
        <BaseViewer key={path} activePath={path} onOpenPath={(p) => onOpenPath(p)} onCloseTab={onCloseTab} />
      ) : (
        <Editor
          key={path}
          activePath={path}
          isBookmarked={isBookmarked}
          onToggleBookmark={onToggleBookmark ? () => onToggleBookmark(path) : undefined}
          onOpenPath={(p) => onOpenPath(p)}
          onSplit={onSplit}
          activeSplitDirection={activeSplitDirection}
          isActivePane={isActivePane}
        />
      )}
    </Suspense>
    )}</AreaBoundary>
  );
}
