import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSync } from "vite";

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

type Node = { type: string; [key: string]: unknown };
function walk(node: unknown, visit: (n: Node) => void): void {
  if (!node || typeof node !== "object" || typeof (node as Node).type !== "string") return;
  visit(node as Node);
  for (const value of Object.values(node as Node)) {
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value === "object") walk(value, visit);
  }
}

/**
 * What a file does, read from its syntax tree (c5 review, round 2: the text could be satisfied by a comment): whether
 * it calls `listShownEvents`/`listShownPimEvents` under any local name, and which of the signals it really listens to.
 */
function readFollow(code: string, file: string) {
  const program = (parseSync as unknown as (f: string, c: string) => { program: unknown })(file, code).program;
  const imported = new Map<string, string>();
  walk(program, (n) => {
    if (n.type !== "ImportSpecifier") return;
    const local = (n.local as { name: string }).name;
    const name = ((n.imported as { name?: string; value?: string }).name ?? (n.imported as { value?: string }).value) as string;
    imported.set(local, name);
  });
  const nameOf = (id: unknown) => {
    const n = id as Node | null;
    return n && n.type === "Identifier" ? imported.get(n.name as string) ?? (n.name as string) : null;
  };
  let calls = false;
  let store = false;
  const events = new Set<string>();
  let phoneTick = false;
  walk(program, (n) => {
    if (n.type !== "CallExpression") return;
    const callee = n.callee as Node;
    const args = (n.arguments as Node[]) ?? [];
    const called = nameOf(callee);
    if (called === "listShownEvents" || called === "listShownPimEvents") calls = true;
    if (called === "usePimTick" || called === "onPimChanged") phoneTick = true;
    if (callee.type === "MemberExpression" && !callee.computed) {
      const prop = (callee.property as { name?: string }).name;
      if (prop === "subscribe" && nameOf(callee.object) === "pendingEventWrites") store = true;
      const first = args[0];
      if (prop === "addEventListener" && first && (first.type === "Literal" || first.type === "StringLiteral") && typeof first.value === "string") events.add(first.value);
    }
  });
  return { calls, store, events, phoneTick };
}

const follows = (file: string, r: ReturnType<typeof readFollow>): boolean =>
  file.startsWith("apps/mobile/") ? r.phoneTick || r.events.has("m-pim-changed") : r.store && r.events.has("plainva-pim-changed");

describe("every surface that lists appointments follows the writes on their way", () => {
  it("names no caller of listShownEvents that does not listen to the store and to a sync", () => {
    const deaf: string[] = [];
    let callers = 0;
    for (const dir of DIRS) {
      for (const path of sources(resolve(ROOT, dir))) {
        const file = relative(ROOT, path).split("\\").join("/");
        if (DEFINITIONS.has(file)) continue;
        const r = readFollow(readFileSync(path, "utf8"), file);
        if (!r.calls) continue;
        callers += 1;
        if (!follows(file, r)) deaf.push(file);
      }
    }
    expect(deaf, "read the range with useShownEventRange, or listen to the writes on their way and to a sync").toEqual([]);
    // The guard sees the callers it guards (the sidebar calendar, the phone's calendar, Today and database).
    expect(callers).toBeGreaterThanOrEqual(4);
  });

  it("is not satisfied by a comment, a wrong event name or a renamed import", () => {
    const desktop = "apps/desktop/src/x.tsx";
    const good = `import { listShownEvents, pendingEventWrites } from "@plainva/ui";
      pendingEventWrites.subscribe(f); window.addEventListener("plainva-pim-changed", f); void listShownEvents(c, 0, 1);`;
    expect(follows(desktop, readFollow(good, desktop))).toBe(true);
    const comment = `import { listShownEvents } from "@plainva/ui";
      // pendingEventWrites.subscribe(f); "plainva-pim-changed"
      window.addEventListener("plainva-pim-chnaged", f); void listShownEvents(c, 0, 1);`;
    expect(follows(desktop, readFollow(comment, desktop))).toBe(false);
    const renamed = `import { listShownEvents as read } from "@plainva/ui"; void read(c, 0, 1);`;
    expect(readFollow(renamed, desktop).calls).toBe(true);
    expect(follows(desktop, readFollow(renamed, desktop))).toBe(false);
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
