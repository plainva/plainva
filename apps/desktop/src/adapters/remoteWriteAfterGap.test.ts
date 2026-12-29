// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { VaultFileNotFoundError, type IVaultAdapter } from "@plainva/core";

// The owner's count, asked when the window begins to listen: it had told one change before.
vi.mock("../services/windowBus", async (orig) => ({
  ...(await orig<object>()),
  getWindowBus: async () => ({
    request: (kind: string) =>
      kind === "path-change-count" ? new Promise((resolve) => setTimeout(() => resolve({ epoch: "late", n: 1 }), 5)) : Promise.resolve(null),
  }),
}));

import { RemoteVaultAdapter } from "./RemoteVaultAdapter";
import { pathChangesHeld, receivePathChange } from "../services/pathChangeOrder";
import type { WindowBus } from "../services/windowBus";

/**
 * Writes of an auxiliary window held back while a path change is held, and
 * what goes out when it ends (second review of the follow-up: the reviewer's
 * cases, F-A and F-B, taken over).
 */
function adapter(vaultPath: string, untouched: (path: string) => boolean = () => false) {
  const sent: string[] = [];
  const bus = {
    request: async (kind: string, args: { path: string; content?: string; epoch?: string; n?: number }) => {
      sent.push(`${kind} ${args.path}${args.content !== undefined ? ` ${args.content}` : ""}${kind === "path-untouched-since" ? ` ${args.epoch} ${args.n}` : ""}`);
      if (kind === "path-untouched-since") return untouched(args.path);
      return kind === "editor-write" ? { stored: "", session: null } : null;
    },
  } as unknown as WindowBus;
  return { sent, remote: new RemoteVaultAdapter({} as IVaultAdapter, bus, vaultPath) };
}
const moved = (from: string, to: string) => ({ kind: "moved" as const, from, to });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const outcome = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof VaultFileNotFoundError ? "refused as gone" : String(e)));

describe("held writes, in order, and across a gap", () => {
  it("two writes of one file held back go out in the order they came (F-B)", async () => {
    expect.hasAssertions();
    const vault = "/after-gap-order";
    const { sent, remote } = adapter(vault);
    receivePathChange(vault, "main", { change: moved("X.md", "Y.md"), n: 1, epoch: "order" });
    receivePathChange(vault, "main", { change: moved("P.md", "Q.md"), n: 3, epoch: "order" });
    expect(pathChangesHeld(vault)).toBe(true);
    const first = remote.writeTextFile("Note.md", "first");
    await settle();
    const second = remote.writeTextFile("Note.md", "second");
    await settle();
    receivePathChange(vault, "main", { change: moved("R.md", "S.md"), n: 2, epoch: "order" });
    await Promise.all([first, second]);
    expect(sent).toEqual(["write Note.md first", "write Note.md second"]);
  });

  it("across a gap a write goes out where the owner says no change since touched its path, and only there (F-A)", async () => {
    expect.hasAssertions();
    const vault = "/after-gap-judged";
    const { sent, remote } = adapter(vault, (path) => path === "Other.md");
    receivePathChange(vault, "main", { change: moved("X.md", "Y.md"), n: 1, epoch: "gap" });
    receivePathChange(vault, "main", { change: moved("P.md", "Q.md"), n: 3, epoch: "gap" });
    const unrelated = outcome(remote.writeTextFile("Other.md", "text"));
    const touched = outcome(remote.writeTextFile("Taken.md", "text"));
    // ORDER_WAIT_MS passes without n = 2: a gap.
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect({ unrelated: await unrelated, touched: await touched, sent }).toEqual({
      unrelated: "ok",
      touched: "refused as gone",
      // The record is sure up to n = 1, the last told before the gap.
      sent: ["path-untouched-since Other.md gap 1", "path-untouched-since Taken.md gap 1", "write Other.md text"],
    });
  });

  it("a window that began to listen late writes an untouched path once what may be on its way came, nothing refused", async () => {
    expect.hasAssertions();
    const vault = "/after-gap-late";
    const { sent, remote } = adapter(vault);
    receivePathChange.begin(vault);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The owner's second change of this load: told right after it answered.
    receivePathChange(vault, "main", { change: moved("A.md", "B.md"), n: 2, epoch: "late" });
    const heldAtWrite = pathChangesHeld(vault);
    const plain = outcome(remote.writeTextFile("Other.md", "text"));
    const change = outcome(remote.writeTextFileChange("Linking.md", { text: "a" } as never, { text: "b" } as never));
    expect({ heldAtWrite, plain: await plain, change: await change, sent }).toEqual({ heldAtWrite: true, plain: "ok", change: "ok", sent: ["write Other.md text", "update-write Linking.md"] });
  });
});
