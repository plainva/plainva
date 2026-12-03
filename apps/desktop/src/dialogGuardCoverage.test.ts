import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { closureOf, code, Facts, MAX_PARTS, SHELLS, valueOf } from "@plainva/ui/testing/sourceFacts";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";
import { CAPTURE_DELEGATES, CAPTURE_EXEMPT, captureGuardFindings, componentsOf } from "../../../scripts/guards/captureGuards.mjs";

/**
 * Every desktop dialog that holds what the person types asks before it closes
 * over it (finding 2026-10-22, Sammelplan 3.139 Nr. 3) — the twin of the
 * phone's sheet rule in apps/mobile/src/leaveGuardCoverage.test.ts.
 *
 * Read from the files: a file that draws a `Modal` and a field either passes
 * `unsaved={…}` to it or closes through `useDiscardGuard(…)`, or stands below
 * with the reason a close loses nothing typed. Read from their syntax trees
 * (stability plan R18), so the layout of a call or the name of a local does
 * not decide the answer. Each question asks the file it names by itself; only
 * where the inventory calls a move into an own part harmless (the surfaces
 * without a Modal) does it ask the file with its own parts.
 */
/** A file by itself. */
const fileFacts = (rel: string) => code(rel);
/** A file with its own parts — where moving the guard into a part is harmless; a shell or a surface with many parts by itself. */
const withParts = (rel: string) => (SHELLS.includes(rel) || closureOf(rel).length > MAX_PARTS + 1 ? code(rel) : code(rel, { parts: true }));
/** The locals a local function assigns `<ref>.current` from — the refs it writes. */
function refsWrittenBy(f: Facts): string[] {
  const out: string[] = [];
  for (const root of f.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && n.left.name.text === "current" && ts.isIdentifier(n.left.expression)) out.push(n.left.expression.text);
      ts.forEachChild(n, visit);
    };
    visit(root.node);
  }
  return out;
}
/** Whether the facts read `<ref>.current`. */
function readsCurrent(f: Facts, ref: string): boolean {
  return f.usesOf("current").some((u) => ts.isPropertyAccessExpression(u.node.parent) && u.node.parent.name === u.node && ts.isIdentifier(u.node.parent.expression) && u.node.parent.expression.text === ref);
}
/** The setter of each `const [value, setter] = useState(…)`. */
function stateSetters(f: Facts): string[] {
  return f.declarations().flatMap((d) => {
    const node = d.at.node;
    if (!ts.isVariableDeclaration(node) || !ts.isArrayBindingPattern(node.name) || !d.init.calls("useState")) return [];
    const s = node.name.elements[1];
    return s && ts.isBindingElement(s) && ts.isIdentifier(s.name) ? [s.name.text] : [];
  });
}
/** `<x>.trim() !== ""` (or `!= ''`), however the empty string is written. */
function isNonEmptyTrim(n: ts.Node | undefined): boolean {
  if (!n || !ts.isBinaryExpression(n)) return false;
  const op = n.operatorToken.kind;
  if (op !== ts.SyntaxKind.ExclamationEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsToken) return false;
  const left = n.left;
  return ts.isCallExpression(left) && left.arguments.length === 0 && ts.isPropertyAccessExpression(left.expression) && left.expression.name.text === "trim" && valueOf(n.right) === "";
}
const here = dirname(fileURLToPath(import.meta.url));
const ui = join(here, "../../../packages/ui/src");
const repoRoot = join(here, "../../..");
// The parser the build uses, loaded alone (all of vite would double the guard's memory).
const parseSync = await loadParser(repoRoot);


const DIALOGS_WITHOUT_TYPED_INPUT: Record<string, string> = {
  "apps/desktop/src/components/HailingFrequenciesModal.tsx": "an easter egg: a line to try, kept after a miss so the next try can change it - not work",
  "apps/desktop/src/components/ShortcutsModal.tsx": "the field filters the list of shortcuts",
  "apps/desktop/src/components/TemplateTargetsModal.tsx": "the field filters the list of targets",
  "apps/desktop/src/components/VaultFindReplaceModal.tsx": "find and replace terms are a search, typed again in a moment",
  "apps/desktop/src/components/base/PinboardEntryModal.tsx": "the entry is a draft note on disk; closing keeps it, Discard asks itself",
  "apps/desktop/src/components/ui/DialogHost.tsx": "a prompt's Cancel is its answer to the question that opened it",
  "apps/desktop/src/components/import/ImportWizardModal.tsx": "a proposed subfolder and a token asked for this one run; the rest are picks",
  "apps/desktop/src/components/OkfConversionModal.tsx": "two proposed settings, nothing the person wrote",
  "apps/desktop/src/components/ImageViewer.tsx": "Save As and Resize fields are proposals filled in by Plainva, answered like a prompt",
  "apps/desktop/src/components/ai/MemoryView.tsx": "the field filters the memory list on the page; its one dialog compares two entries and holds no field",
};

describe("dialog guard coverage", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const FIELD = /^(TextInput|TextArea|GrowingField|MentionTextArea|JournalCaptureField|TaskCaptureField|PropertyNameInput|SearchField|ChipField|input|textarea)$/;
  const root = join(here, "../../..");
  // A file that draws a Modal element and a field element, JSX or createElement (the text is only a quick filter).
  const dialogs = [...walk(here), ...walk(ui)]
    .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
    .map((f) => [relative(root, f).split(sep).join("/"), readFileSync(f, "utf8")] as const)
    .filter(([, src]) => src.includes("Modal"))
    .filter(([rel]) => fileFacts(rel).elementsOf("Modal").length > 0 && fileFacts(rel).elementsOf(FIELD).length > 0);
  // Where a dialog's Modal and field stand: for the message.
  const modalAt = (rel: string) => fileFacts(rel).elementsOf("Modal")[0].where;

  it("finds the dialogs it is about", () => {
    expect(dialogs.map(([f]) => f)).toEqual(
      expect.arrayContaining(["apps/desktop/src/components/journal/JournalCaptureDialog.tsx", "apps/desktop/src/components/pimcal/EventEditModal.tsx"]),
    );
  });

  for (const [f] of dialogs) {
    it(`${f} asks before a close takes what was typed`, () => {
      const facts = fileFacts(f);
      const guarded = facts.elementsWith({ unsaved: true }).length > 0 || facts.calls("useDiscardGuard");
      expect(guarded || f in DIALOGS_WITHOUT_TYPED_INPUT, `a dialog with a field passes unsaved={…} to its Modal or closes through useDiscardGuard, or says here why a close loses nothing typed — ${modalAt(f)}`).toBe(true);
      expect(guarded && f in DIALOGS_WITHOUT_TYPED_INPUT, `a guarded dialog comes off the exemption list — ${modalAt(f)}`).toBe(false);
    });
  }

  // Surfaces that hold typed text without a `Modal` (Sammelplan 3.174 Nr. 1,
  // 3.176 Nr. 6): the task capture bar, the add-property popover, the comments
  // column and the substitute token of an external tool's review.
  const NON_MODAL_SURFACES = [
    "components/tasks/TaskCaptureBar.tsx",
    "components/PropertyValues.tsx",
    "components/workspace/WorkspaceCommentsColumn.tsx",
  ];
  for (const f of NON_MODAL_SURFACES) {
    it(`${f} asks before it drops typed text`, () => {
      const surface = withParts(`apps/desktop/src/${f}`);
      expect(surface.calls("useDiscardGuard"), `a surface that holds typed text without a Modal asks through useDiscardGuard — ${surface.where}`).toBe(true);
    });
  }

  // An embedded capture or edit is counted like a dialog (c5 review, rounds 2 and 3, rule 3), in BOTH shells: every
  // component that draws such a field asks before its text goes — or stands in `CAPTURE_EXEMPT` with a reason a test
  // proves. The same reading runs from the phone's package (apps/mobile/src/captureGuardCoverage.test.ts), so a change
  // in either shell runs it in that shell's pre-commit.
  it("every capture and edit field of both shells asks before its text goes", () => {
    const { found, unguarded, delegatesDrawn } = captureGuardFindings(repoRoot, parseSync as never, { delegates: CAPTURE_DELEGATES, exempt: CAPTURE_EXEMPT });
    expect(found).toEqual(expect.arrayContaining([
      "apps/desktop/src/components/journal/JournalCaptureDialog.tsx::JournalCaptureInline",
      "apps/desktop/src/components/today/TodayView.tsx::TodayView",
      "apps/desktop/src/components/journal/JournalView.tsx::JournalView",
      "apps/mobile/src/components/TodayJournalSection.tsx::TodayJournalSection",
      "apps/mobile/src/screens/JournalScreen.tsx::JournalScreen",
    ]));
    expect(unguarded, "a capture or edit field drops typed text without asking").toEqual([]);
    expect(delegatesDrawn, "a delegate that draws no field any more").toEqual(Object.keys(CAPTURE_DELEGATES));
    for (const id of Object.keys(CAPTURE_EXEMPT)) expect(found, `${id} draws no capture field any more`).toContain(id);
  });

  it("each exemption's reason is a test that runs", () => {
    for (const [id, reason] of Object.entries(CAPTURE_EXEMPT)) {
      const [file, test] = reason.split(" :: ");
      expect(readFileSync(join(repoRoot, file!), "utf8"), `${id}: the test that proves it`).toContain(`it("${test}"`);
    }
  });

  it("sees a guard only where the hook is called — not in a comment, a string or under another name", () => {
    const guarded = (code: string) => componentsOf(code, "probe.tsx", parseSync as never)[0]!.guarded;
    expect(guarded("export function A() { useDiscardGuard(true, f); return <JournalCaptureField />; }")).toBe(true);
    expect(guarded("import { useLeaveGuard as hold } from './x'; export function A() { hold('a', true, 'm'); return <JournalCaptureField />; }")).toBe(true);
    expect(guarded("export function A() { /* useDiscardGuard(true) */ return <JournalCaptureField />; }")).toBe(false);
    expect(guarded("export function A() { const s = 'useLeaveGuard('; return <JournalCaptureField />; }")).toBe(false);
    expect(guarded("export const A = () => { return <Modal unsaved={x}><JournalCaptureField /></Modal>; };")).toBe(true);
    // Holding the draft is not asking about it: only the three guard hooks count.
    expect(guarded("export function A() { const actions = useJournalActions({}); return <JournalCaptureField value={actions.editing?.text} />; }")).toBe(false);
    expect(guarded("export function A() { useState(''); useEffect(f); return <JournalCaptureField />; }")).toBe(false);
  });

  it("the comments column's toggle in the editor asks over a typed remark, on the phone too", () => {
    // The editor hears the column's draft state into a ref (through whatever
    // handler it hands as `onDraftChange`) and asks on that ref before the
    // toggle closes the column.
    const editor = fileFacts("apps/desktop/src/components/Editor.tsx");
    const columns = editor.elementsOf("WorkspaceCommentsColumn");
    expect(columns.map((c) => c.where), "the editor draws the comments column — apps/desktop/src/components/Editor.tsx").not.toEqual([]);
    const handed = columns.flatMap((e) => {
      const v = e.attr("onDraftChange")?.initializer;
      return v && ts.isJsxExpression(v) && v.expression && ts.isIdentifier(v.expression) ? [v.expression.text] : [];
    });
    expect(handed, `the editor hands the column a draft handler as onDraftChange — ${columns[0].where}`).not.toEqual([]);
    const refs = editor.declarations().filter((d) => handed.includes(d.name)).flatMap((d) => refsWrittenBy(d.init));
    expect(refs, `the draft handler (${handed.join(", ")}) keeps the draft state in a ref — ${columns[0].where}`).not.toEqual([]);
    const asking = editor.conditionals().filter((c) => refs.some((r) => readsCurrent(c.test, r)));
    expect(asking.map((c) => c.at.where), `a condition of the editor reads ${refs.map((r) => `${r}.current`).join("/")} — apps/desktop/src/components/Editor.tsx`).not.toEqual([]);
    // The column reports its own draft state through that prop.
    const column = fileFacts("apps/desktop/src/components/workspace/WorkspaceCommentsColumn.tsx");
    expect(column.callsOf("onDraftChange").map((c) => c.where), "the column reports its draft state through onDraftChange — apps/desktop/src/components/workspace/WorkspaceCommentsColumn.tsx").not.toEqual([]);
    // The phone's sheet is also closed from outside (a card that jumps into the text).
    const note = fileFacts("apps/mobile/src/screens/NoteScreen.tsx");
    expect(note.calls("leaveGuarded", "comment-compose"), `the phone closes the comment sheet through leaveGuarded("comment-compose") — ${note.where}`).toBe(true);
  });

  it("a comment being written is held for its note, so the pane's own changes ask (data-safety D5); the phone asks through its sheet guard", () => {
    // The column holds its draft for the note it stands beside: the guard is
    // registered with the `notePath` prop as its path…
    const column = fileFacts("apps/desktop/src/components/workspace/WorkspaceCommentsColumn.tsx");
    const guards = column.callsOf("useDiscardGuard");
    expect(
      guards.some((c) => c.args.some((a) => ts.isObjectLiteralExpression(a) && new Facts([{ rel: c.rel, file: c.file, node: a }]).property("path", "notePath"))),
      `the column's useDiscardGuard is registered with { path: notePath } — ${guards.map((g) => g.where).join(", ") || column.where}`,
    ).toBe(true);
    // …and the editor hands it the open note.
    const columns = fileFacts("apps/desktop/src/components/Editor.tsx").elementsOf("WorkspaceCommentsColumn");
    expect(
      columns.some((e) => {
        const v = e.attr("notePath")?.initializer;
        return !!v && new Facts([{ rel: e.rel, file: e.file, node: v }]).uses("activePath");
      }),
      `the editor hands the column notePath from activePath — ${columns.map((c) => c.where).join(", ") || "apps/desktop/src/components/Editor.tsx"}`,
    ).toBe(true);
    // The wrapper around the pane mutators is the one door; none of them sets the layout itself.
    const layout = fileFacts("apps/desktop/src/hooks/usePaneLayout.ts");
    expect(layout.calls("askHeldWorkAt"), `the pane layout asks about held work — ${layout.where}`).toBe(true);
    // The door: a local function that asks about held work and then sets the layout state.
    const setters = stateSetters(layout);
    const doors = layout.declarations().filter((d) => d.init.calls("askHeldWorkAt")).map((d) => d.name);
    const layoutSetters = setters.filter((s) => layout.declarations().some((d) => doors.includes(d.name) && d.init.calls(s)));
    expect(doors, `the pane layout has one door that asks (a local calling askHeldWorkAt) — ${layout.where}`).not.toEqual([]);
    expect(layoutSetters, `the door (${doors.join(", ")}) sets the layout state — ${layout.where}`).not.toEqual([]);
    const unasked = ["closeTabsByPrefix", "renameTabPrefix", "toggleTabPinned", "focusPane"];
    for (const name of ["openTab", "openInFocusedPane", "openInOtherPane", "openPathInSplit", "navigateTab", "selectTab", "closeTab", "closeTabsBulk", "moveTabTo", "splitEditorWithTab"]) {
      expect(unasked).not.toContain(name);
      // What the hook hands out under that name (its contract), whatever the local is called.
      const body = layout.returned(name)[0];
      expect(body, `the pane layout hands out ${name} — ${layout.where}`).toBeDefined();
      expect(doors.some((door) => body!.calls(door)), `${name} changes the layout through the door (${doors.join(", ")}) — ${body!.where}`).toBe(true);
      expect(layoutSetters.some((s) => body!.calls(s)), `${name} does not set the layout state directly (${layoutSetters.join(", ")}) — ${body!.where}`).toBe(false);
    }
    // Phone: the comment sheet asks before it closes over a typed comment.
    const sheet = fileFacts("apps/mobile/src/components/CommentsSheet.tsx");
    expect(
      sheet.callsOf("useSheetGuard").some((c) => c.args.length >= 2 && valueOf(c.args[0]) === "comment-compose" && isNonEmptyTrim(c.args[1])),
      `the phone's comment sheet guards itself as useSheetGuard("comment-compose", <text>.trim() !== "") — ${sheet.callsOf("useSheetGuard").map((c) => c.where).join(", ") || sheet.where}`,
    ).toBe(true);
  });

  it("a substitute token typed in the review of an external tool is reported to both shells' close guard", () => {
    // `reportSecretTyped` and `secretTyped` are the review hook's contract.
    const review = fileFacts("packages/ui/src/ai/AiExternalReview.tsx");
    expect(review.calls("reportSecretTyped"), `the review reports a typed substitute token — ${review.where}`).toBe(true);
    for (const rel of ["apps/desktop/src/components/settings/ExternalToolsDialogs.tsx", "apps/mobile/src/components/ExternalToolsSheets.tsx"]) {
      const f = fileFacts(rel);
      // The typed token is part of what the close guard asks about.
      const guards = [...f.callsOf("useDiscardGuard"), ...f.callsOf("useSheetGuard")];
      expect(guards.some((c) => c.inside().uses("secretTyped")), `the close guard (useDiscardGuard/useSheetGuard) reads secretTyped — ${guards.map((g) => g.where).join(", ") || f.where}`).toBe(true);
    }
  });

  it("the desktop registers the question in every window and in the tests", () => {
    const main = fileFacts("apps/desktop/src/main.tsx");
    expect(main.calls("installDiscardQuestion"), `every window installs the discard question — ${main.where}`).toBe(true);
    for (const rel of ["apps/desktop/src/services/discardQuestionInstall.ts", "apps/desktop/src/test-setup.ts"]) {
      const f = fileFacts(rel);
      expect(f.calls("registerDiscardQuestion", "desktopDiscardHost"), `registerDiscardQuestion(desktopDiscardHost) — ${f.where}`).toBe(true);
    }
  });
});
