import { describe, it, expect } from "vitest";
import { scanTasks } from "@plainva/core";
import { toggleTaskAtIndex } from "@plainva/ui";
import { taskTextToTitle, taskFileStem, replaceCheckboxWithLink, promoteTask, type PromoteTaskOptions } from "./taskPromotion";
import { buildTaskDbFile } from "./taskDatabase";

const DB_LABELS = { viewTable: "Tabelle", viewBoard: "Board", viewTimeline: "Zeitleiste", doneKey: "erledigt", dueKey: "frist", statusOptions: ["Offen", "In Arbeit", "Erledigt"] as [string, string, string] };

function memoryAdapter(seed: Record<string, string>) {
  const files = new Map<string, string>(Object.entries(seed));
  return {
    files,
    adapter: {
      readTextFile: async (p: string) => {
        const c = files.get(p);
        if (c === undefined) throw new Error("not found: " + p);
        return c;
      },
      writeTextFile: async (p: string, c: string) => { files.set(p, c); },
      exists: async (p: string) => files.has(p),
    },
  };
}

function promoteOpts(overrides: Partial<PromoteTaskOptions>): PromoteTaskOptions {
  return {
    adapter: undefined as unknown as PromoteTaskOptions["adapter"],
    sourcePath: "Notes/Plan.md",
    task: { ordinal: 0, text: "", tags: [], due: null, done: false },
    dbPath: "Aufgaben.base",
    noteType: "Task",
    allNotePaths: [],
    fallbackTitle: "Aufgabe",
    ...overrides,
  };
}

describe("taskTextToTitle", () => {
  it("strips #tags and 📅 due markers and collapses whitespace", () => {
    expect(taskTextToTitle("Call **client** #work #urgent 📅 2026-08-01")).toBe("Call **client**");
    expect(taskTextToTitle("#only #tags 📅 2026-01-01")).toBe("");
    // The second signs of the Tasks plugin are the due date too.
    expect(taskTextToTitle("Call **client** 📆 2026-08-01 #work")).toBe("Call **client**");
    expect(taskTextToTitle("Call **client** 🗓️ 2026-08-01")).toBe("Call **client**");
    // Mid-word # survives (same char-class rule as the task scanner).
    expect(taskTextToTitle("Fix C# build")).toBe("Fix C# build");
  });

  it("takes out only the due date the scan reads, never another date of the words (review 1, H2)", () => {
    expect.hasAssertions();
    // A second sign next to the 📅 is words: it stays, the 📅 date is the one that goes to the column.
    expect(taskTextToTitle("Frist 🗓 2026-01-10 beachten 📅 2026-01-08")).toBe("Frist 🗓 2026-01-10 beachten");
    expect(taskTextToTitle("Two 📅 2026-01-05 📆 2026-01-06")).toBe("Two 📆 2026-01-06");
    // A date in code, two first signs (no due date read), an invalid one: nothing is taken out.
    expect(taskTextToTitle("Code `📆 2026-01-10` review")).toBe("Code `📆 2026-01-10` review");
    expect(taskTextToTitle("Code `📅 2026-01-10` review")).toBe("Code `📅 2026-01-10` review");
    expect(taskTextToTitle("Two 📅 2026-01-05 📅 2026-01-06")).toBe("Two 📅 2026-01-05 📅 2026-01-06");
    expect(taskTextToTitle("Report 📅 2026-02-30")).toBe("Report 📅 2026-02-30");
  });
});

describe("taskFileStem", () => {
  it("caps long titles at a word boundary", () => {
    const long = "This is a very long task sentence that keeps going on and on far beyond sixty characters";
    const stem = taskFileStem(long)!;
    expect(stem.length).toBeLessThanOrEqual(60);
    expect(stem.endsWith(" ")).toBe(false);
    expect(long.startsWith(stem)).toBe(true);
  });

  it("returns null for names without usable characters", () => {
    expect(taskFileStem("///")).toBeNull();
  });

  it("drops a parenthetical the cap sliced open instead of leaving an unbalanced (", () => {
    // Real maintainer case 2026-07-17: the 60-char cap cut inside "(keine
    // offenen logistischen Schleifen)" and the dangling "(keine offenen"
    // broke the read-mode link rendering of the promoted line.
    const title = "Nataschas Sachen sind vollständig abgeholt (keine offenen logistischen Schleifen).";
    expect(taskFileStem(title)).toBe("Nataschas Sachen sind vollständig abgeholt");
    // A cap that keeps the parenthetical intact leaves it alone.
    const balanced = "Kurzer Titel (fertig) und dann noch sehr viel mehr Text hinterher dran";
    const stem = taskFileStem(balanced)!;
    expect((stem.match(/\(/g) ?? []).length).toBe((stem.match(/\)/g) ?? []).length);
  });
});

describe("replaceCheckboxWithLink", () => {
  it("replaces the nth checkbox and keeps indentation, bullet and blockquote markers", () => {
    const content = "- [ ] first\n> * [x] quoted\n  1. [ ] nested\n";
    const r = replaceCheckboxWithLink(content, 1, "Aufgaben/Quoted", "Quoted");
    expect(r.changed).toBe(true);
    expect(r.content.split("\n")[1]).toBe("> * [[Aufgaben/Quoted|Quoted]]");
    // The untouched neighbours keep their ordinals for the shared toggle.
    expect(scanTasks(r.content).map((t) => t.text)).toEqual(["first", "nested"]);
  });

  it("skips checkboxes inside fenced code and emits no alias when it equals the target", () => {
    const content = "```\n- [ ] in fence\n```\n- [ ] real\n";
    const r = replaceCheckboxWithLink(content, 0, "real task", "real task");
    expect(r.changed).toBe(true);
    expect(r.content).toContain("- [[real task]]");
    expect(r.content).toContain("- [ ] in fence");
  });

  it("counts exactly like toggleTaskAtIndex", () => {
    const content = "- [ ] a\n```\n- [ ] fenced\n```\n> - [x] b\n- [ ] c\n";
    const toggled = toggleTaskAtIndex(content, 2, true).content;
    const replaced = replaceCheckboxWithLink(content, 2, "X").content;
    // Both operate on the same physical line (the "c" line).
    const changedToggle = toggled.split("\n").findIndex((l, i) => l !== content.split("\n")[i]);
    const changedReplace = replaced.split("\n").findIndex((l, i) => l !== content.split("\n")[i]);
    expect(changedToggle).toBe(changedReplace);
  });

  it("counts exactly like scanTasks where a carriage return of its own stands between two checkboxes", () => {
    // Both count lines where an editor ends them (`sourceLines.ts`, open-items plan
    // 3.142 no. 3): "- [ ] b\r- [ ] c" is two tasks, and "d" the fourth. Counted
    // two ways, promoting "d" replaced "c" (finding 2026-10-22).
    const content = "- [ ] a\n- [ ] b\r- [ ] c\n- [ ] d\n";
    expect(scanTasks(content).map((t) => t.text)).toEqual(["a", "b", "c", "d"]);
    expect(replaceCheckboxWithLink(content, 3, "Tasks/d").content).toBe("- [ ] a\n- [ ] b\r- [ ] c\n- [[Tasks/d]]\n");
    // "b" is a line of its own: its checkbox is replaced, its line end and what follows it stay.
    expect(replaceCheckboxWithLink(content, 1, "Tasks/b").content).toBe("- [ ] a\n- [[Tasks/b]]\r- [ ] c\n- [ ] d\n");
    expect(replaceCheckboxWithLink(content, 2, "Tasks/c").content).toBe("- [ ] a\n- [ ] b\r- [[Tasks/c]]\n- [ ] d\n");
    // A note from a classic Mac: only the box's line changes, the rest of the note stays.
    expect(replaceCheckboxWithLink("- [ ] a\rSome text\rMore text\r", 0, "Tasks/a").content).toBe("- [[Tasks/a]]\rSome text\rMore text\r");
    // A carriage return in front of the box (line ends "\n\r") belongs to the line before it, and stays.
    expect(replaceCheckboxWithLink("text\n\r- [ ] a\n", 0, "X").content).toBe("text\n\r- [[X]]\n");
    // A line that ends in "\r\n" keeps it, and so does a mark in front of the first one.
    const MARK = String.fromCharCode(0xfeff);
    expect(replaceCheckboxWithLink(`${MARK}- [ ] a\r\n- [ ] b\r\n`, 0, "A").content).toBe(`${MARK}- [[A]]\r\n- [ ] b\r\n`);
  });

  it("reports changed=false for an out-of-range ordinal", () => {
    expect(replaceCheckboxWithLink("- [ ] a\n", 5, "X").changed).toBe(false);
  });
});

describe("promoteTask", () => {
  const db = buildTaskDbFile("Aufgaben", DB_LABELS);

  it("creates the note in the database folder and rewrites the source line", async () => {
    const { adapter, files } = memoryAdapter({
      "Aufgaben.base": db.content,
      "Notes/Plan.md": "# Plan\n\n- [ ] Call client #work 📅 2026-08-01\n- [ ] other\n",
    });
    const res = await promoteTask(promoteOpts({
      adapter,
      task: { ordinal: 0, text: "Call client #work 📅 2026-08-01", tags: ["work"], due: "2026-08-01", done: false },
      allNotePaths: ["Notes/Plan.md"],
    }));
    expect(res).toMatchObject({ ok: true, notePath: "Aufgaben/Call client.md", title: "Call client" });

    const note = files.get("Aufgaben/Call client.md")!;
    expect(note).toContain("type: Task");
    expect(note).toContain("frist: 2026-08-01");
    expect(note).toContain("status: Offen");
    expect(note).toContain('source: "[[Plan]]"');
    expect(note).toContain("- work");
    expect(note).toContain("# Call client");

    const source = files.get("Notes/Plan.md")!;
    expect(source).toContain("- [[Call client]]");
    expect(source).not.toContain("- [ ] Call client");
    // The remaining checkbox keeps working through the shared toggle.
    expect(scanTasks(source).map((t) => t.text)).toEqual(["other"]);
  });

  it("a date in the words stays in the title; only the due date the scan reads moves to the column (review 1, H2)", async () => {
    expect.hasAssertions();
    const text = "Frist 🗓 2026-01-10 beachten 📅 2026-01-08";
    const { adapter, files } = memoryAdapter({ "Aufgaben.base": db.content, "Notes/Plan.md": `- [ ] ${text}\n` });
    const task = scanTasks(`- [ ] ${text}\n`)[0];
    expect(task.due).toBe("2026-01-08");
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text, tags: [], due: task.due, done: false } }));
    expect(res).toMatchObject({ ok: true, title: "Frist 🗓 2026-01-10 beachten" });
    const note = [...files.entries()].find(([path]) => path.startsWith("Aufgaben/Frist"))![1];
    expect(note).toContain("frist: 2026-01-08");
    expect(note).toContain("2026-01-10");
  });

  it("a database without a date column keeps the due date in the title, the only place left for it (review 2, follow-up 2)", async () => {
    expect.hasAssertions();
    const noDate = 'columns:\n  erledigt:\n    input: checkbox\nfilters:\n  and:\n    - file.folder == "Aufgaben"\nviews:\n  - type: table\n    name: Tabelle\n';
    for (const text of ["Report 📆 2026-01-10", "Report 📅 2026-01-10"]) {
      const { adapter, files } = memoryAdapter({ "Aufgaben.base": noDate, "Notes/Plan.md": `- [ ] ${text}\n` });
      const task = scanTasks(`- [ ] ${text}\n`)[0];
      const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text, tags: [], due: task.due, done: false } }));
      expect(res, text).toMatchObject({ ok: true, title: text });
      expect([...files.values()].join("\n"), text).toContain("2026-01-10");
    }
  });

  it("does not guess a status for a done checkbox and dedupes colliding names", async () => {
    const { adapter, files } = memoryAdapter({
      "Aufgaben.base": db.content,
      "Aufgaben/Ship it.md": "existing",
      "Notes/Plan.md": "- [x] Ship it\n",
    });
    const res = await promoteTask(promoteOpts({
      adapter,
      task: { ordinal: 0, text: "Ship it", tags: [], due: null, done: true },
    }));
    expect(res).toMatchObject({ ok: true, notePath: "Aufgaben/Ship it 2.md" });
    const note = files.get("Aufgaben/Ship it 2.md")!;
    expect(note).not.toContain("status:");
    expect(files.get("Aufgaben/Ship it.md")).toBe("existing");
  });

  it("refuses on a stale ordinal without touching any file", async () => {
    const { adapter, files } = memoryAdapter({
      "Aufgaben.base": db.content,
      "Notes/Plan.md": "- [ ] changed meanwhile\n",
    });
    const before = new Map(files);
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text: "original text", tags: [], due: null, done: false } }));
    expect(res).toEqual({ ok: false, reason: "stale" });
    expect(files).toEqual(before);
  });

  it("reports a database without a resolvable storage folder", async () => {
    const { adapter } = memoryAdapter({
      // Two folder sources and no persisted newItemFolder -> pending choice.
      "Aufgaben.base": db.content.replace('- file.folder == "Aufgaben"', '- file.folder == "A"\n    - file.folder == "B"'),
      "Notes/Plan.md": "- [ ] task\n",
    });
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text: "task", tags: [], due: null, done: false } }));
    expect(res).toEqual({ ok: false, reason: "noFolder" });
  });

  it("uses a qualified link with alias when the basename collides", async () => {
    const { adapter, files } = memoryAdapter({
      "Aufgaben.base": db.content,
      "Notes/Plan.md": "- [ ] Review\n",
      "Elsewhere/Review.md": "collision",
    });
    const res = await promoteTask(promoteOpts({
      adapter,
      task: { ordinal: 0, text: "Review", tags: [], due: null, done: false },
      allNotePaths: ["Notes/Plan.md", "Elsewhere/Review.md"],
    }));
    expect(res).toMatchObject({ ok: true, notePath: "Aufgaben/Review.md" });
    expect(files.get("Notes/Plan.md")).toContain("- [[Aufgaben/Review|Review]]");
  });

  // Sammelplan § 3.87 no. 5: the task note was written, the checkbox stayed —
  // and both shells said "Moved", the reason only in the console.
  it("answers that the checkbox stayed when its line changed after the guard", async () => {
    const { adapter, files } = memoryAdapter({ "Aufgaben.base": db.content, "Notes/Plan.md": "- [ ] Review\n" });
    // The note changes between the guard and the link: the new task note is written in between.
    const write = adapter.writeTextFile;
    adapter.writeTextFile = async (p: string, c: string) => {
      await write(p, c);
      if (p.startsWith("Aufgaben/")) files.set("Notes/Plan.md", "- [ ] Review it later\n");
    };
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text: "Review", tags: [], due: null, done: false } }));
    expect(res).toMatchObject({ ok: true, notePath: "Aufgaben/Review.md", checkboxKept: "changed" });
    expect(files.get("Notes/Plan.md")).toBe("- [ ] Review it later\n");
  });

  it("answers that the checkbox stayed when the note refused the link — the task note is there", async () => {
    const { adapter, files } = memoryAdapter({ "Aufgaben.base": db.content, "Notes/Plan.md": "- [ ] Review\n" });
    const write = adapter.writeTextFile;
    const refusal = new Error("Permission denied: Notes/Plan.md");
    adapter.writeTextFile = async (p: string, c: string) => {
      if (p === "Notes/Plan.md") throw refusal;
      await write(p, c);
    };
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text: "Review", tags: [], due: null, done: false } }));
    expect(res).toMatchObject({ ok: true, notePath: "Aufgaben/Review.md", checkboxKept: "refused", keptReason: refusal });
    expect(files.has("Aufgaben/Review.md")).toBe(true);
    expect(files.get("Notes/Plan.md")).toBe("- [ ] Review\n");
  });

  it("answers nothing kept when the link was written", async () => {
    const { adapter } = memoryAdapter({ "Aufgaben.base": db.content, "Notes/Plan.md": "- [ ] Review\n" });
    const res = await promoteTask(promoteOpts({ adapter, task: { ordinal: 0, text: "Review", tags: [], due: null, done: false } }));
    expect(res).toMatchObject({ ok: true, checkboxKept: null });
  });
});
