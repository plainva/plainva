import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CheckSquare, RefreshCw, CalendarClock, FileText, EyeOff, Eye, Database, Table, CalendarPlus, Repeat, Flag } from "lucide-react";
import { type PimSyncProblem, isOpenTaskState, taskNameText, resolveTaskOrdinal, setChecklistTaskPriority, setChecklistTaskState, setFrontmatterPath, setTasksPriority, deleteFrontmatterPath, updateVaultText, type ChecklistMutationResult, type TaskBoxState, type TaskRecord, trimEndChars } from "@plainva/core";
import { CalendarSyncNotice, TaskDatabaseHint, withoutTaskDatabaseLines, syncProblemsFor, errorText, TaskMetadataDetails, TaskMutationGate, useTaskViewState, filterTaskDbRows, filterTasks, groupTasksByNote, Button, Chip, EmptyState, ICON, IconButton, MenuItem, MenuLabel, MenuSurface, noteDisplayName, parseBaseConfig, Checkbox, Segmented, setNoteTaskExclusion, setPendingSearchJump, toast, toggleTaskAtIndex } from "@plainva/ui";
import { Select } from "../Select";
import { useVault, templateFolderKey, defaultCalendarKey } from "../../contexts/VaultContext";
import { useJournalCapture } from "../../hooks/useJournal";
import { useCheckboxReminders } from "../../hooks/useCheckboxReminders";
import { getSettingsStore } from "../../services/settingsStore";
import { getTaskDatabasePath, resolveTaskCompletionModel, applyTaskStatusOption, taskDbDueKey, taskDbRows, type TaskCompletionModel } from "../../services/taskDatabase";
import { createTaskInDatabase, promoteTask } from "../../services/taskPromotion";
import { templateVaultOf } from "../../services/dailyNotes";
import { providerListLabel, sendTaskToProviderList } from "../../services/pim/taskToProvider";
import { toggleTaskDone, writeTaskNote } from "../../services/taskCompletion";
import { canRepeat, consumePendingNew, describeRule, isMirroredNamespace, isRecurringAtProviderNamespace, repeatFromNamespace, RowActionList, taskRowActions, writeRepeatRule, type RepeatRule, type TaskRowCaps } from "@plainva/ui";
import { RepeatTaskModal } from "./RepeatTaskModal";
import { TaskDuplicatesNotice } from "./TaskDuplicatesNotice";
import { TaskNamesNotice } from "./TaskNamesNotice";
import { TemplateKeysNotice } from "./TemplateKeysNotice";
import { TaskCaptureBar } from "./TaskCaptureBar";
import { getConfiguredNoteType } from "../../services/newNote";
import { applyIndexChanges } from "../../services/fileActions";
import { createStandardTaskDatabase } from "../../services/taskDatabaseCreate";
import { useTaskDatabaseSetting } from "../../hooks/useTaskDatabaseSetting";
import { notifyFileOps } from "../../services/indexMdAutoUpdate";
import {
  calendarPickerOptions,
  minutesToTime,
  nextHalfHourMinutes,
  resolveDefaultCalendarKey,
  writableCalendarsOf,
  type TaskBlockValues,
} from "../../services/pim/calendarModel";
import { createTaskTimeBlock } from "../../services/pim/taskTimeBlock";
import { newWriteAction, withWriteAttempt } from "../../services/pim/remotePimTarget";
import { calendarDay, checkboxTextOfCapture, subtaskProgress } from "@plainva/ui";
import { formatDueLabel } from "@plainva/ui";
import { emptyKeptList, keptListFailed, keptListLoaded, keptListLoading, keptListMap, keptListRows } from "@plainva/ui";
import { convertDueColumnToDateTime, setDbTaskPriority, TaskPriorityFlag, TaskStateIcon, type TaskPriority } from "@plainva/ui";
import { buildPlanner, doneTasksOnDay, isOpenState, plannerRowsForTree, plannerRowsFromDb, plannerRowsFromTasks, taskDisplayText, TaskPlannerList, TaskPlannerNav, TaskTitle, useTodayKey, type CaptureResult, type InlineLinkHandlers, type PlannerRow } from "@plainva/ui";
import { openExternalUrl as openUrl } from "../../services/openExternal";
import { openLink } from "../../services/openLink";
import { useWikiResolver } from "../../hooks/useWikiResolver";
import { applyTaskDueChanges, DateJumpPopover, DuePicker, dueTimeOf, offerDueTimeColumn, overdueToDayChanges, TaskCheckButton, taskDueFailureText, taskDueKeptText, taskDueMovedText, useWeekStartDay, type DuePick, type TaskDueChange, type TaskDueOutcome } from "@plainva/ui";
import { TimeBlockModal } from "../pimcal/TimeBlockModal";

/** Task line without the `#tags` and `📅 date` — those already render as chips
 * and a due pill, so they must not appear twice in the text. One rule with the
 * planner rows and the phone (`taskDisplayText`). */
const stripTaskMeta = taskDisplayText;

interface Props {
  /** Open a note (the search-jump store already carries the line to reveal). */
  onOpenPath: (path: string, newTab?: boolean) => void;
  /**
   * Open tabs follow a renamed note. Only the owner window — the one that runs
   * the vault and its task reconciler — passes it, and only there is the
   * clean-up of task-note names offered (E12): a bulk rename has to hold that
   * reconciler, which another window's JavaScript cannot reach.
   */
  onRenamed?: (from: string, to: string) => void;
}

type StatusFilter = "open" | "done" | "all";

/** The date popover's anchor while no task is being moved. */
const NO_ANCHOR: { current: HTMLElement | null } = { current: null };


/**
 * Vault-wide Tasks view (B4) — the file-based aggregation a `.base` cannot do
 * (it is row/note-based, not line-based). Every `- [ ]`/`- [x]` in the vault,
 * grouped by note, with status/text/folder/tag/due filters. A checkbox flips the
 * marker back through the shared toggleTaskAtIndex + an atomic write; a click on
 * the task opens the note and jumps to the line. OKF-safe: tasks are ordinary
 * Markdown list items, never touched beyond the single `[ ]`/`[x]` character.
 *
 * A note opts out of aggregation with `plainva.tasks: false` in its frontmatter
 * (the truth stays in the file, syncs, is visible in Obsidian). The view hides
 * such notes by default and offers one-click hide/show per note plus a bulk
 * "hide templates" that stamps the marker into the template folder's notes.
 */
/**
 * The due date, short (E3). The desktop keeps its pill and its icon — only the
 * TEXT changes, so both shells now say "fällig heute" and "08.08." rather than
 * showing the stored day key. One rule, one wording, two shells.
 */
function DueLabel({ due }: { due: string }) {
  const { t, i18n } = useTranslation();
  return <>{formatDueLabel(due, { locale: i18n.language, t }).text}</>;
}

export function TasksView({ onOpenPath, onRenamed }: Props) {
  const { t } = useTranslation();
  const { queryService, vaultAdapter, vaultPath, fileTreeVersion, indexer, triggerFileTreeUpdate, pimRuntime } = useVault();
  // The list stays on screen while it reloads (finding 2026-09-20): `loading`
  // used to be raised on EVERY index change and the list drew nothing while it
  // was up — a blink normally, minutes of flicker while a sync moved 900 files.
  // The rows remember which query service they came from; only another vault
  // blanks the view, and a failed reload keeps what is there (lib/keptList).
  const [taskList, setTaskList] = useState(() => emptyKeptList<TaskRecord, NonNullable<typeof queryService>>());
  const tasks = useMemo(() => keptListRows(taskList, queryService ?? null), [taskList, queryService]);
  const loading = keptListLoading(taskList, queryService ?? null);
  const setTasks = useCallback((change: (prev: TaskRecord[]) => TaskRecord[]) => setTaskList((prev) => keptListMap(prev, change)), []);
  const { status, text, folder, tag, dueOnly, showHidden, subtasks, details, list, setStatus, setText, setFolder, setTag, setDueOnly, setShowHidden, setSubtasks, setDetails, setList, resetFilters } = useTaskViewState(vaultPath);
  const [templateFolder, setTemplateFolder] = useState("Templates");
  const [refreshTick, setRefreshTick] = useState(0);
  // A listTasks() call reads the FTS snapshot asynchronously. A checkbox write
  // can finish while an older read is still in flight; that older result must
  // never roll the optimistic state back to the pre-write checkbox value.
  const [taskMutationGate] = useState(() => new TaskMutationGate());
  // Standard task database (PIM plan 1a): its entries render as an own section
  // above the checkbox groups, and every checkbox row can be promoted into it.
  const [taskDb, setTaskDb] = useState<string | null>(null);
  // Read again when the settings save: a database picked there while this view
  // is open ends the "create one" hint at once (review of issue 172).
  const taskDbSetting = useTaskDatabaseSetting(vaultPath);
  // Which vault the setting above was read for: until it is known, a capture
  // must not take "no database" for an answer and file into the daily note.
  const [taskDbFor, setTaskDbFor] = useState<string | null>(null);
  const [dbRows, setDbRows] = useState<{ path: string; title: string; status: string | null; done: boolean; due: string | null; dueMinutes?: number; priority?: TaskPriority; repeat: RepeatRule | null; mirrored: boolean; providerRepeats: boolean }[] | null>(null);
  const [dbCompletion, setDbCompletion] = useState<TaskCompletionModel | null>(null);
  /** Date column of the task database — the generated occurrence writes its
   * next due date there. */
  const [dbDueKey, setDbDueKey] = useState<string | null>(null);
  /** What the duplicate finder compares task notes by — the reconciler's view
   * of the database. One object per schema, so the notice does not re-query
   * on every render. */
  const duplicatesDb = useMemo(() => (taskDb ? { dueKey: dbDueKey, completion: dbCompletion } : null), [taskDb, dbDueKey, dbCompletion]);
  /** Task whose repetition is being edited, with its current rule. */
  /**
   * The row's context menu — from the ONE list the phone's sheet and swipe read
   * (Design-Runde E2, 2026-09-04). The inline buttons on a row are this list's
   * quick subset; the menu is the whole of it. Only the capabilities are built
   * here, the list inside `RowActionList` (see there for why).
   */
  const [rowMenu, setRowMenu] = useState<{ at: { x: number; y: number }; caps: TaskRowCaps } | null>(null);
  // The capabilities are built for the point the menu opens at: a follow-up
  // picker (priority, state, due date) opens where the row was clicked. They
  // used to read the PREVIOUS menu's point from state, so the first follow-up
  // of a session opened in the window's top-left corner.
  const openRowMenu = (e: ReactMouseEvent, caps: (at: { x: number; y: number }) => TaskRowCaps) => {
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    setRowMenu({ at, caps: caps(at) });
  };
  const [repeatTarget, setRepeatTarget] = useState<{ path: string; title: string; rule: RepeatRule | null; due: string | null } | null>(null);
  const [dbStatusMenu, setDbStatusMenu] = useState<{ path: string; at: { x: number; y: number } } | null>(null);
  const dbStatusOptions = useMemo(() => {
    if (!dbCompletion) return null;
    const status = dbCompletion.kind === "checkbox" ? dbCompletion.status : dbCompletion.status;
    return status ? status.options : null;
  }, [dbCompletion]);
  const [promoteMenu, setPromoteMenu] = useState<{ task: TaskRecord; at: { x: number; y: number } } | null>(null);
  const [allBases, setAllBases] = useState<{ path: string; title: string }[]>([]);
  const [basesError, setBasesError] = useState<string | null>(null);
  // "Block time" (issue #34, wave 3): the task keeps its due DATE and gains a
  // calendar event for the window. `notePath` is the note that receives the
  // anchor (a database entry has one, a checkbox does not); `linkPath` is what
  // the event links back to.
  const [blockTarget, setBlockTarget] = useState<{ title: string; due: string | null; notePath?: string; linkPath: string } | null>(null);
  const [calendarOptions, setCalendarOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [prefCalendarKey, setPrefCalendarKey] = useState("");

  // The stage-3 task reconciler announces every finished run — re-query so a
  // remote check-off (Google Tasks etc.) shows up without relying on the
  // index-diff chain alone.
  useEffect(() => {
    const onDone = () => setRefreshTick((x) => x + 1);
    window.addEventListener("plainva-task-sync-done", onDone);
    return () => window.removeEventListener("plainva-task-sync-done", onDone);
  }, []);

  // Manual refresh: for provider-synced tasks a plain re-query is not enough —
  // trigger a real PIM cycle (pull + reconcile) first, like the calendar tab's
  // refresh button. This was the "checked off in Google Tasks doesn't update in
  // Plainva" report: the only automatic pull is the 5-minute worker timer.
  const refreshAll = useCallback(() => {
    setRefreshTick((x) => x + 1);
    if (pimRuntime) void pimRuntime.worker.triggerImmediate().catch(() => undefined);
  }, [pimRuntime]);

  // Which accounts and task lists are not being synced, and why (B2, 19.10.):
  // a list whose pull fails, or whose ticks cannot reach the notes, used to
  // leave the old state on screen without a word. Read again after every
  // cycle - the line has to go once the cause is gone.
  const [syncProblems, setSyncProblems] = useState<PimSyncProblem[]>([]);
  const [pimTick, setPimTick] = useState(0);
  useEffect(() => {
    const onCycle = (e: Event) => {
      if ((e as CustomEvent<{ status?: string }>).detail?.status !== "syncing") setPimTick((x) => x + 1);
    };
    window.addEventListener("plainva-pim-status", onCycle);
    return () => window.removeEventListener("plainva-pim-status", onCycle);
  }, []);
  useEffect(() => {
    let alive = true;
    if (!pimRuntime) {
      setSyncProblems([]);
      return;
    }
    void pimRuntime.cache
      .listSyncProblems()
      .then((problems) => {
        if (alive) setSyncProblems(syncProblemsFor(problems, "tasks"));
      })
      .catch(() => {
        if (alive) setSyncProblems([]);
      });
    return () => {
      alive = false;
    };
  }, [pimRuntime, refreshTick, pimTick]);

  useEffect(() => {
    let alive = true;
    const versionAtStart = taskMutationGate.value;
    if (!queryService) return;
    const source = queryService;
    source
      .listTasks()
      .then((rows) => {
        if (alive && taskMutationGate.canCommit(versionAtStart)) setTaskList(keptListLoaded(rows, source));
      })
      .catch(() => {
        // A reload that fails keeps the rows on screen; only a FIRST load of
        // this vault settles empty.
        if (alive && taskMutationGate.canCommit(versionAtStart)) setTaskList((prev) => keptListFailed(prev, source));
      });
    return () => {
      alive = false;
    };
  }, [queryService, fileTreeVersion, refreshTick, taskMutationGate]);

  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    getSettingsStore()
      .then((s) => s.get<string>(templateFolderKey(vaultPath)))
      .then((v) => {
        if (alive) setTemplateFolder(v || "Templates");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [vaultPath]);

  // Task-database section: configured `.base` path + its rows (title, status,
  // due — derived from the database's own column schema). Reloads with the
  // index like the checkbox list; unaffected by the checkbox filters (the rich
  // filtering lives in the `.base` itself).
  useEffect(() => {
    let alive = true;
    if (!vaultPath) {
      setTaskDb(null);
      setDbRows(null);
      return;
    }
    void (async () => {
      const db = await getTaskDatabasePath(vaultPath);
      if (!alive) return;
      setTaskDb(db);
      setTaskDbFor(vaultPath);
      if (!db || !queryService || !vaultAdapter) {
        setDbRows(null);
        return;
      }
      try {
        const config = parseBaseConfig(await vaultAdapter.readTextFile(db));
        const rows = await queryService.queryDatabaseFiles(config);
        // Completion uses the SAME shared model as the task reconciler
        // (checkbox column preferred, status options as fallback) so the view
        // can never disagree with the sync about what "done" means — and the
        // overview's checkbox IS the note's checkbox property when one exists.
        const completion = resolveTaskCompletionModel(config);
        if (!alive) return;
        setDbCompletion(completion);
        setDbDueKey(taskDbDueKey(config));
        // Row derivation is shared with the phone (S22b) — path/title/status/
        // done/due. The two fields below are desktop-only for now and read
        // from the indexed `plainva` namespace (same route the document icons
        // take), so the badge costs no file read.
        setDbRows(
          taskDbRows(rows as Record<string, unknown>[], config, completion).map((r, i) => ({
            ...r,
            repeat: repeatFromNamespace((rows[i] as any)["plainva"]),
            // A task mirrored from a provider list keeps ITS recurrence.
            mirrored: isMirroredNamespace((rows[i] as any)["plainva"]),
            // … and the reconciler has SEEN it come round again (finding
            // 2026-09-20): a ticked task that reopens is a series, not a fault.
            providerRepeats: isRecurringAtProviderNamespace((rows[i] as any)["plainva"]),
          }))
        );
      } catch {
        if (alive) setDbRows(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [vaultPath, queryService, vaultAdapter, fileTreeVersion, refreshTick, taskDbSetting]);

  // Writable calendars for "block time" — the SAME rule the calendar tab uses
  // (shared pure helpers), so the two pickers can never disagree about which
  // calendars accept a write. Visibility is not a write permission.
  useEffect(() => {
    if (!pimRuntime || !vaultPath) {
      setCalendarOptions([]);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const [accounts, calendars, store] = await Promise.all([
          pimRuntime.cache.listAccounts(),
          pimRuntime.cache.listCalendars(),
          getSettingsStore(),
        ]);
        if (!alive) return;
        const enabled = new Set(accounts.filter((a) => a.enabled).map((a) => a.id));
        const label = new Map(accounts.map((a) => [a.id, a.label]));
        setCalendarOptions(calendarPickerOptions(writableCalendarsOf(calendars, enabled), label, accounts.length > 1));
        setPrefCalendarKey(((await store.get<string>(defaultCalendarKey(vaultPath))) ?? "").trim());
      } catch {
        if (alive) setCalendarOptions([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [pimRuntime, vaultPath, refreshTick]);

  // One open dialog is one action of the person (A15): pressing its button
  // again after "it may still land" does not block the time twice in another
  // window; the next dialog is a new action.
  const blockAction = useRef<{ target: unknown; id: string } | null>(null);
  const submitBlock = useCallback(
    async (values: TaskBlockValues, calendarKey: string) => {
      const target = blockTarget;
      if (!target || !vaultAdapter || !pimRuntime) return;
      const accountId = calendarKey.split(" ")[0] ?? "";
      const accounts = await pimRuntime.cache.listAccounts();
      const account = accounts.find((a) => a.id === accountId);
      if (blockAction.current?.target !== target) blockAction.current = { target, id: newWriteAction("time-block") };
      const provider = account ? withWriteAttempt(await pimRuntime.buildTarget(account), blockAction.current.id) : null;
      if (!provider) throw new Error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
      const allPaths = queryService ? (await queryService.listNotes()).map((n) => n.path) : [target.linkPath];
      const res = await createTaskTimeBlock({
        adapter: vaultAdapter,
        target: provider,
        calendarKey,
        title: target.title,
        values,
        notePath: target.notePath,
        linkPath: target.linkPath,
        allPaths,
      });
      setBlockTarget(null);
      blockAction.current = null;
      if (target.notePath && !res.anchored) {
        toast.info(t("pim.blockNotAnchored", { defaultValue: "Termin angelegt — die Notiz konnte nicht verknüpft werden." }));
      } else {
        toast.info(t("pim.blockCreated", { defaultValue: "Zeit geblockt: {{title}}", title: target.title }));
      }
      if (target.notePath && indexer) {
        await applyIndexChanges(indexer, { added: [target.notePath] }).catch(() => undefined);
        triggerFileTreeUpdate([target.notePath]);
      }
      void pimRuntime.worker.triggerImmediate().catch(() => undefined);
    },
    [blockTarget, vaultAdapter, pimRuntime, queryService, indexer, triggerFileTreeUpdate, t]
  );

  /**
   * Sends a freshly created task to the provider list its database names (C4,
   * S16). The decisions live in the shared service so that EVERY way of
   * creating a task reaches the provider the same way — the "+ New task"
   * button, a promoted checkbox, a mail captured as a task. Here only the
   * reporting.
   *
   * Everything that can go wrong is reported rather than swallowed. A failed
   * creation leaves a task that only exists locally, and a created task that
   * could NOT be anchored is worse still: the next sync finds a remote task
   * with no note and imports a second one.
   */
  // A retry calls the send it belongs to, and a callback cannot name itself.
  const retrySend = useRef<((dbPath: string, notePath: string, title: string, dueDate?: string) => void) | null>(null);
  const sendToProvider = useCallback(
    async (dbPath: string, notePath: string, title: string, dueDate?: string) => {
      if (!vaultAdapter) return;
      const outcome = await sendTaskToProviderList({
        adapter: vaultAdapter,
        dbPath,
        notePath,
        title,
        ...(dueDate ? { dueDate } : {}),
        pimRuntime,
      });
      // Nothing exists at the provider yet, so trying again is safe. A task
      // that was created but not anchored is the opposite: a second attempt
      // would create a second remote task, so that message offers no retry.
      if (outcome === "createFailed") {
        toast.error(t("tasks.providerCreateFailed"), { label: t("pim.eventWriteRetry"), run: () => retrySend.current?.(dbPath, notePath, title, dueDate) });
      } else if (outcome === "notAnchored") toast.error(t("tasks.providerAnchorFailed"));
    },
    [vaultAdapter, pimRuntime, t]
  );
  useEffect(() => {
    retrySend.current = (dbPath, notePath, title, dueDate) => void sendToProvider(dbPath, notePath, title, dueDate).then(() => setRefreshTick((x) => x + 1));
  }, [sendToProvider]);

  // Promote a checkbox into the task database (default DB on click; any DB via
  // the context menu). The service re-verifies the ordinal against the fresh
  // file — a stale listing refreshes instead of rewriting the wrong line.
  const promote = useCallback(
    async (task: TaskRecord, dbOverride?: string) => {
      if (!vaultAdapter || !vaultPath) return;
      const db = dbOverride ?? (await getTaskDatabasePath(vaultPath));
      if (!db) {
        toast.info(t("tasks.promoteNoDb", { defaultValue: "Keine Standard-Aufgabendatenbank festgelegt." }));
        return;
      }
      try {
        const allNotePaths = queryService ? (await queryService.listNotes()).map((n) => n.path) : [];
        const res = await promoteTask({
          adapter: vaultAdapter,
          sourcePath: task.path,
          task,
          dbPath: db,
          noteType: await getConfiguredNoteType(vaultPath),
          templateVault: await templateVaultOf(vaultPath),
          allNotePaths,
          fallbackTitle: t("tasks.promoteFallbackTitle", { defaultValue: "Aufgabe" }),
        });
        if (!res.ok) {
          if (res.reason === "stale") {
            toast.info(t("tasks.promoteStale", { defaultValue: "Die Notiz hat sich geändert — Liste aktualisiert." }));
            setRefreshTick((x) => x + 1);
          } else if (res.reason === "noFolder") {
            toast.error(t("tasks.promoteNoFolder", { defaultValue: "Die Datenbank hat keinen Ablage-Ordner." }));
          } else {
            toast.error(t("tasks.promoteFailed", { defaultValue: "Verschieben fehlgeschlagen." }));
          }
          return;
        }
        // Targeted reindex of the new note + rewritten source (Issue #9 rule:
        // never a full-vault scan per file op), then refresh both sections.
        if (indexer) {
          await applyIndexChanges(indexer, { added: [res.notePath, task.path] }).catch(() => {});
          triggerFileTreeUpdate([res.notePath, task.path]);
          notifyFileOps([{ type: "create", path: res.notePath }]);
        }
        // The task note is there; a checkbox that stayed beside it is said
        // (Sammelplan § 3.87 no. 5) — it ended in the console under "Moved".
        if (res.checkboxKept === "changed") toast.warning(t("writeFailed.promotedCheckboxKept", { name: res.title }));
        else toast.info(t("tasks.promoted", { defaultValue: "Verschoben: {{name}}", name: res.title }));
        if (res.checkboxKept === "refused") toast.error(t("writeFailed.checkbox", { reason: errorText(res.keptReason) }));
        // A promoted checkbox is a task created in that database like any
        // other — otherwise it would depend on WHERE a task was born whether
        // it reaches the provider.
        await sendToProvider(db, res.notePath, res.title, task.due ?? undefined);
        setRefreshTick((x) => x + 1);
      } catch (e) {
        console.error("[TasksView] promoting a task failed", e);
        toast.error(t("writeFailed.promote", { reason: errorText(e) }));
      }
    },
    [vaultAdapter, vaultPath, queryService, indexer, triggerFileTreeUpdate, sendToProvider, t]
  );

  /** The provider list this database also creates its tasks in, for the
   *  capture's chip (C4/C18); null = none set, and then there is no chip. */
  const [providerList, setProviderList] = useState<string | null>(null);
  useEffect(() => {
    if (!vaultAdapter || !taskDb) return;
    let alive = true;
    void providerListLabel({ adapter: vaultAdapter, dbPath: taskDb, pimRuntime })
      .then((name) => { if (alive) setProviderList(name ?? null); })
      .catch(() => { if (alive) setProviderList(null); });
    return () => { alive = false; };
  }, [vaultAdapter, taskDb, pimRuntime, fileTreeVersion]);

  /**
   * Quick capture (plan Aufgaben-Oberfläche, B2): one line in, one task note
   * out — with its date, time, priority, tags and rhythm. It replaced the title
   * prompt of "+ New task" (issue #34), which could only name a task. The note
   * is not opened: capturing is the point, and the toast offers the way in.
   */
  const captureJournal = useJournalCapture();
  const createFromCapture = useCallback(
    async (result: CaptureResult, alsoAtProvider: boolean): Promise<boolean> => {
      if (!vaultAdapter || !vaultPath || taskDbFor !== vaultPath) return false;
      if (!taskDb) {
        // No task database (plan Rückmeldungen 2026-11-05, E1): the rule Siri
        // and Shortcuts follow on the phone — a checkbox line in the journal of
        // the moment, through the journal's one writer, carrying what the
        // capture recognised as the Tasks plugin's marks.
        const text = checkboxTextOfCapture(result);
        if (!text) return false;
        const written = await captureJournal({ text, task: true });
        if (written) setRefreshTick((x) => x + 1);
        return written !== null;
      }
      try {
        const res = await createTaskInDatabase({
          adapter: vaultAdapter,
          dbPath: taskDb,
          title: result.title,
          noteType: await getConfiguredNoteType(vaultPath),
          templateVault: await templateVaultOf(vaultPath),
          ...(result.due ? { dueDate: result.due, dueMinutes: result.minutes } : {}),
          tags: result.tags,
          priority: result.priority,
          repeat: result.repeat,
        });
        if (!res.ok) {
          toast.error(res.reason === "noFolder" ? t("tasks.promoteNoFolder") : t("tasks.promoteFailed"));
          return false;
        }
        if (indexer) {
          await applyIndexChanges(indexer, { added: [res.notePath] }).catch(() => {});
          triggerFileTreeUpdate([res.notePath]);
          notifyFileOps([{ type: "create", path: res.notePath }]);
        }
        // …and, if the database names a provider list AND the chip stayed on,
        // create it there too (C4, S16). The note is the deliverable and already
        // exists; this is the addition, so its failures are REPORTED and never
        // cost the note. Nor do they hold it back (issue 119): the task is in
        // the list as soon as its note is written, and the provider's answer
        // only adds the link to it.
        if (alsoAtProvider) void sendToProvider(taskDb, res.notePath, result.title, result.due ?? undefined).then(() => setRefreshTick((x) => x + 1));
        setRefreshTick((x) => x + 1);
        toast.success(t("tasks.captureCreated", { name: result.title }), { label: t("tasks.captureOpen"), run: () => onOpenPath(res.notePath, false) });
        // A database from before tasks had times types its due column as a day:
        // the time is in the note and the planner shows it, the database's own
        // table does not. Offered once per database, never done unasked (E9) —
        // the one offer the due picker makes too (`offerDueTimeColumn`).
        if (result.minutes !== null) {
          await offerDueTimeColumn({
            readTextFile: (path) => vaultAdapter.readTextFile(path),
            vault: vaultPath,
            dbPath: taskDb,
            convert: () => convertDueColumnToDateTime(vaultAdapter, taskDb),
            converted: async () => {
              if (indexer) await applyIndexChanges(indexer, { added: [taskDb] }).catch(() => undefined);
            },
          }).catch(() => undefined);
        }
        return true;
      } catch (e) {
        console.error("[TasksView] creating a database task failed", e);
        toast.error(t("tasks.promoteFailed"));
        return false;
      }
    },
    [vaultAdapter, vaultPath, taskDb, taskDbFor, indexer, triggerFileTreeUpdate, onOpenPath, sendToProvider, captureJournal, t]
  );
  /** A task database made from a hint (the capture's, or a list's that cannot reach any note): named, created and set for this vault. */
  const createDatabaseFromCapture = useCallback(async () => {
    if (!vaultAdapter || !vaultPath) return;
    const path = await createStandardTaskDatabase({ vaultAdapter, vaultPath, indexer, triggerFileTreeUpdate, t });
    if (!path) return;
    setRefreshTick((x) => x + 1);
    // The lists that waited for it are carried in at the end of this cycle.
    if (pimRuntime) void pimRuntime.worker.triggerImmediate().catch(() => undefined);
  }, [vaultAdapter, vaultPath, indexer, triggerFileTreeUpdate, pimRuntime, t]);
  // `seeded` counts the requests that BROUGHT text (the capture dialog's kind
  // switch, plan Journal J4): the bar is keyed by it, so such a request starts
  // it over with that text instead of an effect writing into its state.
  const [captureSeed, setCaptureSeed] = useState({ focus: 0, seeded: 0, text: "" });
  const focusCapture = useCallback((text = "") => {
    setCaptureSeed((s) => (text ? { focus: s.focus + 1, seeded: s.seeded + 1, text } : { ...s, focus: s.focus + 1 }));
  }, []);

  // "New task" from anywhere (Design-Runde E4): the shell opens this view and
  // parks the request; the bar takes it with or without a task database.
  useEffect(() => consumePendingNew("task", focusCapture), [focusCapture]);

  const openPromoteMenu = useCallback(
    async (task: TaskRecord, at: { x: number; y: number }) => {
      try {
        setAllBases(queryService ? await queryService.listBases() : []);
        setBasesError(null);
      } catch (err) {
        // S18: the promote menu said "no databases" — and the one thing the
        // user was about to do needs exactly that list.
        setAllBases([]);
        setBasesError(errorText(err));
      }
      setPromoteMenu({ task, at });
    },
    [queryService]
  );

  const visibleTasks = useMemo(
    () => (showHidden ? tasks : tasks.filter((tk) => !tk.excluded)),
    [tasks, showHidden]
  );

  const allFolders = useMemo(() => {
    const s = new Set<string>();
    for (const tk of visibleTasks) {
      const i = tk.path.lastIndexOf("/");
      if (i > 0) s.add(tk.path.slice(0, i));
    }
    return [...s].sort();
  }, [visibleTasks]);

  const allTags = useMemo(() => {
    const s = new Set<string>();
    for (const tk of visibleTasks) for (const g of tk.tags) s.add(g);
    return [...s].sort();
  }, [visibleTasks]);

  // Not-yet-excluded notes under the template folder — the "hide templates"
  // bulk action targets exactly these (and the button hides once none remain).
  const templateNotePaths = useMemo(() => {
    const base = trimEndChars(templateFolder, "/");
    if (!base) return [] as string[];
    const prefix = base + "/";
    const s = new Set<string>();
    for (const tk of tasks) {
      if (!tk.excluded && (tk.path === base || tk.path.startsWith(prefix))) s.add(tk.path);
    }
    return [...s];
  }, [tasks, templateFolder]);

  // Filtering and grouping live in @plainva/ui so the phone answers "which
  // tasks are open" exactly the same way (S22). `visibleTasks` has already
  // applied the hidden-note rule, hence includeHidden here.
  const filtered = useMemo(
    () => filterTasks(visibleTasks, { status, folder, tag, dueOnly, text, includeHidden: true }),
    [visibleTasks, status, folder, tag, dueOnly, text]
  );

  // The open/done/all filter now applies to the database section too (it read
  // as a raw list before, which is why completed provider tasks looked "open"
  // and the filter appeared broken). `due` alone can't classify, so the due-only
  // and text filters also apply here for consistency.
  const filteredDbRows = useMemo(
    () => filterTaskDbRows(dbRows ?? [], { status, dueOnly, text }),
    [dbRows, status, dueOnly, text]
  );

  const groups = useMemo(() => groupTasksByNote(filtered).map((g) => [g.path, g] as const), [filtered]);

  // The planner (B1): both sources in one row shape, sorted into Today (with
  // Overdue on top), Upcoming, Inbox and Done. The view's filters apply — all
  // but the status filter, which a planner list answers by itself.
  const todayKey = useTodayKey();
  const plannerRows = useMemo(() => {
    const db = filterTaskDbRows(dbRows ?? [], { status: "all", dueOnly, text });
    const notes = filterTasks(visibleTasks, { status: "all", folder, tag, dueOnly, text, includeHidden: true });
    const meta = new Map((dbRows ?? []).map((r) => [r.path, { repeats: r.repeat !== null, mirrored: r.mirrored, repeatsAtProvider: r.providerRepeats }]));
    return [...plannerRowsFromDb(db, (path) => meta.get(path)), ...plannerRowsFromTasks(notes)];
  }, [dbRows, visibleTasks, folder, tag, dueOnly, text]);
  // Subtasks under their task (E6): an undated subtask of an open task is
  // listed under it rather than on its own in the Inbox.
  const planner = useMemo(() => buildPlanner(subtasks ? plannerRowsForTree(plannerRows) : plannerRows, todayKey), [plannerRows, subtasks, todayKey]);
  // What was finished today, folded under Today (E5).
  const doneToday = useMemo(() => doneTasksOnDay(plannerRows, todayKey), [plannerRows, todayKey]);
  // "1 of 3 done" at a task with subtasks (P11, 2026-11-05): from every checkbox
  // the view knows, so a filter that hides a subtask does not change the count.
  const progress = useMemo(() => subtaskProgress(plannerRowsFromTasks(visibleTasks)), [visibleTasks]);
  // Links in a task's title open their note (E3), read from the note the task
  // stands in and opened as the editor opens a link there.
  const titleLinks = useMemo<InlineLinkHandlers>(() => ({
    onOpenNote: (target, newTab, kind, fromPath) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { queryService, vaultAdapter, onOpenPath, newTab, t });
    },
    onOpenUrl: (url) => { void openUrl(url).catch((error) => toast.error(errorText(error))); },
  }), [onOpenPath, queryService, vaultAdapter, t]);
  // A link to a note that does not exist yet reads as unresolved, as in the editor.
  const linkLookup = useWikiResolver();
  const openCount = useMemo(() => plannerRows.filter((r) => isOpenState(r.state)).length, [plannerRows]);
  /** The tags that occur most among the open tasks — the rail's one-click filters. */
  const railTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tk of visibleTasks) if (!tk.done) for (const g of tk.tags) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 6);
  }, [visibleTasks]);

  /**
   * ONE write path for every change to a checkbox line — the tick, and since the
   * planner the priority mark (B3). `mutate` edits the fresh file at the
   * verified ordinal; `optimistic` is what the row shows until the index
   * catches up.
   */
  const mutateCheckbox = useCallback(
    async (task: TaskRecord, mutate: (fresh: string, ordinal: number) => ChecklistMutationResult, optimistic: (row: TaskRecord) => TaskRecord) => {
      if (!vaultAdapter) return;
      taskMutationGate.begin();
      // The line is found and changed in the note as it lies there when it is
      // written (`updateVaultText`) — and, where the note has an open conflict,
      // in the person's own version as well. Guard against a stale ordinal (the
      // note changed since it was listed): only flip when the ordinal still
      // points at the same task text.
      const changed = (fresh: string): { found: boolean; next: string | null } => {
        const ordinal = resolveTaskOrdinal(fresh, task);
        if (ordinal < 0) return { found: false, next: null };
        const res = mutate(fresh, ordinal);
        return { found: true, next: res.changed ? res.content : null };
      };
      try {
        const update = await updateVaultText(vaultAdapter, task.path, (fresh) => changed(fresh).next);
        const done = changed(update.before);
        if (!done.found) {
          taskMutationGate.finish();
          setRefreshTick((x) => x + 1);
          return;
        }
        if (done.next === null) { taskMutationGate.finish(); return; }
        setTasks((prev) => prev.map((t2) => (t2.path === task.path && t2.ordinal === task.ordinal ? optimistic(t2) : t2)));
      } catch (error) {
        // Said with its reason (Sammelplan § 3.134 no. 2): the box sprang back without a word.
        console.error("[TasksView] updating a checkbox task failed", task.path, error);
        toast.error(t("writeFailed.checkbox", { reason: errorText(error) }));
        taskMutationGate.finish();
        setRefreshTick((x) => x + 1);
        return;
      }
      // The overview reads from fts_notes, not directly from the file. Await
      // the targeted index update before publishing fileTreeVersion; doing
      // this in the opposite order briefly resurrected completed tasks.
      // The Markdown write already succeeded. Where the index could not follow,
      // keep the truthful optimistic row instead of replacing it from a
      // known-stale index snapshot.
      let reindexed = false;
      try {
        if (indexer) reindexed = (await applyIndexChanges(indexer, { added: [task.path] })).leftBehind.length === 0;
      } finally {
        taskMutationGate.finish();
      }
      if (reindexed) triggerFileTreeUpdate([task.path]);
    },
    [vaultAdapter, indexer, triggerFileTreeUpdate, taskMutationGate, setTasks, t]
  );
  const toggle = useCallback(
    (task: TaskRecord) => {
      // A click moves between open and done only (E12): open or in progress is
      // completed, done or cancelled is reopened.
      const complete = isOpenTaskState(task.state);
      return mutateCheckbox(task, (fresh, ordinal) => toggleTaskAtIndex(fresh, ordinal, complete), (row) => ({ ...row, done: complete, state: complete ? "done" : "open" }));
    },
    [mutateCheckbox]
  );

  // Writes back to a task-database note (through the adapter's atomic + backup
  // chain), refreshes both sections and nudges the PIM worker so a provider-
  // synced task pushes promptly instead of on the next timer.
  /** The write chain shared with the calendar surfaces (services/taskCompletion):
   * write through the adapter, re-index, refresh the tree, re-query, and nudge
   * the PIM worker so the change reaches the provider. */
  const taskWriteDeps = useCallback(
    () => ({
      vaultAdapter: vaultAdapter!,
      indexer,
      triggerFileTreeUpdate,
      pimRuntime,
      onChanged: () => setRefreshTick((x) => x + 1),
    }),
    [vaultAdapter, indexer, triggerFileTreeUpdate, pimRuntime]
  );

  const writeDbNote = useCallback(
    async (path: string, mutate: (raw: string) => string) => {
      if (!vaultAdapter) return;
      try {
        await writeTaskNote(taskWriteDeps(), path, mutate);
      } catch (e) {
        // A status, a priority, a repeat rule: each is one property of the
        // task's note, and each gets the sentence a property write gets, with
        // its reason (finding 2026-10-12). All three said "Could not change
        // the status" and no more — also where the reason was the answer, as
        // for a task that repeats at its provider.
        console.error("[TasksView] updating a task note failed", path, e);
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      }
    },
    [vaultAdapter, taskWriteDeps, t]
  );

  /**
   * Writes the next occurrence of a repeating task (issue #34, wave 3): a COPY
   * of the note with the next due date, open again, in the same folder. The
   * completed note stays as the record of what was done — that is the whole
   * point of a generator over a rule: history is real notes, not a projection.
   */
  /** The overview checkbox flips the note's completion, and — because ticking a
   * repeating task off is what CREATES its successor — may write the next
   * occurrence. Both live in `services/taskCompletion`, shared with the calendar
   * surfaces, so the gesture behaves identically wherever it is offered. */
  const toggleDbRowDone = useCallback(
    (path: string, done: boolean) => {
      if (!vaultAdapter || !dbCompletion) return;
      void (async () => {
        try {
          const result = await toggleTaskDone(
            { ...taskWriteDeps(), completion: dbCompletion, dueKey: dbDueKey },
            path,
            done
          );
          if (result.spawnedDue) {
            toast.info(t("tasks.repeatSpawned", { defaultValue: "Nächste Fälligkeit: {{date}}", date: result.spawnedDue }));
          } else if (result.spawnFailed) {
            toast.error(t("tasks.repeatFailed", { defaultValue: "Die nächste Aufgabe konnte nicht angelegt werden." }));
          }
        } catch (e) {
          // The tick writes the note's completion property; see `writeDbNote`.
          console.error("[TasksView] updating a task note failed", path, e);
          toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        }
      })();
    },
    [vaultAdapter, dbCompletion, dbDueKey, taskWriteDeps, t]
  );

  const setDbRowStatus = useCallback(
    (path: string, option: string) => {
      if (!dbCompletion) return;
      const model = dbCompletion;
      void writeDbNote(path, (raw) => applyTaskStatusOption(raw, model, option, (c, p, v) => setFrontmatterPath(c, p, v)));
    },
    [dbCompletion, writeDbNote]
  );

  // Writes/removes the `plainva.tasks: false` opt-out marker in the note's
  // frontmatter (through the adapter's atomic + backup chain), then optimistically
  // updates the local state; a metadata re-index re-derives it from disk.
  //
  // Throws what the write throws; the two gestures below say it — one note in
  // the sentence a property write gets, the templates in one count. It ended
  // in the console here, for both (finding 2026-10-12).
  const writeNoteExcluded = useCallback(
    async (path: string, excluded: boolean) => {
      if (!vaultAdapter) return;
      // Shared with the phone (S31): unhiding deletes the key rather than
      // writing `true`, so never-hidden and unhidden are byte-identical.
      await updateVaultText(vaultAdapter, path, (raw) => setNoteTaskExclusion(raw, excluded, { setFrontmatterPath, deleteFrontmatterPath }));
      setTasks((prev) => prev.map((t2) => (t2.path === path ? { ...t2, excluded } : t2)));
    },
    [vaultAdapter, setTasks]
  );

  const setNoteExcluded = useCallback(
    async (path: string, excluded: boolean) => {
      try {
        await writeNoteExcluded(path, excluded);
      } catch (e) {
        console.error("[TasksView] toggling note exclusion failed", path, e);
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        setRefreshTick((x) => x + 1);
      }
    },
    [writeNoteExcluded, t]
  );

  const hideAllTemplates = useCallback(async () => {
    let hidden = 0;
    let failed = 0;
    for (const p of templateNotePaths) {
      try {
        await writeNoteExcluded(p, true);
        hidden += 1;
      } catch (e) {
        // One template that cannot be written must not stop the rest.
        console.error("[TasksView] hiding a template failed", p, e);
        failed += 1;
      }
    }
    if (failed > 0) {
      toast.error(t("database.bulkSetPartial", { done: hidden, failed }));
      setRefreshTick((x) => x + 1);
    }
  }, [templateNotePaths, writeNoteExcluded, t]);

  const open = useCallback(
    (task: TaskRecord) => {
      setPendingSearchJump({ path: task.path, term: task.text.slice(0, 80) });
      onOpenPath(task.path, false);
    },
    [onOpenPath]
  );

  /**
   * Priority (plan Aufgaben-Oberfläche, B3). A database entry stores it in the
   * priority column — which a database made before priorities existed gets the
   * first time one is SET, never by merely looking; a checkbox carries the
   * Tasks-plugin mark on its line.
   */
  const [priorityMenu, setPriorityMenu] = useState<{ at: { x: number; y: number }; target: { kind: "db"; path: string } | { kind: "note"; task: TaskRecord } } | null>(null);
  const applyPriority = async (rank: TaskPriority) => {
    const target = priorityMenu?.target;
    setPriorityMenu(null);
    if (!target || !vaultAdapter) return;
    if (target.kind === "note") {
      await mutateCheckbox(
        target.task,
        (fresh, ordinal) => setChecklistTaskPriority(fresh, ordinal, rank),
        (row) => ({ ...row, text: setTasksPriority(row.text, rank), ...(rank ? { priority: rank } : { priority: undefined }) }),
      );
      return;
    }
    if (!taskDb) return;
    try {
      const { columnAdded } = await setDbTaskPriority(
        {
          readTextFile: (path) => vaultAdapter.readTextFile(path),
          writeTextFile: (path, content) => vaultAdapter.writeTextFile(path, content),
          updateTextFile: (path, change) => updateVaultText(vaultAdapter, path, change),
          writeNote: writeDbNote,
        },
        taskDb,
        target.path,
        rank,
        { key: t("tasks.dbPriorityKey"), options: [t("tasks.priorityHigh"), t("tasks.priorityMedium"), t("tasks.priorityLow")] },
      );
      if (columnAdded) {
        toast.info(t("tasks.priorityColumnAdded", { name: columnAdded }));
        if (indexer) await applyIndexChanges(indexer, { added: [taskDb] }).catch(() => undefined);
      }
      setRefreshTick((x) => x + 1);
    } catch (e) {
      console.error("[TasksView] setting a priority failed", target.path, e);
      toast.error(errorText(e));
    }
  };

  /** In progress and cancelled (E12) are set on request — a click never writes them. */
  const [stateMenu, setStateMenu] = useState<{ at: { x: number; y: number }; task: TaskRecord } | null>(null);
  const applyState = async (state: TaskBoxState) => {
    const task = stateMenu?.task;
    setStateMenu(null);
    if (!task) return;
    await mutateCheckbox(task, (fresh, ordinal) => setChecklistTaskState(fresh, ordinal, state), (row) => ({ ...row, done: state === "done", state }));
  };

  /**
   * The due day (plan Befunde 2026-10-06, W2/W3). A press on a task's date
   * opens the shared date picker under it; the row menu offers the same picker,
   * which is also how a task without a date gets one. "All to today" at the
   * Overdue heading moves the whole section. Every move answers with a toast
   * that carries Undo — the same write, pointed back at the days that were
   * there. The phone's twin is the due sheet in TasksScreen. The picker offers
   * quick choices and a time (wishes 2026-10-24, E2) — for a checkbox too,
   * written right after its `📅` date (plan Rückmeldungen 2026-11-05, E3).
   */
  const weekStart = useWeekStartDay();
  const [dueTarget, setDueTarget] = useState<{
    anchorRef: { current: HTMLElement | null };
    /** The day the task carries now; null for a task without one. */
    value: string | null;
    /** The time it carries now (`HH:MM`); null when it is due all day. */
    time: string | null;
    /** A checkbox in a note: the picker offers the vault's checkbox-reminder switch. */
    checkbox: boolean;
    change: (pick: DuePick) => TaskDueChange;
  } | null>(null);
  const applyDue = useCallback(
    async (changes: readonly TaskDueChange[]): Promise<TaskDueOutcome | null> => {
      if (!vaultAdapter || changes.length === 0) return null;
      taskMutationGate.begin();
      let outcome: TaskDueOutcome;
      try {
        outcome = await applyTaskDueChanges(
          {
            updateNoteText: (path, change) => updateVaultText(vaultAdapter, path, change),
            // The task-note chain of the tick: write, index, tree, provider nudge.
            writeDbNote: (path, mutate) => writeTaskNote(taskWriteDeps(), path, mutate),
            dueKey: dbDueKey,
          },
          changes,
        );
      } catch (error) {
        taskMutationGate.finish();
        console.error("[TasksView] moving a due date failed", error);
        toast.error(errorText(error));
        setRefreshTick((x) => x + 1);
        return null;
      }
      const moved = new Map(outcome.lines.map((line) => [`${line.path}#${line.ordinal}`, line]));
      if (moved.size > 0) {
        setTasks((prev) => prev.map((row) => {
          const hit = moved.get(`${row.path}#${row.ordinal}`);
          return hit ? { ...row, text: hit.text, due: hit.day, dueTime: hit.time ?? undefined } : row;
        }));
      }
      let reindexed = false;
      try {
        if (indexer && outcome.notePaths.length > 0) {
          await applyIndexChanges(indexer, { added: outcome.notePaths });
          reindexed = true;
        }
      } catch (error) {
        // The Markdown is written; keep the truthful rows instead of a stale index.
        console.error("[TasksView] reindexing moved tasks failed", error);
      } finally {
        taskMutationGate.finish();
      }
      if (reindexed) triggerFileTreeUpdate(outcome.notePaths);
      setRefreshTick((x) => x + 1);
      return outcome;
    },
    [vaultAdapter, taskMutationGate, taskWriteDeps, dbDueKey, indexer, triggerFileTreeUpdate, setTasks]
  );
  /** Applies a move and says what happened; `announce` words the success. */
  const moveDue = async (changes: readonly TaskDueChange[], announce: (outcome: TaskDueOutcome) => string) => {
    const outcome = await applyDue(changes);
    if (!outcome) return;
    if (outcome.skipped > 0) toast.warning(t("tasks.dueSkipped", { count: outcome.skipped }));
    const kept = taskDueKeptText(outcome);
    if (kept) toast.warning(kept);
    // A note that could not be written is not one that "changed in the
    // meantime" (finding 2026-10-12): one task says why, a section counts.
    const failed = taskDueFailureText(outcome);
    if (failed) toast.error(failed);
    if (outcome.moved === 0) return;
    const undo = outcome.undo;
    toast.success(announce(outcome), undo.length > 0 ? { label: t("common.undo"), run: () => void applyDue(undo) } : undefined);
  };
  const pickDue = (pick: DuePick) => {
    const target = dueTarget;
    setDueTarget(null);
    if (!target || (pick.day === target.value && pick.time === target.time)) return;
    const change = target.change(pick);
    void moveDue([change], () => taskDueMovedText(pick)).then(() => {
      // A time set on a database whose due column shows a day only: the same
      // one-time offer a quick capture makes (E9). The phone makes it in taskDueAction.
      if (change.source !== "database" || typeof change.time !== "string" || !taskDb || !vaultAdapter || !vaultPath) return;
      const db = taskDb;
      void offerDueTimeColumn({
        readTextFile: (path) => vaultAdapter.readTextFile(path),
        vault: vaultPath,
        dbPath: db,
        convert: () => convertDueColumnToDateTime(vaultAdapter, db),
        converted: async () => {
          if (indexer) await applyIndexChanges(indexer, { added: [db] }).catch(() => undefined);
        },
      }).catch(() => undefined);
    });
  };
  const dbDueChange = (path: string) => (pick: DuePick): TaskDueChange => ({ source: "database", path, day: pick.day, time: pick.time });
  const noteDueChange = (task: TaskRecord) => (pick: DuePick): TaskDueChange => ({ source: "note", path: task.path, task: { ordinal: task.ordinal, text: task.text, ...(task.taskId ? { taskId: task.taskId } : {}) }, day: pick.day, time: pick.time });
  const checkboxReminders = useCheckboxReminders();
  /** The element a menu was opened on — the picker of a menu entry hangs there. */
  const anchorAt = (at: { x: number; y: number }) => ({ current: (document.elementFromPoint(at.x, at.y) as HTMLElement | null) ?? document.body });

  const dbRowCaps = (r: (typeof filteredDbRows)[number], at: { x: number; y: number }): TaskRowCaps => ({
    done: r.done,
    toggle: dbCompletion ? () => toggleDbRowDone(r.path, !r.done) : undefined,
    repeat: r.mirrored ? undefined : () => setRepeatTarget({ path: r.path, title: noteDisplayName(r.title), rule: r.repeat, due: r.due ?? null }),
    block: calendarOptions.length > 0 ? () => setBlockTarget({ title: noteDisplayName(r.title), due: r.due, notePath: r.path, linkPath: r.path }) : undefined,
    // Only a database with a date column can carry a due day.
    due: dbDueKey ? () => setDueTarget({ anchorRef: anchorAt(at), value: r.due ?? null, time: dueTimeOf(r.dueMinutes), checkbox: false, change: dbDueChange(r.path) }) : undefined,
    priority: () => setPriorityMenu({ at, target: { kind: "db", path: r.path } }),
  });
  const noteRowCaps = (task: TaskRecord, at: { x: number; y: number }): TaskRowCaps => ({
    done: !isOpenTaskState(task.state),
    toggle: () => toggle(task),
    promote: () => (taskDb ? void promote(task) : void openPromoteMenu(task, at)),
    block:
      calendarOptions.length > 0
        ? () => setBlockTarget({ title: stripTaskMeta(taskNameText(task)) || task.text, due: task.due ?? null, linkPath: task.path })
        : undefined,
    due: () => setDueTarget({ anchorRef: anchorAt(at), value: task.due ?? null, time: task.dueTime ?? null, checkbox: true, change: noteDueChange(task) }),
    priority: () => setPriorityMenu({ at, target: { kind: "note", task } }),
    state: () => setStateMenu({ at, task }),
  });

  const taskOfRow = (row: PlannerRow): TaskRecord | undefined => tasks.find((tk) => tk.path === row.path && tk.ordinal === row.ordinal);
  const dbRowOf = (row: PlannerRow) => (dbRows ?? []).find((r) => r.path === row.path);
  const onPlannerToggle = (row: PlannerRow) => {
    if (row.source === "database") {
      toggleDbRowDone(row.path, isOpenState(row.state));
      return;
    }
    const task = taskOfRow(row);
    if (task) void toggle(task);
  };
  const onPlannerOpen = (row: PlannerRow) => {
    const task = row.source === "note" ? taskOfRow(row) : undefined;
    if (task) open(task);
    else onOpenPath(row.path, false);
  };
  const onPlannerMenu = (row: PlannerRow, at: { x: number; y: number }) => {
    const dbRow = row.source === "database" ? dbRowOf(row) : undefined;
    const task = row.source === "note" ? taskOfRow(row) : undefined;
    if (dbRow) setRowMenu({ at, caps: dbRowCaps(dbRow, at) });
    else if (task) setRowMenu({ at, caps: noteRowCaps(task, at) });
  };
  const plannerDueChange = (row: PlannerRow) => {
    if (row.source === "database") return dbDueKey ? dbDueChange(row.path) : null;
    const task = taskOfRow(row);
    return task ? noteDueChange(task) : null;
  };
  const onPlannerDue = (row: PlannerRow, anchor: HTMLElement) => {
    const change = plannerDueChange(row);
    if (change) setDueTarget({ anchorRef: { current: anchor }, value: row.due ?? null, time: dueTimeOf(row.dueMinutes), checkbox: row.source === "note", change });
  };
  const overdueToToday = () => {
    const overdue = planner.sections("today").find((section) => section.kind === "overdue")?.rows ?? [];
    const changes = overdueToDayChanges(overdue, todayKey, (row) => taskOfRow(row));
    void moveDue(changes, (outcome) => t("tasks.overdueMoved", { count: outcome.moved }));
  };
  const plannerSections = list === "all" ? [] : planner.sections(list);
  const shownCount = list === "all" ? filtered.length : plannerSections.reduce((n, sec) => n + sec.rows.length, 0);
  const plannerEmpty =
    list === "upcoming" ? t("tasks.plannerEmptyUpcoming", { days: 14 }) : list === "inbox" ? t("tasks.plannerEmptyInbox") : list === "done" ? t("tasks.plannerEmptyDone") : t("tasks.plannerEmptyToday");
  const namesNotice = onRenamed ? (
    <TaskNamesNotice
      reloadKey={`${fileTreeVersion}:${refreshTick}`}
      onRenamed={onRenamed}
      onChanged={() => {
        triggerFileTreeUpdate();
        setRefreshTick((x) => x + 1);
      }}
    />
  ) : null;
  const templateKeysNotice = (
    <TemplateKeysNotice
      reloadKey={`${fileTreeVersion}:${refreshTick}`}
      templateFolder={templateFolder}
      onChanged={() => setRefreshTick((x) => x + 1)}
    />
  );
  const duplicatesNotice = (
    <TaskDuplicatesNotice
      db={duplicatesDb}
      reloadKey={`${fileTreeVersion}:${refreshTick}`}
      onOpenPath={onOpenPath}
      onChanged={() => {
        triggerFileTreeUpdate();
        setRefreshTick((x) => x + 1);
      }}
    />
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0.6rem 0.9rem", borderBottom: "1px solid var(--border-color)" }}>
        <strong style={{ fontSize: "var(--text-lg)" }}>{t("tasks.title", { defaultValue: "Aufgaben" })}</strong>
        <span style={{ color: "var(--text-muted)", fontSize: "var(--text-md)" }}>{shownCount}</span>
        <div style={{ flex: 1 }} />
        {templateNotePaths.length > 0 && (
          <Button variant="ghost" onClick={() => void hideAllTemplates()}>
            {t("tasks.hideTemplates", { defaultValue: "Vorlagen ausblenden" })}
          </Button>
        )}
        <IconButton label={t("tasks.refresh", { defaultValue: "Aktualisieren" })} onClick={refreshAll}>
          <RefreshCw size={ICON.ui} />
        </IconButton>
      </div>
      <CalendarSyncNotice problems={withoutTaskDatabaseLines(syncProblems)} onRetry={refreshAll} />
      {/* Only once this vault's setting has been read: before, a line an earlier run left would offer a second database. */}
      {taskDbFor === vaultPath && <TaskDatabaseHint vault={vaultPath} problems={syncProblems} taskDatabase={taskDb} onCreate={() => void createDatabaseFromCapture()} />}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "0.5rem 0.9rem", borderBottom: "1px solid var(--border-color)" }}>
        {list === "all" && (
        <Segmented<StatusFilter>
          value={status}
          onChange={setStatus}
          options={[
            { value: "open", label: t("tasks.open", { defaultValue: "Offen" }), testId: "tasks-filter-open" },
            { value: "done", label: t("tasks.done", { defaultValue: "Erledigt" }), testId: "tasks-filter-done" },
            { value: "all", label: t("tasks.all", { defaultValue: "Alle" }), testId: "tasks-filter-all" },
          ]}
        />
        )}
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("tasks.filterText", { defaultValue: "Aufgaben filtern…" })}
          className="pv-field pv-field--compact"
          style={{ flex: "1 1 12rem", minWidth: "8rem", width: "auto" }}
        />
        <div style={{ width: "10.5rem", flexShrink: 0 }}>
        <Select
          size="sm"
          value={folder}
          onChange={setFolder}
          ariaLabel={t("tasks.allFolders", { defaultValue: "Alle Ordner" })}
          options={[
            { value: "", label: t("tasks.allFolders", { defaultValue: "Alle Ordner" }) },
            ...(folder && !allFolders.includes(folder) ? [{ value: folder, label: loading ? folder : `${folder} (${t("tasks.filterUnavailable")})` }] : []),
            ...allFolders.map((f) => ({ value: f, label: f })),
          ]}
        />
        </div>
        <div style={{ width: "10.5rem", flexShrink: 0 }}>
        <Select
          size="sm"
          value={tag}
          onChange={setTag}
          ariaLabel={t("tasks.allTags", { defaultValue: "Alle Tags" })}
          options={[
            { value: "", label: t("tasks.allTags", { defaultValue: "Alle Tags" }) },
            ...(tag && !allTags.includes(tag) ? [{ value: tag, label: loading ? `#${tag}` : `#${tag} (${t("tasks.filterUnavailable")})` }] : []),
            ...allTags.map((g) => ({ value: g, label: `#${g}` })),
          ]}
        />
        </div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-ui)", color: "var(--text-muted)", cursor: "pointer" }}>
          <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
          {t("tasks.dueOnly", { defaultValue: "Nur mit Fälligkeit" })}
        </label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-ui)", color: "var(--text-muted)", cursor: "pointer" }}>
          <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} />
          {t("tasks.showHidden", { defaultValue: "Ausgeblendete anzeigen" })}
        </label>
        <Checkbox checked={subtasks} onChange={(e) => setSubtasks(e.target.checked)} data-testid="tasks-filter-subtasks">
          {t("tasks.showSubtasks")}
        </Checkbox>
        <Checkbox checked={details} onChange={(e) => setDetails(e.target.checked)} data-testid="tasks-filter-details">
          {t("tasks.showDetails")}
        </Checkbox>
        <Button variant="ghost" size="sm" onClick={resetFilters} data-testid="tasks-reset-filters">{t("tasks.resetFilters")}</Button>
      </div>

      <div className="pv-planner-split">
      <TaskPlannerNav variant="rail" value={list} onChange={setList} counts={planner.counts} allCount={openCount} tags={railTags} activeTag={tag} onTag={setTag} />
      <div className="pv-planner-main">
      {/* Without a task database too (E1, 2026-11-05): the task becomes a checkbox in today's daily note, and the bar says so. */}
      <TaskCaptureBar
        key={captureSeed.seeded}
        initialValue={captureSeed.text}
        todayKey={todayKey}
        providerList={taskDb ? providerList : null}
        focusTick={captureSeed.focus}
        onSubmit={createFromCapture}
        daily={taskDb || taskDbFor !== vaultPath ? undefined : { onCreateDatabase: () => void createDatabaseFromCapture() }}
      />
      {list !== "all" ? (
        <div className="pv-planner-scroll">
          {namesNotice}
          {templateKeysNotice}
          {duplicatesNotice}
          {loading ? null : (
            <TaskPlannerList
              sections={plannerSections}
              emptyLabel={plannerEmpty}
              databaseLabel={taskDb ? noteDisplayName(taskDb.split("/").pop() ?? taskDb) : t("tasks.plannerFromDatabase")}
              onToggle={onPlannerToggle}
              onOpen={onPlannerOpen}
              onMenu={onPlannerMenu}
              onDue={onPlannerDue}
              canDue={(row) => plannerDueChange(row) !== null}
              onOverdueToToday={overdueToToday}
              links={titleLinks}
              linkLookup={linkLookup}
              subtasks={subtasks ? plannerRows : undefined}
              progress={progress}
              details={details}
              doneToday={list === "today" ? doneToday : undefined}
            />
          )}
        </div>
      ) : (
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0.4rem 0" }}>
        {namesNotice}
        {templateKeysNotice}
        {duplicatesNotice}
        {taskDb && (
          <div data-testid="task-db-section" style={{ margin: "0 0.7rem 0.6rem", border: "1px solid var(--border-color)", borderRadius: "var(--radius-md)", overflow: "hidden" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0.4rem 0.6rem", background: "var(--bg-secondary)", borderLeft: "3px solid var(--accent-color)" }}>
              <Database size={ICON.ui} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
              <span style={{ fontWeight: 500, fontSize: "var(--text-md)", color: "var(--text-main)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {t("tasks.dbSection", { defaultValue: "Aufgaben-Datenbank" })}
              </span>
              <span style={{ flexShrink: 0, fontSize: "var(--text-sm)", padding: "0.05rem 0.45rem", borderRadius: "var(--radius-pill)", background: "color-mix(in srgb, var(--accent-color) 16%, transparent)", color: "var(--accent-color)" }}>
                {filteredDbRows.length}
              </span>
              <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "var(--space-3)", flexShrink: 0 }}>
                <Button variant="primary" size="sm" onClick={() => focusCapture()} data-testid="task-db-new">
                  {t("tasks.newDbTask")}
                </Button>
                <button
                  type="button"
                  onClick={() => onOpenPath(taskDb, false)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4, border: "none", background: "transparent", cursor: "pointer", padding: 0, color: "var(--text-muted)", fontSize: "var(--text-sm)" }}
                >
                  <Table size={ICON.ui} /> {t("tasks.openDb", { defaultValue: "Als Datenbank öffnen" })}
                </button>
              </div>
            </div>
            <div style={{ padding: "0.25rem 0 0.35rem" }}>
              {filteredDbRows.length === 0 ? (
                <div style={{ color: "var(--text-muted)", padding: "0.35rem 0.65rem", fontSize: "var(--text-md)" }}>
                  {t("tasks.dbEmpty", { defaultValue: "Noch keine Einträge" })}
                </div>
              ) : (
                filteredDbRows.map((r) => (
                  <div key={r.path} data-testid="task-db-row" data-done={r.done ? "1" : "0"} onContextMenu={(e) => openRowMenu(e, (at) => dbRowCaps(r, at))} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "0.3rem 0.65rem" }}>
                    <TaskCheckButton
                      state={r.done ? "done" : "open"}
                      label={r.done ? t("tasks.open", { defaultValue: "Offen" }) : t("tasks.done", { defaultValue: "Erledigt" })}
                      disabled={!dbCompletion}
                      onToggle={() => toggleDbRowDone(r.path, !r.done)}
                      testId="task-db-toggle"
                    />
                    {/* The line opens the note; the date on it is a control of
                        its own (W2) and so stands beside the title's button,
                        not inside it. */}
                    <div className="pv-taskline" onClick={() => onOpenPath(r.path, false)}>
                      <button
                        type="button"
                        className="pv-taskline-open"
                        style={{ color: r.done ? "var(--text-muted)" : "var(--text-main)", textDecoration: r.done ? "line-through" : "none" }}
                      >
                        <TaskPriorityFlag rank={r.priority} />
                        {noteDisplayName(r.title)}
                      </button>
                      {r.due ? (
                        <Chip
                          size="sm"
                          tone="warning"
                          icon={<CalendarClock size={ICON.meta} />}
                          testId="task-db-due"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDueTarget({ anchorRef: { current: e.currentTarget }, value: r.due ?? null, time: dueTimeOf(r.dueMinutes), checkbox: false, change: dbDueChange(r.path) });
                          }}
                        >
                          <DueLabel due={r.due} />
                        </Chip>
                      ) : null}
                    </div>
                    <div className="pv-taskacts">
                    {r.repeat && (
                      <span
                        data-testid="task-db-repeat-badge"
                        style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 3, fontSize: "var(--text-sm)", padding: "0.02rem 0.4rem", borderRadius: "var(--radius-pill)", background: "color-mix(in srgb, var(--accent-color) 16%, transparent)", color: "var(--accent-color)", whiteSpace: "nowrap" }}
                      >
                        <Repeat size={ICON.meta} /> {describeRule(r.repeat, (key, o) => t(key, o))}
                      </span>
                    )}
                    {r.providerRepeats && (
                      <Chip size="sm" tone="muted" icon={<Repeat size={ICON.meta} />} testId="task-db-provider-repeat">
                        {t("tasks.repeatsAtProvider")}
                      </Chip>
                    )}
                    {/* The slot stays even when this row has no repeat button
                        (a mirrored task repeats at its provider) — otherwise
                        every icon after it slides sideways row by row. */}
                    <span className="pv-taskacts-slot">
                    {!r.mirrored && (
                      <IconButton
                        label={t("tasks.repeat", { defaultValue: "Wiederholung" })}
                        data-testid="task-db-repeat"
                        onClick={() => setRepeatTarget({ path: r.path, title: noteDisplayName(r.title), rule: r.repeat, due: r.due ?? null })}
                      >
                        <Repeat size={ICON.ui} />
                      </IconButton>
                    )}
                    </span>
                    {calendarOptions.length > 0 && (
                      <span className="pv-taskacts-slot">
                      <IconButton
                        label={t("pim.blockTime", { defaultValue: "Zeit blocken" })}
                        data-testid="task-db-block"
                        onClick={() => setBlockTarget({ title: noteDisplayName(r.title), due: r.due, notePath: r.path, linkPath: r.path })}
                      >
                        <CalendarPlus size={ICON.ui} />
                      </IconButton>
                      </span>
                    )}
                    <span className="pv-taskacts-trail">
                    {r.status ? (
                      <button
                        type="button"
                        disabled={!dbStatusOptions}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (dbStatusOptions) setDbStatusMenu({ path: r.path, at: { x: e.clientX, y: e.clientY } });
                        }}
                        aria-label={t("tasks.setStatus", { defaultValue: "Status ändern" })}
                        data-tip={t("tasks.setStatus", { defaultValue: "Status ändern" })}
                        data-testid="task-db-status-chip"
                        style={{ border: "none", cursor: dbCompletion ? "pointer" : "default", flexShrink: 0, fontSize: "var(--text-sm)", padding: "0.02rem 0.4rem", borderRadius: "var(--radius-pill)", background: "color-mix(in srgb, var(--accent-color) 16%, transparent)", color: "var(--accent-color)", whiteSpace: "nowrap" }}
                      >
                        {r.status}
                      </button>
                    ) : null}
                    </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
        {taskDb && (
          <>
            <div style={{ margin: "0.2rem 0.9rem 0.1rem", fontSize: "var(--text-sm)", textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--text-muted)", fontWeight: 500 }}>
              {t("tasks.notesSection", { defaultValue: "Aus Notizen" })}
            </div>
            {/* Issue #34 — "How do you promote a task into the database?" The
                action existed as an unlabelled grey icon at the end of a row. */}
            <p style={{ margin: "0 0.9rem 0.4rem", fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
              {t("tasks.notesSectionHint")}
            </p>
          </>
        )}
        {loading ? null : groups.length === 0 ? (
          <EmptyState icon={<CheckSquare size={ICON.empty} />}>{t("tasks.empty", { defaultValue: "Keine Aufgaben" })}</EmptyState>
        ) : (
          groups.map(([path, group]) => (
            <div
              key={path}
              style={{
                margin: "0 0.7rem 0.6rem",
                border: "1px solid var(--border-color)",
                borderRadius: "var(--radius-md)",
                overflow: "hidden",
                opacity: group.excluded ? 0.55 : 1,
              }}
            >
              <div
                onClick={() => onOpenPath(path, false)}
                data-tip={path}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "0.4rem 0.6rem",
                  background: "var(--bg-secondary)",
                  borderLeft: "3px solid var(--accent-color)",
                  cursor: "pointer",
                }}
              >
                <FileText size={ICON.ui} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                <span style={{ fontWeight: 500, fontSize: "var(--text-md)", color: "var(--text-main)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {noteDisplayName(group.title)}
                </span>
                <span
                  style={{
                    marginLeft: "auto",
                    flexShrink: 0,
                    fontSize: "var(--text-sm)",
                    padding: "0.05rem 0.45rem",
                    borderRadius: "var(--radius-pill)",
                    background: "color-mix(in srgb, var(--accent-color) 16%, transparent)",
                    color: "var(--accent-color)",
                  }}
                >
                  {group.items.length}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void setNoteExcluded(path, !group.excluded);
                  }}
                  aria-label={group.excluded ? t("tasks.showInView", { defaultValue: "Wieder in Aufgaben einblenden" }) : t("tasks.hideFromView", { defaultValue: "Aus Aufgaben ausblenden" })}
                  data-tip={group.excluded ? t("tasks.showInView", { defaultValue: "Wieder in Aufgaben einblenden" }) : t("tasks.hideFromView", { defaultValue: "Aus Aufgaben ausblenden" })}
                  style={{ marginLeft: 6, border: "none", background: "transparent", cursor: "pointer", padding: 0, color: "var(--text-muted)", flexShrink: 0, display: "inline-flex", alignItems: "center" }}
                >
                  {group.excluded ? <Eye size={ICON.ui} /> : <EyeOff size={ICON.ui} />}
                </button>
              </div>
              <div style={{ padding: "0.25rem 0 0.35rem" }}>
                {group.items.map((task) => (
                  <div onContextMenu={(e) => openRowMenu(e, (at) => noteRowCaps(task, at))} key={task.ordinal} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "0.3rem 0.65rem" }}>
                    <TaskCheckButton
                      state={task.state}
                      label={t(task.state === "done" ? "tasks.done" : task.state === "progress" ? "tasks.stateProgress" : task.state === "cancelled" ? "tasks.stateCancelled" : "tasks.open")}
                      onToggle={() => void toggle(task)}
                      testId="task-toggle"
                    />
                    <div className="pv-taskline" onClick={() => open(task)}>
                      {/* A link in the title opens its note (E3), so the title
                          is a button by role, not a <button>: a link inside a
                          button cannot be pressed. */}
                      <span
                        role="button"
                        tabIndex={0}
                        className="pv-taskline-open"
                        style={{ color: isOpenTaskState(task.state) ? "var(--text-main)" : "var(--text-muted)" }}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
                          e.preventDefault();
                          open(task);
                        }}
                      >
                        <TaskPriorityFlag rank={task.priority} />
                        <span style={{ textDecoration: isOpenTaskState(task.state) ? "none" : "line-through" }}>
                          {stripTaskMeta(taskNameText(task)) || task.text ? <TaskTitle text={stripTaskMeta(taskNameText(task)) || task.text} notePath={task.path} links={titleLinks} linkLookup={linkLookup} /> : t("tasks.empty", { defaultValue: "Keine Aufgaben" })}
                        </span>
                        <TaskMetadataDetails task={task} />
                      </span>
                      {task.due ? (
                        <Chip
                          size="sm"
                          tone="warning"
                          icon={<CalendarClock size={ICON.meta} />}
                          testId="task-due"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDueTarget({ anchorRef: { current: e.currentTarget }, value: task.due ?? null, time: task.dueTime ?? null, checkbox: true, change: noteDueChange(task) });
                          }}
                        >
                          <DueLabel due={task.due} />
                        </Chip>
                      ) : null}
                      {task.tags.map((g) => (
                        <span key={g} style={{ display: "inline-block", fontSize: "var(--text-sm)", padding: "0.02rem 0.4rem", borderRadius: "var(--radius-pill)", background: "color-mix(in srgb, var(--accent-color) 16%, transparent)", color: "var(--accent-color)", whiteSpace: "nowrap" }}>
                          #{g}
                        </span>
                      ))}
                    </div>
                    <div className="pv-taskacts">
                    {calendarOptions.length > 0 && (
                      <span className="pv-taskacts-slot">
                      <IconButton
                        label={t("pim.blockTime", { defaultValue: "Zeit blocken" })}
                        data-testid="task-block"
                        onClick={() =>
                          setBlockTarget({
                            title: stripTaskMeta(taskNameText(task)) || task.text,
                            due: task.due ?? null,
                            // A checkbox has no note of its own — only the event
                            // is created, linking back to the note it lives in.
                            linkPath: path,
                          })
                        }
                      >
                        <CalendarPlus size={ICON.ui} />
                      </IconButton>
                      </span>
                    )}
                    <span className="pv-taskacts-trail">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (taskDb) void promote(task);
                        else void openPromoteMenu(task, { x: e.clientX, y: e.clientY });
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void openPromoteMenu(task, { x: e.clientX, y: e.clientY });
                      }}
                      aria-label={t("tasks.promote", { defaultValue: "Zur Aufgaben-Datenbank verschieben" })}
                      data-tip={t("tasks.promote", { defaultValue: "Zur Aufgaben-Datenbank verschieben" })}
                      data-testid="task-promote"
                      style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0, color: "var(--text-muted)", flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-sm)" }}
                    >
                      <Database size={ICON.ui} />
                      {t("tasks.promoteShort")}
                    </button>
                    </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
      )}
      </div>
      </div>

      <DateJumpPopover open={dueTarget !== null} anchorRef={dueTarget?.anchorRef ?? NO_ANCHOR} onClose={() => setDueTarget(null)} ariaLabel={t("tasks.dueChange")} testId="task-due-picker">
        {dueTarget && (
          <DuePicker
            day={dueTarget.value}
            time={dueTarget.time}
            checkboxReminders={dueTarget.checkbox ? checkboxReminders ?? undefined : undefined}
            todayKey={todayKey}
            weekStart={weekStart}
            onPick={pickDue}
            onClose={() => setDueTarget(null)}
            autoFocus
            testId="task-due"
          />
        )}
      </DateJumpPopover>

      {rowMenu && (
        <MenuSurface open onClose={() => setRowMenu(null)} at={rowMenu.at} ariaLabel={t("tasks.rowActions", { defaultValue: "Aufgabenaktionen" })}>
          <RowActionList build={(tt) => taskRowActions(tt, rowMenu.caps)}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`task-ctx-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}

      {stateMenu && (
        <MenuSurface open onClose={() => setStateMenu(null)} at={stateMenu.at} ariaLabel={t("tasks.setState")}>
          <MenuLabel>{t("tasks.setState")}</MenuLabel>
          {(["open", "progress", "done", "cancelled"] as const).map((state) => (
            <MenuItem key={state} icon={<TaskStateIcon state={state} size={ICON.ui} />} data-testid={`task-state-${state}`} onSelect={() => void applyState(state)}>
              {t(state === "open" ? "tasks.open" : state === "progress" ? "tasks.stateProgress" : state === "done" ? "tasks.done" : "tasks.stateCancelled")}
            </MenuItem>
          ))}
        </MenuSurface>
      )}

      {priorityMenu && (
        <MenuSurface open onClose={() => setPriorityMenu(null)} at={priorityMenu.at} ariaLabel={t("tasks.prioritySet")}>
          <MenuLabel>{t("tasks.priority")}</MenuLabel>
          {([1, 2, 3, 0] as const).map((rank) => (
            <MenuItem key={rank} icon={<Flag size={ICON.ui} />} data-testid={`task-priority-${rank}`} onSelect={() => void applyPriority(rank)}>
              {t(rank === 1 ? "tasks.priorityHigh" : rank === 2 ? "tasks.priorityMedium" : rank === 3 ? "tasks.priorityLow" : "tasks.priorityNone")}
            </MenuItem>
          ))}
        </MenuSurface>
      )}

      {repeatTarget && (
        <RepeatTaskModal
          taskTitle={repeatTarget.title}
          initial={repeatTarget.rule}
          currentDue={repeatTarget.due}
          onCancel={() => setRepeatTarget(null)}
          onSubmit={async (rule) => {
            const path = repeatTarget.path;
            await writeDbNote(path, (raw) => {
              // A mirrored provider task keeps ITS recurrence — a local
              // generator on top would push duplicates back at the provider.
              if (rule && !canRepeat(raw)) throw new Error(t("tasks.repeatRemote", { defaultValue: "Diese Aufgabe kommt von einem Anbieter und wiederholt sich dort." }));
              return writeRepeatRule(raw, rule);
            });
            setRepeatTarget(null);
          }}
        />
      )}

      {blockTarget && (
        <TimeBlockModal
          taskTitle={blockTarget.title}
          // A due task blocks on its due day by default, everything else today.
          initialDayKey={blockTarget.due ?? calendarDay()}
          initialStartTime={minutesToTime(nextHalfHourMinutes(new Date()))}
          calendarOptions={calendarOptions}
          initialCalendarKey={resolveDefaultCalendarKey(calendarOptions, prefCalendarKey)}
          onCancel={() => setBlockTarget(null)}
          onSubmit={submitBlock}
        />
      )}

      {dbStatusMenu && dbStatusOptions && (
        <MenuSurface open onClose={() => setDbStatusMenu(null)} at={dbStatusMenu.at} ariaLabel={t("tasks.setStatus", { defaultValue: "Status ändern" })}>
          <MenuLabel>{t("tasks.setStatus", { defaultValue: "Status ändern" })}</MenuLabel>
          {dbStatusOptions.map((opt) => (
            <MenuItem
              key={opt}
              onSelect={() => {
                const path = dbStatusMenu.path;
                setDbStatusMenu(null);
                void setDbRowStatus(path, opt);
              }}
            >
              {opt}
            </MenuItem>
          ))}
        </MenuSurface>
      )}

      {promoteMenu && (
        <MenuSurface open onClose={() => setPromoteMenu(null)} at={promoteMenu.at} ariaLabel={t("tasks.promoteTo", { defaultValue: "In Datenbank verschieben" })}>
          <MenuLabel>{t("tasks.promoteTo", { defaultValue: "In Datenbank verschieben" })}</MenuLabel>
          {allBases.map((b) => (
            <MenuItem
              key={b.path}
              onSelect={() => {
                const task = promoteMenu.task;
                setPromoteMenu(null);
                void promote(task, b.path);
              }}
            >
              {b.path === taskDb ? `${b.title} ★` : b.title}
            </MenuItem>
          ))}
          {basesError && <MenuLabel data-testid="promote-bases-error">{t("common.loadFailed", { message: basesError })}</MenuLabel>}
          {!basesError && allBases.length === 0 && <MenuLabel>{t("sidebar.noDatabases", { defaultValue: "Keine Datenbanken" })}</MenuLabel>}
        </MenuSurface>
      )}
    </div>
  );
}
