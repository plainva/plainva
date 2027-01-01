import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { buildInfoDefine } from "../../scripts/build-info.mjs";
import { packageBarrels } from "../../scripts/vite/packageBarrels.mjs";
import { startChunk } from "../../scripts/vite/startChunk.mjs";
import { editorInStart } from "../../scripts/vite/editorInStart.mjs";
import { workerConditions } from "../../scripts/vite/workerConditions.mjs";
import { pinTestTimeZone } from "../../scripts/test-clock.mjs";
import { e2eBundleBuild, e2eBundlePlugins } from "./scripts/e2e-bundle.mjs";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;
// `tauri:labs` serves in the "labs" mode: a Labs build made on this machine
// names its channel like one the Labs workflow builds (PLAINVA_BUILD_CHANNEL).
// @ts-expect-error process is a nodejs global
const labsEnv = (): Record<string, string | undefined> => ({ ...process.env, PLAINVA_BUILD_CHANNEL: "labs" });

// https://vite.dev/config/
export default defineConfig(async ({ mode }) => {
  const start = startChunk(/apps\/desktop\/src\/main\.tsx$/);
  // Unit tests run in one fixed zone, set before any worker starts (R9, scripts/test-clock.mjs).
  if (mode === "test") pinTestTimeZone();
  // The bundle the E2E suite runs against in CI (`--mode e2e`, R10); nothing for any other mode.
  const root = fileURLToPath(new URL(".", import.meta.url));
  return {
  // Named imports of the shared packages go to the defining module in a build, and what the start loads statically
  // forms one chunk (performance plan L5).
  // The editor's chunk loads with the start by decision (editorInStart.mjs, package B1b).
  plugins: [packageBarrels(), start.plugin, editorInStart("editor"), react(), ...e2eBundlePlugins(mode, root)],
  // Which build this is (channel, branch, commit, CI run) for About & diagnostics.
  define: buildInfoDefine(mode === "labs" ? labsEnv() : undefined),
  // The installed SDK has a deliberately smaller API. Both shells and every
  // shared UI import use ONE source module in dev, tests and production builds.
  resolve: {
    alias: [
      { find: /^@plainva\/core$/, replacement: fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)) },
      // The parts of the core the start does not need have entries of their own, so a static import of the main entry
      // never drags them into the start bundle (performance plan L5).
      { find: /^@plainva\/core\/(ai|import|workspace)$/, replacement: fileURLToPath(new URL("../../packages/core/src/$1/index.ts", import.meta.url)) },
    ],
  },

  // Dependencies that only load through LAZY chunks (P2.8/P2.9/P3.4/P3.5).
  // Without pre-bundling, the dev server discovers them on first open,
  // re-optimizes and FULL-RELOADS the page — which rips the state out from
  // under any E2E test (and user session) running at that moment.
  optimizeDeps: {
    include: [
      "mermaid",
      "katex",
      "remark-math",
      "rehype-katex",
      "@tauri-apps/plugin-updater",
      "@tauri-apps/plugin-process",
      "@codemirror/merge",
      // One per app language: the date-fns locale loads lazily when the
      // language is switched (lib/dateLocale.ts). English needs none — it is
      // the date-fns default.
      "date-fns/locale/de",
      "date-fns/locale/fr",
      "date-fns/locale/es",
      "date-fns/locale/pt-BR",
      "date-fns/locale/it",
      "date-fns/locale/nl",
      "date-fns/locale/pl",
      "date-fns/locale/zh-CN",
      "date-fns/locale/ja",
      // The engine of the script sandbox: loaded inside the script worker, the first time a script runs.
      "@plainva/ui > quickjs-emscripten-core",
      "@plainva/ui > @jitl/quickjs-ng-wasmfile-release-sync",
      // The variant loads its emscripten module by its own subpath, at the first run: pre-bundled with the rest.
      "@plainva/ui > @jitl/quickjs-ng-wasmfile-release-sync/emscripten-module",
    ],
  },
  // The script worker (packages/ui/src/ai/scripts) is a module worker that loads its engine on demand: that needs
  // code splitting, which only the `es` format has. A package's `worker` export where it has one: a worker has no
  // document (scripts/vite/workerConditions.mjs).
  // A worker's named imports of a package entry go to the defining module, as in the page: without it a worker
  // carried the whole entry (the CalDAV expansion worker 607 KB, of it ical.js 268 KB; 2026-12-28).
  worker: { format: "es" as const, plugins: () => [packageBarrels(), workerConditions()] },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    ...e2eBundleBuild(mode),
    // The supported engine floor is a PRODUCT decision, not a Vite default.
    // Until this line existed the floor came from `baseline-widely-available`,
    // which Vite bumps on every major — silently, and without anyone deciding
    // it. That is how issue #46 happened: the bundle required Safari 16.4 while
    // the app claimed to run on macOS 10.13, and users below the line got a
    // blank window.
    //
    // These five values ARE today's baseline default, pinned so it stops
    // moving on its own. Three places carry the same floor and a ratchet
    // (src/floorConsistency.test.ts) fails if they drift apart:
    //   - this target
    //   - bundle.macOS.minimumSystemVersion in src-tauri/tauri.conf.json
    //   - the requirements in README.md (and the user guide / website)
    // Raising it is allowed; doing so by accident is not.
    target: ["chrome111", "edge111", "firefox114", "safari16.4", "ios16.4"],
    rollupOptions: {
      output: {
        // Modules run in the order their imports say, whichever chunk they
        // land in. Rolldown does not promise that by default: across chunks
        // that import each other, a module could run before one it imports
        // and read its exports as undefined. In the desktop bundle the
        // keychain slot builders were undefined that way and every mail
        // sign-in check threw; a probe of the shared UI read a list of AI
        // tools as "not iterable" (stability plan R10, 2026-11-10). This
        // closes the class for every module instead of rewriting each read.
        strictExecutionOrder: true,
        manualChunks(id) {
          // What the entry reaches through static imports goes into one chunk, `start` (startChunk.mjs).
          if (!id.includes("node_modules")) return start.chunkOf(id);

          if (id.includes("@codemirror") || id.includes("@lezer") || id.includes("@uiw/")) {
            // Statisch benoetigter Sprach-Stack des Markdown-Editors: lang-markdown
            // bettet HTML ein und zieht darueber lang-css/lang-javascript samt Parsern mit.
            if (/\/@codemirror\/lang-(markdown|html|css|javascript)\//.test(id)) return "editor";
            if (/\/@lezer\/(common|highlight|lr|markdown|html|css|javascript)\//.test(id)) return "editor";
            // Alle uebrigen Sprachpakete laedt @codemirror/language-data per Dynamic-Import.
            // Kein manualChunks-Zwang, damit Vite sie als eigene Lazy-Chunks emittiert
            // und Codeblock-Highlighting on demand laedt.
            if (/\/@codemirror\/(lang-|legacy-modes)/.test(id) || id.includes("@lezer")) return undefined;
            // language-data loads the languages by `import()`, so it depends on Vite's preload helper, and a group takes
            // in what its modules depend on: in `editor` it took the helper, and the start reached the editor only
            // through that (package B1b). It loads with the editor's own chunk; the start names `editor` itself
            // (editorInStart.mjs).
            if (id.includes("/@codemirror/language-data/")) return undefined;
            return "editor";
          }
          if (id.includes("react-markdown") || id.includes("remark") || id.includes("micromark") || id.includes("mdast") || id.includes("hast") || id.includes("unified") || id.includes("vfile")) {
            return "markdown";
          }
          if (id.includes("@tauri-apps")) {
            return "tauri";
          }
          if (id.includes("react") || id.includes("react-dom")) {
            return "react";
          }

          return start.chunkOf(id);
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // The three suites run side by side under turbo (the pre-commit hook, the
    // pre-push, CI). A test that finishes in 200 ms alone — a first real
    // SQLite load, a crypto fixture — crosses the 5 s default under that load
    // and fails as "timed out", a different one on every run (2026-09-10:
    // three hook runs, three different sets). 20 s still catches a hang.
    testTimeout: 20_000,
    // Setup and teardown hooks get their own, longer cap: some build a real
    // SQLite file or a vault on disk, and the Windows release runner took more
    // than the 10 s default for that (release 0.8.6, Sammelplan 3.149).
    hookTimeout: 60_000,
    // A wiring guard names what broke as a list of product places
    // (`expect(bad.map((b) => b.where), "rule").toEqual([])`); chai's default
    // abbreviates any value longer than 40 characters to `[ Array(1) ]`, which
    // hid the `file:line` (review R18-1, M-5). Print values in full.
    chaiConfig: { truncateThreshold: 0 },
    // A loaded machine (the app, a browser, another agent's suite beside this
    // one) turns worker contention into hook timeouts; PLAINVA_TEST_WORKERS=<n>
    // caps the workers for such a run and changes nothing when it is unset.
    ...(process.env.PLAINVA_TEST_WORKERS ? { maxWorkers: Number(process.env.PLAINVA_TEST_WORKERS) } : {}),
    // test-localstorage repairs Node >= 25's broken ambient localStorage and
    // must run FIRST; test-setup loads every locale bundle eagerly for tests —
    // the app itself lazy-loads them (P2.8) and tests would otherwise assert
    // against raw keys.
    // The test clock comes before both (R9): every file starts at TEST_NOW.
    setupFiles: [fileURLToPath(new URL("../../scripts/vitest-shared-setup.mjs", import.meta.url)), './src/test-localstorage.ts', './src/test-setup.ts'],
    // B3 (code review): Node's experimental web storage prints a
    // "--localstorage-file" warning at every worker start and shadows jsdom's
    // storage; the workers run without it, the setup file covers the rest.
    // Vitest 4 moved the pool options to the top level — `poolOptions` is
    // ignored there with a deprecation notice, so the flag never reached the
    // workers (found 2026-09-10 while closing the same class on the phone).
    execArgv: ['--no-experimental-webstorage'],
  },
  } as any;
});
