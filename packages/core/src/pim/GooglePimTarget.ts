import { recurrenceToRRule } from "./recurrence.js";
import { pimLookupError, pimRequestError } from "./requestError.js";
import type { FetchFn } from "../sync/WebDavSyncTarget.js";
import type {
  EventLookupResult,
  IPimTarget,
  PimAttendee,
  PimAttendeeStatus,
  PimAuthProvider,
  PimBlockRef,
  PimCalendar,
  PimEvent,
  PimEventCreate,
  PimEventDraft,
  PimEventLinks,
  PimEventRef,
  PimTask,
  PimTaskCreate,
  PimTaskDraft,
  PimTaskList,
  PimTaskRef,
  PimWriteResult,
  PullEventsResult,
  PullTasksResult,
} from "./types.js";
import { PimConflictError } from "./types.js";
import { normalizeDescription } from "./htmlToMarkdown.js";
import { sortedMinutes } from "./eventFields.js";
import { decodeBlockRef, encodeBlockRef, uniqueBlockRefs } from "./blockLinks.js";
import { paced, readToEnd, RequestGate, ThrottleBudget, type PimPacingOptions } from "./requestPacing.js";

/**
 * Google read adapter (stage 2): Calendar API v3 + Tasks API v1. Recurring
 * series arrive EXPANDED via `singleEvents=true` (server-side occurrence
 * expansion — no client RRULE math); one extra listing (`singleEvents=false`)
 * brings the series masters in the window so the UI can badge recurrence. OAuth scopes are
 * "sensitive" (not restricted): calendar + tasks; token supply/rotation is
 * the shell's job via PimAuthProvider.
 */

const CAL_BASE = "https://www.googleapis.com/calendar/v3";
const TASKS_BASE = "https://tasks.googleapis.com/tasks/v1";
export { GOOGLE_CALENDAR_SCOPES } from "./scopes.js";

interface GoogleEventItem {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  etag?: string;
  attendees?: Array<{ email?: string; displayName?: string; self?: boolean; resource?: boolean; responseStatus?: string; organizer?: boolean }>;
  organizer?: { email?: string; self?: boolean };
  colorId?: string;
  recurringEventId?: string;
  recurrence?: string[];
  extendedProperties?: { private?: Record<string, string> };
  transparency?: string;
  reminders?: { useDefault?: boolean; overrides?: Array<{ method?: string; minutes?: number }> };
  hangoutLink?: string;
  /** S24: "default" | "workingLocation" | "focusTime" | "outOfOffice". */
  eventType?: string;
  workingLocationProperties?: {
    type?: string;
    homeOffice?: unknown;
    officeLocation?: { label?: string; buildingId?: string };
    customLocation?: { label?: string };
  };
  conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> };
}

/**
 * Google's status events (S24): working location, focus time, out of office.
 *
 * `eventType` is absent on older payloads and "default" on ordinary ones —
 * both mean "an appointment", so both leave the fields open. A working location
 * additionally carries WHERE, and Google says it in three different shapes;
 * whichever is present wins, and none of them is invented from the title.
 */
function statusFields(item: GoogleEventItem): { statusKind?: PimEvent["statusKind"]; workingLocation?: string } {
  const kind = item.eventType;
  if (kind !== "workingLocation" && kind !== "focusTime" && kind !== "outOfOffice") return {};
  if (kind !== "workingLocation") return { statusKind: kind };
  const w = item.workingLocationProperties;
  const label =
    w?.customLocation?.label ||
    w?.officeLocation?.label ||
    w?.officeLocation?.buildingId ||
    (w?.type === "homeOffice" || w?.homeOffice !== undefined ? "homeOffice" : undefined);
  return { statusKind: "workingLocation", workingLocation: label || undefined };
}

/** Google's fixed 11 event colours (colorId -> hex). Per-event colours use this
 * palette; a colour outside it clears the id (falls back to the calendar). */
const GOOGLE_EVENT_COLORS: Record<string, string> = {
  "1": "#7986cb", "2": "#33b679", "3": "#8e24aa", "4": "#e67c73",
  "5": "#f6bf26", "6": "#f4511e", "7": "#039be5", "8": "#616161",
  "9": "#3f51b5", "10": "#0b8043", "11": "#d50000",
};
function hexToGoogleColorId(hex: string | undefined): string | null {
  if (!hex) return null;
  const norm = hex.toLowerCase();
  for (const [id, h] of Object.entries(GOOGLE_EVENT_COLORS)) if (h === norm) return id;
  return null;
}

/** Google responseStatus -> normalised PARTSTAT (Google already uses the same
 * accepted/declined/tentative vocabulary; needsAction is the default). */
function googleResponseToStatus(r: string | undefined): PimAttendeeStatus {
  return r === "accepted" ? "accepted" : r === "declined" ? "declined" : r === "tentative" ? "tentative" : "needsAction";
}

function googleRsvps(item: GoogleEventItem): { rsvps?: PimAttendee[]; selfResponse?: PimAttendeeStatus } {
  const attendees = (item.attendees ?? []).filter((a) => !a.resource);
  if (attendees.length === 0) return {};
  const rsvps = attendees
    .map((a) => ({
      name: a.displayName || a.email || "",
      email: a.email,
      status: googleResponseToStatus(a.responseStatus),
      self: a.self,
      organizer: a.organizer,
    }))
    .filter((a) => a.name);
  const self = attendees.find((a) => a.self && !a.organizer);
  return {
    rsvps: rsvps.length > 0 ? rsvps : undefined,
    selfResponse: self ? googleResponseToStatus(self.responseStatus) : undefined,
  };
}

/**
 * The reason Google states next to the status, as ` (reason: message)`.
 *
 * A 401 alone cannot tell "the sign-in is gone" from "this sign-in does not
 * cover the calendar" from "the Calendar API is not enabled in your own
 * project" — the body can, and every one of those needs a different answer
 * from the person reading it (finding 2026-07-30).
 *
 * Never throws and never grows without bound: this runs on an error path, and
 * an unreadable body must not replace the status we already have.
 */
async function googleReason(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as {
      error?: { status?: string; message?: string; errors?: Array<{ reason?: string; message?: string }> };
    };
    const err = body?.error;
    const reason = err?.status || err?.errors?.[0]?.reason || "";
    const message = err?.message || err?.errors?.[0]?.message || "";
    const text = [reason, message].filter(Boolean).join(": ").slice(0, 200);
    return text ? ` (${text})` : "";
  } catch {
    return "";
  }
}

/** Series masters read one by one at once, where the listing did not bring them. */
/**
 * Requests of one target in flight at once: what the pull held before (the
 * worker pulls four calendars at once, each one request at a time). Google
 * documents no concurrency limit, only per-user rate limits, so the target
 * does not go above what is known to pass.
 */
export const GOOGLE_CONCURRENT_REQUESTS = 4;
/** Items per page of an events listing (`maxResults` maximum). */
const GOOGLE_PAGE_SIZE = 2500;

/**
 * Google's throttling: 429, or 403 with the reason `rateLimitExceeded` /
 * `userRateLimitExceeded` ("rateLimitExceeded errors can return either 403 or
 * 429", Calendar API guide "Handle API errors"). Any other 403 is a real
 * refusal and is never asked again.
 */
async function googleThrottled(res: Response): Promise<boolean> {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  try {
    const body = (await res.clone().json()) as { error?: { errors?: Array<{ reason?: string }> } };
    return (body?.error?.errors ?? []).some((e) => e.reason === "rateLimitExceeded" || e.reason === "userRateLimitExceeded");
  } catch {
    return false;
  }
}

/**
 * Whether listing the window without expansion costs fewer rounds than
 * reading each of `series` masters on its own. The listing holds at most the
 * expanded items plus the masters (exceptions are expanded items too; only
 * cancelled instances can add to it), in pages of `GOOGLE_PAGE_SIZE` read one
 * after the other; the single reads run `GOOGLE_CONCURRENT_REQUESTS` at a
 * time. Fewer rounds is also never more requests than the single reads.
 */
export function listingPays(series: number, expandedItems: number): boolean {
  const pages = Math.ceil((expandedItems + series) / GOOGLE_PAGE_SIZE);
  return pages < Math.ceil(series / GOOGLE_CONCURRENT_REQUESTS);
}

export class GooglePimTarget implements IPimTarget {
  readonly provider = "google" as const;

  private gate = new RequestGate(GOOGLE_CONCURRENT_REQUESTS);
  private budget: ThrottleBudget;

  constructor(
    private auth: PimAuthProvider,
    private fetchFn: FetchFn = (...args) => globalThis.fetch(...args),
    private pacing: PimPacingOptions = {}
  ) {
    this.budget = new ThrottleBudget(pacing.budgetMs);
  }

  private async request(url: string, init?: RequestInit): Promise<Response> {
    // Only reads wait out a throttled answer (see requestPacing.ts); a write
    // is sent once, exactly as before.
    // Only a plain GET is asked again; anything else is a write and goes once.
    const read = (init?.method ?? "GET") === "GET";
    // A slot is held until the answer is read to its end; the wait after a
    // throttled answer holds none.
    const send = (token: string) =>
      paced(() => this.gate.run(async () => readToEnd(await this.fetchFn(url, withAuth(init, token)))), read, googleThrottled, this.pacing, this.budget);
    let token = await this.auth.getAccessToken();
    let res = await send(token);
    if (res.status === 401) {
      token = await this.auth.getAccessToken(true);
      res = await send(token);
    }
    return res;
  }

  private async getJson<T>(url: string): Promise<T> {
    const res = await this.request(url);
    if (!res.ok) throw new Error(`google api ${res.status}${await googleReason(res)} for ${url.split("?")[0]}`);
    return (await res.json()) as T;
  }

  async listCalendars(): Promise<PimCalendar[]> {
    const out: PimCalendar[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(`${CAL_BASE}/users/me/calendarList`);
      url.searchParams.set("maxResults", "250");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await this.getJson<{ items?: Array<{ id: string; summary?: string; backgroundColor?: string; primary?: boolean; accessRole?: string }>; nextPageToken?: string }>(url.toString());
      for (const c of data.items ?? []) {
        out.push({
          id: c.id,
          name: c.summary ?? c.id,
          color: c.backgroundColor,
          primary: c.primary === true,
          readOnly: c.accessRole === "reader" || c.accessRole === "freeBusyReader",
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  }

  async pullEvents(calendarId: string, rangeStartTs: number, rangeEndTs: number): Promise<PullEventsResult> {
    const events: PimEvent[] = [];
    const seriesIds = new Set<string>();
    let expandedItems = 0;
    let pageToken: string | undefined;
    do {
      const url = new URL(`${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events`);
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("timeMin", new Date(rangeStartTs).toISOString());
      url.searchParams.set("timeMax", new Date(rangeEndTs).toISOString());
      url.searchParams.set("maxResults", String(GOOGLE_PAGE_SIZE));
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await this.getJson<{ items?: GoogleEventItem[]; nextPageToken?: string }>(url.toString());
      expandedItems += data.items?.length ?? 0;
      for (const item of data.items ?? []) {
        // Google cannot tell "cancelled" from "deleted" — both arrive as
        // status "cancelled", and `showDeleted` defaults to false, so the server
        // already withholds them. Showing cancelled events here would mean
        // asking for deleted ones too and presenting them as appointments that
        // still exist. Left as is on purpose (report 2026-07-29 F7); Outlook and
        // CalDAV do separate the two and show the cancellation.
        if (item.status === "cancelled") continue;
        const mapped = mapGoogleEvent(item, calendarId);
        if (mapped) {
          events.push(mapped);
          if (item.recurringEventId) seriesIds.add(item.recurringEventId);
        }
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    // Master rows for the series present in the window: they carry the RRULE
    // text (recurrence badge + the stage-4 "edit all" target).
    //
    // They used to be read one by one, one after the other, in every cycle —
    // for a calendar with forty series, forty requests every two minutes,
    // the largest part of the cycle (finding 2026-12-18). The same window
    // listed WITHOUT expansion names every master in it; a master that
    // listing does not bring (or a listing that fails) is read on its own as
    // before. Either way the row is built from the master as Google returns
    // it, so what the cache holds does not depend on the way.
    //
    // The listing also brings every single event of the window again, so it
    // is taken only where it costs fewer rounds than the single reads:
    // `listingPays`. A calendar of many single events and few series keeps
    // the single reads (review kalender-abruf, round 1).
    const ids = [...seriesIds];
    const listed = listingPays(ids.length, expandedItems)
      ? await this.listSeriesMasters(calendarId, rangeStartTs, rangeEndTs, seriesIds)
      : new Map<string, GoogleEventItem>();
    // Side by side; the target's gate keeps the account at what it held before.
    const masters = await Promise.all(
      ids.map(async (id): Promise<PimEvent | null> => {
        try {
          const master =
            listed.get(id) ??
            (await this.getJson<GoogleEventItem>(`${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`));
          const mapped = mapGoogleEvent(master, calendarId);
          if (mapped) mapped.recurrence = seriesRule(master.recurrence);
          return mapped;
        } catch {
          return null; /* master unreadable — instances alone still render */
        }
      })
    );
    for (const mapped of masters) if (mapped) events.push(mapped);
    return { events };
  }

  /**
   * The masters among `wanted` that the window lists without expansion. An
   * item counts only when it is the series itself (its id, a `recurrence`,
   * not cancelled) — exceptions are listed beside their master and are not
   * one. Never throws: a listing that fails leaves every master to its own
   * read, which is what the pull did before.
   */
  private async listSeriesMasters(calendarId: string, rangeStartTs: number, rangeEndTs: number, wanted: Set<string>): Promise<Map<string, GoogleEventItem>> {
    const found = new Map<string, GoogleEventItem>();
    try {
      let pageToken: string | undefined;
      do {
        const url = new URL(`${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events`);
        url.searchParams.set("singleEvents", "false");
        url.searchParams.set("timeMin", new Date(rangeStartTs).toISOString());
        url.searchParams.set("timeMax", new Date(rangeEndTs).toISOString());
        url.searchParams.set("maxResults", String(GOOGLE_PAGE_SIZE));
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const data = await this.getJson<{ items?: GoogleEventItem[]; nextPageToken?: string }>(url.toString());
        for (const item of data.items ?? []) {
          if (wanted.has(item.id) && item.status !== "cancelled" && (item.recurrence?.length ?? 0) > 0) found.set(item.id, item);
        }
        pageToken = data.nextPageToken;
      } while (pageToken);
    } catch {
      found.clear();
    }
    return found;
  }

  // No `pullEventsDelta` here, and that is a finding about the API rather than
  // a gap (C2/S18).
  //
  // Google's incremental sync runs on `syncToken`, and the reference for
  // `events.list` names `timeMin` and `timeMax` among the parameters that
  // "cannot be specified together with nextSyncToken" — sending them anyway is
  // a 400. Plainva's cache is deliberately a WINDOW (60 days back, 400 ahead),
  // so a token-driven pull would have to drop the window and carry a calendar's
  // entire history, which costs more than the deltas save and changes what the
  // cache holds.
  //
  // Without the method the worker's `supportsDelta` check is false and this
  // provider keeps doing windowed full refreshes — the behaviour it has always
  // had. Should Google ever allow a windowed sync token, the seam is here.

  async listTaskLists(): Promise<PimTaskList[]> {
    const out: PimTaskList[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(`${TASKS_BASE}/users/@me/lists`);
      url.searchParams.set("maxResults", "100");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await this.getJson<{ items?: Array<{ id: string; title?: string }>; nextPageToken?: string }>(url.toString());
      for (const l of data.items ?? []) out.push({ id: l.id, name: l.title ?? l.id });
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  }

  async pullTasks(listId: string): Promise<PullTasksResult> {
    const tasks: PimTask[] = [];
    let pageToken: string | undefined;
    do {
      const url = new URL(`${TASKS_BASE}/lists/${encodeURIComponent(listId)}/tasks`);
      url.searchParams.set("maxResults", "100");
      url.searchParams.set("showCompleted", "true");
      url.searchParams.set("showHidden", "true");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const data = await this.getJson<{ items?: Array<{ id: string; title?: string; notes?: string; due?: string; status?: string; etag?: string; updated?: string; deleted?: boolean; hidden?: boolean; completed?: string; parent?: string; position?: string }>; nextPageToken?: string }>(url.toString());
      for (const t of data.items ?? []) {
        if (t.deleted) continue;
        tasks.push({
          uid: t.id,
          listId,
          title: t.title ?? "",
          notes: t.notes || undefined,
          // Google due is a date-only value transported as midnight datetime.
          due: t.due ? t.due.slice(0, 10) : undefined,
          completed: t.status === "completed",
          etag: t.etag,
          updatedTs: t.updated ? Date.parse(t.updated) || undefined : undefined,
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    return { tasks };
  }

  // ---- write side (stage 3) ----------------------------------------------

  async createEvent(calendarId: string, draft: PimEventCreate): Promise<PimWriteResult> {
    // `sendUpdates=all` makes Google email the invitees — the native invite that
    // Gmail renders as an event (same uid, RSVP syncs back). Only when asked.
    const notify = draft.notifyAttendees ? "?sendUpdates=all" : "";
    const res = await this.request(`${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events${notify}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(googleEventBody(draft)),
    });
    if (!res.ok) throw await pimRequestError("google create event", res);
    const data = (await res.json()) as { id: string; etag?: string };
    return { uid: data.id, etag: data.etag };
  }

  async updateEvent(ref: PimEventRef, draft: PimEventDraft): Promise<{ etag?: string }> {
    const notify = draft.notifyAttendees ? "?sendUpdates=all" : "";
    const res = await this.request(
      `${CAL_BASE}/calendars/${encodeURIComponent(ref.calendarId)}/events/${encodeURIComponent(ref.uid)}${notify}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(ref.etag ? { "If-Match": ref.etag } : {}) },
        // Never sends `recurrence`: a PATCH must not rewrite an existing rule
        // (series edits are "this instance" via the instance id, or the
        // master's non-rule fields via the master id).
        body: JSON.stringify(googleEventBody(draft)),
      }
    );
    if (res.status === 412) throw new PimConflictError();
    if (!res.ok) throw await pimRequestError("google update event", res);
    const data = (await res.json()) as { etag?: string };
    return { etag: data.etag };
  }

  async linkEvent(ref: PimEventRef, links: PimEventLinks): Promise<{ etag?: string }> {
    const res = await this.request(
      `${CAL_BASE}/calendars/${encodeURIComponent(ref.calendarId)}/events/${encodeURIComponent(ref.uid)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(ref.etag ? { "If-Match": ref.etag } : {}) },
        // Private properties only: a PATCH leaves every other field alone.
        body: JSON.stringify(googleLinkProperties(links)),
      }
    );
    if (res.status === 412) throw new PimConflictError();
    if (!res.ok) throw await pimRequestError("google link event", res);
    const data = (await res.json()) as { etag?: string };
    return { etag: data.etag };
  }

  async eventExists(ref: PimEventRef): Promise<boolean> {
    const res = await this.request(`${CAL_BASE}/calendars/${encodeURIComponent(ref.calendarId)}/events/${encodeURIComponent(ref.uid)}`);
    if (res.status === 404 || res.status === 410) return false;
    if (!res.ok) throw await pimRequestError("google read event", res);
    // A deleted event stays readable for a while, marked cancelled.
    const body = (await res.json()) as { status?: string };
    return body.status !== "cancelled";
  }

  /** One read at each event's address (an instance's too). 404, 410 and "cancelled" are Google's word for deleted. */
  async lookUpEvents(calendarId: string, uids: readonly string[]): Promise<EventLookupResult> {
    const out: EventLookupResult = { found: [], gone: [] };
    for (const uid of uids) {
      const res = await this.request(`${CAL_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(uid)}`);
      if (res.status === 404 || res.status === 410) {
        out.gone.push(uid);
        continue;
      }
      if (!res.ok) throw await pimLookupError("google read event", res, await googleThrottled(res));
      const item = (await res.json()) as GoogleEventItem;
      if (item.status === "cancelled") {
        out.gone.push(uid);
        continue;
      }
      const mapped = mapGoogleEvent(item, calendarId);
      if (!mapped || mapped.uid !== uid) continue;
      if (item.recurrence?.length) mapped.recurrence = seriesRule(item.recurrence);
      out.found.push({ uid, events: [mapped] });
    }
    return out;
  }

  async deleteEvent(ref: PimEventRef): Promise<void> {
    const res = await this.request(
      `${CAL_BASE}/calendars/${encodeURIComponent(ref.calendarId)}/events/${encodeURIComponent(ref.uid)}`,
      { method: "DELETE", headers: ref.etag ? { "If-Match": ref.etag } : undefined }
    );
    if (res.status === 412) throw new PimConflictError();
    // Already gone = success (the file sync's not-found-on-delete lesson).
    if (!res.ok && res.status !== 404 && res.status !== 410) throw await pimRequestError("google delete event", res);
  }

  /** RSVP: GET the event, set the own attendee's responseStatus, PATCH the full
   * attendee list back (Google replaces the array on patch). Google notifies the
   * organiser via its own scheduling. */
  async respondToEvent(ref: PimEventRef, response: "accepted" | "declined" | "tentative"): Promise<{ etag?: string } | void> {
    const url = `${CAL_BASE}/calendars/${encodeURIComponent(ref.calendarId)}/events/${encodeURIComponent(ref.uid)}`;
    const ev = await this.getJson<{ attendees?: Array<{ email?: string; self?: boolean; responseStatus?: string }> }>(url);
    const attendees = ev.attendees ?? [];
    if (!attendees.some((a) => a.self)) return; // not an attendee — nothing to RSVP
    const patched = attendees.map((a) => (a.self ? { ...a, responseStatus: response } : a));
    const res = await this.request(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ attendees: patched }),
    });
    if (!res.ok) throw new Error(`google rsvp ${res.status}`);
    // The answer changed the event, and its etag with it (R2): the view holds
    // the new one, or the next delete is refused as "changed elsewhere".
    try {
      return { etag: ((await res.json()) as { etag?: string }).etag };
    } catch {
      return {};
    }
  }

  async createTask(listId: string, draft: PimTaskCreate): Promise<PimWriteResult> {
    const res = await this.request(`${TASKS_BASE}/lists/${encodeURIComponent(listId)}/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(googleTaskBody(draft, false)),
    });
    if (!res.ok) throw await pimRequestError("google create task", res);
    const data = (await res.json()) as { id: string; etag?: string };
    return { uid: data.id, etag: data.etag };
  }

  async updateTask(ref: PimTaskRef, draft: PimTaskDraft): Promise<{ etag?: string }> {
    // Google Tasks does not enforce If-Match — last write wins by design here.
    const res = await this.request(
      `${TASKS_BASE}/lists/${encodeURIComponent(ref.listId)}/tasks/${encodeURIComponent(ref.uid)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(googleTaskBody(draft, true)),
      }
    );
    if (!res.ok) throw await pimRequestError("google update task", res);
    const data = (await res.json()) as { etag?: string };
    return { etag: data.etag };
  }

  async deleteTask(ref: PimTaskRef): Promise<void> {
    // Google Tasks does not enforce If-Match — the same last-write-wins the
    // update path documents.
    const res = await this.request(
      `${TASKS_BASE}/lists/${encodeURIComponent(ref.listId)}/tasks/${encodeURIComponent(ref.uid)}`,
      { method: "DELETE" }
    );
    if (!res.ok && res.status !== 404 && res.status !== 410) throw await pimRequestError("google delete task", res);
  }
}

function withAuth(init: RequestInit | undefined, token: string): RequestInit {
  return { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } };
}

function mapGoogleEvent(item: GoogleEventItem, calendarId: string): PimEvent | null {
  const start = googleTime(item.start);
  const end = googleTime(item.end);
  if (!start || !end) return null;
  const allDay = !!item.start?.date;
  return {
    uid: item.id,
    calendarId,
    title: item.summary ?? "",
    start,
    end,
    allDay,
    location: item.location || undefined,
    description: normalizeDescription(item.description),
    attendees: (item.attendees ?? [])
      .filter((a) => !a.resource)
      .map((a) => a.displayName || a.email || "")
      .filter(Boolean),
    ...googleRsvps(item),
    status: item.status === "tentative" ? "tentative" : item.status === "cancelled" ? "cancelled" : "confirmed",
    etag: item.etag,
    seriesMaster: item.recurringEventId,
    color: item.colorId ? GOOGLE_EVENT_COLORS[item.colorId] : undefined,
    blockOf: item.extendedProperties?.private?.["plainva-block-of"] || undefined,
    blocks: googleBlocks(item.extendedProperties?.private),
    reminders: googleReminders(item.reminders),
    // Google's default is "opaque", and it usually omits the field entirely for
    // ordinary appointments — absence therefore means busy, not unknown.
    busy: item.transparency === "transparent" ? "free" : "busy",
    meetingUrl:
      item.hangoutLink ||
      item.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ||
      undefined,
    // Google Calendar has no categories. Its per-event colour is the closest
    // thing and already travels as `color`.
    ...statusFields(item),
  };
}

/**
 * Google answers in two shapes, and only one of them is the event speaking.
 * `overrides` is what THIS event asks for; `useDefault: true` means it defers to
 * the calendar's own setting, which this call does not carry — so the honest
 * answer is "the event said nothing" rather than a number we would be inventing.
 */
function googleReminders(r: GoogleEventItem["reminders"]): number[] | undefined {
  if (!r) return undefined;
  if (r.overrides) return sortedMinutes(r.overrides.map((o) => o.minutes));
  // No overrides and no deferral: the event genuinely asks for no reminder.
  return r.useDefault ? undefined : [];
}


/** Event write body. All-day sends civil `date`s (end exclusive); switching
 * between all-day and timed must NULL the other field explicitly (Google keeps
 * the stale one otherwise). Location/description always travel so clearing a
 * field in the editor clears it remotely; untouched fields (attendees,
 * reminders …) are preserved by the PATCH semantics. */
function googleEventBody(draft: PimEventDraft): Record<string, unknown> {
  // A recurring event needs a time zone on its start and end — Google answers
  // "400 required: Missing time zone definition for start time" without one,
  // and a blocked copy of a recurring event carries the rule (finding
  // 2026-09-04). Sent for every timed event: harmless with a plain one, and
  // the zone is what the rule's local-time instances are anchored to.
  const timeZone = localTimeZone();
  const time = (t: PimEventDraft["start"]) =>
    draft.allDay && t.date ? { date: t.date, dateTime: null } : { dateTime: new Date(t.ts).toISOString(), date: null, timeZone };
  return {
    summary: draft.title,
    start: time(draft.start),
    end: time(draft.end),
    location: draft.location ?? "",
    // description follows the touched-guard (undefined = untouched = preserved by
    // the PATCH); set = replace with the rendered HTML (Google accepts HTML).
    ...(draft.description !== undefined ? { description: draft.descriptionHtml ?? draft.description } : {}),
    colorId: hexToGoogleColorId(draft.color),
    // A provided list replaces the invitees; undefined leaves them (drag).
    ...(draft.attendees !== undefined ? { attendees: draft.attendees.filter((e) => e.trim()).map((email) => ({ email: email.trim() })) } : {}),
    // undefined leaves the rule, null clears it ([]), an object sets it — so an
    // existing rule CAN now be edited (the drag path leaves recurrence unset).
    ...(draft.recurrence !== undefined ? { recurrence: draft.recurrence ? [`RRULE:${recurrenceToRRule(draft.recurrence)}`] : [] } : {}),
    ...googleLinkProperties(draft),
  };
}

/**
 * The reverse blocker list at Google (K3): one private property per blocker.
 *
 * Not one property holding the list, because Google caps a private property at
 * 1024 characters with its key, and a single blocker in a Microsoft calendar
 * already brings some 300 of them (the calendar id and the event id). A fixed
 * number of slots keeps a write complete in itself: a PATCH merges private
 * properties key by key, so the slots a shorter list no longer fills are sent
 * as `null`, which is how the API removes one.
 */
export const GOOGLE_BLOCK_SLOTS = 12;
const googleBlockSlot = (index: number): string => `plainva-block-${index}`;

function googleBlocks(properties: Record<string, string> | undefined): PimBlockRef[] | undefined {
  if (!properties) return undefined;
  const refs: PimBlockRef[] = [];
  for (let index = 0; index < GOOGLE_BLOCK_SLOTS; index++) {
    const ref = decodeBlockRef(properties[googleBlockSlot(index)]);
    if (ref) refs.push(ref);
  }
  return refs.length > 0 ? uniqueBlockRefs(refs) : undefined;
}

/** `blockOf` and `blocks` of a draft as private properties; nothing when the draft sets neither. */
function googleLinkProperties(draft: PimEventLinks): Record<string, unknown> {
  const properties: Record<string, string | null> = {};
  // `null` detaches a blocker; an absent key leaves the link alone.
  if (draft.blockOf !== undefined) properties["plainva-block-of"] = draft.blockOf || null;
  if (draft.blocks !== undefined) {
    const refs = uniqueBlockRefs(draft.blocks).slice(0, GOOGLE_BLOCK_SLOTS);
    for (let index = 0; index < GOOGLE_BLOCK_SLOTS; index++) {
      properties[googleBlockSlot(index)] = index < refs.length ? encodeBlockRef(refs[index]) : null;
    }
  }
  return Object.keys(properties).length > 0 ? { extendedProperties: { private: properties } } : {};
}

/** The device's IANA zone; UTC where the runtime cannot say (headless tests). */
function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Task body. Google due is date-only (midnight UTC transport); un-completing
 * must clear the `completed` stamp alongside the status flip. */
function googleTaskBody(draft: PimTaskDraft, isPatch: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    title: draft.title,
    status: draft.completed ? "completed" : "needsAction",
  };
  if (draft.notes !== undefined) body.notes = draft.notes;
  // Google keeps days only; a note may carry a time (the reconciler compares by day).
  if (draft.due) body.due = `${draft.due.slice(0, 10)}T00:00:00.000Z`;
  else if (isPatch) body.due = null;
  if (isPatch && !draft.completed) body.completed = null;
  return body;
}

function googleTime(t: { date?: string; dateTime?: string } | undefined): PimEvent["start"] | null {
  if (!t) return null;
  if (t.dateTime) {
    const ts = Date.parse(t.dateTime);
    return Number.isFinite(ts) ? { ts } : null;
  }
  if (t.date) {
    const ts = Date.parse(`${t.date}T00:00:00Z`);
    return Number.isFinite(ts) ? { ts, date: t.date } : null;
  }
  return null;
}

/** A master's rule line from Google's `recurrence` list (RRULE, EXRULE, RDATE, EXDATE lines), or a bare "RRULE". */
function seriesRule(recurrence: string[] | undefined): string {
  return (recurrence ?? []).find((r) => r.toUpperCase().startsWith("RRULE")) ?? "RRULE";
}
