import type { MobileStartupSnapshot } from "../services/startupSnapshot";

export interface StartupSnapshotOverlayProps {
  snapshot: MobileStartupSnapshot;
  loading: boolean;
}

/**
 * Displays the last-left mobile UI snapshot immediately on boot, accompanied by
 * a thin top progress bar while the real vault and views hydrate underneath.
 */
export function StartupSnapshotOverlay({ snapshot }: StartupSnapshotOverlayProps) {
  return (
    <div
      className="m-snapshot-overlay"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9000,
        background: "var(--bg-primary)",
        color: "var(--text-main)",
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      {snapshot.styles && <style>{snapshot.styles}</style>}
      <div
        className={snapshot.className || "m-app"}
        style={{ width: "100%", height: "100%", pointerEvents: "none" }}
        dangerouslySetInnerHTML={{ __html: snapshot.html }}
      />
    </div>
  );
}
