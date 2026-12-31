# File Format Reference

Last reviewed: 2026-12-31

This page is the precise, on-disk contract for **every file in a Plainva vault**. It is written so that a tool — or another program, script or AI assistant — can read and safely edit vault files directly, without going through Plainva's user interface. If you only use the app, you never need this page; the [other guide pages](README.md) cover normal use.

Everything here is plain UTF-8 text. Notes are Markdown with YAML frontmatter; databases are YAML. Nothing is proprietary and nothing is hidden.

## Golden rules (read first)

1. **The note is the source of truth. A `.base` is only a view.** Property *values* live in the frontmatter of the individual notes — never inside the `.base`. To change a value, edit the note.
2. **Notes stay Obsidian-native.** In note frontmatter, only ever write plain scalars and lists (string, number, boolean, ISO date, YAML list). Never write a nested object or an "active/selected" flag into a note.
3. **A `.base` uses only Obsidian's five top-level keys** (`filters`, `formulas`, `properties`, `summaries`, `views`). Obsidian does not understand any other top-level key. That is why everything Plainva-specific goes under nested `plainva:` sub-keys.
4. **Preserve what you do not understand.** Unknown keys must survive a read/write round-trip unchanged. Do not "clean up" keys you do not recognize.
5. **Write UTF-8. A new file gets LF line endings and no BOM; a file that is already there keeps the ones it has.** Plainva does the same: what it creates starts with LF and without a BOM, and what it finds keeps its line endings and its BOM — edit a note and only the lines you changed change. A file that mixes both kinds of line ending is brought to the kind most of its lines have the first time it is edited. A carriage return on its own as a line ending — what old Mac files have — is read but not kept: the first time such a file is changed, Plainva saves it with LF (with CRLF if most of its other line endings are CRLF) and tells you so.

## The vault at a glance

A vault is an ordinary folder. The file types you will meet:

| File | What it is | Editable as text |
|---|---|---|
| `*.md` | A note: YAML frontmatter + Markdown body | Yes |
| `*.base` | A database view over notes (YAML) | Yes |
| `index.md` | A folder's managed table of contents (reserved name) | Yes, with care — see [index.md](#indexmd-folder-table-of-contents) |
| `log.md` | Reserved name, currently unused | Leave alone |
| images, PDFs, … | Attachments | No (binary) |
| `.plainva/` | Plainva's internal folder (backups, state) | **No — never touch** |

Reserved names `index.md` and `log.md` are never regular notes; do not create ordinary content under those names.

Dot files and dot folders — a name that starts with a dot, such as `.notes.md` or `.attachments/` — belong to the vault: Plainva keeps them in its index and syncs them like any other file, but does not show them, as in Obsidian. They appear in no search, file list, graph, suggestion, backlinks list, tag list, task list or database. A link that names one still opens it. Plainva's own `.plainva/` and Obsidian's `.obsidian/` keep their own rules.

---

## Notes (`.md`)

A note is a Markdown file. An optional YAML frontmatter block (between two `---` lines) at the very top holds its properties; the Markdown body follows.

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

A block may be empty: `---` directly followed by `---` is a block without properties, not two dividers — the note's text begins on the line after it. Plainva leaves no empty block behind: when the last property is removed, the two `---` lines go with it. They only stay where the text itself begins with a `---` line, which would otherwise be read as the start of a block. A block that holds nothing but a comment stays, with the comment.

A block Plainva cannot read as properties is left exactly as it is: text between the two `---` lines that is not YAML, or YAML that is a list instead of `key: value` lines. A single line of text, a number or a set (`!!set`) between the two lines is such a block as well: search, links and databases read no property from it either. **Properties** says so instead of showing no properties, and changing a property of such a note — there, in a database, on a pinboard, in the task list, or its icon and colour — changes nothing and says so: **Property could not be saved**, followed by the reason. Correct the block in the note's text and the change goes through. A single value in an unexpected form does not make a block unreadable: Plainva reads it as what is written there — an empty `tags:` is a note without tags, a number among the tags (`- 2024`) is the tag `2024`, a number as `title` is that title, and a `timestamp` that is a date is a property like any other. `tag` and `alias` in the singular are ordinary properties — as in Obsidian since 1.9 —, so a tag is only what stands under `tags`.

### OKF frontmatter fields

Plainva follows OKF (Open Knowledge Format), a minimal convention — currently **version 0.2**. One top-level field is required, everything else is optional:

| Field | Type | Meaning |
|---|---|---|
| `type` | string | What kind of document this is (`Note`, `Daily Note`, `Project`, …). The only field OKF actually requires. |
| `generated`, `verified`, `sources`, `stale_after`, `status` | see below | The trust and lifecycle fields of OKF 0.2 — all optional; see "Trust and lifecycle" right after this section. |
| `okf_version` | string | **Root `index.md` only**: the version of the convention the whole vault follows, e.g. `"0.2"` (quoted so YAML keeps it a string). Plainva used to write this field into individual notes up to OKF 0.1; since 0.2 it no longer does. Existing entries are not an error — the bundle upgrade can remove them on request. |

A file **without** `type` still opens fine; it is simply "not OKF-conformant". An `okf_version` that is missing from a note — or still present in one — is not a violation. When you create a new note, adding `type` is good practice — nothing more is needed. See [OKF](OKF.md) for the full rationale.

### Trust and lifecycle (OKF 0.2)

OKF 0.2 adds five **optional** top-level fields with which a note says where it came from, whether someone reviewed it, and whether it still holds. Plainva reads all of them; it writes them under fixed rules (see below).

| Field | Shape | Meaning |
|---|---|---|
| `generated` | object `{ by, at }` | Who produced the note and when. `at` is an ISO 8601 instant in UTC (`2026-08-21T10:11:12Z`). |
| `verified` | list of `{ by, at }` | Who reviewed the note. A list, because every review is appended — the review history stays; the newest entry counts. |
| `sources` | list of `{ resource, id?, title?, … }` | What the note was made from. `resource` is an identifier (a URL, `mid:<Message-ID>` of an email, a file path); further keys are allowed. |
| `stale_after` | date (`2026-12-31`) or instant | From when the content counts as stale. Pure information — Plainva shows a hint and changes nothing. |
| `status` | `draft` \| `stable` \| `deprecated` | The lifecycle state. Exactly these three values; `draft` and `deprecated` appear as a badge, `stable` stays silent. |

**Actors** (`by` in `generated` and `verified`) follow a convention: a person is `human:<name>`, a program is `<producer>/<version>`. Plainva writes `plainva-import/<version>`, `plainva-mail-capture/<version>`, `plainva-task-sync/<version>` and, for the AI, `plainva-ai/<model>` — and, for a review, `human:<your name>`. When another writer creates the note, it carries that writer's id on this device: `mcp:<client>` for a program through Plainva's MCP server, `acp:<agent>` for an external agent, `script:<name>` for a script.

Example of an imported, later reviewed note:

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**Write rules — who sets what:**

- `generated` and `sources` are written only by Plainva's **machine** write paths: the importer (one instant per run; the import report carries it too), mail capture (with `sources: [{ resource: "mid:<Message-ID>" }]` when the message has a stable Message-ID), the task sync (only when it creates a note — a later sync leaves the stamp alone), **Keep as a note** on an AI answer (with the pages, notes and pictures it read as `sources`), and every note and database entry that the AI, a program through the MCP server or a script creates as a draft — whether you create the draft or it is made at once with **Apply directly** (with `sources` where the draft names some). A note an external agent creates carries only `generated`. A change to an existing note never stamps.
- `verified` is written only by **Mark as reviewed** (desktop: the **Trust & provenance** section of the properties panel; phone: the note's context sheet) — and it appends instead of overwriting.
- The editor never touches any of these fields on its own, and **existing notes are never stamped after the fact**. A missing field just means: no statement.
- `status` and `stale_after` are yours to set (as a property or directly in the frontmatter). A value outside `draft`/`stable`/`deprecated` — say the `status: Open` column of a task database — is **not** a lifecycle state but an ordinary property; Plainva shows no badge for it.
- Tools and scripts that create notes should set `generated` with their own actor (`<your-tool>/<version>`) and round-trip trust fields they do not know unchanged.

### Property value serialization

Each frontmatter key is one property. Write the value in the native YAML form for its type:

| Property type | YAML form | Example |
|---|---|---|
| Text | scalar string | `title: Hello` |
| Number | number | `priority: 3` |
| Checkbox | boolean | `done: true` |
| Date | ISO date string | `due: 2026-07-20` |
| Date & time | ISO datetime string | `at: 2026-07-20T14:30:00` |
| List | YAML list of strings | `authors: [Ada, Alan]` |
| Tags | YAML list of strings | `tags: [project, active]` |
| Select / Status | single scalar string | `status: Done` |
| Multi-select | YAML list of strings | `labels: [urgent, later]` |
| URL / Email / Phone | scalar string | `site: https://example.org` |
| Relation (single) | wiki-link **string** | `project: "[[Project Alpha]]"` |
| Relation (multiple) | YAML list of wiki-link strings | `related: ["[[A]]", "[[B]]"]` |

The "active" value of a Select/Status property is just that plain scalar. The *palette of allowed options* and their colors do **not** live in the note — they live in the governing `.base` (see [Options and colors](#options-and-colors)). This keeps the note 100 % Obsidian-native.

> Quote wiki-link values (`"[[X]]"`). Unquoted `[[X]]` is a YAML flow sequence and will not parse as you intend.

### The `plainva:` namespace in notes

Plainva-specific note extras are bundled under a single `plainva:` key so other editors can ignore them:

| Key | Value | Meaning |
|---|---|---|
| `icon` | emoji grapheme, or `lucide:<kebab-name>` | Document icon (Notion-style) |
| `icon_color` | hex color (`#rgb` / `#rrggbb` / `#rrggbbaa`) | Tint for a `lucide:` icon (emoji ignore it) |
| `header_color` | hex color | Full-width header stripe |
| `tasks` | `false` | Exclude this note's checkboxes from the [Tasks view](Tasks.md) |
| `templateFor` | list of wiki links to `.base` files | Assigns a **template** to the listed databases (meaningful only for notes inside the template folder) |
| `pim` | mapping (see below) | Anchor tying the note to an external calendar event, task or email |
| `events` | list of mappings (see below) | Links a database entry to the appointment it was put in the calendar as |
| `ai` | mapping `{cloud, web}`, each `allow` or `deny` | AI privacy policy of this note (see below) |

All of these are optional. If you write none of them, omit the `plainva:` key entirely. Invalid values are ignored on read, never treated as an error.

`pim` is the anchor of the PIM integrations (see [Calendar & external tasks](Calendar_and_Tasks.md) and [Email capture](Email_Capture.md)). It is a small mapping written by Plainva when a note mirrors an external object: `uid` plus where it came from, and depending on the kind `calendar` (meeting notes), `kind: task` + `list` (synced tasks) or `kind: email` + `mailbox` (captured mails). Tools should preserve it unchanged; deleting the anchor merely detaches the note from its remote object (nothing is deleted remotely by that). Example:

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**What describes the origin.** For a task, `uid` and `list` are what count — a `uid` is unique at ONE provider, not across two. `provider` (`google`, `microsoft`, `caldav`) and `identity` (the verified account identity, where the provider offers one) narrow it further, and both survive a reconnect. `account` is the LOCAL account id: Plainva still writes it so older versions can read the anchor, but no longer compares it — it is minted fresh on every connect, which is precisely why a reconnected account used to import its tasks a second time. If you write anchors yourself, set `uid` and `list`; `provider`/`identity` are recommended, `account` is not needed. `recurring: true` is added to a task anchor once Plainva has seen the provider bring the task round again (done, then open again under the same `uid` with a later date — or, where the provider itself says the task repeats, as a reminder on the iPhone does, simply open under the same `uid` with a later date). The key is purely informational, is never compared, and may be removed.

**The file name is not part of the identity.** A mirrored task is named after its title (`<title>.md`, with the same title `<title> 2.md` and so on); matching goes by the anchor alone. Tools may rename and move the file as long as the anchor stays. Names of the form `<title> — <16 or 64 hex digits>.md` come from the Plainva versions of 12–24 September 2026: the digits are the start of a SHA-256 over provider, identity, list and `uid`. The tasks view offers once to rename them after their titles — only when the digits match the anchor in the same file.

`events` is written by **Add to calendar** (see [Calendar & external tasks](Calendar_and_Tasks.md)): one mapping per appointment the entry was put in the calendar as. Example:

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` is the appointment's id at the provider, `account` the local account id and `calendar` the calendar it was created in. `dateField` names the property that holds the entry's date: when the appointment is moved, Plainva writes the new date there. `start` is the date (`YYYY-MM-DD`) or date and time (`YYYY-MM-DD HH:MM`) last written there, in the clock time of the device that wrote it. `at` is the appointment's start as an instant in UTC, to the minute, in exactly the form `YYYY-MM-DDTHH:MM:00Z`. Plainva writes it only for a timed appointment whose start is a fixed instant, and never for an all-day appointment or one without a time zone of its own. A move is judged by `at`, so the same appointment read in another time zone is not a move. Plainva takes `at` only from the appointment itself, never from `start`.

Tools should leave `at` unchanged. An entry without `at` was written before `at` existed: Plainva compares `start` with the appointment's clock time and, where they agree, fills `at` in from the appointment. A value not in exactly that form counts as absent. A value in that form but changed to another instant cannot be told from a real one: the next sync takes it for a move and writes the appointment's actual date, `start` and `at`. The changed value never becomes the date. Changing the date property or `start` by hand writes nothing to the appointment. Where the entry carries `at`, the next sync leaves both until the appointment itself moves. Without `at` (an all-day appointment, one without a time zone of its own, an older entry), Plainva compares `start` with the appointment's time and, where they differ, writes the appointment's date back. An entry without a valid `uid` or `dateField` is ignored. Removing an entry from `events` only detaches the note from its appointment; nothing is deleted at the provider.

`templateFor` is the field contract of the template assignment (see [databases](Databases_Base.md)): on a note inside the template folder it lists the databases whose **Entry** menu shows the template by default. Values are whole wiki links including the `.base` extension — bare (`"[[Tasks.base]]"` matches the file of that name in any folder, so it survives pure folder moves) or path-qualified (`"[[Projekte/Tasks.base]]"` matches exactly that path). Plainva writes bare links and only qualifies when two same-named `.base` files exist. A scalar instead of a list is tolerated. When an entry is created from the template, `templateFor` — unlike the other `plainva:` keys — is **not** copied into the new note.

### AI privacy policy (`plainva.ai` and `.agent/`)

`plainva: { ai: … }` says where the note's content may go when AI is involved:

- `cloud: deny` — never to a cloud AI recipient: no text, title, file name, link text or summary of it. Local models on the device stay allowed.
- `web: deny` — never in a task that also uses web access.

```yaml
plainva:
  ai:
    cloud: deny
```

Rules for whole folders live in `.agent/policy.yml`. The note's own value wins, otherwise the nearest folder rule:

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

Besides `cloud` and `web` a folder can carry `write: direct` — **Change without asking**: the AI assistant may change and create notes there directly. `write: ask` takes that back for a subfolder; without the key every folder asks. It is no privacy rule and stands in no note.

`true`/`false` are read as `allow`/`deny`; any other value is ignored and never widens anything. The rest of the hidden `.agent/` folder — skills (`skills/<name>/SKILL.md`), memory and conversation notes — belongs to Plainva's assistant. Plainva does not follow a file there that is new or changed until the user has approved it on that device, so a tool should not write into `.agent/` unless the user asked for exactly that.

### The assistant's memory (`.agent/active_memory.md`, `.agent/MEMORY.md`)

Two Markdown files hold what the assistant should know about the user: `.agent/active_memory.md` goes into every new conversation, `.agent/MEMORY.md` is looked up when a question needs it. An entry is a top-level list item (`-`, `*` or `+`); indented lines continue it, headings group entries, and a YAML block at the top of the file and fenced code are skipped. What Plainva knows about an entry stands in one HTML comment behind it:

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — the day the entry was added (`YYYY-MM-DD`).
- `by` — `user`, or `assistant` for a draft the user accepted.
- `source` — the title of the conversation a draft came from.
- `deny` — `cloud`, `web` or both: the recipients the entry is kept from, as for a note.

A tool that writes an entry keeps it to one line of at most 500 characters and leaves the comments of other entries as they are. A comment that is damaged — not closed, there twice, or naming a rule Plainva does not know — keeps the entry from every model. An entry without a comment has no rule of its own, so a tool must never drop the comment of an entry it rewrites. What the assistant should do is not written here: rules are lines of `AGENTS.md`.

### The learning log (`.agent/logs/learning.md`)

One line for everything that was accepted from a suggestion of the assistant — a new skill, other instructions for a skill, a rule in `AGENTS.md` — and for every return to an earlier version of a skill: the minute, what changed, and the title of the conversation it came from. Plainva adds lines and reads none of them back.

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

The file is a list under a heading and can be shortened or deleted. It holds no word of the model that made the suggestion and never its name. Past 100,000 characters Plainva drops the oldest lines of the list.

### Links

- **Wiki link:** `[[Note name]]` — resolved by note name across the vault. With a heading anchor: `[[Note#Section]]` — a click opens the note **at that heading**; `[[#Section]]` jumps within the current note, and a GitHub-style slug (`[[Note#cool-header]]`) resolves as well. With a block reference: `[[Note#^id]]` for a line that ends in `^id`. With display text: `[[Note|shown text]]`.
- **How a wiki-link target is resolved** — the same for a click, an embed, a relation, the graph and the backlinks, on desktop and phone. In this order: (1) an explicit path — `/Folder/Note` from the vault root, `./Note` or `../Folder/Note` from the folder of the linking note — and nothing else for such a target; (2) the vault path as written — a file spelled exactly so —, then the note at that path (`.md`); (3) the end of a note's path: the file name alone, or with folders in front of it (`Clients/Letter` finds `Projects/Clients/Letter.md`); (4) a file that is not a note (`plan.pdf`, `Tasks.base`, `LICENSE`), by its path or the end of its path — after the notes, so a target without an extension means a note wherever one answers; (5) the `title` of a note's properties. Names are compared without regard to letter case, and a composed and a decomposed spelling of a letter count as the same name. Where several files match: the spelling as written first, then the path read from the linking note's folder (for a bare name, the note beside it), then the shortest path, then alphabetical order. Steps 1 to 4 are also how Obsidian finds a file, though it may pick a different one where several share a name; a link by `title` (step 5) only works in Plainva — Plainva's own pickers therefore write the file name.
- **Markdown link:** `[text](target)`. The target is read from the folder of the linking note first — the file spelled exactly so, then the note at that path (`.md`); where nothing lies there, it is resolved like a wiki-link target (steps 2 to 5 above: the path from the vault root, the end of a path, a file that is not a note, the `title`). An explicit path — `/Folder/File`, `./File`, `../Folder/File` — names one place, and nothing else is tried for it. A target that ends in `/` names a folder and leads to its `index.md`. Percent-encoding is decoded (`My%20letter.md`), angle brackets and a title are read as in CommonMark (`[x](<My letter.md> "Title")`), and the first `#` that is written starts a fragment: with `[text](#cool-header)` or `[text](other.md#cool-header)` the click lands on the heading; a `#` that belongs to a file name is written `%23`. Links in any of Obsidian's three formats — shortest path, relative path, absolute path in vault — resolve this way; where one file lies at the path from the linking note's folder and another at the same path from the vault root, Plainva takes the first, as a Markdown reader outside the app does. Plainva itself writes relative, percent-encoded Markdown links (folder overviews, prepared overviews). The answer is the same for a click, the graph and the backlinks, on desktop and phone.
- **Backlinks** are derived automatically, including from frontmatter wiki-links (that is what makes relations show up as backlinks).

---

### Dependencies (`blockedBy`)

An ordinary note property — not in the `plainva:` namespace — following **RFC 9253**, the vocabulary the TaskNotes plugin also writes:

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # wiki link to the predecessor
    reltype: FINISHTOSTART        # RFC 9253 vocabulary
    gap: P1D                      # optional ISO-8601 lag
```

- Store **one direction only** (the successor names its predecessors). The reverse is derived; a stored pair is two facts that can disagree.
- `reltype` may be `FINISHTOSTART`, `FINISHTOFINISH`, `STARTTOSTART` or `STARTTOFINISH`. Plainva **evaluates and draws only `FINISHTOSTART`**; the rest round-trip untouched.
- `gap` is an ISO-8601 duration and optional.
- Do not write a cycle. Plainva refuses one and names the path it would close.

## Databases (`.base`)

A `.base` file is YAML. It stores a *view* over notes — which notes (sources), how to show them (views), how to filter and sort, and the column schema. It stores **no note values**. The format is compatible with Obsidian's Bases plugin.

### Hard rules — break one and Obsidian rejects the whole file

- **Only these top-level keys:** `filters`, `formulas`, `properties`, `summaries`, `views`. Never add another top-level key. (Historically a top-level `columns:` key broke every file — do not reintroduce that pattern.)
- **Every view needs a non-empty string `name`.**
- **A `filters` object carries exactly one of `and` / `or` / `not` at each level** — never two side by side.

Plainva itself heals older files that violate the last two rules the next time it saves them, but a tool writing directly must get them right.

### Property identifiers: when to use the `note.` prefix

This trips people up, so it is explicit:

| Where | Form | Example |
|---|---|---|
| Keys of the `properties:` map | prefixed | `note.status`, `file.name` |
| A view's `order:` list | prefixed | `[file.name, note.status]` |
| A view's `sort[].property` | prefixed | `note.due` |
| Inside **filter** expressions | **bare** | `status == "Done"` |
| Inside `plainva` sub-keys (`groupBy`, `dateField`, `endField`, `subItemsProperty`) | **bare** | `groupBy: status` |

Rule of thumb: the *Obsidian-facing* structural fields use `note.<key>` (and `file.<x>` for built-ins like `file.name`, `file.folder`, `file.mtime`); everything inside a **filter formula** or a **`plainva` block** uses the bare frontmatter key.

### Top-level keys

- **`filters`** — which notes belong to this database. In Plainva this holds only the **sources** (folder/tag); property filter conditions are stored per view under `views[i].filters`. See [Filters](#filters).
- **`properties`** — the column schema, keyed by property id. Native Obsidian sub-keys like `displayName` (column header label) are allowed and preserved; all Plainva richness lives under `properties[id].plainva`.
- **`views`** — an ordered list of views. Each needs a `name` and a `type`.
- **`formulas`** — an Obsidian feature. Plainva does not author these but preserves them untouched.

### The `plainva:` sub-key map

Everything Plainva-specific is namespaced. Three locations:

**`properties[<note.key>].plainva`** — per column:

| Key | Value | Meaning |
|---|---|---|
| `input` | one of the input types below | The column's field type |
| `options` | list of option objects | Curated values for select/status/multiselect |
| `relationBase` | vault-relative `.base` path | Relation target database (see [Relations](#relations-the-two-sided-contract)) |
| `relationLimit` | `one` | Cardinality: single link. Omit for unlimited. |
| `reverseOf` | `{ base, property }` | Marks a **computed reverse-relation** column (no `input`) |
| `rollup` | `{ through, of, fn, where }` | Marks a **computed rollup** column (no `input`) — see below |
| `previousKeys` | list of former bare keys (max. 8) | Rename trail: lets a comment anchored to this column find it again after a rename. Preserve it; never invent entries. |

**`views[i].plainva`** — per view:

| Key | Value | Meaning |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | Plainva-only view kind (see below) |
| `groupBy` | bare property key | Board grouping column |
| `dateField` | bare property key | Calendar/timeline start date |
| `endField` | bare property key | Timeline end date |
| `coverImage` | bare property key | Gallery cover-image property |
| `subItemsProperty` | bare property key | Self-relation parent column for sub-item nesting |
| `widths` | map of id → px | Column widths |
| `dateFormat` | string | Per-view date format (`default` is implicit — omit it) |
| `boardColorMode` | `column` | Board: tint the whole column with its group's colour (`chip` — the header chip only — is implicit; omit it) |
| `boardLaneBy` | bare property key | Board swimlanes: the second grouping axis |
| `boardWipLimits` | map of group value → number | Board: work-in-progress limit per column |
| `colorBy` | bare property key | Timeline bars and board cards take this property's option colour (on the board a note's own colour wins) |
| `pinboardOrder` | list of vault-relative paths | Manual order of the UNPINNED pinboard cards |
| `pinboardPinned` | list of vault-relative paths | Pinned cards; the list order is the section order |
| `pinboardFilterBy` | `tags` or a bare multi-select key | Label source of the pinboard's chip bar (`tags` is implicit — omit it) |

Besides the `plainva` block, a view may carry a native **`views[i].filters`** object — the **per-view property filters** (same single-rooted `and`/`or`/`not` grammar as the file-level `filters`). Plainva stores property filter rules here, one set per view, so each view filters independently; the file-level `filters` then keeps only the sources. Obsidian applies `views[i].filters` per view natively.

**`views[0].plainva`** — file-wide keys, allowed **only on the first view**:

| Key | Value | Meaning |
|---|---|---|
| `fileIconColor` | hex color | Tint of the database icon (tree/tabs/header) |
| `newItemFolder` | vault-relative folder | Where the "New" button stores new items |
| `newItemTemplate` | vault-relative `.md` path | Default template for new items |
| `contextFilters` | list of bare property keys | Self-reference ("this note") filters — see below |
| `taskList` | `"<account id> <list id>"` | Provider task list new tasks are also created in — see below |

`contextFilters` is Plainva's equivalent of Notion's "this page" filter. Each entry is a property key; when the database is embedded in a note, its rows are scoped to that host note through that property (resolved via the link index — an owning/plain-link property matches rows pointing at the host, a computed reverse column matches what the host points at). It is deliberately **not** written into the native `filters`, so Obsidian ignores it and shows all rows; opened standalone in Plainva it is also dropped (no host) and shows all rows. Multiple entries AND-combine.

`taskList` names the task list where a task **created in Plainva** is also created at the provider (Google Tasks, iCloud reminders, Microsoft). The value is the account id and the list id separated by the **first** space — a CalDAV list id may itself contain spaces. Without the key a new task stays a plain note. If the value no longer resolves (account removed, list deleted), Plainva behaves as if the key were absent rather than guessing a different list. Obsidian ignores it.

### Input types

`plainva.input` is one of:

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

A computed **reverse** column has **no** `input` — it is identified solely by `reverseOf`.
A **`rating`** column holds a plain **number** in the file — `mood: 4` — and is drawn as marks. Two optional subkeys steer that:

```yaml
    note.mood:
      plainva:
        input: rating
        ratingMax: 5        # 1 to 10, default 5
        ratingGlyph: "★"      # one character, default a dot
```

Sorting and filtering work as they do for `number`. Obsidian does not know `rating` and shows the column as a number — which is what it is.

**`file.day`** is a virtual field: the day a daily note's **file name** stands for, per the vault's folder and format. It stands in **no** note, is computed when a query runs, and is read-only; the only place it can be used is as the `dateField` of a calendar or timeline view. Obsidian does not know it — a view that uses it stays empty there.

### Rollups

A **rollup** column has **no** `input` either. It computes a value from the notes a link column of THIS database points at:

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # a relation OR reverse column of this database
        of: status             # a property of the linked notes
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn` is one of: `count`, `countWhere`, `percentWhere`, `sum`, `average`, `median`, `min`, `max`, `earliest`, `latest`, `checked`, `unchecked`, `empty`, `filled`, `unique`.
- `of` is omitted only for `count`. `where` is allowed only for `countWhere` and `percentWhere`, where it is required.
- An empty operand (`value: ""`) is the is-empty operator, exactly as in the filters.
- **The value lives in no file.** Never write it into frontmatter — it is recomputed on every query, and a written value would be wrong from the first change onwards.
- An incomplete or unknown rollup is **dropped** on read rather than treated as an error: the column stays empty, the file opens.
- Obsidian does not know the key and shows the column empty. The file stays valid.

### Options and colors

Select/Status/Multi-select columns may carry a curated option list. Each option:

```yaml
options:
  - value: Open          # required
    color: amber         # optional palette name (see below)
    group: Active        # optional; STATUS only — orders options into stages
  - value: Done
    color: green
    group: Closed
```

`color` is a **palette name**, not a CSS color. Valid names: `gray`, `teal`, `blue`, `green`, `amber`, `coral`, `purple`, `pink`. An unknown color falls back to a value-derived color.

### View types

`views[i].type` on disk is a native Obsidian type. Plainva-only renders are written as `type: table` plus a `plainva.render` hint, so Obsidian degrades them to a plain table:

| You want | On-disk `type` | `plainva.render` |
|---|---|---|
| Table | `table` | — |
| List | `list` | — |
| Gallery | `cards` | — |
| Board | `table` | `board` |
| Calendar | `table` | `calendar` |
| Timeline | `table` | `timeline` |

### Filters

`filters` selects which notes are in the database and narrows them.

**Source conditions** decide membership:

- Folder: `file.folder == "Path/To/Folder"` (vault-relative; the root folder is `""`).
- Tag: `file.hasTag("project")` (no leading `#`).

Multiple sources are just multiple entries. No `filters` at all = every note in the vault.

**Where property conditions live:** at the file level, `filters` applies to every view. Plainva instead stores property filter rules **per view** in `views[i].filters` (same single-rooted structure) and keeps only the sources at the file level, so each view can filter independently. Both are valid Obsidian; a tool may write either. A legacy file with property conditions at the file level still works — Plainva distributes them into each view on the next save.

**Property conditions** use bare property names and these operators:

| Operator | Expression |
|---|---|
| equals | `status == "Done"` |
| not equals | `status != "Done"` |
| contains | `contains(labels, "urgent")` |
| does not contain | `!contains(labels, "urgent")` |
| greater / less | `priority > "2"`, `priority < "5"` |
| at least / at most | `priority >= "2"`, `priority <= "5"` |
| is empty | `status == ""` |
| is not empty | `status != ""` |

**Structure (single-rooted!):** one of `and` / `or` / `not`, whose entries are condition strings — or one level of nested `{and:[...]}` / `{or:[...]}` group objects (Notion-style groups). Example combining a source, a condition and an OR group:

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### A complete annotated `.base`

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # source: notes in the Projects folder
properties:
  note.status:                             # column id is note.-prefixed
    displayName: Status                    # optional Obsidian column label
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # first view: also carries file-wide keys
    name: All projects                     # every view needs a name
    order: [file.name, note.status]        # order uses note.-prefixed ids
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # a board is a native table + render hint
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy uses the BARE key
```

---

## Relations (the two-sided contract)

A relation links notes to each other. This is the most error-prone thing to author by hand, because it spans **three** places. Get all three consistent.

1. **The value lives in the source note's frontmatter**, as a wiki-link (or a list of them):

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **The source `.base` declares the relation column** (`relationBase` = the target database; `relationLimit: one` for a single link):

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **The target `.base` may show the reverse** with a **computed** column. Its values are **not** stored anywhere — they are derived from the source notes' links:

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # the source .base (vault-relative path)
           property: project      # the BARE source property key
   ```

### Worked example: Tasks ↔ Projects

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

Result: in `Projects.base`, the computed `tasks` column of **Project Alpha** lists "Write proposal", because that task's `project` links back to it. Note that `Project Alpha.md` has **no** `tasks:` key — the reverse side is computed, never stored.

### Relation DON'Ts

- **Do not write reverse values into notes.** A `reverseOf` column is computed. Writing a `tasks:` key into `Project Alpha.md` is wrong and will not round-trip.
- **Make link targets resolve.** `"[[Project Alpha]]"` must match an existing note name, or the link shows as broken.
- **Keep paths vault-relative** with forward slashes and no leading `./` (`Projects.base`, `DB/Projects.base`).
- **`reverseOf.property` is the bare source key** (`project`), not `note.project`.

### Self-relations and sub-items

For a relation whose target is the same database, point `relationBase` at that same `.base`. To nest children under parents in a table view, set `views[i].plainva.subItemsProperty` to the bare parent-relation key. Cycles are handled; with sub-items off, the rows stay flat and the values are kept.

---

## `index.md` (folder table of contents)

`index.md` is a reserved name for a folder's table of contents.

- **Only the root `index.md` may carry frontmatter**, and only `okf_version` — the version of the convention the vault follows (currently `"0.2"`; it marks the vault as OKF-active). A vault that still declares `"0.1"` is lifted under **Settings → Vault → Maintenance → OKF format → Bundle version → Upgrade…**; the legacy `okf_version` field can be removed from the notes in the same step. A non-root `index.md` must be **frontmatter-free** — frontmatter there is a reserved-name violation.
- A Plainva-**managed** `index.md` ends with the marker `<!-- plainva:index generated -->` (an HTML comment, invisible in reading view). Its presence means Plainva keeps the file up to date automatically. If you hand-edit such a file, either preserve the marker (and keep the generated shape) or remove it deliberately to take over the file permanently.
- Generated listings are sections of links in the form `* [Title](relative/url) - description`.

If you are generating a folder overview by hand, the safe choice is to **not** add the marker — then Plainva will never overwrite it.

---

### Graph views (`plainva.render: "graph"`)

A graph view is stored like every non-native view: `type: table` plus the render hint. Its options live in the SAME `views[i].plainva` namespace:

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # relation property keys drawn as edges
      graphColorBy: status         # select/status property -> node color
      graphSizeBy: prio            # number property -> node size
      graphShowExternal: true      # include relation targets outside the view
      graphShowIncoming: true      # include relations from OTHER databases pointing in (e.g. a project's tasks)
```

All graph option keys are optional; omit them entirely when unset. Obsidian renders the same file as a plain table and must not error.

A **board** view (`plainva.render: "board"`) may additionally carry `views[i].plainva.boardColumnOrder` — a list of group-column keys (`__UNGROUPED__` marks the no-value column) that remembers a manual column order. Select/Status boards instead reorder the property's `options`. Omit the key when unset.

### The pinboard view (`plainva.render: "pinboard"`)

A pinboard is stored like every non-native view: `type: table` plus the render hint. Its keys live in the same `views[i].plainva` namespace:

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # manual order of the unpinned cards
        - "Notes/Groceries.md"
      pinboardPinned:                 # pinned; list order = section order
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # label source of the chip bar; omit = tags
```

Rules: pinned paths are not repeated in `pinboardOrder`. Cards in neither list render on top, newest first (creation time). Entries whose file no longer exists or left the source set are ignored and cleaned up on the next save. When a note is renamed or moved, Plainva retargets the paths in both lists automatically; external tools must do the same. Obsidian ignores the keys and shows the view as a table.

## Do-not-touch and safety

- **`.plainva/`** holds backups and internal state. Never read program logic into it or write to it.
- **`.agent/`** holds Plainva's AI policy, skills and memory. Change it only when the user asks for exactly that, and respect `cloud: deny` and `web: deny` (see the AI privacy policy above).
- **Unknown keys are sacred.** When you rewrite a `.base` or a note, carry through every key you did not intend to change. Plainva itself preserves unknown `.base` keys via an internal raw copy; a third-party writer should do the same (parse → change only what you mean → serialize).
- **Values change in the note, not the `.base`.** To set a cell, edit the note's frontmatter. The `.base` only decides which notes and columns are shown.
- **Do not add top-level `.base` keys** beyond `filters` / `formulas` / `properties` / `summaries` / `views`.
- **Encoding:** UTF-8. New files: LF line endings, no BOM. A note or text file that already has CRLF line endings or a BOM keeps them — Plainva does not change them, and a tool should not either. A `.base` is the one exception: Plainva writes it anew, with LF and without a BOM, whenever its configuration changes. A carriage return on its own as a line ending (old Mac files) is read but not kept: Plainva saves such a file with LF the first time it changes it.

## See also

- [Notes & Markdown](Notes_and_Markdown.md) — the same material from a writing-by-hand-in-the-app angle
- [Databases (.base)](Databases_Base.md) — databases explained for everyday use
- [OKF](OKF.md) — `type`, the bundle version, the trust fields of OKF 0.2, index.md and the vault conversion

## Header color / Icon / Tags · whole note

Filter by header color, icon, tags from the entire note, or the label property selected for a pinboard view. Tag membership is exact: #work does not match #workshop or #work/child. Inline tags and frontmatter tags are combined. Values remain available from the complete source even at zero results; unknown saved icon names are preserved.

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `does not contain`: `!file.tags.contains("#work")`
- `is empty`: `file.tags.isEmpty()`
- `is not empty`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## Task properties: time, priority, reminder, states

- **Due time.** A task's due property — the database's date column, `due` in an English vault — may carry a time: `due: 2026-09-21T14:00`. Plainva reads the time whatever the column is typed as; a bare day (`2026-09-21`) and midnight (`T00:00`) both mean "no time". A task database created by Plainva types the column as date & time; an older one keeps its plain date column until you accept the one-time offer to switch. Towards Google, Microsoft and CalDAV a task still travels with its day only.
- **Priority.** A select column whose name means "priority" in one of Plainva's ten languages (`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`). The rank is the position of the option: first = high, second = medium, third = low; empty = none. The wording of the options is yours.
- **Reminder exception.** `remind: off` silences the reminder of one task; `remind: 30` reminds 30 minutes before its time (only meaningful for a task with a time). Without the property the settings apply.
- **Checkbox states.** `- [ ]` open, `- [x]` done, `- [/]` in progress, `- [-]` cancelled. In progress counts as open, cancelled as closed; a cancelled sub-task leaves the `file.tasks` count. Plainva writes `[/]` and `[-]` only when you choose **Set state**.
- **Priority marks on a checkbox.** Read: 🔺 ⏫ (high), 🔼 (medium), 🔽 ⏬ (low). Written: ⏫, 🔼 or 🔽, placed in front of the first dated field.

<!-- journal-2026-09-20 -->
## Journal entries

- **Where.** Under a heading of the daily note whose text is the vault's journal heading (setting **Journal heading**, default `Journal`); the heading's level (`#` to `######`) does not matter. The section ends at the next heading of the note's top level. Lines inside code fences and HTML comments are not entries.
- **Written form.** `- HH:mm Text` — 24-hour local time of the device, one space, then the text. Further lines of the same entry are continuation lines, indented to the text. A task entry carries the checkbox in front of the time: `- [ ] HH:mm Text`.
- **Read as well.** `HH:mm:ss`, a single-digit hour (`9:05`), the bullets `*` and `+`, every checkbox state (`[ ]`, `[x]`, `[/]`, `[-]`), and lists with blank lines between the entries. A list line without a time is not an entry and is left alone.
- **Order.** New entries are appended at the end of the section, before trailing blank lines; the list keeps the bullet and the spacing the note already uses. A missing heading is added with the configured text as `## Journal` at the end of the note, one blank line apart. No existing line is reformatted; line endings (LF or CRLF) and the frontmatter stay as they are.
- **Merging.** When two devices appended to the same section, sync unites the entries by time — whole entries, never single lines; identical lines once, the local one first on equal times. This also applies when both devices created the note. Every other difference is a conflict as before.
- **Setting.** `journalHeading` is part of the vault's settings profile, next to the daily-note folder and format, so every device reads the same heading.
