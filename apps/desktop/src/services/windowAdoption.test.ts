// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * The central page reloaded while auxiliary windows lived on (review of
 * 2026-12-20, F10): the new page adopts them through the same core as a
 * fresh window — one close handler each, the claim after it, a silent window
 * counted as holding work until it answers — and restores no living one a
 * second time.
 */

const events: string[] = [];
/** Close handlers per label, in the order they were registered. */
const handlers = new Map<string, Array<(event: { preventDefault(): void }) => Promise<void> | void>>();
/** The windows the backend lists. */
let living: string[] = [];
const retiring = new Set<string>();
const created: string[] = [];
let retiringGate: Promise<void> | null = null;
/** Called when the adoption asks the backend whether a window retires (it has looked at the registry then). */
let onRetiringAsked: (() => void) | null = null;
let mac = false;

function fakeWindow(label: string) {
  return {
    label,
    async onCloseRequested(handler: (event: { preventDefault(): void }) => Promise<void> | void) {
      const list = handlers.get(label) ?? [];
      list.push(handler);
      handlers.set(label, list);
      events.push(`handler ${label}`);
      return () => {};
    },
    async destroy() {
      events.push(`destroy ${label}`);
    },
    async unminimize() {},
    async show() {},
    async setFocus() {
      events.push(`forward ${label}`);
    },
    async outerPosition() {
      return { x: 10, y: 20 };
    },
    async outerSize() {
      return { width: 800, height: 600 };
    },
    async isAlwaysOnTop() {
      return label === "aux-3";
    },
  };
}

vi.mock("@tauri-apps/api/webviewWindow", () => {
  class WebviewWindow {
    label: string;
    constructor(label: string) {
      this.label = label;
      created.push(label);
      living.push(label);
      Object.assign(this, fakeWindow(label));
    }
    static async getByLabel(label: string) {
      return living.includes(label) ? fakeWindow(label) : null;
    }
  }
  return {
    WebviewWindow,
    getAllWebviewWindows: async () => living.map((label) => fakeWindow(label)),
  };
});

vi.mock("@tauri-apps/api/window", () => ({ availableMonitors: async () => [] }));

vi.mock("./windowRetire", () => ({
  retireWindow: async (label: string) => {
    events.push(`retire ${label}`);
  },
  windowClosedByPage: async (label: string) => {
    events.push(`claim ${label}`);
  },
  windowRetiring: async (label: string) => {
    onRetiringAsked?.();
    if (retiringGate) await retiringGate;
    return retiring.has(label);
  },
}));

vi.mock("../components/WindowControls", () => ({ detectMac: () => mac }));

const broadcasts: Array<{ channel: string; payload: unknown }> = [];
vi.mock("./windowBus", () => ({
  getWindowBus: async () => ({
    broadcast: async (channel: string, payload: unknown) => {
      broadcasts.push({ channel, payload });
    },
  }),
}));

const flushed: string[][] = [];
const draftWindows = new Set<string>();
vi.mock("./windowDraftFlush", () => ({
  flushWindowDrafts: async (labels: string[]) => {
    flushed.push(labels.filter((l) => draftWindows.has(l)));
    return true;
  },
  forgetDraftWindow: (label: string) => {
    draftWindows.delete(label);
  },
  noteDraftWindow: (label: string) => {
    draftWindows.add(label);
  },
}));

const released: string[] = [];
vi.mock("./vaultRuntimes", () => ({
  heldVaults: () => [],
  releaseHolder: (label: string) => {
    released.push(label);
  },
}));

vi.mock("./settingsStore", () => ({
  getSettingsStore: async () => ({ get: async () => true, set: async () => {}, save: async () => {} }),
}));

import {
  adoptLiveAuxWindows,
  announceOwnerReady,
  CLOSE_ANSWER_TIMEOUT_MS,
  listAuxWindows,
  noteAdoptedWindow,
  noteWindowCloseHold,
  noteWindowVault,
  openAuxWindow,
  readPersistedWindows,
  resetWindowRegistryForTest,
  restoreAuxWindows,
} from "./windowManager";

const VAULT = "/vault";

/** Closes a window as the OS asks for it; says whether the close was held. */
async function close(label: string): Promise<boolean> {
  const list = handlers.get(label) ?? [];
  expect(list, `one close handler for ${label}`).toHaveLength(1);
  let prevented = false;
  await list[0]({
    preventDefault() {
      prevented = true;
    },
  });
  return prevented;
}

beforeEach(() => {
  resetWindowRegistryForTest();
  events.length = 0;
  handlers.clear();
  living = ["main", "capture-main"];
  retiring.clear();
  created.length = 0;
  retiringGate = null;
  onRetiringAsked = null;
  mac = false;
  broadcasts.length = 0;
  flushed.length = 0;
  draftWindows.clear();
  released.length = 0;
  window.localStorage.clear();
  globalThis.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("adopting the windows an earlier central page opened (F10)", () => {
  it("takes in every living auxiliary window, once, with one close handler and the claim after it", async () => {
    mac = true;
    living.push("aux-2", "compose-4", "full-3");
    const adopted = await adoptLiveAuxWindows();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(adopted.map((w) => [w.label, w.role])).toEqual([
      ["aux-2", "aux"],
      ["compose-4", "compose"],
      ["full-3", "full"],
    ]);
    expect(listAuxWindows().map((w) => w.label).sort()).toEqual(["aux-2", "compose-4", "full-3"]);
    for (const label of ["aux-2", "compose-4", "full-3"]) {
      expect(handlers.get(label), label).toHaveLength(1);
      expect(events.indexOf(`claim ${label}`), `the claim on ${label} comes after its handler`).toBeGreaterThan(
        events.indexOf(`handler ${label}`),
      );
    }
    // A second call is the same adoption, not a second handler.
    await adoptLiveAuxWindows();
    for (const label of ["aux-2", "compose-4", "full-3"]) expect(handlers.get(label)).toHaveLength(1);
    expect(created, "adopting opens nothing").toEqual([]);
  });

  it("leaves a window that is retiring alone", async () => {
    living.push("aux-2", "aux-5");
    retiring.add("aux-5");
    await adoptLiveAuxWindows();
    expect(listAuxWindows().map((w) => w.label)).toEqual(["aux-2"]);
    expect(handlers.has("aux-5")).toBe(false);
  });

  it("counts a silent window as holding work: its close asks first and goes after the wait", async () => {
    living.push("aux-2");
    await adoptLiveAuxWindows();
    vi.useFakeTimers();
    const closing = close("aux-2");
    await vi.advanceTimersByTimeAsync(0);
    expect(broadcasts).toContainEqual({ channel: "close-requested", payload: { label: "aux-2" } });
    await vi.advanceTimersByTimeAsync(CLOSE_ANSWER_TIMEOUT_MS);
    expect(await closing, "a window that never answers is not held open").toBe(false);
    expect(flushed, "what it buffered is asked for before it goes").toEqual([["aux-2"]]);
    expect(released).toEqual(["aux-2"]);
    expect(listAuxWindows()).toEqual([]);
  });

  it("holds the close of an adopted window that says it holds work", async () => {
    living.push("compose-4");
    await adoptLiveAuxWindows();
    const closing = close("compose-4");
    await new Promise((resolve) => setTimeout(resolve, 0));
    noteWindowCloseHold("compose-4", true);
    expect(await closing).toBe(true);
    expect(events).toContain("forward compose-4");
    expect(listAuxWindows().map((w) => w.label)).toEqual(["compose-4"]);
  });

  it("closes an adopted window at once once it said it holds nothing", async () => {
    living.push("aux-2");
    await adoptLiveAuxWindows();
    noteWindowCloseHold("aux-2", false);
    expect(await close("aux-2")).toBe(false);
    expect(broadcasts.filter((b) => b.channel === "close-requested")).toEqual([]);
  });

  it("retires an adopted window on macOS the way it retires a fresh one", async () => {
    mac = true;
    living.push("aux-2");
    await adoptLiveAuxWindows();
    noteWindowCloseHold("aux-2", false);
    expect(await close("aux-2")).toBe(true);
    expect(events).toContain("retire aux-2");
  });

  it("restores no window that lives on under its saved label", async () => {
    window.localStorage.clear();
    await openAuxWindow({ role: "aux", vaultPath: VAULT, content: "Kept.md", label: "aux-7" });
    expect(readPersistedWindows(VAULT).map((w) => w.label)).toEqual(["aux-7"]);
    // The reload: a new registry, the window still there.
    resetWindowRegistryForTest();
    handlers.clear();
    created.length = 0;
    const restored = await restoreAuxWindows(VAULT);
    expect(restored).toEqual([]);
    expect(created, "the living window is adopted, not opened again").toEqual([]);
    expect(handlers.get("aux-7")).toHaveLength(1);
  });

  it("names no fresh window like an adopted one", async () => {
    living.push("aux-9");
    await adoptLiveAuxWindows();
    const fresh = await openAuxWindow({ role: "aux", vaultPath: VAULT, content: "New.md" });
    expect(Number(fresh.label.split("-")[1])).toBeGreaterThan(9);
  });

  it("takes no window twice that this page opened while the adoption looked (concurrency)", async () => {
    let open!: () => void;
    retiringGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const asked = new Promise<void>((resolve) => {
      onRetiringAsked = resolve;
    });
    living.push("aux-2");
    const adopting = adoptLiveAuxWindows();
    expect(adoptLiveAuxWindows(), "a caller meanwhile waits for the same adoption").toBe(adopting);
    // The adoption has looked at the registry and waits on the backend; this
    // page opens a window under the listed label meanwhile.
    await asked;
    await openAuxWindow({ role: "aux", vaultPath: VAULT, content: "Opened.md", label: "aux-2" });
    open();
    const adopted = await adopting;
    expect(adopted).toEqual([]);
    expect(handlers.get("aux-2"), "one close path, not two").toHaveLength(1);
    expect(listAuxWindows().find((w) => w.label === "aux-2")?.content).toBe("Opened.md");
  });

  it("learns an adopted window's vault from the window and keeps a later switch", async () => {
    living.push("aux-2", "aux-3");
    await adoptLiveAuxWindows();
    expect(readPersistedWindows(VAULT), "no list before the window said which vault").toEqual([]);
    expect(window.localStorage.length, "and no list for an empty vault either").toBe(0);
    noteAdoptedWindow("aux-2", VAULT);
    expect(readPersistedWindows(VAULT).map((w) => [w.label, w.bounds])).toEqual([["aux-2", { x: 10, y: 20, width: 800, height: 600 }]]);
    // aux-3 switched vaults before the reload: its hold-vault came first and knows better.
    noteWindowVault("aux-3", "/other");
    noteAdoptedWindow("aux-3", VAULT);
    expect(listAuxWindows().find((w) => w.label === "aux-3")).toMatchObject({ vaultPath: "/other", alwaysOnTop: true });
  });

  it("tells the windows once the page handles them", async () => {
    await announceOwnerReady();
    expect(broadcasts).toEqual([{ channel: "owner-ready", payload: {} }]);
  });
});
