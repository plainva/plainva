import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bringWindowForward } from "./services/windowForward";

/**
 * Issue #210, as a class: an opener of a window that already exists brought it
 * forward with `unminimize()` and `setFocus()` only. A hidden window takes the
 * focus and stays hidden — the press did nothing visible. Every opener goes
 * through `bringWindowForward` (unminimise, SHOW, focus), and this suite fails
 * a `setFocus` or `unminimize` on a window anywhere else, in any form (a call,
 * a reference, `.call`), so the next opener cannot leave `show()` out.
 *
 * And the other half of the issue: only the central window hides on close
 * (`tray::may_hide_on_close`). The fake platform in
 * `services/captureWindowReopen.test.ts` applies that rule; it is read here
 * from the Rust source, so the fake cannot drift from what the app does.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];
const HELPER = "apps/desktop/src/services/windowForward.ts";

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "e2e") out.push(...sources(path));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** Comments out of the way, so a sentence about `setFocus()` is no call. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

/** Every member access `.setFocus` / `.unminimize` (and the bracket forms) outside the helper. */
function forwardingOutsideTheHelper(files: { file: string; text: string }[]): string[] {
  const found: string[] = [];
  for (const { file, text } of files) {
    if (file === HELPER) continue;
    const body = code(text);
    const re = /\.\s*(setFocus|unminimize)\b|\[\s*["'`](setFocus|unminimize)["'`]\s*\]/g;
    for (let m = re.exec(body); m; m = re.exec(body)) {
      const line = body.slice(0, m.index).split("\n").length;
      found.push(`${file}:${line} ${m[1] ?? m[2]}`);
    }
  }
  return found;
}

const tree = () => DIRS.flatMap((dir) => sources(join(ROOT, dir))).map((path) => ({ file: relative(ROOT, path).split("\\").join("/"), text: readFileSync(path, "utf8") }));

describe("bringing a window forward", () => {
  it("happens only in bringWindowForward", () => {
    expect(forwardingOutsideTheHelper(tree())).toEqual([]);
  });

  it("the helper shows the window, between unminimising and focusing it", async () => {
    const calls: string[] = [];
    await bringWindowForward({
      unminimize: async () => { calls.push("unminimize"); },
      show: async () => { calls.push("show"); },
      setFocus: async () => { calls.push("setFocus"); },
    });
    expect(calls).toEqual(["unminimize", "show", "setFocus"]);
  });

  it("the helper goes on to the focus when the platform refuses the first two steps", async () => {
    const calls: string[] = [];
    const no = async () => { throw new Error("not minimised"); };
    await bringWindowForward({ unminimize: no, show: no, setFocus: async () => { calls.push("setFocus"); } });
    expect(calls).toEqual(["setFocus"]);
  });

  it("the guard sees every form an opener could take", () => {
    const probes: [string, string][] = [
      ["await win.setFocus();", "setFocus"],
      ["await existing.unminimize().catch(() => undefined);", "unminimize"],
      ["getCurrentWindow()\n  .setFocus()", "setFocus"],
      ["const f = win.setFocus; await f.call(win);", "setFocus"],
      ["await win[\"unminimize\"]();", "unminimize"],
      ["win?.setFocus()", "setFocus"],
    ];
    for (const [text, name] of probes) {
      expect(forwardingOutsideTheHelper([{ file: "apps/desktop/src/x.ts", text }]), text).toEqual([`apps/desktop/src/x.ts:${text.split("\n").length > 1 ? 2 : 1} ${name}`]);
    }
    // Not a window: React state setters and a sentence in a comment.
    const quiet = ["setFocus(next);", "const [focus, setFocus] = useState(null);", "// await win.setFocus() once", "/* .unminimize() */"];
    for (const text of quiet) expect(forwardingOutsideTheHelper([{ file: "apps/desktop/src/x.ts", text }]), text).toEqual([]);
  });
});

describe("which window hides on close", () => {
  const tray = readFileSync(join(ROOT, "apps/desktop/src-tauri/src/tray.rs"), "utf8");
  const lib = readFileSync(join(ROOT, "apps/desktop/src-tauri/src/lib.rs"), "utf8");

  it("is the central window alone, while a tray icon is registered", () => {
    expect(tray).toMatch(/pub const MAIN_WINDOW: &str = "main";/);
    const body = /pub fn may_hide_on_close\(label: &str, tray_active: bool\) -> bool \{([^}]*)\}/.exec(tray)?.[1]?.trim();
    // The rule the fake platform of captureWindowReopen.test.ts applies.
    expect(body).toBe("tray_active && label == MAIN_WINDOW");
  });

  it("is decided by that rule and nothing else", () => {
    const hide = /pub fn hide_instead_of_quit<R: Runtime>\(window: &tauri::Window<R>\) -> bool \{([\s\S]*?)\n\}/.exec(tray)?.[1] ?? "";
    expect(hide).toMatch(/if !may_hide_on_close\(window\.label\(\), tray_active\(app\)\) \{\s*return false;\s*\}/);
    // The close handler hides through it, and only through it.
    expect(lib.match(/\.hide\(\)/g) ?? []).toEqual([]);
    expect(tray.match(/\.hide\(\)/g) ?? []).toHaveLength(1);
    expect(lib).toMatch(/CloseRequested \{ api, \.\. \} = event \{\s*if tray::hide_instead_of_quit\(window\) \{/);
  });
});

describe("bringing a hidden Plainva back (#210, macOS Cmd+H)", () => {
  // Without the permission the call is refused, the opener swallows the
  // refusal, and after Cmd+H the shortcut silently shows nothing again.
  it("lets the central window, which opens the capture window, show the application", () => {
    const capability = JSON.parse(readFileSync(join(ROOT, "apps/desktop/src-tauri/capabilities/default.json"), "utf8")) as { windows: string[]; permissions: unknown[] };
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toContain("core:app:allow-app-show");
  });

  it("asks for it before every opening of the capture window", () => {
    const opener = code(readFileSync(join(ROOT, "apps/desktop/src/services/quickCapture.ts"), "utf8"));
    expect(opener).toMatch(/import\("@tauri-apps\/api\/app"\)/);
    expect(opener).toMatch(/async function openOnce\(api: CaptureWindowApi\): Promise<void> \{\s*await api\.showApp\(\)/);
  });
});
