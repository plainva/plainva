import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The bridge meter against the real bridge of both platforms.
 *
 * `bridgeMeter.ts` wraps `window.Capacitor.toNative(pluginName, methodName,
 * options, storedCallback)` and the `resolve`/`callback` it is handed - a
 * contract with `native-bridge.js` of `@capacitor/ios` and
 * `@capacitor/android`, not with a published API. Capacitor 8.7 changed how
 * answers come back (callback ids as JSON string literals on iOS); a change of
 * the signature or of who reads the stored callbacks would leave every plugin
 * call hanging or unmeasured. So the installed bridge is loaded into a fake
 * window of each platform, the real meter is installed on it, and calls go out
 * and come back the way the native side answers them.
 */

const store = vi.hoisted(() => ({ values: new Map<string, unknown>() }));
vi.mock("./diagnosticsStore", () => ({
  readDiagnosticsRecord: async (name: string) => store.values.get(name),
  writeDiagnosticsRecord: async (name: string, value: unknown) => { store.values.set(name, JSON.parse(JSON.stringify(value))); },
}));

const { bridgePeaks, installBridgeMeter, resetBridgeMeterForTests } = await import("./bridgeMeter");

const MOBILE = join(__dirname, "..", "..");
const BRIDGES = {
  ios: join(MOBILE, "node_modules", "@capacitor", "ios", "Capacitor", "Capacitor", "assets", "native-bridge.js"),
  android: join(MOBILE, "node_modules", "@capacitor", "android", "capacitor", "src", "main", "assets", "native-bridge.js"),
} as const;

interface Posted {
  callbackId: string;
  pluginId: string;
  methodName: string;
  options: Record<string, unknown>;
}

interface Bridge {
  nativePromise: (plugin: string, method: string, options: unknown) => Promise<Record<string, unknown>>;
  nativeCallback: (plugin: string, method: string, options: unknown, callback: (data: Record<string, unknown>) => void) => string;
  toNative: unknown;
}

/** A window of the platform with the installed bridge loaded; what it posts to the native side is collected. */
function loadBridge(platform: keyof typeof BRIDGES) {
  const posted: Posted[] = [];
  const quiet = () => {};
  const win: Record<string, unknown> = {
    console: { log: quiet, warn: quiet, error: quiet, info: quiet, debug: quiet, groupCollapsed: quiet, groupEnd: quiet, dir: quiet, trace: quiet },
    Document: function Document() {},
    HTMLDocument: function HTMLDocument() {},
    fetch: async () => { throw new Error("no fetch"); },
    XMLHttpRequest: Object.assign(function XMLHttpRequest() {}, { prototype: { open: quiet, send: quiet, setRequestHeader: quiet } }),
    document: {},
    navigator: { userAgent: "contract-test" },
  };
  if (platform === "ios") win.webkit = { messageHandlers: { bridge: { postMessage: (data: unknown) => posted.push(JSON.parse(JSON.stringify(data)) as Posted) } } };
  else win.androidBridge = { postMessage: (text: string) => posted.push(JSON.parse(text) as Posted) };
  win.window = win;
  const context = vm.createContext(win);
  vm.runInContext(readFileSync(BRIDGES[platform], "utf8"), context);
  const cap = win.Capacitor as Bridge;
  /** What the native side sends back: the reply form of the installed version (ids as string literals). */
  const answer = (message: Posted, reply: Record<string, unknown>) => {
    const literal = (value: string) => JSON.stringify(value);
    vm.runInContext(
      `window.Capacitor.fromNative({ callbackId: ${literal(message.callbackId)}, pluginId: ${literal(message.pluginId)}, methodName: ${literal(message.methodName)}, ${Object.entries(reply).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ")} })`,
      context,
    );
  };
  return { cap, posted, answer };
}

const BIG = "x".repeat(70 * 1024);

function last(posted: Posted[]): Posted {
  const message = posted[posted.length - 1];
  if (!message) throw new Error("the bridge posted nothing");
  return message;
}

beforeEach(() => {
  vi.useFakeTimers();
  store.values.clear();
  resetBridgeMeterForTests();
});

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.useRealTimers();
});

describe.each(["ios", "android"] as const)("bridge meter on the %s bridge", (platform) => {
  function installed() {
    const bridge = loadBridge(platform);
    expect(typeof bridge.cap.toNative).toBe("function");
    (globalThis as { Capacitor?: unknown }).Capacitor = bridge.cap;
    installBridgeMeter();
    return bridge;
  }

  it("a promise call goes out unchanged, resolves through the meter, and its large answer is measured", async () => {
    const { cap, posted, answer } = installed();
    const pending = cap.nativePromise("WebDavHttp", "request", { url: "x" });
    const message = last(posted);
    expect(message.pluginId).toBe("WebDavHttp");
    expect(message.methodName).toBe("request");
    expect(message.options).toEqual({ url: "x" });
    expect(typeof message.callbackId).toBe("string");
    answer(message, { save: false, success: true, data: { status: 207, body: BIG } });
    expect((await pending).status).toBe(207);
    const peaks = bridgePeaks()[0].peaks;
    expect(peaks.some((peak) => peak.call === "WebDavHttp.request" && peak.direction === "in" && peak.size >= BIG.length)).toBe(true);
  });

  it("a large call is measured on the way out", async () => {
    const { cap, posted, answer } = installed();
    const pending = cap.nativePromise("AtomicFile", "write", { text: BIG });
    answer(last(posted), { save: false, success: true, data: {} });
    await pending;
    expect(bridgePeaks()[0].peaks.some((peak) => peak.call === "AtomicFile.write" && peak.direction === "out")).toBe(true);
  });

  it("a rejected call keeps its code and message", async () => {
    const { cap, posted, answer } = installed();
    const pending = cap.nativePromise("AtomicFile", "write", {});
    answer(last(posted), { success: false, error: { message: "nope", code: "E1" } });
    await expect(pending).rejects.toMatchObject({ code: "E1", message: "nope" });
  });

  it("a kept callback fires every time through the meter", () => {
    const { cap, posted, answer } = installed();
    const got: Array<Record<string, unknown>> = [];
    const id = cap.nativeCallback("MailNet", "watch", {}, (data) => got.push(data));
    expect(typeof id).toBe("string");
    const message = last(posted);
    answer(message, { save: true, success: true, data: { n: 1 } });
    answer(message, { save: true, success: true, data: { n: 2, body: BIG } });
    expect(got.map((data) => data.n)).toEqual([1, 2]);
    expect(bridgePeaks()[0].peaks.some((peak) => peak.call === "MailNet.watch" && peak.direction === "in")).toBe(true);
  });
});
