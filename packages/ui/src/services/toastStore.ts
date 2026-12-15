import { useSyncExternalStore } from "react";
import { logDiagnostic } from "./diagnosticsLog";

/**
 * Non-blocking notifications (plan Designsprache 2026-07-05, P3/E2).
 * Info/error notices that used to be native blocking dialogs (Tauri
 * message/ask) become toasts; only real DECISIONS stay dialogs
 * (services/appDialogs.ts). Rendered by components/ui/ToastHost.
 */
export type ToastKind = "info" | "success" | "warning" | "error";

/** Optional call-to-action rendered as a button in the toast (e.g. install an
 *  update). Clicking runs `run` and dismisses the toast. */
export interface ToastAction {
  label: string;
  run: () => void | boolean | Promise<void | boolean>;
  /**
   * The toast waits for `run` and stays unless it succeeded (`false`, a
   * rejection, or a promise of either keep it up), so what it holds is not
   * lost with it — a text that could not be copied. Only actions that ask for
   * it; every other action dismisses at once, as always (review of 15.12., G7).
   */
  closesOnSuccess?: boolean;
}

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
  /** Stays until dismissed explicitly (e.g. a running install) — no auto-dismiss. */
  persistent?: boolean;
  /**
   * Stands for something still owed (a message that was not sent): it cannot be
   * closed by hand, and running its action does not take it down — only its
   * owner does, once the thing is dealt with. See `toast.owed`.
   */
  owed?: boolean;
}

const AUTO_DISMISS_MS: Record<ToastKind, number> = {
  info: 5000,
  success: 5000,
  warning: 7000,
  error: 8000,
};

let items: ToastItem[] = [];
let nextId = 1;
const timers = new Map<number, number>();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function remove(id: number) {
  const t = timers.get(id);
  if (t !== undefined) window.clearTimeout(t);
  timers.delete(id);
  const before = items.length;
  items = items.filter((i) => i.id !== id);
  if (items.length !== before) emit();
}

function push(kind: ToastKind, message: string, action?: ToastAction, persistent?: boolean, owed?: boolean, unlogged?: boolean): number {
  const id = nextId++;
  items = [...items, { id, kind, message, action, persistent, ...(owed ? { owed } : {}) }];
  // Persistent toasts (e.g. a running install) stay until dismissed explicitly;
  // actionable toasts linger longer so the user can reach the button.
  if (!persistent) {
    timers.set(id, window.setTimeout(() => remove(id), action ? 12000 : AUTO_DISMISS_MS[kind]));
  }
  // Error/warning toasts double as the diagnostics trail (P4.2) — the export
  // shows what the user actually saw, without any note content.
  if ((kind === "error" || kind === "warning") && !unlogged) logDiagnostic(`toast.${kind}`, message);
  emit();
  return id;
}

export const toast = {
  info: (message: string, action?: ToastAction) => push("info", message, action),
  success: (message: string, action?: ToastAction) => push("success", message, action),
  warning: (message: string, action?: ToastAction) => push("warning", message, action),
  error: (message: string, action?: ToastAction) => push("error", message, action),
  /** A persistent toast (no auto-dismiss) for an ongoing operation — the caller
   *  dismisses it when done (e.g. an update download that ends in a relaunch).
   *  It may carry an action: "undo send" (S23) is exactly this shape — an
   *  operation that is running, with one chance to stop it, and a window whose
   *  length the CALLER owns rather than the toast's own timer. Owning it means
   *  taking the toast down in the moment the window ends, on EVERY way it can
   *  end (carried out, taken back, cancelled because the app goes away): a way
   *  out that skips the dismiss leaves the toast, and its action, for good. */
  progress: (message: string, action?: ToastAction) => push("info", message, action, true),
  /**
   * A notice that stands for something still OWED — a message the mail server
   * refused, kept until it is open again. It says what went wrong and its
   * action is the way back. Unlike every other toast it has no close button
   * and its action does not take it down: the caller dismisses it when the
   * thing is dealt with, so waving a notice off can never be what loses it.
   */
  owed: (message: string, action: ToastAction) => push("error", message, action, true, true),
  /**
   * A notice that holds what the person typed (a table cell whose text could
   * not be put in, LivePreviewPlugin.ts `carryOver`): it stays until it is
   * closed, so the text stays within reach, and it is kept out of the
   * diagnostics trail, which never carries note content — the caller logs
   * what happened without the text. It wears the info symbol, as the mockup
   * draws it (Tabellenzelle_Fremdaenderung_2026-12-07, review of 07.12., F4).
   */
  heldText: (message: string, action: ToastAction) => push("info", message, action, true, false, true),
  dismiss: remove,
  /** Hover pause: stop the auto-dismiss timer … */
  pause(id: number) {
    const t = timers.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timers.delete(id);
    }
  },
  /** … and restart a short grace period on leave. */
  resume(id: number) {
    const item = items.find((i) => i.id === id);
    if (!item || item.persistent || timers.has(id)) return;
    timers.set(id, window.setTimeout(() => remove(id), 2000));
  },
  /** Test helper. */
  clearAll() {
    for (const t of timers.values()) window.clearTimeout(t);
    timers.clear();
    if (items.length) {
      items = [];
      emit();
    }
  },
};

export const toastStore = {
  get: () => items,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(toastStore.subscribe, toastStore.get);
}
