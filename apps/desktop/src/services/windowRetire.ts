import { loadPart } from "@plainva/ui/partLoad";

/**
 * A window on macOS is hidden first and destroyed a moment later (finding
 * 2026-12-19, `src-tauri/src/window_retire.rs`): destroyed at once, a layer
 * tree its page had sent could arrive after its web view was gone, and WebKit
 * crashed the app.
 *
 * The central window's handler for an auxiliary window ends with this instead
 * of the destroy that would follow it. Elsewhere the backend destroys at once.
 */
export async function retireWindow(label: string): Promise<void> {
  const { invoke } = await loadPart(() => import("@tauri-apps/api/core"));
  await invoke("window_retire", { label });
}

/** Whether a window under this label is hidden and waits to be destroyed. */
export async function windowRetiring(label: string): Promise<boolean> {
  const { invoke } = await loadPart(() => import("@tauri-apps/api/core"));
  return (await invoke<boolean>("window_retiring", { label })) === true;
}

/**
 * Tells the backend that the central window's handler closes this auxiliary
 * window: on macOS the backend then leaves its close to that handler, which
 * writes its drafts first. Every other window — one whose handler is not in
 * place yet, or is gone with a central window that closed or reloads — the
 * backend hides and destroys itself.
 */
export async function windowClosedByPage(label: string): Promise<void> {
  const { invoke } = await loadPart(() => import("@tauri-apps/api/core"));
  await invoke("window_closed_by_page", { label });
}
