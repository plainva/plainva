// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createReaderPrint, READER_WAIT_MS, type PrintViewState } from "./printWhenReady";

/**
 * The editor as the waiting print sees it: a pane that switches to the read
 * view when asked, and a read view that is drawn when the test says so.
 */
function pane(initial: Partial<PrintViewState> = {}) {
  const state: PrintViewState = { path: "a.md", mode: "live", active: true, ...initial };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const printed: string[] = [];
  let failures = 0;
  const draw = (text = "note body", pending?: string) => {
    host.innerHTML = "";
    const reader = document.createElement("div");
    reader.className = "markdown-reader";
    reader.textContent = text;
    if (pending) reader.setAttribute("data-reader-pending", pending);
    host.appendChild(reader);
    return reader;
  };
  const request = {
    state: () => ({ ...state }),
    findReader: () => host.querySelector<HTMLElement>(".markdown-reader"),
    print: (reader: HTMLElement) => { printed.push(reader.textContent ?? ""); },
    failed: () => { failures += 1; },
  };
  return { state, draw, request, printed, failures: () => failures };
}

describe("print when the read view is drawn", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("prints at once when the note is already in the read view", () => {
    const p = pane({ mode: "read" });
    p.draw();
    createReaderPrint().request(p.request);
    expect(p.printed).toEqual(["note body"]);
  });

  it.each([
    ["within two frames", 32],
    ["after a second", 1_000],
    ["after 15 s", 15_000],
  ])("prints when the read view comes %s, never before", async (_name, after) => {
    const p = pane();
    createReaderPrint().request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(after - 1);
    expect(p.printed).toEqual([]);
    p.draw();
    await vi.advanceTimersByTimeAsync(60);
    expect(p.printed).toEqual(["note body"]);
    expect(p.failures()).toBe(0);
  });

  it("waits while something in the read view is still pending (formulas, an embed), then prints the whole note", async () => {
    const p = pane({ mode: "read" });
    const reader = p.draw("half", "math");
    createReaderPrint().request(p.request);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.printed).toEqual([]);
    const embed = document.createElement("div");
    embed.setAttribute("data-reader-pending", "embed");
    reader.removeAttribute("data-reader-pending");
    reader.appendChild(embed);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(p.printed).toEqual([]);
    embed.removeAttribute("data-reader-pending");
    reader.textContent = "whole note";
    await vi.advanceTimersByTimeAsync(60);
    expect(p.printed).toEqual(["whole note"]);
  });

  it("never prints a note that is still loading, even when an old read view is there", async () => {
    const p = pane({ mode: "read", loading: true });
    p.draw("the note before");
    createReaderPrint().request(p.request);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(p.printed).toEqual([]);
    p.state.loading = false;
    p.draw("this note");
    await vi.advanceTimersByTimeAsync(60);
    expect(p.printed).toEqual(["this note"]);
  });

  it("a read view that never comes is said once, at the deadline, and that request never prints afterwards", async () => {
    const p = pane();
    createReaderPrint().request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(READER_WAIT_MS - 100);
    expect(p.failures()).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(p.failures()).toBe(1);
    p.draw();
    await vi.advanceTimersByTimeAsync(READER_WAIT_MS);
    expect(p.printed).toEqual([]);
    expect(p.failures()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["the note changes", (s: PrintViewState) => { s.path = "b.md"; }],
    ["another pane becomes the active one", (s: PrintViewState) => { s.active = false; }],
    ["the view goes back to editing", (s: PrintViewState) => { s.mode = "live"; }],
  ])("prints nothing and says nothing when %s while it waits", async (_name, change) => {
    const p = pane();
    createReaderPrint().request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(100);
    change(p.state);
    p.draw("another note");
    await vi.advanceTimersByTimeAsync(READER_WAIT_MS * 2);
    expect(p.printed).toEqual([]);
    expect(p.failures()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a print asked in a pane that is not the active one (its own menu, by keyboard) prints", async () => {
    const p = pane({ active: false });
    createReaderPrint().request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(500);
    p.draw();
    await vi.advanceTimersByTimeAsync(60);
    expect(p.printed).toEqual(["note body"]);
    expect(p.failures()).toBe(0);
  });

  it("prints nothing and says nothing when the editor goes away while it waits", async () => {
    const p = pane();
    const readerPrint = createReaderPrint();
    readerPrint.request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(100);
    readerPrint.cancel();
    p.draw();
    await vi.advanceTimersByTimeAsync(READER_WAIT_MS * 2);
    expect(p.printed).toEqual([]);
    expect(p.failures()).toBe(0);
  });

  it("a second print while one waits is that print: one print", async () => {
    const p = pane();
    const readerPrint = createReaderPrint();
    readerPrint.request(p.request);
    readerPrint.request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(500);
    readerPrint.request(p.request);
    p.draw();
    await vi.advanceTimersByTimeAsync(60);
    expect(p.printed).toEqual(["note body"]);
  });

  it("after a read view that did not come, a new print is a new request", async () => {
    const p = pane();
    const readerPrint = createReaderPrint();
    readerPrint.request(p.request);
    p.state.mode = "read";
    await vi.advanceTimersByTimeAsync(READER_WAIT_MS + 100);
    expect(p.failures()).toBe(1);
    p.draw();
    readerPrint.request(p.request);
    expect(p.printed).toEqual(["note body"]);
  });
});

describe("the editor and the read view use it", () => {
  it("the editor's print waits through createReaderPrint, never a fixed number of frames", () => {
    const editor = readFileSync(resolve(__dirname, "../components/Editor.tsx"), "utf8");
    const handler = editor.slice(editor.indexOf("const handleMenuPrint"), editor.indexOf("// \"Export as Markdown…\""));
    expect(handler).toMatch(/readerPrint\.request\(/);
    expect(handler).not.toMatch(/requestAnimationFrame/);
  });

  it("the read view marks what is still loading: formulas and embeds", () => {
    const reader = readFileSync(resolve(__dirname, "../components/MarkdownReader.tsx"), "utf8");
    expect(reader).toMatch(/data-reader-pending=\{hasMath && !mathPlugins && !mathFailed \? "math" : undefined\}/);
    expect(reader.match(/data-reader-pending="embed"/g)).toHaveLength(2);
  });
});
