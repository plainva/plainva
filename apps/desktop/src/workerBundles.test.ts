// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vitest";
import { build, type InlineConfig, type PluginOption, type UserConfig } from "vite";
import { NOTE_BUDGET, readAsTextParts } from "@plainva/core";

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
async function bundled(config: UserConfig, plugins: PluginOption[]): Promise<string> {
  const options: InlineConfig = {
    configFile: false,
    logLevel: "silent",
    root: path.dirname(ENTRY),
    resolve: config.resolve,
    plugins,
    define: { "process.env.NODE_ENV": '"production"' },
    build: { write: false, minify: false, emptyOutDir: false, lib: { entry: ENTRY, formats: ["es"], fileName: "worker" }, rollupOptions: { output: { inlineDynamicImports: true } } },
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
