/**
 * A network between a sync target and a stand-in server (sync throughput
 * measurement, 2026-12-18). It adds what the in-memory servers leave out and
 * counts what passes:
 *
 *  - `latencyMs`: the time of one request before its answer starts — the
 *    round trip plus the server's own time. Requests in flight overlap.
 *  - `bandwidthBytesPerSec`: one link shared by every request, both
 *    directions, first come first served. Unset: no transfer time.
 *  - `throttle`: a token bucket over all requests, as a service's rate limit
 *    — a request without a token is answered 429 with `Retry-After` and never
 *    reaches the server.
 *  - `parallelWrites`: a service that refuses a write while another write is
 *    in flight (Dropbox `too_many_write_operations`, a WebDAV lock): 429 with
 *    `Retry-After`, nothing written.
 *  - `maxConcurrent`: the server serves at most this many requests at once;
 *    the others wait in line (a WebDAV host's worker limit).
 *
 * Counts by kind (the caller's `classify`), bytes up and down, refusals, the
 * highest number of requests in flight, and the time during which at least one
 * request was in flight (`busyMs`). Wall time minus `busyMs` is time in which
 * the device waited on nothing but itself.
 *
 * Times are real by default (`realClock`): the measurement runs the shipped code, whose
 * own work takes real time (the model's own tests hand it a virtual clock). Not modelled: TLS set-up, connection reuse, packet
 * loss, a link whose speed changes, a server whose time depends on its load.
 */

export interface NetProfile {
  name: string;
  latencyMs: number;
  bandwidthBytesPerSec?: number;
  throttle?: { requestsPerSec: number; burst: number; retryAfterSec: number };
  parallelWrites?: { retryAfterSec: number };
  maxConcurrent?: number;
}

export interface KindStats {
  count: number;
  bytesUp: number;
  bytesDown: number;
  refused: number;
}

export interface NetStats {
  byKind: Map<string, KindStats>;
  requests: number;
  refused: number;
  peakInFlight: number;
  busyMs: number;
  /** Bytes both ways. */
  bytes: number;
}

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type Classify = (method: string, url: URL) => { kind: string; write: boolean };

/** The model's time: real for a measurement, virtual in its own tests. */
export interface NetClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: NetClock = {
  now: () => performance.now(),
  sleep: (ms) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve()),
};

async function bodyBytes(body: unknown): Promise<Uint8Array | undefined> {
  if (body === undefined || body === null) return undefined;
  if (body instanceof Uint8Array) return body;
  if (typeof body === "string") return new TextEncoder().encode(body);
  return new Uint8Array(await new Response(body as BodyInit).arrayBuffer());
}

export function netModel(server: FetchFn, profile: NetProfile, classify: Classify, clock: NetClock = realClock) {
  const now = () => clock.now();
  const sleep = (ms: number) => clock.sleep(ms);
  const stats: NetStats = { byKind: new Map(), requests: 0, refused: 0, peakInFlight: 0, busyMs: 0, bytes: 0 };
  let inFlight = 0;
  let busySince = 0;
  let linkFreeAt = 0;
  let writesInFlight = 0;
  let serving = 0;
  const line: Array<() => void> = [];
  let tokens = profile.throttle?.burst ?? 0;
  let tokensAt = now();

  const kindOf = (kind: string): KindStats => {
    let k = stats.byKind.get(kind);
    if (!k) stats.byKind.set(kind, (k = { count: 0, bytesUp: 0, bytesDown: 0, refused: 0 }));
    return k;
  };
  const enter = () => {
    if (inFlight++ === 0) busySince = now();
    stats.peakInFlight = Math.max(stats.peakInFlight, inFlight);
  };
  const leave = () => {
    if (--inFlight === 0) stats.busyMs += now() - busySince;
  };
  /** Time on the shared link for `bytes`, in line behind what is already on it. */
  const transfer = async (bytes: number) => {
    if (!profile.bandwidthBytesPerSec || bytes === 0) return;
    const t = now();
    linkFreeAt = Math.max(linkFreeAt, t) + (bytes / profile.bandwidthBytesPerSec) * 1000;
    await sleep(linkFreeAt - t);
  };
  const takeToken = (): boolean => {
    const th = profile.throttle;
    if (!th) return true;
    const t = now();
    tokens = Math.min(th.burst, tokens + ((t - tokensAt) / 1000) * th.requestsPerSec);
    tokensAt = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
  const refusal = (retryAfterSec: number) =>
    new Response(JSON.stringify({ error: { code: 429, message: "Rate limit exceeded (net model)" } }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(retryAfterSec) },
    });
  const serverTurn = async () => {
    if (!profile.maxConcurrent) return;
    if (serving >= profile.maxConcurrent) await new Promise<void>((r) => line.push(r));
    serving++;
  };
  const serverDone = () => {
    if (!profile.maxConcurrent) return;
    serving--;
    line.shift()?.();
  };

  const fetch: FetchFn = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const { kind, write } = classify(method, url);
    const k = kindOf(kind);
    k.count++;
    stats.requests++;
    enter();
    try {
      const up = await bodyBytes(init.body);
      const upBytes = up?.length ?? 0;
      k.bytesUp += upBytes;
      stats.bytes += upBytes;
      await transfer(upBytes);
      if (!takeToken()) {
        await sleep(profile.latencyMs);
        k.refused++;
        stats.refused++;
        return refusal(profile.throttle!.retryAfterSec);
      }
      if (write && profile.parallelWrites && writesInFlight > 0) {
        await sleep(profile.latencyMs);
        k.refused++;
        stats.refused++;
        return refusal(profile.parallelWrites.retryAfterSec);
      }
      if (write) writesInFlight++;
      try {
        await serverTurn();
        let res: Response;
        try {
          await sleep(profile.latencyMs);
          res = await server(url.toString(), { ...init, method, body: up as BodyInit | undefined });
        } finally {
          serverDone();
        }
        const noBody = res.status === 204 || res.status === 304 || res.body === null;
        const down = noBody ? new Uint8Array() : new Uint8Array(await res.arrayBuffer());
        k.bytesDown += down.length;
        stats.bytes += down.length;
        await transfer(down.length);
        return new Response(noBody ? null : (down as unknown as BodyInit), { status: res.status, headers: res.headers });
      } finally {
        if (write) writesInFlight--;
      }
    } finally {
      leave();
    }
  };

  const reset = () => {
    stats.byKind.clear();
    stats.requests = 0;
    stats.refused = 0;
    stats.peakInFlight = inFlight;
    stats.busyMs = 0;
    stats.bytes = 0;
    if (inFlight > 0) busySince = now();
    // The profile may have changed since (a set-up on a fast network, then the measured part).
    tokens = profile.throttle?.burst ?? 0;
    tokensAt = now();
    linkFreeAt = 0;
  };

  return { fetch, stats, reset };
}
