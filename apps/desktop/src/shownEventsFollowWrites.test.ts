import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSync } from "vite";
import { follows, readFollow, scanShownEvents } from "../../../scripts/guards/shownEventsFollow.mjs";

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
const read = (code: string, file: string) => readFollow(code, file, parseSync as never);

describe("every surface that lists appointments follows the writes on their way", () => {
  it("names no caller of listShownEvents that does not listen to the store and to a sync", () => {
    const { deaf, callers } = scanShownEvents(ROOT, parseSync as never);
    expect(deaf, "read the range with useShownEventRange, or listen to the writes on their way and to a sync").toEqual([]);
    // The guard sees the callers it guards (the sidebar calendar, the phone's calendar, Today and database).
    expect(callers).toBeGreaterThanOrEqual(4);
  });

  it("is not satisfied by a comment, a wrong event name or a renamed import", () => {
    const desktop = "apps/desktop/src/x.tsx";
    const good = `import { listShownEvents, pendingEventWrites } from "@plainva/ui";
      pendingEventWrites.subscribe(f); window.addEventListener("plainva-pim-changed", f); void listShownEvents(c, 0, 1);`;
    expect(follows(desktop, read(good, desktop))).toBe(true);
    const comment = `import { listShownEvents } from "@plainva/ui";
      // pendingEventWrites.subscribe(f); "plainva-pim-changed"
      window.addEventListener("plainva-pim-chnaged", f); void listShownEvents(c, 0, 1);`;
    expect(follows(desktop, read(comment, desktop))).toBe(false);
    const renamed = `import { listShownEvents as read } from "@plainva/ui"; void read(c, 0, 1);`;
    expect(read(renamed, desktop).calls).toBe(true);
    expect(follows(desktop, read(renamed, desktop))).toBe(false);
  });


  it("sees a call through a namespace import, and a listener on the wrong target hears nothing (round 3, H-8)", () => {
    const desktop = "apps/desktop/src/x.tsx";
    const namespace = `import * as ui from "@plainva/ui"; void ui.listShownEvents(c, 0, 1);`;
    expect(read(namespace, desktop).calls).toBe(true);
    expect(follows(desktop, read(namespace, desktop))).toBe(false);
    const wrongTarget = `import { listShownEvents, pendingEventWrites } from "@plainva/ui";
      pendingEventWrites.subscribe(f); document.addEventListener("plainva-pim-changed", f); void listShownEvents(c, 0, 1);`;
    expect(follows(desktop, read(wrongTarget, desktop))).toBe(false);
    const phone = "apps/mobile/src/x.tsx";
    expect(follows(phone, read(`import { listShownPimEvents } from "./p"; document.addEventListener("m-pim-changed", f); void listShownPimEvents();`, phone))).toBe(false);
    expect(follows(phone, read(`import { listShownPimEvents } from "./p"; window.addEventListener("m-pim-changed", f); void listShownPimEvents();`, phone))).toBe(true);
    // The guard's limit, named: a computed member spelled from pieces is not read (the file never names the reader).
    expect(read(`import * as ui from "@plainva/ui"; void ui["listShown" + "Events"](c, 0, 1);`, desktop).calls).toBe(false);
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
