/* eslint-disable @typescript-eslint/no-explicit-any -- the page's stand-in of Tauri is untyped, as in every spec */
/**
 * The desktop's canonical file commands for the E2E pages' stand-ins of Tauri.
 *
 * Every access to vault content goes through the registered root (`src-tauri/src/checked_fs.rs`):
 * `checked_path_exists`, `checked_read_text_file`, `checked_read_dir`, `checked_read_binary_file`, `checked_stat`,
 * `checked_rename`, `checked_mkdir`, `checked_remove`, `checked_move_to_trash` take the root's id and a path in the
 * vault, and `checked_shell_reads_another_path` asks the Shell rule of a path. The specs' stand-ins were written for
 * the fs plugin (`plugin:fs|exists`, `plugin:fs|stat`, `plugin:fs|rename`, …) and the former `move_to_trash`, each
 * with its own test vault. This init script answers every `checked_*` command by handing it on to them with the
 * absolute path the fs plugin took (the root `register_write_root` gave, `mock-root:<path>`, and the item's path in
 * it), through the page's CURRENT `invoke` — so what a stand-in did with a file before, it does now, and a spec that
 * wraps `invoke` later (to refuse a write, to count removals) still sees each one. Such a later wrap sits outside
 * this one: it answers first, a `checked_*` command it is about included.
 *
 * A `checked_*` command this script does not know fails with its name instead of answering nothing: the guard
 * `src/e2eCheckedFs.test.ts` holds that every `checked_*` command the Rust handler lists is answered here.
 *
 * `read_clipboard_text` and `read_clipboard_formats` (`src-tauri/src/clipboard_read.rs`, the system's clipboard
 * text, and its text and HTML, where WebKitGTK refuses a script read) are answered here too: the pages' "system" is the browser, so its answer is the browser's clipboard.
 * The desktop asks it only under Linux after the web view refused; a Linux runner's WebKit can refuse where a spec
 * granted no clipboard permission, and then the page gets what the browser holds, as WebKitGTK's reader would.
 *
 * Installed for every spec by `clockedTest.ts`, before the spec's own script; a page that sets no
 * `__TAURI_INTERNALS__` is not touched. Runs in the page (addInitScript): no imports, no closures over the runner.
 */
export function installTauriCheckedFsCommands(): void {
  const w = window as unknown as Record<string, any>;
  const top = (cmd: string, args: unknown, options?: unknown) => w.__TAURI_INTERNALS__.invoke(cmd, args, options);
  const at = (args: any, rel: unknown = args?.relPath) => {
    const root = String(args?.rootId ?? "").replace(/^mock-root:/, "").replace(/\/$/, "");
    const inner = String(rel ?? "").replace(/^\/+/, "");
    return inner ? `${root}/${inner}` : root;
  };
  const millis = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
    if (value instanceof Date) return value.getTime();
    if (typeof value === "string" && value !== "" && !Number.isNaN(Date.parse(value))) return Date.parse(value);
    return null;
  };
  // The browser's clipboard as the system's, outside the page's own refusal (the stand-in of `read_clipboard_text`).
  const clipboardText = async (): Promise<string> => {
    const text = await navigator.clipboard.readText().catch(() => null);
    if (typeof text !== "string") throw "clipboard read unavailable";
    return text;
  };
  // And its text and HTML (the stand-in of `read_clipboard_formats`): neither is a refusal, as the Rust side says.
  const clipboardFormats = async (): Promise<{ plain: string; html: string }> => {
    const items = await navigator.clipboard.read().catch(() => null);
    if (!items) return { plain: await clipboardText(), html: "" };
    let plain = "";
    let html = "";
    for (const item of items) {
      if (!plain && item.types.includes("text/plain")) plain = await (await item.getType("text/plain")).text();
      if (!html && item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
    }
    if (!plain && !html) throw "no text on the clipboard";
    return { plain, html };
  };
  const answer = async (cmd: string, args: any, options: unknown): Promise<unknown> => {
    switch (cmd) {
      case "checked_path_exists":
        return !!(await top("plugin:fs|exists", { path: at(args) }, options));
      case "checked_read_text_file": {
        const path = at(args);
        if (!(await top("plugin:fs|exists", { path }, options))) return null;
        const bytes = await top("plugin:fs|read_text_file", { path }, options);
        return typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
      }
      case "checked_read_dir": {
        const path = at(args);
        if (!(await top("plugin:fs|exists", { path }, options))) return null;
        const entries = await top("plugin:fs|read_dir", { path }, options);
        return (entries ?? []).map((entry: any) => ({ name: entry.name, isDirectory: !!entry.isDirectory, isFile: entry.isFile ?? (!entry.isDirectory && !entry.isSymlink), isSymlink: !!entry.isSymlink }));
      }
      case "checked_read_binary_file": {
        const bytes = await top("plugin:fs|read_file", { path: at(args) }, options);
        if (typeof bytes === "string") return new TextEncoder().encode(bytes).buffer;
        if (bytes instanceof ArrayBuffer || bytes instanceof Uint8Array || Array.isArray(bytes)) return bytes;
        throw new Error(`checked_read_binary_file: the stand-in gave no bytes for ${at(args)}`);
      }
      case "checked_stat": {
        const s = await top("plugin:fs|stat", { path: at(args) }, options);
        if (!s || typeof s !== "object") throw new Error(`checked_stat: no such item ${at(args)}`);
        const isDirectory = !!(s.isDirectory ?? s.isDir);
        return {
          isFile: typeof s.isFile === "boolean" ? s.isFile : !isDirectory,
          isDirectory,
          isSymlink: !!s.isSymlink,
          size: Number.isSafeInteger(s.size) ? s.size : 0,
          mtime: millis(s.mtime),
          birthtime: millis(s.birthtime),
          dev: typeof s.dev === "number" ? s.dev : null,
          ino: typeof s.ino === "number" ? s.ino : null,
        };
      }
      case "checked_rename":
        await top("plugin:fs|rename", { oldPath: at(args, args?.fromRelPath), newPath: at(args, args?.toRelPath) }, options);
        return null;
      case "checked_mkdir":
        await top("plugin:fs|mkdir", { path: at(args), options: { recursive: true } }, options);
        return null;
      case "checked_remove":
        await top("plugin:fs|remove", { path: at(args), options: { recursive: !!args?.recursive } }, options);
        return null;
      case "checked_move_to_trash":
        await top("move_to_trash", { path: at(args) }, options);
        return null;
      case "checked_shell_reads_another_path":
        // The pages run as the desktop on Linux or macOS, where the Shell rule never refuses.
        return false;
      default:
        throw new Error(`the E2E stand-in answers no command ${cmd}`);
    }
  };
  const wrap = (inner: (...a: unknown[]) => unknown) =>
    async function invoke(this: unknown, cmd: string, args: any, options: unknown) {
      if (typeof cmd === "string" && cmd.startsWith("checked_")) return answer(cmd, args, options);
      if (cmd === "read_clipboard_text") return clipboardText();
      if (cmd === "read_clipboard_formats") return clipboardFormats();
      return inner.call(this, cmd, args, options);
    };
  // Another init script (the transaction commands, `tauriTransactions.ts`) may wrap the same property and the same
  // `invoke` before this one: each set goes through its setter first, and this wrap sits outside what it gives.
  const shim = (internals: any) => {
    if (!internals || typeof internals !== "object") return internals;
    const before = Object.getOwnPropertyDescriptor(internals, "invoke");
    const read = () => (before?.get ? before.get.call(internals) : internals.invoke);
    // Only the stand-in itself (the first `invoke`) is wrapped: a spec that sets `invoke` later wraps what it read,
    // answers the commands it is about (a `checked_*` one included) and hands the rest on to this wrap.
    let wrapped = typeof read() === "function";
    let outer = wrapped ? wrap(read()) : read();
    Object.defineProperty(internals, "invoke", {
      configurable: true,
      enumerable: true,
      get: () => outer,
      set: (fn: unknown) => {
        if (before?.set) before.set.call(internals, fn);
        const inner = before?.get ? before.get.call(internals) : fn;
        outer = !wrapped && typeof inner === "function" ? wrap(inner as (...a: unknown[]) => unknown) : inner;
        wrapped ||= typeof inner === "function";
      },
    });
    return internals;
  };
  const before = Object.getOwnPropertyDescriptor(w, "__TAURI_INTERNALS__");
  let current: unknown = shim(before?.get ? before.get.call(w) : w.__TAURI_INTERNALS__);
  Object.defineProperty(w, "__TAURI_INTERNALS__", {
    configurable: true,
    get: () => current,
    set: (value: unknown) => {
      if (before?.set) before.set.call(w, value);
      current = shim(before?.get ? before.get.call(w) : value);
    },
  });
}
