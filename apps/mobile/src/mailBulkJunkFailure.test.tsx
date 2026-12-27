// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setPlatformServices } from "@plainva/ui";
import type { MailAccountConfig, MailEnvelope, RawImapEnvelopePage } from "@plainva/ui/mail";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The selection bar measures itself; jsdom has no ResizeObserver.
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/**
 * "Spam" on three picked rows of the phone's list, and the move of the second
 * fails (plan `mail-aktion-nach-fehler`, B3): the first lies in the junk folder
 * now and leaves the list, as on the desktop (`e2e/mailEpochRows.spec.ts`); the
 * second and the third were not moved, stay in the list and stay picked.
 */

const account: MailAccountConfig = { id: "m1", label: "anna@example.org", host: "imap.example.org", port: 993, user: "anna@example.org" };
const server = vi.hoisted(() => ({ moved: [] as string[], failUid: "8", gate: null as Promise<void> | null }));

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
vi.mock("@plainva/ui/mail", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listMailboxesFor: vi.fn(async () => [{ name: "INBOX", delimiter: "/", role: "inbox" }, { name: "Junk", delimiter: "/", role: "junk" }]),
  listMailRules: vi.fn(async () => []),
  cachedEnvelopes: vi.fn(async () => []),
  cacheEnvelopes: vi.fn(async () => undefined),
  forgetCachedMessages: vi.fn(async () => undefined),
  cachedMessage: vi.fn(async () => null),
  cacheMessage: vi.fn(async () => undefined),
  listEnvelopes: vi.fn(async (): Promise<RawImapEnvelopePage> => ({ total: 3, unseen: 0, messages: [9, 8, 7].map(envelopeOf) }) as unknown as RawImapEnvelopePage),
  setMessageJunk: vi.fn(async () => undefined),
  moveMessage: vi.fn(async (_v: string, _a: unknown, _box: string, ref: { id: string }) => {
    if (ref.id === server.failUid) {
      if (server.gate) await server.gate;
      throw new Error("NO [CANNOT] the move was refused");
    }
    server.moved.push(ref.id);
  }),
}));

const { MailListScreen } = await import("./screens/MailListScreen");
const { MAIL_DUE_EVENT } = await import("./services/mail/mailDue");
const { listEnvelopes } = await import("@plainva/ui/mail");

let container: HTMLDivElement;
let root: Root;
const vault = { vaultId: "local", db: undefined } as never;

async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
/** A row's address is account, folder and uid; the uid is its last part. */
const uidOf = (li: HTMLElement) => li.getAttribute("data-anchor-id")!.split("\u0000").pop();
const items = () => [...container.querySelectorAll<HTMLElement>("li[data-anchor-id]")];
const rowOf = (uid: string) => {
  const li = items().find((el) => uidOf(el) === uid);
  return li?.querySelector<HTMLElement>("button.m-mailrow") ?? null;
};
const shown = () => items().map(uidOf);
const picked = () => items().filter((li) => li.querySelector(".m-slotmark.is-on")).map(uidOf);
/** What the bar counts: the selection itself, rows on screen or not. */
const counted = () => container.querySelector(".m-selectbar--mail > span")?.textContent ?? "";

beforeEach(async () => {
  server.moved = [];
  server.gate = null;
  localStorage.clear();
  setPlatformServices({
    loadSettings: async () => ({ get: async () => undefined, set: async () => {}, delete: async () => true, keys: async () => [], save: async () => {} }),
    credentials: { readSecret: async () => null, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  } as never);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<MailListScreen vault={vault} bump={0} onOpenMessage={() => undefined} onOpenAccounts={() => undefined} onCompose={() => undefined} />);
  });
  await settle();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("Spam on a pick whose second move fails, on the phone", () => {
  it("the moved row leaves the list, the rest stays and stays picked", async () => {
    expect(shown()).toEqual(["9", "8", "7"]);
    await act(async () => { rowOf("9")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await settle();
    for (const uid of ["8", "7"]) {
      await act(async () => rowOf(uid)!.click());
      await settle();
    }
    expect(picked()).toEqual(["9", "8", "7"]);
    const spam = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((b) => /reportJunk|spam/i.test(b.getAttribute("aria-label") ?? ""));
    expect(spam, "the bar offers Spam").toBeDefined();
    await act(async () => spam!.click());
    await settle();
    expect(server.moved).toEqual(["9"]);
    expect(shown()).toEqual(["8", "7"]);
    expect(picked()).toEqual(["8", "7"]);
    // The moved row is not picked unseen either (review `mail-aktion-nach-fehler-1`, F2).
    expect(counted()).toMatch(/\b2\b/);
    expect(counted()).not.toMatch(/\b3\b/);
  });

  it("a read of the list again while the move is on the way picks no moved row (F6)", async () => {
    let release: () => void = () => {};
    server.gate = new Promise<void>((done) => { release = done; });
    await act(async () => { rowOf("9")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await settle();
    for (const uid of ["8", "7"]) {
      await act(async () => rowOf(uid)!.click());
      await settle();
    }
    const spam = [...document.querySelectorAll<HTMLElement>("button[aria-label]")].find((b) => /reportJunk|spam/i.test(b.getAttribute("aria-label") ?? ""));
    await act(async () => spam!.click());
    await settle();
    // 9 is moved, the move of 8 waits; the list is read again meanwhile (from before the move: 9, 8, 7).
    const reads = vi.mocked(listEnvelopes).mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event(MAIL_DUE_EVENT)); });
    await settle();
    expect(vi.mocked(listEnvelopes).mock.calls.length, "the list was read again mid-action").toBeGreaterThan(reads);
    release();
    await settle();
    expect(server.moved).toEqual(["9"]);
    // The read again brought 9 back (it was read before the move); the end of the action takes it off again.
    expect(shown()).toEqual(["8", "7"]);
    expect(picked()).toEqual(["8", "7"]);
    expect(counted()).toMatch(/\b2\b/);
  });
});
