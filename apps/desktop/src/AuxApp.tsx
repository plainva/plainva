import { useWindowBookmarks } from "./hooks/useWindowBookmarks";
import { usePathChangeFollow } from "./hooks/usePathChangeFollow";
import { useTabTransferSource } from "./hooks/useTabTransfer";
import { COMPARISON_PREFIX } from "./services/comparisonWindow";
import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { AreaBoundary, EmptyState, ICON, IconButton, setPendingSearchJump, toast } from "@plainva/ui";
import { ArrowLeftToLine, PanelRight } from "lucide-react";
import { RightSidebar, type SectionId } from "./components/RightSidebar";
import { windowStateKey } from "./services/windowContext";
import { AuxTitleBar } from "./components/AuxTitleBar";
import { AuxPane } from "./components/AuxPane";
import { PaneTabStrip } from "./components/PaneTabStrip";
import { TabContextMenu } from "./components/TabContextMenu";
import { CascadeDeleteHost } from "./components/CascadeDeleteHost";
import { TemplatePickerModal } from "./components/TemplatePickerModal";
import { isVirtualPath } from "./components/graph/virtualPaths";
import { useVault } from "./contexts/VaultContext";
import { useDayBoundary } from "./hooks/useDayBoundary";
import { usePaneLayout } from "./hooks/usePaneLayout";
import { useAuxBridge } from "./hooks/useAuxBridge";
import { popOutCompose } from "./services/mail/composeWindow";
import { currentWindowParams } from "./services/windowContext";
import { useWindowTitle } from "./services/windowTitle";
import { useVaultWeekStart } from "./services/weekStartVault";
import { useApp } from "./contexts/AppContext";
import { virtualTabMeta } from "./components/graph/virtualPaths";
import { getWindowBus } from "./services/windowBus";
import { answerOwnerReady, onOwnerReady } from "./services/ownerReady";
import { routeOpenThroughOwner } from "./services/openRouting";
import { PRESET_CONTENT } from "./services/windowManager";
import { copyDesktopNoteLink, hasNoteLink } from "./services/noteLinkReceiver";
import { deferredPart } from "./lib/deferredParts";
import { loadPart } from "@plainva/ui/partLoad";

/** Sections an auxiliary window may show (E5): everything note-bound, no calendar. */
const AUX_SECTIONS: readonly SectionId[] = ["outline", "graph", "databases", "backlinks", "properties"];
const AUX_RIGHT_WIDTH = 300;

const ComposeWindow = deferredPart(() => import("./components/mail/ComposeWindow").then((m) => m.ComposeWindow));
// The surfaces the aux bridge opens (finding 2026-09-07) — the same lazy
// chunks the central window mounts, loaded on first use.
const CompareModal = deferredPart(() => import("./components/CompareModal").then((m) => m.CompareModal));
const MailDraftModal = deferredPart(() => import("./components/mail/MailDraftModal").then((m) => m.MailDraftModal));

/**
 * The shell of an auxiliary window (multi-window P0/P1, panes since P4).
 *
 * It renders what it holds and nothing else: no ribbon, no sidebars, no status
 * bar, no settings. The vault behind it runs in client mode — reads local,
 * writes over the bus — so the editor here is the SAME editor the central
 * window uses, saving through the SAME chain. What differs is only where the
 * write is executed.
 *
 * Since P4 a window carries tabs and can be split, on the SAME `usePaneLayout`
 * the central window uses, scoped to this window's label. Following a link
 * stays in this window (a popped-out note behaves like a small browser),
 * unless the target is already open somewhere: content is open once, app-wide,
 * so the owner routes the request and this window only draws what it is told
 * to draw (plan E2).
 */
export function AuxApp() {
  const { heldVaults } = useApp();
  const { t } = useTranslation();
  const params = currentWindowParams();
  const { vaultAdapter, vaultPath, isLoading, error, fileTreeVersion, triggerFileTreeUpdate } = useVault();
  // Its task lists and databases name the same days as the main window's: the
  // vault's day boundary and daily-note naming, read now and again on every
  // save in any window (F8 of release 0.9.0, review 17.11.).
  useDayBoundary();
  const { bookmarks, toggleBookmark } = useWindowBookmarks(vaultAdapter, vaultPath);
  // Per window (multi-window C4 convention): whether the context sidebar is
  // open describes THIS window's view.
  const rightCollapsedKey = windowStateKey("plainva-aux-right-collapsed");
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(rightCollapsedKey) === "true"; } catch { return false; }
  });
  const toggleRightSidebar = useCallback(() => {
    setRightCollapsed((v) => {
      const next = !v;
      try { localStorage.setItem(rightCollapsedKey, String(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, [rightCollapsedKey]);
  /** "Show properties" must be able to unfold the sidebar (the section expands itself). */
  const revealRightSidebar = useCallback(() => {
    setRightCollapsed(false);
    try { localStorage.setItem(rightCollapsedKey, "false"); } catch { /* storage unavailable */ }
  }, [rightCollapsedKey]);
  const label = params.label;

  const validatePath = useCallback(
    async (p: string) => {
      try {
        return vaultAdapter ? await vaultAdapter.exists(p) : false;
      } catch {
        return false;
      }
    },
    [vaultAdapter],
  );

  const {
    layout, splitRatio, activePath, isSplit, activeSplitDirection,
    openTab, openInFocusedPane, openInOtherPane, selectTab, closeTab, closeTabsBulk, closeTabsByPrefix, closeDeletedTabs, renameTabPrefix, toggleTabPinned, focusPane,
    splitEditorWithTab, moveTabTo, setSplitRatio,
  } = usePaneLayout({
    vaultPath,
    validatePath,
    // Each window keeps its own panes and tabs; the central window's key stays
    // untouched, so an existing layout survives the update.
    layoutScope: label,
  });
  // A move, rename or removal anywhere in the vault reaches this window's tabs (issue #209).
  usePathChangeFollow(vaultPath, renameTabPrefix, closeDeletedTabs);
  const tabTransfer = useTabTransferSource(vaultPath, label, layout, selectTab, closeTab, vaultAdapter);

  // What the shared components ask the shell for (finding 2026-09-07): the
  // version history, "reveal in tree", the note behind a link, the composer,
  // the template picker — answered here, from the table in services/auxBridge.
  const bridge = useAuxBridge({ label, openInFocusedPane, revealRightSidebar });

  // The tab menu (finding 2026-09-07): right-click on a tab used to be an empty
  // handler here. The closed-tab stack behind "reopen closed tab" is this
  // window's own, like its tabs.
  const [tabMenu, setTabMenu] = useState<{ paneIndex: number; tabIndex: number; x: number; y: number } | null>(null);
  const closedTabsRef = useRef<string[]>([]);
  const [closedTabCount, setClosedTabCount] = useState(0);
  const trackClose = useCallback((paneIndex: number, index: number) => {
    const tab = layout.panes[paneIndex]?.tabs[index];
    const path = tab?.history[tab.historyIndex];
    if (path) {
      closedTabsRef.current.push(path);
      if (closedTabsRef.current.length > 25) closedTabsRef.current.shift();
      setClosedTabCount(closedTabsRef.current.length);
    }
    closeTab(paneIndex, index);
  }, [layout, closeTab]);
  const reopenClosedTab = useCallback(() => {
    const path = closedTabsRef.current.pop();
    setClosedTabCount(closedTabsRef.current.length);
    if (path) openInFocusedPane(path, true);
  }, [openInFocusedPane]);

  // Cmd/Ctrl+W (#86). The central window's key handler does not run here,
  // and a window without a close button of its own (macOS, before the
  // chrome fix) had no way out at all. With several tabs the key closes the
  // active one, as it does in the central window; the last tab, or a window
  // that has none (the composer), takes the window with it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "w") return;
      e.preventDefault();
      const tabCount = layout.panes.reduce((n, p) => n + p.tabs.length, 0);
      if (tabCount > 1) {
        const pane = layout.panes[layout.activePaneIndex];
        if (pane && pane.activeIndex >= 0) closeTab(layout.activePaneIndex, pane.activeIndex);
        return;
      }
      void loadPart(() => import("@tauri-apps/api/window"))
        .then((m) => m.getCurrentWindow().close())
        .catch(() => {
          /* browser/test: no OS window to close */
        });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layout, closeTab]);

  // What the window opened with, once the stored layout has had its say. A
  // window that was closed with three tabs comes back with three; a fresh one
  // starts with what it was popped out with, and a preset window starts split.
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded || !vaultPath) return;
    if (layout.panes.some((p) => p.tabs.length > 0)) {
      setSeeded(true);
      return;
    }
    // The restore is async: wait for it before deciding the window is empty,
    // otherwise the seed lands first and the stored tabs replace it a moment
    // later — the window would visibly change under the user's hands.
    const id = window.setTimeout(() => {
      setSeeded(true);
      if (params.preset) {
        const [first, second] = PRESET_CONTENT[params.preset];
        openInFocusedPane(first, true);
        openInOtherPane(0, second);
        return;
      }
      if (params.content) openInFocusedPane(params.content, true);
    }, 120);
    return () => window.clearTimeout(id);
  }, [seeded, vaultPath, layout, params.content, params.preset, openInFocusedPane, openInOtherPane]);

  // A virtual view carries no file name: splitting "plainva://graph" on "/"
  // would name the window "graph" — the exact defect the recents strip had
  // before virtualTabMeta existed.
  // Until the layout is seeded there is no active path yet — but the window
  // already KNOWS what it was asked to show, and the URL says so. Falling back
  // to the request rather than to "Plainva" matters most where several windows
  // come up at once (restore on start, E5): a row of identical "Plainva"
  // taskbar entries that only sort themselves out a moment later is worse than
  // no titles at all. The named content wins as soon as it arrives.
  const shown = activePath || params.content || "";
  const meta = virtualTabMeta(shown);
  const title = meta
    ? t(meta.labelKey, meta.defaultLabel)
    : shown
      ? shown.split("/").pop() || shown
      : "Plainva";

  // The OS title bar and the taskbar entry follow the content, not the window
  // it started with — after following a link the taskbar would otherwise still
  // show the note the window was popped out with. Since stage D the vault joins
  // in as soon as a second one is open (see composeWindowTitle).
  //
  // A compose window keeps the title the owner gave it: the SUBJECT of the
  // message. Two composers in the taskbar are otherwise two entries called
  // "Plainva", and this window never learns a file name to replace it with.
  // The week start of the vault this window shows (decision E4).
  useVaultWeekStart(params.vaultPath);
  useWindowTitle(
    params.role === "compose"
      ? null
      : { subject: title, vaultPath: params.vaultPath, vaultCount: heldVaults.length },
  );

  /**
   * Where a click should land. The owner decides — it is the only participant
   * that knows every window and the central window's tabs.
   */
  const openPath = useCallback(
    (paneIndex: number, next: string, then?: () => void, onKeep?: () => void) => {
      routeOpenThroughOwner(next, () => openTab(paneIndex, next, false, then, onKeep), { from: label, onElsewhere: onKeep });
    },
    [label, openTab],
  );

  // The owner can hand this window different content (dedup routing).
  useEffect(() => {
    if (!label) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    void getWindowBus()
      .then(async (bus) => {
        const un = await bus.onBroadcast("set-content", (payload) => {
          if (payload.label !== label || !payload.path) return;
          // A place in the note (a checkbox reminder's line) is parked before
          // the note opens and poked after, for a note already on screen.
          if (payload.term) setPendingSearchJump({ path: payload.path, term: payload.term });
          openInFocusedPane(payload.path, true);
          if (payload.term) window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: payload.path } }));
        });
        if (cancelled) un();
        else stop = un;
      })
      .catch(() => {
        /* single window: nothing to be told */
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [label, openInFocusedPane]);

  // Everything this window holds, so the owner can answer "is this note open
  // somewhere" for the whole app — with tabs, the active one is no longer the
  // whole truth (P4). Debounced: a tab switch is cheap, a localStorage write on
  // the other side is not.
  const contents = useMemo(
    () => layout.panes.flatMap((p) => p.tabs.map((tb) => tb.history[tb.historyIndex])),
    [layout],
  );
  const sendContents = useCallback(() => {
    if (!label) return;
    void (async () => {
      try {
        const bus = await getWindowBus();
        await bus.request("window-contents", { label, active: activePath, contents });
      } catch {
        /* no owner listening */
      }
    })();
  }, [label, activePath, contents]);
  useEffect(() => {
    if (!label) return;
    const id = window.setTimeout(sendContents, 200);
    return () => window.clearTimeout(id);
  }, [label, sendContents]);
  // A central page that reloaded knows nothing of this window: it says again
  // what it is and what it has open (F10, `ownerReady.ts`).
  useEffect(() => answerOwnerReady(), []);
  useEffect(() => onOwnerReady(sendContents), [sendContents]);

  // Geometry belongs to the owner's window list so a restart can restore it
  // (E5). Debounced: a drag fires continuously, and this ends in a write to
  // localStorage on the other side.
  const boundsTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!label) return;
    let disposers: Array<() => void> = [];
    let cancelled = false;
    void (async () => {
      try {
        const { getCurrentWindow } = await loadPart(() => import("@tauri-apps/api/window"));
        const win = getCurrentWindow();
        const report = () => {
          if (boundsTimer.current) window.clearTimeout(boundsTimer.current);
          boundsTimer.current = window.setTimeout(() => {
            void (async () => {
              try {
                const pos = await win.outerPosition();
                const size = await win.outerSize();
                const bus = await getWindowBus();
                await bus.request("window-bounds", {
                  label,
                  bounds: { x: pos.x, y: pos.y, width: size.width, height: size.height },
                });
              } catch {
                /* the window is closing, or there is no owner listening */
              }
            })();
          }, 400);
        };
        const offMove = await win.onMoved(report);
        const offResize = await win.onResized(report);
        if (cancelled) {
          offMove();
          offResize();
        } else {
          disposers = [offMove, offResize];
        }
      } catch {
        /* browser/test */
      }
    })();
    return () => {
      cancelled = true;
      if (boundsTimer.current) window.clearTimeout(boundsTimer.current);
      for (const off of disposers) off();
    };
  }, [label]);

  // Dragging the divider between two panes — the central window's gesture,
  // with this window's ratio.
  const startPaneResize = useCallback(
    (e: ReactMouseEvent) => {
      e.preventDefault();
      const host = (e.currentTarget as HTMLElement).parentElement;
      if (!host) return;
      const vertical = layout.direction === "vertical";
      const rect = host.getBoundingClientRect();
      const onMove = (ev: MouseEvent) => {
        const raw = vertical ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
        setSplitRatio(raw);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [layout.direction, setSplitRatio],
  );

  // A compose window carries no vault content at all — it holds a message
  // someone is writing. It gets its own branch rather than a pseudo path,
  // because none of the content machinery above applies to it: no routing, no
  // dedup (writing two mails at once is ordinary), no title from a file name.
  if (params.role === "compose") {
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg-primary)" }}>
        <AreaBoundary area="shell:titlebar" size="strip">
        <AuxTitleBar title={t("mail.composeTitle")} label={label} />
        </AreaBoundary>
        <main style={{ flex: 1, minHeight: 0, overflow: "hidden" }} data-testid="aux-content">
          <Suspense fallback={<EmptyState>{t("common.loading")}</EmptyState>}>
            <AreaBoundary area="window:compose"><ComposeWindow label={label} /></AreaBoundary>
          </Suspense>
        </main>
      </div>
    );
  }

  const single = layout.panes[0];
  const activePaneIndex = layout.activePaneIndex;
  // The right-clicked tab, not the active one (they differ on a background
  // tab) — the central window's rule, same derivations.
  const menuPane = tabMenu ? layout.panes[tabMenu.paneIndex] : undefined;
  const menuTab = tabMenu && menuPane ? menuPane.tabs[tabMenu.tabIndex] : undefined;
  const menuTabPath = menuTab ? menuTab.history[menuTab.historyIndex] : null;
  const menuIsFile = !!menuTabPath && !isVirtualPath(menuTabPath);
  const menuHasUnpinnedLeft = !!tabMenu && !!menuPane && menuPane.tabs.slice(0, tabMenu.tabIndex).some((tb) => !tb.pinned);
  const menuHasUnpinnedRight = !!tabMenu && !!menuPane && menuPane.tabs.slice(tabMenu.tabIndex + 1).some((tb) => !tb.pinned);
  const comparisonActive = activePath?.startsWith(COMPARISON_PREFIX) === true;
  const rightSidebarToggle = !comparisonActive && (
    <IconButton
      label={t("titlebar.toggleRightSidebar")}
      size="sm"
      active={!rightCollapsed}
      data-testid="aux-right-toggle"
      onClick={toggleRightSidebar}
    >
      <PanelRight size={ICON.ui} />
    </IconButton>
  );
  // One row of chrome wherever possible: an unsplit window with several tabs
  // shows them IN the title bar. Split panes carry their own strips, because
  // one strip cannot say which pane a tab belongs to.
  const titleBarTabs =
    !isSplit && single && single.tabs.length > 1 ? (
      <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
        <AreaBoundary area="pane:tabStrip" size="strip">
        <PaneTabStrip
          paneIndex={0}
          tabs={single.tabs.map((tb) => tb.history[tb.historyIndex])}
          pinnedTabs={single.tabs.map((tb) => tb.pinned === true)}
          activeIndex={single.activeIndex}
          onSelect={(idx) => selectTab(0, idx)}
          onClose={(idx) => trackClose(0, idx)}
          onContextMenu={(idx, x, y) => setTabMenu({ paneIndex: 0, tabIndex: idx, x, y })}
          onMoveTab={moveTabTo}
        />
        </AreaBoundary>
      </div>
    ) : undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg-primary)" }}>
      <AreaBoundary area="shell:titlebar" size="strip">
      <AuxTitleBar title={title} tabs={titleBarTabs} label={label}
        onTitleContextMenu={activePath ? event => { event.preventDefault(); setTabMenu({ paneIndex: layout.activePaneIndex, tabIndex: layout.panes[layout.activePaneIndex].activeIndex, x: event.clientX, y: event.clientY }); } : undefined}
        actions={<>{activePath && <IconButton label={t("window.returnToMain")} data-testid="aux-return-main" size="sm" onClick={() => { void tabTransfer.start(layout.activePaneIndex, layout.panes[layout.activePaneIndex].activeIndex); }}><ArrowLeftToLine size={ICON.ui} /></IconButton>}{rightSidebarToggle}</>} />
      </AreaBoundary>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "row", overflow: "hidden" }}>
      <main
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: layout.direction === "vertical" ? "row" : "column",
          overflow: "hidden",
          background: "var(--canvas-bg)",
        }}
        data-testid="aux-content"
      >
        {error && <EmptyState>{error}</EmptyState>}
        {!error && !activePath && isLoading && <EmptyState>{t("common.loading")}</EmptyState>}
        {!error && !activePath && !isLoading && <EmptyState>{t("editor.emptyPane")}</EmptyState>}
        {!error &&
          !!vaultAdapter &&
          layout.panes.map((pane, i) => {
            const tab = pane.activeIndex >= 0 && pane.activeIndex < pane.tabs.length ? pane.tabs[pane.activeIndex] : null;
            const path = tab ? tab.history[tab.historyIndex] : null;
            if (!path) return null;
            const isActivePane = i === layout.activePaneIndex;
            const basis = i === 0 ? `${splitRatio * 100}%` : `${(1 - splitRatio) * 100}%`;
            return (
              <Fragment key={i}>
                {i > 0 && (
                  <div
                    onMouseDown={startPaneResize}
                    aria-hidden="true"
                    style={{
                      flex: "0 0 6px",
                      cursor: layout.direction === "vertical" ? "col-resize" : "row-resize",
                      background: "transparent",
                    }}
                  />
                )}
                <section
                  aria-label={t("editor.pane", { defaultValue: "Editor-Bereich" })}
                  data-testid={`aux-pane-${i}`}
                  onMouseDownCapture={() => focusPane(i)}
                  style={{
                    ...(isSplit ? { flexGrow: 0, flexShrink: 1, flexBasis: basis } : { flex: 1 }),
                    minWidth: 0,
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    background: "var(--bg-primary)",
                    overflow: "hidden",
                    border: `1px solid ${isSplit && isActivePane ? "color-mix(in srgb, var(--accent-color) 55%, var(--border-color))" : "transparent"}`,
                  }}
                >
                  {isSplit && (
                    <AreaBoundary area="pane:tabStrip" size="strip">
                    <PaneTabStrip
                      paneIndex={i}
                      tabs={pane.tabs.map((tb) => tb.history[tb.historyIndex])}
                      pinnedTabs={pane.tabs.map((tb) => tb.pinned === true)}
                      activeIndex={pane.activeIndex}
                      onSelect={(idx) => selectTab(i, idx)}
                      onClose={(idx) => trackClose(i, idx)}
                      onContextMenu={(idx, x, y) => setTabMenu({ paneIndex: i, tabIndex: idx, x, y })}
                      onMoveTab={moveTabTo}
                      onSplitWithTab={splitEditorWithTab}
                    />
                    </AreaBoundary>
                  )}
                  <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                    <AuxPane
                      path={path}
                      onCloseTab={() => closeTab(i, pane.activeIndex)}
                      isActivePane={isActivePane}
                      onOpenPath={(p, then, onKeep) => openPath(i, p, then, onKeep)}
                      onOpenInSplit={(p) => openInOtherPane(i, p)}
                      onRenamed={renameTabPrefix}
                      onToggleBookmark={toggleBookmark}
                      isBookmarked={bookmarks.some((b) => b.type === "file" && b.path === path)}
                      activeSplitDirection={activeSplitDirection}
                    />
                  </div>
                </section>
              </Fragment>
            );
          })}
      </main>
      {/* The note-bound context of what this window shows (finding 2026-09-01,
          D4): outline, graph, databases, backlinks, properties. The calendar
          stays with the central window — it needs the owner's services (E5).
          Read-only client services carry everything these sections ask for. */}
      {!comparisonActive && !rightCollapsed && !error && !!vaultAdapter && (
        <aside
          aria-label="Right Sidebar"
          data-testid="aux-right-sidebar"
          style={{ width: `${AUX_RIGHT_WIDTH}px`, flexShrink: 0, borderLeft: "1px solid var(--border-color-light)", background: "var(--bg-secondary)" }}
        >
          <AreaBoundary area="sidebar:right" size="section">
          <RightSidebar
            sections={AUX_SECTIONS}
            activePath={activePath}
            onOpenPath={(p) => openPath(activePaneIndex, p)}
            onOpenPathInSplit={(p) => openInOtherPane(activePaneIndex, p)}
            onSelectDate={() => {}}
            loadMarkedDates={async () => new Set<string>()}
            refreshToken={fileTreeVersion}
          />
          </AreaBoundary>
        </aside>
      )}
      </div>

      {/* What the aux bridge opens (finding 2026-09-07): the comparison surface
          (version history, conflict), the floating composer, the template
          picker — the same components the central window mounts. A restore or
          a resolved conflict writes through the client adapter, so the owner
          indexes it; this window only re-reads its own views. */}
      <Suspense fallback={null}>
        {/* Each dialog an area of its own, as in the central window (R3). */}
        {bridge.compareTarget && (
          <AreaBoundary area="dialog:compare" size="dialog" exit={{ label: t("common.close"), onExit: bridge.closeCompare }}>
          <CompareModal
            subject={bridge.compareTarget}
            onClose={bridge.closeCompare}
            onResolved={(outcome) => {
              bridge.closeCompare();
              closeTabsByPrefix(outcome.conflictPath);
              // The open editor of the file heard of the answer from the
              // comparison itself, whichever it was (§ 3.86 no. 7).
              triggerFileTreeUpdate(outcome.touched);
            }}
          />
          </AreaBoundary>
        )}
        {bridge.mailDraft && vaultPath && (
          <AreaBoundary area="dialog:mailDraft" size="dialog" exit={{ label: t("common.close"), onExit: bridge.closeMailDraft }}>
          <MailDraftModal
            key={bridge.mailDraftKey}
            subject={bridge.mailDraft.subject}
            markdown={bridge.mailDraft.markdown}
            attachments={bridge.mailDraft.attachments}
            initialTo={bridge.mailDraft.to}
            initialAccountId={bridge.mailDraft.accountId}
            initialFromAddress={bridge.mailDraft.fromAddress}
            forward={bridge.mailDraft.forward}
            onPopOut={(snap) => void popOutCompose(vaultPath, snap)}
            onClose={bridge.closeMailDraft}
          />
          </AreaBoundary>
        )}
      </Suspense>
      <AreaBoundary area="dialog:templatePicker" size="dialog" resetKey={bridge.templatePickerOpen ? "open" : "closed"} exit={bridge.templatePickerOpen ? { label: t("common.close"), onExit: bridge.closeTemplatePicker } : null}>
      <TemplatePickerModal isOpen={bridge.templatePickerOpen} onClose={bridge.closeTemplatePicker} />
      </AreaBoundary>
      {tabMenu && (
        <AreaBoundary area="menu:tab" size="dialog" exit={{ label: t("common.close"), onExit: () => setTabMenu(null) }}>
        <TabContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          onSplitVertical={() => splitEditorWithTab("vertical", tabMenu.paneIndex, tabMenu.tabIndex)}
          onSplitHorizontal={() => splitEditorWithTab("horizontal", tabMenu.paneIndex, tabMenu.tabIndex)}
          activeDirection={activeSplitDirection}
          onCloseTab={() => trackClose(tabMenu.paneIndex, tabMenu.tabIndex)}
          onClose={() => setTabMenu(null)}
          pinned={menuTab?.pinned === true}
          onTogglePin={() => toggleTabPinned(tabMenu.paneIndex, tabMenu.tabIndex)}
          onReload={menuIsFile ? () => window.dispatchEvent(new CustomEvent("plainva-reload-file", { detail: { path: menuTabPath } })) : undefined}
          onRevealInTree={menuIsFile ? () => window.dispatchEvent(new CustomEvent("plainva-reveal-folder", { detail: { path: menuTabPath } })) : undefined}
          onCopyPath={menuIsFile ? () => { void navigator.clipboard.writeText(menuTabPath!).then(() => toast.success(t("fileTree.pathCopied", { defaultValue: "Pfad kopiert" }))); } : undefined}
          onCopyLink={menuIsFile && hasNoteLink(menuTabPath!) ? () => copyDesktopNoteLink(vaultPath, menuTabPath!) : undefined}
          onRename={menuIsFile ? () => { selectTab(tabMenu.paneIndex, tabMenu.tabIndex); window.dispatchEvent(new CustomEvent("plainva-rename-active")); } : undefined}
          isBookmarked={bookmarks.some((b) => b.type === "file" && b.path === menuTabPath)}
          onToggleBookmark={menuIsFile ? () => toggleBookmark(menuTabPath!) : undefined}
          onReopenClosed={reopenClosedTab}
          canReopenClosed={closedTabCount > 0}
          onCloseOthers={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "others")}
          onCloseLeft={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "left")}
          onCloseRight={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "right")}
          onCloseAll={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "all")}
          canCloseLeft={menuHasUnpinnedLeft}
          canCloseRight={menuHasUnpinnedRight}
          onShowVersionHistory={menuIsFile ? () => window.dispatchEvent(new CustomEvent("plainva-show-version-history", { detail: { path: menuTabPath } })) : undefined}
          onReturnToMain={menuTabPath ? () => { void tabTransfer.start(tabMenu.paneIndex, tabMenu.tabIndex); } : undefined}
        />
        </AreaBoundary>
      )}
      <AreaBoundary area="dialog:tabTransfer" size="dialog">{tabTransfer.modal}</AreaBoundary>
      {/* Every delete entry point of this window (Today's edited notes, the graph) asks the cascade host, as in the
          central window: without one here a request waited for ever (review of c5, round 1). */}
      <AreaBoundary area="dialog:cascadeDelete" size="dialog"><CascadeDeleteHost onDeleted={(paths) => { for (const p of paths) closeDeletedTabs(p); }} /></AreaBoundary>
    </div>
  );
}
