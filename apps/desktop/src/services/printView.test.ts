// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { invoke, reportVisible } = vi.hoisted(() => ({ invoke: vi.fn(), reportVisible: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@plainva/ui", () => ({ reportVisible }));

type PrintView = typeof import("./printView");
/** A fresh module per test: a print one test leaves running never reaches the next. */
let view: PrintView;

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

const WIN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

type NativePrint = { ticket: string; end: (completed?: boolean) => void; fail: (error: Error) => void };

/**
 * Where a print's operation is, natively — the four states the native side
 * tells apart (`still_runs` in src-tauri/src/print_native.rs, tested there):
 * it runs with its panel open or while its job renders after the panel has
 * closed; it is over once AppKit answered (the answer lost on the way here)
 * or released the operation without answering.
 */
type NativeState = "panel" | "rendering" | "answered" | "released";
const runs = (state: NativeState) => state === "panel" || state === "rendering";

/**
 * The native side: each `print_webview` is a print that ends when the test
 * says so (the panel stays open until then); `print_in_progress` answers
 * whether the print with the ticket asked about still runs.
 */
function native(running: (ticket: string) => boolean = () => true): { prints: NativePrint[]; asked: string[] } {
  const prints: NativePrint[] = [];
  const asked: string[] = [];
  vi.mocked(invoke).mockImplementation((cmd: string, args?: unknown) => {
    const ticket = String((args as { ticket?: unknown } | undefined)?.ticket);
    if (cmd === "print_in_progress") {
      asked.push(ticket);
      return Promise.resolve(running(ticket));
    }
    return new Promise((resolve, reject) => {
      prints.push({ ticket, end: (completed = true) => resolve({ completed }), fail: reject });
    });
  });
  return { prints, asked };
}

const hosts = () => document.querySelectorAll(".pv-print-host");
const host = () => document.querySelector(".pv-print-host");
const note = (text: string) => {
  const el = document.createElement("div");
  el.textContent = text;
  return el;
};
const calls = (cmd: string) => vi.mocked(invoke).mock.calls.filter(([c]) => c === cmd).length;

describe("printView", () => {
  beforeEach(async () => {
    vi.resetModules();
    view = await import("./printView");
    vi.useFakeTimers();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({ completed: true });
    document.body.replaceChildren();
    window.print = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("detects macOS user agents only", () => {
    expect(view.isMacPlatform(MAC_UA)).toBe(true);
    expect(view.isMacPlatform(WIN_UA)).toBe(false);
    expect(view.isMacPlatform("Mozilla/5.0 (X11; Linux x86_64) WebKitGTK")).toBe(false);
  });

  it("macOS: the note stays in the print host until the print operation has ended, however long the panel is open (#209)", async () => {
    setUserAgent(MAC_UA);
    const { prints } = native();
    const done = view.printElement(note("note body"));

    expect(invoke).toHaveBeenCalledWith("print_webview", { ticket: expect.any(String) });
    expect(window.print).not.toHaveBeenCalled();
    // AppKit draws the job's pages when the person saves — ten minutes later
    // the note is still what prints.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(host()?.textContent).toBe("note body");
    // An afterprint from the engine is not the end of the operation either.
    window.dispatchEvent(new Event("afterprint"));
    expect(host()?.textContent).toBe("note body");

    prints[0]!.end();
    await done;
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the host is a direct child of <body>, beside the app's root — the print styles hide everything else there", async () => {
    setUserAgent(WIN_UA);
    const root = document.createElement("div");
    root.id = "root";
    const reader = note("note body");
    root.appendChild(reader);
    document.body.appendChild(root);
    let parent: Element | null | undefined;
    window.print = vi.fn(() => { parent = host()?.parentElement; });

    await view.printElement(reader);

    expect(parent).toBe(document.body);
    expect(root.querySelector(".pv-print-host")).toBeNull();
    expect(reader.parentElement).toBe(root);
  });

  it("macOS: while the first job renders after its panel closed, a second print starts nothing and leaves the first host (H1)", async () => {
    setUserAgent(MAC_UA);
    const state = new Map<string, NativeState>();
    const { prints, asked } = native((ticket) => runs(state.get(ticket) ?? "panel"));
    const first = view.printElement(note("first"));
    await vi.advanceTimersByTimeAsync(0);
    const ticket = prints[0]!.ticket;
    expect(ticket).toMatch(/^[0-9a-f-]{36}$/);

    state.set(ticket, "rendering");
    let secondDone = false;
    const second = view.printElement(note("second"));
    void second.then(() => { secondDone = true; });
    await vi.advanceTimersByTimeAsync(0);
    // Asked about the first print's own ticket; nothing started, no host touched.
    expect(asked).toEqual([ticket]);
    expect(prints).toHaveLength(1);
    expect(hosts()).toHaveLength(1);
    expect(host()?.textContent).toBe("first");
    expect(secondDone).toBe(false);

    // The second caller hears what the first print ends with.
    prints[0]!.end();
    await first;
    await second;
    expect(secondDone).toBe(true);
    expect(hosts()).toHaveLength(0);
  });

  it.each([["released without an answer", "released"], ["answered, the answer lost", "answered"]] as const)(
    "macOS: a print whose operation was %s is let go: the next print starts with its own ticket",
    async (_name, over) => {
      setUserAgent(MAC_UA);
      const state = new Map<string, NativeState>();
      const { prints, asked } = native((ticket) => runs(state.get(ticket) ?? "panel"));
      const first = view.printElement(note("first"));
      let firstFailed = false;
      void first.catch(() => { firstFailed = true; });
      await vi.advanceTimersByTimeAsync(0);
      const ticket = prints[0]!.ticket;

      state.set(ticket, over);
      const second = view.printElement(note("second"));
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual([ticket]);
      expect(prints).toHaveLength(2);
      expect(prints[1]!.ticket).not.toBe(ticket);
      expect(hosts()).toHaveLength(1);
      expect(host()?.textContent).toBe("second");

      // A late end of the first changes nothing for the second.
      prints[0]!.fail(new Error("the print operation ended without an answer"));
      await vi.advanceTimersByTimeAsync(0);
      expect(firstFailed).toBe(false);
      expect(host()?.textContent).toBe("second");
      prints[1]!.end();
      await second;
      expect(hosts()).toHaveLength(0);
    },
  );

  it("macOS: a second print while the panel is open is that same print: one host, one operation", async () => {
    setUserAgent(MAC_UA);
    const { prints } = native(() => true);
    const first = view.printElement(note("first"));
    const second = view.printElement(note("second"));
    await vi.advanceTimersByTimeAsync(0);

    expect(calls("print_in_progress")).toBe(1);
    expect(calls("print_webview")).toBe(1);
    expect(hosts()).toHaveLength(1);
    expect(host()?.textContent).toBe("first");

    let secondDone = false;
    void second.then(() => { secondDone = true; });
    prints[0]!.end();
    await first;
    await second;
    expect(secondDone).toBe(true);
    expect(host()).toBeNull();
    // Afterwards a print is a new print again, without asking.
    const third = view.printElement(note("third"));
    prints[1]!.end();
    await third;
    expect(calls("print_webview")).toBe(2);
    expect(calls("print_in_progress")).toBe(1);
  });

  it("macOS: when the native side cannot say, the earlier print counts as running", async () => {
    setUserAgent(MAC_UA);
    const prints: NativePrint[] = [];
    vi.mocked(invoke).mockImplementation((cmd: string) => {
      if (cmd === "print_in_progress") return Promise.reject(new Error("no window"));
      return new Promise((resolve, reject) => { prints.push({ ticket: "", end: () => resolve({ completed: true }), fail: reject }); });
    });
    const first = view.printElement(note("first"));
    void view.printElement(note("second"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_webview")).toBe(1);
    expect(host()?.textContent).toBe("first");
    prints[0]!.end();
    await first;
  });

  it("macOS: a print the native side proves over is let go — the next print works, and the late answer changes nothing", async () => {
    setUserAgent(MAC_UA);
    let panelOpen = true;
    const { prints } = native(() => panelOpen);
    const first = view.printElement(note("first"));
    let firstFailed = false;
    void first.catch(() => { firstFailed = true; });

    // Over natively (its answer lost on the way to the page).
    panelOpen = false;
    const second = view.printElement(note("second"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_webview")).toBe(2);
    expect(hosts()).toHaveLength(1);
    expect(host()?.textContent).toBe("second");

    // The first one's answer arrives late — a failure: no message, no
    // fallback, and the second print keeps its host.
    prints[0]!.fail(new Error("the print operation ended without an answer"));
    await vi.advanceTimersByTimeAsync(0);
    expect(firstFailed).toBe(false);
    expect(window.print).not.toHaveBeenCalled();
    expect(host()?.textContent).toBe("second");

    // A third print now asks again and is the second one.
    panelOpen = true;
    const third = view.printElement(note("third"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_webview")).toBe(2);
    prints[1]!.end();
    await second;
    await third;
    expect(host()).toBeNull();
  });

  it("macOS: a late success of a print let go does not end the print that replaced it", async () => {
    setUserAgent(MAC_UA);
    let panelOpen = false;
    const { prints } = native(() => panelOpen);
    void view.printElement(note("first"));
    const second = view.printElement(note("second"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_webview")).toBe(2);

    prints[0]!.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(host()?.textContent).toBe("second");
    // The second print is still the one that runs: a further print asks again.
    panelOpen = true;
    void view.printElement(note("third"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_in_progress")).toBe(2);
    expect(calls("print_webview")).toBe(2);
    prints[1]!.end();
    await second;
    expect(host()).toBeNull();
  });

  it("macOS: two prints asking at once start one new print", async () => {
    setUserAgent(MAC_UA);
    const { prints } = native(() => false);
    void view.printElement(note("first"));
    const a = view.printElement(note("second"));
    const b = view.printElement(note("third"));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls("print_in_progress")).toBe(1);
    expect(calls("print_webview")).toBe(2);
    expect(hosts()).toHaveLength(1);
    prints[1]!.end();
    await a;
    await b;
  });

  it.each([["Windows", WIN_UA], ["Linux", LINUX_UA]])("%s: the host is there while window.print() runs and goes when it returns, with no timer", async (_name, ua) => {
    setUserAgent(ua);
    let seen: string | null | undefined;
    window.print = vi.fn(() => { seen = host()?.textContent; });

    await view.printElement(note("note body"));

    expect(window.print).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    expect(seen).toBe("note body");
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("macOS: a failed native print fails the print (no window.print(), which WKWebView ignores) and cleans up", async () => {
    setUserAgent(MAC_UA);
    vi.mocked(invoke).mockRejectedValueOnce(new Error("unsupported"));
    const failed = view.printElement(note("a"));
    await expect(failed).rejects.toBeInstanceOf(view.PrintFailed);
    await expect(failed).rejects.toThrow("unsupported");
    expect(window.print).not.toHaveBeenCalled();
    expect(host()).toBeNull();
    // The next print is a new one.
    vi.mocked(invoke).mockResolvedValueOnce({ completed: true });
    await view.printElement(note("b"));
    expect(calls("print_webview")).toBe(2);
  });

  it.each([["Windows", WIN_UA], ["Linux", LINUX_UA]])("%s: a throwing window.print() fails the print and cleans up", async (_name, ua) => {
    setUserAgent(ua);
    window.print = vi.fn(() => { throw new Error("no printer"); });
    const failed = view.printElement(note("b"));
    await expect(failed).rejects.toBeInstanceOf(view.PrintFailed);
    await expect(failed).rejects.toThrow("no printer");
    expect(host()).toBeNull();
  });

  it.each([
    ["macOS: the native print failed", MAC_UA],
    ["Windows: window.print() threw", WIN_UA],
    ["Linux: window.print() threw", LINUX_UA],
  ])("a print from the menu that fails reaches its error path, never an unhandled rejection (%s)", async (_name, ua) => {
    setUserAgent(ua);
    vi.mocked(invoke).mockRejectedValueOnce(new Error("unsupported"));
    window.print = vi.fn(() => { throw new Error("no printer"); });
    const onFailed = vi.fn();
    view.printFromMenu(note("a"), onFailed);
    await vi.advanceTimersByTimeAsync(0);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed.mock.calls[0]![0]).toBeInstanceOf(view.PrintFailed);
    expect(host()).toBeNull();
  });

  it.each([["macOS", MAC_UA], ["Windows", WIN_UA], ["Linux", LINUX_UA]])("a print from the menu that runs reaches no error path (%s)", async (_name, ua) => {
    setUserAgent(ua);
    vi.mocked(invoke).mockResolvedValueOnce({ completed: true });
    const onFailed = vi.fn();
    view.printFromMenu(note("a"), onFailed);
    await vi.advanceTimersByTimeAsync(0);
    expect(onFailed).not.toHaveBeenCalled();
    expect(calls("print_webview") + vi.mocked(window.print).mock.calls.length).toBe(1);
  });

  it.each([
    ["macOS: the native print failed", MAC_UA],
    ["Windows: window.print() threw", WIN_UA],
    ["Linux: window.print() threw", LINUX_UA],
  ])("a print from the menu that fails says editor.printFailed; the reason goes to the diagnostics only (%s)", async (_name, ua) => {
    setUserAgent(ua);
    reportVisible.mockReset();
    vi.mocked(invoke).mockRejectedValueOnce(new Error("unsupported: raw-reason-71c2"));
    window.print = vi.fn(() => { throw new Error("no printer: raw-reason-71c2"); });
    view.printFromMenu(note("a"), view.printFailedReporter((key) => `said:${key}`));
    await vi.advanceTimersByTimeAsync(0);
    expect(reportVisible).toHaveBeenCalledTimes(1);
    const [area, error, message] = reportVisible.mock.calls[0]!;
    expect(area).toBe("editor:print");
    expect(error).toBeInstanceOf(view.PrintFailed);
    expect(String((error as Error).message)).toContain("raw-reason-71c2");
    expect(message).toBe("said:editor.printFailed");
  });

  it("the editor's print reports a failure with printFailedReporter, not only to the console", () => {
    const editor = readFileSync(resolve(__dirname, "../components/Editor.tsx"), "utf8");
    expect(editor).toMatch(/const say = printFailedReporter\(t\);/);
    expect(editor).toMatch(/print: \(reader\) => printFromMenu\(reader, say\)/);
    expect(editor).toMatch(/failed: \(\) => say\(/);
    expect(editor).not.toMatch(/\[Editor\] print failed/);
  });

  it("a cancelled print on macOS cleans up and is no failure", async () => {
    setUserAgent(MAC_UA);
    vi.mocked(invoke).mockResolvedValueOnce({ completed: false });
    await view.printElement(note("a"));
    expect(host()).toBeNull();
    expect(window.print).not.toHaveBeenCalled();
  });
});

/**
 * What the print styles show does not depend on the app's state (#209): in
 * print, every child of <body> but the print host is hidden — the app's root
 * and anything a portal put next to it —, the page may grow past one sheet,
 * and no switch on <body> turns that on or off.
 */
describe("print styles", () => {
  const css = readFileSync(resolve(__dirname, "../App.css"), "utf8");
  const printBlocks = [...css.matchAll(/@media print\s*\{/g)].map((m) => {
    let depth = 0;
    for (let i = m.index! + m[0].length - 1; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}" && --depth === 0) return css.slice(m.index!, i + 1);
    }
    return "";
  });
  const hostBlock = printBlocks.find((b) => b.includes(".pv-print-host")) ?? "";
  const rule = (selector: string) => {
    const at = hostBlock.indexOf(selector);
    return at < 0 ? "" : hostBlock.slice(at, hostBlock.indexOf("}", at));
  };

  it("hide everything in <body> but the print host, whenever a host is there", () => {
    expect(rule("body:has(> .pv-print-host) > :not(.pv-print-host)")).toMatch(/display:\s*none\s*!important/);
    expect(rule(".pv-print-host {")).toMatch(/display:\s*block\s*!important/);
    expect(css).not.toMatch(/data-printing/);
  });

  it("let the printed page grow past one sheet (the screen's body is overflow: hidden)", () => {
    const grow = rule("body:has(> .pv-print-host) {");
    expect(hostBlock).toContain("html:has(> body > .pv-print-host),");
    expect(grow).toMatch(/overflow:\s*visible\s*!important/);
    expect(grow).toMatch(/height:\s*auto\s*!important/);
  });
});
