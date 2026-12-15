import { PenLine } from "lucide-react";
import type { TFunction } from "i18next";
import type { JournalEntry } from "@plainva/core";
import type { InlineLinkHandlers } from "../lib/inlineMarkdown";
import type { JournalDay } from "../lib/journalFeed";
import type { JournalActions } from "../hooks/useJournalActions";
import type { DayStreamRowView } from "./ui/DayStream";
import { ICON } from "../lib/iconSizes";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import { JournalCaptureField } from "./JournalCaptureField";
import { JournalEntryBody } from "./JournalDayList";
import { TaskBoxGlyph } from "./TaskCheckButton";

/**
 * A journal entry as a line of the day stream — the same in both shells (plan "Heute als Tagesstrom"): a pen in its
 * node, or the entry's own box when it is a task; its words with links, pictures and sound as in the journal; a
 * click shows it in its note, the menu is `journalRowActions` (built by the shell); an entry being edited stands in
 * its place as the journal's one edit field. The phone saves an edit with a button, the desktop with Enter.
 */
export function journalStreamRow({ t, day, entry, actions, links, loadImage, spoken, onOpenEntry, onMenu, enterSubmits = true }: {
  t: TFunction;
  day: JournalDay;
  entry: JournalEntry;
  actions: JournalActions;
  links?: InlineLinkHandlers;
  loadImage?: (path: string) => Promise<Blob>;
  /** The line as a screen reader says it (the stream's "time, kind: title"). */
  spoken: string;
  onOpenEntry: (day: JournalDay, entry: JournalEntry) => void;
  onMenu?: (at: { x: number; y: number }) => void;
  enterSubmits?: boolean;
}): DayStreamRowView {
  const closed = entry.task === "done" || entry.task === "cancelled";
  const editing = actions.editing !== null && actions.editing !== undefined && actions.editing.path === day.path && actions.editing.line === entry.line;
  return {
    node: entry.task ? (
      <IconButton label={closed ? t("tasks.open") : t("tasks.done")} onClick={() => actions.toggle(day, entry)} data-testid="journal-entry-toggle">
        <TaskBoxGlyph state={entry.task} size={ICON.ui} />
      </IconButton>
    ) : <PenLine size={ICON.meta} />,
    nodeIsControl: entry.task !== null,
    title: <JournalEntryBody entry={entry} notePath={day.path} links={links} loadImage={loadImage} />,
    done: closed,
    spoken,
    onActivate: () => onOpenEntry(day, entry),
    onMenu,
    testId: "journal-entry",
    data: { "data-task": entry.task ?? undefined },
    replace: editing ? (
      <div className="pv-daystream-body pv-journal-editing" data-testid="journal-entry-editing">
        <JournalCaptureField
          testId="journal-edit"
          autoFocus
          enterSubmits={enterSubmits}
          time={entry.time}
          value={actions.editing?.text ?? ""}
          onChange={(text) => actions.setEditing((draft) => (draft ? { ...draft, text } : draft))}
          asTask={actions.editing?.asTask ?? false}
          onAsTask={(asTask) => actions.setEditing((draft) => (draft ? { ...draft, asTask } : draft))}
          onCancel={() => actions.setEditing(null)}
          onSubmit={() => actions.saveEdit(day, entry)}
          hint={enterSubmits ? undefined : null}
          extras={
            <>
              <Button variant="ghost" size="sm" onClick={() => actions.setEditing(null)}>{t("common.cancel")}</Button>
              {!enterSubmits && <Button variant="primary" size="sm" onClick={() => actions.saveEdit(day, entry)}>{t("journal.editSave")}</Button>}
            </>
          }
        />
      </div>
    ) : undefined,
  };
}
