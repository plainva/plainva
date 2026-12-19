import type { CloudAccountRecord, CloudProviderFamily, CloudServiceId } from "@plainva/ui";
import {
  cardSignInState,
  familyOfCalDavUrl,
  cardGrantHere,
  familyOfMailAccount,
  familyOfPimProvider,
  familyOfSyncProvider,
  cardIdentityKey,
  identityKey,
  type SyncProviderId,
  verifiedProviderIdentityKey,
  verifiedProviderIdentityOf,
  type VerifiedProviderIdentity,
} from "@plainva/ui";
import { mailAccountKind } from "@plainva/ui/mail";
import { getActiveVaultEntry } from "./vaultRegistry";
import { listPimAccounts } from "./pim/pimService";
import { listMobileMailAccounts } from "./mail/mailRuntime";
import { loadCloudAccounts } from "./cloudAccountsStore";
import { accountRowState, deviceSignInStates, type DeviceSignInState } from "./deviceSignIn";
import { getAccountToken } from "./accountBroker";
import { filesViaBrokerToken, readStoredProviderSlot, resolveMobileFileAccess } from "./fileSyncAccess";

/**
 * What the phone calls a cloud ACCOUNT (mobile rework N4.1/N4.2).
 *
 * The three subsystem stores each know one service and none of them knows the
 * account, so the fold lives here — once, for the overview AND the detail. Two
 * copies of it would be worse than the per-service list it replaces: the list
 * and the destination behind its chevron would disagree about what an account
 * is.
 */

export type AccountCard = {
  /** Stable across reloads and safe in a nav path: the record's id, else family + verified e-mail. */
  key: string;
  /**
   * The keys this card had before the record became the key (review
   * 2026-11-18, R2): a page saved in the navigation before the update still
   * finds its card (`findAccountCard`).
   */
  formerKeys?: string[];
  family: CloudProviderFamily;
  /** The identity as the user knows it: the e-mail, or a fallback name. */
  label: string;
  /** Secondary line — for the files card, the vault it belongs to. */
  subtitle?: string;
  services: CloudServiceId[];
  /** The files service is a vault container; its detail is the vault detail. */
  vaultId?: string;
  /** Sign-in state ON THIS DEVICE, for the services that can have one. */
  signIn?: DeviceSignInState;
  /** The registry record, when the account has one — the login needs it. */
  record?: CloudAccountRecord;
  /** Vault that supplied the registry record, also for calendar/mail-only cards. */
  recordVaultId?: string;
  pimAccountId?: string;
  mailAccountId?: string;
  verifiedProviderIdentity?: VerifiedProviderIdentity;
  serviceStates?: Partial<Record<CloudServiceId, DeviceSignInState>>;
};

/**
 * Entries fold into one account when they carry the same family AND the same
 * verified identity — the rule the desktop registry has merged on since stage A.
 *
 * The comment said "verified" long before the code was: the key was built from
 * the LABEL, so two entries of one account whose labels differed stayed apart,
 * and the phone listed accounts the desktop had joined (finding 2026-08-19).
 * The provider-attested identity decides first; an e-mail-shaped label is the
 * fallback for entries that have none yet, and anything else stays its own.
 */
export async function loadAccountCards(): Promise<{ cards: AccountCard[]; records: CloudAccountRecord[] }> {
  const entry = await getActiveVaultEntry();
  const [pim, mail, records] = await Promise.all([
    listPimAccounts(),
    listMobileMailAccounts(),
    loadCloudAccounts(entry.id),
  ]);
  const [pimStates, mailStates] = await Promise.all([
    // The device account has no credential slot: its state is the permission, read where the card is shown.
    deviceSignInStates("pim", entry.id, pim.filter((a) => a.provider !== "device").map((a) => a.id)),
    deviceSignInStates("mail", entry.id, mail.map((a) => a.id)),
  ]);

  const cards: AccountCard[] = [];
  const byKey = new Map<string, AccountCard>();
  const keyOf = (
    family: CloudProviderFamily,
    label: string,
    fallback: string,
    verified?: VerifiedProviderIdentity,
  ) =>
    verified
      ? `${family}|verified:${verifiedProviderIdentityKey(verified)}`
      : `${family}|${cardIdentityKey(family, label) ?? `#${fallback}`}`;
  // The keys a card had before (`findAccountCard`): the one above, and the one
  // of the builds up to 0.8.7, which folded the label of every family.
  const formerKeysOf = (family: CloudProviderFamily, label: string, fallback: string, verified?: VerifiedProviderIdentity) => [
    ...new Set([keyOf(family, label, fallback, verified), verified ? keyOf(family, label, fallback, verified) : `${family}|${identityKey(label) ?? `#${fallback}`}`]),
  ];
  // A card that has its registry record is that record's card, whatever its
  // rows are labelled (review 2026-11-18, R1): one record never makes two
  // cards — a calendar labelled "Alice@icloud.com" and a mailbox labelled
  // "alice@icloud.com" of one record are one card — and two records never
  // share one, since their ids differ.
  const cardKey = (
    record: CloudAccountRecord | undefined,
    family: CloudProviderFamily,
    label: string,
    fallback: string,
    verified?: VerifiedProviderIdentity,
  ) => (record ? `record:${record.id}` : keyOf(family, label, fallback, verified));
  const recordFor = (family: CloudProviderFamily, label: string, verified?: VerifiedProviderIdentity) => {
    if (verified) {
      const key = verifiedProviderIdentityKey(verified);
      const byIdentity = records.find(
        (r) => r.family === family
          && r.verifiedProviderIdentity
          && verifiedProviderIdentityKey(r.verifiedProviderIdentity) === key,
      );
      if (byIdentity) return byIdentity;
    }
    const identity = cardIdentityKey(family, label);
    const matches = records.filter(
      (r) => r.family === family && (identity ? cardIdentityKey(family, r.label) === identity : r.label === label),
    );
    return matches.length === 1 && (!verified || !matches[0].verifiedProviderIdentity) ? matches[0] : undefined;
  };
  const add = (card: AccountCard) => {
    const merged = byKey.get(card.key);
    if (!merged) {
      byKey.set(card.key, card);
      cards.push(card);
      return;
    }
    for (const s of card.services) if (!merged.services.includes(s)) merged.services.push(s);
    merged.vaultId = merged.vaultId ?? card.vaultId;
    if (card.formerKeys) merged.formerKeys = [...new Set([...(merged.formerKeys ?? []), ...card.formerKeys])];
    merged.record = merged.record ?? card.record;
    merged.pimAccountId ??= card.pimAccountId;
    merged.mailAccountId ??= card.mailAccountId;
    merged.verifiedProviderIdentity ??= card.verifiedProviderIdentity;
    merged.serviceStates = { ...merged.serviceStates, ...card.serviceStates };
  };

  // Files first: its destination can disconnect and remove, the others cannot.
  if (entry.provider) {
    const family = familyOfSyncProvider(entry.provider as SyncProviderId);
    // The card names the ACCOUNT, not the vault: a files connection labelled
    // "wiki" can never be recognised as the same account as a calendar labelled
    // with an address, so the two stayed apart forever. The vault name is what
    // it always was — a second line (E3).
    // Found by the SERVICE, not by the label: this vault's files connection is
    // exactly the record that carries it, and matching a vault name against an
    // e-mail address never succeeded.
    const stored = records.find((r) => r.services.files?.provider === entry.provider)
      ?? recordFor(family, entry.name ?? "");
    const label = identityKey(stored?.label ?? "") ? stored!.label : entry.name ?? "";
    // A files connection can be configured and still unreachable here — a
    // broker account leaves its own token blank on purpose, and a slot this
    // device never received simply is not there. Saying nothing made the card
    // claim a connection while nothing came through (finding 2026-08-19).
    // A slot that could not be read is no blocked one (review F10).
    const slot = await readStoredProviderSlot(entry.id);
    const access = resolveMobileFileAccess(
      entry.provider,
      slot.value,
      await filesViaBrokerToken(entry.id, entry.provider),
      !!slot.unreadable,
    );
    add({
      key: cardKey(stored, family, label, entry.id, stored?.verifiedProviderIdentity),
      formerKeys: formerKeysOf(family, label, entry.id, stored?.verifiedProviderIdentity),
      family,
      label,
      ...(entry.name && entry.name !== label ? { subtitle: entry.name } : {}),
      services: ["files"],
      vaultId: entry.id,
      record: stored,
      verifiedProviderIdentity: stored?.verifiedProviderIdentity,
      serviceStates: { files: access.signedOut ? "signin" : access.blocked ? "expired" : "active" },
    });
  }
  for (const a of pim) {
    // Catalog suite providers (Apple/Fastmail/…) are CalDAV accounts whose
    // server URL names the family — same detection as the desktop registry.
    const catalogFamily =
      a.provider === "caldav" && typeof a.config?.url === "string" ? familyOfCalDavUrl(a.config.url) : null;
    const family = catalogFamily ?? familyOfPimProvider(a.provider as "caldav" | "google" | "microsoft" | "device");
    const verified = verifiedProviderIdentityOf(a) ?? undefined;
    const bound = records.find(r => r.services.calendar?.pimAccountId === a.id) ?? recordFor(family, a.label, verified);
    add({
      key: cardKey(bound, family, a.label, a.id, verified ?? bound?.verifiedProviderIdentity),
      formerKeys: formerKeysOf(family, a.label, a.id, verified ?? bound?.verifiedProviderIdentity),
      family,
      label: a.label,
      services: ["calendar"],
      record: bound,
      pimAccountId: a.id,
      verifiedProviderIdentity: verified ?? bound?.verifiedProviderIdentity,
      serviceStates: { calendar: a.provider === "device" ? "active" : accountRowState(pimStates.get(a.id) ?? "signin") },
    });
  }
  for (const a of mail) {
    const family = familyOfMailAccount({ kind: mailAccountKind(a), user: a.user, host: a.host });
    const bound = records.find(r => r.services.mail?.mailAccountId === a.id) ?? recordFor(family, a.label);
    add({
      key: cardKey(bound, family, a.label, a.id, bound?.verifiedProviderIdentity),
      formerKeys: formerKeysOf(family, a.label, a.id, bound?.verifiedProviderIdentity),
      family,
      label: a.label,
      services: ["mail"],
      record: bound,
      mailAccountId: a.id,
      verifiedProviderIdentity: bound?.verifiedProviderIdentity,
      serviceStates: { mail: mailStates.get(a.id) ?? "signin" },
    });
  }
  // An account with no service running on this phone is still an account
  // (device finding 2026-10-27): leaving the wizard after the sign-in, before
  // its first service was done, left a signed-in card that no list showed - as
  // if the wizard had deleted it. It is listed with its services off, and the
  // account page switches them on. The desktop lists every record already.
  // Verified records first: a leftover record with only the address must not
  // take the row a verified record of the same account is owed.
  const verifiedFirst = [...records].sort((a, b) => Number(!!b.verifiedProviderIdentity) - Number(!!a.verifiedProviderIdentity));
  for (const record of verifiedFirst) {
    if (cards.some((card) => card.record?.id === record.id)) continue;
    const services = (["files", "calendar", "mail"] as const).filter((service) => !!record.services[service]);
    // A row of this account that found no record above is this account's
    // card, not a second one (review 2026-10-27): the same account by verified
    // identity where both have one. By address only where exactly one record
    // of the family has that address - a work and a personal Microsoft account
    // can share one (second review 2026-10-27); where it is ambiguous, the
    // cards stay apart.
    const recordIdentity = record.verifiedProviderIdentity ? verifiedProviderIdentityKey(record.verifiedProviderIdentity) : null;
    const address = cardIdentityKey(record.family, record.label);
    const addressIsTheAccount = !!address && records.filter((other) => other.family === record.family && cardIdentityKey(other.family, other.label) === address).length === 1;
    const owner = cards.find((card) => {
      if (card.record || card.family !== record.family) return false;
      const cardIdentity = card.verifiedProviderIdentity ? verifiedProviderIdentityKey(card.verifiedProviderIdentity) : null;
      if (cardIdentity && recordIdentity) return cardIdentity === recordIdentity;
      return addressIsTheAccount && cardIdentityKey(card.family, card.label) === address;
    });
    // The key a card of this record alone had before the record became the key.
    const formerKeys = [...formerKeysOf(record.family, record.label, record.id, record.verifiedProviderIdentity), `${record.family}|#${record.id}`];
    if (owner) {
      owner.formerKeys = [...new Set([...(owner.formerKeys ?? []), ...formerKeys])];
      owner.record = record;
      owner.verifiedProviderIdentity ??= record.verifiedProviderIdentity;
      for (const service of services) {
        if (owner.services.includes(service)) continue;
        owner.services.push(service);
        owner.serviceStates = { ...owner.serviceStates, [service]: "signin" };
      }
      continue;
    }
    add({
      // Its own card where the address does not say which account it is.
      key: `record:${record.id}`,
      formerKeys,
      family: record.family,
      label: record.label,
      services: [...services],
      record,
      verifiedProviderIdentity: record.verifiedProviderIdentity,
      // Carried here but without its row on this phone: it needs a sign-in here.
      serviceStates: Object.fromEntries(services.map((service) => [service, "signin" as const])),
    });
  }
  // The rows a card's record binds are the card's (device finding 2026-10-27):
  // a second, older row of the same account folded in first named the
  // calendar the check read and the row line showed, while a sign-in bound the
  // record's own row - so signing in again repaired a row nobody looked at,
  // and the calendar stayed "not signed in" for good. The record decides.
  for (const card of cards) {
    const boundPim = card.record?.services.calendar?.pimAccountId;
    if (boundPim && pim.some((a) => a.id === boundPim)) {
      card.pimAccountId = boundPim;
      const row = pim.find((a) => a.id === boundPim)!;
      card.serviceStates = { ...card.serviceStates, calendar: row.provider === "device" ? "active" : accountRowState(pimStates.get(boundPim) ?? "signin") };
    }
    const boundMail = card.record?.services.mail?.mailAccountId;
    if (boundMail && mail.some((a) => a.id === boundMail)) {
      card.mailAccountId = boundMail;
      card.serviceStates = { ...card.serviceStates, mail: mailStates.get(boundMail) ?? "signin" };
    }
  }
  // One state per card, from the card's own sign-in where it has one (plan
  // "Verbinden", V0) - the same rule as the desktop's account list.
  for (const card of cards) {
    const record = card.record;
    const cardGrant = record && (record.family === "google" || record.family === "microsoft")
      ? await cardGrantHere(() => getAccountToken(entry.id, record.id))
      : null;
    card.signIn = cardSignInState({ family: card.family, cardGrant, serviceStates: Object.values(card.serviceStates ?? {}) });
  }
  if ((await getActiveVaultEntry()).id !== entry.id) throw new Error("account vault changed");
  for (const card of cards) card.recordVaultId = entry.id;
  return { cards, records };
}

/**
 * The card a navigation path names: by its key, by the calendar or mailbox it
 * carries (the way in from the Calendar and E-Mail pages), or — for a page
 * saved before the update — by a key it had before (review 2026-11-18, R2),
 * when exactly one card had it. None otherwise: the page then goes back to the
 * list, never to an empty page.
 */
export function findAccountCard(cards: readonly AccountCard[], key: string): AccountCard | null {
  const direct = cards.find((card) => card.key === key) ?? cards.find((card) => card.pimAccountId === key || card.mailAccountId === key);
  if (direct) return direct;
  const former = cards.filter((card) => card.formerKeys?.includes(key));
  return former.length === 1 ? former[0] : null;
}
