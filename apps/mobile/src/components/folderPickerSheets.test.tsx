// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";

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
    listing.fn = async () => { throw new Error("The folder cannot be read"); };
    await act(async () => root.render(<FolderPickerSheet vault={{} as MobileVault} title="Folder" onPick={() => {}} onClose={() => {}} />));
    expect(container.textContent).toContain("The folder cannot be read");
    expect(container.textContent).not.toContain("Loading");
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
