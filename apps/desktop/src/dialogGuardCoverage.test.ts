import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";
import { CAPTURE_DELEGATES, CAPTURE_EXEMPT, captureGuardFindings, componentsOf } from "../../../scripts/guards/captureGuards.mjs";

/**
 * Every desktop dialog that holds what the person types asks before it closes
 * over it (finding 2026-10-22, Sammelplan 3.139 Nr. 3) — the twin of the
 * phone's sheet rule in apps/mobile/src/leaveGuardCoverage.test.ts.
 *
 * Read from the files: a file that draws a `Modal` and a field either passes
 * `unsaved={…}` to it or closes through `useDiscardGuard(…)`, or stands below
 * with the reason a close loses nothing typed.
 */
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
  const FIELD = /<(TextInput|TextArea|GrowingField|MentionTextArea|JournalCaptureField|TaskCaptureField|PropertyNameInput|SearchField|ChipField|input|textarea)\b/;
  const root = join(here, "../../..");
  const dialogs = [...walk(here), ...walk(ui)]
    .filter((f) => f.endsWith(".tsx") && !f.includes(".test."))
    .map((f) => [relative(root, f).split(sep).join("/"), readFileSync(f, "utf8")] as const)
    .filter(([, src]) => /<Modal\b/.test(src) && FIELD.test(src));

  it("finds the dialogs it is about", () => {
    expect(dialogs.map(([f]) => f)).toEqual(
      expect.arrayContaining(["apps/desktop/src/components/journal/JournalCaptureDialog.tsx", "apps/desktop/src/components/pimcal/EventEditModal.tsx"]),
    );
  });

  for (const [f, src] of dialogs) {
    it(`${f} asks before a close takes what was typed`, () => {
      const guarded = /\bunsaved=\{|\buseDiscardGuard\(/.test(src);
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
      expect(readFileSync(join(here, f), "utf8")).toMatch(/useDiscardGuard\(/);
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
    const editor = readFileSync(join(here, "components/Editor.tsx"), "utf8");
    expect(editor).toMatch(/commentDraftRef\.current/);
    expect(editor).toMatch(/onDraftChange=\{onCommentDraftChange\}/);
    expect(readFileSync(join(here, "components/workspace/WorkspaceCommentsColumn.tsx"), "utf8")).toMatch(/onDraftChange\?\.\(dirty\)/);
    // The phone's sheet is also closed from outside (a card that jumps into the text).
    expect(readFileSync(join(here, "../../mobile/src/screens/NoteScreen.tsx"), "utf8")).toMatch(/leaveGuarded\("comment-compose"/);
  });

  it("a comment being written is held for its note, so the pane's own changes ask (data-safety D5); the phone asks through its sheet guard", () => {
    const column = readFileSync(join(here, "components/workspace/WorkspaceCommentsColumn.tsx"), "utf8");
    expect(column).toMatch(/useDiscardGuard\(.*path: notePath/);
    expect(readFileSync(join(here, "components/Editor.tsx"), "utf8")).toMatch(/notePath=\{activePath/);
    // The wrapper around the pane mutators is the one door; none of them sets the layout itself.
    const layout = readFileSync(join(here, "hooks/usePaneLayout.ts"), "utf8");
    expect(layout).toMatch(/askHeldWorkAt\(lost\)/);
    const unasked = ["closeTabsByPrefix", "renameTabPrefix", "toggleTabPinned", "focusPane"];
    for (const name of ["openTab", "openInFocusedPane", "openInOtherPane", "openPathInSplit", "navigateTab", "selectTab", "closeTab", "closeTabsBulk", "moveTabTo", "splitEditorWithTab"]) {
      expect(unasked).not.toContain(name);
      const body = layout.slice(layout.indexOf(`const ${name} = useCallback`)).split("  }, [")[0];
      expect(body, `${name} must change the layout through change()`).toMatch(/change\(/);
      expect(body, `${name} must not set the layout directly`).not.toMatch(/setLayout\(/);
    }
    // Phone: the comment sheet asks before it closes over a typed comment.
    expect(readFileSync(join(here, "../../mobile/src/components/CommentsSheet.tsx"), "utf8")).toMatch(/useSheetGuard\("comment-compose", body\.trim\(\) !== ""/);
  });

  it("a substitute token typed in the review of an external tool is reported to both shells' close guard", () => {
    expect(readFileSync(join(ui, "ai/AiExternalReview.tsx"), "utf8")).toMatch(/review\.reportSecretTyped\(/);
    expect(readFileSync(join(here, "components/settings/ExternalToolsDialogs.tsx"), "utf8")).toMatch(/review\.secretTyped/);
    expect(readFileSync(join(here, "../../mobile/src/components/ExternalToolsSheets.tsx"), "utf8")).toMatch(/review\.secretTyped/);
  });

  it("the desktop registers the question in every window and in the tests", () => {
    expect(readFileSync(join(here, "main.tsx"), "utf8")).toMatch(/installDiscardQuestion\(\)/);
    expect(readFileSync(join(here, "services/discardQuestionInstall.ts"), "utf8")).toMatch(/registerDiscardQuestion\(desktopDiscardHost\)/);
    expect(readFileSync(join(here, "test-setup.ts"), "utf8")).toMatch(/registerDiscardQuestion\(desktopDiscardHost\)/);
  });
});
