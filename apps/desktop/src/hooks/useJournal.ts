import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { journalTimeOf, normalizeJournalHeading, updateVaultText, type JournalEntry } from "@plainva/core";
import {
  appendJournalEntry,
  appendJournalEntryOnce,
  buildDailyNotePath,
  dateOfDayKey,
  ensureDailyNote,
  standingJournalEntry,
  errorText,
  journalToday,
  toast,
  undoJournalChange,
  useStableHandler,
  type JournalFiles,
  type JournalUndo,
  type JournalWriteFailure,
} from "@plainva/ui";
import { journalHeadingKey, journalMoodPropertyKey, useVault } from "../contexts/VaultContext";
import { dailyNoteFiles, readDailyNoteConfig, templateVaultOf } from "../services/dailyNotes";
import { applyIndexChanges } from "../services/fileActions";
import { notifyFileOps } from "../services/indexMdAutoUpdate";
import { setQuickCaptureSink } from "../services/quickCapture";
import { getSettingsStore } from "../services/settingsStore";
import { isOwnerWindow } from "../services/windowContext";

/**
 * The journal on the desktop (plan Journal, J2/J4): the shared write path with
 * this shell's one way of writing — vault adapter, targeted index update, the
 * change notice an open editor merges in.
 */

/** The vault's journal heading (setting, default "Journal"). */
export async function readJournalHeading(vaultPath: string): Promise<string> {
  const store = await getSettingsStore();
  return normalizeJournalHeading(await store.get<string>(journalHeadingKey(vaultPath)));
}

/** Which frontmatter property rates a day; empty = this vault rates no days (E5). */
export async function readJournalMoodProperty(vaultPath: string): Promise<string> {
  const store = await getSettingsStore();
  return ((await store.get<string>(journalMoodPropertyKey(vaultPath))) ?? "").trim();
}

/** What the shared write path needs from this shell; `null` while no vault is open. */
export function useJournalFiles(): JournalFiles | null {
  const { vaultPath, vaultAdapter, indexer, triggerFileTreeUpdate } = useVault();
  return useMemo(() => {
    if (!vaultPath || !vaultAdapter) return null;
    const written = async (path: string) => {
      // The views read the index; update it before telling them.
      if (indexer) await applyIndexChanges(indexer, { added: [path] }).catch(() => undefined);
      triggerFileTreeUpdate([path]);
    };
    return {
      ensureDailyNote: async (date) => {
        const now = new Date();
        // Headless (decision E4): a capture never stops for the template's
        // questions. The daily links and the week start come from the shared
        // block, as on the phone; the vault's name from here.
        const ensured = await ensureDailyNote(date, await readDailyNoteConfig(vaultPath), dailyNoteFiles(vaultAdapter), {
          now,
          templateContext: { vaultName: (await templateVaultOf(vaultPath)).name },
        });
        if (ensured?.created) {
          notifyFileOps([{ type: "create", path: ensured.path }]);
          await written(ensured.path);
        }
        return ensured;
      },
      readTextFile: (path) => vaultAdapter.readTextFile(path),
      writeTextFile: async (path, content) => {
        await vaultAdapter.writeTextFile(path, content);
        await written(path);
        // An open editor of this note adopts the line (its pending save was
        // flushed before the read). The adapter counts this write as the app's
        // own, so no watcher would ever tell it.
        window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path, vaultPath } }));
      },
      // A change of a note that exists: one step of the chain, then the same notices.
      updateTextFile: async (path, change) => {
        const update = await updateVaultText(vaultAdapter, path, change);
        if (update.changed) {
          await written(path);
          window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path, vaultPath } }));
        }
        return update;
      },
    };
  }, [vaultPath, vaultAdapter, indexer, triggerFileTreeUpdate]);
}

const FAILURE_KEY: Record<JournalWriteFailure, string> = {
  empty: "journal.failedMissing",
  time: "journal.failedUnplaceable",
  missing: "journal.failedMissing",
  unplaceable: "journal.failedUnplaceable",
  // The daily note is over its budget and the journal's section could not be read for certain (finding
  // journal-eintrag-sehr-gross, 2026-12-15; `parseJournal` → `unread`). A sentence of its own is proposed, not yet
  // approved; until then the nearest one: nothing was written.
  unread: "journal.failedUnplaceable",
  "no-note": "journal.failedNoNote",
  changed: "journal.failedChanged",
  // Never said: the line drops its copy, the window that took the entry over has it (`capturesOnTheWay.ts`).
  "handed-over": "journal.failedChanged",
};

/** The sentence for a change that was refused. */
export const journalFailureKey = (reason: JournalWriteFailure): string => FAILURE_KEY[reason];

export interface JournalCaptureInput {
  text: string;
  task: boolean;
  date?: Date;
  /**
   * When it was captured (Enter): the entry's minute, and without `date` its diary day. A caller that writes later —
   * behind another write, or after a wait — passes it; without it the moment is when the capture starts.
   */
  at?: Date;
  /**
   * Write it only if the day's note does not hold it yet (same minute, same text): an entry that may have been written
   * already, offered again in the capture dialog. Needs `at`, the moment it was first captured.
   */
  once?: boolean;
  /** Whether the writer still owns the entry, asked in the gate right before the write (`JournalCapture.owns`). */
  owns?: () => boolean;
}

/** A capture written, `null` when nothing was (the refusal said), or taken over by another window and not written here. */
export type JournalCaptureResult = { path: string; entry: JournalEntry } | { handedOver: true } | null;

/** What a capture came to. `message` is the sentence for a refusal; `null` = nothing worth a sentence (empty text). */
type CaptureOutcome = { ok: true; path: string; entry: JournalEntry } | { ok: false; message: string | null; handedOver?: true };

/**
 * One capture for every way in. A success answers with the toast all of them
 * share — "Entry saved · Undo" — and a refusal comes back as a sentence, so the
 * caller decides where it is said: as a toast in this window, or inside the
 * quick-capture window, where a toast over here would not be seen.
 */
/** The vault a capture writes into: its files and its path, as they were when it was taken. */
interface CaptureVault { files: JournalFiles | null; vaultPath: string | null }

function useCaptureWithOutcome(): {
  capture: (input: JournalCaptureInput) => Promise<CaptureOutcome>;
  here: () => { vaultPath: string | null; capture: (input: JournalCaptureInput) => Promise<CaptureOutcome> };
} {
  const { vaultPath } = useVault();
  const files = useJournalFiles();
  const { t } = useTranslation();

  const undo = useStableHandler(async (files: JournalFiles, token: JournalUndo, heading: string) => {
    try {
      const done = await undoJournalChange(files, token, heading);
      if (done) toast.info(t("journal.undone"));
      else toast.error(t("journal.undoFailed"));
    } catch (error) {
      toast.error(errorText(error));
    }
  });

  const run = useStableHandler(async ({ files, vaultPath }: CaptureVault, { text, task, date, at, once, owns }: JournalCaptureInput): Promise<CaptureOutcome> => {
    // The moment of capture, before anything is waited for: its minute and, without a day, its diary day (N2).
    const moment = at ?? new Date();
    if (!files || !vaultPath) return { ok: false, message: t("quickCapture.noVault") };
    try {
      const heading = await readJournalHeading(vaultPath);
      // `journalToday()`, not `new Date()`: with a day boundary set, an entry at
      // 01:30 joins yesterday's note — and is still stamped 01:30, because the
      // moment of writing travels separately (plan Journal-Erweiterungen, X1).
      const capture = { date: date ?? journalToday(moment), now: moment, text, heading, task, ...(owns ? { owns } : {}) };
      const result = once && at ? await appendJournalEntryOnce(files, capture) : await appendJournalEntry(files, capture);
      if (!result.ok && result.reason === "handed-over") return { ok: false, message: null, handedOver: true };
      if (!result.ok) {
        // An empty text is not an error worth a sentence; the field simply stays.
        return { ok: false, message: result.reason === "empty" ? null : t(journalFailureKey(result.reason)) };
      }
      const token = result.undo;
      toast.success(t("journal.saved"), token ? { label: t("common.undo"), run: () => void undo(files, token, heading) } : undefined);
      return { ok: true, path: result.path, entry: result.entry };
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }
  });
  // Into the vault open when it is called.
  const capture = useStableHandler((input: JournalCaptureInput) => run({ files, vaultPath }, input));
  // Bound to the vault open NOW: a write that runs later — behind another in Today's line — still goes into the vault
  // it was typed in, also after another one was opened (follow-up review of the day stream, N7).
  const here = useStableHandler(() => {
    const at: CaptureVault = { files, vaultPath };
    return { vaultPath, capture: (input: JournalCaptureInput) => run(at, input) };
  });
  return { capture, here };
}

/**
 * Capture from inside this window. Resolves with the entry, or `null` when
 * nothing was written — the caller keeps the typed text in that case.
 */
export function useJournalCapture(): (input: JournalCaptureInput) => Promise<JournalCaptureResult> {
  const { capture } = useCaptureWithOutcome();
  return useStableHandler(async (input: JournalCaptureInput) => saidOrHandedOver(await capture(input)));
}

/**
 * The same capture, bound when it is called to the vault open then: `here()` at Enter, the write whenever its turn
 * comes. Today's line writes this way, so an entry waiting in its chain is never written into a vault opened since.
 */
export function useJournalCaptureHere(): () => { vaultPath: string | null; capture: (input: JournalCaptureInput) => Promise<JournalCaptureResult> } {
  const { here } = useCaptureWithOutcome();
  return useStableHandler(() => {
    const bound = here();
    return { vaultPath: bound.vaultPath, capture: async (input: JournalCaptureInput) => saidOrHandedOver(await bound.capture(input)) };
  });
}

/**
 * Whether an entry of Today's capture line already stands in its day's note — the same minute and text (`standingJournalEntry`).
 * The central window asks it before it offers an entry a run of the app left on its way: one that was written before
 * the run went leaves the list without a dialog (follow-up review of the day stream, nachzug-5). Reads only; a note
 * that is not there holds nothing.
 */
export function useJournalEntryStands(): (entry: { dayKey: string; at: number; text: string; task: boolean }) => Promise<boolean> {
  const { vaultPath, vaultAdapter } = useVault();
  return useStableHandler(async ({ dayKey, at, text, task }) => {
    if (!vaultPath || !vaultAdapter) return false;
    const config = await readDailyNoteConfig(vaultPath);
    const { fullPath } = buildDailyNotePath(dateOfDayKey(dayKey), config.format || "YYYY-MM-DD", config.folder);
    if (!(await vaultAdapter.exists(fullPath))) return false;
    const heading = await readJournalHeading(vaultPath);
    return standingJournalEntry(await vaultAdapter.readTextFile(fullPath), { heading, time: journalTimeOf(new Date(at)), text, task }) !== null;
  });
}

/** Only a writer that passed `owns` hears of a takeover; nothing is said about it. */
function saidOrHandedOver(outcome: CaptureOutcome): JournalCaptureResult {
  return !outcome.ok && outcome.handedOver ? { handedOver: true } : said(outcome);
}

/** A capture's outcome as this window says it: the entry, or `null` with the refusal as a toast. */
function said(outcome: CaptureOutcome): { path: string; entry: JournalEntry } | null {
  if (outcome.ok) return { path: outcome.path, entry: outcome.entry };
  if (outcome.message) toast.error(outcome.message);
  return null;
}

/**
 * The global quick capture's way in (plan Journal, J7): while a vault is open,
 * this shell takes what the capture window hands over. The refusal travels back
 * as a sentence — that window shows it and keeps the text.
 */
export function useQuickCaptureSink(): void {
  const { vaultPath } = useVault();
  const { t } = useTranslation();
  const { capture } = useCaptureWithOutcome();
  const sink = useStableHandler(async ({ text, task }: { text: string; task: boolean }) => {
    const outcome = await capture({ text, task });
    return outcome.ok ? ({ ok: true } as const) : ({ ok: false, message: outcome.message ?? t("quickCapture.failed") } as const);
  });
  // The central window only: the bus hands captures to it, and a full second
  // window - the same shell in client mode - has nothing to answer.
  useEffect(() => (vaultPath && isOwnerWindow() ? setQuickCaptureSink(sink) : undefined), [vaultPath, sink]);
}
