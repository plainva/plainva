# What every reading of a note over its budget knows

Status: 2026-12-06. A note over the parse budget is read by several readings
(`packages/core/src/inlineParseBudget.ts`, `markdown-parser.ts`): the note's
tree, in which every block read as text is one paragraph of stand-ins; each
piece of such a block, parsed alone (`forEachReadPiece`); the rows of a table
over the table budget, parsed alone under its header (`readRowLinks`); and the
reading view's tree of the text it shows (`boundReaderMarkdown`). For a note
under its budget there is one reading, the note's tree. This page holds the
rule every one of them keeps, so that what each reads it reads as the note
read whole does, and what happens where it cannot know.
`Performance_Notes.md` ("Calibration per shell", "Named limits") has the
numbers.

## Two rules

**Text stays text.** No reading changes the text it reads: no line is
inserted in front of it or behind it, no node is taken out of its tree
afterwards, no place is moved back. A reading reads its text as it is written
and is given nothing of the rest of the note. (The one exception is the lead
of a piece, a blank line or a `---` of its own, read in front of it and
dropped with everything it holds; and the stand-ins of a block read as text,
one character for each of its own, which keep every place where it is.)

**A stand-in changes nothing outside itself.** What decides how the rest of
the note is read never stands in a stretch read as text: the line of a `---`
nothing closes, which sets the whole note's reading, is never read as text, as
a properties block is not, and a fence, an HTML block or a comment stays one
block with all it holds open. The budget's blocks are the parser's own: its
block stage — micromark's document and flow tokenizers without the inline
stage — read in windows (`blockStage.ts`) gives the paragraphs, the tables
with their rows, the fences, the headings, and the lines where a block or a
piece of one may begin. Nothing rebuilds what the parser decides about
containers, lazy lines or the end of a fence or an HTML block. A window ends at
a line nothing the parser holds open crosses, or behind a replay of what is
open there, which the parser's own reading has to confirm before it is used;
`block-stage.test.ts` holds the windows to the note read in one, on random
notes of every block in nested containers and on the forms of the
calibration, and the performance workflow searches on with a new seed each
run, and counts a difference, an early end, an exception or a reading that
reaches the stage's bound of work as a finding. The check is load-bearing: a
replay the windows' own rules let through is used only where the parser's
reading of it agrees. Where it does not, the window the open leaf begins in is
read again, and no cut is tried in that leaf: a leaf whose kind its end decides
(a definition over a paragraph with an underline, a paragraph above a table's
delimiter row) is read whole, as one window grows over it. The stage's bound of
work (`STAGE_WORK`, 64 lines read a line) is a backstop against a loop that
does not move on, not a way of reading: no note `main` reads reaches it. A line
the parser marks lazy begins no block and no piece where a paragraph goes on
across it or where it is indented as code behind its quote markers
(`lazyAsMarked`): the mark changes how the next line is read. A piece begins
only on a line whose own quote markers open every quote the parser holds open
across it: the parser puts a block a lazy line begins into the quote of the
line before (`> a`, then `</pre>`), and read alone that block ran on. A
paragraph the parser begins right behind a line that is not blank — behind a
definition, `-` and the line after it are a paragraph, no empty item — begins
a block or a piece only where its first line read alone begins a paragraph as
well (`paragraphAlone`). The reading view reads with a grammar of its own (GFM
footnotes, no properties block): it takes the blocks the note's budget reads as
text out to its own block edges (`atBlockEdges`, `readerRanges`), so that none
ends inside one of its leaves, and such a block only grows there. Where the budget's reading meets an inner error, the note is
read as text behind its properties block, which is read as the note read whole
reads it: a write of one property never stands on a reading that failed. Where no window holds a line — one over 3.5 times what a
window may hold, about 56 MB of characters on the phone and 224 MB on the
desktop (2 bytes a character, its words and its pipes 800 bytes each, so a
table's header row of some 50 000 to 140 000 cells on the phone, as its cells hold blanks or not) — the rest
of the note from there is one part read as written, not read for links.
Behind every shorter line the reading goes on. The
stage runs only where some budget may read part of a note as text
(`mayReachABudget`, an upper bound from the text alone). Outside the stretches read as text
(and the places of the next rule) the note's tree is the tree of the note read
whole, node for node, by kind, both ends and depth;
`note-budget-trees.test.ts` holds that for notes of every building block
(among them fences indented by one to three blanks with their code from the
margin, fences in items and quotes, HTML of all seven kinds over blank lines)
in every wrapping, with a heavy block first, in the middle or last, at budgets
of 5 to 95 percent; it excuses three things, each for the case it needs (open
places, the edges of text in a container that asks for a label, a list or a
quote cut in two).

**Writing needs proof.** In a note over its budget a place is taken for a link
— by the index, a rename, the conversion of wiki links, any update of links —
only where its reading is the same under every set of defined labels. A place
whose reading may depend on a definition is not read: no link of the index,
nothing written, counted where a rename leaves it. The rule that decides it,
at the text, is the next section.

## What a definition reaches

What the parser makes of brackets depends on the definitions of the whole
note (`[label]: …`, `[^label]: …`): `[foo][bar](x.md)` is a reference and the
text `(x.md)` where `bar` is defined, a link to `x.md` where not. A part read
alone does not see the definitions outside it. So each reading asks of its
places whether a definition could change them (`definitionReach.ts`):

1. A reading is exact where the note holds no `]:` outside the text it parses
   (a definition ends its label with `]:`): the note's tree where no stretch
   read as written holds one, a piece or a row where the note holds none
   outside it. Every other reading is open.
2. In an open reading each paragraph, heading and table cell is read from the
   left. Code spans, HTML, autolinks and wiki links are read as a whole by the
   tokenizer before any bracket, and so is a backslash with what it escapes:
   nothing in them counts. Every other `[` opens a bracket.
3. A `]` that ends the text of an inline link the reading made — its opener
   the bracket open last, a `(` behind it, the text not beginning with `^` — is
   read alike under every definition (the destination is read as written) and
   closes that bracket. A `]` with no bracket open is text.
4. Every other `]` asks the parser whether a label is defined. Where it closes
   the only bracket open, is not followed by `[`, and is not a `[^…]` followed
   by `(`, what it changes is the bracket itself: a reference or text, and with
   it what stands inside. That stretch is open, and the reading goes on behind
   it as under every other definition. So is it for `[text][label]` and
   `[text][]` with a label of plain characters behind which no `(` or `[`
   follows.
5. Any other such `]` — behind another bracket still open, or one that may
   take the brackets behind it for its label — may change all that follows:
   the container is open from its first bracket still open to its end.
6. In a container that asks the parser anything, a tag is read only where its
   reading is the same under every set of definitions: in text whose
   characters are the note's own up to the tag's end, behind a blank, outside
   what is open, no `_` of its name able to open or close emphasis with
   another `_` of its container (`#to_do` is read, `#_a` before a `_` is
   not), and ending where the note's name ends. A backslash escape or a
   character reference counts as the character it stands for. What the parser
   makes a reference of moves the edges of the text around it (`[a]#tag` is a
   tag beside a reference, none beside text), and emphasis pairs otherwise
   across it (`#a_b_`). Every tag not read so is reported where it stands
   (`DefinitionReach.unfixed`), never missing without a word (round ten).
7. Where an open stretch begins a task item's first paragraph, it begins at
   the item's checkbox: the parser begins that paragraph at the checkbox where
   a reference stands right behind it, and four characters later where text
   does, so an id on a line of its own behind the item names a block whose
   start a definition decides (round ten, F-4).

What is open is not read for links (`NoteLinks.unread`): the index lists no
link and no tag there, a rename writes nothing there and counts each
link-shaped target there that its resolver leads to the renamed note (`unreadLinksTo`),
and the conversion of wiki links converts nothing there. A note without a `]:` is read
exactly; so is every reading of a note whose definitions all stand in its
formatted text, for its tree. `definitionReach.test.ts` checks the rule
itself: paragraphs full of brackets, read whole under many sets of defined
labels (none, all, footnotes, `[ ^a]`), every link and every tag the rule calls
fixed read alike in all of them.

## Table A — what a block needs from outside it

A block read alone reads as in the note when it knows these facts of the rest
of the note.

| Fact from outside | Where it may stand | The note's tree (formatted blocks) | Each piece | A row of a table over its budget | The reading view's tree | Text not read (`unread`) |
|---|---|---|---|---|---|---|
| Link reference definitions `[label]: dest` and footnote definitions `[^label]: …` | anywhere in the note, also in a quote, a list item, a footnote | its own; where the note holds a `]:` in a stretch read as text, its places a definition may change are not read (the rule above) | its own; where the note holds a `]:` outside it, as the note's tree | as a piece | its own, and the labels the definitions of the blocks it reads as text define, entered in the parser before it reads the text (`boundMarkdownInRanges`, `definitions`; `boundedDefinitionsSyntax`; since round ten of the review, before that given behind the text, where a note's last open block took them): a call or a reference outside such a block reads as in the note read whole. Where a definition begins, the parser's reading of the note's blocks says (`readNoteBlocks`): a link reference's at the start of a paragraph's content or behind another one there, a footnote's where no leaf holds the line's start, neither in an HTML block or in code; lines end as the parser ends them (CR included). Behind where the block reading ended, rules of lines stand in. The reading view only shows, nothing is written or listed from it | none: no reading |
| Whether the note begins with a `---` nothing closes | the note's first line | the parser reads no blocks within blocks anywhere; the `---` line is never read as text (`noteBudgetRanges`), so the tree keeps that reading | read behind a `---` of its own, with the properties block's reading (`pieceLead`): the same mode; the note has no line that would close it | the same | the reading view reads no properties block, and opens blocks within blocks there | — |
| Whether a block continues the one before | the line before it: an indented block, or one behind a line indented by four blanks or more | — | the block is cut only where the note itself begins a block; such a block stays with the one before it, in the budget's choice (`noteBudgetRanges`) as in its pieces | — | — | — |

A heading whose text holds a reference reads it as written where the heading
or the definition stands in a part read as text: the outline, a search hit and
the heading's anchor show `[[[A]]][bar] heading` where the note read whole
shows `[[A]]bar heading`, and a heading in a block read as text, its piece read
without the definition outside it, shows `[Use][bar] inner heading` for `Use
inner heading`. Nothing is written from it.

## Table B — a part not read, by why

A part is not read where no reading reads it for its facts
(`ReadAsTextParts.unread`), or where a definition the reading does not see may
change it (the rule above). What is read in pieces otherwise is not in this
table: its links, tags, tasks, headings, block ids and its rename are the note
read whole's. Nothing is read only up to a limit: every block read as text is
read in pieces, the whole note.

| Why | From what size | Index (links) | Tags | Tasks | Headings, block ids | Rename | What the user sees | What helps |
|---|---|---|---|---|---|---|---|---|
| A paragraph over the inline budget, as on `main` | 5 478 characters at the least (`SMALLEST_UNREAD_CHARS`: a paragraph of `]`); prose from about 0.9 MB | none of it | outside a block read as text from the note's tree, inside one from its piece's tree, each once; the tag rule over raw characters is not used | found: the line scan (`taskScan.ts`) reads no tree | none of it | leaves its links; counts each link-shaped target that its resolver leads to the renamed note, with the links it could not rewrite (`unreadLinksTo`) | the strip "Part of this note is shown as text, and its links are not read." (warning) and its ⓘ; after a rename the warning "Renamed — but links could not be checked and updated" | blank lines in it, or the note split into smaller notes |
| A unit of a block read as text heavier than a piece may weigh (`PIECE_SHARE`, half the note's budget) that cannot be cut: no list at its outermost level, or one item only (a quote of one paragraph, a list under one item, one paragraph) | over the note's budget, so on the phone from 41 KB (dense tables) to 2.4 MB, on the desktop four times that | none of it | none: no tag rather than a wrong one (the tag rule over raw characters read `#include` in code as a tag) | found: the line scan | none of it | as above | as above | blank lines in it (in a quote a line `>` as well), or the note split into smaller notes |
| Behind an unclosed `---` in the first line | as either above: in this mode a list is no list, so a unit is not cut at its items | — | — | — | — | — | — | the same; or the `---` closed |
| A table over the table budget whose rows hold more links than its reading can keep | rows read alone hold what each finds to the note's end: each Markdown link, address or mail address of a row weighs 250 beyond the row read as text, a wiki link 100 (`NOTE_ROW_FACT_WEIGHT`, `NOTE_ROW_WIKI_WEIGHT`); on the phone a table of rows with three Markdown links from about 21 000 rows | none of it | none | found: the line scan | none of it | as above | as above | the table split into smaller notes |
| Where a definition the reading does not see may change the brackets (the rule above) | a note over its budget with a `]:` outside the part — a definition, a footnote, or the characters `]:` anywhere, in code too | none from the first bracket that asks for a label, to the end of its paragraph (or of the bracket alone, rule 4) | only those that read alike (rule 6: a `_` that may open or close emphasis where another `_` stands in its paragraph, a place not found through escapes and character references); every other one is reported as not read (`DefinitionReach.unfixed`) | found: the line scan | as its reading gives them: a heading's text with a reference reads it as written (outline, search, anchor) | as above | the ⓘ of the strip names `]:` and what it costs | the note split into smaller notes, or no `]:` outside the part |

A rename plans from the backlinks, which hold no link of a part not read. So
it also reads the notes the backlinks do not name that the index knows to have
such a part (`notesThatMayNameUnread`, the table `note_unread`: a row per note
with the hash of the text it was read from, the reading and the budget); until
that table holds a counting row for every note of at least
`SMALLEST_UNREAD_CHARS` characters (a file's size in bytes is never less) —
an index from before it, a note an older build saved, the other shell's
budget —, every such note. No search narrows them, since a link may write its
target in ways no phrase of the name finds (`Note%20\(1\).md`, an entity,
`%4eame`). A note under its budget has no such part, and one in which no
link-shaped target anywhere leads to the renamed note has none that does: for
these the scan is all (no parse). In the others, and in the notes the rename
rewrites, it counts every link-shaped target in a part not read
(`linkShapedTargets`: a wiki link or an embed, a destination behind `](` or a
definition's `[label]:` — a footnote's gives none —, across the markers of a
line's start), each read as the index reads a link's target — the destination
as the parser reads it: as written where it holds no escape, entity or angle
bracket, else by a parse of the destinations alone, two hundred at a time,
then `markdownLinkTarget` — and asked of the rename's own resolver, the one
that chose the links it rewrites (`unreadLinksTo`); it writes nothing there.
The name in prose counts nothing. `renameOracle.test.ts` draws link forms at
random from the name, keeps those the index of a small note resolves to the
old note, and writes each into a part read, not read, across two quote lines
and open, with and without a link read beside it: each is rewritten or
reported. No new index format: the cost is the reading of the large notes.

Both shells read alike but by their own budget (the desktop four times the
phone's): a unit heavy enough to be not read on the phone may be read on the
desktop. That is the parity catalog's decision `note-read-formatted-up-to`.
