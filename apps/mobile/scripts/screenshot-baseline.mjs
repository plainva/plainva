#!/usr/bin/env node
/**
 * Mobile screenshot baseline.
 *
 * Captures every reachable mobile surface at phone size in four themes so a
 * refactor can be compared against a known-good state. The mobile redesign
 * replaces the hand-rolled `.m-*` layer with the shared primitives; the risk of
 * that work is VISUAL, and a visual risk needs a visual net.
 *
 * The images are build artifacts, not repository content: the script recreates
 * them from scratch, so the workflow is "capture before, change, capture after,
 * compare" rather than "commit pixels".
 *
 *   node scripts/screenshot-baseline.mjs                     # -> screenshots/baseline
 *   node scripts/screenshot-baseline.mjs --out screenshots/after
 *   node scripts/screenshot-baseline.mjs --compare screenshots/baseline screenshots/after
 *
 * Options:
 *   --out <dir>        output directory (default screenshots/baseline)
 *   --themes a,b       subset of light,dark,lcars,win95
 *   --only a,b         subset of surface ids
 *   --port <n>         preview port (default 1441 — never 1420/1430, which
 *                      belong to the desktop E2E and the normal mobile dev
 *                      server; a maintainer session may own those)
 *   --base-url <url>   use an already running server instead of building one
 *   --dev              serve from the dev server instead of a production build
 *   --landscape        the same phone turned on its side (812x375)
 *   --tablet           tablet portrait (768x1024) — the rail class
 *   --tablet-landscape tablet landscape (1024x768) — two columns and the
 *                      third one available
 *   --viewport WxH     any other size in CSS pixels (e.g. 390x844, 360x740,
 *                      820x1180); the window class follows from the width
 *   --lang de|en       UI language and browser locale (default de)
 *   --surfaces <file>  an extra surface module (see "Extra surfaces" below);
 *                      its surfaces are appended and `--only` can pick them
 *
 * Extra surfaces: a module whose default export receives the helpers
 * `{ area, settingsArea, AREAS_SWITCH, SETTINGS_BTN }` and returns surface
 * objects of the same shape as SURFACES. A review round keeps its one-off
 * walks there instead of forking this script.
 *
 * Steps a surface may use, in order: `{ wait }`, `{ scrollTo, nth }`,
 * `{ scrollBy }` (pixels, every scrolling page region), `{ fill, text }`,
 * `{ press }` (a key), `{ eval }` (a page expression), `{ shot }` (an
 * intermediate photo saved as `<surface>__<shot>.png`) and `{ click, nth,
 * optional }`.
 *
 * Before/after: capture into two directories, then
 *   node ../../scripts/screenshot-side-by-side.mjs <before> <after> <out.html>
 * writes one page that puts each pair next to each other. What these photos
 * cannot prove is listed in docs/engineering/Screenshot_Captures.md.
 *
 * A production build is served on purpose: the dev server ships every module
 * as its own request, which turns a fresh page load into seconds and a full
 * run into hours. The bundle also removes dev-only timing from the pictures.
 *
 * The app runs in a plain browser here: the Capacitor filesystem falls back to
 * IndexedDB (a fresh context therefore seeds the welcome vault) and the native
 * plugins are absent. The SQLite index used to be absent as well, which made
 * this baseline photograph empty states and call them covered — the "graph"
 * picture showed "the map appears once the search index is built" in all 180
 * images. Since the rework's N0.1 the run supplies a REAL `node:sqlite` over a
 * bridge (see `screenshot-fixture.mjs`) plus the content the surfaces need, so
 * the graph, the accounts and the attachments are photographed as themselves.
 *
 * Surfaces that still cannot be rendered — live provider synchronization
 * (beyond the local mail HTTP fixture) — stay empty on purpose and must be reported as
 * UNVERIFIED rather than green.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { installMailFixture, workspaceFixtureStorage } from "./screenshot-services.mjs";
import {
  FIXTURE_ATTACHMENTS,
  FIXTURE_BOOKMARKS,
  FIXTURE_BASE,
  FIXTURE_NOTES,
  FIXTURE_TASK_BASE,
  FIXTURE_TASKS,
  FIXTURE_ZETTEL_BASE,
  FIXTURE_CONFLICT_SEED,
  fixtureDailyToday,
  FIXTURE_CLOUD_NOTES,
  CLOUD_VAULT,
  fixtureStorage,
  installSqlBridge,
  seedFixtureContent,
} from "./screenshot-fixture.mjs";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/* ------------------------------------------------------------------ config */

const VIEWPORT = { width: 375, height: 812 }; // iPhone 13 CSS pixels
/**
 * The same phone turned on its side (N1.4).
 *
 * Landscape is not cosmetic here: on width alone a phone in this orientation
 * clears the 840 px "expanded" breakpoint and would be given the tablet's
 * two-column layout. Only a capture at these numbers can show that it is not.
 */
const VIEWPORT_LANDSCAPE = { width: 812, height: 375 };
/**
 * The two tablet classes (finding 2026-08-21).
 *
 * Neither was ever in the matrix, and both were where the maintainer found the
 * sideways scroll: portrait 768 is "medium" (a rail, one surface), landscape
 * 1024 is "expanded" AND wide enough for the third column. Every adaptive rule
 * the shell has is decided between these two numbers, so a run without them
 * photographs the phone twice and calls the tablet covered.
 */
const VIEWPORT_TABLET = { width: 768, height: 1024 };
const VIEWPORT_TABLET_LANDSCAPE = { width: 1024, height: 768 };
const DEVICE_SCALE = 2;
/** Frozen wall clock — see the note where it is installed. */
const FIXED_TIME = new Date("2026-08-02T09:00:00Z");

/**
 * Theme profiles. LCARS and Windows 95 are easter-egg gated in the picker, so
 * the seed unlocks them; both pin their mode, which is why `themeMode` is only
 * meaningful for the two petrol rows.
 */
const THEMES = {
  light: { themeMode: "light", themeName: "petrol" },
  dark: { themeMode: "dark", themeName: "petrol" },
  // A theme mobile was NEVER docked into, added in S7 as the evidence for E9
  // ("all 14 themes carry mobile"). Nord is a pure token override: nothing in
  // it names a single `.m-` selector. If the mobile surfaces paint through the
  // shared tokens, this row is a fully Nord-coloured phone; if any of them
  // reach for a literal, this row is where it shows.
  nord: { themeMode: "dark", themeName: "nord" },
  lcars: { themeMode: "dark", themeName: "lcars", unlockedThemes: ["lcars", "win95"] },
  win95: { themeMode: "light", themeName: "win95", unlockedThemes: ["lcars", "win95"] },
};

/** Written into CapacitorStorage before the app boots (Preferences web store). */
const SETTINGS_KEY = "CapacitorStorage.mobile-settings";
/**
 * The release-highlights sheet covers every surface with a modal backdrop on
 * the first start of a version. Its "seen" marker is compared for EQUALITY, so
 * seeding a high version would trigger it rather than silence it — the run
 * dismisses the sheet the way a user does instead.
 */
const WHATS_NEW_SHEET = '[data-testid="whats-new-sheet"]';

/** Language of a run (`--lang`): the app's UI language and the browser locale. */
const LANGUAGES = { de: "de-DE", en: "en-US" };
let runLanguage = "de";

const BASE_SETTINGS = {
  onboarded: true,
  get language() { return runLanguage; },
  motion: "off", // no transitions mid-capture
  // The legacy bar fields (S10): the shell migrates them into the shared bar
  // model on first open, so seeding them still decides what the bar shows.
  barTabCount: 4,
  tabSlots: ["notes", "today", "tasks", "calendar", "mail", "graph"],
  // The task database the tasks surface renders (N9.4) used to be seeded here;
  // it is vault-scoped now and lives in `fixtureStorage()` (5.7).
};

// The bar's fixed last entry opens the areas sheet (S10 — it replaced the ▾
// next to the title), and settings sit at the foot of the navigator (S11 — a ⋮
// carries object actions, never the app settings).
const AREAS_SWITCH = '[data-testid="tab-areas"]';
// The app bar's gear on a phone; on a tablet (rail) the rail's Settings - the
// gear gives way there (finding X8, review 2026-11-10).
const SETTINGS_BTN = '[data-testid="nav-settings"]:visible, [data-testid="rail-settings"]:visible';

/**
 * Floor the fixture has to clear before ANY surface of a run counts as
 * verified. The three seeded notes of the welcome vault plus ten fixture notes
 * and two attachments; the links are what gives the graph a shape. Deliberately
 * below the real numbers — this is a starvation guard, not a pinned count.
 */
const FIXTURE_MIN_FILES = 12;
const FIXTURE_MIN_LINKS = 15;

/** Opens the areas sheet and picks one of the six work areas. */
const area = (id) => [{ click: AREAS_SWITCH }, { click: `[data-testid="areas-${id}"]` }];
/** Opens the settings master list and pushes one catalog area. */
const settingsArea = (id) => [{ click: SETTINGS_BTN }, { click: `[data-testid="settings-area-${id}"]` }];

/**
 * Switches to the connected fixture vault (S11).
 *
 * Vault rows carry no per-vault test id, so the third registry entry is
 * addressed by position, exactly like `empty-vault` does. Switching reboots
 * the shell — hence the beat — and everything the connected vault exists for
 * (the sync chain, the diagnostics report, the security groups) is gated on
 * `isActive`, so no surface below can skip this.
 */
const TO_CLOUD_VAULT = [
  { click: SETTINGS_BTN },
  { click: '[data-testid="settings-vault-block"]' },
  // Optional, because the switch OUTLIVES the surface: contexts are per theme
  // and every page in one shares the registry, so from the second cloud
  // surface onwards this vault is already active and its row is no longer a
  // switchable one. The row is addressed by its test id since 5.7: the class
  // it was addressed by went away with the vault list's rebuild, and because
  // the step is optional the missing element PASSED - every connected surface
  // then photographed the local vault while claiming the connected one.
  { click: '[data-testid="vault-row"]', nth: 2, optional: true },
  { wait: 2500 },
  // Back to a known place. The two branches end differently — a switch reboots
  // the shell to the notes root, a skipped one leaves us standing on the vault
  // list — and every step after this one starts from the navigator.
  { click: ".m-tabbar .m-tab", nth: 0 },
  { wait: 400 },
];

/**
 * Surface catalog. Every entry starts from a fresh page load on the notes tab;
 * a failing step marks that one surface as failed and the run continues, so a
 * single broken path never costs the whole baseline.
 */
/*
 * Every surface carries a `requires` proof since 2026-09-04 (Sammelplan § 2.28,
 * Fahrplan 5.7): a selector that only its subject renders. The one exception
 * stays `security-area-active`, which is runtime-gated and says so. The proof
 * exists because a surface once counted as covered for weeks while showing a
 * banner and a status line; a capture that cannot fail is not a capture.
 */
const SURFACES = [
  { id: "onboarding", requires: ".m-onboarding", seed: { onboarded: false }, steps: [] },
  { id: "home", requires: ".m-caro-card", steps: [] },
  { id: "home-folder", requires: "[data-testid=\"browse-filter\"]", steps: [{ click: ".m-page .pv-grouprow", nth: 0 }] },
  { id: "note-read", requires: "[data-testid=\"note-edit\"]", steps: [{ click: ".m-caro-card", nth: 0 }] },
  { id: "note-edit", requires: ".m-editor.is-docked", steps: [{ click: ".m-caro-card", nth: 0 }, { click: '[data-testid="note-edit"]' }] },
  { id: "note-context", requires: "[data-testid=\"okf-trust-section\"]", steps: [{ click: ".m-caro-card", nth: 0 }, { click: '[data-testid="note-context"]' }] },
  { id: "note-menu", requires: ".m-sheet-title", steps: [{ click: ".m-caro-card", nth: 0 }, { click: '[data-testid="note-menu"]' }] },
  // The field in the title slot's flexible holder (E19): it used to render
  // beside the holder and stayed as wide as its placeholder.
  { id: "search", requires: "[data-testid=\"appbar-searchpage\"] .m-appbar-ttl .pv-searchfield", steps: [{ click: '[data-testid="appbar-search"]' }] },
  // A list of places (E20): the area on screen is the current row, no ring.
  { id: "areas-sheet", requires: "[data-testid=\"areas-sheet\"] [aria-current=\"page\"]", steps: [{ click: AREAS_SWITCH }] },
  { id: "quick-create", requires: ".m-fabmenu-items", steps: [{ click: '[data-testid="capture-fab"]' }] },
  { id: "today", requires: "[data-testid=\"pim-event\"]", steps: area("today") },
  // Tags and databases are navigator TABS since S9, not areas of their own —
  // captured where they now live. Bookmarks are a pinned section on the same
  // root and therefore already in `home`.
  { id: "navigator-tags", requires: "[data-testid=\"tag-row\"]", steps: [{ click: '[data-testid="navigator-tags"]' }] },
  { id: "navigator-databases", requires: "[data-testid=\"databases-new\"]", steps: [{ click: '[data-testid="navigator-databases"]' }] },
  /**
   * The pinboard is the first view of the Projekte database, so opening THAT
   * database lands on the surface without a view switch.
   *
   * By NAME, not by position — the same correction the calendar steps below
   * already carry, and this row is why it matters: since the task database
   * joined the fixture, `Aufgaben` sorts before `Projekte`, so the surface
   * called "base-pinboard" had been photographing a table for months. A
   * picture under the wrong name is worse than a missing one: it counts as
   * checked.
   */
  {
    id: "base-pinboard",
    requires: ".m-pin-body",
    steps: [
      { click: '[data-testid="navigator-databases"]' },
      { click: '.m-page .pv-grouprow:has-text("Projekte")' },
    ],
  },
  /**
   * The database's own calendar and timeline (S18–S21b).
   *
   * They sit behind the view switcher, so the capture has to press a segment —
   * an entry the fixture's `.base` names ("Termine", "Zeitleiste"). Nothing
   * else in the app reaches them, which is exactly why they were unphotographed
   * until this step: the pinboard is view 0, and a capture that only opens the
   * database sees the first view forever.
   */
  {
    id: "base-calendar",
    steps: [
      { click: '[data-testid="navigator-databases"]' },
      // By NAME, not by position: the navigator lists two databases and their
      // order is a sort, not a promise. A capture that trusts the order
      // photographs whichever one happens to sort first.
      { click: '.m-page .pv-grouprow:has-text("Projekte")' },
      // S24: the view switcher folds its surplus into a menu since S18, and on
      // a phone-width window only three slots stay out. This database has four
      // views, so the calendar moved BEHIND the "+2" — clicking the third slot
      // used to select it and now opens the sheet. Reaching it by name is what
      // a user does and what keeps this capture honest about which surface it
      // photographed: before this, `base-calendar.png` was the views sheet
      // hanging over the pinboard.
      { click: '.pv-segmented [role="radio"]:last-child' },
      { click: '.pv-grouprow:has-text("Termine")' },
      { wait: 400 },
    ],
    // The month header the calendar view draws, and nothing else does.
    requires: ".m-cal-head",
  },
  /** The same calendar one period on — the arrows are the surface's only state. */
  {
    id: "base-calendar-next",
    requires: ".m-cal-head",
    steps: [
      { click: '[data-testid="navigator-databases"]' },
      // By NAME, not by position: the navigator lists two databases and their
      // order is a sort, not a promise. A capture that trusts the order
      // photographs whichever one happens to sort first.
      { click: '.m-page .pv-grouprow:has-text("Projekte")' },
      { click: '.pv-segmented [role="radio"]:last-child' },
      { click: '.pv-grouprow:has-text("Termine")' },
      { click: '[data-testid="base-cal-next"]' },
      { wait: 400 },
    ],
  },
  {
    id: "base-timeline",
    requires: ".m-tl-bar",
    steps: [
      { click: '[data-testid="navigator-databases"]' },
      { click: '.m-page .pv-grouprow:has-text("Projekte")' },
      // The fourth view no longer has a pill of its own: what does not fit is
      // folded into a menu (E4). Reaching it the way a person does — press the
      // overflow pill, pick the name — is also the only way that survives the
      // next view being added.
      { click: '.pv-segmented [role="radio"]:last-child' },
      { click: '.pv-grouprow:has-text("Zeitleiste")' },
      { wait: 400 },
    ],
  },
  { id: "calendar", requires: "[data-testid=\"pim-daycol-head\"]", steps: area("calendar") },
  // Week numbers (wish 2026-10-19): the month with its week column, switched on
  // the way a person does - the box at the foot of the date picker.
  {
    id: "calendar-month-weeks",
    requires: "[data-testid=\"pim-week-number\"]",
    steps: [
      ...area("calendar"),
      { click: '[data-testid="pim-view-month"]' },
      { click: '[data-testid="pim-title"]' },
      { click: '[data-testid="calendar-show-weeks"]' },
      { click: '[data-testid="pim-jump-today"]' },
      { wait: 400 },
    ],
  },
  // The "show" row with a database view switched on (S18b). The grid itself
  // stays unreachable (no PIM credential slot, see the fixture's note), so this
  // photographs the row, not the entries in a day.
  // Every other view of the calendar (the review of 2026-11-10 found the
  // agenda and the time grid broken where only the day view was photographed).
  { id: "calendar-agenda", requires: "[data-testid=\"pim-agenda\"]", steps: [...area("calendar"), { click: '[data-testid="pim-view-agenda"]' }] },
  { id: "calendar-3day", requires: "[data-testid=\"pim-daycol-head\"]", steps: [...area("calendar"), { click: '[data-testid="pim-view-3day"]' }], expectedCount: ["[data-testid=\"pim-daycol-head\"]", 3] },
  { id: "calendar-week", requires: "[data-testid=\"pim-daycol-head\"]", steps: [...area("calendar"), { click: '[data-testid="pim-view-week"]' }], expectedCount: ["[data-testid=\"pim-daycol-head\"]", 7] },
  { id: "calendar-overlay-row", requires: "[data-testid=\"pim-daycol-head\"]", steps: [...area("calendar"), { wait: 500 }] },
  /**
   * The event PREVIEW (S4). A tap on an event opens it — until then that tap
   * produced a bare list of verbs, and everything the preview shows (where,
   * who, whether it repeats) was invisible outside the edit form.
   */
  { id: "calendar-event-peek", requires: "[data-testid=\"event-peek-sheet\"]", steps: [...area("today"), { click: '[data-testid="pim-event"]', nth: 2 }] },
  // Real list, grouping and reader, backed by the locally routed Graph fixture.
  // This checks the browser UI; native IMAP transport is covered separately.
  { id: "mail", requires: "button.m-mailrow", steps: area("mail"), expectedCount: ["button.m-mailrow", 3] },
  {
    id: "mail-threads", requires: '[data-testid="mail-thread-count"]',
    steps: [...area("mail"), { click: '[data-testid="mail-view-menu"]' }, { click: '[data-testid="mail-view-threads"]' }, { click: ".m-sheet-backdrop" }],
    expectedText: ['[data-testid="mail-thread-count"]', "2"],
  },
  {
    id: "mail-message", requires: ".m-mailtext",
    steps: [...area("mail"), { click: '[data-testid="mail-view-menu"]' }, { click: '[data-testid="mail-view-threads"][aria-checked="true"]', optional: true }, { click: ".m-sheet-backdrop" }, { click: "button.m-mailrow", nth: 0 }, { wait: 500 }],
    expectedText: [".m-mailtext", "Die Projektplanung liegt im gemeinsamen Vault."],
  },
  /**
   * The rule editor (S16b). Two taps deep — settings, the mailbox, the rule —
   * which is exactly the depth at which a surface goes unphotographed and
   * quietly rots.
   */
  {
    id: "mail-rule",
    requires: "[data-testid=\"rule-match\"]",
    steps: [
      ...settingsArea("cloudAccounts"),
      // nth 1: the list sorts the calendar account first, and the mail one is
      // the point here.
      { click: '[data-testid="cloudacct-row"]', nth: 1 },
      { click: '[data-testid="cloudacct-service-mail"]' },
      { wait: 400 },
      { click: '[data-testid="rule-row-rule-fixture-1"]' },
      { wait: 300 },
    ],
  },
  { id: "tasks", requires: "[data-testid=\"task-db-row\"]", steps: area("tasks") },
  /* The SECOND section — every checkbox in the vault, grouped by note. It sits
     below the fold behind the database section, so no capture had ever shown
     it; the round that rebuilt both had to be able to look at both. */
  { id: "tasks-notes", requires: "[data-testid=\"task-row\"]", steps: [...area("tasks"), { scrollTo: '[data-testid="task-row"]', nth: -1 }] },
  { id: "graph", requires: "[data-testid=\"graph-tools\"]", steps: area("graph") },
  /**
   * The graph's tools sheet (N9.6). It was never photographed, which is how a
   * row that sat permanently disabled — focus, the map's most useful function
   * on a small screen — survived from birth: it is two taps deep and no
   * capture ever went there.
   */
  { id: "graph-tools", requires: "[data-testid=\"graph-tool-focus\"]", steps: [...area("graph"), { click: '[data-testid="graph-tools"]' }] },
  /** And what the focus row asks now, instead of doing nothing. */
  {
    id: "graph-focus-pick",
    requires: ".m-sheet .m-slotmark",
    steps: [
      ...area("graph"),
      { click: '[data-testid="graph-tools"]' },
      { click: '[data-testid="graph-tool-focus"]' },
    ],
  },
  /**
   * The areas sheet pushes an OVERLAY for areas outside the bar, so it does not
   * exercise the tab router. These two put the area into the bar and tap it, so
   * the baseline also holds what the real tab route renders — which is how the
   * missing `tasks` branch became visible in the first place.
   */
  // Notes leads in both: the bar model pins it, so the seeded area is second.
  { id: "tab-tasks", requires: "[data-testid=\"task-db-row\"]", seed: { tabSlots: ["tasks", "graph", "mail"], barTabCount: 3 }, steps: [{ click: ".m-tabbar .m-tab", nth: 1 }] },
  { id: "tab-graph", requires: "[data-testid=\"graph-tools\"]", seed: { tabSlots: ["graph", "tasks", "mail"], barTabCount: 3 }, steps: [{ click: ".m-tabbar .m-tab", nth: 1 }] },
  { id: "settings", requires: "[data-testid=\"settings-vault-block\"]", steps: [{ click: SETTINGS_BTN }] },
  { id: "settings-appearance", requires: "[data-testid=\"theme-card-custom-edit\"]", steps: settingsArea("appearance") },
  { id: "settings-editor", requires: "[data-testid=\"appbar-area-editor\"]", steps: settingsArea("editor") },
  { id: "settings-about", requires: "[data-testid=\"appbar-area-about\"]", steps: settingsArea("about") },
  { id: "settings-cloud-accounts", requires: "[data-testid=\"cloudacct-connect\"]", steps: settingsArea("cloudAccounts") },
  { id: "settings-sync", requires: ".m-statcard-meta", steps: settingsArea("sync") },
  { id: "settings-security", requires: "[data-testid=\"appbar-area-security\"]", steps: settingsArea("security") },
  { id: "settings-pim", requires: "[data-testid=\"pim-account-add\"]", steps: settingsArea("pim") },
  { id: "settings-mail", requires: "[data-testid=\"mail-account-add\"]", steps: settingsArea("mail") },
  { id: "settings-content", requires: "[data-testid=\"appbar-area-content\"]", steps: settingsArea("content") },
  { id: "settings-backup", requires: "[data-testid=\"appbar-area-backup\"]", steps: settingsArea("backup") },
  // "Bars & areas" is the navigation bar on a phone; since S39 it is the shared
  // catalog's area rather than a mobile-only settings row.
  { id: "settings-navbar", requires: "[data-testid=\"navbar-count\"]", steps: settingsArea("bars") },
  // The two areas the phone gained in S39 — the matrix has to see them, or the
  // step that adds them compares as "nothing changed".
  { id: "settings-behavior", requires: "[data-testid=\"appbar-area-behavior\"]", steps: settingsArea("behavior") },
  { id: "settings-maintenance", requires: "[data-testid=\"open-import\"]", steps: settingsArea("maintenance") },
  // The import wizard's first step (S41). It opens from maintenance; the later
  // steps need a picked file, which a headless run cannot supply.
  {
    id: "import-wizard",
    requires: "[data-testid=\"import-subfolder\"]",
    steps: [...settingsArea("maintenance"), { click: '[data-testid="open-import"]' }],
  },
  { id: "vaults", requires: "[data-testid=\"vault-details\"]", steps: [{ click: SETTINGS_BTN }, { click: '[data-testid="settings-vault-block"]' }] },
  // The vault DETAIL page — the matrix carried only the list, so S36's rebuild
  // of the most overloaded surface in the app would have been invisible to it.
  {
    id: "vault-detail",
    requires: ".m-statcard-meta",
    steps: [
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-details"]' },
    ],
  },
  // The two destinations the vault detail gained in N4.3 (the sync chain and
  // the diagnostics report) are NOT in this catalog: the fixture's vault has no
  // provider, so the rows that lead to them do not exist and an entry here
  // would fail on every run — a permanently red line teaches the eye to skip
  // failures. They stay in the loop's list of what the fixture cannot show.
  /**
   * The four surfaces the matrix could never show (rework N0.1). Each one is
   * the picture that a rebuild step in N3/N4/N6/N7 has to be judged against —
   * without them, "nothing changed" was the only possible verdict.
   */
  // The graph WITH a graph. `settings-cloud-accounts` above shows the settings
  // catalog entry; this is the accounts surface itself, now carrying accounts.
  { id: "cloud-accounts", requires: "[data-testid=\"cloudacct-connect\"]", steps: settingsArea("cloudAccounts") },
  // What the chevron promises since N4.2: THIS account, not the list of every
  // calendar account there is.
  {
    id: "cloud-account-detail",
    requires: "[data-testid=\"cloudacct-detail\"]",
    steps: [...settingsArea("cloudAccounts"), { click: '[data-testid="cloudacct-row"]', nth: 0 }],
  },
  // An attachments folder: non-Markdown files in the browse list. Addressed by
  // its name rather than by position — the tree's ordering is not this
  // surface's subject, and an `nth` would silently photograph a folder of
  // notes the day the sort changes.
  {
    id: "attachments",
    requires: "[data-testid=\"browse-filter\"]",
    steps: [{ click: '[data-testid="navigator-files"]' }, { click: '.pv-grouprow:has-text("Anhaenge")' }],
  },
  /**
   * The vault detail of a CLOUD vault. `vault-detail` above shows the local
   * one, which has no provider and therefore never renders the sync chain,
   * the diagnostics block or most of the nine full-width buttons § 3.1 is
   * about — the worst surface in the app was photographed in its mildest
   * state. This is the one the rebuild in N3.1/N4.3 gets judged against.
   */
  {
    id: "vault-detail-cloud",
    requires: ".m-statcard-meta",
    steps: [
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-details"]', nth: 1 },
    ],
  },
  /**
   * A vault with genuinely nothing in it — the empty state nobody had seen.
   * The vault rows carry no per-vault test id, so the fixture's second
   * registry entry is addressed by position; switching vaults reboots the
   * shell, hence the beat afterwards.
   */
  {
    id: "empty-vault",
    requires: ".pv-empty",
    steps: [
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-row"]', nth: 1 },
      { wait: 2500 },
    ],
  },
  /**
   * The five surfaces a CONNECTED vault brings with it (S11).
   *
   * Until now the fixture had a vault with no provider and one that is
   * paused, so these were carried as unverified: the rows that lead here are
   * gated on an active connection, and a catalog entry would have failed on
   * every run — a permanently red line teaches the eye to skip failures.
   */
  {
    id: "vault-detail-connected",
    requires: "[data-testid=\"vault-sync-chain\"]",
    steps: [
      ...TO_CLOUD_VAULT,
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-details"]', nth: 2 },
    ],
  },
  {
    id: "sync-chain",
    requires: "[data-testid=\"sync-chain\"]",
    steps: [
      ...TO_CLOUD_VAULT,
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-details"]', nth: 2 },
      { click: '[data-testid="vault-sync-chain"]' },
      { wait: 400 },
    ],
  },
  {
    id: "sync-diagnostics",
    requires: "[data-testid=\"sync-diagnostics\"]",
    steps: [
      ...TO_CLOUD_VAULT,
      { click: SETTINGS_BTN },
      { click: '[data-testid="settings-vault-block"]' },
      { click: '[data-testid="vault-details"]', nth: 2 },
      { click: '[data-testid="vault-sync-diagnostics"]' },
      { wait: 400 },
    ],
  },
  // Fresh, valid runtime with owner/device, invited member, group and slice.
  // The provider remains offline; no destructive remote action is exercised.
  {
    id: "security-area-active", requires: ".m-security-tabs",
    steps: [...TO_CLOUD_VAULT, ...settingsArea("security")],
    expectedText: [".m-page", "Pixel (Fixture)"],
  },
  {
    id: "security-team", requires: ".m-revoke",
    steps: [...TO_CLOUD_VAULT, ...settingsArea("security"), { click: '.m-security-tabs button:has-text("Team")' }],
    expectedText: [".m-page", "Ben Beispiel"],
    fitButtons: ".m-revoke button",
  },
  {
    id: "security-slices", requires: ".m-security-tabs",
    steps: [...TO_CLOUD_VAULT, ...settingsArea("security"), { click: '.m-security-tabs button:has-text("Vault Slices")' }],
    expectedText: [".m-page", "Team-Handbuch"],
  },
  /**
   * The Obsidian corner (TestFlight feedback Build 91, P0). Three surfaces
   * whose `requires` name the thing the tester saw missing; each turns green
   * with its package and is red — not absent — until then.
   */
  {
    // The conflict card at 375 pt with both buttons — the picture the tester
    // sent, letter by letter, until the Banner learned to wrap (P1).
    id: "note-conflict",
    requires: ".pv-banner--warning .pv-banner-actions",
    steps: [{ click: '.m-page .pv-grouprow:has-text("Inbox")' }, { click: '.pv-grouprow:has-text("Notiz 1")', nth: 0 }, { wait: 500 }],
  },
  {
    // The daily note with a bare-basename embed: the picture is the image
    // widget itself, which the editor could not resolve before P3.
    id: "note-daily-embed",
    requires: ".m-editor .cm-content img",
    steps: [{ click: '.m-page .pv-grouprow:has-text("Tagebuch")' }, { click: '.pv-grouprow:has-text("26.08.31")' }, { wait: 800 }],
  },
  {
    // A tag-sourced database on the pinboard after its FAB: the new entry
    // has nowhere to go yet, so the storage-folder question comes first —
    // the surface whose quick-add once opened the configuration sheet in
    // silence (P2). Since the "New entry" page (plan Befunde 2026-09-24, E17)
    // the question comes before the draft exists, not after typing.
    id: "base-pinboard-tags",
    requires: ".m-sheet-backdrop--dialog .m-sheet-inputrow",
    steps: [
      { click: '[data-testid="navigator-databases"]' },
      { click: '.m-page .pv-grouprow:has-text("Zettel")' },
      { click: ".m-fab-float" },
      { wait: 400 },
    ],
  },
  {
    // The Today card with a daily note that EXISTS under the dotted format
    // (seeded for today): it has to read "open", not "create" (P4).
    id: "today-daily-exists",
    requires: '[data-testid="today-daily-open"]',
    steps: area("today"),
  },
  /** One account carrying THREE services — the card the local vault cannot show. */
  {
    id: "cloud-account-services",
    requires: "[data-testid=\"cloudacct-detail\"]",
    steps: [
      ...TO_CLOUD_VAULT,
      ...settingsArea("cloudAccounts"),
      { click: '[data-testid="cloudacct-row"]', nth: 0 },
      { wait: 400 },
    ],
  },
];

/* -------------------------------------------------------------------- args */

function parseArgs(argv) {
  const out = { out: "screenshots/baseline", port: 1441, themes: null, only: null, baseUrl: null, compare: null, dev: false, viewport: null, lang: "de", surfaces: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out") out.out = argv[++i];
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--themes") out.themes = argv[++i].split(",").map((s) => s.trim());
    else if (a === "--only") out.only = argv[++i].split(",").map((s) => s.trim());
    else if (a === "--base-url") out.baseUrl = argv[++i];
    else if (a === "--landscape") out.landscape = true;
    else if (a === "--tablet") out.viewport = "tablet";
    else if (a === "--tablet-landscape") out.viewport = "tablet-landscape";
    else if (a === "--viewport") {
      const m = /^(\d+)x(\d+)$/.exec(argv[++i] ?? "");
      if (!m) throw new Error("--viewport wants WIDTHxHEIGHT, e.g. 390x844");
      out.viewport = { width: Number(m[1]), height: Number(m[2]) };
    } else if (a === "--lang") {
      out.lang = argv[++i];
      if (!LANGUAGES[out.lang]) throw new Error(`unknown language: ${out.lang} (one of ${Object.keys(LANGUAGES).join(", ")})`);
    } else if (a === "--surfaces") out.surfaces = argv[++i];
    else if (a === "--dev") out.dev = true;
    else if (a === "--compare") out.compare = [argv[++i], argv[++i]];
    else throw new Error(`unknown option: ${a}`);
  }
  return out;
}

/* ----------------------------------------------------------------- compare */

async function hashDir(dir) {
  const files = {};
  for (const theme of await readdir(dir).catch(() => [])) {
    const themeDir = join(dir, theme);
    for (const name of await readdir(themeDir).catch(() => [])) {
      if (!name.endsWith(".png")) continue;
      const buf = await readFile(join(themeDir, name));
      files[`${theme}/${name}`] = createHash("sha256").update(buf).digest("hex");
    }
  }
  return files;
}

async function compare(a, b) {
  const [ha, hb] = [await hashDir(a), await hashDir(b)];
  const keys = [...new Set([...Object.keys(ha), ...Object.keys(hb)])].sort();
  const changed = [];
  const onlyA = [];
  const onlyB = [];
  let same = 0;
  for (const k of keys) {
    if (!hb[k]) onlyA.push(k);
    else if (!ha[k]) onlyB.push(k);
    else if (ha[k] !== hb[k]) changed.push(k);
    else same += 1;
  }
  console.log(`identical: ${same}`);
  console.log(`changed:   ${changed.length}`);
  for (const k of changed) console.log(`  ~ ${k}`);
  if (onlyA.length) console.log(`only in ${a}:\n${onlyA.map((k) => `  - ${k}`).join("\n")}`);
  if (onlyB.length) console.log(`only in ${b}:\n${onlyB.map((k) => `  + ${k}`).join("\n")}`);
  return changed.length === 0 && onlyA.length === 0 && onlyB.length === 0;
}

/* -------------------------------------------------------------- dev server */

async function waitForServer(url, timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > until) throw new Error(`dev server did not come up at ${url}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

function runOnce(cmd, cmdArgs) {
  return new Promise((res, rej) => {
    const child = spawn(cmd, cmdArgs, { cwd: APP_DIR, stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
    child.on("error", rej);
    child.on("exit", (code) => (code === 0 ? res() : rej(new Error(`${cmd} ${cmdArgs.join(" ")} exited ${code}`))));
  });
}

/**
 * A server already on the port would be silently served INSTEAD of this build —
 * the run would compare against a stale bundle and could report "identical" for
 * a change that is in fact visible. Refuse rather than lie.
 */
async function assertPortFree(port) {
  const res = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(700) }).catch(() => null);
  if (res) {
    throw new Error(
      `port ${port} already serves something — a leftover server would be captured instead of this build. ` +
        `Stop it (or pass --port) and run again.`
    );
  }
}

/**
 * Starts the preview server in its OWN process group.
 *
 * Execute Vite with the current Node runtime directly: no platform-specific
 * npx.cmd shell and no grandchild can remain listening after a Windows run.
 */
function startServer(port, dev) {
  const cmdArgs = dev
    ? [join(APP_DIR, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort"]
    : [join(APP_DIR, "node_modules/vite/bin/vite.js"), "preview", "--port", String(port), "--strictPort"];
  const child = spawn(process.execPath, cmdArgs, { cwd: APP_DIR, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true });
  child.on("error", error => process.stderr.write(`preview failed: ${error.message}\n`));
  child.stdout.on("data", () => {});
  child.stderr.on("data", (d) => process.stderr.write(String(d)));
  return child;
}

function stopServer(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") { child.kill("SIGTERM"); return; }
    process.kill(-child.pid, "SIGTERM"); // negative pid = the whole group
  } catch {
    child.kill("SIGTERM");
  }
}

/* ---------------------------------------------------------------- capture */

/** Taps the release highlights away when this start owes them. */
async function dismissWhatsNew(page) {
  const sheet = page.locator(WHATS_NEW_SHEET);
  if ((await sheet.count()) === 0) return;
  // Addressed by test id, not by a style class: a class is a look and moves
  // with every redesign step — and when it moves, the sheet silently stays
  // open and blocks every later click, which reads like a broken app.
  await sheet.locator('[data-testid="whats-new-close"]').click({ timeout: 4000 });
  await page.waitForTimeout(300);
}

async function runSteps(page, surface, dir) {
  for (const step of surface.steps) {
    if (step.wait) {
      await page.waitForTimeout(step.wait);
      continue;
    }
    if (step.fill) {
      const field = page.locator(step.fill).nth(step.nth ?? 0);
      await field.waitFor({ state: "visible", timeout: 8000 });
      await field.fill(step.text ?? "");
      await page.waitForTimeout(400);
      continue;
    }
    if (step.press) {
      await page.keyboard.press(step.press);
      await page.waitForTimeout(400);
      continue;
    }
    if (step.eval) {
      await page.evaluate(step.eval);
      await page.waitForTimeout(300);
      continue;
    }
    // Scrolls every region that scrolls on its own (the list of a screen, the
    // page) by the same amount: the photo then shows the part below the fold.
    if (step.scrollBy) {
      await page.evaluate((y) => {
        for (const el of document.querySelectorAll(".m-scroll, .m-page, main")) el.scrollTop += y;
      }, step.scrollBy);
      await page.waitForTimeout(400);
      continue;
    }
    // An intermediate photo inside one surface (a menu open, then scrolled).
    if (step.shot) {
      await page.mouse.move(-10, -10);
      await page.screenshot({ path: join(dir, `${surface.id}__${step.shot}.png`) });
      continue;
    }
    // Bringing a surface's LOWER half into view is the only way to photograph
    // it: a phone screen is 812 px and several surfaces are longer (N9.4).
    if (step.scrollTo) {
      // `nth: -1` means the last match — "scroll to the end of this list"
      // survives a fixture that grows, a fixed index does not.
      const all = page.locator(step.scrollTo);
      const target = step.nth === -1 ? all.last() : all.nth(step.nth ?? 0);
      await target.waitFor({ state: "attached", timeout: 8000 });
      await target.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      continue;
    }
    const loc = page.locator(step.click).nth(step.nth ?? 0);
    // `optional` steps are for state that may ALREADY hold (S11): switching to
    // the connected vault persists for the whole context, so every surface
    // after the first one would otherwise fail on a switch it does not need.
    // The vault row of the ACTIVE vault is disabled, which is what "already
    // there" looks like in the DOM — Playwright would wait out its timeout on
    // it. Skipping is only allowed where doing nothing leaves the same state,
    // never as a way to let a genuinely missing element pass.
    if (step.optional && ((await loc.count()) === 0 || !(await loc.isEnabled()))) continue;
    await loc.waitFor({ state: "visible", timeout: 8000 });
    await loc.click();
    await page.waitForTimeout(500);
  }
}

/**
 * First boot of a context: lets the app seed its welcome vault, then adds the
 * fixture on top and reloads so the indexer picks everything up. Returns the
 * evidence the run needs — how many files and links the index really holds.
 * A capture that cannot prove this must report its surfaces as unverified
 * rather than green (rework N0.1).
 */
async function seedContext(context, baseUrl, sql, themeId, workspaceStorage) {
  const settings = { ...BASE_SETTINGS, ...THEMES[themeId] };
  const page = await context.newPage();
  await page.addInitScript((entries) => {
    for (const [key, value] of entries) globalThis.localStorage.setItem(key, value);
  }, [[SETTINGS_KEY, JSON.stringify(settings)], FIXTURE_CONFLICT_SEED]);
  try {
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".m-appbar, .m-onboard, .m-page", { timeout: 20_000 });
    await page.waitForTimeout(1500); // welcome vault seeds on the first load
    await seedFixtureContent(page, {
      notes: [
        ...FIXTURE_NOTES,
        ...FIXTURE_TASKS,
        ["Projekte.base", FIXTURE_BASE],
        ["Aufgaben.base", FIXTURE_TASK_BASE],
        ["Zettel.base", FIXTURE_ZETTEL_BASE],
        fixtureDailyToday(FIXED_TIME),
        [".plainva/bookmarks.json", FIXTURE_BOOKMARKS],
      ],
      attachments: FIXTURE_ATTACHMENTS,
      storage: { ...fixtureStorage(), ...workspaceStorage },
      cloudNotes: FIXTURE_CLOUD_NOTES,
      cloudVaultId: CLOUD_VAULT,
    });
    // Calendar accounts live in the index database, not in Preferences.
    sql.seedPim("plainva-index");
    // The connected vault keeps its own index database (isolation), so its
    // calendar account is seeded there.
    sql.seedCloudPim(`plainva-${CLOUD_VAULT}`);
    // Reload so the indexer walks the enlarged vault.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".m-appbar, .m-onboard, .m-page", { timeout: 20_000 });
    await page.waitForTimeout(3000);
  } finally {
    await page.close();
  }
  return {
    files: sql.count("plainva-index", "files"),
    links: sql.count("plainva-index", "links"),
    pimAccounts: sql.count("plainva-index", "pim_accounts"),
  };
}

/** Resolves the CSS-pixel viewport a run was asked for. */
function viewportFor(args) {
  if (args.viewport && typeof args.viewport === "object") return args.viewport;
  if (args.viewport === "tablet") return VIEWPORT_TABLET;
  if (args.viewport === "tablet-landscape") return VIEWPORT_TABLET_LANDSCAPE;
  return args.landscape ? VIEWPORT_LANDSCAPE : VIEWPORT;
}

async function captureTheme(browser, themeId, baseUrl, outDir, surfaces, viewport = VIEWPORT, workspaceStorage = {}) {
  const dir = join(outDir, themeId);
  await mkdir(dir, { recursive: true });
  const results = [];
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: DEVICE_SCALE,
    isMobile: true,
    hasTouch: true,
    locale: LANGUAGES[runLanguage],
    colorScheme: THEMES[themeId].themeMode === "dark" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(8000);
  context.setDefaultNavigationTimeout(45_000);
  // Nothing leaves localhost. The fixture carries credentials that open
  // nothing, and a capture must not knock on a live provider with them: the
  // first run with a seeded calendar credential sent it to Microsoft's token
  // endpoint and photographed the 400 it got back (5.7). A blocked request
  // fails like a network outage, which is a state the app has a face for.
  const origin = new URL(baseUrl).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort("blockedbyclient"));
  const mail = await installMailFixture(context);
  // Relative timestamps ("in dieser Minute") and today's date would make two
  // runs differ for no reason, and a comparison that always reports noise is
  // worth nothing. Only the clock READING is fixed — timers keep running, so
  // the boot sequence is untouched.
  await context.clock.setFixedTime(FIXED_TIME);

  // A real SQLite behind the app, then the content the surfaces need. Both
  // belong to the CONTEXT: the index has to stay warm across the surfaces of
  // one theme, or every page would re-index and the pictures would catch it
  // half-built.
  const sql = await installSqlBridge(context);
  const index = await seedContext(context, baseUrl, sql, themeId, workspaceStorage);
  index.mail = mail;
  process.stdout.write(
    `  fixture: ${index.files} files, ${index.links} links, ${index.pimAccounts} calendar account(s)\n`,
  );

  for (const surface of surfaces) {
    const settings = { ...BASE_SETTINGS, ...THEMES[themeId], ...(surface.seed ?? {}) };
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(String(e.message)));
    await page.addInitScript(
      (entries) => {
        for (const [key, value] of entries) globalThis.localStorage.setItem(key, value);
        // The legacy bar fields are migrated into the shared bar model ONCE per
        // vault, and the vault outlives the page: without this, only the first
        // surface's seed ever decided the bar, and every later `seed` was
        // silently ignored — which is how `tab-tasks` and `tab-graph` came to
        // capture the Today screen instead of the tab routes they exist to
        // exercise. Dropping the migrated key lets each surface migrate afresh.
        for (const key of Object.keys(globalThis.localStorage)) {
          if (key.includes("barLayout_")) globalThis.localStorage.removeItem(key);
          // Since e6fee8cc (2026-09-03) the app reopens the note you left it
          // in. The memory is per vault and outlives the page, so every surface
          // after `note-read` would start INSIDE that note instead of on the
          // home screen its steps expect - fifty surfaces failed in one cascade
          // (5.7). Each surface starts where a fresh install starts.
          if (key.startsWith("plainva-last-open-")) globalThis.localStorage.removeItem(key);
          // The full navigation session superseded last-open memory. Reset it
          // too, otherwise every later scenario reopens the previous note.
          if (key.startsWith("plainva-nav-")) globalThis.localStorage.removeItem(key);
        }
      },
      [[SETTINGS_KEY, JSON.stringify(settings)], FIXTURE_CONFLICT_SEED],
    );
    try {
      await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
      // The shell is up once either the onboarding or the app bar rendered.
      await page.waitForSelector(".m-appbar, .m-onboard, .m-page", { timeout: 20_000 });
      await page.waitForTimeout(1200); // first context seeds the welcome vault
      await dismissWhatsNew(page);
      await runSteps(page, surface, dir);
      // Park the pointer outside the viewport before the shutter. A click
      // leaves the virtual mouse where it landed, and after a sheet closes the
      // NEW surface has whatever sits under that spot — so a card came out
      // painted in `--state-hover` (measured: the accent at 8%). A picture that
      // shows a hover nobody is performing sends the reviewer hunting for a
      // tint that does not exist; on a touch device there is no hover at all.
      await page.mouse.move(-10, -10);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(dir, `${surface.id}.png`) });
      // The picture exists; whether it shows its SUBJECT is a separate
      // question, and the run has answered it wrongly twice: `base-calendar`
      // photographed the views sheet for months, and `security-area-active`
      // photographed a status card while claiming people, groups and slices.
      // Both were counted as covered. `requires` turns "shows what its name
      // says" from a comment into a check.
      if (surface.requires && (await page.locator(surface.requires).count()) === 0) {
        throw new Error(`surface shows nothing matching its subject (${surface.requires})`);
      }
      if (surface.expectedCount) {
        const [selector, count] = surface.expectedCount;
        if (await page.locator(selector).count() !== count) throw new Error(`expected ${count} visible subjects: ${selector}`);
      }
      if (surface.expectedText) {
        const [selector, expected] = surface.expectedText;
        if (!(await page.locator(selector).allTextContents()).join(" ").includes(expected)) throw new Error(`missing subject text: ${expected}`);
      }
      if (surface.fitButtons) {
        const clipped = await page.locator(surface.fitButtons).evaluateAll(buttons => buttons.filter(button => {
          const box = button.getBoundingClientRect(), row = button.closest(".pv-grouprow")?.getBoundingClientRect();
          return !row || box.left < row.left || box.right > row.right || button.scrollWidth > button.clientWidth + 1;
        }).map(button => button.textContent));
        if (clipped.length) throw new Error(`clipped actions: ${clipped.join(", ")}`);
      }
      // Nothing may make the document wider than the window (finding
      // 2026-08-21). A picture cannot show this — the shutter crops at the
      // viewport, so a surface that scrolls sideways photographs exactly like
      // one that does not, which is how a tablet shipped with every screen
      // scrollable. One measurement per surface, at the size the run is in.
      const overflow = await page.evaluate(() => {
        /* global document, window */ // this callback runs in the page, not in Node
        // The shell clips the horizontal axis as a safety net, and a clipped
        // box reports its BORDER width — so asking the root alone would report
        // "fits" for exactly the layout the net is hiding. The measurement goes
        // one level in, where the overflow is still visible: content that has
        // to be clipped is unreachable content, net or no net.
        const app = document.querySelector(".m-app");
        const inner = window.innerWidth;
        const scroll = Math.max(document.documentElement.scrollWidth, app ? app.scrollWidth : 0);
        // Name the offenders, not just the number: the element that is too wide
        // usually sits two levels below the one that scrolls, and "1219px in a
        // 1024px window" sends the next reader hunting for it by hand.
        const offenders = [];
        if (scroll > inner + 1) {
          const walk = (el, depth) => {
            if (depth > 10) return;
            for (const child of el.children) {
              const r = child.getBoundingClientRect();
              if (r.right > inner + 1 || r.width > inner + 1) {
                const cls = (child.className || "").toString().trim().split(/\s+/).slice(0, 2).join(".");
                offenders.push(child.tagName.toLowerCase() + (cls ? "." + cls : "") + " " + Math.round(r.width) + "px @" + Math.round(r.left));
              }
              walk(child, depth + 1);
            }
          };
          walk(document.body, 0);
        }
        return { scroll, inner, offenders: offenders.slice(0, 6) };
      });
      if (overflow.scroll > overflow.inner + 1) {
        throw new Error(
          `scrolls sideways: ${overflow.scroll}px of content in a ${overflow.inner}px window` +
            (overflow.offenders.length ? ` - ${overflow.offenders.join(", ")}` : ""),
        );
      }
      results.push({ surface: surface.id, ok: true, problems, ...(surface.unverified ? { unverified: surface.unverified } : {}) });
      process.stdout.write(`  ${surface.unverified ? "UNVERIFIED" : "ok  "} ${themeId}/${surface.id}\n`);
    } catch (err) {
      results.push({ surface: surface.id, ok: false, error: String(err).split("\n")[0], problems });
      process.stdout.write(`  FAIL ${themeId}/${surface.id} — ${String(err).split("\n")[0]}\n`);
      // What the page showed when it failed is the diagnosis; without it a
      // "waitFor timed out" says only that SOMETHING was not there (5.7 found
      // a fifty-surface cascade this way that the message alone could not name).
      await page.screenshot({ path: join(dir, `${surface.id}.FAIL.png`) }).catch(() => {});
    } finally {
      await page.close();
    }
  }
  await context.close();
  sql.close();
  return { results, index };
}

/* ------------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.compare) {
    const ok = await compare(resolve(APP_DIR, args.compare[0]), resolve(APP_DIR, args.compare[1]));
    process.exit(ok ? 0 : 1);
  }

  const themes = (args.themes ?? Object.keys(THEMES)).filter((t) => {
    if (THEMES[t]) return true;
    throw new Error(`unknown theme: ${t}`);
  });
  runLanguage = args.lang;
  if (args.surfaces) {
    const extra = await import(pathToFileURL(resolve(process.cwd(), args.surfaces)).href);
    const added = extra.default({ area, settingsArea, AREAS_SWITCH, SETTINGS_BTN });
    const known = new Set(SURFACES.map((s) => s.id));
    for (const surface of added) {
      if (known.has(surface.id)) throw new Error(`extra surface ${surface.id} repeats a built-in id`);
      SURFACES.push(surface);
    }
  }
  const surfaces = args.only ? SURFACES.filter((s) => args.only.includes(s.id)) : SURFACES;
  if (surfaces.length === 0) throw new Error("no surfaces selected");

  const outDir = resolve(APP_DIR, args.out);
  const outputWithinRepo = relative(resolve(APP_DIR, "../.."), outDir);
  if (!outputWithinRepo || outputWithinRepo === ".." || outputWithinRepo.startsWith(`..${sep}`) || isAbsolute(outputWithinRepo)) {
    throw new Error("Screenshot output must be a dedicated directory inside the app repository.");
  }
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const baseUrl = args.baseUrl ?? `http://localhost:${args.port}/`;
  let server = null;
  if (!args.baseUrl) {
    await assertPortFree(args.port);
    if (!args.dev) {
      process.stdout.write("building…\n");
      await runOnce(process.execPath, [join(APP_DIR, "node_modules/vite/bin/vite.js"), "build"]);
    }
    server = startServer(args.port, args.dev);
    await waitForServer(baseUrl);
  }

  const workspaceStorage = await workspaceFixtureStorage(CLOUD_VAULT);
  const browser = await chromium.launch();
  const report = {
    capturedAt: new Date().toISOString(),
    viewport: viewportFor(args),
    language: runLanguage,
    deviceScale: DEVICE_SCALE,
    themes: {},
    /** Per theme: what the index actually held — the run's evidence, not a claim. */
    fixture: {},
  };
  try {
    for (const theme of themes) {
      process.stdout.write(`\n[${theme}]\n`);
      const { results, index } = await captureTheme(browser, theme, baseUrl, outDir, surfaces, viewportFor(args), workspaceStorage);
      report.themes[theme] = results;
      report.fixture[theme] = index;
    }
  } finally {
    await browser.close();
    stopServer(server);
  }

  await writeFile(join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const all = Object.values(report.themes).flat();
  const failed = all.filter((r) => !r.ok);
  process.stdout.write(`\n${all.length - failed.length}/${all.length} surfaces captured -> ${outDir}\n`);

  /**
   * Surfaces this harness cannot make show their subject. They are captured
   * anyway — a settled empty state is worth seeing — but they are NEVER
   * counted as covered, because that count is what a reviewer trusts when
   * deciding a surface needs no device.
   */
  const unverified = [...new Map(all.filter((r) => r.unverified).map((r) => [r.surface, r.unverified])).entries()];
  if (unverified.length) {
    process.stdout.write(
      `\n${unverified.length} surface(s) UNVERIFIED — captured, not covered:\n${unverified
        .map(([surface, reason]) => `  ${surface}: ${reason}`)
        .join("\n")}\n`,
    );
  }

  /**
   * The fixture's own gate. Without it the run degrades silently back to what
   * it was: an app with no index, photographed as a set of empty states and
   * reported as covered. An empty index is a BROKEN RUN, not a green one.
   */
  const starved = Object.entries(report.fixture).filter(([, i]) => i.files < FIXTURE_MIN_FILES || i.links < FIXTURE_MIN_LINKS);
  if (starved.length) {
    process.stdout.write(
      `\nfixture starved — the index stayed too small to prove anything:\n${starved
        .map(([theme, i]) => `  ${theme}: ${i.files} files (need ${FIXTURE_MIN_FILES}), ${i.links} links (need ${FIXTURE_MIN_LINKS})`)
        .join("\n")}\nEvery surface in this run is UNVERIFIED.\n`,
    );
    process.exit(1);
  }

  if (failed.length) {
    process.stdout.write(`failed: ${failed.map((f) => f.surface).join(", ")}\n`);
    process.exit(1);
  }
}

await main();
