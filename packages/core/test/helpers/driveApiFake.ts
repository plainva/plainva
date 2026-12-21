/**
 * A Google Drive account large enough to measure (sync throughput
 * measurement, 2026-12-18): items indexed by parent, so a vault of 10 000
 * notes costs no scan per request, list pages capped as Drive caps them
 * (`maxPageSize`, Drive's documented maximum is 1 000), and a change log for
 * `changes.list`. The request shapes are those `DriveSyncTarget` sends; what it
 * does not send is refused, so a new shape shows up as an error, not as a
 * silent answer. No trash: a deletion is final. Not checked against a real
 * account (see `driveTrashFake.ts` for the trash semantics).
 */
type Item = { id: string; name: string; parent: string; folder: boolean; content: Uint8Array; md5: string; mtime: string };

const FOLDER = "application/vnd.google-apps.folder";

export interface DriveApiFakeOptions {
  /** The largest page a list request gets, whatever `pageSize` it asks. Default 1 000. */
  maxPageSize?: number;
}

export function driveApiFake(options: DriveApiFakeOptions = {}) {
  const maxPage = options.maxPageSize ?? 1000;
  const items = new Map<string, Item>();
  const children = new Map<string, Map<string, Set<string>>>(); // parent -> lower-cased name -> ids
  const changes: Array<{ fileId: string; removed: boolean }> = [];
  let seq = 0;
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const md5 = (b: Uint8Array) => {
    let h = 0x811c9dc5;
    for (const x of b) h = Math.imul(h ^ x, 0x01000193) >>> 0;
    return "m" + h.toString(16) + "-" + b.length;
  };
  const link = (it: Item) => {
    let byName = children.get(it.parent);
    if (!byName) children.set(it.parent, (byName = new Map()));
    const key = it.name.toLowerCase();
    let ids = byName.get(key);
    if (!ids) byName.set(key, (ids = new Set()));
    ids.add(it.id);
  };
  const unlink = (it: Item) => children.get(it.parent)?.get(it.name.toLowerCase())?.delete(it.id);
  const add = (it: Item) => {
    items.set(it.id, it);
    link(it);
    changes.push({ fileId: it.id, removed: false });
  };
  const root: Item = { id: "vault-root", name: "Plainva", parent: "root", folder: true, content: new Uint8Array(), md5: "", mtime: new Date(clock).toISOString() };
  items.set(root.id, root);
  link(root);

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const view = (it: Item) => ({
    id: it.id, name: it.name, mimeType: it.folder ? FOLDER : "text/markdown",
    md5Checksum: it.folder ? undefined : it.md5, modifiedTime: it.mtime, size: String(it.content.length),
    trashed: false, parents: [it.parent],
  });
  const unquote = (s: string) => s.replace(/\\'/g, "'").replace(/\\\\/g, "\\");

  const remove = (id: string) => {
    for (const ids of children.get(id)?.values() ?? []) for (const c of [...ids]) remove(c);
    const it = items.get(id);
    if (!it) return;
    unlink(it);
    items.delete(id);
    changes.push({ fileId: id, removed: true });
  };

  const indexOfBytes = (hay: Uint8Array, needle: Uint8Array, from = 0) => {
    outer: for (let i = from; i <= hay.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
      return i;
    }
    return -1;
  };

  const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    const body = init.body === undefined || init.body === null ? new Uint8Array() : new Uint8Array(await new Response(init.body).arrayBuffer());
    if (u.hostname === "oauth2.googleapis.com") return json(200, { access_token: "a", expires_in: 3600 });
    if (u.pathname === "/drive/v3/changes/startPageToken") return json(200, { startPageToken: String(changes.length) });
    if (u.pathname === "/drive/v3/changes") {
      const from = Number(u.searchParams.get("pageToken") ?? "0");
      const page = changes.slice(from, from + maxPage);
      const next = from + page.length;
      return json(200, {
        changes: page.map((c) => ({ fileId: c.fileId, removed: c.removed || !items.has(c.fileId), file: items.has(c.fileId) ? view(items.get(c.fileId)!) : undefined })),
        ...(next < changes.length ? { nextPageToken: String(next) } : { newStartPageToken: String(next) }),
      });
    }
    if (u.pathname === "/drive/v3/files" && method === "GET") {
      const q = u.searchParams.get("q") ?? "";
      const name = q.match(/name\s*=\s*'((?:[^'\\]|\\.)*)'/)?.[1];
      const parent = q.match(/'((?:[^'\\]|\\.)*)' in parents/)?.[1];
      if (parent === undefined) throw new Error(`drive fake: a query without a parent: ${q}`);
      const onlyFolders = q.includes(`mimeType='${FOLDER}'`);
      const byName = children.get(unquote(parent));
      let ids: string[];
      if (name !== undefined) ids = [...(byName?.get(unquote(name).toLowerCase()) ?? [])];
      else ids = [...(byName?.values() ?? [])].flatMap((s) => [...s]).sort();
      let hits = ids.map((id) => items.get(id)!).filter((it) => !onlyFolders || it.folder);
      const asked = Number(u.searchParams.get("pageSize") ?? "100");
      const size = Math.min(maxPage, Number.isFinite(asked) && asked > 0 ? asked : 100);
      const from = Number(u.searchParams.get("pageToken") ?? "0");
      const page = hits.slice(from, from + size);
      hits = page;
      const next = from + page.length;
      const total = ids.length;
      return json(200, { files: hits.map(view), ...(next < total ? { nextPageToken: String(next) } : {}) });
    }
    const idm = u.pathname.match(/^\/(?:upload\/)?drive\/v3\/files\/([^/]+)$/);
    if (idm) {
      const it = items.get(decodeURIComponent(idm[1]!));
      if (!it) return json(404, { error: { code: 404, message: "File not found" } });
      if (method === "GET") {
        if (u.searchParams.get("alt") === "media") return new Response(it.content as unknown as BodyInit, { status: 200 });
        return json(200, view(it));
      }
      if (method === "DELETE") {
        remove(it.id);
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH" && u.searchParams.get("uploadType") === "media") {
        it.content = body;
        it.md5 = md5(body);
        it.mtime = new Date((clock += 1000)).toISOString();
        changes.push({ fileId: it.id, removed: false });
        return json(200, view(it));
      }
      if (method === "PATCH") {
        const meta = body.length ? JSON.parse(new TextDecoder().decode(body)) : {};
        unlink(it);
        if (typeof meta.name === "string") it.name = meta.name;
        const addParent = u.searchParams.get("addParents");
        if (addParent) {
          if (!items.has(addParent)) { link(it); return json(404, {}); }
          it.parent = addParent;
        }
        link(it);
        changes.push({ fileId: it.id, removed: false });
        return json(200, view(it));
      }
    }
    if ((u.pathname === "/upload/drive/v3/files" || u.pathname === "/drive/v3/files") && method === "POST") {
      let meta: { name: string; parents?: string[]; mimeType?: string; modifiedTime?: string };
      let content = new Uint8Array();
      if (u.searchParams.get("uploadType") === "multipart") {
        const sep = new TextEncoder().encode("\r\n\r\n");
        const a = indexOfBytes(body, sep);
        const end = indexOfBytes(body, new TextEncoder().encode("\r\n--"), a + 4);
        meta = JSON.parse(new TextDecoder().decode(body.subarray(a + 4, end)));
        const b = indexOfBytes(body, sep, end + 4);
        const tailStart = body.length - new TextEncoder().encode("\r\n--").length;
        let last = body.length;
        for (let i = tailStart; i > b; i--) {
          if (body[i] === 13 && body[i + 1] === 10 && body[i + 2] === 45 && body[i + 3] === 45) { last = i; break; }
        }
        content = body.slice(b + 4, last);
      } else meta = JSON.parse(new TextDecoder().decode(body));
      const parent = meta.parents?.[0] ?? "root";
      if (parent !== "root" && !items.has(parent)) return json(404, { error: { code: 404, message: `File not found: ${parent}.` } });
      const it: Item = {
        id: `id${++seq}`, name: meta.name, parent, folder: meta.mimeType === FOLDER, content, md5: md5(content),
        mtime: meta.modifiedTime ?? new Date((clock += 1000)).toISOString(),
      };
      add(it);
      return json(200, view(it));
    }
    throw new Error(`drive fake: unexpected ${method} ${u.pathname}${u.search}`);
  };

  /** Puts a file past the app, as another device would (folders made as needed). */
  const put = (path: string, bytes: Uint8Array) => {
    const segs = path.split("/");
    let parent = root.id;
    for (const s of segs.slice(0, -1)) {
      const hit = [...(children.get(parent)?.get(s.toLowerCase()) ?? [])].map((id) => items.get(id)!).find((it) => it.folder && it.name === s);
      if (hit) parent = hit.id;
      else {
        const f: Item = { id: `id${++seq}`, name: s, parent, folder: true, content: new Uint8Array(), md5: "", mtime: new Date(clock).toISOString() };
        add(f);
        parent = f.id;
      }
    }
    const name = segs.at(-1)!;
    const existing = [...(children.get(parent)?.get(name.toLowerCase()) ?? [])].map((id) => items.get(id)!).find((it) => !it.folder && it.name === name);
    if (existing) {
      existing.content = bytes;
      existing.md5 = md5(bytes);
      existing.mtime = new Date((clock += 1000)).toISOString();
      changes.push({ fileId: existing.id, removed: false });
      return existing.id;
    }
    const it: Item = { id: `id${++seq}`, name, parent, folder: false, content: bytes, md5: md5(bytes), mtime: new Date((clock += 1000)).toISOString() };
    add(it);
    return it.id;
  };
  const pathOf = (id: string): string => {
    const it = items.get(id)!;
    if (id === root.id) return "";
    const p = pathOf(it.parent);
    return p ? `${p}/${it.name}` : it.name;
  };
  /** Files by vault path, with their bytes. */
  const files = () => {
    const out = new Map<string, Uint8Array>();
    for (const it of items.values()) if (!it.folder && it.id !== root.id) out.set(pathOf(it.id), it.content);
    return out;
  };
  const removePath = (path: string) => {
    const hit = [...items.values()].find((it) => !it.folder && pathOf(it.id) === path);
    if (hit) remove(hit.id);
  };
  /** Folder paths, one entry per folder: a name Drive holds twice is listed twice. */
  const folderPaths = () => [...items.values()].filter((it) => it.folder && it.id !== root.id && items.has(it.parent)).map((it) => pathOf(it.id)).sort();
  /** The vault path of an item, or null for one the fake does not hold. */
  const pathOfId = (id: string): string | null => (items.has(id) ? pathOf(id) : null);
  /** Names of the folders right below `parentId` ("root" is My Drive), one entry per folder. */
  const childFolders = (parentId: string) => [...items.values()].filter((it) => it.folder && it.parent === parentId).map((it) => it.name).sort();
  return { fetchFn, put, files, removePath, rootId: root.id, folderPaths, pathOfId, childFolders };
}

/** Request kinds of the Drive API, for the net model. */
export function classifyDrive(method: string, url: URL): { kind: string; write: boolean } {
  const p = url.pathname;
  if (url.hostname === "oauth2.googleapis.com") return { kind: "token", write: false };
  if (p.startsWith("/drive/v3/changes")) return { kind: "changes", write: false };
  if (p === "/drive/v3/files" && method === "GET") {
    const q = url.searchParams.get("q") ?? "";
    return { kind: q.includes("name=") || q.includes("name =") ? "lookup" : "list", write: false };
  }
  if (method === "GET") return { kind: url.searchParams.get("alt") === "media" ? "download" : "metadata", write: false };
  if (method === "POST") return { kind: url.searchParams.get("uploadType") === "multipart" ? "upload-new" : "create", write: true };
  if (method === "PATCH") return { kind: url.searchParams.get("uploadType") === "media" ? "upload-update" : "move", write: true };
  if (method === "DELETE") return { kind: "delete", write: true };
  return { kind: `${method.toLowerCase()}`, write: method !== "GET" };
}

/** Request kinds of WebDAV, for the net model. */
export function classifyDav(method: string, url: URL): { kind: string; write: boolean } {
  void url;
  switch (method) {
    case "PROPFIND": return { kind: "propfind", write: false };
    case "GET": return { kind: "download", write: false };
    case "PUT": return { kind: "upload", write: true };
    case "MKCOL": return { kind: "mkcol", write: true };
    case "DELETE": return { kind: "delete", write: true };
    case "MOVE": return { kind: "move", write: true };
    default: return { kind: method.toLowerCase(), write: method !== "HEAD" && method !== "OPTIONS" };
  }
}
