import type { AnswerGrounding, RunMeta } from "@plainva/core/ai";

/**
 * What the model had of the vault by the end of run `upTo` of a conversation
 * (plan Oberfläche O7, E2): the notes every run up to it sent or read — the
 * context of earlier turns goes on as text, and an unchanged note is not sent
 * again, so a follow-up that cites a note from the first turn cites a note
 * the model had. A run whose request reached no model still counts: its
 * message and its context stay in the conversation and go with the next
 * request (review O7, second round). One run that read more than it listed
 * makes the whole unknown.
 */
export function conversationGrounding(runs: readonly RunMeta[], upTo: number, from?: string): AnswerGrounding {
  const sent: string[] = [];
  const read: string[] = [];
  const titled: { path: string; title: string }[] = [];
  let readMore = false;
  for (const run of runs.slice(0, upTo + 1)) {
    sent.push(...run.sent);
    read.push(...(run.read ?? []));
    readMore ||= Boolean(run.readMore);
    for (const source of run.manifest?.sources ?? []) if (!source.image && source.title) titled.push({ path: source.path, title: source.title });
  }
  return { sent, read, readMore, titled, ...(from ? { from } : {}) };
}
