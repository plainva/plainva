// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useBookmarkTargets, type BookmarkEntry } from "@plainva/ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Which bookmarks lead nowhere (review home-bookmark-chips-1, WebKit): removing one bookmark made the list new, the
 * map of targets came back empty until the next reading, and a dead bookmark beside it was drawn alive — a tap and the
 * context menu then took it for a live target. A changed list keeps what the same vault's last reading found.
 */
describe("useBookmarkTargets", () => {
  it("keeps a dead bookmark dead while a changed list is read again, and starts empty for another vault", async () => {
    let release!: () => void;
    let slow = false;
    const io = {
      exists: async (path: string) => {
        if (slow) await new Promise<void>((r) => { release = r; });
        return path !== "Gone.md";
      },
    };
    const other = { exists: async () => true };
    const seen: Array<boolean | undefined> = [];
    const Probe = ({ io: x, entries }: { io: typeof io; entries: BookmarkEntry[] }) => {
      seen.push(useBookmarkTargets(x, entries).get("file:Gone.md"));
      return null;
    };
    const root = createRoot(document.createElement("div"));
    const all: BookmarkEntry[] = [{ type: "file", path: "Alpha.md" }, { type: "file", path: "Gone.md" }];
    await act(async () => root.render(<Probe io={io} entries={all} />));
    expect(seen[seen.length - 1]).toBe(false);

    slow = true;
    seen.length = 0;
    await act(async () => root.render(<Probe io={io} entries={[all[1]!]} />));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v === false)).toBe(true);
    slow = false;
    await act(async () => release());

    seen.length = 0;
    await act(async () => root.render(<Probe io={other} entries={[all[1]!]} />));
    expect(seen[0]).toBeUndefined();
    expect(seen[seen.length - 1]).toBe(true);
    act(() => root.unmount());
  });
});
