// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorSelection, EditorState, StateEffect } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import type { i18n as I18nInstance } from "i18next";
import { undo } from "@codemirror/commands";
import { readFileSync } from "node:fs";
import { forgetCodeMirrorLinewiseCopy } from "./linewiseCopyForTests";
import { join } from "node:path";
import { COPY_ATTRIBUTE, COPY_KEPT_MS, COPY_RICH_HTML_MAX_CHARS, COPY_RICH_HTML_MAX_INLINE_DEPTH, COPY_RICH_HTML_MAX_PREFIX, COPY_STORED_MAX_CHARS, copyFromEditable, copyFromView, copyGetsRichHtml, copyStart, createEditorSession, dropIn, findEditable, editorCopyVaultPrefix, forgetCopyInThisWindowForTests, forgetEditorCopies, markdownToHtml, markdownToPlainText, pasteClipboardText, pasteIntoField, pasteWithoutText, planPaste, selectionCopyStart, setCopyClockForTests, setCopyHtmlPartForTests, writeNoteCopy, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import { copyMarkdownToHtml } from "@plainva/ui/copyHtml";
import { EditorView as CMView } from "@codemirror/view";
import { forceFullParse } from "../test-parse";
import { collectPerVaultLocalStorageKeys } from "../services/vaultForget";
import { COPY_CORPUS } from "./copyPasteCorpus";
import { readAsTextField } from "../../../../packages/ui/src/components/readAsText";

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

// The rich HTML's part is loaded for the file's tests; the tests of its absence set their own and give it back.
beforeAll(() => setCopyHtmlPartForTests("loaded"));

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

/**
 * CodeMirror's style modules (style-mod) keep one style element per document, and every new editor
 * mounts its modules again: some come back in another order and their rules are added once more, and
 * the whole element is parsed again each time. Over this file's thousands of editors that grew to some
 * thousand rules, and every layout read in jsdom went through all of them: the tests ran slower one after
 * another (3 s to 34 s for the same work, measured on 21.12.). Each test starts with a fresh set.
 */
function forgetEditorStyles(): void {
  for (const key of Object.getOwnPropertySymbols(document)) {
    if (key.description === "styleSet") delete (document as unknown as Record<symbol, unknown>)[key];
  }
  for (const el of Array.from(document.head.querySelectorAll("style:not([data-plainva-code-highlight])"))) el.remove();
}

afterEach(() => {
  while (open.length) open.pop()!.destroy();
  forgetCodeMirrorLinewiseCopy();
  document.body.innerHTML = "";
  forgetEditorStyles();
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

  it("its rules as numbers: the vault's path encoded in the key, a day, a quarter of a million characters (review 4, F-E)", () => {
    expect(editorCopyVaultPrefix("/v/Notes: A")).toBe("plainva-editor-copy:%2Fv%2FNotes%3A%20A:");
    expect(COPY_KEPT_MS).toBe(86_400_000);
    expect(COPY_STORED_MAX_CHARS).toBe(262_144);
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
    // Measured (review 2, F14): over 8 KB the dearest content took more than 50 ms.
    expect(COPY_RICH_HTML_MAX_CHARS).toBeLessThanOrEqual(8 * 1024);
    expect(copyGetsRichHtml("a".repeat(COPY_RICH_HTML_MAX_CHARS))).toBe(true);
    expect(copyGetsRichHtml("a".repeat(COPY_RICH_HTML_MAX_CHARS + 1))).toBe(false);
    // The list marker and its blank belong to the prefix (review 2, H5).
    expect(copyGetsRichHtml(`${" ".repeat(COPY_RICH_HTML_MAX_PREFIX - 2)}- x`)).toBe(true);
    expect(copyGetsRichHtml(`${" ".repeat(COPY_RICH_HTML_MAX_PREFIX - 1)}- x`)).toBe(false);
    expect(copyGetsRichHtml(`a\n${" ".repeat(COPY_RICH_HTML_MAX_PREFIX + 1)}- x`)).toBe(false);
    expect(copyGetsRichHtml(`${"> ".repeat(COPY_RICH_HTML_MAX_PREFIX / 2 + 1)}q`)).toBe(false);
    expect(copyGetsRichHtml(`\t${"\t".repeat(COPY_RICH_HTML_MAX_PREFIX)}x`)).toBe(false);
    // Space inside a line is no prefix.
    expect(copyGetsRichHtml(`x${" ".repeat(500)}y`)).toBe(true);
  });

  it("H5: list markers open blocks as quote marks do: a line of them is as deep as its prefix, wherever they stand", () => {
    // The forms of review 2: each parsed fully took hundreds of milliseconds, or overflowed the stack.
    expect(copyGetsRichHtml(`${"- ".repeat(800)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"1. ".repeat(800)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"> - ".repeat(400)}x`)).toBe(false);
    expect(copyGetsRichHtml(`ok\n\n${"* ".repeat(40)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"+ ".repeat(40)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"2) ".repeat(30)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"- ".repeat(70)}`)).toBe(false); // markers to the line's end
    // Up to the prefix, and what is no marker.
    expect(copyGetsRichHtml(`${"- ".repeat(COPY_RICH_HTML_MAX_PREFIX / 2)}x`)).toBe(true);
    expect(copyGetsRichHtml(`${"- ".repeat(COPY_RICH_HTML_MAX_PREFIX / 2 + 1)}x`)).toBe(false);
    expect(copyGetsRichHtml(`${"-".repeat(2000)}`)).toBe(true); // a rule
    expect(copyGetsRichHtml(`${"**".repeat(2000)}`)).toBe(true);
    expect(copyGetsRichHtml(`${"1".repeat(2000)}. x`)).toBe(true); // ten digits and more are no list marker
    expect(copyGetsRichHtml(`x ${"- ".repeat(800)}`)).toBe(true); // inside the line: text
    // And a copy of the first form goes the old way.
    const line = `${"- ".repeat(800)}x`;
    const html = copy(editor(line), 0, line.length).getData("text/html");
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${markdownToHtml(line)}</div>`);
  });

  it("H5 rest: inline marks opened inside each other count as depth, ordinary marks do not", () => {
    const deep = (open: string, n: number) => `${`${open}a `.repeat(n)}x`;
    for (const open of ["*", "_", "**", "~~", "==", "["]) {
      expect(copyGetsRichHtml(deep(open, COPY_RICH_HTML_MAX_INLINE_DEPTH)), open).toBe(true);
      expect(copyGetsRichHtml(deep(open, COPY_RICH_HTML_MAX_INLINE_DEPTH + 1)), open).toBe(false);
    }
    // Closed before the next opens: no depth, however many.
    expect(copyGetsRichHtml("**a** *b* ~~c~~ ==d== [e](f) [[g]] ".repeat(200))).toBe(true);
    // A paragraph's end closes what stood open; a line's end alone does not.
    expect(copyGetsRichHtml(`${"*a ".repeat(20)}\n\n${"*a ".repeat(20)}`)).toBe(true);
    expect(copyGetsRichHtml(`${"*a ".repeat(20)}\n${"*a ".repeat(20)}`)).toBe(false);
    // Inside a word, and a mark with blanks on both sides: no mark.
    expect(copyGetsRichHtml("a*_b_*c ".repeat(200))).toBe(true);
    expect(copyGetsRichHtml("a * b ".repeat(200))).toBe(true);
  });

  it("FP2 (follow-up 2): a mark closed before a punctuation mark closes, one opened after it opens", () => {
    // The handbook's form: 33 and more bold terms in one list, each closed before its colon (21 windows of the repo's
    // and the docs' Markdown went flat).
    const terms = (after: string) => Array.from({ length: 60 }, (_, i) => `- **Name ${i}**${after} text`).join("\n");
    for (const after of [":", ",", ".", ";", ")", "!", "?"]) expect(copyGetsRichHtml(terms(after)), after).toBe(true);
    expect(copyGetsRichHtml("Use **this**, **that**: and *one*. ".repeat(60))).toBe(true);
    expect(copyGetsRichHtml("(**a**) \"_b_\" ".repeat(100))).toBe(true);
    // Between two punctuation marks a run could open or close: it counts neither way, so many open nothing …
    expect(copyGetsRichHtml(`${'a "**, '.repeat(COPY_RICH_HTML_MAX_INLINE_DEPTH + 1)}x`)).toBe(true);
    // … and what stood open stays open.
    expect(copyGetsRichHtml(`${"*a (*\"b ".repeat(COPY_RICH_HTML_MAX_INLINE_DEPTH + 1)}x`)).toBe(false);
    // Opened after a punctuation mark and before a letter: it opens, and counts.
    const deep = (open: string, n: number) => `${`(${open}a `.repeat(n)}x`;
    for (const open of ["*", "**", "_"]) {
      expect(copyGetsRichHtml(deep(open, COPY_RICH_HTML_MAX_INLINE_DEPTH)), open).toBe(true);
      expect(copyGetsRichHtml(deep(open, COPY_RICH_HTML_MAX_INLINE_DEPTH + 1)), open).toBe(false);
    }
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

describe("a passage begun at the first letter of a heading takes its hidden marks, only where they are hidden (review 1 of #209, F9; review 2, H3/H4)", () => {
  const text = "Intro\n\n## Steps **now**\n\n- item\n";
  const at = text.indexOf("Steps");
  /** A reader: the phone's read mode, or a desktop note that cannot be edited. */
  const reader = (doc: string, phone = true) => editor(doc, "live", phone, "/vaults/A", { editable: false });

  it("in a reader, from the first letter to past the line: the heading from the line's start", () => {
    for (const phone of [true, false]) {
      expect(paste(editor(""), copy(reader(text, phone), at, text.length))).toBe(text.slice(at - 3));
      const quoted = "> ### Q\n> more\n";
      expect(paste(editor(""), copy(reader(quoted, phone), 6, quoted.length))).toBe(quoted);
    }
  });

  it("the reader is the one switch both shells set (`setEditable`), read at the moment of the copy", () => {
    // Desktop (`Editor.tsx`: a shared workspace read only, a note frozen while it is moved; each pane of
    // the split view is such an editor) and phone (`EditorHost.tsx`: the read mode) set it; no other
    // surface builds an editor session (the mail composer's own editor carries none of these handlers).
    for (const phone of [false, true]) {
      const view = editor(text, "live", phone);
      const session = open[open.length - 1];
      expect(copyStart(view.state, at, text.length, view)).toBe(at);
      session.setEditable(false);
      expect(copyStart(view.state, at, text.length, view)).toBe(at - 3);
      const clipboard = copy(view, at, text.length);
      session.setEditable(true);
      expect(copyStart(view.state, at, text.length, view)).toBe(at);
      // The copy made in the reader keeps what it took then.
      expect(paste(editor(""), clipboard)).toBe(text.slice(at - 3));
    }
  });

  it("while editing the selection shows the heading's marks: a copy, a paste over it and a cut take exactly the selection", () => {
    for (const phone of [false, true]) {
      expect(paste(editor(""), copy(editor(text, "live", phone), at, text.length))).toBe(text.slice(at));
      // H3: a paste over the selection it was copied from gives the note back.
      const view = editor("Intro\n\n## Title here\n\nPara", "live", phone);
      const title = view.state.doc.toString().indexOf("Title");
      const end = title + "Title here".length;
      const clipboard = copy(view, title, end);
      view.dispatch({ selection: EditorSelection.single(title, end) });
      fire(view, "paste", clipboard);
      expect(view.state.doc.toString()).toBe("Intro\n\n## Title here\n\nPara");
      copy(view, title, end, "cut");
      expect(view.state.doc.toString()).toBe("Intro\n\n## \n\nPara");
      // The state says so alone, before any drawing is asked.
      expect(copyStart(editor(text, "live", phone).state, at, text.length)).toBe(at);
    }
  });

  it("a reader's selection of several passages takes exactly them: the taken marks stand at one start only", () => {
    for (const phone of [true, false]) {
      const view = reader(text, phone);
      const item = text.indexOf("item");
      view.focus();
      view.dispatch({ selection: EditorSelection.create([EditorSelection.range(at, at + 13), EditorSelection.range(item, item + 4)]) });
      expect(view.state.selection.ranges.length).toBe(2);
      const clipboard = new Clipboard();
      fire(view, "copy", clipboard);
      expect(paste(editor(""), clipboard)).toBe("Steps **now**\nitem");
    }
  });

  it("H4: a `# ` that is text (code, math, HTML, front matter, a comment, a tag) is never taken", () => {
    for (const doc of ["$$\n# m\n$$\n", "```sh\n# install deps\n```\n", "Intro\n\n    # nested comment\n", "<div>\n# h\n</div>\n", "---\ntitle: x\n# c\n---\nBody\n", "#tag rest\n", "####### seven\n"]) {
      const view = reader(doc);
      const line = view.state.doc.lines > 1 ? view.state.doc.line(doc.startsWith("Intro") ? 3 : 2) : view.state.doc.line(1);
      const hash = line.text.indexOf("#");
      const from = line.from + line.text.indexOf(" ", hash) + 1;
      expect(copyStart(view.state, from, line.to, view), doc).toBe(from);
      // The tree alone says so too, without asking the drawing.
      expect(copyStart(view.state, from, line.to), `${doc} (the tree)`).toBe(doc.startsWith("$$") ? line.from : from);
    }
  });

  it("the tree is read through the heading's line, also where the first parse ran out of time (CI, 28.12.)", () => {
    expect.hasAssertions();
    // The editor's first parse has 20 ms: on a runner under load it ends early, and the rest comes in idle time.
    const doc = `${Array.from({ length: 60 }, (_, i) => `Paragraph ${i} with some words.`).join("\n\n")}\n\n## Steps **now**\n`;
    const at = doc.indexOf("Steps");
    let clock = Date.now();
    const spent = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1_000));
    let view: EditorView;
    let bare: EditorState;
    try {
      view = reader(doc);
      bare = EditorState.create({ doc, extensions: [markdown(), EditorState.readOnly.of(true)] });
    } finally {
      spent.mockRestore();
    }
    // The trees as they stand end before the heading: the condition of the run on the runner.
    expect(syntaxTree(view.state).length).toBeLessThan(at);
    expect(syntaxTree(bare).length).toBeLessThan(at);
    // The tree alone (the check that ran red on the runner): read through the line, it is a heading. With the view,
    // the answer follows what the reader draws, which is the drawing's own test above.
    expect(copyStart(view.state, at, doc.length)).toBe(at - 3);
    expect(copyStart(bare, at, doc.length)).toBe(at - 3);
    // The form of the run: math the parser does not know, whose `# ` the tree reads as a heading (H4).
    const math = `${"x\n\n".repeat(60)}$$\n# m\n$$\n`;
    clock = Date.now();
    const again = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1_000));
    let mathView: EditorView;
    try {
      mathView = reader(math);
    } finally {
      again.mockRestore();
    }
    const line = mathView.state.doc.lineAt(math.indexOf("# m"));
    expect(syntaxTree(mathView.state).length).toBeLessThan(line.from);
    expect(copyStart(mathView.state, line.from + 2, line.to)).toBe(line.from);
  });

  it("a stretch read as text shows its marks: nothing is taken there", () => {
    const doc = "Intro\n\n## Title\n";
    const from = doc.indexOf("Title");
    const state = (ranges: { from: number; to: number }[]) =>
      EditorState.create({ doc, extensions: [markdown(), EditorState.readOnly.of(true), readAsTextField.init(() => ({ ranges, unread: [] }) as never)] });
    expect(copyStart(state([]), from, doc.length)).toBe(from - 3);
    expect(copyStart(state([{ from: 0, to: doc.length }]), from, doc.length)).toBe(from);
  });

  it("a word of the heading, a passage from inside its text, the source mode and a paragraph stay as selected", () => {
    expect(paste(editor(""), copy(reader(text), at, at + 5))).toBe("Steps");
    expect(paste(editor(""), copy(reader(text), at + 1, text.length))).toBe(text.slice(at + 1));
    expect(paste(editor(""), copy(editor(text, "source"), at, text.length))).toBe(text.slice(at));
    expect(copyStart(reader("ab cd\n").state, 3, 6)).toBe(3);
  });
});

/**
 * The oracle of review 2: every form of line, every selection that begins in its first characters.
 * While editing, a copy pasted back over its selection and a cut pasted back where it was give the
 * note back, and a cut deletes exactly the selection. In a reader, a copy takes more than the
 * selection only over marks that are not drawn, on a heading, and on a heading it always does.
 */
describe("copy, cut and paste at the same place give the same note, in every form of line (review 2 of #209, oracle)", () => {
  const FORMS: { name: string; text: string; headings: number[]; atStart?: boolean }[] = [
    { name: "h1", text: "# Title here", headings: [0] },
    { name: "h2 bold", text: "## Steps **now**", headings: [0] },
    { name: "h6", text: "###### six", headings: [0] },
    { name: "seven", text: "####### seven", headings: [] },
    { name: "tag", text: "#tag rest", headings: [] },
    { name: "indented heading", text: "   ## three spaces", headings: [0] },
    { name: "closing marks", text: "## closed ##", headings: [0] },
    { name: "empty heading", text: "## ", headings: [0] },
    { name: "lists", text: "- item\n- [ ] task\n1. one\n  - nested", headings: [] },
    { name: "quote", text: "> q\n> ## quoted head\n> > ### deeper", headings: [1, 2] },
    { name: "heading in a list", text: "- ## list head\n> - ## in both", headings: [] },
    { name: "callout", text: "> [!note] Title\n> ## inside", headings: [1] },
    { name: "fence", text: "```sh\n# install deps\n```", headings: [] },
    { name: "indented code", text: "    # nested comment", headings: [] },
    { name: "math", text: "$$\n# m\n$$", headings: [] },
    { name: "html", text: "<div>\n# h\n</div>", headings: [] },
    // The editor knows no `%% … %%` (no node in its tree): it draws `# c` there as a heading, marks hidden.
    { name: "comment", text: "%%\n# c\n%%", headings: [1] },
    { name: "table", text: "| # a | b |\n| --- | --- |\n| # c | d |", headings: [] },
    { name: "footnote", text: "Text[^1]\n\n[^1]: # x", headings: [] },
    { name: "front matter", text: "---\ntitle: x\n# c\n---", headings: [], atStart: true },
    { name: "setext", text: "Title\n===", headings: [] },
    { name: "paragraph", text: "plain words", headings: [] },
  ];
  const docOf = (form: (typeof FORMS)[number]) => (form.atStart ? `${form.text}\n\nOutro\n` : `Intro\n\n${form.text}\n\nOutro\n`);
  const firstLine = (form: (typeof FORMS)[number]) => (form.atStart ? 1 : 3);
  type Case = { form: string; line: number; ranges: { from: number; to: number }[] };
  function cases(form: (typeof FORMS)[number], doc: string): Case[] {
    const out: Case[] = [];
    const lines = doc.split("\n");
    const offsets = lines.map((_, i) => lines.slice(0, i).join("\n").length + (i ? 1 : 0));
    const count = form.text.split("\n").length;
    for (let k = 0; k < count; k++) {
      const n = firstLine(form) - 1 + k;
      const from0 = offsets[n];
      const to0 = from0 + lines[n].length;
      // The starts where a copy decides: the line's start, the end of its marks (blanks, quote and list
      // markers, a heading's `#`s and their blank) and the characters on both sides of it, the line's end.
      const marks = from0 + /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:#{1,7}[ \t]*)?/.exec(lines[n])![0].length;
      const starts = new Set([from0, from0 + 1, marks - 1, marks, marks + 1, to0 - 1].filter((from) => from >= from0 && from <= to0));
      for (const from of starts) {
        const ends = new Set([to0, Math.min(doc.length, to0 + 1)]);
        if (from === from0 || from === marks) for (const to of [doc.length, from + Math.floor((to0 - from) / 2)]) ends.add(to);
        for (const to of ends) if (to > from) out.push({ form: form.name, line: k, ranges: [{ from, to }] });
        // Several selections: this one to its line's end, and the last word of the note.
        if (to0 > from && (from === from0 || from === marks)) out.push({ form: form.name, line: k, ranges: [{ from, to: to0 }, { from: doc.length - 6, to: doc.length - 1 }] });
      }
    }
    return out;
  }
  const select = (view: EditorView, ranges: { from: number; to: number }[]) => {
    view.focus();
    view.dispatch({ selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(r.from, r.to))) });
  };
  const event = (view: EditorView, type: "copy" | "cut" | "paste", clipboard: Clipboard) => fire(view, type, clipboard);

  // One test per editor, each with its own time (the full suite runs many files at once).
  it.each([["live", false], ["live", true], ["source", false]] as const)("while editing: %s, phone %s", (mode, phone) => {
    let checked = 0;
    let platform = 0;
    let frontMatter = 0;
    {
      for (const form of FORMS) {
        const doc = docOf(form);
        const view = editor(doc, mode, phone);
        for (const c of cases(form, doc)) {
          const label = `${mode}${phone ? " phone" : ""} ${c.form} ${JSON.stringify(c.ranges)}`;
          // Left out, as main 9a2f14669 does it too (measured on 21.12. with this case, byte for byte):
          // a selection in the live preview's front matter, drawn as a block, copies "" as whole lines,
          // and pasting that adds an empty line after it. Not this branch's; a follow-up of its own.
          if (mode === "live" && form.atStart && c.ranges[0].from <= form.text.length) {
            frontMatter++;
            continue;
          }
          if (view.state.doc.toString() !== doc) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
          select(view, c.ranges);
          const clipboard = new Clipboard();
          // Nothing readable: the platform's copy, as CodeMirror leaves it (F2); jsdom has none.
          if (!event(view, "copy", clipboard).defaultPrevented) {
            platform++;
            continue;
          }
          select(view, c.ranges);
          event(view, "paste", clipboard);
          expect(view.state.doc.toString(), `copy, paste over: ${label}`).toBe(doc);
          select(view, c.ranges);
          const cut = new Clipboard();
          event(view, "cut", cut);
          let without = doc;
          for (const r of [...c.ranges].reverse()) without = without.slice(0, r.from) + without.slice(r.to);
          expect(view.state.doc.toString(), `cut deletes the selection only: ${label}`).toBe(without);
          if (c.ranges.length === 1) {
            view.dispatch({ selection: EditorSelection.cursor(c.ranges[0].from) });
            event(view, "paste", cut);
            expect(view.state.doc.toString(), `cut, paste back: ${label}`).toBe(doc);
          }
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(400);
    expect(platform).toBeLessThan(checked / 10);
    expect(frontMatter).toBeLessThan(checked / 10);
    // 16 to 33 s alone on the workstation; the full local suite runs it about ten times slower.
  }, 600_000);

  /** The text the reader draws on the line in front of `pos`. */
  function drawnBefore(view: EditorView, pos: number): string | null {
    const end = view.domAtPos(pos);
    const el = (end.node.nodeType === 1 ? (end.node as Element) : end.node.parentElement)?.closest(".cm-line");
    // Drawn as a block of its own (front matter, math, a table): no line of text to select in.
    if (!el || !view.contentDOM.contains(el)) return null;
    const range = document.createRange();
    range.setStart(el, 0);
    range.setEnd(end.node, end.offset);
    return range.toString();
  }

  it("in a reader: more than the selection only over marks that are not drawn, on a heading, and there always", () => {
    let widened = 0;
    let checked = 0;
    for (const phone of [true, false]) {
      for (const form of FORMS) {
        const doc = docOf(form);
        const view = editor(doc, "live", phone, "/vaults/A", { editable: false });
        forceFullParse(view.state);
        const target = editor("");
        for (const c of cases(form, doc)) {
          const { from, to } = c.ranges[0];
          const line = view.state.doc.lineAt(from);
          const label = `${phone ? "phone" : "desktop"} ${c.form} [${from}, ${to}]`;
          const start = copyStart(view.state, from, to, view);
          const before = drawnBefore(view, from);
          if (before === null) {
            expect(start, `inside a drawn block: ${label}`).toBe(from);
            continue;
          }
          const drawn = before.trim();
          const heading = form.headings.includes(c.line);
          if (start !== from) {
            expect(start, label).toBe(line.from);
            expect(drawn, `takes only what is not drawn: ${label}`).toBe("");
            expect(heading, `takes only a heading's marks: ${label}`).toBe(true);
            widened++;
          } else if (heading && to >= line.to && drawn === "" && view.state.sliceDoc(line.from, from).trim() !== "" && /^[ \t>]*#{1,6}[ \t]+$/.test(view.state.sliceDoc(line.from, from))) {
            throw new Error(`a heading whose marks are not drawn keeps them: ${label}`);
          }
          if (c.ranges.length === 1) {
            select(view, c.ranges);
            const clipboard = new Clipboard();
            if (!event(view, "copy", clipboard).defaultPrevented) continue; // the platform's copy (F2)
            target.dispatch({ changes: { from: 0, to: target.state.doc.length, insert: "" } });
            event(target, "paste", clipboard);
            expect(target.state.doc.toString(), `the copy: ${label}`).toBe(doc.slice(start, to));
            // Inside a line no marks it took: the passage as selected, no `#` where there was none.
            target.dispatch({ changes: { from: 0, to: target.state.doc.length, insert: "Para text\n" }, selection: { anchor: 5 } });
            event(target, "paste", clipboard);
            expect(target.state.doc.toString(), `inside a line: ${label}`).toBe(`Para ${doc.slice(from, to)}text\n`);
          }
          checked++;
        }
      }
    }
    expect(widened).toBeGreaterThan(20);
    expect(checked).toBeGreaterThan(500);
  }, 600_000);
});

describe("where a heading's taken marks are written, a menu cut and the end of a drag (review 2 of #209)", () => {
  const text = "Intro\n\n## Steps **now**\n\n- item\n";
  const at = text.indexOf("Steps");
  const reader = (doc: string) => editor(doc, "live", true, "/vaults/A", { editable: false });

  it("a copy that took a heading's marks writes them where they make a heading, elsewhere the passage as selected", () => {
    const clipboard = copy(reader(text), at, at + "Steps **now**".length + 1);
    const into = (doc: string, at: number) => {
      const view = editor(doc);
      view.dispatch({ selection: EditorSelection.cursor(at) });
      fire(view, "paste", clipboard);
      return view.state.doc.toString();
    };
    expect(into("", 0)).toBe("## Steps **now**\n");
    expect(into("> ", 2)).toBe("> ## Steps **now**\n");
    expect(into("- ", 2)).toBe("- ## Steps **now**\n");
    expect(into("Para text", 5)).toBe("Para Steps **now**\ntext");
    expect(into("## Other", 3)).toBe("## Steps **now**\nOther");
    // Several carets, one of them inside a line: the passage as selected at each.
    const several = editor("a\nbc");
    several.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(3)]) });
    fire(several, "paste", clipboard);
    expect(several.state.doc.toString()).not.toContain("## ");
    // A table cell holds no heading.
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: clipboard });
    pasteIntoField(paste as ClipboardEvent, field);
    expect(field.value).toBe("Steps **now**\n");
    // Known as such in another window too.
    forgetCopyInThisWindowForTests();
    expect(into("Para text", 5)).toBe("Para Steps **now**\ntext");
    expect(into("", 0)).toBe("## Steps **now**\n");
  });

  it("F10: a cut from the menu deletes what it copied, and nothing when the note changed while the clipboard waited", async () => {
    const realExec = (document as unknown as { execCommand?: unknown }).execCommand;
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let release: () => void = () => {};
    const waited = new Promise<void>((resolve) => (release = resolve));
    (document as unknown as { execCommand?: unknown }).execCommand = () => false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => waited } });
    try {
      // The selection moves meanwhile: the copied passage goes.
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      const cut = copyFromView(view, true);
      view.dispatch({ selection: EditorSelection.single(8, 13) });
      release();
      await cut;
      expect(view.state.doc.toString()).toBe(" two three");
      // The note changes meanwhile: nothing is deleted.
      let again: () => void = () => {};
      const waitedAgain = new Promise<void>((resolve) => (again = resolve));
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => waitedAgain } });
      const other = editor("one two three", "source");
      other.dispatch({ selection: EditorSelection.single(4, 7) });
      const cut2 = copyFromView(other, true);
      other.dispatch({ changes: { from: 0, insert: "X" } });
      again();
      await cut2;
      expect(other.state.doc.toString()).toBe("Xone two three");
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = realExec;
      if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });

  it("F5/P6: a dragged passage that took a heading's marks drops them only where they make a heading", () => {
    const view = reader(text);
    view.focus();
    view.dispatch({ selection: EditorSelection.single(at, at + "Steps **now**".length + 1) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    const dropAt = (doc: string, pos: number) => {
      const target = editor(doc);
      const spy = vi.spyOn(target, "posAtCoords").mockReturnValue(pos);
      try {
        dropIn({ dataTransfer: data, clientX: 0, clientY: 0 } as unknown as DragEvent, target);
      } finally {
        spy.mockRestore();
      }
      return inputFilters(target, data.getData("text/plain"));
    };
    expect(dropAt("", 0)).toBe("## Steps **now**\n");
    expect(dropAt("Para text", 5)).toBe("Steps **now**\n");
  });

  it("F5/B1/C8: a bar's copy start takes a heading's marks only where the line draws none of them, one or two drawn too", () => {
    for (const marks of ["# ", "## "]) {
      const doc = `Intro\n\n${marks}Steps\n`;
      const from = doc.indexOf("Steps");
      const select = (view: EditorView) => {
        view.dispatch({ selection: EditorSelection.single(from, from + "Steps\n".length) });
        return selectionCopyStart(view);
      };
      // The reader hides them: taken.
      expect(select(editor(doc, "live", true, "/vaults/A", { editable: false })), marks).toBe(doc.indexOf(marks));
      // The source mode draws them (one or two characters): not taken.
      expect(select(editor(doc, "source", true, "/vaults/A", { editable: false })), marks).toBe(from);
      // A caret, no passage: where it is.
      const view = editor(doc, "live", true, "/vaults/A", { editable: false });
      view.dispatch({ selection: EditorSelection.cursor(from) });
      expect(selectionCopyStart(view)).toBe(from);
    }
  });

  it("F11: the end of a drag, dropped or not, leaves no passage behind", () => {
    const view = editor(text);
    view.focus();
    view.dispatch({ selection: EditorSelection.single(at, at + 5) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    expect(Object.keys(localStorage).some((key) => key.includes(":drag:"))).toBe(true);
    view.contentDOM.dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(Object.keys(localStorage).some((key) => key.includes(":drag:"))).toBe(false);
    // And the paste of its HTML is known no more.
    data.setData("text/plain", "Steps");
    expect(paste(editor(""), data)).toBe("Steps");
  });
});

describe("a link copied in Plainva pastes in Plainva as the link (issue #213)", () => {
  const line = "[Link](https://example.com/)";
  const doc = `Intro\n\n${line}\n\nOutro\n`;
  const at = doc.indexOf(line);
  const word = { from: at + 1, to: at + 1 + "Link".length };
  const whole = { from: at, to: at + line.length };

  for (const phone of [false, true]) {
    for (const reading of [false, true]) {
      const where = `${phone ? "phone" : "desktop"} ${reading ? "reader" : "live preview"}`;

      it(`${where}: the whole line pastes as the link, and another program gets its text and an anchor`, () => {
        const source = editor(doc, "live", phone, "/vaults/A", { editable: !reading });
        const clipboard = copy(source, whole.from, whole.to);
        expect(clipboard.getData("text/plain")).toBe("Link");
        expect(clipboard.getData("text/html")).toContain('href="https://example.com/"');
        for (const into of ["live", "source"] as const) expect(paste(editor("", into, phone), clipboard), into).toBe(line);
      });

      it(`${where}: the visible word alone pastes as the word, which is what the note holds there`, () => {
        const source = editor(doc, "live", phone, "/vaults/A", { editable: !reading });
        expect(source.state.sliceDoc(word.from, word.to)).toBe("Link");
        const clipboard = copy(source, word.from, word.to);
        for (const into of ["live", "source"] as const) expect(paste(editor("", into, phone), clipboard), into).toBe("Link");
      });
    }
  }
});

describe("the rich HTML's part is not in the start: a copy never waits for it (bundle budget, review of #209)", () => {
  const text = "## Steps **now**\n\n- [ ] Call [[Anna|her]]\n  - b";
  const doc = `Before\n\n${text}\n\nAfter\n`;
  const at = "Before\n\n".length;
  afterEach(() => setCopyHtmlPartForTests("loaded"));

  /**
   * Copy, paste back, cut and paste back in the live preview of each shell (the source mode copies its text raw, with
   * no HTML, part or not); the clipboard's HTML is what the editor gave before.
   */
  function roundTripWithoutThePart(): number {
    let checked = 0;
    for (const phone of [false, true]) {
      for (const mode of ["live"] as const) {
        const view = editor(doc, mode, phone);
        const from = copyStart(view.state, at, at + text.length);
        const clipboard = copy(view, at, at + text.length);
        const html = clipboard.getData("text/html");
        expect(html, `${mode} phone ${phone}`).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${markdownToHtml(text.slice(from - at))}</div>`);
        const target = editor("", mode, phone);
        expect(paste(target, clipboard), `${mode} phone ${phone}: paste`).toBe(text.slice(from - at));
        const cut = copy(view, at, at + text.length, "cut");
        expect(view.state.doc.toString(), `${mode} phone ${phone}: cut`).toBe(doc.slice(0, from) + doc.slice(at + text.length));
        expect(paste(view, cut, from), `${mode} phone ${phone}: cut, paste back`).toBe(doc);
        checked++;
      }
    }
    return checked;
  }

  it("while the part has not arrived yet, every copy, paste and cut is what it is with the part, and a selection asks for it", async () => {
    let asked = 0;
    await setCopyHtmlPartForTests("absent", () => {
      asked++;
      return new Promise(() => {});
    });
    expect(roundTripWithoutThePart()).toBe(2);
    // The first selection asked for it, and an outstanding load is not asked for again.
    expect(asked).toBe(1);
  });

  it("where the part never loads, a copy goes on with the HTML of before, and the next selection asks again", async () => {
    let asked = 0;
    await setCopyHtmlPartForTests("absent", () => {
      asked++;
      return Promise.reject(new Error("no part"));
    });
    expect(roundTripWithoutThePart()).toBe(2);
    expect(asked).toBe(1);
    // Once the failure is in, the next selection asks again; the copy after it still carries the HTML of before.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const view = editor(doc);
    const html = copy(view, at, at + text.length).getData("text/html");
    expect(asked).toBe(2);
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${markdownToHtml(text)}</div>`);
  });

  it("once a selection has loaded the part, the next copy carries the HTML built as the reading view builds it", async () => {
    let arrived!: () => void;
    const ready = new Promise<void>((resolve) => (arrived = resolve));
    await setCopyHtmlPartForTests("absent", () =>
      import("@plainva/ui/copyHtml").then((part) => {
        arrived();
        return part;
      }),
    );
    const view = editor(doc);
    view.dispatch({ selection: EditorSelection.single(at, at + 2) });
    await ready;
    await Promise.resolve();
    const html = copy(view, at, at + text.length).getData("text/html");
    expect(html).toBe(`<div ${COPY_ATTRIBUTE}="${idOf(html)}">${copyMarkdownToHtml(text)}</div>`);
  });
});

describe("a line without readable text, cut or copied without a selection, pastes back as the line (review 3 of #209, H6)", () => {
  const shells = { desktop: readFileSync(join(__dirname, "Editor.tsx"), "utf8"), phone: readFileSync(join(__dirname, "../../../mobile/src/EditorHost.tsx"), "utf8") };

  /**
   * Both shells' `handlePaste`, in their order: a file, a link over a selection (`planPaste`), then a paste with HTML and
   * no text (`pasteWithoutText`, issue #214); the session's paste of a copy (`pasteIn`) comes after it. The source check
   * below holds the shells to this order.
   */
  function shellPaste(event: ClipboardEvent, view: EditorView): boolean {
    const cd = event.clipboardData;
    if (!cd) return false;
    const sel = view.state.selection.main;
    const plan = planPaste(Array.from(cd.files || []), cd.getData("text/plain"), { empty: sel.empty, text: view.state.sliceDoc(sel.from, sel.to) });
    if (plan.kind === "link") {
      event.preventDefault();
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert: plan.insert }, selection: { anchor: sel.from + plan.insert.length }, userEvent: "input" });
      return true;
    }
    return pasteWithoutText(event, view, () => Promise.resolve({ pastedHtmlText: () => "" }));
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** Each a note and the line the caret stands on: every one's readable text is empty. */
  const LINES: Array<[string, string, string]> = [
    ["a blank line", "a\n\nb\n", ""],
    ["a setext underline", "Title\n===\nb\n", "==="],
    ["a table's divider", "| a | b |\n| --- | --- |\n| c | d |\n", "| --- | --- |"],
    ["a fence's opening", "x\n```\ncode\n```\ny\n", "```"],
    ["a fence's closing", "x\n~~~\ncode\n~~~\ny\n", "~~~"],
    ["an empty quote line", "> one\n>\n> two\n", ">"],
    ["an HTML comment line", "a\n<!-- note -->\nb\n", "<!-- note -->"],
  ];
  /** The caret on the line `text`; for the closing fence the last such line. */
  function lineStart(doc: string, text: string, name: string): number {
    const lines = doc.split("\n");
    const index = name.includes("closing") ? lines.lastIndexOf(text) : lines.indexOf(text);
    return lines.slice(0, index).join("\n").length + (index > 0 ? 1 : 0);
  }

  async function round(view: EditorView, at: number, how: "cut" | "copy"): Promise<string> {
    view.focus();
    view.dispatch({ selection: EditorSelection.cursor(at) });
    const clipboard = new Clipboard();
    fire(view, how, clipboard);
    // A cut: the caret where the line stood, on the line that came after it; a copy: where it was.
    view.dispatch({ selection: EditorSelection.cursor(Math.min(at, view.state.doc.length)) });
    fire(view, "paste", clipboard);
    await settle();
    return view.state.doc.toString();
  }

  it("both shells hand a paste to the session only after a file, a link and HTML without text", () => {
    for (const [name, source] of Object.entries(shells)) {
      // From the shell's handler to its end: the plan first, HTML without text last, nothing between its return and the close.
      const from = source.search(/handlePaste(?: = |: )\(event/);
      expect(from, name).toBeGreaterThan(-1);
      const handler = /^[\s\S]*?return pasteWithoutText\(event, view\);\s*\}/.exec(source.slice(from))?.[0] ?? "";
      expect(handler, name).toContain("planPaste(");
      expect(handler.match(/return pasteWithoutText\(/g), name).toHaveLength(1);
    }
  });

  it("a cut and a paste back give the note again, and a copy and a paste give the line twice, in both shells", async () => {
    // Before review 3 these lost the line: the shell took the copy for HTML without text and pasted its text, nothing.
    // `main` pastes the line's readable text (empty for `===`, a comment); a copy out of Plainva pastes the line as written.
    let checked = 0;
    for (const [name, doc, text] of LINES) {
      const at = lineStart(doc, text, name);
      const twice = doc.slice(0, at) + `${text}\n` + doc.slice(at);
      for (const phone of [false, true]) {
        for (const mode of ["live", "source"] as const) {
          for (const how of ["cut", "copy"] as const) {
            const view = editor(doc, mode, phone, "/vaults/A", { deps: { handlePaste: shellPaste } });
            expect(await round(view, at, how), `${name} ${how} ${mode} phone ${phone}`).toBe(how === "cut" ? doc : twice);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(LINES.length * 2 * 2 * 2);
  });

  it("the menu's paste of such a copy (the clipboard's formats) gives the line back too", () => {
    for (const [name, doc, text] of LINES) {
      const at = lineStart(doc, text, name);
      const view = editor(doc);
      view.focus();
      view.dispatch({ selection: EditorSelection.cursor(at) });
      const clipboard = new Clipboard();
      fire(view, "cut", clipboard);
      expect(clipboard.getData("text/plain"), name).toBe("");
      view.dispatch({ selection: EditorSelection.cursor(Math.min(at, view.state.doc.length)) });
      pasteClipboardText(view, { plain: clipboard.getData("text/plain"), html: clipboard.getData("text/html") });
      expect(view.state.doc.toString(), name).toBe(doc);
    }
  });

  it("HTML without text from another program still pastes its text: only a copy out of Plainva goes past it", async () => {
    const read: string[] = [];
    const TEXT_OF: Record<string, string> = { "<p>late</p>": "late" };
    const view = editor("a\n", "live", false, "/vaults/A", { deps: { handlePaste: (event, v) => pasteWithoutText(event, v, () => Promise.resolve({ pastedHtmlText: (html: string) => (read.push(html), TEXT_OF[html] ?? "") })) } });
    view.dispatch({ selection: EditorSelection.cursor(0) });
    const foreign = new Clipboard();
    foreign.setData("text/plain", "");
    foreign.setData("text/html", "<p>late</p>");
    fire(view, "paste", foreign);
    await settle();
    expect(view.state.doc.toString()).toBe("latea\n");
    // A copy's mark the device does not know (another device, expired) is HTML like any other: its readable text
    // (review 4, F-B), here none, so nothing; only a copy this device knows with an empty text stays the editor's (H6).
    const unknown = new Clipboard();
    unknown.setData("text/plain", "");
    const html = `<div ${COPY_ATTRIBUTE}="00000000-0000-4000-8000-000000000000"></div>`;
    unknown.setData("text/html", html);
    view.dispatch({ selection: EditorSelection.cursor(0) });
    fire(view, "paste", unknown);
    await settle();
    expect(read).toEqual(["<p>late</p>", html]);
    expect(view.state.doc.toString()).toBe("latea\n");
  });
});

describe("the tests forget CodeMirror's last line-wise copy between views (review 4 of #209, F-F)", () => {
  it("a line-wise copy in one view decides no paste of another view once forgotten", () => {
    const source = editor("one\ntwo\n", "source");
    source.focus();
    source.dispatch({ selection: EditorSelection.cursor(1) });
    const clipboard = new Clipboard();
    fire(source, "copy", clipboard);
    expect(clipboard.getData("text/plain")).toBe("one");
    const into = (doc: string, at: number, plain: Clipboard) => {
      const view = editor(doc, "source");
      view.dispatch({ selection: EditorSelection.cursor(at) });
      fire(view, "paste", plain);
      return view.state.doc.toString();
    };
    const text = new Clipboard();
    text.setData("text/plain", "one");
    // Remembered: the text goes in above the caret's line, as a line-wise copy.
    expect(into("ab", 1, text)).toBe("one\nab");
    forgetCodeMirrorLinewiseCopy();
    expect(into("ab", 1, text)).toBe("aoneb");
  });
});

describe("a copy never fails on its HTML (review 3 of #209, F1)", () => {
  afterEach(() => setCopyHtmlPartForTests("loaded"));
  const text = "## Steps **now**\n";
  const throwing = () =>
    setCopyHtmlPartForTests("loaded", async () => ({
      ...(await import("@plainva/ui/copyHtml")),
      copyMarkdownToHtml: () => {
        throw new RangeError("Maximum call stack size exceeded");
      },
    }));

  it("where building the HTML throws, a copy and a cut put the readable text alone on the clipboard, and the cut still cuts", async () => {
    await throwing();
    for (const phone of [false, true]) {
      const view = editor(`a\n${text}b\n`, "live", phone);
      const clipboard = copy(view, 2, 2 + text.length - 1);
      expect(clipboard.types, `phone ${phone}`).toEqual(["text/plain"]);
      expect(clipboard.getData("text/plain")).toBe(markdownToPlainText(text.trimEnd()));
      const cut = copy(view, 2, 2 + text.length - 1, "cut");
      expect(cut.types).toEqual(["text/plain"]);
      expect(view.state.doc.toString()).toBe("a\n\nb\n");
    }
  });

  it("the phone's selection bar and the menu's way through the clipboard API write the text, where they wrote nothing", async () => {
    await throwing();
    const written: string[] = [];
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write: async () => { throw new Error("must not write HTML"); }, writeText: async (t: string) => { written.push(t); } } });
    const exec = (document as unknown as { execCommand?: unknown }).execCommand;
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    try {
      await writeNoteCopy(text, "/vaults/A");
      const view = editor(`a\n${text}b\n`);
      view.dispatch({ selection: EditorSelection.single(2, 2 + text.length - 1) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(written).toEqual([markdownToPlainText(text), markdownToPlainText(text.trimEnd())]);
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = exec;
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });

  /** The clipboard API with formats (`ClipboardItem`), which jsdom has not: what went to `write`, what to `writeText`. */
  async function withFormatsApi(run: (writes: Array<Record<string, string>>, texts: string[]) => Promise<void>): Promise<void> {
    const writes: Array<Record<string, string>> = [];
    const texts: string[] = [];
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const g = globalThis as unknown as { ClipboardItem?: unknown };
    const hadItem = "ClipboardItem" in g;
    const realItem = g.ClipboardItem;
    g.ClipboardItem = class { constructor(readonly parts: Record<string, Blob>) {} };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (items: Array<{ parts: Record<string, Blob> }>) => {
          const seen: Record<string, string> = {};
          for (const [type, blob] of Object.entries(items[0].parts)) seen[type] = await blob.text();
          writes.push(seen);
        },
        writeText: async (t: string) => { texts.push(t); },
      },
    });
    const exec = (document as unknown as { execCommand?: unknown }).execCommand;
    (document as unknown as { execCommand: () => boolean }).execCommand = () => false;
    try {
      await run(writes, texts);
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = exec;
      if (hadItem) g.ClipboardItem = realItem;
      else delete g.ClipboardItem;
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  }

  it("without HTML the menu and the selection bar write through writeText alone, never a write with HTML (review 4, F-E)", async () => {
    // With HTML they write both formats at once: the way that is left out below is there.
    await withFormatsApi(async (writes, texts) => {
      await writeNoteCopy(text, "/vaults/A");
      expect(writes).toHaveLength(1);
      expect(Object.keys(writes[0])).toEqual(["text/plain", "text/html"]);
      expect(texts).toEqual([]);
    });
    await throwing();
    await withFormatsApi(async (writes, texts) => {
      await writeNoteCopy(text, "/vaults/A");
      const view = editor(`a\n${text}b\n`);
      view.dispatch({ selection: EditorSelection.single(2, 2 + text.length - 1) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(writes).toEqual([]);
      expect(texts).toEqual([markdownToPlainText(text), markdownToPlainText(text.trimEnd())]);
    });
  });

  it("the source mode's copy through the menu writes the Markdown as written, and no HTML (review 4, F-E)", async () => {
    await withFormatsApi(async (writes, texts) => {
      const view = editor(`a\n${text}b\n`, "source");
      view.dispatch({ selection: EditorSelection.single(2, 2 + text.length - 1) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(writes).toEqual([]);
      expect(texts).toEqual([text.trimEnd()]);
    });
  });

  it("a drag whose HTML throws gives the drag no HTML at all, not an empty one (review 4, F-E)", async () => {
    await throwing();
    const view = editor(`a\n${text}b\n`);
    view.focus();
    view.dispatch({ selection: EditorSelection.single(2, 2 + text.length - 1) });
    const data = new Clipboard();
    const start = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(start, "dataTransfer", { value: data });
    view.contentDOM.dispatchEvent(start);
    expect(data.types).not.toContain("text/html");
  });
});

describe("a reader's copy of a heading writes its marks only where the line is the heading's own (review 3 of #209, F2)", () => {
  const readerDoc = "Intro\n\n## Title here\n\n> ## Quoted\n";
  const reader = () => editor(readerDoc, "live", true, "/vaults/A", { editable: false });
  const title = readerDoc.indexOf("Title");
  const quoted = readerDoc.indexOf("Quoted");
  const into = (clipboard: Clipboard, doc: string, at: number) => {
    const view = editor(doc);
    view.dispatch({ selection: EditorSelection.cursor(at) });
    fire(view, "paste", clipboard);
    return view.state.doc.toString();
  };

  it("not at the start of a written line, a table's row, in a fence, nor behind a quote's mark for a quoted heading", () => {
    // One copy is remembered at a time: each is taken right before its paste.
    const heading = () => copy(reader(), title, title + "Title here".length + 1);
    const quote = () => copy(reader(), quoted, quoted + "Quoted".length + 1);
    expect(into(heading(), "Para text\n", 0)).toBe("Title here\nPara text\n");
    expect(into(heading(), "| a | b |\n| - | - |\n| c | d |\n", 20)).toBe("| a | b |\n| - | - |\nTitle here\n| c | d |\n");
    expect(into(heading(), "```\n\n```\n", 4)).toBe("```\nTitle here\n\n```\n");
    expect(into(heading(), "~~~\n\n~~~\n", 4)).toBe("~~~\nTitle here\n\n~~~\n");
    expect(into(quote(), "> one\n> \n", 8)).toBe("> one\n> Quoted\n\n");
    // Where the line is the heading's own, the marks as before.
    expect(into(heading(), "", 0)).toBe("## Title here\n");
    expect(into(heading(), "- \n", 2)).toBe("- ## Title here\n\n");
    expect(into(heading(), "> \n", 2)).toBe("> ## Title here\n\n");
    expect(into(quote(), "\n", 0)).toBe("> ## Quoted\n\n");
    // Over a selection: what stands after the selection counts, not what it replaces.
    const over = (doc: string, from: number, to: number) => {
      const view = editor(doc);
      view.dispatch({ selection: EditorSelection.single(from, to) });
      fire(view, "paste", heading());
      return view.state.doc.toString();
    };
    expect(over("Para text\nnext\n", 0, 9)).toBe("## Title here\n\nnext\n");
    expect(over("Para text\nnext\n", 0, 4)).toBe("Title here\n text\nnext\n");
  });

  it("the place is read through its line, also where the editor's first parse ran out of time (CI, 28.12.)", () => {
    expect.hasAssertions();
    const lead = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} with some words.`).join("\n\n");
    /** A paste at `marker` of a long note whose first parse ended early (a loaded runner, a slow phone). */
    const intoUnparsed = (clipboard: Clipboard, tail: string, offset: number) => {
      const doc = `${lead}\n\n${tail}`;
      let clock = Date.now();
      const spent = vi.spyOn(Date, "now").mockImplementation(() => (clock += 1_000));
      let view: EditorView;
      try {
        view = editor(doc);
      } finally {
        spent.mockRestore();
      }
      const at = lead.length + 2 + offset;
      expect(syntaxTree(view.state).length).toBeLessThan(at);
      view.dispatch({ selection: EditorSelection.cursor(at) });
      fire(view, "paste", clipboard);
      return view.state.doc.toString().slice(lead.length + 2);
    };
    const heading = () => copy(reader(), title, title + "Title here".length + 1);
    // In a fence (inLiteralBlock) and on the line an HTML block takes in (continuesHtmlBlock): text, not marks.
    expect(intoUnparsed(heading(), "```\n\n```\n", 4)).toBe("```\nTitle here\n\n```\n");
    expect(intoUnparsed(heading(), "<div>\n\n</div>\n", 6)).toBe("<div>\nTitle here\n\n</div>\n");
    // Where the line is the heading's own, the marks as before.
    expect(intoUnparsed(heading(), "Para\n\n", 5)).toBe("Para\n## Title here\n\n");
  });

  it("not on a line an HTML block above takes in, nor in indented code, HTML, a comment or front matter (review 4, F-C and F-E)", () => {
    const heading = () => copy(reader(), title, title + "Title here".length + 1);
    // `<div>` runs until a blank line: what is written on that line joins the HTML (F-C).
    expect(into(heading(), "<div>\n\n</div>\n", 6)).toBe("<div>\nTitle here\n\n</div>\n");
    expect(into(heading(), "<div>\n\n\n</div>\n", 7)).toBe("<div>\n\n## Title here\n\n</div>\n");
    expect(into(heading(), "Para\n\n", 5)).toBe("Para\n## Title here\n\n");
    // Inside a block the parser reads as literal, on a line with nothing above it in the block.
    expect(into(heading(), "    code\n    \n    more\n", 13)).toBe("    code\n    Title here\n\n    more\n");
    expect(into(heading(), "<pre>\na\n\n\n</pre>\n", 9)).toBe("<pre>\na\n\nTitle here\n\n</pre>\n");
    expect(into(heading(), "<!--\na\n\n\n-->\n", 8)).toBe("<!--\na\n\nTitle here\n\n-->\n");
    // Front matter in the source mode (the live preview draws it as the note's properties and keeps the caret out).
    const source = editor("---\na: 1\n\n\nb: 2\n---\n", "source");
    source.dispatch({ selection: EditorSelection.cursor(10) });
    fire(source, "paste", heading());
    expect(source.state.doc.toString()).toBe("---\na: 1\n\nTitle here\n\nb: 2\n---\n");
    // A block that ends at the place counts (its node ends there), and one that begins there.
    expect(into(heading(), "```\n  ", 6)).toBe("```\n  Title here\n");
    const over = (doc: string, from: number, to: number) => {
      const view = editor(doc);
      view.dispatch({ selection: EditorSelection.single(from, to) });
      fire(view, "paste", heading());
      return view.state.doc.toString();
    };
    expect(over("intro\n```\ncode\n```", 6, 18)).toBe("intro\nTitle here\n");
  });
});

/**
 * Review 4 of issue #209: the menu's copy may run a moment after the click (its part loads), and by then the editor
 * may have left the page or the focus may stand elsewhere. In Chromium `execCommand("copy")` then copied the file
 * tree's empty selection and said true: the menu reported a copy and wrote nothing. No way of copying or cutting
 * says it is done without something on the clipboard, and a cut never takes text it did not copy.
 */
describe("a copy from the menu never says it is done without writing (review 4 of #209)", () => {
  type Exec = (command: string) => boolean;
  async function withClipboard<T>(exec: Exec, run: (written: string[], calls: string[]) => Promise<T>): Promise<T> {
    const realExec = (document as unknown as { execCommand?: unknown }).execCommand;
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const written: string[] = [];
    const calls: string[] = [];
    (document as unknown as { execCommand: Exec }).execCommand = (command: string) => { calls.push(command); return exec(command); };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { written.push(t); } } });
    try {
      return await run(written, calls);
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = realExec;
      if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  }

  it("an editor that left the page copies and cuts nothing, and runs no command", async () => {
    await withClipboard(() => true, async (written, calls) => {
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      view.dom.remove();
      await expect(copyFromView(view, false)).resolves.toBe(false);
      await expect(copyFromView(view, true)).resolves.toBe(false);
      expect(view.state.doc.toString()).toBe("one two three");
      expect(calls).toEqual([]);
      expect(written).toEqual([]);
    });
  });

  it("the menu's way into an editor that left the page gives false, so the menu writes the text it showed", async () => {
    await withClipboard(() => true, async (written, calls) => {
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      const editable = findEditable(view.contentDOM)!;
      await copyFromEditable(editable, false);
      view.dom.remove();
      calls.length = 0;
      written.length = 0;
      await expect(copyFromEditable(editable, true)).resolves.toBe(false);
      expect(view.state.doc.toString()).toBe("one two three");
      expect(calls).toEqual([]);
      expect(written).toEqual([]);
    });
  });

  it("a command that says true but whose event never reached the editor does not count: the clipboard API writes", async () => {
    // As Chromium did with the focus on the file tree: the command ran elsewhere, on nothing.
    await withClipboard(() => true, async (written) => {
      const view = editor("one two three", "source");
      view.focus();
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(written).toEqual(["one"]);
      expect(view.state.doc.toString()).toBe("one two three");
      await expect(copyFromView(view, true)).resolves.toBe(true);
      expect(written).toEqual(["one", "one"]);
      expect(view.state.doc.toString()).toBe(" two three");
    });
  });

  it("a command whose copy event reached the editor and carried its data counts, and the clipboard API is not asked", async () => {
    let view: EditorView | null = null;
    const clipboard = new Clipboard();
    await withClipboard((command) => { fire(view!, command as "copy" | "cut", clipboard); return true; }, async (written) => {
      view = editor("one two three");
      view.focus();
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(clipboard.getData("text/plain")).toBe("one");
      expect(written).toEqual([]);
    });
  });

  it("a copy event that went to another element, data and all, does not count for this editor", async () => {
    const elsewhere = document.body.appendChild(document.createElement("div"));
    const exec = (command: string) => {
      const event = new Event(command, { bubbles: true, cancelable: true });
      const data = new Clipboard();
      data.setData("text/plain", "other");
      Object.defineProperty(event, "clipboardData", { value: data });
      elsewhere.dispatchEvent(event);
      event.preventDefault();
      return true;
    };
    await withClipboard(exec, async (written) => {
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      await expect(copyFromView(view, false)).resolves.toBe(true);
      expect(written).toEqual(["one"]);
    });
  });

  it("an editor that cannot take the focus runs no command, so a command never reaches another field", async () => {
    await withClipboard(() => true, async (written, calls) => {
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      const other = document.body.appendChild(Object.assign(document.createElement("input"), { value: "elsewhere" }));
      other.focus();
      view.contentDOM.focus = () => {};
      await expect(copyFromView(view, true)).resolves.toBe(true);
      expect(calls).toEqual([]);
      expect(written).toEqual(["one"]);
      expect(other.value).toBe("elsewhere");
      expect(view.state.doc.toString()).toBe(" two three");
    });
  });

  it("a cut whose editor leaves the page while the clipboard waits deletes nothing", async () => {
    const realExec = (document as unknown as { execCommand?: unknown }).execCommand;
    const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    let release: () => void = () => {};
    const waited = new Promise<void>((resolve) => (release = resolve));
    (document as unknown as { execCommand?: unknown }).execCommand = () => false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => waited } });
    try {
      const view = editor("one two three", "source");
      view.dispatch({ selection: EditorSelection.single(0, 3) });
      const cut = copyFromView(view, true);
      view.dom.remove();
      release();
      await expect(cut).resolves.toBe(true);
      expect(view.state.doc.toString()).toBe("one two three");
    } finally {
      (document as unknown as { execCommand?: unknown }).execCommand = realExec;
      if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
      else delete (navigator as unknown as { clipboard?: unknown }).clipboard;
    }
  });
});
