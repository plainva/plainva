import { browser, $ } from "@wdio/globals";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import * as mac from "./macos";

/**
 * The native smoke (WebDriver_Smoke.md, kept small and boring). One session,
 * the cases in order; what can run on all three systems runs on all three —
 * the same promise for the checks as for the product.
 *
 *  S1  the app starts and the throwaway vault opens
 *  S1b the window fetches the scripts' engine from the bundle and compiles it (ADR 0020)
 *  S2  a new note, a typed marker, the marker IN THE FILE on disk
 *  S3  spell checking: the editor is marked for the platform's checker, and on
 *      macOS the WebView's own setting is on (issue #135 — the attribute alone
 *      did nothing there)
 *  S4a the quick capture shortcut is switched on and recorded — on macOS with a
 *      REAL click on the recorder and real keys (issue #123: a clicked button
 *      gets no focus in WebKit there, which the driver's synthetic click, with
 *      its forced focus, never shows)
 *  S4b macOS: with the Finder in front, the recorded shortcut pressed for real
 *      opens the capture window — the system-wide key reaches the app
 *  S5  the note moves into a second window, which shows it and writes to the
 *      file (#86: the second window had never run under a suite)
 *
 * OS dialogs (print, keychain, folder picker) cannot be driven by WebDriver and
 * stay in the manual section of the Release Gate Checklist. Neither does it
 * restart the app: the proof of S2 and S5 is the FILE, read by this process.
 * Until 2026-10-06 the spec restarted the app (`browser.reloadSession()`) and
 * the restart never came back — a second launch meeting the single-instance
 * lock of the first is the suspicion, not a finding; session restore is
 * covered by the mocked suites.
 *
 * Labels come from the English catalog (the runners' system language), read
 * from the one source both shells use, so a reworded label moves the spec with
 * it. Test ids where the app has them.
 */

const isMac = process.platform === "darwin";
const en = JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/ui/src/locales/en.json"), "utf8")) as {
  shortcuts: { openSettings: string };
  settings: { sectionBehavior: string };
  common: { close: string };
  contextMenu: { paste: string; pasteFailed: string };
  quickCapture: { section: string; recording: string; failedTaken: string; failedInvalid: string };
};

// WebDriver's codes for the modifier keys in Element Send Keys (W3C §17.4.2).
const CTRL = String.fromCharCode(0xe009);
const ALT = String.fromCharCode(0xe00a);
const ENTER = String.fromCharCode(0xe007);

/** How the settings show Control+Alt+K: `⌃ + ⌥ + K` on a Mac, `Ctrl + Alt + K` elsewhere. */
const recordedLabel = isMac ? `${String.fromCharCode(0x2303)} + ${String.fromCharCode(0x2325)} + K` : "Ctrl + Alt + K";
const CAPTURE_WINDOW = "capture-main";

async function dismissDialogs(): Promise<void> {
  // A fresh profile greets with dialogs of its own (What's New at the least),
  // and a dialog over the ribbon takes the click (second Linux run,
  // 2026-10-06: "element click intercepted"). They close on Escape; three
  // rounds are more than a first start has ever shown.
  for (let round = 0; round < 3 && (await $('[role="dialog"]').isExisting()); round += 1) {
    await browser.keys("Escape");
    await browser.pause(400);
  }
}

/** Closes an open dialog by its close button, Escape as the second way. */
async function closeDialog(): Promise<void> {
  const close = $(`[role="dialog"] button[aria-label="${en.common.close}"]`);
  if (await close.isExisting()) await close.click();
  await dismissDialogs();
}

/** Where an element's centre is on the screen, in points (macOS only — for a real click). */
async function screenCentre(selector: string): Promise<{ x: number; y: number }> {
  const box = await browser.execute((sel: string) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, innerHeight: window.innerHeight };
  }, selector);
  if (!box) throw new Error(`no element for ${selector}`);
  mac.activatePlainva();
  const frame = mac.frontWindowFrame();
  // The window draws under a transparent title bar (titleBarStyle Overlay), so
  // the page starts at the window's top edge; should a title bar take room,
  // it is the difference between the window and the page.
  const titleBar = Math.max(0, frame.height - box.innerHeight);
  return { x: Math.round(frame.x + box.left + box.width / 2), y: Math.round(frame.y + titleBar + box.top + box.height / 2) };
}

/**
 * Types into the editor of the current window, at the end of the note.
 *
 * Linux and Windows: to the element through the driver — on WebKitGTK the
 * global key actions went nowhere (fifth run, 2026-10-06), the element's own
 * did. macOS: for real, a click into the editor, Cmd+Down to the end of the
 * note and typed keys through System Events. The embedded driver's synthetic
 * text (`execCommand('insertText')`) reached CodeMirror in one run and not in
 * the next, in the main window and in the second (2026-10-29), so it proves
 * nothing either way there.
 */
async function typeIntoEditor(text: string): Promise<void> {
  const editor = $(".cm-content");
  if (isMac) {
    const at = await screenCentre(".cm-content");
    mac.clickAt(at.x, at.y);
    mac.keyCode(125, ["command"]);
    mac.typeText(text);
    return;
  }
  await editor.click();
  await editor.addValue(text);
}

/** The app's own list of its windows, for a failure message: what exists, whether the driver sees it or not. */
async function appWindows(): Promise<string> {
  try {
    const labels = await browser.execute(async () => {
      const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__;
      return internals ? await internals.invoke("plugin:window|get_all_windows") : "no Tauri internals";
    });
    return JSON.stringify(labels);
  } catch (error) {
    return `unknown (${error instanceof Error ? error.message : String(error)})`;
  }
}

/**
 * `browser.waitUntil` whose failure message is written when it fails, not when
 * the wait starts — "now" in a message has to be the state at the timeout.
 */
async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeout: number,
  explain: () => string | Promise<string>,
  interval = 500,
): Promise<void> {
  try {
    await browser.waitUntil(condition, { timeout, interval });
  } catch (error) {
    throw new Error(`${await explain()} [${error instanceof Error ? error.message : String(error)}]`, { cause: error });
  }
}

function fileHolds(file: string, text: string): boolean {
  return existsSync(file) && readFileSync(file, "utf8").includes(text);
}

describe("Plainva native smoke", () => {
  const marker = `smoke-marker-${Date.now()}`;
  const secondMarker = `second-window-${Date.now()}`;
  let vault = "";
  let mainHandle = "";
  const note = () => join(vault, "smoke-note.md");

  before(() => {
    vault = process.env.PLAINVA_SMOKE_VAULT ?? "";
    if (!vault) throw new Error("PLAINVA_SMOKE_VAULT is not set (wdio.conf onPrepare)");
  });

  it("S1 starts and opens the vault", async () => {
    // The store pre-seed (wdio.conf onPrepare) auto-opens the vault; the ribbon
    // is always present once a vault is open.
    await $('[data-testid="ribbon-tasks"]').waitForExist({ timeout: 60_000 });
    mainHandle = await browser.getWindowHandle();
    // An explicit switch tells the service that this spec chooses its window
    // itself. Without it the service looks for the active window before every
    // find and click, through a helper plugin this app does not carry, and
    // waits five seconds for it each time (first run with S4, 2026-10-29: the
    // case ran out of its three minutes on that alone).
    await browser.switchToWindow(mainHandle);
    // A person's app is in front; one started by the service is not
    // necessarily (macOS: the name field of S2 never heard its Enter in a
    // window that was not key, 2026-10-29).
    if (isMac) mac.activatePlainva();
    await dismissDialogs();
  });

  /**
   * The engine that runs scripts is WebAssembly (ADR 0020, decision 6):
   * QuickJS-ng, a module of its own that the bundle ships as an asset. The
   * mocked suites run in a browser without the window's content security
   * policy, so only the real window can say whether it holds: the window
   * fetches the module the way the script worker does — from the bundle's
   * own address — and compiles it (`script-src … 'wasm-unsafe-eval'` in
   * tauri.conf.json). What this asks of the window is what the worker asks:
   * a worker has the window's policy or none.
   */
  it("S1b fetches and compiles the scripts' engine from the bundle", async () => {
    const assets = resolve(process.cwd(), "dist/assets");
    const engine = existsSync(assets) ? readdirSync(assets).find((name) => /^emscripten-module-[\w-]+\.wasm$/.test(name)) : undefined;
    if (!engine) throw new Error(`the bundle carries no engine module in ${assets}`);
    const outcome = await browser.executeAsync((file: string, done: (result: string) => void) => {
      fetch(`/assets/${file}`)
        .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((bytes) => WebAssembly.compile(bytes))
        .then(
          (module) => done(`compiled ${WebAssembly.Module.imports(module).length}`),
          (error: unknown) => done(`refused: ${error instanceof Error ? error.message : String(error)}`),
        );
    }, engine);
    if (!outcome.startsWith("compiled ")) throw new Error(`the window does not compile the engine — ${outcome}`);
  });

  it("S2 writes a typed note to the vault on disk", async () => {
    // By test id, like every other ribbon entry: the label follows the app's
    // language and the catalog's wording, the id does not.
    await $('[data-testid="ribbon-new"]').click();
    // "New note" asks for the name first, in a field in the file tree.
    const name = $('[data-testid="file-tree"] input.pv-field');
    await name.waitForExist({ timeout: 10_000 });
    await name.setValue("smoke-note");
    if (isMac) {
      // The name field is a form, and a form submits on Enter only for a
      // trusted key: the embedded driver's synthetic Enter reached the field
      // and submitted nothing (2026-10-29, twice). A real Return does.
      mac.activatePlainva();
      mac.pressReturn();
    } else {
      // To the field itself, like the marker below.
      await name.addValue(ENTER);
    }

    const editor = $(".cm-content");
    await editor.waitForExist({ timeout: 10_000 });
    await typeIntoEditor(marker);

    // Autosave runs about a second after the last key; give the atomic write
    // its time and then read what is actually in the vault.
    await waitFor(
      () => fileHolds(note(), marker),
      20_000,
      () => `the marker never reached ${note()}; the vault holds: ${existsSync(vault) ? readdirSync(vault).join(", ") : "nothing"}`,
    );
  });

  /**
   * "Paste" in the app's own menu reads text another program put on the clipboard (issue #214).
   * WebKitGTK refuses every script read of the clipboard while the web view's setting
   * `javascript-can-access-clipboard` is off, as it is in this app: the menu said "Could not paste
   * from the clipboard" and pasted nothing, while Ctrl+V worked. Linux only: there the read goes to
   * `read_clipboard_text`; the Mac and Windows read through the web view as before.
   * `xclip -quiet` is the other program: it owns the clipboard in the foreground until it is ended.
   */
  it("S2b pastes another program's text from the app's menu (Linux)", async function () {
    if (process.platform !== "linux") this.skip();
    const foreign = `from another program ${Date.now()}`;
    const owner = spawn("xclip", ["-selection", "clipboard", "-quiet"], { stdio: ["pipe", "ignore", "ignore"] });
    try {
      owner.stdin.end(foreign);
      // xclip owns the clipboard only once it has started: a fixed pause raced it, and a menu that read the
      // clipboard before then pasted nothing, as it should (run 51559380129, twice). Asked until it holds the text.
      await waitFor(
        async () => {
          try {
            return execFileSync("xclip", ["-o", "-selection", "clipboard"], { encoding: "utf8", timeout: 2_000 }) === foreign;
          } catch {
            return false;
          }
        },
        10_000,
        () => "xclip never held the other program's text on the clipboard",
      );
      const editor = $(".cm-content");
      await editor.click();
      // The app opens its own menu over the editor only with spell checking off (its default;
      // webviewHardening.ts leaves the right click to the system's menu while the editor carries
      // spellcheck="true"), and wdio.conf seeds the switch on for S3. The editor here is as with the
      // switch off, for this one event, and as before right after it. The page gets the right click's
      // event, the one the app's listener opens its menu on: a WebDriver right click reached no page
      // under WebKitWebDriver (run 50920861293). The click on Paste, and the clipboard behind it, stays
      // a real click. ContextMenuHost.test.tsx opens the menu the same way and finds this XPath in it.
      const activation = await browser.execute(() => {
        const content = document.querySelector(".cm-content");
        if (!content) throw new Error("no editor");
        const before = content.getAttribute("spellcheck");
        content.setAttribute("spellcheck", "false");
        try {
          const box = content.getBoundingClientRect();
          content.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: box.left + 20, clientY: box.top + 10 }));
        } finally {
          if (before === null) content.removeAttribute("spellcheck");
          else content.setAttribute("spellcheck", before);
        }
        const nav = navigator as Navigator & { userActivation?: { isActive: boolean } };
        return nav.userActivation ? "present" : "absent";
      });
      // What the menu's reader may lean on at this WebKitGTK (review of issue 214, F3): measured, not asserted.
      console.log(`S2b: navigator.userActivation is ${activation} in this web view`);
      // WebDriver takes no text match on an attribute selector: XPath names the item by role and label.
      const paste = $(`//*[@role="menu"]//*[@role="menuitem"][contains(normalize-space(.), "${en.contextMenu.paste}")]`);
      await paste.waitForExist({ timeout: 10_000 });
      // Every toast from here on, kept: an error toast stands 8 s, less than the wait below.
      await browser.execute(() => {
        const w = window as unknown as { __s2bToasts: string[] };
        w.__s2bToasts = [];
        new MutationObserver((records) => {
          for (const r of records) {
            for (const node of Array.from(r.addedNodes)) {
              const toast = node instanceof Element ? (node.matches(".pv-toast") ? node : node.querySelector(".pv-toast")) : null;
              if (toast) w.__s2bToasts.push(`${toast.getAttribute("role")}: ${toast.textContent ?? ""}`);
            }
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
      await paste.click();
      await waitFor(
        async () => ((await editor.getText()) ?? "").includes(foreign),
        10_000,
        async () => {
          const seen = await browser.execute(async () => {
            const w = window as unknown as { __s2bToasts?: string[]; __TAURI_INTERNALS__?: { invoke(cmd: string): Promise<unknown> } };
            const read = await Promise.resolve(w.__TAURI_INTERNALS__?.invoke("read_clipboard_text")).then((v) => JSON.stringify(v), (e) => `threw ${String(e)}`);
            return { toasts: w.__s2bToasts ?? [], read };
          });
          return `the menu's paste never reached the editor; read_clipboard_text now gives ${seen.read} (the text: ${JSON.stringify(foreign)}); toasts since the click: ${seen.toasts.length ? seen.toasts.join(" | ") : "none"}`;
        },
      );
      await waitFor(() => fileHolds(note(), foreign), 20_000, () => `the pasted text never reached ${note()}`);
    } finally {
      owner.kill();
    }
  });

  it("S2c a copy in the live preview names itself on the system's clipboard and pastes back as its Markdown (issue #209)", async () => {
    // The real clipboard of WKWebView: a copy by a real Cmd+C goes to the macOS
    // pasteboard, and the HTML there must still carry the copy's id for a paste
    // to give the Markdown back. WebView2 and WebKitGTK are proven in the
    // Playwright suites; only the Mac's pasteboard is not.
    if (!isMac) return;
    const passage = "## Steps **now**\n\n- [ ] Call [[Anna|her]]";
    const range = await browser.execute((text: string) => {
      const v = (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: any } } }).cmTile.root.view; // eslint-disable-line @typescript-eslint/no-explicit-any
      const from = v.state.doc.length;
      v.dispatch({ changes: { from, insert: `\n\n${text}\n\nEND` } });
      v.focus();
      v.dispatch({ selection: { anchor: from + 2, head: from + 2 + text.length } });
      return [from, from + 2 + text.length];
    }, passage);
    mac.activatePlainva();
    mac.keystroke("c", ["command"]);
    // The pasteboard is written as the key is handled: asked again for a while, not once (review 2, F12).
    let html = "";
    await waitFor(
      async () => {
        html = mac.osa("ObjC.import('AppKit'); ObjC.unwrap($.NSPasteboard.generalPasteboard.stringForType('public.html')) || ''", "JavaScript");
        return html.includes("data-plainva-copy=");
      },
      10_000,
      () => `the pasteboard's HTML after Cmd+C carries no copy id: ${html.slice(0, 300) || "(no HTML)"}`,
    );
    console.log(`S2c: the pasteboard's HTML begins ${JSON.stringify(html.slice(0, 160))}`);
    await browser.execute(() => {
      const v = (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: any } } }).cmTile.root.view; // eslint-disable-line @typescript-eslint/no-explicit-any
      v.focus();
      v.dispatch({ selection: { anchor: v.state.doc.length } });
    });
    mac.keystroke("v", ["command"]);
    await waitFor(
      async () => (await browser.execute(() => (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString())).endsWith(`END${passage}`),
      10_000,
      () => "Cmd+V did not paste the copy's Markdown back",
    );
    // The note as it was, for the steps after this one.
    await browser.execute((from: number) => {
      const v = (document.querySelector(".cm-content") as unknown as { cmTile: { root: { view: any } } }).cmTile.root.view; // eslint-disable-line @typescript-eslint/no-explicit-any
      v.dispatch({ changes: { from, to: v.state.doc.length } });
    }, range[0]);
  });

  it("S3 hands the editor to the platform's spell checker", async () => {
    // The device switch is on (wdio.conf seeds it); the editor follows it.
    await browser.waitUntil(async () => (await $(".cm-content").getAttribute("spellcheck")) === "true", {
      timeout: 10_000,
      timeoutMsg: 'the editor never carried spellcheck="true" with the device switch on',
    });
    if (isMac) {
      // WKWebView marks only while its own setting is on (issue #135); the app
      // sets it at the first start, in the defaults of its bundle identifier.
      const value = mac.readDefault("WebContinuousSpellCheckingEnabled");
      if (value !== "1") {
        throw new Error(`defaults read ${mac.APP_ID} WebContinuousSpellCheckingEnabled gave ${value === null ? "nothing (not set)" : `"${value}"`}, expected 1`);
      }
    }
  });

  it("S4a switches the quick capture on and records its shortcut", async () => {
    await dismissDialogs();
    await $(`button[aria-label="${en.shortcuts.openSettings}"]`).click();
    const area = $(`//button[contains(@class,"pv-navlink")][.//span[normalize-space()="${en.settings.sectionBehavior}"]]`);
    await area.waitForExist({ timeout: 10_000 });
    await area.click();

    const card = $(`[role="group"][aria-label="${en.quickCapture.section}"]`);
    await card.waitForExist({ timeout: 10_000 });
    const toggle = card.$('[role="switch"]');
    if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
    await browser.waitUntil(async () => (await toggle.getAttribute("aria-checked")) === "true", {
      timeout: 10_000,
      timeoutMsg: "the quick capture switch did not turn on",
    });

    const record = '[data-testid="quick-capture-record"]';
    // The switch flips at once, but the card stays busy - recorder disabled -
    // until the setting is stored and the shortcut registered. A WebDriver
    // click does not wait for that the way a Playwright click does: on Linux it
    // landed on the disabled button and did nothing (runs 42902554320,
    // 42997612948). Click it once it can be used, as a user would.
    await $(record).waitForEnabled({
      timeout: 10_000,
      timeoutMsg: "the recorder stayed disabled after the quick capture switch turned on",
    });
    if (isMac) {
      // A real click: the recorder has to start without the focus the driver's
      // click would force onto the button.
      const at = await screenCentre(record);
      mac.clickAt(at.x, at.y);
    } else {
      await $(record).click();
    }
    await browser.waitUntil(async () => (await card.getText()).includes(en.quickCapture.recording), {
      timeout: 10_000,
      timeoutMsg: isMac
        ? "a real click on the recorder did not start the recording (issue #123)"
        : "a click on the recorder did not start the recording",
    });

    if (isMac) {
      mac.keystroke("k", ["control", "option"]);
    } else {
      // To the button, which the click left focused; the recorder listens on
      // the window and hears it there.
      await $(record).addValue(`${CTRL}${ALT}k`);
    }

    const shown = card.$('[data-testid="quick-capture-shortcut"]');
    await waitFor(
      async () => (await shown.getAttribute("aria-label")) === recordedLabel,
      10_000,
      async () => `the recorder did not take Control+Alt+K (shows "${await shown.getAttribute("aria-label")}")`,
    );
    // Registered, not just written down: the system refusing it would stand
    // under the switch.
    await browser.waitUntil(async () => (await toggle.getAttribute("disabled")) === null, { timeout: 10_000 });
    const text = await card.getText();
    if (text.includes(en.quickCapture.failedTaken) || text.includes(en.quickCapture.failedInvalid)) {
      throw new Error(`the system refused the recorded shortcut: ${text}`);
    }
  });

  /** A Tauri command from the main window, as the page would call it. */
  const invoke = (cmd: string, args: Record<string, unknown> = {}) =>
    browser.execute(async (c: string, a: Record<string, unknown>) => {
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
      return internals.invoke(c, a);
    }, cmd, args);

  /** The app's process ids, or "none": a process that ended answers every later request with ECONNREFUSED. */
  const alive = () => {
    try {
      return execFileSync("/usr/bin/pgrep", ["-x", "plainva-desktop"], { encoding: "utf8" }).trim().replace(/\s+/g, ",") || "none";
    } catch {
      return "none";
    }
  };

  /**
   * The shortcut pressed three times with the Finder in front (issue #210).
   * Each time the capture window has to be on screen and empty; it is then
   * closed by a real click on its x — the driver standing on the MAIN window,
   * so the window that goes is not the driver's current one — and has to be
   * gone from the app's window list, not hidden in it. Every step goes to the
   * job log with the app's process id, so a process that ends is placed.
   */
  async function captureRounds(tag: string): Promise<void> {
    const step = (text: string) => console.log(`[${tag}] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    const captureVisible = async () => {
      if (!(await browser.getWindowHandles()).includes(CAPTURE_WINDOW)) return false;
      await browser.switchToWindow(mainHandle);
      return (await invoke("plugin:window|is_visible", { label: CAPTURE_WINDOW })) === true;
    };
    for (const round of [1, 2, 3]) {
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      step(`press ${round}`);
      mac.keystroke("k", ["control", "option"]);
      await waitFor(
        captureVisible,
        15_000,
        async () => `${tag} press ${round}: Control+Option+K showed no capture window (windows: ${await appWindows()}; process: ${alive()})`,
      );
      step(`press ${round}: capture window visible`);
      await browser.switchToWindow(CAPTURE_WINDOW);
      const field = $('[data-testid="quick-capture-field-input"]');
      await field.waitForExist({ timeout: 10_000 });
      const typed = await field.getValue();
      if (typed !== "") throw new Error(`${tag} press ${round}: the capture window came back holding "${typed}", not empty`);
      await closeCaptureByRealClick(`${tag} press ${round}`, step);
    }
  }

  /**
   * Closes the capture window by a real click on its x, the driver standing on
   * the main window, and waits until it is gone from the app's window list.
   * Expects the driver on the capture window; leaves it on the main one.
   */
  async function closeCaptureByRealClick(where: string, step: (text: string) => void): Promise<void> {
    const box = await browser.execute(() => {
      const r = document.querySelector('[data-testid="quick-capture-close"]')!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await browser.switchToWindow(mainHandle);
    // The window has no frame (decorations off): its page starts at its outer position.
    const at = (await invoke("plugin:window|outer_position", { label: CAPTURE_WINDOW })) as { x: number; y: number };
    const scale = (await invoke("plugin:window|scale_factor", { label: CAPTURE_WINDOW })) as number;
    // The app in front first: a click on a window of an inactive app may only
    // activate it. The capture window stays above the main one (always on top).
    mac.activatePlainva();
    step(`${where}: clicking its x`);
    mac.clickAt(Math.round(at.x / scale + box.x), Math.round(at.y / scale + box.y));
    await waitFor(
      async () => !JSON.stringify(await invoke("plugin:window|get_all_windows")).includes(CAPTURE_WINDOW),
      10_000,
      async () => `${where}: the closed capture window is still there (windows: ${await appWindows()}; process: ${alive()})`,
    );
    step(`${where}: capture window gone`);
  }

  // Without a tray icon: the control for S4c. Closing really closed the
  // capture window before #210 too, so a process that ends here ends for the
  // repeated closing, not for the rule about the tray.
  (isMac ? it : it.skip)("S4b opens the capture window from the system-wide shortcut, three times (macOS)", async () => {
    await browser.switchToWindow(mainHandle);
    await captureRounds("S4b");
    mac.activatePlainva();
  });

  // Issue #210: with a tray icon registered, closing the capture window used
  // to HIDE it, and the next press only focused the hidden window — once per
  // start. Registered here straight through the command the settings use; the
  // menu bar of a macOS runner shows it.
  (isMac ? it : it.skip)("S4c opens the capture window again and again while a tray icon is registered (macOS, issue #210)", async () => {
    await browser.switchToWindow(mainHandle);
    await invoke("tray_enable", { openLabel: "Open", newTaskLabel: "New task", journalLabel: "Journal", nextLabel: "-", quitLabel: "Quit" });
    let failed: unknown = null;
    try {
      await captureRounds("S4c");
    } catch (error) {
      failed = error;
      console.log(`[S4c] ${new Date().toISOString()} failed: ${error instanceof Error ? error.message : String(error)} (process: ${alive()})`);
    }
    // Cleaning up must not hide the first failure behind its own.
    try {
      await browser.switchToWindow(mainHandle);
      await invoke("tray_disable");
      mac.activatePlainva();
    } catch (error) {
      console.log(`[S4c] ${new Date().toISOString()} cleanup failed: ${error instanceof Error ? error.message : String(error)} (process: ${alive()})`);
      failed ??= error;
    }
    if (failed) throw failed;
  });

  // Review of #210 (H1): with text in the capture window, Plainva hidden as a
  // whole (Cmd+H). No window of a hidden app reports itself visible; the next
  // press has to bring the application and the SAME window back, text and all
  // — not replace it with an empty one. With a tray icon, as in the issue, and
  // the main window closed into it first: bringing the application back
  // (NSApplication unhide) must not bring that window along.
  (isMac ? it : it.skip)("S4d brings a hidden Plainva back with the text still in the capture window, the main window staying in the tray (macOS, Cmd+H)", async () => {
    const step = (text: string) => console.log(`[S4d] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    const typed = "kept behind Cmd+H";
    await browser.switchToWindow(mainHandle);
    await invoke("tray_enable", { openLabel: "Open", newTaskLabel: "New task", journalLabel: "Journal", nextLabel: "-", quitLabel: "Quit" });
    const captureVisible = async () => {
      if (!(await browser.getWindowHandles()).includes(CAPTURE_WINDOW)) return false;
      await browser.switchToWindow(mainHandle);
      return (await invoke("plugin:window|is_visible", { label: CAPTURE_WINDOW })) === true;
    };
    const mainVisible = async () => (await invoke("plugin:window|is_visible", { label: "main" })) === true;
    let failed: unknown = null;
    try {
      // Closed into the tray the way its x does: Rust hides it (tray::hide_instead_of_quit).
      await invoke("plugin:window|close", { label: "main" });
      await waitFor(async () => !(await mainVisible()), 10_000, async () => `S4d: closing the main window with a tray icon did not hide it (windows: ${await appWindows()})`);
      step("main window closed into the tray");
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      mac.keystroke("k", ["control", "option"]);
      await waitFor(captureVisible, 15_000, async () => `S4d: Control+Option+K showed no capture window (windows: ${await appWindows()}; process: ${alive()})`);
      await browser.switchToWindow(CAPTURE_WINDOW);
      const field = $('[data-testid="quick-capture-field-input"]');
      await field.waitForExist({ timeout: 10_000 });
      await field.setValue(typed);
      if ((await field.getValue()) !== typed) throw new Error(`S4d: the field took "${await field.getValue()}", not the text`);
      step("text typed, hiding Plainva");

      await browser.switchToWindow(mainHandle);
      mac.hidePlainva();
      await waitFor(() => mac.plainvaHidden(), 10_000, () => "S4d: System Events did not hide Plainva");
      const visibleWhileHidden = await invoke("plugin:window|is_visible", { label: CAPTURE_WINDOW });
      step(`Plainva hidden; the capture window reports visible: ${String(visibleWhileHidden)}`);

      mac.activateFinder();
      mac.keystroke("k", ["control", "option"]);
      step("pressed the shortcut");
      await waitFor(
        async () => !mac.plainvaHidden() && (await captureVisible()),
        15_000,
        async () => `S4d: the shortcut left Plainva hidden (${mac.plainvaHidden()}) or its capture window out of sight (windows: ${await appWindows()}; process: ${alive()})`,
      );
      await browser.switchToWindow(CAPTURE_WINDOW);
      const back = await $('[data-testid="quick-capture-field-input"]').getValue();
      if (back !== typed) throw new Error(`S4d: the capture window came back holding "${back}", not the text typed before Cmd+H`);
      step(`back with the text; in front: ${mac.frontmostProcess()}`);
      await browser.switchToWindow(mainHandle);
      // A moment for anything the application's return would still bring up.
      await browser.pause(1_000);
      if (await mainVisible()) throw new Error("S4d: bringing Plainva back after Cmd+H also brought the main window out of the tray");
      step("the main window stayed in the tray");
      await browser.switchToWindow(CAPTURE_WINDOW);
      await closeCaptureByRealClick("S4d", step);
    } catch (error) {
      failed = error;
      step(`failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      await browser.switchToWindow(mainHandle);
      await invoke("plugin:window|show", { label: "main" });
      await invoke("tray_disable");
      mac.activatePlainva();
    } catch (error) {
      step(`cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      failed ??= error;
    }
    if (failed) throw failed;
  });

  // Not on Windows, and not because of the app: the Windows smoke build gives
  // the main window a WebView2 debugging port in its browser arguments (the
  // Edge driver reaches the WebView no other way, tauri.smoke.conf.json), and
  // WebView2 refuses a second WebView with different arguments in the same
  // data folder. A window opened at run time has the default ones, so in this
  // build the second window is never created (2026-10-29: the app's own window
  // list held "main" alone). Linux and macOS run it.
  (process.platform === "win32" ? it.skip : it)("S5 moves the note into a second window that writes to the file", async () => {
    await browser.switchToWindow(mainHandle);
    await closeDialog();
    const before = await browser.getWindowHandles();

    // The command as the editor's menu has it.
    await $('[data-testid="editor-menu-btn"]').click();
    const item = $('[data-testid="editor-menu-new-window"]');
    await item.waitForExist({ timeout: 10_000 });
    await item.click();

    let second = "";
    await waitFor(
      async () => {
        const now = await browser.getWindowHandles();
        second = now.find((handle) => !before.includes(handle) && handle !== CAPTURE_WINDOW) ?? "";
        return second !== "";
      },
      20_000,
      async () =>
        `no second window appeared to the driver (before: ${before.join(", ")}; now: ${(await browser.getWindowHandles()).join(", ")}; ` +
        `the app's own windows: ${await appWindows()})`,
    );
    await browser.switchToWindow(second);
    const editor = $(".cm-content");
    await editor.waitForExist({ timeout: 20_000 });
    await browser.waitUntil(async () => (await editor.getText()).includes(marker), {
      timeout: 10_000,
      timeoutMsg: "the second window does not show the note's text",
    });
    await typeIntoEditor(` ${secondMarker}`);
    await waitFor(
      () => fileHolds(note(), secondMarker),
      20_000,
      () => `the second window's text never reached ${note()}; the file holds: ${existsSync(note()) ? JSON.stringify(readFileSync(note(), "utf8")) : "nothing"}`,
    );
    if (!fileHolds(note(), marker)) throw new Error("the second window's save lost the first marker");
    await browser.switchToWindow(mainHandle);
  });
  // Diagnosis of #210, off unless a dispatch asks for it: the first macOS run
  // of S4c lost the app's process when the capture window closed while the
  // DRIVER stood on it (a WebDriver click on its x). S4b and S4c close it with
  // a real click instead. This case does the driver's way five times, last in
  // the spec so nothing after it dies with it; the step log, the app's
  // standard error and the crash reports say how the process ended, if it did.
  (isMac && process.env.PLAINVA_SMOKE_DRIVER_CLOSE_PROBE === "paused" ? it : it.skip)("S9 probe: the driver closes the capture window it stands on, five times (macOS, diagnosis of #210)", async () => {
    const step = (text: string) => console.log(`[S9] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    await browser.switchToWindow(mainHandle);
    await invoke("tray_enable", { openLabel: "Open", newTaskLabel: "New task", journalLabel: "Journal", nextLabel: "-", quitLabel: "Quit" });
    for (const round of [1, 2, 3, 4, 5]) {
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      step(`press ${round}`);
      mac.keystroke("k", ["control", "option"]);
      await waitFor(
        async () => (await browser.getWindowHandles()).includes(CAPTURE_WINDOW),
        15_000,
        async () => `S9 press ${round}: no capture window (process: ${alive()})`,
      );
      await browser.switchToWindow(CAPTURE_WINDOW);
      await $('[data-testid="quick-capture-close"]').waitForExist({ timeout: 10_000 });
      step(`press ${round}: the driver clicks the x of the window it stands on`);
      await $('[data-testid="quick-capture-close"]').click();
      // Give a dying process the moment it needs, then ask whether it is there.
      await browser.pause(1_500);
      step(`press ${round}: after the close`);
      await browser.switchToWindow(mainHandle);
      await waitFor(
        async () => !JSON.stringify(await invoke("plugin:window|get_all_windows")).includes(CAPTURE_WINDOW),
        10_000,
        async () => `S9 press ${round}: the capture window is still there (process: ${alive()})`,
      );
      step(`press ${round}: capture window gone`);
    }
    await invoke("tray_disable");
    mac.activatePlainva();
  });
  // The first S4c run as it was, ten times: the driver on the capture window,
  // a WebDriver click on its x and AT ONCE back to the main window — no pause,
  // the step S9 does differently. Off unless a dispatch asks for "immediate".
  (isMac && process.env.PLAINVA_SMOKE_DRIVER_CLOSE_PROBE === "immediate" ? it : it.skip)("S9b probe: the driver closes the capture window it stands on and switches away at once, ten times (macOS, diagnosis of #210)", async () => {
    const step = (text: string) => console.log(`[S9b] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    await browser.switchToWindow(mainHandle);
    await invoke("tray_enable", { openLabel: "Open", newTaskLabel: "New task", journalLabel: "Journal", nextLabel: "-", quitLabel: "Quit" });
    const captureVisible = async () => {
      if (!(await browser.getWindowHandles()).includes(CAPTURE_WINDOW)) return false;
      await browser.switchToWindow(mainHandle);
      return (await invoke("plugin:window|is_visible", { label: CAPTURE_WINDOW })) === true;
    };
    for (let round = 1; round <= 10; round += 1) {
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      step(`press ${round}`);
      mac.keystroke("k", ["control", "option"]);
      await waitFor(captureVisible, 15_000, async () => `S9b press ${round}: no visible capture window (process: ${alive()})`);
      await browser.switchToWindow(CAPTURE_WINDOW);
      const field = $('[data-testid="quick-capture-field-input"]');
      await field.waitForExist({ timeout: 10_000 });
      await field.getValue();
      step(`press ${round}: the driver clicks the x of the window it stands on`);
      await $('[data-testid="quick-capture-close"]').click();
      await browser.switchToWindow(mainHandle);
      await waitFor(
        async () => !JSON.stringify(await invoke("plugin:window|get_all_windows")).includes(CAPTURE_WINDOW),
        10_000,
        async () => `S9b press ${round}: the capture window is still there (process: ${alive()})`,
      );
      step(`press ${round}: capture window gone`);
    }
    await invoke("tray_disable");
    mac.activatePlainva();
  });
  // Diagnosis of the crash in run 50455623716 (19.12.2026): WebKit's UI side
  // segfaulted in RemoteLayerTreeDrawingAreaProxyMac::didCommitLayerTree about
  // a second after the second real click on the capture window's x in S4b, the
  // page loaded. A crash ends the app and the run, so each variant has its own
  // dispatch value and its own rate (off in every normal run):
  // "close-rounds" S4b's own rounds, "close-early" Esc the moment the page
  // takes it, "close-busy" the page animating, committing layers, when closed.
  const closeProbe = isMac ? process.env.PLAINVA_SMOKE_DRIVER_CLOSE_PROBE : undefined;
  // A round takes three to five seconds; the default limit of a test would cut a probe short.
  const PROBE_TIMEOUT_MS = 900_000;
  const exists = async () => (await browser.getWindowHandles()).includes(CAPTURE_WINDOW);
  const gone = async () => !JSON.stringify(await invoke("plugin:window|get_all_windows")).includes(CAPTURE_WINDOW);

  (closeProbe === "close-rounds" ? it : it.skip)("S9c probe: S4b's rounds 90 times (macOS, diagnosis of the 19.12. crash)", async () => {
    await browser.switchToWindow(mainHandle);
    for (let pass = 1; pass <= 30; pass += 1) {
      await captureRounds(`S9c pass ${pass}`);
      if (alive() === "none") throw new Error(`S9c pass ${pass}: the app's process ended`);
    }
    mac.activatePlainva();
  }).timeout(PROBE_TIMEOUT_MS);

  (closeProbe === "close-early" ? it : it.skip)("S9d probe: the capture window closed by Esc the moment its page takes it, 60 times (macOS, diagnosis of the 19.12. crash)", async () => {
    const step = (text: string) => console.log(`[S9d early] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    for (let round = 1; round <= 60; round += 1) {
      await browser.switchToWindow(mainHandle);
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      const pressed = Date.now();
      mac.keystroke("k", ["control", "option"]);
      await waitFor(exists, 15_000, async () => `S9d early ${round}: no capture window (process: ${alive()})`);
      step(`${round}: pressing Esc ${Date.now() - pressed} ms after the shortcut`);
      // Esc until the page takes it: the earliest moment it can close itself.
      await waitFor(async () => {
        mac.keyCode(53);
        await browser.pause(60);
        return gone();
      }, 10_000, async () => `S9d early ${round}: Esc did not close the capture window (process: ${alive()})`);
      step(`${round}: gone ${Date.now() - pressed} ms after the shortcut`);
      // Long enough for a crash to land before the next round starts.
      await browser.pause(1_500);
      if (alive() === "none") throw new Error(`S9d early ${round}: the app's process ended after the close`);
    }
    mac.activatePlainva();
  }).timeout(PROBE_TIMEOUT_MS);

  (closeProbe === "close-busy" ? it : it.skip)("S9e probe: the capture window closed by its x while its page animates, 60 times (macOS, diagnosis of the 19.12. crash)", async () => {
    // Sharpened: the page is committing layers when it is closed. A probe-only
    // animation on the capture page keeps its content process sending layer
    // trees, the message the crash came in on.
    for (let round = 1; round <= 60; round += 1) {
      await browser.switchToWindow(mainHandle);
      mac.activateFinder();
      await waitFor(() => mac.frontmostProcess() === "Finder", 10_000, () => `the Finder did not come to the front (in front: ${mac.frontmostProcess()})`);
      mac.keystroke("k", ["control", "option"]);
      await waitFor(exists, 15_000, async () => `S9e busy ${round}: no capture window (process: ${alive()})`);
      await browser.switchToWindow(CAPTURE_WINDOW);
      await $('[data-testid="quick-capture-field-input"]').waitForExist({ timeout: 10_000 });
      await browser.execute(() => {
        const spin = document.createElement("div");
        spin.setAttribute("data-probe", "spin");
        spin.style.cssText = "position:fixed;left:0;top:0;width:40px;height:40px;background:rgb(200,0,0);opacity:0.5;will-change:transform;";
        document.body.appendChild(spin);
        spin.animate([{ transform: "translateX(0) rotate(0deg)" }, { transform: "translateX(200px) rotate(360deg)" }], { duration: 300, iterations: Infinity });
      });
      await browser.pause(round % 3 === 0 ? 50 : round % 3 === 1 ? 400 : 1_200);
      await closeCaptureByRealClick(`S9e busy ${round}`, (text) => console.log(`[S9e busy] ${new Date().toISOString()} ${text} (process: ${alive()})`));
      await browser.pause(1_500);
      if (alive() === "none") throw new Error(`S9e busy ${round}: the app's process ended after the close`);
    }
    mac.activatePlainva();
  }).timeout(PROBE_TIMEOUT_MS);

  // An auxiliary window opened from the editor's menu and closed by the
  // window's own close request, 40 times: since 20.12. the central page hands
  // it to the backend, which hides it and destroys it a moment later
  // (src-tauri/src/window_retire.rs). The central window is not probed here:
  // closed, it ends the run.
  (closeProbe === "close-aux" ? it : it.skip)("S9f probe: an auxiliary window opened and closed 40 times (macOS, diagnosis of the 19.12. crash)", async () => {
    const step = (text: string) => console.log(`[S9f aux] ${new Date().toISOString()} ${text} (process: ${alive()})`);
    const labels = async () => ((await invoke("plugin:window|get_all_windows")) as string[]).filter((label) => label !== "main" && label !== CAPTURE_WINDOW);
    await browser.switchToWindow(mainHandle);
    await closeDialog();
    // S5 left its window open with the note in it: asked for a new window,
    // the app brings that one forward instead. It goes first.
    for (const left of await labels()) {
      step(`before the rounds: close ${left}`);
      await invoke("plugin:window|close", { label: left });
      await waitFor(
        async () => !(await labels()).includes(left),
        15_000,
        async () => `S9f aux: ${left} from before is still in the app's window list (windows: ${await appWindows()})`,
      );
    }
    for (let round = 1; round <= 40; round += 1) {
      await browser.switchToWindow(mainHandle);
      // The note back in the central window: S5 and every round before moved
      // it into the window that was then closed.
      const entry = $('//*[@data-testid="file-tree"]//*[normalize-space(text())="smoke-note"]');
      await entry.waitForExist({ timeout: 10_000 });
      await entry.click();
      const menu = $('[data-testid="editor-menu-btn"]');
      await menu.waitForExist({ timeout: 10_000 });
      const before = await labels();
      await menu.click();
      const item = $('[data-testid="editor-menu-new-window"]');
      await item.waitForExist({ timeout: 10_000 });
      await item.click();
      let opened = "";
      await waitFor(
        async () => {
          opened = (await labels()).find((label) => !before.includes(label)) ?? "";
          return opened !== "";
        },
        20_000,
        async () => `S9f aux ${round}: no window opened (windows: ${await appWindows()}; process: ${alive()})`,
      );
      // Its page loaded and drawing: the editor is there.
      await waitFor(
        async () => (await browser.getWindowHandles()).includes(opened),
        20_000,
        async () => `S9f aux ${round}: the driver never saw ${opened}`,
      );
      await browser.switchToWindow(opened);
      await $(".cm-content").waitForExist({ timeout: 20_000 });
      await browser.switchToWindow(mainHandle);
      step(`round ${round}: close ${opened}`);
      await invoke("plugin:window|close", { label: opened });
      await waitFor(
        async () => !(await labels()).includes(opened),
        15_000,
        async () => `S9f aux ${round}: ${opened} is still in the app's window list (windows: ${await appWindows()})`,
      );
      step(`round ${round}: gone`);
      await new Promise((resolve) => setTimeout(resolve, 400));
      if (alive() === "none") throw new Error(`S9f aux ${round}: the app's process ended after the close`);
    }
    mac.activatePlainva();
  }).timeout(PROBE_TIMEOUT_MS);

  // F10 measurement (plan of 2026-12-21, off in every normal run; Linux and
  // macOS, Windows cannot open a second window in its smoke build, see S5):
  // text typed into an auxiliary window, the central page reloaded at once,
  // then the window closed by its close request. A probe, never a verdict: it
  // writes down what happens -- whether the reloaded page opens the window a
  // second time, whether the close goes through, whether the typed text
  // reaches the file -- and fails only when the process ends.
  (process.env.PLAINVA_SMOKE_DRIVER_CLOSE_PROBE === "close-reload" && process.platform !== "win32" ? it : it.skip)(
    "S10 probe: an auxiliary window with typed text, the central page reloaded, the window closed (F10 measurement)",
    async () => {
      const probe: Record<string, unknown> = { platform: process.platform };
      const labels = async () => ((await invoke("plugin:window|get_all_windows")) as string[]).filter((label) => label !== "main" && label !== CAPTURE_WINDOW);
      const reloadMarker = `after-reload-${Date.now()}`;
      try {
        await browser.switchToWindow(mainHandle);
        await closeDialog();
        for (const left of await labels()) {
          await invoke("plugin:window|close", { label: left });
          await waitFor(async () => !(await labels()).includes(left), 15_000, async () => `S10: ${left} from before stays (windows: ${await appWindows()})`);
        }
        const entry = $('//*[@data-testid="file-tree"]//*[normalize-space(text())="smoke-note"]');
        await entry.waitForExist({ timeout: 10_000 });
        await entry.click();
        const before = await labels();
        const handlesBefore = await browser.getWindowHandles();
        await $('[data-testid="editor-menu-btn"]').click();
        const item = $('[data-testid="editor-menu-new-window"]');
        await item.waitForExist({ timeout: 10_000 });
        await item.click();
        let opened = "";
        await waitFor(
          async () => {
            opened = (await labels()).find((label) => !before.includes(label)) ?? "";
            return opened !== "";
          },
          20_000,
          async () => `S10: no window opened (windows: ${await appWindows()})`,
        );
        probe.window = opened;
        // The driver's handle: the label on macOS, a handle of its own on
        // WebKitGTK, so found as S5 finds it -- the one that is new.
        let handle = "";
        await waitFor(
          async () => {
            handle = (await browser.getWindowHandles()).find((h) => !handlesBefore.includes(h) && h !== CAPTURE_WINDOW) ?? "";
            return handle !== "";
          },
          20_000,
          async () => `S10: the driver never saw ${opened}`,
        );
        await browser.switchToWindow(handle);
        await $(".cm-content").waitForExist({ timeout: 20_000 });
        await typeIntoEditor(` ${reloadMarker}`);
        // At once: what was typed is in the window, and the reload meets it there.
        await browser.switchToWindow(mainHandle);
        const reloadAt = Date.now();
        await browser.execute(() => window.location.reload());
        await $('[data-testid="ribbon-tasks"]').waitForExist({ timeout: 60_000 });
        probe.reloadedAfterMs = Date.now() - reloadAt;
        await dismissDialogs();
        // The reloaded page restores the vault's windows: does it open this one again?
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        probe.windowsAfterReload = await labels();
        probe.driverHandlesAfterReload = (await browser.getWindowHandles()).length;
        const closeAt = Date.now();
        await invoke("plugin:window|close", { label: opened });
        let goneAfterMs: number | false = false;
        try {
          await browser.waitUntil(async () => !(await labels()).includes(opened), { timeout: 15_000, interval: 250 });
          goneAfterMs = Date.now() - closeAt;
        } catch {
          goneAfterMs = false;
        }
        probe.closedGoneAfterMs = goneAfterMs;
        probe.windowsAfterClose = await labels();
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        probe.fileHoldsTyped = fileHolds(note(), reloadMarker);
        probe.process = alive();
        // Leave nothing behind for a probe after this one.
        for (const left of await labels()) await invoke("plugin:window|close", { label: left }).catch(() => {});
      } catch (e) {
        probe.error = e instanceof Error ? e.message : String(e);
        probe.process = alive();
      }
      console.log(`[S10 close-reload] ${JSON.stringify(probe)}`);
      if (probe.process === "none") throw new Error(`S10: the app's process ended (${JSON.stringify(probe)})`);
    },
  ).timeout(PROBE_TIMEOUT_MS);
});
