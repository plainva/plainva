import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal, applyTextShape, logDiagnostic, resolveOpenAction, toast, useStableHandler } from "@plainva/ui";
import type { IVaultAdapter } from "@plainva/core";
import type { Layout, TabItem } from "./usePaneLayout";
import { isVirtualPath } from "../components/graph/virtualPaths";
import { getWindowBus } from "../services/windowBus";
import { TabTransferError, registerMainTabTarget, transferDiagnosis, transferErrorText, transferFailureOf, waitForTabDocument, type CapturedTabDocument, type TabTransfer, type TransferFailure, type TransferStatus, type TransferredDocument } from "../services/tabTransfer";
import { followNote, heardSeq } from "../services/fileMoved";
import { loadPart } from "@plainva/ui/partLoad";
import { bringWindowForward } from "../services/windowForward";

function carriesDocument(path: string): boolean {
  return !isVirtualPath(path) && ["editor", "text"].includes(resolveOpenAction(path));
}

/**
 * The hand-over goes on under the note's new path: the tab's history follows
 * as a rename makes it follow, and the text the owner journalled under the old
 * path moves with the note (`relocateDrafts`, as every move in the app).
 */
export async function retargetSnapshot(snapshot: TabTransfer, now: string): Promise<void> {
  const from = snapshot.path;
  const after = (path: string) => (path === from ? now : path.startsWith(`${from}/`) ? now + path.slice(from.length) : path);
  snapshot.tab = { ...snapshot.tab, history: snapshot.tab.history.map(after) };
  snapshot.path = now;
  if (snapshot.document) {
    const { relocateDrafts } = await loadPart(() => import("../services/draftJournal"));
    await relocateDrafts(snapshot.vaultPath, [{ from, to: now }]);
  }
}

/** Whether `disk` is what the editor that sent `document` last saved: the same note, not another under its name. */
export function holdsSavedText(disk: string, document: Pick<TransferredDocument, "base" | "shape">): boolean {
  if (document.base === null) return false;
  return disk === document.base || (document.shape !== null && applyTextShape(document.base, document.shape) === disk);
}

/** The main window's side of a hand-over (exported for its test): find the note, open the tab, give the editor its text. */
export function mainTabTarget(vaultPath: string, adapter: Pick<IVaultAdapter, "exists" | "readTextFile" | "getFileInfo">, adoptTab: (tab: TabItem) => void, alive: () => boolean) {
  return async (snapshot: TabTransfer): Promise<void> => {
    if (!isVirtualPath(snapshot.path) && !await adapter.exists(snapshot.path)) {
      // Renamed or moved on the way (issue #209): the hand-over goes on at
      // the new place, its journalled text with it — but only where THIS
      // note went by the changes heard since the source took the tab, never
      // where its name went before (first review, H1b: a note of the same
      // name, moved away long ago, took another note's text). A tab with a
      // text goes on only to a file that holds what that editor last saved;
      // one without, only to a file of the size and time of change the
      // source showed (second review, B4).
      const now = snapshot.capturedAt === undefined ? null : followNote(vaultPath, snapshot.path, { at: snapshot.capturedAt });
      const gone = () => new TabTransferError("gone", "The transferred file moved or disappeared", snapshot.path);
      if (now === null || now === snapshot.path || !await adapter.exists(now)) throw gone();
      if (snapshot.document) {
        const disk = await adapter.readTextFile(now).catch(() => null);
        if (disk === null || !holdsSavedText(disk, snapshot.document)) throw gone();
      } else {
        const info = await adapter.getFileInfo(now).catch(() => null);
        if (!snapshot.stamp || !info || info.isDirectory || info.size !== snapshot.stamp.size || info.mtime !== snapshot.stamp.mtime) throw gone();
      }
      await retargetSnapshot(snapshot, now);
    }
    if (!alive()) throw new TabTransferError("main-unavailable", "The target vault closed");
    // No dedup routing: until acknowledgement the source owns this tab.
    adoptTab(snapshot.tab);
    if (snapshot.document) {
      const endpoint = await waitForTabDocument(vaultPath, snapshot.path);
      if (!alive()) throw new TabTransferError("main-unavailable", "The target vault closed");
      await endpoint.adopt(snapshot.document, snapshot.id);
    } else await new Promise(resolve => setTimeout(resolve, 100));
    if (!alive()) throw new TabTransferError("main-unavailable", "The target vault closed");
    const { getCurrentWindow } = await loadPart(() => import("@tauri-apps/api/window"));
    await bringWindowForward(getCurrentWindow()).catch(() => {});
  };
}

export function useTabTransferTarget(vaultPath: string | null, adapter: IVaultAdapter | null, ready: boolean, owner: boolean,
  adoptTab: (tab: TabItem) => void) {
  useEffect(() => {
    if (!owner || !ready || !vaultPath || !adapter) return;
    let alive = true;
    const off = registerMainTabTarget(vaultPath, mainTabTarget(vaultPath, adapter, adoptTab, () => alive));
    return () => { alive = false; off(); };
  }, [vaultPath, adapter, ready, owner, adoptTab]);
}

/**
 * The one sentence a failed hand-over adds under "did not complete" (issue
 * #209) — the one place its wording is chosen. A note is named without its
 * `.md`; any other file (a database, an image) with its extension.
 */
export function transferReasonText(t: (key: string, options?: Record<string, unknown>) => string, failure: TransferFailure): string {
  switch (failure.reason) {
    case "gone": return t("window.transferReason.gone", { name: (failure.path ?? "").split("/").pop()?.replace(/\.md$/i, "") ?? "" });
    // The editor that did not report and the view that did not finish read the
    // same to the person; which one it was stays in the diagnosis.
    case "editor-not-ready":
    case "view-not-ready": return t("window.transferReason.notOpenedInTime");
    case "other-changes": return t("window.transferReason.otherChanges");
    case "main-unavailable": return t("window.transferReason.mainUnavailable");
    case "main-holds-draft": return t("window.transferBlockedByDraft");
    // Cut again here: a reason an older main window kept arrives as it was.
    default: return t("window.transferReason.other", { error: transferErrorText(failure.error ?? "") });
  }
}

/**
 * What a tab takes along to the main window (exported for its test): its
 * editor's text, or, for a tab without one (a database, a picture), the size
 * and time of change of the file it shows - all the main window may follow it
 * by, should the file move on the way (second review, B4).
 */
export async function captureTabContent(snapshot: TabTransfer, adapter: Pick<IVaultAdapter, "getFileInfo"> | null): Promise<CapturedTabDocument | undefined> {
  const path = snapshot.path;
  if (carriesDocument(path)) {
    const endpoint = await waitForTabDocument(snapshot.vaultPath, path);
    const captured = await endpoint.capture();
    snapshot.document = captured.document;
    return captured;
  }
  if (!isVirtualPath(path)) {
    const info = await adapter?.getFileInfo(path).catch(() => null);
    if (info && !info.isDirectory) snapshot.stamp = { size: info.size, mtime: info.mtime };
  }
  return undefined;
}

/** The source retains its buffer until the owner's receipt is confirmed. */
export function useTabTransferSource(vaultPath: string | null, label: string | null, layout: Layout,
  selectTab: (pane: number, index: number) => void, closeTab: (pane: number, index: number) => void,
  adapter: Pick<IVaultAdapter, "getFileInfo"> | null) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<TransferStatus | "preparing" | null>(null);
  const [failure, setFailure] = useState<TransferFailure | null>(null);
  const pending = useRef<{ snapshot: TabTransfer; captured?: CapturedTabDocument; cancel: boolean; finished: boolean; sent: boolean; heard: number } | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const settle = useStableHandler(async (next: TransferStatus, why?: TransferFailure) => {
    const current = pending.current;
    if (!current || current.finished) return;
    if (next === "accepted" || next === "failed" || next === "canceled") {
      current.finished = true;
      // Journal cleanup failing must not reverse an acknowledged transfer.
      await current.captured?.finish(next === "accepted").catch(() => {});
      if (next === "accepted") {
        // The tab may have followed a rename while the hand-over ran (issue #209).
        const sent = current.snapshot.path;
        const renamed = followNote(current.snapshot.vaultPath, sent, { seq: current.heard });
        for (const path of renamed === null || renamed === sent ? [sent] : [sent, renamed]) {
          const closed = layout.panes.some((pane, paneIndex) => {
            const index = pane.tabs.findIndex(tab => tab.history[tab.historyIndex] === path);
            if (index < 0) return false;
            closeTab(paneIndex, index); return true;
          });
          if (closed) break;
        }
        pending.current = null;
        if (mounted.current) setStatus(null);
        return;
      }
      if (next === "canceled") pending.current = null;
    }
    if (mounted.current) {
      setFailure(next === "failed" ? why ?? { reason: "other" } : null);
      setStatus(next === "canceled" ? null : next);
    }
  });

  const check = useStableHandler(async () => {
    const current = pending.current;
    if (!current || current.finished || running.current) return;
    running.current = true;
    try {
      const bus = await getWindowBus();
      const options = { vaultPath: current.snapshot.vaultPath };
      const result = current.cancel
        ? await bus.request("tab-transfer-cancel", { id: current.snapshot.id }, options)
        : current.sent ? await bus.request("tab-transfer-status", { id: current.snapshot.id }, options)
          : await bus.request("tab-transfer-begin", current.snapshot, options);
      current.sent = true;
      await settle(result.status, result.failure);
    } catch { if (mounted.current) setStatus("unknown"); }
    finally { running.current = false; }
  });

  const start = useStableHandler(async (pane: number, index: number) => {
    if (!vaultPath || !label || pending.current) return;
    const tab = layout.panes[pane]?.tabs[index];
    const path = tab?.history[tab.historyIndex];
    if (!tab || !path) return;
    setStatus("preparing");
    const current = { snapshot: { id: crypto.randomUUID(), source: label, vaultPath, path, tab: structuredClone(tab), capturedAt: Date.now() } as TabTransfer,
      captured: undefined as CapturedTabDocument | undefined, cancel: false, finished: false, sent: false, heard: heardSeq() };
    pending.current = current;
    try {
      selectTab(pane, index);
      current.captured = await captureTabContent(current.snapshot, adapter);
      await check();
    } catch (error) {
      // This window could not give the text away; it never left the editor.
      await current.captured?.finish(false).catch(() => {});
      pending.current = null;
      const why = transferFailureOf(error);
      logDiagnostic("window", `tab transfer ${current.snapshot.id} not started: ${transferDiagnosis(why)}`);
      if (mounted.current) { setStatus(null); toast.error(`${t("window.transferFailed")} ${t("window.transferReason.source")}`); }
    }
  });

  const cancel = useStableHandler(() => {
    const current = pending.current;
    if (!current || current.finished) { pending.current = null; setStatus(null); return; }
    current.cancel = true;
    if (status !== "preparing") void check();
  });
  useEffect(() => {
    if (!status || status === "preparing" || status === "failed") return;
    const timer = window.setInterval(() => { void check(); }, 1500);
    return () => window.clearInterval(timer);
  }, [status, check]);
  useEffect(() => {
    if (!status) return;
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ["w", "s", "o", "e"].includes(event.key.toLowerCase()) || event.altKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [status]);

  return { start, busy: status !== null, modal: status ? (
    <Modal title={t("window.returnToMain")} onClose={cancel} closeOnOverlay={false} hideClose testId="tab-transfer" size="sm"
      footer={<><Button onClick={cancel}>{status === "failed" ? t("common.close") : t("common.cancel")}</Button>
        {status === "unknown" && <Button onClick={() => { void check(); }}>{t("window.transferCheck")}</Button>}</>}>
      <p role="status">{t(status === "failed" ? "window.transferFailed" : status === "unknown" ? "window.transferUnknown" : "window.transferPending")}</p>
      {status === "failed" && failure && <p data-testid="tab-transfer-reason">{transferReasonText(t, failure)}</p>}
    </Modal>
  ) : null };
}
