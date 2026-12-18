import { beforeEach, describe, expect, it, vi } from "vitest";

const openPath = vi.fn(async (_p: string) => undefined);
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath }));
// The rule of `checked_fs.rs`, as the host answers it: true only on Windows, for a path with a name ending in a dot
// or a space or naming a device.
const shellReadsAnother = vi.fn(async (_path: string) => false);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: { path: string }) => {
    if (command === "checked_shell_reads_another_path") return shellReadsAnother(args.path);
    throw new Error(`Unexpected command ${command}`);
  },
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@plainva/ui", async (importOriginal) => ({ ...(await importOriginal<object>()), toast: { error: toastError } }));

import { openAttachmentExternally } from "./openAttachment";

const t = (key: string) => key;

describe("openAttachmentExternally", () => {
  beforeEach(() => {
    openPath.mockClear();
    toastError.mockClear();
    shellReadsAnother.mockReset();
    shellReadsAnother.mockResolvedValue(false);
  });

  it("hands the system the spelling the file is stored under (ADR 0016)", async () => {
    const stored = "Neutralität/Plan.pdf";
    await openAttachmentExternally("/v", "Neutralität/Plan.pdf", t, { realPath: async () => stored });
    expect(openPath).toHaveBeenCalledWith(`/v/${stored}`);
  });

  it("opens the identity as it is without an adapter", async () => {
    await openAttachmentExternally("/v", "Docs/Plan.pdf", t);
    expect(openPath).toHaveBeenCalledWith("/v/Docs/Plan.pdf");
  });

  it("does not hand the system a name it would read as another file, and says it could not be opened", async () => {
    // Windows reads `Plan.pdf.` as `Plan.pdf`: the opener would open the neighbour.
    shellReadsAnother.mockResolvedValue(true);
    await openAttachmentExternally("/v", "Docs/Plan.pdf.", t);
    // The host is asked with the very path the opener would get, the vault's folder included.
    expect(shellReadsAnother).toHaveBeenCalledWith("/v/Docs/Plan.pdf.");
    expect(openPath).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("mobile.openAttachmentFailed");
  });

  it("asks with the vault's own folder: a vault folder the Shell reads as another is refused too", async () => {
    shellReadsAnother.mockImplementation(async (path: string) => path.startsWith("/home/u/Notes./"));
    await openAttachmentExternally("/home/u/Notes.", "Docs/Plan.pdf", t);
    expect(shellReadsAnother).toHaveBeenCalledWith("/home/u/Notes./Docs/Plan.pdf");
    expect(openPath).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("mobile.openAttachmentFailed");
  });

  it("refuses where the host cannot say (fails closed)", async () => {
    shellReadsAnother.mockRejectedValue(new Error("no such command"));
    await openAttachmentExternally("/v", "Docs/Plan.pdf", t);
    expect(openPath).not.toHaveBeenCalled();
  });
});
