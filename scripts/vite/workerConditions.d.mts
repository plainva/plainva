import type { Plugin } from "vite";

/** The target of the `worker` condition for `subpath` (`.` or `./x`) in a package's `exports`, or null. */
export function workerExport(manifest: { exports?: unknown } | null | undefined, subpath: string): string | null;
/** In a worker's build: a package's `worker` export wherever it has one (`workerConditions.mjs`). */
export function workerConditions(): Plugin;
