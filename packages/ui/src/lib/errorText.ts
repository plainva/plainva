/**
 * The readable text of a failure, whatever shape it arrived in.
 *
 * WHY THIS EXISTS
 * Errors that cross the Tauri boundary are STRINGS, not Error objects: a Rust
 * command returns `Err(String)` and the plugin layer rejects with that value
 * as-is. `err.message` on a string is `undefined`, and an undefined
 * interpolation renders as nothing — so a message built as
 * "… Reason: {{error}}" reaches the user as "… Reason:" and stops there.
 *
 * That shipped. A reporter's screenshot on issue #46 showed a delete failure
 * whose whole purpose was to name its cause, saying nothing after the colon.
 * The diagnostics line two statements above it used String(err) and was fine,
 * which is the only reason the difference was visible at all.
 *
 * The same expression was already inlined in ~180 places. One function means
 * the next boundary that returns a bare string is handled by default rather
 * than by whoever remembers.
 */

import { connectionErrorText } from "./connectionErrorText";
import { isPartLoadFailure } from "./partLoad";
import { unconfirmedEndpointOf } from "./endpointConfirmation";
import { isDamagedFullText, isStructureNeedsIndexError, notShownYetOf, withoutParseExcerpt } from "@plainva/core";
import { SecretStoreUnreadableError } from "../platform/credentials";
import i18n from "i18next";

const INPUT_REJECTIONS = new Map([
  ["Invalid mail header", "mailHeader"],
  ["Invalid attachment header", "attachmentHeader"],
  ["Invalid calendar method", "calendarMethod"],
  ["Invalid IMAP argument", "imapValue"],
  ["Invalid IMAP command", "imapValue"],
  ["Invalid SMTP command", "smtpValue"],
  ["Invalid Google Drive folder id", "driveFolder"],
  ["HTML nesting exceeds the import limit", "htmlDepth"],
]);

/**
 * A properties block the writers refuse (`FrontmatterSurgicalError` in
 * `@plainva/core`, `writableProperties` here): not parseable YAML or no YAML
 * map — or, for a rename, a note that already carries a property of the new
 * name. (A single value the reader could not take was a refusal of its own
 * until 2026-10-22; the reader takes every value now, ADR 0009.)
 *
 * Said in the user's language, and WITHOUT what follows the first sentence of
 * the YAML parser's message: that quotes the line it stumbled over — the
 * note's own text, in a toast the diagnostics trail keeps a copy of. Matched
 * by how the message begins, so a refusal that crossed a window boundary as a
 * plain string reads the same.
 */
const UNREADABLE_PROPERTIES_BLOCK = ["Frontmatter is not parseable YAML", "Frontmatter is not a YAML map"];
/**
 * A rename onto a key the note already carries (`renameFrontmatterKey`): the
 * message begins and ends like this, with the two names between. They are not
 * repeated — whoever shows the sentence has just typed them.
 */
const PROPERTY_NAME_TAKEN = ["Cannot rename '", "': target key already exists"] as const;
/**
 * A value another entry refers to through a YAML anchor
 * (`sharedByAnchor` in `@plainva/core`): the block reads, so it is not said
 * as one that does not — the user is told to change it in the note's text.
 */
const PROPERTY_SHARED_BY_ANCHOR = ["Frontmatter entry '", "' is shared through a YAML anchor and cannot be changed where it stands"] as const;

function propertiesErrorText(message: string): string | null {
  const said = (key: string, fallback: string) => {
    const translated = i18n.t(`inputRejected.${key}`, { defaultValue: fallback });
    return typeof translated === "string" && translated.trim() ? translated : fallback;
  };
  if (message.startsWith(PROPERTY_NAME_TAKEN[0]) && message.endsWith(PROPERTY_NAME_TAKEN[1])) {
    return said("propertyNameTaken", "The note already has a property with the new name.");
  }
  if (message.startsWith(PROPERTY_SHARED_BY_ANCHOR[0]) && message.endsWith(PROPERTY_SHARED_BY_ANCHOR[1])) {
    return said("propertySharedByAnchor", "This property's value is shared with another one through a YAML anchor (& and * in the note's text). Change it in the note's text itself.");
  }
  // Without a translation it is still only the beginning: never the quote.
  const block = UNREADABLE_PROPERTIES_BLOCK.find((start) => message.startsWith(start));
  return block ? said("propertiesBlock", block) : null;
}

/**
 * The vault's own refusals (`@plainva/core`, `IVaultAdapter` and the chain):
 * an open conflict, a write a workspace role or the file system does not
 * allow, a name that is taken, a file that is gone. They are the reason of a
 * write that did not land, and they reached the user in English with the
 * vault path — "File or directory already exists: Projects/index.md" under an
 * overview that could not be adopted, "The file has an open conflict; nothing
 * was written…" nowhere at all (Sammelplan § 3.135 no. 3, § 3.87 no. 1).
 * Matched by how the message begins, so a refusal that crossed the desktop's
 * window bus as a plain string reads the same. The file is named by its name,
 * not its path.
 */
const OPEN_CONFLICT_STARTS = [
  // `OpenConflictError` (`OPEN_CONFLICT_MESSAGE`): a whole text without a starting text, nothing written.
  "The file has an open conflict; nothing was written",
  // A move, a deletion, an adoption of a file whose conflict is open.
  "Resolve the open conflict before",
];
const VAULT_REFUSALS: ReadonlyArray<{ start: string; key: string; fallback: string }> = [
  { start: "Permission denied: ", key: "permission", fallback: "No permission to change “{{name}}”." },
  { start: "File or directory already exists: ", key: "exists", fallback: "“{{name}}” already exists." },
  { start: "File or directory not found: ", key: "notFound", fallback: "“{{name}}” is no longer there." },
];

function vaultRefusalText(message: string): string | null {
  const said = (key: string, fallback: string, values: Record<string, string> = {}) => {
    const translated = i18n.t(`writeFailed.${key}`, { defaultValue: fallback, ...values });
    return typeof translated === "string" && translated.trim() ? translated : null;
  };
  if (OPEN_CONFLICT_STARTS.some((start) => message.startsWith(start))) {
    return said("openConflict", "The file has an open conflict. Resolve the conflict first, then try again.");
  }
  for (const refusal of VAULT_REFUSALS) {
    if (!message.startsWith(refusal.start)) continue;
    // The last segment of the path, a trailing separator ignored (read by hand: a regex anchored at the end is quadratic).
    const segments = message.slice(refusal.start.length).trim().split(/[\\/]/).filter((part) => part !== "");
    const name = segments[segments.length - 1];
    if (!name) return null;
    return said(refusal.key, refusal.fallback, { name });
  }
  return null;
}

/** Translate known input refusals at the shared display boundary. */
function inputErrorText(message: string): string {
  const properties = propertiesErrorText(message);
  if (properties) return properties;
  const vault = vaultRefusalText(message);
  if (vault) return vault;
  const key = INPUT_REJECTIONS.get(message);
  if (!key) return message;
  const translated = i18n.t(`inputRejected.${key}`, { defaultValue: message });
  return typeof translated === "string" && translated.trim() ? translated : message;
}

/** A refused database change (`BaseConfigChangeRefusedError`), told by its name: the class does not survive a window boundary. */
function baseConfigRefusal(err: unknown): { reason: string; viewName: string } | null {
  const e = err as { name?: unknown; reason?: unknown; viewName?: unknown } | null;
  if (!e || typeof e !== "object" || e.name !== "BaseConfigChangeRefusedError") return null;
  if (e.reason !== "viewGone" && e.reason !== "viewUnclear" && e.reason !== "fileChanging" && e.reason !== "notADatabase") return null;
  return { reason: e.reason, viewName: typeof e.viewName === "string" ? e.viewName : "" };
}

/**
 * The reason of a refused write as its line says it: an address this device
 * has not confirmed by **Confirm address: …** (F57; review of F57, round
 * four), anything else in the error's own words, as before.
 */
export function refusalReason(err: unknown): string {
  return unconfirmedEndpointOf(err) ? errorText(err) : err instanceof Error ? err.message : String(err);
}

/** The sentence for a write to an event or task created a moment ago that the provider does not show yet (issue 119), or null. */
export function notShownYetText(err: unknown): string | null {
  const notYet = notShownYetOf(err);
  if (!notYet) return null;
  if (notYet.what === "task") return notYet.action === "delete" ? i18n.t("pim.notShownYetTaskDelete") : i18n.t("pim.notShownYetTaskChange");
  return notYet.action === "delete" ? i18n.t("pim.notShownYetEventDelete") : i18n.t("pim.notShownYetEventChange");
}

/**
 * What a refused write of an event says, whole (issue 119). One that met an
 * event the provider does not show yet says exactly that - the event IS
 * saved, only this change or deletion is not; behind "The event was not
 * saved:" that sentence was what made the reporter believe it lost.
 */
export function eventWriteRefusalText(err: unknown, what: "save" | "delete"): string {
  const notYet = notShownYetText(err);
  if (notYet) return notYet;
  return i18n.t(what === "delete" ? "pim.eventDeleteRefused" : "pim.eventWriteRefused", { reason: refusalReason(err) });
}

/** Never returns an empty string: a blank reason is worse than an ugly one. */
/**
 * The readable text of a failure, never with the piece of input a parse
 * failure quoted (finding 2026-12-19): it reaches toasts and banners.
 */
export function errorText(err: unknown): string {
  return withoutParseExcerpt(rawErrorText(err));
}

function rawErrorText(err: unknown): string {
  // A part of the app's bundle that could not be loaded, or did not arrive in time (package B1b): the app's own
  // sentence, never the browser's ("Failed to fetch dynamically imported module …").
  if (isPartLoadFailure(err)) return i18n.t("errors.partLoad");
  // A keychain that did not answer (finding 2026-12-28): the app's sentence, never the platform's words,
  // for a read and for a save that failed on it alike.
  // (A `SignInLookupError` keeps its own text: what is stored of a run is judged by it, `signInVerdict`.)
  if (err instanceof SecretStoreUnreadableError) return i18n.t("settings.storedAccessFailed");
  // A write to something just created that the provider does not show yet (issue 119).
  const notYet = notShownYetText(err);
  if (notYet) return notYet;
  // An address this device has not confirmed (F57): what is missing is the confirmation.
  const unconfirmed = unconfirmedEndpointOf(err);
  if (unconfirmed) return i18n.t("cloudAccounts.confirmAddress", { address: unconfirmed });
  // A deletion, rename or move refused while the index database is closed
  // (stability plan R5): one sentence that says why and what to do, wherever it surfaces.
  if (isStructureNeedsIndexError(err)) return i18n.t("errors.structureNeedsIndex");
  // A damaged full-text index (SQLITE_CORRUPT_VTAB): noted where it was met,
  // made anew at the next open (`watchFullTextDamage`) — not a raw driver text.
  if (isDamagedFullText(err)) return i18n.t("errors.fullTextDamaged");
  // A database change whose view cannot be found in the file with certainty (B20): by its reason, in the reader's language.
  const refusal = baseConfigRefusal(err);
  if (refusal) {
    const key =
      refusal.reason === "viewGone" ? "writeFailed.databaseViewGone"
      : refusal.reason === "viewUnclear" ? "writeFailed.databaseViewUnclear"
      : refusal.reason === "notADatabase" ? "writeFailed.databaseNotADatabase"
      : "writeFailed.databaseFileChanging";
    return i18n.t(key, { name: refusal.viewName });
  }
  const connection = connectionErrorText(err);
  if (connection) return connection;
  if (typeof err === "string") return inputErrorText(err.trim() || "unknown error");

  if (err instanceof Error) {
    // An Error with an empty message still carries its name — "TypeError" says
    // more than nothing at all.
    return inputErrorText(err.message.trim() || err.name || "unknown error");
  }

  // Plain objects with a message: some plugin layers reject with `{message}`
  // without an Error prototype, and structured clone strips prototypes too.
  if (err && typeof err === "object") {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return inputErrorText(message.trim());

    // A stringified object is useless ("[object Object]") — say so plainly
    // rather than pretending there is a reason on screen.
    const asString = String(err);
    if (asString && asString !== "[object Object]") return asString;
    return "unknown error";
  }

  if (err === null || err === undefined) return "unknown error";

  return String(err).trim() || "unknown error";
}
