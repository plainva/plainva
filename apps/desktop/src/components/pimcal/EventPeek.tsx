import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, FilePlus2, Link2, MapPin, MoreVertical, Pencil, Repeat, Users, X } from "lucide-react";
import {
  Button,
  EventDescription,
  EventJoinButton,
  FloatingWindow,
  ICON,
  IconButton,
  acceptedCount,
  describeRecurrence,
  formatEventWhen,
  isSeries,
  nextOccurrenceOf,
  peekAttendees,
  seriesRecurrenceOf,
  formatDate,
} from "@plainva/ui";
import { parseRRule, type PimAttendeeStatus, type PimEventRow, type PimRecurrence } from "@plainva/core";
import { EventContextMenu, type EventContextMenuProps } from "./EventContextMenu";

/**
 * The event PREVIEW (S2): what a click on an event opens.
 *
 * Until now a click opened the edit form, and on a series it opened the "this
 * one or all?" question BEFORE anything had been changed — an answer to a
 * question nobody asked. Looking at an event is not editing it: reading,
 * declining, writing a meeting note and blocking the slot all happen here, and
 * the edit form is one deliberate click away.
 *
 * The frame is the shared FloatingWindow — the same window as the note peek and
 * the compose window: draggable, resizable, non-modal, and it does NOT dim the
 * app, so the calendar stays readable beside it.
 *
 * On a series this shows a line that NAMES the repetition instead of asking
 * about it. The question moves to the moment a change is saved (S3).
 */

export interface EventPeekProps {
  event: PimEventRow;
  /** The loaded rows — the next occurrence and the rule are read from them. */
  rows: readonly PimEventRow[];
  calendarName: string;
  /** Calendar/event colour for the title bead; undefined falls back to the accent. */
  color?: string;
  onClose: () => void;
  onEdit: () => void;
  onMeetingNote: () => void;
  onEmailInvite: () => void;
  onDelete: () => void;
  /**
   * Looks the series master up in the cache. The grid query excludes masters
   * (`recurrence IS NULL`), so the repetition rule is NOT among `rows` for an
   * expanded instance — it has to be fetched, exactly as the edit path does.
   */
  resolveSeriesMaster?: (e: PimEventRow) => Promise<PimEventRow | null>;
  onSetColor?: EventContextMenuProps["onSetColor"];
  onRespond?: EventContextMenuProps["onRespond"];
  onBlock?: EventContextMenuProps["onBlock"];
  /**
   * Opens an http(s) address in the system browser — a link in the
   * description and the Join button (plan Befunde 24.09., E25). Until then the
   * description was HTML in the DOM, and a click on a link never reached the
   * app's opener.
   */
  onOpenUrl: (url: string) => void;
}

const STATUS_KEY: Record<PimAttendeeStatus, { key: string; fallback: string }> = {
  accepted: { key: "pim.rsvpAccepted", fallback: "Zugesagt" },
  declined: { key: "pim.rsvpDeclined", fallback: "Abgesagt" },
  tentative: { key: "pim.rsvpTentative", fallback: "Vorläufig" },
  needsAction: { key: "pim.rsvpPending", fallback: "Ausstehend" },
};

export function EventPeek({
  event,
  rows,
  calendarName,
  color,
  onClose,
  onEdit,
  onMeetingNote,
  onEmailInvite,
  onDelete,
  resolveSeriesMaster,
  onSetColor,
  onRespond,
  onBlock,
  onOpenUrl,
}: EventPeekProps) {
  const { t, i18n } = useTranslation();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

  const attendees = useMemo(() => peekAttendees(event), [event]);
  // The rule as far as the loaded rows know it — non-null only when this row IS
  // the master. For an instance the master is fetched below.
  const localRule = useMemo(() => seriesRecurrenceOf(rows, event), [rows, event]);
  const [fetchedRule, setFetchedRule] = useState<PimRecurrence | null>(null);
  useEffect(() => {
    setFetchedRule(null);
    if (localRule || !event.seriesMaster || !resolveSeriesMaster) return;
    let cancelled = false;
    void resolveSeriesMaster(event)
      .then((m) => {
        if (!cancelled && m?.recurrence) setFetchedRule(parseRRule(m.recurrence));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [event, localRule, resolveSeriesMaster]);
  const recurrence = localRule ?? fetchedRule;
  const next = useMemo(() => nextOccurrenceOf(rows, event), [rows, event]);

  // Drawn each time, not kept: the device's clock may have changed since (interface plan O2).
  const dateLabel = formatEventWhen(event, i18n.language);

  const repeatLabel = recurrence ? describeRecurrence(recurrence, t, i18n.language) : null;
  const nextLabel = next
    ? formatDate(next.start.ts, "dayMonthLong", { language: i18n.language })
    : null;

  return (
    <FloatingWindow
      persistKey="event-peek"
      defaultWidth={520}
      defaultHeight={460}
      minWidth={380}
      minHeight={280}
      ariaLabel={t("pim.eventPreview", { defaultValue: "Termin-Vorschau" })}
      testId="event-peek"
      // Another event clicked while the preview is open brings it forward.
      subject={`${event.accountId} ${event.calendarId} ${event.uid} ${event.start.ts}`}
      onEscape={onClose}
      head={
        <>
          <span style={{ flex: 1, fontSize: "var(--text-ui)", color: "var(--text-muted)" }}>
            {t("pim.eventPreview", { defaultValue: "Termin-Vorschau" })}
          </span>
          <IconButton label={t("common.close", { defaultValue: "Schließen" })} onClick={onClose} data-testid="event-peek-close">
            <X size={ICON.ui} />
          </IconButton>
        </>
      }
    >
      <div style={{ padding: "var(--space-4)", display: "flex", flexDirection: "column", gap: "var(--space-3)", overflow: "auto", height: "100%" }}>
        <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "flex-start" }}>
          <span
            aria-hidden
            style={{
              width: 4,
              alignSelf: "stretch",
              minHeight: 40,
              borderRadius: "var(--radius-pill)",
              background: color || "var(--accent-color)",
              flexShrink: 0,
            }}
          />
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: "var(--text-lg)", overflowWrap: "anywhere" }} data-testid="event-peek-title">
              {event.title || t("pim.untitledEvent", { defaultValue: "(ohne Titel)" })}
            </h2>
            <p style={{ margin: "2px 0 0", fontSize: "var(--text-ui)", color: "var(--text-muted)" }} data-testid="event-peek-when">
              {dateLabel}
            </p>
            {calendarName ? (
              <p style={{ margin: "2px 0 0", fontSize: "var(--text-xs)", color: "var(--text-faint)" }}>{calendarName}</p>
            ) : null}
          </div>
        </div>

        <EventJoinButton meetingUrl={event.meetingUrl} onOpenUrl={onOpenUrl} />

        {/* A blocker, or an event that has blockers (K3): the preview says what the chain mark on the grid means. */}
        {event.blockOf || event.blockedIn?.length ? (
          <p style={{ margin: 0, display: "flex", gap: "var(--space-2)", alignItems: "center", fontSize: "var(--text-xs)", color: "var(--text-muted)" }} data-testid="event-peek-linked">
            <Link2 size={ICON.meta} style={{ flexShrink: 0 }} />
            {t("pim.linkedBlock", { defaultValue: "Verknüpfter Kalenderblock" })}
          </p>
        ) : null}

        {isSeries(event) ? (
          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }} data-testid="event-peek-series">
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: "var(--text-xs)",
                padding: "2px 8px",
                borderRadius: "var(--radius-pill)",
                background: "var(--accent-container)",
                color: "var(--on-accent-container)",
              }}
            >
              <Repeat size={ICON.meta} />
              {t("pim.seriesTitle", { defaultValue: "Serientermin" })}
            </span>
            {repeatLabel ? <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{repeatLabel}</span> : null}
            {nextLabel ? (
              <span style={{ fontSize: "var(--text-xs)", color: "var(--text-faint)" }} data-testid="event-peek-next">
                {t("pim.seriesNext", { defaultValue: "Nächster: {{date}}", date: nextLabel })}
              </span>
            ) : null}
          </div>
        ) : null}

        {event.location ? (
          <p style={{ margin: 0, display: "flex", gap: 6, alignItems: "flex-start", fontSize: "var(--text-ui)" }}>
            <MapPin size={ICON.meta} style={{ flexShrink: 0, marginTop: 3 }} />
            <span style={{ overflowWrap: "anywhere" }}>{event.location}</span>
          </p>
        ) : null}

        {attendees.length > 0 ? (
          <div>
            <p style={{ margin: "0 0 4px", display: "flex", gap: 6, alignItems: "center", fontSize: "var(--text-ui)", color: "var(--text-muted)" }}>
              <Users size={ICON.meta} />
              {t("pim.attendeeSummary", {
                defaultValue: "{{count}} Teilnehmende · {{accepted}} zugesagt",
                count: attendees.length,
                accepted: acceptedCount(attendees),
              })}
            </p>
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 2 }} data-testid="event-peek-attendees">
              {attendees.map((a, i) => (
                <li key={`${a.email ?? a.name}-${i}`} style={{ fontSize: "var(--text-xs)", display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ color: "var(--text-main)" }}>{a.name || a.email}</span>
                  {a.organizer ? <span style={{ color: "var(--text-faint)" }}>· {t("pim.organizer", { defaultValue: "Organisator" })}</span> : null}
                  <span style={{ color: "var(--text-faint)" }}>
                    · {t(STATUS_KEY[a.status].key, { defaultValue: STATUS_KEY[a.status].fallback })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {event.description ? (
          <EventDescription text={event.description} onOpenUrl={onOpenUrl} data-testid="event-peek-body" />
        ) : null}

        {onRespond ? (
          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }} data-testid="event-peek-rsvp">
            <Button size="sm" variant="tonal" icon={<Check size={ICON.ui} />} onClick={() => onRespond("accepted")}>
              {t("pim.rsvpAccept", { defaultValue: "Zusagen" })}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onRespond("tentative")}>
              {t("pim.rsvpTentative", { defaultValue: "Vorläufig" })}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onRespond("declined")}>
              {t("pim.rsvpDecline", { defaultValue: "Absagen" })}
            </Button>
          </div>
        ) : null}

        <div style={{ marginTop: "auto", display: "flex", gap: "var(--space-2)", alignItems: "center", paddingTop: "var(--space-2)" }}>
          <Button size="sm" variant="primary" icon={<Pencil size={ICON.ui} />} onClick={onEdit} data-testid="event-peek-edit">
            {t("pim.editEvent", { defaultValue: "Termin bearbeiten" })}
          </Button>
          <Button size="sm" variant="ghost" icon={<FilePlus2 size={ICON.ui} />} onClick={onMeetingNote} data-testid="event-peek-note">
            {t("pim.meetingNote", { defaultValue: "Meeting-Notiz" })}
          </Button>
          <span style={{ flex: 1 }} />
          <IconButton
            label={t("common.moreActions", { defaultValue: "Weitere Aktionen" })}
            data-testid="event-peek-more"
            onClick={(ev) => {
              const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
              setMenuAt({ x: r.left, y: r.bottom });
            }}
          >
            <MoreVertical size={ICON.ui} />
          </IconButton>
        </div>
      </div>

      {menuAt ? (
        <EventContextMenu
          event={event}
          at={menuAt}
          onClose={() => setMenuAt(null)}
          onEdit={onEdit}
          onMeetingNote={onMeetingNote}
          onEmailInvite={onEmailInvite}
          onDelete={onDelete}
          onSetColor={onSetColor}
          onRespond={onRespond}
          onBlock={onBlock}
        />
      ) : null}
    </FloatingWindow>
  );
}
