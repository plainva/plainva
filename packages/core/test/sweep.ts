import { it } from "vitest";

/**
 * A sweep: a test that takes half a minute or more alone — a corpus, every
 * form of a calibration, a note at the desktop's sizes. The commit and push
 * hooks set `PLAINVA_TEST_SCOPE=hook` and leave sweeps to CI, which runs every
 * test on every push and alone decides what reaches `main`; in the hooks every
 * rule keeps a test of seconds it dies on. A sweep of one note that a hunt
 * found stays a sweep: the hook keeps the rule's small form of it.
 *
 * Every sweep stands in `SWEEPS` below, by its file and the start of its
 * title, with why it takes so long and the test of the same rule the hooks
 * run (`sweep-scope.test.ts` holds both): a test no hook runs is named here,
 * and no rule has a sweep alone.
 */
export const sweep: typeof it = process.env.PLAINVA_TEST_SCOPE === "hook" ? (it.skip as typeof it) : it;

interface Sweep {
  /** Why it takes so long. */
  why: string;
  /** The test of the same rule the hooks run: its file and the start of its title. */
  hook: [string, string];
}

/** Every sweep, by `file::start of its title`. */
export const SWEEPS: Record<string, Sweep> = {
  "block-stage.test.ts::gives them in the product's windows": { why: "every calibrated form at its edge, read whole and in windows", hook: ["block-stage.test.ts", "gives the leaves and line facts of the whole note, in windows of"] },
  "block-stage.test.ts::reads a line of thousands of words": { why: "lines of 2 000 to 4 000 words in every container, read whole and in windows", hook: ["block-stage.test.ts", "reads the blanks of a line a definition may stand on"] },
  "block-stage.test.ts::reads it within the bound of work at 20 000 lines in small windows": { why: "eight forms of 20 000 lines in windows of two to 21 lines", hook: ["block-stage.test.ts", "reads it as the note read whole, each line a few times"] },
  "budget-reach-bound.test.ts::holds on the": { why: "every form of the calibration at every size up to its edge", hook: ["budget-reach-bound.test.ts", "holds for random notes of every block"] },
  "definitionReach.test.ts::reads every place it calls fixed alike": { why: "a parse of every generated note under every set of definitions", hook: ["definitionReach.test.ts", "holds where each clause matters"] },
  "inline-parse-budget.test.ts::weighs a table at least as much as the parsers make of it": { why: "generated tables by the thousand, each parsed by both parsers", hook: ["inline-parse-budget.test.ts", "weighs every drawn table at least as the reading view does"] },
  "note-budget-differential.test.ts::reads what it reads as the note read whole, and says where it does not (seed": { why: "seeds 7 and 11, 160 notes each at five budgets", hook: ["note-budget-differential.test.ts", "[5, 32, it]"] },
  "note-budget-code-in-containers.test.ts::a line of 65 537 quotes": { why: "the block stage reads a line of 131 KB of quote markers (13 s alone)", hook: ["note-budget-code-in-containers.test.ts", "a line of 20 000 quotes in front of a fence"] },
  "note-budget-found-tables.test.ts::tablewiki10": { why: "two processes under 128 MB, at the edge and at three times it", hook: ["note-budget-found-tables.test.ts", "at the most the budget reads formatted, and at three times that"] },
  "note-budget-found-tables.test.ts::tablecols20": { why: "two processes under 128 MB, at the edge and at three times it", hook: ["note-budget-found-tables.test.ts", "at the most the budget reads formatted, and at three times that"] },
  "note-budget-found-tables.test.ts::tablewiki: at ten times its edge": { why: "a process under 128 MB at ten times the edge", hook: ["note-budget-found-tables.test.ts", "at the most the budget reads formatted, and at three times that"] },
  "note-budget-found.test.ts::gen:936455:27": { why: "a note the hunt found, read under 128 MB", hook: ["note-budget-found.test.ts", "is read by the phone's index and note source under 128 MB"] },
  "note-budget-found.test.ts::gen:936455:13": { why: "a note the hunt found, read under 128 MB", hook: ["note-budget-found.test.ts", "is read by the phone's index and note source under 128 MB"] },
  "note-budget-found.test.ts::gen:382803:4": { why: "a note the hunt found, read under 128 MB", hook: ["note-budget-found.test.ts", "is read by the phone's index and note source under 128 MB"] },
  "note-budget-headings-in-items.test.ts::reads every link and tag of a journal on the": { why: "a journal at the desktop's budget, four times the phone's; the phone's runs in the hooks", hook: ["note-budget-headings-in-items.test.ts", '(shell === "desktop" ? sweep : it)'] },
  "note-budget-judged-forms.test.ts::begins no piece at 21 places": { why: "35 journals of 0.3 MB, each read by every reader twice", hook: ["note-budget-judged-forms.test.ts", "begins no piece at the phone's piece boundaries of a journal"] },
  "note-budget-judged-forms.test.ts::are read on the phone as in the note read whole in a journal of 6 000 items": { why: "three journals of 6 000 items with a definition", hook: ["note-budget-judged-forms.test.ts", "are read on the phone and the desktop as in the note read whole"] },
  "note-budget-judged-forms.test.ts::judges notes 0 to 40 of seed 61": { why: "40 generated notes, each in windows and by every reader under four budgets", hook: ["note-budget-judged-forms.test.ts", "begins no piece: every reader reads the note as the note read whole"] },
  "note-budget-pieces.test.ts::reads 300 random notes of every construct": { why: "300 notes, each read whole and in pieces", hook: ["note-budget-pieces.test.ts", "keeps the tags, links, properties, headings and block ids of a large block"] },
  "note-budget-pieces.test.ts::cuts a list whose items stand up to three blanks in": { why: "lists of every indent at the phone's budget", hook: ["note-budget-pieces.test.ts", "keeps an indented block with the block before it"] },
  "note-budget-reach.test.ts::, on the ${shell}: no link and no rename the note read whole does not have": { why: "the forms of a definition's reach at the desktop's budget", hook: ["note-budget-reach.test.ts", "leaves a wiki link in a reference's text"] },
  "note-budget-trees.test.ts::is the tree of the note read whole, node for node": { why: "random notes compared node for node with the tree read whole", hook: ["note-budget-trees.test.ts", "ends a fence where the parser ends it"] },
  "note-budget.test.ts::reads every note under a capped heap": { why: "processes under a capped heap", hook: ["note-budget.test.ts", "reads a table twelve and twenty-four quotes deep at its threshold under 128 MB"] },
  "note-budget.test.ts::lists the links, tags and tasks of random notes over the budget": { why: "random notes of 12 000 lines", hook: ["note-budget.test.ts", "keeps the links, tags and tasks of a block read as text for the index, each once"] },
  "note-budget-calibrated-phone.test.ts::reads every calibrated form of the phone": { why: "every calibrated form of the phone at its edge", hook: ["note-budget.test.ts", "reads the heaviest blocks as text, keeps the rest"] },
  "note-budget-calibrated-desktop.test.ts::reads every calibrated form of the desktop": { why: "every calibrated form of the desktop at its edge", hook: ["note-budget.test.ts", "reads the heaviest blocks as text, keeps the rest"] },
  "note-budget.test.ts::lists every link of 100 000 items": { why: "100 000 items under 128 MB", hook: ["note-budget.test.ts", "joins a link of a paragraph read as written to that paragraph"] },
  "noteBudgetMixed.ts::reads as the note read whole outside what it does not read": { why: "notes over the budget with every reader, on one shell's budget", hook: ["note-budget-differential.test.ts", "[5, 32, it]"] },
};
