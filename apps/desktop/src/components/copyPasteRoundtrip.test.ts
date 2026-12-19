// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { i18n as I18nInstance } from "i18next";
import { undo } from "@codemirror/commands";
import { COPY_ATTRIBUTE, COPY_KEPT_MS, COPY_STORED_MAX_CHARS, createEditorSession, editorCopyVaultPrefix, forgetCopyInThisWindowForTests, forgetEditorCopies, markdownToPlainText, pasteIntoField, setCopyClockForTests, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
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
function editor(doc: string, mode: "live" | "source" = "live", touchInput = false, vaultPath = "/vaults/A"): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const session = createEditorSession({ parent, doc, mode, vaultPath, i18n: fakeI18n, headerTexts: HEADER_TEXTS, deps: { current: deps() }, touchInput });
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
              expect(paste(target, clipboard), `${name} [${a}, ${b}]`).toBe(text.slice(a, b));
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
