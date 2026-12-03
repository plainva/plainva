// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, type Facts } from "@plainva/ui/testing/sourceFacts";
import { parseWindowParams, buildWindowQuery, isOwnerWindow, resetWindowParamsForTest, windowStateKey, windowStatePrefix } from "./windowContext";

/**
 * The full second window (stage C).
 *
 * Three things have to hold for it, and each of them fails SILENTLY when it
 * does not — which is why they are pinned rather than commented:
 *
 * 1. `?win=full` parses as a client. Anything unrecognised falls back to owner,
 *    so a typo here would not error: it would boot a SECOND window that thinks
 *    it owns the background services, on the same vault, with two sync workers.
 * 2. Tauri assigns capabilities by window LABEL. A `full-1` window that matches
 *    no capability entry is not restricted, it is DEAD — every `invoke` is
 *    denied and the window shows an empty frame.
 * 3. The client window must not carry the owner's permissions either: the whole
 *    point is that one window owns the writes.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");
const APP_SHELL = "apps/desktop/src/AppShell.tsx";
/** Whether the file asks the owner window to run `run`, however it holds the capability (`capabilities.deferToOwner(…)`, a local of it, a destructured one). */
function defers(f: Facts, run: string): boolean {
  const named = /(^|\.)deferToOwner$/;
  const locals = f.declarations().filter((d) => named.test(d.init.text)).map((d) => d.name);
  return f.calls(named, run) || [...locals, ...f.aliasesOf("deferToOwner")].some((local) => f.calls(local, run));
}
const CAPS = join(HERE, "..", "..", "src-tauri", "capabilities");
const clientCaps = JSON.parse(readFileSync(join(CAPS, "auxiliary-window.json"), "utf8"));
const ownerCaps = JSON.parse(readFileSync(join(CAPS, "default.json"), "utf8"));

describe("full second window", () => {
  it("parses ?win=full as a client window", () => {
    const p = parseWindowParams("?win=full&vault=/v&label=full-1");
    expect(p.role).toBe("full");
    expect(p.vaultPath).toBe("/v");
    expect(p.label).toBe("full-1");
  });

  it("is not the owner window", () => {
    // The guard the whole client path hangs on: everything from the vault
    // provider's mode to the window bus reads this one answer.
    resetWindowParamsForTest();
    const p = parseWindowParams("?win=full&vault=/v&label=full-1");
    expect(p.role === "owner").toBe(false);
    // …and an ordinary launch still is, byte for byte.
    expect(isOwnerWindow()).toBe(true);
    resetWindowParamsForTest();
  });

  it("builds a query the parser reads back", () => {
    const q = buildWindowQuery({ role: "full", vaultPath: "/v", label: "full-2" });
    expect(parseWindowParams(q)).toMatchObject({ role: "full", vaultPath: "/v", label: "full-2" });
  });

  it("is covered by the client capability, by label", () => {
    // `full-*` and nothing else: the label prefix IS the permission boundary.
    expect(clientCaps.windows).toContain("full-*");
  });

  it("is not covered by the owner capability", () => {
    expect(ownerCaps.windows, "the owner capability names its windows").toContain("main");
    for (const pattern of ownerCaps.windows as string[]) {
      // The owner set matches "main" exactly; a wildcard here would hand a
      // second window the updater, the watcher and every write permission.
      expect(pattern).toBe("main");
    }
  });
});

/**
 * What the second window does NOT do itself (stage C2).
 *
 * The claim is not "the buttons are gone" — they are not, deliberately: a
 * greyed-out gear explains nothing. It is that the shell decides in ONE place
 * what happens behind them, so a fourth entry point for the same run cannot
 * quietly bypass it.
 */
describe("runs that stay with the central window", () => {
  it("hands the vault-wide runs over from the client shell", () => {
    const shell = code(APP_SHELL);
    // Both events, one listener block: index.md sweep and manual backup.
    expect(defers(shell, "update-indexes"), `the client shell hands the index.md sweep to the owner — ${shell.where}`).toBe(true);
    expect(defers(shell, "backup"), `the client shell hands the manual backup to the owner — ${shell.where}`).toBe(true);
    // …and the local run is switched off in the same window, otherwise it
    // would happen twice.
    const sweeps = shell.callsOf("updateAllManagedIndexes");
    expect(sweeps.length, `the index.md sweep is run from one place — ${sweeps.map((c) => c.where).join(", ")}`).toBe(1);
    expect(
      shell.conditionsOf(sweeps[0]).some((c) => c.test.uses("deferToOwner") && c.holds === false),
      `the local index.md sweep runs only in a window that does not defer it, or it would happen twice — ${sweeps[0].where}`,
    ).toBe(true);
  });

  it("does not leave the vault switcher as a dead command", () => {
    // The palette entry used to call a capability the client did not have — a
    // command that silently did nothing. Since stage D every window has its own
    // vault line, so the command closes THIS window's vault and lands on the
    // chooser instead of asking the central window to switch for everyone.
    const shell = code(APP_SHELL);
    const switchers = shell.propertiesOf("switchVault");
    expect(switchers.length, `the shell hands the palette one switchVault — ${shell.where}`).toBe(1);
    const closes = shell.within([{ rel: switchers[0].rel, file: switchers[0].file, node: switchers[0].value }]);
    expect(closes.calls(/(^|\.)closeVault$/), `the palette's vault switcher closes THIS window's vault instead of asking the central window — ${switchers[0].where}`).toBe(true);
  });

  it("keeps every clock out of the shared shell", () => {
    // The shell is shared, so everything it MOUNTS runs in both windows — and
    // since stage D it renders only for the vault a window SHOWS. A scheduler
    // mounted here would therefore be wrong twice over: two windows on one
    // vault would notify the same appointment twice, and a vault held open for
    // another window would have a sync worker and an indexer but no clock, so
    // its appointments would never fire at all.
    const shell = code(APP_SHELL);
    for (const name of ["ReminderHost", "startReminderScheduler"]) {
      expect(shell.usesOf(name).map((u) => u.where), `the shared shell mounts no clock (${name}): it runs in every window`).toEqual([]);
    }
  });

  it("runs the reminder clock once per open vault, in the central window", () => {
    // A vault is what has appointments, so the clock belongs to the runtime —
    // one per held vault, started only by the window that owns the writes.
    const vault = read("contexts/VaultContext.tsx");
    expect(vault).toContain("startReminderScheduler({");
    expect(vault).toContain("if (isClient) return;");
  });

  it("is the client that defers, never the central window", () => {
    // If the owner ever carried `deferToOwner` it would ask ITSELF and the run
    // would never happen.
    const client = code("apps/desktop/src/FullApp.tsx");
    expect(client.property("deferToOwner"), `the client window carries deferToOwner — ${client.where}`).toBe(true);
    const owner = code("apps/desktop/src/App.tsx");
    expect(owner.propertiesOf("deferToOwner").map((p) => p.where), "the central window never carries deferToOwner: it would ask itself and the run would never happen").toEqual([]);
  });
});

/**
 * What the second window shows about the sync (stage C3).
 *
 * A client has no worker of its own — there is one per vault, in the central
 * window. The mistake worth pinning is the shape of the ABSENCE: a null worker
 * does not read as "ask somebody else", it reads through the whole shell as
 * "this vault does not sync", and the status bar then says LOCAL for a vault
 * that syncs.
 */
describe("sync as a client window shows it", () => {
  it("gives a client window a sync worker rather than none", () => {
    const ctx = read("contexts/VaultContext.tsx");
    expect(ctx).toContain("syncWorker: createClientSyncWorker()");
  });

  it("takes the status from the owner instead of inventing one", () => {
    // Without the mirror the store in this window never leaves "idle".
    expect(read("contexts/VaultContext.tsx")).toContain('bus.onBroadcast("sync-status"');
    expect(read("services/ownerBus.ts")).toContain("installSyncStatusMirror");
  });
});

/**
 * What each window keeps to itself (stage C4, § 5.5).
 *
 * A second window exists in order to show something else. Sidebar widths, what
 * is collapsed and which context sections are open therefore belong to the
 * window, not to the app — while the central window keeps the keys it has
 * always had, so nobody's settings move on update.
 */
describe("window state", () => {
  it("scopes a client's key and leaves the central window's alone", () => {
    resetWindowParamsForTest();
    // An ordinary launch has no query at all: unscoped, byte for byte.
    expect(windowStateKey("plainva-left-sidebar-width")).toBe("plainva-left-sidebar-width");

    resetWindowParamsForTest("?win=full&vault=/v&label=full-1");
    expect(windowStateKey("plainva-left-sidebar-width")).toBe(windowStatePrefix("full-1") + "plainva-left-sidebar-width");
    resetWindowParamsForTest();
  });

  it("keeps the shell off the raw keys", () => {
    // The failure mode is silent and one-directional: a call site that writes
    // the unscoped key from a second window changes the CENTRAL window's
    // sidebar, and only that window's user notices.
    const shell = code(APP_SHELL);
    const raw = shell.callsOf(/(^|\.)localStorage\.(getItem|setItem)$/);
    for (const key of [
      "plainva-left-sidebar-width",
      "plainva-right-sidebar-width",
      "plainva-left-sidebar-collapsed",
      "plainva-right-sidebar-collapsed",
    ]) {
      expect(raw.filter((c) => c.argsMatch(key)).map((c) => c.where), `${key} must go through windowStateKey: a raw key written from a second window moves the central window's sidebar`).toEqual([]);
    }
    const panel = code("apps/desktop/src/components/RightSidebar.tsx");
    expect(panel.calls("windowStateKey"), `the right sidebar scopes its open sections to its window — ${panel.where}`).toBe(true);
  });
});

/**
 * Which vault a window shows (stage C5, rewritten in stage D).
 *
 * Until stage D one process held one open vault, so the central window's switch
 * dragged every other window along. With several vaults open at once that is
 * exactly backwards: a second window exists in order to show something else,
 * and moving it would take away the only reason it is open. Both failure shapes
 * still LOOK like a working window, which is why they are pinned: one drawing
 * the tree of a vault it never chose, and one holding adapters for a vault that
 * nobody is keeping current.
 */
describe("which vault a window shows", () => {
  it("does not drag another window along with the central window's switch", () => {
    const ctx = read("contexts/VaultContext.tsx");
    // The follow was a broadcast a client subscribed to. It is gone, channel
    // and all: leaving the subscription would move a window the moment somebody
    // opened a different vault elsewhere.
    expect(ctx).not.toContain("vault-changed");
    expect(read("services/windowBus.ts")).not.toContain("vault-changed");
  });

  it("tells the central window which vault it holds, so that vault gets a runtime", () => {
    // The runtimes all live in the owner. A window showing vault B whose hold
    // never arrives draws a tree with no indexer, no watcher and no sync worker
    // behind it — current at the moment it opened and never again.
    expect(read("services/windowBus.ts")).toContain('"hold-vault"');
    expect(read("services/ownerBus.ts")).toContain('bus.handle("hold-vault"');
    expect(read("contexts/VaultContext.tsx")).toContain('request("hold-vault"');
  });

  it("remembers a window under the vault it actually shows", () => {
    const wm = read("services/windowManager.ts");
    // Both lists are written: leave the record behind and the next start of the
    // old vault reopens a window that has been looking elsewhere since.
    expect(wm).toContain("export function noteWindowVault");
    expect(wm).toContain("if (previous) persistWindows(previous);");
  });

  it("makes a client let go of the services it no longer has", () => {
    const ctx = read("contexts/VaultContext.tsx");
    const branch = ctx.slice(ctx.indexOf("if (!clientVault) {"), ctx.indexOf("if (!clientVault) {") + 900);
    for (const field of ["vaultAdapter: null", "queryService: null", "indexer: null", "syncWorker: null"]) {
      expect(branch, `the client must drop ${field}`).toContain(field);
    }
  });

  it("says so instead of drawing an empty tree", () => {
    // A full window has no "open vault" of its own to offer — it deliberately
    // carries no such capability — so an empty shell would be a dead end.
    const full = read("FullApp.tsx");
    expect(full).toContain("if (!vaultPath)");
    expect(full).toContain("window.noVaultTitle");
  });
});

/**
 * How a second window is opened at all (stage C6).
 *
 * `openFullWindow` existed from C0 and had no caller: the whole stage was
 * unreachable. It is a palette command in BOTH windows, and it travels as an
 * event rather than a call — a client capability deliberately carries no
 * permission to create a window (P0), so calling it there would fail at the
 * Tauri boundary instead of asking the window that may.
 */
describe("opening a second window", () => {
  it("offers the command and does not call the opener directly", () => {
    const shell = code(APP_SHELL);
    const doors = shell.propertiesOf("openSecondWindow");
    expect(doors.length, `the shell offers the command to the palette once — ${shell.where}`).toBe(1);
    const door = shell.within([{ rel: doors[0].rel, file: doors[0].file, node: doors[0].value }]);
    expect(door.calls("CustomEvent", "plainva-open-full-window"), `the command travels as an event, so a client window asks the window that may open one — ${doors[0].where}`).toBe(true);
    expect(door.calls("openFullWindow"), `the command must not call the opener directly: a client has no permission to create a window — ${doors[0].where}`).toBe(false);
  });

  it("opens it in the central window and defers from a client", () => {
    const shell = code(APP_SHELL);
    // "The vault asked for": the call's vaultPath comes from what the opening
    // function was handed (its parameter, through any local), not from the
    // window's own vault (the old pin held `openFullWindow({ vaultPath: forVault })`).
    const opens = shell.callsOf("openFullWindow");
    expect(opens.length, `the central window opens the second window — ${shell.where}`).toBeGreaterThan(0);
    for (const open of opens) {
      const params: string[] = [];
      for (let n: ts.Node | undefined = open.node.parent; n; n = n.parent) {
        if (ts.isFunctionLike(n)) for (const p of n.parameters) if (ts.isIdentifier(p.name)) params.push(p.name.text);
      }
      const asked = open.inside().propertiesOf("vaultPath").some((p) => params.some((name) => shell.dependsOn(p.value, name)));
      expect(asked, `the second window opens for the vault asked for (vaultPath from the handler's parameter${params.length ? `: ${params.join(", ")}` : ""}) — ${open.where}`).toBe(true);
    }
    expect(defers(shell, "new-window"), `a client window defers opening a window to the central one — ${shell.where}`).toBe(true);
  });

  it("offers the same door on the vault chooser", () => {
    // The splash is where somebody decides WHICH vault to work in, so it is
    // where "and keep the one I already have" belongs. It renders only in the
    // central window, so it calls the opener directly instead of asking.
    const splash = read("components/SplashScreen.tsx");
    expect(splash).toContain("openFullWindow({ vaultPath: path })");
    expect(splash).toContain('t("window.openVaultWindow")');
  });

  it("keeps the surface list in one place", () => {
    // The client used to spell the union out a second time; a value added on
    // one side and forgotten on the other fails as a type error at best and as
    // a silently ignored request at worst.
    expect(read("FullApp.tsx")).toContain("surface: OwnerSurface");
    expect(read("services/ownerBus.ts")).toContain('"new-window": "plainva-open-full-window"');
  });
});
