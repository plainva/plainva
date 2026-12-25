// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * The client half of F10: when the central page says it is ready, this
 * window says what it is and whether it holds work, and every surface that
 * subscribed says its part again.
 */

const requests: Array<{ kind: string; args: unknown }> = [];
let ready: (() => void) | null = null;

vi.mock("./windowBus", () => ({
  getWindowBus: async () => ({
    onBroadcast: async (channel: string, handler: () => void) => {
      if (channel === "owner-ready") ready = handler;
      return () => {};
    },
    request: async (kind: string, args: unknown) => {
      requests.push({ kind, args });
    },
  }),
}));

import { resetWindowParamsForTest } from "./windowContext";
import { answerOwnerReady, onOwnerReady, resetOwnerReadyForTest } from "./ownerReady";
import { holdWindowClose, resetWindowCloseGuardForTest } from "./windowCloseGuard";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  requests.length = 0;
  ready = null;
  resetOwnerReadyForTest();
  resetWindowCloseGuardForTest();
  resetWindowParamsForTest("?win=compose&vault=%2Fvault&label=compose-4");
});

describe("answering a central page that (re)started (F10)", () => {
  it("says which vault the window was opened for, then whether it holds work", async () => {
    const stop = answerOwnerReady();
    await tick();
    const release = holdWindowClose(async () => true);
    await tick();
    requests.length = 0;
    ready?.();
    await tick();
    await tick();
    expect(requests).toEqual([
      { kind: "window-adopt", args: { vaultPath: "/vault" } },
      { kind: "window-close-hold", args: { held: true } },
    ]);
    release();
    stop();
  });

  it("says it holds nothing when nothing is held, so its close needs no question", async () => {
    answerOwnerReady();
    await tick();
    ready?.();
    await tick();
    await tick();
    expect(requests).toContainEqual({ kind: "window-close-hold", args: { held: false } });
  });

  it("runs every subscribed report again, and none that stopped", async () => {
    const said: string[] = [];
    const stopA = onOwnerReady(() => said.push("contents"));
    onOwnerReady(() => said.push("vault"));
    await tick();
    stopA();
    ready?.();
    expect(said).toEqual(["vault"]);
  });

  it("answers nothing in the central window itself", async () => {
    resetWindowParamsForTest("");
    answerOwnerReady();
    await tick();
    expect(ready).toBeNull();
  });
});
