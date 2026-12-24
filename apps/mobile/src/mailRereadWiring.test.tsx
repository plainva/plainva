// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { setPlatformServices } from "@plainva/ui";
import type { MailAccountConfig, MailEnvelope, MailListBelow, RawImapEnvelopePage } from "@plainva/ui/mail";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The phone's mail list read again over "Load more", wired as the screen
 * wires it (review of the mail fetch follow-up, round 2, N4-c): a played
 * `listEnvelopes`, the first page, "Load more", a read again with mail that
 * arrived, and one after the folder was renumbered. What is held is the row
 * ids on screen, in order: after a read again they are a fresh list of the
 * length that was shown, never rows kept from before (way C, `rereadRows`).
 * The desktop's wiring is driven in the browser (`e2e/mailRereadPlace.spec.ts`).
 */

const PAGE = 30;
const account: MailAccountConfig = { id: "m1", label: "anna@example.org", host: "imap.example.org", port: 993, user: "anna@example.org" };

/** The played folder: newest first, `epoch` its UIDVALIDITY. */
const server = vi.hoisted(() => ({
  uids: [] as number[],
  epoch: 1,
  next: 1,
  asked: [] as Array<{ offset: number; limit: number; beforeId?: string }>,
  /** Graph pages by `$skip` alone: it takes no "below this id". */
  graph: false,
}));

const envelopeOf = (uid: number): MailEnvelope => ({
  id: String(uid),
  uidValidity: server.epoch,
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
  listMailboxesFor: vi.fn(async () => [{ name: "INBOX", delimiter: "/", specialUse: null }]),
  listMailRules: vi.fn(async () => []),
  cachedEnvelopes: vi.fn(async () => []),
  cacheEnvelopes: vi.fn(async () => undefined),
  cachedMessage: vi.fn(async () => null),
  cacheMessage: vi.fn(async () => undefined),
  fetchMessage: vi.fn(() => new Promise(() => undefined)),
  listEnvelopes: vi.fn(async (_vault: string, _account: MailAccountConfig, _box: string, offset: number, limit: number, below?: MailListBelow): Promise<RawImapEnvelopePage> => {
    const beforeId = below?.lastId;
    server.asked.push({ offset, limit, beforeId });
    const newest = [...server.uids].sort((a, b) => b - a);
    const from = beforeId === undefined || server.graph ? newest.slice(offset) : newest.filter((u) => u < Number(beforeId));
    const messages = from.slice(0, limit).map(envelopeOf);
    // As `listEnvelopes` says it: a page below the list ends it where no more lay below than were asked for.
    return { total: newest.length, unseen: 0, messages, ...(below && from.length <= limit ? { end: true } : {}) } as unknown as RawImapEnvelopePage;
  }),
}));

const { MailListScreen } = await import("./screens/MailListScreen");
const { MAIL_DUE_EVENT } = await import("./services/mail/mailDue");

let container: HTMLDivElement;
let root: Root;

const vault = { vaultId: "local", db: undefined } as never;

async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
}
/** The UIDs of the rows on screen, top to bottom. */
const shown = () => [...container.querySelectorAll<HTMLElement>("li[data-anchor-id]")].map((li) => li.getAttribute("data-anchor-id")!.split("\u0000").pop());
const loadMore = async () => {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "mail.loadMore" || /load more|mehr laden/i.test(b.textContent ?? ""));
  expect(button, "the list offers Load more").toBeDefined();
  await act(async () => button!.click());
  await settle();
};
const readAgain = async () => {
  await act(async () => window.dispatchEvent(new Event(MAIL_DUE_EVENT)));
  await settle();
};
const freshNewest = (n: number) => [...server.uids].sort((a, b) => b - a).slice(0, n).map(String);

beforeEach(async () => {
  server.uids = Array.from({ length: 100 }, (_, i) => i + 1);
  server.next = 101;
  server.epoch = 1;
  server.asked = [];
  server.graph = false;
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
});

describe("the phone's mail list, read again over Load more", () => {
  it("reads the length it shows after an arrival, and goes on below the last row", async () => {
    expect(shown()).toEqual(freshNewest(PAGE));
    await loadMore();
    expect(shown()).toEqual(freshNewest(2 * PAGE));

    server.uids.push(server.next++); // mail arrived
    await readAgain();
    expect(server.asked[server.asked.length - 1]).toEqual({ offset: 0, limit: 2 * PAGE, beforeId: undefined });
    expect(shown()).toEqual(freshNewest(2 * PAGE));

    await loadMore();
    expect(server.asked[server.asked.length - 1]?.beforeId).toBe(freshNewest(2 * PAGE)[2 * PAGE - 1]);
    expect(shown()).toEqual(freshNewest(3 * PAGE));
  });

  it("keeps no row of the folder's old numbering after it was renumbered", async () => {
    await loadMore();
    // UIDVALIDITY changes: the server numbers its messages anew, from 1.
    server.uids = server.uids.filter((u) => u % 3 !== 0);
    const count = server.uids.length;
    server.uids = Array.from({ length: count }, (_, i) => i + 1);
    server.next = count + 1;
    server.epoch = 2;
    await readAgain();
    expect(shown()).toEqual(freshNewest(2 * PAGE));
    await loadMore();
    expect(shown()).toEqual(freshNewest(3 * PAGE));
  });

  it("goes on below the last row by its id and date, and ends where nothing lies below though mail arrived above", async () => {
    server.uids = Array.from({ length: 45 }, (_, i) => i + 1);
    await readAgain();
    expect(shown()).toEqual(freshNewest(PAGE));
    // Mail arrived above the list: the folder counts more than it shows, but nothing lies below it after this page.
    for (let i = 0; i < 20; i++) server.uids.push(server.next++);
    await loadMore();
    const calls = vi.mocked((await import("@plainva/ui/mail")).listEnvelopes).mock.calls;
    const asked = calls[calls.length - 1]?.[5];
    expect(asked).toEqual({ lastId: "16", dateTs: 16_000, sameDate: 1, shown: PAGE });
    expect(shown()).toHaveLength(45);
    const more = [...container.querySelectorAll("button")].find((b) => b.textContent === "mail.loadMore" || /load more|mehr laden/i.test(b.textContent ?? ""));
    expect(more, "nothing below the list: Load more goes").toBeUndefined();
  });

  it("shows a row once when mail arrives between two pages of a folder paged by offset (Graph)", async () => {
    server.graph = true;
    server.uids.push(server.next++); // the newest row moves every later one down by one
    await loadMore();
    const ids = shown();
    expect(new Set(ids).size, "no row twice").toBe(ids.length);
    // The page by offset repeats the last row shown; it is shown once, and nothing is missing below the first page.
    expect(ids).toEqual(freshNewest(2 * PAGE).slice(1));
  });
});
