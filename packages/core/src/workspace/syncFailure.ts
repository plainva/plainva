import { FatalSyncProtocolError } from "../settingsSync/errors.js";
import { classifySyncError } from "../sync/errorKind.js";
import { signInVerdict } from "../sync/signInVerdict.js";
import { parseRetryAfterMs } from "../sync/httpRetry.js";
import { WorkspaceProtocolError } from "./errors.js";

export type WorkspaceSyncFailureKind = "transient" | "authentication" | "integrity" | "fatal";

/** Local scheduling state; never changes a signed document or queue attempt. */
export interface WorkspaceSyncFailure {
  kind: WorkspaceSyncFailureKind;
  message: string;
  at: number;
}

export function isWorkspaceSyncAborted(error: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === "AbortError");
}

export function classifyWorkspaceSyncFailure(error: unknown): WorkspaceSyncFailureKind {
  if (error instanceof WorkspaceProtocolError || error instanceof FatalSyncProtocolError) return "integrity";
  if (error instanceof Error && error.cause instanceof WorkspaceProtocolError) return "integrity";
  // The one sign-in verdict for every account (finding 2026-12-18).
  if (signInVerdict(error) === "rejected") return "authentication";
  return classifySyncError(error) === "transient" ? "transient" : "fatal";
}

/** Equal jitter avoids both synchronized devices and near-zero retry loops. */
export function workspaceSyncRetryDelay(error: unknown, failures: number, intervalMs: number, now: number, random: number): number {
  const max = 5 * 60_000;
  const ceiling = Math.min(max, Math.max(1000, intervalMs) * 2 ** Math.min(20, Math.max(1, failures)));
  const jitter = Math.round(ceiling * (0.5 + Math.min(1, Math.max(0, random)) / 2));
  const value = error as { retryAfterMs?: unknown; headers?: { get?(name: string): string | null }; cause?: unknown } | null;
  const explicit = typeof value?.retryAfterMs === "number" && Number.isFinite(value.retryAfterMs) ? Math.max(0, value.retryAfterMs) : null;
  const header = parseRetryAfterMs(value?.headers?.get?.("Retry-After") ?? null, now);
  const retryAfter = explicit ?? header;
  // A server-directed delay has its own bound, above the ordinary backoff.
  return retryAfter === null ? jitter : Math.max(jitter, Math.min(60 * 60_000, retryAfter));
}
