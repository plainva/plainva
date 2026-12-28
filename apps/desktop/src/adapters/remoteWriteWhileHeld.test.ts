// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { VaultFileNotFoundError, type IVaultAdapter } from "@plainva/core";
import { RemoteVaultAdapter } from "./RemoteVaultAdapter";
import { pathChangesHeld, receivePathChange } from "../services/pathChangeOrder";
import { PATH_CHANGE_EDITORS_EVENT, followNote, type PathChangeDetail } from "../services/fileMoved";
import type { WindowBus } from "../services/windowBus";

/**
 * An auxiliary window writes nothing while it holds a path change of the
 * vault back (first review of the follow-up, H1): the old name may hold
 * another note already. The write waits for the change to be told, and one
 * whose path that change moved is refused as a file that is gone.
 */
function adapter(vaultPath: string) {
  const sent: Array<{ kind: string; path: string }> = [];
  const bus = {
    request: async (kind: string, args: { path: string }) => {
      sent.push({ kind, path: args.path });
      return kind === "editor-write" ? { stored: "", session: null } : null;
    },
  } as unknown as WindowBus;
  return { sent, remote: new RemoteVaultAdapter({} as IVaultAdapter, bus, vaultPath) };
}

const moved = (from: string, to: string) => ({ kind: "moved" as const, from, to });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an auxiliary window's write while a path change is held back", () => {
  it("waits for the change, and refuses a write at the path it moved", async () => {
    expect.hasAssertions();
    const vault = "/held-a";
    const { sent, remote } = adapter(vault);
    receivePathChange(vault, "main", { change: moved("X.md", "Y.md"), n: 1, epoch: "held-a" });
    // The third came before the second: held back.
    receivePathChange(vault, "main", { change: moved("Doc.md", "Archiv.md"), n: 3, epoch: "held-a" });
    expect(pathChangesHeld(vault)).toBe(true);
    const atOld = remote.writeEditorText("Doc.md", "typed", "base");
    const elsewhere = remote.writeTextFile("Other.md", "text");
    const picture = remote.writeBinaryFile("pic.png", new Uint8Array([1]));
    const kept = remote.preserveConflict("Doc.md", "typed", "editor" as never);
    const changed = remote.writeTextFileChange("Other.md", { text: "a" } as never, { text: "b" } as never);
    await settle();
    expect(sent).toEqual([]);
    receivePathChange(vault, "main", { change: moved("P.md", "Q.md"), n: 2, epoch: "held-a" });
    expect(pathChangesHeld(vault)).toBe(false);
    await expect(atOld).rejects.toBeInstanceOf(VaultFileNotFoundError);
    await expect(kept).rejects.toBeInstanceOf(VaultFileNotFoundError);
    await Promise.all([elsewhere, picture, changed]);
    expect(sent.map((s) => `${s.kind} ${s.path}`).sort()).toEqual(["update-write Other.md", "write Other.md", "write-binary pic.png"]);
  });

  it("goes out at once when nothing is held", async () => {
    expect.hasAssertions();
    const vault = "/held-b";
    const { sent, remote } = adapter(vault);
    receivePathChange(vault, "main", { change: moved("A.md", "B.md"), n: 1, epoch: "held-b" });
    await remote.writeEditorText("B.md", "typed", "base");
    await remote.writeBinaryFile("pic.png", new Uint8Array([1]));
    expect(sent.map((s) => s.kind)).toEqual(["editor-write", "write-binary"]);
  });

  it("a run of changes released together is in the record before the first is said: a carry follows the note through all of it", () => {
    expect.hasAssertions();
    const vault = "/held-c";
    receivePathChange(vault, "main", { change: moved("X.md", "Y.md"), n: 1, epoch: "held-c" });
    // The note goes Doc -> H, then on to Archiv; another note takes H. The second and third come first.
    receivePathChange(vault, "main", { change: moved("H.md", "Archiv.md"), n: 3, epoch: "held-c" });
    receivePathChange(vault, "main", { change: moved("Other.md", "H.md"), n: 4, epoch: "held-c" });
    const followed: Array<string | null> = [];
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<PathChangeDetail>).detail;
      if (detail.vaultPath === vault && detail.change.kind === "moved" && detail.change.from === "Doc.md") {
        followed.push(followNote(vault, detail.change.to, { seq: detail.seq }));
      }
    };
    window.addEventListener(PATH_CHANGE_EDITORS_EVENT, onChange);
    try {
      receivePathChange(vault, "main", { change: moved("Doc.md", "H.md"), n: 2, epoch: "held-c" });
    } finally {
      window.removeEventListener(PATH_CHANGE_EDITORS_EVENT, onChange);
    }
    expect(followed).toEqual(["Archiv.md"]);
  });
});
