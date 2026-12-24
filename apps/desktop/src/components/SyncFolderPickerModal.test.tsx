// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import "@plainva/ui/i18n";
import { folderListFailureText, getDiagnostics } from "@plainva/ui";
import { SyncFolderPickerModal } from "./SyncFolderPickerModal";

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
});

async function render(el: ReactElement) {
  await act(async () => root.render(el));
}

function rowByText(text: string): HTMLElement {
  // Folder rows are <li>; the go-up row is a <div>. Prefer the INNERMOST
  // match — a single-folder list makes the container's textContent identical
  // to its only row, and clicking the container would go nowhere.
  const lis = [...container.querySelectorAll("li")] as HTMLElement[];
  let hit = lis.find((r) => r.textContent?.trim() === text);
  if (!hit) {
    const divs = [...container.querySelectorAll("div")].filter((r) => r.textContent?.trim() === text) as HTMLElement[];
    hit = divs[divs.length - 1];
  }
  expect(hit, `row "${text}" not found`).toBeTruthy();
  return hit!;
}

function useButton(): HTMLButtonElement {
  const btn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Use this folder"));
  expect(btn, "use-folder button not found").toBeTruthy();
  return btn as HTMLButtonElement;
}

describe("SyncFolderPickerModal", () => {
  it("navigates level by level and returns the slash-joined path", async () => {
    const listFolders = vi.fn(async (path: string) => {
      if (path === "") return ["Alpha", "Beta"];
      if (path === "Alpha") return ["Sub"];
      if (path === "Alpha/Sub") return [];
      throw new Error(`unexpected ${path}`);
    });
    const onSelect = vi.fn();
    await render(
      <SyncFolderPickerModal listFolders={listFolders} rootLabel="Dropbox" onSelect={onSelect} onCancel={() => {}} />
    );

    // Root: both folders listed, the root itself is NOT selectable (allowRoot off).
    expect(container.textContent).toContain("Alpha");
    expect(container.textContent).toContain("Beta");
    expect(useButton().disabled).toBe(true);

    await act(async () => rowByText("Alpha").click());
    expect(listFolders).toHaveBeenLastCalledWith("Alpha");
    expect(container.textContent).toContain("Dropbox / Alpha");
    expect(useButton().disabled).toBe(false);

    await act(async () => rowByText("Sub").click());
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("Alpha/Sub");
  });

  it("offers a go-up row below root and allows picking the root with allowRoot", async () => {
    const listFolders = vi.fn(async (path: string) => (path === "" ? ["Vault"] : []));
    const onSelect = vi.fn();
    await render(
      <SyncFolderPickerModal listFolders={listFolders} rootLabel="bucket" allowRoot onSelect={onSelect} onCancel={() => {}} />
    );

    // Root is a valid pick for S3 (empty prefix).
    expect(useButton().disabled).toBe(false);

    await act(async () => rowByText("Vault").click());
    expect(container.textContent).toContain(".. (Go up)");
    await act(async () => rowByText(".. (Go up)").click());
    expect(listFolders).toHaveBeenLastCalledWith("");

    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("names the default folder at the root of a OneDrive, Drive or Dropbox and binds it as before (review of 2026-12-24, F-1)", async () => {
    const onSelect = vi.fn();
    await render(<SyncFolderPickerModal listFolders={async (p) => (p === "" ? ["Plainva", "Other"] : [])} rootLabel="OneDrive" rootDefault="Plainva" onSelect={onSelect} onCancel={() => {}} />);
    const named = () => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Use folder “Plainva”")) as HTMLButtonElement | undefined;
    expect(named()?.disabled, "the root: one click, as in v0.9.4").toBe(false);
    await act(async () => named()!.click());
    expect(onSelect, "the empty folder, stored as an earlier version stored it").toHaveBeenLastCalledWith("");
    await act(async () => rowByText("Plainva").click());
    expect(named(), "inside a folder the button is the plain one").toBeUndefined();
    await act(async () => useButton().click());
    expect(onSelect, "the folder named Plainva at the root is the default folder: handed on as the button hands it").toHaveBeenLastCalledWith("");
    await act(async () => rowByText(".. (Go up)").click());
    await act(async () => rowByText("Other").click());
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenLastCalledWith("Other");
  });

  it("hands on only the folder at the root that is named exactly as the default folder as empty (second review of 2026-12-24, F-C)", async () => {
    const onSelect = vi.fn();
    const tree: Record<string, string[]> = { "": ["plainva", "Docs", "Plainva"], Docs: ["Plainva"], Plainva: ["Plainva"] };
    await render(<SyncFolderPickerModal listFolders={async (p) => tree[p] ?? []} rootLabel="Google Drive" rootDefault="Plainva" onSelect={onSelect} onCancel={() => {}} />);
    // Another spelling is another folder (Drive names are case sensitive).
    await act(async () => rowByText("plainva").click());
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenLastCalledWith("plainva");
    await act(async () => rowByText(".. (Go up)").click());
    // A folder named Plainva deeper down is that folder, not the default one.
    await act(async () => rowByText("Docs").click());
    await act(async () => rowByText("Plainva").click());
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenLastCalledWith("Docs/Plainva");
    await act(async () => rowByText(".. (Go up)").click());
    await act(async () => rowByText(".. (Go up)").click());
    await act(async () => rowByText("Plainva").click());
    await act(async () => rowByText("Plainva").click());
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenLastCalledWith("Plainva/Plainva");
  });

  it("says when allowRoot and rootDefault come together, and names the default folder at the root (F-E)", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await render(<SyncFolderPickerModal listFolders={async () => []} rootLabel="OneDrive" rootDefault="Plainva" allowRoot onSelect={() => {}} onCancel={() => {}} />);
    expect(said.mock.calls.some((c) => String(c[0]).includes("never go together"))).toBe(true);
    expect([...container.querySelectorAll("button")].some((b) => b.textContent?.includes("Use folder “Plainva”"))).toBe(true);
    said.mockRestore();
  });

  it("navigating into a Drive folder and picking it returns the nested path", async () => {
    const listFolders = vi.fn(async (path: string) => (path === "" ? ["Apps"] : path === "Apps" ? ["Plainva"] : []));
    const onSelect = vi.fn();
    await render(
      <SyncFolderPickerModal listFolders={listFolders} rootLabel="Google Drive" onSelect={onSelect} onCancel={() => {}} />
    );

    expect(useButton().disabled).toBe(true);
    await act(async () => rowByText("Apps").click());
    await act(async () => rowByText("Plainva").click());
    expect(container.textContent).toContain("Google Drive / Apps/Plainva");

    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("Apps/Plainva");
  });

  it("shows listing errors and keeps the pick disabled", async () => {
    const listFolders = vi.fn(async () => {
      throw new Error("S3 list failed: 403");
    });
    await render(
      <SyncFolderPickerModal listFolders={listFolders} rootLabel="bucket" allowRoot onSelect={() => {}} onCancel={() => {}} />
    );
    expect(container.textContent).toContain("S3 list failed: 403");
    expect(useButton().disabled).toBe(true);
  });

  it("stands in a folder that could not be read, and goes up from it (review of 2026-12-20, F1)", async () => {
    const listFolders = vi.fn(async (path: string) => {
      if (path === "Bad") throw new Error("Bad: 403");
      return path === "" ? ["Bad", "Good"] : [];
    });
    const onSelect = vi.fn();
    await render(<SyncFolderPickerModal listFolders={listFolders} rootLabel="bucket" onSelect={onSelect} onCancel={() => {}} />);
    await act(async () => rowByText("Bad").click());
    expect(container.textContent).toContain("Bad: 403");
    expect(container.textContent).toContain("bucket / Bad");
    expect(container.textContent).not.toContain("Empty folder");
    expect(useButton().disabled).toBe(true);
    await act(async () => rowByText(".. (Go up)").click());
    expect(container.textContent).not.toContain("Bad: 403");
    await act(async () => rowByText("Good").click());
    expect(useButton().disabled).toBe(false);
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("Good");
  });

  // --- "New folder" row (2026-07-13) -------------------------------------

  const newFolderInput = () =>
    container.querySelector('input[placeholder="New folder"]') as HTMLInputElement | null;

  const typeNewName = async (value: string) => {
    const input = newFolderInput()!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const createButton = (): HTMLButtonElement => {
    const btn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Create");
    expect(btn, "create button not found").toBeTruthy();
    return btn as HTMLButtonElement;
  };

  it("shows the new-folder row only when createFolder is provided", async () => {
    const listFolders = vi.fn(async () => []);
    await render(
      <SyncFolderPickerModal listFolders={listFolders} rootLabel="Dropbox" allowRoot onSelect={() => {}} onCancel={() => {}} />
    );
    expect(newFolderInput()).toBeNull();

    await render(
      <SyncFolderPickerModal
        listFolders={listFolders}
        rootLabel="Dropbox"
        allowRoot
        createFolder={async () => {}}
        onSelect={() => {}}
        onCancel={() => {}}
      />
    );
    expect(newFolderInput()).not.toBeNull();
  });

  it("creates a folder at the current level and descends into it as the selection", async () => {
    const listFolders = vi.fn(async (path: string) => {
      if (path === "") return ["Alpha"];
      if (path === "Alpha") return [];
      if (path === "Alpha/Mein Wissen") return [];
      throw new Error(`unexpected ${path}`);
    });
    const createFolder = vi.fn(async () => {});
    const onSelect = vi.fn();
    await render(
      <SyncFolderPickerModal
        listFolders={listFolders}
        rootLabel="Nextcloud"
        createFolder={createFolder}
        onSelect={onSelect}
        onCancel={() => {}}
      />
    );

    await act(async () => rowByText("Alpha").click());
    await typeNewName("Mein Wissen");
    await act(async () => createButton().click());

    expect(createFolder).toHaveBeenCalledWith("Alpha/Mein Wissen");
    expect(listFolders).toHaveBeenLastCalledWith("Alpha/Mein Wissen");
    expect(container.textContent).toContain("Nextcloud / Alpha/Mein Wissen");

    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("Alpha/Mein Wissen");
  });

  it("rejects a name that already exists at this level without calling createFolder", async () => {
    const listFolders = vi.fn(async () => ["Alpha"]);
    const createFolder = vi.fn(async () => {});
    await render(
      <SyncFolderPickerModal
        listFolders={listFolders}
        rootLabel="Nextcloud"
        allowRoot
        createFolder={createFolder}
        onSelect={() => {}}
        onCancel={() => {}}
      />
    );

    await typeNewName("alpha");
    await act(async () => createButton().click());

    expect(createFolder).not.toHaveBeenCalled();
    expect(container.textContent).toContain("A folder with this name already exists.");
  });
  // Finding 2026-12-19 (the E2E "Vault folder picker" that failed one run in
  // two): SettingsModal hands the picker a new listFolders on every render.
  // Each one reloaded the root, the folder walked into was gone, and "Use this
  // folder" picked the vault root, silently.
  it("keeps the folder walked into when the parent renders again with a new listFolders", async () => {
    const onSelect = vi.fn();
    const calls: string[] = [];
    const el = () => (
      <SyncFolderPickerModal
        allowRoot
        sourceKey="/vault"
        listFolders={async (path) => { calls.push(path); return path === "" ? ["Tagebuch", "Vorlagen"] : []; }}
        rootLabel="Vault"
        onSelect={onSelect}
        onCancel={() => {}}
      />
    );
    await render(el());
    await act(async () => rowByText("Vorlagen").click());
    await render(el());
    await render(el());
    expect(container.textContent).toContain("Vault / Vorlagen");
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("Vorlagen");
    expect(calls).toEqual(["", "Vorlagen"]);
  });

  it("says the one sentence for a vault folder that cannot be listed, and logs the reason (review of 2026-12-20, F2)", async () => {
    const listFolders = async (path: string) => {
      if (path === "") return ["Bad"];
      throw new Error("EACCES: permission denied");
    };
    await render(<SyncFolderPickerModal allowRoot sourceKey="/vault" listFolders={listFolders} listErrorText={folderListFailureText} rootLabel="Vault" onSelect={() => {}} onCancel={() => {}} />);
    await act(async () => rowByText("Bad").click());
    expect(container.textContent).toContain("This folder can't be read.");
    expect(container.textContent).not.toContain("EACCES");
    expect(useButton().disabled).toBe(true);
    expect(getDiagnostics().some((e) => e.source === "folder-picker" && e.message.includes("EACCES: permission denied"))).toBe(true);
  });

  it("lets a slow failing answer from before the source changed take nothing back either (review of 2026-12-21, F6)", async () => {
    const onSelect = vi.fn();
    let failOld: (error: Error) => void = () => {};
    const oldSource = vi.fn((path: string) => (path === "" ? Promise.resolve(["Vorlagen"]) : new Promise<string[]>((_resolve, reject) => { failOld = reject; })));
    const newSource = vi.fn(async (path: string) => (path === "" ? ["Fresh"] : []));
    await render(<SyncFolderPickerModal allowRoot sourceKey="/a" listFolders={oldSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    await act(async () => rowByText("Vorlagen").click());
    await render(<SyncFolderPickerModal allowRoot sourceKey="/b" listFolders={newSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    expect(container.textContent).toContain("Fresh");
    // The old folder's listing fails now: no error, no old folder, the pick stays free.
    await act(async () => failOld(new Error("The old folder cannot be read")));
    expect(container.textContent).not.toContain("cannot be read");
    expect(container.textContent).toContain("Fresh");
    expect(container.textContent).not.toContain("Vault / Vorlagen");
    expect(useButton().disabled).toBe(false);
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("lets only the latest listing land: a slow answer from before the source changed takes nothing back", async () => {
    const onSelect = vi.fn();
    let releaseOld: (names: string[]) => void = () => {};
    const oldSource = vi.fn((path: string) => (path === "" ? Promise.resolve(["Vorlagen"]) : new Promise<string[]>((resolve) => { releaseOld = resolve; })));
    const newSource = vi.fn(async (path: string) => (path === "" ? ["Fresh"] : []));
    await render(<SyncFolderPickerModal allowRoot sourceKey="/a" listFolders={oldSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    // The person walks into a folder of the old source; its listing is slow.
    await act(async () => rowByText("Vorlagen").click());
    // The source changes meanwhile, and the new root is listed at once.
    await render(<SyncFolderPickerModal allowRoot sourceKey="/b" listFolders={newSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    expect(container.textContent).toContain("Fresh");
    // Now the old answer lands: it must not put the old folder back.
    await act(async () => releaseOld([]));
    expect(container.textContent).toContain("Fresh");
    expect(container.textContent).not.toContain("Vault / Vorlagen");
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("an overtaken answer does not end the loading of the latest one: \"Use\" stays off until it lands", async () => {
    const onSelect = vi.fn();
    let releaseOld: (names: string[]) => void = () => {};
    let releaseNew: (names: string[]) => void = () => {};
    const oldSource = vi.fn((path: string) => (path === "" ? Promise.resolve(["Vorlagen"]) : new Promise<string[]>((resolve) => { releaseOld = resolve; })));
    const newSource = vi.fn(() => new Promise<string[]>((resolve) => { releaseNew = resolve; }));
    await render(<SyncFolderPickerModal allowRoot sourceKey="/a" listFolders={oldSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    await act(async () => rowByText("Vorlagen").click());
    // Another source, its root still loading.
    await render(<SyncFolderPickerModal allowRoot sourceKey="/b" listFolders={newSource} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    // The old answer lands first: the new root is still not there.
    await act(async () => releaseOld([]));
    expect(useButton().disabled).toBe(true);
    await act(async () => releaseNew(["Fresh"]));
    expect(useButton().disabled).toBe(false);
    await act(async () => useButton().click());
    expect(onSelect).toHaveBeenCalledWith("");
  });

  it("starts again at the root when what is listed changes (another vault)", async () => {
    const onSelect = vi.fn();
    const of = (vault: string) => async (path: string) => (path === "" ? [`${vault}-folder`] : []);
    await render(<SyncFolderPickerModal allowRoot sourceKey="/a" listFolders={of("a")} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    await act(async () => rowByText("a-folder").click());
    await render(<SyncFolderPickerModal allowRoot sourceKey="/b" listFolders={of("b")} rootLabel="Vault" onSelect={onSelect} onCancel={() => {}} />);
    expect(container.textContent).toContain("b-folder");
    expect(container.textContent).not.toContain("Vault / a-folder");
  });
});
