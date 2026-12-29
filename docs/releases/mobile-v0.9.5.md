# Plainva Mobile 0.9.5 — copy and paste keep their Markdown, saving before a delete

Plainva 0.9.5 keeps the Markdown of what you copy and paste within Plainva, lets every desktop window follow a note you rename or move, and saves a note you are still writing in before it is deleted.

## Editor

- **Copy and paste keep their Markdown:** a passage copied or cut in Plainva and pasted back into Plainva keeps its headings, links, tasks and the depth of its lists; a link copied in Plainva pastes as the link (issues #209, #213). Other programs get HTML in which nested and mixed lists, second paragraphs, code and task states are kept; before, every list came out flat. Anything that is not provably the same copy pastes as its text, as before. Plainva remembers the last copy per vault for 24 hours; **Forget this vault** clears it.
- **Dragging within a note:** a passage dragged within a note keeps its marks where it is dropped.
- **Pasting content that arrives only as HTML** now also works in input fields, text areas and the mail composer, on the desktop and the phone (issue #214).
- **Tables end where Markdown ends them:** in **Live Preview** a line without `|` right below a table row is one more row, as in the reading view, instead of ending the table; a line starting with `<` ends a table exactly where Markdown starts an HTML block. This holds in quotes, callouts and list items too.
- **Copy and paste, follow-up:** over a note, **Copy** and **Cut** in the context menu always take the editor's Markdown, never the text shown without it. Bold or italic right before a punctuation mark (`**Name**:`) keeps its formatting in the HTML for other programs. A copy made while Plainva is still reading a long note for the first time takes its start from the finished reading, so a heading there is no longer copied as plain text.
- **Date and time from the slash menu (issue #223):** **Date**, **Time** and **Date and time** in the slash menu write the date as `@` Today writes it (`YYYY-MM-DD`) and the time as the journal stamps it (`HH:mm`), from this device's clock. They are found by `/date`, `/time`, `/datetime`, `/today`, `/now` and their words in the app's language. The menu now opens at the start of a line and after a space, a bracket, a punctuation mark or an emoji; a `/` right after a letter or a digit, as in `and/or`, stays a slash. The **+** button on the phone and Ctrl+Space open it anywhere.
- **Renaming a tag:** a tag is renamed only to a name Plainva still reads as that tag. In a note's text a name such as `a.b`, `📚` or `1984` is refused, and Plainva says why; in the properties any name without blank space works, as before. One refusal renames nothing, in no note.
- **Journal in very large daily notes:** in a rare form, with link definitions at the start of a paragraph, an entry could be written under the wrong heading. It now goes under the journal's heading.

## Databases and templates

- **Column widths (pull request #227):** the column widths stored in a table view are now drawn as stored, on the desktop and, for the first time, on the phone; before, the desktop spread the free space over all columns, so two set widths showed neither. A narrow column never cuts off what its cells let you press (a rating, a proposal, the comments button), and long text wraps inside the width. A click on a column's edge that does not pull stores nothing. Setting a width stays on the desktop. Thanks to @itauberg, who started this in pull request #227.
- **List view on the phone (issue #243):** each entry shows its title and below it every shown column, its name over its value, as on the desktop; a tap on a field opens that cell's editor, a link inside it opens its note.
- **Linked notes in databases on the phone (pull request #228):** in the phone's table, list and cards a relation, link or reverse-relation value is now a chip that opens its note with a tap, as on the desktop; a chip whose note does not exist is drawn broken and creates nothing. A URL, email or phone value opens with one tap. A tap beside the chips still opens the picker or the value's sheet. Whether a value is a chip or an address follows the column's type, as on the desktop.
- **Computed columns are never written:** a formula or rollup cell opens no editor, and the selection no longer offers such columns to set. Before, a value set there on the phone (and in a formula cell on the desktop) was written into the note and hid the computed one; moving a board card or a timeline bar grouped by a rollup did the same on the phone.
- **Templates in a daily note:** a template inserted into a daily note fills `{{date}}`, `{{date+1}}` and `{{daily-1}}` with that note's day, as creating the daily note from its template does; before, it wrote today. `{{time}}` stays the current time, and in every other note `{{date}}` is today. Without a calendar account, a day clicked in the desktop's sidebar calendar or picked in the phone's calendar opens that day's daily note instead of an empty calendar.

## Windows and deleting

- **Deleting with unsaved changes:** when you delete a note in Plainva while it holds unsaved changes, Plainva saves them first, so its newest version holds what you last typed; if that save fails, nothing is deleted. When a file is gone while its tab holds unsaved text, Plainva no longer writes anything under that name by itself. The card says **This file was deleted.** or **This file was removed outside Plainva.**; where another file now has the name, it says **Another file now has this name.** and offers **Open the other file**, which opens it with your text offered as a draft. **Save here again** writes only where no file lies.

## Sync, calendar and mail

- **WebDAV and Nextcloud, the vault's folder is kept (issue #231):** a vault connected through the Nextcloud tile with its folder in the address was bound to the root of the whole drive, so the first sync pulled every file of the drive and pushed the vault's files into the drive's root. Now the typed folder is kept, and the root of a Nextcloud, ownCloud or other cloud drive (Yandex, Mail.ru, Fastmail, mailbox.org, Koofr, pCloud) is never bound as a vault's folder; both shells ask for the folder there. Before the desktop binds a vault that synced a whole drive to a folder in it, it asks, with the number of local files that would be uploaded. A vault already bound to a drive's root keeps its binding, and Plainva says so, with the way to move it to its folder without losing anything.
- **Sync, data loss on rename fixed:** a note created on one device and deleted or renamed there before it was uploaded could delete or move a note of the same name that another device had created at the server meanwhile; renaming a note whose upload got no answer could overwrite another device's note. Plainva now deletes and moves at the server only what this device provably knew there; otherwise this device's file goes up under its new name, and the other device's note stays. This holds for Google Drive, Dropbox, WebDAV, OneDrive and S3.
- **Folder pickers:** at the root of a Google Drive, OneDrive or Dropbox account the button says **Use folder “Plainva”** and binds the default folder, as before; a bound empty folder shows as “Plainva” instead of “/”. On the phone a typed S3 prefix is kept when connecting (before, the bucket's root was bound without a word). A folder count that fails no longer takes the folder picker and the notes list with it.
- **Phone, signing in:** when the phone starts afresh on the way back from a sign-in in the browser, the folder pick of that sign-in is no longer replaced or removed by an older pick an earlier start had left waiting.
- **Mail, Microsoft accounts:** **Load more** goes on below the date of the last mail shown, so a mail deleted or moved on another device between two pages no longer drops out of the list. With both kinds of account the list ends only where nothing lies below.
- **Mail, after a failed action:** if **Spam** on several messages fails part way, the messages already moved leave the list, and the others stay in it and stay selected; the list and the reader of both shells give the failure in the same words. On the phone a message is marked read only once the server took it, as on the desktop.
- **CalDAV calendars (iCloud, Nextcloud):** daily series that began long ago (more than about 500 days) show up in the calendar again, and a single occurrence of such a series can be changed.
- **Events linked in notes:** near the start and end of the period Plainva keeps in its calendar cache, an event linked in a note is no longer taken out of the note while the event is unchanged (all-day events and times without a zone, which a provider reads in its own zone).
- **Tasks:** a task deletion kept over a restart waits 15 minutes of use after the start before it goes out, now counted while the app is open, not only at each sync; a deletion that lapses after 30 days is said. A note restored and deleted again, or a vault closed and opened again, no longer lets a kept deletion go at once. With Google and device task lists, a change made elsewhere right after Plainva's own write is no longer deleted along with the task. When a confirmed deletion is not carried out, Plainva says so: when the task changed at the provider, and when another note still belongs to the task (naming that note).
- **Tasks from the Tasks plugin:** the plugin's second signs for a due date (`📆`, `🗓`) and a scheduled date (`⌛`) are read as dates where they stand alone with a valid date in the fields at the end of the line; elsewhere, such as `🗓 Weekly planning`, they stay words. A changed date keeps the sign it was written with. A repeat rule now ends at a field Plainva does not read, such as the Reminder plugin's `⏰ 2027-01-05 07:00`, so ticking such a task creates the next one again. Removing a due date never makes another date of the line the due date; Plainva then says why the date stayed.

## Plainva AI

- **Providers:** when you add OpenAI as a provider, its hint says that with GPT-5.5 and GPT-5.5 Pro OpenAI keeps the start of a conversation for up to 24 hours, which Plainva cannot shorten (Discussion #219).

## Security

- **A keychain that does not answer:** on the desktop a locked or briefly unreachable keychain is no longer read as "no entry". Plainva then writes nothing over your stored access and deletes nothing from it: before, a sign-in from another device, the device's own sign-in client, an account repair or a mailbox save could replace or remove an entry, and a write could land in the credentials file in plain text. Plainva says **The keychain could not be read.**; sync, calendar and mail wait until the keychain answers. On the phone a damaged entry of the secure store is no longer read as empty.
- The last ways in which an excerpt of a damaged stored entry could stay in a message, in the stored status of an encrypted workspace or on the error screen at start-up are closed, on the desktop and the phone. Two windows no longer overwrite each other's stored workspace status.
- Dependencies of the desktop app: `tao` 0.37.2 (RUSTSEC-2026-0717).

## Maintenance

- Dependencies updated in the desktop app: `zip` 9.10.0, `rmcp` 3.16.0, `mail-parser` 1.0.6, `libc` 0.2.192, `tokio` 1.55.0, `mio` 1.2.6.
- The Nix package follows the 0.9.4 release.

## User guide

- Deleting a note with unsaved changes, the cards of a deleted or replaced file and **Save here again**; a kept task deletion after a restart; **Return to main window** after a rename; copy and paste within Plainva; tables in list items; the date and time slash commands and where the menu opens; renaming a tag; the Tasks plugin's second signs; column widths, the list view and linked notes in databases on the phone; inserting a template into a daily note; the sidebar calendar and the phone's date picker without a calendar account; what the **Markdown Source** mode formats; "The keychain could not be read." in the FAQ; a vault at the root of a WebDAV drive; Android on Google Play, with the open test for early builds.

## Known limitations

- Plainva AI is in beta. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **Plainva AI:** the AI changes of 0.9.2 to 0.9.4, the cards and the answers within the context window included, have run only against simulated providers so far.
- **Copy and paste:** a passage only pastes with its Markdown when the clipboard still holds exactly the copy Plainva made; copied from another program, Plainva converts it as before (smart paste). Content that arrives only as HTML does not paste into an address field.
- **Tables in quotes, callouts and list items** have not run on a physical device yet.
- **Renaming a tag:** a rename that an earlier version wrote to a name that is no tag (`#a.b`) stays in the notes; search for it to fix it.
- **Column widths** are set on the desktop only; the phone draws them.
- **Sync, calendar and mail:** the faster paths of 0.9.4 have not been measured against real services; there is no number yet.
- **CalDAV calendars:** an event whose repeat rule or time zone would take endless work to compute can still cost a fraction of a second per sync, so a calendar with a hundred of them takes several seconds up to tens of seconds. A series shortened this way can miss one occurrence, also one that would have been shown.
- **Tasks:** in a vault that another tool syncs, a deletion kept over a restart goes out after 15 minutes of use; if a note restored on another device has not arrived by then, the task at the provider is gone, the notes stay.
- **Mac:** closing a window crashes less often, not never.
- **Very large notes:** the first reading of a very large note can take longer than before, for example in a note where many headings and tasks follow each other without blank lines, or in a long quote without blank lines, which Plainva reads as text. While you edit a very large note, Plainva's check of its size uses considerably more memory than before. Both are measured on a computer, not on a phone.
- **Very large notes:** where the characters `]:` stand anywhere in such a note (a footnote `[^1]: …`, a reference `[1]: https://…`), Plainva at times does not read links and tags in paragraphs with square brackets; renaming a note says when it leaves links there.
- **Journal in very large daily notes:** in rare cases Plainva cannot find the journal section of a very large daily note for certain, for example where the note holds the characters `]:` and a heading with square brackets outside a wiki link that may name the journal's heading (`## Journal [^1]`). It then writes nothing and says so, and **Today** and the journal give the reason instead of showing the day empty.
- **Today:** the new Today has not run on a physical phone or in the desktop app outside tests yet. On the desktop, if saving an entry from the capture line does not finish after you have left Today, Plainva offers it again in the **Journal entry** dialog with its text as soon as its vault is open, and saves it with the time you typed it.
- **Phone, selection:** the docked actions have not run on a physical phone yet, only in the Android and iOS browser engines. A selection on a bottom line that is only partly in view can stay under the bar.
- **Home-screen shortcut:** on Android its name can be cut off in French, Italian and Polish when the shortcut is pinned to the home screen. Not checked on a device.
- **Mail and the AI:** a date that hangs on a Hebrew word without a space in the plain-text part is left out; subject, names and file names longer than 2,000 characters are read only up to there. Checking a mixed-script mail of 40,000 characters of plain text takes about 3 to 16 seconds.
- **WebDAV:** a password typed anew for an existing account can take up to a minute longer to reach your other devices while the shortcut is active.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Passwords between devices:** the three cases named in 0.9.0 still apply (a change right before or after a device's secure storage was cleared, an account with a different address per device, a device set back to 0.8.7).
- **Databases from Obsidian:** Plainva does not read `file.inFolder("…")` as a database's source yet (it reads `file.folder == "…"` and `file.hasTag("…")`). A database that names its folder only that way is not narrowed to it and shows every note of the vault.

These are specific corrections and improvements, not an independent security audit.
