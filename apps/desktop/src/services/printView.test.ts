// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue({ completed: true }) }));

import { invoke } from "@tauri-apps/api/core";
import { isMacPlatform, printElement } from "./printView";

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, "userAgent", { value: ua, configurable: true });
}

const WIN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

/** A native print that ends when the test says so — the panel stays open until then. */
function openPanel(): { end: () => void } {
  let end!: () => void;
  vi.mocked(invoke).mockImplementationOnce(() => new Promise((resolve) => { end = () => resolve({ completed: true }); }));
  return { end: () => end() };
}

const host = () => document.querySelector(".pv-print-host");
const note = (text: string) => {
  const el = document.createElement("div");
  el.textContent = text;
  return el;
};

describe("printView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue({ completed: true });
    document.querySelectorAll(".pv-print-host").forEach((n) => n.remove());
    window.print = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("detects macOS user agents only", () => {
    expect(isMacPlatform(MAC_UA)).toBe(true);
    expect(isMacPlatform(WIN_UA)).toBe(false);
    expect(isMacPlatform("Mozilla/5.0 (X11; Linux x86_64) WebKitGTK")).toBe(false);
  });

  it("macOS: the note stays in the print host until the print operation has ended, however long the panel is open (#209)", async () => {
    setUserAgent(MAC_UA);
    const panel = openPanel();
    const done = printElement(note("note body"));

    expect(invoke).toHaveBeenCalledWith("print_webview");
    expect(window.print).not.toHaveBeenCalled();
    // AppKit draws the job's pages when the person saves — ten minutes later
    // the note is still what prints.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(host()?.textContent).toBe("note body");
    // An afterprint from the engine is not the end of the operation either.
    window.dispatchEvent(new Event("afterprint"));
    expect(host()?.textContent).toBe("note body");

    panel.end();
    await done;
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a second print while one runs is that same print: one host, one operation", async () => {
    setUserAgent(MAC_UA);
    const panel = openPanel();
    const first = printElement(note("first"));
    const second = printElement(note("second"));

    expect(second).toBe(first);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".pv-print-host")).toHaveLength(1);
    expect(host()?.textContent).toBe("first");

    panel.end();
    await first;
    expect(host()).toBeNull();
    // Afterwards a print is a new print again.
    await printElement(note("third"));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("Windows and Linux: the host is there while window.print() runs and goes when it returns, with no timer", async () => {
    setUserAgent(WIN_UA);
    let seen: string | null | undefined;
    window.print = vi.fn(() => { seen = host()?.textContent; });

    await printElement(note("note body"));

    expect(window.print).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    expect(seen).toBe("note body");
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up when the native command fails (fallback) or window.print() throws", async () => {
    setUserAgent(MAC_UA);
    vi.mocked(invoke).mockRejectedValueOnce(new Error("unsupported"));
    await printElement(note("a"));
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(host()).toBeNull();

    setUserAgent(WIN_UA);
    window.print = vi.fn(() => { throw new Error("no printer"); });
    await expect(printElement(note("b"))).rejects.toThrow("no printer");
    expect(host()).toBeNull();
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
