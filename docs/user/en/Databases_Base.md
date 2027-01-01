# Databases (.base)

Last reviewed: 2026-12-29

With `.base` files you turn notes into databases: tables, boards, calendars — with filters, typed properties and relations between databases. The concept resembles Notion databases, with one decisive difference: **the data does not live in the database, it lives in your notes.**

> **Tip:** If you create a new vault from the **PARA**, **GTD**, **Zettelkasten** or **Journal** template (see [Getting Started](Getting_Started.md)), matching databases are already set up and linked together — a good starting point for seeing how everything fits together.

## The core concept

A `.base` file stores only the *view* of your notes: which sources (folders, tags), which views, which filters and columns. The actual values live in the frontmatter of the individual Markdown notes — every table row *is* a note.

Concretely, that means:

- Edit a cell in the table and Plainva writes the value into the note's frontmatter.
- Delete the `.base` file and you only lose the view — all data stays in the notes.
- The same notes can appear in any number of databases at once.

The file format is compatible with Obsidian's Bases format (details at the end of this page).

## Creating a database

- **File tree**: right-click → **New database (.base)** — or via the sidebar's **New** button (**New database (.base)**).
- The **New database** wizard asks two things: the **Data source** (at least one **Folder** or one **Tag**; combining them narrows the result — a live counter shows how many notes match) and the columns (properties found in the matching notes, ready to adopt). Then **Create database**.
- **Inside a note**: slash command **Embed database** (show an existing `.base` inline) or **Create inline database** (create a new `.base` in the folder and embed it).

Every database can carry its own icon with a **Database icon color** — visible in the file tree, tabs and header.

A database can also serve as the vault's **Standard task database** (Settings → **Notes & filing**): the [Tasks view](Tasks.md) then shows its entries as an own section and can move checkboxes from notes into it.

## Views

A database can have any number of views; each has a **View type**:

| View | What for |
|---|---|
| **Table** | Classic grid, sortable, with inline editing and optional sub-items |
| **List** | One block per entry: the title, below it every shown column with its label and value, wrapping, on the computer and on the phone. On the phone the file properties, such as size and modified date, are still missing. |
| **Gallery** | Cards with an optional **Cover image** |
| **Board** | Kanban columns grouped by a property (**Group by**) — dragging cards between columns changes the value; dragging a **column header** reorders the columns |
| **Calendar** | Entries by **Date field** in **Month**, **Week** or **Day**, draggable |
| **Timeline** | Time axis with **Start date** and optional **End date** |
| **Pinboard** | Google-Keep-style board of sticky notes — cards show the rendered note content (own section below) |

**Add view** creates more; **View options** offers **Rename**, **Duplicate**, **Delete** and drag-reordering. Plainva remembers the last active view per file. Calendar and Timeline need a date field (**Date only** or **Date & time** as the **Format**); entries display the fields enabled under **Properties**.

## Configure: tabs for view, columns, filter, sort, data source

The **Configure** button (top right) opens the panel **beside** the running view, so every change shows up immediately in the table or board. **Tabs** at the top pick one area — only one is shown at a time, instead of a long list. A small marker tells you whether each area affects **This view** or the **Whole database**:

- **View** — the **view type** as an icon tile picker (Table, List, Card, Board, Gallery, Calendar, Timeline, Pinboard) together with its type-specific options: board grouping and column color, the date field for calendar/timeline, the gallery cover image, sub-items, date format. These pickers offer only properties of the **matching type**: the **date field** only date properties, **Group by** only select/status/multiselect/relation properties, the **cover image** only text/URL properties. For the **Graph** view type the **Properties** tab is disabled — the graph shows no columns (color/size/edges are set in its own toolbar).
- **Columns** — the view's properties, split into **Visible** and **Hidden**. Click the eye to show or hide a column; drag the grip to reorder. Each row shows a field-type badge, the gear opens the column editor, **New property** adds one.
- **Filter** — each rule shows as a readable **chip sentence** (e.g. "Status is not Done"); click it to expand the editor (property, operator, value). Operators adapt to the field type: **is** / **is not** / **contains** / **does not contain** / **is empty** / **is not empty**, for numbers **greater than** / **less than** / **at least** / **at most**, for dates **after** / **before** / **from** / **until**. The **Logic** at the top decides whether **All** conditions (AND) or **Any** (OR) must match. **Add group** builds Notion-style filter groups: a box with its own AND/OR logic inside the main logic. Deeply nested filters from Obsidian appear as **Complex filter (not editable)** — they are kept and applied. Filters are saved **per view**; everything lives in the `.base` file, not in a separate store.
- **Sort** — multiple sort rules (**Ascending**/**Descending**); change their priority by dragging.
- **Data source** — the database's folder and tag sources (the **Root folder** can be selected too). No source = all files. This applies to the whole database, not just the active view.

On the phone, **Configure** opens the same areas as a list; tapping one enters that detail area and the back arrow leaves it.

## Properties and field types

Clicking a column header opens the property editor (**Property: X**):

- **Name** — renaming affects the notes: on save, the property is renamed in the frontmatter of every matching note (with confirmation and a progress indicator). Plainva asks every note first: if one cannot take the new name — it already has a property of that name, or the block at its top cannot be read as properties — nothing is renamed, and a message names those notes.
- **Field type** — Text, Number, Rating, Checkbox, Date, Date & time, List, Tags, Select, Status, Multi-select, URL, Email, Phone, Relation (the same grouped type menu as in the notes' **Properties** panel). A URL, email or phone property opens only web, mail and phone links ([Notes & Markdown](Notes_and_Markdown.md), “Links out of the app”). Switching a column between **Date** and **Date & time** rewrites the values in the notes: a day gets 12:00, and before times are dropped, Plainva asks — in the column editor, in the **Format** of a calendar or timeline view, and on the phone.
  A **Rating** is a number drawn as dots (five unless the column says otherwise). The file holds `mood: 4` — a plain number that Obsidian and any spreadsheet read too; sorting and filtering work as they do for a number. You press the dot that should count; pressing the current value clears it again.
- **Day from the file name** (`file.day`) — calendars and timelines can place daily notes by their **file name**, without the date also sitting in the frontmatter. The field appears in the date-field picker as soon as the vault names daily notes (folder and format under **Settings → Your vault → Daily notes & journal**); it is computed from the name, stands in no note, and cannot be edited — so a card placed this way cannot be dragged to another day either (that would rename the file). Obsidian does not know this field: a view that uses it stays empty there. That is the price of not keeping the date twice.
- **Options** (for Select/Status/Multi-select) — fixed values with a **Color** and, for **Status**, a **Group**/stage (e.g. to-do → in progress → done); reorder by dragging. When you open the column editor, the option list is pre-filled with the values already used in the database, so you can give each one a colour without retyping it first.
- **Delete property** — removes column, schema, filters and sort rules from the database. The checkbox **Also remove it from the notes' frontmatter** (on by default) additionally cleans up the source notes. A note that cannot be changed keeps the property; one message counts the notes changed and the notes that failed. A note that is no longer there by the time its turn comes counts as skipped, not as failed — for a rename too.

Behavioral notes:

- If a property is missing in some notes, Plainva offers to **add it (empty) to N source files**. On the phone the property's sheet shows the same under **Missing values**. Under **Configure**, the date field of a calendar or timeline and the grouping of a board offer **Create new field**: Plainva creates the property and writes it (empty) into the shown notes.
- For **Select**, **Status**, **Multi-select**, **List** and **Tags**, a comma in a value separates multiple entries; in the **Text** type a comma stays plain text.
- The OKF system fields `type` and `okf_version` are protected here as well: name, field type and delete are locked, and `okf_version` cells are read-only (background: [OKF](OKF.md)).

## Relations

Relations link notes to each other — like in Notion, but stored as perfectly normal `[[wiki links]]` in the frontmatter (visible in Obsidian as clickable property links).

- **Creating**: add a property of field type **Relation**. Optionally pick a **Target database (.base)** — the picker then only suggests notes from that database (empty = **Any note**; **This database** enables self-relations). The **Cardinality** limits to **Exactly 1** or allows **No limit**.
- **Setting values**: the picker searches notes, excludes the current entry, and can create a target on the fly via **Create new note**. A chip saying "Linked note does not exist" marks a broken link (target deleted/renamed outside Plainva).
- **Opening a linked note**: a click on a chip opens its note; a click beside the chips opens the picker. On the phone a tap does the same, in the table and on a card. A value in a column of type email or phone opens with one click or tap as well, and so does a URL; on the computer a URL needs to start with `http://` or `https://`.
- **Reverse relation**: the option **Show on "X"** creates a computed column in the target database showing the links in reverse — it is directly editable (edits write into the linking notes). Deleting the relation removes its reverse column too. On the phone a tap beside the chips of such a cell opens the picker over the notes of the linking database; a pick writes the link into that note.
- **Sub-items**: for self-relations you can **Enable sub-items** — entries with a parent relation appear collapsible under their parent entry in the table (cycles are handled; switched off, the list stays flat and the values are kept).
- **Board by relation**: boards can group by a relation; dragging cards between columns rewrites the link.
- **Filtering on relations**: contains / does not contain / is empty / is not empty, with a note picker.
- Backlinks count too: frontmatter links appear in the **Backlinks** panel, and file renames automatically update relation links.

## Rollups

A **rollup** computes a value from the notes a link points at — "how many of this project's tasks are still open", "how much effort is in it altogether", "when is the last one due".

- **Creating one**: a new property of field type **Rollup**. You pick three things: the **link** to compute through (a relation or a reverse relation of this database), the **property** of the linked notes, and the **calculation**. **Count where** and **Percent where** add a **condition** — with the same operators the filters use.
- **Calculations**: count · count where · percent where · sum · average · median · smallest and largest value · earliest and latest date · checked and unchecked · with and without a value · distinct values.
- **Preview**: while you configure it, the editor shows the values this would produce for the first entries. They run down the same path as the finished column, so the preview cannot show anything other than what the table will.
- **The value is never stored.** It is computed each time it is shown — like the reverse relation. No note carries "12 open tasks", so no sync can drag a stale number along and no device can claim a different one. The cell is therefore **not editable**: what you want to change, you change in the linked notes.
- **Nothing to measure is not zero**: a sum without a single numeric value stays empty instead of claiming 0. **Count**, in contrast, counts notes — a project without tasks honestly has 0.
- **In Obsidian** the column stays empty: Obsidian does not know the rollup and shows the database as a table without those values. The file stays valid, nothing is lost.
- **Limit**: a rollup does not compute over another rollup. If the chosen link points at a computed column, the new column stays empty.

## Summary

A table column can carry a line underneath that sums it up — the **Sum** of an effort, the **Earliest** date, how many rows have a value at all.

- **Configure → Properties → Summary**: Each visible property keeps its name above the control. Choose a summary below it; No summary removes it. This works on desktop and mobile. Custom formulas keep their name and remain unchanged in the file; Plainva does not calculate them.
- **Calculations**: Average · Min · Max · Sum · Range · Median · Std dev · Earliest · Latest · Checked · Unchecked · Empty · Filled · Unique.
- **The footer computes over the rows the view shows** — not over the whole vault. A filter therefore changes the number underneath as well.
- **Nothing to measure is not zero**: a column without a single usable value leaves its footer blank rather than claiming 0. A column without a footer of its own stays blank and never borrows its neighbour's number.
- **Visible in Obsidian**: column footers are Obsidian's own feature, not a Plainva addition. What you set here you see there — and the other way round. Custom formula expressions written in Obsidian survive in the file; Plainva simply shows no value for them.

## Project planning: milestones, dependencies, effort

The timeline view turns a database into a plan. Four things carry that, and all of them live in the notes rather than in the `.base`:

- **A milestone** is an entry with a date and **no end**. The timeline draws it as a diamond instead of a bar — a moment, not a period. There is nothing to switch on: leave the end property empty.
- **Dependencies** say "this cannot start until that is finished". The property is `blockedBy`, and its shape follows **RFC 9253** — the same vocabulary the TaskNotes plugin already writes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"
    reltype: FINISHTOSTART
    gap: P1D
```

  Only **one** direction is stored: a stored pair is two facts that can disagree. Only `FINISHTOSTART` is evaluated and drawn; other types survive in the file untouched. A cycle is refused as you write it, naming the path it would close.
- **A conflict is reported, never corrected.** If a task starts before the one it waits for has finished, the arrow turns red and stays red. The dates are your statement — Plainva only says that two of them disagree.
- **Effort** is a plain number of minutes in a property of your choosing (the **Project** template calls it `effort`). A column footer sums it; a rollup adds it up across a project's tasks.
- **Actual time** is *not* stored. It is read from the calendar entries a task was blocked into, so it stays correct when you move or resize the appointment. Without a calendar account the column shows a dash rather than a zero — "not measured" and "measured, and it was none" are different statements.

## Where does this note belong? (database context)

When you open a database entry directly — from the file tree, from search or through a `[[link]]` — Plainva now tells you what it is part of:

- Above the note sits a **context line**: the databases the note belongs to as clickable chips (a click opens the database), followed by the path `parent entry / this note` when the database uses sub-items. If the note belongs to **several** databases, all of them appear — the line wraps rather than dropping one.
- In the right sidebar, the **Databases** section shows what only the database knows about the note. Each database it belongs to gets one line with its name and view — a click opens it — and the position in the view (**12 / 34**) with arrows to the previous and next entry. Below that stand the fields the database **computes** for this note and that are in no file: rollups, reverse relations, and facts about the file such as the time it was last changed. Columns the note carries itself are not repeated: one line names them (**Under Properties: …**), and they are edited once, in the **Properties** section. A note that belongs to several databases gets one block per database. Below follow the **parent entry**, the **sub-items** (collapsible) and the entries **linked** through relations — each one clickable. On the phone the same stands in the **Databases** tab of the note's context sheet.
- The position only appears when the note actually **is** in the view: belonging to a database deliberately does not depend on a view's filters, so the two can legitimately differ.
- The **Properties** section is where those values live: every field of the note's frontmatter as one row, editable in place.
- If a note belongs to no database, neither the line nor the section appears. None of this is written into the note: the context is recomputed from your `.base` files and links every time you open it, and the note itself stays plain Markdown.

## Creating new entries

The **Entry** button at the top left (formerly **New**; clearly separate from the sidebar's global **New**) creates a new item:

- The file name follows the pattern `{database name}_{running number}` (spaces become `_`); the note starts with a matching heading and inherits the database's tag sources and simple filter values so it appears in the view immediately. The peek window then opens for filling in.
- **Storage folder**: new items always land in a designated folder. If the database has no folder source, a dialog walks you through creating one once; with several folder sources you pick once. Change it anytime via the arrow menu on the button → **Change storage folder…**.
- **Templates**: the arrow menu (**Templates and storage folder**) lists the templates from your vault's template folder — use one once, star it via **Set as default** (then every click on **Entry** uses it for this database), or **Create new template** (a new template starts with a `# {{title}}` heading, so entries created from it inherit their file name as the H1). The same menu also offers **Open templates folder**, which reveals the template folder in the file tree — templates are ordinary notes you can edit, rename or delete there. Without a default template, an **Entry** starts from the template that **Templates per folder** names for its storage folder or **Templates per note type** for its type — like every new note, on the desktop and on the phone.
- **Templates per database**: templates can be assigned to databases. By default the arrow menu only shows the templates assigned to this database (plus its default template); everything else is reachable via **Show all templates (n)**. Assign right there — the database icon on each row reads **Assign to this database** or **Remove assignment to this database** — or on the template itself: the editor's ⋮ menu offers **Target databases…**, a dialog with a search field where you assign the template to any number of databases. A template created from a database via **Create new template** starts assigned to it. The assignment is stored as a `plainva.templateFor` list in the template's frontmatter (see the [file format reference](File_Format_Reference.md)); it is never copied into entries created from the template, and when a `.base` is renamed or moved, or its folder is renamed or moved, the assignments go along — on the computer and on the phone. The **Insert template** slash command deliberately stays unfiltered — it inserts text into an existing note and has no database context.
- **Task lists**: If the database is a task database and you have connected a calendar/tasks account, **Configure → Data source** shows the row **Also create new tasks in**. Pick a list there and every task created in Plainva is also created in that list at the provider — from **+ New task**, from a promoted checkbox and from a mail captured as a task alike; without a choice it stays a note, exactly as before. The choice belongs to the database (stored as `plainva.taskList`, see the [file format reference](File_Format_Reference.md)), not to the individual task, and the row only appears when an account actually offers a task list. If the chosen list later disappears (account removed, list deleted), Plainva does not create the task somewhere else — it treats the database as if nothing had been chosen. The new task remembers which provider task belongs to it; without that note the next sync would create a second note for the same task. If the provider call fails, the note stays and Plainva says so — the note is the deliverable, the provider task the addition.
- **Template placeholders**: templates interpolate `{{title}}`, `{{date}}` and `{{time}}`. When you *insert* a template into a note (the **Insert template** slash command / `Mod+Alt+T`), two more are resolved: `{{cursor}}` marks where the cursor lands after inserting, and `{{prompt:Label}}` asks you for a value (labelled *Label*) and inserts your answer. Creating a *new* note from a template now behaves the same way: Plainva asks for every `{{prompt:…}}` value at once and places the caret at `{{cursor}}` as the note opens. Only background paths (task sync, mail capture) are never asked — there the answers stay empty. The full placeholder list is in [Notes and Markdown](Notes_and_Markdown.md).
- **Rename, duplicate, delete**: right-click an entry in any view (table, list, cards, board, calendar, timeline) for **Open**, **Open in split**, **Rename…**, **Duplicate** and **Delete…** — deleting runs through the usual cascade dialog. The peek window carries the same actions in its ⋮ menu, and a double-click on its title renames too. When the heading still mirrors the file name (the state a fresh `{database name}_{number}` entry is in), renaming carries it along; a heading you wrote yourself is never touched.

## Pinboard (sticky notes like Google Keep)

The **Pinboard** view type shows the database's notes as cards with their rendered content — a board full of sticky notes. Cards render text, lists and clickable checkboxes (a click ticks the task right in the note), images and formatting; tables, formulas and embeds appear as subtle placeholders. Clicking a card opens the note in the preview window.

- **New entry**: On a pinboard, **Entry** opens the **New entry** window: a title field and the full editor in the live view — the same editor as in every note, with completion, pasted images and slash commands. The note is created in the database's storage folder as soon as the window opens (with a timestamp as its name). **Save** or Ctrl/Cmd+Enter keeps it: the title becomes the file name and the first heading; without a title the timestamp name stays. Closing (X or Esc) keeps everything you wrote — an empty window leaves nothing behind. **Discard** asks first and moves a note with content to the trash. The entry takes over the pinboard's active labels and the view's filter values; under **Inherited** you remove single ones before saving. If the database has a default template, it fills the text (its questions come first). The empty state of an empty pinboard and a pinboard embedded in a note open the same window.
- **Pinning**: The pin button (top right when hovering a card) lifts a card into the **Pinned** section.
- **Arranging**: Drag cards to reorder them; the order lives in the `.base` file and syncs along. Cards not arranged yet (freshly captured or created externally) appear on top, newest first. If a sort rule is set under **Configure**, it wins — dragging is disabled then.
- **Labels**: The chip bar above the board filters the cards — by tags by default, switchable to a multi-select property (**Configure** → **Label source**). Multiple chips filter AND-combined; the selection is ephemeral and never written to the file. Edit a card's labels via **Labels** in the card's context menu.
- **Color**: The context menu tints the card. The color is the note's header color (`plainva.header_color`) — it applies everywhere the note appears, including the editor header.
- **Properties**: the properties ticked under **Configure** → **Properties** render as compact lines at the bottom of each card — dates follow the view's date format, empty values are skipped.
- **Mobile**: On the phone, tap opens the note, long-press shows the actions (pin, labels, color, delete), dragging after a long press reorders. **Entry** (＋) opens the **New entry** page with title, editor and formatting bar — the same note as on the desktop; **Done** saves, going back keeps what you wrote. The phone shows a database embedded in a note as rows that lead to the database; a new entry is made there. Tip: point the database at your inbox folder (**Settings** → **Folders**) and the ＋ quick notes as well as texts shared from other apps land straight on the board.

Note for synced vaults: if two devices arrange the board at the same time, a `.CONFLICT` copy of the `.base` file can appear — only the arrangement is affected, never the notes' content; delete or merge the copy.

## Everyday usage

- **Inline editing**: a single click into a cell (or onto a card value) makes it editable — in every view. A text value opens in a field that grows and wraps with its text, so a long value stays fully readable while you change it. It remains one value: **Enter** saves, and a pasted line break becomes a space.
- **Opening**: clicking an entry title opens the note in the peek window — a free-floating window you can drag by its title bar and resize from the corner. It keeps its own **Back**/**Forward** history for the notes you open inside it, has a toggle that reveals a **Properties** column for the shown note, and offers **Open as tab** and **Open in split**. `Ctrl`+click opens directly in the split; alternatively drag a card onto the drop zone **Drop here: open in split**. The properties column can be dragged wider or narrower at its left edge (232 px at least); below 280 px it puts the label above the value, as the right sidebar does.
- **Dragging**: while dragging cards (Board, Calendar, Timeline) a ghost card follows the pointer. On a **Board** you can also drag a **column header** to reorder the columns — for **Select**/**Status** boards this reorders the property's options (so the dropdowns everywhere follow); relation and free-text boards remember the order per view.
- **Column widths**: in the table, drag the right edge of a column head to make the column wider or narrower; Escape cancels the drag. The width is saved in the view. Columns without a width keep sizing by their content, a table wider than the window scrolls sideways, and in a column with a width a long value wraps onto more lines. A column never gets narrower than its head's buttons, the marks of a **Rating**, which you press right in the cell, or the arrow of the first column with **Sub-items**. While you edit one of its cells, or while a cell shows a **Suggested value** or its **Comments**, the column widens for them, and the saved width stays the one you chose. The phone shows saved widths too, exactly as saved and down to 60 px, since its column heads have no buttons; there you set a width by tapping a column's head: under **Width in this view** pick **Automatic**, **Narrow · 80**, **Medium · 140** or **Wide · 220**. A width that is none of these, for example one dragged on the desktop, shows as its own marked chip, such as **Custom · 173 px**, until you pick a step; **Automatic** removes the width.
- **Board colour**: in a board's **View** settings, **Column colour** lets a column take its group's colour — either **Whole list** (the whole column is tinted) or **Chip only** (just the header chip, the default). It applies to Select/Status/Multi-select groups.
- **Card colour**: a board card is tinted with the note's own colour — **Color** in the card's menu sets it; it is the same colour the note's header and its pinboard card show. **Card colour by** in the **View** settings tints the remaining cards with the option colour of a Select/Status/Multi-select property; a note's own colour takes precedence.
- **Checklist on the card**: a card whose note holds `- [ ]` lines shows a progress bar with the count; click it to unfold the lines, tick them off right there, or add a sub-task in the field below (it lands after the last checkbox of the note). The count is also the **Checklist** column, available in every view under **Properties**.
- **Swimlanes**: under **View** (on the phone: **Configure**), **Swimlanes by** adds a second axis — one row per value of another select, status or relation property (priority, assignee …), with the same columns in every row. Dropping a card on a cell writes both the column's and the lane's property; the chevron folds a lane away, and Plainva remembers that per file. On the phone the lanes stack, and the lane chip on a card moves it to another lane.
- **WIP limit**: click the count in a column header and enter the most cards the column should hold — the header then reads `6/5` in the warning colour once the column exceeds it. The **View** settings (on the phone: **Configure**) list the limits of all columns; empty means no limit.
- **Embedding**: databases can be embedded in notes (slash command **Embed database** or `@` → **Databases**) and used there with full functionality.
- **Automatic scope inside a related element**: when you embed a database inside a single element of a *related* database, it is automatically filtered to that element — embed the task database inside a project note and you only see that project's tasks. This works in both directions (embed the "many" side to see the rows that point at the host element, or the "one" side to see what the host points at) and for self-referential databases with a parent/sub-items hierarchy (embedding the database inside an element shows that element's sub-items, nested). A small **Filter** chip in the embedded header shows what it is scoped to; use it to switch the relation or choose **Show all**. The scope is never written into the `.base` file, so the same database shows the right rows in every element it is embedded in.
- **New entries inherit the link**: creating an entry with **Entry** inside such a scoped embed automatically links it to the host element (a task you create in a project's embedded task list belongs to that project right away). For the reverse direction the host is linked to the new entry instead; an already assigned single-value relation is left untouched.
- **Explicit "This note" filter (like Notion's "this page")**: instead of relying on the automatic scope, you can make it explicit and permanent. In **Configure → Filter**, add a rule on a relation property and pick the value **This note**. The database is then scoped to whichever note it is embedded in — ideal for **templates**: embed the task database in a project template, and every project created from it shows its own tasks. It works for any wiki-link property, not only detected relations, and an explicit **This note** filter takes precedence over the automatic scope. This filter lives only in Plainva (it is not written into the `.base` as a normal filter), so both Obsidian and a standalone open show all rows.
- **Comments on a cell**: when a property carries remarks, its cell shows a small dot with the number of open threads — in **Table**, **Board** and **Gallery**. A comment hangs on the **note and its property key**, not on the `.base`: the same remark therefore appears in every database that shows the note, and in the note's own **Properties** panel. **Comment on this property** in the cell menu starts a new thread. Renaming a column carries the comments along; if the property is deleted, the card stays readable and names the value it recorded. More on this under [Security & Sharing](Security_and_Sharing.md).
- **Suggested values**: when the AI assistant proposes a value for a property of an entry, the cell of that entry shows it tinted, with a small sparkle — beside what the cell says now, if it says something. Click the value and choose **Accept**, **Decline** or **Show in the note**; on the phone, tap the cell — its sheet opens with the suggestion on top. A line above the rows says how many values are suggested in this view; **Apply all** and **Decline all** decide them at once. A suggested value is a suggestion on its note like any other: nothing is written before you accept, each value is decided on its own, and one that no longer fits what the entry says stays at its note. **Calendar**, **Timeline**, **Pinboard** and **Graph** show entries rather than cells and therefore no suggested values. More under [AI Assistant (Beta)](AI_Assistant.md) and [Comments & Suggestions](Comments_and_Suggestions.md).
- **Filling a column with AI**: with the AI assistant switched on, the head of a column shows a sparkle next to its settings when you point at it — **Fill “…” with AI…**. The same button stands in the column's row under **Configure → Properties**; on the phone it is at the foot of the sheet a tap on a cell opens, and in the property's own sheet. First a dialog says what a run would do: how many entries have no value in this column — a run takes the first 25 — and which model is asked. **Suggest values** starts it. The assistant reads the note of each of these entries on its own, one note per request and nothing of another, and suggests a value only from what that note says; where the note does not say it, the entry stays empty. A line above the entries shows how far the run is, and **Stop** ends it — what was suggested until then stays. The values arrive as suggested values in their cells (see above): nothing is written before you accept. An entry that already carries a suggested value for the column is left out of the next run. A column with choices only gets one of its choices; computed columns, relations and the properties Plainva keeps for itself cannot be filled. Notes that your privacy rules keep from the chosen model are not read; the closing message counts them. Not in an encrypted workspace.
- **A filter in words**: under **Configure → Filter**, the field on top takes a sentence — “open offers over 5000” — and **Suggest** turns it into filter rules. They are shown first, with the number of entries they would leave: **Apply** adds them to the view's filters, where you change them like any other rule; **Discard** throws them away. Only the database's columns go to the model for this — their names, kinds and choices — together with your sentence; no entry and no note.

## Several entries at once

Sometimes a change is not about one entry but about twelve.

**Comments on a property**: when a cell carries a small speech bubble with a number, a remark hangs on that property — clicking it opens the entry at the matching card. You start a new one with a right-click on the cell, **Comment on property**; on the phone the same entry sits at the foot of the sheet a tap on the cell opens. It is written on the note, not on the database: the same remark appears in every view that shows this property, and in the note's properties panel.

**Selecting (desktop)**: In the **table** and the **list** every row has a checkbox in front of it. It stays out of the way until you need it: it appears when the pointer is over the row, when the keyboard reaches it, and for every row once something is selected. `Shift`+click picks a range, the header checkbox picks everything. A click in a **cell** still edits it — selecting does not take that click away. Clicking a ticked box unticks the row again; with **Shift** you span a range up to the clicked row.

**Selecting (phone)**: Hold a row and choose **Select several** — it is the first entry in the sheet. After that a tap selects instead of opening, until you clear the selection.

While something is selected, a bar replaces the toolbar and says how many entries it is.

- **Delete**: ONE question is asked, not twelve — and it is the same cascade question a single delete asks (see below). On the desktop the `Delete` key does it too; while you are typing in a field, the key belongs to the field.
- **Set a value**: **Set value…** asks for a property and then shows the editor its type already has. On the phone that is two sheets, and the property list says **currently mixed** where the selected entries disagree. An empty value **removes** the property, exactly as clearing a cell does.

While it runs you see progress ("7 of 24") and can cancel it — what was already written stays and is reported. A single file that fails does not end the run: at the end you are told how many were changed and how many were not. If the change touches a large share of the view, the same second question appears that deleting asks.

**The limit, deliberately**: setting works for properties with *one* value — text, number, checkbox, date, select, status, email, phone. **Not** for tags, lists, multi-select and relations: there "set them all to X" would mean every existing value disappears. That needs its own *add* and *remove*, and it comes later.

## Deleting with connections (cascade deletion)

When you delete something other entries hang off, Plainva shows an overview instead of a bare yes/no question:

- **Element with assigned elements** (e.g. a project that tasks point at via a relation): the dialog lists the assigned elements — including their own sub-elements — grouped by their source database, asking **Also delete assigned elements**. **Shared** elements (also assigned to another element) are excluded by default and carry a badge like "also 'Q3 campaign'".
- **Deleting a whole database**: when you delete a `.base`, the dialog asks whether **all elements** of the database should go too (**Also delete all elements**). It is checked in advance only when the database's source narrows the vault to a folder or a tag and Plainva applies every condition of that source; otherwise the box starts unchecked, and without your checkmark only the database file is deleted. Elements that are also rows of *another* database are excluded by default. Folder overviews (`index.md`) and attachments always stay.
- **Linked databases**: every database linked via a relation gets its own clearly named card with two steps — first the **assigned** elements only, optionally the **whole** database (file plus every element). Both steps default to **off**: nothing from a linked database is deleted without your explicit checkmark.

**Show elements** opens a per-group list with a checkbox per element, so you can keep individual elements. The red button counts live ("Delete 15 files"). **Clean up references** (on by default) removes references to deleted items from the properties of the remaining notes; body links stay untouched. Past the familiar large-deletion threshold the second safety prompt appears as well, and with sync active the deletion also reaches the cloud. Every deleted file keeps a version snapshot — recoverable via **Restore deleted files**. If the database configured as the **Default task database** is deleted, Plainva resets that setting and removes template assignments; tasks at Google/Microsoft remain untouched. On the phone the same overview appears as a sheet with group checkmarks and a counter (without per-element opt-out).

## Example: what a .base file looks like

`.base` files are YAML — here is a simple project list:

```yaml
filters:
  and:
    - 'file.hasTag("project")'
properties:
  note.status:
    displayName: Status
    plainva:
      input: status
      options:
        - value: open
          color: teal
          group: Active
        - value: done
          color: gray
          group: Completed
views:
  - type: table
    name: All projects
  - type: table
    name: Board
    plainva:
      render: board
      groupBy: status
```

Everything Plainva-specific (colors, board rendering, relations, storage folder) lives under `plainva:` keys.

## Editing .base files directly (tools and AI)

If a script or an AI assistant writes `.base` files without going through Plainva, three hard rules matter — break one and Obsidian refuses to open the whole file:

- **Only the top-level keys `filters`, `formulas`, `properties`, `summaries`, `views`.** Never add another top-level key; all Plainva extras go under nested `plainva:` sub-keys.
- **Every view needs a non-empty string `name`.**
- **A `filters` object carries exactly one of `and` / `or` / `not` per level** (never two side by side).

One more gotcha: property ids are `note.`-prefixed in the `properties:` map and in a view's `order`/`sort` (`note.status`), but **bare** inside filter expressions (`status == "Done"`) and inside `plainva` sub-keys (`groupBy: status`).

The complete on-disk contract — every field, the full two-sided relations example, and the safe-editing rules — is in the [File Format Reference](File_Format_Reference.md).

## What about Obsidian?

The format matches Obsidian's Bases format; Plainva writes its extensions exclusively into `plainva:` sub-keys, which Obsidian ignores ("graceful degradation"):

- Obsidian opens the file without errors; Plainva-only views such as Board/Calendar/Timeline appear there as a plain table.
- Reverse-relation columns appear empty in Obsidian (they are computed); relation values in notes are visible there as clickable links.
- The first time you use a Plainva extension, a dialog (**Plainva extension**) points this out; it can be disabled under **Settings** via **Extended databases** or **Warnings**.

## See also

- [File Format Reference](File_Format_Reference.md) — the exact on-disk `.base` contract for tools and hand-editing
- [Database Reference (.base)](Base_Reference.md) — every key, filter form, view type and summary Plainva supports, and where it differs from Obsidian
- [Notes & Markdown](Notes_and_Markdown.md) — properties/frontmatter in detail
- [OKF](OKF.md) — what a uniform `type` buys you in practice

## A database calendar: month, week, day

The calendar view shows three periods — **Month**, **Week** and **Day**. The switch sits at the top next to **Today**; ◀ and ▶ always move by the period you are looking at. Switching keeps the day you are on: going from **Month** to **Week** shows the week that day falls in.

When the date column carries a **time**, it is shown before the title and the entries of a day are sorted by the clock — entries without a time follow underneath. The **week start** follows your setting under **Appearance**, exactly as in the real calendar.

If the view also has an **End date** (Configure → View), a multi-day entry is drawn as **one bar** across its days, not as a chain of look-alike cards. Where it leaves the week the bar is cut at the edge and continues without repeating its title.

## The timeline: bars, edges, colour

The timeline shows **one row per entry** and, in it, a **bar** from its start date to its end date. At the top you switch between **Week**, **3 weeks** and **Quarter**; a vertical line marks **today** across every row.

**The edges of a bar are handles.** Drag the right edge and Plainva writes the **end date** into the note; the left edge writes the **start date**. Drag the bar itself and both dates move together — its length stays what it was. Two things no gesture can force: an edge never crosses the other one (an end before its beginning would be a broken record), and without a configured **End date** none is invented — then only the beginning can move.

A bar that reaches beyond the period shown is cut at the edge and carries **no handle** there: what you see is the edge of the window, not the end of the entry.

**Colour by property:** under Configure → View, pick a select, status or multi-select property under **Colour by**. The bars then take the colour of their value — the same one it wears as a chip and on the board. Without that choice every bar keeps the accent colour.

**Overdue:** in a database that knows what *done* means — a checkbox column, or a status column with options — a bar or diamond of an unfinished entry whose day has come takes the warning colour, whatever **Colour by** says. The same rule marks the date chip on board and gallery cards and the entry in the calendar view. A finished entry is never marked, and a database without such a column (contacts, say) never is either: a birthday is not overdue.

## Header color, Icon, Tags · whole note

Filter by header color, icon, tags from the entire note, or the label property selected for a pinboard view. Tag membership is exact: #work does not match #workshop or #work/child. Inline tags and frontmatter tags are combined. Values remain available from the complete source even at zero results; unknown saved icon names are preserved.

A filter changes the visible set, not the files. Available values still come from the whole source, even when a combination has no matches.

## Export a table

Open **Export table** in the desktop database menu or use the export icon in the mobile app bar. The dialog shows the current result count and view columns.

**Formulas (.base)** creates a table with a fixed selection of the current rows. These calculations through stored relations remain formulas: **Count**, **Without a value**, **With a value**, **Checked**, **Unchecked**. Open the file in the same vault with the linked notes. Unsupported calculations or reverse relations are named in the dialog; use the values export for them.

**Values (.csv)** contains current calculated values and file paths. Values will not update later; lists remain JSON. Formula-like text is protected as text for spreadsheet apps. Both options create an export without writing calculated properties into the original notes.

## Empty properties

An empty YAML value, `~` or unquoted `null` appears as an empty property and matches empty-value filters. The explicitly quoted text `"null"` remains a text value. This applies to tables, lists, boards, galleries and pinboards. Updating rebuilds only the derived search index; note files remain unchanged.

## Searching a pinboard and returning

**Search this database …** is one field for every view: the magnifier among the head's actions opens a row under it — the same place whether the database has two views or eight — and narrows table, list, gallery, board, calendar, timeline, graph and pinboard to the matching entries, with the count at the end of the row. The field grows with the row; a first Escape clears it, a second closes the row. It searches titles, note bodies, tags and visible properties; view filters, selected labels and the search text all apply together. Closing the row takes the search with it, so no filter narrows the list unseen. The search lasts for the session and is never written into the `.base` file. An embedded pinboard keeps a field of its own, because it has no database head to put a magnifier in; a new note is made on every pinboard with **Entry** (see above). When you open a card and come back, search, labels and reading position survive. Existing previews appear at once, changed content is loaded after; images load once they come into view. Missing index entries are shown, and **Try again** helps after a loading error.
