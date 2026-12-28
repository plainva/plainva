import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import type { PullResult } from "../../src/sync/ISyncTarget.js";
import { byteExactDav, type ByteExactDav, type ByteExactDavOptions } from "../helpers/byteExactDav.js";

/**
 * The walk with Depth: 1 that a server refusing an infinite-depth listing
 * gets (`webdav-depth-refused.test.ts`): what it keeps between pulls, which
 * 400 it takes for the depth, and where it stops.
 */

beforeEach(() => {
  expect.hasAssertions();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

const NAMES = ["Inbox.md", "Notes/one.md", "Notes/Deep/two.md", "Notes/Deep/Deeper/three.md", "Attachments/image.png", ".obsidian/app.json"];

function seed(dav: ByteExactDav, names = NAMES) {
  let n = 0;
  for (const name of names) {
    const segments = name.split("/");
    for (let i = 1; i < segments.length; i++) dav.folders.add(segments.slice(0, i).join("/"));
    n++;
    dav.files.set(name, { bytes: new TextEncoder().encode(`${name}\n`), etag: `t${n}`, modified: Date.UTC(2026, 10, 1, 12, n) });
  }
}

const view = (r: PullResult) => ({ etags: [...r.etagMap].sort(), folders: [...(r.folders ?? [])].sort() });

function target(dav: ByteExactDav, slim: boolean, allowRootCreation = true) {
  const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, (input, init) => dav.fetch(input, init));
  t.slimListing = slim;
  t.allowRootCreation = allowRootCreation;
  return t;
}

const isPropfind = (init?: RequestInit) => (init?.method ?? "GET").toUpperCase() === "PROPFIND";
const depthOf = (init?: RequestInit) => new Headers(init?.headers as HeadersInit | undefined).get("Depth");
const pathOf = (input: RequestInfo | URL) => decodeURIComponent(new URL(String(input)).pathname);

/** Every PROPFIND as "<Depth> <body|none> <status>", cleared by the caller between pulls. */
function recording(dav: ByteExactDav) {
  const seen: string[] = [];
  const fetch = dav.fetch;
  dav.fetch = async (input, init) => {
    const res = await fetch(input, init);
    if (isPropfind(init)) seen.push(`${depthOf(init)} ${typeof init?.body === "string" ? "body" : "none"} ${res.status}`);
    return res;
  };
  return seen;
}

/** A server in front of `dav` that answers what `answer` returns, and passes on what it does not (undefined). */
function inFront(dav: ByteExactDav, answer: (input: RequestInfo | URL, init: RequestInit | undefined, next: typeof dav.fetch) => Promise<Response | undefined> | Response | undefined) {
  const fetch = dav.fetch;
  dav.fetch = async (input, init) => (await answer(input, init, fetch)) ?? fetch(input, init);
}

const REFUSALS: Array<{ name: string; refuseInfinity: NonNullable<ByteExactDavOptions["refuseInfinity"]>; status: number }> = [
  { name: "OpenCloud/oCIS (400)", refuseInfinity: "badRequest", status: 400 },
  { name: "Apache mod_dav (403)", refuseInfinity: true, status: 403 },
];

describe("the refusal of infinite depth is kept", () => {
  for (const refusal of REFUSALS) {
    for (const slim of [true, false]) {
      it(`${refusal.name}, ${slim ? "by name" : "allprop"}: the next full listing walks straight away, without the deep question`, async () => {
        const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
        seed(dav);
        const seen = recording(dav);
        const t = target(dav, slim);
        const first = view(await t.pull());
        expect(seen[0]).toBe(`infinity ${slim ? "body" : "none"} ${refusal.status}`);
        expect(seen.length, "the deep question, then one per folder").toBe(1 + 5);
        seen.length = 0;
        expect(view(await t.pull())).toEqual(first);
        expect(seen, "one question per folder, the deep one no more").toEqual(Array(5).fill(`1 ${slim ? "body" : "none"} 207`));
        expect(t.slimListing).toBe(slim);
      });
    }
  }
});

describe("a 400 to the deep question by name", () => {
  it("refused only for its body with infinite depth: asked again without the body, the deep listing as before", async () => {
    const dav = byteExactDav();
    seed(dav);
    const open = byteExactDav();
    seed(open);
    inFront(dav, (_input, init) => (isPropfind(init) && depthOf(init) === "infinity" && typeof init?.body === "string" ? new Response("", { status: 400 }) : undefined));
    const seen = recording(dav);
    const t = target(dav, true);
    const got = view(await t.pull());
    // The deep listing: the dot folders' files are in it, as on a server that never refused.
    expect(got).toEqual(view(await target(open, false).pull()));
    expect(got.etags.map(([p]) => p)).toContain(".obsidian/app.json");
    expect(seen).toEqual(["infinity body 400", "infinity none 207"]);
    expect(t.slimListing).toBe(false);
    seen.length = 0;
    expect(view(await t.pull())).toEqual(got);
    expect(seen).toEqual(["infinity none 207"]);
  });

  it("that does not name the depth and comes without a body as well: the walk, and by name from the next pull on", async () => {
    const dav = byteExactDav();
    seed(dav);
    const open = byteExactDav();
    seed(open, NAMES.filter((n) => !n.startsWith(".")));
    inFront(dav, (_input, init) => (isPropfind(init) && depthOf(init) === "infinity" ? new Response("", { status: 400 }) : undefined));
    const seen = recording(dav);
    const t = target(dav, true);
    const expected = view(await target(open, false).pull());
    expect(view(await t.pull())).toEqual(expected);
    expect(seen.slice(0, 2)).toEqual(["infinity body 400", "infinity none 400"]);
    expect(seen.slice(2)).toEqual(Array(5).fill("1 none 207"));
    expect(t.slimListing, "the 400 was the depth's, not the body's").toBe(true);
    seen.length = 0;
    expect(view(await t.pull())).toEqual(expected);
    expect(seen).toEqual(Array(5).fill("1 body 207"));
  });

  it("that names the depth, as OpenCloud's does: the walk by name at once, no question without the body", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: "badRequest" });
    seed(dav);
    const seen = recording(dav);
    const t = target(dav, true);
    await t.pull();
    expect(seen).toEqual(["infinity body 400", ...Array(5).fill("1 body 207")]);
  });
});

describe("the walk stops, never a half listing", () => {
  for (const refusal of REFUSALS) {
    it(`${refusal.name}: a link that leads back up fails the pull after a bounded number of questions`, async () => {
      const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
      seed(dav);
      dav.folders.add("Notes/loop");
      const base = new URL(dav.url).pathname;
      // `Notes/loop` is `Notes` again, as a link on the server's disk makes it: a folder below it
      // answers as the same folder without the loop, named below the folder asked.
      inFront(dav, async (input, init, next) => {
        if (!isPropfind(init) || depthOf(init) !== "1") return undefined;
        const asked = pathOf(input).replace(/\/?$/, "/");
        if (!asked.startsWith(`${base}Notes/loop/`)) return undefined;
        const real = asked.replace(/\/loop(?=\/)/g, "");
        const res = await next(`${new URL(dav.url).origin}${real}`, init);
        return new Response((await res.text()).replaceAll(real, asked), { status: res.status });
      });
      const seen = recording(dav);
      await expect(target(dav, true).pull()).rejects.toThrow(/nest more than 64 levels/);
      // Three folders per turn of the loop (loop, Deep, Deeper) and the four outside it.
      expect(seen.length).toBeLessThan(3 * 64 + 8);
    });
  }

  it("a link that leads back up from two places fails the pull at the bound of folders asked", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: "badRequest" });
    seed(dav);
    dav.folders.add("Notes/loop");
    dav.folders.add("Notes/back");
    inFront(dav, async (input, init, next) => {
      if (!isPropfind(init) || depthOf(init) !== "1") return undefined;
      const asked = pathOf(input).replace(/\/?$/, "/");
      if (!/\/Notes\/(?:.+\/)?(?:loop|back)\//.test(asked)) return undefined;
      const real = asked.replace(/\/(?:loop|back)(?=\/)/g, "");
      const res = await next(`${new URL(dav.url).origin}${real}`, init);
      return new Response((await res.text()).replaceAll(real, asked), { status: res.status });
    });
    const seen = recording(dav);
    const limit = WebDavSyncTarget.maxWalkLevels;
    WebDavSyncTarget.maxWalkLevels = 200;
    try {
      await expect(target(dav, true).pull()).rejects.toThrow(/more than 200 folders asked/);
    } finally {
      WebDavSyncTarget.maxWalkLevels = limit;
    }
    expect(seen.length).toBe(1 + 200);
  });

  it("a vault 64 levels deep is listed whole", async () => {
    const dav = byteExactDav(undefined, { refuseInfinity: "badRequest" });
    const deep = Array.from({ length: 64 }, (_, i) => `d${i}`).join("/");
    seed(dav, [`${deep}/note.md`]);
    expect(view(await target(dav, true).pull()).etags.map(([p]) => p)).toEqual([`${deep}/note.md`]);
  });

  for (const slim of [true, false]) {
    it(`${slim ? "by name" : "allprop"}: a folder that answers with another folder's entries fails the pull`, async () => {
      const dav = byteExactDav(undefined, { refuseInfinity: "badRequest" });
      seed(dav);
      const base = new URL(dav.url).pathname;
      inFront(dav, (input, init, next) =>
        isPropfind(init) && depthOf(init) === "1" && /\/Notes\/?$/.test(pathOf(input)) ? next(`${new URL(dav.url).origin}${base}Attachments/`, init) : undefined);
      await expect(target(dav, slim).pull()).rejects.toThrow(/entries outside it/);
    });
  }
});

describe("a folder inside that is gone between two questions", () => {
  for (const refusal of REFUSALS) {
    for (const slim of [true, false]) {
      for (const allowRootCreation of [false, true]) {
        it(`${refusal.name}, ${slim ? "by name" : "allprop"}, root creation ${allowRootCreation ? "allowed" : "refused"}: the listing names the rest, never "vault folder gone"`, async () => {
          const dav = byteExactDav(undefined, { refuseInfinity: refusal.refuseInfinity });
          seed(dav);
          // Listed by `Notes`, then moved away before its own question.
          inFront(dav, (input, init) => (isPropfind(init) && depthOf(init) === "1" && /\/Notes\/Deep\/?$/.test(pathOf(input)) ? new Response("", { status: 404 }) : undefined));
          const got = view(await target(dav, slim, allowRootCreation).pull());
          expect(got.etags.map(([p]) => p)).toEqual(["Attachments/image.png", "Inbox.md", "Notes/one.md"]);
          expect(got.folders).toEqual(["Attachments", "Notes", "Notes/Deep"]);
        });
      }
    }
  }
});
