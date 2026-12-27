import { describe, expect, it, vi } from "vitest";
import { byteExactDav } from "../helpers/byteExactDav.js";
import { deviceOn } from "../helpers/davDevice.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { SyncWorker } from "../../src/sync/SyncWorker.js";

/**
 * Issue #231: a vault bound to a Nextcloud's files root (the whole drive)
 * pulls the drive and pushes the vault's own files into the drive's root. What
 * stops it, and what a person who cleans up and connects again risks: stopping
 * the worker ends the cycle at the next file; the per-file records and the
 * queue made against the root are dropped when the vault is bound to another
 * folder (the shells' `bindSyncState`, "reset"), and after that a deletion
 * made here while bound to the root reaches nothing on the server. Bound to
 * the root again instead, the same deletion deletes the drive's file.
 */
const ROOT = "https://cloud.example.com/remote.php/dav/files/u/";

function drive() {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const dav = byteExactDav(ROOT);
  const enc = new TextEncoder();
  for (const f of ["Plainva", "Plainva/vault", "Plainva/other", "Photos"]) dav.folders.add(f);
  const seed = (p: string, t: string) => dav.files.set(p, { bytes: enc.encode(t), etag: `"${p.length}-${t.length}"`, modified: 1_700_000_000_000 });
  seed("Plainva/vault/a.md", "a");
  seed("Plainva/other/b.md", "b");
  seed("Photos/c.jpg", "c");
  return dav;
}

function targetAt(dav: ReturnType<typeof byteExactDav>, url: string) {
  const target = new WebDavSyncTarget({ url, user: "u", pass: "p" }, (i, init) => dav.fetch(i, init));
  target.allowRootCreation = false;
  return target;
}

async function boundToTheRoot() {
  const dav = drive();
  const d = await deviceOn(targetAt(dav, ROOT));
  await d.put("a.md", "a");
  await d.cycle();
  return { dav, d };
}

describe("a vault bound to the whole drive (issue #231)", () => {
  it("pulls the drive and pushes its own files into the drive's root", async () => {
    const { dav, d } = await boundToTheRoot();
    expect(await d.files()).toEqual(["Photos/c.jpg", "Plainva/other/b.md", "Plainva/vault/a.md", "a.md"]);
    expect([...dav.files.keys()]).toContain("a.md");
  });

  it("stops at the next file once the worker stops", async () => {
    const dav = drive();
    for (let i = 0; i < 20; i++) dav.files.set(`Photos/p${i}.jpg`, { bytes: new TextEncoder().encode(`p${i}`), etag: `"p${i}"`, modified: 1 });
    let gets = 0;
    const target = new WebDavSyncTarget({ url: ROOT, user: "u", pass: "p" }, (i, init) => {
      if ((init?.method ?? "GET") === "GET" && ++gets === 3) d.worker.stop();
      return dav.fetch(i, init);
    });
    target.allowRootCreation = false;
    const d = await deviceOn(target);
    await d.put("mine.md", "m");
    await d.cycle();
    // The window holds four downloads in flight; none starts after the stop.
    expect(gets, "no download starts after the stop").toBeLessThanOrEqual(3 + 4);
    expect((await d.files()).length, "at most the file in hand is written here").toBeLessThanOrEqual(1 + 3);
    expect([...dav.files.keys()], "nothing pushed after the stop").not.toContain("mine.md");
  });

  it("deletes nothing on the server once bound to the vault's folder, after the person deleted the drive's files here", async () => {
    const { dav, d } = await boundToTheRoot();
    // Account removed (no worker), the pulled files deleted here; the next open queues those deletions.
    d.worker.stop();
    await d.removeDir("Photos");
    await d.removeDir("Plainva/other");
    await d.indexer.indexVaultFull();
    await new Promise((r) => setTimeout(r, 50));
    expect((await d.queue.getPendingDeleteOperations()).length, "the deletions are queued against the root").toBeGreaterThan(0);
    // Connected again with the folder: another target, so the records and the queue go first (bindSyncState "reset").
    await d.queue.clearAll();
    await d.repo.clearAll();
    const folder = targetAt(dav, `${ROOT}Plainva/vault/`);
    const worker = new SyncWorker(new SyncEngine(d.queue, folder, d.app, d.repo), folder, d.repo, d.raw, d.queue, 60_000);
    (worker as unknown as { isRunning: boolean }).isRunning = true;
    await worker.runCycle();
    await worker.runCycle();
    for (const kept of ["Photos/c.jpg", "Plainva/other/b.md", "Plainva/vault/a.md", "a.md"]) expect(dav.files.has(kept), kept).toBe(true);
  });

  it("deletes the drive's file when the same deletion goes out bound to the root again (the way not to go)", async () => {
    const { dav, d } = await boundToTheRoot();
    d.worker.stop();
    await d.remove("Photos/c.jpg");
    (d.worker as unknown as { isRunning: boolean }).isRunning = true;
    await d.cycle();
    expect(dav.files.has("Photos/c.jpg")).toBe(false);
  });
});
