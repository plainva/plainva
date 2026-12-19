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
export interface TransferFailure { reason: TransferFailureReason; path?: string; error?: string }

/** A hand-over step that knows why it gives up. */
export class TabTransferError extends Error {
  constructor(readonly reason: Exclude<TransferFailureReason, "other">, message: string, readonly path?: string) {
    super(message);
    this.name = "TabTransferError";
  }
}

/** What a thrown error says about the hand-over: its reason, never nothing. */
export function transferFailureOf(error: unknown): TransferFailure {
  if (error instanceof TabTransferError) return { reason: error.reason, ...(error.path ? { path: error.path } : {}), error: error.message };
  return { reason: "other", error: error instanceof Error ? error.message : String(error) };
}

