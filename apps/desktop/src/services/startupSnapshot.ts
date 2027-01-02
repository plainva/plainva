/**
 * Lightweight startup snapshot for instant Desktop boot.
 *
 * Captures the last-left vault, active tab title/path, and a short content
 * preview on exit/background so the next launch can render the left-off state
 * immediately while the real vault and background sync finish loading.
 */

export interface DesktopStartupSnapshot {
  vaultPath: string;
  vaultName: string;
  activeTabTitle: string | null;
  activeTabPath: string | null;
  activeNotePreview: string | null;
  activeHtml: string | null;
  styles?: string;
  savedAt: number;
}

const SNAPSHOT_KEY_PREFIX = "plainva:desktop:startupSnapshot:";
const LAST_VAULT_KEY = "plainva:desktop:lastVaultPath";
const MAX_PREVIEW_CHARS = 4000;
const MAX_HTML_CHARS = 1000000;
const MAX_STYLE_CHARS = 200000;

function snapshotKey(vaultPath: string): string {
  return `${SNAPSHOT_KEY_PREFIX}${vaultPath}`;
}

export function saveDesktopStartupSnapshot(snapshot: DesktopStartupSnapshot): void {
  if (!snapshot.vaultPath) return;
  try {
    const trimmed: DesktopStartupSnapshot = {
      ...snapshot,
      activeNotePreview: snapshot.activeNotePreview
        ? snapshot.activeNotePreview.slice(0, MAX_PREVIEW_CHARS)
        : null,
      activeHtml: snapshot.activeHtml && snapshot.activeHtml.length <= MAX_HTML_CHARS
        ? snapshot.activeHtml
        : null,
      styles: snapshot.styles && snapshot.styles.length <= MAX_STYLE_CHARS
        ? snapshot.styles
        : undefined,
    };
    localStorage.setItem(snapshotKey(snapshot.vaultPath), JSON.stringify(trimmed));
    localStorage.setItem(LAST_VAULT_KEY, snapshot.vaultPath);
  } catch {
    // Ignore storage quota or private-mode errors; snapshot is a best-effort speedup.
  }
}

export function loadLastDesktopVaultPath(): string | null {
  try {
    return localStorage.getItem(LAST_VAULT_KEY) || null;
  } catch {
    return null;
  }
}

export function loadDesktopStartupSnapshot(vaultPath: string | null | undefined): DesktopStartupSnapshot | null {
  if (!vaultPath) return null;
  try {
    const raw = localStorage.getItem(snapshotKey(vaultPath));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DesktopStartupSnapshot>;
    if (!parsed || typeof parsed.vaultPath !== "string" || parsed.vaultPath !== vaultPath) {
      return null;
    }
    return {
      vaultPath: parsed.vaultPath,
      vaultName: typeof parsed.vaultName === "string" ? parsed.vaultName : "",
      activeTabTitle: typeof parsed.activeTabTitle === "string" ? parsed.activeTabTitle : null,
      activeTabPath: typeof parsed.activeTabPath === "string" ? parsed.activeTabPath : null,
      activeNotePreview: typeof parsed.activeNotePreview === "string" ? parsed.activeNotePreview : null,
      activeHtml: typeof parsed.activeHtml === "string" ? parsed.activeHtml : null,
      styles: typeof parsed.styles === "string" ? parsed.styles : undefined,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Reads the currently visible editor/tab state from the DOM as a lightweight
 * fallback when leaving, without coupling to internal editor state.
 */
export function captureCurrentDesktopSnapshot(vaultPath: string, vaultName: string): DesktopStartupSnapshot {
  const activeTabEl = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  const activeTabTitle = activeTabEl?.textContent?.trim() || document.title || null;
  const activeTabPath = activeTabEl?.getAttribute("data-path") ?? null;

  const editorEl =
    document.querySelector<HTMLElement>(".cm-content") ??
    document.querySelector<HTMLElement>('[data-testid="note-editor"]') ??
    document.querySelector<HTMLElement>("main");
  const activeNotePreview = editorEl?.innerText?.trim() || null;

  const mainEl = document.querySelector<HTMLElement>("main");
  const shellEl = mainEl?.parentElement?.parentElement ?? mainEl?.parentElement ?? mainEl;
  const activeHtml = shellEl?.innerHTML ? shellEl.innerHTML.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "") : null;
  const rawStyles = Array.from(document.head.querySelectorAll("style"))
    .map((el) => el.textContent || "")
    .filter(Boolean)
    .join("\n");
  const styles = rawStyles.length <= MAX_STYLE_CHARS ? rawStyles : undefined;

  return {
    vaultPath,
    vaultName,
    activeTabTitle,
    activeTabPath,
    activeNotePreview,
    activeHtml,
    styles,
    savedAt: Date.now(),
  };
}
