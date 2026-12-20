/**
 * One gate per Microsoft mailbox for the requests that read it through
 * Microsoft Graph. Microsoft limits the Outlook resources to "4 concurrent
 * requests" per app AND mailbox (Microsoft Graph throttling limits, "Outlook
 * service limits":
 * <https://learn.microsoft.com/graph/throttling-limits#outlook-service-limits>)
 * and answers 429 "ApplicationThrottled" above it. Whoever waits first is
 * served first (plan `mail-abruf`, 2026-12-19).
 *
 * Today only mail passes through it (`packages/ui/src/mail/graphMail.ts`:
 * every JSON request, the raw .eml, the upload's chunks). The calendar of the
 * same account is the same mailbox but does not: `GraphPimTarget` keeps its own
 * four slots (`GRAPH_CONCURRENT_REQUESTS`), so one mailbox can still have eight
 * requests in the air, and an overflow meets the 429 retries on both sides.
 * Joining the calendar needs a key its account knows too (follow-up
 * `graph-sperre-kalender`).
 *
 * The key names the mailbox and is opaque here: every caller passes the same
 * string for the same mailbox. For mail that is `mailIdentity` of the account
 * (`packages/ui/src/lib/accountProfile.ts`); this module folds no case and
 * compares nothing but the key.
 */
export const GRAPH_MAILBOX_SLOTS = 4;

interface Waiter {
  take: () => void;
}

interface Gate {
  inFlight: number;
  waiting: Waiter[];
}

const gates = new Map<string, Gate>();

/** What `inGraphMailboxSlot` would see for a mailbox right now (tests and diagnostics). */
export function graphMailboxLoad(key: string): { inFlight: number; waiting: number } {
  const g = gates.get(key);
  return { inFlight: g?.inFlight ?? 0, waiting: g?.waiting.length ?? 0 };
}

function release(key: string, g: Gate): void {
  const next = g.waiting.shift();
  // The slot passes straight to the next in line, so nobody who arrives
  // later can take it first: served in the order they waited.
  if (next) return next.take();
  g.inFlight--;
  if (g.inFlight === 0) gates.delete(key);
}

/**
 * Runs `fn` in one of the mailbox's slots, waiting in line when all are taken.
 * A task that throws frees its slot; one whose `signal` aborts while it waits
 * leaves the line without ever taking a slot and rejects with the abort's reason.
 */
export async function inGraphMailboxSlot<T>(key: string, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  let g = gates.get(key);
  if (!g) gates.set(key, (g = { inFlight: 0, waiting: [] }));
  const gate = g;
  if (gate.inFlight < GRAPH_MAILBOX_SLOTS && gate.waiting.length === 0) {
    gate.inFlight++;
  } else {
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        take: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      const onAbort = () => {
        const at = gate.waiting.indexOf(waiter);
        if (at >= 0) gate.waiting.splice(at, 1);
        reject(signal!.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      gate.waiting.push(waiter);
    });
  }
  try {
    return await fn();
  } finally {
    release(key, gate);
  }
}
