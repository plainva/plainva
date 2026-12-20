import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { OneDriveSyncTarget } from "../../src/sync/OneDriveSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { streamUpload } from "../../src/sync/streamUpload.js";
import type { SyncUploader } from "../../src/sync/ISyncTarget.js";
import { RateBrake, rateBrakeFor } from "../../src/sync/rateBrake.js";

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

afterEach(() => vi.restoreAllMocks());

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
