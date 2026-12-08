// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The entries of Today's capture line kept outside the line until they are written (follow-up review of the day
 * stream, FA): a failed one comes back to the window of its vault, and what a run of the app left behind comes back at
 * the next start, in the central window only.
 */
const KEY = "plainva:captures-on-the-way";
afterEach(() => {
  localStorage.removeItem(KEY);
  vi.resetModules();
});
const load = () => import("./capturesOnTheWay");
const entry = (vaultPath: string, text: string) => ({ vaultPath, dayKey: "2026-11-11", text, task: false, at: Date.now() });

describe("capturesOnTheWay", () => {
  it("keeps an entry until it is settled, and hands a returned one to its vault's window only", async () => {
    expect.hasAssertions();
    const ways = await load();
    const heard: string[] = [];
    const off = ways.onReturnedOnTheWay((e) => heard.push(`${e.vaultPath}: ${e.text}`));
    const written = ways.keepOnTheWay(entry("/vaults/one", "geschrieben"));
    const failed = ways.keepOnTheWay(entry("/vaults/one", "gescheitert"));
    // On its way: kept, but nothing to show — the line still has it.
    expect(ways.claimOnTheWay("/vaults/one", true)).toEqual([]);
    ways.settleOnTheWay(written);
    ways.returnOnTheWay(failed);
    off();
    expect(heard).toEqual(["/vaults/one: gescheitert"]);
    expect(ways.claimOnTheWay("/vaults/one", false).map((e) => e.text)).toEqual(["gescheitert"]);
    expect(ways.claimOnTheWay("/vaults/two", true)).toEqual([]);
    ways.settleOnTheWay(failed);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("offers at the next start what a run left on its way or returned — in the central window, in its vault", async () => {
    expect.hasAssertions();
    const before = await load();
    before.keepOnTheWay(entry("/vaults/one", "noch unterwegs, als die App ging"));
    before.returnOnTheWay(before.keepOnTheWay(entry("/vaults/one", "gescheitert, nie gezeigt")));
    before.keepOnTheWay(entry("/vaults/two", "anderer Vault"));
    // The app quits and starts again: a new run of the module, the window's storage as it was.
    vi.resetModules();
    await new Promise((r) => setTimeout(r, 2));
    const after = await load();
    expect(after.claimOnTheWay("/vaults/one", true).map((e) => e.text)).toEqual(["noch unterwegs, als die App ging", "gescheitert, nie gezeigt"]);
    // Another window takes no leftovers: they could be the central window's live entries.
    expect(after.claimOnTheWay("/vaults/one", false)).toEqual([]);
    expect(after.claimOnTheWay("/vaults/two", true).map((e) => e.text)).toEqual(["anderer Vault"]);
  });
});
