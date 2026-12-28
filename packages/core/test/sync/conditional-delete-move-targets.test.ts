import { afterEach, describe, expect, it, vi } from "vitest";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";
import { OneDriveSyncTarget } from "../../src/sync/OneDriveSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { RemoteChangedError, type ExpectedRemote, type SyncOperation } from "../../src/sync/ISyncTarget.js";
import { SyncEngine, expectedDeletionOf } from "../../src/sync/SyncEngine.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { realSqlite } from "../helpers/realSqlite.js";
import { MemoryVaultAdapter } from "../helpers/memoryVault.js";
import { createHash } from "node:crypto";
import { UnsyncableFileError } from "../../src/sync/errorKind.js";
import { byteExactDav } from "../helpers/byteExactDav.js";

/**
 * A DELETE removes only the version this device saw last, and a MOVE never
 * replaces what lies at its destination (Fehlerliste 0.9.0 A1), in the way
 * each service understands: WebDAV with `If-Match` and `Overwrite: F`,
 * OneDrive on the item's `eTag` and `conflictBehavior=fail` in the address, S3 by asking
 * right before (and `If-Match` where the store keeps conditional deletes),
 * Dropbox on the `rev` (`parent_rev`, `autorename: false`), Google Drive by
 * asking right before — it has no conditional delete. A refusal is
 * `RemoteChangedError`, and nothing is deleted or replaced.
 *
 * The services are played by small in-memory fakes that answer as the
 * documentation describes; none of this ran against a real provider.
 */

afterEach(() => vi.restoreAllMocks());

const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | undefined) => new TextDecoder().decode(data);
const marker = (value: string): ExpectedRemote => ({ kind: "marker", marker: value });
const del = (path: string, expectedRemote?: ExpectedRemote): SyncOperation =>
  ({ id: 1, file_path: path, operation: "delete", retry_count: 0, next_retry_at: 0, queued_at: 0, ...(expectedRemote ? { expectedRemote } : {}) });
const move = (from: string, to: string, expectedRemote?: ExpectedRemote): SyncOperation =>
  ({ id: 1, file_path: from, new_path: to, operation: "rename", retry_count: 0, next_retry_at: 0, queued_at: 0, ...(expectedRemote ? { expectedRemote } : {}) });
/** This device never knew a version of the path at the remote (loeschen-ohne-basis). */
const UNSEEN: ExpectedRemote = { kind: "absent" };

describe("what a deletion expects (the engine)", () => {
  it("no file where this device knew no version when it queued the deletion; else the base's marker, or none", () => {
    // Known when queued, or not recorded (queued by an older version): as before.
    for (const remote_known of [1, null, undefined]) {
      expect(expectedDeletionOf({ remote_known }, { base_etag: "e1" })).toEqual(marker("e1"));
      expect(expectedDeletionOf({ remote_known }, { base_etag: null })).toBeUndefined();
      expect(expectedDeletionOf({ remote_known }, null)).toBeUndefined();
    }
    // Not known when queued: whatever row stands at the path by now.
    expect(expectedDeletionOf({ remote_known: 0 }, null)).toEqual(UNSEEN);
    expect(expectedDeletionOf({ remote_known: 0 }, { base_etag: "e1" })).toEqual(UNSEEN);
  });
});

describe("WebDAV", () => {
  function target(options?: Parameters<typeof byteExactDav>[1]) {
    const dav = byteExactDav(undefined, options);
    const requests: { method: string; headers: Headers }[] = [];
    const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, (input, init) => {
      requests.push({ method: (init?.method ?? "GET").toUpperCase(), headers: new Headers(init?.headers as HeadersInit | undefined) });
      return dav.fetch(input, init);
    });
    const put = (path: string, content: string) => dav.files.set(path, { bytes: bytes(content), etag: `x${dav.files.size + 1}` });
    return { dav, t, requests, put };
  }

  it("deletes with If-Match on the version this device saw", async () => {
    const { dav, t, put, requests } = target();
    put("a.md", "seen");
    await t.push(del("a.md", marker("x1")));
    expect(dav.files.has("a.md")).toBe(false);
    expect(requests.find((r) => r.method === "DELETE")!.headers.get("If-Match")).toBe(`"x1"`);
  });

  it("deletes nothing when another device changed the file", async () => {
    quiet();
    const { dav, t, put } = target();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", marker("x0")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(dav.files.get("a.md")!.bytes)).toBe("theirs");
  });

  it("a file that is gone already is done", async () => {
    const { t } = target();
    await expect(t.push(del("a.md", marker("x1")))).resolves.toBeUndefined();
  });

  it("weak tags: asks right before deleting", async () => {
    quiet();
    const { dav, t, put, requests } = target({ weakEtags: true });
    put("a.md", "theirs");
    await expect(t.push(del("a.md", marker("W/x0")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(dav.files.has("a.md")).toBe(true);
    await t.push(del("a.md", marker("W/x1")));
    expect(dav.files.has("a.md")).toBe(false);
    expect(requests.filter((r) => r.method === "DELETE").every((r) => !r.headers.has("If-Match"))).toBe(true);
  });

  it("without an expectation (a folder, a file never synced) deletes after asking whether it is a folder that holds files", async () => {
    const { dav, t, put, requests } = target();
    put("a.md", "x");
    await t.push(del("a.md"));
    expect(dav.files.has("a.md")).toBe(false);
    expect(requests.map((r) => r.method)).toEqual(["PROPFIND", "DELETE"]);
  });

  it("a file this device never saw is not deleted, nor moved: it is another device's (loeschen-ohne-basis)", async () => {
    quiet();
    const { dav, t, put, requests } = target();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    await expect(t.push(move("a.md", "b.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect(text(dav.files.get("a.md")!.bytes)).toBe("theirs");
    expect(dav.files.has("b.md")).toBe(false);
    expect(requests.some((r) => r.method === "DELETE" || r.method === "MOVE")).toBe(false);
    // Nothing there: the deletion is done, the move finds its source missing.
    await expect(t.push(del("c.md", UNSEEN))).resolves.toBeUndefined();
    await expect(t.push(move("c.md", "d.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
  });

  it("a move of a source this device never saw onto a file is refused as a moved remote (A1)", async () => {
    quiet();
    const { dav, t, put } = target();
    put("a.md", "theirs");
    put("b.md", "also theirs");
    await expect(t.push(move("a.md", "b.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(dav.files.get("a.md")!.bytes)).toBe("theirs");
    expect(text(dav.files.get("b.md")!.bytes)).toBe("also theirs");
    // Nor onto a folder that holds a file (review F4); an empty one is no refusal.
    await dav.fetch(`${dav.url}F/`, { method: "MKCOL" });
    await expect(t.push(move("a.md", "F", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    await dav.fetch(`${dav.url}F/plan.md`, { method: "PUT", body: bytes("theirs plan") });
    await expect(t.push(move("a.md", "F", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(dav.files.get("F/plan.md")!.bytes)).toBe("theirs plan");
  });

  it("a folder this device never saw moves only while it holds no file; one with a file stays", async () => {
    const { dav, t } = target();
    await dav.fetch(`${dav.url}Theirs/`, { method: "MKCOL" });
    await dav.fetch(`${dav.url}Theirs/a.md`, { method: "PUT", body: bytes("theirs") });
    await expect(t.push(move("Theirs", "Mine", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect(text(dav.files.get("Theirs/a.md")!.bytes)).toBe("theirs");
    expect(dav.folders.has("Mine")).toBe(false);
    await dav.fetch(`${dav.url}Empty/`, { method: "MKCOL" });
    await t.push(move("Empty", "Moved", UNSEEN));
    expect([dav.folders.has("Empty"), dav.folders.has("Moved")]).toEqual([false, true]);
  });

  it("a move never replaces its destination: Overwrite: F, and a refusal leaves both files", async () => {
    quiet();
    const { dav, t, put, requests } = target();
    put("old.md", "mine");
    put("new.md", "theirs");
    await expect(t.push(move("old.md", "new.md"))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(dav.files.get("new.md")!.bytes)).toBe("theirs");
    expect(text(dav.files.get("old.md")!.bytes)).toBe("mine");
    expect(requests.find((r) => r.method === "MOVE")!.headers.get("Overwrite")).toBe("F");
  });

  it("a move to a free name goes as before; a change of letter case only carries no Overwrite", async () => {
    const { dav, t, put, requests } = target();
    put("old.md", "mine");
    await t.push(move("old.md", "new.md"));
    expect(text(dav.files.get("new.md")!.bytes)).toBe("mine");
    await t.push(move("new.md", "New.md"));
    expect(requests.filter((r) => r.method === "MOVE").map((r) => r.headers.get("Overwrite"))).toEqual(["F", null]);
  });
});

describe("S3", () => {
  const CREDS = { endpoint: "http://127.0.0.1:9000", region: "us-east-1", bucket: "vault", accessKeyId: "k", secretAccessKey: "s" };

  function bucket(mode: "aws" | "501" = "aws") {
    const objects = new Map<string, { body: Uint8Array; etag: string }>();
    const requests: { method: string; headers: Record<string, string>; key: string }[] = [];
    let seq = 0;
    const respond = (status: number, headers: Record<string, string> = {}, body = "") => new Response(status === 204 ? null : body, { status, headers });
    const fetchFn = async (url: string, init: any) => {
      const method = init.method as string;
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
      const u = new URL(url);
      const key = decodeURIComponent(u.pathname.replace(/^\/vault\/?/, ""));
      requests.push({ method, headers, key });
      const current = objects.get(key);
      if (method === "GET" && u.searchParams.get("list-type") === "2") {
        const prefix = u.searchParams.get("prefix") ?? "";
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
        const xml = `<?xml version="1.0"?><ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key><ETag>"${objects.get(k)!.etag}"</ETag><Size>1</Size><LastModified>2026-10-21T00:00:00.000Z</LastModified></Contents>`).join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`;
        return respond(200, {}, xml);
      }
      if (method === "HEAD") return current ? respond(200, { ETag: `"${current.etag}"`, "Content-Length": String(current.body.length) }) : respond(404);
      if (method === "DELETE") {
        const ifMatch = headers["if-match"];
        if (ifMatch && mode === "501") return respond(501);
        if (ifMatch && current && ifMatch !== `"${current.etag}"`) return respond(412);
        objects.delete(key);
        return respond(204);
      }
      if (method === "PUT" && headers["x-amz-copy-source"]) {
        const from = decodeURIComponent(headers["x-amz-copy-source"].replace(/^\/vault\//, ""));
        const etag = `s${++seq}`;
        objects.set(key, { body: objects.get(from)!.body, etag });
        return respond(200, {}, `<CopyObjectResult><ETag>"${etag}"</ETag></CopyObjectResult>`);
      }
      throw new Error(`unexpected ${method} ${url}`);
    };
    const t = new S3SyncTarget(CREDS as any, fetchFn as any, 30000, () => new Date(Date.UTC(2026, 9, 21)));
    const put = (key: string, content: string) => objects.set(key, { body: bytes(content), etag: `s${++seq}` });
    return { objects, requests, t, put };
  }

  it("asks right before, then deletes with If-Match on the ETag this device saw", async () => {
    const { objects, t, put, requests } = bucket();
    put("a.md", "seen");
    await t.push(del("a.md", marker("s1")));
    expect(objects.has("a.md")).toBe(false);
    expect(requests.find((r) => r.method === "DELETE" && r.key === "a.md")!.headers["if-match"]).toBe(`"s1"`);
  });

  it("deletes nothing when another device changed the object", async () => {
    quiet();
    const { objects, t, put } = bucket();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", marker("s0")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(objects.get("a.md")!.body)).toBe("theirs");
  });

  it("a store without conditional deletes (501) deletes after the question", async () => {
    quiet();
    const { objects, t, put } = bucket("501");
    put("a.md", "seen");
    await t.push(del("a.md", marker("s1")));
    expect(objects.has("a.md")).toBe(false);
  });

  it("an object this device never saw is not deleted, nor moved: it is another device's (loeschen-ohne-basis)", async () => {
    quiet();
    const { objects, t, put, requests } = bucket();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    await expect(t.push(move("a.md", "b.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect(text(objects.get("a.md")!.body)).toBe("theirs");
    expect(objects.has("b.md")).toBe(false);
    expect(requests.some((r) => r.method === "DELETE" || (r.method === "PUT" && r.headers["x-amz-copy-source"]))).toBe(false);
    // A folder of another device's objects moves with none of them.
    put("Theirs/a.md", "theirs");
    await expect(t.push(move("Theirs", "Mine", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect(text(objects.get("Theirs/a.md")!.body)).toBe("theirs");
    expect([...objects.keys()].some((k) => k.startsWith("Mine"))).toBe(false);
    // Nothing there: the deletion is done.
    await expect(t.push(del("c.md", UNSEEN))).resolves.toBeUndefined();
    // An empty folder (its marker only) moves: nothing of anyone's is in it.
    put("Empty/", "");
    await t.push(move("Empty", "Moved", UNSEEN));
    expect([objects.has("Empty/"), objects.has("Moved/")]).toEqual([false, true]);
  });

  it("a move never copies over an object at its destination", async () => {
    quiet();
    const { objects, t, put } = bucket();
    put("old.md", "mine");
    put("new.md", "theirs");
    await expect(t.push(move("old.md", "new.md"))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(objects.get("new.md")!.body)).toBe("theirs");
    expect(text(objects.get("old.md")!.body)).toBe("mine");
    await t.push(move("old.md", "free.md"));
    expect(text(objects.get("free.md")!.body)).toBe("mine");
    expect(objects.has("old.md")).toBe(false);
  });
});

describe("OneDrive", () => {
  const ROOT = "https://graph.microsoft.com/v1.0/me/drive/root:/Plainva/";

  function drive() {
    const items = new Map<string, { body: Uint8Array; cTag: string; eTag: string; id: string }>();
    /** Folders that hold nothing: an item of their own, with the `folder` facet. */
    const folders = new Set<string>();
    const requests: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
    let seq = 0;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const itemJson = (path: string) => { const i = items.get(path)!; return { id: i.id, name: path, cTag: i.cTag, eTag: i.eTag, size: i.body.length, file: {} }; };
    const store = (path: string, content: string) => {
      seq++;
      items.set(path, { body: bytes(content), cTag: `c${seq}`, eTag: `e${seq}`, id: `id-${path}` });
    };
    const fetchFn = async (url: string, init: any) => {
      const method = init.method as string;
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = String(v);
      requests.push({ method, url, headers, body: typeof init.body === "string" ? init.body : undefined });
      const rest = decodeURIComponent(url.slice(ROOT.length));
      const p = rest.replace(/:?\?.*$/, "").replace(/:$/, "");
      // An item's bytes (`:/content`): read, and written as a small upload.
      if (p.endsWith(":/content")) {
        const at = p.slice(0, -":/content".length);
        const held = items.get(at);
        if (method === "GET") return held ? new Response(held.body as BodyInit, { status: 200 }) : json(404, { error: { code: "itemNotFound" } });
        if (method === "PUT") {
          if (held && new URL(url).searchParams.get("@microsoft.graph.conflictBehavior") === "fail") return json(409, { error: { code: "nameAlreadyExists" } });
          if (held && headers["if-match"] && headers["if-match"] !== held.eTag) return json(412, { error: { code: "resourceModified" } });
          store(at, new TextDecoder().decode(init.body as Uint8Array));
          return json(held ? 200 : 201, itemJson(at));
        }
      }
      const current = items.get(p);
      // A folder is the items below its path: its children, and a PATCH moves them all.
      const below = (folder: string) => [...items.keys()].filter((k) => k.startsWith(`${folder}/`));
      if (method === "GET" && p.endsWith(":/children")) {
        const folder = p.slice(0, -":/children".length);
        const names = new Map<string, boolean>();
        for (const k of below(folder)) { const [head, ...tail] = k.slice(folder.length + 1).split("/"); names.set(head!, tail.length > 0 || names.get(head!) === true); }
        if (names.size === 0) return json(404, { error: { code: "itemNotFound" } });
        return json(200, { value: [...names].map(([name, folder]) => (folder ? { name, folder: {} } : { name, file: {} })) });
      }
      if (method === "PATCH" && !current && below(p).length > 0) {
        const to = JSON.parse(init.body).name as string;
        for (const k of below(p)) { items.set(`${to}${k.slice(p.length)}`, items.get(k)!); items.delete(k); }
        return json(200, { id: `id-${to}`, name: to, folder: {} });
      }
      if (!current && folders.has(p)) {
        if (method === "GET") return json(200, { id: `id-${p}`, name: p, folder: { childCount: 0 } });
        if (method === "DELETE") { folders.delete(p); return new Response(null, { status: 204 }); }
      }
      if (method === "GET") return current ? json(200, itemJson(p)) : json(404, { error: { code: "itemNotFound" } });
      if (method === "DELETE") {
        if (!current) return json(404, { error: { code: "itemNotFound" } });
        if (headers["if-match"] && headers["if-match"] !== current.eTag) return json(412, { error: { code: "resourceModified" } });
        items.delete(p);
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH") {
        if (!current) return json(404, { error: { code: "itemNotFound" } });
        const body = JSON.parse(init.body);
        const to = body.name as string;
        if (items.has(to) && to !== p) {
          if (new URL(url).searchParams.get("@microsoft.graph.conflictBehavior") === "fail") return json(409, { error: { code: "nameAlreadyExists" } });
        }
        items.delete(p);
        items.set(to, current);
        return json(200, itemJson(to));
      }
      throw new Error(`unexpected ${method} ${url}`);
    };
    const t = new OneDriveSyncTarget({ clientId: "cid", refreshToken: "r", accessToken: "a" } as any, fetchFn as any);
    return { items, folders, requests, t, store };
  }

  it("a move after an upload whose answer never came moves only this device's bytes (umbenennen-nach-gescheitertem-hochladen)", async () => {
    const mine = "mine X\n";
    for (const [atServer, expected] of [
      // The upload never arrived; another device created the name: its note stays.
      ["written on the other device\n", { "X.md": "written on the other device\n", "Y.md": mine }],
      // The upload arrived, only its answer was lost: the move moves it.
      [mine, { "Y.md": mine }],
    ] as const) {
      const { items, t, store } = drive();
      store("X.md", atServer);
      const db = await realSqlite();
      const queue = new SyncQueue(db);
      const repo = new SyncStateRepository(db);
      const vault = new MemoryVaultAdapter();
      await vault.writeTextFile("Y.md", mine);
      await repo.setPendingPushSha("X.md", createHash("sha256").update(mine).digest("hex"));
      await queue.queueRename("X.md", "Y.md");
      await new SyncEngine(queue, t, vault, repo).processQueue();
      expect(Object.fromEntries([...items].map(([k, v]) => [k, new TextDecoder().decode(v.body)]))).toEqual(expected);
      await db.close();
    }
  });

  describe("a move on an upload without answer, asked again (umbenennen-nach-gescheitertem-hochladen-nachzug)", () => {
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");
    const mine = "mine X\n";
    const THEIRS_HERE = "written on the other device\n";
    async function setUp(atServer: string) {
      const remote = drive();
      remote.store("X.md", atServer);
      const db = await realSqlite();
      const queue = new SyncQueue(db);
      const repo = new SyncStateRepository(db);
      const vault = new MemoryVaultAdapter();
      await vault.writeTextFile("Y.md", mine);
      const engine = new SyncEngine(queue, remote.t, vault, repo);
      const files = () => Object.fromEntries([...remote.items].map(([k, v]) => [k, new TextDecoder().decode(v.body)]));
      return { ...remote, db, queue, repo, engine, files };
    }

    for (const [label, atServer, expected] of [
      ["its own bytes there: moved once the answer comes", mine, { "Y.md": mine }],
      ["another device's note there: it stays once the answer comes", THEIRS_HERE, { "X.md": THEIRS_HERE, "Y.md": mine }],
    ] as const) {
      it(`no answer to the comparison decides nothing, the move waits and asks again; ${label}`, async () => {
        const { t, db, queue, repo, engine, files } = await setUp(atServer);
        await repo.setPendingPushSha("X.md", sha(mine));
        await queue.queueRename("X.md", "Y.md");
        const download = vi.spyOn(t, "download").mockRejectedValueOnce(new Error("network: no answer"));
        await engine.processQueue();
        expect(download).toHaveBeenCalledTimes(1);
        expect(files()).toEqual({ "X.md": atServer });
        expect(await db.query("SELECT operation, retry_count, remote_known FROM offline_queue")).toEqual([{ operation: "rename", retry_count: 1, remote_known: 2 }]);
        await db.execute("UPDATE offline_queue SET next_retry_at = 0");
        await engine.processQueue();
        expect(files()).toEqual(expected);
        await db.close();
      });
    }

    for (const [label, atServer, expected] of [
      ["its own bytes there: they stay as a copy", mine, { "X.md": mine, "Y.md": mine }],
      ["another device's note there: it stays", THEIRS_HERE, { "X.md": THEIRS_HERE, "Y.md": mine }],
    ] as const) {
      it(`no answer to the comparison in any attempt: the last goes as unknown, nothing waits for a person; ${label} (nachzug 2, Q2a)`, async () => {
        const { t, db, queue, repo, engine, files } = await setUp(atServer);
        await repo.setPendingPushSha("X.md", sha(mine));
        await queue.queueRename("X.md", "Y.md");
        vi.spyOn(t, "download").mockRejectedValue(new Error("network: no answer"));
        for (let i = 0; i < 4; i++) {
          await engine.processQueue();
          expect(files()).toEqual({ "X.md": atServer });
          await db.execute("UPDATE offline_queue SET next_retry_at = 0");
        }
        await engine.processQueue();
        expect(files()).toEqual(expected);
        expect(await db.query("SELECT operation FROM offline_queue")).toEqual([]);
        await db.close();
      });
    }

    it("a file the service will not hand out is no proof: the move goes as one the remote never had from here", async () => {
      const { t, db, queue, repo, engine, files } = await setUp(THEIRS_HERE);
      await repo.setPendingPushSha("X.md", sha(mine));
      await queue.queueRename("X.md", "Y.md");
      vi.spyOn(t, "download").mockRejectedValueOnce(new UnsyncableFileError("X.md", "cannotDownloadAbusiveFile"));
      await engine.processQueue();
      expect(files()).toEqual({ "X.md": THEIRS_HERE, "Y.md": mine });
      await db.close();
    });

    for (const [label, recorded] of [["nothing recorded", null], ["what is recorded is no JSON", "{not json"], ["an empty record", "{}"],
      ["what is recorded is JSON null", "null"], ["what is recorded is a list", "[\"a\"]"], ["a hash that is no text", "{\"\":5}"]] as const) {
      it(`a move to be proven with ${label} goes as unknown: another device's note stays`, async () => {
        const { db, repo, engine, files } = await setUp(THEIRS_HERE);
        await repo.setPendingPushSha("Y.md", sha(mine));
        await db.execute("INSERT INTO offline_queue (file_path, operation, new_path, queued_at, remote_known, own_uploads) VALUES ('X.md', 'rename', 'Y.md', 1, 2, ?)", [recorded]);
        await engine.processQueue();
        expect(files()).toEqual({ "X.md": THEIRS_HERE, "Y.md": mine });
        await db.close();
      });
    }
  });

  it("a folder moves on uploads without answer only where every one of them arrived (umbenennen-nach-gescheitertem-hochladen)", async () => {
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");
    const { items, t, store } = drive();
    // a.md arrived; b.md never did, and another device created it meanwhile.
    store("New/a.md", "mine a\n");
    store("New/b.md", "written on the other device\n");
    const db = await realSqlite();
    const queue = new SyncQueue(db);
    const repo = new SyncStateRepository(db);
    const vault = new MemoryVaultAdapter();
    await vault.writeTextFile("Newer/a.md", "mine a\n");
    await vault.writeTextFile("Newer/b.md", "mine b\n");
    await repo.setPendingPushSha("New/a.md", sha("mine a\n"));
    await repo.setPendingPushSha("New/b.md", sha("mine b\n"));
    await queue.queueRename("New", "Newer");
    await new SyncEngine(queue, t, vault, repo).processQueue().catch(() => undefined);
    expect(new TextDecoder().decode(items.get("New/b.md")!.body)).toBe("written on the other device\n");
    expect([...items.values()].filter((i) => new TextDecoder().decode(i.body) === "written on the other device\n")).toHaveLength(1);
    await db.close();
  });

  it("an empty folder this device never saw is deleted: a folder is no file of another device (loeschen-ohne-basis)", async () => {
    const { folders, t } = drive();
    folders.add("Empty");
    await expect(t.push(del("Empty", UNSEEN))).resolves.toBeUndefined();
    expect(folders.has("Empty")).toBe(false);
  });

  it("asks for the item, compares its cTag, and deletes on its eTag", async () => {
    const { items, t, store, requests } = drive();
    store("a.md", "seen");
    await t.push(del("a.md", marker("c1")));
    expect(items.has("a.md")).toBe(false);
    expect(requests.find((r) => r.method === "DELETE")!.headers["if-match"]).toBe("e1");
  });

  it("deletes nothing when another device changed the file", async () => {
    quiet();
    const { items, t, store } = drive();
    store("a.md", "theirs");
    await expect(t.push(del("a.md", marker("c0")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(items.get("a.md")!.body)).toBe("theirs");
  });

  it("a file this device never saw is not deleted, nor moved: it is another device's (loeschen-ohne-basis)", async () => {
    quiet();
    const { items, t, store, requests } = drive();
    store("a.md", "theirs");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    await expect(t.push(move("a.md", "b.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect(text(items.get("a.md")!.body)).toBe("theirs");
    expect(items.has("b.md")).toBe(false);
    expect(requests.some((r) => r.method === "DELETE" || r.method === "PATCH")).toBe(false);
    // Nothing there: the deletion is done.
    await expect(t.push(del("c.md", UNSEEN))).resolves.toBeUndefined();
  });

  it("a folder this device never saw moves only while it holds no file; one with a file stays", async () => {
    const { items, t, store } = drive();
    store("Theirs/a.md", "theirs");
    await expect(t.push(move("Theirs", "Mine", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect([...items.keys()]).toEqual(["Theirs/a.md"]);
    // One this device knew moves with what is in it, as before.
    await t.push(move("Theirs", "Known"));
    expect([...items.keys()]).toEqual(["Known/a.md"]);
  });

  it("a move never replaces its destination: conflictBehavior=fail, refused as a moved remote", async () => {
    quiet();
    const { items, t, store } = drive();
    store("old.md", "mine");
    store("new.md", "theirs");
    await expect(t.push(move("old.md", "new.md"))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(items.get("new.md")!.body)).toBe("theirs");
    expect(text(items.get("old.md")!.body)).toBe("mine");
  });
});

describe("Dropbox", () => {
  function account() {
    const files = new Map<string, { body: Uint8Array; hash: string; rev: string }>();
    const calls: { endpoint: string; arg: any }[] = [];
    let seq = 0;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const meta = (path: string) => { const f = files.get(path)!; return { ".tag": "file", name: path, path_display: path, content_hash: f.hash, rev: f.rev, id: `id:${path}`, size: f.body.length }; };
    const fetchFn = async (url: string, init: any) => {
      const arg = init.body ? JSON.parse(init.body) : {};
      const endpoint = url.replace(/^https:\/\/(api|content)\.dropboxapi\.com\/2\//, "");
      calls.push({ endpoint, arg });
      const strip = (p: string) => p.replace(/^\/[^/]+\//, "");
      if (endpoint === "files/get_metadata") {
        const p = strip(arg.path);
        return files.has(p) ? json(200, meta(p)) : json(409, { error_summary: "path/not_found/.." });
      }
      if (endpoint === "files/list_folder") {
        // A folder is the files below its path; none there, no folder.
        const p = strip(arg.path);
        const below = [...files.keys()].filter((k) => k.startsWith(`${p}/`));
        if (files.has(p)) return json(409, { error_summary: "path/not_folder/.." });
        if (below.length === 0) return json(409, { error_summary: "path/not_found/.." });
        return json(200, { entries: below.map(meta), cursor: "c", has_more: false });
      }
      if (endpoint === "files/delete_v2") {
        const p = strip(arg.path);
        const f = files.get(p);
        if (!f) return json(409, { error_summary: "path_lookup/not_found/.." });
        if (arg.parent_rev && arg.parent_rev !== f.rev) return json(409, { error_summary: "path_write/conflict/file/.." });
        files.delete(p);
        return json(200, { metadata: { ".tag": "file" } });
      }
      if (endpoint === "files/move_v2") {
        const from = strip(arg.from_path), to = strip(arg.to_path);
        if (!files.has(from)) return json(409, { error_summary: "from_lookup/not_found/.." });
        if (files.has(to) && to.toLowerCase() !== from.toLowerCase()) return json(409, { error_summary: "to/conflict/file/.." });
        files.set(to, files.get(from)!);
        files.delete(from);
        return json(200, { metadata: meta(to) });
      }
      throw new Error(`unexpected ${url}`);
    };
    const t = new DropboxSyncTarget({ appKey: "k", refreshToken: "r", accessToken: "a" } as any, fetchFn as any, 30000, { simpleUpload: 8, chunk: 4 });
    const put = (path: string, content: string) => files.set(path, { body: bytes(content), hash: `h(${content})`, rev: `r${++seq}` });
    return { files, calls, t, put };
  }

  it("asks for the file, compares its content_hash, and deletes on its rev", async () => {
    const { files, calls, t, put } = account();
    put("a.md", "seen");
    await t.push(del("a.md", marker("h(seen)")));
    expect(files.has("a.md")).toBe(false);
    expect(calls.find((c) => c.endpoint === "files/delete_v2")!.arg.parent_rev).toBe("r1");
  });

  it("deletes nothing when another device changed the file", async () => {
    quiet();
    const { files, t, put } = account();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", marker("h(seen)")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(files.get("a.md")!.body)).toBe("theirs");
  });

  it("a file this device never saw is not deleted, nor moved: it is another device's (loeschen-ohne-basis)", async () => {
    quiet();
    const { files, calls, t, put } = account();
    put("a.md", "theirs");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    await expect(t.push(move("a.md", "b.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    put("c.md", "also theirs");
    await expect(t.push(move("a.md", "c.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    // Nor onto a folder that holds a file (review F4).
    put("F/plan.md", "theirs plan");
    await expect(t.push(move("a.md", "F", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(files.get("a.md")!.body)).toBe("theirs");
    expect(files.has("b.md")).toBe(false);
    expect(text(files.get("F/plan.md")!.body)).toBe("theirs plan");
    expect(calls.some((c) => c.endpoint === "files/delete_v2" || c.endpoint === "files/move_v2")).toBe(false);
  });

  it("a move onto an existing name is refused as a moved remote, both files kept", async () => {
    quiet();
    const { files, t, put } = account();
    put("old.md", "mine");
    put("new.md", "theirs");
    await expect(t.push(move("old.md", "new.md"))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(text(files.get("new.md")!.body)).toBe("theirs");
    expect(text(files.get("old.md")!.body)).toBe("mine");
  });
});

describe("Google Drive", () => {
  /** One folder of files by name; `md5Checksum` is the marker. */
  function drive() {
    const files = new Map<string, { id: string; md5: string }>();
    let seq = 0;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const byId = (id: string) => [...files].find(([, f]) => f.id === id);
    const requests: { method: string; url: string }[] = [];
    const fetchFn = async (url: string, init: any) => {
      const u = decodeURIComponent(String(url));
      const method = init.method as string;
      requests.push({ method, url: u });
      if (method === "GET" && u.includes("/drive/v3/files?") && u.includes("vnd.google-apps.folder")) return json(200, { files: [{ id: "root-folder", name: "Plainva" }] });
      if (method === "GET" && u.includes("/drive/v3/files?")) {
        const name = u.match(/name='([^']*)'/)?.[1] ?? "";
        const hits = [...files].filter(([n]) => n.toLowerCase() === name.toLowerCase()).map(([n, f]) => ({ id: f.id, name: n, md5Checksum: f.md5 }));
        return json(200, { files: hits });
      }
      const idMatch = u.match(/\/drive\/v3\/files\/([^?]+)/);
      if (idMatch) {
        const hit = byId(idMatch[1]!);
        if (!hit) return json(404, {});
        if (method === "GET") return json(200, { id: hit[1].id, md5Checksum: hit[1].md5 });
        if (method === "DELETE") { files.delete(hit[0]); return new Response(null, { status: 204 }); }
        if (method === "PATCH") {
          const body = JSON.parse(init.body);
          files.delete(hit[0]);
          files.set(body.name ?? hit[0], hit[1]);
          return json(200, { id: hit[1].id, md5Checksum: hit[1].md5 });
        }
      }
      throw new Error(`unexpected ${method} ${u}`);
    };
    const t = new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", accessToken: "a" }, fetchFn as any);
    const put = (name: string, md5: string) => files.set(name, { id: `id${++seq}`, md5 });
    return { files, t, put, requests };
  }

  it("asks right before deleting: the version this device saw goes", async () => {
    const { files, t, put } = drive();
    put("a.md", "m1");
    await t.push(del("a.md", marker("m1")));
    expect(files.has("a.md")).toBe(false);
  });

  it("deletes nothing when another device changed the file", async () => {
    quiet();
    const { files, t, put } = drive();
    put("a.md", "m2");
    await expect(t.push(del("a.md", marker("m1")))).rejects.toBeInstanceOf(RemoteChangedError);
    expect(files.get("a.md")!.md5).toBe("m2");
  });

  it("a file this device never saw is not deleted, nor moved: it is another device's (loeschen-ohne-basis)", async () => {
    quiet();
    const { files, t, put, requests } = drive();
    put("a.md", "m1");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    await expect(t.push(move("a.md", "b.md", UNSEEN))).resolves.toEqual({ renameSourceMissing: true });
    expect([...files.keys()]).toEqual(["a.md"]);
    expect(requests.some((r) => r.method === "DELETE" || r.method === "PATCH")).toBe(false);
  });

  it("an id remembered for a file another device has deleted since is no file: the deletion is done", async () => {
    quiet();
    const { files, t, put } = drive();
    put("a.md", "m1");
    await expect(t.push(del("a.md", UNSEEN))).rejects.toBeInstanceOf(RemoteChangedError);
    files.delete("a.md");
    await expect(t.push(del("a.md", UNSEEN))).resolves.toBeUndefined();
  });

  it("an upload that expects no file does not replace one there: Drive is asked right before (drive-ziel-ueberschrieben)", async () => {
    quiet();
    const { files, t, put, requests } = drive();
    put("a.md", "m1");
    const write: SyncOperation = { id: 1, file_path: "a.md", operation: "write", content: bytes("mine"), retry_count: 0, next_retry_at: 0, queued_at: 0, expectedRemote: UNSEEN };
    await expect(t.push(write)).rejects.toBeInstanceOf(RemoteChangedError);
    expect(files.get("a.md")!.md5).toBe("m1");
    expect(requests.some((r) => r.method === "PATCH" || r.method === "POST")).toBe(false);
  });

  it("a move never puts a second file of the destination's name beside it; a change of letter case still goes", async () => {
    quiet();
    const { files, t, put } = drive();
    put("old.md", "m1");
    put("new.md", "m2");
    await expect(t.push(move("old.md", "new.md"))).rejects.toBeInstanceOf(RemoteChangedError);
    expect([...files.keys()].sort()).toEqual(["new.md", "old.md"]);
    await t.push(move("old.md", "Old.md"));
    expect([...files.keys()].sort()).toEqual(["Old.md", "new.md"]);
  });
});
