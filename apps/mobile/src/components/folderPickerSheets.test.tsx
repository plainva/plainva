// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { getDiagnostics } from "@plainva/ui";

/**
 * The phone's two folder pickers and the desktop picker's class (finding
 * 2026-12-19: there, a parent rendering again took the person back to the
 * root, and "Use this folder" picked the vault root, silently).
 *
 * The phone's pickers keep the path in their own state, so a render of the
 * parent changes nothing; a late answer is dropped by its `stale` flag. What
 * they had: the rows of the last level stayed on screen while the next one
 * loaded, so a quick second tap joined a name of the OLD level to the new
 * path — and "Use this folder" picked a folder that does not exist.
 */

const listing = vi.hoisted(() => ({ fn: (_path: string): Promise<string[]> => Promise.resolve([]) }));
vi.mock("../services/vaultService", () => ({
  vaultOps: { listFolder: async (_vault: unknown, path: string) => ({ folders: (await listing.fn(path)).map((name) => ({ name })) }) },
}));
vi.mock("../hooks/useSheetGuard", () => ({ useSheetGuard: (_id: string, _dirty: boolean, onClose: () => void) => onClose }));

import { FolderPickerSheet } from "./FolderPickerSheet";
import { CloudFolderPickerSheet } from "./CloudFolderPickerSheet";
import { AttachPickSheet } from "./AttachPickSheet";
import type { MobileVault } from "../services/vaultService";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const rows = () => [...container.querySelectorAll("button.m-row")].map((b) => b.textContent?.trim() ?? "");
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;

/** Root lists Alpha and Beta; Alpha's own listing waits until released. */
function slowAlpha() {
  let release: (names: string[]) => void = () => {};
  const fn = (path: string) => (path === "" ? Promise.resolve(["Alpha", "Beta"]) : path === "Alpha" ? new Promise<string[]>((resolve) => { release = resolve; }) : Promise.resolve([]));
  return { fn, release: (names: string[]) => release(names) };
}

const pickers = [
  {
    name: "FolderPickerSheet (vault folders)",
    mount: (listFolders: (path: string) => Promise<string[]>, onPick: (path: string) => void) => {
      listing.fn = listFolders;
      return <FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={onPick} onClose={() => {}} />;
    },
  },
  {
    name: "CloudFolderPickerSheet (a cloud's folders)",
    mount: (listFolders: (path: string) => Promise<string[]>, onPick: (path: string) => void) => (
      <CloudFolderPickerSheet title="Folder" listFolders={listFolders} onPick={onPick} onClose={() => {}} />
    ),
  },
];

describe.each(pickers)("$name", ({ mount }) => {
  it("shows no row of the last level while the next one loads, so a second tap cannot join it to the new path", async () => {
    const onPick = vi.fn();
    const alpha = slowAlpha();
    const sheet = mount(alpha.fn, onPick);
    await act(async () => root.render(sheet));
    expect(rows()).toEqual(expect.arrayContaining(["Alpha", "Beta"]));

    await act(async () => button("Alpha")!.click());
    // Alpha is still loading: Beta belongs to the root, not to Alpha.
    expect(button("Beta")).toBeUndefined();

    await act(async () => alpha.release(["Inner"]));
    expect(button("Inner")).toBeDefined();
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("Alpha");
  });

  it("keeps the folder walked into when the parent renders again", async () => {
    const onPick = vi.fn();
    const fn = async (path: string) => (path === "" ? ["Alpha"] : []);
    await act(async () => root.render(mount(fn, onPick)));
    await act(async () => button("Alpha")!.click());
    // A new listFolders on the render, as an inline function would be.
    await act(async () => root.render(mount(async (path: string) => fn(path), onPick)));
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("Alpha");
  });
});

describe("FolderPickerSheet when the listing fails", () => {
  it("says so instead of loading for good", async () => {
    listing.fn = async () => { throw new Error("EACCES: permission denied"); };
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(container.textContent).toContain("This folder can't be read.");
    expect(container.textContent).not.toContain("EACCES");
    expect(container.textContent).not.toContain("Loading");
    expect(getDiagnostics().some((e) => e.source === "folder-picker" && e.message.includes("EACCES: permission denied"))).toBe(true);
  });
});

describe("AttachPickSheet", () => {
  it("shows no row of the last level while the next one loads (finding 2026-12-19)", async () => {
    const onPick = vi.fn();
    let release: (entries: Array<{ name: string; path: string; isDirectory: boolean }>) => void = () => {};
    const listDir = (path: string) =>
      path === ""
        ? Promise.resolve([{ name: "Alpha", path: "Alpha", isDirectory: true }, { name: "Beta", path: "Beta", isDirectory: true }, { name: "root.pdf", path: "root.pdf", isDirectory: false }])
        : new Promise<Array<{ name: string; path: string; isDirectory: boolean }>>((resolve) => { release = resolve; });
    const vault = { files: { listDir } } as unknown as MobileVault;
    await act(async () => root.render(<AttachPickSheet vault={vault} onPick={onPick} onClose={() => {}} />));
    expect(button("root.pdf")).toBeDefined();
    await act(async () => button("Alpha")!.click());
    // Alpha still loading: neither the root's folders nor its file are on offer.
    expect(button("Beta")).toBeUndefined();
    expect(button("root.pdf")).toBeUndefined();
    await act(async () => release([{ name: "inner.pdf", path: "Alpha/inner.pdf", isDirectory: false }]));
    await act(async () => button("inner.pdf")!.click());
    expect(onPick).toHaveBeenCalledWith("Alpha/inner.pdf");
  });
});

describe("FolderPickerSheet without an excluded folder", () => {
  it("hides nothing, also not the folders under one called \"undefined\"", async () => {
    listing.fn = async (path: string) => (path === "" ? ["undefined"] : path === "undefined" ? ["kept"] : []);
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    await act(async () => button("undefined")!.click());
    expect(button("kept")).toBeDefined();
  });
});

/** Review of 2026-12-20 (ordner-waehler-nachzug, round 1): the gaps its reader named. */
describe("the folder pickers after the second review", () => {
  type Entry = { name: string; path: string; isDirectory: boolean };
  const dir = (p: string): Entry => ({ name: p.split("/").pop()!, path: p, isDirectory: true });
  const file = (p: string): Entry => ({ name: p.split("/").pop()!, path: p, isDirectory: false });
  const goUp = () => [...container.querySelectorAll("button.m-row")][0] as HTMLButtonElement;
  const attach = (listDir: (p: string) => Promise<Entry[]>, onPick: (p: string) => void = () => {}) =>
    act(async () => root.render(<AttachPickSheet vault={{ files: { listDir } } as unknown as MobileVault} onPick={onPick} onClose={() => {}} />));

  it("AttachPickSheet: a failing listing says so, is no empty folder, and the sheet goes on", async () => {
    const onPick = vi.fn();
    await attach(
      (p) =>
        p === "" ? Promise.resolve([dir("Bad"), dir("Good")])
        : p === "Bad" ? Promise.reject(new Error("EACCES: permission denied"))
        : p === "Good" ? Promise.resolve([file("Good/g.pdf")]) : Promise.resolve([]),
      onPick,
    );
    await act(async () => button("Bad")!.click());
    expect(container.textContent).toContain("This folder can't be read.");
    expect(container.textContent).not.toContain("Empty folder");
    expect(container.textContent).not.toContain("Loading");
    await act(async () => goUp().click());
    await act(async () => button("Good")!.click());
    expect(container.textContent).not.toContain("This folder can't be read.");
    await act(async () => button("g.pdf")!.click());
    expect(onPick).toHaveBeenCalledWith("Good/g.pdf");
  });

  it("AttachPickSheet: the error shown is cut like every shown error, no excerpt of what failed to parse", async () => {
    await attach((p) =>
      p === "" ? (async () => { JSON.parse('{"token":sk-SECRET123456}'); return []; })() : Promise.resolve([]),
    );
    // The sheet says the one sentence; the reason goes to the diagnostics, cut.
    expect(container.textContent).toContain("This folder can't be read.");
    expect(container.textContent).not.toContain("JSON");
    const logged = getDiagnostics().filter((e) => e.source === "folder-picker").map((e) => e.message).join("\n");
    expect(logged).toContain("not valid JSON");
    expect(logged).not.toContain("SECRET");
  });

  it("FolderPickerSheet: the folder that is moved, and everything under it, stays hidden", async () => {
    listing.fn = async (p: string) => (p === "" ? ["A", "Beta"] : p === "Beta" ? ["Sub", "Other"] : []);
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" excludePrefix="Beta/Sub" onPick={() => {}} onClose={() => {}} />));
    expect(button("A")).toBeDefined();
    await act(async () => button("Beta")!.click());
    expect(button("Sub")).toBeUndefined();
    expect(button("Other")).toBeDefined();
    listing.fn = async (p: string) => (p === "" ? ["A", "Beta"] : []);
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" excludePrefix="A" onPick={() => {}} onClose={() => {}} />));
    expect(button("A")).toBeUndefined();
  });

  it("FolderPickerSheet: a failing listing, then up and into another: the shown folder is picked", async () => {
    const onPick = vi.fn();
    listing.fn = async (p: string) => {
      if (p === "") return ["Bad", "Good"];
      if (p === "Bad") throw new Error("EACCES: permission denied");
      return [];
    };
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={onPick} onClose={() => {}} />));
    await act(async () => button("Bad")!.click());
    expect(container.textContent).toContain("This folder can't be read.");
    await act(async () => goUp().click());
    await act(async () => button("Good")!.click());
    expect(container.textContent).not.toContain("This folder can't be read.");
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("Good");
  });

  it("FolderPickerSheet: folders called null and undefined, with no exclusion, are shown", async () => {
    listing.fn = async (p: string) => (p === "" ? ["null", "undefined"] : p === "null" ? ["n"] : []);
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(button("null")).toBeDefined();
    expect(button("undefined")).toBeDefined();
    await act(async () => button("null")!.click());
    expect(button("n")).toBeDefined();
  });

  it("FolderPickerSheet: \"Use this folder\" only for a level whose listing came through (F1)", async () => {
    let release: (names: string[]) => void = () => {};
    listing.fn = (p: string) =>
      p === "" ? Promise.resolve(["Bad", "Slow"])
      : p === "Bad" ? Promise.reject(new Error("nope"))
      : p === "Slow" ? new Promise<string[]>((resolve) => { release = resolve; }) : Promise.resolve([]);
    const onPick = vi.fn();
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={onPick} onClose={() => {}} />));
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => button("Bad")!.click());
    expect(button("Use this folder")!.disabled).toBe(true);
    await act(async () => goUp().click());
    await act(async () => button("Slow")!.click());
    expect(button("Use this folder")!.disabled, "still loading").toBe(true);
    await act(async () => release([]));
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("Slow");
  });

  it("FolderPickerSheet: another vault while the sheet is open is listed from its root", async () => {
    const asked: string[] = [];
    listing.fn = async (p: string) => {
      asked.push(p);
      return p === "" ? ["Deep"] : [];
    };
    const one = { vaultId: "one" } as MobileVault;
    const two = { vaultId: "two" } as MobileVault;
    await act(async () => root.render(<FolderPickerSheet vault={one} title="Folder" onPick={() => {}} onClose={() => {}} />));
    await act(async () => button("Deep")!.click());
    expect(container.textContent).toContain("/Deep");
    asked.length = 0;
    await act(async () => root.render(<FolderPickerSheet vault={two} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(asked).not.toContain("Deep");
    expect(button("Deep")).toBeDefined();
    // The same vault built anew keeps the place.
    await act(async () => button("Deep")!.click());
    await act(async () => root.render(<FolderPickerSheet vault={{ vaultId: "two" } as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(container.textContent).toContain("/Deep");
  });

  it("AttachPickSheet: another vault while the sheet is open is listed from its root, with none of the old vault's rows", async () => {
    let release: (entries: Entry[]) => void = () => {};
    const one = (p: string) => Promise.resolve(p === "" ? [dir("A"), file("one.pdf")] : p === "A" ? [file("A/deep.pdf")] : []);
    const onPick = vi.fn();
    await act(async () => root.render(<AttachPickSheet vault={{ vaultId: "one", files: { listDir: one } } as unknown as MobileVault} onPick={onPick} onClose={() => {}} />));
    await act(async () => button("A")!.click());
    expect(button("deep.pdf")).toBeDefined();
    const two = (p: string) => (p === "" ? new Promise<Entry[]>((resolve) => { release = resolve; }) : Promise.resolve([]));
    await act(async () => root.render(<AttachPickSheet vault={{ vaultId: "two", files: { listDir: two } } as unknown as MobileVault} onPick={onPick} onClose={() => {}} />));
    expect(container.textContent).toContain("/");
    expect(container.textContent).not.toContain("/A");
    expect(button("deep.pdf")).toBeUndefined();
    expect(button("one.pdf")).toBeUndefined();
    await act(async () => release([file("two.pdf")]));
    expect(button("one.pdf")).toBeUndefined();
    await act(async () => button("two.pdf")!.click());
    expect(onPick).toHaveBeenCalledWith("two.pdf");
  });

  it("AttachPickSheet: after another vault at the root, no row of the old root stands under it while the new root loads", async () => {
    // Both vaults stand at the root: the path hides nothing here, only the
    // vault the rows were listed for (review of 2026-12-21, round 2, F4).
    let release: (entries: Entry[]) => void = () => {};
    const onPick = vi.fn();
    await act(async () => root.render(<AttachPickSheet vault={{ vaultId: "one", files: { listDir: async () => [file("one.pdf")] } } as unknown as MobileVault} onPick={onPick} onClose={() => {}} />));
    expect(button("one.pdf")).toBeDefined();
    const two = () => new Promise<Entry[]>((resolve) => { release = resolve; });
    await act(async () => root.render(<AttachPickSheet vault={{ vaultId: "two", files: { listDir: two } } as unknown as MobileVault} onPick={onPick} onClose={() => {}} />));
    expect(button("one.pdf")).toBeUndefined();
    await act(async () => release([file("two.pdf")]));
    expect(button("one.pdf")).toBeUndefined();
    await act(async () => button("two.pdf")!.click());
    expect(onPick).toHaveBeenCalledWith("two.pdf");
  });

  it("FolderPickerSheet: after another vault, no root row of the old one stands under it while the new root loads", async () => {
    let release: (names: string[]) => void = () => {};
    listing.fn = async () => ["OldOnly"];
    await act(async () => root.render(<FolderPickerSheet vault={{ vaultId: "one" } as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(button("OldOnly")).toBeDefined();
    listing.fn = () => new Promise<string[]>((resolve) => { release = resolve; });
    await act(async () => root.render(<FolderPickerSheet vault={{ vaultId: "two" } as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(button("OldOnly")).toBeUndefined();
    expect(button("Use this folder")!.disabled).toBe(true);
    await act(async () => release(["NewOnly"]));
    expect(button("Use this folder")!.disabled).toBe(false);
    expect(button("NewOnly")).toBeDefined();
    expect(button("OldOnly")).toBeUndefined();
  });

  it("CloudFolderPickerSheet: \"Use this folder\" only for a level whose listing came through (F1)", async () => {
    let release: (names: string[]) => void = () => {};
    const listFolders = (p: string) =>
      p === "" ? Promise.resolve(["Bad", "Slow"])
      : p === "Bad" ? Promise.reject(new Error("nope"))
      : p === "Slow" ? new Promise<string[]>((resolve) => { release = resolve; }) : Promise.resolve([]);
    const onPick = vi.fn();
    await act(async () => root.render(<CloudFolderPickerSheet title="Folder" listFolders={listFolders} onPick={onPick} onClose={() => {}} allowRoot />));
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => button("Bad")!.click());
    expect(button("Use this folder")!.disabled).toBe(true);
    await act(async () => goUp().click());
    await act(async () => button("Slow")!.click());
    expect(button("Use this folder")!.disabled, "still loading").toBe(true);
    await act(async () => release([]));
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("Slow");
  });

  it("CloudFolderPickerSheet: the root is a pick only where the caller allows it, as on the desktop (B4)", async () => {
    const listFolders = async (p: string) => (p === "" ? ["Alpha"] : []);
    const onPick = vi.fn();
    await act(async () => root.render(<CloudFolderPickerSheet title="Folder" listFolders={listFolders} onPick={onPick} onClose={() => {}} />));
    expect(button("Use this folder")!.disabled, "the root of a OneDrive or Dropbox").toBe(true);
    await act(async () => button("Alpha")!.click());
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => goUp().click());
    expect(button("Use this folder")!.disabled, "back at the root").toBe(true);
    await act(async () => root.render(<CloudFolderPickerSheet title="Folder" listFolders={listFolders} onPick={onPick} onClose={() => {}} allowRoot />));
    expect(button("Use this folder")!.disabled, "an S3 bucket root").toBe(false);
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenCalledWith("");
  });

  it("CloudFolderPickerSheet: the root of a OneDrive, Drive or Dropbox names the default folder and binds it as before (review of 2026-12-24, F-1)", async () => {
    // An empty account, and one that holds a folder that is itself named "Plainva".
    const onPick = vi.fn();
    await act(async () => root.render(<CloudFolderPickerSheet title="Folder" listFolders={async () => []} onPick={onPick} onClose={() => {}} rootDefault="Plainva" />));
    expect(button("Use this folder"), "the root offers no folder of its own").toBeUndefined();
    expect(button("Use folder “Plainva”")!.disabled, "an empty account: one tap, as in v0.9.4").toBe(false);
    await act(async () => button("Use folder “Plainva”")!.click());
    expect(onPick, "the empty folder, stored as an earlier version stored it").toHaveBeenLastCalledWith("");
    await act(async () => root.render(<CloudFolderPickerSheet key="two" title="Folder" listFolders={async (p) => (p === "" ? ["Plainva", "Other"] : [])} onPick={onPick} onClose={() => {}} rootDefault="Plainva" />));
    await act(async () => button("Plainva")!.click());
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => button("Use this folder")!.click());
    expect(onPick, "the folder named Plainva at the root is the default folder: handed on as the button hands it").toHaveBeenLastCalledWith("");
    await act(async () => goUp().click());
    await act(async () => button("Other")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenLastCalledWith("Other");
    // Never both (F-E): said, and the button names the default folder there all the same.
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => root.render(<CloudFolderPickerSheet key="three" title="Folder" listFolders={async () => []} onPick={onPick} onClose={() => {}} rootDefault="Plainva" allowRoot />));
    expect(button("Use folder “Plainva”")).toBeDefined();
    expect(said.mock.calls.some((c) => String(c[0]).includes("never go together"))).toBe(true);
    said.mockRestore();
  });

  it("CloudFolderPickerSheet: hands on only the folder at the root named exactly as the default folder as empty (second review of 2026-12-24, F-C)", async () => {
    const onPick = vi.fn();
    const tree: Record<string, string[]> = { "": ["plainva", "Docs", "Plainva"], Docs: ["Plainva"], Plainva: ["Plainva"] };
    await act(async () => root.render(<CloudFolderPickerSheet title="Folder" listFolders={async (p) => tree[p] ?? []} onPick={onPick} onClose={() => {}} rootDefault="Plainva" />));
    // Another spelling is another folder (Drive names are case sensitive).
    await act(async () => button("plainva")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenLastCalledWith("plainva");
    await act(async () => goUp().click());
    // A folder named Plainva deeper down is that folder, not the default one.
    await act(async () => button("Docs")!.click());
    await act(async () => button("Plainva")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenLastCalledWith("Docs/Plainva");
    await act(async () => goUp().click());
    await act(async () => goUp().click());
    await act(async () => button("Plainva")!.click());
    await act(async () => button("Plainva")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(onPick).toHaveBeenLastCalledWith("Plainva/Plainva");
  });

  it("CloudFolderPickerSheet: a parent that builds listFolders anew on every render lists nothing again (F4)", async () => {
    let calls = 0;
    const mount = () =>
      act(async () =>
        root.render(
          <CloudFolderPickerSheet
            title="Folder"
            listFolders={async (p) => {
              calls += 1;
              return p === "" ? ["A"] : [];
            }}
            onPick={() => {}}
            onClose={() => {}}
          />,
        ),
      );
    await mount();
    await mount();
    await mount();
    expect(calls).toBe(1);
    await act(async () => button("A")!.click());
    expect(calls).toBe(2);
  });
});
