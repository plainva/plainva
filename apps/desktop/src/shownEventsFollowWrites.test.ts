import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * What a surface shows of the calendar follows the cache AND the writes on their way (issue 119; review of c5,
 * round 1: the desktop's Today read the cache once and again only after a sync, so an appointment being deleted
 * stood there and a new one came only with the next sync that wrote — offline never).
 *
 * The one way is `useShownEventRange` (packages/ui/src/pim/pendingEventWrites.ts): it reads `listShownEvents` and
 * reads again on both signals. A file that calls `listShownEvents` or the phone's `listShownPimEvents` itself must
 * listen to both in the same file:
 *  - desktop: `pendingEventWrites.subscribe(` and the runtime's `"plainva-pim-changed"`;
 *  - phone: `usePimTick(`, `onPimChanged(` or `"m-pim-changed"` — the phone's runtime announces every change of the
 *    writes on their way as `m-pim-changed` (`announceStoreChanges` in pimService.ts, checked below).
 * The definitions themselves (the hook's module, the phone's service) are the way, not callers.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
const DEFINITIONS = new Set(["packages/ui/src/pim/pendingEventWrites.ts", "apps/mobile/src/services/pim/pimService.ts"]);
const CALL = /\b(listShownEvents|listShownPimEvents)\s*\(/;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name === "dist" || name === "testing") continue;
      sources(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

const follows = (file: string, text: string): boolean =>
  file.startsWith("apps/mobile/")
    ? /usePimTick\(|onPimChanged\(|"m-pim-changed"/.test(text)
    : text.includes("pendingEventWrites.subscribe(") && text.includes('"plainva-pim-changed"');

describe("every surface that lists appointments follows the writes on their way", () => {
  it("names no caller of listShownEvents that does not listen to the store and to a sync", () => {
    const deaf: string[] = [];
    let callers = 0;
    for (const dir of DIRS) {
      for (const path of sources(resolve(ROOT, dir))) {
        const file = relative(ROOT, path).split("\\").join("/");
        if (DEFINITIONS.has(file)) continue;
        const text = readFileSync(path, "utf8");
        if (!CALL.test(text)) continue;
        callers += 1;
        if (!follows(file, text)) deaf.push(file);
      }
    }
    expect(deaf, "read the range with useShownEventRange, or listen to the writes on their way and to a sync").toEqual([]);
    // The guard sees the callers it guards (the sidebar calendar, the phone's calendar, Today and database).
    expect(callers).toBeGreaterThanOrEqual(4);
  });

  it("the hook listens to both signals, and the phone announces the store as a change", () => {
    const hook = readFileSync(resolve(ROOT, "packages/ui/src/pim/pendingEventWrites.ts"), "utf8");
    const body = hook.slice(hook.indexOf("export function useShownEventRange"));
    expect(body).toContain("store.subscribe(bump)");
    expect(body).toContain("PIM_CACHE_CHANGED_EVENTS");
    expect(hook).toMatch(/PIM_CACHE_CHANGED_EVENTS = \["plainva-pim-changed", "m-pim-changed"\]/);
    const phone = readFileSync(resolve(ROOT, "apps/mobile/src/services/pim/pimService.ts"), "utf8");
    expect(phone).toContain("announceStoreChanges(pendingEventWrites, window)");
  });
});
