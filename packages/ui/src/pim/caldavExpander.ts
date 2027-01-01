import { workerExpander, type CalDavExpander, type ExpansionWorker } from "@plainva/core";
import { logDiagnostic } from "../services/diagnosticsLog";

/**
 * The session's CalDAV expander (`caldavExpansion.ts` in the core): one
 * worker for every CalDAV target of both shells, started with the first
 * object a pull hands it, not at the app's start. Where no worker can be had,
 * the objects are expanded on this thread as before, and the diagnostics say
 * so once.
 */
export function spawnCalDavExpansionWorker(): ExpansionWorker | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./caldavExpansionWorker.ts", import.meta.url), { type: "module", name: "plainva-caldav-expansion" }) as unknown as ExpansionWorker;
  } catch {
    return null;
  }
}

let shared: CalDavExpander | null = null;

export function sharedCalDavExpander(): CalDavExpander {
  shared ??= workerExpander({ spawn: spawnCalDavExpansionWorker, onDiagnostic: (line) => logDiagnostic("pim", line) });
  return shared;
}
