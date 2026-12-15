import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendJournalEntry,
  appendJournalEntryOnce,
  appendPlannedJournalEntry,
  deleteJournalEntry,
  editJournalEntry,
  ensureDailyNote,
  setJournalEntryTaskState,
  setPlatformServices,
  toggleJournalEntryTask,
  undoJournalChange,
  type DailyNoteCreateConfig,
  type JournalFiles,
} from "@plainva/ui";
import { ConflictAwareVaultAdapter, SyncStateRepository, TextFileChangedError, parseJournal } from "@plainva/core";
import { LocalVaultAdapter } from "../../../packages/core/src/vault/LocalVaultAdapter";
import { realSqlite } from "../../../packages/core/test/helpers/realSqlite";

/**
 * Plan Journal, J2: the one write path both shells use — against real files.
 */

const DAY = new Date(2026, 8, 20);
const NOW = new Date(2026, 8, 20, 14, 5, 30);
const PATH = "Journal/2026-09-20.md";
const CONFIG: DailyNoteCreateConfig = { folder: "Journal", format: "YYYY-MM-DD", templateFolder: "Templates", template: "Daily.md", noteType: "Daily Note" };

let root: string;
let vault: LocalVaultAdapter;

/** The vault's chain over the same folder, as a shell builds it — for what only a chain does. */
async function chainOver(files: LocalVaultAdapter): Promise<{ chain: ConflictAwareVaultAdapter; close(): Promise<void> }> {
  const db = await realSqlite();
  return { chain: new ConflictAwareVaultAdapter(files, new SyncStateRepository(db)), close: () => db.close() };
}

/** What a shell hands in: its adapter — the files alone, or the vault's chain — and the shared daily-note rule run headless. */
function filesOf(adapter: LocalVaultAdapter | ConflictAwareVaultAdapter, config: DailyNoteCreateConfig = CONFIG): JournalFiles {
  return {
    ...(adapter instanceof ConflictAwareVaultAdapter ? { updateTextFile: (path, change) => adapter.updateTextFile(path, change) } satisfies Partial<JournalFiles> : {}),
    ensureDailyNote: (date) => ensureDailyNote(date, config, {
      exists: (path) => adapter.exists(path),
      readTextFile: (path) => adapter.readTextFile(path),
      createNote: async (path, content) => {
        const folder = path.split("/").slice(0, -1).join("/");
        if (folder && !(await adapter.exists(folder))) await adapter.createDir(folder);
        await adapter.writeTextFile(path, content);
      },
    }, { now: NOW }),
    readTextFile: (path) => adapter.readTextFile(path),
    writeTextFile: (path, content) => adapter.writeTextFile(path, content),
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "plainva-journal-"));
  vault = new LocalVaultAdapter(root);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("appendJournalEntry", () => {
  it("creates the missing daily note from the template without asking, then appends", async () => {
    await vault.createDir("Templates");
    await vault.writeTextFile("Templates/Daily.md", "---\ndate: {{date}}\nplainva:\n  tasks: false\n---\n# {{title}}\n\nMood: {{prompt:Mood}}\n{{cursor}}\n## Journal\n\n## Notes\n");
    const result = await appendJournalEntry(filesOf(vault), { date: DAY, text: "First thought #idea", heading: "Journal", now: NOW });
    expect(result.ok && result.createdNote).toBe(true);
    const written = await vault.readTextFile(PATH);
    expect(written).toContain("date: 2026-09-20");
    // The question resolves to nothing, the cursor token is gone, the template-only key is not inherited.
    expect(written).toContain("Mood: \n");
    expect(written).not.toMatch(/\{\{|tasks: false/);
    expect(written).toContain("## Journal\n\n- 14:05 First thought #idea\n\n## Notes\n");
    expect(result.ok && result.entry).toMatchObject({ time: "14:05", text: "First thought #idea", tags: ["idea"], task: null });
  });

  it("creates a blank daily note and the journal section when there is no template", async () => {
    const result = await appendJournalEntry(filesOf(vault, { ...CONFIG, template: "" }), { date: DAY, text: "Hello", heading: "Journal", now: NOW });
    expect(result.ok).toBe(true);
    const written = await vault.readTextFile(PATH);
    expect(written).toMatch(/^---\n[\s\S]*type: Daily Note[\s\S]*---\n/);
    expect(written.endsWith("# 2026-09-20\n\n## Journal\n\n- 14:05 Hello\n")).toBe(true);
  });

  it("stamps the minute it was captured at, not the one after the day's note was made (review of the day stream follow-up, N2)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2026, 8, 20, 12, 30, 10));
      const files = filesOf(vault, { ...CONFIG, template: "" });
      // Making the day's note takes long: when it is there, the clock says 13:31.
      const slow: JournalFiles = { ...files, ensureDailyNote: async (date) => { const made = await files.ensureDailyNote(date); vi.setSystemTime(new Date(2026, 8, 20, 13, 31)); return made; } };
      const result = await appendJournalEntry(slow, { date: DAY, text: "typed at half past twelve", heading: "Journal" });
      expect(result.ok && result.entry.time).toBe("12:30");
      expect(await vault.readTextFile(PATH)).toContain("- 12:30 typed at half past twelve\n");
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes an entry captured at 23:59 into the note of its day with its minute, however late the write runs (W3b, N2)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Enter fell at 23:59 on the 20th; the write runs after midnight.
      const at = new Date(2026, 8, 20, 23, 59, 40);
      vi.setSystemTime(new Date(2026, 8, 21, 0, 2));
      const result = await appendJournalEntry(filesOf(vault, { ...CONFIG, template: "" }), { date: DAY, now: at, text: "last thought of the day", heading: "Journal" });
      expect(result.ok && result.path).toBe(PATH);
      expect(await vault.readTextFile(PATH)).toContain("- 23:59 last thought of the day\n");
      expect(await vault.exists("Journal/2026-09-21.md")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("appends to an existing note and leaves every other byte alone", async () => {
    await vault.createDir("Journal");
    const before = "# Sunday\r\n\r\n## Journal\r\n- 09:00 early\r\n\r\n## Notes\r\nkeep me\r\n";
    await vault.writeTextFile(PATH, before);
    const result = await appendJournalEntry(filesOf(vault), { date: DAY, text: "later", heading: "Journal", task: true, now: NOW });
    expect(result.ok && result.createdNote).toBe(false);
    expect(await vault.readTextFile(PATH)).toBe("# Sunday\r\n\r\n## Journal\r\n- 09:00 early\r\n- [ ] 14:05 later\r\n\r\n## Notes\r\nkeep me\r\n");
  });

  it("the entry goes into the note as it lies there when it is written: what another writer left since stays, and nothing is merged", async () => {
    const { chain, close } = await chainOver(vault);
    try {
      await vault.createDir("Journal");
      // The chain knows the note as it was written here …
      await chain.writeTextFile(PATH, "## Journal\n- 09:00 early\n");
      // … and another writer — a sync pull, a second program — changes it below the chain.
      await vault.writeTextFile(PATH, "## Journal\n- 09:00 early\n- 13:00 from the other device\n");
      const result = await appendJournalEntry(filesOf(chain), { date: DAY, text: "mine", heading: "Journal", now: NOW });
      expect(result.ok).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 early\n- 13:00 from the other device\n- 14:05 mine\n");
      expect(await chain.listConflictSessions()).toEqual([]);
      // What the undo takes back is the entry, from the text it went into.
      expect(result.ok && result.undo?.before).toBe("## Journal\n- 09:00 early\n- 13:00 from the other device\n");
    } finally { await close(); }
  });

  it("a thought captured while the day's note has an open conflict lands in both versions, and the one typed here stays", async () => {
    const { chain, close } = await chainOver(vault);
    try {
      await vault.createDir("Journal");
      await chain.writeTextFile(PATH, "## Journal\n- 09:00 early\n");
      await vault.writeTextFile(PATH, "## Journal\n- 09:00 early, as another device left it\n");
      const saved = await chain.writeEditorText(PATH, "## Journal\n- 09:00 early, as it was typed here\n", "## Journal\n- 09:00 early\n");
      const copy = saved.session!.workingCopyPath;
      const result = await appendJournalEntry(filesOf(chain), { date: DAY, text: "mine", heading: "Journal", now: NOW });
      // It used to be refused, with the other device's text and the new line in place of what was typed here.
      expect(result.ok).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 early, as another device left it\n- 14:05 mine\n");
      expect(await vault.readTextFile(copy)).toBe("## Journal\n- 09:00 early, as it was typed here\n- 14:05 mine\n");
      // The undo takes the line out of both again.
      expect(result.ok && result.undo && await undoJournalChange(filesOf(chain), result.undo, "Journal")).toBe(true);
      expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 early, as another device left it\n");
      expect(await vault.readTextFile(copy)).toBe("## Journal\n- 09:00 early, as it was typed here\n");
    } finally { await close(); }
  });

  // The change is asked for the file and then for the user's own version; what is answered is what happened to the
  // FILE, never the decision on the working copy that was asked last (second review of nachzug-5a, rule 4, F2).
  it("at an open conflict the answer says what was written to the note: standing there, while only the version typed here lacked it", async () => {
    const { chain, close } = await chainOver(vault);
    try {
      await vault.createDir("Journal");
      await chain.writeTextFile(PATH, "## Journal\n- 09:00 early\n");
      await vault.writeTextFile(PATH, "## Journal\n- 09:00 early, as another device left it\n- 14:05 mine\n");
      const saved = await chain.writeEditorText(PATH, "## Journal\n- 09:00 early, as it was typed here\n", "## Journal\n- 09:00 early\n");
      const copy = saved.session!.workingCopyPath;
      const result = await appendJournalEntry(filesOf(chain), { date: DAY, text: "mine", heading: "Journal", now: NOW, once: true });
      // It stood in the note: nothing written there, and no undo that would take the line out of it.
      expect(result.ok && result.undo).toBe(null);
      expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 early, as another device left it\n- 14:05 mine\n");
      expect(await vault.readTextFile(copy)).toBe("## Journal\n- 09:00 early, as it was typed here\n- 14:05 mine\n");
    } finally { await close(); }
  });

  it("at an open conflict the answer says what was written to the note: written there, while the version typed here held it already", async () => {
    const { chain, close } = await chainOver(vault);
    try {
      await vault.createDir("Journal");
      await chain.writeTextFile(PATH, "## Journal\n- 09:00 early\n");
      await vault.writeTextFile(PATH, "## Journal\n- 09:00 early, as another device left it\n");
      const saved = await chain.writeEditorText(PATH, "## Journal\n- 09:00 early, as it was typed here\n- 14:05 mine\n", "## Journal\n- 09:00 early\n");
      const copy = saved.session!.workingCopyPath;
      const result = await appendJournalEntry(filesOf(chain), { date: DAY, text: "mine", heading: "Journal", now: NOW, once: true });
      expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 early, as another device left it\n- 14:05 mine\n");
      expect(await vault.readTextFile(copy)).toBe("## Journal\n- 09:00 early, as it was typed here\n- 14:05 mine\n");
      // Written to the note: answered with the undo of exactly that write.
      expect(result.ok && result.undo?.before).toBe("## Journal\n- 09:00 early, as another device left it\n");
    } finally { await close(); }
  });

  it("gives up rather than overwrite a note that never holds still — in a window beside the main one, whose change kept losing", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n- 14:05 mine\n");
    // What `RemoteVaultAdapter.updateTextFile` answers after its last attempt (see ownerBus.test.ts).
    const restless: JournalFiles = { ...filesOf(vault), updateTextFile: async (path) => { throw new TextFileChangedError(path); } };
    expect(await appendJournalEntry(restless, { date: DAY, text: "mine", heading: "Journal", now: NOW })).toEqual({ ok: false, reason: "changed" });
    const entry = parseJournal(await vault.readTextFile(PATH), { heading: "Journal" }).entries[0];
    expect(await undoJournalChange(restless, { path: PATH, before: "## Journal\n", after: "x", kind: "insert", entry }, "Journal")).toBe(false);
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 14:05 mine\n");
  });

  it("refuses an empty text and reports a note that cannot be created", async () => {
    expect(await appendJournalEntry(filesOf(vault), { date: DAY, text: "  \n", heading: "Journal" })).toEqual({ ok: false, reason: "empty" });
    const files: JournalFiles = { ...filesOf(vault), ensureDailyNote: async () => null };
    expect(await appendJournalEntry(files, { date: DAY, text: "x", heading: "Journal" })).toEqual({ ok: false, reason: "no-note" });
  });

  it("lets a refused write surface — a read-only member of a workspace writes nothing", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n");
    const readOnly: JournalFiles = { ...filesOf(vault), writeTextFile: async () => { throw new Error("workspace_write_denied"); } };
    await expect(appendJournalEntry(readOnly, { date: DAY, text: "x", heading: "Journal", now: NOW })).rejects.toThrow("workspace_write_denied");
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n");
  });
});

describe("appendJournalEntryOnce — an entry offered again is written once, with its own minute (follow-up review 5)", () => {
  it("writes nothing when its note already holds it, and writes a missing one with the minute it was captured at", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "# Sunday\n\n## Journal\n\n- 10:15 schon geschrieben\n");
    const files = filesOf(vault);
    // Captured at 10:15 and written before the run went; offered again the next morning and saved.
    const again = await appendJournalEntryOnce(files, { date: DAY, now: new Date(2026, 8, 20, 10, 15), text: "schon geschrieben", heading: "Journal" });
    expect(again.ok && again.entry.time).toBe("10:15");
    expect(await vault.readTextFile(PATH)).toBe("# Sunday\n\n## Journal\n\n- 10:15 schon geschrieben\n");
    // The same words at another minute are another entry; a task is not the same as a plain entry.
    const missing = await appendJournalEntryOnce(files, { date: DAY, now: new Date(2026, 8, 20, 11, 40), text: "schon geschrieben", heading: "Journal", task: true });
    expect(missing.ok).toBe(true);
    expect(await vault.readTextFile(PATH)).toBe("# Sunday\n\n## Journal\n\n- 10:15 schon geschrieben\n- [ ] 11:40 schon geschrieben\n");
  });
});

describe("the look for a standing entry and the write are one step in the gate (review of nachzug-5a, rule 3)", () => {
  /**
   * Files over the vault's chain whose gate lets another writer land first, right before it decides — after anything
   * a writer could have looked at outside the gate. A check made before the gate misses that writer and writes again.
   */
  async function withWriterAtTheGate(other: (files: JournalFiles) => Promise<unknown>) {
    const { chain, close } = await chainOver(vault);
    const plain = filesOf(chain);
    let landed = false;
    const files: JournalFiles = {
      ...plain,
      updateTextFile: async (path, change) => {
        if (!landed) {
          landed = true;
          await other(plain);
        }
        return chain.updateTextFile(path, change);
      },
    };
    return { files, close };
  }
  const lines = async () => (await vault.readTextFile(PATH)).split("\n").filter((l) => l.startsWith("- "));

  it("an entry offered again stays one line when the line's own write lands between the look and the write", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n");
    const at = new Date(2026, 8, 20, 10, 15);
    const { files, close } = await withWriterAtTheGate((plain) => appendJournalEntry(plain, { date: DAY, now: at, text: "zweimal?", heading: "Journal" }));
    try {
      const saved = await appendJournalEntryOnce(files, { date: DAY, now: at, text: "zweimal?", heading: "Journal" });
      expect(saved.ok && saved.undo).toBeNull();
      expect(await lines()).toEqual(["- 10:15 zweimal?"]);
    } finally { await close(); }
  });

  it("a planned share retried stays one line when its first attempt lands between the look and the write (both shells)", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n");
    const plan = { date: "2026-09-20", time: "09:30", heading: "Journal", text: "geteilt" };
    const { files, close } = await withWriterAtTheGate((plain) => appendPlannedJournalEntry(plain, plan));
    try {
      expect(await appendPlannedJournalEntry(files, plan)).toBe(PATH);
      expect(await lines()).toEqual(["- 09:30 geteilt"]);
    } finally { await close(); }
  });

  it("writes nothing for a writer that no longer owns its entry, asked in the gate (rule 1)", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n");
    let mine = true;
    // The takeover lands after the writer set out, right before the gate decides.
    const { files, close } = await withWriterAtTheGate(async () => { mine = false; });
    try {
      expect(await appendJournalEntry(files, { date: DAY, now: NOW, text: "übernommen", heading: "Journal", owns: () => mine })).toEqual({ ok: false, reason: "handed-over" });
      expect(await lines()).toEqual([]);
    } finally { await close(); }
  });
});

describe("appendPlannedJournalEntry — the share target plans before it writes", () => {
  const planned = { date: "2026-09-20", time: "14:05", heading: "Journal", text: "Agenda\nhttps://example.test/agenda\n![[Attachments/Shared/x/1-sketch.png]]" };

  it("writes the planned entry with the planned time, into the note of the planned day", async () => {
    const path = await appendPlannedJournalEntry(filesOf(vault, { ...CONFIG, template: "" }), planned);
    expect(path).toBe(PATH);
    expect(await vault.readTextFile(PATH)).toContain("- 14:05 Agenda\n  https://example.test/agenda\n  ![[Attachments/Shared/x/1-sketch.png]]\n");
  });

  it("is idempotent: a retry after a crash finds its own entry and writes nothing", async () => {
    const files = filesOf(vault, { ...CONFIG, template: "" });
    await appendPlannedJournalEntry(files, planned);
    const once = await vault.readTextFile(PATH);
    expect(await appendPlannedJournalEntry(files, planned)).toBe(PATH);
    expect(await vault.readTextFile(PATH)).toBe(once);
    // Another share in the same minute is another entry.
    await appendPlannedJournalEntry(files, { ...planned, text: "Something else" });
    expect(parseJournal(await vault.readTextFile(PATH)).entries.map((e) => e.text.split("\n")[0])).toEqual(["Agenda", "Something else"]);
  });

  it("writes a planned task as a line with an open box — once, however often it is asked", async () => {
    // What somebody dictated as a task where no task database takes it (AI harness P4.7).
    const files = filesOf(vault, { ...CONFIG, template: "" });
    const task = { date: "2026-09-20", time: "14:05", heading: "Journal", text: "Buy milk", task: true };
    expect(await appendPlannedJournalEntry(files, task)).toBe(PATH);
    const once = await vault.readTextFile(PATH);
    expect(once).toContain("- [ ] 14:05 Buy milk\n");
    expect(await appendPlannedJournalEntry(files, task)).toBe(PATH);
    expect(await vault.readTextFile(PATH)).toBe(once);
    // The same words in the same minute as a plain entry are another thing that was said — in either order.
    await appendPlannedJournalEntry(files, { ...task, task: false });
    expect(parseJournal(await vault.readTextFile(PATH)).entries.map((e) => [e.task, e.text])).toEqual([["open", "Buy milk"], [null, "Buy milk"]]);
    await vault.writeTextFile(PATH, "## Journal\n- 14:05 Call back\n");
    await appendPlannedJournalEntry(files, { ...task, text: "Call back" });
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 14:05 Call back\n- [ ] 14:05 Call back\n");
  });

  it("resolves with null for an entry that cannot be written", async () => {
    expect(await appendPlannedJournalEntry(filesOf(vault), { ...planned, time: "25:00" })).toBeNull();
    expect(await appendPlannedJournalEntry({ ...filesOf(vault), ensureDailyNote: async () => null }, planned)).toBeNull();
  });
});

describe("undo", () => {
  it("takes a capture back byte for byte while nothing else touched the note", async () => {
    await vault.createDir("Journal");
    const before = "# Sunday\n\ntext without a journal";
    await vault.writeTextFile(PATH, before);
    const files = filesOf(vault);
    const result = await appendJournalEntry(files, { date: DAY, text: "oops", heading: "Journal", now: NOW });
    if (!result.ok || !result.undo) throw new Error("capture failed");
    expect(await vault.readTextFile(PATH)).toBe("# Sunday\n\ntext without a journal\n\n## Journal\n\n- 14:05 oops");
    expect(await undoJournalChange(files, result.undo, "Journal")).toBe(true);
    expect(await vault.readTextFile(PATH)).toBe(before);
  });

  it("takes only the entry out once somebody else wrote to the note", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n- 09:00 early\n");
    const files = filesOf(vault);
    const result = await appendJournalEntry(files, { date: DAY, text: "oops", heading: "Journal", now: NOW });
    if (!result.ok || !result.undo) throw new Error("capture failed");
    await vault.writeTextFile(PATH, "# A title from the other device\n\n## Journal\n- 09:00 early\n- 14:05 oops\n- 14:06 theirs\n");
    expect(await undoJournalChange(files, result.undo, "Journal")).toBe(true);
    expect(await vault.readTextFile(PATH)).toBe("# A title from the other device\n\n## Journal\n- 09:00 early\n- 14:06 theirs\n");
  });

  it("puts a deleted entry back in its place", async () => {
    await vault.createDir("Journal");
    const before = "## Journal\n- 09:00 a\n- 10:00 b\n  more\n- 11:00 c\n";
    await vault.writeTextFile(PATH, before);
    const files = filesOf(vault);
    const entry = parseJournal(before).entries[1];
    const removed = await deleteJournalEntry(files, { path: PATH, entry, heading: "Journal" });
    if (!removed.ok || !removed.undo) throw new Error("delete failed");
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 a\n- 11:00 c\n");
    await vault.writeTextFile(PATH, "## Journal\n- 09:00 a\n- 11:00 c\n- 12:00 d\n");
    expect(await undoJournalChange(files, removed.undo, "Journal")).toBe(true);
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 09:00 a\n- 10:00 b\n  more\n- 11:00 c\n- 12:00 d\n");
  });

  it("reports when there is nothing left to undo", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n");
    const files = filesOf(vault);
    const result = await appendJournalEntry(files, { date: DAY, text: "gone", heading: "Journal", now: NOW });
    if (!result.ok || !result.undo) throw new Error("capture failed");
    await vault.writeTextFile(PATH, "## Journal\n- 15:00 something else entirely\n");
    expect(await undoJournalChange(files, result.undo, "Journal")).toBe(false);
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- 15:00 something else entirely\n");
  });
});

describe("changing an entry", () => {
  const NOTE = "## Journal\n- 09:00 first\n- [ ] 10:00 call back 📅 2026-09-21\n";

  it("edits in place, converts to a task and ticks it off", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, NOTE);
    const files = filesOf(vault);
    const [first, second] = parseJournal(NOTE).entries;

    const edited = await editJournalEntry(files, { path: PATH, entry: first, heading: "Journal" }, { text: "first, rewritten" });
    expect(edited.ok && edited.entry.text).toBe("first, rewritten");

    const converted = await setJournalEntryTaskState(files, { path: PATH, entry: edited.ok ? edited.entry : first, heading: "Journal" }, "open");
    expect(converted.ok && converted.entry.task).toBe("open");

    // `second` was read before the two changes above — it is found again by its spelling.
    const ticked = await toggleJournalEntryTask(files, { path: PATH, entry: second, heading: "Journal" }, { today: "2026-09-20" });
    expect(ticked.ok && ticked.entry.task).toBe("done");
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n- [ ] 09:00 first, rewritten\n- [x] 10:00 call back 📅 2026-09-21 ✅ 2026-09-20\n");
  });

  it("says so when the entry is gone", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n- 12:00 other\n");
    const entry = parseJournal(NOTE).entries[0];
    expect(await editJournalEntry(filesOf(vault), { path: PATH, entry, heading: "Journal" }, { text: "x" })).toEqual({ ok: false, reason: "missing" });
  });
});

describe("an open editor is part of the write path", () => {
  // The rule of every shared write (graph actions, mention linking): the open
  // editor's pending save goes to disk BEFORE the note is read. Without it that
  // save overwrites the entry a second later, or the two meet as a conflict.
  afterEach(() => setPlatformServices(null as never));

  it("flushes the editor's unsaved typing first, so the entry lands on top of it and nothing is lost", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "# Sunday\n\n## Journal\n\n- 09:00 first\n");
    const order: string[] = [];
    // The editor holds a sentence that is not on disk yet; the flush writes it.
    setPlatformServices({
      flushPendingSave: async (path: string) => {
        order.push(`flush:${path}`);
        const disk = await vault.readTextFile(path);
        if (!disk.includes("typed and unsaved")) await vault.writeTextFile(path, disk.replace("# Sunday\n", "# Sunday\n\ntyped and unsaved\n"));
      },
    } as never);
    const files = filesOf(vault);
    const spied: JournalFiles = { ...files, readTextFile: async (path) => { order.push("read"); return files.readTextFile(path); } };

    const result = await appendJournalEntry(spied, { date: DAY, text: "second", heading: "Journal", now: NOW });

    expect(result.ok).toBe(true);
    expect(order[0]).toBe(`flush:${PATH}`);
    expect(order.indexOf("read")).toBeGreaterThan(0);
    expect(await vault.readTextFile(PATH)).toBe("# Sunday\n\ntyped and unsaved\n\n## Journal\n\n- 09:00 first\n- 14:05 second\n");
  });

  it("does the same before an edit, a delete and an undo", async () => {
    await vault.createDir("Journal");
    await vault.writeTextFile(PATH, "## Journal\n\n- 09:00 first\n- 10:00 second\n");
    const flushed: string[] = [];
    setPlatformServices({ flushPendingSave: async (path: string) => void flushed.push(path) } as never);
    const files = filesOf(vault);
    const entry = (raw: string, time: string) => parseJournal(raw, { heading: "Journal" }).entries.find((e) => e.time === time)!;

    const edited = await editJournalEntry(files, { path: PATH, entry: entry(await vault.readTextFile(PATH), "09:00"), heading: "Journal" }, { text: "first, reworded" });
    expect(edited.ok).toBe(true);
    const removed = await deleteJournalEntry(files, { path: PATH, entry: entry(await vault.readTextFile(PATH), "10:00"), heading: "Journal" });
    expect(removed.ok && removed.undo).toBeTruthy();
    expect(await undoJournalChange(files, (removed as { undo: NonNullable<unknown> }).undo as never, "Journal")).toBe(true);

    expect(flushed).toEqual([PATH, PATH, PATH]);
    expect(await vault.readTextFile(PATH)).toBe("## Journal\n\n- 09:00 first, reworded\n- 10:00 second\n");
  });
});
