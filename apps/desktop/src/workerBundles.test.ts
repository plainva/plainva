// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vitest";
import { build, type InlineConfig, type PluginOption, type UserConfig } from "vite";
import { isDeepStrictEqual } from "node:util";
import { DEFAULT_KDF_PARAMS, decodeExpandResult, deriveKek, inThreadExpander, NOTE_BUDGET, readAsTextParts, type CalDavExpandJob } from "@plainva/core";

/**
 * The editor's scan runs in a worker (`packages/ui/src/components/readAsTextWorker.ts`), built by each shell's Vite.
 * Vite resolves a worker's imports with the client's conditions, without `worker`: micromark's
 * `decode-named-character-reference` then came as its build for the document, the worker failed as it loaded
 * (`document is not defined`), and every scan fell back to the editor's thread without a word (review of L14, round
 * nine — measured, the typing pauses were the same with and without the worker). Each shell's config takes a package's
 * `worker` export in a worker's build (`scripts/vite/workerConditions.mjs`). Here the worker is built with each shell's
 * own resolve options and worker plugins, and run on a thread without a document: it answers with the stretches the
 * editor would read. Built without those plugins, it fails as it loads — the test sees what it guards.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.resolve(HERE, "../../../packages/ui/src/components/readAsTextWorker.ts");
const dir = mkdtempSync(path.join(tmpdir(), "worker-bundles-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A shell's Vite config as a production build sees it. */
async function shellConfig(shell: "desktop" | "mobile"): Promise<UserConfig> {
  const raw = (await import(pathToFileURL(path.resolve(HERE, `../../${shell}/vite.config.ts`)).href)).default;
  return typeof raw === "function" ? await raw({ mode: "production", command: "build", isSsrBuild: false, isPreview: false }) : raw;
}

/** The worker, bundled as Vite bundles a worker of the shell: its resolve options, its worker plugins, one file. */
async function bundled(config: UserConfig, plugins: PluginOption[], entry = ENTRY): Promise<string> {
  const options: InlineConfig = {
    configFile: false,
    logLevel: "silent",
    root: path.dirname(entry),
    resolve: config.resolve,
    plugins,
    define: { "process.env.NODE_ENV": '"production"' },
    build: { write: false, minify: false, emptyOutDir: false, lib: { entry, formats: ["es"], fileName: "worker" }, rollupOptions: { output: { inlineDynamicImports: true } } },
  };
  const result = await build(options);
  const output = (Array.isArray(result) ? result[0] : result) as { output: Array<{ type: string; code?: string }> };
  const chunk = output.output.find((item) => item.type === "chunk");
  if (!chunk?.code) throw new Error("no chunk");
  return chunk.code;
}

/** Runs a bundled worker on a thread of its own, without a document; its answer to one scan, or why it failed. */
function asked(code: string, text: string): Promise<{ reply?: { ranges: unknown[]; unread: unknown[]; error?: string }; failed?: string }> {
  const file = path.join(dir, `worker-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, code);
  const host = path.join(dir, `host-${Math.random().toString(36).slice(2)}.mjs`);
  // The worker's globals as a browser gives them: `self`, its `onmessage` and `postMessage` — and no `document`.
  writeFileSync(
    host,
    `import { parentPort, workerData } from "node:worker_threads";
globalThis.self = globalThis;
globalThis.postMessage = (message) => parentPort.postMessage(message);
parentPort.on("message", (data) => globalThis.onmessage?.({ data }));
await import(workerData);
parentPort.postMessage({ loaded: true });`,
  );
  return new Promise((resolve) => {
    const worker = new Worker(host, { workerData: pathToFileURL(file).href });
    const done = (value: Awaited<ReturnType<typeof asked>>) => {
      void worker.terminate();
      resolve(value);
    };
    worker.on("error", (error) => done({ failed: String((error as Error | undefined)?.message ?? error) }));
    worker.on("message", (message) => {
      if (message?.loaded) worker.postMessage({ id: 1, text, budget: NOTE_BUDGET });
      else done({ reply: message });
    });
    setTimeout(() => done({ failed: "no answer in 60 s" }), 60_000);
  });
}

/**
 * Runs a bundled worker as `asked` does and sends it one message once it has loaded; collects its answers until
 * `enough` says so. The answers, or why it failed (an error, no load, no answer in 60 s).
 */
function talked(code: string, message: unknown, enough: (answers: unknown[]) => boolean): Promise<{ answers: unknown[]; failed?: string }> {
  const file = path.join(dir, `worker-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, code);
  const host = path.join(dir, `host-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    host,
    `import { parentPort, workerData } from "node:worker_threads";
globalThis.self = globalThis;
globalThis.postMessage = (message) => parentPort.postMessage({ from: "worker", message });
parentPort.on("message", (data) => globalThis.onmessage?.({ data }));
await import(workerData);
parentPort.postMessage({ loaded: true });`,
  );
  return new Promise((resolve) => {
    const answers: unknown[] = [];
    const worker = new Worker(host, { workerData: pathToFileURL(file).href });
    const done = (failed?: string) => {
      void worker.terminate();
      resolve({ answers, ...(failed ? { failed } : {}) });
    };
    worker.on("error", (error) => done(String((error as Error | undefined)?.message ?? error)));
    worker.on("message", (data: { loaded?: boolean; from?: string; message?: unknown }) => {
      if (data.loaded) worker.postMessage(message);
      else if (data.from === "worker") {
        answers.push(data.message);
        if (enough(answers)) done();
      }
    });
    setTimeout(() => done("no answer in 60 s"), 60_000);
  });
}

/** A note over the phone's budget: a list of linked tasks. */
const note = `# Title\n\n${Array.from({ length: 20_000 }, (_, i) => `- [ ] item ${i} [[Note ${i}]] &amp; &copy;`).join("\n")}\n`;

describe("the editor's scan worker as each shell builds it", () => {
  for (const shell of ["desktop", "mobile"] as const) {
    it(`loads on a thread without a document and answers with the editor's stretches (${shell})`, async () => {
      expect.hasAssertions();
      const config = await shellConfig(shell);
      const plugins = typeof config.worker?.plugins === "function" ? await config.worker.plugins() : [];
      expect(plugins.flat().some((plugin) => plugin && typeof plugin === "object" && "name" in plugin && plugin.name === "plainva-worker-conditions"), "the shell's worker plugins").toBe(true);
      const { reply, failed } = await asked(await bundled(config, plugins), note);
      expect(failed).toBeUndefined();
      const here = readAsTextParts(note);
      expect(here.ranges.length).toBeGreaterThan(0);
      expect(reply).toEqual({ id: 1, ranges: here.ranges, unread: here.unread });
    }, 180_000);
  }

  it("fails as it loads where a worker is built with the client's conditions alone", async () => {
    expect.hasAssertions();
    const { failed } = await asked(await bundled(await shellConfig("desktop"), []), note);
    expect(failed).toMatch(/document/);
  }, 180_000);
});

// The other workers this build makes (2026-12-28): since the shells' worker builds resolve a package entry's named
// imports to their modules (`packageBarrels()`), a worker carries only what it imports. Each is built as its shell
// builds it and must answer as this thread does. The production bundles' own files run in
// `e2e-prod/kdf-worker.spec.ts` and `e2e-prod/caldav-expansion-worker.spec.ts`.

const KDF_ENTRY = path.resolve(HERE, "services/workspaceSecurity/kdf.worker.ts");
const CALDAV_ENTRY = path.resolve(HERE, "../../../packages/ui/src/pim/caldavExpansionWorker.ts");

describe("the key derivation worker as the desktop builds it", () => {
  it("derives the key this thread derives", async () => {
    expect.hasAssertions();
    const config = await shellConfig("desktop");
    const plugins = typeof config.worker?.plugins === "function" ? await config.worker.plugins() : [];
    const salt = Array.from({ length: 16 }, (_, i) => i * 7);
    const { answers, failed } = await talked(await bundled(config, plugins, KDF_ENTRY), { id: 3, passphrase: "Korrekt Pferd Batterie Heftklammer", salt, params: DEFAULT_KDF_PARAMS }, (a) => a.length >= 1);
    expect(failed).toBeUndefined();
    const here = [...(await deriveKek("Korrekt Pferd Batterie Heftklammer", new Uint8Array(salt), DEFAULT_KDF_PARAMS))];
    expect(answers).toEqual([{ id: 3, ok: true, kek: here }]);
  }, 180_000);
});

/** Objects of every kind a pull reads: a weekly series with a zone and an exception, an all-day event, one ical.js cannot read. */
const calendar = (uid: string, body: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...body.map((l) => l.replace("@UID", uid)), "END:VCALENDAR", ""].join("\r\n");
const BERLIN = ["BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD", "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "END:DAYLIGHT", "END:VTIMEZONE"];
const OBJECTS = [
  calendar("weekly", [...BERLIN, "BEGIN:VEVENT", "UID:@UID", "SUMMARY:Jour fixe", "DTSTART;TZID=Europe/Berlin:20261103T090000", "DTEND;TZID=Europe/Berlin:20261103T100000", "RRULE:FREQ=WEEKLY;COUNT=20", "EXDATE;TZID=Europe/Berlin:20261117T090000", "END:VEVENT", "BEGIN:VEVENT", "UID:@UID", "RECURRENCE-ID;TZID=Europe/Berlin:20261124T090000", "SUMMARY:Moved", "DTSTART;TZID=Europe/Berlin:20261124T140000", "DTEND;TZID=Europe/Berlin:20261124T150000", "END:VEVENT"]),
  calendar("allday", ["BEGIN:VEVENT", "UID:@UID", "SUMMARY:Feiertag", "DTSTART;VALUE=DATE:20261225", "DTEND;VALUE=DATE:20261226", "END:VEVENT"]),
  calendar("monthly", ["BEGIN:VEVENT", "UID:@UID", "SUMMARY:Monthly", "DTSTART:19950105T090000Z", "DURATION:PT30M", "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "END:VEVENT"]),
  "BEGIN:VCALENDAR\r\nnot ics",
];
const JOBS: CalDavExpandJob[] = OBJECTS.map((ics, i) => ({ ics, calendarId: "https://cloud.example.org/cal/", href: `https://cloud.example.org/cal/${i}.ics`, etag: `"${i}"`, rangeStartTs: Date.parse("2026-10-01T00:00:00Z"), rangeEndTs: Date.parse("2027-12-01T00:00:00Z") }));

describe("the CalDAV expansion worker as each shell builds it", () => {
  for (const shell of ["desktop", "mobile"] as const) {
    it(`expands every object as this thread does (${shell})`, async () => {
      expect.hasAssertions();
      const config = await shellConfig(shell);
      const plugins = typeof config.worker?.plugins === "function" ? await config.worker.plugins() : [];
      const replies = (a: unknown[]) => a.filter((x): x is { bundle: number; index: number; text: string } => typeof x === "object" && x !== null && "text" in x);
      const { answers, failed } = await talked(await bundled(config, plugins, CALDAV_ENTRY), { bundle: 4, jobs: JOBS }, (a) => replies(a).length >= JOBS.length);
      expect(failed).toBeUndefined();
      expect(answers[0]).toEqual({ ready: true });
      const got = replies(answers);
      expect(got.map((r) => [r.bundle, r.index])).toEqual(JOBS.map((_, i) => [4, i]));
      const here = await inThreadExpander.expand(JOBS);
      expect(here.filter((r) => "rows" in r && r.rows.length > 0)).toHaveLength(3);
      expect(here.filter((r) => "error" in r)).toHaveLength(1);
      got.forEach((r, i) => expect(isDeepStrictEqual(decodeExpandResult(r.text), here[i]), `object ${i}`).toBe(true));
    }, 180_000);
  }
});
