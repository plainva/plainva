// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorSelection, StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { i18n as I18nInstance } from "i18next";
import { undo } from "@codemirror/commands";
import { COPY_ATTRIBUTE, COPY_KEPT_MS, COPY_RICH_HTML_MAX_CHARS, COPY_RICH_HTML_MAX_PREFIX, COPY_STORED_MAX_CHARS, copyFromEditable, copyGetsRichHtml, copyStart, copyMarkdownToHtml, createEditorSession, dropIn, editorCopyVaultPrefix, forgetCopyInThisWindowForTests, forgetEditorCopies, markdownToHtml, markdownToPlainText, pasteClipboardText, pasteIntoField, setCopyClockForTests, writeNoteCopy, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import { EditorView as CMView } from "@codemirror/view";
import { forceFullParse } from "../test-parse";
import { collectPerVaultLocalStorageKeys } from "../services/vaultForget";
import { COPY_CORPUS } from "./copyPasteCorpus";

/**
 * Copy and paste between Plainva's editors give back the Markdown, character
 * for character (issue #209). The live preview copies readable text for other
 * programs; before, pasting that text into Plainva was all the editor could do,
 * and a passage lost its headings, links, tasks and the depth of its lists.
 *
 * A REAL session (the one both shells build, `createEditorSession`) copies,
 * cuts and pastes through the DOM events the web view fires; the clipboard is
 * a data transfer of its own, as a web view hands one to the page.
 */

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number; cancelAnimationFrame?: (id: number) => void };
  if (!w.requestAnimationFrame) {
    w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
    w.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

/** A clipboard as a web view hands it to the page: types and their text. */
class Clipboard {
  readonly items = new Map<string, string>();
  readonly files: File[] = [];
  setData(type: string, value: string) { this.items.set(type === "Text" ? "text/plain" : type, value); }
  getData(type: string) { return this.items.get(type === "Text" ? "text/plain" : type) ?? ""; }
  clearData() { this.items.clear(); }
  get types() { return [...this.items.keys()]; }
}

function fire(view: EditorView, type: "copy" | "cut" | "paste", clipboard: Clipboard): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: clipboard });
  view.contentDOM.dispatchEvent(event);
  return event;
}

const fakeI18n = { t: (k: string) => k, language: "de" } as unknown as I18nInstance;
const HEADER_TEXTS = { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" };

function deps(): EditorSessionDeps {
  return {
    queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
    handlePaste: () => false, handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
    onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(), buildNoteEmbedExtension: () => [],
  };
}

const open: EditorSession[] = [];
/** A session as the desktop builds it, or as the phone does (`touchInput`). */
function editor(doc: string, mode: "live" | "source" = "live", touchInput = false, vaultPath = "/vaults/A", more: { editable?: boolean; deps?: Partial<EditorSessionDeps> } = {}): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const session = createEditorSession({ parent, doc, mode, vaultPath, i18n: fakeI18n, headerTexts: HEADER_TEXTS, deps: { current: { ...deps(), ...more.deps } }, touchInput, editable: more.editable });
  open.push(session);
  return session.view;
}

afterEach(() => {
  while (open.length) open.pop()!.destroy();
  document.body.innerHTML = "";
  localStorage.clear();
  forgetCopyInThisWindowForTests();
  setCopyClockForTests(null);
});

function copy(view: EditorView, from: number, to: number, type: "copy" | "cut" = "copy"): Clipboard {
  // Focused, as a person copies: CodeMirror's own copy (the source mode's) takes only a selection the page holds in the editor.
  view.focus();
  view.dispatch({ selection: EditorSelection.single(from, to) });
  const clipboard = new Clipboard();
  fire(view, type, clipboard);
  return clipboard;
}

function paste(view: EditorView, clipboard: Clipboard, at = view.state.doc.length): string {
  view.dispatch({ selection: EditorSelection.cursor(at) });
  fire(view, "paste", clipboard);
  return view.state.doc.toString();
}

/** The stretches a person copies: the whole form, and stretches that begin and end inside a line. */
function stretches(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [[0, text.length]];
  const lines = text.split("\n");
  if (lines.length > 1) {
    const second = lines[0].length + 1;
    out.push([Math.min(2, lines[0].length), text.length]); // from inside the first line
    out.push([0, Math.max(second + Math.floor(lines[1].length / 2), 1)]); // to inside the second line
    out.push([Math.floor(lines[0].length / 2), Math.max(text.length - 3, Math.floor(lines[0].length / 2))]); // inside both ends
  } else if (text.length > 4) {
    out.push([2, text.length - 2]);
  }
  return out.filter(([from, to]) => to > from);
}

describe("copy and paste in Plainva give back the Markdown (issue #209)", () => {
  for (const shell of ["desktop", "phone"] as const) {
    for (const from of ["live", "source"] as const) {
      for (const into of ["live", "source"] as const) {
        it(`${shell}: every form of the corpus, ${from} → ${into}, whole and from inside a line`, () => {
          let checked = 0;
          for (const [name, text] of Object.entries(COPY_CORPUS)) {
            const source = editor(`Before\n\n${text}\n\nAfter\n`, from, shell === "phone");
            const base = "Before\n\n".length;
            for (const [a, b] of stretches(text)) {
              const clipboard = copy(source, base + a, base + b);
              const target = editor("", into, shell === "phone");
              // The live preview takes a heading's hidden marks with a passage begun at its first letter (copyStart, F9).
              const start = from === "live" ? copyStart(source.state, base + a, base + b) - base : a;
              expect(paste(target, clipboard), `${name} [${a}, ${b}]`).toBe(text.slice(start, b));
              checked++;
            }
          }
          expect(checked).toBeGreaterThan(Object.keys(COPY_CORPUS).length * 3);
        }, 120_000);
      }
    }
  }

  it("the live preview still gives other programs readable text without Markdown, and HTML", () => {
    const text = COPY_CORPUS["nested mixed list"];
    const clipboard = copy(editor(text), 0, text.length);
    expect(clipboard.getData("text/plain")).toBe(markdownToPlainText(text));
    // Loose, as the reading view draws it (an item with a second paragraph makes the whole list loose).
    expect(clipboard.getData("text/html")).toContain("<ul><li><p>Top</p><ul><li>Child<ol><li>One</li>");
    // The HTML names the copy, and nothing of the note's source: a hidden part never leaves this way.
    expect(clipboard.getData("text/html")).toMatch(new RegExp(`^<div ${COPY_ATTRIBUTE}="[0-9a-f-]{8,64}">`));
    expect(clipboard.getData("text/html")).not.toContain("- Top");
  });

  it("a cut removes the Markdown and pastes it back whole, into another note", () => {
    const text = "# Title\n\n- [ ] [[Plan|the plan]]\n  - **sub**\n";
    const source = editor(text);
    const clipboard = copy(source, 0, text.length, "cut");
    expect(source.state.doc.toString()).toBe("");
    expect(paste(editor("x\n"), clipboard)).toBe(`x\n${text}`);
  });

  it("a copy without a selection takes the caret's line and pastes it above the line, as CodeMirror does", () => {
    const source = editor("# Heading\nsecond");
    source.focus();
    source.dispatch({ selection: EditorSelection.cursor(3) });
    const clipboard = new Clipboard();
    fire(source, "copy", clipboard);
    expect(clipboard.getData("text/plain")).toBe("Heading");
    const target = editor("one\ntwo");
    target.dispatch({ selection: EditorSelection.cursor(5) });
    fire(target, "paste", clipboard);
    expect(target.state.doc.toString()).toBe("one\n# Heading\ntwo");
  });

  it("several selections copy as their lines and paste back over as many carets", () => {
    const source = editor("**a** x\n## b y\n");
    source.focus();
    source.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 5), EditorSelection.range(8, 12)]) });
    const clipboard = new Clipboard();
    fire(source, "copy", clipboard);
    const target = editor("1\n2\n");
    target.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]) });
    fire(target, "paste", clipboard);
    expect(target.state.doc.toString()).toBe("1**a**\n2## b\n");
  });

  it("another window, another vault, a restarted app: the copy is known from the window's storage", () => {
    const text = "## Sub\n\n- a\n  - b\n";
    const clipboard = copy(editor(text), 0, text.length);
    forgetCopyInThisWindowForTests();
    expect(paste(editor(""), clipboard)).toBe(text);
  });
});

describe("dragging a passage within a note moves its Markdown (finding since 72c086db4)", () => {
  function drag(view: EditorView, from: number, to: number, at: number) {
    view.focus();
    view.dispatch({ selection: EditorSelection.single(from, to) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    // Where the drop lands: jsdom has no layout, so the position comes from the editor itself.
    const spy = vi.spyOn(view, "posAtCoords").mockReturnValue(at);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(drop);
    spy.mockRestore();
    return data;
  }

  for (const mode of ["live", "source"] as const) {
    it(`${mode}: a heading and a task dragged to the end of the note arrive as their Markdown`, () => {
      const note = "Intro\n\n## Steps **now**\n- [ ] Call [[Anna|her]]\n\nEND";
      const view = editor(note, mode);
      const from = note.indexOf("## Steps");
      const to = note.indexOf("\n\nEND");
      const passage = note.slice(from, to);
      drag(view, from, to, note.length);
      expect(view.state.doc.toString()).toBe(note.slice(0, from) + note.slice(to) + passage);
    });
  }

  it("a drop of another program's text stays that text", () => {
    const view = editor("Intro\n");
    const data = new Clipboard();
    data.setData("text/plain", "From elsewhere");
    data.setData("text/html", "<h1>From elsewhere</h1>");
    const spy = vi.spyOn(view, "posAtCoords").mockReturnValue(view.state.doc.length);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(drop);
    spy.mockRestore();
    expect(view.state.doc.toString()).toBe("Intro\nFrom elsewhere");
  });
});

describe("a paste never inserts anything but what was copied (issue #209, rule 2)", () => {
  const text = "# Title\n\n- [x] done\n";

  it("the clipboard's text changed since the copy: the text as it stands", () => {
    const clipboard = copy(editor(text), 0, text.length);
    clipboard.setData("text/plain", "Something else");
    expect(paste(editor(""), clipboard)).toBe("Something else");
  });

  it("another program's HTML: its text", () => {
    copy(editor(text), 0, text.length);
    const clipboard = new Clipboard();
    clipboard.setData("text/plain", "Title");
    clipboard.setData("text/html", "<h1>Title</h1>");
    expect(paste(editor(""), clipboard)).toBe("Title");
  });

  it("an id this device never gave out, or one a later copy replaced: the text", () => {
    const first = copy(editor(text), 0, text.length);
    const forged = new Clipboard();
    forged.setData("text/plain", first.getData("text/plain"));
    forged.setData("text/html", `<div ${COPY_ATTRIBUTE}="00000000-0000-4000-8000-000000000000"><h1>Title</h1></div>`);
    expect(paste(editor(""), forged)).toBe(first.getData("text/plain"));
    // A later copy in another window replaced the one in storage; this window does not know the first any more.
    copy(editor("other **text**"), 0, 14);
    forgetCopyInThisWindowForTests();
    const other = editor("");
    expect(Object.keys(localStorage).filter((k) => k.startsWith("plainva-editor-copy:"))).toHaveLength(1);
    expect(paste(other, first)).toBe(first.getData("text/plain"));
  });

  it("the plain text a copy gave on Windows comes back with \\r\\n and is still that copy", () => {
    const clipboard = copy(editor(text), 0, text.length);
    clipboard.setData("text/plain", clipboard.getData("text/plain").replace(/\n/g, "\r\n"));
    expect(paste(editor(""), clipboard)).toBe(text);
  });

  it("\"paste as text\" hands the page only the text: the text", () => {
    const clipboard = copy(editor(text), 0, text.length);
    clipboard.items.delete("text/html");
    expect(paste(editor(""), clipboard)).toBe(markdownToPlainText(text));
  });
});

describe("cut, paste and undo; several carets; a table cell (issue #209)", () => {
  it("a cut is one step back, a paste is one step back", () => {
    const text = "# Title\n\n- a\n  - b\n";
    const source = editor(`x\n${text}y`);
    const clipboard = copy(source, 2, 2 + text.length, "cut");
    expect(source.state.doc.toString()).toBe("x\ny");
    undo(source);
    expect(source.state.doc.toString()).toBe(`x\n${text}y`);
    const target = editor("z");
    expect(paste(target, clipboard)).toBe(`z${text}`);
    undo(target);
    expect(target.state.doc.toString()).toBe("z");
  });

  it("a copy pasted into a table cell's field goes in as its Markdown, a foreign one as the field takes it", () => {
    const clipboard = copy(editor("**bold** [[Note|n]]"), 0, 19);
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    field.value = "ab";
    field.setSelectionRange(1, 1);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboard });
    pasteIntoField(event as ClipboardEvent, field);
    expect(event.defaultPrevented).toBe(true);
    expect(field.value).toBe("a**bold** [[Note|n]]b");
    const foreign = new Clipboard();
    foreign.setData("text/plain", "plain");
    const other = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(other, "clipboardData", { value: foreign });
    pasteIntoField(other as ClipboardEvent, field);
    expect(other.defaultPrevented).toBe(false);
  });
});

describe("the remembered copy lies outside the vault by the draft journal's rules (issue #209)", () => {
  const text = "## Secret %%hidden%%\n";
  const storedKeys = () => Object.keys(localStorage).filter((k) => k.startsWith("plainva-editor-copy:"));

  it("is filed under its vault, one at a time, and \"Forget this vault\" clears exactly it", () => {
    copy(editor(text, "live", false, "/v/Notes"), 0, text.length);
    expect(storedKeys()).toHaveLength(1);
    expect(storedKeys()[0].startsWith(editorCopyVaultPrefix("/v/Notes"))).toBe(true);
    // The next copy, in another vault, replaces it.
    const clipboard = copy(editor(text, "live", false, "/v/Notes Archive"), 0, text.length);
    expect(storedKeys()).toHaveLength(1);
    expect(storedKeys()[0].startsWith(editorCopyVaultPrefix("/v/Notes Archive"))).toBe(true);
    // The desktop's sweep of a forgotten vault takes it only for that vault.
    expect(collectPerVaultLocalStorageKeys("/v/Notes", Object.keys(localStorage))).toEqual([]);
    expect(collectPerVaultLocalStorageKeys("/v/Notes Archive", Object.keys(localStorage))).toEqual(storedKeys());
    forgetEditorCopies("/v/Notes Archive");
    expect(storedKeys()).toEqual([]);
    expect(paste(editor(""), clipboard)).toBe(markdownToPlainText(text));
  });

  it("is known for a day, then a paste gets the text", () => {
    let now = Date.UTC(2026, 11, 18, 12);
    setCopyClockForTests(() => now);
    const clipboard = copy(editor(text), 0, text.length);
    now += COPY_KEPT_MS - 1;
    expect(paste(editor(""), clipboard)).toBe(text);
    now += 2;
    expect(paste(editor(""), clipboard)).toBe(markdownToPlainText(text));
    expect(storedKeys()).toEqual([]);
  });

  it("a copy larger than the storage's share is known only in the window that made it", () => {
    const big = `# Big\n\n${"word ".repeat(COPY_STORED_MAX_CHARS / 5)}\n`;
    const clipboard = copy(editor(big), 0, big.length);
    expect(storedKeys()).toEqual([]);
    expect(paste(editor(""), clipboard)).toBe(big);
    forgetCopyInThisWindowForTests();
    expect(paste(editor(""), clipboard)).toBe(markdownToPlainText(big));
  });
});

/** The text a filter chain of the editor makes of a drop's or a paste's text (CodeMirror's `textFilter`). */
const inputFilters = (view: EditorView, text: string) => view.state.facet(CMView.clipboardInputFilter).reduce((t, f) => f(t, view.state), text);
const idOf = (html: string) => new RegExp(`${COPY_ATTRIBUTE}="([^"]+)"`).exec(html)![1];

describe("what CodeMirror's own handlers do before they dispatch, the editor's handlers do too (review 1 of #209)", () => {
  /** A character typed into the DOM that the editor has not read yet (an IME composition, a held key). */
  function typedUnread(view: EditorView, char: string) {
    const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
    let node: Text | null = null;
    while (walker.nextNode()) node = walker.currentNode as Text;
    node!.nodeValue += char;
    document.getSelection()!.collapse(node!, node!.nodeValue!.length);
  }

  it("H1: a paste of a copy keeps text typed and not yet read, from the keyboard and from the menu", async () => {
    const clipboard = copy(editor("**bold**"), 0, 8);
    const formats = { plain: clipboard.getData("text/plain"), html: clipboard.getData("text/html") };
    const byKey = editor("hello");
    byKey.focus();
    byKey.dispatch({ selection: EditorSelection.cursor(5) });
    typedUnread(byKey, "X");
    fire(byKey, "paste", clipboard);
    expect(byKey.state.doc.toString()).toBe("helloX**bold**");
    const byMenu = editor("hello");
    byMenu.focus();
    byMenu.dispatch({ selection: EditorSelection.cursor(5) });
    typedUnread(byMenu, "X");
    pasteClipboardText(byMenu, formats);
    expect(byMenu.state.doc.toString()).toBe("helloX**bold**");
    // Another program's text from the menu: the same.
    const foreign = editor("hello");
    foreign.focus();
    foreign.dispatch({ selection: EditorSelection.cursor(5) });
    typedUnread(foreign, "X");
    pasteClipboardText(foreign, { plain: "bold", html: "" });
    expect(foreign.state.doc.toString()).toBe("helloXbold");
  });

  it("H1: a cut keeps text typed and not yet read", () => {
    const view = editor("hello\n\n**bold**");
    view.focus();
    view.dispatch({ selection: EditorSelection.single(7, 15) });
    const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
    let hello: Text | null = null;
    while (walker.nextNode()) if (walker.currentNode.nodeValue === "hello") hello = walker.currentNode as Text;
    // Appended, so the page's selection stays on the passage in the next line.
    hello!.appendData("X");
    fire(view, "cut", new Clipboard());
    expect(view.state.doc.toString()).toBe("helloX\n\n");
  });

  it("F8: the editor's input filters see what a copy inserts", () => {
    const clipboard = copy(editor("**bold**"), 0, 8);
    const target = editor("");
    target.dispatch({ effects: StateEffect.appendConfig.of(CMView.clipboardInputFilter.of((t) => t.toUpperCase())) });
    expect(paste(target, clipboard)).toBe("**BOLD**");
    const byMenu = editor("");
    byMenu.dispatch({ effects: StateEffect.appendConfig.of(CMView.clipboardInputFilter.of((t) => t.toUpperCase())) });
    pasteClipboardText(byMenu, { plain: clipboard.getData("text/plain"), html: clipboard.getData("text/html") });
    expect(byMenu.state.doc.toString()).toBe("**BOLD**");
  });

  it("F2: a selection with nothing readable (a fence line) is left to the platform's copy, as CodeMirror leaves it", () => {
    for (const doc of ["```", "  ```"]) {
      const clipboard = copy(editor(`${doc}\n`), 0, doc.length);
      expect(clipboard.getData("text/html"), doc).toBe("");
    }
  });

  it("F3: a copy whose selection the page holds outside the editor is not the editor's", () => {
    const view = editor("# Title\n");
    view.focus();
    view.dispatch({ selection: EditorSelection.single(0, 7) });
    const outside = document.createElement("p");
    outside.textContent = "outside";
    document.body.appendChild(outside);
    document.getSelection()!.selectAllChildren(outside);
    const clipboard = new Clipboard();
    fire(view, "copy", clipboard);
    expect(clipboard.getData("text/html")).toBe("");
  });

  it("M8/M9: in read mode (the phone's reader) a cut deletes nothing and a paste writes nothing", () => {
    const text = "# Title\n\nBody\n";
    const reader = editor(text, "live", true, "/vaults/A", { editable: false });
    const clipboard = copy(reader, 0, text.length, "cut");
    expect(reader.state.doc.toString()).toBe(text);
    expect(clipboard.getData("text/html")).toContain(COPY_ATTRIBUTE);
    paste(reader, clipboard, 0);
    expect(reader.state.doc.toString()).toBe(text);
    pasteClipboardText(reader, { plain: clipboard.getData("text/plain"), html: clipboard.getData("text/html") });
    expect(reader.state.doc.toString()).toBe(text);
  });

  it("M20: a paste the shell takes itself (a file, a link over a selection) is not also the copy's", () => {
    const clipboard = copy(editor("**bold**"), 0, 8);
    const target = editor("", "live", false, "/vaults/A", { deps: { handlePaste: () => true } });
    expect(paste(target, clipboard)).toBe("");
  });

  it("M32: the field of a table cell in the live preview takes a copy as its Markdown", () => {
    const clipboard = copy(editor("**bold** [[Note|n]]"), 0, 19);
    // The caret stays on the first line: a table under the caret shows its source.
    const doc = "Intro\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
    const view = editor(doc);
    forceFullParse(view, doc.length);
    const cell = view.dom.querySelector<HTMLTableElement>("table.cm-md-table")!.tBodies[0].rows[0].cells[1];
    cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    const field = view.dom.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input")!;
    expect(field).toBeTruthy();
    field.setSelectionRange(field.value.length, field.value.length);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: clipboard });
    field.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(field.value).toBe("2**bold** [[Note|n]]");
  });
});

describe("a copy, a cut and the start of a drag cost what they cost before, however large or deep (review 1 of #209, H2)", () => {
  it("the HTML built as the reading view builds it is made up to a size and a line prefix, one pass to tell", () => {
    expect(copyGetsRichHtml("a".repeat(COPY_RICH_HTML_MAX_CHARS))).toBe(true);
    expect(copyGetsRichHtml("a".repeat(COPY_RICH_HTML_MAX_CHARS + 1))).toBe(false);
    expect(copyGetsRichHtml(`${" ".repeat(COPY_RICH_HTML_MAX_PREFIX)}- x`)).toBe(true);
    expect(copyGetsRichHtml(`a\n${" ".repeat(COPY_RICH_HTML_MAX_PREFIX + 1)}- x`)).toBe(false);
    expect(copyGetsRichHtml(`${"> ".repeat(COPY_RICH_HTML_MAX_PREFIX / 2 + 1)}q`)).toBe(false);
    expect(copyGetsRichHtml(`\t${"\t".repeat(COPY_RICH_HTML_MAX_PREFIX)}x`)).toBe(false);
    // Space inside a line is no prefix.
    expect(copyGetsRichHtml(`x${" ".repeat(500)}y`)).toBe(true);
  });

  it("over the size: the HTML the editor gave before, with the id; the round trip is whole", () => {
    const block = "## Part **one**\n\n- [ ] task [[Note|n]]\n  - sub\n\n";
    const big = block.repeat(Math.ceil((COPY_RICH_HTML_MAX_CHARS + 1) / block.length));
    const clipboard = copy(editor(big), 0, big.length);
    const html = clipboard.getData("text/html");
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${markdownToHtml(big)}</div>`);
    expect(paste(editor(""), clipboard)).toBe(big);
  });

  it("deeper than the prefix: the HTML the editor gave before, also for the start of a drag", () => {
    const deep = Array.from({ length: COPY_RICH_HTML_MAX_PREFIX }, (_, i) => `${"  ".repeat(i)}- level ${i}`).join("\n");
    const clipboard = copy(editor(deep), 0, deep.length);
    const html = clipboard.getData("text/html");
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${markdownToHtml(deep)}</div>`);
    const view = editor(deep);
    view.focus();
    view.dispatch({ selection: EditorSelection.single(0, deep.length) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    const dragged = data.getData("text/html");
    expect(dragged).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(dragged)}">${markdownToHtml(deep)}</div>`);
  });

  it("an ordinary passage keeps the HTML built as the reading view builds it", () => {
    const text = "- a\n  - b\n    1. c\n";
    const html = copy(editor(text), 0, text.length).getData("text/html");
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${copyMarkdownToHtml(text)}</div>`);
  });
});

describe("the copy on the clipboard and the passage being dragged (review 1 of #209)", () => {
  function dragStart(view: EditorView, from: number, to: number): Clipboard {
    view.focus();
    view.dispatch({ selection: EditorSelection.single(from, to) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    return data;
  }

  it("F1: a drag does not displace the copy: a paste after it still gets the copy's Markdown", () => {
    const clipboard = copy(editor("# A **one**\n"), 0, 11);
    dragStart(editor("## B [[two]]\n"), 0, 12);
    expect(paste(editor(""), clipboard)).toBe("# A **one**");
    // In another window too (both stored, each in its own place).
    forgetCopyInThisWindowForTests();
    expect(paste(editor(""), clipboard)).toBe("# A **one**");
  });

  it("M13: \"Forget this vault\" clears that vault's copy and keeps another vault's", () => {
    const keys = () => Object.keys(localStorage).filter((k) => k.startsWith("plainva-editor-copy:"));
    copy(editor("# A\n", "live", false, "/v/A"), 0, 3);
    const dragged = dragStart(editor("# B\n", "live", false, "/v/B"), 0, 3);
    expect(keys()).toHaveLength(2);
    forgetEditorCopies("/v/A");
    expect(keys()).toHaveLength(1);
    expect(keys()[0].startsWith(editorCopyVaultPrefix("/v/B"))).toBe(true);
    const drop = new Clipboard();
    drop.setData("text/plain", dragged.getData("text/plain") || markdownToPlainText("# B"));
    drop.setData("text/html", dragged.getData("text/html"));
    forgetCopyInThisWindowForTests();
    const target = editor("");
    expect(dropIn({ dataTransfer: drop } as unknown as DragEvent, target)).toBe(false);
    expect(inputFilters(target, markdownToPlainText("# B"))).toBe("# B");
  });

  it("M14: a stored copy whose key names another vault than it says is not known", () => {
    const clipboard = copy(editor("# A **x**\n", "live", false, "/v/A"), 0, 9);
    const [key] = Object.keys(localStorage).filter((k) => k.startsWith("plainva-editor-copy:"));
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), vault: "/v/B" }));
    forgetCopyInThisWindowForTests();
    expect(paste(editor(""), clipboard)).toBe(markdownToPlainText("# A **x**"));
  });

  it("M17/M22: a drop that carries files is the shell's; a drop's copy is gone once its event is", async () => {
    const dragged = dragStart(editor("## B [[two]]\n"), 0, 12);
    const plain = markdownToPlainText("## B [[two]]");
    const data = { getData: (t: string) => (t === "text/html" ? dragged.getData("text/html") : plain), files: [new File(["x"], "x.txt")] };
    const target = editor("");
    expect(dropIn({ dataTransfer: data } as unknown as DragEvent, target)).toBe(false);
    expect(inputFilters(target, plain)).toBe(plain);
    const textOnly = { getData: data.getData, files: [] };
    dropIn({ dataTransfer: textOnly } as unknown as DragEvent, target);
    expect(inputFilters(target, plain)).toBe("## B [[two]]");
    dropIn({ dataTransfer: textOnly } as unknown as DragEvent, target);
    await Promise.resolve();
    expect(inputFilters(target, plain)).toBe(plain);
  });
});

describe("the clipboard API's ways (review 1 of #209)", () => {
  it("F5: a web view that refuses HTML through the clipboard API gets the text", async () => {
    const written: string[] = [];
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const hadItem = "ClipboardItem" in globalThis;
    (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem ??= class { constructor(readonly items: unknown) {} };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => { throw new Error("NotAllowedError"); }, writeText: async (t: string) => { written.push(t); } } });
    try {
      await writeNoteCopy("# Title [[Note|n]]", "/vaults/A");
      expect(written).toEqual([markdownToPlainText("# Title [[Note|n]]")]);
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      if (!hadItem) delete (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem;
    }
  });

  it("F6: where the editor's copy cannot run, the menu is told so and writes the selected text itself", async () => {
    const view = editor("");
    const exec = (document as unknown as { execCommand?: unknown }).execCommand;
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    try {
      await expect(copyFromEditable({ kind: "contenteditable", el: view.contentDOM, selStart: null, selEnd: null }, false)).resolves.toBe(false);
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = exec;
    }
  });
});

describe("a passage begun at the first letter of a heading takes its hidden marks (review 1 of #209, F9)", () => {
  const text = "Intro\n\n## Steps **now**\n\n- item\n";
  const at = text.indexOf("Steps");

  it("from the first letter to past the line: the heading from the line's start, in a copy and a cut", () => {
    expect(paste(editor(""), copy(editor(text), at, text.length))).toBe(text.slice(at - 3));
    const view = editor(text);
    copy(view, at, text.length, "cut");
    expect(view.state.doc.toString()).toBe(text.slice(0, at - 3));
    // In a quote too.
    const quoted = "> ### Q\n> more\n";
    expect(paste(editor(""), copy(editor(quoted), 6, quoted.length))).toBe(quoted);
  });

  it("a word of the heading, a passage from inside its text, the source mode and a paragraph stay as selected", () => {
    expect(paste(editor(""), copy(editor(text), at, at + 5))).toBe("Steps");
    expect(paste(editor(""), copy(editor(text), at + 1, text.length))).toBe(text.slice(at + 1));
    expect(paste(editor(""), copy(editor(text, "source"), at, text.length))).toBe(text.slice(at));
    expect(copyStart(editor("ab cd\n").state, 3, 6)).toBe(3);
    expect(copyStart(editor("#tag rest\n").state, 5, 10)).toBe(5);
    expect(copyStart(editor("####### seven\n").state, 8, 14)).toBe(8);
  });
});
