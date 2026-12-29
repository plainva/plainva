import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@plainva/ui/i18n";
import { scanTasks } from "@plainva/core";
import { toast, type TaskDueChange } from "@plainva/ui";

/**
 * The phone's move of a checkbox's due date (`moveTaskDueOnPhone`) and what it
 * says of it (`announceTaskDue`), with the note held in memory where
 * `vaultOps.update` would change it in the vault. The desktop's twin is
 * `taskDueWrite.test.ts` there; both call the shared `applyTaskDueChanges`.
 */
const notes = new Map<string, string>();
vi.mock("./vaultService", () => ({
  vaultOps: {
    update: async (_vault: unknown, path: string, change: (text: string) => string | null) => {
      const before = notes.get(path)!;
      const next = change(before);
      if (next !== null) notes.set(path, next);
      return { before };
    },
  },
  vaultTextFiles: () => ({}),
}));
vi.mock("./syncService", () => ({ syncSoon: vi.fn() }));
vi.mock("./pim/pimService", () => ({ pimSyncNow: vi.fn() }));
vi.mock("./mobileSettings", () => ({ getMobileSettings: () => ({ taskDatabase: "" }) }));

const { announceTaskDue, moveTaskDueOnPhone } = await import("./taskDueAction");
const vault = {} as never;
const listed = (path: string): TaskDueChange => ({ source: "note", path, task: { ordinal: 0, text: scanTasks(notes.get(path)!)[0].text }, day: null });
const words = { moved: "moved", skipped: (count: number) => `skipped ${count}`, undo: "Undo" };

beforeEach(async () => {
  notes.clear();
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
});

describe("removing a due date on the phone, then Undo (review 2, H3)", () => {
  it("Undo writes the line back byte for byte; the date in the words was never the due date", async () => {
    expect.hasAssertions();
    const start = "- [ ] Frist 🗓 2026-01-10 beachten 📅 2026-01-08\n";
    notes.set("N.md", start);
    const removed = await moveTaskDueOnPhone(vault, null, [listed("N.md")]);
    expect(notes.get("N.md")).toBe("- [ ] Frist 🗓 2026-01-10 beachten\n");
    expect(scanTasks(notes.get("N.md")!)[0].due).toBeNull();
    let undo: readonly TaskDueChange[] = [];
    vi.spyOn(toast, "success").mockImplementation(((_text: string, action?: { run: () => void }) => { if (action) undo = removed.undo; }) as never);
    announceTaskDue(removed, words, () => undefined);
    expect(undo.length).toBe(1);
    await moveTaskDueOnPhone(vault, null, undo);
    expect(notes.get("N.md")).toBe(start);
  });
  it("Undo brings back the sign and the place of the field, not only its day", async () => {
    expect.hasAssertions();
    for (const start of ["- [ ] Report 📆 2026-01-08\n", "- [ ] Treffen 📆 2026-02-28 vorbereiten 📅 2026-02-20 14:30 #work\n", "- [ ] 📅 2026-01-08 Report, the field first\n"]) {
      notes.set("N.md", start);
      const removed = await moveTaskDueOnPhone(vault, null, [listed("N.md")]);
      expect(removed.moved, start).toBe(1);
      await moveTaskDueOnPhone(vault, null, removed.undo);
      expect(notes.get("N.md"), start).toBe(start);
    }
  });
  it("a due date that would make a second one the due date stays, and the phone says so", async () => {
    expect.hasAssertions();
    const start = "- [ ] Two 📅 2026-01-05 📆 2026-01-06\n";
    notes.set("N.md", start);
    const outcome = await moveTaskDueOnPhone(vault, null, [listed("N.md")]);
    expect(notes.get("N.md")).toBe(start);
    expect(outcome).toMatchObject({ moved: 0, skipped: 0, kept: 1 });
    const warned: string[] = [];
    vi.spyOn(toast, "warning").mockImplementation(((text: string) => { warned.push(text); }) as never);
    const success = vi.spyOn(toast, "success").mockImplementation((() => undefined) as never);
    announceTaskDue(outcome, words, () => undefined);
    expect(warned).toEqual(["Due date not removed: the task ends with a second due date. Change it in the note."]);
    expect(success).not.toHaveBeenCalled();
  });
});
