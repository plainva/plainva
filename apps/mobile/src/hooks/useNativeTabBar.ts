import { useEffect, useRef, useSyncExternalStore } from "react";
import type { TFunction } from "i18next";
import { newEntries, type NewHandlers } from "@plainva/ui";
import { useAutoHideChrome } from "../hooks/useAutoHideChrome";
import { useAiBadge } from "../services/ai/mobileAiPorts";
import { getChromeScroll, subscribeChromeScroll } from "../services/chromeScroll";
import { openSheetCount, subscribeSheetCount } from "../services/sheetStack";
import {
  getActiveFabOverride,
  NativeTabBar,
  subscribeFabOverride,
  type NativeTabBarState,
} from "../services/nativeTabBar";
import { TAB_POOL, type TabScreenId } from "../navigation";

function readCssColor(name: string): string {
  if (typeof window === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function readIsDark(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  const attr = root.getAttribute("data-theme") ?? root.getAttribute("data-mode") ?? "";
  if (/dark|slate|obsidian|midnight|night/i.test(attr)) return true;
  if (/light/i.test(attr)) return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

export interface UseNativeTabBarParams {
  enabled: boolean;
  t: TFunction;
  barVisible: boolean;
  tabs: TabScreenId[];
  activeTab: TabScreenId | null;
  areasActive: boolean;
  globalFabVisible: boolean;
  fabLabel: string;
  newHandlers: NewHandlers;
  onPickTab: (id: TabScreenId) => void;
  onOpenAreas: () => void;
}

/**
 * Mirrors React navigation/FAB state into the native iOS (Liquid Glass UITabBar
 * + UIMenu button) and Android (Material 3 BottomNavigationView + FAB) plugin.
 */
export function useNativeTabBar({
  enabled,
  t,
  barVisible,
  tabs,
  activeTab,
  areasActive,
  globalFabVisible,
  fabLabel,
  newHandlers,
  onPickTab,
  onOpenAreas,
}: UseNativeTabBarParams): void {
  const { waiting: aiWaiting, attention: aiAttention } = useAiBadge();
  const { away } = useSyncExternalStore(subscribeChromeScroll, getChromeScroll);
  const autoHide = useAutoHideChrome();
  const sheetCount = useSyncExternalStore(subscribeSheetCount, openSheetCount);
  const fabOverride = useSyncExternalStore(subscribeFabOverride, getActiveFabOverride);

  // Latest callbacks in refs so plugin event listeners never go stale or churn.
  const callbacksRef = useRef({ onPickTab, onOpenAreas, newHandlers, fabOverride });
  useEffect(() => {
    callbacksRef.current = { onPickTab, onOpenAreas, newHandlers, fabOverride };
  });

  // Subscribe to native events once while enabled.
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const setup = async () => {
      const h1 = await NativeTabBar.addListener("tabSelected", ({ id }) => {
        if (id === "__areas__") {
          callbacksRef.current.onOpenAreas();
          return;
        }
        callbacksRef.current.onPickTab(id as TabScreenId);
      });
      const h2 = await NativeTabBar.addListener("areasLongPressed", () => {
        callbacksRef.current.onOpenAreas();
      });
      const h3 = await NativeTabBar.addListener("fabAction", ({ id }) => {
        const handler = callbacksRef.current.newHandlers[id as keyof NewHandlers];
        if (handler) handler();
      });
      const h4 = await NativeTabBar.addListener("fabPressed", () => {
        callbacksRef.current.fabOverride?.onPress();
      });
      if (disposed) {
        void Promise.all([h1.remove(), h2.remove(), h3.remove(), h4.remove()]);
        return;
      }
      handles.push(h1, h2, h3, h4);
    };

    void setup();
    return () => {
      disposed = true;
      for (const h of handles) void h.remove();
    };
  }, [enabled]);

  // Hide native chrome whenever a React bottom sheet or modal overlay is open,
  // since native views float above the WebView.
  const fabStandalone = Boolean(fabOverride?.standalone && !barVisible);
  const effectiveBarVisible = enabled && barVisible && sheetCount === 0;
  const effectiveFabVisible =
    enabled &&
    sheetCount === 0 &&
    ((barVisible && (globalFabVisible || fabOverride !== null)) || fabStandalone);

  // Push state updates to the native layer.
  useEffect(() => {
    if (!enabled) {
      void NativeTabBar.setState({
        barVisible: false,
        autoHidden: false,
        tabs: [],
        activeTab: null,
        areasActive: false,
        areasLabel: "",
        fabVisible: false,
        fabLabel: "",
        fabIcon: "plus",
        fabItems: [],
        isDark: readIsDark(),
        accentColor: readCssColor("--accent"),
        surfaceColor: readCssColor("--surface-container"),
        textColor: readCssColor("--text-main"),
        mutedColor: readCssColor("--text-muted"),
      }).catch(() => {});
      return;
    }

    const mappedTabs = tabs
      .map((id) => {
        const def = TAB_POOL.find((p) => p.id === id);
        if (!def) return null;
        return {
          id,
          label: t(def.barLabelKey ?? def.labelKey),
          icon: id,
          ...(id === "ai" && aiWaiting > 0 ? { badgeCount: aiWaiting } : {}),
          ...(id === "ai" && aiWaiting === 0 && aiAttention ? { badgeDot: true } : {}),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const fabItems = fabOverride
      ? []
      : newEntries(t, newHandlers).flatMap((g) =>
          g.items.map((it) => ({
            id: it.id,
            label: it.label,
            icon: it.id,
            group: g.id,
          })),
        );

    const state: NativeTabBarState = {
      barVisible: effectiveBarVisible,
      autoHidden: autoHide && away,
      tabs: mappedTabs,
      activeTab: areasActive ? "__areas__" : activeTab,
      areasActive,
      areasLabel: t("mobile.areas"),
      fabVisible: effectiveFabVisible,
      fabStandalone,
      fabLabel: fabOverride ? fabOverride.label : fabLabel,
      fabIcon: fabOverride ? fabOverride.icon : "plus",
      fabItems,
      isDark: readIsDark(),
      accentColor: readCssColor("--accent"),
      surfaceColor: readCssColor("--surface-container"),
      textColor: readCssColor("--text-main"),
      mutedColor: readCssColor("--text-muted"),
    };

    void NativeTabBar.setState(state).catch(() => {});
  }, [
    enabled,
    effectiveBarVisible,
    effectiveFabVisible,
    fabStandalone,
    autoHide,
    away,
    tabs,
    activeTab,
    areasActive,
    aiWaiting,
    aiAttention,
    fabLabel,
    fabOverride,
    newHandlers,
    t,
  ]);
}
