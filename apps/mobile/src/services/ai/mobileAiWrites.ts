import { VersionHistoryService, type VaultQueryService } from "@plainva/core";
import { AI_POLICY_DIMENSIONS, type DirectWriteFiles } from "@plainva/core/ai";
import {
  calendarDay,
  captureVocabularyOf,
  createTaskInDatabase,
  dailyNotePathFor,
  flushPendingSave,
  noteDisplayName,
  notifyFileOps,
  parseTaskCapture,
  prepareTaskNote,
  profileDefault,
  requestEventSeed,
  reportBackground,
  reportingTo,
} from "@plainva/ui";
import {
  capturedNotePath,
  entryPlaceOf,
  machineProposals,
  noteMovePlan,
  noteRenamePlan,
  proposeSuggestionRound,
  withNoteRule,
  type DraftCreator,
  type OpenProposal,
  type VaultPolicyHost,
  type VaultWriteDeps,
} from "@plainva/ui/ai";
import i18n from "@plainva/ui/i18n";
import { confirmDeleteFile } from "../../lib/deleteFile";
import { mobileCommentOperations } from "../commentOperations";
import { appendPlannedJournalEntry, journalHeading } from "../journalService";
import { awaitComposeDone } from "../mail/composeDone";
import { listAllMobileComments, listMobileCommentAuthors } from "../mobileComments";
import { getMobileSettings } from "../mobileSettings";
import { configuredNoteType } from "../newNote";
import { providerListLabel, sendTaskToProviderList } from "../pim/taskToProvider";
import { phoneTemplateVault } from "../templateVault";
import { noteSaver, vaultOps, vaultTextFiles, type MobileVault } from "../vaultService";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * What the phone does for the assistant's writing tools (plan KI-Harness P5).
 * Each act is the phone's own way of doing that thing: a rename and a move
 * through `vaultOps` (unsaved text first, links and the index after), a
 * deletion through the sheet every delete goes through, a task through the
 * task database, a line through the journal. The assistant itself changes
 * nothing — it proposes, drafts, or asks.
 */

const vocabulary = () => captureVocabularyOf((key) => i18n.t(key), i18n.language);
const inboxFolder = () => getMobileSettings().inboxFolder.trim() || (profileDefault<string>("inboxFolder") ?? "Inbox");

/** Where a new entry of a database goes and what it carries, decided as the database's own "Entry" decides it. */
const entryPlaceIn = (vault: MobileVault) => async (base: string) =>
  entryPlaceOf(await vaultOps.read(vault, base).catch(() => null), configuredNoteType());

/** A day key as the middle of that day: the daily note of a day does not depend on the hour. */
function dayAtNoon(day: string): Date | null {
  const date = new Date(`${day}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function mobileWriteDeps(vault: MobileVault, query: VaultQueryService, read: (path: string) => Promise<string | null>): VaultWriteDeps {
  const exists = (path: string) => vault.files.exists(path).catch(() => false);
  return {
    sealed: () => vault.workspaceRuntime !== null,
    async current(path) {
      // The editor's pending keystrokes land first: a proposal is made against the note as it is.
      if (/\.md$/i.test(path)) await flushPendingSave(path);
      return read(path);
    },
    async propose(round) {
      await proposeSuggestionRound(mobileCommentOperations(vault), round);
    },
    folderExists: async (folder) => !folder || (await exists(folder)),
    taskVocabulary: vocabulary,
    // Where a task or a journal line would land, for the rules of that place: the task database's folder, the daily note.
    async draftPlace(kind, day) {
      const settings = getMobileSettings();
      const taskDb = settings.taskDatabase.trim();
      if (kind === "task" && taskDb) {
        const prepared = await prepareTaskNote({ adapter: { readTextFile: (path: string) => vaultOps.read(vault, path), exists }, dbPath: taskDb, title: "task", noteType: configuredNoteType(), templateVault: await phoneTemplateVault() });
        return prepared.ok ? `${prepared.folder}/task.md` : null;
      }
      // Without a task database a task is a line in the journal.
      const date = dayAtNoon(day);
      return date ? dailyNotePathFor(date, { folder: settings.dailyFolder, format: settings.dailyFormat }) : null;
    },
    renamePlan: (path, title) => noteRenamePlan(query, exists, path, title),
    async rename(path, title) {
      try {
        return await vaultOps.rename(vault, path, title);
      } catch (error) {
        // Null is the contract's "failed" (the assistant says so); why goes into the diagnostics.
        reportBackground("ai:rename", error);
        return null;
      }
    },
    movePlan: (path, folder) => noteMovePlan(exists, path, folder),
    async move(path, folder) {
      try {
        const moved = await vaultOps.moveNote(vault, path, folder);
        return moved === path ? null : moved;
      } catch {
        return null;
      }
    },
    // The assistant never deletes: this opens the sheet every delete on the phone goes through, and that one decides.
    requestDelete: (path) => confirmDeleteFile(vault, path, noteDisplayName(path), i18n.t.bind(i18n)),
    // A rule of the note itself, after the user's yes: saved through the conflict-aware chain, synced like any edit.
    async setRule(path, rule, set) {
      await flushPendingSave(path);
      // Through the chain's one entry for a change (`vaultOps.update`): the rule goes into the note as it lies there,
      // and a note with an open conflict takes it in the user's own version as well (Sammelplan 3.87).
      return (await vaultOps.update(vault, path, (text) => withNoteRule(text, rule, set))).changed;
    },
    entryPlace: entryPlaceIn(vault),
    // A draft of an e-mail or an appointment (plan P5-6) is offered only where it has somewhere to go. Asked when one
    // is laid down or listed, so mail and calendars load then and not with the assistant.
    pim: { mail: mailConnected, calendar: calendarWritable },
    direct: mobileDirectWrites(vault),
  };
}

/**
 * How the phone writes a change of the assistant directly (plan "KI direkt schreiben", W1), as the desktop does: through
 * the vault's chain; a version first from its snapshot store, whatever the interval says; "unsaved" is a save that
 * waits in the note saver; the index and the open editor learn of the change as of every other change the assistant makes.
 */
export function mobileDirectWrites(vault: MobileVault): DirectWriteFiles {
  const versions = new VersionHistoryService(vault.belowChain);
  return {
    files: vault.files,
    snapshot: (path, origin) => vault.backup.ensureSnapshot(path, origin ? { origin } : {}),
    unsaved: (path) => noteSaver.hasPending(path, vault),
    async changed(path) {
      await vault.reindexPaths([path]).catch(reportingTo("index:paths"));
      window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path, vaultId: vault.vaultId } }));
    },
    readVersion: (backupPath) => versions.readVersionText(backupPath),
    // What the assistant made, taken back with "Undo": as every delete on the phone, with its net.
    discard: (path) => vaultOps.remove(vault, path, { confirmed: true }),
  };
}

async function mailConnected(): Promise<boolean> {
  const { listMobileMailAccounts } = await loadPart(() => import("../mail/mailRuntime"));
  return (await listMobileMailAccounts()).length > 0;
}

/** The calendars the phone's event editor offers for a new appointment — the device's own among them. */
async function calendarWritable(): Promise<boolean> {
  const { writablePimCalendarOptions } = await loadPart(() => import("../pim/pimService"));
  return (await writablePimCalendarOptions()).length > 0;
}

/** Where the phone's own composer and event editor are reached from the assistant's surfaces (plan P5-6). */
export interface MobileDraftNavigation {
  /** Pushes the mail composer with this mail filled in; `doneToken` is who hears that it was sent or saved (`composeDone`). */
  openMailDraft?: (mail: { to: string; cc: string; bcc: string; subject: string; body: string; doneToken: string }) => void;
  /** Leads to the screen whose event editor takes the appointment that was parked for it. */
  openEventEditor?: () => void;
}

export function mobileDraftCreator(vault: MobileVault, policy: VaultPolicyHost, navigation: () => MobileDraftNavigation = () => ({})): DraftCreator {
  const journal = async (entry: { text: string; day: string; time: string; task: boolean }): Promise<string> =>
    appendPlannedJournalEntry(vault, { date: entry.day, time: entry.time, heading: journalHeading(), text: entry.text, ...(entry.task ? { task: true } : {}) });
  return {
    note: ({ folder, stem, content }) => vaultOps.createNoteWithContent(vault, folder ?? inboxFolder(), stem, content),
    inbox: async () => inboxFolder(),
    // An e-mail and an appointment are opened, never made (plan P5-6): the phone's own composer screen, and the event
    // sheet of the Today screen. The composer is a screen of its own, so there is never another mail in its way.
    async mail(mail, done) {
      const open = navigation().openMailDraft;
      if (!open) throw new Error("no way to the composer");
      // The composer tells this list once the mail was sent or saved; left without either, the draft stays.
      open({ to: mail.to.join(", "), cc: mail.cc.join(", "), bcc: mail.bcc.join(", "), subject: mail.subject, body: mail.body, doneToken: awaitComposeDone(done) });
      return true;
    },
    async event(seed, done) {
      const open = navigation().openEventEditor;
      if (!open) throw new Error("no way to the event editor");
      // Asked again at the moment of opening: a calendar may have gone since the draft was laid down.
      if (!(await calendarWritable().catch(() => false))) return false;
      requestEventSeed(seed, done);
      open();
      return true;
    },
    async taskList() {
      const taskDb = getMobileSettings().taskDatabase.trim();
      return taskDb ? providerListLabel({ readTextFile: (path: string) => vaultOps.read(vault, path) }, taskDb) : null;
    },
    async task({ text, day, atProvider }) {
      const settings = getMobileSettings();
      const taskDb = settings.taskDatabase.trim();
      const now = new Date();
      const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      // Without a task database a task is what it is everywhere else in Plainva: a line with an open box, in the journal.
      if (!taskDb) return journal({ text, day: day || calendarDay(now), time, task: true });
      // The vault's files with the chain's one entry for a change, as every task the phone makes is handed them.
      const adapter = vaultTextFiles(vault);
      // The same reading as a line typed into the capture field — with "today" being the day it was drafted.
      const read = parseTaskCapture(text, vocabulary(), day);
      const created = await createTaskInDatabase({
        adapter,
        dbPath: taskDb,
        title: read.title.trim() || text,
        noteType: configuredNoteType(),
        // The database's template is filled as for a task made by hand: {{vault}}, {{daily}} and the rest.
        templateVault: await phoneTemplateVault(),
        ...(read.due ? { dueDate: read.due, dueMinutes: read.minutes } : {}),
        tags: read.tags,
        priority: read.priority,
        repeat: read.repeat,
      });
      if (!created.ok) throw new Error(created.reason);
      notifyFileOps([{ type: "create", path: created.notePath }]);
      // …and in the provider list the task database names, where the card's chip stayed on (C4, S17): through the one
      // service every way of creating a task uses. The note exists; a failure there is reported and never costs it.
      if (atProvider) void sendTaskToProviderList(adapter, taskDb, created.notePath, read.title.trim() || text, read.due ?? undefined);
      return created.notePath;
    },
    journal,
    entryPlace: entryPlaceIn(vault),
    async placeDenies(folder, stem) {
      const effective = await policy.policyOf(capturedNotePath(folder ?? inboxFolder(), stem), "");
      return AI_POLICY_DIMENSIONS.filter((dimension) => effective.policy[dimension] === "deny");
    },
  };
}

/** The notes of the vault that carry open suggestions of a machine, from the phone's own comment store. */
export async function mobileProposals(vault: MobileVault): Promise<OpenProposal[]> {
  // With the names the comments keep for their authors: an app that wrote through the desktop is known by the name it signed with.
  return machineProposals(await listAllMobileComments(vault), await listMobileCommentAuthors(vault).catch(() => undefined));
}
