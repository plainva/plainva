import { useCallback, useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { JournalEntry } from "@plainva/core";
import { AreaBoundary, ICON, journalRowActions, journalStreamRow, type DayStreamRowView, loadImageBlob, requestNew, setPendingSearchJump, journalEditDirty, useJournalActions, useJournalDay, type JournalDay, type JournalRowCaps, getPlatformServices } from "@plainva/ui";
import { JournalCaptureSheet } from "./JournalCaptureSheet";
import { RowActionSheet } from "./RowActionSheet";
import { SwipeRow } from "./SwipeRow";
import { useLongPress } from "../lib/useLongPress";
import { useLeaveGuard } from "../hooks/useLeaveGuard";
import { journalFailureText, journalFiles, journalHeading, onJournalWrite } from "../services/journalService";
import { getMobileSettings } from "../services/mobileSettings";
import { openLink } from "../services/openLink";
import { vaultOps, type MobileVault } from "../services/vaultService";

/** What the Today screen gets from its journal: the day's entries and how each one stands in the day stream. */
export interface TodayJournal {
  day: JournalDay;
  /** A journal entry as a line of the stream (plan "Heute als Tagesstrom", T1): swipe, hold and sheet as before. */
  row: (entry: JournalEntry, spoken: string) => DayStreamRowView;
  /** Opens the ordinary capture sheet for the shown day. */
  openCapture: () => void;
}

/**
 * The journal of the Today screen (plan Journal, J5; plan "Heute als Tagesstrom", T1): it reads the selected day's
 * entries and owns what writing them needs — the actions, the question before a changed edit goes, the capture sheet
 * and the row sheet. Where the entries are DRAWN is the screen's: since the day stream they stand among the
 * appointments and tasks (`children`), with the journal's own rows, swipe, hold and sheet.
 *
 * The capture sheet replaced an inline one-line input, which was a second way to write an entry, with its own
 * placeholder and no task chip (finding 2026-09-22).
 */
export function TodayJournalSection({ vault, bump, dayKey, onOpenNote, onOpenJournal, onOpenTasks, children }: {
  vault: MobileVault;
  bump: number;
  /** The selected day, `YYYY-MM-DD`. */
  dayKey: string;
  onOpenNote: (path: string) => void;
  onOpenJournal: () => void;
  /** The capture sheet's named exit: hands the text to the task capture. */
  onOpenTasks?: () => void;
  children: (journal: TodayJournal) => ReactNode;
}) {
  const { t } = useTranslation();
  const ms = getMobileSettings();
  const heading = journalHeading();
  const settings = useMemo(() => ({ folder: ms.dailyFolder, format: ms.dailyFormat, heading }), [ms.dailyFolder, ms.dailyFormat, heading]);
  const files = useMemo(() => journalFiles(vault), [vault]);
  const readTextFile = useCallback((path: string) => vaultOps.read(vault, path), [vault]);
  const { path, date, entries, unread, refresh } = useJournalDay({ vaultKey: vault.vaultId, dayKey, settings, readTextFile, version: bump });
  const day: JournalDay = useMemo(() => ({ key: dayKey, date, path, entries, ...(unread ? { unread: true as const } : {}) }), [dayKey, date, path, entries, unread]);
  const [sheet, setSheet] = useState<{ title: string; caps: JournalRowCaps } | null>(null);
  // The day the open capture writes into is the one it was opened for: over midnight the screen may follow the
  // new day, the sheet does not (review of c5, round 1).
  const [capture, setCapture] = useState<Date | null>(null);

  // An own write — from here, the capture sheet or the journal screen — names its note.
  useEffect(() => onJournalWrite((changed) => { if (changed === path) refresh(); }), [path, refresh]);

  const showInNote = useCallback((target: Pick<JournalDay, "path">, entry: JournalEntry) => {
    setPendingSearchJump({ path: target.path, term: entry.source[0].slice(0, 80) });
    onOpenNote(target.path);
  }, [onOpenNote]);
  const actions = useJournalActions({ files, heading, failureText: journalFailureText, onChanged: refresh, onShowInNote: showInNote });
  // A changed entry in its edit goes nowhere without a question, as on the desktop (c5 review, round 3, rule 3).
  useLeaveGuard("today-journal-edit", journalEditDirty(actions.editing), t("mobile.leaveSheet"));

  const loadImage = useCallback((imagePath: string) => loadImageBlob(vault.adapter, imagePath), [vault]);
  const links = useMemo(() => ({
    // Read from the day's note the entry stands in, as the editor reads it there.
    onOpenNote: (target: string, _newTab: boolean, kind?: "wiki" | "markdown", fromPath?: string) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { vault, onOpenNote }).catch(() => undefined);
    },
    onOpenUrl: (url: string) => { void getPlatformServices().openExternal(url).catch(() => undefined); },
    onOpenTag: onOpenJournal,
  }), [vault, onOpenNote, onOpenJournal]);

  const rowActions = (caps: JournalRowCaps) => journalRowActions(t, caps).map((s) => ({ icon: <s.icon size={ICON.head} />, label: s.label, danger: s.danger, swipe: s.swipe, testId: `journal-ctx-${s.id}`, onClick: s.run }));
  const rowPress = useLongPress<() => void>((show) => show());
  const startRowPress = (e: ReactPointerEvent, show: () => void) => {
    if ((e.target as HTMLElement).closest("button,a,input,select,textarea,label")) return;
    rowPress.start(show);
  };
  const sheetTitle = (entry: JournalEntry) => `${entry.time} ${entry.text.split("\n")[0]}`.slice(0, 80);

  return (
    <>
      {children({
        day,
        openCapture: () => setCapture(date),
        row: (entry, spoken) => ({
          ...journalStreamRow({
            t,
            day,
            entry,
            actions,
            links,
            loadImage,
            spoken,
            enterSubmits: false,
            onOpenEntry: (target, e) => { if (rowPress.clicked()) showInNote(target, e); },
            onMenu: () => setSheet({ title: sheetTitle(entry), caps: actions.capsOf(day, entry) }),
          }),
          wrap: (element) => <SwipeRow actions={rowActions(actions.capsOf(day, entry)).filter((a) => a.swipe)}>{element}</SwipeRow>,
          bodyProps: {
            onPointerDown: (e: ReactPointerEvent) => startRowPress(e, () => setSheet({ title: sheetTitle(entry), caps: actions.capsOf(day, entry) })),
            onPointerUp: rowPress.clear,
            onPointerLeave: rowPress.clear,
            onPointerCancel: rowPress.clear,
          },
        }),
      })}
      {capture && (
        <AreaBoundary area="sheet:journalCapture" size="dialog" exit={{ label: t("common.close"), onExit: () => setCapture(null) }}>
        <JournalCaptureSheet
          date={capture}
          onClose={() => setCapture(null)}
          onSwitchToTask={(text) => { setCapture(null); requestNew("task", text); onOpenTasks?.(); }}
          vault={vault}
        />
        </AreaBoundary>
      )}
      {sheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setSheet(null) }}>
        <RowActionSheet
          title={sheet.title}
          actions={rowActions(sheet.caps).map((a) => ({ ...a, onClick: () => { setSheet(null); a.onClick(); } }))}
          onClose={() => setSheet(null)}
        />
        </AreaBoundary>
      )}
    </>
  );
}
