// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveBeforeDeleting, type SaveFlushRequest } from "./saveFlush";
import { dirtyStore } from "./dirtyStore";
import { resetPendingWritesForTests } from "./pendingWrites";
import { adoptLeftNoteSave, hasLeftNoteSave, resetLeftNoteSavesForTests } from "./leftNoteSaves";

/**
 * Before a deletion made in this window, every open note at or below what goes
 * that holds unsaved text is saved first (issue #209, maintainer 2026-12-21:
 * "save first"); a failed save stops the deletion.
 */

let cleanup: Array<() => void> = [];
function editors(answer: (path: string) => Promise<void>) {
  const asked: string[] = [];
  const receive = (event: Event) => {
    const request = (event as CustomEvent<SaveFlushRequest>).detail;
    asked.push(request.path);
    request.waitUntil(answer(request.path));
  };
  window.addEventListener("plainva-flush-pending-save", receive);
  cleanup.push(() => window.removeEventListener("plainva-flush-pending-save", receive));
  return asked;
}

afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  dirtyStore.clearAll();
  resetPendingWritesForTests();
  resetLeftNoteSavesForTests();
});

describe("saveBeforeDeleting", () => {
  it("saves the open notes with unsaved text at or below what goes, and no other", async () => {
    expect.hasAssertions();
    const asked = editors(async () => {});
    for (const path of ["a.md", "f/b.md", "f/sub/c.md", "fo.md", "g/d.md"]) dirtyStore.set(path, true);
    await saveBeforeDeleting("f", "/v");
    expect(asked.sort()).toEqual(["f/b.md", "f/sub/c.md"]);
    asked.length = 0;
    await saveBeforeDeleting("a.md", "/v");
    expect(asked).toEqual(["a.md"]);
  });

  it("asks as a deletion, so an editor whose file is gone (its card is up) need not join (first review, F2)", async () => {
    expect.hasAssertions();
    const kinds: Array<boolean | undefined> = [];
    const receive = (event: Event) => kinds.push((event as CustomEvent<SaveFlushRequest>).detail.forDeletion);
    window.addEventListener("plainva-flush-pending-save", receive);
    cleanup.push(() => window.removeEventListener("plainva-flush-pending-save", receive));
    dirtyStore.set("f/b.md", true);
    await saveBeforeDeleting("f", "/v");
    expect(kinds).toEqual([true]);
  });

  it("throws when a save fails, so nothing is deleted", async () => {
    expect.hasAssertions();
    editors(async () => { throw new Error("Permission denied (os error 13)"); });
    dirtyStore.set("a.md", true);
    await expect(saveBeforeDeleting("a.md", "/v")).rejects.toThrow("Permission denied");
  });

  it("tries a left save of a note below once now and waits for it", async () => {
    expect.hasAssertions();
    editors(async () => {});
    let done = false;
    const retry = vi.fn(async () => { await new Promise((r) => setTimeout(r, 30)); done = true; });
    adoptLeftNoteSave({ vaultPath: "/v", path: "f/b.md", epoch: 0, retry, stillDue: () => true }, new Error("EBUSY"));
    await saveBeforeDeleting("f", "/v");
    expect(retry).toHaveBeenCalledOnce();
    expect(done).toBe(true);
    expect(hasLeftNoteSave("/v", "f/b.md")).toBe(false);
  });

  it("throws when the left save fails again, and keeps it planned", async () => {
    expect.hasAssertions();
    editors(async () => {});
    const retry = vi.fn(async () => { throw new Error("EBUSY: resource busy or locked"); });
    adoptLeftNoteSave({ vaultPath: "/v", path: "b.md", epoch: 0, retry, stillDue: () => true }, new Error("EBUSY"));
    await expect(saveBeforeDeleting("b.md", "/v")).rejects.toThrow("EBUSY");
    expect(hasLeftNoteSave("/v", "b.md")).toBe(true);
  });
});
