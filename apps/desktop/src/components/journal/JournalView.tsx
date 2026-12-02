import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { openExternalUrl as openUrl } from "../../services/openExternal";
import { CalendarDays, ChevronRight, LayoutGrid, List as ListIcon, NotebookPen, NotebookText, Sun } from "lucide-react";
import type { JournalEntry } from "@plainva/core";
import {
  Button, Chip, DateJumpPicker, DateJumpPopover, DateJumpTrigger, EmptyState, GroupCard, ICON, JournalCaptureField, JournalCardWall, JournalDayList, MenuItem, MenuSurface, Row, RowList, Segmented,
  RowActionList, SearchField, buildDailyNotePath, errorText, isJournalFiltered, journalRowActions, journalToday, loadImageBlob, NO_JOURNAL_FILTER, readJournalShape, setPendingSearchJump, toast, writeJournalShape, writeNoteProperty,
  type JournalShape,
  useDiscardGuard, journalEditDirty, useJournalActions, useJournalDayKey, useJournalFeed, useWeekStartDay,
  type JournalDay, type JournalFeedSettings, type JournalRowCaps, type JournalWriteFailure,
} from "@plainva/ui";
import { useVault } from "../../contexts/VaultContext";
import { openLink } from "../../services/openLink";
import { journalFailureKey, readJournalHeading, readJournalMoodProperty, useJournalFiles } from "../../hooks/useJournal";
import { readDailyNoteConfig } from "../../services/dailyNotes";
import { JournalCaptureDialog, type HandoverOutcome } from "./JournalCaptureDialog";
import { JOURNAL_TAB_PATH } from "../graph/virtualPaths";

/**
 * The journal as a tab (plan Journal, J5): every day's entries as one stream,
 * the newest on top. The entries live in the daily notes — this view reads
 * them, and every change it makes is a change to a line of a note. What an
 * entry can do comes from `journalRowActions`, how it is done from
 * `useJournalActions`; the phone's screen reads the same two.
 */
export function JournalView({ onOpenPath, onHandoverTask }: {
  onOpenPath: (path: string, newTab?: boolean) => void;
  /** The capture dialog's kind switch; a window without the tasks view leaves it out. */
  onHandoverTask?: (text: string, outcome?: HandoverOutcome) => void;
}) {
  const { t, i18n } = useTranslation();
  const { vaultPath, vaultAdapter, queryService, fileTreeVersion, fileTreeVersionPaths } = useVault();
  const files = useJournalFiles();
  const todayKey = useJournalDayKey();
  const weekStart = useWeekStartDay();
  const [settings, setSettings] = useState<JournalFeedSettings | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; caps: JournalRowCaps } | null>(null);
  // The capture dialog, with the text it opens with: a hand-over the person kept from happening brings it back.
  const [capturing, setCapturing] = useState<false | { text: string }>(false);
  // Stream or wall - a DEVICE choice, remembered (E4).
  const [shape, setShape] = useState<JournalShape>(readJournalShape);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  const jumpRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const heading = settings?.heading ?? "Journal";

  // Folder, format and heading of this vault. Read again when files changed: a
  // settings profile that syncs in arrives as a change, too.
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    void (async () => {
      const [config, name, mood] = await Promise.all([readDailyNoteConfig(vaultPath), readJournalHeading(vaultPath), readJournalMoodProperty(vaultPath)]);
      if (alive) setSettings((prev) => (prev && prev.folder === config.folder && prev.format === config.format && prev.heading === name && prev.moodProperty === mood ? prev : { folder: config.folder, format: config.format, heading: name, moodProperty: mood }));
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [vaultPath, fileTreeVersion]);

  const feed = useJournalFeed({
    // Not before the settings are read: they usually EQUAL the defaults, and a
    // stream that loaded without them would have no reason to load again.
    vaultKey: settings && vaultPath ? vaultPath : "",
    settings: settings ?? { folder: "", format: "YYYY-MM-DD", heading: "Journal" },
    listNotePaths: useCallback(async () => (settings && queryService ? (await queryService.listNotes()).map((n) => n.path) : []), [settings, queryService]),
    readTextFile: useCallback((path: string) => (vaultAdapter ? vaultAdapter.readTextFile(path) : Promise.reject(new Error("no vault"))), [vaultAdapter]),
    version: fileTreeVersion,
    changedPaths: fileTreeVersionPaths,
    onError: (error) => toast.error(errorText(error)),
  });
  const { filter, setFilter, refreshPath, loadThrough, days, busy } = feed;

  // The search field answers at once; the stream reloads when the typing pauses —
  // every new text reads the window's notes again.
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setFilter((f) => (f.text === query ? f : { ...f, text: query })), 220);
    return () => clearTimeout(timer);
  }, [query, setFilter]);

  const showInNote = useCallback((day: Pick<JournalDay, "path">, entry: JournalEntry) => {
    setPendingSearchJump({ path: day.path, term: entry.source[0].slice(0, 80) });
    onOpenPath(day.path, false);
  }, [onOpenPath]);

  const actions = useJournalActions({
    files,
    heading,
    failureText: useCallback((reason: JournalWriteFailure) => t(journalFailureKey(reason)), [t]),
    onChanged: refreshPath,
    onShowInNote: showInNote,
  });
  // An entry being edited in place asks before the tab goes, as the capture dialog does (c5 review, round 2, S-3).
  useDiscardGuard(journalEditDirty(actions.editing), () => undefined, undefined, { path: JOURNAL_TAB_PATH });

  const loadImage = useMemo(() => (vaultAdapter ? (path: string) => loadImageBlob(vaultAdapter, path) : undefined), [vaultAdapter]);

  /**
   * Writing the day's rating: a surgical frontmatter change to the daily note
   * (plan Journal-Erweiterungen, E5). Zero CLEARS the property rather than
   * writing a zero - a day one has not rated is not a day rated nought.
   */
  const setMood = useCallback((day: JournalDay, value: number) => {
    const key = settings?.moodProperty?.trim();
    if (!vaultAdapter || !key) return;
    void (async () => {
      try {
        // Zero CLEARS the property: a day one has not rated is not a day rated
        // nought. `writeNoteProperty` deletes the key for an empty value.
        await writeNoteProperty(vaultAdapter, day.path, key, value > 0 ? value : "");
        refreshPath(day.path);
      } catch (error) {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(error) }));
      }
    })();
  }, [vaultAdapter, settings, refreshPath, t]);
  const links = useMemo(() => ({
    // A link in an entry is opened as one in the editor is (`services/openLink`),
    // read from the day's note the entry stands in. The raw text of a link
    // that led nowhere used to be handed to the opener as a path.
    onOpenNote: (target: string, newTab: boolean, kind?: "wiki" | "markdown", fromPath?: string) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { queryService, vaultAdapter, onOpenPath, newTab, t });
    },
    onOpenUrl: (url: string) => { void openUrl(url).catch((error) => toast.error(errorText(error))); },
    onOpenTag: (tag: string) => setFilter((f) => ({ ...f, tag })),
  }), [onOpenPath, queryService, vaultAdapter, setFilter, t]);

  // A picked day: load as far back as it lies, then bring it — or the nearest
  // older day that has entries — into view.
  useEffect(() => {
    if (!pendingJump || busy) return;
    const target = days.find((day) => day.key <= pendingJump);
    if (target) scrollRef.current?.querySelector(`[data-day="${target.key}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setPendingJump(null);
  }, [pendingJump, busy, days]);

  const jumpTo = (dayKey: string) => {
    setJumpOpen(false);
    void loadThrough(dayKey).then(() => setPendingJump(dayKey));
  };

  const filtered = isJournalFiltered(filter);
  // Until the vault's settings are read there is nothing to judge: no "empty" in between.
  const loading = feed.loading || !settings;
  const empty = !loading && days.length === 0;
  const monthLabel = new Intl.DateTimeFormat(i18n.language, { month: "long", year: "numeric" }).format(new Date(Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7)) - 1, 1));

  return (
    <div className="pv-journal-view" data-testid="journal-view">
      <div className="pv-journal-head">
        <h2 className="pv-journal-head-title">{t("journal.title")}</h2>
        <SearchField
          className="pv-journal-head-search"
          value={query}
          onValueChange={setQuery}
          placeholder={t("journal.search")}
          aria-label={t("journal.search")}
          clearLabel={t("journal.clearFilter")}
          data-testid="journal-search"
        />
        <DateJumpTrigger
          label={<><CalendarDays size={ICON.ui} /> {monthLabel}</>}
          open={jumpOpen}
          onClick={() => setJumpOpen((o) => !o)}
          tip={t("journal.jumpToDay")}
          testId="journal-jump"
          buttonRef={jumpRef}
        />
        <DateJumpPopover open={jumpOpen} anchorRef={jumpRef} onClose={() => setJumpOpen(false)} ariaLabel={t("journal.jumpToDay")} testId="journal-jump-picker">
          <DateJumpPicker
            value={todayKey}
            weekStart={weekStart}
            loadMarkedDays={feed.loadMarkedDays}
            marksRevision={fileTreeVersion}
            onPick={jumpTo}
            onToday={() => jumpTo(todayKey)}
            onClose={() => setJumpOpen(false)}
            autoFocus
            testId="journal-jump-grid"
          />
        </DateJumpPopover>
        <Segmented
          ariaLabel={t("journal.shapeLabel")}
          className="pv-journal-head-shape"
          onChange={(next) => { setShape(next); writeJournalShape(next); }}
          options={[
            { value: "stream", label: t("journal.shapeStream"), icon: <ListIcon size={ICON.ui} />, testId: "journal-shape-stream" },
            { value: "cards", label: t("journal.shapeCards"), icon: <LayoutGrid size={ICON.ui} />, testId: "journal-shape-cards" },
          ]}
          size="sm"
          value={shape}
        />
        <Button variant="primary" size="sm" icon={<NotebookPen size={ICON.ui} />} onClick={() => setCapturing({ text: "" })} data-testid="journal-new-entry">
          {t("journal.newEntry")}
        </Button>
      </div>
      <div className="pv-filterrow" role="group" aria-label={t("journal.filterLabel")}>
        <Chip selected={!filter.tasksOnly && filter.tag === null} onClick={() => setFilter((f) => ({ ...f, tasksOnly: false, tag: null }))} testId="journal-filter-all">
          {t("journal.filterAll")}
        </Chip>
        <Chip selected={filter.tasksOnly} onClick={() => setFilter((f) => ({ ...f, tasksOnly: !f.tasksOnly }))} testId="journal-filter-tasks">
          {t("journal.filterTasks")}
        </Chip>
        {[...new Set([...(filter.tag ? [filter.tag] : []), ...feed.tags])].map((tag) => (
          <Chip key={tag} selected={filter.tag === tag} onClick={() => setFilter((f) => ({ ...f, tag: f.tag === tag ? null : tag }))} testId="journal-filter-tag">
            #{tag}
          </Chip>
        ))}
      </div>
      <div className="pv-journal-scroll" ref={scrollRef}>
        {/* The journal is the home of the day (finding 2026-09-22, E18): the
            daily note is one row at the top, the way the phone's Today screen
            has always shown it. With a filter or a query running it would be
            noise, so it stands only over the unfiltered stream. */}
        {!loading && !filtered && settings && (
          <GroupCard className="pv-journal-daily">
            <RowList>
              <Row
                icon={<Sun size={ICON.ui} />}
                title={t("journal.dailyCard", { date: new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "long" }).format(journalToday()) })}
                end={<ChevronRight size={ICON.ui} />}
                onClick={() => onOpenPath(buildDailyNotePath(journalToday(), settings.format, settings.folder).fullPath, false)}
                data-testid="journal-daily-card"
              />
            </RowList>
          </GroupCard>
        )}
        {loading ? (
          <p className="pv-capture-hint" role="status">{t("journal.loading")}</p>
        ) : empty ? (
          <EmptyState
            icon={<NotebookText size={ICON.empty} />}
            title={t(filtered ? "journal.emptyFilteredTitle" : "journal.emptyTitle")}
            action={filtered
              ? <Button variant="secondary" onClick={() => { setQuery(""); setFilter(NO_JOURNAL_FILTER); }}>{t("journal.clearFilter")}</Button>
              : <Button variant="primary" onClick={() => setCapturing({ text: "" })}>{t("journal.newEntry")}</Button>}
          >
            {filtered ? t("journal.emptyFilteredText") : t("journal.emptyText", { heading })}
          </EmptyState>
        ) : shape === "cards" ? (
          <JournalCardWall
            days={days}
            loadMedia={loadImage}
            onSetMood={setMood}
            onMenu={(day, entry, at) => setMenu({ at, caps: actions.capsOf(day, entry) })}
            onOpenEntry={(day, entry) => showInNote(day, entry)}
            onToggleTask={actions.toggle}
            todayKey={todayKey}
          />
        ) : (
          <JournalDayList
            days={days}
            onSetMood={setMood}
            todayKey={todayKey}
            links={links}
            loadImage={loadImage}
            onToggleTask={actions.toggle}
            onOpenNote={(day) => onOpenPath(day.path, false)}
            onOpenEntry={showInNote}
            onMenu={(day, entry, at) => setMenu({ at, caps: actions.capsOf(day, entry) })}
            editing={actions.editing}
            renderEditor={(day, entry) => (
              <JournalCaptureField
                testId="journal-edit"
                autoFocus
                time={entry.time}
                value={actions.editing?.text ?? ""}
                onChange={(text) => actions.setEditing((draft) => (draft ? { ...draft, text } : draft))}
                asTask={actions.editing?.asTask ?? false}
                onAsTask={(asTask) => actions.setEditing((draft) => (draft ? { ...draft, asTask } : draft))}
                onCancel={() => actions.setEditing(null)}
                onSubmit={() => actions.saveEdit(day, entry)}
                extras={<Button variant="ghost" size="sm" onClick={() => actions.setEditing(null)}>{t("common.cancel")}</Button>}
              />
            )}
          />
        )}
        {feed.more && (
          <div className="pv-journal-more">
            <Button variant="secondary" onClick={feed.loadOlder} disabled={busy} data-testid="journal-load-older">
              {t("journal.loadOlder")}
            </Button>
          </div>
        )}
      </div>

      {capturing && (
        <JournalCaptureDialog
          initialText={capturing.text}
          onClose={() => setCapturing(false)}
          onHandoverTask={onHandoverTask ? (text) => { setCapturing(false); onHandoverTask(text, { kept: () => setCapturing({ text }) }); } : undefined}
        />
      )}

      {menu && (
        <MenuSurface open onClose={() => setMenu(null)} at={menu.at} ariaLabel={t("common.moreActions")}>
          <RowActionList build={(tt) => journalRowActions(tt, menu.caps)}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`journal-ctx-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}
    </div>
  );
}
