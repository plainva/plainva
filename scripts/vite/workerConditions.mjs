import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Vite builds a worker's imports with the client's conditions (`module`,
 * `browser`, `production`), not with `worker`. A package that ships one build
 * for the document under `browser` and one for workers under `worker` —
 * `decode-named-character-reference`, which micromark reads character
 * references with — then hands a worker the build that reaches for `document`,
 * and the worker fails as it loads (review of L14, round nine: the editor's
 * scan worker never ran, and every scan fell back to the editor's thread
 * without a word). In a worker's build this plugin takes a package's `worker`
 * export wherever the package has one; every other import resolves as before.
 *
 * Both shells list it under `worker.plugins`; `apps/desktop/src/workerBundles.test.ts`
 * builds the editor's scan worker with it and runs it on a thread without a document.
 */

/** A bare import: the package's name and the subpath behind it. */
const BARE = /^((?:@[^/\0]+\/)?[^./\0][^/\0]*)(\/.*)?$/;

/** The target of the `worker` condition for `subpath` (`.` or `./x`) in a package's `exports`, or null. */
export function workerExport(manifest, subpath) {
  const field = manifest?.exports;
  if (!field || typeof field !== "object" || Array.isArray(field)) return null;
  const bySubpath = Object.keys(field).some((key) => key.startsWith("."));
  const entry = bySubpath ? field[subpath] : subpath === "." ? field : undefined;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  let target = entry.worker;
  while (target && typeof target === "object" && !Array.isArray(target)) target = target.import ?? target.default ?? null;
  return typeof target === "string" ? target : null;
}

/** The folder of the package `name` that holds `file`: up from the file to the `package.json` of that name. */
function packageFolder(file, name) {
  let dir = path.dirname(file);
  for (;;) {
    try {
      if (JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).name === name) return dir;
    } catch {
      // No manifest here, or not one to read: further up.
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function workerConditions() {
  return {
    name: "plainva-worker-conditions",
    enforce: "pre",
    async resolveId(source, importer, options) {
      const bare = BARE.exec(source);
      if (!bare) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external || typeof resolved.id !== "string" || !path.isAbsolute(resolved.id)) return resolved;
      const dir = packageFolder(resolved.id.split("?")[0], bare[1]);
      if (!dir) return resolved;
      const target = workerExport(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")), `.${bare[2] ?? ""}`);
      return target ? { ...resolved, id: path.join(dir, target) } : resolved;
    },
  };
}
