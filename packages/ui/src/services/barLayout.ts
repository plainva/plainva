import {
  Bookmark,
  CalendarDays,
  Clock,
  Command,
  Database,
  FilePlus,
  Folder,
  FolderPlus,
  Hash,
  Home,
  Lightbulb,
  Link as LinkIcon,
  List,
  ListChecks,
  Mail,
  MessageSquare,
  NotebookPen,
  NotebookText,
  Search,
  SlidersHorizontal,
  Sparkles,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { getPlatformServices } from "../platform/services";
import { DAILY_NOTE_ICON, TODAY_ICON } from "../lib/dayIcons";
import {
  resolveAreaOrder,
  sanitizeAreaOrder,
  sameAreaOrder,
  type AreaOrder,
  type AreaOrderSpec,
} from "../lib/orderedAreas";

/** The settings store, through the platform registry (ADR 0011) — this module
 *  is shared, so it must not know which shell it runs in. */
const getSettingsStore = () => getPlatformServices().loadSettings();

/**
 * What each bar carries and in which order — the action rail, both sidebars.
 *
 * Storage follows plan § 3: the value lives PER VAULT so it travels through the
 * settings profile, with a global default underneath. A vault without its own
 * value inherits, which means changing the default reaches every vault that was
 * never adapted; only a deliberate change inside a vault writes a vault value.
 * "Reset to default" therefore deletes rather than writes.
 */

export type BarId = "ribbon" | "leftTabs" | "leftSections" | "rightSections" | "mobileBar";

/** Every action the rail's TOP group can carry. The bottom group (help,
 *  settings) is fixed and deliberately outside this model — that is what makes
 *  E3 structural instead of a runtime check. */
/* Order since 2026-09-22 (E20): make and find first, then the daily
 * places, then the two overviews. Three of the twelve start BEHIND the
 * line — two more "New …" buttons beside the one that already opens a
 * menu, and the daily note, which the journal now carries at its head.
 * Nine visible instead of twelve, and every one of the three stays in the
 * ＋ menu, the palette and on its shortcut. New installations only: an
 * arrangement somebody made is never overwritten. */
/* "today" (plan C5) stands before the journal: the day surface first, the
 * stream of all days after it — the phone's bar has the same order. It is
 * introduced like the AI button: the way into a new surface. */
export const RIBBON_AREA_IDS = ["new", "open", "palette", "ai", "today", "journal", "tasks", "calendar", "mail", "graph", "comments", "newFolder", "newBase", "daily"] as const;
export const LEFT_TAB_IDS = ["files", "tags", "databases"] as const;
export const LEFT_SECTION_IDS = ["recents", "bookmarks"] as const;
/** `journal` follows `calendar`: it is the calendar's day written out, and it
 *  used to hang INSIDE the calendar section with no head of its own, so it
 *  could neither be collapsed nor hidden (finding 2026-09-22). */
export const RIGHT_SECTION_IDS = ["calendar", "journal", "outline", "graph", "databases", "backlinks", "related", "hints", "properties", "ai"] as const;
/**
 * The phone's navigation bar (redesign E2). It carries WORK surfaces only —
 * tags, bookmarks and databases moved into the navigator in S9, because they
 * answer "what do I have", which is the left sidebar's question.
 *
 * "Areas" is NOT in this list. It is the bar's fixed last entry, the way to
 * everything outside it, and it sits outside the model for the same reason the
 * rail's Help and Settings do: a way back that a user can hide is not a way
 * back. Material allows 3–5 destinations, so with that fixed entry the
 * configurable part is 2–4 — four by default, which is the picture the mockup
 * shows (Notes · Today · Tasks · Calendar · Areas).
 */
/* Order since 2026-09-22: the four the bar shows by default stay first —
 * changing someone's bar is the more intrusive half of E12 — and the rest
 * follows how often it is reached for. The journal takes the first place
 * outside the bar, so it heads the second group of the areas sheet; mail
 * goes last, because it hangs on an account many vaults never connect. */
/* "ai" (plan KI-Harness P1a) is the ninth, last and outside the bar by default:
 * a surface that exists only while the per-device AI switch is on. */
export const MOBILE_BAR_IDS = ["notes", "today", "tasks", "calendar", "journal", "graph", "comments", "mail", "ai"] as const;

export interface BarAreaDef {
  id: string;
  /** i18n key of the name shown in settings and in the right-click menu. */
  labelKey: string;
  /**
   * The glyph the surface itself shows. It lives HERE and not in each bar, so
   * the settings list can be read against the interface — a row without its
   * icon is a row the eye has to translate back to a button.
   */
  icon: LucideIcon;
}

export interface BarDef {
  id: BarId;
  titleKey: string;
  /**
   * The visible line under the bar's title — only where it says something the
   * list does not: why an entry is fixed (settings plan 2026-10-29, 3.7).
   */
  descriptionKey?: string;
  /** Which bar this is, behind the info button at its title. */
  infoKey?: string;
  spec: AreaOrderSpec;
  areas: BarAreaDef[];
}

/** Labels reuse the keys the surfaces already use — no second vocabulary. */
export const BAR_DEFS: BarDef[] = [
  {
    id: "ribbon",
    titleKey: "bars.ribbon",
    infoKey: "bars.ribbonDesc",
    // Ten, of which the AI button (fourth, beside the palette — Ctrl+J and
    // Ctrl+P are siblings) only appears while the per-device AI switch is on:
    // the nine visible buttons of 2026-09-22 stay what a rail without AI shows.
    // Eleven since "today" (plan C5): the three behind the line stay behind it.
    spec: { known: RIBBON_AREA_IDS, defaultVisibleCount: 11 },
    areas: [
      { id: "new", labelKey: "common.newNote", icon: FilePlus },
      { id: "open", labelKey: "editor.openFile", icon: Search },
      { id: "palette", labelKey: "palette.title", icon: Command },
      { id: "ai", labelKey: "ai.ask", icon: Sparkles },
      { id: "today", labelKey: "today.open", icon: TODAY_ICON },
      { id: "journal", labelKey: "journal.open", icon: NotebookText },
      { id: "tasks", labelKey: "tasks.openTasks", icon: ListChecks },
      // ONE source for this glyph: the rail used to render CalendarDays here
      // while this table claimed CalendarRange, so the settings page showed a
      // different button than the rail did (finding 2026-09-22).
      { id: "calendar", labelKey: "pim.openCalendar", icon: CalendarDays },
      { id: "mail", labelKey: "mail.openMail", icon: Mail },
      { id: "graph", labelKey: "graph.open", icon: Waypoints },
      { id: "comments", labelKey: "comments.commentOverview", icon: MessageSquare },
      { id: "newFolder", labelKey: "sidebar.newFolder", icon: FolderPlus },
      { id: "newBase", labelKey: "sidebar.newBase", icon: Database },
      { id: "daily", labelKey: "sidebar.newDaily", icon: DAILY_NOTE_ICON },
    ],
  },
  {
    id: "leftTabs",
    titleKey: "bars.leftTabs",
    descriptionKey: "bars.leftTabsDesc",
    spec: { known: LEFT_TAB_IDS, alwaysVisible: ["files"], defaultVisibleCount: LEFT_TAB_IDS.length },
    areas: [
      { id: "files", labelKey: "sidebar.files", icon: Folder },
      { id: "tags", labelKey: "sidebar.tags", icon: Hash },
      { id: "databases", labelKey: "sidebar.databases", icon: Database },
    ],
  },
  {
    id: "leftSections",
    titleKey: "bars.leftSections",
    spec: { known: LEFT_SECTION_IDS, defaultVisibleCount: LEFT_SECTION_IDS.length },
    areas: [
      { id: "recents", labelKey: "sidebar.recent", icon: Clock },
      { id: "bookmarks", labelKey: "sidebar.bookmarks", icon: Bookmark },
    ],
  },
  {
    id: "rightSections",
    titleKey: "bars.rightSections",
    spec: { known: RIGHT_SECTION_IDS, defaultVisibleCount: RIGHT_SECTION_IDS.length },
    areas: [
      { id: "calendar", labelKey: "rightPanel.calendar", icon: CalendarDays },
      { id: "journal", labelKey: "rightPanel.journal", icon: NotebookPen },
      { id: "outline", labelKey: "rightPanel.outline", icon: List },
      { id: "graph", labelKey: "rightPanel.graph", icon: Waypoints },
      { id: "databases", labelKey: "rightPanel.databases", icon: Database },
      { id: "backlinks", labelKey: "rightPanel.backlinks", icon: LinkIcon },
      { id: "related", labelKey: "rightPanel.related", icon: Search },
      { id: "hints", labelKey: "rightPanel.hints", icon: Lightbulb },
      { id: "properties", labelKey: "rightPanel.properties", icon: SlidersHorizontal },
      { id: "ai", labelKey: "ai.title", icon: Sparkles },
    ],
  },
  {
    id: "mobileBar",
    titleKey: "bars.mobileBar",
    descriptionKey: "bars.mobileBarHint",
    infoKey: "bars.mobileBarDesc",
    // Notes is pinned: it is the navigator, and hiding it would leave the
    // phone without a way to its own files.
    spec: { known: MOBILE_BAR_IDS, alwaysVisible: ["notes"], minVisible: 2, maxVisible: 4, defaultVisibleCount: 4 },
    areas: [
      { id: "notes", labelKey: "mobile.tabHome", icon: Home },
      { id: "today", labelKey: "mobile.tabToday", icon: TODAY_ICON },
      { id: "tasks", labelKey: "tasks.title", icon: ListChecks },
      { id: "calendar", labelKey: "mobile.tabCalendar", icon: CalendarDays },
      { id: "journal", labelKey: "journal.title", icon: NotebookText },
      { id: "graph", labelKey: "rightPanel.graph", icon: Waypoints },
      { id: "comments", labelKey: "comments.commentOverview", icon: MessageSquare },
      { id: "mail", labelKey: "mail.title", icon: Mail },
      { id: "ai", labelKey: "ai.title", icon: Sparkles },
    ],
  },
];

export function barDef(bar: BarId): BarDef {
  const def = BAR_DEFS.find((b) => b.id === bar);
  if (!def) throw new Error(`unknown bar: ${bar}`);
  return def;
}

// Key shape mirrors settingsProfile.ts. The per-vault key is what the sync
// profile picks up; the default key is global and deliberately NOT synced —
// it is the fallback a fresh vault inherits, not a shared setting.
const b64 = (p: string) => btoa(unescape(encodeURIComponent(p)));
export const barLayoutKey = (bar: BarId, vaultPath: string) => `barLayout_${bar}_${b64(vaultPath)}`;
export const barLayoutDefaultKey = (bar: BarId) => `barLayoutDefault_${bar}`;

/** Fired after any change so open surfaces re-read without a restart. */
export const BAR_LAYOUT_CHANGED_EVENT = "plainva-bar-layout-changed";
/**
 * "Customize bars…" — jumps into the settings area from a bar's context menu.
 * Reuses the established settings deep-link rather than adding a second
 * channel that would have to be wired and kept alive separately.
 */
export function openBarSettings(): void {
  window.dispatchEvent(new CustomEvent("plainva-open-sync-settings", { detail: { area: "bars" } }));
}

/**
 * `source` is the surface that caused the change. A surface ignores its own
 * event: it already holds the new value, and re-reading it would be a needless
 * round-trip through the store on every single move.
 */
function announce(bar: BarId, source?: string) {
  window.dispatchEvent(new CustomEvent(BAR_LAYOUT_CHANGED_EVENT, { detail: { bar, source } }));
}

export async function loadBarLayout(bar: BarId, vaultPath: string | null): Promise<AreaOrder> {
  const def = barDef(bar);
  try {
    const store = await getSettingsStore();
    const globalDefault = await store.get<unknown>(barLayoutDefaultKey(bar));
    const own = vaultPath ? await store.get<unknown>(barLayoutKey(bar, vaultPath)) : undefined;
    return resolveAreaOrder(own, globalDefault, def.spec);
  } catch {
    return sanitizeAreaOrder(undefined, def.spec);
  }
}

/** True while the vault follows the global default (nothing of its own stored). */
export async function barLayoutIsInherited(bar: BarId, vaultPath: string | null): Promise<boolean> {
  if (!vaultPath) return true;
  try {
    const store = await getSettingsStore();
    return (await store.get<unknown>(barLayoutKey(bar, vaultPath))) === undefined;
  } catch {
    return true;
  }
}

/** A deliberate change in this vault — from here on the vault value wins. */
export async function saveBarLayout(bar: BarId, vaultPath: string | null, value: AreaOrder, source?: string): Promise<void> {
  if (!vaultPath) return;
  const def = barDef(bar);
  const store = await getSettingsStore();
  const next = sanitizeAreaOrder(value, def.spec);
  const current = await store.get<unknown>(barLayoutKey(bar, vaultPath));
  if (current !== undefined && sameAreaOrder(sanitizeAreaOrder(current, def.spec), next)) return;
  await store.set(barLayoutKey(bar, vaultPath), next);
  await noteSeen(store, bar, barLayoutKey(bar, vaultPath), next);
  await store.save();
  announce(bar, source);
}

/** Drops the vault value so the vault inherits the global default again. */
export async function resetBarLayout(bar: BarId, vaultPath: string | null): Promise<void> {
  if (!vaultPath) return;
  const store = await getSettingsStore();
  await store.delete(barLayoutKey(bar, vaultPath));
  // From here on this device shows the default: that is what it saw last for the vault (c5 review, round 3, rule 2).
  await noteSeen(store, bar, barLayoutKey(bar, vaultPath), resolveAreaOrder(undefined, await store.get<unknown>(barLayoutDefaultKey(bar)), barDef(bar).spec));
  await store.save();
  announce(bar);
}

/** Lifts the current arrangement into the global default for new vaults. */
export async function saveBarLayoutAsDefault(bar: BarId, value: AreaOrder): Promise<void> {
  const def = barDef(bar);
  const store = await getSettingsStore();
  const next = sanitizeAreaOrder(value, def.spec);
  await store.set(barLayoutDefaultKey(bar), next);
  await noteSeen(store, bar, barLayoutDefaultKey(bar), next);
  await store.save();
  announce(bar);
}

/** Every bar at once — the settings page loads them together. */
export async function loadAllBarLayouts(vaultPath: string | null): Promise<Record<BarId, AreaOrder>> {
  const entries = await Promise.all(BAR_DEFS.map(async (d) => [d.id, await loadBarLayout(d.id, vaultPath)] as const));
  return Object.fromEntries(entries) as Record<BarId, AreaOrder>;
}

// --- Migration of the three places that carried an arrangement before ---------
//
// The rail's order lived in the settings store under "ribbonOrder" (global),
// the right sidebar's in localStorage under one app-wide key, and the left
// sections' in localStorage PER VAULT. All three become bar layouts here.
//
// Global values become the global DEFAULT, not a vault value: the user arranged
// them before per-vault existed, so the arrangement they know should follow them
// into every vault — and stay adaptable per vault afterwards. The per-vault one
// becomes a vault value, because that is what it already was.
//
// Migration writes only where nothing is stored yet, so it can run on every
// start without ever overwriting a deliberate choice.

const LEGACY_RIBBON_KEY = "ribbonOrder";
const LEGACY_RIGHT_KEY = "plainva-right-panels-order";
const legacyLeftKey = (vaultPath: string) => `plainva-left-sections-${vaultPath}-order`;

function readLegacyArray(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : undefined;
  } catch {
    return undefined;
  }
}

export async function migrateLegacyBarLayouts(vaultPath: string | null): Promise<void> {
  let store;
  try {
    store = await getSettingsStore();
  } catch {
    return;
  }
  let touched = false;

  const seedDefault = async (bar: BarId, order: string[] | undefined) => {
    if (!order || order.length === 0) return;
    if ((await store.get<unknown>(barLayoutDefaultKey(bar))) !== undefined) return;
    const def = barDef(bar);
    await store.set(barLayoutDefaultKey(bar), sanitizeAreaOrder({ order, visibleCount: def.spec.known.length }, def.spec));
    touched = true;
  };

  // The rail: only the top group ever moved; the bottom one was never sortable.
  const legacyRibbon = await store.get<{ top?: unknown }>(LEGACY_RIBBON_KEY);
  const top = Array.isArray(legacyRibbon?.top)
    ? (legacyRibbon.top as unknown[]).filter((v): v is string => typeof v === "string")
    : undefined;
  await seedDefault("ribbon", top);

  try {
    await seedDefault("rightSections", readLegacyArray(localStorage.getItem(LEGACY_RIGHT_KEY)));

    if (vaultPath) {
      const legacyLeft = readLegacyArray(localStorage.getItem(legacyLeftKey(vaultPath)));
      if (legacyLeft && legacyLeft.length > 0 && (await store.get<unknown>(barLayoutKey("leftSections", vaultPath))) === undefined) {
        const def = barDef("leftSections");
        await store.set(
          barLayoutKey("leftSections", vaultPath),
          sanitizeAreaOrder({ order: legacyLeft, visibleCount: def.spec.known.length }, def.spec),
        );
        touched = true;
      }
    }
  } catch {
    // localStorage unavailable (never in the app, but keep the store part working)
  }

  // An action added by an APP UPDATE has to arrive where it belongs (adoptNewBarAreas).
  touched = (await adoptInStore(store, vaultPath)) || touched;

  if (touched) {
    await store.save();
    for (const def of BAR_DEFS) announce(def.id);
  }
}

type BarStore = Awaited<ReturnType<typeof getSettingsStore>>;

/**
 * Where new actions go: new area id -> the id it should follow. Order matters
 * where one new id follows another ("journal" after "comments", which may itself be new).
 */
const ADOPTIONS: { bar: BarId; after: Record<string, string>; introduce?: readonly string[] }[] = [
  // The AI button (plan KI-Harness P1a) beside the palette — Ctrl+J beside Ctrl+P — and introduced (Befunde 06.11., B1, E3).
  // "Today" (plan C5) before the journal, after the AI button — introduced, so an arrangement made before it shows it once.
  { bar: "ribbon", after: { newFolder: "new", newBase: "newFolder", comments: "mail", journal: "comments", ai: "palette", today: "ai" }, introduce: ["ai", "today"] },
  // The AI dock (plan KI-Harness §19.1, dress B) closes the column; it shows only while the AI is on.
  // Related notes (P2b-4) follow the backlinks: what is linked, then what is close and not yet linked.
  { bar: "rightSections", after: { journal: "calendar", ai: "properties", related: "backlinks" } },
];

/** Which introduced ids each stored arrangement has been given — on this device, by the arrangement's key. */
const INTRODUCED_KEY = "barLayoutIntroduced";
/** The arrangement this device last saw, by key — what an older device's rewrite is measured against. */
const SEEN_KEY = "barLayoutSeen";

type Seen = { order: string[]; visibleCount: number };

async function readSeen(store: BarStore): Promise<Record<string, Seen>> {
  const raw = await store.get<unknown>(SEEN_KEY);
  const seen: Record<string, Seen> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const v = value as { order?: unknown; visibleCount?: unknown } | null;
      if (v && Array.isArray(v.order) && typeof v.visibleCount === "number") seen[key] = { order: v.order.filter((x): x is string => typeof x === "string"), visibleCount: v.visibleCount };
    }
  }
  return seen;
}

const sameSeen = (a: Seen | undefined, b: Seen) => !!a && a.visibleCount === b.visibleCount && a.order.join("\u0000") === b.order.join("\u0000");

/**
 * What this device last saw of a bar is always its last state ON this device (c5 review, round 3, rule 2): every way
 * that changes a bar here — saving, resetting, saving as the default, the import and the start — notes it, so an
 * older device's rewrite is always measured against what the user last had, not against the last start.
 */
async function noteSeen(store: BarStore, bar: BarId, key: string, value: AreaOrder): Promise<void> {
  if (!ADOPTIONS.some((a) => a.bar === bar)) return;
  const seen = await readSeen(store);
  const next: Seen = { order: [...value.order], visibleCount: value.visibleCount };
  if (sameSeen(seen[key], next)) return;
  seen[key] = next;
  await store.set(SEEN_KEY, seen);
}

/**
 * An arrangement an older device wrote back, merged with what this device last saw (c5 review, round 3, rule 2) —
 * three ways, with the base being what the older device would have written had its user changed nothing: what this
 * device saw, without the ids the older one does not know, and with the same number of visible areas (its sanitize
 * keeps the number, so the areas behind them slide forward).
 *  - Every id the older device did not change (its state there is the base's) keeps the state it had here; an id
 *    the older device's user did show or hide keeps that choice.
 *  - A lost id comes back with the state it had here, next to the neighbours it had here.
 *  - The order is the older device's — the one this device had where that device left it alone, its user's where
 *    they reordered — and each lost id goes after its nearest earlier neighbour from here.
 * Visible areas come first, then the hidden ones; the number of visible areas follows.
 */
export function mergeOlderRewrite(written: AreaOrder, seen: Seen, lost: readonly string[]): AreaOrder {
  const base = seen.order.filter((id) => !lost.includes(id));
  const baseCount = Math.min(seen.visibleCount, base.length);
  const inSeen = (id: string) => seen.order.includes(id);
  const shownSeen = (id: string) => seen.order.indexOf(id) < seen.visibleCount && inSeen(id);
  const shownBase = (id: string) => base.indexOf(id) >= 0 && base.indexOf(id) < baseCount;
  const shownWritten = (id: string) => written.order.indexOf(id) < written.visibleCount;
  const state = new Map<string, boolean>();
  for (const id of written.order) {
    const untouched = base.includes(id) && shownWritten(id) === shownBase(id);
    state.set(id, untouched ? shownSeen(id) : shownWritten(id));
  }
  for (const id of lost) state.set(id, shownSeen(id));
  // The order is the written one — the older device's, with its user's moves — and each lost id goes after its
  // nearest earlier neighbour from here. Where that device left the order alone this is exactly the order this
  // device had (the written order is the seen one without the lost ids).
  const order = [...written.order];
  for (const id of seen.order.filter((x) => lost.includes(x))) {
    const from = seen.order.indexOf(id);
    let before = -1;
    for (let i = from - 1; i >= 0 && before < 0; i--) before = order.indexOf(seen.order[i]!);
    order.splice(before + 1, 0, id);
  }
  const visible = order.filter((id) => state.get(id));
  return { order: [...visible, ...order.filter((id) => !state.get(id))], visibleCount: visible.length };
}

/**
 * Brings the actions an APP UPDATE added into every stored arrangement — at
 * start and after every settings sync, which may bring an arrangement from a
 * device that never knew them. Stored arrangements are {order, visibleCount},
 * and `sanitizeAreaOrder` appends ids the store does not know at the END, below
 * the visible run: the action would exist but be hidden, and the update would
 * look like it did nothing.
 *
 * An ordinary new action goes after the area it belongs next to and is visible
 * exactly when that neighbour is; from then on the id IS in the stored order,
 * and a user who hides it keeps it hidden.
 *
 * An INTRODUCED action is the way into a feature (the AI button, Befunde
 * 06.11., B1, E3; "Today", plan C5). Visible stays visible and hidden stays
 * hidden (c5 review, round 2):
 *  - an arrangement that names it keeps it as it stands, visible or not — on a
 *    device without a protocol too;
 *  - an arrangement that does not name it, on a device that never introduced
 *    it, comes from before it and gets it visible, after its neighbour where
 *    that is visible, else at the end of the visible part;
 *  - an arrangement that LOST it after this device saw it — a device on an older
 *    version rewrote it through the settings sync without knowing the id, and
 *    kept its number of visible areas — gets it back where this device last saw
 *    it, visible or hidden as it was, and keeps the number: so the area that
 *    slid into the visible part in its place goes back behind the line.
 */
export async function adoptNewBarAreas(vaultPath: string | null): Promise<void> {
  let store: BarStore;
  try {
    store = await getSettingsStore();
  } catch {
    return;
  }
  if (await adoptInStore(store, vaultPath)) {
    await store.save();
    for (const def of BAR_DEFS) announce(def.id);
  }
}

async function adoptInStore(store: BarStore, vaultPath: string | null): Promise<boolean> {
  const rawProtocol = await store.get<unknown>(INTRODUCED_KEY);
  const protocol: Record<string, string[]> = {};
  if (rawProtocol && typeof rawProtocol === "object" && !Array.isArray(rawProtocol)) {
    for (const [key, ids] of Object.entries(rawProtocol as Record<string, unknown>)) {
      if (Array.isArray(ids)) protocol[key] = ids.filter((v): v is string => typeof v === "string");
    }
  }
  const seen = await readSeen(store);
  let protocolChanged = false;
  let seenChanged = false;
  let changed = false;
  for (const adoption of ADOPTIONS) {
    const def = barDef(adoption.bar);
    const keys = [barLayoutDefaultKey(adoption.bar), ...(vaultPath ? [barLayoutKey(adoption.bar, vaultPath)] : [])];
    for (const key of keys) {
      const raw = await store.get<unknown>(key);
      const record = (id: string) => {
        const ids = protocol[key] ?? [];
        if (ids.includes(id)) return;
        protocol[key] = [...ids, id];
        protocolChanged = true;
      };
      const stored = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Partial<AreaOrder>) : {};
      const order = Array.isArray(stored.order) ? stored.order.filter((v): v is string => typeof v === "string") : [];
      if (raw === undefined || order.length === 0) {
        // Nothing stored: the spec default already shows it — that is its introduction.
        for (const id of adoption.introduce ?? []) record(id);
        // What this device shows for the key is what it saw (rule 2): the default it inherits, or the spec's.
        const shown = key === barLayoutDefaultKey(adoption.bar) ? sanitizeAreaOrder(undefined, def.spec) : resolveAreaOrder(undefined, await store.get<unknown>(barLayoutDefaultKey(adoption.bar)), def.spec);
        if (!sameSeen(seen[key], shown)) {
          seen[key] = { order: [...shown.order], visibleCount: shown.visibleCount };
          seenChanged = true;
        }
        continue;
      }
      let count = typeof stored.visibleCount === "number" ? stored.visibleCount : order.length;
      let dirty = false;
      const lastSeen = seen[key];
      const known = def.spec.known as readonly string[];
      if (lastSeen) {
        // Ids this device saw in the arrangement and an older device dropped (its sanitize does not know them): merged
        // three ways against what this device last saw (c5 review, round 3, rule 2) — for every id, not only the
        // introduced ones.
        const lost = lastSeen.order.filter((id) => known.includes(id) && !order.includes(id));
        if (lost.length > 0) {
          const merged = mergeOlderRewrite({ order, visibleCount: Math.min(count, order.length) }, lastSeen, lost);
          order.splice(0, order.length, ...merged.order);
          count = merged.visibleCount;
          dirty = true;
        }
      } else {
        // No arrangement seen on this device (a protocol from before it kept them): an introduced id the protocol
        // names and the arrangement lost goes behind the line, as hidden.
        const lost = (adoption.introduce ?? []).filter((id) => !order.includes(id) && (protocol[key] ?? []).includes(id));
        for (const id of lost) order.push(id);
        if (lost.length > 0) dirty = true;
      }
      for (const [id, predecessor] of Object.entries(adoption.after)) {
        const introduce = adoption.introduce?.includes(id) ?? false;
        const at = order.indexOf(id);
        if (introduce) {
          // Named in the arrangement: it stays as it stands, visible or hidden.
          if (at >= 0) {
            record(id);
            continue;
          }
          // Never introduced on this device and not named: the arrangement comes from before it.
          const before = order.indexOf(predecessor);
          const index = before >= 0 && before < count ? before + 1 : Math.min(count, order.length);
          order.splice(index, 0, id);
          count += 1;
          record(id);
          dirty = true;
          continue;
        }
        if (at >= 0) continue;
        const before = order.indexOf(predecessor);
        const index = before >= 0 ? before + 1 : order.length;
        order.splice(index, 0, id);
        // Visible exactly when the action it follows is visible — including the
        // last visible one: "index < count" sent an id placed right after it into
        // the hidden half.
        if (before >= 0 && before < count) count += 1;
        dirty = true;
      }
      const result = dirty ? sanitizeAreaOrder({ order, visibleCount: count }, def.spec) : { order, visibleCount: count };
      if (dirty) {
        await store.set(key, result);
        changed = true;
      }
      if (!sameSeen(lastSeen, result)) {
        seen[key] = { order: [...result.order], visibleCount: result.visibleCount };
        seenChanged = true;
      }
    }
  }
  if (protocolChanged) await store.set(INTRODUCED_KEY, protocol);
  if (seenChanged) await store.set(SEEN_KEY, seen);
  return changed || protocolChanged || seenChanged;
}
