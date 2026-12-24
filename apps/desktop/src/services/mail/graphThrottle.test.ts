import { beforeEach, describe, expect, it, vi } from "vitest";
import { graphMailboxLoad, resetGraphMailboxGatesForTests } from "@plainva/core";
import { setPlatformServices } from "@plainva/ui";
import { graphFetchRaw, graphListFolders, mailSecretKey, setMailPlatform, type MailAccountConfig } from "@plainva/ui/mail";

/**
 * Graph answers 429 "ApplicationThrottled — over its MailboxConcurrency limit"
 * when too many requests for one mailbox are in the air, and the mail screen
 * opens folders and messages together. Reported from a device on 2026-07-26,
 * with the mailbox list failing outright.
 *
 * Two guarantees are pinned here: a throttled request is retried rather than
 * surfaced as an error, and requests never exceed the small in-flight gate.
 */

const account: MailAccountConfig = {
  id: "acc",
  label: "Microsoft",
  host: "",
  port: 0,
  user: "me@outlook.com",
  kind: "microsoft",
  clientId: "cid",
};

const secrets = new Map<string, unknown>();
/** The mailbox's key in the gate: `gateKeyFor` in `graphMail.ts` (`mailIdentity` of the account). */
const GATE_KEY = "microsoft||0|me@outlook.com";

function installPlatform(api: typeof fetch): void {
  setPlatformServices({
    loadSettings: async () => ({
      get: async () => undefined,
      set: async () => {},
      delete: async () => true,
      keys: async () => [],
      save: async () => {},
    }),
    credentials: {
      readSecret: async <T,>(k: string) => (secrets.get(k) ?? null) as T | null,
      writeSecret: async (k: string, v: unknown) => void secrets.set(k, v),
      removeSecret: async (k: string) => void secrets.delete(k),
    },
    openExternal: async () => {},
  });
  const token: typeof fetch = async () =>
    new Response(JSON.stringify({ access_token: "t", refresh_token: "r", expires_in: 3600 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  setMailPlatform({
    transport: new Proxy({} as never, { get: () => () => Promise.reject(new Error("no IMAP here")) }),
    http: { api, token },
  });
}

const folders = JSON.stringify({ value: [{ id: "1", displayName: "Inbox", childFolderCount: 0 }] });

describe("Graph throttling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetGraphMailboxGatesForTests();
    secrets.clear();
    secrets.set(mailSecretKey("v1", "acc"), { refreshToken: "r" });
  });

  it("waits and retries when Graph reports the mailbox concurrency limit", async () => {
    // Opening the mail screen asks for the folder list AND every well-known
    // folder — seven requests for one mailbox, which is what tripped the limit
    // on the device. The first answer here is the throttle Graph sent back.
    let calls = 0;
    let throttled = false;
    installPlatform(async () => {
      calls++;
      if (!throttled) {
        throttled = true;
        return new Response(JSON.stringify({ error: { code: "ApplicationThrottled" } }), {
          status: 429,
          headers: { "Retry-After": "2" },
        });
      }
      return new Response(folders, { status: 200, headers: { "content-type": "application/json" } });
    });

    const pending = graphListFolders("v1", account);
    await vi.advanceTimersByTimeAsync(2100); // the Retry-After Graph asked for
    const boxes = await pending;

    // The throttled call was repeated instead of surfacing as an error.
    expect(throttled).toBe(true);
    expect(calls).toBeGreaterThan(1);
    expect(boxes.map((b) => b.name)).toContain("Inbox");
  });

  // Four: Microsoft's limit per app and mailbox, one gate for every mail request (`inGraphMailboxSlot`, plan `mail-abruf`; the calendar is not in it yet).
  it("never has more than four requests for one mailbox in the air", async () => {
    let inFlight = 0;
    let peak = 0;
    installPlatform(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return new Response(folders, { status: 200, headers: { "content-type": "application/json" } });
    });

    const all = Promise.all(Array.from({ length: 8 }, () => graphListFolders("v1", account)));
    await vi.advanceTimersByTimeAsync(500);
    await all;

    expect(peak).toBe(4);
  });

  // A 429 is waited out in the slot (review of the follow-up, round 1, H1):
  // while the mailbox's four are told to wait, nothing more of it goes out, and
  // the line behind them waits until they are through.
  it("waits out a 429 in its slot, so the line behind it waits too", async () => {
    const sent: string[] = [];
    const throttledOnce = new Set<string>();
    installPlatform(async (url) => {
      const u = String(url);
      sent.push(u.endsWith("/$value") ? u.split("/").slice(-2)[0] : "folders");
      if (u.endsWith("/$value") && !throttledOnce.has(u)) {
        throttledOnce.add(u);
        return new Response("", { status: 429, headers: { "Retry-After": "5" } });
      }
      return new Response(u.endsWith("/$value") ? "raw" : folders, { status: 200 });
    });

    const raws = Promise.all(Array.from({ length: 4 }, (_, i) => graphFetchRaw("v1", account, "Inbox", `w${i}`)));
    await vi.advanceTimersByTimeAsync(100);
    let listed = false;
    const list = graphListFolders("v1", account).then(() => (listed = true));
    await vi.advanceTimersByTimeAsync(4000);

    expect(throttledOnce.size).toBe(4);
    expect(sent).toHaveLength(4);
    expect(listed).toBe(false);
    expect(graphMailboxLoad(GATE_KEY)).toEqual({ inFlight: 4, waiting: 1 });

    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all([raws, list]);
    // The four tried again in their slots; the folder list went only after one of them was through.
    expect(sent.slice(4).sort()).toEqual(["folders", "w0", "w1", "w2", "w3"]);
    expect(sent[4]).toBe("w0");
  });

  it("counts the raw .eml fetches in the same four and retries them when throttled", async () => {
    let inFlight = 0;
    let peak = 0;
    let throttled = false;
    installPlatform(async (url) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      if (String(url).endsWith("/$value")) {
        if (!throttled) {
          throttled = true;
          return new Response("", { status: 429, headers: { "Retry-After": "1" } });
        }
        return new Response("raw", { status: 200 });
      }
      return new Response(folders, { status: 200, headers: { "content-type": "application/json" } });
    });

    const all = Promise.all([
      ...Array.from({ length: 6 }, (_, i) => graphFetchRaw("v1", account, "Inbox", `m${i}`)),
      ...Array.from({ length: 2 }, () => graphListFolders("v1", account)),
    ]);
    await vi.advanceTimersByTimeAsync(3000);
    const [raw] = await all;

    expect(peak).toBe(4);
    expect(throttled).toBe(true);
    expect(raw).toBe(btoa("raw"));
  });
});
