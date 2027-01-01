import { sameStoredValue } from "@plainva/core";
import type { StartView } from "@plainva/ui";
import {
  applyAppFonts,
  applyTagColors,
  applyLinkStyle,
  applyMotionPref,
  readMotionPref,
  type MotionPref,
  readNoteLinkStyle,
  readWebLinkStyle,
  type NoteLinkStyle,
  type WebLinkStyle,
  setSpellcheckOn,
  migrateCustomThemeFont,
  type AppFonts,
  applyResolved,
  onThemeApplied,
  clampContentFontSize,
  type ContentFontFamily,
  DEFAULT_CONTENT_FONT_SIZE,
  DEFAULT_THEME_NAME,
  getPlatformServices,
  getThemeDef,
  type VaultTemplateDefinition,
  defaultCustomThemeDesign,
  parseCustomThemeDesign,
  customThemeSpecForMode,
  setCustomTheme,
  recoverPersonalDesign,
  setDayBoundary,
  setExtraTextExtensions,
  isVaultPathSetting,
  refusedVaultPaths,
  refuseVaultPathSetting,
  VAULT_PATH_SETTINGS_MOBILE,
  type CustomThemeSpec,
  type CustomThemeDesign,
  setVaultWeekStartScope,
  WEEK_START_CHANGED_EVENT,
} from "@plainva/ui";
import { changeAppLanguage } from "@plainva/ui/i18n";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { getActiveVaultEntry, listVaults, LOCAL_VAULT_ID } from "./vaultRegistry";
import {
  vaultDefaults,
  VAULT_KEYS,
  pickVault,
  stripVaultKeys,
  vaultRecordsToSeed,
  type VaultScopedSettings,
} from "./mobileSettingsScope";

/**
 * Mobile app settings (P1): tiny synchronous module cache over the platform
 * ISettingsStore (desktop initDefaultViewMode pattern — screens need the
 * values without awaiting). initMobileSettings() runs before first render.
 *
 * Package A (2026-07-24 vault isolation): settings split into two scopes to
 * match the desktop. APP-wide fields (theme, language, tab layout, …) live in
 * the global `mobile-settings` key; PER-VAULT fields (folders + backup
 * retention, see mobileSettingsScope) live in `mobile-vault-<id>`. `cache`
 * always mirrors the ACTIVE vault (app-wide fields + that vault's per-vault
 * fields), so getMobileSettings() stays synchronous and every consumer is
 * unchanged; updateMobileSettings() routes each field to the right store.
 * reloadMobileSettingsForActiveVault() refreshes the per-vault slice on a
 * vault switch.
 */

export type ThemeMode = "system" | "light" | "dark";
export type DefaultView = "read" | "edit";
/** The shared choice (packages/ui lib/motion.ts); re-exported for the screens. */
export type { MotionPref };

/**
 * Extends the per-vault slice rather than restating it: every field of
 * VaultScopedSettings used to be declared here a second time, so adding a
 * per-vault field left this type behind (caught while adding the remembered
 * mailbox, B1). One declaration, one place to document a field.
 */
/** Which button leads a note's app bar (F9). */
export type NoteHeadButton = "bookmark" | "outline" | "backlinks";
export const NOTE_HEAD_BUTTONS: readonly NoteHeadButton[] = ["bookmark", "outline", "backlinks"];

export interface MobileSettings extends VaultScopedSettings {
  themeMode: ThemeMode;
  /** Bundled theme id from the shared registry (package D3); single-mode
   * themes pin `data-theme` regardless of `themeMode`. */
  themeName: string;
  /** The user's own theme (plan 2026-09-04, P2), applied while themeName is "custom". */
  customTheme: CustomThemeDesign;
  defaultView: DefaultView;
  /** Device-local touch reading preference. Desktop uses its explicit focus mode. */
  readerAutoHide: boolean;
  /**
   * The first button of a note's app bar (F9, 2026-10-29): bookmark (as it
   * always was), outline or backlinks. What is not chosen stays reachable -
   * the bookmark through the note menu, outline and backlinks through the
   * note details.
   */
  noteHeadButton: NoteHeadButton;
  /** On start (plan 2026-11-05, P10): as you left it, or Home. Device-local. */
  startView: StartView;
  /** Empty = follow the system language. */
  language: string;
  /** First-start onboarding shown and answered. */
  onboarded: boolean;
  /**
   * The bar's areas and how many of them it shows. Since S10 these are a MIRROR
   * of the shared bar model (`services/mobileBar.ts`), not the source: they are
   * kept in step so a downgraded phone still finds a bar it understands, and
   * they are what the one-time migration into the shared model reads.
   */
  tabSlots: string[];
  barTabCount: number;
  /** Discovered easter-egg theme ids (D5; same semantics as the desktop). */
  unlockedThemes: string[];
  /** Collected LCARS palette variant ids (D5). */
  unlockedThemeVariants: string[];
  /** Theme active before an easter-egg theme took over (for the off toggle). */
  themeBefore: string;
  /** Active variant per theme, e.g. { lcars: "engage" }. */
  themeVariants: Record<string, string>;
  /** Note content font size in px, 12–24 (D6; shared limits, issue #5). */
  contentFontSize: number;
  /** Ask before a click on an unresolved [[link]] creates the note (S39).
   *  Default off = Obsidian behaviour, the same default the desktop ships. */
  askBeforeCreateLink: boolean;
  /** Content font family — the shared choice (S39); "theme" keeps the theme's. */
  contentFontFamily: ContentFontFamily;
  /** Free-text family name, only meaningful while contentFontFamily is "custom". */
  contentFontCustom: string;
  /** Interface font (issue #82, plan 2026-09-06 P2): sidebars, menus, bars.
   *  Moved here from the custom theme's `fontUi` (E2, migrated on first run). */
  uiFontFamily: ContentFontFamily;
  uiFontCustom: string;
  /** Code font: code blocks, inline code, the code mode (`--font-mono`). */
  codeFontFamily: ContentFontFamily;
  codeFontCustom: string;
  /** Chrome motion: follow the OS, force on (OS says reduce), or force off.
   *  Device-local, like the desktop's (lib/motion.ts). */
  motion: MotionPref;
  /**
   * Keep the note's context surface docked as a third column (finding
   * 2026-08-21, decision E2). Device-local and OFF by default: it only applies
   * from DOCK_MIN, and on anything narrower the same button opens the sheet.
   * Before this the column simply WAS there from 840 px, which is where the
   * squeezed three-column tablet came from.
   */
  contextPanelDocked: boolean;
  /**
   * "Colour tags" (finding 2026-09-19): every tag surface carries the colour
   * slot of its root tag, and this switch decides whether the slot paints.
   * Device-local and OFF by default, exactly as on the desktop; nothing about
   * a tag is stored, the colour follows from its name.
   */
  tagColors: boolean;
  /** How a link to a note and a link to the web look (Appearance -> Links, linkStyle.ts); device-local like on the desktop. */
  noteLinkStyle: NoteLinkStyle;
  webLinkStyle: WebLinkStyle;
  /**
   * "Spell checking" (plan Befunde 2026-10-06, E3): the device switch behind
   * the one rule in @plainva/ui's lib/spellcheck.ts. Device-local and OFF by
   * default, exactly as on the desktop, and not part of the synced settings
   * profile: the keyboard, its languages and its dictionaries are the
   * device's.
   */
  spellcheck: boolean;
  /**
   * Fold the navigator away so the working surface has the tablet to itself.
   *
   * The two-column layout gave the navigator a permanent 280-380 px, which is
   * right while you are picking a note and wrong while you are writing one --
   * the desktop has been able to collapse its left sidebar since it had one.
   * Device-local and OFF by default, so nothing moves for anyone who never
   * asks; it only means anything from the expanded class, because below it
   * there is no second column to fold.
   */
  navSidebarCollapsed: boolean;
  /**
   * What the home-screen widgets may show (plan Widgets, E4).
   *
   * Device-local, like every other switch in this group and for the
   * same reason: a home screen is a place other people look at, and
   * which people those are is a fact about THIS phone. Titles on by
   * default, because a widget that only counts is not a widget; off
   * leaves the rows in place so the counter still works.
   */
  widgetShowTitles: boolean;
  /** Whether appointments join the tasks on the widget. */
  widgetShowEvents: boolean;
}

/** Re-export so consumers (mobileSettingsSync) keep importing the type from here. */
export type VaultSettings = VaultScopedSettings;

const KEY = "mobile-settings";

/** The three font slots of the shared model, read from the settings shape. */
export function mobileAppFonts(m: Pick<MobileSettings, "uiFontFamily" | "uiFontCustom" | "contentFontFamily" | "contentFontCustom" | "codeFontFamily" | "codeFontCustom">): AppFonts {
  return {
    ui: { family: m.uiFontFamily, customName: m.uiFontCustom },
    content: { family: m.contentFontFamily, customName: m.contentFontCustom },
    code: { family: m.codeFontFamily, customName: m.codeFontCustom },
  };
}
/** One-time flag: the pre-package-A shared blob has been split per vault. */
const MIGRATION_KEY = "mobile-settings-per-vault-migrated";
const vaultKey = (id: string) => `mobile-vault-${id}`;

let cachedDefaults: MobileSettings | null = null;

/**
 * The full default record.
 *
 * A function, not a constant (C20): it spreads the per-vault defaults, and
 * those read the shared defaults table across a package boundary. Built while
 * this module LOADS, that read is one bundler decision away from the crash that
 * shipped a white window twice — deferring it only inside mobileSettingsScope
 * would have been theatre, because this module would still have triggered the
 * whole chain at its own load time.
 */
function defaults(): MobileSettings {
  return (cachedDefaults ??= {
    themeMode: "system",
    themeName: DEFAULT_THEME_NAME,
    customTheme: defaultCustomThemeDesign(),
    defaultView: "read",
    language: "",
    onboarded: false,
    // Mirrors of the bar model's own default (S10), so a phone that has never
    // opened a vault still reads a sane bar.
    tabSlots: ["notes", "today", "tasks", "calendar", "mail", "graph"],
    barTabCount: 4,
    unlockedThemes: [],
    unlockedThemeVariants: [],
    themeVariants: {},
    themeBefore: "",
    contentFontSize: DEFAULT_CONTENT_FONT_SIZE,
    askBeforeCreateLink: false,
    contentFontFamily: "theme",
    contentFontCustom: "",
    uiFontFamily: "theme",
    uiFontCustom: "",
    codeFontFamily: "theme",
    codeFontCustom: "",
    motion: "system",
    readerAutoHide: true,
    noteHeadButton: "bookmark",
    startView: "restore",
    contextPanelDocked: false,
    tagColors: false,
    noteLinkStyle: "underline",
    webLinkStyle: "underline",
    spellcheck: false,
    navSidebarCollapsed: false,
    widgetShowTitles: true,
    widgetShowEvents: true,
    ...vaultDefaults(),
  });
}

/**
 * The live snapshot. Filled on first READ rather than at module load, so the
 * defaults chain above stays out of module-init work; `live()` is the only way
 * in. Between load and initMobileSettings() it holds exactly the defaults,
 * which is what the old eager initialiser produced too.
 */
let cache: MobileSettings | null = null;

function live(): MobileSettings {
  return (cache ??= { ...defaults() });
}

let activeVaultId: string = LOCAL_VAULT_ID;
let media: MediaQueryList | null = null;

type Store = Awaited<ReturnType<ReturnType<typeof getPlatformServices>["loadSettings"]>>;

async function loadVaultRecord(store: Store, id: string): Promise<VaultScopedSettings> {
  const rec = await store.get<Partial<VaultScopedSettings>>(vaultKey(id));
  return pickVault(rec ?? {});
}

/**
 * One-time migration from the pre-package-A shared blob: seed every existing
 * vault's per-vault record from the OLD shared folder/retention values so no
 * vault loses its settings (see vaultRecordsToSeed — non-destructive).
 */
async function migrateToPerVault(store: Store, oldBlob: Partial<MobileSettings> | null): Promise<void> {
  if ((await store.get<boolean>(MIGRATION_KEY)) === true) return;
  try {
    const vaults = await listVaults();
    const present = new Set<string>();
    for (const v of vaults) {
      if (await store.get(vaultKey(v.id))) present.add(v.id);
    }
    for (const { id, record } of vaultRecordsToSeed(oldBlob, vaults.map((v) => v.id), (id) => present.has(id))) {
      await store.set(vaultKey(id), record);
    }
  } catch {
    /* registry unavailable — the active-vault load below falls back to defaults */
  }
  await store.set(MIGRATION_KEY, true);
  await store.save();
}

/** Native status bar icon/text color must track the RESOLVED app theme, not the
 *  system (Android + iOS). Per @capacitor/status-bar, Style.Dark = LIGHT (white)
 *  content for a dark background; Style.Light = DARK (black) content for a light
 *  background. So a dark app theme wants Style.Dark and a light theme Style.Light
 *  — the previous mapping was inverted, leaving the bar unreadable in both modes
 *  (package B, maintainer 2026-07-24). No-op on web. */
function syncNativeStatusBar(mode: "light" | "dark"): void {
  if (Capacitor.getPlatform() === "web") return;
  void StatusBar.setStyle({ style: mode === "dark" ? Style.Dark : Style.Light }).catch(() => {});
}

function applyTheme(): void {
  // Shared applier (D3): writes data-theme-name AND the resolved data-theme —
  // single-mode themes (Midnight, LCARS, …) pin their mode; themes with a
  // default variant get it applied. themeMode maps 1:1 onto ThemePref.
  // The custom entry only exists once its spec is registered (P2).
  followThemeWithStatusBar();
  setCustomTheme(live().customTheme);
  const name = getThemeDef(live().themeName) ? live().themeName : DEFAULT_THEME_NAME;
  applyResolved(live().themeMode, name, live().themeVariants[name]);
  const root = document.documentElement;
  // The whole shell runs at touch density: the shared primitives size
  // themselves from the density tokens, so mobile does not need a second set of
  // controls — only a different answer to "what is pointing at this?".
  root.setAttribute("data-density", "touch");
  // D6: note content size (chrome text is untouched — desktop contract).
  root.style.setProperty("--content-font-size", `${clampContentFontSize(live().contentFontSize)}px`);
  // The three font slots (issue #82) through the shared resolver: "theme"
  // removes the override so the theme keeps ownership, a custom name is
  // sanitized before it reaches CSS. Device-local, like the desktop's.
  applyAppFonts(mobileAppFonts(live()));
  applyTagColors(live().tagColors === true);
  applyLinkStyle(readNoteLinkStyle(live().noteLinkStyle), readWebLinkStyle(live().webLinkStyle));
  // D6: chrome motion — the shared tokens.css collapses on data-motion="off"
  // and skips the OS reduce-collapse on "on"; absent = follow the system.
  // The same applier as the desktop's (issue 245).
  applyMotionPref(readMotionPref(live().motion));
}

// Drive the native status bar from the RESOLVED theme (mode pinning and
// variants included) — otherwise a light app under a dark OS shows unreadable
// white status text. A listener on every paint rather than a call in
// applyTheme, because the live preview of "My theme" repaints without passing
// through applyTheme (plan Befunde 2026-09-24, E22). Installed with the first
// apply, so importing this module has no side effect.
let statusBarFollowsTheme = false;
function followThemeWithStatusBar(): void {
  if (statusBarFollowsTheme) return;
  statusBarFollowsTheme = true;
  onThemeApplied(() => syncNativeStatusBar(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"));
}

/**
 * What the rest of the app reads out of the settings cache without asking it:
 * the theme, and this vault's day boundary (plan Journal-Erweiterungen, X2).
 * Called wherever the cache changes, so `journalToday()` is right in every way
 * into the journal — the FAB, the tray, a shortcut, the share sheet.
 */
function applySettings(): void {
  applyTheme();
  setDayBoundary(live().dayEndsAt);
  // The vault's own text extensions (C15): one rule for every path that opens
  // a file, set wherever the vault's settings change — as the desktop does on
  // vault load and on save (Sammelplan § 3.169 Nr. 3).
  setExtraTextExtensions(live().textFileExtensions);
  // Open editors and mounted fields follow the switch at once.
  setSpellcheckOn(live().spellcheck === true);
}

let weekStartFollowsSettings = false;

export async function initMobileSettings(): Promise<void> {
  media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", () => {
    if (live().themeMode === "system") applyTheme();
  });
  try {
    const store = await getPlatformServices().loadSettings();
    const saved = (await store.get<Partial<MobileSettings>>(KEY)) ?? null;
    activeVaultId = (await getActiveVaultEntry()).id;
    await migrateToPerVault(store, saved);
    const vaultRec = await loadVaultRecord(store, activeVaultId);
    cache = { ...defaults(), ...(saved ? stripVaultKeys(saved) : {}), ...vaultRec };
    // E2 (2026-09-06): the interface font left "My design". A saved spec that
    // still names one seeds the interface slot — only while that slot was
    // never saved — and the spec's field is cleared so it cannot seed twice.
    const design = parseCustomThemeDesign(cache.customTheme) ?? defaultCustomThemeDesign();
    const legacyFont = customThemeSpecForMode(design, "light").fontUi;
    const moved = migrateCustomThemeFont(mobileAppFonts(cache), legacyFont, saved?.uiFontFamily != null);
    if (moved || legacyFont || !sameStoredValue(cache.customTheme, design)) {
      cache = {
        ...cache,
        ...(moved ? { uiFontFamily: moved.ui.family, uiFontCustom: moved.ui.customName } : {}),
        customTheme: { ...design, light: design.light ? { ...design.light, fontUi: "" } : null, dark: design.dark ? { ...design.dark, fontUi: "" } : null },
      };
      await store.set(KEY, stripVaultKeys(cache));
      await store.save();
    }
    cache.customTheme = parseCustomThemeDesign(cache.customTheme) ?? defaultCustomThemeDesign();
  } catch {
    /* fresh install / plain web — defaults apply */
    activeVaultId = LOCAL_VAULT_ID;
  }
  applySettings();
  // The week start of the open vault (decision E4): kept in its per-vault
  // record and carried by the settings profile; "" follows the device's own
  // choice. A switch of vaults and a profile that arrives both change the
  // settings - the calendars and pickers on screen ask again then.
  setVaultWeekStartScope({
    read: async () => live().weekStart,
    write: (value) => updateMobileSettings({ weekStart: value }),
  });
  if (!weekStartFollowsSettings) {
    weekStartFollowsSettings = true;
    window.addEventListener("m-settings-changed", () => window.dispatchEvent(new CustomEvent(WEEK_START_CHANGED_EVENT)));
  }
  if (live().language) await changeAppLanguage(live().language).catch(() => {});
  await getPlatformServices().loadSettings().then(store => recoverPersonalDesign(store, async () => live().customTheme,
    async design => { await updateMobileSettings({ customTheme: design }); })).catch(() => {
    // Keep the last confirmed appearance. The settings page reports the pending
    // failure and a later profile cycle/read retries the durable mirror.
  });
}

/**
 * Refreshes the per-vault slice after the active vault changed (vault switch).
 * App-wide fields stay in the cache; folders/retention swap to the new vault.
 * Called from switchVault BEFORE the next boot reads the backup policy.
 */
export async function reloadMobileSettingsForActiveVault(): Promise<void> {
  try {
    const store = await getPlatformServices().loadSettings();
    activeVaultId = (await getActiveVaultEntry()).id;
    cache = { ...live(), ...(await loadVaultRecord(store, activeVaultId)) };
  } catch {
    /* keep the current cache */
  }
  applySettings();
  window.dispatchEvent(new CustomEvent("m-settings-changed"));
}

export function getMobileSettings(): MobileSettings {
  return live();
}

/**
 * Takes over the per-vault settings a scaffolded structure template brings —
 * daily-note folder, template folder, daily template and the folder rules that
 * decide what a new note starts from. Only fields the template actually defines
 * are written, and all three scaffold sites (first run, new vault, cloud vault)
 * go through here so a rule cannot apply in one of them and not in the others.
 */
/** A template's settings, as the per-vault settings they are. */
function templateVaultSettings(ts: NonNullable<VaultTemplateDefinition["settings"]>): Partial<VaultScopedSettings> {
  return {
    ...(ts.dailyNotesFolder !== undefined ? { dailyFolder: ts.dailyNotesFolder } : {}),
    ...(ts.templateFolder !== undefined ? { templateFolder: ts.templateFolder } : {}),
    ...(ts.dailyNoteTemplate !== undefined ? { dailyTemplate: ts.dailyNoteTemplate } : {}),
    ...(ts.folderTemplates !== undefined ? { folderTemplates: ts.folderTemplates } : {}),
  };
}

export async function applyTemplateSettings(ts: VaultTemplateDefinition["settings"]): Promise<void> {
  if (!ts) return;
  await updateMobileSettings(templateVaultSettings(ts));
}

/**
 * A template's settings for a vault that need not be the active one — a vault
 * just made, which may wait for the person before it is opened
 * (`flowVault.ts`). Written into it now, they are there when it opens, and
 * nothing is left to do in between that the app could lose.
 */
export async function applyTemplateSettingsTo(vaultId: string, ts: VaultTemplateDefinition["settings"]): Promise<void> {
  if (!ts) return;
  await applyVaultSettings(vaultId, templateVaultSettings(ts));
}

let settingsWrites: Promise<unknown> = Promise.resolve();
function writeSettings<T>(work: () => Promise<T>): Promise<T> {
  const result = settingsWrites.then(work, work);
  settingsWrites = result.catch(() => {});
  return result;
}

export function updateMobileSettings(patch: Partial<Omit<MobileSettings, "customTheme">> & { customTheme?: CustomThemeSpec | CustomThemeDesign }): Promise<void> {
  // One gate for every place that sets a vault path — a field, a folder picked
  // in the browser, a template chosen from the list (3.127 no. 4): no folder
  // or file setting points under .plainva or out of the vault. The field asks
  // first (`FolderField`); what still arrives here is refused and said.
  const refused = refusedVaultPaths(patch as Record<string, unknown>, (key) => VAULT_PATH_SETTINGS_MOBILE.has(key));
  // The template rules name a folder and a template each: the same rule for
  // every path in them. Only the profile import asked it (P10, 3.127 no. 4);
  // a rule set here kept a folder or template under .plainva.
  const refusedRulePaths: string[] = [];
  for (const rule of patch.folderTemplates ?? []) for (const path of [rule.folder, rule.template]) if (!isVaultPathSetting(path)) refusedRulePaths.push(path);
  if (refusedRulePaths.length > 0) refused.push("folderTemplates");
  const typeRulePaths = (patch.typeTemplates ?? []).map((rule) => rule.template).filter((path) => !isVaultPathSetting(path));
  if (typeRulePaths.length > 0) {
    refused.push("typeTemplates");
    refusedRulePaths.push(...typeRulePaths);
  }
  if (refused.length > 0) {
    for (const key of refused) if (key !== "folderTemplates" && key !== "typeTemplates") refuseVaultPathSetting(String((patch as Record<string, unknown>)[key]));
    if (refusedRulePaths.length > 0) refuseVaultPathSetting(refusedRulePaths[0]);
    patch = Object.fromEntries(Object.entries(patch).filter(([key]) => !refused.includes(key))) as typeof patch;
    if (Object.keys(patch).length === 0) {
      window.dispatchEvent(new CustomEvent("m-settings-changed"));
      return Promise.resolve();
    }
  }
  const targetVault = activeVaultId;
  return writeSettings(async () => {
    const design = patch.customTheme === undefined ? live().customTheme : parseCustomThemeDesign(patch.customTheme);
    if (!design) throw new Error("custom_theme_invalid");
    const store = await getPlatformServices().loadSettings();
    const touchedVault = VAULT_KEYS.some(k => k in patch);
    const previousGlobal = await store.get(KEY), previousVault = touchedVault ? await store.get(vaultKey(targetVault)) : undefined;
    const vault = targetVault === activeVaultId ? pickVault(live()) : await loadVaultRecord(store, targetVault);
    const next = { ...live(), ...vault, ...patch, customTheme: design };
    try {
      await store.set(KEY, stripVaultKeys(next));
      if (touchedVault) await store.set(vaultKey(targetVault), pickVault(next));
      await store.save();
    } catch (error) {
      // A failed acknowledgement never becomes the visible theme. Restore the
      // store's in-memory value too, so a later unrelated save cannot commit it.
      try {
        if (previousGlobal == null) await store.delete(KEY); else await store.set(KEY, previousGlobal);
        if (touchedVault) { if (previousVault == null) await store.delete(vaultKey(targetVault)); else await store.set(vaultKey(targetVault), previousVault); }
        await store.save();
      } catch { /* The caller sees the original write failure. */ }
      throw error;
    }
    cache = { ...next, ...((targetVault === activeVaultId && touchedVault) ? pickVault(next) : pickVault(live())) };
    applySettings();
    if (patch.language !== undefined) await changeAppLanguage(patch.language || navigator.language).catch(() => {});
    window.dispatchEvent(new CustomEvent("m-settings-changed"));
  });
}

/**
 * Reads a specific vault's per-vault settings (package A / A4). Used by the
 * settings-sync profile port so syncing vault X never touches the active
 * vault's live(). For the active vault the live cache is authoritative.
 */
export async function getVaultSettings(vaultId: string): Promise<VaultScopedSettings> {
  if (vaultId === activeVaultId) return pickVault(live());
  const store = await getPlatformServices().loadSettings();
  return loadVaultRecord(store, vaultId);
}

/**
 * Writes a specific vault's per-vault settings (package A / A4). Only mirrors
 * into the live cache when that vault is the active one, so a background apply
 * for another vault can never clobber the folders the user currently sees.
 */
export function applyVaultSettings(vaultId: string, patch: Partial<VaultScopedSettings>): Promise<void> {
  return writeSettings(async () => {
  const store = await getPlatformServices().loadSettings();
  const current = vaultId === activeVaultId ? pickVault(live()) : await loadVaultRecord(store, vaultId);
  const next = { ...current, ...patch };
  await store.set(vaultKey(vaultId), next);
  await store.save();
  if (vaultId === activeVaultId) {
    cache = { ...live(), ...next };
    applySettings();
    window.dispatchEvent(new CustomEvent("m-settings-changed"));
  }
  });
}
