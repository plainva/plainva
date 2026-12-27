// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { i18n as I18nInstance } from "i18next";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { createEditorSession, htmlOnlyPaste, installFieldHtmlOnlyPaste, installPageGuards, pasteWithoutText, pasteWithoutTextIntoField, toast, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import uiI18n from "@plainva/ui/i18n";
import { createComposeSession } from "@plainva/ui/mail";
import { pastedHtmlText } from "../../../packages/ui/src/lib/pastedHtmlText";
import { copyIdInHtml } from "../../../packages/ui/src/lib/editorCopyMark";
import { forgetCopyInThisWindowForTests, remember } from "../../../packages/ui/src/lib/editorCopyStore";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";

// Issue #214: a paste that carries HTML and no text (WebKitGTK can hand one on
// from Firefox under Wayland) inserted nothing and said nothing — CodeMirror
// pastes `text/plain` or `text/uri-list` and takes the event either way.

const fakeI18n = { t: (k: string) => k, language: "de" } as unknown as I18nInstance;
const HEADER_TEXTS = { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" };
const deps = (): EditorSessionDeps => ({
  queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
  // Both shells end their `handlePaste` in this call (pinned below).
  handlePaste: (event: ClipboardEvent, view: EditorView) => pasteWithoutText(event, view),
  handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
  onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(), buildNoteEmbedExtension: () => [],
} as unknown as EditorSessionDeps);

// jsdom lays nothing out: CodeMirror's scroll into view asks a range for its rectangles.
for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}

const open: EditorSession[] = [];
afterEach(() => { while (open.length) open.pop()!.destroy(); document.body.innerHTML = ""; });

type Mode = { mode: "live" | "source"; touchInput: boolean; name: string };
const MODES: Mode[] = [
  { mode: "live", touchInput: false, name: "desktop, live preview" },
  { mode: "source", touchInput: false, name: "desktop, source" },
  { mode: "live", touchInput: true, name: "phone, live preview" },
];

function session(m: Mode, doc = "ab", at: { from: number; to: number } = { from: 2, to: 2 }): EditorSession {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const s = createEditorSession({ parent, doc, mode: m.mode, vaultPath: "/v", i18n: fakeI18n, headerTexts: HEADER_TEXTS, deps: { current: deps() }, touchInput: m.touchInput });
  s.view.focus();
  s.view.dispatch({ selection: EditorSelection.range(at.from, at.to) });
  open.push(s);
  return s;
}

function paste(s: EditorSession, types: Record<string, string>, files: File[] = []): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { types: Object.keys(types), files, items: [], getData: (t: string) => types[t] ?? "" } });
  s.view.contentDOM.dispatchEvent(event);
  return event;
}

describe("a paste with HTML and no text pastes the HTML's text (issue #214)", () => {
  for (const m of MODES) {
    it(`${m.name}: the text is inserted, one step in the history`, async () => {
      const s = session(m);
      const event = paste(s, { "text/html": "<meta charset=utf-8><p>Hello <b>web</b></p><p>second</p>" });
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(s.view.state.doc.toString()).toBe("abHello web\n\nsecond"));
      undo(s.view);
      expect(s.view.state.doc.toString()).toBe("ab");
    });

    it(`${m.name}: a paste that carries text goes on exactly as before`, async () => {
      const s = session(m);
      paste(s, { "text/plain": "x", "text/html": "<b>x</b>" });
      expect(s.view.state.doc.toString()).toBe("abx");
      const t = session(m);
      paste(t, { "text/uri-list": "https://example.com/", "text/html": "<a href='https://example.com/'>e</a>" });
      expect(t.view.state.doc.toString()).toBe("abhttps://example.com/");
    });

    it(`${m.name}: a bare URL as the HTML's text over a selection becomes a link, as a text paste does`, async () => {
      const s = session(m, "the docs", { from: 4, to: 8 });
      paste(s, { "text/html": "<a href='https://example.com/a'>https://example.com/a</a>" });
      await vi.waitFor(() => expect(s.view.state.doc.toString()).toBe("the [docs](https://example.com/a)"));
    });

    it(`${m.name}: HTML without text (an image alone) inserts nothing, as before`, async () => {
      const s = session(m);
      const event = paste(s, { "text/html": "<img src='data:image/png;base64,AAAA'>" });
      expect(event.defaultPrevented).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      expect(s.view.state.doc.toString()).toBe("ab");
    });
  }

  it("decides on the data alone: a file, a text or a link list keeps the paste as it was", () => {
    const data = (types: Record<string, string>, files: File[] = []) => ({ files, getData: (t: string) => types[t] ?? "" });
    expect(htmlOnlyPaste(data({ "text/html": "<b>x</b>" }))).toBe("<b>x</b>");
    expect(htmlOnlyPaste(data({ "text/html": "<b>x</b>", "text/plain": "" }))).toBe("<b>x</b>");
    expect(htmlOnlyPaste(data({ "text/html": "<b>x</b>", "text/plain": "x" }))).toBeNull();
    expect(htmlOnlyPaste(data({ "text/html": "<b>x</b>", "text/uri-list": "https://a.b/" }))).toBeNull();
    expect(htmlOnlyPaste(data({ "text/html": "<b>x</b>" }, [new File(["x"], "x.png", { type: "image/png" })]))).toBeNull();
    expect(htmlOnlyPaste(data({ "text/html": "  \n" }))).toBeNull();
    expect(htmlOnlyPaste(data({}))).toBeNull();
  });
});

describe("HTML that names a Plainva copy (review 4 of #209, F-A and F-B)", () => {
  const ID = "0f6c2a1e-7b3d-4c55-9a10-2e4f6b7c8d90";
  const data = (html: string, plain = "") => ({ files: [], getData: (t: string) => (t === "text/html" ? html : t === "text/plain" ? plain : "") });
  // A remembered copy is stored too (by the vault, `editorCopyStore.ts`): each test starts without one.
  afterEach(() => {
    forgetCopyInThisWindowForTests();
    localStorage.clear();
  });

  it("is read at an element's attribute alone, never in the words of a text", () => {
    expect(copyIdInHtml(`<div data-plainva-copy="${ID}"><p>x</p></div>`)).toBe(ID);
    expect(copyIdInHtml(`<div data-plainva-copy='${ID}'>x</div>`)).toBe(ID);
    expect(copyIdInHtml(`<div class="a" data-plainva-copy=${ID}>x</div>`)).toBe(ID);
    expect(copyIdInHtml(`<html><body><!--StartFragment--><meta charset="utf-8"><div data-plainva-copy="${ID}" style="x">x</div></body></html>`)).toBe(ID);
    expect(copyIdInHtml(`<p>it says data-plainva-copy=abcdefgh9 in the text</p>`)).toBeNull();
    expect(copyIdInHtml(`<p>data-plainva-copy="${ID}"</p>`)).toBeNull();
    expect(copyIdInHtml(`<div title="data-plainva-copy=${ID}">x</div>`)).toBeNull();
    expect(copyIdInHtml(`<div data-plainva-copy="${ID}x!">x</div>`)).toBeNull();
    expect(copyIdInHtml(`<div xdata-plainva-copy="${ID}">x</div>`)).toBeNull();
  });

  it("HTML that tells of the attribute in its text is foreign HTML and pastes its text", () => {
    const html = "<p>it says data-plainva-copy=abcdefgh9 in the text</p>";
    expect(htmlOnlyPaste(data(html))).toBe(html);
  });

  it("a copy this window does not know, or one whose text the clipboard lost, pastes the HTML's text as other HTML does", () => {
    const html = `<div data-plainva-copy="${ID}"><p>Hello world</p></div>`;
    expect(htmlOnlyPaste(data(html))).toBe(html);
    remember({ id: ID, markdown: "Hello **world**", plain: "Hello world", linewise: false, vault: "/v", at: Date.now() });
    expect(htmlOnlyPaste(data(html))).toBe(html);
  });

  it("a copy this window knows whose text was empty stays the editor's, as H6 asks", () => {
    const html = `<div data-plainva-copy="${ID}"><p></p></div>`;
    remember({ id: ID, markdown: "===", plain: "", linewise: true, vault: "/v", at: Date.now() });
    expect(htmlOnlyPaste(data(html))).toBeNull();
  });

  it(`${MODES[0].name}: a copy whose text was lost pastes its readable text, where it pasted nothing`, async () => {
    const s = session(MODES[0]);
    const event = paste(s, { "text/html": `<div data-plainva-copy="${ID}"><p>Hello world</p></div>` });
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(s.view.state.doc.toString()).toBe("abHello world"));
  });
});

describe("the text of a pasted HTML", () => {
  const FORMS: Array<[string, string, string]> = [
    ["paragraphs", "<p>one</p><p>two</p>", "one\n\ntwo"],
    ["a line break", "one<br>two", "one\ntwo"],
    ["blanks fold, none at the end", "<div>  a \n  b   </div>  ", "a b"],
    ["a list", "<ul><li>one</li><li>two</li></ul>", "- one\n- two"],
    // The mail reader's walk: a nested item is a line of its own, not indented (a limit, by name).
    ["a nested list", "<ul><li>one<ul><li>inner</li></ul></li><li>two</li></ul>", "- one\n- inner\n- two"],
    ["preformatted lines", "<pre>a  b\n  c</pre>", "a  b\n  c"],
    ["entities", "<p>a &amp; b &lt;c&gt; &nbsp;d</p>", "a & b <c>  d"],
    ["what Word and Outlook put around it", "<html><head><style>p{color:red}</style><title>t</title></head><body><p>text</p><script>x()</script><template>no</template><noscript>no</noscript></body></html>", "text"],
    ["an image alone", "<img src='http://example.invalid/a.png'>", ""],
  ];
  for (const [name, html, text] of FORMS) {
    it(name, () => expect(pastedHtmlText(html)).toBe(text));
  }

  it("stays dead: no fetch, no element in the document, no script run", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.reject(new Error("no fetch")));
    const before = document.querySelectorAll("*").length;
    const w = window as unknown as { pasteRan?: boolean };
    const text = pastedHtmlText("<img src='http://example.invalid/a.png' onerror='window.pasteRan=true'><script>window.pasteRan=true</script><iframe src='http://example.invalid/'></iframe><p>words</p>");
    expect(text).toBe("words");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(document.querySelectorAll("*").length).toBe(before);
    expect(w.pasteRan).toBeUndefined();
    fetchSpy.mockRestore();
  });

  it("is read without a document: no DOMParser, no innerHTML, no element made", () => {
    for (const file of ["../../packages/ui/src/lib/pastedHtmlText.ts", "../../packages/ui/src/lib/smartPaste.ts"]) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      expect(source).not.toMatch(/DOMParser|innerHTML|outerHTML|insertAdjacentHTML|createElement|createContextualFragment|document\.write/);
    }
  });
});

describe("both shells paste an HTML-only paste the same way", () => {
  it("each editor's paste handler ends in pasteWithoutText, after its file and link plans", () => {
    for (const file of ["src/components/Editor.tsx", "../mobile/src/EditorHost.tsx"]) {
      const source = readFileSync(resolve(process.cwd(), file), "utf8");
      const handler = source.slice(source.indexOf("handlePaste"), source.indexOf("handleDrop"));
      expect(handler, file).toMatch(/plan\.kind === "link"[\s\S]*return pasteWithoutText\(event, view\);\s*\}/);
    }
  });
});

// The step after the parser has loaded (review of issue 214, F11): the view may be gone, or
// read-only, by then; and the paste stays one step of its own in the history.
describe("the late step of a paste with HTML and no text", () => {
  type Part = { pastedHtmlText: (html: string) => string };
  // The parser's answer for the one HTML these tests paste: a table, not a sanitizer (code scanning #294 read the
  // pattern that stood here as one). The parser itself is tested above.
  const TEXT_OF: Record<string, string> = { "<p>late</p>": "late" };
  const later = () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => { release = done; });
    const load = vi.fn(async (): Promise<Part> => { await gate; return { pastedHtmlText: (html: string) => TEXT_OF[html] ?? "" }; });
    return { load, release: async () => { release(); await gate; for (let i = 0; i < 5; i++) await Promise.resolve(); } };
  };
  const htmlOnly = () => {
    const types: Record<string, string> = { "text/html": "<p>late</p>" };
    let prevented = false;
    const event = { clipboardData: { files: [], getData: (t: string) => types[t] ?? "" }, preventDefault: () => { prevented = true; } } as unknown as ClipboardEvent;
    return { event, prevented: () => prevented };
  };
  const readOnly = new Compartment();
  const view = () => {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    let dispatched = 0;
    const v = new EditorView({
      parent,
      state: EditorState.create({ doc: "ab", selection: EditorSelection.cursor(2), extensions: [history(), readOnly.of(EditorState.readOnly.of(false))] }),
      dispatchTransactions: (trs, own) => { dispatched += 1; own.update(trs); },
    });
    return { v, dispatched: () => dispatched };
  };

  it("inserts nothing into a view destroyed before the parser came", async () => {
    const { v, dispatched } = view();
    const { load, release } = later();
    expect(pasteWithoutText(htmlOnly().event, v, load)).toBe(true);
    v.destroy();
    await release();
    expect(load).toHaveBeenCalled();
    expect(dispatched()).toBe(0);
  });

  it("inserts nothing into a view that turned read-only before the parser came", async () => {
    const { v, dispatched } = view();
    const { load, release } = later();
    expect(pasteWithoutText(htmlOnly().event, v, load)).toBe(true);
    v.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) });
    const before = dispatched();
    await release();
    expect(dispatched()).toBe(before);
    expect(v.state.doc.toString()).toBe("ab");
    v.destroy();
  });

  it("leaves a paste into a read-only view alone: not taken, nothing loaded", () => {
    const { v } = view();
    v.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) });
    const { load } = later();
    const paste = htmlOnly();
    expect(pasteWithoutText(paste.event, v, load)).toBe(false);
    expect(paste.prevented()).toBe(false);
    expect(load).not.toHaveBeenCalled();
    v.destroy();
  });

  it("puts one line into each selection where the text has as many lines (F7)", async () => {
    const parent = document.body.appendChild(document.createElement("div"));
    const v = new EditorView({ parent, state: EditorState.create({ doc: "a-b", extensions: [EditorState.allowMultipleSelections.of(true)], selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]) }) });
    const types: Record<string, string> = { "text/html": "<span>1<br>2</span>" };
    const event = { clipboardData: { files: [], getData: (t: string) => types[t] ?? "" }, preventDefault: () => {} } as unknown as ClipboardEvent;
    expect(pastedHtmlText(types["text/html"])).toBe("1\n2");
    expect(pasteWithoutText(event, v, async () => ({ pastedHtmlText }))).toBe(true);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(v.state.doc.toString()).toBe("a1-b2");
    v.destroy();
  });

  it("is one step of its own: an undo takes the paste and keeps what was typed just before", async () => {
    const { v } = view();
    v.dispatch({ changes: { from: 2, insert: "Z" }, selection: { anchor: 3 }, userEvent: "input.type" });
    const { load, release } = later();
    expect(pasteWithoutText(htmlOnly().event, v, load)).toBe(true);
    await release();
    expect(v.state.doc.toString()).toBe("abZlate");
    undo(v);
    expect(v.state.doc.toString()).toBe("abZ");
    v.destroy();
  });
});

// The same paste into an input, a text area and the mail composer (review of issue 214, F2), and a parser that does
// not load (F4): the paste says so.
describe("a paste with HTML and no text outside the note editor", () => {
  const parser = { pastedHtmlText };
  const ready = async () => parser;
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  const dataOf = (types: Record<string, string>) => ({ files: [], getData: (t: string) => types[t] ?? "" });
  const pasteOn = (target: HTMLElement, types: Record<string, string> = { "text/html": "<p>one</p><p>two</p>" }, prevented = false) => {
    let took = false;
    const event = { target, defaultPrevented: prevented, clipboardData: dataOf(types), preventDefault: () => { took = true; } } as unknown as ClipboardEvent;
    return { event, took: () => took };
  };
  const field = <T extends HTMLInputElement | HTMLTextAreaElement>(el: T, value = "ab", at = 1): T => {
    el.value = value;
    document.body.appendChild(el);
    el.setSelectionRange(at, at);
    return el;
  };
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("an input takes the text at its selection, its line breaks as spaces, and says so with an input event", async () => {
    const input = field(document.createElement("input"));
    const seen: string[] = [];
    input.addEventListener("input", (e) => seen.push(`${(e as InputEvent).inputType}:${(e as InputEvent).data}`));
    const paste = pasteOn(input);
    expect(pasteWithoutTextIntoField(paste.event, ready)).toBe(true);
    expect(paste.took()).toBe(true);
    await settle();
    expect(input.value).toBe(`a${pastedHtmlText("<p>one</p><p>two</p>").replace(/\r\n|\r|\n/g, " ")}b`);
    expect(input.value).not.toMatch(/\n/);
    expect(seen).toEqual([`insertFromPaste:${input.value.slice(1, -1)}`]);
    expect(input.selectionStart).toBe(input.value.length - 1);
  });

  it("a text area keeps the line breaks; a field's maxlength cuts the text as a paste is cut", async () => {
    const area = field(document.createElement("textarea"));
    pasteWithoutTextIntoField(pasteOn(area).event, ready);
    await settle();
    expect(area.value).toBe(`a${pastedHtmlText("<p>one</p><p>two</p>")}b`);
    expect(area.value).toMatch(/\n/);
    const short = field(document.createElement("input"));
    short.maxLength = 4;
    pasteWithoutTextIntoField(pasteOn(short).event, ready);
    await settle();
    expect(short.value).toBe("aonb");
  });

  it("leaves every other paste, a field that takes no text and a paste already taken as they were", async () => {
    const load = vi.fn(ready);
    const input = field(document.createElement("input"));
    for (const [target, types, prevented] of [
      [input, { "text/plain": "x", "text/html": "<p>x</p>" }, false],
      [input, { "text/uri-list": "https://x.test", "text/html": "<a>x</a>" }, false],
      [input, { "text/html": "<p>x</p>" }, true],
      [Object.assign(field(document.createElement("input")), { readOnly: true }), { "text/html": "<p>x</p>" }, false],
      [Object.assign(field(document.createElement("textarea")), { disabled: true }), { "text/html": "<p>x</p>" }, false],
      [Object.assign(field(document.createElement("input")), { type: "checkbox" }), { "text/html": "<p>x</p>" }, false],
      [document.createElement("div"), { "text/html": "<p>x</p>" }, false],
    ] as const) {
      const paste = pasteOn(target as HTMLElement, types as Record<string, string>, prevented);
      expect(pasteWithoutTextIntoField(paste.event, load)).toBe(false);
      expect(paste.took()).toBe(false);
    }
    expect(load).not.toHaveBeenCalled();
    expect(input.value).toBe("ab");
  });

  it("a selection in the field is replaced, and maxlength counts the room the replaced selection leaves", async () => {
    const input = field(document.createElement("input"), "abcd");
    input.setSelectionRange(1, 3);
    pasteWithoutTextIntoField(pasteOn(input, { "text/html": "<p>one</p>" }).event, ready);
    await settle();
    expect(input.value).toBe("aoned");
    expect(input.selectionStart).toBe(4);
    const short = field(document.createElement("input"), "abcd");
    short.maxLength = 5;
    short.setSelectionRange(1, 3);
    pasteWithoutTextIntoField(pasteOn(short, { "text/html": "<p>onetwo</p>" }).event, ready);
    await settle();
    expect(short.value).toBe("aoned");
  });

  it("an address field and a password field take nothing: no selection API there, and never a password (review 1, H1)", async () => {
    const load = vi.fn(ready);
    for (const type of ["email", "password"]) {
      const input = Object.assign(document.body.appendChild(document.createElement("input")), { type, value: "old@x.test" });
      const paste = pasteOn(input, { "text/html": "<p>new@y.test</p>" });
      expect(pasteWithoutTextIntoField(paste.event, load), type).toBe(false);
      expect(paste.took(), type).toBe(false);
      await settle();
      expect(input.value, type).toBe("old@x.test");
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("a React-controlled field takes the text into its state, and keeps it when it draws again", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const stop = installFieldHtmlOnlyPaste();
    const host = document.body.appendChild(document.createElement("div"));
    let state = "";
    let redraw: () => void = () => {};
    function Field() {
      const [value, setValue] = useState("old@x.test");
      const [, setRound] = useState(0);
      redraw = () => setRound((n) => n + 1);
      state = value;
      return createElement("input", { type: "text", value, onChange: (e: { target: HTMLInputElement }) => setValue(e.target.value) });
    }
    const root = createRoot(host);
    try {
      await act(async () => root.render(createElement(Field)));
      const input = host.querySelector("input")!;
      input.focus();
      input.setSelectionRange(0, 3);
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: dataOf({ "text/html": "<p>new@y.test</p>" }) });
      input.dispatchEvent(event);
      // The parser loads on the first such paste: the real one, as both shells load it.
      await act(async () => {
        for (let i = 0; i < 50 && input.value === "old@x.test"; i++) await new Promise((r) => setTimeout(r, 10));
      });
      expect(event.defaultPrevented).toBe(true);
      expect(input.value).toBe("new@y.test@x.test");
      expect(state).toBe("new@y.test@x.test");
      await act(async () => redraw());
      expect(input.value).toBe("new@y.test@x.test");
    } finally {
      await act(async () => root.unmount());
      stop();
    }
  });

  it("inserts nothing into a field that left the page or turned read-only before the parser came", async () => {
    for (const change of [(el: HTMLInputElement) => el.remove(), (el: HTMLInputElement) => { el.readOnly = true; }]) {
      let release: () => void = () => {};
      const gate = new Promise<void>((done) => { release = done; });
      const input = field(document.createElement("input"));
      const seen = vi.fn();
      input.addEventListener("input", seen);
      expect(pasteWithoutTextIntoField(pasteOn(input).event, async () => { await gate; return parser; })).toBe(true);
      change(input);
      release();
      await settle();
      expect(input.value).toBe("ab");
      expect(seen).not.toHaveBeenCalled();
    }
  });

  it("a parser that does not load inserts nothing and says so, in a field and in the editor", async () => {
    const said = vi.spyOn(toast, "error").mockImplementation(() => 0);
    const failing = () => Promise.reject(new Error("no part"));
    const input = field(document.createElement("input"));
    expect(pasteWithoutTextIntoField(pasteOn(input).event, failing)).toBe(true);
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({ parent, state: EditorState.create({ doc: "ab" }) });
    const types: Record<string, string> = { "text/html": "<p>x</p>" };
    const event = { clipboardData: dataOf(types), preventDefault: () => {} } as unknown as ClipboardEvent;
    expect(pasteWithoutText(event, view, failing)).toBe(true);
    await settle();
    expect(input.value).toBe("ab");
    expect(view.state.doc.toString()).toBe("ab");
    expect(said.mock.calls).toEqual([[uiI18n.t("contextMenu.pasteFailed")], [uiI18n.t("contextMenu.pasteFailed")]]);
    view.destroy();
  });

  it("a field on the page gets it from the listener both shells install, after the field's own handlers", async () => {
    const stop = installFieldHtmlOnlyPaste();
    try {
      const input = field(document.createElement("input"));
      const fire = (own?: (e: Event) => void) => {
        if (own) input.addEventListener("paste", own, { once: true });
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: dataOf({ "text/html": "<b>x</b>" }) });
        input.dispatchEvent(event);
        return event;
      };
      expect(fire((e) => e.preventDefault()).defaultPrevented).toBe(true);
      await settle();
      expect(input.value).toBe("ab");
      fire();
      // The parser loads through the app's own load here: give it a moment.
      await vi.waitFor(() => expect(input.value).toBe("axb"));
    } finally {
      stop();
    }
  });

  it("both shells install it with their page's guards: the desktop's start puts it on the page, the phone's calls the same (F1)", async () => {
    const htmlPaste = (input: HTMLInputElement) => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: dataOf({ "text/html": "<b>x</b>" }) });
      input.dispatchEvent(event);
    };
    const composingEnter = (input: HTMLInputElement) => {
      let seen = false;
      input.addEventListener("keydown", () => (seen = true), { once: true });
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
      return seen;
    };
    // The shared install, and the desktop's start, by what they do on the page.
    const { initWebviewHardening, resetWebviewHardeningForTests } = await import("./services/webviewHardening");
    for (const [name, install] of [
      ["installPageGuards", () => installPageGuards()],
      ["initWebviewHardening", () => (initWebviewHardening(), resetWebviewHardeningForTests)],
    ] as const) {
      const stop = install();
      try {
        const input = field(document.createElement("input"));
        expect(composingEnter(input), name).toBe(false);
        htmlPaste(input);
        await vi.waitFor(() => expect(input.value, name).toBe("axb"));
      } finally {
        stop();
      }
      const after = field(document.createElement("input"));
      expect(composingEnter(after), `${name}: uninstalled`).toBe(true);
    }
    // The phone's start runs once at the page's load; it calls the same install, unconditionally, at its top level.
    const main = readFileSync(resolve(__dirname, "../../mobile/src/main.tsx"), "utf8");
    expect(main).toMatch(/\n {2}installPageGuards\(\);\n/);
    expect(main).not.toMatch(/installCompositionEnterGuard\(|installSystemMenuFocusGuard\(|installFieldHtmlOnlyPaste\(/);
  });

  it("the mail composer pastes the text as its text paste goes, with no link around a selection", async () => {
    const parent = document.body.appendChild(document.createElement("div"));
    const session = createComposeSession({ parent, doc: "see here", onChange: () => {} });
    try {
      const view = session.view;
      view.focus();
      view.dispatch({ selection: EditorSelection.single(4, 8) });
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: dataOf({ "text/html": '<a href="https://x.test">https://x.test</a>' }) });
      view.contentDOM.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(view.state.doc.toString()).toBe("see https://x.test"));
    } finally {
      session.destroy();
    }
  });
});
