import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type Dispatch, type FocusEvent, type Ref, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { NotebookPen } from "lucide-react";
import { Button, ICON, JournalCaptureField, Modal, useDiscardGuard, useOutsidePress, PlaceStampButton, VoiceMemoButton, buildDailyNotePath, dateOfDayKey, errorText, importAttachment, journalToday, toast, voiceMemoFileName, type VoiceMemoResult } from "@plainva/ui";
import { attachmentFolderKey, useVault } from "../../contexts/VaultContext";
import { useJournalCapture, useJournalCaptureHere } from "../../hooks/useJournal";
import { TODAY_TAB_PATH } from "../graph/virtualPaths";
import { readDailyNoteConfig } from "../../services/dailyNotes";
import { getSettingsStore } from "../../services/settingsStore";
import { onBeforeLeaving } from "../../services/beforeLeaving";
import { trackPendingWrite } from "../../services/pendingWrites";
import { capturesOnTheWay, type OwnedWrite } from "../../services/capturesOnTheWay";

/**
 * What the desktop's capture does, whatever hosts it — the dialog below and the line embedded in "Today" (mockup
 * M10): the text, the task chip, the target note, a voice memo, a place, a pasted picture, and the save. One way to
 * write a journal entry (finding 2026-09-22): the embedded line is this same form in another frame, with the same
 * field, the same Enter rule, the same placeholder and the same task chip.
 */
/**
 * An entry the capture line released and is writing, or has written but the surface has not read back yet (F7). The
 * surface draws it as a waiting row of `dayKey` and drops it once its read of the day comes after the write.
 */
export interface WaitingEntry {
  id: number;
  text: string;
  task: boolean;
  dayKey: string;
  /** When it was released (ms): the minute the row shows. */
  at: number;
  written: boolean;
}
let waitingIds = 0;

export function useJournalCaptureForm({ initialText = "", initialTask = false, initialAt, ownedEntry, date, onSaved, onVoiceActive, onPlaceActive, onContent }: {
  initialText?: string;
  /**
   * The moment an entry offered again was first captured: it is saved with that minute and only if its note does not
   * hold it yet (a run of the app may have written it before it went; follow-up review of the day stream, nachzug-5).
   */
  initialAt?: Date;
  /** The entry on its way this dialog shows: saved only while this window owns it, under its lock (`capturesOnTheWay.ts`). */
  ownedEntry?: { id: string; vaultPath: string };
  /** Starts as a task entry: a returned task comes back as one. */
  initialTask?: boolean;
  date: Date | null;
  onSaved: () => void;
  onVoiceActive?: (active: boolean) => void;
  /** Told while a place is being stamped. */
  onPlaceActive?: (active: boolean) => void;
  /** Told when a voice memo, a place or a pasted picture lands in the text — content as much as typing is. */
  onContent?: () => void;
}) {
  const { t } = useTranslation();
  const { vaultPath, vaultAdapter, indexer, triggerFileTreeUpdate } = useVault();
  const capture = useJournalCapture();
  const captureHere = useJournalCaptureHere();
  const [value, setValue] = useState(initialText);
  const [asTask, setAsTask] = useState(initialTask);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<{ name: string; exists: boolean; folder: string } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const day = date;
  const dayStamp = day ? day.getTime() : null;

  // Which daily note this goes to, and whether it has to be created first.
  useEffect(() => {
    if (!vaultPath || !vaultAdapter) return;
    let alive = true;
    void (async () => {
      const config = await readDailyNoteConfig(vaultPath);
      const { fullPath, dateStr } = buildDailyNotePath(dayStamp !== null ? new Date(dayStamp) : journalToday(), config.format || "YYYY-MM-DD", config.folder);
      const exists = await vaultAdapter.exists(fullPath);
      if (alive) setTarget({ name: dateStr, exists, folder: config.folder });
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [vaultPath, vaultAdapter, dayStamp]);

  const submit = () => {
    if (busy || !value.trim()) return;
    setBusy(true);
    const input = { text: value, task: asTask, date: day ?? undefined, ...(initialAt ? { at: initialAt, once: true } : {}) };
    const saving = ownedEntry
      ? capturesOnTheWay()
          .writeOwned(ownedEntry.id, ownedEntry.vaultPath, async (owns) => {
            const saved = await capture({ ...input, owns });
            return saved === null ? "failed" : "handedOver" in saved ? "handed-over" : "written";
          })
          // The dialog closes only on an outcome that is shown (second review of nachzug-5a, rule 3): written, or standing
          // in the note with exactly this text (`once`), or taken over by a window whose key names it as the owner. An
          // entry whose key went missing while the dialog was open is this dialog's and is written; only a failure keeps
          // it open, with its text.
          .then((outcome) => outcome !== "failed")
      : capture(input).then((saved) => saved !== null);
    void saving
      .then((saved) => { if (saved) onSaved(); })
      .finally(() => setBusy(false));
  };

  /**
   * The capture LINE's Enter (Today): the text leaves the field at once and is written behind it, so the field stays
   * enabled and focused and the next entry can be typed straight away. A field that is disabled while it writes loses
   * the focus in WebKit and drops what is typed meanwhile — the first letter of the next entry (review of the day
   * stream, round 1, F14; on main before). Two quick Enters write once: the second finds the field empty. What could
   * not be written comes back into the field, in front of anything typed since, so nothing is lost.
   */
  const [writing, setWriting] = useState(0);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  // Whether the line is still there when a write ends: a text that failed goes back into its field only then.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const submitReleasing = (written: () => void, notWritten?: () => void, onWay?: { dayKey: string; track?: Dispatch<SetStateAction<WaitingEntry[]>> }) => {
    const text = value;
    if (!text.trim()) return;
    const task = asTask;
    const at = day;
    // The moment of Enter: the waiting row, the file and the stream show its minute, however long the chain takes (N2).
    const moment = new Date();
    // And the vault of Enter: the write goes into it whenever its turn comes, also after another vault was opened (N7).
    const here = captureHere();
    const id = ++waitingIds;
    setValue("");
    setAsTask(false);
    setWriting((n) => n + 1);
    // The entry stands as a waiting row of the day until it is written or given back (review, round 2, F7): released
    // from the field, it is never out of sight.
    onWay?.track?.((list) => [...list, { id, text, task, dayKey: onWay.dayKey, at: moment.getTime(), written: false }]);
    // And it is kept outside the line until it is settled: the line may be gone when its write ends (tab, window,
    // vault or app closed), and nothing asked before it went (`capturesOnTheWay.ts`; follow-up review, FA).
    const store = capturesOnTheWay();
    const kept = here.vaultPath && onWay ? { id: store.keepOnTheWay({ vaultPath: here.vaultPath, dayKey: onWay.dayKey, text, task, at: moment.getTime() }), vaultPath: here.vaultPath } : null;
    // Set once the window or the app waits for it on the way out: the line is still drawn then, but not for long.
    let goingAway = false;
    const lineThere = () => alive.current && !goingAway;
    const dropRow = () => onWay?.track?.((list) => list.filter((w) => w.id !== id));
    const giveBack = () => {
      if (!lineThere()) return;
      // In the same turn as the text comes back: never both, never neither.
      dropRow();
      setValue((now) => (now.trim() ? `${text}\n${now}` : text));
      setAsTask(task);
      notWritten?.();
    };
    const capture = (owns?: () => boolean) => here.capture({ text, task, date: at ?? undefined, at: moment, ...(owns ? { owns } : {}) });
    // One after the other, in the order they were typed: two writes side by side could both find the day's note
    // missing and create it twice, the second over the first entry (finding on the day stream, round 2). A kept entry
    // is written only while this window owns it (rule 1 of nachzug-5a): the central window may have taken it over —
    // this window's timers throttled, or its write slower than the takeover's patience — and then it is that window's
    // to offer, and this one lets go of it. Where a failed one goes is decided under the same lock: back into the field
    // while the line is there, otherwise to the dialog of its vault's window.
    const run = chain.current.then((): Promise<OwnedWrite> => {
      if (!kept) {
        return capture().then((saved) => (saved !== null ? "written" : lineThere() ? "back" : "returned"), () => (lineThere() ? "back" : "returned"));
      }
      return store.writeOwned(kept.id, kept.vaultPath, async (owns) => {
        const saved = await capture(owns);
        return saved === null ? "failed" : "handedOver" in saved ? "handed-over" : "written";
      }, lineThere);
    });
    chain.current = run.catch(() => undefined);
    // A write still to come, as an editor's save is: the window and the app wait for it on their way out, up to their
    // deadline (`beforeLeaving.ts`; follow-up review, N8). Per entry, not per line, so it holds after Today was closed.
    const leaving = onBeforeLeaving(() => {
      goingAway = true;
      return run.catch(() => undefined);
    });
    void run.catch(() => undefined).finally(leaving);
    // A vault that closes waits for it as for a note's save, and its notice names the day's note (`closeRuntime.ts`;
    // follow-up review of the day stream, N7): nothing waiting is lost when the vault is switched without a question.
    // Under a key of its own, never the note's path: the write itself waits for the note's pending writes, and would
    // wait for itself.
    if (here.vaultPath) {
      void trackPendingWrite(here.vaultPath, `${TODAY_TAB_PATH}/${target?.name ?? "journal"}.md`, run.then(() => undefined, () => undefined));
    }
    void run
      .then((outcome) => {
        if (outcome === "written") {
          // Written: the row stays until the surface has read the entry back, so it is never out of sight in between.
          onWay?.track?.((list) => list.map((w) => (w.id === id ? { ...w, written: true } : w)));
          written();
        } else if (outcome === "back") {
          giveBack();
        } else {
          // Returned to the dialog of its vault's window, or taken over by the central window — shown by its key, which
          // names that window, never concluded from a missing one: it is shown there.
          dropRow();
        }
      })
      .catch(giveBack)
      .finally(() => setWriting((n) => n - 1));
  };

  /**
   * A voice memo goes the way every attachment goes: into the attachment
   * folder, embedded by name (plan Journal-Erweiterungen, X4). The name
   * carries the date and the minute, so a day of memos reads as a list of
   * moments rather than of hashes.
   */
  const onRecorded = async (memo: VoiceMemoResult) => {
    if (!vaultAdapter || !vaultPath) return;
    try {
      const configured = (await getSettingsStore().then((st) => st.get<string>(attachmentFolderKey(vaultPath)))) ?? "Attachments";
      const { insert } = await importAttachment(
        { name: voiceMemoFileName(new Date(), t("voiceMemo.fileName"), memo.extension), mime: memo.mime, bytes: memo.bytes },
        { configuredFolder: configured, noteFolder: target?.folder ?? "" },
        {
          exists: (candidate) => vaultAdapter.exists(candidate),
          createDir: (dir) => vaultAdapter.createDir(dir),
          writeBinaryFile: (p, bytes) => vaultAdapter.writeBinaryFile(p, bytes),
        },
      );
      setValue((v) => (v.trim() ? `${v.trimEnd()}\n${insert}` : insert));
      onContent?.();
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  /**
   * The place goes on its own line at the end (plan Journal-Erweiterungen,
   * X7): plain Markdown the person can edit into a real name or delete.
   */
  const onPlace = (line: string) => {
    setValue((v) => (v.trim() ? `${v.trimEnd()}\n${line}` : line));
    onContent?.();
  };

  // A bitmap from the clipboard goes the way every attachment goes: into the
  // attachment folder, embedded by name.
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
    if (!file || !vaultAdapter || !vaultPath) return;
    e.preventDefault();
    void (async () => {
      try {
        const configured = (await getSettingsStore().then((st) => st.get<string>(attachmentFolderKey(vaultPath)))) ?? "Attachments";
        const { path, insert } = await importAttachment(
          { name: file.name || "", mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
          { configuredFolder: configured, noteFolder: target?.folder ?? "" },
          {
            exists: (candidate) => vaultAdapter.exists(candidate),
            createDir: (dir) => vaultAdapter.createDir(dir),
            writeBinaryFile: (p, bytes) => vaultAdapter.writeBinaryFile(p, bytes),
          },
        );
        if (indexer) { await indexer.indexPath(path); triggerFileTreeUpdate([path]); }
        const field = inputRef.current;
        const at = field ? field.selectionStart ?? value.length : value.length;
        setValue((v) => `${v.slice(0, at)}${v && at > 0 && !/\s$/.test(v.slice(0, at)) ? " " : ""}${insert}${v.slice(at)}`);
        onContent?.();
        toast.info(t("journal.attachImage"));
      } catch (error) {
        toast.error(errorText(error));
      }
    })();
  };

  const targetLine = target && t(target.exists ? "journal.target" : "journal.targetNew", { name: target.name });
  const extras = (
    <>
      <VoiceMemoButton disabled={busy} onRecorded={onRecorded} onActiveChange={onVoiceActive} />
      <PlaceStampButton disabled={busy} onStamped={onPlace} onActiveChange={onPlaceActive} />
    </>
  );
  return { value, setValue, asTask, setAsTask, busy, writing: writing > 0, waiting: writing, inputRef, submit, submitReleasing, onPaste, targetLine, extras };
}

/**
 * "Journal entry" on the desktop (plan Journal, J4): one field, one Enter. The
 * daily note neither has to be open nor has to exist.
 *
 * A task needs the task database and the provider list the tasks view already
 * holds, so this dialog builds no second task form: the named exit under the
 * field hands what was typed to that view and closes. It used to be a
 * `Segmented` labelled "Journal | Task", which drew a navigation as a mode
 * switch and collided with the "As a task" chip below it (finding 2026-09-22).
 *
 * The text is only dropped once the entry EXISTS — a capture that fails keeps
 * what was typed.
 */
export function JournalCaptureDialog({
  initialText = "",
  initialTask = false,
  initialAt,
  ownedEntry,
  date,
  onClose,
  onHandoverTask,
}: {
  initialText?: string;
  initialTask?: boolean;
  initialAt?: Date;
  /** An entry on its way that this window owns: saved under its lock, only while this window owns it. */
  ownedEntry?: { id: string; vaultPath: string };
  /** The day the entry goes to; today when omitted. */
  date?: Date;
  onClose: () => void;
  /** Switches the kind: the tasks view takes over with the typed text. A window without that view offers no kinds. */
  onHandoverTask?: (text: string) => void;
}) {
  const { t } = useTranslation();
  const form = useJournalCaptureForm({ initialText, initialTask, initialAt, ownedEntry, date: date ?? null, onSaved: onClose });
  // What is typed — or was handed over and not yet saved — is asked about (finding 2026-10-22).
  const close = useDiscardGuard(form.value.trim() !== "", onClose);

  return (
    <Modal
      onClose={close}
      title={t("journal.newEntry")}
      icon={<NotebookPen size={ICON.head} />}
      size="md"
      testId="journal-capture-dialog"
      initialFocusRef={form.inputRef}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={form.busy}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={form.submit} disabled={form.busy || !form.value.trim()} data-testid="journal-capture-save">{t("journal.save")}</Button>
        </>
      }
    >
      <div className="pv-journal-dialog" onPaste={form.onPaste}>
        <JournalCaptureField
          inputRef={form.inputRef}
          value={form.value}
          onChange={form.setValue}
          asTask={form.asTask}
          onAsTask={form.setAsTask}
          onSubmit={form.submit}
          onHandover={onHandoverTask && (() => onHandoverTask(form.value))}
          disabled={form.busy}
          rows={3}
          target={form.targetLine}
          extras={form.extras}
        />
      </div>
    </Modal>
  );
}

/**
 * How a hand-over to the tasks view ended (c5 review, round 3, rule 3): `done` once the tasks view took the text,
 * `kept` when it did not open here — the person kept other work leaving would have taken, or another window shows
 * it —, so the text goes back where it was typed instead of nowhere.
 */
export interface HandoverOutcome {
  done?: () => void;
  kept?: () => void;
}

/**
 * The capture as a line in a day surface ("Today", mockup M10): the same form as the dialog, embedded, for the day
 * the surface shows. What is typed belongs to the day it was begun for — over midnight the surface may follow the new
 * day, the text does not — and the line says where it lands. Saved, it empties and stays for the next entry.
 *
 * At rest it is only the field (M10): the rest of the one capture form — time, target line, task chip, voice memo,
 * place, the named exit, the key hint — appears while the field or one of those parts has the focus, and stays while
 * anything is in it (text, a pasted picture, the chip, a take running). Closing waits for a pressed pointer to be
 * released, so a click on what stands under the line is never swallowed by the line folding away under it.
 */
export function JournalCaptureInline({
  dayKey,
  onHandoverTask,
  onSaved,
  inputRef,
  onWaiting,
}: {
  /** The day the surface shows, `YYYY-MM-DD`. */
  dayKey: string;
  /** Where the entries on their way are kept, so the surface draws them (`WaitingEntry`). */
  onWaiting?: Dispatch<SetStateAction<WaitingEntry[]>>;
  onHandoverTask?: (text: string, outcome?: HandoverOutcome) => void;
  onSaved?: () => void;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const { t } = useTranslation();
  const [begunFor, setBegunFor] = useState<string | null>(null);
  // While the text is being handed to the tasks view, the line does not ask about it: it is not lost but passed on.
  const [handing, setHanding] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const [voiceActive, setVoiceActive] = useState(false);
  const [placeActive, setPlaceActive] = useState(false);
  const key = begunFor ?? dayKey;
  const date = useMemo(() => dateOfDayKey(key), [key]);
  const form = useJournalCaptureForm({
    date,
    onVoiceActive: setVoiceActive,
    onPlaceActive: setPlaceActive,
    // A memo, a place or a picture takes the day as typing does.
    onContent: () => setBegunFor((prev) => prev ?? dayKey),
    // The line's own Enter releases the text before it is written (`submitReleasing`); this only tells the surface.
    onSaved: () => onSaved?.(),
  });
  const submit = () => {
    if (!form.value.trim()) return;
    // The day the text was begun for goes with it; what is typed next begins anew on the day shown.
    const begun = begunFor ?? dayKey;
    setBegunFor(null);
    // What could not be written comes back with the day it was begun for.
    form.submitReleasing(() => onSaved?.(), () => setBegunFor(begun), { dayKey: begun, track: onWaiting });
  };
  useImperativeHandle(inputRef, () => form.inputRef.current as HTMLTextAreaElement, [form.inputRef]);
  const onChange = (text: string) => {
    form.setValue(text);
    // The day is taken when the first character is typed and let go when the field is empty again.
    if (text.trim() === "") setBegunFor(null);
    else if (begunFor === null) setBegunFor(dayKey);
  };

  // A press beside the open line (heard by the one primitive for that) closes it only once the pointer is released:
  // what stands under the line must not move away between the press and the release, or the click misses it.
  const lineRef = useRef<HTMLDivElement>(null);
  const closeOnRelease = useRef(false);
  useOutsidePress(focusIn, () => {
    closeOnRelease.current = true;
    const release = () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      // After the click this release belongs to has been delivered.
      window.setTimeout(() => {
        if (!closeOnRelease.current) return;
        closeOnRelease.current = false;
        if (!lineRef.current?.contains(document.activeElement)) setFocusIn(false);
      }, 0);
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
  }, lineRef);
  const onFocus = () => {
    closeOnRelease.current = false;
    setFocusIn(true);
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    // A move within the line (field → chip → exit) keeps it open; a press beside it waits for its release.
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    if (!closeOnRelease.current) setFocusIn(false);
  };

  // What is typed — text, the chip, a pasted picture, a finished voice memo (both land in the text) — is never lost
  // unasked (c5 review, round 2, S-3; finding 2026-10-22, as the dialog): held for the Today tab, so every change of
  // a pane that stops showing it, closing the window and switching the vault ask first.
  // An entry whose write is on its way or waits in the line's chain is not asked about: it is written whatever the
  // answer, closing the window, the app or the vault waits for it (`onBeforeLeaving`, `trackPendingWrite`), and one
  // that fails after the line is gone comes back in the capture dialog (`capturesOnTheWay.ts`). Only what stands in
  // the field is lost by leaving — so only that asks, and the question says the entries on their way still land
  // (follow-up review of the day stream, N7).
  useDiscardGuard(form.value.trim() !== "" && !handing, () => undefined, form.waiting > 0 ? t("today.leaveWaiting", { count: form.waiting }) : undefined, { path: TODAY_TAB_PATH });

  const resting = !focusIn && form.value.trim() === "" && !form.asTask && !voiceActive && !placeActive && !form.busy && !form.writing;
  return (
    <div ref={lineRef} className="pv-journal-inline" onPaste={form.onPaste} onFocus={onFocus} onBlur={onBlur} data-day={key} data-testid="today-capture-line">
      <JournalCaptureField
        testId="today-capture"
        resting={resting}
        fieldFirst
        inputRef={form.inputRef}
        value={form.value}
        onChange={onChange}
        asTask={form.asTask}
        onAsTask={form.setAsTask}
        onSubmit={submit}
        onHandover={onHandoverTask && (() => {
          // The line's own question steps aside at once (its hold goes with this render), so leaving for the tasks view
          // asks only about other work; the text leaves the line once the tasks view took it, and stays if it did not.
          const text = form.value;
          flushSync(() => setHanding(true));
          onHandoverTask(text, { done: () => { onChange(""); setHanding(false); }, kept: () => setHanding(false) });
        })}
        // Never disabled while it writes: a disabled field loses the focus (WebKit) and what is typed meanwhile.
        disabled={false}
        rows={1}
        target={begunFor !== null && begunFor !== dayKey && form.targetLine ? <strong data-testid="today-capture-elsewhere">{form.targetLine}</strong> : form.targetLine}
        extras={form.extras}
      />
    </div>
  );
}
