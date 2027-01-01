/**
 * Lightweight startup snapshot for instant Mobile boot.
 *
 * Captures the rendered `.m-app` shell HTML when the app goes to the background
 * (`onAppBackground`) so the next cold start can display the left-off screen
 * immediately while the vault and sync finish loading underneath.
 */

export interface MobileStartupSnapshot {
  vaultId: string;
  html: string;
  className?: string;
  styles?: string;
  savedAt: number;
}

const SNAPSHOT_KEY_PREFIX = "plainva:mobile:startupSnapshot:";
const LAST_VAULT_KEY = "plainva:mobile:lastVaultId";
const MAX_HTML_CHARS = 1000000;
const MAX_STYLE_CHARS = 200000;

function snapshotKey(vaultId: string): string {
  return `${SNAPSHOT_KEY_PREFIX}${vaultId}`;
}

export function saveMobileStartupSnapshot(vaultId: string | null | undefined): void {
  if (!vaultId || typeof document === "undefined") return;
  try {
    const appEl =
      document.querySelector<HTMLElement>('[data-live-shell="1"]') ??
      document.querySelector<HTMLElement>(".m-app");
    if (!appEl || !appEl.innerHTML) return;
    const html = appEl.innerHTML.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
    if (!html || html.length > MAX_HTML_CHARS) return;
    // Capture runtime-injected <style> rules (e.g. CodeMirror style-mod) so
    // note snapshots render fully styled before EditorView mounts on cold start.
    const rawStyles = Array.from(document.head.querySelectorAll("style"))
      .map((el) => el.textContent || "")
      .filter(Boolean)
      .join("\n");
    const styles = rawStyles.length <= MAX_STYLE_CHARS ? rawStyles : undefined;
    const payload: MobileStartupSnapshot = {
      vaultId,
      html,
      className: appEl.className || "m-app",
      styles,
      savedAt: Date.now(),
    };
    localStorage.setItem(snapshotKey(vaultId), JSON.stringify(payload));
    localStorage.setItem(LAST_VAULT_KEY, vaultId);
  } catch {
    // Ignore storage quota / private-mode errors; snapshot is a best-effort speedup.
  }
}

export function loadLastMobileVaultId(): string | null {
  try {
    return localStorage.getItem(LAST_VAULT_KEY) || null;
  } catch {
    return null;
  }
}

export function loadMobileStartupSnapshot(vaultId: string | null | undefined): MobileStartupSnapshot | null {
  const target = vaultId || loadLastMobileVaultId();
  if (!target) return null;
  try {
    const raw = localStorage.getItem(snapshotKey(target));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MobileStartupSnapshot>;
    if (!parsed || typeof parsed.html !== "string" || !parsed.html) return null;
    return {
      vaultId: typeof parsed.vaultId === "string" ? parsed.vaultId : target,
      html: parsed.html,
      className: typeof parsed.className === "string" ? parsed.className : "m-app",
      styles: typeof parsed.styles === "string" ? parsed.styles : undefined,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}
