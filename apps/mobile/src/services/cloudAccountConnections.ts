import { assertConnectionIdentity, ServiceConnectionError, withBoundCard, type CloudServiceId, type CloudAccountRecord, type SyncProviderId, type ServiceConnectionContext, type VerifiedProviderIdentity } from "@plainva/ui";
import { listMailAccounts } from "@plainva/ui/mail";
import type { AccountCard } from "./cloudAccountCards";
import { loadCloudAccounts, saveCloudAccounts } from "./cloudAccountsStore";
import { startConnectQueue } from "./connectQueue";
import { getActiveVaultEntry } from "./vaultRegistry";
import { loadPart } from "@plainva/ui/partLoad";

/** A legacy derived card is made explicit using its subsystem bindings,
 * never by merging it with another card that happens to have the same label. */
export async function startAccountService(card: AccountCard, service: CloudServiceId): Promise<CloudServiceId | null> {
  const vault = await getActiveVaultEntry();
  if (card.recordVaultId && card.recordVaultId !== vault.id) throw new ServiceConnectionError("accountChanged");
  const records = await loadCloudAccounts(vault.id);
  let record = card.record ? records.find(r => r.id === card.record!.id) : undefined;
  if (!record) {
    const matches = records.filter(r => (card.pimAccountId && r.services.calendar?.pimAccountId === card.pimAccountId) || (card.mailAccountId && r.services.mail?.mailAccountId === card.mailAccountId));
    if (matches.length > 1) throw new ServiceConnectionError("accountChanged");
    record = matches[0];
  }
  if (!record) {
    record = { id: crypto.randomUUID(), family: card.family, label: card.label, ...(card.verifiedProviderIdentity ? { verifiedProviderIdentity: card.verifiedProviderIdentity } : {}), services: {
      ...(card.pimAccountId ? { calendar: { pimAccountId: card.pimAccountId } } : {}),
      ...(card.mailAccountId ? { mail: { mailAccountId: card.mailAccountId } } : {}),
      ...(card.services.includes("files") && vault.provider ? { files: { provider: vault.provider as SyncProviderId } } : {}),
    } };
    await saveCloudAccounts(vault.id, [...records, record]);
  }
  // Google and Microsoft: the one sign-in asks for everything the card carries
  // plus this service; its result starts the run for the service (plan E2).
  // Gmail without a mail-enabled access is the exception: its app password is
  // asked for on the mail screen, bound to this card (E5).
  if (card.family === "google" || card.family === "microsoft") {
    // Loaded when asked: the sign-in pulls the sync and calendar services in.
    const { beginMobileSignIn, deviceAccess } = await loadPart(() => import("./accountSignIn"));
    const access = await deviceAccess(card.family, vault.id);
    const mailByPassword = card.family === "google" && service === "mail" && access.ok && !access.access.mail;
    if (!mailByPassword) {
      await beginMobileSignIn(vault.id, { family: card.family, cardId: record.id, add: [service] });
      return null;
    }
  }
  return startConnectQueue(card.family, [service], { vaultId: vault.id, cloudAccountId: record.id, expectedIdentity: record.verifiedProviderIdentity });
}

export async function bindMailToConnection(context: ServiceConnectionContext | undefined, bindingId: string, identity?: VerifiedProviderIdentity): Promise<void> {
  if (!context?.cloudAccountId) return;
  const records = await loadCloudAccounts(context.vaultId);
  const record = records.find(r => r.id === context.cloudAccountId);
  // A card that still names a mailbox this vault no longer has is free to
  // take the new one (Sammelplan § 3.105): connecting mail again at the card
  // whose mailbox was removed used to be refused here, and the new mailbox
  // removed again. Only a mailbox that exists makes the card another one's.
  const named = record?.services.mail?.mailAccountId;
  const current = named && (await listMailAccounts(context.vaultId)).some((mailbox) => mailbox.id === named) ? named : undefined;
  const replacing = !!current && current !== bindingId && current === context.replacesMailAccountId;
  if (!record || (current && current !== bindingId && !replacing)) throw new ServiceConnectionError("accountChanged");
  if (identity) assertConnectionIdentity(record.verifiedProviderIdentity ?? context.expectedIdentity, identity);
  const next: CloudAccountRecord = { ...record, ...(identity ? { verifiedProviderIdentity: identity } : {}), services: { ...record.services, mail: { mailAccountId: bindingId } } };
  // The mailbox is this card's alone (§ 3.107 Nr. 1).
  await saveCloudAccounts(context.vaultId, withBoundCard(records, next));
  if ((await loadCloudAccounts(context.vaultId)).find(r => r.id === record.id)?.services.mail?.mailAccountId !== bindingId) throw new ServiceConnectionError("storageFailed");
  // The mailbox Google refused gives way to the app-password one (E7), with
  // everything the person set on it; filed mails stay notes (review finding 1).
  if (replacing) await (await loadPart(() => import("./mail/mailRuntime"))).replaceMobileMailbox(current, bindingId);
}
