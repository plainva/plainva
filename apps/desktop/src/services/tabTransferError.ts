import { withoutParseExcerpt } from "@plainva/core";

/*
 * Kept apart from `tabTransfer.ts` so the shell's start can name a reason
 * without loading the hand-over itself (it loads that part on demand).
 */
/**
 * Why a hand-over failed, said to the person rather than swallowed (issue
 * #209): until then every reason became the same "did not complete".
 * `gone`: the note is no longer where the tab names it, and no move this
 * window heard of says where it went. `editor-not-ready`: the main window's
 * editor did not report in time. `other-changes`: the main window holds other
 * unsaved changes of the same note. `view-not-ready`: the destination view did
 * not finish in time. `main-unavailable`: the main window, or its vault, is not
 * there. `main-holds-draft`: the main window would have to change vaults while
 * it holds unsaved work (it says so itself, too). `other`: anything else, with
 * its text.
 */
export type TransferFailureReason = "gone" | "editor-not-ready" | "other-changes" | "view-not-ready" | "main-unavailable" | "main-holds-draft" | "other";
export interface TransferFailure { reason: TransferFailureReason; path?: string; error?: string; name?: string }

/** A hand-over step that knows why it gives up. */
export class TabTransferError extends Error {
  constructor(readonly reason: Exclude<TransferFailureReason, "other">, message: string, readonly path?: string) {
    super(message);
    this.name = "TabTransferError";
  }
}

/** How long the text of a reason may be where it is shown or kept. */
const ERROR_TEXT_MAX = 300;

/**
 * A failure's text as the dialog shows it and the ledger keeps it: first
 * without the piece of input a parse failure quotes (`withoutParseExcerpt`,
 * finding 2026-12-19 — for a stored secret, its start), then shortened.
 */
export function transferErrorText(message: string): string {
  const cut = withoutParseExcerpt(message);
  return cut.length > ERROR_TEXT_MAX ? `${cut.slice(0, ERROR_TEXT_MAX)}…` : cut;
}

/** What a thrown error says about the hand-over: its reason, never nothing. */
export function transferFailureOf(error: unknown): TransferFailure {
  if (error instanceof TabTransferError) return { reason: error.reason, ...(error.path ? { path: error.path } : {}), error: transferErrorText(error.message) };
  const name = error instanceof Error && error.name && error.name !== "Error" ? { name: error.name.slice(0, 60) } : {};
  return { reason: "other", error: transferErrorText(error instanceof Error ? error.message : String(error)), ...name };
}

/**
 * The line the diagnosis keeps of a failed hand-over: its reason, never the
 * note's path (first review, F1). A reason of its own (`gone`, …) carries a
 * fixed text; for `other` the error's text stays only when it names no path —
 * a vault error names the file ("File not found: <path>") — and otherwise only
 * what kind of error it was.
 */
export function transferDiagnosis(failure: TransferFailure, paths: readonly string[]): string {
  if (failure.reason !== "other") return failure.error ? `${failure.reason} (${failure.error})` : failure.reason;
  const text = failure.error ?? "";
  const names = paths.flatMap((path) => [path, path.split("/").pop() ?? path, (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "")]).filter((name) => name.length > 0);
  const namesAPath = text.includes("/") || names.some((name) => text.includes(name));
  const what = failure.name ?? "Error";
  return namesAPath || !text ? `other (${what})` : `other (${what}: ${text})`;
}

