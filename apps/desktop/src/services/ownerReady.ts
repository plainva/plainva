import { getWindowBus } from "./windowBus";
import { currentWindowParams } from "./windowContext";
import { reportCloseHold } from "./windowCloseGuard";

/**
 * The client half of a central page that (re)started (review of 2026-12-20,
 * F10; the owner half is `adoptLiveAuxWindows` in `windowManager.ts`).
 *
 * After a reload of the central page this window lives on and the new page
 * knows nothing of it. When the page says it is ready (`owner-ready`), every
 * surface that reports something about this window says it again, over the
 * request it already uses: which vault it holds, what it has open. This
 * module answers for the window itself: the vault it was opened for and
 * whether it holds work right now.
 */

const handlers = new Set<() => void>();
let subscribed: Promise<void> | null = null;

/** Runs `handler` each time the central page says it is ready. Returns the way to stop. */
export function onOwnerReady(handler: () => void): () => void {
  handlers.add(handler);
  subscribed ??= (async () => {
    try {
      const bus = await getWindowBus();
      await bus.onBroadcast("owner-ready", () => {
        for (const run of [...handlers]) {
          try {
            run();
          } catch (e) {
            console.warn("[ownerReady] a report did not go out", e);
          }
        }
      });
    } catch {
      // No bus (browser, test): there is no central page to answer.
      subscribed = null;
    }
  })();
  return () => {
    handlers.delete(handler);
  };
}

/** This window's own answer: what it is, then whether closing it would lose something. */
export function answerOwnerReady(): () => void {
  const { label, vaultPath } = currentWindowParams();
  if (!label) return () => {};
  return onOwnerReady(() => {
    void (async () => {
      try {
        const bus = await getWindowBus();
        await bus.request("window-adopt", { vaultPath: vaultPath ?? null });
      } catch {
        /* no central page listening */
      }
      await reportCloseHold();
    })();
  });
}

/** Test seam: forget the subscription (never called by the app). */
export function resetOwnerReadyForTest(): void {
  handlers.clear();
  subscribed = null;
}
