/**
 * Virtual tab paths (D1): the vault map lives in the normal tab/pane system
 * under a pseudo path. Anything that treats tab paths as vault FILES (save,
 * index-driven icons, reveal, rename) must guard with isVirtualPath().
 * Surfaces that RENDER a tab path (title-bar/pane tab strips, the recents
 * strip, the quick switcher) show the localized label and dedicated icon from
 * virtualTabMeta() instead of the raw pseudo path. Virtual paths never reach
 * the index, so index-driven surfaces (search, tree) can never produce them
 * by themselves.
 */

import type { LucideIcon } from "lucide-react";
import { CalendarRange, ListChecks, Mail, MessageSquare, NotebookText, Sparkles, Waypoints } from "lucide-react";
import { TODAY_ICON } from "@plainva/ui";
import { isBaseConfigPath, isImagePath } from "@plainva/ui";
import { COMPARISON_PREFIX } from "../../services/comparisonWindow";

export const GRAPH_TAB_PATH = "plainva://graph";
export const TASKS_TAB_PATH = "plainva://tasks";
export const CALENDAR_TAB_PATH = "plainva://calendar";
export const MAIL_TAB_PATH = "plainva://mail";
export const COMMENTS_TAB_PATH = "plainva://comments";
/** The journal stream over all daily notes (plan Journal, J5). */
export const JOURNAL_TAB_PATH = "plainva://journal";
/** "Today": one day on one surface, the phone's Today screen as a tab (plan C5, mockup M10). */
export const TODAY_TAB_PATH = "plainva://today";
/** The AI tab: the conversation with its history (plan KI-Harness §19.1, dress C). */
export const AI_TAB_PATH = "plainva://ai";

export function isVirtualPath(path: string | null | undefined): boolean {
  return typeof path === "string" && path.startsWith("plainva://");
}

export interface VirtualTabMeta {
  /** i18n key for the view name (resolved by the consumer's `t`). */
  labelKey: string;
  /** Fallback when the key is missing — mirrors the tab strips. */
  defaultLabel: string;
  /** Dedicated icon; the same one the ribbon uses to open the view. */
  icon: LucideIcon;
}

const VIRTUAL_TAB_META: Record<string, VirtualTabMeta> = {
  [GRAPH_TAB_PATH]: { labelKey: "rightPanel.graph", defaultLabel: "Graph", icon: Waypoints },
  [TASKS_TAB_PATH]: { labelKey: "tasks.title", defaultLabel: "Aufgaben", icon: ListChecks },
  [CALENDAR_TAB_PATH]: { labelKey: "rightPanel.calendar", defaultLabel: "Kalender", icon: CalendarRange },
  [MAIL_TAB_PATH]: { labelKey: "mail.title", defaultLabel: "E-Mail", icon: Mail },
  [COMMENTS_TAB_PATH]: { labelKey: "comments.commentOverview", defaultLabel: "Kommentare", icon: MessageSquare },
  [JOURNAL_TAB_PATH]: { labelKey: "journal.title", defaultLabel: "Journal", icon: NotebookText },
  // The phone's Today tab wears the sun (`MOBILE_BAR_IDS`); the desktop's is the same surface.
  [TODAY_TAB_PATH]: { labelKey: "mobile.tabToday", defaultLabel: "Today", icon: TODAY_ICON },
  [AI_TAB_PATH]: { labelKey: "ai.title", defaultLabel: "AI", icon: Sparkles },
};

/** Localized label key + icon for a virtual tab path; null for vault files. */
export function virtualTabMeta(path: string | null | undefined): VirtualTabMeta | null {
  if (!path) return null;
  if (path.startsWith(COMPARISON_PREFIX)) return { labelKey: "compare.title", defaultLabel: "Compare versions", icon: Waypoints };
  return VIRTUAL_TAB_META[path] ?? null;
}

/**
 * The diagnostics name of what a tab shows (stability plan R3): the KIND of
 * view, never the note it holds — `tab:graph`, `tab:compare`, `tab:base`,
 * `tab:image`, `tab:note`. The error boundary around each tab writes it.
 */
export function tabAreaName(path: string): string {
  if (path.startsWith(COMPARISON_PREFIX)) return "tab:compare";
  if (isVirtualPath(path)) return `tab:${path.slice("plainva://".length).split(/[/?#]/, 1)[0] || "view"}`;
  if (isBaseConfigPath(path)) return "tab:base";
  if (isImagePath(path)) return "tab:image";
  return "tab:note";
}
