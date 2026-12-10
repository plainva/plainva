// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The entries of Today's capture line kept outside the line until they are written (follow-up reviews of the day
 * stream, FA and nachzug-5): one list per vault, under the draft journal's rules — forgotten with the vault, dropped
 * after seven days —; a failed one comes back to the window of its vault, and what a stopped run left is offered by
 * the central window only, never what a live window still holds.
 */
const ONE = "/vaults/one";
const TWO = "/vaults/two";
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.resetModules();
});
const load = () => import("./capturesOnTheWay");
const entry = (vaultPath: string, text: string, at = Date.now()) => ({ vaultPath, dayKey: "2026-11-11", text, task: false, at });

describe("capturesOnTheWay", () => {
  it("keeps an entry in its vault's list until it is settled, and hands a returned one to its vault's window only", async () => {
    expect.hasAssertions();
    const ways = await load();
    const heard: string[] = [];
    const off = ways.onReturnedOnTheWay((e) => heard.push(`${e.vaultPath}: ${e.text}`));
    const written = ways.keepOnTheWay(entry(ONE, "geschrieben"));
    const failed = ways.keepOnTheWay(entry(ONE, "gescheitert"));
    ways.keepOnTheWay(entry(TWO, "anderer Vault"));
    // One list per vault, under the prefix "Forget this vault" clears.
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(ONE))!)).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(TWO))!)).toHaveLength(1);
    // On its way: kept, but nothing to show — the line still has it.
    expect(ways.claimOnTheWay(ONE, true)).toEqual([]);
    ways.settleOnTheWay(written, ONE);
    ways.returnOnTheWay(failed, ONE);
    off();
    expect(heard).toEqual(["/vaults/one: gescheitert"]);
    expect(ways.claimOnTheWay(ONE, false).map((e) => e.text)).toEqual(["gescheitert"]);
    ways.settleOnTheWay(failed, ONE);
    expect(localStorage.getItem(ways.capturesOnTheWayKey(ONE))).toBeNull();
  });

  it("offers what a stopped run left — on its way or returned — in the central window, never a live window's entries", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 0));
    const before = await load();
    before.keepOnTheWay(entry(ONE, "noch unterwegs, als die App ging"));
    before.returnOnTheWay(before.keepOnTheWay(entry(ONE, "gescheitert, nie gezeigt")), ONE);
    // Another run starts while the first still beats (a second window): it is alive, nothing of it is taken.
    vi.resetModules();
    const after = await load();
    expect(after.claimOnTheWay(ONE, true)).toEqual([]);
    // The first run stopped beating (the app quit, the window closed): the central window takes its entries.
    vi.setSystemTime(new Date(2026, 10, 11, 10, 1));
    after.beatRun();
    expect(after.claimOnTheWay(ONE, true).map((e) => e.text)).toEqual(["noch unterwegs, als die App ging", "gescheitert, nie gezeigt"]);
    // Another window takes no leftovers.
    expect(after.claimOnTheWay(ONE, false)).toEqual([]);
  });

  it("drops what is older than the draft journal keeps a draft (seven days)", async () => {
    expect.hasAssertions();
    const ways = await load();
    const now = Date.now();
    ways.keepOnTheWay(entry(ONE, "alt", now - ways.CAPTURES_RETENTION_MS - 60_000));
    ways.returnOnTheWay(ways.keepOnTheWay(entry(ONE, "frisch", now)), ONE);
    expect(ways.claimOnTheWay(ONE, false).map((e) => e.text)).toEqual(["frisch"]);
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(ONE))!).map((e: { text: string }) => e.text)).toEqual(["frisch"]);
  });

  it("moves the single list of the first version into the vaults' lists and removes it", async () => {
    expect.hasAssertions();
    const old = [
      { id: "old-1", run: "old", vaultPath: ONE, dayKey: "2026-11-11", text: "aus der alten Liste", task: false, at: Date.now(), returned: true },
      { id: "old-2", run: "old", vaultPath: TWO, dayKey: "2026-11-11", text: "auch", task: true, at: Date.now(), returned: false },
    ];
    localStorage.setItem("plainva:captures-on-the-way", JSON.stringify(old));
    const ways = await load();
    expect(ways.claimOnTheWay(ONE, true).map((e) => e.text)).toEqual(["aus der alten Liste"]);
    expect(localStorage.getItem("plainva:captures-on-the-way")).toBeNull();
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(TWO))!).map((e: { text: string }) => e.text)).toEqual(["auch"]);
  });

  it("is cleared by \"Forget this vault\" with the vault's other keys", async () => {
    expect.hasAssertions();
    const ways = await load();
    const { collectPerVaultLocalStorageKeys } = await import("./vaultForget");
    const keys = [ways.capturesOnTheWayKey(ONE), ways.capturesOnTheWayKey(TWO)];
    expect(collectPerVaultLocalStorageKeys(ONE, keys)).toEqual([ways.capturesOnTheWayKey(ONE)]);
  });
});
