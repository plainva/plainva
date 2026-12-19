import type { WorkspaceCommentRecord } from "@plainva/core/workspace";

/**
 * What tells one moment of a comment thread from another (plan ki-erneut-senden-in-den-faden): the ids of its
 * remarks. Its own module, free of the assistant: the thread surface reads it at the start, the session when "Send
 * again" decides whether a thread is still the one its answer was asked for.
 */

/**
 * The remarks of one thread by id, its first one among them, sorted. Every remark under the first counts, a reply to a
 * reply too (review ki-erneut-senden-in-den-faden-1, F4): the protocol does not keep threads flat, so neither does this.
 */
export function threadRemarkIds(records: readonly Pick<WorkspaceCommentRecord, "commentId" | "parentCommentId">[], rootId: string): string[] {
  const inThread = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const record of records) {
      if (record.parentCommentId !== null && inThread.has(record.parentCommentId) && !inThread.has(record.commentId)) {
        inThread.add(record.commentId);
        grew = true;
      }
    }
  }
  return [...new Set(records.filter((record) => inThread.has(record.commentId)).map((record) => record.commentId))].sort();
}

/** A thread as its note's remarks hold it now: there and open, resolved, or gone (its first remark no longer there). */
export function threadStateOf(records: readonly WorkspaceCommentRecord[], rootId: string): { state: "open" | "resolved" | "gone"; remarks: string[] } {
  const root = records.find((record) => record.commentId === rootId);
  if (!root) return { state: "gone", remarks: [] };
  return { state: root.resolvedAt ? "resolved" : "open", remarks: threadRemarkIds(records, rootId) };
}

