import { App as CapApp } from "@capacitor/app";
import { LocalNotifications } from "@capacitor/local-notifications";
import {
  checkboxReminderSubjects,
  parseBaseConfig,
  planReminders,
  readTaskSnoozes,
  reminderText,
  resolveTaskCompletionModel,
  taskDbDueKey,
  taskDbRows,
  taskReminderSubjects,
  type PlannedReminder,
  type ReminderLine,
  type ReminderReason,
  type ReminderRule,
  type ReminderRunState,
  type ReminderSubject,
  reportingTo,
  addLocalDays,
} from "@plainva/ui";
import i18n from "@plainva/ui/i18n";
import { getMobileSettings } from "./mobileSettings";
import { getPimCache, isPimRuntimeAwaited } from "./pim/pimRuntime";
import { isPartLoadFailure, loadPart } from "@plainva/ui/partLoad";

/**
 * Mobile reminder scheduler (S10).
 *
 * The phone hands its reminders to the operating system, so they fire with the
 * app closed. That is the whole point — and it is also the limit: the OS can
 * only announce what the phone had already SEEN at its last calendar sync. An
 * invitation that arrives ten minutes before it starts never reaches a
 * notification. That sentence belongs in the settings, not in fine print.
 *
 * Refilled on three occasions, all of them cheap: app start, every finished PIM
 * cycle, and every return to the foreground. Each run replaces the whole window
 * rather than diffing it — the plan is small, and a diff would be a second
 * source of truth about what is currently pending.
 */

const WINDOW_DAYS = 14;

/** Action type ids registered with the OS; the buttons hang off these. */
const ACTION_EVENT = "plainva-event";
const ACTION_TASK = "plainva-task";

/**
 * What a tapped reminder should do, parked until the shell can act on it.
 *
 * A notification can arrive while the app is cold: the OS starts the process,
 * and the vault is not open yet. Parking rather than acting is therefore not a
 * nicety — acting immediately would reach a vault that does not exist.
 */
export interface ReminderIntent {
  kind: "event" | "task";
  uid: string;
  accountId: string;
  calendarId: string;
  startTs: number;
  /** `meeting` opens the meeting note, `done` ticks the task off, `later1h` and
   * `laterTomorrow` park the task's reminder (B4), `open` is a plain tap on
   * the notification itself. */
  action: "open" | "meeting" | "done" | "later1h" | "laterTomorrow";
  /** A checkbox task (E3): its line — what a tap opens and what "Done" ticks. */
  line?: ReminderLine;
}

/** A line as the notification carried it back, or nothing when it is not one. */
function lineOf(raw: unknown): ReminderLine | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { path, ordinal, text, taskId, reading } = raw as Record<string, unknown>;
  if (typeof path !== "string" || typeof ordinal !== "number" || typeof text !== "string") return undefined;
  return { path, ordinal, text, ...(typeof taskId === "string" ? { taskId } : {}), ...(typeof reading === "number" ? { reading } : {}) };
}

let pendingIntent: ReminderIntent | null = null;

/** Takes the parked intent, if any — reading it clears it. */
export function consumeReminderIntent(): ReminderIntent | null {
  const intent = pendingIntent;
  pendingIntent = null;
  return intent;
}

/**
 * Registers the two action types with the operating system.
 *
 * This used to run at module top level, and that was the whole of the "the
 * button is called reminders.actionDone" finding: `i18n.t` returns the KEY
 * until the language file has loaded, and importing this module happens long
 * before `await i18nReady` in the boot sequence. Android then keeps a
 * registered action type for the life of the process — so the raw key survived
 * until the next cold start, where the same race was decided again, sometimes
 * the other way. That is why it looked intermittent.
 *
 * Called once from the boot sequence AFTER i18n is ready, and again on every
 * language change: someone who switches to English mid-session should not find
 * German buttons on tomorrow's reminder.
 */
async function registerActionTypes(): Promise<void> {
  await LocalNotifications.registerActionTypes({
    types: [
      { id: ACTION_EVENT, actions: [{ id: "meeting", title: i18n.t("reminders.actionMeeting") }] },
      {
        id: ACTION_TASK,
        // Three is what Android shows; iOS would take a fourth.
        actions: [
          { id: "done", title: i18n.t("reminders.actionDone") },
          { id: "later1h", title: i18n.t("reminders.actionLaterHour") },
          { id: "laterTomorrow", title: i18n.t("reminders.actionLaterTomorrow") },
        ],
      },
    ],
  }).catch(() => {});
}

let initialised = false;

/**
 * Wires the scheduler up: action types, the tap listener, the foreground
 * trigger.
 *
 * Deliberately the only way anything here starts. Importing this module must
 * have no visible effect — `reminderSchedulerInit.test.ts` reads the source and
 * fails if a top-level `void …` call comes back, because that is exactly the
 * shape that produced an untranslated button.
 *
 * Idempotent: a second call is a no-op, so a re-render or a re-entered boot
 * path cannot stack listeners.
 */
export function initReminderScheduler(): void {
  if (initialised) return;
  initialised = true;

  void registerActionTypes();
  i18n.on("languageChanged", () => {
    void registerActionTypes();
  });

  void LocalNotifications.addListener("localNotificationActionPerformed", (event) => {
    const extra = (event.notification.extra ?? {}) as Partial<ReminderIntent>;
    if (!extra.uid) return;
    const known = ["meeting", "done", "later1h", "laterTomorrow"] as const;
    const action = (known as readonly string[]).includes(event.actionId) ? (event.actionId as (typeof known)[number]) : "open";
    const line = lineOf(extra.line);
    pendingIntent = {
      kind: extra.kind === "task" ? "task" : "event",
      uid: extra.uid,
      accountId: extra.accountId ?? "",
      calendarId: extra.calendarId ?? "",
      startTs: extra.startTs ?? 0,
      action,
      ...(line ? { line } : {}),
    };
    window.dispatchEvent(new CustomEvent("m-reminder-intent"));
  }).catch(() => {});

  // The scheduler owns its own triggers rather than being called from App.tsx:
  // returning to the app is a reminder concern, not an app-shell concern, and
  // the shell's lifecycle block is already the longest thing in that file.
  // Into the background as well (E3): what was ticked, written or given a
  // time while the app was open must be what the operating system holds once
  // it is closed — that is when the notifications fire.
  void CapApp.addListener("appStateChange", () => {
    void rescheduleReminders();
  }).catch(() => {});

  // The vault changed under the task reminders: a note saved, a box ticked, a
  // file renamed, pulled or removed. Re-planned after a quiet spell, and only
  // when task reminders are on — appointments do not live in the vault.
  let quiet: ReturnType<typeof setTimeout> | null = null;
  const onVaultChanged = () => {
    const settings = getMobileSettings();
    if (!settings.remindTasks && !settings.remindCheckboxes) return;
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(() => {
      quiet = null;
      void rescheduleReminders();
    }, VAULT_CHANGE_QUIET_MS);
  };
  for (const name of ["m-paths-indexed", "m-vault-changed", "m-index-changed"]) window.addEventListener(name, onVaultChanged);
}

/** The quiet spell after a change of the vault before the reminders are planned again. */
const VAULT_CHANGE_QUIET_MS = 3_000;

export interface ReminderState extends ReminderRunState {
  /** How many reminders the operating system currently holds for us. */
  scheduled: number;
  /** First moment no longer covered because the platform ceiling was reached. */
  truncatedFrom: number | null;
  dropped: number;
  /** The person declined notification permission — nothing will ever fire. */
  denied: boolean;
}

const EMPTY: Omit<ReminderState, "reason"> = {
  scheduled: 0,
  events: 0,
  tasks: 0,
  lastRunTs: null,
  truncatedFrom: null,
  dropped: 0,
  denied: false,
};

let state: ReminderState = { ...EMPTY, reason: "off" };
const listeners = new Set<() => void>();
let running = false;
let queued = false;

export function getReminderState(): ReminderState {
  return state;
}

export function subscribeReminderState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setState(next: ReminderState): void {
  state = next;
  for (const l of listeners) l();
}

/** Notification ids are numeric and we replace the whole window each run, so a
 * plain sequence is enough — and cannot collide the way a hashed uid would. */
function notificationId(index: number): number {
  return index + 1;
}

function buildNotification(reminder: PlannedReminder, index: number, id = notificationId(index)) {
  const { subject } = reminder;
  const isTask = subject.kind === "task";
  // The body used to be the bare time, which told you WHEN without ever telling
  // you WHAT — and with the platform's default icon on top of that, a task and
  // an appointment arrived indistinguishable on the lock screen.
  const text = reminderText(
    subject,
    {
      kindEvent: i18n.t("reminders.kindEvent"),
      kindTask: i18n.t("reminders.kindTask"),
      allDay: i18n.t("reminders.allDayBody"),
      untitled: i18n.t("pim.untitledEvent"),
      dueToday: i18n.t("pim.dueToday"),
      dueOn: (date) => i18n.t("pim.dueOn", { date }),
    },
    { locale: i18n.language, now: Date.now() }
  );
  return {
    id,
    title: text.title,
    body: text.body,
    // Android draws the small icon as a silhouette, so the plugin's default
    // (`ic_dialog_info`) turned every reminder into the same generic (i).
    // Two glyphs of our own, tinted with the brand colour.
    smallIcon: isTask ? "ic_stat_task" : "ic_stat_event",
    iconColor: "#0F766E",
    actionTypeId: isTask ? ACTION_TASK : ACTION_EVENT,
    schedule: {
      at: new Date(reminder.at),
      // Android's Doze mode would otherwise batch the alarm into the next
      // maintenance window — which for a reminder means "some time later",
      // i.e. after the appointment.
      allowWhileIdle: true,
    },
    extra: {
      kind: isTask ? "task" : "event",
      uid: subject.key,
      accountId: subject.accountId,
      calendarId: subject.calendarId,
      startTs: subject.startTs,
      // A checkbox's line travels with its notification, so a tap lands on
      // it and "Done" ticks it — with the app started cold by the tap.
      ...(subject.line ? { line: subject.line } : {}),
    },
  };
}

/**
 * Cancels what is planned, except the kinds in `keep`: their source did not load this run, so the run plans none of
 * them and must not take them away either (a run cancels only what it sets again in the same go). Answers the ids of
 * what stands, which the new plan must not take: a reminder planned with the id of one that stands replaces it.
 */
async function clearPending(keep: ReadonlySet<"task" | "event"> = new Set()): Promise<Set<number>> {
  const pending = await LocalNotifications.getPending();
  const kindOf = (n: { extra?: unknown }): "task" | "event" => ((n.extra as { kind?: string } | undefined)?.kind === "task" ? "task" : "event");
  const notifications = pending.notifications.filter((n) => !keep.has(kindOf(n)));
  if (notifications.length > 0) await LocalNotifications.cancel({ notifications });
  return new Set(pending.notifications.filter((n) => keep.has(kindOf(n))).map((n) => n.id));
}

/**
 * Rebuilds the whole reminder window.
 *
 * Serialised deliberately: the three triggers can arrive within the same
 * second (a foreground switch finishes a PIM cycle), and two runs cancelling
 * each other's notifications half-way is exactly the race that would leave the
 * phone silent.
 */
export async function rescheduleReminders(): Promise<void> {
  if (running) {
    queued = true;
    return;
  }
  running = true;
  try {
    do {
      queued = false;
      await runOnce();
    } while (queued);
  } finally {
    running = false;
  }
}

/** A run kept the appointment reminders while the runtime was awaited (`runOnce`). */
let eventsKeptWhileAwaited = false;

/**
 * The runtime that was awaited will not come (`pimRuntimeNotComing`): what a run kept for it goes in one more run,
 * the one `main` ran first. Nothing kept, nothing to run.
 */
export async function rescheduleRemindersIfKept(): Promise<void> {
  if (!eventsKeptWhileAwaited) return;
  eventsKeptWhileAwaited = false;
  await rescheduleReminders();
}

async function runOnce(): Promise<void> {
  const settings = getMobileSettings();
  // Two switches, two answers (plan Mobile-Feedback, P1/4). This used to read
  // `remindEvents` alone, which quietly made task reminders a SUB-setting of
  // appointment reminders: switching appointments off switched tasks off too,
  // and nothing anywhere said so. Either one on is reason enough to plan.
  if (!settings.remindEvents && !settings.remindTasks && !settings.remindCheckboxes) {
    // Reminders that stay planned although both switches are off: worth a trace.
    await clearPending().catch(reportingTo("reminders:clear"));
    setState({ ...EMPTY, reason: "off" });
    return;
  }

  const permission = await LocalNotifications.checkPermissions().catch(() => null);
  let granted = permission?.display === "granted";
  if (!granted) {
    // Asked only once the person switched reminders ON — a permission prompt
    // out of nowhere is a prompt nobody can answer meaningfully.
    const asked = await LocalNotifications.requestPermissions().catch(() => null);
    granted = asked?.display === "granted";
  }
  if (!granted) {
    setState({ ...EMPTY, denied: true, reason: "denied" });
    return;
  }

  const rule: ReminderRule = {
    defaultLeadMinutes: settings.reminderLeadMinutes,
    allDayLeadDays: settings.reminderAllDayLeadDays,
    allDayAtMinutes: settings.reminderAllDayAtMinutes,
    taskLeadDays: settings.reminderTaskLeadDays,
    taskAtMinutes: settings.reminderTaskAtMinutes,
    taskTimedLeadMinutes: settings.reminderTaskTimedLead,
  };
  const now = Date.now();
  const windowEndTs = addLocalDays(new Date(now), WINDOW_DAYS).getTime();
  const subjects: ReminderSubject[] = [];

  const cache = getPimCache();
  // The account cache is not up yet, and the runtime of THIS vault is on its way (the app's start, a restart after an
  // import; `isPimRuntimeAwaited`): the appointments planned before stand until a run that can read them — the
  // runtime's own start runs one. After a vault was left, or in a vault that gets no runtime (no index, the calendar's
  // part did not load), nothing is awaited, and a run without the cache clears them as `main` always did.
  const eventsUnloaded = settings.remindEvents && !cache && isPimRuntimeAwaited();
  // A run that planned or cleared them leaves nothing kept.
  eventsKeptWhileAwaited = eventsUnloaded;
  if (settings.remindEvents && cache) {
    // An empty calendar list means ALL: a calendar added later then reminds by
    // default rather than falling silently through a list written before it
    // existed.
    const only = new Set(settings.reminderCalendars);
    for (const e of await cache.listEvents(now, windowEndTs)) {
      if (only.size > 0 && !only.has(`${e.accountId} ${e.calendarId}`)) continue;
      subjects.push({
        key: e.uid,
        kind: "event",
        title: e.title,
        startTs: e.start.ts,
        allDay: e.allDay,
        startDate: e.start.date,
        reminders: e.reminders,
        accountId: e.accountId,
        calendarId: e.calendarId,
      });
    }
  }

  // "Switched off" only when neither kind of task reminds: with checkbox
  // reminders on, the task count is theirs and nothing is off.
  let taskReason: ReminderReason = settings.remindCheckboxes ? "ok" : "tasksOff";
  // A source of tasks whose module did not load leaves the task reminders planned before standing.
  let tasksUnloaded = false;
  if (settings.remindTasks) {
    const tasks = await dueTaskSubjects(now, windowEndTs);
    taskReason = tasks.reason;
    tasksUnloaded = tasks.unloaded === true;
    subjects.push(...tasks.subjects);
  }
  if (settings.remindCheckboxes) {
    const checkboxes = await checkboxSubjects(now, windowEndTs);
    if (checkboxes === null) tasksUnloaded = true;
    else subjects.push(...checkboxes);
  }

  const keep = new Set<"task" | "event">([...(tasksUnloaded ? ["task" as const] : []), ...(eventsUnloaded ? ["event" as const] : [])]);
  const plan = planReminders(subjects.filter((subject) => !keep.has(subject.kind ?? "event")), rule, { now, windowEndTs });
  const standing = await clearPending(keep);
  if (plan.reminders.length > 0) {
    // The ids of the reminders that stand are not given again: what stands is never written over (review of B1b).
    let next = 0;
    const freeId = () => {
      do next += 1;
      while (standing.has(next));
      return next;
    };
    await LocalNotifications.schedule({ notifications: plan.reminders.map((reminder, index) => buildNotification(reminder, index, standing.size > 0 ? freeId() : notificationId(index))) });
  }
  const tasksPlanned = plan.reminders.filter((r) => r.subject.kind === "task").length;
  setState({
    scheduled: plan.reminders.length,
    events: plan.reminders.length - tasksPlanned,
    tasks: tasksPlanned,
    lastRunTs: now,
    truncatedFrom: plan.truncatedFrom ?? null,
    dropped: plan.dropped,
    denied: false,
    // A blocked task source is worth saying even when appointments planned
    // fine: "12 planned" would otherwise read as "everything is working".
    reason: taskReason,
  });
}

/**
 * Tasks whose due date falls inside the window, as reminder subjects.
 *
 * A task carries no reminder of its own, so the rule always applies — and a due
 * time (S6) makes it behave exactly like a timed appointment. A task already
 * ticked off is not announced: being reminded of something one has finished is
 * the fastest way to stop trusting the reminders.
 */
async function dueTaskSubjects(
  now: number,
  windowEndTs: number
): Promise<{ subjects: ReminderSubject[]; reason: ReminderReason; unloaded?: true }> {
  const db = getMobileSettings().taskDatabase.trim();
  // The task DATABASE, behind its switch. Checkbox tasks have their own
  // switch (`checkboxSubjects`, Sammelplan § 3.145 Nr. 1, decision E3).
  //
  // The commonest silence: the task database is a per-vault setting that
  // reaches the phone through the settings sync, so a sync that is off or
  // failing leaves this empty and every task reminder simply never happens.
  if (!db) return { subjects: [], reason: "noTaskDb" };
  try {
    const { getMobileVault, vaultOps } = await loadPart(() => import("./vaultService"));
    const vault = await getMobileVault();
    if (!vault.queryService) return { subjects: [], reason: "taskDbUnreadable" };
    const config = parseBaseConfig(await vaultOps.read(vault, db));
    const raw = (await vault.queryService.queryDatabaseFiles(config)) as Record<string, unknown>[];
    const rows = taskDbRows(raw, config, resolveTaskCompletionModel(config));
    // Asked of the SCHEMA, not of the rows: `taskDbRows` has already turned an
    // unparseable due value into null, so counting failures among the rows
    // would find nothing. A database whose due column is not typed as a date
    // has no due key at all — and every task in it is silently undateable.
    const hasDueColumn = taskDbDueKey(config) !== null;
    // One rule with the desktop (`taskReminderSubjects`): a task with a time
    // reminds at its time, `remind` in the note is the exception per task, and
    // a parked "later" replaces the regular moment until it has passed.
    const out = taskReminderSubjects(rows, { now, windowEndTs, snoozes: readTaskSnoozes(vault.vaultId, now) });
    return { subjects: out, reason: hasDueColumn ? "ok" : "taskDueNotDate" };
  } catch (error) {
    // A module that did not load is no "no tasks" (review of B1b, round 4): the task reminders planned before stay,
    // and the appointments are planned as always.
    if (isPartLoadFailure(error)) return { subjects: [], reason: "taskDbUnreadable", unloaded: true };
    // A missing or unreadable task database must not cost the appointments —
    // but it must not pass unmentioned either, which is what it used to do.
    return { subjects: [], reason: "taskDbUnreadable" };
  }
}

/**
 * Checkbox tasks with a due date AND a time, from the index's task lines —
 * derived anew on every run, so a ticked, deleted or moved line is simply no
 * longer there. One rule with the desktop (`checkboxReminderSubjects`).
 */
async function checkboxSubjects(now: number, windowEndTs: number): Promise<ReminderSubject[] | null> {
  try {
    const { getMobileVault } = await loadPart(() => import("./vaultService"));
    const vault = await getMobileVault();
    if (!vault.queryService) return [];
    const notes = await vault.queryService.listTasks();
    return checkboxReminderSubjects(notes, { now, windowEndTs, snoozes: readTaskSnoozes(vault.vaultId, now) });
  } catch (error) {
    if (isPartLoadFailure(error)) return null;
    // An index that cannot answer costs the checkbox reminders of this run,
    // never the appointments; the next change or foreground switch asks again.
    return [];
  }
}
