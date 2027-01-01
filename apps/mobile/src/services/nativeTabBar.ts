import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { getWindowClass, isRailClass, subscribeWindowClass } from "./windowClass";

/**
 * Tracks whether a pre-mounted tab root inside AdaptiveLayout is actually on screen.
 * Pushed screens and standalone tests default to `true`.
 */
const ScreenVisibilityContext = createContext(true);
export const ScreenVisibilityProvider = ScreenVisibilityContext.Provider;
export function useIsScreenVisible(): boolean {
  return useContext(ScreenVisibilityContext);
}

export interface NativeTabItem {
  id: string;
  label: string;
  icon: string;
  badgeCount?: number;
  badgeDot?: boolean;
}

export interface NativeFabItem {
  id: string;
  label: string;
  icon: string;
  group?: string;
}

export interface NativeTabBarState {
  barVisible: boolean;
  autoHidden: boolean;
  tabs: NativeTabItem[];
  activeTab: string | null;
  areasActive: boolean;
  areasLabel: string;
  fabVisible: boolean;
  fabStandalone?: boolean;
  fabLabel: string;
  fabIcon: string;
  /** Non-empty → native menu (iOS UIMenu / Android PopupMenu). Empty → single action (fabPressed). */
  fabItems: NativeFabItem[];
  isDark: boolean;
  accentColor: string;
  surfaceColor: string;
  textColor: string;
  mutedColor: string;
}

export interface NativeNavBarEditorItem {
  id: string;
  label: string;
  icon: string;
  pinned: boolean;
}

export interface NativeNavBarEditorOptions {
  title: string;
  hint: string;
  countLabel: string;
  inBarTitle: string;
  outsideTitle: string;
  doneLabel: string;
  items: NativeNavBarEditorItem[];
  visibleCount: number;
  minVisible: number;
  maxVisible: number;
}

export interface NativeAreasSheetItem {
  id: string;
  label: string;
  icon: string;
  active: boolean;
  badgeText?: string;
}

export interface NativeAreasSheetOptions {
  title: string;
  outsideTitle: string;
  arrangeLabel: string;
  doneLabel: string;
  inBar: NativeAreasSheetItem[];
  outside: NativeAreasSheetItem[];
}

export interface NativeTabBarPlugin {
  setState(state: NativeTabBarState): Promise<void>;
  openNavBarEditor(options: NativeNavBarEditorOptions): Promise<void>;
  closeNavBarEditor(): Promise<void>;
  openAreasSheet(options: NativeAreasSheetOptions): Promise<void>;
  closeAreasSheet(): Promise<void>;
  addListener(
    eventName: "tabSelected",
    listener: (event: { id: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "areasLongPressed",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "fabAction",
    listener: (event: { id: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "fabPressed",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "navBarChanged",
    listener: (event: { order: string[]; visibleCount: number }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "navBarEditorClosed",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "areasPicked",
    listener: (event: { id: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "areasArrange",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "areasClosed",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
}

export const NativeTabBar = registerPlugin<NativeTabBarPlugin>("NativeTabBar");

/**
 * True only inside the native iOS/Android Capacitor shell.
 * Web dev server, Vitest, and Playwright keep rendering the HTML NavBar/FabMenu.
 */
export function isNativeTabBarSupported(): boolean {
  return Capacitor.isNativePlatform();
}

/** True when the native phone tab bar & FAB own the bottom edge (compact native only). */
export function useIsNativeTabBarActive(): boolean {
  const windowClass = useSyncExternalStore(subscribeWindowClass, getWindowClass);
  return isNativeTabBarSupported() && !isRailClass(windowClass);
}

/* ── Screen-level single-action FAB override (Mail, Journal, Base) ── */

export interface NativeFabOverride {
  id: string;
  label: string;
  icon: string;
  /** Show even when the bottom tab bar is hidden (e.g. NoteScreen read mode pencil). */
  standalone?: boolean;
  onPress: () => void;
}

interface OverrideEntry {
  key: symbol;
  override: NativeFabOverride;
}

const overrides: OverrideEntry[] = [];
const overrideListeners = new Set<() => void>();

function notifyOverrides(): void {
  for (const fn of overrideListeners) fn();
}

export function getActiveFabOverride(): NativeFabOverride | null {
  return overrides.length > 0 ? overrides[overrides.length - 1]!.override : null;
}

export function subscribeFabOverride(fn: () => void): () => void {
  overrideListeners.add(fn);
  return () => overrideListeners.delete(fn);
}

/**
 * Registers a screen-specific native FAB (Option A) while the screen is mounted
 * and eligible to show its own primary action. When active, the native "+" button
 * uses this icon/label and fires `onPress` directly instead of the global menu.
 */
export function useNativeFabOverride(override: NativeFabOverride | null, active = true): void {
  const isNative = useIsNativeTabBarActive();
  const isVisible = useIsScreenVisible();
  const enabled = isNative && isVisible && active && override !== null;
  const id = override?.id ?? "";
  const label = override?.label ?? "";
  const icon = override?.icon ?? "";
  const standalone = override?.standalone ?? false;

  useEffect(() => {
    if (!enabled || !override) return;
    const key = Symbol(id);
    const entry: OverrideEntry = { key, override };
    overrides.push(entry);
    notifyOverrides();
    return () => {
      const idx = overrides.findIndex((e) => e.key === key);
      if (idx >= 0) {
        overrides.splice(idx, 1);
        notifyOverrides();
      }
    };
    // Update registration when visual metadata changes; latest onPress is read via ref below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, id, label, icon, standalone]);

  // Keep the latest callback fresh without tearing down the native button menu.
  useEffect(() => {
    if (!enabled || !override) return;
    const top = overrides[overrides.length - 1];
    if (top && top.override.id === id) {
      top.override.onPress = override.onPress;
    }
  });
}
