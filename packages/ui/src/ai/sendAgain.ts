import type { ModelFailure } from "@plainva/core/ai";

/**
 * The failures a turn is offered "Send again" after (B7): the conversation's notice and the toast of a failed door
 * (a thread's reply, a selection's action) read the one list. A "Send again" refused by the rules stays one (review
 * ki-erneut-senden-regel-tor, M3): taken back, the rule lets the turn go again from where it stands, asked again then.
 */
export const SEND_AGAIN_FAILURES: ReadonlySet<ModelFailure["kind"]> = new Set<ModelFailure["kind"]>([
  "offline",
  "unreachable",
  "stream_broken",
  "rate_limited",
  "overloaded",
  "provider_error",
  "retry_refused",
]);
