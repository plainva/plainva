import { firstAngleValue } from "@plainva/core";
import { parseAddressList } from "./addressList";
import { inGraphMailboxSlot, refreshOneDriveAccessToken, SignInLookupError } from "@plainva/core";
import { graphCall } from "./graphCall";
import { GRAPH_MAIL_SCOPES } from "../lib/oauthScopes";
import { mailIdentity } from "../lib/accountProfile";
export { GRAPH_MAIL_SCOPES } from "../lib/oauthScopes";
import type { MailAccountConfig } from "./mailAccounts";
import { getMailRefreshToken, listMailAccounts, saveMailRefreshToken } from "./mailAccounts";
import { mailHttp } from "./transport";
import type { AttachmentFetchResult, MailboxInfo, MailEnvelope, MailEnvelopePage, MailListBelow, MailMessage, MailAddress, MailAttachmentInfo, MailFolderRole } from "./types";
import type { MailAttachment } from "./mailOut";
import { logSignInVerdict, NO_STORED_SIGN_IN } from "../lib/authErrors";
import { buildGraphRules, isPlainvaRule, type GraphMessageRule } from "./graphRules";
import type { MailRule } from "./rules";
import type { SkipReason } from "./sieveRules";

/**
 * Microsoft Graph mail backend (direct login, no app password / IMAP / SMTP).
 * Reuses the OneDrive PKCE cores and the OAuth loopback listener 1:1 — only the
 * SCOPES differ (delegated Mail.ReadWrite + Mail.Send on the SAME central Entra
 * app as the OneDrive sync). Everything runs over plain HTTP through the
 * injected MailHttp ports, so this file is platform-neutral: the desktop
 * passes the Tauri http plugin, mobile the native bridge. Message ids are
 * opaque Graph strings; folders
 * are addressed by their displayName (mapped to the Graph id per account) OR by
 * a role name, which resolves to Graph's language-independent well-known folder.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";

/* The consent flow itself is shell-specific (desktop: loopback listener,
   mobile: custom-scheme redirect) and therefore NOT here — see
   `apps/desktop/src/services/mail/graphMailAuth.ts`. */

// ---- Per-account runtime (token cache + folder id map) -------------------

interface GraphMailRuntime {
  getAccessToken(force?: boolean): Promise<string>;
  /** Cached displayName -> Graph folder id (populated by listFolders). */
  folderIds: Map<string, string>;
  /** Cached Graph folder id -> special-use role (well-known lookup). */
  roleByFolderId?: Map<string, MailFolderRole>;
  /** The key of the mailbox this runtime reads in the shared gate (`gateKeyFor`). */
  gateKey: string;
}

const runtimes = new Map<string, Promise<GraphMailRuntime>>();
const runtimeKey = (vaultPath: string, accountId: string) => JSON.stringify([vaultPath, accountId]);

/** Access-token provider with single-flight refresh + rotated-token persistence
 * (mirrors buildPimAuthProvider — Microsoft rotates the refresh token). */
/**
 * Set by the shell (cloud accounts stage B): resolves the account broker's
 * access-token provider for ONE mailbox of a vault, or undefined when that
 * mailbox still holds its own refresh token. Injected rather than imported,
 * because the broker wiring is platform code and this module is not.
 *
 * Both arguments are the question. A resolver that answers for the vault alone
 * hands every mailbox the sign-in of whichever account it finds first — which
 * is what both shells registered until 2026-10-12.
 */
export type MailTokenResolver = (
  vaultPath: string,
  accountId: string,
) => Promise<((force: boolean) => Promise<string>) | undefined>;
let mailTokenResolver: MailTokenResolver | null = null;
export function setMailTokenResolver(resolver: MailTokenResolver | null): void {
  mailTokenResolver = resolver;
}

/**
 * Optional companion to the resolver: one sentence on WHY it came back empty,
 * for the error a person reads (finding 2026-07-30). Without it the message
 * still names the situation, just not which sign-in was looked for. It is
 * asked for the mailbox the resolver was asked for — the sentence is about
 * that mailbox's account, not about whichever one the vault holds first
 * (finding 2026-10-12).
 */
export type MailLookupNote = (vaultPath: string, accountId: string) => Promise<string>;
let mailLookupNote: MailLookupNote | null = null;
export function setMailLookupNote(note: MailLookupNote | null): void {
  mailLookupNote = note;
}

function buildRuntime(
  vaultPath: string,
  account: MailAccountConfig,
  initialRefreshToken: string,
  viaBroker?: (force: boolean) => Promise<string>
): GraphMailRuntime {
  const clientId = account.clientId ?? "";
  let accessToken: string | null = null;
  let expiresAt = 0;
  let currentRefreshToken = initialRefreshToken;
  let inFlight: Promise<string> | null = null;

  const refresh = async (): Promise<string> => {
    const res = await refreshOneDriveAccessToken({ clientId, refreshToken: currentRefreshToken, scope: GRAPH_MAIL_SCOPES }, mailHttp().token);
    // A storage failure must remain a failure on the next request too.
    // Cache neither half of the new credential until its write has completed.
    if (res.refreshToken && res.refreshToken !== currentRefreshToken) {
      await saveMailRefreshToken(vaultPath, account.id, res.refreshToken);
      currentRefreshToken = res.refreshToken;
    }
    accessToken = res.accessToken;
    expiresAt = Date.now() + Math.max(60, (res.expiresIn ?? 3600) - 60) * 1000;
    return accessToken;
  };

  return {
    folderIds: new Map(),
    gateKey: gateKeyFor(account),
    async getAccessToken(force?: boolean): Promise<string> {
      // The broker caches and single-flights across every service of the
      // account, so nothing is cached a second time here.
      if (viaBroker) return viaBroker(force ?? false);
      if (!force && accessToken && Date.now() < expiresAt) return accessToken;
      if (!inFlight) inFlight = refresh().finally(() => { inFlight = null; });
      return inFlight;
    },
  };
}

async function runtimeFor(vaultPath: string, account: MailAccountConfig): Promise<GraphMailRuntime> {
  const key = runtimeKey(vaultPath, account.id);
  const existing = runtimes.get(key);
  if (existing) return existing;
  const pending = (async () => {
    const refreshToken = await getMailRefreshToken(vaultPath, account.id).catch((error: unknown) => { throw new SignInLookupError(error); });
    // A broker-backed account carries no mail-side refresh token by design.
    // A lookup that failed is no answer (finding 2026-12-18): with a sign-in
    // of its own the mailbox goes on with it, as before; without one the
    // failure is said as what it is, never as "no stored sign-in".
    const viaBroker = mailTokenResolver
      ? await mailTokenResolver(vaultPath, account.id).catch((error: unknown) => {
          if (refreshToken) return undefined;
          throw new SignInLookupError(error);
        })
      : undefined;
    if (!refreshToken && !viaBroker) {
      // Distinguish a never-connected mailbox from one whose per-service
      // credential was cleared but whose account sign-in cannot be read.
      const why = mailLookupNote ? await mailLookupNote(vaultPath, account.id).catch(() => "") : "";
      throw new Error(`${NO_STORED_SIGN_IN}: this mailbox has no stored sign-in${why ? ` — ${why}` : "."}`);
    }
    return buildRuntime(vaultPath, account, refreshToken ?? "", viaBroker);
  })();
  runtimes.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    if (runtimes.get(key) === pending) runtimes.delete(key);
    logSignInVerdict("mail graph", error);
    throw error;
  }
}

/**
 * The access token for one mailbox, resolved the way this window resolves it.
 *
 * Exported for the owner window's `mail-token` bus handler (multi-window,
 * finding 2026-08-23): an auxiliary window may READ and WRITE a mailbox — IMAP
 * is built for several clients — but it must never refresh an OAuth token,
 * because Microsoft ROTATES the refresh token and two windows refreshing at
 * once destroy the one that works. So the aux side asks here instead, and the
 * owner stays the single refresher for the whole account.
 */
export async function mailAccessTokenFor(vaultPath: string, accountId: string, force = false): Promise<string> {
  const account = (await listMailAccounts(vaultPath)).find((a) => a.id === accountId);
  if (!account) throw new Error(`no mail account ${accountId} in this vault`);
  if (account.kind === "gmail") {
    const provider = await mailTokenResolver?.(vaultPath, accountId);
    if (!provider) throw new Error(`${NO_STORED_SIGN_IN}: this Gmail account needs sign-in on this device`);
    return provider(force);
  }
  const rt = await runtimeFor(vaultPath, account);
  return rt.getAccessToken(force);
}

/** Drops the cached runtime (token + folder map) when an account is removed. */
export function forgetGraphMailRuntime(vaultPath: string, accountId: string): void {
  runtimes.delete(runtimeKey(vaultPath, accountId));
}

/**
 * Drops every cached runtime. A runtime resolves its token SOURCE once, when it
 * is built — per-service slot or account broker — so an account that gains a
 * shared sign-in after the fact would otherwise keep refreshing the per-service
 * slot the migration blanked (finding 2026-07-30).
 */
export function forgetAllGraphMailRuntimes(): void {
  runtimes.clear();
}

// ---- Request helper (JSON, 401 retry, throttling) ------------------------

/**
 * Graph enforces a MailboxConcurrency limit and answers 429
 * "ApplicationThrottled" when a client exceeds it. A screen that opens folders
 * and messages at once trips that easily, so requests pass through a small
 * gate AND back off when Graph asks them to. Reported from a device on
 * 2026-07-26; the desktop had the same exposure and inherits the fix.
 *
 * The limit is Microsoft's per app AND MAILBOX: "4 concurrent requests" for
 * the Outlook resources (Microsoft Graph throttling limits, "Outlook service
 * limits": <https://learn.microsoft.com/graph/throttling-limits#outlook-service-limits>).
 * So the gate is one per mailbox, not one for the whole app: a second mailbox
 * never waited for the first's folder list before (plan `mail-abruf`,
 * 2026-12-18). It holds every mail request to Graph (JSON, the raw .eml and
 * the upload's chunks and cancel), served in the order they wait. A request
 * met by a 429 waits it out in its slot (`graphCall.ts`; why, in
 * `graphMailboxGate.ts`). The calendar of the same account does NOT pass
 * through it yet: `GraphPimTarget` keeps its own four slots, so one mailbox
 * can still see eight requests at once. Joining them needs a key the calendar
 * account knows too (follow-up `graph-sperre-kalender`).
 */

/** The mailbox's key in the gate: the one rule for a mailbox's identity
 *  (`mailIdentity`), so two vaults (or two runtimes) reading the same mailbox
 *  share the limit the mailbox has; an account without an address has its own. */
function gateKeyFor(account: MailAccountConfig): string {
  return account.user.trim() ? mailIdentity(account) : `id:${account.id}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function graphJson<T>(rt: GraphMailRuntime, method: string, path: string, body?: unknown): Promise<T> {
  return graphCall(
    mailHttp().api,
    rt,
    `${GRAPH}${path}`,
    (token) => ({
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(path.includes("$search") || path.includes("$count") ? { ConsistencyLevel: "eventual" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    async (res) => {
      if (!res.ok) throw new Error(`Graph mail ${method} ${path} failed: ${res.status} ${await res.text().catch(() => "")}`.trim());
      if (res.status === 204) return undefined as T;
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
  );
}

// ---- Folder id resolution ------------------------------------------------

/**
 * Graph's WELL-KNOWN folder names are valid folder identifiers on their own
 * (`/me/mailFolders/inbox/messages`) and — unlike displayName — language
 * independent. A German mailbox calls the inbox "Posteingang", so resolving
 * the app's IMAP-flavored role names by display name could never work
 * (maintainer finding 2026-07-20: "Graph mail folder not found: INBOX").
 * Everything that is a role name resolves to the well-known name WITHOUT a
 * request; real folder names still go through the display-name lookup.
 */
const WELL_KNOWN_BY_ROLE: Record<MailFolderRole, string> = {
  inbox: "inbox",
  drafts: "drafts",
  sent: "sentitems",
  trash: "deleteditems",
  junk: "junkemail",
  archive: "archive",
};

/** Role of an app-side mailbox name, for the well-known shortcut above. */
function roleOfName(name: string): MailFolderRole | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  if (n === "inbox") return "inbox";
  if (n === "drafts" || n === "draft") return "drafts";
  if (n === "sent" || n === "sentitems" || n === "sent items") return "sent";
  if (n === "trash" || n === "deleteditems" || n === "deleted items") return "trash";
  if (n === "junk" || n === "spam" || n === "junkemail") return "junk";
  if (n === "archive") return "archive";
  return null;
}

async function resolveFolderId(rt: GraphMailRuntime, displayName: string): Promise<string> {
  if (rt.folderIds.has(displayName)) return rt.folderIds.get(displayName) as string;
  const role = roleOfName(displayName);
  if (role) return WELL_KNOWN_BY_ROLE[role]; // usable as-is, no lookup needed
  await listFoldersInternal(rt); // populate the map
  const id = rt.folderIds.get(displayName);
  if (!id) throw new Error(`Graph mail folder not found: ${displayName}`);
  return id;
}

interface GraphFolder {
  id: string;
  displayName: string;
}

interface GraphFolderRaw extends GraphFolder {
  childFolderCount?: number;
}

/** Follows @odata.nextLink to collect every page (Graph caps a page at ~100;
 * a mailbox with more folders would otherwise silently lose the rest). */
async function graphCollect(rt: GraphMailRuntime, firstPath: string): Promise<GraphFolderRaw[]> {
  const out: GraphFolderRaw[] = [];
  let path: string | null = firstPath;
  while (path) {
    const page: { value?: GraphFolderRaw[]; "@odata.nextLink"?: string } = await graphJson(rt, "GET", path);
    out.push(...(page.value ?? []));
    const next = page["@odata.nextLink"];
    // The nextLink is an absolute URL; graphJson prefixes GRAPH, so strip it.
    path = next ? next.replace(GRAPH, "") : null;
  }
  return out;
}

async function listFoldersInternal(rt: GraphMailRuntime): Promise<GraphFolder[]> {
  const select = "$select=id,displayName,childFolderCount&$top=100";
  const roots = await graphCollect(rt, `/me/mailFolders?${select}`);
  // Descend into child folders (Graph's top-level list omits them) so a nested
  // "Projekte/Kunde A" is reachable. Bounded breadth-first; the label shows the
  // last segment, the full path stays the folder identity.
  const all: GraphFolder[] = [];
  let frontier: { folder: GraphFolderRaw; path: string }[] = roots.map((f) => ({ folder: f, path: f.displayName }));
  let depth = 0;
  while (frontier.length && depth < 6) {
    // The children of one level are asked for together (the gate keeps them
    // within the mailbox's limit) and taken in the order of their parents, so
    // the list is the one the folder-by-folder walk built (plan `mail-abruf`):
    // one wait per LEVEL instead of one per folder with children.
    const children = await Promise.all(
      frontier.map(({ folder }) =>
        folder.childFolderCount && folder.childFolderCount > 0
          ? graphCollect(rt, `/me/mailFolders/${folder.id}/childFolders?${select}`)
          : Promise.resolve<GraphFolderRaw[]>([])
      )
    );
    const next: typeof frontier = [];
    frontier.forEach(({ folder, path }, i) => {
      all.push({ id: folder.id, displayName: path });
      for (const kid of children[i]) next.push({ folder: kid, path: `${path}/${kid.displayName}` });
    });
    frontier = next;
    depth++;
  }
  rt.folderIds.clear();
  for (const f of all) rt.folderIds.set(f.displayName, f.id);
  return all;
}

/**
 * Maps the well-known folders to their (localized) ids so the UI can label
 * roles without guessing names. One cheap request per role, all in parallel,
 * cached per runtime; a missing folder is simply skipped.
 */
async function wellKnownRoles(rt: GraphMailRuntime): Promise<Map<string, MailFolderRole>> {
  if (rt.roleByFolderId) return rt.roleByFolderId;
  const roles = Object.keys(WELL_KNOWN_BY_ROLE) as MailFolderRole[];
  const found = new Map<string, MailFolderRole>();
  await Promise.all(
    roles.map(async (role) => {
      try {
        const f = await graphJson<{ id?: string }>(rt, "GET", `/me/mailFolders/${WELL_KNOWN_BY_ROLE[role]}?$select=id`);
        if (f?.id) found.set(f.id, role);
      } catch {
        /* a mailbox without this special folder is fine */
      }
    })
  );
  rt.roleByFolderId = found;
  return found;
}

// ---- Public backend (matches the mailClient function shapes) -------------

export async function graphListFolders(vaultPath: string, account: MailAccountConfig): Promise<MailboxInfo[]> {
  const rt = await runtimeFor(vaultPath, account);
  const [folders, roles] = await Promise.all([listFoldersInternal(rt), wellKnownRoles(rt)]);
  // Graph nests folders with "/" (via displayName paths); state it so the UI
  // splits labels at that separator instead of guessing "." vs "/".
  return folders.map((f) => ({ name: f.displayName, role: roles.get(f.id), delimiter: "/" }));
}

/**
 * One attachment's bytes, base64 (mail feinplan G3). The index is the position
 * in the list `graphFetchMessage` reported, so the reader can name what it is
 * asking for without carrying Graph's opaque attachment ids around.
 */
export async function graphFetchAttachment(
  vaultPath: string,
  account: MailAccountConfig,
  _mailbox: string,
  id: string,
  index: number
): Promise<string> {
  const rt = await runtimeFor(vaultPath, account);
  const list = await graphJson<{ value?: Array<{ id?: string; contentBytes?: string }> }>(
    rt,
    "GET",
    `/me/messages/${encodeURIComponent(id)}/attachments?$select=id`
  );
  const item = (list.value ?? [])[index];
  if (!item?.id) throw new Error("attachment not found");
  const full = await graphJson<{ contentBytes?: string }>(
    rt,
    "GET",
    `/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(item.id)}`
  );
  if (!full.contentBytes) throw new Error("this attachment has no downloadable content");
  return full.contentBytes;
}

/** A Graph attachment that is not a file: an attached Outlook item (a mail, an
 *  event, a contact) or a link to a file in the cloud. Neither has bytes. */
function isNotAFile(odataType: string | undefined): boolean {
  return !!odataType && !/fileAttachment$/i.test(odataType);
}

/**
 * The attachments of ONE message the caller names (plan "Weiterleiten", A4).
 *
 * `graphFetchAttachment` lists the attachments again for every file it is
 * asked for — two requests per file. Here the list is read once and each file
 * is one request; they pass through the same gate as everything else, so a
 * mail with ten files does not trip the mailbox's concurrency limit.
 *
 * One entry per index, in the order asked. A file that fails is `failed` and
 * the others still come; an attachment that is not a file answers `notAFile`
 * instead of an error, because asking again would not change it. Only a list
 * that cannot be read rejects the call.
 */
export async function graphFetchAttachments(
  vaultPath: string,
  account: MailAccountConfig,
  _mailbox: string,
  id: string,
  indexes: readonly number[]
): Promise<AttachmentFetchResult[]> {
  const rt = await runtimeFor(vaultPath, account);
  const base = `/me/messages/${encodeURIComponent(id)}/attachments`;
  const list = await graphJson<{ value?: Array<{ id?: string; "@odata.type"?: string }> }>(rt, "GET", `${base}?$select=id`);
  const items = list.value ?? [];
  return Promise.all(
    indexes.map(async (index): Promise<AttachmentFetchResult> => {
      const item = items[index];
      if (!item?.id) return { index, failure: "missing" };
      if (isNotAFile(item["@odata.type"])) return { index, failure: "notAFile" };
      try {
        const full = await graphJson<{ contentBytes?: string | null; "@odata.type"?: string }>(
          rt,
          "GET",
          `${base}/${encodeURIComponent(item.id)}`
        );
        // An empty file is a file: only the absence of the field says "not one".
        if (typeof full.contentBytes !== "string") return { index, failure: "notAFile" };
        return { index, contentBase64: full.contentBytes };
      } catch (e) {
        return { index, failure: "failed", detail: e instanceof Error ? e.message : String(e) };
      }
    })
  );
}

/** The account's primary address (Graph /me) for the display label; also a
 * cheap validation call after connecting (a login that cannot read /me is a
 * failed login). */
export async function graphMailAddress(vaultPath: string, account: MailAccountConfig): Promise<string> {
  const rt = await runtimeFor(vaultPath, account);
  const me = await graphJson<{ userPrincipalName?: string; mail?: string; displayName?: string }>(
    rt,
    "GET",
    "/me?$select=userPrincipalName,mail,displayName"
  );
  return me.mail || me.userPrincipalName || me.displayName || "Microsoft";
}

interface GraphMessageEnvelope {
  hasAttachments?: boolean;
  id: string;
  subject?: string;
  from?: { emailAddress?: { name?: string; address?: string } };
  receivedDateTime?: string;
  isRead?: boolean;
  flag?: { flagStatus?: string };
  /** Graph's own one-line summary of the body - free of charge in the same
   *  request, which is what makes the mobile list's third line cheap (B3). */
  bodyPreview?: string;
  /**
   * Graph's own conversation grouping (findings P9.1). Free in the same request
   * and better than anything we could reconstruct: Exchange has already decided
   * what belongs together, including replies whose References header a client
   * dropped. IMAP has no equivalent, hence the RFC chain there.
   */
  conversationId?: string;
}

/**
 * Graph's recipients as mailboxes (`MailMessage.fromList`): the name apart from the address, as Graph gives them;
 * one without an address is left out, a name that only repeats the address is none. Pure.
 */
export function graphMailboxes(list: ReadonlyArray<{ emailAddress?: { name?: string; address?: string } } | undefined>): MailAddress[] {
  const out: MailAddress[] = [];
  for (const entry of list) {
    const address = (entry?.emailAddress?.address ?? "").trim();
    if (!address) continue;
    const name = (entry?.emailAddress?.name ?? "").trim();
    out.push(name && name !== address ? { name, address } : { address });
  }
  return out;
}

function addressLabel(who: GraphMessageEnvelope["from"]): string {
  const ea = who?.emailAddress;
  if (!ea) return "";
  const addr = ea.address ?? "";
  const name = ea.name && ea.name !== addr ? ea.name : "";
  return name ? `${name} <${addr}>` : addr;
}

/**
 * The pages of a Graph folder list (plan `mail-abruf-nachzug-2`, B-1; nothing of
 * this is checked against a real Graph mailbox yet).
 *
 * The newest page (`offset` 0, the first read and every read again up to
 * `REREAD_MAX_ROWS`) is asked for as before. "Load more" used to ask for the
 * next page by `$skip`: a message deleted or moved on another device between
 * two pages moved every later one up by one, and the first of the next page was
 * never shown. Now it asks below the date of the last row shown:
 *
 *   `$filter=receivedDateTime lt <the second after>&$orderby=receivedDateTime desc`
 *
 * Every message of that second or older comes, the rows of that second already
 * shown among them; `unseenRows` in the shells drops those. So `$top` is the
 * page plus the rows of that second on screen (`sameDate`): the page holds a full
 * page of new rows wherever the folder has them, in whatever order Graph puts
 * messages of one second — a full page of rows already shown is never taken
 * for the end. Over `GRAPH_TOP_MAX` (a thousand messages of one second) it asks
 * for one page within that second by `$skip`, the old way inside one second.
 * The list ends only where an answer was short and named no link to more
 * (`end`); a count that falls short never takes "Load more" (`totalAfterMore`).
 *
 * Where Graph refuses the form (400, 422 or 501, never a throttling or a server
 * error), the same page is asked for by `$skip`, and that mailbox stays on the
 * old way for the session (`pagesBySkipOnly`); the user sees no new error.
 * Search (`$search`, one page) and the flagged list (one page) never paged by
 * `$skip` and stay as they are; the menu "View" filters the rows on screen and
 * pages through this list. Every folder, drafts and sent among them, is listed
 * by `receivedDateTime`, as before.
 *
 * A short answer that names an `@odata.nextLink` is followed (up to
 * `NEXT_LINKS_MAX` links, only to Graph itself) until the page is full.
 */
export async function graphListEnvelopes(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  offset: number,
  limit: number,
  below?: MailListBelow
): Promise<MailEnvelopePage> {
  const rt = await runtimeFor(vaultPath, account);
  const folderId = await resolveFolderId(rt, mailbox);
  const messagesOf = `/me/mailFolders/${encodeURIComponent(folderId)}/messages?${ENVELOPE_SELECT}`;
  // The folder carries its own unread count (no need to page every message);
  // asked for alongside the page, not after it (plan `mail-abruf`).
  const unread = graphJson<{ unreadItemCount?: number }>(rt, "GET", `/me/mailFolders/${encodeURIComponent(folderId)}?$select=unreadItemCount`);
  // A rejection of the count is said by the page's own request; this one must not stay unhandled meanwhile.
  unread.catch(() => undefined);
  const bySkip = () => envelopeRequest(rt, `${messagesOf}&$orderby=receivedDateTime desc&$top=${limit}&$skip=${offset}&$count=true`, limit);
  let page: EnvelopeRequest;
  let total: (got: EnvelopeRequest) => number = (got) => got.count ?? got.value.length + offset;
  if (below && offset > 0 && below.dateTs > 0 && below.sameDate >= 1 && !pagesBySkipOnly.has(rt)) {
    const within = limit + below.sameDate <= GRAPH_TOP_MAX;
    const top = within ? limit + below.sameDate : limit;
    const q = `${messagesOf}&$filter=receivedDateTime lt ${graphDateLiteral(secondAfter(below.dateTs))}&$orderby=receivedDateTime desc&$top=${top}${within ? "" : `&$skip=${below.sameDate}`}&$count=true`;
    try {
      page = await envelopeRequest(rt, q, top);
      // Counted is every message of that date or older; the rows above it are on screen.
      total = (got) => (got.count === undefined ? below.shown + got.value.length : below.shown - below.sameDate + got.count);
    } catch (error) {
      if (!graphRefusedForm(error)) throw error;
      pagesBySkipOnly.add(rt);
      page = await bySkip();
    }
  } else {
    page = await bySkip();
  }
  const folder = await unread;
  const messages = page.value.map(envelopeOf);
  return { total: total(page), unseen: folder.unreadItemCount ?? 0, messages, ...(below && page.ended ? { end: true } : {}) };
}

/** The most messages Graph returns for one `$top`. */
export const GRAPH_TOP_MAX = 1000;
/** The most `@odata.nextLink`s one page follows. */
const NEXT_LINKS_MAX = 20;
const ENVELOPE_SELECT = "$select=id,subject,from,receivedDateTime,isRead,flag,bodyPreview,conversationId,hasAttachments";

/** Mailboxes (a runtime is one account in one vault, for the session) whose Graph refused a page by date. */
const pagesBySkipOnly = new WeakSet<GraphMailRuntime>();

/** A date as an OData DateTimeOffset literal, as Graph writes `receivedDateTime` (whole seconds, UTC). */
export function graphDateLiteral(ts: number): string {
  return new Date(ts).toISOString().replace(/\.000Z$/, "Z");
}

/**
 * The start of the second after the one `ts` falls in. The page asks for
 * everything before it (`lt`), never for everything up to `ts` (`le`): where
 * Graph stores the time finer than the second it writes, `le` would leave out
 * the unseen mail of that second stored after it (review
 * `mail-abruf-nachzug-2-1`, F-D). `sameDate` counts the rows of that second.
 */
export function secondAfter(ts: number): number {
  return Math.floor(ts / 1000) * 1000 + 1000;
}

/**
 * Whether Graph refused the form of a request (not a throttling, not a server
 * error): its status 400, 422 or 501 ("not implemented" names the form too).
 */
export function graphRefusedForm(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  // `graphJson`'s words: "Graph mail GET <path> failed: <status> <body>"; a path has no " failed: " of its own.
  const at = text.startsWith("Graph mail GET /") ? text.indexOf(" failed: ") : -1;
  if (at < 0) return false;
  const status = text.slice(at + 9, at + 13);
  return /^(400|422|501)(\s|$)/.test(status);
}

interface EnvelopeRequest {
  value: GraphMessageEnvelope[];
  count?: number;
  /** Fewer messages than asked for, and no link to more: nothing lies beyond these. */
  ended: boolean;
}

/**
 * One page of envelopes, following `@odata.nextLink` while it is short of
 * `want`. A message comes once over the whole chain: Graph builds the link by
 * `$skip`, so a change of the folder meanwhile can hand a row of one answer
 * back in the next (review `mail-abruf-nachzug-2-1`, H3).
 */
async function envelopeRequest(rt: GraphMailRuntime, first: string, want: number): Promise<EnvelopeRequest> {
  const value: GraphMessageEnvelope[] = [];
  const taken = new Set<string>();
  let count: number | undefined;
  // What Graph handed over, a row handed back again among it: the chain is short only where this is.
  let handed = 0;
  let path = first;
  for (let links = 0; ; links++) {
    const page = await graphJson<{ value?: GraphMessageEnvelope[]; "@odata.count"?: number; "@odata.nextLink"?: string }>(rt, "GET", path);
    if (count === undefined && typeof page["@odata.count"] === "number") count = page["@odata.count"];
    handed += page.value?.length ?? 0;
    for (const m of page.value ?? []) {
      if (taken.has(m.id)) continue;
      taken.add(m.id);
      value.push(m);
    }
    const next = page["@odata.nextLink"];
    if (value.length >= want) return { value: value.slice(0, want), count, ended: false };
    // The link is an absolute URL; only one to Graph itself is followed (graphJson sends the token with it).
    // No link: the end only where Graph handed over fewer than asked for, never because a repeat was dropped.
    if (!next) return { value, count, ended: handed < want };
    if (links >= NEXT_LINKS_MAX || !next.startsWith(`${GRAPH}/`)) return { value, count, ended: false };
    path = next.slice(GRAPH.length);
  }
}

function envelopeOf(m: GraphMessageEnvelope): MailEnvelope {
  return {
    id: m.id,
    subject: m.subject ?? "",
    from: addressLabel(m.from),
    dateTs: m.receivedDateTime ? Date.parse(m.receivedDateTime) : 0,
    seen: m.isRead === true,
    flagged: m.flag?.flagStatus === "flagged",
    preview: (m.bodyPreview ?? "").replace(/\s+/g, " ").trim(),
    threadId: m.conversationId ?? undefined,
    hasAttachments: m.hasAttachments,
  };
}

interface GraphMessageFull {
  id: string;
  subject?: string;
  from?: GraphMessageEnvelope["from"];
  toRecipients?: Array<{ emailAddress?: { name?: string; address?: string } }>;
  replyTo?: Array<{ emailAddress?: { name?: string; address?: string } }>;
  receivedDateTime?: string;
  body?: { contentType?: string; content?: string };
  hasAttachments?: boolean;
  internetMessageId?: string;
  internetMessageHeaders?: Array<{ name?: string; value?: string }>;
}

/** One header of a Graph message by name, case-insensitively. */
function headerValue(m: { internetMessageHeaders?: Array<{ name?: string; value?: string }> }, name: string): string | undefined {
  const hit = (m.internetMessageHeaders ?? []).find((h) => (h.name ?? "").toLowerCase() === name.toLowerCase());
  const v = (hit?.value ?? "").trim();
  return v || undefined;
}

export async function graphFetchMessage(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string): Promise<MailMessage> {
  const rt = await runtimeFor(vaultPath, account);
  const m = await graphJson<GraphMessageFull>(
    rt,
    "GET",
    `/me/messages/${encodeURIComponent(id)}?$select=id,subject,from,toRecipients,replyTo,receivedDateTime,body,hasAttachments,internetMessageId,internetMessageHeaders`
  );
  const isHtml = (m.body?.contentType ?? "").toLowerCase() === "html";
  const content = m.body?.content ?? "";
  let attachments: MailAttachmentInfo[] = [];
  if (m.hasAttachments) {
    const list = await graphJson<{ value: Array<{ name?: string; contentType?: string; size?: number }> }>(
      rt,
      "GET",
      `/me/messages/${encodeURIComponent(id)}/attachments?$select=id,name,contentType,size`
    );
    attachments = (list.value ?? []).map((a, i) => ({ index: i, name: a.name ?? `attachment-${i}`, mime: a.contentType ?? "application/octet-stream", size: a.size ?? 0 }));
  }
  const to = (m.toRecipients ?? []).map((r) => addressLabel({ emailAddress: r.emailAddress })).filter(Boolean).join(", ");
  return {
    id: m.id,
    subject: m.subject ?? "",
    from: addressLabel(m.from),
    to,
    // What a reply goes to: Graph's own fields, never the shown text above (it carries a name unquoted).
    fromList: graphMailboxes(m.from ? [m.from] : []),
    toList: graphMailboxes(m.toRecipients ?? []),
    dateTs: m.receivedDateTime ? Date.parse(m.receivedDateTime) : 0,
    text: isHtml ? null : content,
    html: isHtml ? content : null,
    attachments,
    providerMessageId: m.internetMessageId,
    // Graph does not surface the list headers as fields; they come from
    // `internetMessageHeaders`, which has to be asked for by name (S23).
    listUnsubscribe: headerValue(m, "List-Unsubscribe"),
    listUnsubscribePost: headerValue(m, "List-Unsubscribe-Post"),
    // Where a reply goes, where the mail names it: Graph's own mailboxes, as `fromList`.
    ...(m.replyTo?.length ? { replyToList: graphMailboxes(m.replyTo) } : {}),
  };
}

/** Raw MIME (.eml) of a message, base64 — the "+ .eml beilegen" capture. */
export async function graphFetchRaw(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string): Promise<string> {
  const rt = await runtimeFor(vaultPath, account);
  // Through the mailbox's gate like every other mail request (it went around
  // it before, and without the 401 and 429 handling).
  const buf = await graphCall(
    mailHttp().api,
    rt,
    `${GRAPH}/me/messages/${encodeURIComponent(id)}/$value`,
    (token) => ({ headers: { Authorization: `Bearer ${token}` } }),
    async (res) => {
      if (!res.ok) throw new Error(`Graph mail raw fetch failed: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    }
  );
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function graphSetSeen(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string, seen: boolean): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  await graphJson(rt, "PATCH", `/me/messages/${encodeURIComponent(id)}`, { isRead: seen });
}

export async function graphSetFlagged(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string, flagged: boolean): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  await graphJson(rt, "PATCH", `/me/messages/${encodeURIComponent(id)}`, {
    flag: { flagStatus: flagged ? "flagged" : "notFlagged" },
  });
}

export async function graphDeleteMessage(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  await graphJson(rt, "DELETE", `/me/messages/${encodeURIComponent(id)}`);
}

export async function graphMove(vaultPath: string, account: MailAccountConfig, _mailbox: string, id: string, targetDisplayName: string): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  const destinationId = await resolveFolderId(rt, targetDisplayName);
  await graphJson(rt, "POST", `/me/messages/${encodeURIComponent(id)}/move`, { destinationId });
}

/** Searches a folder and returns matching ENVELOPES (not just ids), so hits
 * outside the loaded page still appear. Graph's $search cannot combine with
 * $orderby, so we sort client-side. */
export async function graphSearchEnvelopes(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  query: string
): Promise<MailEnvelope[]> {
  const rt = await runtimeFor(vaultPath, account);
  const folderId = await resolveFolderId(rt, mailbox);
  const q =
    `/me/mailFolders/${encodeURIComponent(folderId)}/messages` +
    `?$search="${encodeURIComponent(query)}"&$select=id,subject,from,receivedDateTime,isRead,flag,bodyPreview,conversationId,hasAttachments&$top=50`;
  const data = await graphJson<{ value: GraphMessageEnvelope[] }>(rt, "GET", q);
  return (data.value ?? [])
    .map((m) => ({
      id: m.id,
      subject: m.subject ?? "",
      from: addressLabel(m.from),
      dateTs: m.receivedDateTime ? Date.parse(m.receivedDateTime) : 0,
      seen: m.isRead === true,
      flagged: m.flag?.flagStatus === "flagged",
      preview: (m.bodyPreview ?? "").replace(/\s+/g, " ").trim(),
    threadId: m.conversationId ?? undefined,
    hasAttachments: m.hasAttachments,
    }))
    .sort((a, b) => b.dateTs - a.dateTs);
}

/** Server-side list of flagged messages in one folder. */
export async function graphListFlaggedEnvelopes(
  vaultPath: string,
  account: MailAccountConfig,
  mailbox: string,
  limit = 200
): Promise<MailEnvelope[]> {
  const rt = await runtimeFor(vaultPath, account);
  const folderId = await resolveFolderId(rt, mailbox);
  const q =
    `/me/mailFolders/${encodeURIComponent(folderId)}/messages` +
    `?$filter=flag/flagStatus eq 'flagged'&$select=id,subject,from,receivedDateTime,isRead,flag,bodyPreview,conversationId,hasAttachments&$top=${Math.min(limit, 500)}`;
  const data = await graphJson<{ value: GraphMessageEnvelope[] }>(rt, "GET", q);
  return (data.value ?? [])
    .map((m) => ({
      id: m.id,
      subject: m.subject ?? "",
      from: addressLabel(m.from),
      dateTs: m.receivedDateTime ? Date.parse(m.receivedDateTime) : 0,
      seen: m.isRead === true,
      flagged: m.flag?.flagStatus === "flagged",
      preview: (m.bodyPreview ?? "").replace(/\s+/g, " ").trim(),
    threadId: m.conversationId ?? undefined,
    hasAttachments: m.hasAttachments,
    }))
    .sort((a, b) => b.dateTs - a.dateTs);
}

// ---- Outgoing (compose send / draft) -------------------------------------

/** Graph's recipients: the address of every mailbox of the field, read as the SMTP path reads it (`parseAddressList`). */
export function toRecipients(to: string): Array<{ emailAddress: { address: string } }> {
  return parseAddressList(to).filter((mailbox) => mailbox.address).map((mailbox) => ({ emailAddress: { address: mailbox.address } }));
}

export function graphAttachments(attachments: MailAttachment[]): Array<Record<string, unknown>> {
  return attachments.map((a) => ({
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: a.name,
    contentType: a.mime,
    contentBytes: a.contentBase64,
  }));
}

/** Sends an outgoing message via Graph /me/sendMail (saved to Sent Items). */
export async function graphSendMail(
  vaultPath: string,
  account: MailAccountConfig,
  to: string,
  subject: string,
  html: string,
  attachments: MailAttachment[] = [],
  cc = "",
  bcc = "",
  /** Chosen sender address; only sent when it differs from the account itself,
   * because Graph rejects a `from` the mailbox has no SendAs right for. */
  from = ""
): Promise<void> {
  // A recipient field with a line break is refused as the SMTP path refuses it (`buildMimeMessage`, `validate_headers`
  // in mail_smtp.rs), never sent to fewer recipients than it names (review mail-antwort-nachzug-3-2, F11).
  if ([to, cc, bcc, from].some((field) => /[\r\n\0]/.test(field))) throw new Error("Invalid mail header");
  const rt = await runtimeFor(vaultPath, account);
  const message: Record<string, unknown> = {
    subject,
    body: { contentType: "HTML", content: html },
    toRecipients: toRecipients(to),
  };
  const sender = pickSender(from, account);
  if (sender) message.from = { emailAddress: { address: sender } };
  if (cc.trim()) message.ccRecipients = toRecipients(cc);
  if (bcc.trim()) message.bccRecipients = toRecipients(bcc);
  const files = graphAttachments(attachments);
  const whole = { message: files.length ? { ...message, attachments: files } : message, saveToSentItems: true };
  if (!files.length || fitsOneRequest(whole, attachments)) {
    await graphJson(rt, "POST", "/me/sendMail", whole);
    return;
  }
  // Too much for one request: a draft, each file on its own, then send.
  const draftId = await createDraft(rt, message);
  try {
    await attachEach(rt, draftId, attachments);
    await graphJson(rt, "POST", `/me/messages/${encodeURIComponent(draftId)}/send`);
  } catch (e) {
    await discardDraft(rt, draftId);
    throw e;
  }
}

/**
 * The size Microsoft Graph takes in one write request, with room to spare.
 *
 * Graph refuses a write request above 4 MB ("Request entity too large", HTTP
 * 413; https://learn.microsoft.com/en-us/graph/use-the-api), and a file grows
 * by a third when it is packed as base64. A message whose files do not fit
 * goes the way Microsoft describes for several files — create a draft, attach
 * each file with a request of its own, send the draft
 * (https://learn.microsoft.com/en-us/graph/outlook-large-attachments) — which
 * moves the limit from the whole message to the single file.
 *
 * Whatever fits one request keeps going in one: nothing about a message that
 * could be sent before is sent differently now.
 */
export const GRAPH_REQUEST_LIMIT = 3_900_000;

/**
 * The largest file (its own bytes, not packed) that goes to a Microsoft
 * mailbox in a request of its own: 2.8 MB — packed it is 3.9 million
 * characters, under the 4 MB of a write request whether that figure means
 * 4,000,000 bytes or 4,194,304. Microsoft's documentation rounds this to
 * "under 3 MB". A larger file goes through an upload session
 * (`uploadInSession`).
 *
 * Counted the way the mail surfaces show a size (1 MB = 1024 × 1024 bytes).
 */
export const GRAPH_DIRECT_FILE_LIMIT = Math.floor(2.8 * 1024 * 1024);

/**
 * The largest file a Microsoft mailbox takes from Plainva: 150 MB, the bound
 * Microsoft names for one attachment through an upload session
 * (https://learn.microsoft.com/en-us/graph/outlook-large-attachments). Until
 * 2026-10-30 it was 2.8 MB, because Plainva had no upload session (Sammelplan
 * § 3.95 Nr. 3): a larger file — attached by hand or carried by a forward —
 * stayed behind, by name. The composers hold every file against this bound.
 *
 * Whether the mailbox then takes the whole MESSAGE is the server's to say —
 * Exchange Online allows 35 MB per message unless an administrator raised it,
 * up to 150 MB — and it says so by refusing the send, which comes back to the
 * composer like every refused send (`heldSend.ts`). Counted like
 * `GRAPH_DIRECT_FILE_LIMIT`; not checked against a real mailbox.
 */
export const GRAPH_FILE_LIMIT = 150 * 1024 * 1024;

/**
 * The bytes of one PUT in an upload session: ten times 320 KiB (3.125 MB),
 * under the 4 MB Microsoft asks a range to stay below, and a multiple of the
 * 320 KiB that Microsoft's upload sessions elsewhere require of a range.
 */
export const GRAPH_UPLOAD_CHUNK = 10 * 320 * 1024;

/** How often one range is tried before the send is refused. */
export const GRAPH_UPLOAD_ATTEMPTS = 4;

const defaultBackoff = (attempt: number): number => 1000 * 2 ** attempt;
/** The pause before the next try of a range. */
let uploadBackoffMs = defaultBackoff;

/** Tests only: no real pauses between the tries of a range. */
export function setGraphUploadBackoffForTests(backoff: ((attempt: number) => number) | null): void {
  uploadBackoffMs = backoff ?? defaultBackoff;
}

/** The words a failed upload carries; `mailErrorText` reads the file's name after them. */
export const GRAPH_UPLOAD_FAILED = "Graph mail upload failed";

function fitsOneRequest(payload: unknown, attachments: readonly MailAttachment[]): boolean {
  // The files alone settle most cases without serialising megabytes twice.
  const packed = attachments.reduce((sum, a) => sum + a.contentBase64.length, 0);
  if (packed > GRAPH_REQUEST_LIMIT) return false;
  return new TextEncoder().encode(JSON.stringify(payload)).length <= GRAPH_REQUEST_LIMIT;
}

async function createDraft(rt: GraphMailRuntime, message: Record<string, unknown>): Promise<string> {
  const created = await graphJson<{ id?: string } | undefined>(rt, "POST", "/me/messages", message);
  if (!created?.id) throw new Error("Graph mail: the draft came back without an id");
  return created.id;
}

async function attachEach(rt: GraphMailRuntime, draftId: string, attachments: readonly MailAttachment[]): Promise<void> {
  // One after the other: the order of the files is the order they were put on.
  for (const attachment of attachments) {
    if (packedFileSize(attachment.contentBase64) > GRAPH_DIRECT_FILE_LIMIT) {
      await uploadInSession(rt, draftId, attachment);
    } else {
      await graphJson(rt, "POST", `/me/messages/${encodeURIComponent(draftId)}/attachments`, graphAttachments([attachment])[0]);
    }
  }
}

const WHITESPACE = /\s+/g;

/** The bytes a base64 text stands for, without decoding it. */
function packedFileSize(base64: string): number {
  const clean = base64.replace(WHITESPACE, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Bytes `start` (inclusive) to `end` (exclusive) of a base64 text — only that part is decoded. */
function bytesOfRange(base64: string, start: number, end: number): Uint8Array<ArrayBuffer> {
  const from = Math.floor(start / 3) * 4;
  const to = Math.ceil(end / 3) * 4;
  const binary = atob(base64.slice(from, to));
  const offset = start - (from / 4) * 3;
  const out = new Uint8Array(end - start);
  for (let i = 0; i < out.length; i += 1) out[i] = binary.charCodeAt(offset + i);
  return out;
}

/** Where the session wants the next range to start, as its answer says; null when it does not say. */
async function nextExpectedStart(res: Response): Promise<number | null> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    const ranges = (JSON.parse(text) as { nextExpectedRanges?: unknown }).nextExpectedRanges;
    const first = Array.isArray(ranges) ? ranges[0] : undefined;
    const start = typeof first === "string" ? Number.parseInt(first, 10) : NaN;
    return Number.isFinite(start) ? start : null;
  } catch {
    return null;
  }
}

/** A try that may go better the next time: a timeout, throttling, a server error (and no answer at all). */
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

/**
 * A file larger than one request goes in ranges through an upload session
 * (Sammelplan § 3.95 Nr. 3): create the session on the draft, PUT the bytes in
 * order to the address it returns, and the last range creates the attachment.
 *
 * The session's address carries its own authorisation and goes to
 * outlook.office.com: Microsoft asks for no `Authorization` header there, so
 * the token never leaves for that host. A range that fails is tried
 * `GRAPH_UPLOAD_ATTEMPTS` times; then the session is cancelled and the caller
 * refuses the send (the draft is discarded, the message comes back to the
 * composer, `heldSend.ts`).
 *
 * Microsoft refuses a session for a file under 3 MB, and between 2.8 MB and
 * 3 MB its two figures do not say which way a file has to go: a file the
 * session refuses as too small goes in a request of its own.
 */
async function uploadInSession(rt: GraphMailRuntime, draftId: string, attachment: MailAttachment): Promise<void> {
  const base64 = attachment.contentBase64.replace(WHITESPACE, "");
  const size = packedFileSize(base64);
  const failed = (detail: string) => new Error(`${GRAPH_UPLOAD_FAILED} for "${attachment.name}": ${detail}`);
  if (size > GRAPH_FILE_LIMIT) throw failed(`the file has ${size} bytes, more than a Microsoft mailbox takes (${GRAPH_FILE_LIMIT})`);
  const draft = `/me/messages/${encodeURIComponent(draftId)}/attachments`;
  let session: { uploadUrl?: string } | undefined;
  try {
    session = await graphJson<{ uploadUrl?: string }>(rt, "POST", `${draft}/createUploadSession`, {
      AttachmentItem: { attachmentType: "file", name: attachment.name, size, contentType: attachment.mime },
    });
  } catch (e) {
    if (/ErrorAttachmentSizeShouldNotBeLessThanMinimumSize/.test(String(e))) {
      await graphJson(rt, "POST", draft, graphAttachments([{ ...attachment, contentBase64: base64 }])[0]);
      return;
    }
    throw e;
  }
  const uploadUrl = session?.uploadUrl;
  if (!uploadUrl) throw failed("the upload session came back without an address");

  const put = (start: number, end: number) =>
    inGraphMailboxSlot(rt.gateKey, () =>
      mailHttp().api(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream", "Content-Range": `bytes ${start}-${end - 1}/${size}` },
        body: bytesOfRange(base64, start, end),
      })
    );

  try {
    let start = 0;
    let rounds = 0;
    const maxRounds = (Math.ceil(size / GRAPH_UPLOAD_CHUNK) + 1) * GRAPH_UPLOAD_ATTEMPTS;
    for (;;) {
      if (rounds++ > maxRounds) throw failed("the upload session did not advance");
      const end = Math.min(start + GRAPH_UPLOAD_CHUNK, size);
      let res: Response | null = null;
      let last = "";
      for (let attempt = 0; attempt < GRAPH_UPLOAD_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await sleep(uploadBackoffMs(attempt - 1));
        try {
          res = await put(start, end);
        } catch (e) {
          res = null;
          last = e instanceof Error ? e.message : String(e);
          continue;
        }
        if (res.ok) break;
        last = `${res.status} ${await res.text().catch(() => "")}`.trim();
        if (!retryable(res.status)) break;
      }
      if (!res || !res.ok) throw failed(`bytes ${start}-${end - 1} of ${size}: ${last || "no answer"}`);
      // 201 Created: the last range is in and the attachment exists.
      if (res.status === 201) return;
      const next = await nextExpectedStart(res);
      if (next === null && end >= size) return;
      start = next ?? end;
      if (start >= size) return;
    }
  } catch (e) {
    // Cancelled without a token, as the session's own address asks; in a slot
    // of the mailbox's gate like the chunks.
    await inGraphMailboxSlot(rt.gateKey, () => mailHttp().api(uploadUrl, { method: "DELETE" })).catch(() => undefined);
    throw e;
  }
}

/** A draft that did not become a message is taken out of the mailbox again.
 *  Best effort: the failure that brought us here is the one to report. */
async function discardDraft(rt: GraphMailRuntime, draftId: string): Promise<void> {
  try {
    await graphJson(rt, "DELETE", `/me/messages/${encodeURIComponent(draftId)}`);
  } catch {
    /* the mailbox keeps a half-made draft; nothing here can do better */
  }
}

/** The bare address to put in `from`, or "" when it is the account's own
 * (the common case — sending it back would only invite a SendAs rejection). */
function pickSender(from: string, account: MailAccountConfig): string {
  const addr = (firstAngleValue(from) ?? from).trim();
  if (!addr || addr.toLowerCase() === account.user.trim().toLowerCase()) return "";
  return addr;
}

/** Creates a \Draft message in the mailbox (Graph POST /me/messages). */
export async function graphAppendDraft(
  vaultPath: string,
  account: MailAccountConfig,
  to: string,
  subject: string,
  html: string,
  attachments: MailAttachment[] = [],
  cc = "",
  bcc = ""
): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  const body: Record<string, unknown> = {
    subject,
    body: { contentType: "HTML", content: html },
    toRecipients: toRecipients(to),
  };
  if (cc.trim()) body.ccRecipients = toRecipients(cc);
  if (bcc.trim()) body.bccRecipients = toRecipients(bcc);
  const files = graphAttachments(attachments);
  const whole = files.length ? { ...body, attachments: files } : body;
  if (!files.length || fitsOneRequest(whole, attachments)) {
    await graphJson(rt, "POST", "/me/messages", whole);
    return;
  }
  // The same limit as for sending: the draft first, then each file on its own.
  const draftId = await createDraft(rt, body);
  try {
    await attachEach(rt, draftId, attachments);
  } catch (e) {
    await discardDraft(rt, draftId);
    throw e;
  }
}

/**
 * The automatic reply, Microsoft's way (S13).
 *
 * Graph has no Sieve — it has a mailbox SETTING, which is better in one
 * respect that matters: the reply runs on the server whether or not anything
 * of the user's is switched on, and the date window is Microsoft's own.
 *
 * `scheduled` versus `alwaysEnabled` is not a detail: with a window the reply
 * starts and stops by itself, without one it runs until someone turns it off.
 * Plainva picks by whether a window was given, so the setting means what the
 * form said.
 */
export interface GraphAutoReply {
  enabled: boolean;
  message: string;
  /** ISO date-times; both or neither. */
  from?: string;
  to?: string;
  /** Whether people outside the organisation get it too. */
  external?: boolean;
}

export async function graphGetAutoReply(vaultPath: string, account: MailAccountConfig): Promise<GraphAutoReply> {
  const rt = await runtimeFor(vaultPath, account);
  const res = await graphJson<{ automaticRepliesSetting?: Record<string, unknown> }>(rt, "GET", "/me/mailboxSettings/automaticRepliesSetting");
  const s = (res?.automaticRepliesSetting ?? res) as Record<string, unknown> | undefined;
  const status = String(s?.status ?? "disabled");
  const internal = (s?.internalReplyMessage ?? "") as string;
  const external = (s?.externalReplyMessage ?? "") as string;
  const window = s?.scheduledStartDateTime as { dateTime?: string } | undefined;
  const windowEnd = s?.scheduledEndDateTime as { dateTime?: string } | undefined;
  return {
    enabled: status !== "disabled",
    message: internal || external,
    from: status === "scheduled" ? window?.dateTime : undefined,
    to: status === "scheduled" ? windowEnd?.dateTime : undefined,
    external: String(s?.externalAudience ?? "none") !== "none",
  };
}

export async function graphSetAutoReply(vaultPath: string, account: MailAccountConfig, reply: GraphAutoReply): Promise<void> {
  const rt = await runtimeFor(vaultPath, account);
  const scheduled = Boolean(reply.enabled && reply.from && reply.to);
  const body: Record<string, unknown> = {
    automaticRepliesSetting: {
      status: reply.enabled ? (scheduled ? "scheduled" : "alwaysEnabled") : "disabled",
      internalReplyMessage: reply.message,
      externalReplyMessage: reply.message,
      externalAudience: reply.external === false ? "none" : "all",
      ...(scheduled
        ? {
            scheduledStartDateTime: { dateTime: reply.from, timeZone: "UTC" },
            scheduledEndDateTime: { dateTime: reply.to, timeZone: "UTC" },
          }
        : {}),
    },
  };
  await graphJson(rt, "PATCH", "/me/mailboxSettings", body);
}

/**
 * Server-side rules on a Microsoft mailbox (S16).
 *
 * Ownership is the same promise as the marked Sieve section (E4): Plainva
 * replaces the rules it NAMED and leaves every other rule in the mailbox
 * exactly where it is. Rules live on the inbox, which is where Graph runs them.
 */
export async function graphSetRules(
  vaultPath: string,
  account: MailAccountConfig,
  rules: readonly MailRule[],
  mailboxes: { junk?: string; trash?: string } = {}
): Promise<{ ok: boolean; skipped: { id: string; reason: SkipReason }[] }> {
  const rt = await runtimeFor(vaultPath, account);
  // Folder ids are needed for every move, and the same call tells us which
  // folders exist at all — a rule naming one that does not is reported.
  await listFoldersInternal(rt);

  const existing = await graphJson<{ value?: { id: string; displayName?: string; sequence?: number }[] }>(
    rt,
    "GET",
    "/me/mailFolders/inbox/messageRules"
  );
  const all = existing?.value ?? [];
  const foreign = all.filter((r) => !isPlainvaRule(String(r.displayName ?? "")));
  const mine = all.filter((r) => isPlainvaRule(String(r.displayName ?? "")));

  // Plainva's rules run AFTER the user's own: someone who wrote a rule by hand
  // meant it to come first, and a translated rule quietly overtaking it would
  // change behaviour nobody asked to change.
  const start = foreign.reduce((max, r) => Math.max(max, Number(r.sequence ?? 0)), 0) + 1;
  const built = buildGraphRules(rules, rt.folderIds, mailboxes, start);

  for (const old of mine) {
    await graphJson(rt, "DELETE", `/me/mailFolders/inbox/messageRules/${old.id}`);
  }
  for (const rule of built.rules) {
    await graphJson(rt, "POST", "/me/mailFolders/inbox/messageRules", rule as unknown as GraphMessageRule);
  }
  return { ok: true, skipped: built.skipped };
}

/** How many rules Plainva currently has on the server — enough to tell the card
 * whether what it shows is actually running there. */
export async function graphCountRules(vaultPath: string, account: MailAccountConfig): Promise<number> {
  const rt = await runtimeFor(vaultPath, account);
  const res = await graphJson<{ value?: { displayName?: string }[] }>(rt, "GET", "/me/mailFolders/inbox/messageRules");
  return (res?.value ?? []).filter((r) => isPlainvaRule(String(r.displayName ?? ""))).length;
}
