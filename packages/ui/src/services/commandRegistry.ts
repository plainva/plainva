import type { LucideIcon } from "lucide-react";
import {
  Calendar, Columns2, Download, FileText, FolderOpen,
  Gauge, Keyboard, ListChecks, Mail, MessageSquare, Moon, NotebookText, Palette, Pencil, Printer, RefreshCw, Replace,
  Rows2, Save, Search, Settings, Sparkles, SquareArrowOutUpRight, Trash2, Type, Waypoints, X,
} from "lucide-react";
import { NEW_ITEM_ORDER, NEW_ITEMS, type NewHandlers, type NewItemId } from "../lib/newCatalog";
import { TODAY_ICON } from "../lib/dayIcons";
import type { SkillView } from "../ai/aiSkills";

/**
 * Command registry (plan Designsprache 2026-07-05, P9/L11/E7). One central
 * list of app commands feeding the command palette. Titles reuse the existing
 * i18n keys of the actions they trigger — the palette introduces no parallel
 * vocabulary. Handlers are injected by the shell (deps), so commands stay
 * declarative and testable.
 *
 * Shared since S15: both shells build their palette from this one list, and
 * the phone leaves out what it cannot serve. That is why every dep is
 * OPTIONAL and a command whose handler is missing is not built at all — a
 * command that appears and does nothing is worse than one that is honestly
 * absent. Absent must never mean forgotten, so each shell has a drift guard
 * that reads its REAL wiring and holds it against `commandInventory()` below.
 * The desktop's (commandRegistry.test.ts, reading AppShell.tsx) wants every
 * dep wired; the phone's (mobileCommands.test.ts, reading App.tsx) wants
 * every command it leaves out named, with the parity-catalog entry that says
 * why.
 *
 * No count stands here on purpose: this comment said "39 commands" while the
 * list grew to 47, and the guard beside it checked a fixture seven handlers
 * short. The list below is the count.
 *
 * Groups and icons live here too (E6), so both shells present the same
 * vocabulary in the same order instead of each inventing one.
 */

export type CommandGroup = "create" | "open" | "note" | "view" | "vault" | "app";

/** Presentation order of the groups — the palette renders them like this. */
export const COMMAND_GROUPS: CommandGroup[] = ["create", "open", "note", "view", "vault", "app"];
export interface AppCommand {
  id: string;
  group: CommandGroup;
  icon: LucideIcon;
  /** i18n key + German fallback for the title. */
  titleKey: string;
  titleDefault: string;
  /** A title that is no key — a skill the user named themselves (plan KI-Harness P3). */
  title?: string;
  /** Shortcut hint shown right-aligned ("Mod" is localized by the palette). */
  hint?: string;
  run: () => void;
  /** Hidden when false (e.g. file-scoped commands without an active file). */
  isAvailable?: () => boolean;
}

export interface CommandDeps {
  newItem?: (kind: "file" | "folder" | "base", opts?: { fromTemplate?: boolean }) => void;
  openDailyNote?: () => void;
  /**
   * A new term and a new task from anywhere (Design-Runde E4): the shell opens
   * the calendar or the task list and asks it to start one. Both shells pass
   * these, so the "New …" catalog's second group exists on the phone and the
   * desktop alike.
   */
  newEvent?: () => void;
  newTask?: () => void;
  /** Opens the journal capture (Mod+Shift+J): one line into today's daily note. */
  newJournalEntry?: () => void;
  /** Asks the AI (Mod+J, plan KI-Harness §19.1); absent while the per-device switch is off. */
  openAi?: () => void;
  /** The skills a person can start now, as every entry point shows them (plan KI-Harness P3). */
  aiSkills?: readonly SkillView[];
  /** Starts a skill in a new conversation, bound to it from the first message. */
  runAiSkill?: (id: string) => void;
  openQuickSwitcher?: () => void;
  openTemplatePicker?: () => void;
  openGraph?: () => void;
  openTasks?: () => void;
  openCalendar?: () => void;
  /** Opens the journal stream over all daily notes. */
  openJournal?: () => void;
  /** Opens "Today": one day on one surface (plan C5). The phone's Today is a tab of its bar. */
  openToday?: () => void;
  openMail?: () => void;
  /** Every open comment in the vault, grouped by note (Stufe D, D9). */
  openComments?: () => void;
  /**
   * Opens the communications window: mail beside the calendar in one auxiliary
   * window (multi-window P4, plan E4). Desktop only by construction — the
   * phone has one screen, and the mobile shell simply never passes it.
   */
  openCommsWindow?: () => void;
  /**
   * Opens a second full window: the same shell again, on another monitor
   * (multi-window stage C). Desktop only, like the one above — and it is the
   * only way in, so a missing entry here means the stage is unreachable.
   */
  openSecondWindow?: () => void;
  /**
   * Opens the vault line's menu, where another vault can be opened HERE or in
   * a window of its own (stage D). The palette is the second door to it; the
   * first is the vault line itself, which is easy to miss at the foot of a
   * sidebar that may be collapsed.
   */
  openVaultWindow?: () => void;
  /** Mail-raus (stage 6): active-note actions, gated like print/export. */
  copyNoteAsEmail?: () => void;
  sendNoteViaMailto?: () => void;
  saveNoteAsMailDraft?: () => void;
  openFindReplace?: () => void;
  split?: (direction: "vertical" | "horizontal") => void;
  toggleLeftSidebar?: () => void;
  toggleRightSidebar?: () => void;
  /** Collapses both sidebars; invoking again restores the previous layout (P7.4). */
  toggleFocusMode?: () => void;
  toggleTheme?: () => void;
  themeTogglePinned?: () => boolean;
  openSettings?: () => void;
  openShortcuts?: () => void;
  activePath?: () => string | null;
  showVersionHistory?: (path: string) => void;
  backupNow?: () => void;
  updateAllIndexes?: () => void;
  switchVault?: () => void;
  /** Prints the active pane's read view (P3.10). */
  printActive?: () => void;
  /**
   * True when the active document is a markdown note.
   *
   * Named `canPrint` until 2026-08-20, which read like a print-only flag and
   * was noted as one: on the phone it is set while `printActive` is not, so it
   * looked like a flag that could never gate anything. It gates every
   * note-scoped command in this registry — reading/editing, source mode,
   * print, export, save-as-template, the three mail entries — and the phone's
   * reading/editing and export hang off it. The name was the defect, not the
   * flag.
   */
  hasActiveNote?: () => boolean;
  /** Exports the active note as a standalone .md copy (issue #6). */
  exportActiveMarkdown?: () => void;
  /** Creates a fresh template in the vault's template folder (issue #6). */
  createTemplate?: () => void;
  /** Copies the active note into the template folder (issue #6 follow-up). */
  saveActiveAsTemplate?: () => void;
  /** Toggles the active editor between reading and editing (Mod+E). */
  toggleReadEdit?: () => void;
  /** Toggles the active editor between live preview and Markdown source (Mod+Shift+E). */
  toggleSourceMode?: () => void;
  /** Renames the active note (F2). */
  renameActive?: () => void;
  /** Closes the active tab (Mod+W). */
  closeActiveTab?: () => void;
  /** Reopens the last closed tab (Mod+Shift+T). */
  reopenClosedTab?: () => void;
  /** Opens the PKM Import Wizard dialog. */
  openImport?: () => void;
  /** Reconciles the index with the disk (and the cloud, on a synced vault) — P1. */
  refreshVault?: () => void;
  /** Drops the index and re-parses every file, with a progress bar — P1. */
  rebuildIndex?: () => void;
}

/** A command's title in the user's language: its own title when it has one, otherwise its key. */
export function commandTitle(t: (key: string, options: { defaultValue: string }) => string, command: AppCommand): string {
  return command.title ?? t(command.titleKey, { defaultValue: command.titleDefault });
}

export function buildAppCommands(d: CommandDeps): AppCommand[] {
  const p = () => d.activePath?.() ?? null;
  const note = () => d.hasActiveNote?.() === true;
  // The skills are data, not a handler: only a real list makes commands (the inventory's probe answers
  // every key with a function), and the handler is read even when the list is empty.
  const runAiSkill = d.runAiSkill;
  const aiSkills = Array.isArray(d.aiSkills) ? d.aiSkills : [];
  // `need` is the whole contract: a command exists only where its handler does.
  const cmds: Array<AppCommand | null> = [
    need(d.openImport, (run) => ({ id: "import-pkm", group: "vault", icon: Download, titleKey: "import.openWizard", titleDefault: "Aus anderer App importieren...", run })),
    // The create group IS the "New …" catalog (Design-Runde E4): same entries,
    // same order as the sidebar menu, the ribbon and the phone's FAB.
    ...NEW_ITEM_ORDER.map((id) => newCommand(id, newHandlersOf(d))),
    need(d.openQuickSwitcher, (run) => ({ id: "open-file", group: "open", icon: Search, titleKey: "editor.openFile", titleDefault: "Datei öffnen", hint: "Mod+O", run })),
    need(d.openTemplatePicker, (run) => ({ id: "insert-template", group: "note", icon: FileText, titleKey: "shortcuts.insertTemplate", titleDefault: "Vorlage einfügen", hint: "Mod+Alt+T", run })),
    need(d.saveActiveAsTemplate, (run) => ({ id: "template-from-note", group: "note", icon: Save, titleKey: "editor.saveAsTemplate", titleDefault: "Aktuelle Notiz als Vorlage speichern", run, isAvailable: note })),
    need(d.openGraph, (run) => ({ id: "open-graph", group: "open", icon: Waypoints, titleKey: "graph.open", titleDefault: "Graph öffnen", hint: "Mod+Shift+G", run })),
    need(d.openTasks, (run) => ({ id: "open-tasks", group: "open", icon: ListChecks, titleKey: "tasks.openTasks", titleDefault: "Aufgaben öffnen", run })),
    need(d.openCalendar, (run) => ({ id: "open-calendar", group: "open", icon: Calendar, titleKey: "pim.openCalendar", titleDefault: "Kalender öffnen", run })),
    need(d.openToday, (run) => ({ id: "open-today", group: "open", icon: TODAY_ICON, titleKey: "today.open", titleDefault: "Heute öffnen", run })),
    need(d.openJournal, (run) => ({ id: "open-journal", group: "open", icon: NotebookText, titleKey: "journal.open", titleDefault: "Journal öffnen", run })),
    need(d.openAi, (run) => ({ id: "ask-ai", group: "open", icon: Sparkles, titleKey: "ai.ask", titleDefault: "KI fragen", hint: "Mod+J", run })),
    ...aiSkills.map((skill) => need(runAiSkill, (run) => ({ id: skill.commandId, group: "open" as const, icon: skill.icon, titleKey: "ai.skills.title", titleDefault: skill.title, title: skill.title, run: () => run(skill.id) }))),
    need(d.openMail, (run) => ({ id: "open-mail", group: "open", icon: Mail, titleKey: "mail.openMail", titleDefault: "E-Mail öffnen", run })),
    need(d.openComments, (run) => ({ id: "open-comments", group: "open", icon: MessageSquare, titleKey: "comments.commentOverview", titleDefault: "Offene Kommentare", run })),
    need(d.openCommsWindow, (run) => ({ id: "open-comms-window", group: "open", icon: SquareArrowOutUpRight, titleKey: "window.openComms", titleDefault: "Kommunikations-Fenster öffnen", run })),
    need(d.openSecondWindow, (run) => ({ id: "open-second-window", group: "open", icon: SquareArrowOutUpRight, titleKey: "window.openSecond", titleDefault: "Zweites Fenster öffnen", run })),
    need(d.openVaultWindow, (run) => ({ id: "open-vault-window", group: "open", icon: FolderOpen, titleKey: "window.openVaultWindow", titleDefault: "Vault in neuem Fenster öffnen", run })),
    need(d.copyNoteAsEmail, (run) => ({ id: "mail-copy-html", group: "note", icon: Mail, titleKey: "mail.copyAsEmail", titleDefault: "Notiz als E-Mail-Text kopieren", run, isAvailable: note })),
    need(d.sendNoteViaMailto, (run) => ({ id: "mail-mailto", group: "note", icon: Mail, titleKey: "mail.sendViaMailto", titleDefault: "Notiz per E-Mail senden (mailto)", run, isAvailable: note })),
    need(d.saveNoteAsMailDraft, (run) => ({ id: "mail-draft", group: "note", icon: Mail, titleKey: "mail.saveDraft", titleDefault: "Notiz als E-Mail-Entwurf ins Postfach", run, isAvailable: note })),
    need(d.openFindReplace, (run) => ({ id: "find-replace-vault", group: "vault", icon: Replace, titleKey: "findReplace.title", titleDefault: "Im Vault suchen & ersetzen", hint: "Mod+Shift+F", run })),
    need(d.split, (run) => ({ id: "split-vertical", group: "view", icon: Columns2, titleKey: "shortcuts.splitVertical", titleDefault: "Editor rechts teilen", hint: "Mod+Alt+V", run: () => run("vertical") })),
    need(d.split, (run) => ({ id: "split-horizontal", group: "view", icon: Rows2, titleKey: "shortcuts.splitHorizontal", titleDefault: "Editor unten teilen", hint: "Mod+Alt+S", run: () => run("horizontal") })),
    need(d.toggleLeftSidebar, (run) => ({ id: "toggle-left-sidebar", group: "view", icon: Columns2, titleKey: "shortcuts.toggleLeftSidebar", titleDefault: "Linke Seitenleiste umschalten", hint: "Mod+Alt+B", run })),
    need(d.toggleRightSidebar, (run) => ({ id: "toggle-right-sidebar", group: "view", icon: Columns2, titleKey: "shortcuts.toggleRightSidebar", titleDefault: "Rechte Seitenleiste umschalten", hint: "Mod+Alt+R", run })),
    need(d.toggleFocusMode, (run) => ({ id: "focus-mode", group: "view", icon: Gauge, titleKey: "shortcuts.toggleFocusMode", titleDefault: "Fokus-Modus umschalten", run })),
    need(d.toggleReadEdit, (run) => ({ id: "toggle-read-edit", group: "note", icon: Pencil, titleKey: "shortcuts.toggleReadEdit", titleDefault: "Lesen/Bearbeiten umschalten", hint: "Mod+E", run, isAvailable: note })),
    need(d.toggleSourceMode, (run) => ({ id: "toggle-source", group: "note", icon: Type, titleKey: "shortcuts.toggleSourceMode", titleDefault: "Quelltext-Modus umschalten", hint: "Mod+Shift+E", run, isAvailable: note })),
    need(d.renameActive, (run) => ({ id: "rename-active", group: "note", icon: Pencil, titleKey: "common.rename", titleDefault: "Umbenennen", hint: "F2", run, isAvailable: () => { const a = p(); return !!a && !a.startsWith("plainva://"); } })),
    need(d.closeActiveTab, (run) => ({ id: "close-tab", group: "view", icon: X, titleKey: "shortcuts.closeTab", titleDefault: "Tab schließen", hint: "Mod+W", run })),
    need(d.reopenClosedTab, (run) => ({ id: "reopen-tab", group: "view", icon: RefreshCw, titleKey: "shortcuts.reopenTab", titleDefault: "Geschlossenen Tab öffnen", hint: "Mod+Shift+T", run })),
    need(d.toggleTheme, (run) => ({ id: "toggle-theme", group: "app", icon: Moon, titleKey: "titlebar.toggleTheme", titleDefault: "Hell/Dunkel umschalten", run, isAvailable: () => d.themeTogglePinned?.() !== true })),
    need(d.openSettings, (run) => ({ id: "open-settings", group: "app", icon: Settings, titleKey: "shortcuts.openSettings", titleDefault: "Einstellungen öffnen", hint: "Mod+,", run })),
    need(d.openShortcuts, (run) => ({ id: "show-shortcuts", group: "app", icon: Keyboard, titleKey: "shortcuts.showShortcuts", titleDefault: "Tastaturkürzel anzeigen", hint: "F1", run })),
    need(d.showVersionHistory, (run) => ({ id: "version-history", group: "note", icon: RefreshCw, titleKey: "fileTree.versionHistory", titleDefault: "Versionsverlauf…", run: () => { const a = p(); if (a) run(a); }, isAvailable: () => !!p() })),
    need(d.printActive, (run) => ({ id: "print", group: "note", icon: Printer, titleKey: "editor.print", titleDefault: "Drucken / Als PDF…", run, isAvailable: note })),
    need(d.exportActiveMarkdown, (run) => ({ id: "export-markdown", group: "note", icon: Download, titleKey: "editor.exportMarkdown", titleDefault: "Als Markdown exportieren…", run, isAvailable: note })),
    need(d.backupNow, (run) => ({ id: "backup-now", group: "vault", icon: Save, titleKey: "settings.backupNow", titleDefault: "Jetzt sichern", run })),
    need(d.refreshVault, (run) => ({ id: "refresh-vault", group: "vault", icon: RefreshCw, titleKey: "refresh.action", titleDefault: "Vault neu einlesen", hint: "F5", run })),
    need(d.rebuildIndex, (run) => ({ id: "rebuild-index", group: "vault", icon: Trash2, titleKey: "refresh.rebuildAction", titleDefault: "Index vollständig neu aufbauen", run })),
    need(d.updateAllIndexes, (run) => ({ id: "update-indexes", group: "vault", icon: RefreshCw, titleKey: "indexMd.updateAllAction", titleDefault: "Alle index.md aktualisieren", run })),
    need(d.switchVault, (run) => ({ id: "switch-vault", group: "vault", icon: Palette, titleKey: "sidebar.switchVault", titleDefault: "Vault wechseln", run })),
  ];
  return cmds.filter((c): c is AppCommand => c !== null);
}

/** Builds an entry only when the handler it needs exists. */
function need<F>(dep: F | undefined, make: (run: F) => AppCommand): AppCommand | null {
  return dep === undefined ? null : make(dep);
}

/**
 * Every command the registry can build, and every dep it reads to build one.
 *
 * Found, not listed: the registry is built once against a stand-in that
 * answers every name it is asked for with a handler that does nothing, and
 * each command is then asked whether it is available and run, so the gates
 * read only lazily (`activePath`, `hasActiveNote`, `themeTogglePinned`) count
 * too. A command added above shows up here without anyone touching this
 * function. That is what the shells' drift guards compare their wiring
 * against — a second, hand-kept list would drift exactly like the fixture
 * that used to stand in for this.
 */
export function commandInventory(): { commands: AppCommand[]; deps: string[] } {
  const read = new Set<string>();
  const nothing = () => undefined;
  const probe = new Proxy({} as CommandDeps, {
    get(_target, key) {
      if (typeof key === "string") read.add(key);
      return nothing;
    },
  });
  const commands = buildAppCommands(probe);
  for (const c of commands) {
    c.isAvailable?.();
    c.run();
  }
  return { commands, deps: [...read].sort() };
}

/**
 * The "New …" handlers a shell has, in the catalog's vocabulary. The three
 * file kinds come from one `newItem`, the rest from their own dep — and a
 * missing dep means a missing entry, on every surface that reads the catalog.
 */
export function newHandlersOf(d: CommandDeps): NewHandlers {
  const ni = d.newItem;
  return {
    note: ni ? () => ni("file") : undefined,
    noteFromTemplate: ni ? () => ni("file", { fromTemplate: true }) : undefined,
    daily: d.openDailyNote,
    journal: d.newJournalEntry,
    folder: ni ? () => ni("folder") : undefined,
    base: ni ? () => ni("base") : undefined,
    template: d.createTemplate,
    event: d.newEvent,
    task: d.newTask,
  };
}

function newCommand(id: NewItemId, handlers: NewHandlers): AppCommand | null {
  const run = handlers[id];
  if (!run) return null;
  const meta = NEW_ITEMS[id];
  return { id: meta.commandId, group: "create", icon: meta.icon, titleKey: meta.titleKey, titleDefault: meta.titleDefault, hint: meta.hint, run };
}

/** Case-insensitive contains-filter over the localized titles. */
export function filterCommands(
  commands: AppCommand[],
  query: string,
  title: (c: AppCommand) => string
): AppCommand[] {
  const visible = commands.filter((c) => c.isAvailable?.() !== false);
  const q = query.trim().toLowerCase();
  if (!q) return visible;
  return visible.filter((c) => title(c).toLowerCase().includes(q) || c.id.includes(q));
}
