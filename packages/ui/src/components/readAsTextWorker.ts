import { readAsTextParts, setNoteBudget } from "@plainva/core";
import type { ReadAsTextRequest, ReadAsTextReply } from "./readAsTextScan";

/**
 * The editor's reading of what the parse budget reads as text, on a thread of
 * its own (`readAsTextScan.ts`): the block stage reads the whole note, and
 * after every pause in typing it held the editor's thread for most of a second
 * at a journal of 300 KB with the phone's budget (review of L14, round eight;
 * `main` has no such reading). The same two readings the editor made itself,
 * under the shell's budget, handed back with the request's number.
 */

const scope = self as unknown as { onmessage: ((event: { data: unknown }) => void) | null; postMessage(message: ReadAsTextReply): void };

scope.onmessage = (event) => {
  const request = event.data as ReadAsTextRequest | null;
  if (!request || typeof request !== "object" || typeof request.id !== "number" || typeof request.text !== "string") return;
  try {
    setNoteBudget(request.budget);
    const { ranges } = readAsTextParts(request.text, undefined, request.previous);
    const { unread } = readAsTextParts(request.text);
    scope.postMessage({ id: request.id, ranges, unread });
  } catch (error) {
    scope.postMessage({ id: request.id, error: String((error as Error)?.message ?? error) });
  }
};
