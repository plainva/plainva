/**
 * A small S3 bucket for sync tests (path style, bucket "vault"):
 * ListObjectsV2 with prefix and delimiter, GET/HEAD/PUT/DELETE with If-Match
 * and If-None-Match, CopyObject. From the second review of
 * loeschen-ohne-basis, where it carried the chain oracle at S3.
 */
export function s3Bucket() {
  const objects = new Map<string, { body: Uint8Array; etag: string; at: number }>();
  let seq = 0;
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const respond = (status: number, headers: Record<string, string> = {}, body: BodyInit | null = "") => new Response(status === 204 || status === 304 ? null : body, { status, headers });
  const fetchFn = async (url: string, init: any) => {
    const method = (init?.method ?? "GET") as string;
    const headers: Record<string, string> = {};
    const h = init?.headers ?? {};
    for (const [k, v] of (h instanceof Headers ? [...h.entries()] : Object.entries(h))) headers[k.toLowerCase()] = String(v);
    const u = new URL(url);
    const key = decodeURIComponent(u.pathname.replace(/^\/vault\/?/, ""));
    const current = objects.get(key);
    if (method === "GET" && u.searchParams.get("list-type") === "2") {
      const prefix = u.searchParams.get("prefix") ?? "";
      const delim = u.searchParams.get("delimiter");
      const contents: string[] = []; const prefixes = new Set<string>();
      for (const k of [...objects.keys()].sort()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (delim && rest.includes(delim)) { prefixes.add(prefix + rest.slice(0, rest.indexOf(delim) + 1)); continue; }
        const o = objects.get(k)!;
        contents.push(`<Contents><Key>${esc(k)}</Key><ETag>"${o.etag}"</ETag><Size>${o.body.length}</Size><LastModified>${new Date(o.at).toISOString()}</LastModified></Contents>`);
      }
      const cps = [...prefixes].map((x) => `<CommonPrefixes><Prefix>${esc(x)}</Prefix></CommonPrefixes>`).join("");
      return respond(200, {}, `<?xml version="1.0"?><ListBucketResult>${contents.join("")}${cps}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    }
    if (method === "HEAD") return current ? respond(200, { ETag: `"${current.etag}"`, "Content-Length": String(current.body.length), "Last-Modified": new Date(current.at).toUTCString() }, null) : respond(404, {}, null);
    if (method === "GET") {
      if (!current) return respond(404);
      if (headers["if-none-match"] && headers["if-none-match"].replace(/"/g, "") === current.etag) return respond(304, { ETag: `"${current.etag}"` });
      return respond(200, { ETag: `"${current.etag}"` }, current.body as unknown as BodyInit);
    }
    if (method === "DELETE") {
      const m = headers["if-match"];
      if (m && !current) return respond(404);
      if (m && current && m.replace(/"/g, "") !== current.etag) return respond(412);
      objects.delete(key);
      return respond(204);
    }
    if (method === "PUT" && headers["x-amz-copy-source"]) {
      const from = decodeURIComponent(headers["x-amz-copy-source"].replace(/^\/vault\//, ""));
      const src = objects.get(from);
      if (!src) return respond(404, {}, "<Error><Code>NoSuchKey</Code></Error>");
      const etag = `s${++seq}`;
      objects.set(key, { body: src.body, etag, at: Date.now() });
      return respond(200, {}, `<CopyObjectResult><ETag>"${etag}"</ETag></CopyObjectResult>`);
    }
    if (method === "PUT") {
      if (headers["if-none-match"] === "*" && current) return respond(412);
      const m = headers["if-match"];
      if (m && !current) return respond(404);
      if (m && current && m.replace(/"/g, "") !== current.etag) return respond(412);
      const body = init?.body == null ? new Uint8Array() : new Uint8Array(await new Response(init.body).arrayBuffer());
      const etag = `s${++seq}`;
      objects.set(key, { body, etag, at: Date.now() });
      return respond(200, { ETag: `"${etag}"` });
    }
    throw new Error(`s3 fake: unexpected ${method} ${url}`);
  };
  return { fetchFn, objects };
}
