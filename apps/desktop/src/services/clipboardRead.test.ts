import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({ ...(await importOriginal<object>()), invoke }));
import { forgetCopyInThisWindowForTests, readClipboardOnAction } from "@plainva/ui";
import { remember } from "../../../../packages/ui/src/lib/editorCopyStore";
import { isLinuxDesktop, readClipboardFormats, readClipboardText, readClipboardTextForMenu } from "./clipboardRead";

/** WebKitGTK's answer to every script read while `javascript-can-access-clipboard` is off (measured, 2.52.6). */
const webKitGtkRefusal = () => Object.assign(new Error("The request is not allowed by the user agent or the platform in the current context, possibly because the user denied permission."), { name: "NotAllowedError" });

const UA = {
  webKitGtk: "Linux x86_64 Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  mac: "MacIntel Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
  windows: "Win32 Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  android: "Linux armv8l Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

function onSystem(ua: string, clipboard: { readText?: () => Promise<string>; read?: () => Promise<unknown> } | undefined) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  vi.spyOn(navigator, "platform", "get").mockReturnValue("");
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockReset();
});

describe("reading the clipboard's text on a person's action (issue #214)", () => {
  describe("the shared reader", () => {
    it("without a Linux reader it is the web view's way, word for word: its answer, its refusal", async () => {
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.resolve("text") } })).resolves.toBe("text");
      const refusal = webKitGtkRefusal();
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.reject(refusal) } })).rejects.toBe(refusal);
      await expect(readClipboardOnAction({ clipboard: undefined })).rejects.toThrow("clipboard read unavailable");
    });

    it("the web view answers first, and the Linux reader is not asked", async () => {
      const linuxReader = vi.fn().mockResolvedValue("from the system");
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.resolve("from the web view") }, linuxReader })).resolves.toBe("from the web view");
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.resolve("") }, linuxReader })).resolves.toBe("");
      expect(linuxReader).not.toHaveBeenCalled();
    });

    it("WebKitGTK refuses: the Linux reader reads the text", async () => {
      const linuxReader = vi.fn().mockResolvedValue("from Firefox");
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.reject(webKitGtkRefusal()) }, linuxReader, personActed: () => true })).resolves.toBe("from Firefox");
      await expect(readClipboardOnAction({ clipboard: undefined, linuxReader, personActed: () => true })).resolves.toBe("from Firefox");
      expect(linuxReader).toHaveBeenCalledTimes(2);
    });

    it("without a person's action the Linux reader is never asked, and the refusal stands", async () => {
      const linuxReader = vi.fn().mockResolvedValue("from Firefox");
      const refusal = webKitGtkRefusal();
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.reject(refusal) }, linuxReader, personActed: () => false })).rejects.toBe(refusal);
      expect(linuxReader).not.toHaveBeenCalled();
    });

    it("a Linux reader that fails too gives the web view's refusal, never its own words", async () => {
      const refusal = webKitGtkRefusal();
      const linuxReader = vi.fn().mockRejectedValue("clipboard read timed out");
      await expect(readClipboardOnAction({ clipboard: { readText: () => Promise.reject(refusal) }, linuxReader, personActed: () => true })).rejects.toBe(refusal);
    });
  });

  describe("the desktop", () => {
    it("knows WebKitGTK under Linux, and nothing else, by the system the web view names", () => {
      expect(isLinuxDesktop(UA.webKitGtk)).toBe(true);
      expect(isLinuxDesktop(UA.mac)).toBe(false);
      expect(isLinuxDesktop(UA.windows)).toBe(false);
      expect(isLinuxDesktop(UA.android)).toBe(false);
      expect(isLinuxDesktop("")).toBe(false);
    });

    it("under Linux a refused read goes to read_clipboard_text", async () => {
      onSystem(UA.webKitGtk, { readText: () => Promise.reject(webKitGtkRefusal()) });
      invoke.mockResolvedValue("from Firefox");
      await expect(readClipboardText()).resolves.toBe("from Firefox");
      expect(invoke).toHaveBeenCalledWith("read_clipboard_text");
    });

    it.each([["the Mac", UA.mac], ["Windows", UA.windows]])("on %s no command is ever asked: a refusal is the person's answer", async (_name, ua) => {
      const declined = Object.assign(new Error("declined"), { name: "NotAllowedError" });
      onSystem(ua, { readText: () => Promise.reject(declined) });
      invoke.mockResolvedValue("must not be read");
      await expect(readClipboardText()).rejects.toBe(declined);
      onSystem(ua, { readText: () => Promise.resolve("read") });
      await expect(readClipboardText()).resolves.toBe("read");
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  describe("the menu under Linux: an empty text pastes nothing and says so", () => {
    it("an empty text from read_clipboard_text is a refusal for the menu's paste into a field", async () => {
      const refusal = webKitGtkRefusal();
      onSystem(UA.webKitGtk, { readText: () => Promise.reject(refusal) });
      invoke.mockResolvedValue("");
      await expect(readClipboardTextForMenu()).rejects.toBe(refusal);
      invoke.mockResolvedValue(" ");
      await expect(readClipboardTextForMenu()).resolves.toBe(" ");
    });

    it("the editor's paste reads text and HTML through read_clipboard_formats: a Plainva copy at its id, an empty text that is none refused (review 3 of #209)", async () => {
      const refusal = webKitGtkRefusal();
      Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
      onSystem(UA.webKitGtk, { readText: () => Promise.reject(refusal), read: () => Promise.reject(refusal) } as never);
      const answer = (data: { plain: string; html: string }) => invoke.mockImplementation(async (cmd: string) => (cmd === "read_clipboard_formats" ? data : "must not be read"));
      const ID = "0f6c2a1e-7b3d-4c55-9a10-2e4f6b7c8d90";
      const html = `<div data-plainva-copy="${ID}"><p></p></div>`;
      try {
        answer({ plain: "Hello", html: "<b>Hello</b>" });
        await expect(readClipboardFormats()).resolves.toEqual({ plain: "Hello", html: "<b>Hello</b>" });
        expect(invoke).toHaveBeenLastCalledWith("read_clipboard_formats");
        for (const data of [{ plain: "", html: "" }, { plain: "", html: "<img src=x>" }, { plain: "", html }]) {
          answer(data);
          await expect(readClipboardFormats(), data.html).rejects.toBe(refusal);
        }
        // A copy of an empty line this window made: known at its id, it pastes.
        remember({ id: ID, markdown: "---", plain: "", linewise: true, vault: "/v", at: Date.now() });
        answer({ plain: "", html });
        await expect(readClipboardFormats()).resolves.toEqual({ plain: "", html });
        // A reader that fails gives the web view's refusal; without a person's action it is never asked.
        invoke.mockRejectedValue("no text on the clipboard");
        await expect(readClipboardFormats()).rejects.toBe(refusal);
        invoke.mockClear();
        Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
        await expect(readClipboardFormats()).rejects.toBe(refusal);
        expect(invoke).not.toHaveBeenCalled();
      } finally {
        forgetCopyInThisWindowForTests();
        localStorage.clear();
        delete (navigator as unknown as { userActivation?: unknown }).userActivation;
      }
    });

    it("a template's {{clipboard}} keeps the empty text, as on every other system", async () => {
      onSystem(UA.webKitGtk, { readText: () => Promise.reject(webKitGtkRefusal()) });
      invoke.mockResolvedValue("");
      await expect(readClipboardText()).resolves.toBe("");
    });

    it.each([["the Mac", UA.mac], ["Windows", UA.windows]])("on %s the menu reads an empty clipboard as before", async (_name, ua) => {
      onSystem(ua, { readText: () => Promise.resolve("") });
      await expect(readClipboardTextForMenu()).resolves.toBe("");
      const declined = Object.assign(new Error("declined"), { name: "NotAllowedError" });
      onSystem(ua, { readText: () => Promise.reject(declined) });
      invoke.mockResolvedValue("must not be read");
      await expect(readClipboardTextForMenu()).rejects.toBe(declined);
      expect(invoke).not.toHaveBeenCalled();
    });
  });

  it("every place that reads on a person's action, in both shells, reads through it", () => {
    const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
    for (const file of ["../components/ContextMenuHost.tsx", "./templateInteractive.ts", "../../../mobile/src/services/templateInteractive.ts"]) {
      const text = read(file);
      expect(text, file).toMatch(/readClipboardText\(\)|readClipboardTextForMenu\(\)|readClipboardOnAction\(\)/);
      expect(text, file).not.toMatch(/clipboard\.readText\(|clipboard\.read\(/);
    }
  });
});
