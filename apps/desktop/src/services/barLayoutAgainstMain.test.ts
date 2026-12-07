// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import * as head from "@plainva/ui";
import * as main from "./__fixtures__/barLayoutMain.reference";

/**
 * The rail across devices and versions, measured against main (c5 review, round 3, rule 2). What this device last
 * saw of the rail is always its last state here — every way that changes it here (save, reset, start, import) notes
 * it — so an older device's rewrite is merged against what the user last had. Each device has its own local store;
 * the vault's rail is shared through the settings sync. An older device writes the rail back as its sanitize does:
 * the ids it does not know dropped, nothing appended, the number of visible areas kept.
 *
 * Measured, after every older write and the sync that brings it:
 *  - the branch shows exactly what it showed before (the older device's user changed nothing);
 *  - no area visible before is gone where main keeps it, and no order main holds is turned around.
 * As a matrix (a user change AFTER the last adoption, with and without a restart, against a device before 0.9.0
 * and one on 0.9.0) and as 2 000 random sequences of user changes, older writes, syncs and starts.
 */

type Rail = { order: string[]; visibleCount: number };
type Impl = Pick<typeof head, "saveBarLayout" | "resetBarLayout" | "loadBarLayout" | "adoptNewBarAreas" | "migrateLegacyBarLayouts" | "barLayoutKey">;
const VAULT = "C:/vaults/wiki";
const PRE_090 = ["ai", "today"];
const V090 = ["today"];
const NINE = ["new", "open", "palette", "journal", "tasks", "calendar", "mail", "graph", "comments", "newFolder", "newBase", "daily"];

let storeValues: Record<string, unknown> = {};
beforeEach(() => {
  storeValues = {};
  head.setPlatformServices({
    loadSettings: () =>
      Promise.resolve({
        get: <T,>(key: string) => Promise.resolve(structuredClone(storeValues[key]) as T | undefined),
        set: async (key: string, value: unknown) => { storeValues[key] = structuredClone(value); },
        delete: async (key: string) => { delete storeValues[key]; return true; },
        keys: () => Promise.resolve(Object.keys(storeValues)),
        save: () => Promise.resolve(),
      }),
    credentials: { readSecret: () => Promise.resolve(null), writeSecret: () => Promise.resolve(), removeSecret: () => Promise.resolve() },
    openExternal: () => Promise.resolve(),
  } as never);
});

/** One device of one version: its own store; the rail under the vault key travels through `shared`. */
class Device {
  local: Record<string, unknown> = {};
  constructor(readonly impl: Impl) {}
  private get key() { return this.impl.barLayoutKey("ribbon", VAULT); }
  async run<T>(shared: { rail: Rail | undefined }, fn: () => Promise<T>): Promise<T> {
    storeValues = structuredClone(this.local);
    if (shared.rail) storeValues[this.key] = structuredClone(shared.rail);
    const result = await fn();
    const { [this.key]: rail, ...rest } = storeValues;
    this.local = rest;
    shared.rail = rail as Rail | undefined;
    return result;
  }
  start(s: { rail: Rail | undefined }) { return this.run(s, () => this.impl.migrateLegacyBarLayouts(VAULT)); }
  synced(s: { rail: Rail | undefined }) { return this.run(s, () => this.impl.adoptNewBarAreas(VAULT)); }
  shown(s: { rail: Rail | undefined }) { return this.run(s, () => this.impl.loadBarLayout("ribbon", VAULT)); }
  arrange(s: { rail: Rail | undefined }, change: Change) {
    return this.run(s, async () => {
      if (change.kind === "reset") return this.impl.resetBarLayout("ribbon", VAULT);
      const cur = await this.impl.loadBarLayout("ribbon", VAULT);
      const next = apply(change, { order: [...cur.order], visibleCount: cur.visibleCount });
      if (next) await this.impl.saveBarLayout("ribbon", VAULT, next);
    });
  }
}

type Change = { kind: "hide" | "show"; id: string } | { kind: "move"; id: string; to: number } | { kind: "reset" };
function apply(change: Change, r: Rail): Rail | null {
  if (change.kind === "reset") return null;
  const at = r.order.indexOf(change.id);
  if (at < 0) return null;
  const order = r.order.filter((x) => x !== change.id);
  if (change.kind === "hide") {
    if (at >= r.visibleCount) return null;
    order.splice(r.visibleCount - 1, 0, change.id); // first behind the line
    return { order, visibleCount: r.visibleCount - 1 };
  }
  if (change.kind === "show") {
    if (at < r.visibleCount) return null;
    order.splice(r.visibleCount, 0, change.id); // last of the visible ones
    return { order, visibleCount: r.visibleCount + 1 };
  }
  if (change.kind !== "move" || at >= r.visibleCount) return null;
  const to = Math.min(change.to, r.visibleCount - 1);
  order.splice(to, 0, change.id);
  return { order, visibleCount: r.visibleCount };
}

/** An older version writes the rail back: the ids it does not know dropped, the number of visible areas kept. */
function olderWrites(shared: { rail: Rail | undefined }, drop: readonly string[]) {
  if (!shared.rail) return; // nothing stored for the vault: the older device has nothing of this vault's to write back
  shared.rail = { order: shared.rail.order.filter((id) => !drop.includes(id)), visibleCount: shared.rail.visibleCount };
}

const visible = (r: Rail) => r.order.slice(0, r.visibleCount);
/** Areas both versions know: main never knew "today". */
const common = (ids: string[]) => ids.filter((id) => id !== "today");
function lostOf(before: Rail, after: Rail) {
  const va = visible(after);
  return common(visible(before)).filter((id) => !va.includes(id));
}
function orderHolds(before: Rail, after: Rail) {
  const vb = common(visible(before));
  const va = common(visible(after));
  return JSON.stringify(vb.filter((x) => va.includes(x))) === JSON.stringify(va.filter((x) => vb.includes(x)));
}

/** One sequence on both versions, side by side; returns the measure after every older write + sync. */
type Step = { kind: "change"; change: Change } | { kind: "older"; drop: readonly string[] } | { kind: "sync" } | { kind: "start" };
async function play(steps: Step[]) {
  const sides = [
    { name: "branch", dev: new Device(head), sh: { rail: { order: [...NINE], visibleCount: 9 } as Rail | undefined }, before: null as Rail | null },
    { name: "main", dev: new Device(main as unknown as Impl), sh: { rail: { order: [...NINE], visibleCount: 9 } as Rail | undefined }, before: null as Rail | null },
  ];
  const findings: string[] = [];
  for (const side of sides) await side.dev.start(side.sh);
  for (const [i, step] of steps.entries()) {
    const results: { name: string; before: Rail; after: Rail }[] = [];
    for (const side of sides) {
      if (step.kind === "change") await side.dev.arrange(side.sh, step.change);
      else if (step.kind === "start") await side.dev.start(side.sh);
      else if (step.kind === "older") {
        side.before ??= await side.dev.shown(side.sh);
        olderWrites(side.sh, step.drop);
      } else {
        await side.dev.synced(side.sh);
        if (side.before) results.push({ name: side.name, before: side.before, after: await side.dev.shown(side.sh) });
        side.before = null;
      }
    }
    if (results.length !== 2) continue;
    const [b, m] = [results[0]!, results[1]!];
    const label = `step ${i} of ${JSON.stringify(steps)}`;
    if (JSON.stringify(visible(b.after)) !== JSON.stringify(visible(b.before))) findings.push(`${label}: branch shows ${JSON.stringify(visible(b.after))}, showed ${JSON.stringify(visible(b.before))}`);
    const lostHere = lostOf(b.before, b.after).filter((id) => !lostOf(m.before, m.after).includes(id));
    if (lostHere.length) findings.push(`${label}: branch lost ${lostHere} where main keeps it`);
    if (orderHolds(m.before, m.after) && !orderHolds(b.before, b.after)) findings.push(`${label}: branch turned an order main holds`);
  }
  return findings;
}

describe("the rail after a change of the user's since the last adoption, against an older device", () => {
  const CHANGES: Change[] = [];
  for (const id of ["ai", "today", "comments"]) CHANGES.push({ kind: "hide", id }, { kind: "move", id, to: 0 });
  CHANGES.push({ kind: "move", id: "mail", to: 0 });
  // Shown again after it was hidden (two changes in a row, the second is the one after the last adoption).
  const SHOW_AGAIN = ["ai", "today", "comments"];
  const OLDER = [["before 0.9.0", PRE_090], ["on 0.9.0", V090]] as const;

  for (const [olderName, drop] of OLDER) {
    for (const restart of [false, true]) {
      for (const change of CHANGES) {
        it(`${change.kind} ${"id" in change ? change.id : ""}, ${restart ? "a restart" : "no restart"}, then a device ${olderName} writes`, async () => {
          const steps: Step[] = [{ kind: "change", change }, ...(restart ? [{ kind: "start" } as Step] : []), { kind: "older", drop }, { kind: "sync" }];
          expect(await play(steps)).toEqual([]);
        });
      }
      for (const id of SHOW_AGAIN) {
        it(`show ${id} again, ${restart ? "a restart" : "no restart"}, then a device ${olderName} writes`, async () => {
          const steps: Step[] = [{ kind: "change", change: { kind: "hide", id } }, { kind: "start" }, { kind: "change", change: { kind: "show", id } }, ...(restart ? [{ kind: "start" } as Step] : []), { kind: "older", drop }, { kind: "sync" }];
          expect(await play(steps)).toEqual([]);
        });
      }
      it(`reset after a change, ${restart ? "a restart" : "no restart"}, then a device ${olderName} writes`, async () => {
        const steps: Step[] = [{ kind: "change", change: { kind: "hide", id: "ai" } }, { kind: "start" }, { kind: "change", change: { kind: "reset" } }, ...(restart ? [{ kind: "start" } as Step] : []), { kind: "change", change: { kind: "move", id: "graph", to: 1 } }, { kind: "older", drop }, { kind: "sync" }];
        expect(await play(steps)).toEqual([]);
      });
    }
  }
});

describe("a reset is what this device saw last, too (c5 review, round 3, rule 2)", () => {
  it("after a reset, an older device's own arrangement brings back what the default showed here, not the arrangement before", async () => {
    const dev = new Device(head);
    const sh = { rail: { order: [...NINE], visibleCount: 9 } as Rail | undefined };
    await dev.start(sh);
    await dev.arrange(sh, { kind: "hide", id: "ai" });
    await dev.arrange(sh, { kind: "hide", id: "today" });
    await dev.arrange(sh, { kind: "reset" });
    const shown = await dev.shown(sh);
    expect(visible(shown)).toEqual(expect.arrayContaining(["ai", "today"]));
    // A device before 0.9.0 arranges the vault's rail from what it shows: without the ids it does not know, mail first.
    const order = shown.order.filter((id) => !PRE_090.includes(id));
    sh.rail = { order: ["mail", ...order.filter((id) => id !== "mail")], visibleCount: shown.visibleCount };
    await dev.synced(sh);
    const after = await dev.shown(sh);
    expect(visible(after)).toEqual(expect.arrayContaining(["ai", "today"]));
    expect(visible(after)[0]).toBe("mail");
  });
});

describe("2 000 random sequences of user changes, older writes, syncs and starts", () => {
  it("never shows the branch anything else after an older write, never worse than main", async () => {
    let seed = 20261202;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const IDS = ["ai", "today", "comments", "mail", "palette", "newFolder", "journal", "graph"];
    const findings: string[] = [];
    for (let n = 0; n < 2000 && findings.length < 5; n++) {
      const steps: Step[] = [];
      const length = 2 + Math.floor(rnd() * 7);
      for (let k = 0; k < length; k++) {
        const r = rnd();
        if (r < 0.45) {
          const kind = pick(["hide", "show", "move", "move", "hide", "reset"] as const);
          steps.push({ kind: "change", change: kind === "reset" ? { kind } : kind === "move" ? { kind, id: pick(IDS), to: Math.floor(rnd() * 10) } : { kind, id: pick(IDS) } });
        } else if (r < 0.7) steps.push({ kind: "older", drop: pick([PRE_090, V090]) }, { kind: "sync" });
        else if (r < 0.85) steps.push({ kind: "start" });
        else steps.push({ kind: "sync" });
      }
      findings.push(...(await play(steps)));
    }
    expect(findings).toEqual([]);
  });
});
