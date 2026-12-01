import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, type Facts } from "./test-sourceFacts";

/**
 * Every desktop dialog that holds what the person types asks before it closes
 * over it (finding 2026-10-22, Sammelplan 3.139 Nr. 3) — the twin of the
 * phone's sheet rule in apps/mobile/src/leaveGuardCoverage.test.ts.
 *
 * Read from the files: a file that draws a `Modal` and a field either passes
 * `unsaved={…}` to it or closes through `useDiscardGuard(…)`, or stands below
 * with the reason a close loses nothing typed. Read from their syntax trees
 * (stability plan R18), so the layout of a call or the name of a local does
 * not decide the answer.
 */
const fileFacts = (rel: string, alone = true) => code(rel, { alone });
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
const here = dirname(fileURLToPath(import.meta.url));
const ui = join(here, "../../../packages/ui/src");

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
  // A file that draws a Modal element and a field element (the text is only a quick filter).
  const dialogs = [...walk(here), ...walk(ui)]
    .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
    .map((f) => [relative(root, f).split(sep).join("/"), readFileSync(f, "utf8")] as const)
    .filter(([, src]) => src.includes("<Modal"))
    .filter(([rel]) => fileFacts(rel).elementsOf("Modal").length > 0 && fileFacts(rel).elementsOf(FIELD).length > 0);

  it("finds the dialogs it is about", () => {
    expect(dialogs.map(([f]) => f)).toEqual(
      expect.arrayContaining(["apps/desktop/src/components/journal/JournalCaptureDialog.tsx", "apps/desktop/src/components/pimcal/EventEditModal.tsx"]),
    );
  });

  for (const [f] of dialogs) {
    it(`${f} asks before a close takes what was typed`, () => {
      const facts = fileFacts(f);
      const guarded = facts.elementsWith({ unsaved: true }).length > 0 || facts.calls("useDiscardGuard");
      expect(guarded || f in DIALOGS_WITHOUT_TYPED_INPUT, `${f} draws a dialog with a field and neither guards it nor says why not`).toBe(true);
      expect(guarded && f in DIALOGS_WITHOUT_TYPED_INPUT, `${f} is guarded now: take it off the exemption list`).toBe(false);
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
      expect(fileFacts(`apps/desktop/src/${f}`, false).calls("useDiscardGuard")).toBe(true);
    });
  }

  it("the comments column's toggle in the editor asks over a typed remark, on the phone too", () => {
    // The editor hears the column's draft state into a ref (through whatever
    // handler it hands as `onDraftChange`) and asks on that ref before the
    // toggle closes the column.
    const editor = fileFacts("apps/desktop/src/components/Editor.tsx", false);
    const handed = editor.elementsOf("WorkspaceCommentsColumn").flatMap((e) => {
      const v = e.attr("onDraftChange")?.initializer;
      return v && ts.isJsxExpression(v) && v.expression && ts.isIdentifier(v.expression) ? [v.expression.text] : [];
    });
    expect(handed.length, "the editor hands the column a draft handler").toBeGreaterThan(0);
    const refs = editor.declarations().filter((d) => handed.includes(d.name)).flatMap((d) => refsWrittenBy(d.init));
    expect(refs.length, "the handler keeps the draft state in a ref").toBeGreaterThan(0);
    expect(editor.conditionals().some((c) => refs.some((r) => c.test.text.includes(`${r}.current`)))).toBe(true);
    // The column reports its own draft state through that prop.
    expect(fileFacts("apps/desktop/src/components/workspace/WorkspaceCommentsColumn.tsx", false).callsOf("onDraftChange").length).toBeGreaterThan(0);
    // The phone's sheet is also closed from outside (a card that jumps into the text).
    expect(fileFacts("apps/mobile/src/screens/NoteScreen.tsx", false).calls("leaveGuarded", "comment-compose")).toBe(true);
  });

  it("a comment being written is held for its note, so the pane's own changes ask (data-safety D5); the phone asks through its sheet guard", () => {
    // The column holds its draft for the note it stands beside: the guard is
    // registered with the `notePath` prop as its path…
    const column = fileFacts("apps/desktop/src/components/workspace/WorkspaceCommentsColumn.tsx", false);
    expect(column.callsOf("useDiscardGuard").some((c) => c.args.some((a) => ts.isObjectLiteralExpression(a) && /\bpath: notePath\b/.test(a.getText(c.file))))).toBe(true);
    // …and the editor hands it the open note.
    expect(fileFacts("apps/desktop/src/components/Editor.tsx", false).elementsOf("WorkspaceCommentsColumn").some((e) => e.has("notePath", /\bactivePath\b/))).toBe(true);
    // The wrapper around the pane mutators is the one door; none of them sets the layout itself.
    const layout = fileFacts("apps/desktop/src/hooks/usePaneLayout.ts", false);
    expect(layout.calls("askHeldWorkAt")).toBe(true);
    // The door: a local function that asks about held work and then sets the layout state.
    const pairs = layout.declarations().filter((d) => d.init.calls("useState")).map((d) => (d.at.node as ts.VariableDeclaration).name).filter(ts.isArrayBindingPattern);
    const setters = pairs.flatMap((b) => { const s = b.elements[1]; return s && ts.isBindingElement(s) ? [s.name.getText()] : []; });
    const doors = layout.declarations().filter((d) => d.init.calls("askHeldWorkAt")).map((d) => d.name);
    const layoutSetters = setters.filter((s) => layout.declarations().some((d) => doors.includes(d.name) && d.init.calls(s)));
    expect(doors.length, "the pane layout has one door that asks").toBeGreaterThan(0);
    expect(layoutSetters.length, "the door sets the layout").toBeGreaterThan(0);
    const unasked = ["closeTabsByPrefix", "renameTabPrefix", "toggleTabPinned", "focusPane"];
    for (const name of ["openTab", "openInFocusedPane", "openInOtherPane", "openPathInSplit", "navigateTab", "selectTab", "closeTab", "closeTabsBulk", "moveTabTo", "splitEditorWithTab"]) {
      expect(unasked).not.toContain(name);
      // What the hook hands out under that name (its contract), whatever the local is called.
      const body = layout.returned(name)[0];
      expect(body, `${name} is gone from the pane layout`).toBeDefined();
      expect(doors.some((door) => body!.calls(door)), `${name} must change the layout through the door`).toBe(true);
      expect(layoutSetters.some((s) => body!.calls(s)), `${name} must not set the layout directly`).toBe(false);
    }
    // Phone: the comment sheet asks before it closes over a typed comment.
    expect(
      fileFacts("apps/mobile/src/components/CommentsSheet.tsx", false).calls("useSheetGuard", "comment-compose", /^\w+\.trim\(\) !== ""$/),
    ).toBe(true);
  });

  it("a substitute token typed in the review of an external tool is reported to both shells' close guard", () => {
    // `reportSecretTyped` and `secretTyped` are the review hook's contract.
    expect(fileFacts("packages/ui/src/ai/AiExternalReview.tsx", false).calls("reportSecretTyped")).toBe(true);
    for (const rel of ["apps/desktop/src/components/settings/ExternalToolsDialogs.tsx", "apps/mobile/src/components/ExternalToolsSheets.tsx"]) {
      const f = fileFacts(rel, false);
      // The typed token is part of what the close guard asks about.
      const guards = [...f.callsOf("useDiscardGuard"), ...f.callsOf("useSheetGuard")];
      expect(guards.some((c) => c.inside().uses("secretTyped")), rel).toBe(true);
    }
  });

  it("the desktop registers the question in every window and in the tests", () => {
    expect(fileFacts("apps/desktop/src/main.tsx").calls("installDiscardQuestion")).toBe(true);
    expect(fileFacts("apps/desktop/src/services/discardQuestionInstall.ts").calls("registerDiscardQuestion", "desktopDiscardHost")).toBe(true);
    expect(fileFacts("apps/desktop/src/test-setup.ts").calls("registerDiscardQuestion", "desktopDiscardHost")).toBe(true);
  });
});
