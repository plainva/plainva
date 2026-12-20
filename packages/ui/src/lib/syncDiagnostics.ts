import type {
  SecretImportReason,
  SecretsImportResult,
  SettingsExchangeInfo,
  SyncErrorKind,
} from "@plainva/core";
import { classifySyncError, syncErrorMessage } from "@plainva/core";
import { redactDiagnosticText } from "../services/diagnosticsLog";
import { mayQuoteParseInput, withoutParseExcerpt } from "@plainva/core";
import { capitalize } from "./capitalize";
import { errorText } from "./errorText";
import { isPartLoadFailure } from "./partLoad";

/**
 * Durable, device-local facts about settings and secret sync. The record keeps
 * a successful check, a real remote document download, a local apply and a
 * completed target upload separate. In particular, reading the local
 * projection is never described as "sent".
 */

export type ProfileDeviceState = "running" | "off" | "locked" | "waiting";

export interface ProfileExchange {
  names?: string[];
  /** ISO timestamp. */
  at: string;
  fields: number;
  deviceId?: string;
}

export type SecretDiagnosticReason =
  | SecretImportReason
  | "invalid-or-unreadable-bundle"
  | "sync-failed";

/**
 * `legacy-profile-capability` recorded that A profile document lacks the
 * current capability stamp — but not WHICH one, and that difference decides
 * whether anyone is publishing anything at all: a remote document may come
 * from an older Plainva, a local one is this device's own file and accuses
 * nobody (B7). Since P7 the two are separate reasons, so the diagnostics
 * answer the question rather than leaving it to be guessed. The undivided
 * value stays for records written before that.
 */
export type LegacyClientDiagnosticReason =
  | "legacy-profile-capability"
  | "legacy-profile-capability-local"
  | "legacy-profile-capability-remote"
  | "legacy-google-client-entry";

export interface SecretDiagnostics {
  at: string;
  imported: number;
  unchanged: number;
  rejected: number;
  stale: number;
  errors: number;
  waiting: number;
  legacy: number;
  /** Stable reason codes and counts only; never account ids or raw errors. */
  reasons: Array<{ reason: SecretDiagnosticReason; count: number }>;
}

export interface SyncDiagnostics {
  lastCheck?: ProfileExchange;
  lastDownload?: ProfileExchange;
  lastApply?: ProfileExchange;
  lastUpload?: ProfileExchange;
  lastSecrets?: SecretDiagnostics;
  legacyClient?: { at: string; reasons: LegacyClientDiagnosticReason[] };
  /**
   * An older Plainva version stored `lastExport` for every check and called it
   * "sent". We preserve that history below, but never promote it to a verified
   * upload. The UI explains the limitation once this marker is present.
   */
  previousClientActivity?: boolean;
  /** @deprecated Pre-S12 ambiguous history; retained for lossless migration. */
  lastExport?: ProfileExchange;
  /** @deprecated Pre-S12 apply history; retained for lossless migration. */
  lastImport?: ProfileExchange;
  /** The most recent refusal round: profile values that could not be used. */
  skipped?: { at: string; reasons: string[] };
  /**
   * The last profile-sideband failure, cleared by the next successful check.
   *
   * `kind`, `streak` and `reported` are what let the settings sync answer the
   * same question the file sync has answered since 0.6.6: is this worth waiting
   * out, or is it an answer? They live in THIS record on purpose. It is already
   * durable per vault, and every successful exchange sets `lastError: undefined`
   * -- so the streak resets and the "already said" flag re-arms by themselves,
   * with no second store to keep in step (finding 2026-08-21).
   */
  lastError?: SyncStepFailureRecord;
  /**
   * The last sign-in-secrets transport failure, decided by the same rule
   * (issue 113). Cleared by the next secrets result.
   */
  lastSecretsError?: SyncStepFailureRecord;
  /**
   * The last comment-sideband transport failure (issue 113). Its own entry, so a
   * comment file the server cannot serve never reads as a settings failure,
   * and cleared by the next cycle whose comment step succeeded. Unreadable
   * comment FILES are not here: they are content faults with their own notice.
   */
  lastCommentsError?: SyncStepFailureRecord;
}

/** One failed sideband step, durable per vault. */
export interface SyncStepFailureRecord {
  at: string;
  message: string;
  /** Absent on records written before 2026-08-21; treated as fatal. */
  kind?: SyncErrorKind;
  /** Consecutive failures including this one. */
  streak?: number;
  /** A red, actionable message has been shown for this failure. */
  reported?: boolean;
}

/** The sideband steps whose failures go through one decision (issue 113). */
export type SyncStep = "settings" | "secrets" | "comments";

const STEP_FIELD = {
  settings: "lastError",
  secrets: "lastSecretsError",
  comments: "lastCommentsError",
} as const satisfies Record<SyncStep, keyof SyncDiagnostics>;

const MAX_SKIPPED = 20;
const MAX_NAMES = 60;
const MAX_LEGACY_REASONS = 10;

function fieldNames(names?: readonly string[]): { names?: string[] } {
  if (!names || names.length === 0) return {};
  return { names: [...new Set(names)].sort().slice(0, MAX_NAMES) };
}

function exchange(at: string, value: { fields: number; names: readonly string[]; deviceId?: string }): ProfileExchange {
  return {
    at,
    fields: value.fields,
    ...fieldNames(value.names),
    ...(value.deviceId ? { deviceId: value.deviceId } : {}),
  };
}

export function emptyDiagnostics(): SyncDiagnostics {
  return {};
}

/**
 * Lossless read migration for the old ambiguous record. An old "export" proves
 * that the local projection was checked, but not that `target.push` succeeded.
 */
const FAILURE_FIELDS = ["lastError", "lastSecretsError", "lastCommentsError"] as const;

/**
 * A record written before a parse failure's quoting was cut at the source may
 * still hold a piece of a stored secret in a step's message (`JSON.parse`
 * quotes its input). Every reader sees it cut; the next write, or the one a
 * reader asks for (`syncDiagnosticsQuoteParseInput`), stores it so.
 */
function withoutQuotedParseInput(d: SyncDiagnostics): SyncDiagnostics {
  if (!syncDiagnosticsQuoteParseInput(d)) return d;
  const out: SyncDiagnostics = { ...d };
  for (const field of FAILURE_FIELDS) {
    const record = out[field];
    if (record && typeof record.message === "string") out[field] = { ...record, message: withoutParseExcerpt(record.message) };
  }
  return out;
}

/** Whether a stored record still quotes what a parse failure saw: then it is to be written back cut. */
export function syncDiagnosticsQuoteParseInput(d: SyncDiagnostics | null | undefined): boolean {
  return !!d && FAILURE_FIELDS.some((field) => typeof d[field]?.message === "string" && mayQuoteParseInput(d[field]!.message));
}

export function normalizeSyncDiagnostics(stored: SyncDiagnostics | null | undefined): SyncDiagnostics {
  if (!stored) return emptyDiagnostics();
  const d = withoutQuotedParseInput(stored);
  if (!d.lastExport && !d.lastImport) return d;
  return {
    ...d,
    lastCheck: d.lastCheck ?? d.lastExport,
    lastApply: d.lastApply ?? d.lastImport,
    previousClientActivity: true,
  };
}

/** Stores the four independently observable profile facts of one cycle. */
export function recordProfileExchange(
  d: SyncDiagnostics,
  at: string,
  info: SettingsExchangeInfo,
): SyncDiagnostics {
  const current = normalizeSyncDiagnostics(d);
  return {
    ...current,
    lastCheck: exchange(at, info.checked),
    ...(info.downloaded ? { lastDownload: exchange(at, info.downloaded) } : {}),
    ...(info.applied ? { lastApply: exchange(at, info.applied) } : {}),
    ...(info.uploaded ? { lastUpload: exchange(at, info.uploaded) } : {}),
    lastError: undefined,
  };
}

/**
 * Reduces a detailed keychain result to counts and stable reason codes. The
 * logical ids in `result` are intentionally never copied into the diagnostic.
 */
export function recordSecretsResult(
  d: SyncDiagnostics,
  at: string,
  result: SecretsImportResult,
): SyncDiagnostics {
  const counts = new Map<SecretDiagnosticReason, number>();
  for (const entry of result.entries) {
    if (!entry.reason) continue;
    counts.set(entry.reason, (counts.get(entry.reason) ?? 0) + 1);
  }
  // A result is a completed secrets step: its failure record resets (issue 113).
  const { lastSecretsError: _cleared, ...current } = normalizeSyncDiagnostics(d);
  return {
    ...current,
    lastSecrets: {
      at,
      imported: result.imported.length,
      unchanged: result.unchanged.length,
      rejected: result.rejected.length,
      stale: result.stale.length,
      errors: result.errors.length,
      waiting: result.unknownAccounts.length,
      legacy: result.legacyEntries.length,
      reasons: [...counts.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => a.reason.localeCompare(b.reason)),
    },
  };
}

/** Persists only a coarse safe category when no structured import result exists. */
export function recordSecretsError(
  d: SyncDiagnostics,
  at: string,
  reason: Extract<SecretDiagnosticReason, "invalid-or-unreadable-bundle" | "sync-failed">,
): SyncDiagnostics {
  return {
    ...normalizeSyncDiagnostics(d),
    lastSecrets: {
      at,
      imported: 0,
      unchanged: 0,
      rejected: 0,
      stale: 0,
      errors: 1,
      waiting: 0,
      legacy: 0,
      reasons: [{ reason, count: 1 }],
    },
  };
}

export function recordLegacyClient(
  d: SyncDiagnostics,
  at: string,
  reason: LegacyClientDiagnosticReason,
): SyncDiagnostics {
  const current = normalizeSyncDiagnostics(d);
  const reasons = [...new Set([...(current.legacyClient?.reasons ?? []), reason])]
    .sort()
    .slice(0, MAX_LEGACY_REASONS);
  return { ...current, legacyClient: { at, reasons } };
}

/**
 * Drops one finding once a cycle proves it is gone.
 *
 * The record only ever grew: a reason recorded once stayed forever, so the
 * warning it fed outlived its cause and the cleanup button could truthfully
 * answer "nothing to remove" while the banner kept accusing (finding
 * 2026-08-19). Only callers that can actually OBSERVE the absence may call
 * this — a cycle that simply did not look proves nothing.
 */
export function clearLegacyClient(
  d: SyncDiagnostics,
  reason: LegacyClientDiagnosticReason,
): SyncDiagnostics {
  const current = normalizeSyncDiagnostics(d);
  if (!current.legacyClient) return current;
  const reasons = current.legacyClient.reasons.filter((r) => r !== reason);
  if (reasons.length === current.legacyClient.reasons.length) return current;
  if (reasons.length === 0) {
    const { legacyClient: _gone, ...rest } = current;
    return rest;
  }
  return { ...current, legacyClient: { ...current.legacyClient, reasons } };
}

/**
 * Compatibility reducers for pre-S12 callers and persisted-shape contracts.
 * They deliberately preserve the old ambiguous fields; current shells use
 * `recordProfileExchange`.
 */
export function recordExport(d: SyncDiagnostics, at: string, fields: number, names?: readonly string[]): SyncDiagnostics {
  return { ...d, lastExport: { at, fields, ...fieldNames(names) }, lastError: undefined };
}

export function recordImport(
  d: SyncDiagnostics,
  at: string,
  fields: number,
  deviceId?: string,
  names?: readonly string[],
): SyncDiagnostics {
  return {
    ...d,
    lastImport: { at, fields, ...(deviceId ? { deviceId } : {}), ...fieldNames(names) },
    lastError: undefined,
  };
}

export function recordSkipped(d: SyncDiagnostics, at: string, reasons: readonly string[]): SyncDiagnostics {
  const current = normalizeSyncDiagnostics(d);
  if (reasons.length === 0) {
    const { skipped: _dropped, ...rest } = current;
    return rest;
  }
  return { ...current, skipped: { at, reasons: reasons.slice(0, MAX_SKIPPED) } };
}

/** How many consecutive transient failures pass before the message turns red. */
export const SETTINGS_SYNC_FAILURES_BEFORE_ERROR = 3;

/** What the caller should do about one failed settings-sync cycle. */
export interface SettingsSyncFailure {
  kind: SyncErrorKind;
  /** Redacted, safe to render. */
  message: string;
  /** Consecutive failures including this one. */
  streak: number;
  /** This failure deserves a red, actionable message rather than a wait. */
  escalate: boolean;
  /** Escalated AND not said before — the one case that may interrupt. */
  announce: boolean;
}

/**
 * The settings sync answers the same question as the file sync (finding
 * 2026-08-21).
 *
 * A phone in a pocket loses its network constantly, and until now EVERY throw
 * here became a red toast with the raw provider sentence — including the one
 * whose own text called it a retry. Worse, the dedupe behind it lived in
 * memory, so a timeout that had been reported at 9:14 announced itself again
 * at every app start, forever. The file sync stopped doing this in 0.6.6; this
 * is that decision, applied to the sideband, from the SAME classifier, so the
 * two can never drift apart.
 *
 * Deliberately conservative in both directions: a revoked sign-in is red on the
 * first cycle (waiting cannot fix it), and anything the classifier does not
 * recognise counts as fatal. What waits is only what is known to be worth
 * waiting for.
 *
 * Pure, and it carries the decision back out with the record — the two shells
 * keep their own store, so this cannot write, and returning both is what stops
 * the rule from being implemented twice.
 */
export function noteSettingsSyncFailure(
  d: SyncDiagnostics,
  at: string,
  error: unknown,
): { diagnostics: SyncDiagnostics; failure: SettingsSyncFailure } {
  return noteSyncStepFailure(d, "settings", at, error);
}

/**
 * The same decision for every sideband step (issue 113). The comment step used to
 * toast its raw provider sentence on every desktop cycle and to swallow it on
 * the phone; the secrets step toasted on every cycle as well. Each step keeps
 * its own record, so "already said" and the streak belong to that step alone.
 */
export function noteSyncStepFailure(
  d: SyncDiagnostics,
  step: SyncStep,
  at: string,
  error: unknown,
): { diagnostics: SyncDiagnostics; failure: SettingsSyncFailure } {
  const field = STEP_FIELD[step];
  const current = normalizeSyncDiagnostics(d);
  const kind = classifySyncError(error);
  // A module of the step that did not load is said in the app's words (review of B1b, round 3).
  const message = isPartLoadFailure(error) ? errorText(error) : redactDiagnosticText(syncErrorMessage(error));
  const previous = current[field];
  // A record from before this change has no `kind`; treating its streak as
  // fatal would swallow the count, so only the number carries over.
  const streak = (previous?.streak ?? 0) + 1;
  const escalate = kind === "fatal" || streak >= SETTINGS_SYNC_FAILURES_BEFORE_ERROR;
  // "Already said" is per message: a different failure is different news, and a
  // successful cycle clears the whole record, which re-arms it.
  const alreadySaid = previous?.reported === true && previous.message === message;
  const failure: SettingsSyncFailure = {
    kind,
    message,
    streak,
    escalate,
    announce: escalate && !alreadySaid,
  };
  return {
    diagnostics: {
      ...current,
      [field]: { at, message, kind, streak, ...(escalate ? { reported: true } : {}) },
    },
    failure,
  };
}

/** A successful step: its streak resets and "already said" re-arms. */
export function clearSyncStepFailure(d: SyncDiagnostics, step: SyncStep): SyncDiagnostics {
  const field = STEP_FIELD[step];
  if (!d[field]) return d;
  const { [field]: _dropped, ...rest } = d;
  return rest;
}

/** The two things a shell has to lend the decision: its durable store and its voice. */
export interface SyncStepReporter {
  load(): Promise<SyncDiagnostics>;
  /** Serialized, durable read-modify-write of this vault's record. */
  update(reduce: (d: SyncDiagnostics) => SyncDiagnostics): Promise<void>;
  /** Only called for a failure that escalated and was not said before. */
  announce(failure: SettingsSyncFailure): void;
  now?: () => string;
}

/**
 * Runs the decision for one failed step and speaks only when it says so. The
 * ONE place both shells go through (issue 113), so neither can drift back to a
 * toast per cycle or to silence. Returns the decision, or null when the
 * record could not be written (then nothing is said either).
 */
export async function reportSyncStepFailure(
  step: SyncStep,
  error: unknown,
  io: SyncStepReporter,
): Promise<SettingsSyncFailure | null> {
  let failure: SettingsSyncFailure | null = null;
  const at = (io.now ?? (() => new Date().toISOString()))();
  await io.update((d) => {
    const outcome = noteSyncStepFailure(d, step, at, error);
    failure = outcome.failure;
    return outcome.diagnostics;
  });
  const decided = failure as SettingsSyncFailure | null;
  if (decided?.announce) io.announce(decided);
  return decided;
}

/** Clears the step's record after a success - and writes nothing when there is none. */
export async function reportSyncStepSuccess(step: SyncStep, io: Pick<SyncStepReporter, "load" | "update">): Promise<void> {
  if (!(await io.load())[STEP_FIELD[step]]) return;
  await io.update((d) => clearSyncStepFailure(d, step));
}

/**
 * Is the last failure still being waited out, or is it an answer?
 *
 * Shared so both sync cards render the same thing from the same record. A
 * record written before 2026-08-21 carries no `kind`; those stay red, which is
 * how they were shown when they were written.
 */
export function settingsSyncFailureIsWaiting(
  e: SyncStepFailureRecord | undefined,
): boolean {
  if (!e || e.kind !== "transient") return false;
  return (e.streak ?? 0) < SETTINGS_SYNC_FAILURES_BEFORE_ERROR;
}

/**
 * @deprecated Use `noteSettingsSyncFailure`, which also classifies. Kept for
 * callers that already hold a plain message and no error object.
 */
export function recordError(d: SyncDiagnostics, at: string, message: string): SyncDiagnostics {
  return {
    ...normalizeSyncDiagnostics(d),
    lastError: { at, message: redactDiagnosticText(message) },
  };
}

export interface DeviceStateInputs {
  enabled: boolean;
  encrypted: boolean;
  unlocked: boolean;
  everRan: boolean;
}

export function profileDeviceState(i: DeviceStateInputs): ProfileDeviceState {
  if (!i.enabled) return "off";
  if (i.encrypted && !i.unlocked) return "locked";
  return i.everRan ? "running" : "waiting";
}

export function diagnosticsState(
  d: SyncDiagnostics,
  opts: { enabled: boolean; encrypted: boolean; unlocked: boolean },
): ProfileDeviceState {
  const current = normalizeSyncDiagnostics(d);
  return profileDeviceState({
    ...opts,
    everRan: !!(
      current.lastCheck
      || current.lastDownload
      || current.lastApply
      || current.lastUpload
      || current.lastExport
      || current.lastImport
    ),
  });
}

export function deviceStateKey(state: ProfileDeviceState): string {
  return `settingsSync.diag${capitalize(state)}`;
}
