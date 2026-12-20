// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { captureSyncErrorSnapshot, isSyncAuthenticationError, syncStatusStore, useDisplaySyncStatus } from "./syncStatusStore";

/** Every existing assertion is about one vault; stage D only names it. */
const V = "/vault";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderCount = 0;
function Probe() {
  const snap = useDisplaySyncStatus(V, 400);
  renderCount++;
  return <output>{snap.status}</output>;
}

function ProgressProbe() {
  const snap = useDisplaySyncStatus(V, 400);
  return <output>{`${snap.status}:${snap.progress?.current ?? "-"}/${snap.progress?.total ?? "-"}`}</output>;
}

/**
 * Regression for the read-mode Mermaid flicker: the sync worker flips
 * idle→syncing→idle every 15 s poll. A consumer that re-rendered on each flip
 * (App.tsx, at the top level) churned the whole tree twice per tick and
 * remounted the diagram. The displayed status must stay "idle" for a fast
 * no-op cycle AND cause no extra render.
 */
describe("useDisplaySyncStatus", () => {
  let container: HTMLDivElement;
  let root: Root;
  const shown = () => container.querySelector("output")?.textContent;

  beforeEach(() => {
    vi.useFakeTimers();
    syncStatusStore.resetAll();
    renderCount = 0;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("does not re-render on a fast idle→syncing→idle no-op cycle", () => {
    act(() => root.render(<Probe />));
    const initial = renderCount;
    expect(shown()).toBe("idle");

    act(() => { syncStatusStore.set(V, { status: "syncing" }); });
    act(() => { vi.advanceTimersByTime(100); });
    act(() => { syncStatusStore.set(V, { status: "idle", message: null, provider: null }); });

    expect(shown()).toBe("idle");
    expect(renderCount).toBe(initial); // the displayed value never changed
  });

  it("shows syncing only after the delay for a slow cycle", () => {
    act(() => root.render(<Probe />));
    act(() => { syncStatusStore.set(V, { status: "syncing" }); });
    act(() => { vi.advanceTimersByTime(100); });
    expect(shown()).toBe("idle"); // still collapsed within the delay
    act(() => { vi.advanceTimersByTime(400); });
    expect(shown()).toBe("syncing"); // now shown
  });

  it("passes errors through immediately", () => {
    act(() => root.render(<Probe />));
    act(() => { syncStatusStore.set(V, { status: "error", message: "boom" }); });
    expect(shown()).toBe("error");
  });

  it("flows progress updates through once syncing is revealed, without re-collapsing (WP6)", () => {
    act(() => root.render(<ProgressProbe />));
    act(() => { syncStatusStore.set(V, { status: "syncing", progress: { phase: "pull", current: 1, total: 10 } }); });
    act(() => { vi.advanceTimersByTime(400); });
    expect(shown()).toBe("syncing:1/10");

    // A later progress tick (status stays syncing) updates the count in place.
    act(() => { syncStatusStore.set(V, { progress: { phase: "pull", current: 7, total: 10 } }); });
    expect(shown()).toBe("syncing:7/10");

    // Cycle end clears progress and returns to idle.
    act(() => { syncStatusStore.set(V, { status: "idle", progress: null }); });
    expect(shown()).toBe("idle:-/-");
  });

  it("keeps an immutable error snapshot after an automatic retry succeeds", () => {
    syncStatusStore.set(V, { status: "error", message: "Google Drive request timed out after 30s", provider: "drive" });
    const captured = captureSyncErrorSnapshot(V);
    syncStatusStore.set(V, { status: "idle", message: null });
    expect(captured).toMatchObject({ message: "Google Drive request timed out after 30s", provider: "drive" });
    expect(captureSyncErrorSnapshot(V)).toEqual(captured);
  });

  it("carries an incomplete listing's facts into the error the dialog opens on (finding 2026-09-20)", () => {
    // The worker reports the facts FIRST and the status second, so the entry the
    // status creates already holds them — the dialog says it in the user's
    // language instead of showing the core's English sentence.
    const facts = { missing: 974, confirmed: 1142, probed: 20, present: 20, empty: false };
    syncStatusStore.set(V, { listingIncomplete: facts });
    syncStatusStore.set(V, { status: "error", message: "The remote listing is incomplete: …", provider: "drive" });
    expect(captureSyncErrorSnapshot(V)).toMatchObject({ listingIncomplete: facts, provider: "drive" });

    // Lowered by the worker once a listing holds again; a later failure is an ordinary one.
    syncStatusStore.set(V, { listingIncomplete: null });
    syncStatusStore.set(V, { status: "error", message: "Google Drive request timed out after 30s" });
    expect(captureSyncErrorSnapshot(V)?.listingIncomplete ?? null).toBeNull();
  });

  it("distinguishes authentication failures from transient provider failures", () => {
    expect(isSyncAuthenticationError("Drive token refresh failed: 401 invalid_grant")).toBe(true);
    expect(isSyncAuthenticationError("Google Drive request timed out after 30s")).toBe(false);
    expect(isSyncAuthenticationError("Google Drive list failed (HTTP 503): backendError")).toBe(false);
    // The shared verdict (finding 2026-12-18): words about a sign-in in a
    // sentence that is no refusal of it do not ask for a new one.
    expect(isSyncAuthenticationError("the refresh token request timed out after 30s")).toBe(false);
    expect(isSyncAuthenticationError("sign_in_lookup_failed: keychain locked")).toBe(false);
    expect(isSyncAuthenticationError("Dropbox list_folder failed: 401 — expired_access_token")).toBe(true);
    expect(isSyncAuthenticationError("WebDAV PROPFIND failed: 401 Unauthorized")).toBe(true);
  });
});
