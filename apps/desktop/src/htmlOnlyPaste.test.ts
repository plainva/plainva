// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { i18n as I18nInstance } from "i18next";
import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { createEditorSession, htmlOnlyPaste, pasteWithoutText, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import { pastedHtmlText } from "../../../packages/ui/src/lib/pastedHtmlText";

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
  const later = () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => { release = done; });
    const load = vi.fn(async (): Promise<Part> => { await gate; return { pastedHtmlText: (html: string) => html.replace(/<[^>]*>/g, "") }; });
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
