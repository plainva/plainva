import { beforeEach, describe, expect, it, vi } from "vitest";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import type { SyncOperation } from "../../src/sync/ISyncTarget.js";
import { resetRateBrakesForTests } from "../../src/sync/rateBrake.js";
import { dropboxApiFake } from "../helpers/dropboxApiFake.js";

/**
 * The simulated Dropbox account (sync throughput, package B) answers the
 * real `DropboxSyncTarget` as the account would: a round trip through every
 * call the target makes. The oracle of package B stands on it, so a shape
 * the target sends and the fake does not know fails here first.
 */

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);
let id = 0;
const op = (o: Partial<SyncOperation> & Pick<SyncOperation, "operation" | "file_path">): SyncOperation =>
  ({ id: ++id, retry_count: 0, next_retry_at: 0, queued_at: 0, ...o }) as SyncOperation;

function target(fake: ReturnType<typeof dropboxApiFake>, limits?: { simpleUpload?: number; chunk?: number }) {
  return new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" } as never, fake.fetchFn, 30000, limits);
}

beforeEach(() => {
  resetRateBrakesForTests();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("dropbox api fake", () => {
  it("creates the root, lists, writes, reads, renames and deletes", async () => {
    const fake = dropboxApiFake();
    const t = target(fake);
    expect((await t.pull()).etagMap.size).toBe(0);
    const pushed = await t.push(op({ operation: "write", file_path: "Inbox/One.md", content: bytes("# One\n") }));
    expect(pushed && "etag" in pushed && pushed.etag).toBeTruthy();
    await t.push(op({ operation: "write", file_path: "Two.md", content: bytes("# Two\n") }));
    const listed = await t.pull();
    expect([...listed.etagMap.keys()].sort()).toEqual(["Inbox/One.md", "Two.md"]);
    expect(listed.folders).toEqual(["Inbox"]);
    expect(text((await t.download("Inbox/One.md"))!)).toBe("# One\n");
    await t.push(op({ operation: "rename", file_path: "Two.md", new_path: "Inbox/Two.md" }));
    await t.push(op({ operation: "delete", file_path: "Inbox/One.md", expectedRemote: { kind: "marker", marker: listed.etagMap.get("Inbox/One.md")! } }));
    expect([...fake.files().keys()].sort()).toEqual(["/Plainva/Inbox/Two.md"]);
    expect(await t.download("Inbox/One.md")).toBeNull();
  });

  it("answers a delta cursor with what changed since", async () => {
    const fake = dropboxApiFake();
    const t = target(fake);
    await t.pull();
    await t.push(op({ operation: "write", file_path: "a.md", content: bytes("a") }));
    const cursor = await t.getStartCursor();
    fake.put("/Plainva/b.md", "b");
    fake.remove("/Plainva/a.md");
    const delta = await t.pull(cursor);
    expect([...delta.etagMap.keys()]).toEqual(["b.md"]);
    expect(delta.deleted).toEqual(["a.md"]);
    expect((await t.pull(delta.nextCursor)).etagMap.size).toBe(0);
  });

  it("names a deleted entry in the delta by its last spelling, as Dropbox does (review of B1, G2)", async () => {
    const fake = dropboxApiFake();
    const t = target(fake);
    await t.push(op({ operation: "write", file_path: "Inbox/Eleven.md", content: bytes("e") }));
    await t.push(op({ operation: "write", file_path: "Nine.md", content: bytes("n") }));
    const cursor = await t.getStartCursor();
    fake.remove("/Plainva/Inbox/Eleven.md");
    fake.remove("/Plainva/Nine.md");
    expect([...((await t.pull(cursor)).deleted ?? [])].sort()).toEqual(["Inbox/Eleven.md", "Nine.md"]);
  });

  it("pages a long listing", async () => {
    const fake = dropboxApiFake({ maxPage: 3 });
    const t = target(fake);
    await t.pull();
    for (let i = 0; i < 8; i++) fake.put(`/Plainva/n${i}.md`, String(i));
    expect((await t.pull()).etagMap.size).toBe(8);
  });

  it("refuses a conditional write on a moved revision and a write that adds over a file", async () => {
    const fake = dropboxApiFake();
    const t = target(fake);
    await t.pull();
    await t.push(op({ operation: "write", file_path: "a.md", content: bytes("one") }));
    const marker = (await t.pull()).etagMap.get("a.md")!;
    fake.put("/Plainva/a.md", "changed elsewhere");
    await expect(t.push(op({ operation: "write", file_path: "a.md", content: bytes("two"), expectedRemote: { kind: "marker", marker } })))
      .rejects.toMatchObject({ name: "RemoteChangedError" });
    expect(text(fake.files().get("/Plainva/a.md"))).toBe("changed elsewhere");
  });

  it("uploads a large file in a session", async () => {
    const fake = dropboxApiFake();
    const t = target(fake, { simpleUpload: 4, chunk: 3 });
    await t.pull();
    await t.push(op({ operation: "write", file_path: "big.bin", content: bytes("0123456789") }));
    expect(text(fake.files().get("/Plainva/big.bin"))).toBe("0123456789");
  });

  it("takes one write of the account at a time: a second one is refused with 429 and done after the wait", async () => {
    const fake = dropboxApiFake({ writeMs: 30 });
    const t = target(fake);
    await t.pull();
    const first = t.push(op({ operation: "write", file_path: "a.md", content: bytes("a") }));
    const second = t.push(op({ operation: "write", file_path: "b.md", content: bytes("b") }));
    await Promise.all([first, second]);
    expect(fake.counts.refusedWrites).toBeGreaterThan(0);
    expect([...fake.files().keys()].sort()).toEqual(["/Plainva/a.md", "/Plainva/b.md"]);
  });

  it("refuses a request it does not know", async () => {
    const fake = dropboxApiFake();
    await expect(fake.fetchFn("https://api.dropboxapi.com/2/files/search_v2", { method: "POST", body: "{}" })).rejects.toThrow("unknown call");
  });
});
