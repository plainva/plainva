import type { JunkItem, JunkResult } from "./junk";

/**
 * A move of `applyJunk` failed: `done` lies in the target folder already, the
 * rest where it was. `failure` is what the move met; `mailErrorText` names it
 * on every surface of both shells (review `mail-aktion-nach-fehler-1`, F1).
 * A module of its own, so the words of an error do not pull the junk logic
 * and the outgoing mail into the start bundle.
 */
export class JunkMoveError extends Error {
  constructor(
    readonly failure: unknown,
    readonly done: readonly JunkItem[],
    readonly result: JunkResult,
  ) {
    super(failure instanceof Error ? failure.message : String(failure));
    this.name = "JunkMoveError";
  }
}
