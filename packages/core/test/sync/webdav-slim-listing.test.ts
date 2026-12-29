import { beforeEach, describe, expect, it } from "vitest";
import { SLIM_LISTING_BODY, SLIM_LISTING_BODY_WITH_MOUNTS, WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import type { PullResult } from "../../src/sync/ISyncTarget.js";
import { byteExactDav, type ByteExactDav, type ByteExactDavOptions } from "../helpers/byteExactDav.js";
import { device, world } from "../helpers/davDevice.js";

/**
 * Plan L7a: a full listing asks for the properties the sync reads, by name,
 * instead of everything (`allprop`). What the sync reads from it must be the
 * same as from `allprop` on every server — one that answers by name, one
 * that ignores the body, one that refuses it, fails on it, or answers it in
 * part — and nothing is ever built from a half answer: a file missing from a
 * listing is what mirrors a deletion.
 */

beforeEach(() => {
  expect.hasAssertions();
});

const NAMES = [
  "Inbox.md",
  "Notes/one.md",
  "Notes/Deep/two.md",
  "Notes/Deep/Deeper/three.md",
  "Notes/Neutralität.md",
  "Notes/Draft #1 & more.md",
  "Notes/x.CONFLICT.md",
  ".plainva/state.json",
  "Attachments/image.png",
];

function seed(dav: ByteExactDav, timed: boolean) {
  let n = 0;
  for (const name of NAMES) {
    const segments = name.split("/");
    for (let i = 1; i < segments.length; i++) dav.folders.add(segments.slice(0, i).join("/"));
    n++;
    dav.files.set(name, { bytes: new TextEncoder().encode(`${name}\n`), etag: `t${n}`, ...(timed ? { modified: Date.UTC(2026, 10, 1, 12, n) } : {}) });
  }
  dav.folders.add("Empty");
  dav.folders.add("Empty/Inside");
}

/** What `pull` hands the worker, in a form `toEqual` compares exactly. */
const view = (r: PullResult) => ({
  etags: [...r.etagMap].sort(),
  times: [...(r.mtimeMap ?? new Map())].sort(),
  folders: [...(r.folders ?? [])].sort(),
});

function target(dav: ByteExactDav, slim: boolean) {
  const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, (input, init) => dav.fetch(input, init));
  t.slimListing = slim;
  return t;
}

/** The PROPFIND requests a pull made: whether each named its properties. */
function recording(dav: ByteExactDav, depths: readonly string[] = ["infinity", "1"]) {
  const asked: Array<"named" | "allprop"> = [];
  const fetch = dav.fetch;
  dav.fetch = async (input, init) => {
    const depth = new Headers(init?.headers as HeadersInit | undefined).get("Depth") ?? "infinity";
    if ((init?.method ?? "GET").toUpperCase() === "PROPFIND" && depths.includes(depth)) asked.push(init?.body === SLIM_LISTING_BODY || init?.body === SLIM_LISTING_BODY_WITH_MOUNTS ? "named" : "allprop");
    return fetch(input, init);
  };
  return asked;
}

type Kind = { name: string; options: ByteExactDavOptions; timed: boolean };
const KINDS: Kind[] = [
  { name: "plain, with times", options: {}, timed: true },
  { name: "plain, without times", options: {}, timed: false },
  { name: "Nextcloud's allprop", options: { nextcloudProps: true }, timed: true },
  { name: "weak tags", options: { weakEtags: true }, timed: true },
  { name: "no infinite depth (Depth: 1 walk)", options: { refuseInfinity: true }, timed: true },
  { name: "Nextcloud's allprop, no infinite depth", options: { nextcloudProps: true, refuseInfinity: true }, timed: false },
  { name: "no infinite depth, refused with 400 as OpenCloud does", options: { refuseInfinity: "badRequest" }, timed: true },
  { name: "Nextcloud's allprop, infinite depth refused with 400", options: { nextcloudProps: true, refuseInfinity: "badRequest" }, timed: false },
];

const MODES: Array<{ mode: NonNullable<ByteExactDavOptions["propRequests"]>; usable: boolean }> = [
  { mode: "honor", usable: true },
  { mode: "ignore", usable: true },
  { mode: "refuse", usable: false },
  { mode: "unsupported", usable: false },
  { mode: "fail", usable: false },
  { mode: "notFound", usable: false },
  { mode: "garbage", usable: false },
  { mode: "dropEtag", usable: false },
  { mode: "etagNotFound", usable: false },
  { mode: "dropResourcetype", usable: false },
  { mode: "dropModified", usable: false },
];

describe("a full listing by name reads what allprop reads", () => {
  for (const kind of KINDS) {
    for (const { mode, usable } of MODES) {
      // A server that ignores the body and lists no times says nothing of them,
      // which is what a half answer says too: asked again without a body.
      const expectUsable = usable && !(mode === "ignore" && !kind.timed);
      it(`${kind.name}, a server that ${mode === "honor" ? "answers by name" : mode === "ignore" ? "ignores the body" : `answers "${mode}"`}`, async () => {
        const dav = byteExactDav(undefined, { ...kind.options, propRequests: mode });
        seed(dav, kind.timed);
        const asAllprop = view(await target(dav, false).pull());
        const asked = recording(dav);
        const slim = target(dav, true);
        const first = view(await slim.pull());
        expect(first).toEqual(asAllprop);
        // Without the .CONFLICT file; the Depth: 1 walk does not enter .plainva either.
        expect(first.etags.length).toBe(NAMES.length - (kind.options.refuseInfinity ? 2 : 1));
        // A 500 may be a hiccup: listings by name stop only at the second in a row.
        const strikes = mode === "fail" ? 2 : 1;
        expect(slim.slimListing).toBe(expectUsable || strikes > 1);
        if (expectUsable) expect(asked.every((a) => a === "named")).toBe(true);
        else expect(asked).toContain("allprop");
        if (strikes > 1) expect(view(await slim.pull())).toEqual(asAllprop);
        expect(slim.slimListing).toBe(expectUsable);
        // The next pull asks by name only where the first could use it.
        asked.length = 0;
        expect(view(await slim.pull())).toEqual(asAllprop);
        expect(asked.every((a) => a === (expectUsable ? "named" : "allprop"))).toBe(true);
      });
    }
  }

  for (const status of [429, 502, 503, 504]) {
    it(`a ${status} on a listing by name fails the pull as before and leaves listings by name on`, async () => {
      const dav = byteExactDav();
      seed(dav, true);
      const fetch = dav.fetch;
      let failures = 6;
      dav.fetch = async (input, init) => (failures-- > 0 ? new Response("", { status, headers: { "Retry-After": "0" } }) : fetch(input, init));
      const slim = target(dav, true);
      await expect(slim.pull()).rejects.toThrow(new RegExp(String(status)));
      expect(slim.slimListing).toBe(true);
      failures = 0;
      const asked = recording(dav);
      expect(view(await slim.pull())).toEqual(view(await target(dav, false).pull()));
      expect(asked[0]).toBe("named");
    }, 60_000);
  }

  it("a lost connection fails the pull and leaves listings by name on", async () => {
    const dav = byteExactDav();
    seed(dav, true);
    const fetch = dav.fetch;
    let down = true;
    dav.fetch = async (input, init) => { if (down) throw new TypeError("network error"); return fetch(input, init); };
    const slim = target(dav, true);
    await expect(slim.pull()).rejects.toThrow();
    expect(slim.slimListing).toBe(true);
    down = false;
    expect(view(await slim.pull())).toEqual(view(await target(dav, false).pull()));
  }, 60_000);

  it("a 500 once, then a listing by name that works, keeps listings by name on", async () => {
    const dav = byteExactDav();
    seed(dav, true);
    const fetch = dav.fetch;
    let once = true;
    dav.fetch = async (input, init) => {
      if (once && init?.body !== undefined) { once = false; return new Response("", { status: 500 }); }
      return fetch(input, init);
    };
    const slim = target(dav, true);
    const asAllprop = view(await target(dav, false).pull());
    expect(view(await slim.pull())).toEqual(asAllprop);
    expect(view(await slim.pull())).toEqual(asAllprop);
    expect(view(await slim.pull())).toEqual(asAllprop);
    expect(slim.slimListing).toBe(true);
  }, 60_000);

  it("a 500, a listing by name that works, and another 500 later keep listings by name on (the count starts again)", async () => {
    const dav = byteExactDav();
    seed(dav, true);
    const fetch = dav.fetch;
    // Enough 500s in a row to outlast the read retries of one request.
    let failures = 8;
    dav.fetch = async (input, init) => {
      if (failures > 0 && init?.body !== undefined) { failures--; return new Response("", { status: 500 }); }
      return fetch(input, init);
    };
    const slim = target(dav, true);
    await slim.pull();
    failures = 0;
    await slim.pull();
    failures = 8;
    await slim.pull();
    expect(slim.slimListing).toBe(true);
  }, 60_000);

  it("a 404 to a listing by name is believed only where the question without a body gets one too", async () => {
    const dav = byteExactDav();
    dav.folders.clear();
    const slim = target(dav, true);
    slim.allowRootCreation = false;
    await expect(slim.pull()).rejects.toThrow(/WebDAV server/);
    expect(slim.slimListing).toBe(true);
  });

  it("a 404 to both questions, on a vault that may still be made, keeps listings by name on", async () => {
    const dav = byteExactDav();
    dav.folders.clear();
    const slim = target(dav, true);
    expect(view(await slim.pull())).toEqual({ etags: [], times: [], folders: [] });
    expect(slim.slimListing).toBe(true);
  });

  it("a 403 on a folder inside a Depth: 1 walk fails as before, once per pull, and leaves listings by name on", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: true });
    seed(dav, true);
    const fetch = dav.fetch;
    let propfinds = 0;
    dav.fetch = async (input, init) => {
      if ((init?.method ?? "GET").toUpperCase() === "PROPFIND") {
        propfinds++;
        if (/\/Notes\/Deep\/?$/.test(decodeURIComponent(String(input)))) return new Response("", { status: 403 });
      }
      return fetch(input, init);
    };
    const old = target(dav, false);
    await expect(old.pull()).rejects.toThrow(/403/);
    const asAllpropRequests = propfinds;
    propfinds = 0;
    const slim = target(dav, true);
    await expect(slim.pull()).rejects.toThrow(/403/);
    expect(propfinds).toBe(asAllpropRequests);
    expect(slim.slimListing).toBe(true);
  });

  it("a prop that holds only text is read as allprop reads it, by name or not", async () => {
    const body = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/Vault/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response><d:response><d:href>/dav/Vault/odd.md</d:href><d:propstat><d:prop>x</d:prop></d:propstat></d:response><d:response><d:href>/dav/Vault/a.md</d:href><d:propstat><d:prop><d:resourcetype/><d:getetag>"1"</d:getetag><d:getlastmodified>Sun, 01 Nov 2026 12:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response></d:multistatus>`;
    const results = [];
    for (const slim of [false, true]) {
      const t = new WebDavSyncTarget({ url: "https://dav.example.com/dav/Vault/", user: "u", pass: "p" }, async () => new Response(body, { status: 207 }));
      t.slimListing = slim;
      results.push(view(await t.pull()));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[0]!.etags).toEqual([["a.md", "1"]]);
  });

  it("a server that is down fails the pull as before, and the next pull asks by name again", async () => {
    const dav = byteExactDav();
    seed(dav, true);
    const fetch = dav.fetch;
    let down = true;
    dav.fetch = async (input, init) => (down ? new Response("", { status: 503 }) : fetch(input, init));
    const slim = target(dav, true);
    await expect(slim.pull()).rejects.toThrow(/503/);
    expect(slim.slimListing).toBe(true);
    down = false;
    const asked = recording(dav);
    expect(view(await slim.pull())).toEqual(view(await target(dav, false).pull()));
    expect(asked[0]).toBe("named");
  }, 60_000);

  it("a vault folder that is gone is reported as before, by name or not", async () => {
    const dav = byteExactDav();
    dav.folders.clear();
    const slim = target(dav, true);
    slim.allowRootCreation = false;
    const old = target(dav, false);
    old.allowRootCreation = false;
    await expect(old.pull()).rejects.toThrow();
    await expect(slim.pull()).rejects.toThrow(/WebDAV server/);
  });

  it("is smaller than allprop where the server lists more", async () => {
    const dav = byteExactDav(undefined, { nextcloudProps: true });
    seed(dav, true);
    const sizes: number[] = [];
    const fetch = dav.fetch;
    dav.fetch = async (input, init) => {
      const res = await fetch(input, init);
      const text = await res.clone().text();
      sizes.push(text.length);
      return res;
    };
    await target(dav, false).pull();
    await target(dav, true).pull();
    expect(sizes[1]!).toBeLessThan(sizes[0]! * 0.6);
  });
});

describe("two devices against a server that answers a listing by name in part", () => {
  for (const mode of ["dropEtag", "etagNotFound", "dropResourcetype", "garbage", "refuse"] as const) {
    it(`"${mode}": nothing is deleted on a half answer, and a deletion still arrives in one cycle`, async () => {
      const { dav } = world({ propRequests: mode, clock: () => Date.UTC(2026, 10, 1) });
      const a = await device(dav);
      const b = await device(dav);
      await a.put("Notes/Deep/a.md", "a\n");
      await a.put("Notes/b.md", "b\n");
      await a.put("c.md", "c\n");
      await a.cycle();
      await b.cycle();
      expect(await b.files()).toEqual(["Notes/Deep/a.md", "Notes/b.md", "c.md"]);
      for (let i = 0; i < 3; i++) await b.cycle();
      expect(await b.files()).toEqual(["Notes/Deep/a.md", "Notes/b.md", "c.md"]);
      expect([...dav.files.keys()].sort()).toEqual(["Notes/Deep/a.md", "Notes/b.md", "c.md"]);
      await a.remove("Notes/b.md");
      await a.cycle();
      await b.cycle();
      expect(await b.files()).toEqual(["Notes/Deep/a.md", "c.md"]);
    });
  }

  it("on a server that answers by name, a foreign edit, creation and deletion arrive in one cycle, every listing by name", async () => {
    const { dav } = world({ clock: () => Date.UTC(2026, 10, 1) });
    // The full listings only (a stat or a folder check asks for no list).
    const asked = recording(dav, ["infinity"]);
    const a = await device(dav);
    const b = await device(dav);
    await a.put("Notes/Deep/a.md", "a\n");
    await a.put("Notes/b.md", "b\n");
    await a.cycle();
    await b.cycle();
    await a.put("Notes/Deep/a.md", "a, edited\n");
    await a.put("Notes/Deep/new.md", "new\n");
    await a.remove("Notes/b.md");
    await a.cycle();
    await b.cycle();
    expect(await b.files()).toEqual(["Notes/Deep/a.md", "Notes/Deep/new.md"]);
    expect(await b.text("Notes/Deep/a.md")).toBe("a, edited\n");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((a) => a === "named")).toBe(true);
  });
});

describe("hrefs that need care, read by name as by allprop (note H-2)", () => {
  const BASES = ["https://dav.example.com/dav/School Term 1/", "https://dav.example.com/dav/Schlüssel/"];
  for (const base of BASES) {
    it(`a vault folder at ${decodeURIComponent(new URL(base).pathname)}, names with & and #`, async () => {
      const dav = byteExactDav(base, { clock: () => Date.UTC(2026, 10, 1) });
      for (const name of ["a&b.md", "Draft #1.md", "Ünïcode/Ö & Ä.md"]) {
        const segments = name.split("/");
        for (let i = 1; i < segments.length; i++) dav.folders.add(segments.slice(0, i).join("/"));
        dav.files.set(name, { bytes: new Uint8Array([1]), etag: `t-${name.length}`, modified: Date.UTC(2026, 10, 1) });
      }
      const read = async (slim: boolean) => {
        const t = new WebDavSyncTarget({ url: base, user: "u", pass: "p" }, (i, init) => dav.fetch(i, init));
        t.slimListing = slim;
        const r = view(await t.pull());
        expect(t.slimListing).toBe(slim);
        return r;
      };
      const named = await read(true);
      expect(named).toEqual(await read(false));
      expect(named.etags.map(([p]) => p)).toEqual(["Draft #1.md", "a&b.md", "Ünïcode/Ö & Ä.md"]);
    });
  }

  it("a server that redirects to another base path: the hrefs resolve against where it answered from", async () => {
    const dav = byteExactDav("https://dav.example.com/remote.php/dav/files/u/Vault/", { clock: () => Date.UTC(2026, 10, 1) });
    dav.folders.add("N");
    dav.files.set("N/a&b.md", { bytes: new Uint8Array([1]), etag: "e1", modified: Date.UTC(2026, 10, 1) });
    const redirecting = async (input: RequestInfo | URL, init?: RequestInit) => {
      const moved = String(input).replace("https://dav.example.com/Vault/", "https://dav.example.com/remote.php/dav/files/u/Vault/");
      const res = await dav.fetch(moved, init);
      Object.defineProperty(res, "url", { value: moved });
      return res;
    };
    const read = async (slim: boolean) => {
      const t = new WebDavSyncTarget({ url: "https://dav.example.com/Vault/", user: "u", pass: "p" }, redirecting);
      t.slimListing = slim;
      return view(await t.pull());
    };
    const named = await read(true);
    expect(named).toEqual(await read(false));
    expect(named.etags).toEqual([["N/a&b.md", "e1"]]);
  });
});

describe("the Depth: 1 walk falls back to allprop where a level refuses the body (M12)", () => {
  it("a 400 on a level of the walk lists everything without a body, and listings by name stop", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: true });
    seed(dav, true);
    const t = target(dav, true);
    const fetch = dav.fetch;
    dav.fetch = async (input, init) => {
      const depth = new Headers(init?.headers as HeadersInit | undefined).get("Depth");
      if (depth === "1" && typeof init?.body === "string" && /\/Notes\/?$/.test(decodeURIComponent(String(input)))) return new Response("", { status: 400 });
      return fetch(input, init);
    };
    expect(view(await t.pull())).toEqual(view(await target(dav, false).pull()));
    expect(t.slimListing).toBe(false);
  });
});
