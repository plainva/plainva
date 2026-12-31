import { describe, expect, it } from "vitest";
import { scanTasks, taskProgressOf } from "../src/vault/taskScan.js";
import {
  rewriteChecklistTaskText, setChecklistTaskDone, setChecklistTaskDue, setChecklistTaskPriority, setChecklistTaskState, setHtmlCheckboxChecked, type ChecklistMutationResult,
} from "../src/vault/taskMutation.js";
import { frontmatterSpan, opensUnclosedProperties } from "../src/frontmatter-block.js";
import { noteTasksOf } from "../src/db/noteTasks.js";
import { parseMarkdownTree } from "../src/markdown-parser.js";
import { LEAF_PROPERTIES, lineStartsOf, readNoteBlocks } from "../src/blockStage.js";
import { parseJournal, toggleJournalTask } from "../src/journal.js";

/**
 * A box line in the properties block is YAML, not a task
 * (`aufgaben-im-eigenschaftenblock`, 2026-12-30). Until then `scanTasks` read
 * it as one: the task list, Today, the queries, the reminders and the counter
 * showed it, and every writer wrote into the block — a done date into a block
 * scalar, a `[x]` that turned the valid YAML `- [ ]` into `[["x"]]`, a
 * successor of a repeating task. The block is what `frontmatterSpan` says it
 * is, the extent the Markdown parser (`yaml`) and the block stage
 * (`LEAF_PROPERTIES`) read; a fence that nothing closes is no block, and its
 * lines stay tasks (a named limit, `scanTasks`).
 */

const TODAY = "2026-12-30";

/** Every writer of `taskMutation.ts` that finds a box by its ordinal, with one way to change it. */
const WRITERS: Record<string, (content: string, ordinal: number) => ChecklistMutationResult> = {
  tick: (c, i) => setChecklistTaskDone(c, i, true, { today: TODAY, newId: () => "n1" }),
  untick: (c, i) => setChecklistTaskDone(c, i, false, { today: TODAY }),
  cancelled: (c, i) => setChecklistTaskState(c, i, "cancelled", { today: TODAY }),
  progress: (c, i) => setChecklistTaskState(c, i, "progress", { today: TODAY }),
  done: (c, i) => setChecklistTaskState(c, i, "done", { today: TODAY, newId: () => "n2" }),
  text: (c, i) => rewriteChecklistTaskText(c, i, (t) => `${t} later`),
  due: (c, i) => setChecklistTaskDue(c, i, "2026-04-01"),
  noDue: (c, i) => setChecklistTaskDue(c, i, null),
  priority: (c, i) => setChecklistTaskPriority(c, i, 1),
};

/** The block as bytes: what no writer may change. */
const blockOf = (content: string): string => {
  const span = frontmatterSpan(content);
  return span ? content.slice(0, span.end) : "";
};

/** The forms of the finding, each with the lines `scanTasks` reads as tasks now. Invented data only. */
const FORMS: Array<{ name: string; content: string; tasks: number[] }> = [
  { name: "a list entry of a property", content: "---\ntitle: Plan\ntodo:\n  - [ ] Buy milk 📅 2026-03-01\n---\n# Body\n- [ ] Real task\n", tasks: [6] },
  { name: "a list entry with an empty box (valid YAML)", content: "---\ntodo:\n  - [ ]\n---\n- [ ] Real task\n", tasks: [4] },
  { name: "a block scalar", content: "---\nnotes: |\n  - [ ] Buy milk 📅 2026-03-01\n  - [ ] Call Anna\nother: 1\n---\n- [ ] Real task\n", tasks: [6] },
  { name: "a repeating task in a block scalar", content: "---\nnotes: |\n  - [ ] Water plants 🔁 every week 📅 2026-03-01\nother: 1\n---\n- [ ] Real task\n", tasks: [5] },
  { name: "a task with an id in a block scalar", content: "---\nnotes: |\n  - [ ] Buy milk 📅 2026-03-01 🆔 m1\n---\n- [ ] Real task 🆔 m1\n", tasks: [4] },
  { name: "a closed block that is no mapping", content: "---\n- [ ] Buy milk\n---\n- [ ] Real task\n", tasks: [3] },
  // The named limit: no block, so nothing is skipped (the parser reads the whole note without a list).
  { name: "a fence that nothing closes", content: "---\n- [ ] Buy milk\n\n# Heading\n- [ ] Real task\n", tasks: [1, 4] },
];

describe("a box line in the properties block is no task", () => {
  for (const form of FORMS) {
    it(`${form.name}: read only outside the block, and no writer touches the block`, () => {
      expect.hasAssertions();
      const read = scanTasks(form.content);
      expect(read.map((t) => t.line)).toEqual(form.tasks);
      expect(taskProgressOf(form.content).total).toBe(form.tasks.length);
      expect(JSON.parse(noteTasksOf(form.content).tasks || "[]")).toHaveLength(form.tasks.length);
      expect(opensUnclosedProperties(form.content)).toBe(form.name === "a fence that nothing closes");
      const block = blockOf(form.content);
      for (const [name, write] of Object.entries(WRITERS)) {
        for (const task of read) {
          const result = write(form.content, task.ordinal);
          expect(blockOf(result.content), `${name} on line ${task.line}`).toBe(block);
          // Only the task's own line changes (a successor goes in above it, as everywhere).
          const before = form.content.split("\n"), after = result.content.split("\n");
          const firstChange = after.findIndex((line, i) => line !== before[i]);
          if (result.changed) expect(firstChange, `${name} on line ${task.line}`).toBe(task.line);
        }
        // The ordinal past the last task finds nothing: no writer reaches into the block from there.
        expect(write(form.content, read.length).changed).toBe(false);
      }
    });
  }

  it("a 🆔 in the block is no twin of the same 🆔 in the text", () => {
    expect.hasAssertions();
    const note = FORMS[4].content;
    const read = scanTasks(note);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ taskId: "m1", line: 4 });
    // Ticking a repeating task with that id does not see a second one in the block.
    const repeating = "---\nnotes: |\n  - [ ] Bins 🔁 every week 📅 2026-03-01 🆔 b1\n---\n- [ ] Bins 🔁 every week 📅 2026-03-01 🆔 b1\n";
    const ticked = setChecklistTaskDone(repeating, 0, true, { today: TODAY });
    expect(ticked.changed).toBe(true);
    expect(blockOf(ticked.content)).toBe(blockOf(repeating));
  });

  it("a fence, a heading and a list item in the block do not reach the text", () => {
    expect.hasAssertions();
    // A block scalar holds a fence opener, a `#` line and an open list item: none of them is Markdown.
    const note = "---\nnotes: |\n  ```\n  # not a heading\n  - [ ] in the block\n---\n- [ ] Real task\n```js\n- [ ] in code\n```\n";
    const read = scanTasks(note);
    expect(read.map((t) => [t.line, t.text])).toEqual([[6, "Real task"]]);
    expect(read[0].heading).toBeUndefined();
    expect(read[0].parent).toBeUndefined();
  });

  it("a journal entry under a block is ticked on its own line", () => {
    expect.hasAssertions();
    const note = "---\nnotes: |\n  - [ ] 09:00 in the block\n---\n## Journal\n- [ ] 10:15 Call Anna\n";
    const entries = parseJournal(note).entries;
    expect(entries.map((e) => e.line)).toEqual([5]);
    const done = toggleJournalTask(note, entries[0], { today: TODAY });
    expect(done.ok && done.content).toBe("---\nnotes: |\n  - [ ] 09:00 in the block\n---\n## Journal\n- [x] 10:15 Call Anna\n");
  });
});

/**
 * Where the block ends, by each reader: `frontmatterSpan`, the parser's `yaml`
 * node and the block stage's `LEAF_PROPERTIES`, as line ranges. Every form
 * carries a box line inside what would be the block (`In`) and one behind it
 * (`T`); `scanTasks` reads `In` exactly where the three readers see no block.
 */
const IN = "notes: |\n  - [ ] In\n";
const FENCES: Array<{ name: string; content: string; block: [number, number] | null }> = [
  { name: "LF", content: `---\n${IN}---\n- [ ] T\n`, block: [0, 3] },
  { name: "CRLF", content: "---\r\nnotes: |\r\n  - [ ] In\r\n---\r\n- [ ] T\r\n", block: [0, 3] },
  { name: "a carriage return alone", content: "---\rnotes: |\r  - [ ] In\r---\r- [ ] T\r", block: [0, 3] },
  { name: "a byte order mark", content: `\uFEFF---\n${IN}---\n- [ ] T\n`, block: [0, 3] },
  { name: "a blank behind the opening fence", content: `--- \n${IN}---\n- [ ] T\n`, block: [0, 3] },
  { name: "a tab behind the opening fence", content: `---\t\n${IN}---\n- [ ] T\n`, block: [0, 3] },
  { name: "a blank behind the closing fence", content: `---\n${IN}--- \n- [ ] T\n`, block: [0, 3] },
  { name: "a tab behind the closing fence", content: `---\n${IN}---\t\n- [ ] T\n`, block: [0, 3] },
  { name: "an empty block", content: "---\n---\n- [ ] T\n", block: [0, 1] },
  { name: "no text behind the block, no line end", content: `---\n${IN}---`, block: [0, 3] },
  { name: "no text behind the block, a line end", content: `---\n${IN}---\n`, block: [0, 3] },
  { name: "a second rule further down", content: `---\n${IN}---\n- [ ] T\n---\n- [ ] T\n`, block: [0, 3] },
  // Where the three see no block, nothing is skipped: the `In` line is read as a task.
  { name: "`...` as the end", content: `---\n${IN}...\n- [ ] T\n`, block: null },
  { name: "four dashes opening", content: `----\n${IN}---\n- [ ] T\n`, block: null },
  { name: "four dashes closing", content: `---\n${IN}----\n- [ ] T\n`, block: null },
  { name: "a blank line before the first fence", content: `\n---\n${IN}---\n- [ ] T\n`, block: null },
  { name: "a blank before the opening fence", content: ` ---\n${IN}---\n- [ ] T\n`, block: null },
  { name: "a blank before the closing fence", content: `---\n${IN} ---\n- [ ] T\n`, block: null },
];

/** The line a place lies on, by the scan's line ends (`\n`, `\r\n`, a `\r` of its own). */
function lineAtOf(content: string): (at: number) => number {
  const starts = [0];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === "\n" || (content[i] === "\r" && content[i + 1] !== "\n")) starts.push(i + 1);
  }
  return (at) => {
    let line = 0;
    while (line + 1 < starts.length && starts[line + 1] <= at) line++;
    return line;
  };
}

function readersOf(content: string): { span: number[] | null; yaml: number[] | null; properties: number[] | null } {
  const lineAt = lineAtOf(content);
  const range = (from: number, to: number) => [lineAt(from), lineAt(Math.max(from, to - 1))];
  const span = frontmatterSpan(content);
  const tree = parseMarkdownTree(content) as unknown as { children: Array<{ type: string; position: { start: { offset: number }; end: { offset: number } } }> };
  const yaml = tree.children.find((node) => node.type === "yaml");
  const blocks = readNoteBlocks(content, lineStartsOf(content), { tables: true, properties: true });
  let properties: number[] | null = null;
  for (let i = 0; i < blocks.count; i++) if (blocks.leaves[i * 3] === LEAF_PROPERTIES) properties = range(blocks.leaves[i * 3 + 1], blocks.leaves[i * 3 + 2]);
  return {
    span: span ? range(0, span.end) : null,
    yaml: yaml ? range(yaml.position.start.offset, yaml.position.end.offset) : null,
    properties,
  };
}

describe("the block ends where the parser ends it", () => {
  for (const form of FENCES) {
    it(form.name, () => {
      expect.hasAssertions();
      const readers = readersOf(form.content);
      expect(readers).toEqual({ span: form.block, yaml: form.block, properties: form.block });
      const read = scanTasks(form.content).map((t) => t.text);
      const behind = (form.content.match(/- \[ \] T/g) ?? []).length;
      expect(read).toEqual(form.block ? Array(behind).fill("T") : ["In", ...Array(behind).fill("T")]);
    });
  }
});

describe("a box written as HTML in the properties block is no box either", () => {
  it("the click on the box of the table cell writes that box, and the block stays byte-equal", () => {
    expect.hasAssertions();
    // The reader draws no box of the YAML: the box of the table cell is its first, index 0.
    const note = "---\nnotes: |\n  <input type=\"checkbox\"> in the block\n---\n| Item | Done |\n|---|---|\n| Milk | <input type=\"checkbox\"> |\n";
    const result = setHtmlCheckboxChecked(note, 0, true);
    expect(result).toEqual({ content: note.replace("| Milk | <input type=\"checkbox\"> |", "| Milk | <input type=\"checkbox\" checked> |"), changed: true });
    expect(blockOf(result.content)).toBe(blockOf(note));
    // There is no second box to write.
    expect(setHtmlCheckboxChecked(note, 1, true)).toEqual({ content: note, changed: false });
    // Without a block, a box at the top is a box (a fence that nothing closes included).
    const open = "---\n<input type=\"checkbox\"> top\n";
    expect(setHtmlCheckboxChecked(open, 0, true).changed).toBe(true);
  });

  it("a box in the first line behind the block is the first box", () => {
    expect.hasAssertions();
    const note = "---\ntitle: x\n---\n<input type=\"checkbox\"> right behind\n<input type=\"checkbox\"> next\n";
    const result = setHtmlCheckboxChecked(note, 0, true);
    expect(result).toEqual({ content: note.replace("<input type=\"checkbox\"> right behind", "<input type=\"checkbox\" checked> right behind"), changed: true });
    expect(setHtmlCheckboxChecked(note, 1, true).content).toBe(note.replace("<input type=\"checkbox\"> next", "<input type=\"checkbox\" checked> next"));
    expect(setHtmlCheckboxChecked(note, 2, true)).toEqual({ content: note, changed: false });
  });
});

describe("read in pieces", () => {
  it("a `---` in the middle of a note never starts a block", () => {
    expect.hasAssertions();
    const note = "# Plan\n- [ ] a\n---\n- [ ] b\n---\n- [ ] c\n";
    expect(frontmatterSpan(note)).toBeNull();
    expect(scanTasks(note).map((t) => t.text)).toEqual(["a", "b", "c"]);
    // Nor behind a first line that is only blank.
    expect(scanTasks(`\n${note.slice(7)}`).map((t) => t.text)).toEqual(["a", "b", "c"]);
  });

  it("a block longer than every window of the block stage is still the block, for the index too", () => {
    expect.hasAssertions();
    const rows = Array.from({ length: 3_000 }, (_, i) => `  - [ ] row ${i}`).join("\n");
    const note = `---\nnotes: |\n${rows}\n---\n- [ ] Real task\n- [ ] Second\n`;
    // The indexer hands `noteTasksOf` the note's whole text (VaultIndexer, `writeNoteTasks`): never a piece of it.
    expect(JSON.parse(noteTasksOf(note).tasks).map((t: { text: string }) => t.text)).toEqual(["Real task", "Second"]);
    // Read in windows of a hundred lines, the block stage still holds the block whole.
    const blocks = readNoteBlocks(note, lineStartsOf(note), { tables: true, properties: true }, { lines: 100 });
    const leaves: number[][] = [];
    for (let i = 0; i < blocks.count; i++) if (blocks.leaves[i * 3] === LEAF_PROPERTIES) leaves.push([blocks.leaves[i * 3 + 1], blocks.leaves[i * 3 + 2]]);
    expect(leaves).toHaveLength(1);
    expect(leaves[0][0]).toBe(0);
    expect(leaves[0][1]).toBeGreaterThanOrEqual(frontmatterSpan(note)!.end - 1);
  });
});

/** A small, seeded generator (no clock, no `Math.random`). */
function seeded(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)], int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)) };
}

const BOX_LINES = [
  "- [ ] Report 📅 2026-01-08", "- [x] Done ✅ 2026-01-02", "- [/] Draft", "- [-] Dropped", "- [ ]", "- [ ] Bins 🔁 every week 📅 2026-03-01",
  "- [ ] Call 🆔 c1", "* [ ] Star", "1. [ ] One", "> - [ ] Quoted", "  - [ ] Nested", "- [ ] Report 📅 2026-01-08",
];

function generatedNote(r: ReturnType<typeof seeded>): string {
  const eol = r.pick(["\n", "\n", "\r\n", "\r"]);
  const inBlock = Array.from({ length: r.int(0, 3) }, () => r.pick(BOX_LINES));
  const kind = r.pick(["scalar", "list", "noMapping", "invalid", "none"]);
  const head = r.next() < 0.2 ? "\uFEFF" : "";
  let block: string[] = [];
  if (kind === "scalar") block = ["---", "title: T", "notes: |", ...inBlock.map((l) => `  ${l}`), "other: 1", "---"];
  if (kind === "list") block = ["---", "todo:", ...inBlock.map((l) => `  ${l}`), "---"];
  if (kind === "noMapping") block = ["---", ...inBlock, "---"];
  if (kind === "invalid") block = ["---", "a: [", ...inBlock, "b: }", "---"];
  const body = Array.from({ length: r.int(0, 6) }, () => r.pick([...BOX_LINES, "text", "# Heading", "```", ""]));
  return head + [...block, ...body].join(eol) + (r.next() < 0.7 ? eol : "");
}

describe("the oracle: no writer changes a byte of the block", () => {
  it("for every task read in 3 000 generated notes, by every writer", () => {
    expect.hasAssertions();
    const r = seeded(2026_12_30);
    let writes = 0;
    const exceptions: string[] = [];
    for (let n = 0; n < 3_000; n++) {
      const note = generatedNote(r);
      const block = blockOf(note);
      const span = frontmatterSpan(note);
      const lastBlockLine = span ? lineAtOf(note)(Math.max(0, span.end - 1)) : -1;
      if (scanTasks(note).some((t) => t.line <= lastBlockLine)) exceptions.push(`read in the block: ${JSON.stringify(note)}`);
      for (const task of scanTasks(note)) {
        for (const [name, write] of Object.entries(WRITERS)) {
          let result: ChecklistMutationResult;
          try {
            result = write(note, task.ordinal);
          } catch {
            continue; // a refusal (an id that is not unique) writes nothing
          }
          writes++;
          if (blockOf(result.content) !== block) exceptions.push(`${name} on ${task.ordinal}: ${JSON.stringify(note)}`);
        }
      }
    }
    expect(writes).toBeGreaterThan(10_000);
    expect(exceptions).toEqual([]);
  });
});
