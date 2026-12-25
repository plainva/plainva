/**
 * A Dropbox account to sync against in tests (sync throughput, package B):
 * the calls `DropboxSyncTarget` makes, answered as the Dropbox HTTP API
 * documents them, path-addressed and case-insensitive (`path_lower`), with a
 * change log for the cursor of `list_folder/continue`.
 *
 * One rule matters most for package B: Dropbox takes one write at a time per
 * namespace. A write that starts while another one of the same account is
 * still running is refused with 429 `too_many_write_operations` (and
 * `Retry-After: 1`, or `retryAfter`), and nothing of it is done. `writeMs` makes a write take
 * that long (a simulated clock or real time), so overlap can happen; with 0,
 * two writes never overlap.
 *
 * A deleted entry in the delta carries the spelling it had when it was
 * last there (`DeletedMetadata.path_display`), not its lower-case key.
 *
 * What it does not model: shared folders, file locks, the trash and
 * revisions history, upload sessions across restarts. A request shape the
 * target does not send is refused with an error, so a new shape shows up.
 * Not checked against a real account.
 */
type Entry = { lower: string; display: string; folder: boolean; content: Uint8Array; rev: string; id: string; modified: string; clientModified?: string };

export interface DropboxApiFakeOptions {
  /** How long a write runs (ms); while it runs, another write of the account is refused. Default 0. */
  writeMs?: number;
  /** The largest page of `list_folder`. Default 2 000 (Dropbox's own limit). */
  maxPage?: number;
  /** Wait used for `writeMs` (a simulated clock in tests). Default: real time. */
  sleep?: (ms: number) => Promise<void>;
  /** The `Retry-After` of a refused write. Default "1", as Dropbox sends it. */
  retryAfter?: string;
}

export function dropboxApiFake(options: DropboxApiFakeOptions = {}) {
  const maxPage = options.maxPage ?? 2000;
  const writeMs = options.writeMs ?? 0;
  const retryAfter = options.retryAfter ?? "1";
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const entries = new Map<string, Entry>();
  /** The change log: the lower path of every change, in order. */
  const changes: string[] = [];
  const listings = new Map<string, { list: string[]; at: number; root: string }>();
  let seq = 0;
  let clock = Date.parse("2026-12-01T10:00:00Z");
  let writing = 0;
  const counts = { requests: 0, writes: 0, refusedWrites: 0, byPath: new Map<string, number>() };

  const hash = (b: Uint8Array) => {
    let h = 0x811c9dc5;
    for (const x of b) h = Math.imul(h ^ x, 0x01000193) >>> 0;
    return "h" + h.toString(16).padStart(8, "0") + b.length.toString(16);
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  const conflict = (summary: string) => json(409, { error_summary: summary, error: { ".tag": summary.split("/")[0] } });
  const view = (e: Entry) => e.folder
    ? { ".tag": "folder", name: e.display.split("/").pop(), path_lower: e.lower, path_display: e.display, id: e.id }
    : {
        ".tag": "file", name: e.display.split("/").pop(), path_lower: e.lower, path_display: e.display, id: e.id,
        rev: e.rev, content_hash: hash(e.content), size: e.content.length, server_modified: e.modified,
        ...(e.clientModified ? { client_modified: e.clientModified } : {}),
      };
  const lastDisplay = new Map<string, string>();
  const changed = (lower: string) => { const e = entries.get(lower); if (e) lastDisplay.set(lower, e.display); changes.push(lower); };
  const now = () => new Date((clock += 1000)).toISOString().replace(/\.\d{3}Z$/, "Z");

  /** Makes every missing folder above `display` (upload creates them implicitly). */
  const ensureParents = (display: string): boolean => {
    const parts = display.split("/").filter(Boolean);
    let path = "";
    for (const part of parts.slice(0, -1)) {
      path += "/" + part;
      const e = entries.get(path.toLowerCase());
      if (e && !e.folder) return false;
      if (!e) {
        entries.set(path.toLowerCase(), { lower: path.toLowerCase(), display: path, folder: true, content: new Uint8Array(), rev: "", id: `id:${++seq}`, modified: now() });
        changed(path.toLowerCase());
      }
    }
    return true;
  };
  const below = (lower: string) => [...entries.keys()].filter((k) => k.startsWith(lower + "/"));

  /** One write of the namespace at a time: refused while another runs. */
  async function asWrite(run: () => Response | Promise<Response>): Promise<Response> {
    if (writing > 0) {
      counts.refusedWrites++;
      return json(429, { error_summary: "too_many_write_operations/..", error: { reason: { ".tag": "too_many_write_operations" }, retry_after: Number(retryAfter) } }, { "Retry-After": retryAfter });
    }
    writing++;
    try {
      if (writeMs > 0) await sleep(writeMs);
      counts.writes++;
      return await run();
    } finally {
      writing--;
    }
  }

  const write = (display: string, content: Uint8Array, mode: unknown, clientModified?: string): Response => {
    const lower = display.toLowerCase();
    const existing = entries.get(lower);
    if (existing?.folder) return conflict("path/conflict/folder/..");
    if (mode === "add" && existing) return conflict("path/conflict/file/..");
    if (typeof mode === "object" && mode !== null && (mode as { [k: string]: string })[".tag"] === "update") {
      if (!existing || existing.rev !== (mode as { update: string }).update) return conflict("path/conflict/file/..");
    }
    if (!ensureParents(display)) return conflict("path/conflict/folder/..");
    const e: Entry = existing
      ? { ...existing, content, rev: (++seq).toString(16).padStart(9, "0"), modified: now(), clientModified }
      : { lower, display, folder: false, content, rev: (++seq).toString(16).padStart(9, "0"), id: `id:${++seq}`, modified: now(), clientModified };
    entries.set(lower, e);
    changed(lower);
    counts.byPath.set(lower, (counts.byPath.get(lower) ?? 0) + 1);
    return json(200, view(e));
  };

  const listPage = (cursor: string): Response => {
    const [kind, a, b] = cursor.split(":");
    if (kind === "L") {
      const snapshot = listings.get(a!);
      if (!snapshot) return conflict("reset/..");
      const from = Number(b);
      const page = snapshot.list.slice(from, from + maxPage);
      const next = from + page.length;
      const more = next < snapshot.list.length;
      return json(200, {
        entries: page.map((k) => entries.get(k)).filter((e): e is Entry => !!e).map(view),
        cursor: more ? `L:${a}:${next}` : `D:${snapshot.at}:${snapshot.root}`,
        has_more: more,
      });
    }
    if (kind === "D") {
      const from = Number(a);
      const root = cursor.slice(`D:${a}:`.length);
      const seen = new Set<string>();
      const page: unknown[] = [];
      let i = from;
      for (; i < changes.length && page.length < maxPage; i++) {
        const k = changes[i]!;
        if (!(k === root || k.startsWith(root + "/")) || seen.has(k)) continue;
        seen.add(k);
        const e = entries.get(k);
        page.push(e ? view(e) : { ".tag": "deleted", name: (lastDisplay.get(k) ?? k).split("/").pop(), path_lower: k, path_display: lastDisplay.get(k) ?? k });
      }
      return json(200, { entries: page, cursor: `D:${i}:${root}`, has_more: i < changes.length });
    }
    return conflict("reset/..");
  };

  const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    counts.requests++;
    const u = new URL(String(input));
    const body = init.body === undefined || init.body === null ? new Uint8Array() : new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
    const headers = new Headers(init.headers);
    if (u.pathname === "/oauth2/token") return json(200, { access_token: "a", expires_in: 14400 });
    const call = u.pathname.replace(/^\/2\//, "");
    if (u.hostname === "content.dropboxapi.com") {
      const arg = JSON.parse(headers.get("Dropbox-API-Arg") ?? "{}") as Record<string, unknown>;
      if (call === "files/download") {
        const e = entries.get(String(arg.path).toLowerCase());
        if (!e || e.folder) return conflict("path/not_found/..");
        return new Response(e.content as unknown as BodyInit, { status: 200, headers: { "Dropbox-API-Result": JSON.stringify(view(e)) } });
      }
      if (call === "files/upload") return asWrite(() => write(String(arg.path), body, arg.mode, arg.client_modified as string | undefined));
      if (call === "files/upload_session/start") {
        const id = `s${++seq}`;
        sessions.set(id, body);
        return json(200, { session_id: id });
      }
      if (call === "files/upload_session/append_v2") {
        const c = arg.cursor as { session_id: string; offset: number };
        const prior = sessions.get(c.session_id);
        if (!prior || prior.length !== c.offset) return conflict("incorrect_offset/..");
        sessions.set(c.session_id, concat(prior, body));
        return json(200, null);
      }
      if (call === "files/upload_session/finish") {
        const c = arg.cursor as { session_id: string; offset: number };
        const commit = arg.commit as Record<string, unknown>;
        const prior = sessions.get(c.session_id);
        if (!prior || prior.length !== c.offset) return conflict("lookup_failed/incorrect_offset/..");
        sessions.delete(c.session_id);
        return asWrite(() => write(String(commit.path), concat(prior, body), commit.mode, commit.client_modified as string | undefined));
      }
      throw new Error(`dropbox fake: unknown content call ${call}`);
    }
    const args = (body.length ? JSON.parse(new TextDecoder().decode(body)) : {}) as Record<string, unknown>;
    switch (call) {
      case "files/list_folder": {
        const lower = String(args.path).toLowerCase();
        const root = entries.get(lower);
        if (lower !== "" && (!root || !root.folder)) return conflict("path/not_found/..");
        const id = `l${++seq}`;
        listings.set(id, { list: below(lower).sort(), at: changes.length, root: lower });
        return listPage(`L:${id}:0`);
      }
      case "files/list_folder/continue":
        return listPage(String(args.cursor));
      case "files/list_folder/get_latest_cursor": {
        const lower = String(args.path).toLowerCase();
        if (lower !== "" && !entries.get(lower)?.folder) return conflict("path/not_found/..");
        return json(200, { cursor: `D:${changes.length}:${lower}` });
      }
      case "files/get_metadata": {
        const e = entries.get(String(args.path).toLowerCase());
        return e ? json(200, view(e)) : conflict("path/not_found/..");
      }
      case "files/create_folder_v2":
        return asWrite(() => {
          const display = String(args.path);
          const lower = display.toLowerCase();
          if (entries.has(lower)) return conflict("path/conflict/folder/..");
          if (!ensureParents(display)) return conflict("path/conflict/file/..");
          const e: Entry = { lower, display, folder: true, content: new Uint8Array(), rev: "", id: `id:${++seq}`, modified: now() };
          entries.set(lower, e);
          changed(lower);
          return json(200, { metadata: view(e) });
        });
      case "files/delete_v2":
        return asWrite(() => {
          const lower = String(args.path).toLowerCase();
          const e = entries.get(lower);
          if (!e) return conflict("path_lookup/not_found/..");
          if (args.parent_rev !== undefined && e.rev !== args.parent_rev) return conflict("path_write/conflict/file/..");
          for (const k of [lower, ...below(lower)]) { const e = entries.get(k); if (e) lastDisplay.set(k, e.display); entries.delete(k); changed(k); }
          counts.byPath.set(lower, (counts.byPath.get(lower) ?? 0) + 1);
          return json(200, { metadata: view(e) });
        });
      case "files/move_v2":
        return asWrite(() => {
          const from = String(args.from_path).toLowerCase();
          const toDisplay = String(args.to_path);
          const to = toDisplay.toLowerCase();
          const e = entries.get(from);
          if (!e) return conflict("from_lookup/not_found/..");
          if (entries.has(to) && to !== from) return conflict("to/conflict/file/..");
          if (!ensureParents(toDisplay)) return conflict("to/conflict/folder/..");
          const moved = [from, ...below(from)];
          for (const k of moved) {
            const old = entries.get(k)!;
            lastDisplay.set(k, old.display);
            entries.delete(k);
            changed(k);
            const nk = to + k.slice(from.length);
            const nd = toDisplay + old.display.slice(e.display.length);
            entries.set(nk, { ...old, lower: nk, display: nd });
            changed(nk);
          }
          counts.byPath.set(to, (counts.byPath.get(to) ?? 0) + 1);
          return json(200, { metadata: view(entries.get(to)!) });
        });
      default:
        throw new Error(`dropbox fake: unknown call ${call}`);
    }
  };

  const sessions = new Map<string, Uint8Array>();
  const concat = (a: Uint8Array, b: Uint8Array) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };

  return {
    fetchFn,
    counts,
    /** The files of the account: display path -> bytes. */
    files(): Map<string, Uint8Array> {
      return new Map([...entries.values()].filter((e) => !e.folder).map((e) => [e.display, e.content]));
    },
    /** Puts a file as another device would (no write lock: it is not this app). */
    put(display: string, content: Uint8Array | string) {
      const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
      write(display, bytes, "overwrite");
    },
    remove(display: string) {
      const lower = display.toLowerCase();
      for (const k of [lower, ...below(lower)]) { const e = entries.get(k); if (e) lastDisplay.set(k, e.display); if (entries.delete(k)) changed(k); }
    },
  };
}
