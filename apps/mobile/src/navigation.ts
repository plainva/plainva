import type { ComponentType } from "react";
import {CalendarDays, Home, ListChecks, Mail, MessageSquare, NotebookText, Sparkles, Waypoints} from "lucide-react";
import { TODAY_ICON } from "@plainva/ui";
import type { CloudProviderFamily } from "@plainva/ui";
import { calendarFocusPath, type CalendarFocus } from "./services/calendarFocus";

/**
 * Configurable bottom navigation. The persisted `tabSlots` value is the FULL
 * ordered pool; the bar renders its first `barTabCount` entries.
 *
 * Since 2026-07-25 (plan P5) there is NO fixed "More" tab: the bar carries
 * 3 to 5 areas and nothing else — exactly the Material range for a bottom
 * navigation, which is also why the labels can stay. The areas outside the bar
 * are reached through the AREAS sheet, opened from the app-bar title ("Home ▾")
 * or by long-pressing the bar (E10). Arranging moved out of the More screen
 * into Settings → Navigation bar.
 */

/**
 * The bar's pool — WORK surfaces only (redesign P2 / S9).
 *
 * Tags, bookmarks and databases used to be here. They answer "what do I have",
 * not "what am I working on", and they are tabs and pinned sections of the
 * DESKTOP's left sidebar; on the phone they now live in the navigator, which
 * is the same sidebar folded into one root surface. Removing them also ends an
 * inconsistency: the same entry behaved differently depending on whether its
 * area happened to be in the bar (in it → tab switch; outside → an overlay
 * push with NO tab lit). Stored orders self-heal — `sanitizeTabSlots` drops
 * ids the pool no longer knows (E3: no migration notice, there are no users
 * but the maintainer).
 */
export type TabScreenId = "notes" | "today" | "calendar" | "mail" | "tasks" | "graph" | "comments" | "journal" | "ai";

export interface TabDef {
  id: TabScreenId;
  icon: ComponentType<{ size?: number | string; className?: string }>;
  labelKey: string;
  /**
   * Shorter label for the navigation bar, where five destinations leave ~75 px
   * per tab (E7: long names are SHORTENED, never dropped). Only set where the
   * full name does not fit; everywhere else — areas sheet, settings — the full
   * `labelKey` is used.
   */
  barLabelKey?: string;
}

export const TAB_POOL: TabDef[] = [
  { id: "notes", icon: Home, labelKey: "mobile.tabHome" },
  { id: "today", icon: TODAY_ICON, labelKey: "mobile.tabToday" },
  { id: "tasks", icon: ListChecks, labelKey: "tasks.title" },
  { id: "calendar", icon: CalendarDays, labelKey: "mobile.tabCalendar" },
  { id: "graph", icon: Waypoints, labelKey: "rightPanel.graph" },
  // The comment overview (D9). Unlike the desktop ribbon, a new area here needs
  // no migration: the bar holds four at a time, and the areas sheet lists the
  // whole pool — so it is reachable the moment it exists, and being outside the
  // bar is the normal state for most of the pool rather than an oversight.
  { id: "comments", icon: MessageSquare, labelKey: "comments.commentOverview" },
  // The journal stream (plan Journal, J5). Like comments it hangs on the vault,
  // not on an account, and is reachable from the areas sheet the moment it exists.
  { id: "journal", icon: NotebookText, labelKey: "journal.title" },
  { id: "mail", icon: Mail, labelKey: "mail.title" },
  // The AI (plan KI-Harness §19.1, dress C): the ninth area, outside the bar by
  // default and in the areas sheet only while the per-device switch is on.
  { id: "ai", icon: Sparkles, labelKey: "ai.title" },
];

/**
 * The bar's arrangement lives in the SHARED bar model (S10) — see
 * `services/mobileBar.ts` and `barLayout`'s `mobileBar` definition. This file
 * kept its own copy of the same idea (a full order plus a count, with its own
 * bounds and its own sanitizer); two models for one thing is how the phone
 * ended up unarrangeable from the desktop and out of the settings profile.
 *
 * What stays here is what the bar model does not know: the icon and the label
 * of each area, and the navigation state built on top.
 */

/*
 * Navigation state (R3.1): tab stacks plus ONE overlay stack that floats
 * above every tab. App-wide screens (search, More, settings, vault forms)
 * are overlay entries — they are not tab content, so returning to a tab can
 * never surface a stale settings push again, and any tab tap dismisses them
 * (maintainer finding 2026-07-11: "tapping the bottom bar in settings does
 * not switch"). Content opened FROM an overlay (a search hit, a screen from
 * the More menu) stays in the overlay so back returns to where it came from.
 */

/** Every kind the navigation can hold, as VALUES — the route table is checked
 *  against this list at runtime (S8), and a `satisfies` keeps the two in step:
 *  adding a kind to the union without adding it here does not compile. */
export const NAV_KINDS = [
  "folder", "note", "base", "today", "pimcalendar", "mail", "mailmsg", "mailcompose",
  "mailaccounts", "mailrule", "pimaccounts", "tasks", "databases", "graphmap", "comments", "journal", "cleanup", "tags", "bookmarks", "recent",
  "search", "findreplace", "more", "areas", "settings", "settingsArea", "vaults", "appearance", "customtheme",
  "cloudaccounts", "cloudaccount", "accountservice", "cloudconnect", "sync", "vault", "vaultsync", "syncchain", "syncdiag", "securitywizard",
  "importwizard", "imageviewer", "overviews", "okfconversion", "okfmigration", "pinentry", "ai", "aihistory",
] as const;

export type NavKind =
  | "folder"
  | "note"
  | "base"
  | "today"
  | "pimcalendar"
  | "mail"
  | "mailmsg"
  | "mailcompose"
  | "mailaccounts"
  | "mailrule"
  | "pimaccounts"
  | "tasks"
  | "databases"
  | "graphmap"
  | "comments"
  | "journal"
  | "cleanup"
  | "tags"
  | "bookmarks"
  | "recent"
  | "search"
  | "findreplace"
  | "overviews"
  | "more"
  | "areas"
  | "settings"
  | "settingsArea"
  | "vaults"
  | "appearance"
  | "customtheme"
  | "cloudaccounts"
  | "cloudaccount"
  | "accountservice"
  | "cloudconnect"
  | "sync"
  | "vault"
  | "vaultsync"
  | "syncchain"
  | "syncdiag"
  | "securitywizard"
  | "importwizard"
  | "okfconversion"
  | "okfmigration"
  | "imageviewer"
  | "pinentry"
  | "ai"
  | "aihistory";

/** The list above must name exactly the union — in both directions. */
const _navKindsCoverUnion = NAV_KINDS satisfies readonly NavKind[];
type _UnionCoveredByList = Exclude<NavKind, (typeof NAV_KINDS)[number]> extends never ? true : never;
const _unionCovered: _UnionCoveredByList = true;
void _navKindsCoverUnion;
void _unionCovered;

export interface NavEntry {
  kind: NavKind;
  path: string;
  /** Fresh .base entries open with the configure sheet up (E3 mini wizard). */
  configOpen?: boolean;
  /**
   * "sync" entries only (2026-07-13): opens the connect screen in CREATE mode
   * carrying the pre-picked structure template id ("" = empty vault); absent =
   * plain "connect existing vault".
   */
  createTemplateId?: string;
  /**
   * The provider family the user picked in the connect wizard (S0a), carried to
   * "sync" / "pimaccounts" / "mailaccounts" so the destination form binds THAT
   * provider instead of choosing its own default.
   *
   * It used to be dropped here: `CloudConnectScreen` passed `(service, family)`
   * and the router took only `(service)`, so picking Google and tapping
   * "Dateien" landed on a WebDAV form. Absent = the user came in directly (e.g.
   * "Mit Cloud verbinden" on the vault screen) and picks the provider as before.
   */
  family?: CloudProviderFamily;
}

const GLOBAL_KINDS = new Set<NavKind>(["search", "findreplace", "more", "areas", "settings", "settingsArea", "vaults", "appearance", "customtheme", "cloudaccounts", "cloudaccount", "accountservice", "cloudconnect", "sync", "vault", "vaultsync", "syncchain", "syncdiag", "overviews"]);

export const isGlobalKind = (kind: NavKind): boolean => GLOBAL_KINDS.has(kind);

export interface NavState {
  activeTab: TabScreenId;
  stacks: Record<TabScreenId, NavEntry[]>;
  overlay: NavEntry[];
}

export const emptyStacks = (): Record<TabScreenId, NavEntry[]> => ({
  notes: [],
  today: [],
  tasks: [],
  calendar: [],
  mail: [],
  graph: [],
  comments: [],
  journal: [],
  ai: [],
});

export function initialNavState(activeTab: TabScreenId): NavState {
  return { activeTab, stacks: emptyStacks(), overlay: [] };
}

/** Topmost visible entry: the overlay wins over the active tab's stack. */
export function navTop(state: NavState): NavEntry | undefined {
  if (state.overlay.length > 0) return state.overlay[state.overlay.length - 1];
  const stack = state.stacks[state.activeTab];
  return stack[stack.length - 1];
}

/** Current browse target, including a folder reached through the More overlay. */
export function activeFolderPath(state: NavState): string {
  const top = navTop(state);
  return top?.kind === "folder" ? top.path : "";
}

/**
 * Capture stays available at a tab root and in every nested folder.
 *
 * Except in Mail: there the main action is "write a message", and that FAB is
 * the screen's own. Two stacked FABs mean a surface has no main action at all
 * (device report B2, 2026-07-26) — hence the tab id, not just the top entry:
 * a tab ROOT has no entry to look at.
 *
 * The journal is the second such surface (plan Journal, J5): its main action is
 * "write an entry", and the pen is the screen's own.
 */
export function showsCaptureFab(top?: NavEntry, activeTab?: TabScreenId): boolean {
  // The KI screen is a third: its composer sits where the FAB would float.
  if (!top) return activeTab !== "mail" && activeTab !== "journal" && activeTab !== "ai";
  if (top.kind === "mail") return false;
  return top.kind === "folder";
}

/** The journal screen, as a tab root or pushed (from Today, from the areas sheet). */
const isJournal = (top?: NavEntry, activeTab?: TabScreenId): boolean => (top ? top.kind === "journal" : activeTab === "journal");

/**
 * Whether the surface has to reserve the FAB strip at its end. The capture
 * menu is one reason; a database screen is the other — it floats its own "+"
 * in the same corner, and without the reservation the last pinboard card's
 * tag chips sat under it (Sammelplan § 2.17/13). One rule for both, so a new
 * floating button cannot forget the strip again.
 */
export function reservesFabStrip(top?: NavEntry, activeTab?: TabScreenId): boolean {
  // The journal floats its pen where the capture menu would be; the last entry's menu must not sit under it.
  return showsCaptureFab(top, activeTab) || top?.kind === "base" || isJournal(top, activeTab);
}

/**
 * Surfaces whose whole point is an unfinished input. The navigation bar is
 * hidden there, because a tap on it drops the overlay stack (`tapTab`) and the
 * half-written message, the credentials or the passphrase go with it — without
 * a question. The note editor was the only surface that already knew this.
 *
 * Hiding the bar is half the answer; the other half is the leave guard, which
 * asks before a surface with unsaved work is left by ANY route. The guard is
 * what covers surfaces this list cannot name.
 *
 * `securitywizard` joined in S37 and holds the highest stakes of all: its draft
 * carries in-memory keys that are zeroed the moment it is left. It used to be a
 * state inside a settings area — and, for the settings key, a bottom sheet — so
 * the bar sat under it offering five silent ways to destroy it. A wizard is a
 * flow, and a flow is a destination.
 *
 * `cloudconnect` is deliberately absent: it only picks a provider, and leaving
 * it loses nothing. The credentials are entered on the `sync` surface.
 *
 * `pinentry` (plan Befunde 2026-09-24, E17) is the pinboard's "New entry"
 * page. It holds unfinished input — the typed title lives in the page until
 * the entry ends — so the bar hides and a restored session does not reopen
 * it. It needs no leave guard: every way out, the bar included, ends the
 * entry the way closing does, and closing keeps what was typed.
 */
export const INPUT_KINDS = new Set<NavKind>(["note", "mailcompose", "sync", "securitywizard", "importwizard", "okfconversion", "okfmigration", "pinentry"]);

/**
 * Surfaces that hide the bar for the OTHER reason: nothing is lost by leaving
 * them, but they carry their own docked action row and need the height.
 *
 * `mailmsg` (P5) is the case: a message reads like a document, its four
 * actions sit in a docked toolbar at the bottom, and stacking the navigation
 * bar under that toolbar cost the reader two rows of a screen that is already
 * short. Kept separate from INPUT_KINDS on purpose — that set carries a
 * promise about unsaved work, and a set whose members no longer share a reason
 * stops explaining anything.
 */
const IMMERSIVE_KINDS = new Set<NavKind>(["mailmsg"]);

/**
 * The open note, or null. The command registry needs it to gate the
 * note-scoped commands (S16), and the shell must not answer questions about
 * entry kinds itself — that is what the route tables are for.
 */
export function activeNotePath(top?: NavEntry): string | null {
  return top?.kind === "note" ? top.path : null;
}

/**
 * The note a palette command acts on: the open one — or, while the palette
 * (the search surface) is up, the note it was opened OVER.
 *
 * Asking only for the top answered "none" every time the question was put:
 * the palette is itself the top while it lists commands, so rename,
 * reading/editing and export were never listed on the phone (found 2026-10-06,
 * when the remaining note commands joined them).
 */
export function commandNotePath(state: NavState): string | null {
  const top = navTop(state);
  return activeNotePath(top?.kind === "search" ? navTop(popTop(state)) : top);
}

/**
 * A focused setup runs without the bar: the connect assistant, and the form
 * screens of a connect run while services are still queued. The assistant's
 * last step ends in the button that signs in, and on a long sign-in form that
 * button sat under the bar until the page was scrolled (settings plan
 * 2026-10-29, leftover of P5) - without the bar it stays reachable, as in the
 * security wizards.
 */
export function isFocusedSetup(top: NavEntry | undefined, runPending: boolean): boolean {
  if (top?.kind === "cloudconnect") return true;
  return runPending && ["sync", "pimaccounts", "mailaccounts"].includes(top?.kind ?? "");
}

export function hidesTabBar(top?: NavEntry): boolean {
  return !!top && (INPUT_KINDS.has(top.kind) || IMMERSIVE_KINDS.has(top.kind));
}

/**
 * Push a screen. Global kinds always go to the overlay; content pushed while
 * an overlay is open stays in the overlay (back returns to the search/More
 * screen it came from); plain content goes to the active tab's stack.
 */
export function pushEntry(state: NavState, entry: NavEntry): NavState {
  if (isGlobalKind(entry.kind) || state.overlay.length > 0) {
    return { ...state, overlay: [...state.overlay, entry] };
  }
  return {
    ...state,
    stacks: {
      ...state.stacks,
      [state.activeTab]: [...state.stacks[state.activeTab], entry],
    },
  };
}

/**
 * Replace the topmost entry: a step FORWARD that drops the screen it came from.
 * A chooser hands over to the thing it chose, so back skips the chooser.
 *
 * It exists because pop-then-push is not the same thing, and looked identical
 * until it was tried on a device (#47). The shell's `pop` asks about unsaved
 * input first, so it lands a microtask later than a `push` written on the next
 * line: the push opened the target, and the late pop removed it again. Tapping
 * "Files", "Calendar" or "Mail" in the connect wizard did nothing at all, on
 * both platforms, because the two operations are not simultaneous.
 *
 * No leave question here, deliberately: a chooser has nothing to discard, and
 * the surface being replaced is the one the user just acted on.
 */
export function replaceTop(state: NavState, entry: NavEntry): NavState {
  if (state.overlay.length > 0) {
    return { ...state, overlay: [...state.overlay.slice(0, -1), entry] };
  }
  const stack = state.stacks[state.activeTab];
  // Nothing to replace at a tab root, and a global kind belongs in the overlay
  // either way — pushEntry knows both rules.
  if (stack.length === 0 || isGlobalKind(entry.kind)) return pushEntry(state, entry);
  return {
    ...state,
    stacks: { ...state.stacks, [state.activeTab]: [...stack.slice(0, -1), entry] },
  };
}

/** Pop the topmost entry (overlay before the active tab's stack). */
export function popTop(state: NavState): NavState {
  if (state.overlay.length > 0) return { ...state, overlay: state.overlay.slice(0, -1) };
  const stack = state.stacks[state.activeTab];
  if (stack.length === 0) return state;
  return {
    ...state,
    stacks: { ...state.stacks, [state.activeTab]: stack.slice(0, -1) },
  };
}

/** The kinds whose `path` is a file or folder of the vault. */
const VAULT_PATH_KINDS = new Set<NavKind>(["folder", "note", "base", "imageviewer"]);

/**
 * The navigation without what a deletion took (review 18.11.): an entry of a
 * deleted file, and of anything under a deleted folder, in every stack and
 * the overlay — as the desktop closes the tabs under a deleted path
 * (`closeTabsByPrefix`). Before, going back after deleting a folder landed on
 * its notes' "not found" screens one by one.
 */
export function withoutDeleted(state: NavState, deleted: ReadonlyArray<{ path: string; isFolder?: boolean }>): NavState {
  if (deleted.length === 0) return state;
  const gone = (entry: NavEntry) =>
    VAULT_PATH_KINDS.has(entry.kind) &&
    deleted.some((d) => entry.path === d.path || (d.isFolder === true && entry.path.startsWith(`${d.path}/`)));
  let changed = false;
  const keep = (entries: NavEntry[]) => {
    const kept = entries.filter((entry) => !gone(entry));
    if (kept.length !== entries.length) changed = true;
    return kept;
  };
  const stacks = Object.fromEntries(Object.entries(state.stacks).map(([tab, entries]) => [tab, keep(entries)])) as NavState["stacks"];
  const overlay = keep(state.overlay);
  return changed ? { ...state, stacks, overlay } : state;
}

/**
 * Bottom-bar tap: dismisses the overlay and lands on the tab's ROOT — whether
 * that tab was already active or not.
 *
 * It used to keep the other tab's stack, on the platform convention that a tab
 * remembers where you were in it. On a phone with a Home tab that reads as a
 * fault (Gesamtplan § 3.7): stand in a folder, tap Kalender, tap Home — and
 * Home is the folder again, because Home never meant "the tab's start", only
 * "the tab". A tap on the bar is the one gesture that is unambiguously "take
 * me there", so it takes you there. Going BACK still returns to where you
 * were; that is what the back gesture is for.
 */
export function tapTab(state: NavState, id: TabScreenId): NavState {
  return { ...state, overlay: [], activeTab: id, stacks: { ...state.stacks, [id]: [] } };
}

/**
 * Keeps the active tab inside the bar. Shrinking the bar (or reordering it) can
 * push the current tab out; without this the bar would show no selection at all
 * and the user would be looking at a screen they cannot navigate back to.
 */
export function ensureVisibleTab(state: NavState, visible: TabScreenId[]): NavState {
  if (visible.length === 0 || visible.includes(state.activeTab)) return state;
  return { ...state, activeTab: visible[0] };
}

/** Android back: overlay first, then the tab stack, else minimize the app. */
export function backStep(state: NavState): { next: NavState; minimize: boolean } {
  if (state.overlay.length > 0 || state.stacks[state.activeTab].length > 0) {
    return { next: popTop(state), minimize: false };
  }
  return { next: state, minimize: true };
}

/**
 * ＋ capture: with an overlay open the note opens on top of it (back returns
 * there); otherwise it lands in the notes tab when the bar carries one, else
 * in the active tab.
 */
export function pushCapturedNote(
  state: NavState,
  slots: TabScreenId[],
  path: string,
): NavState {
  const entry: NavEntry = { kind: "note", path };
  if (state.overlay.length > 0) return pushEntry(state, entry);
  const tab = slots.includes("notes") ? "notes" : state.activeTab;
  return pushEntry({ ...state, activeTab: tab }, entry);
}

/**
 * Pool-screen id -> pushable stack entry.
 *
 * The counterpart to TAB_POOL: that one says what an area IS, this one says
 * how to reach it when it is not a tab. Both are the pool's vocabulary, so
 * they belong to the same module — a shell that has to know how to build a
 * `mail` entry is a shell that knows one area too many.
 */
export const SCREEN_ENTRY: Record<TabScreenId, NavEntry> = {
  notes: { kind: "folder", path: "" },
  today: { kind: "today", path: "" },
  tasks: { kind: "tasks", path: "" },
  calendar: { kind: "pimcalendar", path: "" },
  mail: { kind: "mail", path: "" },
  graph: { kind: "graphmap", path: "" },
  comments: { kind: "comments", path: "" },
  journal: { kind: "journal", path: "" },
  ai: { kind: "ai", path: "" },
};

/**
 * The calendar as a pushed entry — at an appointment, when a tapped reminder
 * names one. It stands beside SCREEN_ENTRY for the same reason: how an area is
 * reached is the pool's vocabulary. The shell used to build this entry itself
 * and spelled the path as JSON while doing so, with the reader two modules
 * away (services/calendarFocus.ts).
 */
export function calendarEntry(focus?: CalendarFocus): NavEntry {
  return { kind: "pimcalendar", path: calendarFocusPath(focus) };
}

/**
 * The area on screen, as the areas sheet marks it (finding 2026-09-24, E20).
 *
 * An area outside the bar is PUSHED onto the tab it was opened from, so
 * `activeTab` still names that tab while the graph or the journal fills the
 * screen. The sheet is a list of places, and its current row has to be where
 * the person is: the nearest area screen from the top (overlay first, a note
 * opened from the graph is still "in the graph"), else the tab itself.
 */
export function currentArea(state: NavState): TabScreenId {
  const layers = [...state.stacks[state.activeTab], ...state.overlay];
  const areas = Object.keys(SCREEN_ENTRY) as TabScreenId[];
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const { kind, path } = layers[i]!;
    if (path) continue;
    const area = areas.find((id) => SCREEN_ENTRY[id].kind === kind);
    if (area) return area;
  }
  return state.activeTab;
}

/**
 * What the navigation bar lights (finding X9, review 2026-11-10).
 *
 * The bar lit `activeTab`, and an area opened from the areas sheet is pushed
 * onto that tab — so Mail, the graph, the journal, the AI and the databases
 * all stood under a lit "Home". The bar now answers with the same place the
 * areas sheet marks: the area on screen. In the bar it is that tab; outside
 * it the bar's last entry, "Areas", is the way back there and is lit instead.
 * An overlay that is no area (the settings) lights nothing, as before.
 */
export function barMark(state: NavState, shown: readonly TabScreenId[]): { tab: TabScreenId | null; areas: boolean } {
  const kinds = new Set(Object.values(SCREEN_ENTRY).map((entry) => entry.kind));
  if (state.overlay.length > 0 && !state.overlay.some((entry) => !entry.path && kinds.has(entry.kind))) {
    return { tab: null, areas: false };
  }
  const area = currentArea(state);
  return shown.includes(area) ? { tab: area, areas: false } : { tab: null, areas: true };
}

/** A place the long press on Back can jump to (F6): what it shows, and the state after the jump. */
export interface BackStop {
  /** The entry the jump lands on; null for the root of the active tab. */
  entry: NavEntry | null;
  next: NavState;
}

/**
 * The places behind the current screen, for the long press on Back (F6,
 * S7): the root of the active tab first, then the screens below the current
 * one, newest first, at most `limit` of them. Jumping drops everything above
 * the chosen place - the same as pressing Back that many times. Empty on a
 * tab root, where there is nothing to go back to.
 */
export function backStops(state: NavState, limit = 8): BackStop[] {
  const stack = state.stacks[state.activeTab];
  const layers = stack.length + state.overlay.length;
  if (layers === 0) return [];
  const stops: BackStop[] = [];
  // Below the current screen, newest first: the overlay floats above the stack.
  for (let i = layers - 2; i >= 0 && stops.length < limit; i -= 1) {
    if (i >= stack.length) {
      const o = i - stack.length;
      stops.push({ entry: state.overlay[o]!, next: { ...state, overlay: state.overlay.slice(0, o + 1) } });
    } else {
      stops.push({
        entry: stack[i]!,
        next: { ...state, overlay: [], stacks: { ...state.stacks, [state.activeTab]: stack.slice(0, i + 1) } },
      });
    }
  }
  const root: BackStop = { entry: null, next: { ...state, overlay: [], stacks: { ...state.stacks, [state.activeTab]: [] } } };
  return [root, ...stops];
}
