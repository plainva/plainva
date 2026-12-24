// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setPlatformServices } from "@plainva/ui";
import type { MailAccountConfig } from "@plainva/ui/mail";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The phone's reader marks a message read once the server took it, as the
 * desktop does (plan `mail-aktion-nach-fehler`, B2): a write that failed,
 * from the auto-read timer or by hand, leaves the message unread, and the
 * menu says "Mark as read" again.
 */

const account: MailAccountConfig = { id: "m1", label: "anna@example.org", host: "imap.example.org", port: 993, user: "anna@example.org" };

const server = vi.hoisted(() => ({ refuse: false, writes: [] as boolean[] }));

vi.mock("./services/mail/mailRuntime", () => ({
  listActiveMobileMailAccounts: vi.fn(async () => [account]),
  listMobileMailAccounts: vi.fn(async () => [account]),
  mailVaultId: () => "/vault",
  MAIL_CHANGED_EVENT: "plainva-test-mail-changed",
}));
vi.mock("@plainva/ui/mail", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AUTO_READ_DELAY_MS: 20,
  listMailboxesFor: vi.fn(async () => [{ name: "INBOX", delimiter: "/" }]),
  cachedMessage: vi.fn(async () => null),
  cacheMessage: vi.fn(async () => undefined),
  fetchMessage: vi.fn(async () => ({ id: "5", uidValidity: 5, subject: "Angebot", from: "Ben <ben@example.org>", to: "anna@example.org", dateTs: Date.UTC(2026, 11, 1), text: "Hallo", html: null, attachments: [] })),
  setMessageSeen: vi.fn(async (_v: string, _a: unknown, _b: string, _ref: unknown, seen: boolean) => {
    server.writes.push(seen);
    if (server.refuse) throw new Error("NO [CANNOT] the server refused it");
  }),
}));

const { MailMessageScreen } = await import("./screens/MailMessageScreen");

let container: HTMLDivElement;
let root: Root;
const vault = { vaultId: "local", db: undefined } as never;

async function settle(ms = 0) {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms)); });
}

/** The read item the reader's menu offers: "mail.markRead" while unread, "mail.markUnread" once read. */
async function menuItem(): Promise<HTMLElement> {
  await act(async () => (container.querySelector('[data-testid="mail-message-menu"]') as HTMLElement).click());
  await settle();
  const item = [...document.querySelectorAll<HTMLElement>("button, [role='menuitem']")].find((el) => /mail\.mark(Un)?read|Mark as (un)?read|gelesen/i.test(el.textContent ?? ""));
  expect(item, "the menu offers the read state").toBeDefined();
  return item!;
}
const label = (el: HTMLElement) => (/markUnread|unread|ungelesen/i.test(el.textContent ?? "") ? "markUnread" : "markRead");

async function open(seen: boolean) {
  await act(async () => {
    root.render(<MailMessageScreen vault={vault} accountId="m1" mailbox="INBOX" messageId="5" uidValidity={5} seen={seen} onBack={() => undefined} onOpenNote={() => undefined} onReply={() => undefined} />);
  });
  await settle();
}

beforeEach(() => {
  server.refuse = false;
  server.writes = [];
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: { readSecret: async () => null, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  } as never);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("the phone's reader marks a message read once the server took it", () => {
  it("the timer: taken, the message is read", async () => {
    await open(false);
    await settle(30);
    expect(server.writes).toEqual([true]);
    expect(label(await menuItem())).toBe("markUnread");
  });

  it("the timer: refused, the message stays unread and the timer is not asked again", async () => {
    server.refuse = true;
    await open(false);
    await settle(30);
    await settle(30);
    expect(server.writes).toEqual([true]);
    expect(label(await menuItem())).toBe("markRead");
  });

  it("by hand: refused, the message stays as it was", async () => {
    server.refuse = true;
    await open(true);
    const item = await menuItem();
    expect(label(item)).toBe("markUnread");
    await act(async () => item.click());
    await settle();
    expect(server.writes).toEqual([false]);
    expect(label(await menuItem())).toBe("markUnread");
  });

  it("by hand: taken, the message changes", async () => {
    await open(true);
    const item = await menuItem();
    await act(async () => item.click());
    await settle();
    expect(server.writes).toEqual([false]);
    expect(label(await menuItem())).toBe("markRead");
  });
});
