// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The page side of retiring a window on macOS (finding 2026-12-19,
 * `src-tauri/src/window_retire.rs`): the capture's opener really asks the
 * backend, and the central window's handler for an auxiliary window hides it
 * through the backend instead of destroying it, and tells the backend that it
 * handles that window's close.
 */

type CloseEvent = { preventDefault(): void };
type CloseHandler = (event: CloseEvent) => void | Promise<void>;

const ipc = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: unknown }>,
  answer: (_cmd: string): unknown => undefined,
}));
const os = vi.hoisted(() => ({ handlers: new Map<string, CloseHandler>(), destroyed: [] as string[], mac: true }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: unknown) => {
    ipc.calls.push({ cmd, args });
    return ipc.answer(cmd);
  },
}));
vi.mock("../components/WindowControls", () => ({ detectMac: () => os.mac }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class {
    label: string;
    constructor(label: string) {
      this.label = label;
    }
    async onCloseRequested(handler: CloseHandler) {
      os.handlers.set(this.label, handler);
      return () => {};
    }
    async destroy() {
      os.destroyed.push(this.label);
    }
    async unminimize() {}
    async show() {}
    async setFocus() {}
    static async getByLabel() {
      return null;
    }
  },
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ async unminimize() {}, async setFocus() {} }),
  availableMonitors: async () => [],
}));
vi.mock("./settingsStore", () => ({
  getSettingsStore: async () => ({ get: async () => undefined, set: async () => {}, save: async () => {} }),
}));

import { CAPTURE_WINDOW_LABEL, tauriCaptureWindowApi } from "./quickCapture";
import { openAuxWindow, resetWindowRegistryForTest } from "./windowManager";

async function openOne(): Promise<{ label: string; close(): Promise<{ prevented: boolean }> }> {
  await openAuxWindow({ role: "aux", vaultPath: "/v", content: "a.md" });
  await vi.waitFor(() => expect(os.handlers.size).toBe(1));
  const [label, handler] = [...os.handlers.entries()][0];
  return {
    label,
    async close() {
      let prevented = false;
      await handler({ preventDefault: () => (prevented = true) });
      return { prevented };
    },
  };
}

beforeEach(() => {
  ipc.calls.length = 0;
  ipc.answer = () => undefined;
  os.handlers.clear();
  os.destroyed.length = 0;
  os.mac = true;
  resetWindowRegistryForTest();
});

describe("the capture's opener", () => {
  it("asks the backend whether the capture window waits to go", async () => {
    ipc.answer = (cmd) => cmd === "window_retiring";
    expect(await tauriCaptureWindowApi.retiring?.(CAPTURE_WINDOW_LABEL)).toBe(true);
    expect(ipc.calls).toEqual([{ cmd: "window_retiring", args: { label: CAPTURE_WINDOW_LABEL } }]);
    ipc.answer = () => false;
    expect(await tauriCaptureWindowApi.retiring?.(CAPTURE_WINDOW_LABEL)).toBe(false);
  });
});

describe("an auxiliary window on macOS", () => {
  it("is hidden through the backend, not destroyed by the page", async () => {
    const win = await openOne();
    const { prevented } = await win.close();
    expect(prevented).toBe(true);
    expect(ipc.calls).toContainEqual({ cmd: "window_retire", args: { label: win.label } });
    expect(os.destroyed).toEqual([]);
  });

  it("is destroyed at once when the backend cannot take it", async () => {
    ipc.answer = (cmd) => {
      if (cmd === "window_retire") throw new Error("no backend");
      return undefined;
    };
    const win = await openOne();
    await win.close();
    expect(os.destroyed).toEqual([win.label]);
  });

  it("tells the backend that its close is handled here, once the handler is in place", async () => {
    const win = await openOne();
    await vi.waitFor(() => expect(ipc.calls).toContainEqual({ cmd: "window_closed_by_page", args: { label: win.label } }));
  });
});

describe("an auxiliary window elsewhere", () => {
  it("closes as before: nothing prevented, nothing retired", async () => {
    os.mac = false;
    const win = await openOne();
    const { prevented } = await win.close();
    expect(prevented).toBe(false);
    expect(ipc.calls.map((c) => c.cmd)).not.toContain("window_retire");
  });
});
