import {
  SecretPolicyError,
  assertSecretsBundleStructure,
  bindingMatches,
  bindingMatchesExceptFamily,
  canonicalSecretId,
  bridgeSecretTypeOf,
  currentSecretTypeOf,
  isBridgeSecretType,
  isLegacySecretType,
  isShareableSecretType,
  canonicalizeEndpoint,
  secretBindingUser,
  stableStringify,
  type SecretBinding,
  type SecretEntry,
  type SecretImportReason,
  type SecretImportStatus,
  type SecretsBundle,
  type SecretsImportResult,
  type SecretsPort,
} from "@plainva/core";
import { holdsSecretsMarks, isSecretsMark, sealSecretsMeta, secretsMarker, type SecretsMarker } from "./secretsMark";
import { logDiagnosticCounted } from "../services/diagnosticsLog";

/**
 * The keychain side of the encrypted secrets sideband, written ONCE for both
 * shells (H2c).
 *
 * This is the most dangerous code in the settings sync: it decides when a
 * credential from another device may replace one on this device, and a mistake
 * either overwrites a working password or leaks one into the wrong account. The
 * desktop had a careful ~250-line implementation of it; porting a second copy
 * to mobile would have meant maintaining that judgement twice. Instead the
 * judgement lives here and each shell supplies only what is genuinely
 * platform-specific: how to reach its keychain, its settings store, and its
 * list of accounts.
 *
 * The rules:
 *
 *  - **The complete decrypted structure is validated BEFORE the keychain is
 *    touched.** Cryptographic/structural failure rejects the whole bundle.
 *  - **A local secret is never silently overwritten.** If this device has its
 *    own value for an account it did not import, an incoming different value is
 *    rejected for that entry without blocking independent accounts.
 *  - **Bindings must match.** An entry is only ever applied to an account with
 *    the same service, secret type, user and endpoint — so a password cannot
 *    land on a different server that happens to share an id. The user is
 *    compared exactly; an entry of a client up to 0.8.7 (an old type, the user
 *    lower-cased) reaches the single account it can mean, and none when two
 *    could. The provider
 *    family is compared too, but a family-only difference is tolerated (see
 *    bindingMatchesExceptFamily): it is a catalog label, not an address.
 *  - **An account this device does not know yet is SKIPPED, not fatal.** That is
 *    the normal state of a new device, not a policy violation; refusing the whole
 *    bundle for it meant a fresh device received nothing at all. The skipped ids
 *    are reported so the shell can say so.
 *  - **Deletions are tombstones, and only remove what WE imported.** A device's
 *    own, never-imported credential is not deleted by someone else's tombstone.
 *  - **Each write group has a snapshot.** A slot failure rolls back that group;
 *    a metadata-commit failure rolls back every successful group in the run.
 */

/** Local account this device could contribute a secret for, or receive one into. */
export interface LocalSecretCandidate {
  /** Stable id across devices (the account id, or its mapped logical id). */
  logicalId: string;
  /** Keychain slot name on THIS device. */
  slot: string;
  binding: SecretBinding;
  /** The shareable payload this device holds, or null when it has none. */
  secret: Record<string, string> | null;
  /** Builds the value to store from an incoming payload (keeps device-local
   *  fields such as OAuth refresh tokens intact). */
  apply(secret: Record<string, string>): unknown;
  /**
   * "Sign out on this device" took this slot's sign-in (`isSignedOutSlot`):
   * no password from another device signs it in again; only a sign-in here
   * does.
   */
  signedOutHere?: boolean;
}

export interface SecretsPortMeta {
  entries: Record<
    string,
    {
      hash: string;
      entryRev: number;
      updatedAt: string;
      deviceId: string;
      binding: SecretBinding;
      tombstone?: boolean;
      alias?: boolean;
      /**
       * A local conflict held after a lost key (round twelve): the mark of
       * the slot when the shared document had the same revision with another
       * password. The slot is neither overwritten nor published until the
       * document brings what it holds, or a newer entry it follows, or a
       * password is typed here.
       */
      held?: string;
      /**
       * The newest revision seen in the shared document while this device
       * could not tell its slot from what it knew: a password typed here later
       * goes out above it.
       */
      heldRev?: number;
      /**
       * The newest entry seen in the shared document under this name and not
       * taken — its revision, time and device, never its password (review
       * 2026-11-30, ninth round, rule 2: seen is an entry, not a revision). A
       * slot new and empty for the name takes no entry that is not newer than
       * it (`compareEntryVersion`); one of the same revision it never saw is
       * news.
       */
      heldSeen?: { entryRev: number; updatedAt: string; deviceId: string };
      /**
       * Taken from the slot after the key of the marks was lost (round
       * twelve, the baseline): what this device holds is taken as unchanged
       * until an import has read the shared document. Until then the record
       * is not published; a slot that differs from it later is a change made
       * here.
       */
      sinceLoss?: true;
      /**
       * A baseline the document did not confirm when the loss ended: it had
       * nothing for the account, or only an older entry. What this device
       * holds goes out with the revision it knew, a moment before the time
       * it knew — so the real entry of that version, should any device still
       * have it, always wins over it — until the document brings the same
       * version (restored, or held) or a password is typed here.
       */
      unconfirmed?: true;
      /** This tombstone was written by "Remove account" on this device (`retireSecret`). */
      removal?: true;
      /**
       * A tombstone of another device remembered for an account still listed
       * here: the mark of what its slot held then (the tombstone takes
       * nothing from a listed slot). It tells a password typed in the save
       * that repairs the address from the one the sync left there (review
       * 2026-11-27, sixth round, rule R); `hash` stays empty.
       */
      slotMark?: string;
      /**
       * A tombstone that is no removal (another device's, or one of an
       * absence this device wrote itself) under the name a slot was repaired
       * onto, the slot bringing a password it had not typed in that save: the
       * mark of that password (`carryRepairedKnowledge`). Unlike `slotMark`
       * it says nothing about having received it; it only lets the export
       * send that password above this tombstone as it sends one the
       * tombstone found in a listed slot (eleventh round, "M3").
       */
      keptMark?: string;
      /**
       * A password typed here over one this device had received: under the
       * same name it still follows a change made elsewhere, as in every
       * version since 0.8.7; a repair carries it as typed here (review
       * 2026-11-27, eighth round, H2).
       */
      typedOver?: true;
      /**
       * Carried to this name by a repair (`carryRepairedKnowledge`): this
       * device puts the entry here, though its version (and so its device)
       * is the one it had under the name before. Taken back like its own when
       * the account leaves with the settings profile, until this device takes
       * a newer password under that name or one is typed here.
       */
      moved?: true;
      /** When this device carried the entry here (`moved`): an entry under the old spelling from before is no newer password. */
      movedAt?: string;
      /**
       * The slot's password goes out anew at the next export, above the floor
       * and with the time of that export, though the slot is unchanged: an
       * entry under the old spelling of the name from before this device's
       * repair took its place by time (search seed 711330).
       */
      renew?: true;
      /**
       * A password typed on this device: the record went out because the slot
       * held something this device had not sent or received. An import, a
       * received password sent again (above a tombstone, after a key loss) and
       * a repair never set it; a record of this device from before its update
       * has it (`typedNoted`), as on `main`, where that record stayed the
       * device's own. Only such a record is "this device's own" to a repair
       * (twelfth round, search seed 501322; review of the eleventh round, A).
       */
      typed?: true;
    }
  >;
  /** Entries written BY an import — only these may be removed by a tombstone. */
  imported: Record<string, boolean>;
  /**
   * Redacted evidence that a retired credential was observed. It deliberately
   * excludes binding values, publisher ids and credential payloads.
   */
  quarantine: Record<
    string,
    {
      reason: "legacy-secret-type";
      secretType: string;
      entryRev: number;
      updatedAt: string;
    }
  >;
  /**
   * Accounts "Remove account" took out on this device, by their exact name
   * (`retireSecret`). The next export writes their tombstone from that act,
   * not from comparing lists — which cannot tell "gone" from "alice" beside a
   * removed "Alice", or the last account from a runtime still booting.
   */
  retired?: Record<string, RetiredBinding>;
  /**
   * Tombstones seen under an account's OLD name (review 2026-11-18, O1), by id
   * with their time. Never applied — a device up to 0.8.7 cannot say which of
   * two spellings it removed — but remembered: a later value under that name
   * puts nothing into the slot of an account here.
   */
  oldNameTombstones?: Record<string, string>;
  /**
   * Old names this device closed when "Remove account" took the account out
   * (`closeOldName`), by id with the time. A value a device up to 0.8.7 writes
   * under one later reaches no other account here. The lock is the removed
   * account's: it ends when that same account is on this device again
   * (review 2026-11-18, round seven).
   */
  closedOldNames?: Record<string, string>;
  /**
   * The names — current and old — "Remove account" tombstoned on this
   * device, and where each removal stands (`RemovalState`). The name opens
   * again when its account is on this device again.
   */
  removedIds?: Record<string, RemovalState>;
  /**
   * The name each slot of this device was last listed under, by slot
   * (`carryRepairedKnowledge`). A repaired address changes the name of an
   * account, not the history of its slot.
   */
  slotNames?: Record<string, string>;
  /**
   * The highest revision a slot knew under the names it had before a repair,
   * by its name now (`carryRepairedKnowledge`). What this device writes under
   * that name — a password typed here, a removal — goes above it, so it never
   * falls below a version another updated device carried over from the old
   * name. Dropped once the record under the name is at or above it.
   */
  floors?: Record<string, number>;
  /**
   * Names whose mark of having received the slot's password (`imported`) a
   * repair carried there (`carryRepairedKnowledge`), with the mark of the
   * password the sync last left in the slot (carried, or taken there since).
   * The slot follows a newer password from elsewhere there, as received; a
   * password typed over it is typed here, as on `main`, which counts every
   * password after a repair as typed there and takes none under the new name
   * (eleventh round, "M3"). Not set where the record under the old name is a
   * tombstone of another device: on `main` that tombstone emptied the slot,
   * and the slot received its password anew under the new name. It goes with
   * the mark of having received, and a later repair sets it anew.
   */
  carriedReceived?: Record<string, string>;
  /**
   * Names a slot left with a repair, with the revision the tombstone of an
   * absence `main` writes there would have had (one above what this device
   * knew of the name). No tombstone is written (a repair infers no removal);
   * the revision is counted, so a slot repaired back onto the name goes on
   * above it, as on `main` (`carryRepairedKnowledge`, eleventh round). Dropped
   * once the name is listed again, or the record under it reaches it.
   */
  repairRevs?: Record<string, number>;
  /**
   * Names a slot came to with a repair, with the revision `main` gave its
   * password there (one above what this device knew of the name): `main`
   * writes it anew, this version keeps the version it had. A repair away from
   * the name counts the tombstone of an absence one above it (`repairRevs`),
   * as `main` writes it above its own value (eleventh round: away and back
   * more than once). Dropped once the slot leaves the name, or the record
   * under it reaches it.
   */
  repairValues?: Record<string, number>;
  /**
   * Names an account was connected anew under, empty, after a slot of this
   * device left them with a repair, with the revision the tombstone of an
   * absence `main` has there at least has (`leftBelow`): a password the
   * document holds there below it is the one that left, and on `main` that
   * tombstone stands above it, so it is not received into the new account
   * (twelfth round, K1). Dropped once the document holds one at or above it
   * there, or the slot holds a password.
   */
  absentBelow?: Record<string, number>;
  /** Names a slot left with a repair, until an import has read what the document holds there (`leftBelow`). */
  leftPending?: Record<string, true>;
  /**
   * Names a slot left with a repair, with one above what the document held
   * there at the first import after it: `main` has the tombstone of an absence
   * there at least that high, written by the device that knew most (twelfth
   * round). Read when an account is connected anew under the name.
   */
  leftBelow?: Record<string, number>;
  /**
   * Slots the sync filled under a name another account here holds a password
   * under that was not received (a second account of that user at that
   * server), with the mark of what it left there: the slot follows a change
   * made elsewhere while it holds that password; the name does not count as
   * received for the other account (twelfth round, K5).
   */
  twinLeft?: Record<string, string>;
  /**
   * Set by the first export of a version that writes every removal as a note
   * (`retired`), once it compared the lists of every kind. A record without it
   * was last written by a version that told a removal by comparing lists —
   * 0.9.0 and the builds of `main` before this rule, which wrote no note for a
   * mailbox: the first export here does that comparison once for them, kind
   * by kind (`inferPendingRemovals`), so nothing that version would have
   * written in its next round stays unwritten across the update (review
   * 2026-11-26, fourth and fifth round). Said by the record itself, never by
   * a clock.
   */
  notesRemovals?: true;
  /** The records of this device from before its update were noted as typed (`typed`). */
  typedNoted?: true;
  /** The kinds compared already while another one waits for a whole list (`inferPendingRemovals`); gone with `notesRemovals`. */
  comparedKinds?: SecretBinding["service"][];
  /**
   * The document, accounts and slots the last import took with nothing left
   * open, as a mark (`settledKey`). The same again is settled: nothing is
   * written and nothing reported (round seven).
   */
  settled?: string;
}

/**
 * A binding "Remove account" asked to be tombstoned, with the moment the device
 * registered that act — or (`withProfile`) an account the settings profile
 * took away because it was removed elsewhere (`noteSecretLeftWithProfile`).
 */
export type RetiredBinding = SecretBinding & {
  removedAt?: string;
  withProfile?: true;
  /**
   * Written before "Remove account" took the account out, and cleared once it
   * did (`retireSecret`): a note still pending after a crash is decided by the
   * next export on a whole list — the account still listed was never removed,
   * and the note goes without a tombstone (review 2026-11-30, ninth round, M1).
   * Until then nothing reads it as a removal.
   */
  pending?: true;
  /**
   * The mark of having received the password under the removed account's
   * name was decided (`beginRemovedNames`): gone, unless an account still
   * listed here holds a password there. Done once per removal, in the first
   * round that finds the note on a whole list of its kind: what an import
   * writes for a new account under the name afterwards is that account's,
   * and stays (review 2026-11-30, ninth round, rule 1; 2026-12-01, S1).
   */
  begun?: true;
};

/**
 * Where a removal this device wrote stands (`docs/engineering/Secrets_Removal_Rules.md`).
 * No decision compares two times: a writer writes one revision above all it
 * knows of a name, so the revision says what it had seen.
 *
 *  - The tombstone goes out one revision above all this device knew of the
 *    name at the act; a name it knew nothing of is only noted.
 *  - `confirmed`: a round of this device found its tombstone as the
 *    document's entry (or a tombstone above it).
 *  - A value at the revision of the tombstone won the tie of the merge: its
 *    writer had not seen the tombstone, and it is answered — one revision
 *    above it. So is a value above the tombstone before the removal is
 *    confirmed: the tombstone was not in the document when it was written.
 *    A value above a confirmed tombstone was written with it in view (the
 *    account was added again, or kept on purpose): the removal `yielded`.
 *  - A noted removal answers the first value it finds under the name, at
 *    whatever import finds it; it costs nothing while the document has none.
 *  - While its own tombstone is not confirmed, the port reads the document
 *    every round (`awaitsDocument`). The account on this device again ends a
 *    removal.
 */
export interface RemovalState {
  /** When this device registered the act (the tombstone's time; a tie-breaker of the merge only). */
  at: string;
  /** What the removed account was named by (no secret): an entry of the same account under another name is no account to wait for. */
  binding?: SecretBinding;
  confirmed?: true;
  yielded?: true;
}

/** What a shell must provide; everything else is decided above. */
export interface SecretsPortHost {
  deviceId(): Promise<string>;
  readMeta(): Promise<SecretsPortMeta | null>;
  writeMeta(meta: SecretsPortMeta): Promise<void>;
  /** The device's accounts, with the secret each currently holds. */
  candidates(): Promise<LocalSecretCandidate[]>;
  /**
   * Whether `candidates()` currently lists EVERY account of this kind on
   * this device.
   *
   * A calendar account list is served by a runtime that boots in parallel
   * with the sync worker (the phone), or is missing without that runtime (the
   * desktop), so a cycle can catch it empty. A removal that "Remove account"
   * asked for (`retireSecret`) waits for a list that is whole: an account still
   * listed is no removal. Mail accounts are read from the settings store and
   * are always whole. The port asks before and after it reads the list; the
   * list is whole only when both answers say so (review 2026-11-26, fifth
   * round, L2).
   */
  accountsReady?(service: SecretBinding["service"]): Promise<boolean>;
  readSlot(slot: string): Promise<unknown>;
  /** The key of the marks from the app process, for every window at once (`secretsMark.ts`). */
  ownedKey?(fresh: string, marksOnDevice: boolean): Promise<string>;
  /** Whether any record on this device, of any vault, holds marks of a key (`secretsMark.ts`). */
  marksOnDevice?(): Promise<boolean>;
  writeSlot(slot: string, value: unknown): Promise<void>;
  removeSlot(slot: string): Promise<void>;
  /** Injectable for tests; defaults to the wall clock. */
  now?(): string;
}

/**
 * The binding of a CalDAV password, built ONCE for both shells: the user
 * exactly as typed — "Alice" and "alice" may be two accounts of one server, and
 * one secret name for both put one password into the other's slot (GitHub
 * issue 174, see `canonicalSecretId`). Throws on an endpoint that cannot be
 * canonicalized, as before.
 */
export function calDavSecretBinding(family: string, url: string, user: string): SecretBinding {
  return {
    family,
    service: "calendar",
    secretType: "caldav-password-2",
    user: secretBindingUser(user),
    endpoint: canonicalizeEndpoint(url),
  };
}

/**
 * The binding of an IMAP password. A mailbox is one account in any case of its
 * address (`mailIdentity`), so its user stays lower-cased.
 */
export function imapSecretBinding(family: string, host: string, port: number, user: string): SecretBinding {
  const scheme = port === 993 ? "imaps" : "imap+starttls";
  return {
    family,
    service: "mail",
    secretType: "imap-password-2",
    user: secretBindingUser(user).toLowerCase(),
    endpoint: canonicalizeEndpoint(`${scheme}://${host}:${port}`),
  };
}

const cloneMeta = (source: SecretsPortMeta | null): SecretsPortMeta => ({
  entries: Object.fromEntries(
    Object.entries(source?.entries ?? {}).map(([id, entry]) => [
      id,
      { ...entry, binding: { ...entry.binding } },
    ]),
  ),
  imported: { ...(source?.imported ?? {}) },
  quarantine: Object.fromEntries(
    Object.entries(source?.quarantine ?? {}).map(([id, entry]) => [id, { ...entry }]),
  ),
  ...(source?.retired ? { retired: Object.fromEntries(Object.entries(source.retired).map(([id, binding]) => [id, { ...binding }])) } : {}),
  ...(source?.oldNameTombstones ? { oldNameTombstones: { ...source.oldNameTombstones } } : {}),
  ...(source?.closedOldNames ? { closedOldNames: { ...source.closedOldNames } } : {}),
  ...(source?.removedIds ? { removedIds: Object.fromEntries(Object.entries(source.removedIds).map(([id, state]) => [id, { ...state }])) } : {}),
  ...(source?.slotNames ? { slotNames: { ...source.slotNames } } : {}),
  ...(source?.floors ? { floors: { ...source.floors } } : {}),
  ...(source?.carriedReceived ? { carriedReceived: { ...source.carriedReceived } } : {}),
  ...(source?.repairRevs ? { repairRevs: { ...source.repairRevs } } : {}),
  ...(source?.repairValues ? { repairValues: { ...source.repairValues } } : {}),
  ...(source?.absentBelow ? { absentBelow: { ...source.absentBelow } } : {}),
  ...(source?.leftPending ? { leftPending: { ...source.leftPending } } : {}),
  ...(source?.leftBelow ? { leftBelow: { ...source.leftBelow } } : {}),
  ...(source?.twinLeft ? { twinLeft: { ...source.twinLeft } } : {}),
  ...(source?.notesRemovals ? { notesRemovals: true as const } : {}),
  ...(source?.typedNoted ? { typedNoted: true as const } : {}),
  ...(source?.comparedKinds ? { comparedKinds: [...source.comparedKinds] } : {}),
  ...(source?.settled ? { settled: source.settled } : {}),
});

/**
 * "Remove account" takes this account out (review 2026-11-18): its entry is
 * tombstoned by the next export, under its name in the current type and —
 * when this device knows it and no other account here can mean it — under
 * the old name a device up to 0.8.7 holds it by. This act is the only source
 * of a tombstone (review 2026-11-25): an account that is merely gone from
 * this device (repaired, folded, taken away by the profile) writes none. An
 * account that comes back before the export keeps its entry.
 *
 * `remove` takes the account out of the device. It runs in the same line as
 * every export and import, right after the mark is stored, so no export can
 * find the mark while the account is still listed and drop it as "still
 * here" (review 2026-11-18, finding 1). It must not run a secrets round
 * itself.
 */
export async function retireSecret(
  host: Pick<SecretsPortHost, "readMeta" | "writeMeta">,
  binding: SecretBinding,
  remove?: () => Promise<void>,
  /** The moment of the act (injectable for tests): the tombstone carries it, not the time of the round that writes it. */
  at: string = new Date().toISOString(),
): Promise<void> {
  await serialized(async () => {
    const meta = cloneMeta(await host.readMeta());
    const id = canonicalSecretId(binding);
    const before = meta.retired?.[id];
    // The note counts once the account is gone (review 2026-11-30, ninth
    // round, M1): the tombstone of a removal belongs to a removal that took
    // place. Until `remove` ran through, the note says so (`pending`); a
    // removal that fails takes its note back, and one a crash cut off is
    // decided by the next export from a whole list (still listed under its
    // name: never removed).
    meta.retired = { ...(meta.retired ?? {}), [id]: { ...binding, removedAt: at, ...(remove ? { pending: true as const } : {}) } };
    await host.writeMeta(meta);
    if (!remove) return;
    try {
      await remove();
    } catch (error) {
      if (before) meta.retired[id] = before;
      else delete meta.retired[id];
      if (Object.keys(meta.retired).length === 0) delete meta.retired;
      await host.writeMeta(meta);
      throw error;
    }
    const { pending: _pending, ...done } = meta.retired[id]!;
    meta.retired[id] = done;
    await host.writeMeta(meta);
  });
}

/**
 * The settings profile took this account away (it was removed elsewhere):
 * said by the profile import, never inferred from a missing row. Its next
 * export takes back what this device published for the account itself (above
 * a tombstone too) or carried there by a repair (`moved`), under the
 * account's name and every earlier address of the same user; what it only
 * received is its publisher's to take back.
 */
export async function noteSecretLeftWithProfile(host: Pick<SecretsPortHost, "readMeta" | "writeMeta">, binding: SecretBinding): Promise<void> {
  await serialized(async () => {
    const meta = cloneMeta(await host.readMeta());
    const id = canonicalSecretId(binding);
    if (meta.retired?.[id] && !meta.retired[id].withProfile) return;
    meta.retired = { ...(meta.retired ?? {}), [id]: { ...binding, withProfile: true } };
    await host.writeMeta(meta);
  });
}

/**
 * Every read-modify-write of the secrets metadata — export, import and
 * `retireSecret` — runs one after the other (review 2026-11-18): a removal
 * written while an export ran was otherwise overwritten by the export's
 * older copy, and its tombstone never went out.
 */
let metaQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = metaQueue.then(run, run);
  metaQueue = next.catch(() => undefined);
  return next;
}

/**
 * The start of the app puts the sealing of the marks (`secretsMark.ts`,
 * `sealSecretsMetaInStore`) into the same line as every export and import,
 * first (review 2026-11-18, round nine): called before any vault opens, no
 * secrets round begins before it and none runs while it reads and writes the
 * store. `run` must not call `serialized` itself.
 */
export function sealSecretsAtStart<T>(run: () => Promise<T>): Promise<T> {
  return serialized(run);
}

/**
 * Behind the sealing at start, in the same line (review of F57, round three,
 * O-C): the switch-over of the confirmed addresses runs here, so the home of
 * the key of the marks is decided before it reads a slot. `run` must not call
 * `serialized` itself.
 */
export function afterSecretsSeal<T>(run: () => Promise<T>): Promise<T> {
  return serialized(run);
}

const emptyImportResult = (): SecretsImportResult => ({
  entries: [],
  imported: [],
  unchanged: [],
  rejected: [],
  stale: [],
  errors: [],
  unknownAccounts: [],
  legacyEntries: [],
});

function recordImportResult(
  result: SecretsImportResult,
  logicalId: string,
  status: SecretImportStatus,
  reason?: SecretImportReason,
): void {
  result.entries.push({ logicalId, status, ...(reason ? { reason } : {}) });
  if (status === "error") result.errors.push(logicalId);
  else result[status].push(logicalId);
}

/**
 * A record that saw `entry` in the document and did not take it (`heldRev`,
 * `heldSeen`): unchanged when it saw that entry, or a newer one, already.
 */
function seenNotTaken(record: SecretsPortMeta["entries"][string], entry: SecretEntry): SecretsPortMeta["entries"][string] {
  const newer = !record.heldSeen || compareEntryVersion(entry, record.heldSeen) > 0;
  if (!newer && entry.entryRev <= (record.heldRev ?? 0)) return record;
  return {
    ...record,
    heldRev: Math.max(record.heldRev ?? 0, entry.entryRev),
    ...(newer ? { heldSeen: { entryRev: entry.entryRev, updatedAt: entry.updatedAt, deviceId: entry.deviceId } } : {}),
  };
}

function compareEntryVersion(
  incoming: SecretEntry,
  previous: Pick<SecretEntry, "entryRev" | "updatedAt" | "deviceId">,
): number {
  if (incoming.entryRev !== previous.entryRev) return incoming.entryRev > previous.entryRev ? 1 : -1;
  if (incoming.updatedAt !== previous.updatedAt) return incoming.updatedAt > previous.updatedAt ? 1 : -1;
  if (incoming.deviceId !== previous.deviceId) return incoming.deviceId > previous.deviceId ? 1 : -1;
  return 0;
}

/**
 * The mark of a binding and its secret (`secretsMark.ts`): what this file
 * keeps to tell an unchanged password from a changed one, never the password.
 */
const pairMark = (mark: SecretsMarker, binding: SecretBinding, secret: unknown): Promise<string> =>
  mark(stableStringify({ binding, secret }));

const entryHash = async (mark: SecretsMarker, entry: SecretEntry): Promise<string> =>
  entry.tombstone ? "" : pairMark(mark, entry.binding, entry.secret);

/**
 * Rewrites a shell's own bookkeeping from the old per-device names to the
 * canonical one derived from the binding (P4c).
 *
 * Called by each shell when it READS its metadata, not by the port: the port is
 * deliberately agnostic about how its host names candidates — it only ever
 * compares the names it is given. A shell that has switched to
 * `canonicalSecretId` uses this so its stored metadata follows.
 *
 * Without it the first export after the update would find no `previous` for the
 * canonical id and restart its revision at 1, while the stale ids kept being
 * carried through the tombstone loop forever. It converges either way — the
 * merge picks the higher revision — but this saves a cycle and, more
 * importantly, stops the old names from accumulating locally.
 *
 * **Tombstones are deliberately left alone.** Moving one onto the canonical id
 * would hand a deletion to a device that has not been updated yet and still
 * addresses that credential under the old name — it would apply it by removing
 * a working password. An old tombstone whose binding still matches a live
 * candidate is already ignored by the export (P4b) and simply dies out.
 *
 * Nothing is merged: when the canonical id is already taken, the current entry
 * wins and the stale one is dropped. It is the same credential by definition;
 * the surviving entry is the one a current export or import wrote.
 */
export function migrateSecretsMetaToCanonicalIds<T extends SecretsPortMeta | null>(meta: T): T {
  if (!meta) return meta;
  for (const [id, entry] of Object.entries(meta.entries)) {
    if (entry.tombstone) continue;
    // The old types too: what a device up to 0.8.7 knew, under the name that
    // version gives it, so `carryOldKnowledge` finds it after the update.
    if (!isShareableSecretType(entry.binding.secretType) && !isBridgeSecretType(entry.binding.secretType)) continue;
    const canonical = canonicalSecretId(entry.binding);
    if (canonical === id) continue;
    if (!meta.entries[canonical]) meta.entries[canonical] = entry;
    delete meta.entries[id];
    if (meta.imported[id]) {
      meta.imported[canonical] = true;
      delete meta.imported[id];
    }
  }
  return meta;
}

/**
 * The name a device up to 0.8.7 knows this account's password by: the old
 * type, the user lower-cased (`BRIDGE_SECRET_TYPES`) — unless a second account
 * of the same kind on the same server has a user that differs only in case;
 * then that name can mean either and is read for neither. The bridge is
 * ONE-WAY (review 2026-11-18, fourth and sixth round): this name is never
 * written — a mirror under it undid a newer password everywhere and, once a
 * twin was gone, handed one account's password to the other. An entry a device
 * up to 0.8.7 wrote under it is read for this one account, when it is newer
 * than the entry in the current type or there is none, and never after a
 * tombstone for the old name. A password changed on an updated device does not
 * reach a device on 0.8.7 (named limit, release texts). "Newer" compares
 * `updatedAt`, the clocks of two devices: a device on 0.8.7 whose clock runs
 * ahead can cover a password changed on an updated device, for the other
 * devices on 0.8.7 and for updated ones (named limit, review 2026-11-18).
 */
function oldNameId(candidate: LocalSecretCandidate, candidates: readonly LocalSecretCandidate[], ready: ListsReady): string | null {
  if (!isShareableSecretType(candidate.binding.secretType)) return null;
  // On a list that may not be whole the twin may be the one left out (sixth round, M4).
  if (!ready(candidate.binding.service)) return null;
  const twin = candidates.some(
    (other) =>
      other !== candidate &&
      other.binding.secretType === candidate.binding.secretType &&
      bindingMatchesExceptFamily(other.binding, candidate.binding, "fold"),
  );
  if (twin) return null;
  return bridgeIdOf(candidate.binding);
}

/**
 * A repair changes the name, not the history (review 2026-11-25, third and
 * fourth round; the table "A repair changes the name, not the history" in
 * `docs/engineering/Secrets_Removal_Rules.md`, one test per cell in
 * `apps/desktop/src/services/secretsRepairCells.test.ts`). An account whose
 * address was repaired — here, or by the settings profile — keeps its slot
 * under another name, and the slot keeps what it knew under the name it was
 * last listed under:
 *
 *  - Received or typed belongs to the slot: the mark of having come in
 *    through the sync is the one it had under the old name, whatever this
 *    device knows of the new one (nothing, a password, a tombstone of another
 *    device, its own removal).
 *  - Every revision it knew under the old name is a floor under the new one
 *    (`floors`): a password typed after the repair, or a removal, goes out
 *    above it.
 *  - The version of the entry it holds goes along only from a password whose
 *    record is settled (not of a lost key, not held, not waiting to be
 *    confirmed) and only where the new name holds no tombstone (the password
 *    goes out above that one) and no record with the slot's own password
 *    (that record keeps its version). Unchanged, the password then goes out
 *    under the new name with the version it had, so it never beats a newer
 *    one there.
 *
 * Nothing is carried from a name another account here still had before this
 * round (two rows, one name), from an alias, or between two kinds. Two
 * accounts of one user that move at once — A from a to c, B from b to a —
 * each carry their own: a is B's name now, but it was A's (review 2026-11-26,
 * fourth round, M2). What every slot carries is read as the record stood
 * before any of them moved. Without a note of its slot (a record written by
 * 0.9.0 or before) nothing is carried: the device behaves as those versions
 * did until its first round writes the note. A list that may not be whole
 * (`accountsReady`) carries nothing: an account it leaves out may still hold
 * the old name.
 */
async function carryRepairedKnowledge(
  meta: SecretsPortMeta,
  candidates: readonly LocalSecretCandidate[],
  mark: SecretsMarker,
  ready: ListsReady,
  doc: SecretsBundle | null,
  deviceId: string,
  at?: string,
): Promise<Set<string>> {
  const waits = new Set<string>();
  const before = { entries: { ...meta.entries }, imported: { ...meta.imported }, floors: { ...(meta.floors ?? {}) }, repairRevs: { ...(meta.repairRevs ?? {}) }, repairValues: { ...(meta.repairValues ?? {}) } };
  // A name another account here held already before this round — or one whose
  // slot this device has no note of — is that account's.
  const heldBy = (former: string, candidate: LocalSecretCandidate) =>
    candidates.some((other) => other !== candidate && other.logicalId === former && (meta.slotNames?.[other.slot] ?? former) === former);
  for (const candidate of candidates) {
    if (!isShareableSecretType(candidate.binding.secretType) || !ready(candidate.binding.service)) continue;
    const id = candidate.logicalId;
    const former = meta.slotNames?.[candidate.slot];
    if (!former || former === id || heldBy(former, candidate)) continue;
    const known = before.entries[former];
    if (known && (known.alias || known.binding.secretType !== candidate.binding.secretType)) continue;
    meta.leftPending = { ...(meta.leftPending ?? {}), [former]: true };
    // Received needs a proof (review 2026-11-27, seventh and eighth round): a
    // mark of what the sync itself put into the slot or sent from it, made
    // with a key this device still has, or the document. A record after a
    // lost key is neither — the slot as it was when the loss was found
    // (`sinceLoss`, `unconfirmed`), a conflict held because the document had
    // another password at that version (`held`), a mark of the lost key, a
    // tombstone whose mark of the slot is of the lost key — so the export
    // waits for the document (`waits`, the note of the slot stays) and the
    // import reads it (`provenByDocument`).
    const afterLoss = !!known && (known.tombstone ? !!known.slotMark && isLostMark(mark, known.slotMark) : isLostMark(mark, known.hash) || !!known.sinceLoss || !!known.unconfirmed || !!known.held);
    if (afterLoss && !doc) {
      waits.add(candidate.slot);
      continue;
    }
    // A password the slot holds other than the one the sync last left in it
    // was typed in the save that repaired it: typed here, as with no record
    // under the new name — whatever the state of the record under the old
    // name (review 2026-11-26/27, fifth to eighth round, rule R). Where this
    // device has nothing to compare with, it does as main did, which carried
    // nothing: typed here (`slotLeft`).
    const lost = afterLoss;
    let typedHere: boolean;
    if (afterLoss) {
      typedHere = !!candidate.secret && !provenByDocument(doc!, former, id, known!, candidate, deviceId);
    } else {
      const left = slotLeft(known);
      // A password typed here over one received (`typedOver`; "received" stays by name, as in
      // every version since 0.8.7) proves nothing about having received it (eighth round, H2).
      typedHere = !!known && !!candidate.secret && (!!known.typedOver || left === null || left !== (await pairMark(mark, known.binding, candidate.secret)));
    }
    // The revisions of a repair, as `main` counts them (eleventh round, the
    // device that repaired types afterwards): `main` writes the tombstone of an
    // absence under the old name, one above what it knew there, and the slot's
    // password under the new name, one above what it knew there. This version
    // writes neither (a repair infers no removal; an unchanged password keeps
    // its version), but counts both: the old name keeps the revision of that
    // tombstone (`repairRevs`), and a password typed on this device after the
    // repair goes out above the revision `main` gave the slot under the new
    // name (`floors`). Without it, a device on 0.9.0 that wrote both climbed
    // above a password typed here after the repair, and that password gave way
    // to an older one, where on `main` it stays. A password that goes out as a
    // new value at the first export gets the revision `main` gave it; one that
    // keeps its version (`moved`, below) leaves that revision to the next
    // password typed here.
    //
    // Back on a name it left with a repair, the revision of the tombstone this
    // device only counts there (`repairRevs`) gives no floor to what it types
    // in that save (twelfth round, rank class, search seed 302278): no device
    // has seen that tombstone, so a device that typed under the name in the
    // meantime went out above only what it knew there, and a password typed
    // later on a device that received that one gave way to the one typed
    // here, where on `main` — whose devices all saw the tombstone — it stays.
    // What this device knew under the name is the floor (a password unchanged
    // from the record there goes one above it, `keepsOldRecord` below); the
    // tombstone's revision still counts for a slot listed again under the name
    // without a carry (`relistRepairedNames`).
    const thereBefore = before.entries[id];
    const leftRev = Math.max(thereBefore?.entryRev ?? 0, thereBefore?.heldRev ?? 0);
    // Back on a name it left with a repair, `main` finds its own tombstone there
    // and writes the password anew: the next one typed goes above that.
    const keepsOldRecord =
      before.repairRevs[id] !== undefined && !!thereBefore && !thereBefore.tombstone && !!candidate.secret &&
      thereBefore.hash === (await pairMark(mark, candidate.binding, candidate.secret));
    const repairFloor = keepsOldRecord ? leftRev + 1 : leftRev;
    if (repairFloor > (meta.floors?.[id] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [id]: repairFloor };
    if (known && !known.tombstone) {
      // Above the password `main` wrote under the name when the slot came to it (`repairValues`).
      const absence = Math.max(known.entryRev, known.heldRev ?? 0, before.repairValues[former] ?? 0) + 1;
      if (absence > (meta.repairRevs?.[former] ?? 0)) meta.repairRevs = { ...(meta.repairRevs ?? {}), [former]: absence };
    }
    if (meta.repairValues?.[former] !== undefined) delete meta.repairValues[former];
    if (meta.repairRevs?.[id] !== undefined) delete meta.repairRevs[id];
    // `main` writes the slot's password under the new name one above what it knew there.
    if (candidate.secret && leftRev + 1 > (thereBefore?.entryRev ?? 0)) meta.repairValues = { ...(meta.repairValues ?? {}), [id]: leftRev + 1 };
    // Typed in the save that repairs it onto the name of an account removed in
    // the same gap, whose password this device had received there: the slot
    // goes on following a change made elsewhere under that name, as on `main`,
    // where "received" is the name's (eleventh round, rule 2: a password typed
    // later on another device reaches it wherever it reaches it on `main`).
    // Not a password this device wrote under the old name itself, unless a repair carried the mark
    // there before: a device on 0.9.0 keeps its mark of having received under a name after typing
    // there, and on `main` the repair wrote the slot's password under the new name as this device's
    // own (twelfth round, search seed 501322: it followed an older password another device carried
    // there at the same revision). "Own" is a password typed here (`typed`), never a received one
    // this device sent again — above another device's tombstone, after a repair or a key loss, or
    // put into this slot by an import (review of the eleventh round, A: the slot then never
    // followed a later change again; search seeds 107699, 609965 and 404257).
    const ownThere = !!known && !known.tombstone && known.deviceId === deviceId && !!known.typed && meta.carriedReceived?.[former] === undefined;
    if (before.imported[former] && !typedHere && !ownThere) {
      meta.imported[id] = true;
      // Not from a tombstone of another device under the old name: on `main` that
      // tombstone emptied the slot, and the slot received its password anew under
      // the new name (`carriedReceived`, eleventh round).
      if (!known?.tombstone) meta.carriedReceived = { ...(meta.carriedReceived ?? {}), [id]: await pairMark(mark, candidate.binding, candidate.secret) };
    } else if (!(typedHere && removalNoted(meta, id) && before.imported[id] && before.repairRevs[id] === undefined)) delete meta.imported[id];
    // Rule 2 holds the mark only where it is the removed account's: not where this device left
    // the name with a repair of its own and nothing newer came there since (`repairRevs`). On
    // `main` that repair wrote the tombstone of an absence there, this device's own, without the
    // mark; a password typed back onto the name stayed there (review of the eleventh round, B,
    // search seed 704341: it followed an older one typed elsewhere before).
    // A name with a removal open (`retired`: removed here, or taken away by
    // the profile) under the account repaired onto it (review 2026-11-27,
    // eighth round, S2; 2026-11-30, ninth round, rule 1): the slot is the
    // identity, not the name. The removed account's mark of having received
    // there is gone unless an account still listed here holds a password
    // there (`beginRemovedNames`); the slot keeps its own mark of
    // having received its password, as above, and follows a change made
    // elsewhere as before the repair. No version goes along — the record of
    // the name keeps the removed account's, so no entry of it is taken — and
    // what this device writes there goes above what it knew under that name,
    // as on `main`, which wrote the slot's password there one above it
    // (twelfth round, K2: above what it knew under the old name too, a
    // password typed earlier on this device climbed over the one typed later
    // in the save that repaired, on the device that repaired).
    if (removalNoted(meta, id)) {
      const there = before.entries[id];
      const floor = Math.max(there?.entryRev ?? 0, there?.heldRev ?? 0);
      if (floor > (meta.floors?.[id] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [id]: floor };
      continue;
    }
    if (!known) continue;
    // A tombstone of another device under the old name, of an account still
    // listed here (rule of 25.11.: it took nothing from the slot), gives no
    // floor to a password the slot brings and was not typed in this save
    // (twelfth round, rank class, search seed 401783): on `main` that password
    // keeps its version under the new name; going out above the tombstone's
    // revision, it climbed over a password typed there meanwhile.
    const foreignTomb = !!known.tombstone && !known.removal && known.deviceId !== deviceId && !typedHere;
    // Nor does the tombstone of a removal this device made under the old name (search seed 703806):
    // the slot listed there was connected after it, and its revision is the removed account's. On
    // `main` the slot's password goes out under the new name one above what it knew there; going out
    // above the removal, a password typed here climbed over one typed later on another device.
    const ownRemoval = !!known.tombstone && !!known.removal && known.deviceId === deviceId;
    const floor = Math.max(foreignTomb || ownRemoval ? 0 : known.entryRev, foreignTomb || ownRemoval ? 0 : known.heldRev ?? 0, before.floors[former] ?? 0);
    if (floor > (meta.floors?.[id] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [id]: floor };
    const here = before.entries[id];
    const slotMarkHere = candidate.secret ? await pairMark(mark, candidate.binding, candidate.secret) : null;
    const seen = Math.max(known.heldRev ?? 0, here?.entryRev ?? 0, here?.heldRev ?? 0);
    // Onto a tombstone that is no removal (another device's, or one of an
    // absence this device wrote itself), a password the slot brings and was
    // not typed in this save goes out above that tombstone only, as one a
    // tombstone found in a listed slot (`keptMark`, eleventh round, "M3").
    if (here?.tombstone && !here.removal && slotMarkHere && !typedHere) meta.entries[id] = { ...here, keptMark: slotMarkHere };
    if (known.tombstone || lost || known.sinceLoss || known.held || known.unconfirmed) {
      // No version to carry: a password only received never goes out as a
      // new value above a newer one (seventh round, M1). It waits for the
      // document like a slot after a lost key (`sinceLoss`, at revision 0,
      // so any entry under the new name is newer): the import takes what the
      // document holds there, or — with nothing there — it goes out below
      // every entry (`unconfirmed`). Typed here, it goes out above the floor.
      if (meta.imported[id] && slotMarkHere && !here?.tombstone && here?.hash !== slotMarkHere) {
        meta.entries[id] = {
          hash: slotMarkHere,
          entryRev: 0,
          updatedAt: justBefore(here?.updatedAt ?? known.updatedAt),
          deviceId: here?.deviceId ?? known.deviceId,
          binding: candidate.binding,
          ...(seen > 0 ? { heldRev: seen } : {}),
          sinceLoss: true,
        };
      }
      continue;
    }
    if (here?.tombstone) continue;
    if (here && slotMarkHere && here.hash === slotMarkHere) {
      // The record keeps its version; the time of the repair goes with it (`movedAt`).
      if (at) meta.entries[id] = { ...here, movedAt: at };
      continue;
    }
    meta.entries[id] = {
      hash: await movedHash(mark, known, candidate),
      entryRev: known.entryRev,
      // A moment before its time: one device that wrote both names in one
      // round gave both entries one revision, time and device, and a repair
      // that makes them one name would leave two entries the merge cannot
      // order — each device would keep sending its own. Carried, the version
      // yields to any entry of that very version (fourth round).
      updatedAt: justBefore(known.updatedAt),
      deviceId: known.deviceId,
      binding: candidate.binding,
      ...(seen > 0 ? { heldRev: seen } : {}),
      moved: true,
      ...(at ? { movedAt: at } : {}),
    };
    if (candidate.secret && !typedHere && leftRev + 1 > (meta.floors?.[id] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [id]: leftRev + 1 };
  }
  return waits;
}

/**
 * The mark of what the sync last left in the slot of a record (rule R): the
 * password it confirmed, sent or took in, the slot it holds back (`held` is
 * that same mark), the slot as it was at a lost key (`sinceLoss`,
 * `unconfirmed`) — all `hash` — or the slot a tombstone of another device
 * found (`slotMark`). A mark of a lost key not rebuilt yet matches nothing:
 * typed here, as with none. Null where the device has none: a tombstone
 * remembered by a build before this rule, or for no listed slot.
 */
/**
 * The document as the proof a slot holds what the sync left in it, after a
 * lost key (seventh and eighth round): another device's entry under the old
 * name at the revision the record knew, or under the new name, with exactly
 * the slot's password. A value this device sent itself proves nothing about
 * having received it; a tombstone carries no secret.
 */
function provenByDocument(
  doc: SecretsBundle,
  former: string,
  id: string,
  known: SecretsPortMeta["entries"][string],
  candidate: LocalSecretCandidate,
  deviceId: string,
): boolean {
  const holds = (entry: SecretEntry | undefined) =>
    !!entry && !entry.tombstone && entry.deviceId !== deviceId && stableStringify(entry.secret) === stableStringify(candidate.secret);
  const there = doc.entries[former];
  return (holds(there) && there!.entryRev === known.entryRev) || holds(doc.entries[id]);
}

function slotLeft(known: SecretsPortMeta["entries"][string] | undefined): string | null {
  if (!known) return null;
  return known.tombstone ? (known.slotMark ?? null) : known.hash;
}

/**
 * A carry of a repaired slot still to come (`carryRepairedKnowledge`): its
 * slot is noted under another name than it is listed under now. It waits for
 * a whole list of its kind.
 */
function carryWaits(meta: SecretsPortMeta, candidate: LocalSecretCandidate): boolean {
  const former = meta.slotNames?.[candidate.slot];
  return isShareableSecretType(candidate.binding.secretType) && !!former && former !== candidate.logicalId;
}

/**
 * What a carry that waits leaves when an import writes the slot under its new
 * name first (`carryWaits`): the floor of the old name, and the note of the
 * slot under the name it holds the document's password of now.
 */
function noteCarriedFloor(meta: SecretsPortMeta, candidate: LocalSecretCandidate): void {
  const former = meta.slotNames![candidate.slot]!;
  const known = meta.entries[former];
  const floor = known ? Math.max(known.entryRev, known.heldRev ?? 0, meta.floors?.[former] ?? 0) : (meta.floors?.[former] ?? 0);
  if (floor > (meta.floors?.[candidate.logicalId] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [candidate.logicalId]: floor };
  meta.slotNames = { ...meta.slotNames, [candidate.slot]: candidate.logicalId };
}

/** The floor under a name (`floors`): what this device writes under it goes above it. */
function floorOf(meta: SecretsPortMeta, id: string): number {
  return meta.floors?.[id] ?? 0;
}

/**
 * Whether the list of a kind of account is whole now (`accountsReady`, asked
 * once a round). A list that may not be whole decides nothing: what it leaves
 * out is no account gone (review 2026-11-26, fourth round, S2).
 */
type ListsReady = ((service: SecretBinding["service"]) => boolean) & { all: boolean };
async function listsReady(host: Pick<SecretsPortHost, "accountsReady">, before?: ListsReady): Promise<ListsReady> {
  const answers = new Map<SecretBinding["service"], boolean>();
  for (const service of SECRET_SERVICES) answers.set(service, (!before || before(service)) && (host.accountsReady ? await host.accountsReady(service) : true));
  return Object.assign((service: SecretBinding["service"]) => answers.get(service) ?? true, { all: [...answers.values()].every(Boolean) });
}
const SECRET_SERVICES = ["calendar", "mail", "files"] as const;

/**
 * The candidates, read between two questions whether each list is whole
 * (`accountsReady`): a list counts as whole only when it was whole before it
 * was read and still is after (review 2026-11-26, fifth round, L2 — on the
 * phone the runtime that lists the calendars may come up, or start again,
 * while the list is read).
 */
async function readCandidates(host: Pick<SecretsPortHost, "accountsReady" | "candidates">): Promise<{ candidates: LocalSecretCandidate[]; ready: ListsReady }> {
  const before = await listsReady(host);
  const candidates = await host.candidates();
  return { candidates, ready: await listsReady(host, before) };
}

/**
 * Once, on the first round of this version: a record of this device written
 * before its update is a password this device typed (`typed`). On `main` such
 * a record stays the device's own; a version without this note wrote no
 * other kind of record of its own a repair here could tell apart.
 */
function noteTypedBefore(meta: SecretsPortMeta, deviceId: string): void {
  if (meta.typedNoted) return;
  for (const [id, entry] of Object.entries(meta.entries)) {
    if (!entry.tombstone && entry.deviceId === deviceId && !entry.typed) meta.entries[id] = { ...entry, typed: true };
  }
  meta.typedNoted = true;
}

/**
 * The comparison of lists a version before `notesRemovals` ran in every
 * export, done once on its record, kind by kind (review 2026-11-26, fourth
 * and fifth round): it writes what that version would have written in its
 * next round and nothing else — the tombstone of an absence, as that version
 * wrote it (one revision above the record, this device, this round), the
 * record kept "received" (`imported`), no removal of this device's
 * (`removedIds`) and nothing taken back elsewhere. A conclusion from lists is
 * no act of the person: listed again, the account follows as before.
 *
 * Left out, as that version did: an account listed (signed out too), a
 * tombstone, an old name read for an account (`alias`), a record of an old
 * type, one a note already speaks for (`retired`), the same credential listed
 * under another spelling (folded). Nothing else: the conclusion departs from
 * that version only where this device can prove it (review 2026-11-27, sixth
 * round, rule U3), and lists and records alone cannot tell an address
 * repaired from an account removed with another one of that user connected
 * at another server. The one proof is a repair this version saw itself: the
 * slot of a listed account noted under the old name when the round began
 * (`slotNames` of `prior`, the record as read; a slot is noted only on a
 * whole list, in an import of this version before the kind was compared).
 * An address repaired on that version before the update gets the tombstone
 * of an absence that version wrote; the slot keeps its password, and listed
 * again under the old address the account follows as before (`U2`).
 *
 * A kind is compared once its list is whole (`ListsReady`); the others wait
 * (`comparedKinds`). Every kind waits while every list came back empty
 * though accounts were known (that version's guard). Returns the ids to
 * tombstone; `notesRemovals` is set once every kind was compared — at once on
 * a record of none (a new device).
 */
function inferPendingRemovals(
  meta: SecretsPortMeta,
  candidates: readonly LocalSecretCandidate[],
  knownIds: ReadonlySet<string>,
  ready: ListsReady,
  prior: Pick<SecretsPortMeta, "entries" | "slotNames"> | null,
): string[] {
  if (!prior) {
    meta.notesRemovals = true;
    return [];
  }
  if (candidates.length === 0 && Object.keys(meta.entries).length > 0) return [];
  const compared = new Set(meta.comparedKinds ?? []);
  const now = new Set(SECRET_SERVICES.filter((kind) => !compared.has(kind) && ready(kind)));
  const absent: string[] = [];
  for (const [id, previous] of Object.entries(meta.entries)) {
    if (!now.has(previous.binding.service)) continue;
    if (previous.tombstone || previous.alias || !isShareableSecretType(previous.binding.secretType) || knownIds.has(id) || meta.retired?.[id]) continue;
    const kept = candidates.some(
      (candidate) =>
        candidate.binding.secretType === previous.binding.secretType &&
        (bindingMatchesExceptFamily(previous.binding, candidate.binding, "fold") || prior.slotNames?.[candidate.slot] === id),
    );
    if (!kept) absent.push(id);
  }
  for (const kind of now) compared.add(kind);
  if (SECRET_SERVICES.every((kind) => compared.has(kind))) {
    meta.notesRemovals = true;
    delete meta.comparedKinds;
  } else {
    meta.comparedKinds = SECRET_SERVICES.filter((kind) => compared.has(kind));
  }
  return absent;
}

/**
 * A slot new to its name — no note of it under that name before this round:
 * an account added again, connected anew, repaired onto the name, or any
 * account of a record a version without notes wrote — is no slot the sync
 * left a password in under that name. Empty, the record of the name says so
 * (the mark of no password), so the import does not fill it from the
 * document: no removed account gets its password back, and a slot without
 * proof is not refilled, as on 0.9.0 (review 2026-11-27, eighth round, S3).
 * A newer password from elsewhere still reaches it. Only on a whole list, as
 * the note itself.
 */
async function markNewEmptySlots(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], ready: ListsReady, mark: SecretsMarker, waits: ReadonlySet<string> = new Set()): Promise<void> {
  // A record this version wrote before knows its slots; one of a version
  // without notes does not, and the device behaves as that version did (a
  // lost key: an empty slot takes the password of the version it knew).
  const knowsSlots = !!meta.notesRemovals || !!meta.slotNames;
  for (const candidate of candidates) {
    if (!isShareableSecretType(candidate.binding.secretType) || !ready(candidate.binding.service) || waits.has(candidate.slot)) continue;
    // New to every name: a repaired slot (noted under another name) is the carry's.
    if (meta.slotNames?.[candidate.slot] !== undefined) continue;
    const id = candidate.logicalId;
    const record = meta.entries[id];
    if (!record || record.tombstone || isBridgeSecretType(record.binding.secretType)) continue;
    // Under a name with a removal open, the removed account's mark of having
    // received there is decided already (`beginRemovedNames`); what an import
    // wrote for the new account since is that account's.
    if (candidate.secret || candidate.signedOutHere) continue;
    // The record is the name's, not the slot's: while another account listed
    // here holds a password under the name, the record speaks for that slot,
    // and the mark of no password would make its unchanged password a change
    // — a new revision of this device for nothing, above a password typed
    // meanwhile on a device that had not seen the name (tenth review round,
    // rule 3: a second account of that user at that server).
    if (candidates.some((other) => other !== candidate && other.logicalId === id && other.secret)) continue;
    const { sinceLoss: _s, unconfirmed: _u, held: _h, moved: _m, ...rest } = record;
    meta.entries[id] = { ...(knowsSlots ? rest : record), hash: await pairMark(mark, record.binding, null) };
  }
}

/**
 * Notes the name each slot is listed under now (`slotNames`); a note whose
 * slot and record are both gone goes, and a floor whose name is listed no
 * more and has no removal still to be written — but only after a round whose
 * lists were all whole: a slot a list leaves out for a round is still here
 * (`ListsReady`).
 */
/**
 * A slot listed again under a name this device left with a repair, without a
 * carry onto it (another account here holds the name it came from, or it was
 * added there anew): `main` found its own tombstone of an absence there and
 * writes the password anew above it. What this device writes there goes
 * above that revision (`repairRevs`); a password unchanged from the record
 * still there leaves it to the next one typed (eleventh round).
 */
async function relistRepairedNames(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], ready: ListsReady, mark: SecretsMarker): Promise<void> {
  // A name a slot of this device left with a repair, listed again (twelfth
  // round, K1): an account connected anew there, empty, takes in nothing below
  // the tombstone `main` has there (`absentBelow`), and — where no repair of
  // this device's own counts a tombstone there (`repairRevs`, below) — loses
  // the mark of having received under the name, which was the slot's that left.
  for (const candidate of candidates) {
    const left = meta.leftBelow?.[candidate.logicalId];
    if (left === undefined || !isShareableSecretType(candidate.binding.secretType) || !ready(candidate.binding.service)) continue;
    if (meta.slotNames?.[candidate.slot] === undefined) {
      if (!candidate.secret) meta.absentBelow = { ...(meta.absentBelow ?? {}), [candidate.logicalId]: Math.max(left, meta.absentBelow?.[candidate.logicalId] ?? 0) };
      if (meta.imported[candidate.logicalId] && meta.repairRevs?.[candidate.logicalId] === undefined) {
        delete meta.imported[candidate.logicalId];
        if (meta.carriedReceived?.[candidate.logicalId] !== undefined) delete meta.carriedReceived[candidate.logicalId];
      }
    }
    delete meta.leftBelow![candidate.logicalId];
  }
  if (meta.leftBelow && Object.keys(meta.leftBelow).length === 0) delete meta.leftBelow;
  for (const candidate of candidates) {
    const id = candidate.logicalId;
    const rev = meta.repairRevs?.[id];
    if (rev === undefined || !isShareableSecretType(candidate.binding.secretType) || !ready(candidate.binding.service)) continue;
    const record = meta.entries[id];
    const unchanged = !!record && !record.tombstone && !!candidate.secret && record.hash === (await pairMark(mark, candidate.binding, candidate.secret));
    const floor = unchanged ? rev + 1 : rev;
    // An account connected anew under the name (no name noted for its slot
    // yet) gets no floor from that tombstone (twelfth round, own tombstone on
    // `main`, search seeds 109485 and 606795): it was only counted here, no
    // other device saw it, and a password typed there later on a device that
    // received the old one went out above only what that device knew. It
    // gave way to the one typed into the new account, where on `main`, whose
    // devices all saw the tombstone, it stays.
    const connectedAnew = meta.slotNames?.[candidate.slot] === undefined;
    if (!connectedAnew && floor > (meta.floors?.[id] ?? 0)) meta.floors = { ...(meta.floors ?? {}), [id]: floor };
    // An account connected anew under the name (no name noted for its slot yet): on `main` the
    // record there is this device's own tombstone of the absence, so a password typed into it
    // is typed here, not over one received; the mark of the password that left goes (twelfth
    // round, search seeds 109582 and 503018: typed into an account connected anew, it followed
    // an older password sent again).
    if (connectedAnew && meta.imported[id]) {
      delete meta.imported[id];
      if (meta.carriedReceived?.[id] !== undefined) delete meta.carriedReceived[id];
    }
    delete meta.repairRevs![id];
  }
  if (meta.repairRevs && Object.keys(meta.repairRevs).length === 0) delete meta.repairRevs;
}

function noteSlotNames(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], ready: ListsReady, waits: ReadonlySet<string> = new Set()): void {
  const slots = new Set<string>();
  for (const candidate of candidates) {
    if (!isShareableSecretType(candidate.binding.secretType)) continue;
    slots.add(candidate.slot);
    // Not on a list that may not be whole, nor for a carry that waits for the
    // document (`carryRepairedKnowledge`): the note waits with it.
    if (!ready(candidate.binding.service) || waits.has(candidate.slot)) continue;
    if (meta.slotNames?.[candidate.slot] !== candidate.logicalId) meta.slotNames = { ...(meta.slotNames ?? {}), [candidate.slot]: candidate.logicalId };
  }
  for (const [slot, id] of Object.entries(meta.slotNames ?? {})) {
    if (ready.all && !slots.has(slot) && !meta.entries[id]) delete meta.slotNames![slot];
  }
  if (meta.slotNames && Object.keys(meta.slotNames).length === 0) delete meta.slotNames;
  const names = new Set(candidates.map((candidate) => candidate.logicalId));
  for (const id of Object.keys(meta.floors ?? {})) {
    const record = meta.entries[id];
    // A removal still to be written under the name goes above its floor (`tombstone`).
    if ((ready.all && !names.has(id) && !meta.retired?.[id]) || (record && record.entryRev >= meta.floors![id])) delete meta.floors![id];
  }
  if (meta.floors && Object.keys(meta.floors).length === 0) delete meta.floors;
  // A mark carried by a repair goes with the mark of having received (`carriedReceived`).
  for (const id of Object.keys(meta.carriedReceived ?? {})) if (!meta.imported[id]) delete meta.carriedReceived![id];
  if (meta.carriedReceived && Object.keys(meta.carriedReceived).length === 0) delete meta.carriedReceived;
  // The revision of a repair's tombstone goes once the record under the name reaches it (`repairRevs`).
  for (const [id, rev] of Object.entries(meta.repairRevs ?? {})) if ((meta.entries[id]?.entryRev ?? 0) >= rev) delete meta.repairRevs![id];
  if (meta.repairRevs && Object.keys(meta.repairRevs).length === 0) delete meta.repairRevs;
  // The revision `main` gave a password a repair brought goes the same way (`repairValues`).
  for (const [id, rev] of Object.entries(meta.repairValues ?? {})) if ((meta.entries[id]?.entryRev ?? 0) >= rev) delete meta.repairValues![id];
  if (meta.repairValues && Object.keys(meta.repairValues).length === 0) delete meta.repairValues;
}

/**
 * The move into the current type is no change (review 2026-11-18, round
 * seven). What this device knew about an account's password under its old
 * name — the revision, time and device of that entry, whether it came in
 * through the sync — holds for the account's name in the current type, once,
 * when that name has no record here yet. The entry the device then publishes
 * in the current place carries the order of the knowledge it comes from, never
 * the time of the update, so a newer entry in the old place still wins against
 * an older password moved here; and a device that received its password
 * follows a change made elsewhere as before the update. Twins carry nothing:
 * their old name means neither (`oldNameId`). The old record stays, for the
 * entries a device on 0.8.7 keeps writing under that name.
 */
async function carryOldKnowledge(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], mark: SecretsMarker, ready: ListsReady): Promise<boolean> {
  let carried = false;
  for (const candidate of candidates) {
    if (!isShareableSecretType(candidate.binding.secretType) || meta.entries[candidate.logicalId]) continue;
    const old = oldNameId(candidate, candidates, ready);
    const known = old ? meta.entries[old] : undefined;
    if (!old || !known || known.tombstone || known.alias || !isBridgeSecretType(known.binding.secretType)) continue;
    // A record of a lost key is no knowledge to carry (round eleven).
    if (isLostMark(mark, known.hash)) continue;
    // What this device knew about an account it removed is no knowledge
    // about another one under the same old name (round eight, O1): a closed
    // old name, a tombstone seen under it, or a removal still to be written
    // stops the move.
    if (meta.closedOldNames?.[old] !== undefined || meta.oldNameTombstones?.[old] !== undefined) continue;
    if (Object.values(meta.retired ?? {}).some((binding) => bridgeIdOf(binding) === old)) continue;
    meta.entries[candidate.logicalId] = {
      hash: await movedHash(mark, known, candidate),
      entryRev: known.entryRev,
      updatedAt: known.updatedAt,
      deviceId: known.deviceId,
      binding: candidate.binding,
    };
    if (meta.imported[old]) meta.imported[candidate.logicalId] = true;
    carried = true;
  }
  return carried;
}

/**
 * The mark of a moved record under the current binding. The secret comes from
 * the slot, never from a mark (F67): when the slot holds what the old record
 * names, the same password under the current binding; when it holds another,
 * a mark that matches no pair, so the next export sees a change made here;
 * with an empty slot, the mark of no secret, so a password typed later is a
 * change (round nine). A record of a lost key is never moved
 * (`carryOldKnowledge`).
 */
async function movedHash(mark: SecretsMarker, known: { hash: string; binding: SecretBinding }, candidate: LocalSecretCandidate): Promise<string> {
  if (!candidate.secret) return pairMark(mark, candidate.binding, null);
  if (known.hash !== (await pairMark(mark, known.binding, candidate.secret))) return mark("plainva: changed on this device");
  return pairMark(mark, candidate.binding, candidate.secret);
}

/**
 * The baseline after a lost key (round twelve): every record made with a
 * key this device no longer has takes the mark of its slot as it is now —
 * or of no secret, where the account or its slot is not here on a list
 * that is whole (a record of a kind whose list may not be whole waits) —
 * keeping its revision, time, device and its mark of having been received,
 * which no key holds. Done in the run that finds the loss, export or import, offline
 * too. A local conflict held with the lost key is held again with the slot.
 * Records under an old name are left to `dropLostOldNames`.
 */
async function baselineAfterLoss(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], mark: SecretsMarker, ready: ListsReady): Promise<boolean> {
  let changed = false;
  for (const [id, record] of Object.entries(meta.entries)) {
    if (record.tombstone || isBridgeSecretType(record.binding.secretType)) continue;
    const hashLost = isLostMark(mark, record.hash);
    const heldLost = !!record.held && isLostMark(mark, record.held);
    if (!hashLost && !heldLost) continue;
    const candidate = candidates.find((item) => item.logicalId === id);
    // Not listed on a list that may not be whole: its slot is unknown, not
    // empty — the record waits for a whole list (review 2026-11-26, fifth
    // round, L1).
    if (!candidate && !ready(record.binding.service)) continue;
    // A slot noted under the name whose address was repaired since, in the
    // same gap: what it holds now may be typed in that save, so it is no
    // proof of what the sync left (seventh round, S1). The record stays as
    // it is; the carry reads the document for it (`carryRepairedKnowledge`).
    if (!candidate && candidates.some((item) => meta.slotNames?.[item.slot] === id)) continue;
    const slot = candidate ? await pairMark(mark, candidate.binding, candidate.secret) : await pairMark(mark, record.binding, null);
    meta.entries[id] = { ...record, ...(hashLost ? { hash: slot } : {}), ...(heldLost ? { held: slot } : {}), sinceLoss: true };
    // A slot whose mark of having received only a repair carried here may hold
    // a password typed since: typed here, as on `main` after a repair
    // (`carriedReceived`; eleventh round, "M3" with the key lost).
    if (meta.carriedReceived?.[id]) {
      delete meta.imported[id];
      delete meta.carriedReceived[id];
    }
    changed = true;
  }
  return changed;
}

/** A moment before a time: what an unconfirmed baseline goes out with (`unconfirmed`). */
function justBefore(time: string): string {
  const at = Date.parse(time);
  return Number.isFinite(at) ? new Date(at - 1).toISOString() : time;
}

/** A mark made with a key this device no longer has: what it knew is lost, not changed. */
const isLostMark = (mark: SecretsMarker, hash: string | undefined): boolean => !!hash && isSecretsMark(hash) && !mark.owns(hash);

/**
 * A record under an old name made with a lost key goes (round eleven): no
 * document restores a name this device never writes, and kept, it would wait
 * for ever. The device is as without a record for that name.
 */
function dropLostOldNames(meta: SecretsPortMeta, mark: SecretsMarker): void {
  for (const [id, entry] of Object.entries(meta.entries)) {
    if (entry.tombstone || !isBridgeSecretType(entry.binding.secretType) || !isLostMark(mark, entry.hash)) continue;
    delete meta.entries[id];
    delete meta.imported[id];
  }
}

/**
 * Whether a password may have come through the settings sync from another
 * device, not typed here (F57). The mark hangs at the password, not at the
 * address: any import mark of the same account — same service, the same type
 * under its name now or the one 0.8.7 gave it, the same user — counts,
 * whatever address it was taken under. A mailbox whose server was changed
 * after the import (on another device, through the profile) is still the
 * imported password (review of F57, rounds two and three, O-1, O-A). A mark
 * this cannot read is doubt, and doubt asks: it counts as imported.
 */
export function secretImportedFor(meta: SecretsPortMeta | null | undefined, binding: SecretBinding): boolean {
  if (!meta) return false;
  if (meta.imported[canonicalSecretId(binding)]) return true;
  const old = bridgeIdOf(binding);
  if (old && meta.imported[old]) return true;
  const types = new Set<string>([binding.secretType]);
  if (isShareableSecretType(binding.secretType)) types.add(bridgeSecretTypeOf(binding.secretType));
  const user = binding.user.trim().toLowerCase();
  for (const [id, on] of Object.entries(meta.imported)) {
    if (!on) continue;
    const parsed = /^s1:([^:]+):([^:]+):([^@]*)@/.exec(id);
    if (!parsed) return true;
    let marked: string;
    try {
      marked = decodeURIComponent(parsed[3]).trim().toLowerCase();
    } catch {
      return true;
    }
    if (parsed[1] === binding.service && types.has(parsed[2]) && marked === user) return true;
  }
  return false;
}

/** The name a device up to 0.8.7 gave this binding's password (the old type, the user lower-cased). */
function bridgeIdOf(binding: SecretBinding): string | null {
  if (!isShareableSecretType(binding.secretType)) return null;
  return canonicalSecretId({ ...binding, secretType: bridgeSecretTypeOf(binding.secretType), user: binding.user.toLowerCase() });
}

/** A tombstone of a removal of this device that it has not yet found in the document (`RemovalState`): the document is read for it. */
const openRemoval = (meta: SecretsPortMeta): boolean =>
  Object.entries(meta.removedIds ?? {}).some(([id, state]) => !state.confirmed && !state.yielded && meta.entries[id]?.tombstone === true && meta.entries[id].removal === true);

/** A removal noted under a name that took place (`retired`; a `pending` one is no removal yet). */
const removalNoted = (meta: SecretsPortMeta, id: string): boolean => !!meta.retired?.[id] && !meta.retired[id].pending;

/**
 * Erhalten belongs to the slot (review 2026-11-30, ninth round, rule 1;
 * 2026-12-01, tenth round, S1): a removal takes the mark of having received
 * the password under its name only when no account listed here holds a
 * password there any more — the mark was the removed account's slot's. An
 * account of the same name that is still listed with its password (a second
 * account of that user at that server, or one added again whose password was
 * typed here) keeps the mark and follows a change made elsewhere, as on
 * `main`. Decided once per removal, in the first round that finds its note on
 * a whole list of its kind, before anything else of the round: what an
 * import writes under the name afterwards, and what a slot repaired onto the
 * name brings from its old name (`carryRepairedKnowledge`), are the new
 * account's, and stay — the mark of the removed account never reaches a new
 * account over a repair. The version the device knew of the removed account
 * stays in the record of the name: an entry not newer than it is never
 * taken, and the tombstone goes out above it.
 */
function beginRemovedNames(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[], ready: ListsReady): void {
  for (const [id, note] of Object.entries(meta.retired ?? {})) {
    if (note.pending || note.begun || !ready(note.service)) continue;
    if (!candidates.some((candidate) => candidate.logicalId === id && candidate.secret)) delete meta.imported[id];
    meta.retired![id] = { ...note, begun: true };
  }
}

/** A name "Remove account" tombstoned here opens again when its account is here again (`removedIds`). */
function openRemovedIds(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[]): void {
  if (!meta.removedIds) return;
  for (const candidate of candidates) {
    delete meta.removedIds[candidate.logicalId];
    const old = bridgeIdOf(candidate.binding);
    if (old) delete meta.removedIds[old];
  }
  if (Object.keys(meta.removedIds).length === 0) delete meta.removedIds;
}

/** An old name closed by "Remove account" opens again when that same account is here again (`closedOldNames`). */
function reopenOldNames(meta: SecretsPortMeta, candidates: readonly LocalSecretCandidate[]): boolean {
  if (!meta.closedOldNames) return false;
  let reopened = false;
  for (const candidate of candidates) {
    if (!isShareableSecretType(candidate.binding.secretType) || candidate.binding.user !== candidate.binding.user.toLowerCase()) continue;
    const old = canonicalSecretId({ ...candidate.binding, secretType: bridgeSecretTypeOf(candidate.binding.secretType) });
    if (meta.closedOldNames[old] === undefined) continue;
    delete meta.closedOldNames[old];
    reopened = true;
  }
  if (Object.keys(meta.closedOldNames).length === 0) delete meta.closedOldNames;
  return reopened;
}

/**
 * The mark of what an import decides from: the document (which carries the
 * passwords) and every account here with its slot. Kept as a mark of this
 * device's key (`secretsMark.ts`), like every other value of this file that is
 * made from a password.
 */
function settledKey(mark: SecretsMarker, bundle: SecretsBundle, candidates: readonly LocalSecretCandidate[]): Promise<string> {
  return mark(
    stableStringify({
      entries: bundle.entries,
      candidates: candidates.map((candidate) => [candidate.logicalId, candidate.slot, candidate.binding, candidate.secret]),
    }),
  );
}

export function createSecretsPort(host: SecretsPortHost): SecretsPort {
  const now = () => (host.now ? host.now() : new Date().toISOString());
  // One read of the key per port, not one per half of a round.
  let marker: Promise<SecretsMarker> | null = null;
  const markerFor = (read: SecretsPortMeta | null) => {
    marker ??= secretsMarker(host, holdsSecretsMarks(read)).catch((error) => {
      marker = null;
      throw error;
    });
    return marker;
  };

  // Records of a lost key the last export left waiting (`awaitsDocument`).
  let waiting = false;

  return {
    exportBundle: () => serialized(() => exportBundle()),
    importBundle: (bundle: SecretsBundle) => serialized(() => importBundle(bundle)),
    awaitsDocument: () => waiting,
  };

  async function exportBundle(): Promise<SecretsBundle> {
      const deviceId = await host.deviceId();
      const stamp = now();
      const read = await host.readMeta();
      const mark = await markerFor(read);
      // Written back only when this round changed it (round eight, F68).
      const asRead = read ? stableStringify(read) : null;
      const meta = cloneMeta(read);
      noteTypedBefore(meta, deviceId);
      await sealSecretsMeta(meta, mark);
      dropLostOldNames(meta, mark);
      // OAuth registrations may still be exposed by an older shell adapter,
      // but the shared port is the final policy boundary for every platform.
      const listed = await readCandidates(host);
      const ready = listed.ready;
      const candidates = listed.candidates.filter((candidate) =>
        isShareableSecretType(candidate.binding.secretType)
      );
      beginRemovedNames(meta, candidates, ready);
      await baselineAfterLoss(meta, candidates, mark, ready);
      // The key of the marks was lost while marks of it were here: said in
      // the diagnostics, every round until an import has read the document.
      // A held conflict does not wait; it ends with that import too.
      waiting = Object.values(meta.entries).some((entry) => entry.sinceLoss) || openRemoval(meta);
      const lostRecords = Object.values(meta.entries).filter((entry) => entry.sinceLoss && !entry.held).length;
      if (lostRecords > 0) logDiagnosticCounted("settings-sync", `secrets: ${lostRecords} record(s) made with a lost mark key, restored from the shared document`);
      // The names the slots went by before this round's repairs (a save typed in that repairs, below).
      const namesBefore = { ...(meta.slotNames ?? {}) };
      const forDocument = await carryRepairedKnowledge(meta, candidates, mark, ready, null, deviceId, stamp);
      await relistRepairedNames(meta, candidates, ready, mark);
      if (forDocument.size > 0) waiting = true;
      await carryOldKnowledge(meta, candidates, mark, ready);
      await markNewEmptySlots(meta, candidates, ready, mark, forDocument);
      noteSlotNames(meta, candidates, ready, forDocument);
      reopenOldNames(meta, candidates);
      const currentIds = new Set(candidates.filter((c) => c.secret).map((c) => c.logicalId));
      // Every account this device KNOWS, with or without a stored secret.
      const knownIds = new Set(candidates.map((c) => c.logicalId));
      const entries: Record<string, SecretEntry> = {};
      openRemovedIds(meta, candidates);
      /** A tombstone this device knows, as it knows it. */
      const republish = (id: string, previous: SecretsPortMeta["entries"][string]) => {
        entries[id] = { entryRev: previous.entryRev, updatedAt: previous.updatedAt, deviceId: previous.deviceId, binding: previous.binding, tombstone: true };
      };

      for (const candidate of candidates) {
        // A slot whose carry waits for the document goes out after the import
        // read it: received with a proof, or typed above the floor (eighth
        // round, M1).
        if (!candidate.secret || forDocument.has(candidate.slot)) continue;
        const hash = await pairMark(mark, candidate.binding, candidate.secret);
        const previous: SecretsPortMeta["entries"][string] | undefined = meta.entries[candidate.logicalId];
        const live = !!previous && !previous.tombstone;
        // A local conflict held here is not published while the slot holds
        // it; and a slot as it was when the key was lost goes out only after
        // an import has read the document (round twelve), then with the
        // revision and time this device knew — never one above. A slot that
        // differs from either is a password typed here: a change, above all
        // this device knew and saw.
        if (live && previous!.held === hash) continue;
        if (live && !previous!.held && previous!.sinceLoss && previous!.hash === hash) continue;
        // The revision only moves when the secret actually changed — otherwise
        // two devices would ping-pong revisions on every cycle.
        const changed = !previous || previous.tombstone || !!previous.held || previous.hash !== hash || !!previous.renew;
        // Above a tombstone of another device, the password the slot held
        // when it met it — found there (`slotMark`) or brought by a repair
        // (`keptMark`), not typed since — goes out one revision above the
        // tombstone and what this device saw under the name, as on `main`;
        // not above the floor of another name (eleventh round, "M3": a device
        // on 0.9.0 writes the tombstone of an absence at each repair, and a
        // floor raised every device's password above the revision a device
        // away while the account went away and back comes back with). A
        // password typed since goes out above the floor (rule R).
        const kept =
          !!previous?.tombstone &&
          ((!!previous.keptMark && previous.keptMark === hash) ||
            (!!previous.slotMark && previous.slotMark === (await pairMark(mark, previous.binding, candidate.secret))));
        // A tombstone this device itself wrote under the old name of the
        // address before its update (0.8.7 marks the absence a repair left
        // there, not a removal): on `main` that record became this device's
        // record under the current name, so a password typed here since went
        // out above it. It does here too (twelfth round, search seed 300001).
        const oldName = bridgeIdOf(candidate.binding);
        const oldRecord = oldName ? meta.entries[oldName] : undefined;
        const ownOldTombstone = oldRecord?.tombstone && !oldRecord.removal && oldRecord.deviceId === deviceId ? oldRecord.entryRev : 0;
        // A password sent anew (`renew`) goes out one revision above its version, as `main` wrote it
        // at the repair, not above the floors of this name (search seed 710531).
        const entryRev = previous?.renew ? previous.entryRev + 1 : changed || !previous ? Math.max(previous?.entryRev ?? 0, previous?.heldRev ?? 0, kept ? 0 : floorOf(meta, candidate.logicalId), kept ? 0 : ownOldTombstone) + 1 : previous.entryRev;
        // A kept password answers the tombstone with that tombstone's time, not its own: at the
        // same revision a password typed elsewhere meanwhile is newer and wins, as on `main`, where
        // every device wrote its value at each repair and the typed one went out a revision above
        // (eleventh round, the device that repaired types afterwards: a device sending its password
        // again, unchanged, after a repair back took the place of one typed on the repairer).
        // A password sent anew (`renew`) goes out with the time of the repair that carried it, as
        // `main` wrote it at that repair: a password typed elsewhere since stays newer.
        const updatedAt = kept ? previous!.updatedAt : previous?.renew && previous.movedAt ? previous.movedAt : changed || !previous ? stamp : previous.updatedAt;
        // An unconfirmed baseline goes out just below the version it knew.
        const below = !changed && !!previous?.unconfirmed;
        entries[candidate.logicalId] = {
          entryRev,
          updatedAt: below ? justBefore(updatedAt) : updatedAt,
          deviceId: changed || !previous || below ? deviceId : previous.deviceId,
          binding: candidate.binding,
          secret: candidate.secret,
        };
        // Typed here over a value of a received slot (not above a tombstone, not a held conflict) —
        // not a received password repaired onto a name whose removed account the record still knows
        // (`carryRepairedKnowledge`, rule 1 of the ninth round): it goes out above that one, as received.
        const overReceived = !!previous && !previous.tombstone && !previous.held && previous.hash !== hash && !!meta.imported[candidate.logicalId];
        // Typed over a password whose mark of having been received only a repair carried here
        // (`carriedReceived`): typed here, as on `main` (eleventh round, "M3": a device away while
        // the account was repaired away and back kept its typed password on `main`, here it followed
        // an older one sent again above the absence tombstones of a device on 0.9.0). Also where the
        // record under the name is a tombstone of another device the carried slot stood above: on
        // `main` the repair wrote the slot's password there as this device's own (H1, the device that
        // repaired types after going away and back, then followed an older one a device on 0.9.0 sent).
        const carried = meta.carriedReceived?.[candidate.logicalId];
        const overCarried =
          !!previous && !previous.held && !!meta.imported[candidate.logicalId] && carried !== undefined && carried !== hash;
        // The mark under the account's old name goes with it: a repair here writes no value under
        // the new name, so a device on 0.8.7 that wrote its password there was read under the old
        // name; on `main` the repaired value stood above it and the slot was typed here (eleventh
        // round, H1: a device away typed over a carried password and then followed the older one).
        // Typed in the save that brings the slot onto this name with a repair, over a tombstone this
        // device wrote here itself (the absence a repair left, not a removal): typed here, not
        // received. On `main` the record there was the tombstone another device wrote, without the
        // mark, and the password stayed as this device's own (twelfth round, own tombstone on `main`,
        // search seed 601933). Without a note of the slot's name yet (the first round after the
        // update), a record of this device for the same user at another address no account here
        // lists any more says the slot came from there.
        const repairedHere =
          namesBefore[candidate.slot] !== undefined
            ? namesBefore[candidate.slot] !== candidate.logicalId
            : Object.entries(meta.entries).some(
                ([other, record]) =>
                  other !== candidate.logicalId &&
                  !record.tombstone &&
                  record.binding.secretType === candidate.binding.secretType &&
                  record.binding.endpoint !== candidate.binding.endpoint &&
                  bindingMatchesExceptFamily({ ...record.binding, endpoint: candidate.binding.endpoint }, candidate.binding, "fold") &&
                  !candidates.some((c) => c.logicalId === other),
              );
        if (changed && !kept && !!previous?.tombstone && !previous.removal && previous.deviceId === deviceId && repairedHere) delete meta.imported[candidate.logicalId];
        if (overCarried) {
          delete meta.imported[candidate.logicalId];
          const old = bridgeIdOf(candidate.binding);
          if (old) delete meta.imported[old];
        }
        const typedOver = overReceived && !overCarried && !removalNoted(meta, candidate.logicalId);
        // Above a tombstone this device found for an account still here, the
        // password goes out — as this device's entry, so its to take back.
        meta.entries[candidate.logicalId] = {
          // Unchanged, the record keeps what it knew besides (the revision seen).
          ...(changed || !previous ? {} : previous),
          ...(typedOver || (!changed && previous?.typedOver) ? { typedOver: true as const } : {}),
          // Typed here (`typed`): not a kept password, not a baseline sent below what it knew.
          ...((changed || !previous) && !kept && !below && !previous?.renew ? { typed: true as const } : {}),
          hash,
          entryRev,
          updatedAt,
          deviceId: below ? previous!.deviceId : entries[candidate.logicalId].deviceId,
          binding: candidate.binding,
        };
      }

      // A tombstone deletes a credential on other devices, so only an act
      // writes one: "Remove account" on this device (`retireSecret`). An
      // account that is merely gone from this device — its address repaired,
      // folded into another, taken away by the settings profile — is no
      // removal: another device may still sign in with that very password
      // (review 2026-11-25; the comparison of lists that inferred one took
      // the password of every other device on a repaired address).
      //
      // An account in lower case had ONE name until the current types (its
      // old name was its name): what removed it here also closes its old name
      // here, so a value a device on 0.8.7 writes under it later reaches no
      // other account ("Alice" beside a removed "alice"). Remembered on this
      // device only (`closedOldNames`), and only until the same account is
      // here again (`reopenOldNames`).
      const closeOldName = (binding: SecretBinding) => {
        if (!isShareableSecretType(binding.secretType) || binding.user !== binding.user.toLowerCase()) return;
        const old = canonicalSecretId({ ...binding, secretType: bridgeSecretTypeOf(binding.secretType) });
        meta.closedOldNames = { ...(meta.closedOldNames ?? {}), [old]: stamp };
      };
      const noteRemoved = (id: string, at: string, binding: SecretBinding) => {
        meta.removedIds = { ...(meta.removedIds ?? {}), [id]: { at, binding: { ...binding } } };
      };
      const tombstone = (id: string, retired: RetiredBinding) => {
        const { removedAt, pending: _pending, begun: _begun, withProfile: _withProfile, ...removed } = retired;
        // The moment of the act, not of this round (review 2026-11-25, second round).
        const at = removedAt ?? stamp;
        let previous = meta.entries[id];
        // Removed before any export of this version moved the record to the
        // account's current name: what this device knew under its old name
        // is what it knew about this account (round twelve, as on main) —
        // unless another account here still goes by that old name.
        const old = bridgeIdOf(removed);
        const oldFree = !!old && !candidates.some((candidate) => bridgeIdOf(candidate.binding) === old);
        const known = old ? meta.entries[old] : undefined;
        const knownOld = !!known && !known.tombstone && isBridgeSecretType(known.binding.secretType) && oldFree;
        if (!previous && knownOld && !known!.alias) previous = { ...known!, binding: removed };
        if (currentIds.has(id)) return;
        // Whatever this device knew of the name — a tombstone of its own
        // earlier removal (the account came back), or a password — the
        // tombstone goes out one revision above it; what the document holds
        // above that is answered by the import (`RemovalState`). A name this
        // device knows nothing of (it got the account through the profile
        // and removed it at once) is only noted: the import answers the first
        // value it finds under it, so a name nobody ever published gets no
        // tombstone.
        if (!previous) {
          if (isShareableSecretType(removed.secretType)) {
            noteRemoved(id, at, removed);
            closeOldName(removed);
          }
          return;
        }
        const binding = isShareableSecretType(previous.binding.secretType) ? previous.binding : removed;
        if (!isShareableSecretType(binding.secretType)) return;
        const entryRev = Math.max(previous.entryRev, previous.heldRev ?? 0, floorOf(meta, id)) + 1;
        entries[id] = { entryRev, updatedAt: at, deviceId, binding, tombstone: true };
        meta.entries[id] = { hash: "", entryRev, updatedAt: at, deviceId, binding, tombstone: true, removal: true };
        delete meta.imported[id];
        noteRemoved(id, at, binding);
        closeOldName(binding);
        // The old place too (review 2026-11-18, X1): no updated device writes
        // there any more, so the password of a removed account stayed in it
        // for good. Only a name this device knows for this account — its own
        // record from before the update, or one it read for it — and only
        // while no other account here can mean that name (the twin rule of
        // reading, `oldNameId`).
        if (knownOld) {
          const oldRev = known!.entryRev + 1;
          entries[old!] = { entryRev: oldRev, updatedAt: at, deviceId, binding: known!.binding, tombstone: true };
          const { alias: _alias, moved: _moved, ...rest } = known!;
          meta.entries[old!] = { ...rest, hash: "", entryRev: oldRev, updatedAt: at, deviceId, tombstone: true, removal: true };
          noteRemoved(old!, at, known!.binding);
        }
      };
      // The profile took the account away (removed elsewhere — said by the
      // profile import, never read from a list): what this device published
      // for it itself (above a tombstone too), or carried by a repair (`moved`), is taken back with
      // a tombstone one revision above it — under its name, and under every
      // earlier address of the same user that no account here has any more
      // (an address repaired before writes nothing under the old name, so its
      // password would stay for good). A password this device only took from
      // the sync is the publisher's to take back.
      const restore = (left: SecretBinding) => {
        for (const [id, previous] of Object.entries(meta.entries)) {
          if (previous.tombstone || knownIds.has(id) || !isShareableSecretType(previous.binding.secretType) || previous.binding.secretType !== left.secretType) continue;
          if (!bindingMatchesExceptFamily({ ...previous.binding, endpoint: left.endpoint }, left, "fold")) continue;
          if (!previous.moved && previous.deviceId !== deviceId) continue;
          const entryRev = previous.entryRev + 1;
          entries[id] = { entryRev, updatedAt: stamp, deviceId, binding: previous.binding, tombstone: true };
          const { moved: _moved, ...rest } = previous;
          meta.entries[id] = { ...rest, hash: "", entryRev, updatedAt: stamp, deviceId, tombstone: true };
        }
      };
      // The first export on a record of a version that told a removal by
      // comparing lists (`notesRemovals`) writes what that version would
      // have written in its next round: a mailbox removed on 0.9.0 wrote no
      // note, and the app may update before its next round (review
      // 2026-11-26, fourth round, S1). The tombstone of an absence, as that
      // version wrote it (fifth round, U2); not for a repaired address
      // (review 2026-11-25).
      if (!meta.notesRemovals) {
        for (const id of inferPendingRemovals(meta, candidates, knownIds, ready, read)) {
          const previous = meta.entries[id]!;
          const entryRev = previous.entryRev + 1;
          entries[id] = { entryRev, updatedAt: stamp, deviceId, binding: previous.binding, tombstone: true };
          const { moved: _moved, ...rest } = previous;
          meta.entries[id] = { ...rest, hash: "", entryRev, updatedAt: stamp, deviceId, tombstone: true };
          closeOldName(previous.binding);
        }
      }
      const takenBack: SecretBinding[] = [];
      for (const [id, removed] of Object.entries(meta.retired ?? {})) {
        // A list that may not be whole yet cannot say the account is gone.
        if (!ready(removed.service)) continue;
        delete meta.retired![id];
        // A note whose removal a crash cut off (`pending`): still listed, the
        // account was never removed — no tombstone, nothing taken back (ninth
        // round, M1). Listed is by name: an account added again under it, or a
        // second account of that name, counts as never removed as well (a
        // named limit, docs/engineering/Secrets_Removal_Rules.md). Gone from
        // the list, the removal took place.
        if (removed.pending && knownIds.has(id)) continue;
        // Listed again with a password of its own — added again, or another
        // account of that user repaired onto the name — the removal ends: that
        // password goes out above all known under the name. Listed again with
        // an empty slot, the removed account's password still goes, as on
        // main: the slot stays empty (`markNewEmptySlots`) and a newer one from
        // elsewhere reaches it (seventh and eighth round, H2, S3: no removed
        // account gets its password back). The tombstone is the act's, and the
        // slot listed here holds nothing it could take.
        if (knownIds.has(id) && currentIds.has(id)) continue;
        const { withProfile: _w, removedAt: _r, pending: _p, begun: _b, ...left } = removed;
        if (!removed.withProfile) tombstone(id, removed);
        takenBack.push(left);
      }
      // "Remove account" — or the profile's removal — also takes back what
      // this device published for the account under an earlier address; after
      // every removal of the round, so an earlier address removed in the same
      // round gets its own tombstone, not one above a taking back (review
      // 2026-11-27, sixth round, the comparison with 0.9.0).
      for (const left of takenBack) restore(left);
      if (meta.retired && Object.keys(meta.retired).length === 0) delete meta.retired;

      // Every tombstone this device knows goes out again as it is — the
      // shared document has it, and a device that left it out would import
      // every round. Of the old types only the ones "Remove account" wrote
      // here (`removal`); an entry of an old type is otherwise never written.
      for (const [id, previous] of Object.entries(meta.entries)) {
        if (!previous.tombstone || entries[id] || currentIds.has(id) || previous.alias) continue;
        if (!isShareableSecretType(previous.binding.secretType) && !(previous.removal && isBridgeSecretType(previous.binding.secretType))) continue;
        republish(id, previous);
      }

      // A removal written in this round is open: the document is read for it.
      // ...and so is a slot that waits for the document (`sinceLoss`, a carry without a version).
      waiting ||= openRemoval(meta) || Object.values(meta.entries).some((entry) => entry.sinceLoss);
      if (stableStringify(meta) !== asRead) await host.writeMeta(meta);
      return {
        format: "plainva-secrets",
        version: 1,
        bundleRev: Math.max(0, ...Object.values(entries).map((e) => e.entryRev)),
        updatedAt: stamp,
        entries,
      };
  }

  async function importBundle(bundle: SecretsBundle): Promise<SecretsImportResult> {
      // Fatal boundary: validate the complete decrypted document before reading
      // candidates or touching metadata/keychain state.
      assertSecretsBundleStructure(bundle);

      const originalMeta = await host.readMeta();
      const mark = await markerFor(originalMeta);
      const meta = cloneMeta(originalMeta);
      noteTypedBefore(meta, await host.deviceId());
      const sealed = await sealSecretsMeta(meta, mark);
      dropLostOldNames(meta, mark);
      const { candidates, ready } = await readCandidates(host);
      beginRemovedNames(meta, candidates, ready);
      await baselineAfterLoss(meta, candidates, mark, ready);
      const key = await settledKey(mark, bundle, candidates);
      const afterLoss = Object.values(meta.entries).some((entry) => entry.sinceLoss);
      if (meta.settled === key && !sealed && !afterLoss) return { ...emptyImportResult(), settled: true };
      const byId = new Map(candidates.map((candidate) => [candidate.logicalId, candidate]));
      const operations: Array<{
        logicalId: string;
        entry: SecretEntry;
        candidate: LocalSecretCandidate;
        viaOldName: boolean;
      }> = [];
      const result = emptyImportResult();
      // Something that waits for a whole list leaves the import open, so the
      // next import, on a whole list, is not skipped (`settledKey`; review
      // 2026-11-27, sixth round, rule L3): a carry of a repaired slot, or an
      // old name of a kind whose list may not be whole.
      let notWhole = candidates.some((candidate) => !ready(candidate.binding.service) && carryWaits(meta, candidate));
      await carryRepairedKnowledge(meta, candidates, mark, ready, bundle, await host.deviceId(), now());
      // What the document holds under a name a slot left with a repair (twelfth
      // round, K1): `main` has the tombstone of an absence there, one above what
      // the device that wrote it knew; at least one above what is there now.
      for (const former of Object.keys(meta.leftPending ?? {})) {
        const there = bundle.entries[former];
        const below = Math.max(meta.repairRevs?.[former] ?? 0, there && !there.tombstone ? there.entryRev + 1 : 0);
        if (below > (meta.leftBelow?.[former] ?? 0)) meta.leftBelow = { ...(meta.leftBelow ?? {}), [former]: below };
      }
      delete meta.leftPending;
      for (const [former, below] of Object.entries(meta.leftBelow ?? {})) {
        const there = bundle.entries[former];
        if (there && !there.tombstone && there.entryRev >= below) delete meta.leftBelow![former];
      }
      if (meta.leftBelow && Object.keys(meta.leftBelow).length === 0) delete meta.leftBelow;
      await carryOldKnowledge(meta, candidates, mark, ready);
      await markNewEmptySlots(meta, candidates, ready, mark);
      noteSlotNames(meta, candidates, ready);
      reopenOldNames(meta, candidates);
      openRemovedIds(meta, candidates);
      const closedOldName = (id: string) => !!meta.oldNameTombstones?.[id] || !!meta.closedOldNames?.[id];
      // A tombstone this device knows under an old name stops values under
      // it — except its own one from "Remove account" once that account is
      // here again (`removedIds` opened): a value written there since is that
      // account's.
      const tombstonedName = (id: string) => meta.entries[id]?.tombstone === true && !(meta.entries[id].removal && !meta.removedIds?.[id]);
      // What this device knew under each old name when the round began. An
      // entry under an old name that carries the password the device already
      // knew there is no news (round nine): a device back on 0.8.7 publishes
      // it again with its own time, and that time must not cover a newer
      // password in the current place.
      const before = cloneMeta(meta);
      const knownUnderOldName = async (id: string, entry: SecretEntry): Promise<boolean> => {
        const known = before.entries[id];
        // The same password at no later revision: a device back on 0.8.7
        // publishing it again. A later revision with that password is a real
        // change back to it on 0.8.7 (round eleven) and is news.
        return (
          !!known && !known.tombstone && !entry.tombstone && mark.owns(known.hash) &&
          entry.entryRev <= known.entryRev && known.hash === (await entryHash(mark, entry))
        );
      };

      const rememberEntry = async (logicalId: string, entry: SecretEntry, alias = false) => {
        meta.entries[logicalId] = {
          hash: await entryHash(mark, entry),
          entryRev: entry.entryRev,
          updatedAt: entry.updatedAt,
          deviceId: entry.deviceId,
          binding: entry.binding,
          tombstone: entry.tombstone,
          ...(alias ? { alias: true } : {}),
        };
      };

      // A password read under the account's old name holds under its current
      // name with the version of the entry it came from — never as a change
      // made here (round eight, R1): no way makes an older password newer. A
      // new revision, time and device come only from a password typed on this
      // device; a newer entry seen later, in either place, wins.
      const recordCurrent = async (candidate: LocalSecretCandidate, entry: SecretEntry) => {
        const hash = await pairMark(mark, candidate.binding, entry.secret);
        const existing = meta.entries[candidate.logicalId];
        if (existing && !existing.tombstone && existing.hash === hash) return;
        meta.entries[candidate.logicalId] = {
          hash,
          entryRev: entry.entryRev,
          updatedAt: entry.updatedAt,
          deviceId: entry.deviceId,
          binding: candidate.binding,
        };
      };

      const rememberOldNameTombstone = (logicalId: string, entry: SecretEntry) => {
        if (meta.oldNameTombstones?.[logicalId] === entry.updatedAt) return;
        meta.oldNameTombstones = { ...(meta.oldNameTombstones ?? {}), [logicalId]: entry.updatedAt };
      };

      // Isolate policy outcomes and build safe write groups. No write can
      // precede a later malformed entry because the full structure is already
      // validated above.
      for (const [logicalId, entry] of Object.entries(bundle.entries)) {
        if (isLegacySecretType(entry.binding.secretType)) {
          const quarantined = {
            reason: "legacy-secret-type" as const,
            secretType: entry.binding.secretType,
            entryRev: entry.entryRev,
            updatedAt: entry.updatedAt,
          };
          if (stableStringify(meta.quarantine[logicalId]) !== stableStringify(quarantined)) {
            meta.quarantine[logicalId] = quarantined;
          }
          result.legacyEntries.push(logicalId);
          recordImportResult(result, logicalId, "rejected", "legacy-secret-type");
          continue;
        }
        const bridged = isBridgeSecretType(entry.binding.secretType);
        if (!isShareableSecretType(entry.binding.secretType) && !bridged) {
          recordImportResult(result, logicalId, "rejected", "unsupported-secret-type");
          continue;
        }

        const previous: SecretsPortMeta["entries"][string] | undefined = meta.entries[logicalId];
        // The slot as it was when the key was lost (`baselineAfterLoss`):
        // taken as unchanged, as on a device whose key is whole.
        const atLoss = !!previous && !previous.tombstone && !!(previous.sinceLoss || previous.unconfirmed) && !previous.held;
        const order = previous ? compareEntryVersion(entry, previous) : 1;
        // A removal this device wrote (`RemovalState`, the rules in
        // docs/engineering/Secrets_Removal_Rules.md): decided by revisions and
        // by whether this device has seen its tombstone in the document —
        // never by comparing two times.
        const removal = meta.removedIds?.[logicalId];
        if (removal && !removal.yielded) {
          const own = previous?.tombstone && previous.removal ? previous : undefined;
          if (!own && !previous && isShareableSecretType(entry.binding.secretType)) {
            // Only noted (this device knew nothing of the name): the first value gets the tombstone.
            if (entry.tombstone) {
              removal.confirmed = true;
            } else {
              meta.entries[logicalId] = { hash: "", entryRev: entry.entryRev + 1, updatedAt: removal.at, deviceId: await host.deviceId(), binding: entry.binding, tombstone: true, removal: true };
              recordImportResult(result, logicalId, "unchanged", "removed-here");
              continue;
            }
          } else if (own) {
            if (entry.tombstone ? order >= 0 : order === 0) {
              removal.confirmed = true;
            } else if (!entry.tombstone && order > 0) {
              // At the tombstone's revision (won the tie): written without it
              // in view. Above it: so too while the tombstone was never the
              // document's entry here; after that, written with it in view.
              if (entry.entryRev <= own.entryRev || !removal.confirmed) {
                meta.entries[logicalId] = { ...own, entryRev: entry.entryRev + 1 };
                recordImportResult(result, logicalId, "unchanged", "removed-here");
                continue;
              }
              removal.yielded = true;
            }
          }
        }
        if (previous) {
          if (order < 0) {
            recordImportResult(result, logicalId, "stale", "older-entry");
            continue;
          }
          // A slot new and empty for its name (`markNewEmptySlots`) takes no
          // entry this device saw there and did not take (`heldSeen`), nor one
          // that is not newer than it: an account repaired away and removed,
          // a new one under its earlier address (ninth round). Seen is an
          // entry, not a revision (ninth round, rule 2): an entry of the same
          // revision this device never saw — typed on a new device, or on
          // 0.9.0, before its first round — is news, and reaches it.
          if (
            !atLoss && !previous.tombstone && !entry.tombstone && !!previous.heldSeen && compareEntryVersion(entry, previous.heldSeen) <= 0 &&
            !byId.get(logicalId)?.secret && previous.hash === (await pairMark(mark, previous.binding, null))
          ) {
            recordImportResult(result, logicalId, "unchanged", "already-current");
            continue;
          }
          if (order === 0) {
            const hash = await entryHash(mark, entry);
            // An empty slot here has the mark of no secret: the entry it came
            // with is the same entry, the slot simply holds nothing.
            const same =
              previous.hash === hash ||
              (!previous.tombstone && !entry.tombstone && previous.hash === (await pairMark(mark, previous.binding, null)));
            // Only a slot the sync knew under that name, on a whole list — on a record this version
            // wrote before (its notes); on one of a version without notes, as that version did (eighth round, S3).
            const lossSlot = byId.get(logicalId);
            const knownSlot = !(meta.notesRemovals || originalMeta?.slotNames) || (!!lossSlot && ready(lossSlot.binding.service) && originalMeta?.slotNames?.[lossSlot.slot] === logicalId);
            const emptyAtLoss = atLoss && knownSlot && !entry.tombstone && previous.hash === (await pairMark(mark, (lossSlot ?? previous).binding, null));
            if (emptyAtLoss) {
              // An empty slot after a lost key (a device moved without its
              // keychain) takes the password of the version it knew.
            } else if (same && Boolean(previous.tombstone) === Boolean(entry.tombstone)) {
              // The document has the version this device knew, with what it holds: confirmed.
              if (previous.unconfirmed || previous.sinceLoss) {
                const { unconfirmed: _u, sinceLoss: _s, ...rest } = previous;
                meta.entries[logicalId] = rest;
              }
              // ...unless the slot of the account here was emptied outside
              // this port (the keychain entry deleted, "Stored access" of a
              // vault no longer listed, which is opened again later) and is
              // not signed out: the password in the document reaches every
              // device that has the account (review 2026-11-26, fourth round,
              // H1). It is read in below like any other.
              const here = byId.get(logicalId);
              // Only a slot the sync knew under that name (its note), on a whole list (eighth round, S3).
              const emptied =
                !entry.tombstone && !!here && !here.secret && !here.signedOutHere && ready(here.binding.service) && meta.slotNames?.[here.slot] === logicalId &&
                previous.hash !== (await pairMark(mark, here.binding, null));
              if (!emptied) {
                recordImportResult(result, logicalId, "unchanged", "already-current");
                continue;
              }
            } else if (atLoss) {
              // The same version with another password than the slot holds
              // after a lost key: held here, neither overwritten nor
              // published (round twelve).
              meta.entries[logicalId] = { ...seenNotTaken(previous, entry), held: previous.hash };
              recordImportResult(result, logicalId, "rejected", "local-secret-conflict");
              continue;
            } else {
              recordImportResult(result, logicalId, "rejected", "version-collision");
              continue;
            }
          }
        }

        // The type of a local account this entry may speak for: its own, or —
        // for an entry of a client up to 0.8.7 — the current one of that kind.
        const localType = bridged ? currentSecretTypeOf(entry.binding.secretType as Parameters<typeof currentSecretTypeOf>[0]) : entry.binding.secretType;
        const sameType = (item: LocalSecretCandidate) => item.binding.secretType === localType;
        // An id match is never sufficient by itself: type and endpoint binding
        // must still agree. Family alone may differ because it is a catalog
        // label rather than a credential destination.
        const direct = bridged ? undefined : byId.get(logicalId);
        const exactCandidate = bridged
          ? undefined
          : (direct && sameType(direct) && bindingMatchesExceptFamily(entry.binding, direct.binding) ? direct : undefined) ??
            candidates.find((item) => sameType(item) && bindingMatches(entry.binding, item.binding)) ??
            candidates.find((item) => sameType(item) && bindingMatchesExceptFamily(entry.binding, item.binding));
        // An entry of a client up to 0.8.7 carries the user lower-cased,
        // whatever its spelling was. It reaches the account it names when
        // exactly one account here could be meant — never one of two that
        // differ only in case. Whether an entry is old is said by its type,
        // its place in the document, never by the spelling of its user: an
        // old client keeps the type of every entry it writes back, and a
        // current one never writes an old type (review 2026-11-18, round six).
        // Which account an old name means — the one of two that differ only
        // in case, or none — is read from the whole list: on one that may not
        // be whole the other may be the one left out (review 2026-11-27,
        // sixth round, M4). Such an entry waits.
        const oldNameOf = exactCandidate ? bridgeIdOf(exactCandidate.binding) : null;
        if (!ready(entry.binding.service) && (bridged || (oldNameOf && bundle.entries[oldNameOf]))) {
          notWhole = true;
          recordImportResult(result, logicalId, "unchanged", "list-not-whole");
          continue;
        }
        const foldMatches = bridged
          ? candidates.filter((item) => sameType(item) && bindingMatchesExceptFamily(entry.binding, item.binding, "fold"))
          : [];
        // Two accounts here that differ only in case: an entry from 0.8.7
        // cannot say which one it means, so it is read for neither. A tombstone
        // among them is remembered, not applied.
        if (foldMatches.length > 1) {
          if (entry.tombstone) rememberOldNameTombstone(logicalId, entry);
          recordImportResult(result, logicalId, "unchanged", "old-name-not-taken");
          continue;
        }
        const legacyCandidate = foldMatches.length === 1 ? foldMatches[0] : undefined;
        // ...and only as its old name, one way (`oldNameId`): never a
        // tombstone, never after a tombstone for that name was seen here, and
        // only when it is newer than the current entry of that account. On a
        // tie the current entry stands.
        if (legacyCandidate) {
          const exact = bundle.entries[legacyCandidate.logicalId];
          const retiredName = tombstonedName(logicalId) || closedOldName(logicalId);
          if (entry.tombstone) rememberOldNameTombstone(logicalId, entry);
          if (entry.tombstone || retiredName || (exact && !(entry.updatedAt > exact.updatedAt))) {
            recordImportResult(result, logicalId, "unchanged", exact ? "superseded-by-exact-entry" : "old-name-not-taken");
            continue;
          }
          if (exact && (await knownUnderOldName(logicalId, entry))) {
            recordImportResult(result, logicalId, "unchanged", "already-current");
            continue;
          }
          // A password this device carried here with a repair (`movedAt`), against an entry under the
          // old spelling written before that repair: a device up to 0.8.7 never sees the current
          // spelling, and moving the account there it wrote its own older password, newer only by
          // time (the carried entry keeps the time of its version). On `main` the repair wrote the
          // slot's password anew, above it: here it goes out anew too (`renew`), and the entry is
          // not taken (search seed 711330). Only another password, of this device's own: a password
          // received, or the same one, sent anew climbs over one typed elsewhere meanwhile (search
          // seeds 710634 and 700294). And only over an older password: one this device knows under
          // that old name (its record there carries the entry's mark). A password a device on 0.8.7
          // typed in the save that repairs is new, and the one carried here does not climb over it
          // (search seed 502383: a removed password came back with it).
          const carriedHere = meta.entries[legacyCandidate.logicalId];
          if (
            exact && legacyCandidate.secret && carriedHere?.movedAt && entry.updatedAt < carriedHere.movedAt &&
            !carriedHere.tombstone && carriedHere.entryRev === exact.entryRev && carriedHere.deviceId === exact.deviceId && carriedHere.deviceId === (await host.deviceId()) &&
            stableStringify(entry.secret) !== stableStringify(legacyCandidate.secret) &&
            !!meta.entries[logicalId] && !meta.entries[logicalId]!.tombstone &&
            meta.entries[logicalId]!.hash === (await pairMark(mark, entry.binding, entry.secret)) &&
            carriedHere.hash === (await pairMark(mark, legacyCandidate.binding, legacyCandidate.secret))
          ) {
            meta.entries[legacyCandidate.logicalId] = { ...carriedHere, renew: true };
            recordImportResult(result, logicalId, "unchanged", "superseded-by-exact-entry");
            continue;
          }
        }
        // The current entry of an account whose old name carries a NEWER
        // password (a device up to 0.8.7 changed it): that one is read.
        const oldName = exactCandidate ? oldNameId(exactCandidate, candidates, ready) : null;
        const oldEntry = oldName ? bundle.entries[oldName] : undefined;
        if (
          oldEntry && isBridgeSecretType(oldEntry.binding.secretType) && !oldEntry.tombstone &&
          !tombstonedName(oldName!) && !closedOldName(oldName!) &&
          oldEntry.updatedAt > entry.updatedAt &&
          !(await knownUnderOldName(oldName!, oldEntry))
        ) {
          recordImportResult(result, logicalId, "unchanged", "superseded-by-later-entry");
          continue;
        }
        const candidate = exactCandidate ?? legacyCandidate;
        const viaOldName = !!candidate && candidate.logicalId !== logicalId && !exactCandidate;
        // The old name and the exact one of one account share one record of having been imported.
        // Received under the old spelling of a name (an entry a device up to
        // 0.8.7 wrote) counts for a slot whose mark of having received only a
        // repair carried here only where the entry's own name was received: on
        // `main` the slot was written anew under the new name, typed there, and
        // an older password a device on 0.8.7 sends again under the old
        // spelling does not replace it (twelfth round, K4).
        // A second account the sync filled here follows as received while it holds what the sync left in it (`twinLeft`).
        const twinHolds = !!candidate && !!candidate.secret && meta.twinLeft?.[candidate.slot] !== undefined && meta.twinLeft[candidate.slot] === (await pairMark(mark, candidate.binding, candidate.secret));
        const pairImported = !!meta.imported[logicalId] || (!!candidate && !!meta.imported[candidate.logicalId] && !(viaOldName && meta.carriedReceived?.[candidate.logicalId] !== undefined)) || twinHolds;

        // An entry for no account listed here, of a kind whose list may not
        // be whole: nothing is decided from it — not remembered, not reported
        // as waiting — until a round whose list is (`ListsReady`). Only its
        // revision is noted beside a password this device knows under that
        // name (seen, not taken): a password typed here meanwhile goes out
        // above it once the list is whole, as on `main`, which remembers what
        // it reads there (twelfth round, own tombstone on `main`, search seed
        // 401387).
        if (!candidate && !ready(entry.binding.service)) {
          const known = meta.entries[logicalId];
          if (known && !known.tombstone) meta.entries[logicalId] = seenNotTaken(known, entry);
          notWhole = true;
          recordImportResult(result, logicalId, "unchanged", "list-not-whole");
          continue;
        }
        if (!candidate && entry.tombstone) {
          await rememberEntry(logicalId, entry);
          delete meta.imported[logicalId];
          recordImportResult(result, logicalId, "unchanged", "tombstone-no-local-secret");
          continue;
        }
        if (!candidate) {
          // An entry of a client up to 0.8.7 beside the current one of the
          // same account waits with it, not as a second account.
          const waitsWithCurrent =
            bridged &&
            Object.values(bundle.entries).some(
              (other) => other.binding.secretType === localType && bindingMatchesExceptFamily(other.binding, entry.binding, "fold"),
            );
          // Not waiting either: the password of an account that was on this
          // device and is gone (its record is here), or of an address an
          // account here no longer has — the same user, the same kind, on
          // another server. Since nothing infers a removal any more (review
          // 2026-11-25), a repaired address leaves its old entry in the
          // document; it is no account this device still has to receive.
          // It is read as soon as an account here has that address.
          const removedHere = Object.values(meta.removedIds ?? {}).some(
            (state) => !!state.binding && bindingMatchesExceptFamily({ ...entry.binding, endpoint: state.binding.endpoint }, state.binding, "fold"),
          );
          // …or of the same user and service as a password this device has a record of, under another address.
          const knownUser = Object.values(meta.entries).some(
            (record) => !record.alias && bindingMatchesExceptFamily({ ...entry.binding, endpoint: record.binding.endpoint }, record.binding, "fold"),
          );
          const elsewhereHere =
            !!previous ||
            removedHere ||
            knownUser ||
            candidates.some(
              (item) =>
                sameType(item) &&
                bindingMatchesExceptFamily({ ...entry.binding, endpoint: item.binding.endpoint }, item.binding, bridged ? "fold" : "exact"),
            );
          if (elsewhereHere && !direct) {
            recordImportResult(result, logicalId, "unchanged", "address-changed-here");
            continue;
          }
          if (!waitsWithCurrent) result.unknownAccounts.push(logicalId);
          recordImportResult(
            result,
            logicalId,
            "rejected",
            direct ? "binding-mismatch" : "unknown-account",
          );
          continue;
        }

        // A tombstone never empties the slot of an account that is still on
        // this device (review 2026-11-25). The account leaves a device with
        // the settings profile, which takes its slot along; a tombstone for
        // an account still here is another device's view — a device on 0.9.0
        // or 0.8.7 still writes one for an address it repaired, and applied,
        // it took a working password. It is remembered, and the password this
        // device holds goes out above it at its next export, as its own.
        if (entry.tombstone) {
          await rememberEntry(logicalId, entry);
          // What the slot holds now is what the sync left in it (rule R, `slotLeft`).
          meta.entries[logicalId] = { ...meta.entries[logicalId]!, slotMark: await pairMark(mark, entry.binding, candidate.secret) };
          recordImportResult(result, logicalId, "unchanged", candidate.secret ? "account-still-here" : "tombstone-no-local-secret");
          continue;
        }
        // Signed out on this device: a password from elsewhere does not sign
        // it in again. Seen, not taken — a sign-in here goes out above it.
        if (candidate.signedOutHere) {
          if (previous && !previous.tombstone) meta.entries[logicalId] = seenNotTaken(meta.entries[logicalId]!, entry);
          recordImportResult(result, logicalId, "unchanged", "signed-out-here");
          continue;
        }
        // The password that left the name with a repair, below the tombstone
        // of the absence `main` has there (`absentBelow`): not received into
        // the account connected anew under it (twelfth round). Also where the
        // record comes under the account's earlier id (`alias`, a device on
        // 0.8.7 writes there): on `main` the tombstone under the slot's id
        // stayed above it and the account stayed empty (review of the eleventh
        // round, B, search seed 703862: filled from that record, the slot later
        // repaired onto the name went out one revision too low there).
        const belowId = candidate.logicalId;
        const below = meta.absentBelow?.[belowId];
        if (below !== undefined) {
          if (!candidate.secret && entry.entryRev < below) {
            await rememberEntry(logicalId, entry);
            recordImportResult(result, logicalId, "unchanged", "address-changed-here");
            continue;
          }
          delete meta.absentBelow![belowId];
          if (Object.keys(meta.absentBelow!).length === 0) delete meta.absentBelow;
        }
        // A password typed here and never received through the sync is not
        // replaced from elsewhere; one that came through the sync follows.
        if (!entry.tombstone && candidate.secret && !pairImported) {
          if (stableStringify(candidate.secret) !== stableStringify(entry.secret)) {
            // Seen and not taken: a password typed here later goes out above
            // it — after a lost key, beside a held slot, or beside this
            // device's own password (round twelve; F73).
            if (previous) meta.entries[logicalId] = seenNotTaken(meta.entries[logicalId]!, entry);
            recordImportResult(result, logicalId, "rejected", "local-secret-conflict");
            continue;
          }
          await rememberEntry(logicalId, entry, viaOldName);
          if (viaOldName) await recordCurrent(candidate, entry);
          recordImportResult(result, logicalId, "unchanged", "already-current");
          continue;
        }
        operations.push({ logicalId, entry, candidate, viaOldName });
      }

      // Apply each independent slot group against its own snapshot. The first
      // snapshot per slot is retained so a metadata failure can roll back every
      // successful group as one transaction.
      const initialSnapshots = new Map<string, unknown>();
      const successfulSlots = new Set<string>();
      const restoreSlot = async (slot: string, previous: unknown) => {
        if (previous == null) await host.removeSlot(slot);
        else await host.writeSlot(slot, previous);
      };

      for (const { logicalId, entry, candidate, viaOldName } of operations) {
        let previous: unknown;
        try {
          previous = await host.readSlot(candidate.slot);
        } catch {
          recordImportResult(result, logicalId, "error", "slot-read-failed");
          continue;
        }
        if (!initialSnapshots.has(candidate.slot)) {
          initialSnapshots.set(candidate.slot, previous);
        }

        try {
          // Only values come here: a tombstone never empties a slot (above).
          await host.writeSlot(candidate.slot, candidate.apply(entry.secret!));
          // A carry that waits for a whole list takes nothing away the import
          // found under the new name since (seventh round, S2): the slot holds
          // the document's password of that name now. The floor of the old
          // name still goes along; the note follows the slot.
          if (!viaOldName && logicalId === candidate.logicalId && carryWaits(meta, candidate)) noteCarriedFloor(meta, candidate);
          // Filled under a name another account here holds a password under that
          // was not received (a second account of that user at that server): the
          // slot filled is received, the name is not — the other account's
          // password stays typed here, as on `main`, which fills no second
          // account (twelfth round, K5: the mark of the name made a password
          // typed there follow one sent from elsewhere later).
          const twinFill = !meta.imported[logicalId] && candidates.some((other) => other !== candidate && other.logicalId === candidate.logicalId && other.secret);
          if (!twinFill) meta.imported[logicalId] = true;
          else meta.twinLeft = { ...(meta.twinLeft ?? {}), [candidate.slot]: await pairMark(mark, candidate.binding, entry.secret) };
          // Read under its old name (`oldNameId`): the account's exact name was written with it.
          if (viaOldName) meta.imported[candidate.logicalId] = true;
          // What the sync left in a slot whose mark of having received a repair carried (`carriedReceived`).
          if (meta.carriedReceived?.[candidate.logicalId] !== undefined) {
            meta.carriedReceived[candidate.logicalId] = await pairMark(mark, candidate.binding, entry.secret);
          }
          await rememberEntry(logicalId, entry, viaOldName);
          if (viaOldName) await recordCurrent(candidate, entry);
          successfulSlots.add(candidate.slot);
          recordImportResult(result, logicalId, "imported");
        } catch {
          try {
            await restoreSlot(candidate.slot, previous);
          } catch {
            throw new SecretPolicyError("secret slot rollback failed");
          }
          recordImportResult(result, logicalId, "error", "slot-write-failed");
        }
      }

      // Settled when nothing is left open: no slot failed, no account is
      // waiting, no retired entry asks to be reported again.
      const open = notWhole || result.errors.length > 0 || result.unknownAccounts.length > 0 || result.legacyEntries.length > 0;
      // Taken against the slots as they are now: what this import wrote is the
      // state the next round finds.
      const settled = open ? undefined : successfulSlots.size > 0 ? await settledKey(mark, bundle, await host.candidates()) : key;
      if (meta.settled !== settled) {
        if (settled) meta.settled = settled;
        else delete meta.settled;
      }
      // The loss ends with this import, which read the document (round
      // twelve): what is held stays held, an ordinary local conflict; a
      // baseline the document has nothing as new for is unconfirmed.
      for (const [id, record] of Object.entries(meta.entries)) {
        if (!record.sinceLoss) continue;
        const { sinceLoss: _ended, ...rest } = record;
        const entry = bundle.entries[id];
        const unconfirmed = !record.held && !record.tombstone && (!entry || compareEntryVersion(entry, record) < 0);
        meta.entries[id] = unconfirmed ? { ...rest, unconfirmed: true } : rest;
      }
      // A round that changes nothing writes nothing (round eleven, F68):
      // compared, not assumed.
      if (stableStringify(meta) === stableStringify(originalMeta)) return result;

      try {
        await host.writeMeta(meta);
      } catch {
        let rollbackFailed = false;
        for (const slot of [...successfulSlots].reverse()) {
          try {
            await restoreSlot(slot, initialSnapshots.get(slot));
          } catch {
            rollbackFailed = true;
          }
        }
        throw new SecretPolicyError(
          rollbackFailed
            ? "secret metadata write and credential rollback failed"
            : "secret metadata write failed; credential writes rolled back",
        );
      }
      return result;
  }
}
