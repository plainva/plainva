/**
 * What the expansion of one CalDAV object costs, and what a worker would add
 * to a full pull (`caldav-entfaltung-worker`, package 1, 2026-12-27). A
 * measurement, not a gate: it decides the deadline of the expansion worker
 * and whether jobs go to it one by one or in bundles.
 *
 *   pnpm exec tsx scripts/perf/caldav-expansion-time.ts                  # Node and WebKit
 *   pnpm exec tsx scripts/perf/caldav-expansion-time.ts --engine node    # one engine
 *   pnpm exec tsx scripts/perf/caldav-expansion-time.ts --seeds 20 --per-seed 50 --sizes 2000,10000
 *   pnpm exec tsx scripts/perf/caldav-expansion-time.ts --part expander --heavy 500 --ordinary 2000
 *   pnpm exec tsx scripts/perf/caldav-expansion-time.ts --part start --engine node,chromium,webkit --ordinary 2000
 *
 * The code measured is built once (Vite, from `apps/desktop`) into one bundle
 * of `caldavExpansionBench.ts` with the shipped `expandIcsEvents` and ical.js;
 * every side runs that bundle:
 * - Node: the main thread, and a `worker_threads` worker;
 * - WebKit (Playwright's build, JavaScriptCore as in Safari and WKWebView):
 *   the page's main thread, and a Web Worker made from the same bundle.
 *
 * Per object: each of `forms()` (the aimed shapes of the reviews of
 * `caldav-alte-serien`) and of `randomObjects()` three times, the median.
 * Throughput: a full pull of `ordinaryCalendar(n)` on the main thread against
 * the same through a worker with 1, 10, 50 and 200 objects per message, one
 * message in flight (`50t`: 50 per message, the answers sent back as one JSON
 * text), and on the main thread with the copy a message makes
 * (`structuredClone`, 10 per message); best of three, the order turned each
 * round. One JSON line per engine, then a short table.
 *
 * The phone is not measured here: the Android WebView only in CI or on a
 * device. JavaScriptCore in Playwright's WebKit is the engine of the iPhone,
 * not its CPU.
 */
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import * as path from "node:path";

type Bench = typeof import("./caldavExpansionBench.js");

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : fallback;
};
const engines = arg("engine", "node,webkit").split(",");
const seeds = Number(arg("seeds", "12"));
const perSeed = Number(arg("per-seed", "40"));
const sizes = arg("sizes", "2000,10000").split(",").map(Number);
/** Objects per message; a trailing `t` sends the answers back as JSON text (`50t`). */
const bundles = arg("bundles", "1,10,50,200,50t").split(",");
/** `objects` (time per object), `throughput` (bundles against the main thread), `expander` (the real `workerExpander`). */
const parts = arg("part", "objects,throughput").split(",");
/** For `expander`: heavy but legitimate series, and ordinary objects. */
const heavy = Number(arg("heavy", "500"));
const ordinary = Number(arg("ordinary", "2000"));

const here = path.dirname(fileURLToPath(import.meta.url));
const coreRoot = path.resolve(here, "../..");
const desktopRequire = createRequire(path.resolve(coreRoot, "../../apps/desktop/package.json"));

/** What this script uses of Vite and Playwright; both come from `apps/desktop`, which core does not depend on. */
interface ViteLike {
  build(config: Record<string, unknown>): Promise<unknown>;
}
type EngineResult = Awaited<ReturnType<typeof runEngine>>;
interface PageLike {
  addInitScript(script: { content: string }): Promise<void>;
  route(url: string, handler: (route: { fulfill(response: { contentType: string; body: string; headers?: Record<string, string> }): Promise<void> }) => Promise<void> | void): Promise<void>;
  goto(url: string): Promise<unknown>;
  addScriptTag(tag: { content: string }): Promise<unknown>;
  evaluate<A>(run: (arg: A) => Promise<EngineResult>, arg: A): Promise<EngineResult>;
  exposeFunction(name: string, fn: () => Promise<number>): Promise<void>;
}
interface CdpLike {
  send(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  on(event: string, handler: (event: Record<string, unknown>) => void): void;
}
interface BrowserTypeLike {
  launch(): Promise<{ newPage(): Promise<PageLike>; close(): Promise<void>; newBrowserCDPSession(): Promise<CdpLike> }>;
}
interface PlaywrightLike {
  webkit: BrowserTypeLike;
  chromium: BrowserTypeLike;
}
/** The Web Worker of the page, as far as the page's side of the run uses it. */
interface PageWorker {
  onmessage: ((event: { data: { id: number } }) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

async function buildBundle(): Promise<string> {
  const vite = (await import(desktopRequire.resolve("vite"))) as ViteLike;
  const out = await vite.build({
    configFile: false,
    root: coreRoot,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      lib: { entry: path.join(here, "caldavExpansionBenchEntry.ts"), formats: ["iife"], name: "CalDavBench", fileName: () => "bench.js" },
    },
  });
  const outputs = (Array.isArray(out) ? out : [out]) as Array<{ output: Array<{ type: string; code?: string }> }>;
  const chunk = outputs.flatMap((o) => o.output).find((o) => o.type === "chunk");
  if (!chunk?.code) throw new Error("the bundle was not built");
  return chunk.code;
}

/** The run of one engine, written so it can be handed to a page as it is: everything it needs comes in its arguments. */
async function runEngine(
  bench: Bench,
  newWorker: () => { ask: (m: { id: number; jobs: unknown[] }) => Promise<{ id: number; answers: Array<{ rows: unknown[] }> }>; stop: () => void },
  o: { seeds: number; perSeed: number; sizes: number[]; bundles: string[]; parts: string[]; heavy: number; ordinary: number },
  spawnExpansion: () => unknown,
  measureMemory: () => Promise<number | null> = async () => null
) {
  // The worker's start: alone, then a full pull with a fresh expander (cold) and twice more with the same (warm).
  const start: { startMs: number[]; inThreadMs: number; coldMs: number; warmMs: number[]; workerBytes: Record<string, number | null> } | null = o.parts.includes("start")
    ? await (async () => {
        const objects = bench.ordinaryCalendar(o.ordinary, 3);
        await bench.pullWith(objects.slice(0, 50), bench.inThreadExpander);
        const startMs: number[] = [];
        for (let i = 0; i < 5; i++) startMs.push(Math.round(await bench.workerStartMs(spawnExpansion as never)));
        const inThreadMs = Math.round((await bench.pullWith(objects, bench.inThreadExpander)).ms);
        const workerBytes: Record<string, number | null> = { beforeAny: await measureMemory() };
        const expander = bench.makeWorkerExpander({ spawn: spawnExpansion as never });
        const coldMs = Math.round((await bench.pullWith(objects, expander)).ms);
        workerBytes.afterOnePull = await measureMemory();
        const warmMs: number[] = [];
        for (let i = 0; i < 4; i++) warmMs.push(Math.round((await bench.pullWith(objects, expander)).ms));
        workerBytes.afterFivePulls = await measureMemory();
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        workerBytes.idleTenSeconds = await measureMemory();
        return { startMs, inThreadMs, coldMs, warmMs, workerBytes };
      })()
    : null;
  // The real expander: a full pull of heavy series and of ordinary objects, on the main thread and through it.
  const expander: Array<{ calendar: string; objects: number; inThreadMs: number; workerMs: number; overhead: number; overdue: number; sameRows: boolean }> = [];
  if (o.parts.includes("expander")) {
    for (const [calendar, objects] of [["heavy", bench.heavyCalendar(o.heavy)], ["ordinary", bench.ordinaryCalendar(o.ordinary, 3)]] as const) {
      if (objects.length === 0) continue;
      // Warm both up on a slice.
      await bench.pullThroughExpander(objects.slice(0, 20), null);
      await bench.pullThroughExpander(objects.slice(0, 20), spawnExpansion as never);
      const thread = await bench.pullThroughExpander(objects, null);
      const worker = await bench.pullThroughExpander(objects, spawnExpansion as never);
      expander.push({ calendar, objects: objects.length, inThreadMs: Math.round(thread.ms), workerMs: Math.round(worker.ms), overhead: Math.round((worker.ms / thread.ms - 1) * 1000) / 10, overdue: worker.overdue, sameRows: worker.rows === thread.rows });
    }
  }
  const forms = o.parts.includes("objects") ? bench.timeObjects(bench.forms()) : [];
  const random: ReturnType<Bench["timeObjects"]> = [];
  if (o.parts.includes("objects")) for (let s = 1; s <= o.seeds; s++) random.push(...bench.timeObjects(bench.randomObjects(s, o.perSeed)));
  const throughput: Array<{ objects: number; inThreadMs: number; rows: number; copiedMs: number; copyShare: number; worker: Array<{ bundle: string; ms: number; overhead: number; sameRows: boolean }> }> = [];
  for (const n of o.parts.includes("throughput") ? o.sizes : []) {
    const cal = bench.ordinaryCalendar(n, n);
    const worker = newWorker();
    // Warm both sides up on a slice before anything counts.
    bench.pullInThread(cal.slice(0, 200));
    await bench.pullThroughWorker(cal.slice(0, 200), worker as never, 10);
    let inThread = Infinity;
    let copied = Infinity;
    let rows = 0;
    const best = new Map<string, { ms: number; rows: number }>();
    for (let round = 0; round < 3; round++) {
      const order = round % 2 === 0 ? ["thread", "copied", ...o.bundles] : [...o.bundles, "copied", "thread"];
      for (const side of order) {
        if (side === "copied") {
          copied = Math.min(copied, bench.pullInThreadCopied(cal, 10).ms);
        } else if (side === "thread") {
          const t = bench.pullInThread(cal);
          inThread = Math.min(inThread, t.ms);
          rows = t.rows;
        } else {
          const t = await bench.pullThroughWorker(cal, worker as never, parseInt(side, 10), side.endsWith("t"));
          const was = best.get(side);
          if (!was || t.ms < was.ms) best.set(side, { ms: t.ms, rows: t.rows });
        }
      }
    }
    worker.stop();
    throughput.push({
      objects: n,
      inThreadMs: Math.round(inThread),
      rows,
      copiedMs: Math.round(copied),
      copyShare: Math.round((copied / inThread - 1) * 1000) / 10,
      worker: o.bundles.map((b) => {
        const t = best.get(b)!;
        return { bundle: b, ms: Math.round(t.ms), overhead: Math.round((t.ms / inThread - 1) * 1000) / 10, sameRows: t.rows === rows };
      }),
    });
  }
  const top = (list: typeof forms, k: number) =>
    [...list].sort((a, b) => b.ms - a.ms).slice(0, k).map((t) => ({ name: t.name, ms: Math.round(t.ms * 10) / 10, rows: t.rows, cut: t.cut, error: t.error, kb: Math.round(t.bytes / 1024) }));
  const sorted = random.map((t) => t.ms).sort((a, b) => a - b);
  return {
    start,
    expander,
    forms: { count: forms.length, maxMs: forms.length ? Math.round(Math.max(...forms.map((t) => t.ms)) * 10) / 10 : 0, slowest: top(forms, 8) },
    random:
      sorted.length === 0
        ? null
        : {
            count: random.length,
            medianMs: Math.round(sorted[Math.floor(sorted.length / 2)]! * 100) / 100,
            p99Ms: Math.round(sorted[Math.floor(sorted.length * 0.99)]! * 10) / 10,
            maxMs: Math.round(sorted[sorted.length - 1]! * 10) / 10,
            slowest: top(random, 5),
          },
    throughput,
  };
}

const runOptions = { seeds, perSeed, sizes, bundles, parts, heavy, ordinary };

async function inNode(bundle: string) {
  const bench = new Function(`${bundle}\nreturn CalDavBench;`)() as Bench;
  // One worker source for both: a message with `id` is the measurement's own, one with `bundle` the expander's.
  const source = `${bundle}\nconst { parentPort } = require("node:worker_threads");\nparentPort.on("message", (m) => m.id !== undefined ? parentPort.postMessage(CalDavBench.serveJobs(m)) : CalDavBench.serveExpansionRequest(m, (r) => parentPort.postMessage(r)));\nparentPort.postMessage({ ready: true });`;
  const newWorker = () => {
    const w = new Worker(source, { eval: true });
    const waiting = new Map<number, (a: never) => void>();
    w.on("message", (a: { id: number }) => waiting.get(a.id)?.(a as never));
    return {
      ask: (m: { id: number; jobs: unknown[] }) => new Promise<never>((resolve) => (waiting.set(m.id, resolve), w.postMessage(m))),
      stop: () => void w.terminate(),
    };
  };
  /** The expander's worker: Node's port under the shape of a Web Worker. */
  const spawnExpansion = () => {
    const w = new Worker(source, { eval: true });
    const like = { onmessage: null as null | ((e: { data: unknown }) => void), onerror: null as null | ((e: unknown) => void), postMessage: (m: unknown) => w.postMessage(m), terminate: () => void w.terminate() };
    w.on("message", (data) => like.onmessage?.({ data }));
    w.on("error", (error) => like.onerror?.(error));
    return like;
  };
  return runEngine(bench, newWorker as never, runOptions, spawnExpansion);
}

/** WebKit (JavaScriptCore, the iPhone's engine) or Chromium (V8 in Blink, the Android WebView's engine). */
async function inBrowser(bundle: string, kind: "webkit" | "chromium") {
  const browser = await (desktopRequire("@playwright/test") as PlaywrightLike)[kind].launch();
  try {
    const page = await browser.newPage();
    // Chromium: the heap of the page's workers through the DevTools protocol, after a collection.
    if (kind === "chromium") {
      const cdp = await browser.newBrowserCDPSession();
      let seq = 0;
      const pending = new Map<number, (result: unknown) => void>();
      cdp.on("Target.receivedMessageFromTarget", (event) => {
        const message = JSON.parse(String(event.message)) as { id: number; result?: unknown };
        pending.get(message.id)?.(message.result);
        pending.delete(message.id);
      });
      const ask = (sessionId: string, method: string) =>
        new Promise<unknown>((resolve) => {
          const id = ++seq;
          pending.set(id, resolve);
          void cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params: {} }) });
        });
      const sessions = new Map<string, string>();
      await page.exposeFunction("__workerHeapBytes", async () => {
        const { targetInfos } = (await cdp.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string }> };
        let bytes = 0;
        for (const target of targetInfos.filter((t) => t.type === "worker")) {
          if (!sessions.has(target.targetId)) sessions.set(target.targetId, String(((await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: false })) as { sessionId: string }).sessionId));
          const sessionId = sessions.get(target.targetId)!;
          await ask(sessionId, "HeapProfiler.collectGarbage");
          bytes += ((await ask(sessionId, "Runtime.getHeapUsage")) as { usedSize: number }).usedSize;
        }
        return bytes;
      });
    }
    // tsx keeps function names with a helper (`__name`) the page does not have.
    await page.addInitScript({ content: "globalThis.__name = (f) => f;" });
    // A made-up origin answered by Playwright: no server, no port.
    await page.route("https://bench.invalid/**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>bench</title>" }));
    await page.goto("https://bench.invalid/");
    await page.addScriptTag({ content: bundle });
    const workerSource = `${bundle}\nself.onmessage = (e) => e.data.id !== undefined ? self.postMessage(CalDavBench.serveJobs(e.data)) : CalDavBench.serveExpansionRequest(e.data, (r) => self.postMessage(r));\nself.postMessage({ ready: true });`;
    const runSource = runEngine.toString();
    return await page.evaluate(
      async ({ workerSource, runSource, options }: { workerSource: string; runSource: string; options: typeof runOptions }) => {
        const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
        const PageWorkerClass = (globalThis as unknown as { Worker: new (url: string) => PageWorker }).Worker;
        const newWorker = () => {
          const w = new PageWorkerClass(url);
          const waiting = new Map<number, (a: unknown) => void>();
          w.onmessage = (e) => waiting.get((e.data as { id: number }).id)?.(e.data);
          return {
            ask: (m: { id: number }) => new Promise((resolve) => (waiting.set(m.id, resolve), w.postMessage(m))),
            stop: () => w.terminate(),
          };
        };
        const run = new Function(`return (${runSource});`)();
        // A Web Worker already has the shape the expander uses.
        const spawnExpansion = () => new PageWorkerClass(url);
        // The used heap of the page's workers, after a collection (Chromium only; null elsewhere).
        const measureMemory = async () => {
          const heap = (globalThis as unknown as { __workerHeapBytes?: () => Promise<number> }).__workerHeapBytes;
          return heap ? heap() : null;
        };
        return run((globalThis as unknown as { CalDavBench: unknown }).CalDavBench, newWorker, options, spawnExpansion, measureMemory) as Promise<EngineResult>;
      },
      { workerSource, runSource, options: runOptions }
    );
  } finally {
    await browser.close();
  }
}

const o_ordinary = () => ordinary;
const bundle = await buildBundle();
for (const engine of engines) {
  const t0 = Date.now();
  const result: EngineResult = engine === "webkit" || engine === "chromium" ? await inBrowser(bundle, engine) : await inNode(bundle);
  console.log(JSON.stringify({ engine, node: process.version, seconds: Math.round((Date.now() - t0) / 1000), ...result }));
  const random = result.random ? `; random objects median ${result.random.medianMs} ms, p99 ${result.random.p99Ms} ms, max ${result.random.maxMs} ms` : "";
  console.log(`\n${engine}: slowest form ${result.forms.maxMs} ms (${result.forms.slowest[0]?.name})${random}`);
  if (result.start) {
    const s = result.start;
    const mb = (b: number | null | undefined) => (b == null ? "not measured" : `${(b / 1_048_576).toFixed(1)} MB`);
    console.log(`  worker start alone: ${s.startMs.join(", ")} ms; full pull of ${o_ordinary()} ordinary objects: ${s.inThreadMs} ms in thread, ${s.coldMs} ms cold (a fresh expander), ${s.warmMs.join(", ")} ms warm`);
    console.log(`  the worker's memory: before ${mb(s.workerBytes.beforeAny)}, after one pull ${mb(s.workerBytes.afterOnePull)}, after five ${mb(s.workerBytes.afterFivePulls)}, idle 10 s later ${mb(s.workerBytes.idleTenSeconds)}`);
  }
  for (const x of result.expander) {
    console.log(`  workerExpander, full pull of ${x.objects} ${x.calendar} objects: ${x.inThreadMs} ms in thread, ${x.workerMs} ms through the worker (${x.overhead > 0 ? "+" : ""}${x.overhead} %), ${x.overdue} overdue${x.sameRows ? "" : ", ROWS DIFFER"}`);
  }
  for (const t of result.throughput) {
    console.log(`  full pull of ${t.objects} objects: ${t.inThreadMs} ms in thread (copied as 10/msg: +${t.copyShare} %); ` + t.worker.map((w) => `${w.bundle}/msg ${w.ms} ms (${w.overhead > 0 ? "+" : ""}${w.overhead} %${w.sameRows ? "" : ", ROWS DIFFER"})`).join(", "));
  }
  console.log("");
}
