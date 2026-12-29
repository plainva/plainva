import { isSimpleEmail, trimEndChars } from "@plainva/core";
import {
  normalizeVerifiedProviderIdentity,
  verifiedProviderIdentityKey,
  type VerifiedProviderIdentity,
} from "./accountProfile.js";
import { SUITE_PROVIDERS } from "./providerCatalog.js";

/**
 * Cloud accounts (stage A): ONE per-vault grouping layer over the three
 * existing account subsystems — file sync (keychain provider slots), calendar
 * (pim_accounts rows) and mail (mailAccounts settings entries). The registry
 * stores REFERENCES plus per-account extras (identity label, own app id); the
 * subsystem stores remain the runtime truth and are never rewritten here.
 *
 * This module is pure and platform-neutral (shared with mobile): shells feed
 * it an observation of their subsystem state and persist the reconciled
 * records wherever their settings live.
 */

/** Services a cloud account can carry. */
export type CloudServiceId = "files" | "calendar" | "mail";

/**
 * Provider FAMILY of an account (the thing the user picks in the wizard).
 * "webdav" covers Nextcloud and generic WebDAV/CalDAV servers — same
 * technology, one family; the Nextcloud tile is a preset of it. The named
 * suite families (catalog stage A+, 2026-07-20) run over the SAME subsystem
 * slots (webdav sync / caldav pim / imap mail) — the family is a registry-side
 * grouping so one Fastmail/Yandex/… credential merges its services into one
 * card and gets its own tile/monogram.
 */
export type CloudProviderFamily =
  | "microsoft"
  | "google"
  /** The phone's own calendar store (EventKit / CalendarContract) — one per device, no login. */
  | "device"
  | "webdav"
  | "dropbox"
  | "s3"
  | "imap"
  | "apple"
  | "yahoo"
  | "aol"
  | "yandex"
  | "mailru"
  | "zoho"
  | "fastmail"
  | "mailboxorg"
  | "koofr"
  | "pcloud";

/** Desktop file-sync provider ids (mirrors the keychain slot names). */
export type SyncProviderId = "webdav" | "drive" | "onedrive" | "dropbox" | "s3";

export interface CloudAccountServices {
  /** File sync of THIS vault runs through this account (XOR: one per vault). */
  files?: { provider: SyncProviderId };
  /** Reference into the vault's pim_accounts table. */
  calendar?: { pimAccountId: string };
  /** Reference into the vault's mail account list. */
  mail?: { mailAccountId: string };
}

export interface CloudAccountRecord {
  id: string;
  family: CloudProviderFamily;
  /** Identity shown on the card: e-mail/UPN/user@host; empty = family fallback label. */
  label: string;
  /** Provider-owned key proven by an authenticated API response. */
  verifiedProviderIdentity?: VerifiedProviderIdentity;
  /** Own OAuth app id (client id / app key), remembered ONCE per account. */
  byoClientId?: string;
  /** Wizard flavor for the webdav family ("nextcloud" preset vs generic server). */
  flavor?: "nextcloud";
  services: CloudAccountServices;
  /**
   * Services switched off for the vault, on every device (plan "Verbinden",
   * E3). The binding stays - notes, the calendar cache, filed mails stay -,
   * and switched on again the service goes on where it was.
   */
  off?: CloudServiceId[];
}

/** Which services each provider family can offer (the wizard's checkbox matrix). */
export const FAMILY_SERVICES: Record<CloudProviderFamily, readonly CloudServiceId[]> = {
  microsoft: ["files", "calendar", "mail"],
  google: ["files", "calendar", "mail"],
  webdav: ["files", "calendar"],
  dropbox: ["files"],
  s3: ["files"],
  imap: ["mail"],
  // iCloud Drive has no third-party API — Apple is calendar+mail only.
  apple: ["calendar", "mail"],
  // The device's calendars (and, on iOS, reminder lists): no files, no mail.
  device: ["calendar"],
  yahoo: ["calendar", "mail"],
  aol: ["calendar", "mail"],
  yandex: ["files", "calendar", "mail"],
  mailru: ["files", "calendar", "mail"],
  zoho: ["calendar", "mail"],
  fastmail: ["files", "calendar", "mail"],
  mailboxorg: ["files", "calendar", "mail"],
  koofr: ["files"],
  pcloud: ["files"],
};

/**
 * Families whose services all bind through one app-password credential set
 * (the generalized Nextcloud one-form without a server field).
 */
export const SUITE_FAMILIES: readonly CloudProviderFamily[] = [
  "apple",
  "yahoo",
  "aol",
  "yandex",
  "mailru",
  "zoho",
  "fastmail",
  "mailboxorg",
  "koofr",
  "pcloud",
];

/** Generic families a reconciled record may be UPGRADED away from once an
 * observation reports a specific catalog family for the same bound entry. */
const GENERIC_FAMILIES: readonly CloudProviderFamily[] = ["webdav", "imap"];

export function familyOfSyncProvider(provider: SyncProviderId): CloudProviderFamily {
  switch (provider) {
    case "drive":
      return "google";
    case "onedrive":
      return "microsoft";
    default:
      return provider;
  }
}

export function familyOfPimProvider(provider: "caldav" | "google" | "microsoft" | "device"): CloudProviderFamily {
  return provider === "caldav" ? "webdav" : provider;
}

const GOOGLE_MAIL_HOSTS = /(^|\.)(gmail\.com|googlemail\.com)$/i;

/**
 * Family of a mail account. Graph mail is Microsoft; Gmail app-password IMAP
 * belongs to the google family (it IS the google account's mail path — the
 * deliberate CASA-free route), every other IMAP box is its own family.
 */
export function familyOfMailAccount(account: { kind: "imap" | "microsoft" | "gmail"; user: string; host: string }): CloudProviderFamily {
  if (account.kind === "microsoft") return "microsoft";
  if (account.kind === "gmail") return "google";
  const domain = account.user.includes("@") ? account.user.split("@").pop()! : account.host;
  return GOOGLE_MAIL_HOSTS.test(domain) ? "google" : "imap";
}

const MONOGRAM: Record<CloudProviderFamily, string> = {
  microsoft: "M",
  google: "G",
  webdav: "W",
  dropbox: "D",
  s3: "S3",
  imap: "@",
  apple: "A",
  device: "📱",
  yahoo: "Y!",
  aol: "AOL",
  yandex: "Я",
  mailru: "MR",
  zoho: "Z",
  fastmail: "F",
  mailboxorg: "MB",
  koofr: "K",
  pcloud: "P",
};

/**
 * Letters on an account's mark. Shared (H9): the mobile screen carried its own
 * copy of this table alongside its own family union and its own provider maps,
 * so a family added to the catalog appeared on the desktop and nowhere else.
 * One table, one union, both shells.
 */
export function accountMonogram(family: CloudProviderFamily, flavor?: "nextcloud"): string {
  return family === "webdav" && flavor === "nextcloud" ? "N" : MONOGRAM[family];
}

/** Nextcloud detection for migrated WebDAV/CalDAV entries (flavor is cosmetic only). */
export function looksLikeNextcloud(url: string): boolean {
  return /\/remote\.php\//i.test(url);
}

/**
 * The folder below a Nextcloud or ownCloud files root that a WebDAV address
 * names (issue #231): "" for the files root itself
 * (`…/remote.php/dav/files/<user>/`, `…/remote.php/webdav/`), the folder's
 * path (decoded, "/"-separated) for an address below it, and null for an
 * address that is no such files address - a server of its own, where the
 * address is the folder, or one that cannot be read.
 */
export function nextcloudFilesFolder(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  const at = segments.findIndex((segment) => segment.toLowerCase() === "remote.php");
  if (at < 0) return null;
  const next = segments[at + 1]?.toLowerCase();
  let below: string[];
  const kind = segments[at + 2]?.toLowerCase();
  if (next === "webdav") below = segments.slice(at + 2);
  // A user's files root, or an oCIS space's root: each is a whole drive.
  else if (next === "dav" && (kind === "files" || kind === "spaces") && segments[at + 3]) below = segments.slice(at + 4);
  else return null;
  return below
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

/**
 * Derives the two Nextcloud endpoints from ONE base URL + user (the wizard's
 * one-form promise): files = the WebDAV files address, caldav = the DAV
 * discovery endpoint. Returns null for an unparseable URL.
 *
 * A pasted files address (`…/remote.php/dav/files/<user>/…` or
 * `…/remote.php/webdav/…`) is the files address as typed, its folder and the
 * user id in it included (issue #231: the folder was cut away, and the vault
 * was bound to the whole drive); `folder` says which folder it names, "" for
 * the files root. Any other address is trimmed back to the instance base and
 * gets the user's files root, `folder` "".
 */
export function nextcloudEndpoints(baseUrl: string, user: string): { files: string; caldav: string; folder: string } | null {
  const trimmed = baseUrl.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  const basePath = trimEndChars(parsed.pathname.replace(/\/remote\.php\/.*$/i, ""), "/");
  const base = `${parsed.origin}${basePath}`;
  const caldav = `${base}/remote.php/dav`;
  const folder = nextcloudFilesFolder(withScheme);
  if (folder !== null) {
    const path = parsed.pathname.endsWith("/") ? parsed.pathname : `${parsed.pathname}/`;
    return { files: `${parsed.origin}${path}`, caldav, folder };
  }
  return { files: `${base}/remote.php/dav/files/${encodeURIComponent(user.trim())}/`, caldav, folder: "" };
}

/**
 * The roots of the cloud drives the catalog knows by a fixed WebDAV address
 * (Yandex, Mail.ru, Fastmail, mailbox.org, Koofr, pCloud; review of
 * 2026-12-28, F5): host and the path segments of the drive's root. Read from
 * `SUITE_PROVIDERS`, so a suite added there is covered; pCloud's EU host
 * serves the same drive layout.
 */
function catalogDriveRoots(): { host: string; segments: string[] }[] {
  const roots: { host: string; segments: string[] }[] = [{ host: "ewebdav.pcloud.com", segments: [] }];
  for (const suite of SUITE_PROVIDERS) {
    const url = suite.endpoints.webdavUrl;
    if (!url) continue;
    try {
      const parsed = new URL(url);
      roots.push({ host: parsed.hostname.toLowerCase(), segments: parsed.pathname.split("/").filter((s) => s.length > 0) });
    } catch {
      // A catalog address that cannot be read names no root.
    }
  }
  return roots;
}

/**
 * The folder below a cloud drive's root that a WebDAV address names: ""
 * for the root itself (the whole drive), the folder's path (decoded,
 * "/"-separated) for an address below it, and null for an address that is
 * no known drive root or below one - a server of its own, where the address
 * is the folder. Knows Nextcloud and ownCloud files roots
 * (`nextcloudFilesFolder`) and the drives the catalog presets.
 */
export function webDavDriveFolder(url: string): string | null {
  const nextcloud = nextcloudFilesFolder(url);
  if (nextcloud !== null) return nextcloud;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  for (const root of catalogDriveRoots()) {
    if (root.host !== host || segments.length < root.segments.length) continue;
    // A comparison of path segments, not of accounts.
    if (!root.segments.every((segment, i) => segments[i]!.toLowerCase() === segment.toLowerCase())) continue;
    return segments
      .slice(root.segments.length)
      .map((segment) => {
        try {
          return decodeURIComponent(segment);
        } catch {
          return segment;
        }
      })
      .join("/");
  }
  return null;
}

/**
 * Whether binding a vault to this WebDAV files address needs a folder picked
 * first (issue #231): the root of a cloud drive - a Nextcloud or ownCloud
 * files root, or a drive the catalog presets - is the whole drive, never a
 * vault folder by itself.
 */
export function webDavAddressNeedsFolder(url: string): boolean {
  return webDavDriveFolder(url) === "";
}

/**
 * A folder name typed into a folder picker, as it may be created and
 * descended into: slashes and backslashes taken out (a name, not a chain),
 * trimmed, and "" for "." and ".." - names that address the level itself or
 * the one above, never a new folder (review of 2026-12-28, F4).
 */
export function cloudFolderName(typed: string): string {
  const name = typed.replace(/[/\\]/g, "").trim();
  return name === "." || name === ".." ? "" : name;
}

/**
 * Whether an address stands above every drive's root of a Nextcloud or
 * ownCloud: `…/remote.php/dav/`, `…/remote.php/dav/files/` or
 * `…/remote.php/dav/spaces/` without the user or space (an empty user field
 * gives `…/files//`; review of 2026-12-28, F8). Never a vault's folder.
 */
function aboveDriveRoots(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  const segments = parsed.pathname.split("/").filter((segment) => segment.length > 0).map((segment) => segment.toLowerCase());
  const at = segments.indexOf("remote.php");
  if (at < 0 || segments[at + 1] !== "dav") return false;
  const rest = segments.slice(at + 2);
  return rest.length === 0 || (rest.length === 1 && (rest[0] === "files" || rest[0] === "spaces"));
}

/**
 * Whether a typed address has a "." or ".." path segment (also written
 * `%2e`): the address it is read as is then another one than it shows, the
 * level above or the drive's root (review of 2026-12-28, F4).
 */
function hasDotSegment(url: string): boolean {
  const path = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "").split(/[?#]/)[0] ?? "";
  return path.split(/[/\\]/).some((segment) => {
    const plain = segment.replace(/%2e/gi, ".");
    return plain === "." || plain === "..";
  });
}

/**
 * The address a vault binds when `folder` (the picker's "/"-separated path)
 * is chosen below `url`, or null when that binding would not be the folder:
 * a segment that is empty, "." or "..", an address that is still a drive's
 * root or stands above every one (F8), or one that leaves the folder it names (review of 2026-12-28, F4:
 * `.`, `..` and `a/..` bound the root). Every path that writes a WebDAV
 * binding from a picked folder checks its final address here.
 */
export function webDavFolderAddress(url: string, folder: string): string | null {
  if (folder && folder.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  if (hasDotSegment(url)) return null;
  const address = webDavFolderUrl(url, folder);
  if (webDavAddressNeedsFolder(address) || aboveDriveRoots(address)) return null;
  const base = webDavDriveFolder(url);
  if (base !== null && webDavDriveFolder(address) !== [base, folder].filter(Boolean).join("/")) return null;
  return address;
}

/**
 * The WebDAV address of a folder picked below `url` (the picker's
 * "/"-separated path, each segment encoded); "" keeps `url`. One rule for
 * the desktop's connect wizard and online vault setup and the phone's
 * connect form.
 */
export function webDavFolderUrl(url: string, folder: string): string {
  return folder ? `${trimEndChars(url, "/")}/${folder.split("/").map(encodeURIComponent).join("/")}` : url;
}

/** Normalized identity used for the conservative auto-merge (exact match only). */
export function identityKey(label: string | undefined): string | null {
  const trimmed = (label ?? "").trim().toLowerCase();
  return isSimpleEmail(trimmed) ? trimmed : null;
}

/**
 * The key two account cards of one family are joined by while neither has a
 * verified identity (review 2026-11-18). Google and Microsoft vouch for an
 * e-mail address, which is one account in any case of its letters; for every
 * other family the label is a user the server decides on, so it is compared
 * character for character — "Alice@x" and "alice@x" on a Nextcloud are two
 * accounts, each with its own card.
 */
export function cardIdentityKey(family: CloudProviderFamily, label: string | undefined): string | null {
  if (family === "google" || family === "microsoft") return identityKey(label);
  const trimmed = (label ?? "").trim();
  return identityKey(trimmed) ? trimmed : null;
}

/** What a shell observed in its subsystem stores (the runtime truth).
 * `family` overrides the coarse provider-derived family when the shell
 * recognized a catalog provider from the entry's URL/host (providerCatalog
 * helpers) — the observation stays the single place that knows URLs. */
export interface ObservedCloudState {
  /** `passwordIdentity`: server and user of a password access (`passwordAccountIdentity`), for WebDAV files. */
  sync?: { provider: SyncProviderId; identity?: string; verifiedProviderIdentity?: VerifiedProviderIdentity; byoClientId?: string; flavor?: "nextcloud"; family?: CloudProviderFamily; passwordIdentity?: string };
  /** `passwordIdentity`: the same for a CalDAV row. */
  pim: { id: string; provider: "caldav" | "google" | "microsoft" | "device"; label: string; verifiedProviderIdentity?: VerifiedProviderIdentity; byoClientId?: string; family?: CloudProviderFamily; passwordIdentity?: string }[];
  mail: { id: string; kind: "imap" | "microsoft" | "gmail"; label: string; user: string; host: string; verifiedProviderIdentity?: VerifiedProviderIdentity; byoClientId?: string; family?: CloudProviderFamily }[];
}

function defaultNewId(): string {
  return crypto.randomUUID();
}

function betterLabel(current: string, candidate: string | undefined): string {
  const cand = (candidate ?? "").trim();
  if (!cand) return current;
  if (!current.trim()) return cand;
  // Prefer a real identity (e-mail-like) over a generic fallback label.
  if (!identityKey(current) && identityKey(cand)) return cand;
  return current;
}

/**
 * Reconciles the stored registry against the observed subsystem state.
 * Pure and deterministic (id generation injectable for tests). Guarantees:
 *  - stored account ids and order are stable; new accounts append,
 *  - references to vanished subsystem entries are dropped; accounts left
 *    without any service by that disappear (a card stored with none stays),
 *  - unbound subsystem entries attach to an account ONLY on an exact
 *    identity match within the same family (conservative auto-merge),
 *    otherwise they become their own account — never a guess, never a re-auth.
 */
export function reconcileCloudAccounts(
  stored: readonly CloudAccountRecord[],
  observed: ObservedCloudState,
  newId: () => string = defaultNewId
): CloudAccountRecord[] {
  const pimById = new Map(observed.pim.map((p) => [p.id, p]));
  const hadNoService = new Set(stored.filter((r) => !r.services.files && !r.services.calendar && !r.services.mail).map((r) => r.id));
  const mailById = new Map(observed.mail.map((m) => [m.id, m]));

  // 1) Keep stored accounts, dropping references whose subsystem entry is
  // gone. Duplicate references (a historic bind bug or a hand-edited store)
  // self-heal here: the FIRST stored record keeps the service, later ones
  // lose the reference and disappear once no service remains.
  const records: CloudAccountRecord[] = [];
  let filesSeen = false;
  const seenPim = new Set<string>();
  const seenMail = new Set<string>();
  for (const rec of stored) {
    const services: CloudAccountServices = {};
    if (rec.services.files && observed.sync && observed.sync.provider === rec.services.files.provider && !filesSeen) {
      filesSeen = true;
      services.files = { provider: observed.sync.provider };
    }
    const pimId = rec.services.calendar?.pimAccountId;
    if (pimId && pimById.has(pimId) && !seenPim.has(pimId)) {
      seenPim.add(pimId);
      services.calendar = { pimAccountId: pimId };
    }
    const mailId = rec.services.mail?.mailAccountId;
    if (mailId && mailById.has(mailId) && !seenMail.has(mailId)) {
      seenMail.add(mailId);
      services.mail = { mailAccountId: mailId };
    }
    records.push({ ...rec, services });
  }

  const boundPim = new Set(records.map((r) => r.services.calendar?.pimAccountId).filter(Boolean));
  const boundMail = new Set(records.map((r) => r.services.mail?.mailAccountId).filter(Boolean));
  const filesBound = records.some((r) => r.services.files);

  const attachTarget = (
    family: CloudProviderFamily,
    identity: VerifiedProviderIdentity | undefined,
  ): CloudAccountRecord | undefined => {
    const normalized = normalizeVerifiedProviderIdentity(identity);
    if (!normalized) return undefined;
    const key = verifiedProviderIdentityKey(normalized);
    return records.find((record) => {
      const candidate = normalizeVerifiedProviderIdentity(record.verifiedProviderIdentity);
      return record.family === family
        && candidate !== null
        && verifiedProviderIdentityKey(candidate) === key;
    });
  };

  /**
   * The card of the same password access (GitHub issue 174, decided 2026-11-16): an
   * access with a password has no verified identity, but its server and user
   * name it as surely. A calendar row of the Nextcloud whose files a card
   * already carries joins that card instead of becoming a card of its own.
   * Only for a service the card does not carry yet — a second row of one
   * account stays a card of its own and goes through the guided repair.
   */
  const passwordTarget = (family: CloudProviderFamily, identity: string | undefined, lacking: "calendar" | "files"): CloudAccountRecord | undefined => {
    if (!identity) return undefined;
    return records.find((record) => {
      if (record.family !== family || record.services[lacking]) return false;
      const calendar = record.services.calendar ? pimById.get(record.services.calendar.pimAccountId) : undefined;
      if (calendar?.passwordIdentity === identity) return true;
      return !!record.services.files && observed.sync?.passwordIdentity === identity;
    });
  };

  // 2) Unbound calendar accounts.
  for (const pim of observed.pim) {
    if (boundPim.has(pim.id)) continue;
    const family = pim.family ?? familyOfPimProvider(pim.provider);
    const target = attachTarget(family, pim.verifiedProviderIdentity)
      ?? (pim.verifiedProviderIdentity ? undefined : passwordTarget(family, pim.passwordIdentity, "calendar"));
    if (target && !target.services.calendar) {
      target.services.calendar = { pimAccountId: pim.id };
      target.label = betterLabel(target.label, pim.label);
      if (!target.verifiedProviderIdentity && pim.verifiedProviderIdentity) {
        target.verifiedProviderIdentity = pim.verifiedProviderIdentity;
      }
      if (!target.byoClientId && pim.byoClientId) target.byoClientId = pim.byoClientId;
    } else {
      records.push({
        id: newId(),
        family,
        label: pim.label ?? "",
        verifiedProviderIdentity: pim.verifiedProviderIdentity,
        byoClientId: pim.byoClientId,
        services: { calendar: { pimAccountId: pim.id } },
      });
    }
  }

  // 3) Unbound mail accounts.
  for (const mail of observed.mail) {
    if (boundMail.has(mail.id)) continue;
    const family = mail.family ?? familyOfMailAccount(mail);
    const identity = isSimpleEmail(mail.user.trim().toLowerCase()) ? mail.user : mail.label;
    const target = attachTarget(family, mail.verifiedProviderIdentity);
    if (target && !target.services.mail) {
      target.services.mail = { mailAccountId: mail.id };
      target.label = betterLabel(target.label, identity);
      if (!target.verifiedProviderIdentity && mail.verifiedProviderIdentity) {
        target.verifiedProviderIdentity = mail.verifiedProviderIdentity;
      }
      if (!target.byoClientId && mail.byoClientId) target.byoClientId = mail.byoClientId;
    } else {
      records.push({
        id: newId(),
        family,
        label: identity ?? "",
        verifiedProviderIdentity: mail.verifiedProviderIdentity,
        byoClientId: mail.byoClientId,
        services: { mail: { mailAccountId: mail.id } },
      });
    }
  }

  // 4) Unbound file sync of this vault.
  if (observed.sync && !filesBound) {
    const family = observed.sync.family ?? familyOfSyncProvider(observed.sync.provider);
    const target = attachTarget(family, observed.sync.verifiedProviderIdentity)
      ?? (observed.sync.verifiedProviderIdentity ? undefined : passwordTarget(family, observed.sync.passwordIdentity, "files"));
    if (target && !target.services.files) {
      target.services.files = { provider: observed.sync.provider };
      target.label = betterLabel(target.label, observed.sync.identity);
      if (!target.verifiedProviderIdentity && observed.sync.verifiedProviderIdentity) {
        target.verifiedProviderIdentity = observed.sync.verifiedProviderIdentity;
      }
      if (!target.byoClientId && observed.sync.byoClientId) target.byoClientId = observed.sync.byoClientId;
      if (!target.flavor && observed.sync.flavor) target.flavor = observed.sync.flavor;
    } else {
      records.push({
        id: newId(),
        family,
        label: observed.sync.identity ?? "",
        verifiedProviderIdentity: observed.sync.verifiedProviderIdentity,
        byoClientId: observed.sync.byoClientId,
        flavor: observed.sync.flavor,
        services: { files: { provider: observed.sync.provider } },
      });
    }
  }

  // 5) Refresh labels from live subsystem data, upgrade generic families to a
  // specific catalog family the observation now reports (a pre-catalog record
  // stored as webdav/imap becomes e.g. fastmail — cosmetic + enables the
  // identity merge with later-connected services), drop accounts without
  // services.
  const upgradeFamily = (rec: CloudAccountRecord, observedFamily: CloudProviderFamily | undefined): void => {
    if (!observedFamily || observedFamily === rec.family) return;
    if (GENERIC_FAMILIES.includes(rec.family) && !GENERIC_FAMILIES.includes(observedFamily)) rec.family = observedFamily;
  };
  const result: CloudAccountRecord[] = [];
  for (const rec of records) {
    if (rec.services.files && observed.sync) {
      if (!rec.verifiedProviderIdentity && observed.sync.verifiedProviderIdentity) {
        rec.verifiedProviderIdentity = observed.sync.verifiedProviderIdentity;
      }
      upgradeFamily(rec, observed.sync.family);
    }
    if (rec.services.calendar) {
      const pim = pimById.get(rec.services.calendar.pimAccountId);
      if (pim) {
        rec.label = betterLabel(rec.label, pim.label);
        if (!rec.verifiedProviderIdentity && pim.verifiedProviderIdentity) {
          rec.verifiedProviderIdentity = pim.verifiedProviderIdentity;
        }
        upgradeFamily(rec, pim.family);
      }
    }
    if (rec.services.mail) {
      const mail = mailById.get(rec.services.mail.mailAccountId);
      if (mail) {
        rec.label = betterLabel(rec.label, isSimpleEmail(mail.user.trim().toLowerCase()) ? mail.user : mail.label);
        if (!rec.verifiedProviderIdentity && mail.verifiedProviderIdentity) {
          rec.verifiedProviderIdentity = mail.verifiedProviderIdentity;
        }
        upgradeFamily(rec, mail.family);
      }
    }
    // Only a card the reconcile LEFT without a service goes. A card stored
    // with none - signed in, its services still to be added in the run's
    // screens, or kept when the setup was left - lost nothing to anyone, and
    // dropping it took its sign-in with it once the phone reconciled again
    // (Sammelplan § 3.105).
    if (rec.services.files || rec.services.calendar || rec.services.mail || hadNoService.has(rec.id)) result.push(rec);
  }
  return result;
}

/** Pure response parsing for the sync-identity backfill (Drive `about.get`). */
export function parseDriveAboutIdentity(json: unknown): string | null {
  const email = (json as { user?: { emailAddress?: string } })?.user?.emailAddress;
  return typeof email === "string" && identityKey(email) ? email : null;
}

/** Pure response parsing for the sync-identity backfill (Dropbox `get_current_account`). */
export function parseDropboxAccountIdentity(json: unknown): string | null {
  const email = (json as { email?: string })?.email;
  return typeof email === "string" && identityKey(email) ? email : null;
}

/** Services an account actually carries, in display order. */
export function accountServices(record: CloudAccountRecord): CloudServiceId[] {
  const out: CloudServiceId[] = [];
  if (record.services.files) out.push("files");
  if (record.services.calendar) out.push("calendar");
  if (record.services.mail) out.push("mail");
  return out;
}

/** Whether a carried service is switched off for the vault (E3). */
export function isServiceOff(record: Pick<CloudAccountRecord, "off">, service: CloudServiceId): boolean {
  return !!record.off?.includes(service);
}

/** The record with the service switched on or off for the vault (E3); the binding is kept. */
export function withServiceOff(record: CloudAccountRecord, service: CloudServiceId, off: boolean): CloudAccountRecord {
  const rest = (record.off ?? []).filter((entry) => entry !== service);
  const next = off ? [...rest, service] : rest;
  const base: CloudAccountRecord = { ...record };
  delete base.off;
  return next.length ? { ...base, off: next } : base;
}

/**
 * The calendar rows whose `enabled` flag has to follow the account's switch
 * (E3): a calendar switched off for the vault stops on every device, with its
 * cache kept; switched on again it goes on where it was. Applied by the shell
 * that toggles AND by every other device when it reads the records.
 */
export function calendarSwitches<T extends { id: string; enabled: boolean }>(
  records: readonly CloudAccountRecord[],
  rows: readonly T[],
): { row: T; enabled: boolean }[] {
  const out: { row: T; enabled: boolean }[] = [];
  for (const record of records) {
    const id = record.services.calendar?.pimAccountId;
    const row = id ? rows.find((entry) => entry.id === id) : undefined;
    if (!row) continue;
    const enabled = !isServiceOff(record, "calendar");
    if (row.enabled !== enabled) out.push({ row, enabled });
  }
  return out;
}

/** The mailboxes whose account has mail switched on (E3): a switched-off mailbox stays configured, unread. */
export function mailboxesSwitchedOn<T extends { id: string }>(mailboxes: readonly T[], records: readonly CloudAccountRecord[]): T[] {
  const off = new Set(records.filter((record) => isServiceOff(record, "mail")).map((record) => record.services.mail?.mailAccountId));
  return mailboxes.filter((mailbox) => !off.has(mailbox.id));
}

/** True when any account carries the given service and has it switched on (nav/ribbon gating). */
export function hasCloudService(records: readonly CloudAccountRecord[], service: CloudServiceId): boolean {
  return records.some((r) => accountServices(r).includes(service) && !isServiceOff(r, service));
}

/**
 * The card a deep link means (finding 2026-09-01, D2). Callers rarely hold the
 * cloud record's own id — the mail view knows its mail account, the calendar
 * its pim account — so a reference may be any of the three: the record id, or
 * the id of the mail or calendar account the record owns. Ids are UUIDs, the
 * three namespaces cannot collide.
 */
export function findCloudAccountByRef(records: readonly CloudAccountRecord[], ref: string): CloudAccountRecord | undefined {
  return records.find(
    (r) => r.id === ref || r.services.mail?.mailAccountId === ref || r.services.calendar?.pimAccountId === ref,
  );
}

/**
 * The registry with `record` written in as the one card of every row it
 * carries (Sammelplan § 3.107 Nr. 1).
 *
 * The registry reconcile runs on its own events and writes every mailbox or
 * calendar row without a card a card of its own - also the row a connection
 * saved a moment ago and has not written to its card yet. Written next to it,
 * the connection's card came second, and the reconcile keeps the FIRST card
 * that points at a row: the row stayed with a card that holds no sign-in, and
 * the card with the sign-in lost it. So whoever binds a row takes it off every
 * other card, and a card left with no service goes, as the reconcile would
 * drop it. The vault's file sync was already moved this way (one account per
 * vault); it is the same rule now for every service.
 */
export function withBoundCard(records: readonly CloudAccountRecord[], record: CloudAccountRecord): CloudAccountRecord[] {
  const pim = record.services.calendar?.pimAccountId;
  const mail = record.services.mail?.mailAccountId;
  const files = !!record.services.files;
  const next: CloudAccountRecord[] = [];
  let written = false;
  for (const entry of records) {
    if (entry.id === record.id) {
      // In place: a rewrite does not move the card in the list.
      if (!written) next.push(record);
      written = true;
      continue;
    }
    const services: CloudAccountServices = { ...entry.services };
    let lost = false;
    if (files && services.files) { delete services.files; lost = true; }
    if (pim && services.calendar?.pimAccountId === pim) { delete services.calendar; lost = true; }
    if (mail && services.mail?.mailAccountId === mail) { delete services.mail; lost = true; }
    if (!lost) next.push(entry);
    else if (services.files || services.calendar || services.mail) next.push({ ...entry, services });
  }
  if (!written) next.push(record);
  return next;
}
