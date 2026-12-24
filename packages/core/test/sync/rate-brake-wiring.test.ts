import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { OneDriveSyncTarget } from "../../src/sync/OneDriveSyncTarget.js";
import { S3SyncTarget, s3SlowDown } from "../../src/sync/S3SyncTarget.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { streamUpload } from "../../src/sync/streamUpload.js";
import type { SyncUploader } from "../../src/sync/ISyncTarget.js";
import { RateBrake, rateBrakeFor, resetRateBrakesForTests } from "../../src/sync/rateBrake.js";

/**
 * Every provider sends its requests through the brake of its own service
 * account (sync throughput, lever A4): a throttle met by one request holds
 * the account's other requests, and two vaults on one account share it.
 */

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Answers the first request with `first`, every later one with 404. */
function answering(first: () => Response): Fetch {
  let n = 0;
  return async () => (n++ === 0 ? first() : new Response("", { status: 404 }));
}
const throttled = () => new Response("", { status: 429, headers: { "Retry-After": "0" } });

const targets: Array<[string, string, (fetchFn: Fetch) => { listFolders(path: string): Promise<unknown> }]> = [
  ["Google Drive", "drive:cid", (f) => {
    const t = new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootFolderId: "root-id" }, f);
    t.accessTokenProvider = async () => "a";
    return t;
  }],
  ["OneDrive", "onedrive:cid", (f) => new OneDriveSyncTarget({ clientId: "cid", refreshToken: "r", accessToken: "a" }, f)],
  ["Dropbox", "dropbox:key", (f) => new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" }, f)],
  ["S3", "s3:store.example:9000/bucket", (f) => new S3SyncTarget({ endpoint: "http://store.example:9000", region: "us-east-1", bucket: "bucket", accessKeyId: "k", secretAccessKey: "s" }, f)],
  ["WebDAV", "webdav:https://dav.example", (f) => new WebDavSyncTarget({ url: "https://dav.example/remote.php/webdav", user: "u", pass: "p" }, f)],
];

afterEach(() => { vi.restoreAllMocks(); resetRateBrakesForTests(); });

describe("rate brake wiring (lever A4)", () => {
  it.each(targets)("%s holds its account's brake on a 429", async (_name, scope, make) => {
    const noted = vi.spyOn(RateBrake.prototype, "noteThrottled");
    await make(answering(throttled)).listFolders("").catch(() => undefined);
    expect(noted).toHaveBeenCalled();
    expect(noted.mock.contexts[0]).toBe(rateBrakeFor(scope));
  });

  it("Google Drive holds the account on its 403 rate limit too", async () => {
    const noted = vi.spyOn(RateBrake.prototype, "noteThrottled");
    const limited = () => new Response(JSON.stringify({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }), { status: 403 });
    const t = new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootFolderId: "root-id" }, answering(limited));
    t.accessTokenProvider = async () => "a";
    await t.listFolders("").catch(() => undefined);
    expect(noted).toHaveBeenCalled();
    expect(noted.mock.contexts[0]).toBe(rateBrakeFor("drive:cid"));
  });

  // F-A4-1: the caller's signal ends a hold at once. The account is held for
  // the longest hold; without the signal reaching the wait, the call would
  // sit out 32 s and the test time out.
  const sending: Array<[string, string, (fetchFn: Fetch) => (init: RequestInit) => Promise<Response>]> = [
    ["Google Drive", "drive:cid", (f) => {
      const t = new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootFolderId: "root-id" }, f);
      t.accessTokenProvider = async () => "a";
      return (init) => (t as never as { authedFetch(m: string, u: string, i: RequestInit): Promise<Response> }).authedFetch("GET", "https://www.googleapis.com/drive/v3/files", init);
    }],
    ["OneDrive", "onedrive:cid", (f) => {
      const t = new OneDriveSyncTarget({ clientId: "cid", refreshToken: "r", accessToken: "a" }, f);
      return (init) => (t as never as { authedFetch(m: string, u: string, i: RequestInit): Promise<Response> }).authedFetch("GET", "https://graph.microsoft.com/v1.0/me/drive/root", init);
    }],
    ["Dropbox", "dropbox:key", (f) => {
      const t = new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" }, f);
      return (init) => (t as never as { authedFetch(u: string, i: RequestInit): Promise<Response> }).authedFetch("https://api.dropboxapi.com/2/files/list_folder", init);
    }],
    ["WebDAV", "webdav:https://dav.example", (f) => {
      const t = new WebDavSyncTarget({ url: "https://dav.example/remote.php/webdav", user: "u", pass: "p" }, f);
      return (init) => (t as never as { request(m: string, u: string, i: RequestInit): Promise<Response> }).request("PROPFIND", "https://dav.example/remote.php/webdav/", init);
    }],
  ];

  it.each(sending)("%s ends a hold at once when the caller aborts (F-A4-1)", async (_name, scope, make) => {
    rateBrakeFor(scope).noteThrottled(32_000);
    const fetchFn = vi.fn<Fetch>(async () => new Response("", { status: 200 }));
    const controller = new AbortController();
    const out = make(fetchFn)({ signal: controller.signal }).then(() => "answered", (e: Error) => e.name);
    await new Promise<void>(r => setTimeout(r, 20));
    controller.abort();
    expect(await out).toBe("AbortError");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  // The streamed uploads of Drive and Dropbox hand their signal on too
  // (follow-up 2); the native uploader is never reached while held.
  const streaming: Array<[string, string, (uploader: SyncUploader) => (init: RequestInit) => Promise<Response>]> = [
    ["Google Drive", "drive:cid", (u) => {
      const t = new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootFolderId: "root-id" }, undefined, 30000, u);
      t.accessTokenProvider = async () => "a";
      return (init) => (t as never as { authedFetch(m: string, url: string, i: RequestInit, r: boolean, s: unknown): Promise<Response> })
        .authedFetch("PATCH", "https://www.googleapis.com/upload/drive/v3/files/x", init, false, { path: "a.md", size: 1 });
    }],
    ["Dropbox", "dropbox:key", (u) => {
      const t = new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" }, undefined, 30000, undefined, u);
      return (init) => (t as never as { authedFetch(url: string, i: RequestInit, r: boolean, s: unknown): Promise<Response> })
        .authedFetch("https://content.dropboxapi.com/2/files/upload", init, false, { ref: { path: "a.md", size: 1 }, offset: 0, length: 1 });
    }],
  ];

  it.each(streaming)("%s ends the hold of a streamed upload at once when the caller aborts", async (_name, scope, make) => {
    rateBrakeFor(scope).noteThrottled(32_000);
    const uploader = vi.fn<SyncUploader>(async () => ({ status: 200, headers: {}, body: "{}" }));
    const controller = new AbortController();
    const out = make(uploader)({ signal: controller.signal }).then(() => "answered", (e: Error) => e.name);
    await new Promise<void>(r => setTimeout(r, 20));
    controller.abort();
    expect(await out).toBe("AbortError");
    expect(uploader).not.toHaveBeenCalled();
  });

  // S3 names its throttle on a 503 by the error code (follow-up 2; sources at
  // `s3SlowDown`). It holds the bucket; a write is still not repeated.
  const s3Error = (code: string, headers: Record<string, string> = {}) => () =>
    new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>Please reduce your request rate.</Message></Error>`, { status: 503, headers: { "Content-Type": "application/xml", ...headers } });
  const s3 = (f: Fetch, uploader?: SyncUploader) =>
    new S3SyncTarget({ endpoint: "http://store.example:9000", region: "us-east-1", bucket: "bucket", accessKeyId: "k", secretAccessKey: "s" }, f, 30000, () => new Date("2026-12-20T12:00:00Z"), uploader);
  const S3_SCOPE = "s3:store.example:9000/bucket";

  it.each(["SlowDown", "SlowDownRead", "SlowDownWrite"])("S3 holds the bucket on a 503 %s", async (code) => {
    // Noted, not waited out: the test checks the brake is set, not its clock.
    const noted = vi.spyOn(RateBrake.prototype, "noteThrottled").mockReturnValue(0);
    await s3(answering(s3Error(code))).listFolders("").catch(() => undefined);
    expect(noted).toHaveBeenCalled();
    expect(noted.mock.contexts[0]).toBe(rateBrakeFor(S3_SCOPE));
    // No Retry-After; the second argument is the window's round (B2).
    expect(noted.mock.calls[0]?.[0]).toBeNull();
    expect(typeof noted.mock.calls[0]?.[1]).toBe("number");
  });

  it("S3 holds nothing on a 503 ServiceUnavailable without Retry-After, nor on a code it does not know", async () => {
    const noted = vi.spyOn(RateBrake.prototype, "noteThrottled");
    vi.spyOn(Math, "random").mockReturnValue(0);
    for (const code of ["ServiceUnavailable", "InternalError", "SlowDownPlease", "slowdown"]) {
      await s3(answering(s3Error(code))).listFolders("").catch(() => undefined);
    }
    expect(noted).not.toHaveBeenCalled();
    expect(await s3SlowDown(new Response("<Error><Code>SlowDown</Code></Error>", { status: 500 }))).toBe(false);
    // Only the top of a body is searched (follow-up 3 to A).
    expect(await s3SlowDown(new Response(`<Error>${" ".repeat(64 * 1024)}<Code>SlowDown</Code></Error>`, { status: 503 }))).toBe(false);
    expect(await s3SlowDown(new Response(`<Error>${" ".repeat(60 * 1024)}<Code>SlowDown</Code></Error>`, { status: 503 }))).toBe(true);
    expect(await s3SlowDown(new Response(null, { status: 503 }))).toBe(false);
  });

  it("S3 sends a write met by SlowDown once, holds the bucket and leaves the body readable", async () => {
    for (const streamed of [false, true]) {
      const noted = vi.spyOn(RateBrake.prototype, "noteThrottled");
      const fetchFn = vi.fn<Fetch>(async () => s3Error("SlowDownWrite")());
      const uploader = vi.fn<SyncUploader>(async () => ({ status: 503, headers: {}, body: "<Error><Code>SlowDownWrite</Code></Error>" }));
      const t = s3(fetchFn, streamed ? uploader : undefined);
      const sent = await (t as never as { signedFetch(m: string, k: string, o: object): Promise<Response> })
        .signedFetch("PUT", "Vault/a.md", streamed ? { bodyRef: { path: "a.md", size: 1, sha256: "0".repeat(64) } } : { body: new Uint8Array([1]) });
      expect(sent.status).toBe(503);
      expect(await sent.text()).toContain("SlowDownWrite");
      expect((streamed ? uploader : fetchFn).mock.calls.length).toBe(1);
      expect(noted.mock.contexts[0]).toBe(rateBrakeFor(S3_SCOPE));
      noted.mockRestore();
    }
  });

  it("a streamed upload holds the brake it is handed", async () => {
    const noted = vi.spyOn(RateBrake.prototype, "noteThrottled");
    const brake = rateBrakeFor("stream:test");
    let n = 0;
    const uploader: SyncUploader = async () => (n++ === 0 ? { status: 429, headers: { "Retry-After": "0" }, body: "" } : { status: 200, headers: {} as Record<string, string>, body: "{}" });
    const res = await streamUpload(uploader, { ref: { path: "a.md", size: 1 } as never, url: "https://x/u", method: "PUT" }, { brake });
    expect(res.status).toBe(200);
    expect(noted.mock.contexts[0]).toBe(brake);
  });
});
