# Tasks

Last updated: 2026-12-30

The Tasks view collects every checkbox in your vault into one place: all the `- [ ]` and `- [x]` list items across all your notes, grouped by the note they live in. It is the "what do I still have to do?" view over plain Markdown — no plugin, no special file.

A checkbox line inside the frontmatter at the top of a note belongs to its **Properties** and is not a task: it does not appear in the list.

## Why a separate view (and not a `.base`)

A [database (`.base`)](Databases_Base.md) works on whole notes — one row per note. A checkbox is a single *line* inside a note, and a note can hold many of them, so a `.base` cannot list them. The Tasks view is line-based: it reads the task lines directly, so a single project note with ten sub-tasks shows all ten.

## Opening the Tasks view

- Click the **checklist icon** in the action rail on the far left, or
- open the **command palette** (`Ctrl/Cmd+P`) and run **Open tasks**.

It opens as a tab, like any note.

## On the phone

The Tasks view exists on mobile too. You open it through **Areas** in the navigation bar (or by pressing and holding the bar), and you can place it in the navigation bar itself (**Settings** → **Navigation bar**).

It shows the same two sections as the desktop: the **task database** on top, the checkbox list under **From notes** below, with the **Open**/**Done**/**All** filters and the free-text search. Checking off, **Change status**, moving a checkbox **into the database**, **+ New task**, **Block time** and **Repeat** work as described above and write the same files: the same note with frontmatter, the same `[[wiki link]]` in the original line, the same rule under `plainva.repeat`.

Which database your vault uses as its task database is set on the phone under **Settings** → **Notes & filing**. The setting travels through [settings sync](Sync_Setup.md), so you only pick it once, on whichever device you like.

The desktop bar's four filters appear on the phone as chips above the list: **Folder**, **Tag**, **With due date** and **Show hidden**. Chips rather than select fields, because a filter bar above an already narrow list costs more room than it earns — one tap opens the choice, a second clears it again.

## Reading the list

Tasks are grouped by note; the note title is a heading you can click to open the note. Each task shows its checkbox and its text, with a strike-through once it is done. A **due date** written as `📅 2026-08-01` in the task line appears as a small badge.

A link in a task's text reads as its text: `[[Alexander Gaas|Alex]]` shows **Alex**, `[[People/Anna]]` shows **Anna**, in the look of a link. Clicking or tapping the link opens that note; clicking the rest of the line opens the task. This holds for every task list, on the desktop and on the phone. A link to a note that does not exist yet looks as it does in the editor — muted and dashed — and clicking it creates the note.

## Filtering

The bar at the top narrows the list:

- **Open / Done / All** — by checkbox state (starts on **Open**). This filter belongs to the list **All**; the planner lists **Today**, **Upcoming**, **Inbox** and **Done** answer that question by themselves.
- **Filter tasks…** — free text; matches the task text.
- **All folders** — only tasks in the chosen folder (and its subfolders).
- **All tags** — only tasks carrying a chosen inline `#tag`.
- **With due date** — only tasks that have a `📅` date.

Tags and due dates are read straight from the task line — for example `- [ ] Pay invoice #finance 📅 2026-08-01`.

## Checking tasks off

Click a task's **checkbox** to toggle it between open and done. The change is written straight back to the note (as a normal, safe file write — only the single `[ ]`/`[x]` character changes), so the note, Obsidian and any sync stay in step. Click the task's **text** instead to open the note and jump to that line.

If a note changed since the list was built, an out-of-date toggle is skipped and the list refreshes — use the **refresh** button at the top right to reload at any time.

## Standard task database

Checkboxes are quick to jot down, but sometimes a line grows into a "real" task — with a status, a due date and a note of its own. For that, pick a **Standard task database** in Settings under **Notes & filing**: a [database (`.base`)](Databases_Base.md) where such tasks live as their own notes. **Create new database…** scaffolds a ready-made one (storage folder plus a `.base` with a **done checkbox column** (`done`), a status column, a due column, and a table, a board and a timeline view — the timeline puts every task on its due day); you can just as well pick an existing database. The checkbox property is a task's completion truth (on/off, like the providers'); the status column is kept consistent when you check it off. A database without a checkbox column falls back to the status convention: first option = open, last = done.

Once set, the Tasks view shows two sections: the entries of the **Task database** on top, and **From notes** below — the familiar checkbox list. The status is editable right in the overview: the checkbox IS the note's done checkbox property and toggles it (the status column follows), and clicking the status chip opens a menu with every option (**Change status**). The **Open**/**Done**/**All** filters apply to both sections, and **Open as database** jumps to the full database view with its board and filters. **Refresh** additionally triggers a real provider sync when accounts are connected.

## Turning a checkbox into a database task

Every checkbox row carries a database icon: **Move to the task database**. One click

- creates a new note in the database's storage folder (using its default template, if one is set),
- carries a `📅` date into the due column, sets the first status option for open tasks and stores the line's `#tags` as the note's tags,
- links the new note back to its origin note via a `source` property, and
- replaces the checkbox line in the origin note with a wiki link to the new task note — the item stays readable where it was written, and the task now lives in the database.

**Right-click** the icon to pick a different database as the target instead; without a standard database, the click opens that picker right away. Everything stays plain Markdown: the new task is an ordinary note with frontmatter, and the link in the origin note is a normal `[[wiki link]]`.

**+ New task** in the section header puts the cursor into the capture field above the lists (see *Planner, quick capture, priority and states* below). The task is created directly in the task database — same storage folder, template and defaults as a promoted checkbox — and a notice offers **Open**. Checkboxes written in a note stay in that note — they only become database tasks when you move them.

## Blocking time for a task

A task has a due date and may carry a **time of day** (`2026-09-21T14:00`) — that is when Plainva reminds you. A time is a moment, not a span. When you want to reserve a window for one, Plainva creates a **calendar event** — that is the object which owns a time range, renders with overlaps in the grid and syncs with your calendar account.

The calendar icon on a task row opens **Block time**: the date (prefilled with the due date), the start, and the duration (15 min, 30 min, 1 h, 2 h or **Custom**), plus a calendar picker when more than one calendar accepts writes. The event carries the task's title and links back to the note. A **right-click** on the row shows the same actions as the sheet on the phone: done/open, move to database, repeat, block time.

For a task from the database, the note also remembers the block in its frontmatter (`plainva.blocks`), so the link is visible from both ends. A checkbox row has no note of its own — there only the event is created, pointing at the note the row lives in. The icon appears only when a calendar account is connected.

## Repeating tasks

A task that comes back regularly gets a **repeat** via the repeat icon in the **Task database** section. Plainva does not create a **series**: checking the task off creates the **next** one as its own note beside the finished one, with the new due date. That way exactly one task is ever open, the finished one stays as the record of what was done, and there is no invisible series you can delete everything from by accident — delete a task and the chain ends.

The dialog offers three things:

- **Rhythm** — Daily, Weekly, Monthly or Yearly, plus the interval under **Every** (for example "Every 3" + "Daily" = every three days).
- **Counted from: Due date** — a fixed cadence ("every Monday"). Check an overdue task off late and Plainva jumps to the next due date **in the future** instead of filling the list with the ones you missed.
- **Counted from: Completion** — the rhythm starts on the day you check it off ("every three days after I water the plants").

**Do not repeat** removes the repeat again. Monthly tasks never slide past the end of a month: 31 January plus one month is 28 or 29 February, not 3 March.

In the **calendar** a repeating task therefore appears only **once**, on its current due date, with a repeat glyph on the row. That is not a defect but the flip side of the generator: there is no series for the calendar to draw further occurrences from, and rows without a note behind them could not be opened. Setting the repetition on the **linked event** instead (via **Block time**) is a real event series: your provider expands it and you see many occurrences — but it creates **no tasks**, only events.

The rule lives in the note's frontmatter (`plainva.repeat`) and therefore travels with your sync — not in a hidden app setting, and not as a database column either, because it belongs to **this** task, not to every entry of the database. Tasks mirrored from a task list of your provider do not offer the repeat: they repeat there, and a second rhythm on top would push duplicates back at the provider.

## Hiding notes from the Tasks view

Some notes hold checkboxes that are never "real" tasks — **templates** above all. To keep them out of the list, a note can exclude itself. The truth stays in the file: the exclusion is a frontmatter field in the note, not a hidden app setting. It syncs, is visible in Obsidian, and can be checked with any text editor:

```yaml
---
plainva:
  tasks: false
---
```

You do not have to write this field by hand:

- **Hide from tasks** — an eye icon sits at the right of each note's header row; one click writes the marker into that note and hides it.
- **Show hidden** — this option in the filter bar brings the hidden notes back (dimmed), each with an icon to **show it again** (which removes the marker).
- **Hide templates** — if your template folder holds notes with checkboxes, a **Hide templates** button appears at the top right and stamps the marker into all of them at once.
- **Notes with keys from a template** — a note made from a template up to version 0.8.5 may have taken over the template's own keys (`plainva.tasks: false`, `plainva.templateFor`), and its tasks are then missing here. When such notes exist outside the template folder, a notice lists them with a box each: **Remove keys…** takes the two keys out of the ticked ones, nothing else in them changes. Untick a note you hid on purpose; **Hide** puts the notice away until another note joins the list.

Newly created templates carry the marker automatically. When you create a note **from** a template, it is removed again — the new note is real content and shows its tasks normally.

## Reminders for checkboxes

A checkbox reminds you when its due date carries a time: write the time right after the date, as `HH:MM` in 24-hour form (`00:00` counts as no time). The date picker writes it for you as well: switch on **Time** and pick it.

```markdown
- [ ] Call Bob 📅 2026-11-02 14:30
```

Switch it on under **Settings → Calendar → Reminders** with **Checkboxes with a time** — per vault and on this device, off until you switch it on. The reminder comes at that time, minus the lead under **Lead time for tasks with a time**. On the phone it offers **Tick off**, **In 1 hour** and **Tomorrow morning**, like the reminder of a task from the task database; on the desktop the notice beside it offers **Open task**. Either way you land in the note at the task's line, also after the note was renamed or moved.

A checkbox you tick off, delete or give another time is planned anew within seconds. A checkbox with a date but no time does not remind, and notes with `plainva.tasks: false` stay out. Plainva writes nothing into the note for a reminder. Obsidian knows no time of day: it no longer reads a `📅` date that is followed by a time.

## Obsidian compatibility

Tasks are ordinary GFM (GitHub-Flavored Markdown) checkboxes. Plainva never adds a special syntax: the same `- [ ]` lines render as checkboxes in Obsidian and read cleanly in any editor. The `📅 date` and `#tag` conventions are the common Obsidian-Tasks style, but they are just text in your note.

## Tasks queries from Obsidian

A note that comes from Obsidian may hold a fenced `tasks` block with a query. Plainva draws it as a task list — in Live Preview and in reading mode, on the desktop and on the phone, also inside a quote or callout:

````markdown
```tasks
not done
tags include #project
show tree
sort by filename reverse
```
````

The query stays in the note exactly as you wrote it; Plainva never writes into the block. Source mode always shows the plain text.

### Working with the list

- Tick a task's checkbox: Plainva writes the task's own line in its note — with the done date and the recurrence, as in the Tasks view.
- Click or tap a row: the note opens at the task's line.
- Right-click a row on the desktop, or press and hold it on the phone, to open the row menu: **Done**/**Open**, **Change due date**, **Set priority**, **Set state**.
- In an embedded note (`![[…]]`) the list is read-only: no tick, no menu.
- With the caret inside the block, the editor shows the query as text. **Edit query** puts the caret into the query; on the phone it first switches to editing.

The foot of the block shows the number of tasks ("12 tasks"), the **Explanation** switch and **Edit query**. **Explanation** shows how Plainva read each line of the query, with dates as real days. A large result is not cut silently: Plainva shows the first 100 rows, then **Show all n**.

### What Plainva understands

Plainva reads these lines of the Tasks query language:

| Topic | Lines |
|---|---|
| Status | `done`, `not done`, `status.type is …` |
| Dates | `due`, `scheduled`, `starts`, `done`, `created`, `cancelled`, `happens`, each with `on`, `before`, `after`, `on or before`, `on or after` or `in`; as days: `2026-11-04`, `today`, `tomorrow`, `yesterday`, weekdays, `3 days ago`, `in 2 weeks`, `last week`, `this month`, `next quarter`, `2026-W44`, `2026-10`, `2026-Q4`, `2026` — weeks run Monday to Sunday, as in Tasks |
| Date set or not | `has due date`, `no scheduled date`, `due date is invalid` |
| Recurrence | `is recurring`, `recurrence includes …` |
| Priority | `priority is high`, `priority is above none` — six levels from highest to lowest |
| Text and place | `description`, `path`, `filename`, `folder`, `root` and `heading`, each with `includes` or `does not include` |
| Tags | `tags include #project`, `tags do not include #project`, `has tags`, `no tags` |
| Sub-items | `exclude sub-items` |
| Combining | `AND`, `OR`, `NOT`, `XOR`, with `( )`, `[ ]`, `{ }` or `" "` around the parts |
| Sorting | `sort by …` with every key except `random`, `status.name` and `id`, optionally with `reverse`; after your own lines, the default order of Obsidian, urgency included |
| Grouping | `group by …`, up to three levels |
| Layout and size | `show tree`, `hide backlink`, `hide task count` and the like, `limit 20`, `limit groups 5`, `explain` |
| Comments and placeholders | lines starting with `#`; placeholders such as `{{query.file.path}}`, which refer to the note the query stands in |

### Lines Plainva cannot follow

A line of a query falls into one of three cases:

- A line Obsidian knows and Plainva does not yet — for example code (`filter by function`; Plainva never runs code from notes), regular expressions (`regex matches`), dependencies (`is blocked`), presets or other date phrases. A hint above the list names the line and the reason; the line is left out, so the list may show more tasks than in Obsidian — or in a different order, for `sort by` and `group by` lines.
- A layout line without a counterpart in Plainva (`hide edit button`, `short mode`, …) is accepted silently.
- A line Obsidian rejects too (a typo, mixed brackets, an impossible date) shows an error with the line and the reason, and no list.

### Differences from Obsidian

- "Today" is the calendar day.
- Notes with `plainva.tasks: false` count here; Obsidian does not know that property.
- A global filter and a global query set in Obsidian are named in the **Explanation** but not applied.
- Custom status characters (`[>]`, `[!]`, …) are not tasks in Plainva.

Dataview blocks stay plain text.

## See also

- [Notes & Markdown](Notes_and_Markdown.md) — writing task lists in the editor
- [Search](Search.md) — full-text search across the vault
- [Databases (.base)](Databases_Base.md) — note-level databases

## Completing a task from the overview

Checking a task in the overview writes the checkbox to its source note and refreshes that note in the search index before querying the list again. The task leaves **Open** immediately and cannot reappear from a stale index.

<!-- accounts-tasks-2026-09-11 -->
## Keep same-title tasks separate

Provider tasks are matched by identity. Different recurring instances get their own files. Existing false conflicts can be kept as separate tasks.

These files belong to different tasks. Recurring tasks with the same title can be separate instances. Both contents are kept as separate tasks.

**Keep as separate tasks** — This file stays unchanged: Current file  The conflict copy is kept as a separate file: conflict copy

<!-- task-names-2026-09-24 -->
## How provider tasks are named

A task Plainva mirrors from one of your provider's task lists is named after its title: “Call the dentist” becomes `Call the dentist.md` in the folder of your task database. If the name is already taken — by a note of your own or by a second task with the same title — the new task gets the next free number, just like any other note: `Groceries 2.md`, `Groceries 3.md`.

Which task lives in which file is not told by the name but by the frontmatter marker (`plainva.pim`, see the [File Format Reference](File_Format_Reference.md)). So Plainva only reuses an existing name when the file there carries the same task, and it creates new tasks in the same order on every device — two devices hand out the same numbers. If the title changes at the provider, Plainva updates the note's heading but does not rename the file, so links to the note keep working. You can rename and move the note yourself at any time; the marker keeps the link.

**Cleaning up names with an id.** Between 12 and 24 September 2026, Plainva appended an id to the names of new task notes (`Call the dentist — 3f9a1c0b7d2e4a61.md`). If your vault still has such names, the tasks view — on the desktop and on the phone — shows a notice once, listing old → new and the number of links that are updated along with them. **Clean up names…** asks once more and then renames the notes after their titles, numbering same-titled ones as above; links to them are updated. **Hide** puts the notice away until further such names turn up. Plainva only recognises names it gave itself: the id must match the marker in the same file. Nothing is ever renamed on its own. Your other devices receive the renames as a move once they run the same version; an older version sees deleted and new notes there instead, and either asks whether to delete them or keeps the old name next to the new one — best update those devices first. On the desktop the notice appears in the main window.

<!-- task-lists-silent-2026-11-16 -->
## When provider tasks do not appear

Tasks from a provider's task list become notes in your **Standard task database**. If none is set, a quiet line says so once — above the tasks view and on the account's page under **Task lists**, on the desktop and on the phone — with **Create new database…**, which creates one and sets it; the lists then arrive with the next sync. **Hide** puts the line away for this vault on this device; it comes back only if a task database is set and later removed again. While a device runs its first sync, nothing is said: the database or the setting may simply not have arrived yet. A real fault is shown as a warning instead, with **Try again**: the task database cannot be read or names no folder for new notes, a note for a new task could not be created, or, on the phone, the vault's index is not open. The warning goes away as soon as the tasks get through.

<!-- tasks-jex-2026-09-14 -->
## Tasks metadata and recurrence

Desktop, mobile and Live Preview understand ➕ created, ✅ completed, 📅 due (also 📆 or 🗓), ⏳ scheduled (also ⌛), 🛫 start, 🆔 ID and 🔁 recurrence. Dates use YYYY-MM-DD. Existing IDs survive line moves. Unknown fields stay in the Markdown. Like the Tasks plugin, Plainva counts 📆, 🗓 and ⌛ only among the fields at the end of the line; in the middle of the text they stay text. If removing a due date would make a second due date take its place, Plainva leaves the line as it is and tells you.

Automatic recurrence supports only English `every [N] day/week/month/year[s] [when done]`, with N from 1 to 999. Completion advances one period, even if still overdue; `when done` counts from completion. Relative date distances survive, with month-end clamping. An undated task stays undated. Complex rules, dependencies, block IDs, duplicate IDs, invalid dates and indented content do not generate a successor. Native Plainva recurrence or provider ownership also disables the Tasks generator.

Checking a task with metadata adds its completion date. Supported recurrence adds an ID if needed and gives the successor a distinct `pv-…` ID. Checkbox and successor form one Markdown edit. Reopening the original keeps the successor; checking again preserves its edits. Editor Undo reverses the entire edit.

Native database tasks still skip missed periods. A saved destination plan prevents duplicate successors on rechecking. If a successor is unconfirmed, inspect the task folder. After a write failure, reopening and checking again can resume the plan. A changed source will not produce a different copy; inspect the notes and create the intended successor manually if needed. A confirmed successor deleted later is not restored.

## Restore task filters

Status, search text, folder, tag, “Only with due date” and hidden-task visibility are remembered per vault on this device, including after opening a note or restarting. “Reset filters” returns to open tasks without additional filters. Unavailable folders and tags remain visible and can be removed through the folder/tag selector. Forgetting the vault removes this view state. The standard task database remains the existing vault setting; filters are not synced.

<!-- planner-capture-2026-09-20 -->
## Planner, quick capture, priority and states

The Tasks view opens on **Today**. The lists — a rail on the left on the desktop, a segment above the list on the phone — are **Today** (what is due today, with **Overdue** on top), **Upcoming** (the next 14 days, by day), **Inbox** (open tasks without a date), **All** (the two sections described above, with the **Open**/**Done**/**All** filter) and **Done**. Every list draws from both sources, the task database and the checkboxes in your notes, ordered by priority, then time, then title. The other filters apply to every list, and the chosen list is remembered per vault. On the desktop the rail also lists the most frequent tags as one-click filters; on the phone the **Today** screen leads into the planner's **Today**.

Above the lists sits the capture field; on the phone **+ New task** and the **＋** button open it as a sheet. Type one line — `Send offer tomorrow 2pm !!! #client weekly` — and press Enter: Plainva creates the task in the task database. It understands today, tomorrow, the day after tomorrow, weekdays, "in 3 days", "next week", dates in digits, a time (`14:30`, `2pm`), a rhythm (daily, weekly, monthly, yearly, "every Monday", "every 2 weeks"), `!`, `!!` and `!!!` for low, medium and high priority, and `#tags` — the words in the language of the app, digits and signs in any language. Everything it recognised is marked inside the field and listed below it as a removable brick **before** anything is saved; take a brick away and its words simply count as title again. On the phone, quick buttons write the same words for you. If the task database names a provider list, a chip decides whether the task is created there too. Without a task database the task becomes a checkbox in today's daily note, the way Siri and Shortcuts file one — for example `- [ ] 10:15 Send offer 📅 2026-11-06 14:00`, its tags, priority and rhythm written as the marks Obsidian knows; the field says so and offers **Create a task database**.

**Set priority** in a row's menu (right-click on the desktop, press and hold on the phone) offers **high**, **medium**, **low** and **none**; a flag in front of the title shows it. In the task database the priority is a select column: a database created now has it, an older one gets it the first time you set a priority — never by merely being opened. A checkbox carries the priority mark known from Obsidian on its line: Plainva reads 🔺 and ⏫ as high, 🔼 as medium, 🔽 and ⏬ as low, and writes ⏫, 🔼 or 🔽.

`- [/]` (**In progress**) and `- [-]` (**Cancelled**) are tasks too. They get a box of their own in the editor, in reading mode and in every list; in progress counts as open, cancelled as closed. A click still only moves between open and done — it completes a task in progress and reopens a cancelled one. **Set state** in the row menu sets the two states; Plainva never writes them on its own.

**A task's date is the way to change it.** Press the date on a task (inside a day, its time) and the date picker opens — under the date on the desktop, as a sheet on the phone. **Change due date** in the row's menu opens the same picker; that is also how a task without a date gets one. On the phone, **New task** and the date cell of a database pick their day from the same calendar, not from the system's date wheel. A checkbox in a note — in the editor, the reading view and the journal — is sized for a finger on the phone. An entry of the task database keeps its time of day, a checkbox gets or changes its `📅` date. At the **Overdue** heading, **All to today** moves every overdue task to today in one step. Both are confirmed by a notice that offers **Undo**. In the capture field, `[[` suggests notes and `#` suggests tags, as in the editor: `Enter` or `Tab` takes the highlighted suggestion, `Esc` closes the list.

**Quick choices and a time.** Above the calendar the picker lists **Today**, **Tomorrow**, **This weekend**, **Next week** and **No date**, each with its weekday. This weekend is the coming Saturday — today, if it is Saturday or Sunday; next week is the first day of next week as set under **Week starts on**. At the bottom, **Time** has a switch: off, the task is due all day; on, you pick the time beside it. A quick choice or a day keeps a time that is already set; to change only the time, press **Done**. An entry of the task database stores the time in its due value (`2026-10-26T10:00`). A checkbox in a note gets the time right after its date — `📅 2026-11-06 14:30`, the spelling described under *Reminders for checkboxes*; turning the switch off takes the time away again, and nothing else on the line changes. Obsidian reads such a time as part of the description. If **Checkboxes with a time** is off for the vault, the picker shows that switch under the time — the same setting as in the reminder settings. If the database's due column shows days only, Plainva offers once to **Switch to date & time**.

More ways in: **New task** in the tray menu on the desktop (when Plainva keeps running in the background), on Android the launcher shortcut **New task** (press and hold the app icon), and on the phone **Create as a task** when you share something to Plainva — the text and the attachments end up in the task's note. How a task with a time reminds you is described under [Calendar & external tasks](Calendar_and_Tasks.md). On an iPhone or iPad, Siri and Shortcuts take a task as well (**Add Task**); Plainva creates it the next time you open it — see [The mobile app](Mobile_App.md).

<!-- widgets-2026-09-23 -->
## Ticking off from a widget

The checkbox in the **Today** widget records a request: the tick appears at once, the note changes the next time you open Plainva, and that is when the recurrence and the sync happen. Until then the row says **applied when you open Plainva**. A task you have finished, deleted or moved in the meantime is quietly left alone. On an iPhone this needs iOS 17; below that a tap on the row opens the task. Details: [The mobile app](Mobile_App.md).

<!-- task-rows-2026-10-24 -->
## Subtasks, bullet points and what was done today

**Subtasks.** A checkbox indented under another is its subtask, as with `show tree` in the `tasks` blocks of Obsidian. In the lists **Today**, **Upcoming**, **Inbox** and **Done** a task carries its subtasks below it, indented — open and finished ones, the finished struck through — and an arrow at the end of the row folds them away. A subtask with a date of its own also stands on its own day; one without a date is listed under its task and not on its own in the **Inbox**. The list **All** keeps every checkbox in the order of its note. A task with subtasks says how many of its direct subtasks are done — **1 of 3 done** — also while **Subtasks** is switched off. On the phone the chosen list carries its number, as **Today** always does.

**Bullet points.** Plain bullets indented under a task — questions, notes — show below its title as up to two lines of preview; the note holds the rest.

Both are on until you switch them off: **Subtasks** and **Bullet points** sit with the other filters (checkboxes on the desktop, chips on the phone) and are remembered with them.

**Done today.** Under **Today**, a folded line **Done (n)** collects what was ticked off today — a checkbox by its completion date `✅` (which Plainva writes with every tick), an entry of the task database by the day its note last changed, because a database has no completion date of its own. A finished checkbox without a date is not counted: nothing says when it was done. The fold is closed until you open it; the device remembers your choice. The **Today** screen does not show finished tasks: a task ticked off there leaves the **No set time** list and then stands in this fold.

**The box on the phone.** In the editor, in reading mode, in the Tasks area and under **Today**, the phone draws every task box the same way: large and rounded, filled with a tick when done, half filled when **In progress**, struck through when **Cancelled**. The desktop keeps its smaller boxes, made for a mouse.
