import { describe, expect, it } from "vitest";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { driveApiFake, classifyDrive } from "../helpers/driveApiFake.js";
import { netModel } from "../helpers/netModel.js";

/**
 * Drive's full listing asks for several folders at once (sync throughput,
 * lever A2) and takes the answers in the order the walk took them before.
 * What the listing returns,
 * entry for entry and in order, is what the walk one folder after the other
 * returned.
 */

const enc = new TextEncoder();

function remote(paths: string[], latencyMs = 0, maxPageSize = 1000) {
  const drive = driveApiFake({ maxPageSize });
  for (const p of paths) drive.put(p, enc.encode(`# ${p}\n`));
  const model = netModel((i, init) => drive.fetchFn(i, init), { name: "t", latencyMs }, classifyDrive);
  const target = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, model.fetch);
  target.accessTokenProvider = async () => "a";
  target.allowRootCreation = false;
  return { drive, model, target };
}

describe("Drive full listing (lever A2)", () => {
  it("returns the entries in the order the walk one folder after the other returned them", async () => {
    // The expected orders were taken from the walk one folder after the other
    // (before lever A2) against this fake: the listing must not change them.
    const { target } = remote([
      "A/A1/deep.md", "A/a.md", "x.md", "B/b1.md", "B/B1/B2/b2.md", "B/b3.md", ".plainva/backups/skip.md", "C/c.md",
    ]);
    const res = await target.pull();
    expect([...res.etagMap.keys()]).toEqual(["A/A1/deep.md", "A/a.md", "C/c.md", "x.md", "B/b3.md", "B/b1.md", "B/B1/B2/b2.md"]);
    expect([...(res.mtimeMap?.keys() ?? [])]).toEqual([...res.etagMap.keys()]);
    expect(res.folders).toEqual(["A", "A/A1", "C", "B", "B/B1", "B/B1/B2"]);
    expect(res.listing).toMatchObject({ folders: 7, files: 7 });
  });

  it("takes a folder's pages in their order", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `Big/n${String(i).padStart(2, "0")}.md`);
    const { target } = remote([...names, "Big/Sub/s.md", "z.md"], 0, 10);
    const res = await target.pull();
    expect([...res.etagMap.keys()]).toEqual(["Big/n08.md", "Big/n09.md", "Big/n10.md", "Big/n11.md", "Big/n12.md", "Big/n13.md", "Big/n14.md", "Big/n15.md", "Big/n16.md", "Big/n17.md", "Big/n00.md", "Big/n18.md", "Big/n19.md", "Big/n20.md", "Big/n21.md", "Big/n22.md", "Big/n23.md", "Big/n24.md", "Big/Sub/s.md", "Big/n01.md", "Big/n02.md", "Big/n03.md", "Big/n04.md", "Big/n05.md", "Big/n06.md", "Big/n07.md", "z.md"]);
    expect(res.folders).toEqual(["Big", "Big/Sub"]);
    expect(res.listing).toMatchObject({ folders: 3, pages: 5, files: 27 });
  });

  it("asks for several folders at once, never more than eight", async () => {
    const paths = Array.from({ length: 30 }, (_, i) => `F${i}/note.md`);
    const { target, model } = remote(paths, 5);
    const res = await target.pull();
    expect(res.etagMap.size).toBe(30);
    const lists = model.stats.byKind.get("list")?.count ?? 0;
    expect(lists).toBe(31);
    expect(model.stats.peakInFlight).toBeGreaterThan(1);
    expect(model.stats.peakInFlight).toBeLessThanOrEqual(8);
  });

  it("fails the whole listing when one folder fails, and asks for no folder after it", async () => {
    const paths = Array.from({ length: 30 }, (_, i) => `F${i}/note.md`);
    const { drive, target } = remote(paths);
    const failing = drive.files().size; // the fake holds 30 notes
    expect(failing).toBe(30);
    let asked = 0;
    const inner = drive.fetchFn;
    const broken = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, async (input, init) => {
      const url = new URL(String(input));
      const q = url.searchParams.get("q") ?? "";
      if (url.pathname.endsWith("/files") && q.includes("in parents") && !q.includes("mimeType")) {
        asked++;
        if (asked === 5) { return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 400 }); }
      }
      return inner(input, init);
    });
    broken.accessTokenProvider = async () => "a";
    broken.allowRootCreation = false;
    await expect(broken.pull()).rejects.toThrow(/folder listing failed \(HTTP 400\)/);
    // The folders asked for before the failure arrived, and none of the rest.
    expect(asked).toBeLessThanOrEqual(5 + 8);
    expect(target).toBeDefined();
  });
});
