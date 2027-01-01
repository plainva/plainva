import { describe, expect, it, vi } from "vitest";

/**
 * What an Undo of many tasks of one note scans (review of `wiederholung-rueckgaengig-enger`, F5):
 * the note it reads and each text the write left are worked out once, not once a task. Before,
 * an Undo of k tasks in a changed note scanned the note some eight times a task (200 tasks in
 * 20 000 lines: 10.6 s). This file counts what `scanTasks` is handed.
 */
const scanned = vi.hoisted(() => ({ calls: 0, handed: 0, stale: 0 }));
vi.mock("@plainva/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/core")>();
  return {
    ...actual,
    scanTasks: (content: string) => { scanned.calls += 1; return actual.scanTasks(content); },
    // The writer hands the scan it has to the rewrite, and it is the scan of the text rewritten.
    rewriteChecklistTaskText: (content: string, index: number, rewrite: (text: string) => string, tasks?: ReturnType<typeof actual.scanTasks>) => {
      if (tasks) {
        scanned.handed += 1;
        if (JSON.stringify(tasks) !== JSON.stringify(actual.scanTasks(content))) scanned.stale += 1;
      }
      return actual.rewriteChecklistTaskText(content, index, rewrite, tasks);
    },
  };
});

import { scanTasks, VaultFileNotFoundError } from "@plainva/core";
import { applyTaskDueChanges, type TaskDueChange, type TaskDueDeps } from "@plainva/ui";

function vault(text: string) {
  const store = new Map([["N.md", text]]);
  const update = async (path: string, change: (text: string) => string | null) => {
    const before = store.get(path);
    if (before === undefined) throw new VaultFileNotFoundError(path);
    const next = change(before);
    if (next !== null && next !== before) store.set(path, next);
    return { before, text: store.get(path)! };
  };
  const deps: TaskDueDeps = { updateNoteText: update, writeDbNote: update, dueKey: "due" };
  return { deps, store };
}

describe("an Undo of many tasks of one note scans once a task, not once a task and a text (F5)", () => {
  it("in a note changed since, and in one that was not", async () => {
    const k = 40;
    const start = Array.from({ length: k }, (_, i) => `- [ ] Task ${i} 📅 2026-01-08\nWords ${i}\n`).join("");
    for (const changed of [true, false]) {
      const { deps, store } = vault(start);
      const tasks = scanTasks(start);
      const moved = await applyTaskDueChanges(deps, tasks.map((task): TaskDueChange => ({ source: "note", path: "N.md", task: { ordinal: task.ordinal, text: task.text }, day: "2026-03-01" })));
      expect(moved.moved).toBe(k);
      if (changed) store.set("N.md", `${store.get("N.md")!}- 10:00 Entry\n`);
      scanned.calls = 0; scanned.handed = 0; scanned.stale = 0;
      const back = await applyTaskDueChanges(deps, moved.undo);
      expect(back.moved).toBe(k);
      expect(scanned.handed).toBe(2 * k);
      expect(scanned.stale).toBe(0);
      // The writer reads the note twice (once to write, once to say what it wrote), and scans
      // each state of its working copy once: about 2k, where it was about 8k.
      expect(scanned.calls).toBeLessThanOrEqual(2 * k + 6);
    }
  });
});
