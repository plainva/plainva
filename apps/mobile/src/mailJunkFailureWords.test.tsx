// @vitest-environment jsdom
/*
 * The words of a failed "Spam" on the phone (review `mail-aktion-nach-fehler-1`,
 * F1, from the reviewer's probes P5 and P6): a failure with a sentence of its
 * own (no password stored on this device) is said in that sentence, in the
 * reader as in the list, never in the transport's raw words.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setPlatformServices, toast } from "@plainva/ui";
import { MailCredentialsMissingError, type MailAccountConfig, type MailEnvelope, type RawImapEnvelopePage } from "@plainva/ui/mail";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const account: MailAccountConfig = { id: "m1", label: "anna@example.org", host: "imap.example.org", port: 993, user: "anna@example.org" };
const server = vi.hoisted(() => ({
  moved: [] as string[],
  junked: [] as string[],
  failUid: "8" as string | null,
  failWith: "refused" as "refused" | "credentials" | "lostAnswer",
  failJunk: false,
}));

const envelopeOf = (uid: number): MailEnvelope => ({
  id: String(uid),
  uidValidity: 5,
  subject: `Message ${uid}`,
  from: "Ben <ben@example.org>",
  dateTs: uid * 1000,
  seen: true,
  flagged: false,
});

vi.mock("./services/mail/mailRuntime", () => ({
  listActiveMobileMailAccounts: vi.fn(async () => [account]),
  listMobileMailAccounts: vi.fn(async () => [account]),
  mailVaultId: () => "/vault",
  MAIL_CHANGED_EVENT: "plainva-test-mail-changed",
}));
vi.mock("@plainva/ui/mail", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown> & { MailCredentialsMissingError: new () => Error }>();
  return {
    ...real,
    listMailboxesFor: vi.fn(async () => [{ name: "INBOX", delimiter: "/", role: "inbox" }, { name: "Junk", delimiter: "/", role: "junk" }]),
    listMailRules: vi.fn(async () => []),
    cachedEnvelopes: vi.fn(async () => []),
    cacheEnvelopes: vi.fn(async () => undefined),
    forgetCachedMessages: vi.fn(async () => undefined),
    cachedMessage: vi.fn(async () => null),
    cacheMessage: vi.fn(async () => undefined),
    fetchMessage: vi.fn(async () => ({ id: "5", uidValidity: 5, subject: "Angebot", from: "Ben <ben@example.org>", to: "anna@example.org", dateTs: Date.UTC(2026, 11, 1), text: "Hallo", html: null, attachments: [] })),
    listEnvelopes: vi.fn(async (): Promise<RawImapEnvelopePage> => ({ total: 3, unseen: 0, messages: [9, 8, 7].map(envelopeOf) }) as unknown as RawImapEnvelopePage),
    setMessageJunk: vi.fn(async (_v: string, _a: unknown, _box: string, ref: { id: string }) => {
      if (server.failJunk) throw new Error("NO keyword refused");
      server.junked.push(ref.id);
    }),
    moveMessage: vi.fn(async (_v: string, _a: unknown, _box: string, ref: { id: string }) => {
      if (ref.id === server.failUid) {
        if (server.failWith === "credentials") throw new real.MailCredentialsMissingError();
        if (server.failWith === "lostAnswer") {
          // The server took the move, the answer never arrived.
          server.moved.push(ref.id);
          throw new Error("connection reset");
        }
        throw new Error("NO [CANNOT] the move was refused");
      }
      server.moved.push(ref.id);
    }),
  };
});

const { MailListScreen } = await import("./screens/MailListScreen");
const { MailMessageScreen } = await import("./screens/MailMessageScreen");

let container: HTMLDivElement;
let root: Root;
const vault = { vaultId: "local", db: undefined } as never;

async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
const uidOf = (li: HTMLElement) => li.getAttribute("data-anchor-id")!.split("\u0000").pop();
const items = () => [...container.querySelectorAll<HTMLElement>("li[data-anchor-id]")];
const rowOf = (uid: string) => items().find((el) => uidOf(el) === uid)?.querySelector<HTMLElement>("button.m-mailrow") ?? null;
const shown = () => items().map(uidOf);
const picked = () => items().filter((li) => li.querySelector(".m-slotmark.is-on")).map(uidOf);

let errors: string[] = [];

beforeEach(async () => {
  server.moved = [];
  server.junked = [];
  server.failUid = "8";
  server.failWith = "refused";
  server.failJunk = false;
  errors = [];
  vi.spyOn(toast, "error").mockImplementation(((m: string) => { errors.push(String(m)); }) as never);
  localStorage.clear();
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
  vi.restoreAllMocks();
});

async function openList() {
  await act(async () => {
    root.render(<MailListScreen vault={vault} bump={0} onOpenMessage={() => undefined} onOpenAccounts={() => undefined} onCompose={() => undefined} />);
  });
  await settle();
}

async function pickAllAndSpam() {
  expect(shown()).toEqual(["9", "8", "7"]);
  await act(async () => { rowOf("9")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await settle();
  for (const uid of ["8", "7"]) {
    await act(async () => rowOf(uid)!.click());
    await settle();
  }
  expect(picked()).toEqual(["9", "8", "7"]);
  const spam = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((b) => /reportJunk|spam/i.test(b.getAttribute("aria-label") ?? ""));
  expect(spam).toBeDefined();
  await act(async () => spam!.click());
  await settle();
}


const RAW = new MailCredentialsMissingError().message;

describe("the words of a failed Spam on the phone", () => {
  it("the reader says what the list says, the failure's own sentence (F1)", async () => {
    server.failWith = "credentials";
    await openList();
    await pickAllAndSpam();
    expect(errors).toHaveLength(1);
    const listWords = errors[0]!;
    expect(listWords).not.toBe(RAW);
    await act(async () => root.unmount());
    root = createRoot(container);
    errors = [];
    server.failUid = "5";
    await act(async () => {
      root.render(<MailMessageScreen vault={vault} accountId="m1" mailbox="INBOX" messageId="5" uidValidity={5} seen={true} onBack={() => undefined} onOpenNote={() => undefined} onReply={() => undefined} />);
    });
    await settle();
    await act(async () => (container.querySelector('[data-testid="mail-message-menu"]') as HTMLElement).click());
    await settle();
    const spam = [...document.querySelectorAll<HTMLElement>("button, [role='menuitem']")].find((el) => /reportJunk|Spam/i.test(el.textContent ?? ""));
    expect(spam).toBeDefined();
    await act(async () => spam!.click());
    await settle();
    expect(errors).toEqual([listWords]);
  });
});
