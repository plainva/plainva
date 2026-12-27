// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";

/**
 * The folder pick of a waiting connection is mounted per connection (review
 * of 2026-12-21). The listers read the waiting connection when they are
 * called; a second sign-in returning while the sheet was open left the first
 * account's folders on screen, and the pick bound the second account.
 */

const connect = vi.hoisted(() => ({
  run: 0,
  account: "first",
  provider: "onedrive",
  finished: [] as { account: string; folder: string }[],
  folders: { first: ["FirstOnly"], second: ["SecondOnly"] } as Record<string, string[]>,
}));
vi.mock("../services/oauthService", () => ({
  getPendingConnectRun: () => connect.run,
  getPendingConnect: () => ({ provider: connect.provider }),
  listPendingConnectFolders: async (path: string) => (path === "" ? connect.folders[connect.account] : []),
  createPendingConnectFolder: async () => {},
  finishConnect: async (folder: string) => { connect.finished.push({ account: connect.account, folder }); },
  cancelConnect: () => {},
}));
vi.mock("../hooks/useSheetGuard", () => ({ useSheetGuard: (_id: string, _dirty: boolean, onClose: () => void) => onClose }));

import { PendingConnectFolderPick } from "./PendingConnectFolderPick";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  connect.run = 0;
  connect.account = "first";
  connect.finished = [];
  connect.provider = "onedrive";
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;

/** A connection is put on the folder pick, as `oauthService` does it. */
const signedIn = (account: string) =>
  act(async () => {
    connect.account = account;
    connect.run++;
    window.dispatchEvent(new CustomEvent("plainva-oauth-choose-folder"));
  });

describe("PendingConnectFolderPick", () => {
  it("shows nothing until a connection waits for its folder", async () => {
    await act(async () => root.render(<PendingConnectFolderPick />));
    expect(container.textContent).toBe("");
    await signedIn("first");
    expect(button("FirstOnly")).toBeDefined();
  });

  it("a second sign-in while the sheet is open lists the account the pick binds", async () => {
    await act(async () => root.render(<PendingConnectFolderPick />));
    await signedIn("first");
    expect(button("FirstOnly")).toBeDefined();
    await signedIn("second");
    expect(button("FirstOnly")).toBeUndefined();
    expect(button("SecondOnly")).toBeDefined();
    await act(async () => button("SecondOnly")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(connect.finished).toEqual([{ account: "second", folder: "SecondOnly" }]);
    expect(container.textContent).toBe("");
  });

  it("binds nothing when a new connection waits and its sheet is not there yet", async () => {
    // `beginStoredFilesConnection` counts the new run and sets the new
    // connection, then writes and reads the key store before it tells the
    // sheet: in between, the old sheet stands and the pick would bind the new
    // account.
    await act(async () => root.render(<PendingConnectFolderPick />));
    await signedIn("first");
    await act(async () => button("FirstOnly")!.click());
    connect.account = "second";
    connect.run++;
    await act(async () => button("Use this folder")!.click());
    expect(connect.finished).toEqual([]);
  });
  it("offers the account's root as the default folder it binds, in one tap (review of 2026-12-24, F-1)", async () => {
    await act(async () => root.render(<PendingConnectFolderPick />));
    await signedIn("first");
    expect(button("Use this folder"), "the root is no folder of its own").toBeUndefined();
    await act(async () => button("Use folder “Plainva”")!.click());
    expect(connect.finished).toEqual([{ account: "first", folder: "" }]);
  });
});
