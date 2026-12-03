import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code } from "@plainva/ui/testing/sourceFacts";
import { findDuplicateTaskNotes, removableTaskCopies } from "@plainva/ui";
import type { TaskAnchorRecord } from "@plainva/core";

/**
 * Finding 2026-09-20 (plan A7): 63 provider tasks were claimed by more than one
 * note. The reconciler maintains ONE of them; the copies stay frozen at "open",
 * which read as "ticked off at Google, still open here".
 */

const DB = { dueKey: "Fällig", completion: { kind: "status" as const, status: { key: "Status", open: "Offen", done: "Erledigt", options: ["Offen", "In Arbeit", "Erledigt"] } } };

function note(title: string, status: string, due: string | null, body = "", uid = "u1"): string {
  return [
    "---",
    "plainva:",
    "  pim:",
    "    kind: task",
    "    provider: google",
    "    list: L1",
    `    uid: ${uid}`,
    `Status: ${status}`,
    ...(due ? [`Fällig: ${due}`] : []),
    "---",
    `# ${title}`,
    ...(body ? ["", body] : []),
    "",
  ].join("\n");
}

function anchors(paths: string[], uid = "u1", list = "L1"): Map<string, TaskAnchorRecord[]> {
  return new Map([[uid, paths.map((path, i) => ({ path, uid, list, provider: "google", ctime: 1000 + i }))]]);
}

describe("findDuplicateTaskNotes", () => {
  it("keeps the note the reconciler maintains and lets go only what carries nothing of its own", async () => {
    const files: Record<string, string> = {
      "Aufgaben/Blumen gießen.md": note("Blumen gießen", "Offen", "2026-09-21"),
      "Aufgaben/Blumen gießen 2.md": note("Blumen gießen", "Erledigt", "2026-08-14"),
      "Aufgaben/Blumen gießen 7.md": note("Blumen gießen", "Offen", "2026-09-21"),
      "Aufgaben/Blumen gießen 9.md": note("Blumen gießen", "Offen", "2026-08-02"),
      "Aufgaben/Blumen gießen 11.md": note("Blumen gießen", "Offen", "2026-09-21", "Den Farn nicht vergessen — er steht jetzt im Flur."),
    };
    const groups = await findDuplicateTaskNotes({
      anchorsByUid: anchors(Object.keys(files)),
      boundPath: () => "Aufgaben/Blumen gießen.md",
      readTextFile: async (p) => files[p],
      db: DB,
    });

    expect(groups).toHaveLength(1);
    expect(groups[0].notes.map((n) => [n.path.replace("Aufgaben/Blumen gießen", "…"), n.verdict])).toEqual([
      ["….md", "kept"],
      ["… 11.md", "ownText"],   // text of its own: a person has to look
      ["… 2.md", "removable"],  // done
      ["… 7.md", "removable"],  // same fields as the kept note
      ["… 9.md", "differs"],    // open with another date: says something the kept note does not
    ]);
    expect(removableTaskCopies(groups).sort()).toEqual(["Aufgaben/Blumen gießen 2.md", "Aufgaben/Blumen gießen 7.md"]);
  });

  it("without a state row picks the note the reconciler would adopt: the original name, not the oldest file", async () => {
    const files: Record<string, string> = {
      "Aufgaben/Steuern einreichen 2.md": note("Steuern einreichen", "Offen", null),
      "Aufgaben/Steuern einreichen.md": note("Steuern einreichen", "Offen", null),
    };
    const groups = await findDuplicateTaskNotes({
      // The copy is listed first AND older — path order and age must both lose to the name.
      anchorsByUid: anchors(Object.keys(files)),
      boundPath: () => null,
      readTextFile: async (p) => files[p],
      db: DB,
    });
    expect(groups[0].notes[0]).toMatchObject({ path: "Aufgaben/Steuern einreichen.md", verdict: "kept" });
    expect(removableTaskCopies(groups)).toEqual(["Aufgaben/Steuern einreichen 2.md"]);
  });

  it("treats the same uid in two lists as two tasks, and a single note as no duplicate", async () => {
    const files: Record<string, string> = { "a.md": note("A", "Offen", null), "b.md": note("A", "Offen", null) };
    const byUid = new Map<string, TaskAnchorRecord[]>([
      ["u1", [
        { path: "a.md", uid: "u1", list: "L1", ctime: 1 },
        { path: "b.md", uid: "u1", list: "L2", ctime: 2 },
      ]],
    ]);
    const groups = await findDuplicateTaskNotes({ anchorsByUid: byUid, boundPath: () => null, readTextFile: async (p) => files[p], db: DB });
    expect(groups).toEqual([]);
  });

  it("leaves a whole group alone when the kept note cannot be read, and marks an unreadable copy", async () => {
    const files: Record<string, string> = { "x.md": note("X", "Offen", null) };
    const read = async (p: string) => { if (!(p in files)) throw new Error("gone"); return files[p]; };
    expect(await findDuplicateTaskNotes({ anchorsByUid: anchors(["missing.md", "x.md"]), boundPath: () => "missing.md", readTextFile: read, db: DB })).toEqual([]);
    const groups = await findDuplicateTaskNotes({ anchorsByUid: anchors(["x.md", "missing.md"]), boundPath: () => "x.md", readTextFile: read, db: DB });
    expect(groups[0].notes.map((n) => n.verdict)).toEqual(["kept", "unreadable"]);
    expect(removableTaskCopies(groups)).toEqual([]);
  });
});

describe("both shells clear copies the same way", () => {
  // The rule is one hook; what the shells own is the DELETE they hand it. It
  // must be the plain note delete (snapshot, index, sync queue) — the task
  // deletion orders exist to make the provider's task follow, and a copy is
  // not the task. Guarded at the syntax tree, for both shells; both put the
  // question "Delete without a backup?" where no net is there (D1),
  // once for the whole clean-up (A12): the delete takes the batch's answer.
  const shells = [
    { file: "apps/desktop/src/components/tasks/TaskDuplicatesNotice.tsx", plainDelete: "deleteWithNet", askAt: 4, flag: [2, "false"] as const },
    { file: "apps/mobile/src/screens/TasksScreen.tsx", plainDelete: "vaultOps.remove", askAt: 3, flag: undefined },
  ];
  for (const { file, plainDelete, askAt, flag } of shells) {
    it(`${file.split("/").slice(-1)[0]} drives the shared hook with a plain note delete`, () => {
      const f = code(file);
      const hooks = f.callsOf("useTaskDuplicates");
      expect(hooks.length, `${file} runs the shared hook — ${f.where}`).toBe(1);
      const hook = hooks[0].inside();
      // The handler the shell owns: the hook's deleteNote, and what it calls.
      const [deleteNote] = hook.propertiesOf("deleteNote");
      expect(deleteNote, `${file} hands the hook a deleteNote — ${hooks[0].where}`).toBeDefined();
      const fn = deleteNote.value;
      expect(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn), `deleteNote is a function — ${deleteNote.where}`).toBe(true);
      const params = (fn as ts.ArrowFunction).parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ""));
      const calls = deleteNote.inside().callsOf(plainDelete);
      expect(calls.length, `deleteNote is the plain note delete (${plainDelete}) — ${deleteNote.where}`).toBe(1);
      const [call] = calls;
      expect(call.args[askAt] && ts.isIdentifier(call.args[askAt]) ? (call.args[askAt] as ts.Identifier).text : undefined, `the delete takes the batch's answer (the hook's second argument) — ${call.where}`).toBe(params[1]);
      if (flag) expect(call.argsMatch(...Array.from({ length: flag[0] }, () => undefined), flag[1]), `the plain delete does not cascade to the provider — ${call.where}`).toBe(true);
      else expect(call.inside().property("confirmed", "true"), `the plain delete is confirmed by the hook's question — ${call.where}`).toBe(true);
      // No task deletion order anywhere in the hook's wiring.
      const names = identifiersOf(hook);
      expect(names.filter((n) => /queueTaskDeletion|taskDeletion|cascade/i.test(n)), `the copies are cleared without any task deletion order — ${hooks[0].where}`).toEqual([]);
    });
  }
});

/** The names of every identifier in the facts' nodes. */
function identifiersOf(f: ReturnType<typeof code>): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  for (const r of f.roots) visit(r.node);
  return out;
}
