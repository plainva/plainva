import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { SyncRootMissingError } from "../../src/sync/errorKind.js";
import type { PullResult } from "../../src/sync/ISyncTarget.js";
import { byteExactDav, OCDAV_DEPTH_REFUSAL, type ByteExactDav, type ByteExactDavOptions } from "../helpers/byteExactDav.js";
import { device, world } from "../helpers/davDevice.js";

/**
 * A server that refuses an infinite-depth listing gets the walk with
 * Depth: 1, whether it refuses with 403 (Apache mod_dav) or with 400
 * (OpenCloud and oCIS: `Sabre\DAV\Exception\BadRequest`, "Invalid Depth
 * header value: infinity", answered before the body is read or the folder
 * looked for; Discussion #224). A 400 for anything else stays an error, and
 * no answer becomes an empty or a half listing.
 */

beforeEach(() => {
  expect.hasAssertions();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

const NAMES = ["Inbox.md", "Notes/one.md", "Notes/Deep/two.md", "Notes/Deep/Deeper/three.md", "Attachments/image.png"];

function seed(dav: ByteExactDav) {
  let n = 0;
  for (const name of NAMES) {
    const segments = name.split("/");
    for (let i = 1; i < segments.length; i++) dav.folders.add(segments.slice(0, i).join("/"));
    n++;
    dav.files.set(name, { bytes: new TextEncoder().encode(`${name}\n`), etag: `t${n}`, modified: Date.UTC(2026, 10, 1, 12, n) });
  }
  dav.folders.add("Empty");
}

const view = (r: PullResult) => ({
  etags: [...r.etagMap].sort(),
  times: [...(r.mtimeMap ?? new Map())].sort(),
  folders: [...(r.folders ?? [])].sort(),
});

function target(dav: ByteExactDav, slim: boolean, allowRootCreation = true) {
  const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, (input, init) => dav.fetch(input, init));
  t.slimListing = slim;
  t.allowRootCreation = allowRootCreation;
  return t;
}

/** Every PROPFIND as "<Depth> <status>". */
function recording(dav: ByteExactDav) {
  const seen: string[] = [];
  const fetch = dav.fetch;
  dav.fetch = async (input, init) => {
    const res = await fetch(input, init);
    if ((init?.method ?? "GET").toUpperCase() === "PROPFIND") seen.push(`${new Headers(init?.headers as HeadersInit | undefined).get("Depth")} ${res.status}`);
    return res;
  };
  return seen;
}

const REFUSALS: Array<{ name: string; refuseInfinity: NonNullable<ByteExactDavOptions["refuseInfinity"]>; status: number }> = [
  { name: "OpenCloud/oCIS (400)", refuseInfinity: "badRequest", status: 400 },
  { name: "Apache mod_dav (403)", refuseInfinity: true, status: 403 },
];

describe("a server that refuses an infinite-depth listing", () => {
  it("the played OpenCloud answers as its PROPFIND handler does", async () => {
    const res = OCDAV_DEPTH_REFUSAL();
    expect(res.status).toBe(400);
    const xml = await res.text();
    expect(xml).toContain("<s:exception>Sabre\\DAV\\Exception\\BadRequest</s:exception>");
    expect(xml).toContain("<s:message>Invalid Depth header value: infinity</s:message>");
  });

  for (const refusal of REFUSALS) {
    for (const slim of [true, false]) {
      it(`${refusal.name}, ${slim ? "by name" : "allprop"}: lists what a server with infinite depth lists, walking with Depth: 1`, async () => {
        const open = byteExactDav();
        seed(open);
        const expected = view(await target(open, slim).pull());
        const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
        seed(dav);
        const seen = recording(dav);
        const t = target(dav, slim);
        const got = view(await t.pull());
        // The walk does not enter dot folders and names no vault folder; nothing else differs.
        expect(got).toEqual(expected);
        expect(got.etags.length).toBe(NAMES.length);
        expect(seen[0]).toBe(`infinity ${refusal.status}`);
        expect(seen.slice(1).every((s) => s === "1 207")).toBe(true);
        expect(seen.length, "the deep question, then one per folder").toBe(1 + 6);
        // The refusal is about the depth, never about the body: listings by name stay on.
        expect(t.slimListing).toBe(slim);
      });

      it(`${refusal.name}, ${slim ? "by name" : "allprop"}: a vault folder that is gone is gone, never an empty listing`, async () => {
        const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
        dav.folders.clear();
        await expect(target(dav, slim, false).pull()).rejects.toBeInstanceOf(SyncRootMissingError);
        // A vault that may still be made lists empty, as on a server with infinite depth.
        expect(view(await target(dav, slim, true).pull())).toEqual({ etags: [], times: [], folders: [] });
      });

      it(`${refusal.name}, ${slim ? "by name" : "allprop"}: a 400 on a folder inside the walk fails the pull, never a half listing`, async () => {
        const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
        seed(dav);
        const fetch = dav.fetch;
        dav.fetch = async (input, init) =>
          (init?.method ?? "GET").toUpperCase() === "PROPFIND" && /\/Notes\/Deep\/?$/.test(decodeURIComponent(String(input)))
            ? new Response("", { status: 400 })
            : fetch(input, init);
        await expect(target(dav, slim).pull()).rejects.toThrow(/PROPFIND failed: 400/);
      });
    }
  }

  for (const slim of [true, false]) {
    it(`${slim ? "by name" : "allprop"}: a 400 that is not about the depth stays an error (every PROPFIND refused, as at a broken address)`, async () => {
      const dav = byteExactDav();
      seed(dav);
      const fetch = dav.fetch;
      dav.fetch = async (input, init) => ((init?.method ?? "GET").toUpperCase() === "PROPFIND" ? new Response("", { status: 400 }) : fetch(input, init));
      await expect(target(dav, slim).pull()).rejects.toThrow(/PROPFIND failed: 400/);
    });
  }

  it("a 400 for the body of a listing by name, on a server with infinite depth, still asks again without a body", async () => {
    const dav = byteExactDav(undefined, { propRequests: "refuse" });
    seed(dav);
    const open = byteExactDav();
    seed(open);
    const t = target(dav, true);
    expect(view(await t.pull())).toEqual(view(await target(open, false).pull()));
    expect(t.slimListing).toBe(false);
  });

  it("OpenCloud that also refuses the body: the walk by name falls back to allprop, the listing is whole", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: "badRequest", propRequests: "refuse" });
    seed(dav);
    const open = byteExactDav();
    seed(open);
    const t = target(dav, true);
    expect(view(await t.pull())).toEqual(view(await target(open, false).pull()));
    expect(t.slimListing).toBe(false);
  });
});

describe("two devices on OpenCloud", () => {
  it("a file, an edit and a deletion arrive; a failed walk deletes nothing", async () => {
    const { dav } = world({ refuseInfinity: "badRequest", clock: () => Date.UTC(2026, 10, 1) });
    const a = await device(dav);
    const b = await device(dav);
    await a.put("Notes/Deep/a.md", "a\n");
    await a.put("Notes/b.md", "b\n");
    await a.put("c.md", "c\n");
    await a.cycle();
    await b.cycle();
    expect(await b.files()).toEqual(["Notes/Deep/a.md", "Notes/b.md", "c.md"]);
    await a.put("c.md", "c, edited\n");
    await a.remove("Notes/b.md");
    await a.cycle();
    await b.cycle();
    expect(await b.files()).toEqual(["Notes/Deep/a.md", "c.md"]);
    expect(await b.text("c.md")).toBe("c, edited\n");

    // A walk that breaks off below the vault folder: no device mirrors the missing part as deleted.
    const fetch = dav.fetch;
    dav.fetch = async (input, init) =>
      (init?.method ?? "GET").toUpperCase() === "PROPFIND" && /\/Notes\/?$/.test(decodeURIComponent(String(input))) && new Headers(init?.headers as HeadersInit | undefined).get("Depth") === "1"
        ? new Response("", { status: 400 })
        : fetch(input, init);
    for (let i = 0; i < 2; i++) {
      await a.cycle().catch(() => undefined);
      await b.cycle().catch(() => undefined);
    }
    expect(await a.files()).toEqual(["Notes/Deep/a.md", "c.md"]);
    expect(await b.files()).toEqual(["Notes/Deep/a.md", "c.md"]);
    expect([...dav.files.keys()].sort()).toEqual(["Notes/Deep/a.md", "c.md"]);
  });
});
