// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({ ...(await importOriginal<object>()), invoke }));
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { ContextMenuHost } from "./ContextMenuHost";
import { openContextMenu, closeContextMenu } from "../services/contextMenuStore";
import { findEditable, toast, toastStore, setSpellcheckOn, resetSpellcheckForTests } from "@plainva/ui";
import { setImageExplainer } from "@plainva/ui/ai";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initWebviewHardening, resetWebviewHardeningForTests } from "../services/webviewHardening";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  closeContextMenu();
  vi.restoreAllMocks();
});

function render(el: ReactElement) {
  act(() => root.render(el));
}

function items(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(".pv-menu-item"));
}

describe("ContextMenuHost", () => {
  it("renders nothing while the store is empty", () => {
    render(<ContextMenuHost />);
    expect(document.querySelector(".pv-menu")).toBeNull();
  });

  it("shows only Copy over a plain text selection", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 12, y: 34, selection: "hello world", editable: null }));

    expect(items()).toHaveLength(1);
    act(() => items()[0].click());
    expect(writeText).toHaveBeenCalledWith("hello world");
  });

  it("leaves the focus where it is over a plain text selection — WebKit clears such a selection when a button takes the focus", () => {
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 12, y: 34, selection: "hello world", editable: null }));
    expect(items()).toHaveLength(1);
    expect(document.activeElement).not.toBe(items()[0]);
  });

  it("takes the keyboard over the editor: its first entry has the focus", () => {
    // The attribute, not the property: jsdom has no contentEditable property.
    const host = document.createElement("div");
    host.setAttribute("contenteditable", "true");
    document.body.appendChild(host);
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 12, y: 34, selection: "hello", editable: findEditable(host) }));
    expect(items().map((b) => b.textContent)).toEqual([
      i18n.t("contextMenu.cut"),
      i18n.t("contextMenu.copy"),
      i18n.t("contextMenu.paste"),
      i18n.t("shortcuts.selectAll"),
    ]);
    expect(document.activeElement).toBe(items()[0]);
  });

  it("offers Cut/Copy/Paste over an editable field and pastes clipboard text", async () => {
    const input = Object.assign(document.createElement("input"), { type: "text", value: "ab" });
    document.body.appendChild(input);
    input.setSelectionRange(2, 2); // caret at end, no selection
    const editable = findEditable(input);

    const readText = vi.fn().mockResolvedValue("XY");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { readText, writeText }, configurable: true });

    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable }));

    const labels = items().map((b) => b.textContent);
    expect(labels).toEqual([
      i18n.t("contextMenu.cut"),
      i18n.t("contextMenu.copy"),
      i18n.t("contextMenu.paste"),
      i18n.t("shortcuts.selectAll"), // the app's own select-all (Build-91 feedback, P5)
    ]);
    // No selection -> Cut and Copy disabled, Paste enabled.
    expect(items()[0].disabled).toBe(true);
    expect(items()[1].disabled).toBe(true);
    expect(items()[2].disabled).toBe(false);

    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(input.value).toBe("abXY"));
    expect(readText).toHaveBeenCalled();
  });

  it("pastes where WebKitGTK refuses the web view's read: the system reads the text (issue #214)", async () => {
    const input = Object.assign(document.createElement("input"), { type: "text", value: "ab" });
    document.body.appendChild(input);
    input.setSelectionRange(2, 2);
    const refused = Object.assign(new Error("The request is not allowed by the user agent"), { name: "NotAllowedError" });
    Object.defineProperty(navigator, "clipboard", { value: { readText: vi.fn().mockRejectedValue(refused), writeText: vi.fn() }, configurable: true });
    invoke.mockReset().mockResolvedValue("from Firefox");
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)");
    toast.clearAll();
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(input) }));
    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(input.value).toBe("abfrom Firefox"));
    expect(invoke).toHaveBeenCalledWith("read_clipboard_text");
    expect(toastStore.get()).toEqual([]);
    ua.mockRestore();
  });

  it("a field that takes nothing of the text read says so (issue #214)", async () => {
    const field = document.createElement("div");
    field.setAttribute("contenteditable", "true");
    document.body.appendChild(field);
    Object.defineProperty(navigator, "clipboard", { value: { readText: vi.fn().mockResolvedValue("text"), writeText: vi.fn() }, configurable: true });
    // WebKitGTK's answer to the platform's insert: false, nothing written.
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    toast.clearAll();
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(field) }));
    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(toastStore.get().map((m) => m.message)).toEqual([i18n.t("contextMenu.pasteFailed")]));
    expect(execCommand).toHaveBeenCalledWith("insertText", false, "text");
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });

  it.each([["a field", false], ["an editor", true]])("under Linux an empty text pastes nothing into %s and says so, where it said nothing", async (_name, editor) => {
    const host = document.body.appendChild(document.createElement("div"));
    if (editor) host.className = "cm-editor";
    const field = host.appendChild(document.createElement("div"));
    if (editor) field.className = "cm-content";
    field.setAttribute("contenteditable", "true");
    field.textContent = "ab";
    const refused = Object.assign(new Error("The request is not allowed by the user agent"), { name: "NotAllowedError" });
    Object.defineProperty(navigator, "clipboard", { value: { readText: vi.fn().mockRejectedValue(refused), read: vi.fn().mockRejectedValue(refused), writeText: vi.fn() }, configurable: true });
    // An editor reads text and HTML (`read_clipboard_formats`): an empty text with HTML that is no Plainva copy.
    invoke.mockReset().mockImplementation(async (command: string) => (command === "read_clipboard_formats" ? { plain: "", html: "<p></p>" } : ""));
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)");
    toast.clearAll();
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(field) }));
    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(toastStore.get().map((m) => m.message)).toEqual([i18n.t("contextMenu.pasteFailed")]));
    expect(invoke).toHaveBeenCalledWith(editor ? "read_clipboard_formats" : "read_clipboard_text");
    expect(execCommand).not.toHaveBeenCalled();
    expect(field.textContent).toBe("ab");
    ua.mockRestore();
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });

  it("a read that fails on every way says so and pastes nothing (issue #214)", async () => {
    const input = Object.assign(document.createElement("input"), { type: "text", value: "ab" });
    document.body.appendChild(input);
    input.setSelectionRange(2, 2);
    Object.defineProperty(navigator, "clipboard", { value: { readText: vi.fn().mockRejectedValue(new Error("refused")), writeText: vi.fn() }, configurable: true });
    invoke.mockReset().mockRejectedValue("clipboard read timed out");
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)");
    toast.clearAll();
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(input) }));
    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(toastStore.get().map((m) => m.message)).toEqual([i18n.t("contextMenu.pasteFailed")]));
    expect(input.value).toBe("ab");
    expect(invoke).toHaveBeenCalledWith("read_clipboard_text");
    ua.mockRestore();
  });

  it("pastes nothing when its field left the page while the read was on its way (review of issue 214, F1)", async () => {
    const field = document.createElement("div");
    field.setAttribute("contenteditable", "true");
    document.body.appendChild(field);
    const editable = findEditable(field);
    let answer: (text: string) => void = () => {};
    const readText = vi.fn(() => new Promise<string>((done) => { answer = done; }));
    Object.defineProperty(navigator, "clipboard", { value: { readText, writeText: vi.fn() }, configurable: true });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable }));
    act(() => items()[2].click()); // Paste
    await vi.waitFor(() => expect(readText).toHaveBeenCalled());
    // Another note opened: the field is gone, another one has the focus.
    field.remove();
    const other = document.createElement("div");
    other.setAttribute("contenteditable", "true");
    document.body.appendChild(other);
    other.focus();
    await act(async () => { answer("late text"); await Promise.resolve(); });
    await new Promise((r) => setTimeout(r, 0));
    expect(execCommand).not.toHaveBeenCalled();
    expect(other.textContent).toBe("");
    // The same read into a field still on the page inserts (the guard is not a blanket refusal).
    const kept = document.createElement("div");
    kept.setAttribute("contenteditable", "true");
    document.body.appendChild(kept);
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(kept) }));
    act(() => items()[2].click());
    await act(async () => { answer("now"); await Promise.resolve(); });
    await vi.waitFor(() => expect(execCommand).toHaveBeenCalledWith("insertText", false, "now"));
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });

  it("cuts: copies the selection then deletes it from the field", async () => {
    const input = Object.assign(document.createElement("input"), { type: "text", value: "abXYef" });
    document.body.appendChild(input);
    input.setSelectionRange(2, 4); // "XY"
    const editable = findEditable(input);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "XY", editable }));

    // Cut is the first item and enabled (there is a selection).
    act(() => items()[0].click());
    expect(writeText).toHaveBeenCalledWith("XY");
    await vi.waitFor(() => expect(input.value).toBe("abef"));
  });

  it("a cut over an editor that left the page before the copy ran copies the text it showed and deletes nothing (review 4 of #209)", async () => {
    const editorRoot = document.body.appendChild(Object.assign(document.createElement("div"), { className: "cm-editor" }));
    const content = editorRoot.appendChild(Object.assign(document.createElement("div"), { className: "cm-content" }));
    content.setAttribute("contenteditable", "true");
    content.textContent = "abXYef";
    const editable = findEditable(content);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const execCommand = vi.fn(() => true);
    (document as unknown as { execCommand: unknown }).execCommand = execCommand;
    render(<ContextMenuHost />);
    act(() => openContextMenu({ x: 1, y: 1, selection: "XY", editable }));
    // Another note opened: the editor is gone before its copy runs.
    editorRoot.remove();
    act(() => items()[0].click());
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith("XY"));
    await act(async () => { await Promise.resolve(); });
    expect(execCommand).not.toHaveBeenCalled();
    expect(content.textContent).toBe("abXYef");
    delete (document as unknown as { execCommand?: unknown }).execCommand;
  });

  /**
   * "Explain image" at a picture in a note (plan KI-Harness P4-5): offered
   * while the AI is on — a registered explainer — and only for a picture of
   * the vault, which knows its place.
   */
  describe("over a picture", () => {
    const image = { loadBytes: async () => new Uint8Array(), filename: "Whiteboard.jpg", mime: "image/jpeg", open: () => undefined };
    const place = { path: "Assets/Whiteboard.jpg", notePath: "Projects/Kickoff.md" };

    afterEach(() => act(() => setImageExplainer(null)));

    it("offers Open, Copy and Save — and nothing of the AI while it is off", () => {
      render(<ContextMenuHost />);
      act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: null, image: { ...image, place } }));
      expect(items().map((b) => b.textContent)).toEqual([i18n.t("contextMenu.openImage"), i18n.t("contextMenu.copyImage"), i18n.t("contextMenu.saveImageAs")]);
    });

    it("offers 'Explain image' while the AI is on, and hands over where the picture stands", () => {
      const explain = vi.fn().mockResolvedValue(undefined);
      act(() => setImageExplainer(explain));
      render(<ContextMenuHost />);
      act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: null, image: { ...image, place } }));
      const door = document.querySelector<HTMLButtonElement>('[data-testid="image-explain-menu"]')!;
      expect(door.textContent).toBe(i18n.t("ai.image.action"));
      // The AI's two doors close the picture's menu: what it shows, then a note of it.
      const entries = items();
      expect(entries[entries.length - 2]).toBe(door);
      act(() => door.click());
      expect(explain).toHaveBeenCalledTimes(1);
      expect(explain).toHaveBeenCalledWith(place);
    });

    /** "Make a note of it" (plan KI-Harness P7): the same door with another task — the last entry of the menu. */
    it("offers 'Make a note of it' beside it, and hands over the place with that task", () => {
      const explain = vi.fn().mockResolvedValue(undefined);
      act(() => setImageExplainer(explain));
      render(<ContextMenuHost />);
      act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: null, image: { ...image, place } }));
      const door = document.querySelector<HTMLButtonElement>('[data-testid="image-note-menu"]')!;
      expect(door.textContent).toBe(i18n.t("ai.image.noteAction"));
      const entries = items();
      expect(entries[entries.length - 1]).toBe(door);
      act(() => door.click());
      expect(explain).toHaveBeenCalledTimes(1);
      expect(explain).toHaveBeenCalledWith(place, "note");
    });

    it("has no such entry for a picture that is no file of the vault", () => {
      act(() => setImageExplainer(vi.fn()));
      render(<ContextMenuHost />);
      act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: null, image }));
      expect(document.querySelector('[data-testid="image-explain-menu"]')).toBeNull();
      expect(document.querySelector('[data-testid="image-note-menu"]')).toBeNull();
    });

    it("the entries go when the AI is switched off while the menu is open", () => {
      act(() => setImageExplainer(vi.fn()));
      render(<ContextMenuHost />);
      act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: null, image: { ...image, place } }));
      expect(document.querySelector('[data-testid="image-explain-menu"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="image-note-menu"]')).not.toBeNull();
      act(() => setImageExplainer(null));
      expect(document.querySelector('[data-testid="image-explain-menu"]')).toBeNull();
      expect(document.querySelector('[data-testid="image-note-menu"]')).toBeNull();
    });
  });
});

// Native Smoke S2b (issue 214) opens this menu with the right click's event in the page, since a
// WebDriver right click reached no page under WebKitWebDriver, and finds Paste by an XPath. The
// smoke runs with spell checking on (for S3), where the right click is the system's menu, so it
// turns the editor's attribute off for that one event. All of it here, so a run on a real WebKitGTK
// does not end at its selector.
describe("the menu as Native Smoke S2b opens and finds it", () => {
  afterEach(() => { resetWebviewHardeningForTests(); resetSpellcheckForTests(); });

  const smokeXpath = (): string => {
    const source = readFileSync(resolve(process.cwd(), "wdio/smoke.e2e.ts"), "utf8");
    const xpath = /\$\(`(\/\/\*\[@role="menu"\][^`]*)`\)/.exec(source)?.[1];
    expect(xpath).toBeDefined();
    const en = JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/ui/src/locales/en.json"), "utf8"));
    return xpath!.replace("${en.contextMenu.paste}", en.contextMenu.paste);
  };
  const pasteItems = (xpath: string) => document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  const rightClick = (content: Element) => {
    const box = content.getBoundingClientRect();
    content.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 20, clientY: box.top + 10 }));
  };

  it("opens on the right click's event over the editor, with spell checking as the smoke seeds it, and holds the XPath's Paste item", async () => {
    const xpath = smokeXpath();
    await act(() => i18n.changeLanguage("en"));
    setSpellcheckOn(true);
    initWebviewHardening();
    const content = document.createElement("div");
    content.className = "cm-content";
    content.setAttribute("contenteditable", "true");
    content.setAttribute("spellcheck", "true");
    document.body.appendChild(content);
    render(<ContextMenuHost />);
    // With the editor marked for the checker the right click is the system's: no menu of the app.
    act(() => rightClick(content));
    expect(pasteItems(xpath).snapshotLength).toBe(0);
    // The smoke's `browser.execute`: the attribute off for the one event, as before right after.
    act(() => {
      content.setAttribute("spellcheck", "false");
      try { rightClick(content); } finally { content.setAttribute("spellcheck", "true"); }
    });
    const found = pasteItems(xpath);
    expect(found.snapshotLength).toBe(1);
    expect(found.snapshotItem(0)?.textContent?.trim()).toBe("Paste");
    expect(content.getAttribute("spellcheck")).toBe("true");
  });
});
