import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudAccountRecord } from "@plainva/ui";

const pimRows: unknown[] = [];
const mailRows: unknown[] = [];
let records: CloudAccountRecord[] = [];
let entry = { id: "v1", name: "wiki", provider: "drive" };

vi.mock("./vaultRegistry", () => ({ getActiveVaultEntry: async () => entry }));
vi.mock("./pim/pimService", () => ({ listPimAccounts: async () => pimRows }));
vi.mock("./mail/mailRuntime", () => ({ listMobileMailAccounts: async () => mailRows }));
vi.mock("./cloudAccountsStore", () => ({ loadCloudAccounts: async () => records }));
vi.mock("./deviceSignInState", () => ({ deviceSignInStates: async () => new Map() }));
// What each service slot says on this device, and the card's own grant.
const pimStates = new Map<string, "active" | "signin">();
vi.mock("./deviceSignIn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./deviceSignIn")>()),
  deviceSignInStates: async (kind: string, _vault: string, ids: string[]) =>
    new Map(ids.map((id) => [id, kind === "pim" ? pimStates.get(id) ?? "signin" : "signin"])),
}));
const grants = new Map<string, unknown>();
vi.mock("./accountBroker", () => ({ getAccountToken: async (_vault: string, accountId: string) => grants.get(accountId) ?? null }));
// The reachability rule has its own tests (fileSyncAccess.test.ts); here the
// file connection is simply assumed to work, so the fold is what is measured.
let filesReachable = true;
vi.mock("./fileSyncAccess", () => ({
  readStoredProviderSlot: async () => ({ value: filesReachable ? { provider: "drive", creds: { refreshToken: "r" } } : null }),
  filesViaBrokerToken: async () => false,
  resolveMobileFileAccess: () => ({ ready: filesReachable, blocked: !filesReachable }),
}));

import { findAccountCard, loadAccountCards } from "./cloudAccountCards";

/**
 * Cards fold on the verified identity, and the files card names the ACCOUNT.
 *
 * Both were claimed in a comment long before they were true: the key came from
 * the label, and the files card carried the VAULT name — so a Google account
 * whose files and calendar were two cards could never be recognised as one,
 * on the one device where the merge would have helped most (finding
 * 2026-08-19).
 */
describe("loadAccountCards", () => {
  const identity = { issuer: "google", subject: "sub-1" };

  beforeEach(() => {
    pimRows.length = 0;
    mailRows.length = 0;
    records = [];
    entry = { id: "v1", name: "wiki", provider: "drive" };
    pimStates.clear();
    grants.clear();
  });

  it("takes the calendar row the record binds, not an older row of the same account folded in first (device finding 2026-10-27)", async () => {
    records = [{ id: "acc-1", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: { calendar: { pimAccountId: "pim-new" } } } as unknown as CloudAccountRecord];
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-old", provider: "google", label: "Me@example.com", config: {} });
    pimRows.push({ id: "pim-new", provider: "google", label: "me@example.com", config: { plainvaVerifiedProviderIdentity: identity } });
    pimStates.set("pim-new", "signin");
    pimStates.set("pim-old", "active");

    const { cards } = await loadAccountCards();

    expect(cards).toHaveLength(1);
    // The row a sign-in binds is the row the check reads and the row line shows.
    expect(cards[0].pimAccountId).toBe("pim-new");
    expect(cards[0].serviceStates?.calendar).toBe("signin");
  });

  it("lists an account none of whose services runs on this phone, instead of hiding it (device finding 2026-10-27)", async () => {
    records = [{ id: "acc-2", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: {} } as unknown as CloudAccountRecord];
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    grants.set("acc-2", { refreshToken: "r", clientId: "c" });

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => [card.record?.id, card.services])).toEqual([["acc-2", []]]);
  });

  it("keeps a row apart whose address two accounts share - a work and a personal account (second review 2026-10-27)", async () => {
    records = [
      { id: "acc-work", family: "microsoft", label: "me@example.com", verifiedProviderIdentity: { issuer: "microsoft", subject: "work" }, services: {} } as unknown as CloudAccountRecord,
      { id: "acc-home", family: "microsoft", label: "me@example.com", verifiedProviderIdentity: { issuer: "microsoft", subject: "home" }, services: {} } as unknown as CloudAccountRecord,
    ];
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-1", provider: "microsoft", label: "me@example.com", config: {} });

    const { cards } = await loadAccountCards();

    // Which of the two the row belongs to the address cannot say: three cards, the row on none of the accounts.
    expect(cards).toHaveLength(3);
    expect(cards.find((card) => card.pimAccountId === "pim-1")?.record).toBeUndefined();
    expect(cards.filter((card) => card.record).map((card) => card.record!.id).sort()).toEqual(["acc-home", "acc-work"]);
  });

  it("keeps a record apart whose address another record of the family shares, even without an identity", async () => {
    records = [
      { id: "acc-old", family: "google", label: "me@example.com", services: {} } as unknown as CloudAccountRecord,
      { id: "acc-1", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: {} } as unknown as CloudAccountRecord,
    ];
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-1", provider: "google", label: "me@example.com", config: {} });

    const { cards } = await loadAccountCards();

    expect(cards.find((card) => card.pimAccountId === "pim-1")?.record).toBeUndefined();
    expect(cards.filter((card) => card.record).map((card) => card.record!.id).sort()).toEqual(["acc-1", "acc-old"]);
  });

  it("keeps two cards for two accounts whose verified identities differ", async () => {
    records = [{ id: "acc-1", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: {} } as unknown as CloudAccountRecord];
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-2", provider: "google", label: "me@example.com", config: { plainvaVerifiedProviderIdentity: { issuer: "google", subject: "sub-2" } } });

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => [card.record?.id, card.pimAccountId])).toEqual([[undefined, "pim-2"], ["acc-1", undefined]]);
  });

  it("folds a files card and a calendar card of the same verified account", async () => {
    records = [
      {
        id: "acc-1",
        family: "google",
        label: "me@example.com",
        verifiedProviderIdentity: identity,
        services: { files: { provider: "drive", vaultId: "v1" } },
      } as unknown as CloudAccountRecord,
    ];
    pimRows.push({
      id: "pim-1",
      provider: "google",
      label: "Anders benannt",
      config: { plainvaVerifiedProviderIdentity: identity },
    });

    const { cards } = await loadAccountCards();

    expect(cards).toHaveLength(1);
    expect(cards[0].services.sort()).toEqual(["calendar", "files"]);
    // And it is the account's address, with the vault as the second line.
    expect(cards[0].label).toBe("me@example.com");
    expect(cards[0].subtitle).toBe("wiki");
  });

  it("keeps the vault name when the account has no identity yet", async () => {
    const { cards } = await loadAccountCards();
    expect(cards[0].label).toBe("wiki");
    expect(cards[0].subtitle).toBeUndefined();
  });

  it("never folds two different accounts of the same family", async () => {
    pimRows.push(
      { id: "a", provider: "google", label: "Privat", config: { plainvaVerifiedProviderIdentity: identity } },
      { id: "b", provider: "google", label: "Arbeit", config: { plainvaVerifiedProviderIdentity: { issuer: "google", subject: "sub-2" } } },
    );
    entry = { id: "v1", name: "wiki", provider: "" };
    const { cards } = await loadAccountCards();
    expect(cards).toHaveLength(2);
  });
  it("says so when the file connection is configured but unreachable here", async () => {
    // The failure the phone used to hide: the registry knows the provider, so
    // the card claimed a connection while nothing came through.
    records = [];
    filesReachable = false;
    const { cards } = await loadAccountCards();
    filesReachable = true;
    expect(cards).toHaveLength(1);
    expect(cards[0].signIn).toBe("expired");
  });

  /**
   * The card's state is the card's own sign-in (plan "Verbinden", V0). The
   * TestFlight build 144 showed a yellow "anmelden" on a Google card that was
   * signed in and syncing: its state was folded from the per-service slots,
   * and a calendar without a slot of its own decided for the whole card.
   */
  it("reads a signed-in Google card as signed in although its calendar has no slot here", async () => {
    records = [{ id: "acc-1", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: { files: { provider: "drive" }, calendar: { pimAccountId: "pim-1" } } } as unknown as CloudAccountRecord];
    pimRows.push({ id: "pim-1", provider: "google", label: "me@example.com", config: { plainvaVerifiedProviderIdentity: identity } });
    grants.set("acc-1", { clientId: "c", refreshToken: "r" });
    const { cards } = await loadAccountCards();
    expect(cards).toHaveLength(1);
    expect(cards[0].signIn).toBe("active");
  });

  it("reads a card signed out on this device as needing a sign-in, whatever its emptied service slots say", async () => {
    entry = { id: "v1", name: "wiki", provider: "" };
    records = [{ id: "acc-1", family: "google", label: "me@example.com", verifiedProviderIdentity: identity, services: { calendar: { pimAccountId: "pim-1" } } } as unknown as CloudAccountRecord];
    pimRows.push({ id: "pim-1", provider: "google", label: "me@example.com", config: { plainvaVerifiedProviderIdentity: identity } });
    // The calendar's slot exists (with the refresh token K2 emptied), the card's grant does not.
    pimStates.set("pim-1", "active");
    const { cards } = await loadAccountCards();
    expect(cards[0].signIn).toBe("signin");
  });

  it("keeps the rule of its services for a card without a sign-in of its own", async () => {
    entry = { id: "v1", name: "wiki", provider: "" };
    pimRows.push({ id: "pim-1", provider: "caldav", label: "me@icloud.com", config: { url: "https://caldav.icloud.com" } });
    pimStates.set("pim-1", "active");
    const { cards } = await loadAccountCards();
    expect(cards[0].signIn).toBe("active");
  });

  it("keeps two password accounts whose addresses differ only in case on two cards, each with its own record (review 2026-11-18)", async () => {
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    const url = "https://cloud.example.org/remote.php/dav";
    pimRows.push({ id: "pim-upper", provider: "caldav", label: "Alice@example.org", config: { url, user: "Alice@example.org" } });
    pimRows.push({ id: "pim-lower", provider: "caldav", label: "alice@example.org", config: { url, user: "alice@example.org" } });
    records = [
      { id: "acc-upper", family: "webdav", label: "Alice@example.org", services: { calendar: { pimAccountId: "pim-upper" } } } as unknown as CloudAccountRecord,
      { id: "acc-lower", family: "webdav", label: "alice@example.org", services: { calendar: { pimAccountId: "pim-lower" } } } as unknown as CloudAccountRecord,
    ];

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => [card.record?.id, card.pimAccountId]).sort()).toEqual([["acc-lower", "pim-lower"], ["acc-upper", "pim-upper"]]);
  });

  it("keeps them apart without records too", async () => {
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    const url = "https://cloud.example.org/remote.php/dav";
    pimRows.push({ id: "pim-upper", provider: "caldav", label: "Alice@example.org", config: { url, user: "Alice@example.org" } });
    pimRows.push({ id: "pim-lower", provider: "caldav", label: "alice@example.org", config: { url, user: "alice@example.org" } });

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => card.pimAccountId).sort()).toEqual(["pim-lower", "pim-upper"]);
  });

  it("makes one card of one record whose calendar and mailbox labels differ only in case (review 2026-11-18, R1)", async () => {
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-1", provider: "caldav", label: "Alice@icloud.com", config: { url: "https://caldav.icloud.com", user: "Alice@icloud.com" } });
    mailRows.push({ id: "mail-1", label: "alice@icloud.com", user: "alice@icloud.com", host: "imap.mail.me.com", port: 993, kind: "imap" });
    records = [
      { id: "acc", family: "apple", label: "Alice@icloud.com", services: { calendar: { pimAccountId: "pim-1" }, mail: { mailAccountId: "mail-1" } } } as unknown as CloudAccountRecord,
    ];

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => [card.record?.id, card.pimAccountId, card.mailAccountId])).toEqual([["acc", "pim-1", "mail-1"]]);
  });

  it("never lets two records share a card, also with the same label", async () => {
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    records = [
      { id: "acc-1", family: "apple", label: "alice@icloud.com", services: {} } as unknown as CloudAccountRecord,
      { id: "acc-2", family: "apple", label: "alice@icloud.com", services: {} } as unknown as CloudAccountRecord,
    ];

    const { cards } = await loadAccountCards();

    expect(cards.map((card) => card.record?.id).sort()).toEqual(["acc-1", "acc-2"]);
  });

  it("finds the card of a page saved before the update by the key it had then; never another (review 2026-11-18, R2)", async () => {
    entry = { id: "v1", name: "wiki", provider: undefined as unknown as string };
    pimRows.push({ id: "pim-1", provider: "caldav", label: "Alice@icloud.com", config: { url: "https://caldav.icloud.com", user: "Alice@icloud.com" } });
    records = [
      { id: "acc", family: "apple", label: "Alice@icloud.com", services: { calendar: { pimAccountId: "pim-1" } } } as unknown as CloudAccountRecord,
      { id: "acc-2", family: "apple", label: "bob@icloud.com", services: {} } as unknown as CloudAccountRecord,
      { id: "acc-3", family: "apple", label: "bob@icloud.com", services: {} } as unknown as CloudAccountRecord,
    ];

    const { cards } = await loadAccountCards();

    expect(findAccountCard(cards, "record:acc")?.record?.id).toBe("acc");
    // The key of the builds up to 0.8.7, and the one before the record became the key.
    expect(findAccountCard(cards, "apple|alice@icloud.com")?.record?.id).toBe("acc");
    expect(findAccountCard(cards, "apple|Alice@icloud.com")?.record?.id).toBe("acc");
    expect(findAccountCard(cards, "pim-1")?.record?.id).toBe("acc");
    // Two cards had that key: neither is guessed, the page goes back to the list.
    expect(findAccountCard(cards, "apple|bob@icloud.com")).toBeNull();
    expect(findAccountCard(cards, "apple|#acc-2")?.record?.id).toBe("acc-2");
    expect(findAccountCard(cards, "nothing")).toBeNull();
  });
});
