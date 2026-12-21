import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isCarrying } from "../services/fileMoved";
import { dirtyStore } from "../services/dirtyStore";
import type { SplitDirection } from "../components/SplitButton";
import { isVirtualPath } from "../components/graph/virtualPaths";
import { opensExternally } from "@plainva/ui";
import { markFirstHydrate, startsEmpty } from "../services/startView";
import { askHeldWorkAt, holdsWorkAt } from "../services/windowCloseGuard";

// --- Split editor: pane/tab model ---------------------------------------
// A pane is one editor group with its own tab set; the layout holds 1..2 panes
// (MVP), a split direction and the focused pane. New files open in the focused
// pane. The transforms below are pure so the React handlers stay tiny — they
// live here (not in App) so App only wires them up, and so they can be unit
// tested in isolation (see usePaneLayout.test.ts).
export interface TabItem {
  history: string[];
  historyIndex: number;
  /**
   * Pinned tabs sort to the left of a pane and are exempt from every mass-close
   * action ("close others / left / right / all") — the browser contract, and
   * the point of the feature: a daily note or reference stays put while the
   * working tabs come and go. Absent on layouts saved before 2026-07-25, which
   * reads as "not pinned".
   */
  pinned?: boolean;
}
export interface Pane { tabs: TabItem[]; activeIndex: number }
export interface Layout { panes: Pane[]; direction: SplitDirection; activePaneIndex: number }

/** Transfer bypasses global focus routing, which still names the source. */
export function adoptTabInLayout(layout: Layout, incoming: TabItem): Layout {
  const path = incoming.history[incoming.historyIndex];
  let paneIndex = layout.activePaneIndex;
  let index = -1;
  layout.panes.some((pane, i) => {
    const found = pane.tabs.findIndex(tab => tab.history[tab.historyIndex] === path);
    if (found < 0) return false;
    paneIndex = i; index = found; return true;
  });
  return { ...layout, activePaneIndex: paneIndex, panes: layout.panes.map((pane, i) => {
    if (i !== paneIndex) return pane;
    const tabs = [...pane.tabs];
    if (index < 0) index = incoming.pinned ? tabs.filter(tab => tab.pinned).length : tabs.length;
    else tabs.splice(index, 1);
    tabs.splice(index, 0, { ...incoming, history: [...incoming.history] });
    const selected = tabs[index];
    // Stable partition preserves the pane's pinned-tab contract.
    const sorted = [...tabs.filter(tab => tab.pinned), ...tabs.filter(tab => !tab.pinned)];
    return { tabs: sorted, activeIndex: sorted.indexOf(selected) };
  }) };
}

/**
 * The restored layout with the tabs of `meanwhile` folded in: the layout the
 * window had while its stored tabs were still being checked, which only holds
 * what was opened in that time. Its active tab comes in last and is active.
 */
export function withTabsOpenedMeanwhile(restored: Layout, meanwhile: Layout): Layout {
  const active = meanwhile.panes[meanwhile.activePaneIndex]?.tabs[meanwhile.panes[meanwhile.activePaneIndex]?.activeIndex ?? -1];
  const opened = meanwhile.panes.flatMap((pane) => pane.tabs).filter((tab) => tab !== active);
  if (active) opened.push(active);
  return opened.reduce((layout, tab) => adoptTabInLayout(layout, tab), restored);
}

/**
 * The notes whose pane stops showing them when `before` becomes `after`.
 *
 * A pane shows the active tab's current note, and AppShell keys each pane by
 * its index and the editor by its note: what is in a pane's editor (an unsent
 * comment, say) is gone when the pane index shows another note, or none. So the
 * test is the (pane, note) pair, exactly the identity that remounts.
 */
export function lostPaths(before: Layout, after: Layout): string[] {
  const shown = (layout: Layout, index: number): string | null => {
    const pane = layout.panes[index];
    const tab = pane && pane.activeIndex >= 0 && pane.activeIndex < pane.tabs.length ? pane.tabs[pane.activeIndex] : null;
    return tab ? tab.history[tab.historyIndex] ?? null : null;
  };
  const lost = new Set<string>();
  before.panes.forEach((_, index) => {
    const path = shown(before, index);
    if (path !== null && shown(after, index) !== path) lost.add(path);
  });
  return [...lost];
}

export const SPLIT_RATIO_MIN = 0.15;
export const SPLIT_RATIO_MAX = 0.85;
const DEFAULT_SPLIT_RATIO = 0.5;

const emptyLayout = (direction: SplitDirection = "vertical"): Layout => ({
  panes: [{ tabs: [], activeIndex: -1 }],
  direction,
  activePaneIndex: 0,
});

export function openInPane(pane: Pane, path: string, newTab: boolean): Pane {
  if (newTab || pane.tabs.length === 0) {
    return { tabs: [...pane.tabs, { history: [path], historyIndex: 0 }], activeIndex: pane.tabs.length };
  }
  const existingIdx = pane.tabs.findIndex((tb) => tb.history[tb.historyIndex] === path);
  if (existingIdx !== -1 && existingIdx !== pane.activeIndex) return { ...pane, activeIndex: existingIdx };
  const cur = pane.tabs[pane.activeIndex];
  if (cur && cur.history[cur.historyIndex] === path) return pane;
  // A pinned tab is not a workbench: opening something else must not push it out
  // of its own tab. It gets a fresh tab and the focus, exactly as a browser does
  // (maintainer report 2026-07-29) — the pin was already exempt from every
  // mass-close, so being overwritten was the one hole left in the contract.
  if (cur?.pinned === true) {
    return { tabs: [...pane.tabs, { history: [path], historyIndex: 0 }], activeIndex: pane.tabs.length };
  }
  const tabs = pane.tabs.slice();
  const tab = { ...cur };
  tab.history = tab.history.slice(0, tab.historyIndex + 1);
  tab.history.push(path);
  tab.historyIndex++;
  tabs[pane.activeIndex] = tab;
  return { ...pane, tabs };
}

/** Open a VIRTUAL singleton path (graph/tasks/calendar/mail) without stacking
 * duplicates: if any pane already has a tab showing it, focus that tab;
 * otherwise open a fresh tab in the focused pane. Pure transform (unit tested;
 * the hook wraps it with notifyOpen). */
export function focusOrOpenVirtualInLayout(prev: Layout, path: string): Layout {
  for (let p = 0; p < prev.panes.length; p++) {
    const idx = prev.panes[p].tabs.findIndex((tb) => tb.history[tb.historyIndex] === path);
    if (idx !== -1) {
      return {
        ...prev,
        activePaneIndex: p,
        panes: prev.panes.map((pane, i) => (i === p ? { ...pane, activeIndex: idx } : pane)),
      };
    }
  }
  return {
    ...prev,
    panes: prev.panes.map((pane, i) => (i === prev.activePaneIndex ? openInPane(pane, path, true) : pane)),
  };
}

export function navigateInPane(pane: Pane, dir: -1 | 1): Pane {
  if (pane.activeIndex < 0) return pane;
  const tab = pane.tabs[pane.activeIndex];
  const ni = tab.historyIndex + dir;
  if (ni < 0 || ni >= tab.history.length) return pane;
  const tabs = pane.tabs.slice();
  tabs[pane.activeIndex] = { ...tab, historyIndex: ni };
  return { ...pane, tabs };
}

export function closeTabInPane(pane: Pane, index: number): Pane {
  const tabs = pane.tabs.filter((_, i) => i !== index);
  let activeIndex = pane.activeIndex;
  if (tabs.length === 0) activeIndex = -1;
  else if (pane.activeIndex === index) activeIndex = Math.max(0, index - 1);
  else if (pane.activeIndex > index) activeIndex = pane.activeIndex - 1;
  return { tabs, activeIndex };
}

/**
 * Keeps exactly the tabs `keep` accepts, preserving the active tab where
 * possible. Shared by every mass-close action so they cannot drift apart.
 */
function keepTabsInPane(pane: Pane, keep: (tab: TabItem, index: number) => boolean): Pane {
  const kept: { tab: TabItem; idx: number }[] = [];
  pane.tabs.forEach((tab, i) => {
    if (keep(tab, i)) kept.push({ tab, idx: i });
  });
  if (kept.length === pane.tabs.length) return pane;
  const tabs = kept.map((k) => k.tab);
  let activeIndex = -1;
  if (tabs.length) {
    const found = kept.findIndex((k) => k.idx === pane.activeIndex);
    activeIndex = Math.max(0, found >= 0 ? found : Math.min(pane.activeIndex, tabs.length - 1));
  }
  return { tabs, activeIndex };
}

/** Close every tab except `index` — pinned tabs survive (browser contract). */
export function closeOtherTabs(pane: Pane, index: number): Pane {
  return keepTabsInPane(pane, (tab, i) => i === index || tab.pinned === true);
}

/** Close the tabs left of `index`. Pinned tabs survive. */
export function closeTabsToLeft(pane: Pane, index: number): Pane {
  return keepTabsInPane(pane, (tab, i) => i >= index || tab.pinned === true);
}

/** Close the tabs right of `index`. Pinned tabs survive. */
export function closeTabsToRight(pane: Pane, index: number): Pane {
  return keepTabsInPane(pane, (tab, i) => i <= index || tab.pinned === true);
}

/** Close everything that is not pinned. */
export function closeAllTabs(pane: Pane): Pane {
  return keepTabsInPane(pane, (tab) => tab.pinned === true);
}

/**
 * Pin/unpin a tab and re-sort it into place: pinned tabs form a block at the
 * left, in pin order; unpinning drops the tab at the front of the unpinned
 * block. The active tab keeps following its own tab, not its old index.
 */
export function togglePinInPane(pane: Pane, index: number): Pane {
  const target = pane.tabs[index];
  if (!target) return pane;
  const updated: TabItem = { ...target, pinned: !target.pinned };
  const rest = pane.tabs.filter((_, i) => i !== index);
  // The boundary between the pinned block and the rest — the end of the pinned
  // block when pinning, the front of the unpinned block when unpinning.
  const boundary = rest.filter((t) => t.pinned).length;
  const tabs = [...rest.slice(0, boundary), updated, ...rest.slice(boundary)];
  const activeTab = pane.tabs[pane.activeIndex];
  const activeIndex = activeTab ? tabs.indexOf(pane.activeIndex === index ? updated : activeTab) : -1;
  return { tabs, activeIndex: activeIndex >= 0 ? activeIndex : Math.min(pane.activeIndex, tabs.length - 1) };
}

/** `keep`: a tab on one of these paths stays — its editor holds unsaved text and answers for it (issue #209). */
export function closeByPrefixInPane(pane: Pane, prefix: string, keep?: (path: string) => boolean): Pane {
  // Deliberately ignores `pinned`: the file is gone from disk, so keeping a tab
  // on it would leave a dead tab behind.
  return keepTabsInPane(pane, (tb) => {
    const p = tb.history[tb.historyIndex];
    return (p !== prefix && !p.startsWith(prefix + "/")) || keep?.(p) === true;
  });
}

/**
 * `skip`: paths left as they are — an editor carrying its unsaved text away
 * from one retargets its tab itself once the text has landed (issue #209);
 * renamed under it, it would unmount mid-write.
 */
export function renamePrefixInPane(pane: Pane, oldPrefix: string, newPrefix: string, skip?: (path: string) => boolean): Pane {
  let changed = false;
  const tabs = pane.tabs.map((tb) => {
    let hc = false;
    const history = tb.history.map((p) => {
      if (skip?.(p)) return p;
      if (p === oldPrefix) { hc = true; return newPrefix; }
      if (p.startsWith(oldPrefix + "/")) { hc = true; return newPrefix + p.substring(oldPrefix.length); }
      return p;
    });
    if (hc) changed = true;
    return hc ? { ...tb, history } : tb;
  });
  return changed ? { ...pane, tabs } : pane;
}

// Drop empty panes (always keep at least one) and remap the focused-pane index.
export function normalizeLayout(layout: Layout): Layout {
  if (layout.panes.length <= 1) return layout;
  const kept: { pane: Pane; idx: number }[] = [];
  layout.panes.forEach((p, i) => { if (p.tabs.length > 0) kept.push({ pane: p, idx: i }); });
  if (kept.length === layout.panes.length) return layout;
  if (kept.length === 0) return { ...layout, panes: [{ tabs: [], activeIndex: -1 }], activePaneIndex: 0 };
  const panes = kept.map((k) => k.pane);
  const found = kept.findIndex((k) => k.idx === layout.activePaneIndex);
  const activePaneIndex = Math.max(0, Math.min(found >= 0 ? found : layout.activePaneIndex, panes.length - 1));
  return { ...layout, panes, activePaneIndex };
}

// Move a tab within a pane (reorder) or between panes (D5 drag). The moved tab
// keeps its full history. `toIndex === null` appends at the end of the target
// pane; otherwise it is inserted at that position. The target pane becomes the
// focused one and the moved tab its active tab; an emptied source pane collapses
// via normalizeLayout so a two-pane split folds back to one.
export function moveTab(layout: Layout, fromPane: number, fromIndex: number, toPane: number, toIndex: number | null): Layout {
  const src = layout.panes[fromPane];
  if (!src || fromIndex < 0 || fromIndex >= src.tabs.length) return layout;
  if (!layout.panes[toPane]) return layout;
  // Same pane, same slot (or the no-op "insert right after itself") — nothing to do.
  if (fromPane === toPane && (toIndex === null || toIndex === fromIndex || toIndex === fromIndex + 1)) {
    return layout.activePaneIndex === toPane ? layout : { ...layout, activePaneIndex: toPane };
  }
  const moved = src.tabs[fromIndex];
  const panes = layout.panes.map((p) => ({ tabs: p.tabs.slice(), activeIndex: p.activeIndex }));

  // Remove from source.
  panes[fromPane] = closeTabInPane(panes[fromPane], fromIndex);

  // Compute the insertion slot in the target (accounting for the removal when
  // moving within the same pane, where earlier removal shifts later indices).
  const target = panes[toPane];
  let insertAt = toIndex === null ? target.tabs.length : toIndex;
  if (fromPane === toPane && toIndex !== null && toIndex > fromIndex) insertAt -= 1;
  insertAt = Math.max(0, Math.min(insertAt, target.tabs.length));
  target.tabs.splice(insertAt, 0, moved);
  target.activeIndex = insertAt;

  const next: Layout = { ...layout, panes, activePaneIndex: toPane };
  return normalizeLayout(next);
}

// --- Persistence ---------------------------------------------------------
// The layout is persisted per vault so panes, tabs and the active file survive
// an app restart (plan D1). We mirror App's existing per-vault localStorage
// convention (`recentPaths-<vaultPath>`); the snapshot also carries the split
// direction and ratio (previously global) so each vault keeps its own layout.
interface LayoutSnapshot { panes: Pane[]; direction: SplitDirection; activePaneIndex: number; splitRatio: number }

/**
 * Where a layout is stored. A window SCOPE is appended when one is given
 * (multi-window P4): every auxiliary window keeps its own panes and tabs, and
 * the central window keeps the key it has always had — unscoped, byte for
 * byte, so an existing layout survives the update.
 */
const layoutKey = (vaultPath: string, scope?: string | null) =>
  scope ? `plainva-layout-${vaultPath}-${scope}` : `plainva-layout-${vaultPath}`;

const clampRatio = (r: number) => (r >= SPLIT_RATIO_MIN && r <= SPLIT_RATIO_MAX ? r : DEFAULT_SPLIT_RATIO);

function readSnapshot(vaultPath: string, scope?: string | null): LayoutSnapshot | null {
  try {
    const raw = localStorage.getItem(layoutKey(vaultPath, scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.panes)) return null;
    return parsed as LayoutSnapshot;
  } catch {
    return null;
  }
}

// Rebuild a validated layout from a snapshot: keep only tabs whose current file
// still exists, reset each surviving tab to a single-entry history (a stale
// back/forward stack pointing at deleted files is not worth preserving across a
// restart), then normalize so emptied panes collapse. Exported for the unit
// tests — what survives a restart is a contract, not an implementation detail.
export async function restoreLayout(vaultPath: string, validatePath: (p: string) => Promise<boolean>, scope?: string | null): Promise<{ layout: Layout; splitRatio: number } | null> {
  const snap = readSnapshot(vaultPath, scope);
  if (!snap) return null;

  const currentPaths = new Set<string>();
  for (const pane of snap.panes) {
    for (const tab of pane.tabs ?? []) {
      const p = tab?.history?.[tab.historyIndex];
      if (typeof p === "string") currentPaths.add(p);
    }
  }
  const validity = new Map<string, boolean>();
  await Promise.all(
    Array.from(currentPaths).map(async (p) => {
      // A virtual view (graph/tasks/calendar/mail) has no file behind it, so
      // asking the vault whether it exists always said no and the tab was
      // dropped on every restart — while notes and .base survived
      // (maintainer report 2026-07-29). It is valid by construction.
      if (isVirtualPath(p)) { validity.set(p, true); return; }
      try { validity.set(p, await validatePath(p)); } catch { validity.set(p, false); }
    })
  );

  const panes: Pane[] = snap.panes.map((pane) => {
    const kept: TabItem[] = [];
    let newActive = -1;
    (pane.tabs ?? []).forEach((tab, i) => {
      const p = tab?.history?.[tab.historyIndex];
      if (typeof p === "string" && validity.get(p)) {
        if (i === pane.activeIndex) newActive = kept.length;
        // The pin is part of the tab, not of the session: it survives the
        // restart with it. Only the back/forward stack is dropped (a stale
        // history pointing at deleted files is not worth keeping).
        kept.push({ history: [p], historyIndex: 0, ...(tab.pinned === true ? { pinned: true } : {}) });
      }
    });
    if (kept.length > 0 && newActive === -1) newActive = 0;
    return { tabs: kept, activeIndex: kept.length ? newActive : -1 };
  });

  const direction: SplitDirection = snap.direction === "horizontal" ? "horizontal" : "vertical";
  const activePaneIndex = Math.max(0, Math.min(snap.activePaneIndex ?? 0, panes.length - 1));
  const layout = normalizeLayout({ panes: panes.length ? panes : [{ tabs: [], activeIndex: -1 }], direction, activePaneIndex });
  return { layout, splitRatio: clampRatio(snap.splitRatio) };
}

export interface UsePaneLayoutOptions {
  vaultPath: string | null;
  /** Resolve whether a persisted tab path still exists (used to prune on restore). */
  validatePath: (path: string) => Promise<boolean>;
  /** Fired whenever a path is opened, so the host can track it (e.g. recent files). */
  onOpenPath?: (path: string) => void;
  /** Fired when a fresh empty pane is created by a split, so the host can prompt for a file. */
  onRequestPick?: () => void;
  /**
   * Hand a non-Markdown attachment to the operating system instead of opening a
   * tab for it (issue #55). Wired here rather than at each call site because
   * `openTab`, `openInFocusedPane` and `openPathInSplit` are three doors into
   * the same room: guarding only the one that was reported is exactly how the
   * decision ended up existing in a single place the first time.
   */
  openExternally?: (path: string) => void;
  /**
   * Storage scope for the layout (multi-window P4). An auxiliary window passes
   * its label so its panes and tabs are its own; the central window passes
   * nothing and keeps the historic key.
   */
  layoutScope?: string | null;
  /**
   * Asks another window to draw the content (multi-window C1). A client window
   * passes the router here; the central window passes nothing. Returns true when
   * the request was handed over and this window must stop.
   */
  routeOpen?: (path: string, openHere: () => void) => boolean;
}

/**
 * Owns the split-editor pane/tab layout: the panes, their tabs, the active file,
 * split direction/ratio, and per-vault persistence (save + validated restore).
 * Extracted from App (plan D1) so App only wires the returned operations to the
 * UI. Multi-value host concerns (recent files, the quick switcher) are delegated
 * via the `onOpenPath` / `onRequestPick` callbacks.
 */
export function usePaneLayout({ vaultPath, validatePath, onOpenPath, onRequestPick, openExternally, routeOpen, layoutScope }: UsePaneLayoutOptions) {
  const [layout, setLayout] = useState<Layout>(() => emptyLayout());
  const [splitRatio, setSplitRatioState] = useState<number>(DEFAULT_SPLIT_RATIO);

  // Latest callback/validator via refs so the restore/persist effects can depend
  // only on vaultPath (not on identities that change every render). The refs are
  // written in an effect (never during render); declared before the restore effect
  // so they are current when it runs on a vault switch.
  const validateRef = useRef(validatePath);
  const onOpenPathRef = useRef(onOpenPath);
  const onRequestPickRef = useRef(onRequestPick);
  const openExternallyRef = useRef(openExternally);
  const routeOpenRef = useRef(routeOpen);
  const layoutRef = useRef(layout);
  // Guards saving until the current vault has been hydrated, so the interim empty
  // layout set on a vault switch never clobbers the stored snapshot.
  const hydratedForVault = useRef<string | null>(null);
  const [readyVault, setReadyVault] = useState<string | null>(null);

  useEffect(() => {
    validateRef.current = validatePath;
    onOpenPathRef.current = onOpenPath;
    onRequestPickRef.current = onRequestPick;
    openExternallyRef.current = openExternally;
    routeOpenRef.current = routeOpen;
    layoutRef.current = layout;
  });

  const notifyOpen = (path: string) => { onOpenPathRef.current?.(path); };

  /**
   * The one door every change of what a pane shows goes through (close a tab,
   * open another note in it, step back or forward, switch or move a tab). If a
   * surface of the window holds unsaved input for a note the change would take
   * out of its pane - a comment being written - the person is asked first;
   * "keep writing" cancels the change. With nothing held it runs at once, in
   * the same turn. Deleting or renaming a note closes without asking
   * (`closeTabsByPrefix`): the file is gone, there is nothing to stay with.
   */
  const change = useCallback((transform: (prev: Layout) => Layout, onCommit?: () => void, onKeep?: () => void) => {
    const go = () => { onCommit?.(); setLayout(transform); };
    const lost = lostPaths(layoutRef.current, transform(layoutRef.current));
    if (!holdsWorkAt(lost)) { go(); return; }
    void askHeldWorkAt(lost).then((leave) => { if (leave) go(); else onKeep?.(); });
  }, []);

  /**
   * Attachments never become a tab: they go to the OS and the layout stays as it
   * is (issue #55). Returns true when the path was handled and the caller must
   * stop — every opener starts with this line. `notifyOpen` is deliberately NOT
   * called for them: the recent list tracks what Plainva has open, and a PDF
   * handed to another program is not that.
   */
  const handedToTheSystem = (path: string): boolean => {
    if (!opensExternally(path)) return false;
    openExternallyRef.current?.(path);
    return true;
  };

  /**
   * Content is open once app-wide (multi-window C1). In a client window this
   * asks the owner first and returns true — the answer arrives asynchronously,
   * so the caller stops and `openHere` runs when it comes back "you". In the
   * central window there is no router and the answer is always "draw it".
   */
  const routedToAnotherWindow = (path: string, openHere: () => void): boolean =>
    routeOpenRef.current?.(path, openHere) ?? false;

  // Restore on vault change (switching vaults invalidates the old vault's tabs —
  // their paths are relative to it). Reset immediately, then hydrate async.
  useEffect(() => {
    let cancelled = false;
    hydratedForVault.current = null;
    setReadyVault(null);
    setLayout(emptyLayout());
    setSplitRatioState(DEFAULT_SPLIT_RATIO);
    if (!vaultPath) return;
    // "On start: Empty workspace" (plan 2026-11-05, P10) skips the stored tabs
    // of the main window once, at the start. Decided before the await, so a
    // StrictMode re-run asks the same question. The stored tabs are not
    // overwritten by the empty start; the window's first change is saved.
    const empty = startsEmpty(layoutScope);
    void (async () => {
      const restored = empty ? await Promise.resolve(null) : await restoreLayout(vaultPath, validateRef.current, layoutScope);
      if (cancelled) return;
      markFirstHydrate(layoutScope);
      if (restored) {
        // A tab opened while the stored ones were checked — a plainva://open
        // link, whose handler waits for the index, not for this — stays, on
        // top of the restored tabs (review of issue 173).
        setLayout((meanwhile) => withTabsOpenedMeanwhile(restored.layout, meanwhile));
        setSplitRatioState(restored.splitRatio);
      }
      hydratedForVault.current = vaultPath;
      setReadyVault(vaultPath);
    })();
    return () => { cancelled = true; };
  }, [vaultPath, layoutScope]);

  // Persist on change (debounced; skipped until this vault is hydrated).
  useEffect(() => {
    if (!vaultPath || hydratedForVault.current !== vaultPath) return;
    const id = window.setTimeout(() => {
      const snap: LayoutSnapshot = { panes: layout.panes, direction: layout.direction, activePaneIndex: layout.activePaneIndex, splitRatio };
      try { localStorage.setItem(layoutKey(vaultPath, layoutScope), JSON.stringify(snap)); } catch { /* quota/serialization — non-fatal */ }
    }, 250);
    return () => window.clearTimeout(id);
  }, [vaultPath, layoutScope, layout, splitRatio]);

  // Open a path in a SPECIFIC pane (used by each pane's own editor/links) and focus it.
  // `then` runs once the change is decided — after the question, when one was asked; never on "keep" (c5 review,
  // round 3, rule 4: a request to the opened view is parked only for a switch that happens).
  // `onKeep` runs when the person keeps what the change would have taken ("keep writing").
  const openTab = useCallback((paneIndex: number, path: string, newTab: boolean, then?: () => void, onKeep?: () => void) => {
    if (handedToTheSystem(path)) return;
    const here = () => change((prev) => ({
      ...prev,
      activePaneIndex: paneIndex,
      panes: prev.panes.map((p, i) => (i === paneIndex ? openInPane(p, path, newTab) : p)),
    }), () => { notifyOpen(path); then?.(); }, onKeep);
    if (routedToAnotherWindow(path, here)) return;
    here();
  }, [change]);

  // Open a path in the focused pane (used by sidebar, quick switcher, calendar, …).
  const openInFocusedPane = useCallback((path: string, newTab: boolean = false) => {
    if (handedToTheSystem(path)) return;
    const here = () => change((prev) => ({
      ...prev,
      panes: prev.panes.map((p, i) => (i === prev.activePaneIndex ? openInPane(p, path, newTab) : p)),
    }), () => notifyOpen(path));
    if (routedToAnotherWindow(path, here)) return;
    here();
  }, [change]);

  // Open a VIRTUAL singleton path (graph/tasks/calendar/mail) without stacking
  // duplicates: if any pane already has a tab showing it, focus that tab;
  // otherwise open a fresh tab in the focused pane. The ribbon/palette entry
  // points route through here so repeated clicks don't pile up second copies.
  // Deliberately NOT routed through `routeOpen` (multi-window C1): this is the
  // second half of a decision the caller has already made — `openView` asks the
  // owner and then calls in here to focus or create the tab. Asking again would
  // be a second round trip for the same click.
  const adoptTransferredTab = useCallback((tab: TabItem) => {
    change(previous => adoptTabInLayout(previous, tab), () => notifyOpen(tab.history[tab.historyIndex]));
  }, [change]);

  const focusOrOpenVirtual = useCallback((path: string, then?: () => void, onKeep?: () => void) => {
    change((prev) => focusOrOpenVirtualInLayout(prev, path), () => { notifyOpen(path); then?.(); }, onKeep);
  }, [change]);

  // Open a path in the pane NEXT TO `fromPane` (Base-UX2 P5: Ctrl+click on a
  // base element, the peek window's "open in split", the card drop zone).
  // Splits vertically first when there is only one pane; if the target pane
  // already shows the path in a tab, that tab is focused instead of duplicated.
  const openInOtherPane = useCallback((fromPane: number, path: string) => {
    const here = () => change((prev): Layout => {
      if (prev.panes.length >= 2) {
        const other = fromPane === 0 ? 1 : 0;
        const pane = prev.panes[other];
        const existing = pane.tabs.findIndex((tb) => tb.history[tb.historyIndex] === path);
        const nextPane = existing !== -1 ? { ...pane, activeIndex: existing } : openInPane(pane, path, true);
        return { ...prev, activePaneIndex: other, panes: prev.panes.map((p, i) => (i === other ? nextPane : p)) };
      }
      return {
        direction: "vertical",
        activePaneIndex: prev.panes.length,
        panes: [...prev.panes, openInPane({ tabs: [], activeIndex: -1 }, path, true)],
      };
    }, () => notifyOpen(path));
    if (routedToAnotherWindow(path, here)) return;
    here();
  }, [change]);

  // Open a path in a split with an explicit direction (file-tree context menu,
  // plan UI-UX-Paket P8). Not split yet → create the second pane in `direction`;
  // already split → re-orient and reuse the other pane like openInOtherPane.
  const openPathInSplit = useCallback((path: string, direction: SplitDirection) => {
    if (handedToTheSystem(path)) return;
    const here = () => change((prev): Layout => {
      if (prev.panes.length >= 2) {
        const other = prev.activePaneIndex === 0 ? 1 : 0;
        const pane = prev.panes[other];
        const existing = pane.tabs.findIndex((tb) => tb.history[tb.historyIndex] === path);
        const nextPane = existing !== -1 ? { ...pane, activeIndex: existing } : openInPane(pane, path, true);
        return { ...prev, direction, activePaneIndex: other, panes: prev.panes.map((p, i) => (i === other ? nextPane : p)) };
      }
      return {
        direction,
        activePaneIndex: prev.panes.length,
        panes: [...prev.panes, openInPane({ tabs: [], activeIndex: -1 }, path, true)],
      };
    }, () => notifyOpen(path));
    if (routedToAnotherWindow(path, here)) return;
    here();
  }, [change]);

  const navigateTab = useCallback((paneIndex: number, direction: -1 | 1) => {
    change((prev) => ({ ...prev, panes: prev.panes.map((p, i) => (i === paneIndex ? navigateInPane(p, direction) : p)) }));
  }, [change]);

  const selectTab = useCallback((paneIndex: number, index: number) => {
    change((prev) => ({ ...prev, activePaneIndex: paneIndex, panes: prev.panes.map((p, i) => (i === paneIndex ? { ...p, activeIndex: index } : p)) }));
  }, [change]);

  // Closing the last tab of a pane collapses the split back to a single pane.
  const closeTab = useCallback((paneIndex: number, index: number) => {
    change((prev) => normalizeLayout({ ...prev, panes: prev.panes.map((p, i) => (i === paneIndex ? closeTabInPane(p, index) : p)) }));
  }, [change]);

  /**
   * The browser-style mass-close family (P2). All four route through the same
   * pure helpers, so "pinned tabs survive" cannot drift between them. Notes
   * save themselves, so no host asks before these close; `change` asks about
   * input held for a note that goes (an unsent comment).
   */
  const closeTabsBulk = useCallback((paneIndex: number, index: number, mode: "others" | "left" | "right" | "all") => {
    change((prev) =>
      normalizeLayout({
        ...prev,
        panes: prev.panes.map((p, i) => {
          if (i !== paneIndex) return p;
          if (mode === "others") return closeOtherTabs(p, index);
          if (mode === "left") return closeTabsToLeft(p, index);
          if (mode === "right") return closeTabsToRight(p, index);
          return closeAllTabs(p);
        }),
      })
    );
  }, [change]);

  const toggleTabPinned = useCallback((paneIndex: number, index: number) => {
    setLayout((prev) => ({ ...prev, panes: prev.panes.map((p, i) => (i === paneIndex ? togglePinInPane(p, index) : p)) }));
  }, []);

  // Delete/rename affect every pane (the file may be open in more than one).
  const closeTabsByPrefix = useCallback((prefix: string, keep?: (path: string) => boolean) => {
    setLayout((prev) => normalizeLayout({ ...prev, panes: prev.panes.map((p) => closeByPrefixInPane(p, prefix, keep)) }));
  }, []);

  /**
   * After a deletion, whatever removed the file (the tree, a folder with the
   * note in it, the cascade dialog, the assistant, the sync through the
   * chain), in every window: a tab whose editor holds unsaved text stays
   * (issue #209, first review F3). Its editor says the file is gone, and only
   * "Save here again" writes it back; closing the tab then recreates nothing.
   * A clean tab closes as before. Saving the open text before a deletion in
   * the deleting window (as the phone's own deletions do) would not replace
   * this door: a deletion from elsewhere, or a save that failed, still leaves
   * a tab with unsaved text.
   */
  const closeDeletedTabs = useCallback((prefix: string, keep?: (path: string) => boolean) => {
    const unsaved = dirtyStore.get();
    closeTabsByPrefix(prefix, (path) => unsaved.has(path) || keep?.(path) === true);
  }, [closeTabsByPrefix]);

  // Never under an editor that is carrying its text away from its tab's path,
  // whoever asks — that editor retargets the tab itself (`holdWhileCarrying`).
  const renameTabPrefix = useCallback((oldPrefix: string, newPrefix: string, skip?: (path: string) => boolean) => {
    const leave = (path: string) => isCarrying(path) || skip?.(path) === true;
    setLayout((prev) => ({ ...prev, panes: prev.panes.map((p) => renamePrefixInPane(p, oldPrefix, newPrefix, leave)) }));
  }, []);

  const focusPane = useCallback((paneIndex: number) => {
    setLayout((prev) => (prev.activePaneIndex === paneIndex ? prev : { ...prev, activePaneIndex: paneIndex }));
  }, []);

  // Split the editor area (MVP: max 2 panes). The new pane starts empty; the host
  // is asked (onRequestPick) to open the quick switcher so the user picks the
  // second document. If already split, this just re-orients the existing split.
  const splitEditor = useCallback((direction: SplitDirection) => {
    const wasSplit = layoutRef.current.panes.length >= 2;
    setLayout((prev) => (prev.panes.length >= 2
      ? { ...prev, direction }
      : { panes: [...prev.panes, { tabs: [], activeIndex: -1 }], direction, activePaneIndex: prev.panes.length }));
    if (!wasSplit) onRequestPickRef.current?.();
  }, []);

  // Split the editor area and move a specific tab into the new pane. If already split,
  // it just re-orients (like splitEditor). If it is the only tab in the pane, it falls
  // back to normal split behavior (opens the Quick Switcher).
  const splitEditorWithTab = useCallback((direction: SplitDirection, fromPaneIndex: number, fromTabIndex: number) => {
    const wasSplit = layoutRef.current.panes.length >= 2;
    const fromPane = layoutRef.current.panes[fromPaneIndex];

    change((prev) => {
      const pane = prev.panes[fromPaneIndex];
      if (!pane) return prev;

      if (prev.panes.length >= 2) {
        // Already split. Just re-orient like the standard splitEditor does.
        return { ...prev, direction };
      }

      // Not split yet.
      if (pane.tabs.length <= 1) {
        // Only 1 tab, so we shouldn't move it (would leave empty pane). Just split normally.
        return { panes: [...prev.panes, { tabs: [], activeIndex: -1 }], direction, activePaneIndex: prev.panes.length };
      }

      // Not split, >1 tabs. Create new pane and move the tab there.
      const targetPaneIdx = prev.panes.length;
      const next: Layout = { ...prev, direction, panes: [...prev.panes, { tabs: [], activeIndex: -1 }], activePaneIndex: targetPaneIdx };
      return moveTab(next, fromPaneIndex, fromTabIndex, targetPaneIdx, null);
    });

    if (!wasSplit && fromPane && fromPane.tabs.length <= 1) {
      onRequestPickRef.current?.();
    }
  }, [change]);

  // Drag a tab within/between panes (D5). Focuses the target pane.
  const moveTabTo = useCallback((fromPane: number, fromIndex: number, toPane: number, toIndex: number | null) => {
    change((prev) => moveTab(prev, fromPane, fromIndex, toPane, toIndex));
  }, [change]);

  const setSplitRatio = useCallback((updater: number | ((r: number) => number)) => {
    setSplitRatioState((prev) => {
      const raw = typeof updater === "function" ? updater(prev) : updater;
      return Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, raw));
    });
  }, []);

  // Drop any panes emptied while a picker was open (quick switcher cancel).
  const normalizeNow = useCallback(() => setLayout((prev) => normalizeLayout(prev)), []);

  const derived = useMemo(() => {
    const activePane = layout.panes[layout.activePaneIndex] ?? layout.panes[0];
    const activeTab = activePane && activePane.activeIndex >= 0 && activePane.activeIndex < activePane.tabs.length
      ? activePane.tabs[activePane.activeIndex]
      : null;
    const activePath = activeTab ? activeTab.history[activeTab.historyIndex] : null;
    const isSplit = layout.panes.length > 1;
    // When split, the split direction is already applied; the split controls hide
    // the matching option (re-splitting the same way is a no-op).
    const activeSplitDirection = isSplit ? layout.direction : undefined;
    return { activePane, activeTab, activePath, isSplit, activeSplitDirection };
  }, [layout]);

  return {
    layout,
    layoutReady: !!vaultPath && readyVault === vaultPath,
    adoptTransferredTab,
    splitRatio,
    ...derived,
    openTab,
    openInFocusedPane,
    focusOrOpenVirtual,
    openInOtherPane,
    openPathInSplit,
    navigateTab,
    selectTab,
    closeTab,
    closeTabsBulk,
    toggleTabPinned,
    closeTabsByPrefix,
    closeDeletedTabs,
    renameTabPrefix,
    focusPane,
    splitEditor,
    splitEditorWithTab,
    moveTabTo,
    setSplitRatio,
    normalizeNow,
  };
}
