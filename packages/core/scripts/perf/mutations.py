#!/usr/bin/env python3
"""
Mutations of the note's budget and the block stage: one change at a time in
the working tree of packages/core, the tests that hold the rule run against
it, the file put back byte for byte after each (also on an error or ^C).

Every rule of the block stage's windows (`src/blockStage.ts`) has one here:
the comparison of the windows against the note read whole
(`test/block-stage.test.ts`) must turn red for each — by a difference, or by a
cut the parser's own check does not take. A rule no test kills is not proven.

    python3 scripts/perf/mutations.py            # every mutation
    python3 scripts/perf/mutations.py BS1 S4a    # these

Run it through the machine lock: bash scripts/heavy-lock.sh python3 ...
"""
import pathlib
import re
import signal
import subprocess
import sys

CORE = pathlib.Path(__file__).resolve().parents[2]
UI = CORE.parent / "ui"
DESKTOP = CORE.parent.parent / "apps" / "desktop"
MOBILE = CORE.parent.parent / "apps" / "mobile"
BS = "src/blockStage.ts"
LR = "src/linkRewrite.ts"
WS = "src/wikiLinkSyntax.ts"
MP = "src/markdown-parser.ts"
IB = "src/inlineParseBudget.ts"
DR = "src/definitionReach.ts"
# The comparison of windows against the note read whole, first without the forms of the calibration (minutes each);
# a mutation the quick comparison lets live is run against the whole file. The first red ends the run.
STAGE = ["test/block-stage.test.ts::windows of|thousands of words|reads on behind|six items|empty line|interrupting|setext heading|U\\+FEFF", "test/block-stage.test.ts"]

# id: (package root, file, old, new, tests, what it breaks)
M = {
    "B0": (CORE, BS, "const WINDOW_LINES = 1_000;", "const WINDOW_LINES = 1_000;", STAGE, "none: the baseline is green"),
    # A clean line, where a window may end and a block or a piece begin.
    "BS1": (CORE, BS, "      if (state.leaves.length > 0) return false;\n      if (!containers)", "      if (!containers)", STAGE, "clean although a leaf stands open across the line"),
    "BS2": (CORE, BS, "if (lazyLine(index) || behindIndentedCode[index - first] || interrupting(index)) return false;", "if (behindIndentedCode[index - first] || interrupting(index)) return false;", STAGE, "clean although the parser read the line as lazy"),
    "BS3": (CORE, BS, "if (lazyLine(index) || behindIndentedCode[index - first] || interrupting(index)) return false;", "if (lazyLine(index) || interrupting(index)) return false;", STAGE, "clean behind indented code"),
    "BS4": (CORE, BS, "if (lazyLine(index) || behindIndentedCode[index - first] || interrupting(index)) return false;", "if (lazyLine(index) || behindIndentedCode[index - first]) return false;", STAGE, "clean although the line interrupts a paragraph with a container"),
    "BS6": (CORE, BS, "state.lists <= 1 &&", "", STAGE, "clean in two lists"),
    "BS7": (CORE, BS, "return state.footnotes === 0 && ", "return ", STAGE, "clean in a footnote"),
    "BS8": (CORE, BS, "(state.lists === 0 || (state.itemOfOpen && !state.listBeginsHere))", "true", STAGE, "clean in a list whose item it does not begin"),
    # A cut by a replay.
    "BS9": (CORE, BS, '        if (lazyLine(index) && open?.type !== "content") continue;\n', "", STAGE, "a lazy line cut where no paragraph goes on"),
    "BS10": (CORE, BS, "return quoteMarks(delimiter) === quotes ? first + delimiter : null;", "return first;", STAGE, "a table replayed without its delimiter row"),
    "BS11": (CORE, BS, 'if (leaf.type === "codeFenced" || leaf.type === "htmlFlow") return first;', 'if (leaf.type === "codeFenced" || leaf.type === "htmlFlow") return "";', STAGE, "a fence or HTML not replayed"),
    "BS13": (CORE, BS, "return mayDelimitOrUnderline(between) ? null : first;", "return mayDelimitOrUnderline(between) ? null : between;", STAGE, "a paragraph replayed without its first line"),
    "BS14": (CORE, BS, 'replay += `${prefix}x\\n${prefix.replace(/[^>\\t ]/g, " ").trimEnd()}\\n`;', "replay += `${prefix}x\\n`;", STAGE, "an item replayed without the blank line behind its word"),
    "BS15": (CORE, BS, 'replay += `${prefix}x\\n${prefix.replace(/[^>\\t ]/g, " ").trimEnd()}\\n`;', "replay += \"\";", STAGE, "an item not replayed"),
    "BS16": (CORE, BS, "    if (opened[k].line === leafLine) continue;\n", "", STAGE, "a leaf on its item's first line replayed behind a second opener"),
    "BS17": (CORE, BS, "    if (k + 1 < opened.length && opened[k + 1].line === opened[k].line) continue;\n", "", STAGE, "items opened on one line replayed once each"),
    "BS18": (CORE, BS, "const front = first > 0 ? unclosed + replay : replay;", "const front = replay;", STAGE, "a window behind an unclosed `---` read without it"),
    "BS19": (CORE, BS, '        if (open?.type === "table" && ', '        if (false && open?.type === "table" && ', STAGE, "a table cut at its header or delimiter row"),
    "BS20": (CORE, BS, '        if (open?.type === "content" && open.from >= start && ', '        if (false && open?.type === "content" && open.from >= start && ', STAGE, "a paragraph replayed whose first line interrupted, or stood behind indented code"),
    "BS21": (CORE, BS, "    if (opened[k].empty) {", "    if (false) {", STAGE, "an item begun on an empty line replayed with a word"),
    "BS22": (CORE, BS, "const contentAt = blanksAfter(text, item.to);", "const contentAt = item.to;", STAGE, "an item replayed without the blanks behind its marker"),
    "BS23": (CORE, BS, "prefix.replace(/[^>\\t ]/g, \" \")", "prefix.replace(/[^>]/g, \" \")", STAGE, "the blank line of a replay with its tabs made blanks"),
    "BS24": (CORE, BS, "    if (open) behind[index - first] = 1;\n    if (!isBlankLine(line)) open = false;", "    if (isBlankLine(line)) continue;\n    if (open) behind[index - first] = 1;\n    open = false;", STAGE, "the blank lines behind indented code taken for clean"),
    "Q1": (CORE, BS, "  if (text.charCodeAt(at) === 0x3c) return -1;\n", "", STAGE, "a line of thousands of attributes of an open tag read with its blanks as `x`"),
    "Q2": (CORE, BS, "  if (rule) return -1;\n", "", STAGE, "a thematic break or a delimiter row of thousands read with its blanks as `x`"),
    "Q3": (CORE, BS, "const QUIET_KEPT = 7;", "const QUIET_KEPT = 6;", STAGE, "the blank of a heading's opening `###### ` read as `x`"),
    "Q4": (CORE, BS, "      let end = to;\n      while (end > quiet && (text.charCodeAt(end - 1) === 0x20 || text.charCodeAt(end - 1) === 0x09)) end--;\n", "      const end = to;\n", STAGE, "the blanks at a line's end read as `x`: a cell behind a row's last pipe"),
    "Q5": (CORE, BS, "  const quiet = Number.isFinite(most) ? quieted : (slice: string) => slice;", "  const quiet = (slice: string) => slice;", ["test/note-budget-found.test.ts"], "no line stood in: a window of a line of thousands of words over its bound"),
    "Q6": (CORE, BS, "out.push(blanksAsX(text, at, Math.min(end, at + QUIET_PIECE)));", "out.push(text.slice(at, Math.min(end, at + QUIET_PIECE)).replace(/[ \\t]/g, \"x\"));", ["test/block-stage.test.ts::a line of thousands of words"], "a line's blanks stood in for by a pattern: a part held for every blank"),
    "L2": (CORE, BS, "const lazyLine = (index: number): boolean => lazyRaw(index) && paragraphGoesOn(states[index - first]);", "const lazyLine = (index: number): boolean => lazyRaw(index);", ["test/note-budget-headings-in-items.test.ts::tight as with blank lines"], "a line that ends a paragraph behind a quote read as lazy: no block's start"),
    "BS28": (CORE, BS, "      if (text.charCodeAt(lineStarts[index]) === 0xfeff) return false;\n", "", STAGE, "a line that begins with U+FEFF taken for clean: read from there, the parser drops it"),
    "BS29": (CORE, BS, "  if (quotesOpenedBy(first) !== quotes) return null;", "  if (quoteMarks(first) !== quotes) return null;", STAGE, "a leaf's first line counted its quotes to the first list marker: a table deep in items never cut"),
    "BS30": (CORE, BS, "const REJECTIONS_A_WINDOW = 32;", "const REJECTIONS_A_WINDOW = 1e9;", ["test/inline-parse-budget.test.ts::where a reader would not expect one"], "a window that tries every cut its check turns down: quadratic"),
    "BS31": (CORE, BS, "      const closing = openToItsEnd ? ends + 1 : token.from < lineStarts[ends] ? ends : -1;", "      const closing = ends + 1;", STAGE, "a container that ends within its last line taken to end at the line behind: that line no longer interrupts"),
    "BS32": (CORE, BS, "      merged = tokens.filter((token) => token.from === from && token.to > start && LEAF_OF[token.type] !== undefined).map((token) => ({ type: token.type, from: leaf.from, to: token.to }));", "      merged = [{ type: again.type, from: leaf.from, to: again.to }];", STAGE, "only one leaf carried on from a replay: the setext heading around its paragraph lost"),
    "BS25": (CORE, BS, "const ok = again !== null && sameFrom(lineStarts[cut], checkTokens, again.tokens, leaf) && sameLines(cut, again);", "const ok = true;", STAGE, "the parser's check off: survives where every rule is exact"),
    # The note's budget over the parser's blocks (`inlineParseBudget.ts`).
    "T1": (CORE, IB, "  if (behind(again, from) === behind(read, 0)) return ranTo;", "  if (behind(again, from) === behind(read, 0)) return end;", ["test/inline-parse-budget.test.ts"], "a line a table read as written takes into its paragraph left out of the run"),
    "T2": (CORE, IB, "  const cost = BLOCK_STAGE_COST * Math.min(DESKTOP_NOTE_BUDGET / NOTE_BUDGET, Math.max(1, noteBudget / NOTE_BUDGET));", "  const cost = BLOCK_STAGE_COST * Math.min(DESKTOP_NOTE_BUDGET / NOTE_BUDGET, noteBudget / NOTE_BUDGET);", ["test/note-budget-pieces.test.ts"], "the block stage's windows shrunk with a smaller note budget"),
    # The bound under which the block stage does not run (`mayReachABudget`).
    "G1": (CORE, IB, "      closing++;\n      special++;", "      closing++;", ["test/budget-reach-bound.test.ts"], "a `]` adds nothing to the bound of a run's cost"),
    "G2": (CORE, IB, "  return most > (held ? noteBudget * (1 - NOTE_HYSTERESIS) : noteBudget);", "  return false;", ["test/budget-reach-bound.test.ts"], "no note reaches the note's budget by the bound"),
    "G3": (CORE, IB, "    if (code === 0x0d && text.charCodeAt(at + 1) === 0x0a) continue;\n", "", ["test/budget-reach-bound.test.ts"], "`\\r\\n` ends two lines, the second blank: a run cut at every line"),
    "G4": (CORE, IB, "  if (reading.tables && /[|:][ \\t]*-|-[ \\t]*[|:]/.test(text)) return true;\n", "", ["test/budget-reach-bound.test.ts"], "a table does not reach the bound"),
    "G5": (CORE, IB, "    most += W.block + (isBlank(line.text) ? code : Math.max(code, W.heading + noteLineCost(text, line.from, line.to)));", "    most += isBlank(line.text) ? 0 : noteLineCost(text, line.from, line.to);", ["test/budget-reach-bound.test.ts"], "a line weighed as text alone, not as the dearest kind it can be"),
    # S-3: what a part not read may name.
    "S3a": (CORE, LR, '      if (next === ":" && footnoteLabelEndsAt(stretch, at)) continue;\n', "", ["test/link-rewrite.test.ts"], "a footnote's definition gives a destination"),
    "S3b": (CORE, WS, "    if (target <= LONGEST_LINK_TARGET) shapes.push(", "    if (target >= 0) shapes.push(", ["test/wiki-link-syntax.test.ts"], "every shape cut out, however long (quadratic)"),
    "S3c": (CORE, WS, "    else if (code === VERTICAL_BAR) bar = i > from && text.charCodeAt(i - 1) === BACKSLASH_CODE ? i - 1 : i;", "    else if (code === VERTICAL_BAR) bar = i;", ["test/wiki-link-syntax.test.ts"], "a bar behind a backslash ends the target behind the backslash"),
    "S3d": (CORE, LR, "const DESTINATIONS_A_PARSE = 200;", "const DESTINATIONS_A_PARSE = 1e9;", ["test/note-budget-found.test.ts::many link-shaped targets"], "every destination of a part not read in one parse"),
    # S-4: pictures of a mail in a part not read.
    "S4a": (UI, "src/lib/remoteImages.ts", "        if (!literal(at) && !kept.has(at)) removeBang(at);", "        if (!literal(at) && false) removeBang(at);", ["src/lib/remoteImages.test.ts"], "no picture of a part not read made harmless"),
    "S4b": (UI, "src/lib/remoteImages.ts", "        if (!literal(at) && !kept.has(at)) removeBang(at);", "        if (!literal(at)) removeBang(at);", ["src/lib/remoteImages.test.ts"], "a picture shown harmless made a link as well"),
    # The weights (from round five's mut5.py).
    "R1": (CORE, IB, "const ROWS_REMEMBERED = 20_000;", "const ROWS_REMEMBERED = 1e9;", ["test/note-budget-found.test.ts::at ten times its edge"], "every row a scan weighed kept for the next"),
    "W5": (CORE, IB, "    if (weighsBlock) weight += W.block;", "    if (block.weight === 0) weight += W.block;", ["test/note-budget.test.ts"], "a block weighed where the budget may cut one, not where the parser reads one"),
    "W4": (CORE, IB, "export const NOTE_ROW_WIKI_WEIGHT = 100;", "export const NOTE_ROW_WIKI_WEIGHT = 30;", ["test/note-budget-found.test.ts::many wiki links a row"], "a row's wiki links weighed as fitted to three a row"),
    "D3": (CORE, LR, "const escaped = destinations.filter(({ raw }) => /[\\\\&<]/.test(raw));\n  for (const { at, raw } of destinations) if (!/[\\\\&<]/.test(raw)) take(at, raw);", "const escaped: typeof destinations = [];\n  for (const { at, raw } of destinations) take(at, raw);", ["test/link-rewrite.test.ts"], "every destination read as written"),
    # Round seven (review of 2026-12-01).
    "O2": (CORE, BS, "  return a.lazy === b.lazy && a.behindCode === b.behindCode;", "  return a.behindCode === b.behindCode;", ["test/block-stage.test.ts::comparison of a line"], "the check no longer compares lazy lines"),
    "O4": (CORE, IB, "Math.max(code, W.heading + noteLineCost(text, line.from, line.to))", "Math.max(code, noteLineCost(text, line.from, line.to))", ["test/budget-reach-bound.test.ts::short headings"], "the bound weighs no line as a heading"),
    "R4a": (CORE, BS, "      const before = taken.pop();", "      const before = taken.pop() && undefined;", ["test/block-stage.test.ts::never throws"], "a cut the next window cannot read ends the reading instead of the window read again"),
    "R4b": (CORE, IB, "    readingFailed(text, error);\n    const from = failedFrom(text, reading);", "    throw error;\n    const from = failedFrom(text, reading);", ["test/budget-reading-net.test.ts"], "an inner error of the budget's reading goes up to its reader"),
    "R4c": (CORE, "src/vault/VaultIndexer.ts", "      if (budgetReadingFailed(content)) throw new Error(\"the note's budget reading met an inner error\");", "", ["test/budget-reading-net.test.ts"], "a note the budget could not read indexed as if read"),
    "R4d": (CORE, "src/db/noteUnread.ts", "    return notReadForLinks(content).length > 0;\n  } catch (error) {", "    return notReadForLinks(content).length > 0;\n  } finally {", ["test/budget-reading-net.test.ts"], "the table's own reading throws on in the index's catch"),
    "R2a": (CORE, IB, "if (kind === LEAF_ATX_HEADING && onlyBlanksBetween(text, lines[lineOf(from)].from, from)) lineKinds", "if (kind === LEAF_ATX_HEADING) lineKinds", ["test/note-budget-headings-in-items.test.ts"], "a heading an item opens on its line read as one of the note's own"),
    "R2c": (CORE, IB, "  return standInsApart(text, lines, facts, joined, blocks, reading);", "  return joined;", ["test/note-budget-headings-in-items.test.ts", "test/note-budget-differential.test.ts"], "a stand-in that changes how the lines beside it are read"),
    "R3a": (CORE, BS, "const CHAR_COST = 2;", "const CHAR_COST = 64;", ["test/block-stage.test.ts::pasted picture", "test/note-budget-long-lines.test.ts"], "a character weighed 64 bytes: a pasted picture of half a megabyte ends the reading"),
    "R3b": (CORE, BS, "      if (cost < LINE_MOST_SHARE * most && !tooLong) {", "      if (cost < most && !tooLong) {", ["test/block-stage.test.ts::pasted picture"], "a window without a cut grows only up to its most"),
    "R3c": (CORE, BS, "      if (added >= share / 2) heavyTo = last + CUT_MARGIN;", "", ["test/block-stage.test.ts::pasted picture"], "a window ends right behind a heavy line, and the next reads it again"),
    "R3d": (CORE, BS, "+ pipesIn(text, from, to));\n}", ");\n}", ["test/block-stage.test.ts::header row of more cells"], "a line's pipes weigh nothing alone: a header row of a million cells read in one window"),
    "M3": (CORE, BS, "    const holdTo = first === 0 ? propertiesTo : 0;", "    const holdTo = 0;", STAGE, "a properties block longer than the first window read as a thematic break"),
    "W1": (CORE, BS, "!tooLong && want < wantMost) {", "!tooLong) {", ["test/block-stage.test.ts::bound of work"], "a window held by what one reading may hold grows again and again (the hook of 2026-12-01)"),
    "L1": (CORE, BS, 'leaf.type === "codeFenced" || leaf.type === "htmlFlow" ? marks < quotes : leaf.type !== "content" && marks !== quotes', 'leaf.type !== "content" && marks !== quotes', ["test/block-stage.test.ts::bound of work"], "fenced code and HTML blocks with more quote markers than quotes have no line to cut at"),
    "Q7": (CORE, BS, "  if (colon >= 0 && colon < at + 1_000) return -1;\n", "", ["test/block-stage.test.ts::bound of work"], "a definition's line read with its blanks as `x`"),
    "Q8": (CORE, BS, "  if (back >= 1 && text.charCodeAt(back) === 0x3a && text.charCodeAt(back - 1) === 0x5d) return -1;\n", "", ["test/block-stage.test.ts::bound of work"], "a definition's destination on the next line read with its blanks as `x`"),
    # A write never stands on a failed reading (review of L14, round seven): the properties block read whole, an import's links reported.
    "F1": (CORE, IB, "    return frontmatterSpan(text)?.end ?? 0;", "    return 0;", ["test/budget-reading-net.test.ts::properties block", "desktop:src/components/budgetReadingWrites.test.ts", "mobile:src/services/budgetReadingWrites.test.ts"], "a failed reading takes the properties block for text: a write of one property deletes the others"),
    "F2": (CORE, "src/import/adapters/jex.ts", "  if (budgetReadingFailed(body)) return", "  if (false) return", ["test/budget-reading-net.test.ts::Joplin"], "an imported body whose reading failed keeps its Joplin links unsaid"),
    # The review of round seven: the bound of work is no way of reading, a piece begins where the parser reads alike alone,
    # a tag on an item's next line is read, and the mutations its review found living.
    "K1": (CORE, BS, "      if (pending) while (before && lineStarts[before.first] > pending.from) before = taken.pop();\n", "", ["test/block-stage.test.ts::a leaf whose kind its end decides"], "the windows begun within a leaf whose replay failed are read again one by one"),
    "K2": (CORE, BS, "        if (open && leafDown?.has(open.from)) continue;\n", "", ["test/block-stage.test.ts::a leaf whose kind its end decides"], "a leaf whose replay failed cut again, cut by cut"),
    "K3": (CORE, BS, "  return paragraphGoesOn(state) || mayBeginIndentedCode(text, at);", "  return paragraphGoesOn(state);", ["test/block-stage.test.ts::a line the parser marks lazy", "test/note-budget-judged-forms.test.ts::begins no piece"], "a marked line indented as code begins a piece"),
    "K5": (CORE, "src/definitionReach.ts", "  if (lineFrom === 0) return", "  if (true) return", ["test/note-budget-judged-forms.test.ts::tags on the next line"], "a tag on an item's next line is never fixed: a definition anywhere loses all of them"),
    "R7-4": (CORE, BS, "  if (text.charCodeAt(back) === 0x0d) back--;\n", "", ["test/block-stage.test.ts::a definition may stand on"], "a definition's line ending in `]:` with CRLF not seen"),
    "R7-15": (CORE, BS, "    readTo = pending ? Math.min(start, pending.from) : start;", "    readTo = start;", ["test/block-stage.test.ts::not within it"], "giving up ignores the leaf open across the start"),
    "R7-18": (CORE, BS, "Math.min(want > windowLines ? LINE_MOST_SHARE * most : most, WINDOW_COST", "Math.min(most, WINDOW_COST", ["test/block-stage.test.ts::grows a window over its most"], "a grown window never over its most"),
    "R7-20": (CORE, IB, "const BESIDE_LINES = 64;", "const BESIDE_LINES = 1;", ["test/note-budget-headings-in-items.test.ts::tight"], "the stand-in check reads one line beside"),
    "R7-21": (CORE, IB, "    if (!(facts[first] & LINE_BLOCK_START)) return false;\n", "", ["test/note-budget-headings-in-items.test.ts::tight"], "the check in front from a line no block begins on"),
    "R7-22": (CORE, IB, "const apart = (alone: string[], beside: string[], own: string) => same(alone, beside.filter((leaf) => leaf !== own));", "const apart = (alone: string[], beside: string[], own: string) => alone.length >= 0 || same(alone, beside.filter((leaf) => leaf !== own));", ["test/note-budget-headings-in-items.test.ts::tight"], "every stand-in taken for apart"),
    "R8-1": (CORE, BS, "      if (state.markers < state.quotes) return false;\n", "", ["test/block-stage.test.ts::holds open", "test/note-budget-judged-forms.test.ts::holds open|seven"], "a piece begun in a quote the parser holds open"),
    "R8-2": (CORE, DR, "  const valueEnd = endOfLine(value, lineFrom);", "  const valueEnd = value.indexOf(\"\\n\", lineFrom) < 0 ? value.length : value.indexOf(\"\\n\", lineFrom);", ["test/note-budget-judged-forms.test.ts::CRLF or CR"], "a tag's line ended at LF alone"),
    "R8-3": (CORE, DR, "    if (next < 0 || next > from) break;", "    if (next < 0 || next > from || value.charCodeAt(next - 1) !== 0x0a) break;", ["test/note-budget-judged-forms.test.ts::CRLF or CR"], "a tag's lines counted at LF alone"),
    "R8-4": (CORE, BS, "      if (beginsOtherwiseAlone(index)) return false;\n", "", ["test/block-stage.test.ts::content of the line before", "test/note-budget-judged-forms.test.ts::sample"], "a paragraph taken into the content before begins a piece"),
    "R8-5": (CORE, IB, "  return unitedRanges(own, atBlockEdges(text, theirs, READER_READING));", "  return unitedRanges(own, theirs);", ["test/note-budget-judged-forms.test.ts::sample"], "the reading view takes the index's block edges"),
    "R8-6": (CORE, BS, '      if (token.type !== "content" && token.type !== "setextHeading") continue;', '      if (token.type !== "content") continue;', ["test/block-stage.test.ts::underline"], "a setext heading's first line read otherwise in windows"),
    "R8-7": (CORE, BS, '    const second = next < leaf.to ? lineOf(text, next) : "";', '    const second = "";', ["test/block-stage.test.ts::content of the line before"], "a paragraph's first line read alone without its second"),
    "R8-9": (CORE, IB, "    while (first > 0 && !(isBlank(lines[first - 1].text) && read.lineFacts[first] & LINE_BLOCK_START)) first--;", "    while (first > 0 && !(read.lineFacts[first] & LINE_BLOCK_START)) first--;", ["test/note-budget-judged-forms.test.ts::sample"], "the reading view's part begins right behind a paragraph"),
    "R8-11": (CORE, BS, "    if (store.leaves[3 * k] !== LEAF_PARAGRAPH || i === 0) return true;", "    return true;", ["test/block-stage.test.ts::setext underline makes a heading"], "the definitions' content beside a setext heading kept"),
    # Round eight's survivors (review of L14, round eight, § 6), each with the test that now kills it.
    "R8M-02": (CORE, IB, "  if (!reading.properties) return 0;\n  try {\n    return frontmatterSpan", "  try {\n    return frontmatterSpan", ["test/budget-reading-net.test.ts::reads a note whose reading failed as text from its start for a reading without properties"], "a failed reading without properties skips the properties block"),
    "R8M-05": (CORE, BS, "    if (text.charCodeAt(from) === 0x20) from++;\n", "", ["test/block-stage.test.ts::counts the blank behind a quote.s marker as the marker.s"], "the optional blank behind `>` counted into a quote's indent"),
    "R8M-10": (CORE, BS, "store.leaves[3 * outer + 2] >= store.leaves[3 * k + 2]);", "store.leaves[3 * outer + 2] > store.leaves[3 * k + 2]);", STAGE, "a setext heading's leaf kept where its end equals the outer one's"),
    "R8M-13": (CORE, IB, "    while (first > 0 && !(isBlank(lines[first - 1].text) && read.lineFacts[first] & LINE_BLOCK_START)) first--;\n", "", ["test/note-budget-judged-forms.test.ts::moves a block read as text back to the line behind a blank line"], "the reading view's range not moved back to where its block begins"),
    "R9-1": (CORE, BS, "      if (standaloneBlockId(text, lineStarts[index], lineEndOf(index))) return false;\n", "", ["test/block-stage.test.ts::begins nothing at a block id alone"], "a block or a piece begins at a block id alone"),
    "R9-4": (CORE, DR, "    if (code !== 0x20 && code !== 0x09 && code !== 0x3e) break;\n", "", ["test/definitionReach.test.ts::looks for a node's later line behind the note's markers only"], "a tag's later line looked for anywhere on the note's line"),
    "R9-5": (CORE, DR, "  for (let lineStart = at; lineStart + own.length <= lineEnd; lineStart++) {", "  for (let lineStart = lineEnd - own.length; lineStart + own.length <= lineEnd; lineStart++) {", ["test/definitionReach.test.ts::calls a tag fixed on a paragraph's later line"], "a tag's later line placed only at the end of the note's line, as before round nine"),
    "R9-6": (CORE, "src/noteSource.ts", '      if (node.type === "heading") headings.push(', '      if (node.type === "heading" && parent === root) headings.push(', ["test/note-budget-judged-forms.test.ts::lists every heading of the note read whole"], "a heading of a piece left out"),
    "R9-9": (UI, "src/components/readAsText.ts", "  return [deferOpen ? readAsTextField.init(() => NOT_YET) : readAsTextField, rescan(onChange, scanner)];", "  return [readAsTextField, rescan(onChange, scanner)];", ["src/components/readAsTextScan.test.ts::opens a note without a scan"], "the opened note scanned on the editor's thread where a worker can be had"),
    "R9-10": (CORE.parent.parent, "apps/desktop/vite.config.ts", "plugins: () => [workerConditions()] },", "plugins: () => [] },", ["src/workerBundles.test.ts"], "the desktop's worker built with the client's conditions alone"),
    "R9-11": (CORE.parent.parent, "scripts/vite/workerConditions.mjs", "  let target = entry.worker;", "  let target = entry.browser;", ["src/workerBundles.test.ts"], "a worker's build takes a package's browser export"),
    "R9-12": (CORE, IB, "((block as NoteBlock).headings !== headings && (facts[index] & LINE_BLOCK_START) !== 0)", "(block as NoteBlock).headings !== headings", ["test/block-id-pieces.test.ts"], "the line behind a heading begins a block of the budget where the stage lets nothing begin"),
    "R9-13": (CORE, "src/remark-obsidian-preserve.ts", "          start: { line: lineFrom, column: col(from), offset: offsetAt(from) },", "          start: { line: lineFrom, column: col(from), offset: typeof start.offset === \"number\" ? start.offset + from : undefined },", ["test/callout-marker-places.test.ts"], "a part split behind a callout's marker placed by its text's start plus its index, as before round nine"),
    "R9-14": (CORE, "src/markdown-parser.ts", "processor.runSync(tree, markdown)", "processor.runSync(tree)", ["test/callout-marker-places.test.ts"], "the parse hands the source not on to the split"),
    "R10-1": (CORE, DR, "        else reach.unfixed.push(typeof start === \"number\" && typeof end === \"number\" ? { from: start, to: end } : { from, to });\n", "", ["test/untagged-tags.test.ts::are as many as the note read whole"], "a tag whose place is not found left out without a word"),
    "R10-2": (CORE, DR, "        if (place >= 0) reach.unfixed.push({ from: place, to: place + (tag.to - tag.from) });", "        if (place < 0) reach.unfixed.push({ from: place, to: place + (tag.to - tag.from) });", ["test/untagged-tags.test.ts::are as many as the note read whole"], "a tag not fixed reported nowhere"),
    "R10-3": (CORE, DR, "  if (underscoreMayEmphasize(text, at + 1, end) && !(within && aloneInContainer(text, at, end, within))) return false;", "  if (text.slice(at + 1, end).includes(\"_\")) return false;", ["test/untagged-tags.test.ts::takes a tag with a `_` within its name"], "every tag with a `_` not fixed, as before round ten"),
    "R10-4": (CORE, DR, "    if (text.charCodeAt(j) === 0x5c && j + 1 < end && ESCAPABLE.test(text[j + 1]) && text[j + 1] === value[i]) {", "    if (false) {", ["test/untagged-tags.test.ts::takes a tag with a `_` within its name"], "a tag behind an escape not placed"),
    "R10-5": (CORE, "src/linkRewrite.ts", "  out.unread = joined(parts.unread, [...open, ...unfixed]);", "  out.unread = joined(parts.unread, open);", ["test/untagged-tags.test.ts::are as many as the note read whole"], "the tags not taken not reported by readNoteLinks"),
    "R10-6": (CORE, "src/noteSource.ts", "            if (!own && within?.continues !== undefined && addressed.position.start.offset === within.from) {", "            if (false) {", ["test/block-id-pieces.test.ts::reads its links, names the whole block"], "an id behind a block read in pieces names only the piece's part"),
    "R10-7": (CORE, "src/noteSource.ts", "    if (whole !== startsAt || next?.continues === whole) {", "    if (false) {", ["test/block-id-pieces.test.ts::reads its links, names the whole block"], "copying a block link in a block over pieces plans a second id"),
    "R10-8": (CORE, IB, "        pieces.push(begins < first ? { from: piece.from, to: piece.to, continues: lines[begins].from } : { from: piece.from, to: piece.to });", "        pieces.push({ from: piece.from, to: piece.to });", ["test/block-id-pieces.test.ts::reads its links, names the whole block"], "a piece does not say which block it goes on with"),
    "R10-9": (CORE, IB, "  const definitions = options.definitions ? readerDefinitions(text, ranges) : [];", "  const definitions: string[] = [];", ["test/reader-definitions.test.ts::reads a call whose definition"], "the reading view without the definitions of a block read as text"),
    "R10-10": (CORE, "src/noteSource.ts", "    if (asked.some((range) => range.from <= at && at < range.to)) return { kind: \"refused\", reason: \"unsupported\" };", "", ["test/reader-definitions.test.ts::refuses where the heading is read as written"], "a heading's link copied as it is written"),
    "R10-11": (CORE.parent.parent, "packages/ui/src/components/readAsTextScan.ts", "      if (!mayReachABudget(text, undefined, previous)) return scanHere(text, previous);\n", "", ["src/components/readAsTextScan.test.ts::starts no worker for a note"], "a worker for every note"),
    "R10-12": (CORE.parent.parent, "packages/ui/src/components/readAsTextScan.ts", "    }, Math.max(SCAN_DEADLINE_MS, 10 * slowest));", "    }, 1e12);", ["src/components/readAsTextScan.test.ts::stops a worker that does not answer"], "a worker that does not answer waited for forever"),
    "R10-13": (CORE.parent.parent, "packages/ui/src/components/readAsTextScan.ts", "    fallBackSaid = true;\n", "", ["src/components/readAsTextScan.test.ts::scans on the editor's thread where the worker fails"], "the fall back said at every scan"),
    "R10-14": (CORE, "src/inlineParseBudget.ts", "on[at] = last = facts[at] & LINE_TOP_BEGINS ? at : last;", "on[at] = last = facts[at] & LINE_BLOCK_START ? at : last;", ["test/block-id-pieces.test.ts::names the list from where the note read whole begins it"], "a piece goes on with the block a reading may begin on, not the one the note begins"),
    "R10-15": (CORE, "src/definitionReach.ts", "open.from = from - 4;", "open.from = from;", ["test/block-id-pieces.test.ts::lists the block where the note read whole does"], "a task item's head asking for a label, its checkbox not reported"),
    "R10-16": (CORE, "src/inlineParseBudget.ts", "    else return at;\n    if (column >= 4) return from;", "    else return from;\n    if (column >= 4) return from;", ["test/block-id-pieces.test.ts::names the block from where the note read whole begins it"], "a block a blank or two in compared at its line's start"),
    "R10-17": (CORE, "src/blockStage.ts", "  pre(\"\", undefined, false);\n", "", ["test/block-stage.test.ts::begins the blocks of the top level where the note read whole begins them"], "a second byte order mark skipped in the block stage's window"),
    "R10-18": (CORE, "scripts/perf/noteJudge.ts", "(kind === \"BLOCKID\" && caret(k) >= 0 && inside(unread, caret(k)))", "false", ["test/note-budget-judged-forms.test.ts::lets an id be missing where its marker stands in a part reported unread"], "the judge's id read where its block begins"),
    "R10-19": (CORE, "scripts/perf/noteJudge.ts", "      if (inside(ranges, from)) return null;", "      if (inside(ranges, from) || inside([...b.unread, ...b.editorUnread], from)) return null;", ["test/note-budget-judged-forms.test.ts::names a node read whole there and missing under the budget"], "the judge's reading view left uncompared over a place only the link reader reports"),
    "R10-20": (CORE, "src/inlineParseBudget.ts", "  const defined = bounded.defined;\n  if (!defined) return null;", "  const defined = bounded.defined;\n  return null;", ["desktop:src/components/readAsTextDecision.test.ts::draws a task item's head and a footnote's call as the note read whole"], "the definitions of blocks read as text not given to the reading view's parser"),
    "R10-21": (CORE, "src/inlineParseBudget.ts", "        !known ? previousBlank", "        known || !known ? previousBlank", ["desktop:src/components/readAsTextDecision.test.ts::draws a task item's head and a footnote's call as the note read whole"], "a definition in a block read as text found by rules of lines, not the parser's blocks"),
    "R10-22": (CORE, "src/inlineParseBudget.ts", "while (end < range.to && text.charCodeAt(end) !== 0x0a && text.charCodeAt(end) !== 0x0d) end++;", "while (end < range.to && text.charCodeAt(end) !== 0x0a) end++;", ["desktop:src/components/readAsTextDecision.test.ts::draws a task item's head and a footnote's call as the note read whole"], "a note of CR lines read as one line for its definitions"),
    "R10-23": (UI, "src/components/readAsTextScan.ts", "    timer = null;\n    if (!restartSaid) {", "    fallBack();\n    return;\n    if (!restartSaid) {", ["src/components/readAsTextScan.test.ts::stops a worker that does not answer within its deadline"], "the editor's thread scans what the worker did not finish in time"),
    "R10-24": (UI, "src/components/readAsTextScan.ts", "    worker?.terminate();\n    worker = undefined;", "    worker?.terminate();\n    worker = null;", ["src/components/readAsTextScan.test.ts::stops a worker that does not answer within its deadline"], "an editor whose worker missed a deadline never has a worker again"),
    "R10-25": (UI, "src/components/readAsTextScan.ts", "    deadline = 2 * wait;", "    deadline = wait;", ["src/components/readAsTextScan.test.ts::hands a scan that waited behind one the worker missed"], "a new worker given no more time than the one that missed"),
    "R10-26": (UI, "src/components/readAsTextScan.ts", "    if (running && running !== newest) running.resolve(null);", "    if (running && running !== newest) running.resolve(scanHere(running.text, running.previous));", ["src/components/readAsTextScan.test.ts::runs only the newest scan on the editor's thread where the worker fails"], "the editor's thread scans every scan asked where the worker fails, not the newest alone"),
    "R10-27": (UI, "src/components/readAsTextScan.ts", "    else next.resolve(without(next.text, next.previous));", "    else next.resolve(scanHere(next.text, next.previous));", ["src/components/readAsTextScan.test.ts::scans nothing on the editor's thread once a worker missed a deadline"], "after a miss, the scan that waited scanned here where no worker can be had"),
    "R10-28": (UI, "src/components/readAsTextScan.ts", "      if (!started()) return without(text, previous);", "      if (!started()) return scanHere(text, previous);", ["src/components/readAsTextScan.test.ts::scans nothing on the editor's thread once a worker missed a deadline"], "after a miss, a scan with no worker scanned here"),
    "R10-29": (UI, "src/components/readAsTextScan.ts", "    if (newest) newest.resolve(without(newest.text, newest.previous));", "    if (newest) newest.resolve(scanHere(newest.text, newest.previous));", ["src/components/readAsTextScan.test.ts::scans nothing on the editor's thread once a worker missed a deadline"], "after a miss, the scan of a new worker that failed scanned here"),
    "R10-30": (UI, "src/components/readAsTextScan.ts", "      worker = undefined;\n      return null;", "      return null;", ["src/components/readAsTextScan.test.ts::scans nothing on the editor's thread once a worker missed a deadline"], "after a miss, a worker that could not be started is never asked for again"),
    "R10-31": (UI, "src/components/readAsTextScan.ts", "    worker = missedOnce ? undefined : null;", "    worker = null;", ["src/components/readAsTextScan.test.ts::scans nothing on the editor's thread once a worker missed a deadline"], "after a miss, a new worker that failed leaves the editor without a worker"),
    "T1": (CORE, "scripts/perf/table-budget.ts", '  const refusal = args.includes("--any-runtime") || args.includes("--margin") ? null : runtimeRefusal(process.versions.node);', "  const refusal = null as string | null; void runtimeRefusal;", ["test/table-budget-runtime.test.ts::is what the gate runs"], "the table budget measured under a runtime it was not calibrated under"),
    "R9-8": (UI, "src/components/readAsText.ts", "          this.take(since ? { ranges: moved(next.ranges, since), unread: moved(next.unread, since) } : next);", "          this.take(next);", ["src/components/readAsTextScan.test.ts"], "a scan from the worker taken without the edits made while it ran"),
    "D4": (CORE, LR, "const at = group[(node.position.start.line - 1) / 2]?.at;", "const at = group[(node.position.start.line + 1) / 2]?.at;", ["test/link-rewrite.test.ts"], "a parsed destination given the place of another"),
}

# The tests of packages/ui run from the desktop app, which holds them.
RUNS_FROM = {CORE: CORE, UI: DESKTOP, CORE.parent.parent: DESKTOP}


def run(mid: str) -> None:
    root, path, old, new, tests, what = M[mid]
    target = root / path
    original = target.read_bytes()
    source = original.decode()
    if source.count(old) != 1:
        print(f"{mid}: PATTERN {source.count(old)} times ({what})", flush=True)
        return
    restore = lambda *_: target.write_bytes(original)
    previous = signal.signal(signal.SIGINT, lambda *_: (restore(), sys.exit(130)))
    previous_term = signal.signal(signal.SIGTERM, lambda *_: (restore(), sys.exit(143)))
    results = []
    try:
        target.write_text(source.replace(old, new))
        for test in tests:
            cwd = RUNS_FROM[root]
            if test.startswith("desktop:") or test.startswith("mobile:"):
                shell, _, test = test.partition(":")
                cwd = DESKTOP if shell == "desktop" else MOBILE
            file, _, name = test.partition("::")
            cmd = ["npx", "vitest", "run", file, "--bail=1"] + (["-t", name] if name else [])
            p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=420)
            out = re.sub(r"\x1b\[[0-9;]*m", "", p.stdout + p.stderr)
            m = re.search(r"Tests\s+(.*)", out)
            results.append(f"{test}: {'RED' if p.returncode else 'green'} ({m.group(1).strip() if m else out[-160:].strip()})")
            if p.returncode:
                break
    except subprocess.TimeoutExpired:
        results.append("TIMEOUT")
    finally:
        restore()
        signal.signal(signal.SIGINT, previous)
        signal.signal(signal.SIGTERM, previous_term)
    same = target.read_bytes() == original
    print(f"{mid}: {' | '.join(results)} | restored={same} | {what}", flush=True)


for mid in sys.argv[1:] or list(M):
    run(mid)
