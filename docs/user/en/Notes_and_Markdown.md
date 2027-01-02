# Notes & Markdown

Last updated: 2027-01-02

Every note in Plainva is an ordinary Markdown file (`.md`). This page explains how to write comfortably and what actually ends up in the file — because that is exactly what makes your notes portable: any text editor, Obsidian, or a git diff can read them.

## The core principle: everything is text

Whatever you see in Plainva — formatted text, tables, properties, icons — is stored as open text:

```markdown
---
type: Note
tags: [project]
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought with a link to [[Another Note]].

- [ ] First task
```

The block between the `---` lines is the **frontmatter** (YAML): that is where the note's properties live. Below it comes the regular Markdown text. Plainva-specific presentation (icon, header color) is bundled under the single `plainva:` key — other programs simply ignore it.

## Writing in Live Preview

**Live Preview** is the default mode: Markdown renders as you type yet stays editable at all times.

### The slash menu

Type `/` to open the insert menu: at the start of a line, after a space, a bracket, a punctuation mark or an emoji; a `/` right after a letter or a digit, as in `and/or`, stays a slash. The ＋ button on the phone and Ctrl+Space open the menu anywhere. It is grouped into sections:

- **Basic blocks** — Text, Heading 1–6, Bulleted List, Numbered List, To-do List, Quote, Code Block, Table, Divider, **Date**, **Time**, **Date and time**, **Formula (LaTeX)**, **Mermaid diagram**
- **Formatting** — Bold, Italic, Strikethrough, Inline Code, Highlight, **Emoji**
- **Links & media** — Link, Internal Link, Image (web), Internal image, Embed, Embed database, Create inline database
- **Document** — Document icon, Header color, Insert Template
- **Callouts** — 13 variants (Note, Info, To-do, Summary, Tip, Success, Question, Warning, Failure, Danger, Bug, Example, Quote)

### More writing helpers

- **Selection toolbar** — select some text and a small bar offers **Bold**, **Italic**, **Strikethrough**, **Inline code**, **Highlight** and **Link**.
- **`@` mentions** — type `@` anywhere in the text to insert a **Date** (Today, Tomorrow, Yesterday, or **Pick a date…**, stored as an ISO date), a link to a **Note**, or a **Database** embed.
- **Date and time** — the slash commands **Date**, **Time** and **Date and time** (`/date`, `/time`, `/datetime`) write today's date as `YYYY-MM-DD` and the current time as `HH:mm`, the date as `@` **Today** writes it, the time as the journal does. It is plain text: it stays as written and does not move on with the clock.
- **Emoji** — the **Emoji** slash command (`/emoji`) opens an emoji picker at the cursor; or type `:name` (for example `:rocket`) for inline suggestions. Either way Plainva inserts the actual emoji **character** (portable Unicode), never a `:shortcode:` — so the note stays readable in Obsidian, on GitHub and everywhere else. (This is separate from the note's **Document icon**, which is stored in the frontmatter.)
- **Block handles** — a handle appears to the left of each paragraph on hover: drag it to move the block, click it to open **Block actions** (**Turn into** Text/Heading/List/To-do/Quote/Code block, **Duplicate**, **Move up**/**Move down**, **Delete block**). If you drag a list next to another list of the same kind, Plainva inserts an invisible separator line `<!-- -->` so both lists stay separate — in Markdown, same-style lists would otherwise merge despite the blank line (in Obsidian too).
- **Tables** — rendered as a widget with click-to-edit cells. The cell display renders formatting (**bold**, *italic*, `code`, highlight), clickable links (`[[Internal Link]]`, web addresses) and `<br>` as a line break; while editing you see the raw text. The table menu offers inserting/deleting rows and columns plus alignment (**Align left**/**Align center**/**Align right**). The cell opens in a field that grows and wraps with its text: **Enter** saves, **Shift+Enter** adds a line break (written as `<br>`), **Esc** discards. A table may also stand in a quote, a callout or a list item; **Live Preview** draws it there as a table, and what you change in a cell or through the table menu Plainva writes in its place, without touching the other lines. Leave a blank line below the table (in a quote or callout, a line with only `>`): a line directly below it becomes another row of the table, even without a `|`, as in Markdown.
- **Lists continue themselves** (Enter inserts the next list marker), code blocks get language-aware highlighting (in the reading view as well), pasted content is converted to Markdown (smart paste), and headings can be folded. What you copy or cut in Plainva and paste back into Plainva keeps its Markdown: headings, links, tasks and indented lists; the same holds for a passage you drag within a note.
- **Fold lists** — clicking the bullet of a list item with nested items folds them; the bullet turns accent-colored and a “…” marks the spot, a second click unfolds. The file never changes. Bullets alternate per level (• ◦ ▪), continuation lines sit exactly under their item's text — on the phone too, where the bullet is the only fold control.
- **Fold sections** — in **Live Preview**, a small arrow stands after every heading with something under it; clicking it (tapping on the phone) folds the section up to the next heading of the same or a higher level, the arrow turns accent-colored and points sideways, a second click unfolds. The keyboard does the same with `Ctrl+Shift+[` and `Ctrl+Shift+]` (macOS: `⌘⌥[` and `⌘⌥]`), in **Markdown Source** too. In a very large note that has only just opened, the section folds as soon as Plainva has read to its end. The file never changes, and once the note is closed everything is unfolded again. What you type at the end of a folded line lands on that line; Enter starts a new line below the folded section; after a folded list item, quote or callout, Enter continues the list or quote there, as at the end of the last hidden line. If Enter would change that line itself, such as ending an empty list item, it starts a plain line instead, or the section only opens. Delete and the delete shortcuts take nothing hidden with them from there: the section opens first, and the next press deletes what you see. The same holds for moving lines (`Alt+↑`, `Alt+↓`) and swapping two characters (`Ctrl+T` on macOS): at a folded line the section opens first, and the next press moves what you see. If the whole section is selected, it moves along folded. Backspace deletes the last visible character as usual. When the outline, a link or the search takes you to a place inside a folded section, it unfolds by itself. Headings inside quotes, callouts and lists carry no arrow of their own; they fold with their block.
- **Scroll position** — every note opens where you left it; remembered per device, not synchronized.
- **Find & replace** inside the current note: `Ctrl+F` (see [Search](Search.md)).
- **Spell checking** — off by default. Switch it on under **Settings → App → Editor & notes** and misspelled words are underlined in notes, table cells, emails, comments, journal entries and tasks; code, web addresses, keys and passwords are never checked. Plainva uses your system's spell checker and its languages and brings no dictionaries of its own. While it is on, a right-click in such text opens the system's menu with the suggestions instead of Plainva's own; a table cell keeps its table menu. The setting belongs to this device. On Linux, the dictionaries come from the system, in the languages the system is set to: if nothing is underlined, install the Hunspell dictionary for your language (for example the package `hunspell-en-us`) and restart Plainva.

## Links and backlinks

- **Internal links**: `[[Note name]]` (wiki link) — via the slash menu or `@` with built-in note search. Classic Markdown links `[text](path.md)` work as well, also to a folder, a picture or any other file of the vault. How links look is your choice under **Settings → App → Appearance**: **Links to notes** — wiki links and Markdown links into the vault — **Underlined**, **Tinted**, **Colour only** or **Subtle**, **Links to the web** **Underlined** or **Colour only**. Both are underlined by default; a link to a note that does not exist yet stays muted and dashed in every look.
- **How a link finds its note**: A wiki link names a note by its **file name** — anywhere in the vault, upper and lower case alike — or by its path, or just the end of it (`[[Clients/Letter]]`). If a note's properties carry a `title`, that title leads to the note as well; a file that is *called* like the link always comes first. Where two notes share a name, the one in the same folder as the linking note wins, then the one with the shorter path — and a note of that name at the top level of the vault comes before both. To name exactly one place, write a path: `/Folder/Note` from the top of the vault, `./Note` or `../Folder/Note` from the folder of the current note. The answer is the same on desktop and phone, in the graph, in the backlinks and in databases. Picking a note after `[[` or `@` writes its file name and keeps a title that reads differently as the link's text (`[[Letter|Offer letter]]`); where two notes share the name, it writes the path.
- **How a Markdown link finds its file**: A Markdown link `[text](target)` is read from the folder of the current note first — `[Letter](Filing/Letter.md)` in `Projects/Plan.md` is `Projects/Filing/Letter.md`, as every Markdown reader reads it. Where nothing lies there, it leads where the wiki link of the same text leads: the path from the top of the vault, then the file's name or the end of its path anywhere in the vault, last a note's `title`. So `[Letter](Letter.md)` and `[Letter](Letter)` find the note in any folder. `.md` may be left out, upper and lower case do not matter, and a space is written `%20` — or the target goes into angle brackets: `[x](<My letter.md>)`. `/Folder/File`, `./File` and `../Folder/File` name exactly one place. A target that ends in a slash names a **folder** (`[Filing](Filing/)`): the link opens the folder's `index.md`, or shows the folder where it has none. The answer is the same on desktop and phone — in the editor and the reading mode, in table cells, the journal and comments —, in the graph and in the backlinks.
- **Links to a section**: `[[Note#Heading]]` opens the note at that heading, `[[#Heading]]` jumps within the current note, and `[text](#heading)` in GitHub style works the same — both the literal heading text and the slug (`cool-header`) resolve; `[[Note#^id]]` reaches a line that ends in `^id`. Typing `[[Note#` offers the note's headings. A heading that no longer exists says so in a message instead of doing nothing.
- **Targets that don't exist yet**: A wiki link to a note that hasn't been created yet is shown **muted with a dashed underline** (both in live preview and reading mode). **Clicking it creates the note** and opens it — placed in the current note's folder (or at the given path if the link contains one, e.g. `[[Folder/New note]]`). To be asked first, enable **Settings → App → Editor & Notes → Ask before creating empty links**. A Markdown link does the same when its target is a bare note name (`[x](New note)`, `[x](New note.md)`). A Markdown link that names a path, a folder or another kind of file and leads nowhere reports that the target was not found, and creates nothing.
- **Links out of the app**: Plainva opens only web links (`http://`, `https://`), mail addresses (`mailto:`) and phone numbers (`tel:`) — from a note, a table cell, a URL, email or phone property, the journal or a mail. Any other scheme (`javascript:`, `file:`, links into other apps such as `obsidian://`) does not open, and a message says so; on the desktop and on the phone alike.
- **Backlinks**: The **Backlinks** section in the right sidebar shows which notes link to the active one — grouped per source file, with a counter for multiple occurrences. Under each file every occurrence is listed with the headings and list items above it and the line itself; a click jumps right there. On the phone the note's context sheet shows the same places. The rows are ordered by **Title**; the sort button above them switches to **Last modified** or **Number of links**, choosing the same key again reverses the direction, and the choice is remembered on this device. Each place shows its line together with the line before and after it, as far as they belong to the same passage; the link itself stands in the link colour, and a long line is shortened around the link (on the phone as well).
- **Rename with link care**: When you rename a file in the file tree, Plainva updates every link to it across the whole vault (anchors like `#Section` are preserved) and reports: "N link(s) in M file(s) were updated to the new name." A link that reaches the note through the `title` of its properties stays as it is — that title does not change with the file's name.
- **Tags**: `#project` — or nested, `#project/website` — anywhere in the text is a tag. It is drawn as a small pill while you write and while you read, and a click on it opens the notes that carry it (on the phone: a tap while reading). What counts as a tag and how tags get a colour: [Search](Search.md).

## Links to a note from outside

Every note has an address that opens it from anywhere — a calendar event, a task in your provider's list, a mail, a bookmark, a chat or another app:

`plainva://open?vault=Work&path=Projects%2FPlan.md`

- **Copy link** puts that address on the clipboard: on the desktop in the note's ⋮ menu, the tab menu and the context menu of the file tree; on the phone in the note's menu and in a file's sheet.
- **At a heading or a line**: the block menu (the handle left of a block; on the phone the block sheet) and, on the desktop, the right-click menu of the editor offer **Copy link** — the address of exactly that heading or block — and **Copy block link** — a link for your notes such as `[[Plan#Goals]]` or `[[Plan#^k3x9qa]]`. A block without an ID gets one: Plainva writes ` ^k3x9qa` (six letters and digits) at the end of the paragraph or list item, for a table on a line of its own below it — as if you had typed it, so undo takes it back. Frontmatter, code blocks, formulas and empty lines get no ID. In the editor an ID stands faint at the end of its line, and as written while the cursor is in that line; read mode hides it.
- **Suggestions**: typing `[[Note#^` lists the block IDs the note already has, with the beginning of their text.
- **In an event**: **Link a note** in the event editor adds `[Title](plainva://open?…)` to the description. The event preview shows it as a chip with the note's name; a click opens the note.
- **Clicked in Plainva**: a `plainva://` link in a note, a mail, an event or a task opens the note in Plainva, on the desktop and on the phone. It is never handed to the system.

What a link can do, and what it cannot:

- It only **opens**. It never creates a note, writes, runs anything or changes a setting; parameters Plainva does not know are ignored.
- `vault` is the vault's **name** as Plainva shows it — never its folder on disk. On another device the link works when the vault has the same name there. If the name belongs to another vault on this device, Plainva asks before it switches; if no vault — or more than one — on this device has that name, it says so. Renaming a vault breaks the links that name it. If the vault is not on this device but the note is in the vault that is open, Plainva asks whether to open it there.
- `path` is the note's path in the vault. If the note has moved, or was renamed while its old name is still the `title` in its properties, Plainva finds it by the rule of the wiki links. Otherwise it says the note is not there.
- `heading=` or `block=` (one of the two) jumps to a heading or a block.
- A link opens notes, databases, images and text files — never a program or another file the system would open. Files and folders whose name starts with a dot — hidden files, Plainva's own folders — are never opened by a link. A link that waited for a vault is dropped after a minute.
- Links always start with `plainva://`. The development and Labs builds answer `plainva-dev://` and `plainva-labs://`, so they never take the installed app's links.
- The system learns the address when Plainva is installed (Windows installer, macOS app, deb or rpm package, Android, iOS). An AppImage without desktop integration is not registered; links clicked inside Plainva work there all the same.

## Properties (frontmatter)

The **Properties** section in the right sidebar shows the note's frontmatter as a form. Every property is one row: type icon, name, value, and at the right edge what the row can do — a lock on protected fields, on hover **Delete property** and the comment bubble. Values are edited in place and wrap instead of being cut off. **Add property** creates new ones; every property has a **Field type**:

| Group | Types |
|---|---|
| **Basic** | Text, Number, Checkbox, Date, Date & time |
| **Choice** | Select, Status, Multi-select |
| **Lists & relations** | List, Tags, Relation |
| **Web & contact** | URL, Email, Phone |

Choice types can carry fixed options with a **Color** and (for **Status**) a **Group**/stage — these option lists are managed in databases (`.base`), see [Databases (.base)](Databases_Base.md).

**Renaming:** a property's name is changed in its row — in this note only. Value, comment and order stay, and a name the note already carries (in any casing) is refused with a message. On the phone a tap on the property under **Note details** → **Properties** opens its sheet, with **Rename** at its foot (a long press offers it too). A database's column, by contrast, is renamed in all of its notes, see [Databases (.base)](Databases_Base.md).

Protected are the **OKF system fields** Plainva manages: `type` (the value is selectable from a dropdown of known types, name/field type/delete are locked) and — where older notes still carry it — `okf_version` (display only; since OKF 0.2 the field belongs in the root `index.md` alone). Background: [OKF](OKF.md).

### Status, stale notice and review mark (OKF 0.2)

Five optional properties from OKF 0.2 let a note say where it came from and whether it still holds — Plainva shows them without any setup:

- **Status badge:** if a note carries `status: draft` or `status: deprecated`, the document header shows the badge **Draft** or **Deprecated**. `stable` stays silent. A `status` column of your own with other values (say `Open`) is unaffected — it is an ordinary property and gets no badge.
- **Stale notice:** once `stale_after` has passed, **Marked as stale (since …)** appears above the note with **Open properties**. The notice changes nothing in the note; it only reminds.
- **Trust & provenance:** a section of its own in the properties panel summarises `generated` (Generated), `verified` (Verified), `sources` (Sources, clickable), `status` and `stale_after` (Stale after) and derives a level from them — **Not verified**, **Machine-confirmed** or **Reviewed by a person**. It shows while the AI is on on this device, or when the note carries such fields.
- **Mark as reviewed:** the button in that section appends your name with the current instant to the verified list (`human:<name>`); Plainva asks for the name once per vault and keeps it on this device only (changeable under **Settings → Vault → Notes & filing → Annotations → Your name (remarks and reviews)**). On the phone the same action lives in the note's context sheet.

Plainva sets `generated` and `sources` only where it creates notes itself — in the importer, in mail capture, in the task sync, when you keep an AI answer with **Keep as a note**, and when the AI creates a note or a database entry (as a draft you create, or at once with **Apply directly**); a note an external agent creates carries `generated` too. The editor never stamps, and existing notes are not stamped after the fact. The field contract is in the [File Format Reference](File_Format_Reference.md), the background under [OKF](OKF.md).

## Document icon and header color

Every note can carry an icon (Notion-style above the title, also visible in tabs and the file tree) and a full-width color stripe:

- In Live Preview, hover above the title: **Add icon** / **Add header color** (later: **Change icon** / **Change header color**) — or use the slash commands **Document icon** and **Header color**.
- The icon picker has two modes — **Emoji** and **Icons** — that work the same way: one head zone, one search, **categories** (tabs) in both modes, and a **Recently used** section that survives a restart.
- The icon set is about **400 curated icons** in ten categories (Knowledge & files, Work & tasks, Tech, People & contact, Creative & media, Everyday & home, Nature & weather, Travel & places, Money & numbers, Symbols & states). Search matches names and keywords.
- In icon mode you pick a **colour** at the top — the same palette as the header stripe, **A** for the default, the disc with the hue ring (**Custom colour …**) for a free value; it applies to the icon you tap next. The same grid appears wherever Plainva asks for a colour — on the phone too.
- Both are stored in the frontmatter under `plainva:` (`icon`, `icon_color`, `header_color`) — pure presentation that does not affect other programs.

## Templates

Set a **Template Folder** under **Settings → Vault → Notes & filing** (**Choose folder…** next to the field lets you pick the folder right inside the vault). Then insert templates via `Ctrl+Alt+T` or the slash command **Insert Template**. Templates fully define the content of new files — including frontmatter: if a template brings its own `type`, the template wins. When inserting into an existing note, the template's frontmatter is left out — only the content lands.

**Placeholders**: templates fill in named placeholders — no scripts, no expressions; none of it executes code.

| Placeholder | What it inserts |
| --- | --- |
| `{{title}}` | The note's title |
| `{{date}}`, `{{time}}` | Date and time; with your own format: `{{date:DD.MM.YYYY}}` |
| `{{date+7}}`, `{{date-1}}` | A shifted date, combinable with a format |
| `{{yesterday}}`, `{{tomorrow}}` | The day before, the day after |
| `{{weekday:monday}}`, `{{weekday:next friday}}` | That weekday of this or the following week; a format follows a second colon: `{{weekday:monday:DD.MM.}}`. Where the week begins follows your calendar setting |
| `{{daily}}`, `{{daily+1}}`, `{{daily-1}}` | A link to today's, tomorrow's or yesterday's daily note; with your own label: `{{daily+1:Tomorrow}}` — "today" is the day that is running by **The day ends at**; in a daily or meeting note, the day of that note |
| `{{folder}}`, `{{vault}}` | The note's folder, the vault's name as Plainva shows it (the name you gave it, otherwise on the desktop its folder) |
| `{{cursor}}` | No text — marks where the caret lands afterwards |
| `{{prompt:Label}}`, `{{prompt:Label\|Default}}` | Asks you for text (shown as *Label*) |
| `{{select:Label\|A,B,C}}` | Asks you with a list of choices |
| `{{date_prompt:Label}}` | Asks you for a date |
| `{{selection}}` | The selected text — when inserting a template |
| `{{clipboard}}` | The clipboard — it arrives as a **pre-filled question**, never unnoticed in the note |
| `\{{date}}` | The placeholder itself, unresolved |

**Language of dates**: weekday and month names (`dddd`, `MMMM`) follow the app language — in a German interface `{{date:dddd, D. MMMM YYYY}}` writes *Mittwoch, 29. Juli 2026*. A daily note's **file name** deliberately stays English: it has to match the format that created it, or Plainva stops finding the daily notes you already have.

**Inserting into a daily note**: a template you insert into a daily note fills `{{date}}`, `{{date+1}}` and `{{daily-1}}` with that note's day, not today — the same as when the daily note is created from its template. `{{time}}` stays the current time; in every other note `{{date}}` is today.

When a template asks something, Plainva asks **everything** in one dialog before the note is written — whether you insert or create; cancelling creates nothing. Only notes created in the background (the task sync, for instance) are never asked about: there the answers stay empty. A placeholder Plainva does not know stays visible — so a typo looks like a typo.

**On the phone** the same engine runs: placeholders are filled in, a template's questions arrive together in one sheet (cancelling creates nothing), and the folder → template and note type → template rules apply there as well — so a note in `Projekte/` starts the same way on both devices. The rules can be set on the phone too (**Settings → Notes & filing**), and `{{weekday:…}}` follows **Week starts on** under **Settings → Appearance** there; the setting belongs to the open vault and travels with it to your other devices, so the same template gives the same date on both.

**Template-only settings**: a template can carry settings that apply to the template itself — that its tasks stay out of the **Tasks** view, or which databases it belongs to. A note created from it does not inherit them. Notes you created from a template up to version 0.8.5 may still carry them; the [FAQ](FAQ.md) explains how to find them.

**Templates per folder**: under **Settings → Vault → Notes & filing → Templates** you map a folder to a template — every new note there then starts from it, without you choosing anything. The mapping also covers subfolders; when several match, the longest path wins (`Projects/Clients` beats `Projects`). You map a template to a **note type** the same way; it applies when no folder rule covers the note — folder beats type. **New note from template …** (right-click in the file tree, the command palette or the quick switcher) lets you pick one explicitly — that beats every mapping. The mappings live in the settings, not in the notes, and travel to your other devices through the settings sync.

Creating templates works from anywhere: the command palette (`Ctrl+P`) offers **Create new template** (a fresh template opens for editing) and **Save current note as template** (copies the open note into the template folder). Templates are ordinary Markdown files — edit, rename or delete them right in the file tree. On the phone both are in the command palette as well (`>` in the search field); for the second one, open it from the note's **⋮** menu → **Commands**.

## Daily notes

**Daily note** (sidebar) or a click in the **Calendar** creates today's note using your date format in the configured daily notes folder, optionally from a template.

A daily note can also hold a **journal**: short entries with a time (`- 14:05 Text`) under the heading **Journal**, written with `Ctrl+Shift+J` or **Journal entry** and read across all days in the journal view. They are ordinary list lines — see [Journal](Journal.md).

## Tasks, formulas, diagrams and footnotes

- **Task checkboxes**: `- [ ] task` renders as a checkbox everywhere — and in **read mode** you can click it: Plainva writes `[x]` or `[ ]` back into the file. A done task is shown muted and struck through — in the note just as in the task view.
- **Callouts**: a quote that starts with `> [!tip] Title` (or any of the 13 variants from the slash menu) is drawn as one card — a fine line in the callout's colour, a light tint and the title in that colour; without a title the card shows the name of its variant. It looks the same in the live preview, in read mode and on the phone; a plain quote keeps its bar.
- **Nested lists**: from the second level on, a fine line under each parent bullet shows which items belong together — in the live preview and in read mode.
- **Math (LaTeX)**: `$E = mc^2$` inline and `$$…$$` as a block render as formulas in read mode AND in the live preview (KaTeX). With the caret inside a formula you see the syntax; clicking a rendered formula opens it for editing. Only source mode always shows the raw syntax. You do not have to memorize the `$$…$$` block — the **Formula (LaTeX)** slash command (`/katex`) inserts it and places the caret inside. A wiki link `[[…]]` stays a link between dollar signs too: where one stands inside a formula, read mode and the live preview show that stretch as text with the link, not as a formula (for example `$A[[1,2]]$`).
- **Mermaid diagrams**: a code block with the language `mermaid` (fastest via the **Mermaid diagram** slash command, `/mermaid`) is drawn as a diagram in read mode and in the live preview — clicking the diagram shows the code for editing:

  ````markdown
  ```mermaid
  graph TD
    Idea --> Note --> Knowledge
  ```
  ````

- **Footnotes**: `Text[^1]` plus `[^1]: The footnote.` at the end — read mode renders the reference and the footnote apparatus with jump marks. The fastest way is the **Footnote** slash command (`/footnote`): it inserts the next free reference and jumps straight into the definition at the end of the note.
- **Tasks queries**: a fenced `tasks` block written for Obsidian is drawn as a task list in the live preview and in read mode — you can tick the tasks right there. The query itself stays untouched in the note; see [Tasks queries from Obsidian](Tasks.md#tasks-queries-from-obsidian).

## Right-to-left text

Arabic, Hebrew, Persian and other right-to-left scripts are set from right to left automatically — paragraph by paragraph, with no setting to switch. Every paragraph, heading, list item, quote line and table cell follows its first letter after the Markdown syntax: a paragraph that starts with an Arabic word runs from the right, one that starts with a Latin word from the left, and one note can mix both. Bullets, checkboxes, the quote bar and the indent move to the right with the text; the `x` in `- [x]` does not count as a word, so a finished task stays on the right. A line without letters (a number, a new empty list item) keeps the direction of the line above it.

- The same rule applies in **Live Preview**, **Markdown Source** and **Read Mode**, on the desktop and on the phone, and on the cards of the **Pinboard** and the **Journal**.
- Code blocks, formulas and the properties at the top of a note always stay left to right.
- The interface keeps its language and its layout: names in the file tree, in search results and in lists stay where they are and only show their characters in the right order.
- A paragraph that begins with a Latin word (a product name, say) runs left to right. Start it with a word in your language and it turns.

## Printing and saving as PDF

The editor's **⋮** menu and the command palette (`Ctrl+P`) have **Print / Save as PDF…**: printing always uses the read view (from live/source, Plainva switches into it first). In the system dialog you can pick "Save as PDF" instead of a printer.

## Exporting a note

- **Export as Markdown…** (editor **⋮** menu or command palette): saves a copy of the note anywhere via the system dialog — for example to hand it to another program. Linked attachments (images) are not copied along; Plainva shows a short notice when the note references any. If the note carries open annotations, Plainva asks first: **Include annotations?** — **As a list at the end (readable everywhere)** or **Marked in the text (CriticMarkup)**; the invisible anchor markers come out either way.
- **PDF**: use **Print / Save as PDF…** (above) and choose "Save as PDF" in the system dialog.

## Opening a note in another editor

Your notes are plain `.md` files, so any Markdown editor can open them. The editor's **⋮** menu has **Open in default app**, which hands the current note to the app your system uses for Markdown files (Byword, MacDown, VS Code and so on). Plainva keeps watching the file, so edits you make there appear here automatically.

## Images and attachments

- **Inserting**: slash commands **Internal image** (search & embed from the vault) or **Image (web)** (by URL). Also: simply **paste** a file from the clipboard (Ctrl+V) — an image just as much as a PDF or a spreadsheet. And you can **drag files from the file explorer into the editor**: images embed (`![[…]]`), other files are copied in and linked (`[[…]]`). Where these files land is a setting: **Settings → Your vault → Notes & filing → Attachments folder** (default `Attachments`, with a folder browser). Leave it empty to keep them beside the note, the way Plainva did before this setting existed. The folder travels with the settings sync, so both your computer and your phone file attachments in the same place.
- **Attach file…**: the slash command **Attach file…** and the same entry in the note's **⋮** menu open your system's file dialog; on the phone it is in the **＋** sheet as **File from device…**. The file is copied into the attachments folder — images embed (`![[…]]`), everything else is linked (`[[…]]`).
- **Sound plays**: an embedded audio file (`.m4a`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.webm`, `.flac`, `.aac`) shows a player instead of its name — in the editor, in reading mode, on pinboard cards and in journal lines. Attached audio is therefore embedded like a picture (`![[…]]`) rather than just linked. Plainva plays no video; an embedded `.mp4` shows as a file card (next point).
- **Other files as a card**: an embedded file that is neither a picture, a sound nor a note — `![[Lease.pdf]]`, a spreadsheet, an archive, a video — shows as a card with its name, size and folder, in the editor and in reading mode, on the computer and on the phone. **Open** hands it to the system: on the computer the program set for that type opens it, on the phone the share sheet offers the apps that can. Plainva shows no PDF inside the note. An addition such as Obsidian's `#height=600` after the name stays in the file and changes nothing. If the file is not in the vault, the card says that it was not found.
- **Embeds inside HTML** — an embed between HTML tags (`<p align="center">`, `<details>`) stays text in the editor as in reading mode and in Obsidian, which renders no Markdown inside HTML. Leave a blank line inside the element and the picture shows.
- **Linking**: type `[[` and Plainva suggests notes first, with your vault's files below them under **Attachments**.
- **Viewing**: image files (PNG, JPG, GIF, WebP, SVG, BMP, AVIF) open in the built-in image viewer with **Zoom in**/**Zoom out**, **Fit** and **Actual size (1:1)**.
- **Editing**: the **Edit** button opens the image editor with **Crop**, rotate/flip, **Resize**, drawing tools (**Pen**, **Arrow**, **Rectangle**, **Text**) plus **Undo**/**Redo**. Save in place or **Save as copy…**. Editable formats are PNG, JPG and WebP; other formats open view-only.
- **Text files** open inside Plainva: `.txt`, `.csv`, `.json`, `.yaml`, source code and the like. If your vault needs more, add the extensions under **Settings → Your vault → Notes & filing → More text files** — the list can only add, never take away. If the start of a file shows it is not text after all, Plainva does not display it and offers the default program instead: showing and saving it would damage the file. So does a file — a note included — that is written in another encoding than UTF-8, such as Windows-1252: Plainva shows **This file is not text** and writes nothing over it. A file opened this way keeps its line endings and its BOM when saved, as a note does — it is yours, not Plainva's. The one exception is a file with old Mac line endings (a carriage return on its own): Plainva saves it with LF the first time it is changed, and tells you so. While you edit, Plainva colours the text by its file extension — the same highlighting a fenced code block inside a note gets. The note tools stay off: no live preview, no properties header, no `[[links]]`, no "/" menu. Find and replace stays, because that is a text feature and not a note feature. On the phone, **More text files** sits in the same place.
- Other attachments open in the system's default program on a single click — in the file tree just as via a `[[link]]`, a bookmark or search.

## What about Obsidian?

Everything stays standard Markdown with standard frontmatter. Obsidian opens the files fully; it shows the bundled `plainva:` key as a non-editable object in its properties panel — that is intentional and harmless.

## See also

- [Databases (.base)](Databases_Base.md) — notes as a table, board or calendar
- [OKF](OKF.md) — what `type`, the bundle version and the OKF 0.2 fields mean
- [Search](Search.md) and [Keyboard Shortcuts](Keyboard_Shortcuts.md)

## Formatting a selection

When a selection spans multiple lines, **bold**, *italic*, strikethrough, highlight, and inline code are applied separately to every non-empty line. List, quote, heading, and task prefixes stay outside the inline markers. Links remain single-line because a multiline link label is not portable Markdown.

An ATX heading and a GFM task are alternative block types, so Plainva does not write an invalid hybrid. Inline formatting works in both; use `- [ ] **Important task**` for an emphasized task title.

## Embed sections and blocks

`![[Note#Heading]]` displays the section and its subheadings up to the next heading of the same or higher level. `![[Note#^block-id]]` displays the addressed paragraph, list item or the block preceding a standalone block ID. A regular `[[Note#^block-id]]` link also jumps there in read mode.

For repeated headings, use a unique heading chain (`#Project#Result`) or a numbered anchor (`#result-1`). Missing or ambiguous targets show a message. The source stays accessible from the embed. Nesting is bounded; code examples do not execute embeds. On a phone, the card displays the selected section or block without the four-line truncation of the general note preview. Existing files are not changed.

## Using lists

A list item folds only after a completed tap or click on its bullet. Dragging, scrolling, a cancelled contact or a multi-finger gesture does not fold it. Indentation stays stable when changing fonts or using narrow windows; source text, tabs and cursor position are preserved.

## Selection toolbars stay in view

On the desktop the formatting toolbar follows your selection while scrolling and stays inset from the screen edges; when space is limited it moves to the other side of the selection or wraps its buttons. On the phone nothing floats over a selection, where the system's own menu appears: while you write, **Inline code**, **Highlight** and **Link** join the editing toolbar as long as text is selected; while you read, **Copy**, **Select all** and the available editing, comment and AI actions sit in a bar at the bottom of the screen, each as its symbol with a short word below.

## Complete property names and values

When adding a property, known names show their type and usage count. Existing and reserved names are excluded. The governing database type takes precedence, followed by the indexed type and the local type registry. Text and list suggestions come from the note’s folder; “Search the entire vault” widens the scope. Lists offer individual values. Defined database options remain exclusive, even when the list is empty. Free input remains available; only a confirmed edit changes the note. Text and lists keep their type. This applies to note properties and database cells on desktop and mobile.

### Open image

**Open image** is available for local images in reading mode, live preview and the image context menu. In the mobile viewer, use two fingers, a double-tap or the zoom buttons; **Reset zoom** shows the whole image. Back returns to the note. Long-pressing an embedded image keeps the operating system’s image actions, and selecting a region for a comment still works.

## Very large notes

A note can grow so large that a device can no longer read it formatted: a table of thousands of rows, a list of tens of thousands of items, megabytes of text in one paragraph. So that it still opens on every device, Plainva then reads its heaviest parts as plain text. On a computer that limit lies about four times as high as on a phone, which has less memory. Above the note it says **This note is very large. Part of it is shown as text.**; the ⓘ next to it explains what that means, and **Go to that part** takes you to the first such place in the editor.

All that is missing in these parts is the formatting: tables, lists, links and emphasis appear as their source. Otherwise the text counts like any other: search finds it, its links appear in backlinks and the graph, its tags and tasks are found, and when you rename a note, Plainva rewrites its links too. If the characters `]:` stand anywhere in such a note — in a footnote (`[^1]: …`), a reference (`[1]: https://…`), but in code as well —, Plainva at times does not read links and tags in paragraphs with square brackets: what a footnote or a reference elsewhere in the note makes of those brackets, Plainva cannot know there. When you rename a note, Plainva says if it leaves links there. Headings and properties are kept as long as possible; a heading with a reference such as `[text][1]` may appear in the outline, in search and as a link target as it is written, if the heading itself or the definition stands in a part shown as text. Split the note into several and everything is formatted again.

Some parts Plainva does not read even piece by piece; then it says **Part of this note is shown as text, and its links are not read.** above the note. That happens with a single paragraph too large even for that (from about a quarter of a megabyte without a blank line, in a quote as well; in a quote whose depth changes from line to line, from about 100 kilobytes; on a computer these limits are at least one and a half times as high), and with a block that cannot be split at the items of a list, such as a long list under one single item, and with the rest of the note behind a single line of more than about 50 megabytes (on a computer, about 200). Rarely, Plainva cannot tell for certain how a note is built; then everything below its properties is such a part. The links of such a part are then missing from backlinks and the graph, and renaming a note leaves them as they are; if such a part names the renamed note, Plainva says that references to the old name may remain. Search still finds it, and its tasks are found; its tags Plainva does not find in every such part, so that no wrong one is added. **Go to that part** takes you there. Split the note into smaller ones, and it is read again — a long paragraph also once you split it with blank lines, a long quote once you split it into several quotes (with a wholly empty line, without `>`), a long list under one item also once you move its items up a level.

While you write in such a note, a part shown as text stays text until the note has become clearly smaller: a single character does not make it jump back and forth between text and formatting.

Reading a very large note for the first time can take longer than before, for example when many headings and tasks follow each other without blank lines, or with a long quote without blank lines, which Plainva reads as text.

**Measure memory** under **About & diagnostics** finds out how large a note your device can read: Plainva reads generated notes of growing size and remembers the largest the device could read. The result goes into the diagnostics export, without the content of any note; measuring takes up to a minute. If the device ends the app while measuring, Plainva shows afterwards at which size it ended.
