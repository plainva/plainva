# Changelog

All notable changes to Plainva are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Plainva aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it
reaches 1.0.

## [0.9.5] - 2026-12-31

Plainva 0.9.5 keeps the Markdown of what you copy and paste within Plainva, lets every desktop window follow a note you rename or move, and saves a note you are still writing in before it is deleted.

### Editor

- **Copy and paste keep their Markdown:** a passage copied or cut in Plainva and pasted back into Plainva keeps its headings, links, tasks and the depth of its lists; a link copied in Plainva pastes as the link (issues #209, #213). Other programs get HTML in which nested and mixed lists, second paragraphs, code and task states are kept; before, every list came out flat. Anything that is not provably the same copy pastes as its text, as before. Plainva remembers the last copy per vault for 24 hours; **Forget this vault** clears it.
- **Dragging within a note:** a passage dragged within a note keeps its marks where it is dropped.
- **Pasting content that arrives only as HTML** now also works in input fields, text areas and the mail composer, on the desktop and the phone (issue #214).
- **Tables end where Markdown ends them:** in **Live Preview** a line without `|` right below a table row is one more row, as in the reading view, instead of ending the table; a line starting with `<` ends a table exactly where Markdown starts an HTML block. This holds in quotes, callouts and list items too.
- **Copy and paste, follow-up:** over a note, **Copy** and **Cut** in the context menu always take the editor's Markdown, never the text shown without it. Bold or italic right before a punctuation mark (`**Name**:`) keeps its formatting in the HTML for other programs. A copy made while Plainva is still reading a long note for the first time takes its start from the finished reading, so a heading there is no longer copied as plain text.
- **Linux, pasting:** **Paste** in the context menu says so when the clipboard's text is empty (Ctrl+V still pastes).
- **Date and time from the slash menu (issue #223):** **Date**, **Time** and **Date and time** in the slash menu write the date as `@` Today writes it (`YYYY-MM-DD`) and the time as the journal stamps it (`HH:mm`), from this device's clock. They are found by `/date`, `/time`, `/datetime`, `/today`, `/now` and their words in the app's language. The menu now opens at the start of a line and after a space, a bracket, a punctuation mark or an emoji; a `/` right after a letter or a digit, as in `and/or`, stays a slash. The **+** button on the phone and Ctrl+Space open it anywhere.
- **Renaming a tag:** a tag is renamed only to a name Plainva still reads as that tag. In a note's text a name such as `a.b`, `📚` or `1984` is refused, and Plainva says why; in the properties any name without blank space works, as before. One refusal renames nothing, in no note.
- **Journal in very large daily notes:** in a rare form, with link definitions at the start of a paragraph, an entry could be written under the wrong heading. It now goes under the journal's heading.
- **Find in a note:** on the phone the close button no longer covers **next** (on the iPhone a tap there closed the search), and in a narrow desktop window the find field stays clear of the close button.

### Databases and templates

- **Column widths (pull request #227):** the column widths stored in a table view are now drawn as stored, on the desktop and, for the first time, on the phone; before, the desktop spread the free space over all columns, so two set widths showed neither. A narrow column never cuts off what its cells let you press (a rating, a proposal, the comments button), and long text wraps inside the width. A click on a column's edge that does not pull stores nothing. Setting a width stays on the desktop. Thanks to @itauberg, who started this in pull request #227.
- **List view on the phone (issue #243):** each entry shows its title and below it every shown column, its name over its value, as on the desktop; a tap on a field opens that cell's editor, a link inside it opens its note.
- **Linked notes in databases on the phone (pull request #228):** in the phone's table, list and cards a relation, link or reverse-relation value is now a chip that opens its note with a tap, as on the desktop; a chip whose note does not exist is drawn broken and creates nothing. A URL, email or phone value opens with one tap. A tap beside the chips still opens the picker or the value's sheet. Whether a value is a chip or an address follows the column's type, as on the desktop. Thanks to @itauberg, who started this in pull request #228.
- **Computed columns are never written:** a formula or rollup cell opens no editor, and the selection no longer offers such columns to set. Before, a value set there on the phone (and in a formula cell on the desktop) was written into the note and hid the computed one; moving a board card or a timeline bar grouped by a rollup did the same on the phone.
- **Templates in a daily note:** a template inserted into a daily note fills `{{date}}`, `{{date+1}}` and `{{daily-1}}` with that note's day, as creating the daily note from its template does; before, it wrote today. `{{time}}` stays the current time, and in every other note `{{date}}` is today. Without a calendar account, a day clicked in the desktop's sidebar calendar or picked in the phone's calendar opens that day's daily note instead of an empty calendar.

### Windows and deleting

- **Windows follow a rename:** a rename, move or deletion now reaches every window of the vault. A tab follows its note, unsaved text goes along to the new place (also when the note moves on again), and **Return to main window** finds the note under its new name. If a return fails, the dialog says why in one sentence. A deletion never closes a tab that holds unsaved text (issue #209).
- **Windows follow a rename, follow-up:** several renames or moves shortly after one another reach every window in the order they happened, also a window opened meanwhile. While a change is still on its way, a window writes nothing to that path, so a tab's autosave no longer goes to a note that took the old name.
- **Windows after a reload:** if the main window's page reloads (after the web view crashed, or an update applied without a restart), it takes the open windows back: closing them asks again, what they buffered is written, and restoring opens no window twice.
- **Deleting with unsaved changes:** when you delete a note in Plainva while it holds unsaved changes, Plainva saves them first, so its newest version holds what you last typed; if that save fails, nothing is deleted. When a file is gone while its tab holds unsaved text, Plainva no longer writes anything under that name by itself. The card says **This file was deleted.** or **This file was removed outside Plainva.**; where another file now has the name, it says **Another file now has this name.** and offers **Open the other file**, which opens it with your text offered as a draft. **Save here again** writes only where no file lies.

### Sync, calendar and mail

- **WebDAV and Nextcloud, the vault's folder is kept (issue #231):** a vault connected through the Nextcloud tile with its folder in the address was bound to the root of the whole drive, so the first sync pulled every file of the drive and pushed the vault's files into the drive's root. Now the typed folder is kept, and the root of a Nextcloud, ownCloud or other cloud drive (Yandex, Mail.ru, Fastmail, mailbox.org, Koofr, pCloud) is never bound as a vault's folder; both shells ask for the folder there. Before the desktop binds a vault that synced a whole drive to a folder in it, it asks, with the number of local files that would be uploaded. A vault already bound to a drive's root keeps its binding, and Plainva says so, with the way to move it to its folder without losing anything.
- **Sync, data loss on rename fixed:** a note created on one device and deleted or renamed there before it was uploaded could delete or move a note of the same name that another device had created at the server meanwhile; renaming a note whose upload got no answer could overwrite another device's note. Plainva now deletes and moves at the server only what this device provably knew there; otherwise this device's file goes up under its new name, and the other device's note stays. This holds for Google Drive, Dropbox, WebDAV, OneDrive and S3.
- **Folder pickers:** at the root of a Google Drive, OneDrive or Dropbox account the button says **Use folder “Plainva”** and binds the default folder, as before; a bound empty folder shows as “Plainva” instead of “/”. On the phone a typed S3 prefix is kept when connecting (before, the bucket's root was bound without a word). A folder count that fails no longer takes the folder picker and the notes list with it.
- **Phone, signing in:** when the phone starts afresh on the way back from a sign-in in the browser, the folder pick of that sign-in is no longer replaced or removed by an older pick an earlier start had left waiting.
- **Mail, Microsoft accounts:** **Load more** goes on below the date of the last mail shown, so a mail deleted or moved on another device between two pages no longer drops out of the list. With both kinds of account the list ends only where nothing lies below.
- **Mail, very large headers:** if the header of a message is unusually large and was not read in full, the reader says so, and the assistant is told the same; sender, recipients and subject are read from the header lines.
- **Mail, after a failed action:** if **Spam** on several messages fails part way, the messages already moved leave the list, and the others stay in it and stay selected; the list and the reader of both shells give the failure in the same words. On the phone a message is marked read only once the server took it, as on the desktop.
- **CalDAV calendars (iCloud, Nextcloud):** daily series that began long ago (more than about 500 days) show up in the calendar again, and a single occurrence of such a series can be changed.
- **Events linked in notes:** near the start and end of the period Plainva keeps in its calendar cache, an event linked in a note is no longer taken out of the note while the event is unchanged (all-day events and times without a zone, which a provider reads in its own zone).
- **Calendar and task details after moving an account:** undoing an account repair, or moving an account together with its vault on the phone, no longer drops details of cached calendar entries (reminders, free/busy, meeting link, categories, working location) or a task's recurrence until the next refresh.
- **Tasks:** a task deletion kept over a restart waits 15 minutes of use after the start before it goes out, now counted while the app is open, not only at each sync; a deletion that lapses after 30 days is said. A note restored and deleted again, or a vault closed and opened again, no longer lets a kept deletion go at once. With Google and device task lists, a change made elsewhere right after Plainva's own write is no longer deleted along with the task. When a confirmed deletion is not carried out, Plainva says so: when the task changed at the provider, and when another note still belongs to the task (naming that note).
- **Tasks from the Tasks plugin:** the plugin's second signs for a due date (`📆`, `🗓`) and a scheduled date (`⌛`) are read as dates where they stand alone with a valid date in the fields at the end of the line; elsewhere, such as `🗓 Weekly planning`, they stay words. A changed date keeps the sign it was written with. A repeat rule now ends at a field Plainva does not read, such as the Reminder plugin's `⏰ 2027-01-05 07:00`, so ticking such a task creates the next one again. Removing a due date never makes another date of the line the due date; Plainva then says why the date stayed.

### Plainva AI

- **Providers:** when you add OpenAI as a provider, its hint says that with GPT-5.5 and GPT-5.5 Pro OpenAI keeps the start of a conversation for up to 24 hours, which Plainva cannot shorten (Discussion #219).

### Security

- **A keychain that does not answer:** on the desktop a locked or briefly unreachable keychain is no longer read as "no entry". Plainva then writes nothing over your stored access and deletes nothing from it: before, a sign-in from another device, the device's own sign-in client, an account repair or a mailbox save could replace or remove an entry, and a write could land in the credentials file in plain text. Plainva says **The keychain could not be read.**; sync, calendar and mail wait until the keychain answers. On the phone a damaged entry of the secure store is no longer read as empty.
- The last ways in which an excerpt of a damaged stored entry could stay in a message, in the stored status of an encrypted workspace or on the error screen at start-up are closed, on the desktop and the phone. Two windows no longer overwrite each other's stored workspace status.
- Dependencies of the desktop app: `tao` 0.37.2 (RUSTSEC-2026-0717); on Linux `zbus` 5.19.2 and `zvariant` 5.15.2 (RUSTSEC-2026-0740, RUSTSEC-2026-0741), used for notifications, “Open with” and the single running instance.
- The phone's app runtime: Capacitor 8.7.2, which closes an advisory about embedded frames reaching the native bridge (GHSA-7h4g-wwcm-g79w). Plainva runs no script in embedded frames; we know of no way this could be used in the app.

### Maintenance

- Dependencies updated in the desktop app: `zip` 9.10.0, `rmcp` 3.16.0, `mail-parser` 1.0.6, `libc` 0.2.192, `tokio` 1.55.0, `mio` 1.2.6.
- The Nix package follows the 0.9.4 release.

### User guide

- Deleting a note with unsaved changes, the cards of a deleted or replaced file and **Save here again**; a kept task deletion after a restart; **Return to main window** after a rename; copy and paste within Plainva; tables in list items; the date and time slash commands and where the menu opens; renaming a tag; the Tasks plugin's second signs; column widths, the list view and linked notes in databases on the phone; inserting a template into a daily note; the sidebar calendar and the phone's date picker without a calendar account; what the **Markdown Source** mode formats; "The keychain could not be read." in the FAQ; a vault at the root of a WebDAV drive; Android on Google Play, with the open test for early builds.

### Known limitations

- Plainva AI is in beta. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **Plainva AI:** the AI changes of 0.9.2 to 0.9.4, the cards and the answers within the context window included, have run only against simulated providers so far.
- **Copy and paste:** a passage only pastes with its Markdown when the clipboard still holds exactly the copy Plainva made; copied from another program, Plainva converts it as before (smart paste). Content that arrives only as HTML does not paste into an address field.
- **Windows after a reload:** in the moment between a reload of the main window's page and the page taking a window back, closing that window does not ask about unsaved work: on Linux and Windows the window stays open until the page has taken it back, on macOS it closes. What its editors typed stays in the draft journal up to their last snapshot.
- **Tables in quotes, callouts and list items** have not run on a physical device yet.
- **Keychain:** a desktop that has kept its access in the keychain needs it: if the keychain does not answer at all (for example because its service is missing in this session), sync, calendar and mail cannot continue until it does. See the FAQ.
- **Renaming a tag:** a rename that an earlier version wrote to a name that is no tag (`#a.b`) stays in the notes; search for it to fix it.
- **Column widths** are set on the desktop only; the phone draws them.
- **Sync, calendar and mail:** the faster paths of 0.9.4 have not been measured against real services; there is no number yet.
- **Mail, very large headers:** fields past the limit (for example the date or attachments) stay empty, and the text may be shown wrongly; save the message with **+ .eml** to keep all of it.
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

## [0.9.4] - 2026-12-24

Plainva 0.9.4 shows every answer of the AI conversation as a card, draws tables in quotes, callouts and list items in **Live Preview**, syncs, fetches calendars and opens the mail list faster, and lets the conversation answer within a model's **Context window** instead of stopping.

### Plainva AI (beta)

- **The conversation as cards:** every answer is a card. Its head names **Plainva AI**, the profile and the time; one line above the text sums up what the assistant did ("3 notes read · 1 search") and opens into the list of steps; its foot carries the sources as chips (up to five, then **+N**) and **Copy**, **Keep as a note** and **More actions**. **Copy code** sits on a code block, **Copy table as Markdown** below a table. Provider and cost are under **Details**. After **Send again**, the new answer stands below its own card.
- **Answers within the context window:** if you stated a **Context window** for a model, the conversation answers from what fits instead of stopping, and says under the answer when it rests on only part of what was read.
- **Send again where you asked:** if the first answer to a mention of the AI in a comment thread, or to an action on a selection, failed, **Send again** now answers there: in the same thread, or as a round of suggestions on the note. It does so only where the place is provably the same (the thread open and unchanged); otherwise the answer stays in the conversation and a line below it says why. The notice of such a failure says **You can send it again in the AI conversation.** with **Open**.
- **Send again checks your settings again:** before a failed question goes out again, **Send again** checks it against your settings as they are now: the rules of every note it carries (for example a `cloud: deny` set in the meantime), the sources you have set to be redacted in this conversation since (also in another window), and the property that counts as the mood. If something changed or cannot be checked, nothing is sent, and it says why.

### Editor

- **Tables in quotes, callouts and list items:** **Live Preview** now draws a table inside a quote, a callout or a list item as a table, and you edit it there like any other table. Its menu and the cell field write it in its place; lines you did not change stay byte for byte as they were.
- **An open cell keeps what you type:** if the table under an open cell is redrawn by a change from elsewhere (sync, another program, a comment, another window), what you typed is kept. Where Plainva cannot tell for certain where it belongs, it writes nothing and keeps the text in a notice.

### Sync, calendar and mail

- **Sync:** the phone now fetches four files at once, as the desktop does. Google Drive reads up to eight folders at once during a full sync, in the same order as before. After the first sync, no files are left waiting to upload that have nothing to send. WebDAV creates a missing folder before the first upload instead of waiting for an error. When a service slows things down, all requests of the same account wait together instead of the sync giving up after three failures; a 503 holds the account only when the service asks for it (`Retry-After`, or S3's `SlowDown`).
- **Calendar:** Google calendars load their recurring events in one go instead of one request per series. When Google or Microsoft slows things down, a refresh waits at most 30 seconds per account instead of hanging for minutes.
- **Mail:** the mail list shows at once what the device already has, then reads on. An IMAP page now comes in one request instead of going over all numbers of the folder. Requests to one Microsoft mailbox go out at most four at a time. The open list reads again when the app comes back to the front on the phone, and on the desktop when the window comes back from the tray or after being minimised. Reading a folder again, also with **Refresh now**, keeps the rows **Load more** added (up to 500) and your place in the list, and **Load more** shows no mail twice. A removed mailbox takes its remembered folder along.
- **Sign in again** turns up wrongly less often, for every kind of account: a stored sign-in that cannot be read is named as such instead of counting as refused. For calendar, task and mail accounts, old failures kept from before the computer slept no longer count, an account whose sign-in was refused is no longer asked again on every refresh but only after an hour, six hours and a day (or when you ask), and the verdict is now kept with the error instead of being read again from its text. A manual refresh that comes during a running fetch is no longer lost.
- **Sync with files switched off:** a vault that syncs only its settings no longer asks the server again at every sync interval after a refused sign-in (at the default 15 seconds, a wrong password came to 5 760 sign-ins a day). It asks again after an hour, six hours and a day, or when you ask; after any other failure it waits a pause that grows up to five minutes. The plan starts anew each time the vault is opened.

### Fixes

- **Calendar events:** a deleted or changed event no longer comes back from a late list of the provider, one you created never stands twice, and a changed series no longer jumps back with Google and Microsoft; the same holds for tasks (issue #119). CalDAV calendars (iCloud, Nextcloud): deleting or changing a single event of a series with a time zone now affects exactly that event.
- **CalDAV calendars:** calendar events whose repeat rule or time zone would take endless work to compute no longer freeze CalDAV sync: they are shortened or skipped.
- **Tasks:** a task whose note you deleted in Plainva, with the deletion confirmed, is now also deleted at the provider when Plainva was closed, or the account could not be reached, right after the undo window: the deletion is kept on the device for up to 30 days and goes out as soon as the account answers. If the note is back by then, or the task was changed at the provider, nothing is deleted.
- **Mail:** replies go to the address a message names under Reply-To, otherwise to the sender as before, also when the sender or Reply-To field is written in an unusual way. Both shells and the desktop's sending part now read an address field the same way; a recipient field with a line break is refused. A message without a visible sender is called **Unknown sender**, also for the assistant, and a rule on the sender no longer applies to it. A header the desktop cannot read (`undisclosed-recipients:;`) stands as written instead of empty, as on the phone. On the phone a reply keeps the sender's name.
- **Journal in very large daily notes:** the journal now also writes under headings with a wiki link where it refused before. Reading very large notes with many footnotes is corrected.
- **Windows:** a name with a trailing dot or space, a device name (`nul`, `aux.md`) or a colon no longer hits another file; reading, renaming, deleting and the trash go through the vault folder.
- **Desktop:** reading and writing vault files no longer holds up the windows, for example while an image loads from a network share or a cloud placeholder.
- **Quick capture:** the shortcut of the global quick capture opens its window every time, also with the app running in the tray (before, only once per start). If Plainva is fully hidden (macOS: Cmd+H), the shortcut brings it back with the text not yet saved. Only the main window hides into the tray when closed (issue #210).
- **Mac:** **Print / Save as PDF…** prints the note also when you stay in the print dialog for more than a minute; before, a page with the app window came out (issue #209). Closing a window, including the capture window, crashes less often: a closed window is now hidden first and removed half a second later.
- **Printing:** a long note printed from the editor no longer silently prints nothing: the print waits until the note is ready, and if it cannot print, Plainva says so (**Plainva could not print this note. Try again.**).
- **Folder pickers:** on the desktop the folder picker of the settings takes the folder you chose instead of quietly taking the vault's root. On the phone the attachment picker keeps its rows with their folder, and a list that fails says so. A list of your own vault or device folders that cannot be read says **This folder can't be read.**, on the desktop and the phone. On the phone, **Change cloud folder** lists the folders of a OneDrive account behind the shared Microsoft sign-in again; before, that list could not be read.
- **Linux:** pasting text from another program through the editor's context menu, and pasting content that arrives only as HTML (#214).

### Security

- A damaged stored sign-in entry could put an excerpt of its content into an error message and the diagnostics log. Such an error now carries a fixed text, on the desktop and the phone. Error texts already stored in the vault's index are cleaned up when a vault opens; a stored status of an encrypted workspace is shown cut and is cleaned the next time it is saved. The same holds for the error screen at start-up, whose **Copy details** no longer takes such an excerpt along.
- **Mail:** a message could be written so that Plainva showed a different sender than the one the mail server had checked, or sent a reply to a different address than other mail programs would; the phone and the desktop could also read the same message differently. Both now read mail headers by one rule, and where the sender is not certain, Plainva shows **Unknown sender**. A message fetched before the update keeps the sender it showed until its folder or the message has been opened once with a connection; the assistant reads a stored message from its copy and sees the old sender until the message has been opened in the reader with a connection or is no longer among the 200 most recently stored.
- **Mail:** when a mail server renumbers a folder, an action on a selected, searched or open message can no longer reach a different message that now has the same number.

### User guide

- New page **Backing up a vault with Git**, in all ten languages, with links from backups, automation and comments.
- Tables in quotes, callouts and list items; where the actions of a reminder appear on the iPhone and on Android.

### Maintenance

- Dependencies updated in the desktop app: `rmcp` 3.15.0 (Plainva's MCP server now refuses a tool call whose `arguments` is `null` as invalid parameters, `-32602`; a client leaves the field out or sends `{}`), `trash` 5.4.2, `mail-parser` 1.0.5, `mail-builder` 2.0.2 (long subjects are now folded between words) and `objc2` 0.6.5 (fixes a crash known from other Tauri apps; Plainva's print path did not use the affected pattern). The CI again stops at security advisories for shipped packages.
- `es-toolkit` 1.53.1, a package the diagram renderer Mermaid brings along: closes a security advisory for its `template` function (GHSA-mc5p-3gj7-h877). Mermaid's build does not import that function.

### Known limitations

- Plainva AI is in beta. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **Plainva AI:** the AI changes of 0.9.2 to 0.9.4, the cards and the answers within the context window included, have run only against simulated providers so far.
- **Tables in quotes, callouts and list items** have not run on a physical device yet. Inside such a container, Plainva draws a table only where its end is certain as it is for Markdown: a table in a list item with a line of text right below it (no blank line) stays text.
- **Sync, calendar and mail:** the faster paths have not been measured against real services; there is no number yet.
- **Mail, Microsoft accounts:** if a mail of the list shown is deleted or moved on another device between two pages, **Load more** can skip a mail; reading the folder again shows it.
- **CalDAV calendars:** an event whose repeat rule or time zone would take endless work to compute can still cost a fraction of a second per sync, so a calendar with a hundred of them takes several seconds up to tens of seconds. A series shortened this way can miss one occurrence, also one that would have been shown.
- **Tasks:** in a vault that another tool syncs, a deletion kept over a restart can go out before a note restored on another device has arrived: the task at the provider is then gone, the notes stay. A deletion Plainva stopped because the task was changed at the provider is not shown yet, on the desktop and the phone; the task stays.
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

## [0.9.3] - 2026-12-17

Plainva 0.9.3 reads the heaviest parts of very large notes as text so that the note opens, shows the phone's tasks under **No set time** in the desktop's rows, moves **Conversations** into a **View** menu in the mail list, and reads notes with many quotes, callouts or nested lists much faster.

### Very large notes

- A note too large to read with its formatting (a table of thousands of rows, a list of tens of thousands of items, megabytes of text in one paragraph) now opens: Plainva reads its heaviest parts as plain text. Above the note, **This note is very large. Part of it is shown as text.** says so; the ⓘ beside it explains what that means, and **Go to that part** jumps to the first such part in the editor. The limit on the computer is about four times the phone's.
- In those parts only the formatting is missing. Search finds the text, its links appear in backlinks and the graph, its tags and tasks are found, and renaming a note rewrites its links there too. Where Plainva cannot read a part even piece by piece, the notice says **Part of this note is shown as text, and its links are not read.**, and renaming a note says when it leaves links there.
- **About & diagnostics** has **Measure memory**: it reads generated notes of growing size and puts the largest this device could read into the diagnostics export, without the content of any note.

### Today

- **Phone:** the tasks under **No set time** now stand in the desktop's rows: the box, the title and, only for what is late, **since** with its date, which opens the date sheet. A task you tick there leaves the list, as on the desktop; the tasks view's **Done** list keeps it and takes it back. The fold of what was finished on the day and the row leading to the tasks view are gone from Today on the phone.

### Mail

- **Conversations** moves into a **View** menu at the head of the message list, on the desktop and the phone (on the phone: **View** at the top right, a sheet with a switch). Where your choice is kept does not change.
- Switching **Conversations** clears the selection, as switching to all inboxes does on the desktop.
- **Phone:** at narrow widths the mailbox line no longer runs over the filters: the account gives way first, then the folder's name shortens; the count stays whole.

### Faster

- Notes with many quotes, callouts, nested lists or journal days are read much faster: a note of 8,000 callouts in about 0.6 s instead of 10.5 s, a nested list of 10,000 items in about 0.4 s instead of 2.3 s (measured on a computer).

### Fixes

- **Databases:** a database setting meant for a file that is not a `.base` is refused with a message in the app's language (**This file is not a database (.base). Plainva writes no database settings into it; the file stays unchanged.**); before, the message was in English. On the desktop the task database field refuses such a file before it holds it.
- **Databases, relations:** if only the reverse column in the other database cannot be updated, the message now says your own column is saved and names the other database and the reason (**The column is saved; its reverse column in “…” could not be updated: …**). Before, it said the database could not be saved.
- **Phone, sheets:** a sheet closed with the keyboard gives the focus back to where it was, never to a field that opens the keyboard.

### Maintenance

- Dependencies updated: `rmcp`, `sha2`, `rustls` 0.23.49, `tokio`, `mail-parser` and `serde` 1.0.230 in the desktop app; Lucide icons 1.91 and further minor and patch versions; development and test tools updated as well.

### Known limitations

- Plainva AI is in beta. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **Plainva AI:** the AI changes of 0.9.2 have run only against simulated providers so far.
- **Very large notes:** the first reading of a very large note can take longer than before, for example in a note where many headings and tasks follow each other without blank lines, or in a long quote without blank lines, which Plainva reads as text. While you edit a very large note, Plainva's check of its size uses considerably more memory than before. Both are measured on a computer, not on a phone.
- **Very large notes:** where the characters `]:` stand anywhere in such a note (a footnote `[^1]: …`, a reference `[1]: https://…`), Plainva at times does not read links and tags in paragraphs with square brackets; renaming a note says when it leaves links there.
- **Journal in very large daily notes:** in rare cases Plainva cannot find the journal section of a very large daily note for certain, for example where the note holds the characters `]:` anywhere (a footnote `[^1]: …`) and a heading with square brackets that may name the journal's heading (`## [[Journal 2026]]`, `## Journal [^1]`). It then writes nothing and says so, and **Today** and the journal give the reason instead of showing the day empty. 0.9.2 still added the entry there.
- **Today:** the new Today has not run on a physical phone or in the desktop app outside tests yet. On the desktop, if saving an entry from the capture line does not finish after you have left Today, Plainva offers it again in the **Journal entry** dialog with its text as soon as its vault is open, and saves it with the time you typed it.
- **Phone, selection:** the docked actions have not run on a physical phone yet, only in the Android and iOS browser engines. A selection on a bottom line that is only partly in view can stay under the bar.
- **Home-screen shortcut:** on Android its name can be cut off in French, Italian and Polish when the shortcut is pinned to the home screen. Not checked on a device.
- **Switching models in a conversation:** after the assistant has read several notes at once, a follow-up question to a model with an entered **Context window** can stop with the notice that the request does not fit that window.
- **Mail and the AI:** a date that hangs on a Hebrew word without a space in the plain-text part is left out; subject, names and file names longer than 2,000 characters are read only up to there. Checking a mixed-script mail of 40,000 characters of plain text takes about 3 to 16 seconds.
- **Tables:** an open table cell still loses what you typed if the table is redrawn by a change from elsewhere (sync, the AI, another window) while you type.
- **WebDAV:** a password typed anew for an existing account can take up to a minute longer to reach your other devices while the shortcut is active.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Passwords between devices:** the three cases named in 0.9.0 still apply (a change right before or after a device's secure storage was cleared, an account with a different address per device, a device set back to 0.8.7).
- **Databases from Obsidian:** Plainva does not read `file.inFolder("…")` as a database's source yet (it reads `file.folder == "…"` and `file.hasTag("…")`). A database that names its folder only that way is not narrowed to it and shows every note of the vault.

These are specific corrections and improvements, not an independent security audit.

## [0.9.2] - 2026-12-09

Plainva 0.9.2 shows Today as one stream of the day on the desktop and the phone, sets up the AI in three steps on the desktop, tells you in an AI conversation whether a failed request reached the provider, and lets the assistant read of a mail only what you see. On the phone, Plainva's actions over a selection now dock at the bottom.

### Today

- **One stream of the day:** **Today** shows the day's events, tasks with a time and journal entries in one stream, in the order they happen, with all-day events at the top. What is over steps back. On today a red dot with the time marks the place of now, and a long past (more than twelve lines) folds away behind **Show … earlier entries**.
- **Desktop:** the head names the day, with its week beside it (a dot marks days with a daily note). The capture line stands at the place of now on today, under the last line on any other day; an entry on its way stands right before it as **Saving...** until it is written. On the right stand **No set time** with what has no time (on today what is late first, with **since** and its date, then the day's tasks without a time), the **Daily note** with its first words and **Open** or **Create**, and the notes **Edited on this day**.
- **Phone:** the selected day's **Daily note** stands at the top, below it **The day** as the same stream, then **No set time**, the notes **Edited on this day** and **Journal: all days**. The strip at the top runs two weeks back and two weeks ahead.

### Plainva AI (beta)

- **Desktop, setup:** **Set up the AI** in a conversation now walks you through three steps, as on the phone: what the AI computes with (a provider with your own key, or a server of your own), the model, and a first hello whose answer arrives in the conversation.
- **Failed requests:** when nothing left your device (no connection, no key, a check on the device), the notice says so and your question is back in the field. Any other failure may have reached the provider: **Send again** sends the same request once more, and **Leave out the image** sends it without the picture.
- **Broader questions:** the assistant can read up to ten notes in one call, so a question across the vault gets its answer before the run reaches its limit. A step reading them shows as **Reading several notes**. A model for which you entered a **Context window** in the AI settings reads one note per call, as before.
- **At the limit of a run:** a run that reaches its limit now answers from what it has read with every provider (in 0.9.1 a model offered tools again could end without an answer), and the notice under it says whether an answer came.
- **Mail:** the assistant reads of a mail only what the reader shows on screen. Words that other boxes cover or cut off, or that stand in a different order than on screen (in right-to-left text, for example), are left out, in the HTML part, the plain-text part, the subject, names and file names. Where the check cannot finish, the assistant reads nothing of what is left unchecked, and says so.

### Phone

- **Selection:** over a selection nothing of Plainva floats any more; the system's own menu stands there. In reading view, Plainva's actions (Copy, Select all, Comment, Edit, Suggest, AI) dock at the bottom and keep the selection in view. While editing, the docked toolbar also carries Inline code, Highlight, Link and the AI while something is selected.
- **Selection bar in one row:** in reading view the docked actions stand in one row, each as its symbol with a short word below.
- **Bookmarks on Home:** the chips have no X any more, so a tap no longer removes one by mistake. A long press opens the same sheet as in the bookmark list, with **Remove bookmark**.

### Journal

- **Daily note:** the daily note has a sign of its own, a calendar leaf: in the ribbon on the desktop and the navigation bar on the phone, the New menu and the command palette, the calendar's day menu and the journal, and on the phone also in the Recent and Bookmarks lists. **Today** keeps the sun.
- **Home-screen shortcut on the phone:** the shortcut that opens today's daily note is now named **Daily note** instead of **Today**, and on iPhone it shows a calendar instead of the sun.

### Faster

- **Long paragraphs:** a note with one very long paragraph (for example everything after an unclosed `---` in its first line) is read in one pass: 40,000 lines in under a second instead of about 14 seconds.

### Fixes

- **Desktop (macOS, Linux), Today:** after Enter in the capture line, the beginning of the next entry is no longer lost.
- **Phone, selection:** a selection in reading view no longer stays under the docked bar when the system does not report the end of a press; it moves above the bar at the latest three seconds after the last movement. Screen readers and voice control name each action by the word the bar shows.
- **Desktop (Linux), tables (#118):** the system's text menu over a table cell you are editing no longer closes the cell, so Copy and Paste act on the selection.
- **Phone, bookmarks and Recent:** since 0.8.7, the bookmark list and **Recent** opened every file that is not a note as a database; adding or renaming a view there wrote database settings over the file (a picture, a PDF, a CSV file). Such files now open as what they are, and Plainva writes database settings only to `.base` files.
- **Desktop, mail:** the filter buttons under the header of the message list no longer touch its line.
- **Databases, relations:** if Plainva cannot write the reverse column in the other database when you add or remove a relation, it now says so as a save error with the reason (**The database could not be saved: …**), on the desktop and the phone. Before, the desktop said nothing and the phone wrongly said the reverse relation already exists.
- **Desktop, databases:** a database file whose extension is written in capitals or mixed case (`Projects.BASE`) now opens as a database in the main and the side area, as it does on the phone and in embeds, and the graph no longer shows it as a node.
- **Phone, a session saved by 0.9.1:** a picture or text file that 0.9.1 had kept on the database screen comes back as a picture in the viewer or as a note; a PDF kept there is left out.
- **iPhone:** the camera permission text names both uses: photos for notes and journal entries, and scanning the QR code of an encrypted workspace.
- **Databases:** after a reload, a change from a column's footer could go to a new, empty view instead of the one shown (desktop); after deleting a view, the last remaining one is shown (phone).

### Maintenance

- Security updates in the desktop app: `serde_json` 1.0.157 (RUSTSEC-2026-0649, RUSTSEC-2026-0650), `rustix` 1.1.6 (RUSTSEC-2026-0486); moved off the yanked `async-executor` and `pin-project-lite`.
- Dependencies updated: `zip`, `rmcp` and `mail-parser` in the desktop app; Lucide icons 1.87 (a few symbols are redrawn with the same meaning) and further minor and patch versions.

### Known limitations

- Plainva AI is in beta. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **Plainva AI:** the changes in this release have run only against simulated providers, not against a real one.
- **Today:** the new Today has not run on a physical phone or in the desktop app outside tests yet. On the phone the tasks under **No set time** still show in the phone's earlier task rows. On the desktop, if saving an entry from the capture line never finishes (a drive that stops answering, for example), that entry and every entry you type after it stay in the stream as **Saving...** and are not written; leaving Today does not ask about them, and closing the window, the vault or Plainva waits up to its time limit and then goes on without them.
- **Phone, selection:** the docked actions have not run on a physical phone yet, only in the Android and iOS browser engines. A selection on a bottom line that is only partly in view can stay under the bar.
- **Home-screen shortcut:** on iPhone the shortcut keeps its old name and the sun until Plainva has been opened once after the update. On Android its name can be cut off in French, Italian and Polish when the shortcut is pinned to the home screen. Neither has been checked on a device.
- **Switching models in a conversation:** after the assistant has read several notes at once, a follow-up question to a model with an entered **Context window** can stop with the notice that the request does not fit that window.
- **Mail and the AI:** a date that hangs on a Hebrew word without a space in the plain-text part is left out; subject, names and file names longer than 2,000 characters are read only up to there. Checking a mixed-script mail of 40,000 characters of plain text takes about 3 to 16 seconds.
- **Tables:** an open table cell still loses what you typed if the table is redrawn by a change from elsewhere (sync, the AI, another window) while you type.
- **WebDAV:** a password typed anew for an existing account can take up to a minute longer to reach your other devices while the shortcut is active.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Passwords between devices:** the three cases named in 0.9.0 still apply (a change right before or after a device's secure storage was cleared, an account with a different address per device, a device set back to 0.8.7).
- **Databases from Obsidian:** Plainva does not read `file.inFolder("…")` as a database's source yet (it reads `file.folder == "…"` and `file.hasTag("…")`). A database that names its folder only that way is not narrowed to it and shows every note of the vault.
- **Databases, relations:** when only the reverse column in the other database could not be written, the message still says **The database could not be saved**, although your own database was saved.
- As in 0.9.0, an extremely large note can make the app crash on the phone.

These are specific corrections and improvements, not an independent security audit.

## [0.9.1] - 2026-12-04

Plainva 0.9.1 brings Today to the desktop, starts with about half as much code, finds tasks in large vaults faster, and syncs over WebDAV with fewer full listings. It also closes two of the known limitations of 0.9.0: closing or switching a vault no longer hangs on a stuck save or sync, and a keychain dialog on the desktop no longer holds every window.

### Today on the desktop

- The **Today** area shows your events, tasks and day at a glance on the desktop, as it does on the phone.

### Faster

- **A smaller start, both shells:** Plainva loads about half as much code at start as 0.9.0 (desktop 7.8 → 3.9 MB, phone 7.9 → 4.1 MB); everything else loads when you first need it. A part that fails or takes too long to load says so in its own area, and nothing you write waits for it.
- **Tasks in large vaults:** the tasks view, reminders, widgets and task queries read your tasks from the index instead of reading every note again. Nothing changes in your files, and the index format stays the same.
- **Opening a large vault:** the first full read of a vault reads ahead, and the desktop reads several files in one call.

### Sync

- **WebDAV with fewer full listings:** with a server that marks every change below its folders, Plainva asks only for the vault folder's tag between two full listings, which saves data. Anything to write still starts from a full listing. A server that contradicts itself once turns the shortcut off for good; a server without these marks is listed in full as before. It does not apply to a sync interval of one minute or longer, nor to vaults with the old sync encryption by passphrase.
- Settings, accounts and comments written on this device go out with the next cycle on the WebDAV shortcut too.
- A full WebDAV listing asks only for the three properties the sync reads.

### Phone

- The vault name at the top of **Notes** opens the vault list.
- **Note details** shows the note's word count beside its title (text only, without properties).

### Dates and times

- Dates and times appear in the app's language and in one style across calendar, tasks, notices and lists; mail and the AI conversation follow later.
- A due date in another year shows the full year (`09.11.2027`, not `09.11.27`).
- Times in notices and lists drop the seconds (logs keep them).
- In Japanese, the 12-hour clock counts from 0 (`午前0:05`).

### Fixes

- **Closing, switching and reloading a vault** wait within one deadline. If a save or a sync does not answer (on a network drive, for example), Plainva gives up on it, ends that vault cleanly and opens the next one, instead of hanging until you quit the app. Owed changes stay queued.
- **Phone, steps on a vault** (decommission, lift, sign-in steps) hold the vault's sync for their whole length; an interrupted step is offered again and says what it left.
- **Desktop keychain:** a dialog of the system keychain no longer holds the Plainva windows; every access to the keychain takes one queue, in order, and a locked keychain is not taken as a refusal.
- **Desktop, saving:** a failed save of a note you already left is tried again by itself, as on the phone.
- **Phone, index:** a read waits for an open transaction instead of running inside it.
- **Phone, network:** a request the app gave up waiting for is now cancelled on the device as well (Android and iOS), so it no longer holds the next opening of the same vault.
- **Calendar over CalDAV (#119):** a new event or series created in Plainva stays on screen until the server shows it, a new series shows its occurrences, and a retry writes only over what is provably its own — so it no longer disappears or arrives twice.
- **Sync:** an owed deletion is queued only for a file that is still gone right before its entry; deletions an ended app left owed reach an encrypted workspace's queue at once, so its mass-deletion question is asked.
- **Phone, databases:** a URL cell opens the cell editor again.
- **Touch devices:** hover effects no longer stick after a tap.
- **Databases:** view names in `.base` files are read the same way on both shells.
- **Phone, tables (#118):** text selected in a table cell or in other rendered content in reading view can be copied (**Copy**, **Select all**). While editing, Plainva's formatting bar now stands below the selection where there is room, clear of the system's own menu.
- **Deleting a database:** **Also delete all elements** starts unchecked when the database's source does not narrow the vault to a folder or a tag, or holds a condition Plainva does not apply (Obsidian's `file.inFolder("…")`, for example). Before, deleting such a database offered every note of the vault for deletion, already checked.
- **Plainva AI:** a conversation that reaches its limit of tool calls now gets one last turn to answer from what it has read, instead of stopping without an answer. Calls that were not run are no longer listed as failed.

### Maintenance

- Dependencies updated: 22 minor and patch versions, among them Capacitor 8.6.3, DOMPurify 3.5.0, several CodeMirror packages and Vite.

### Known limitations

- The AI is experimental. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **WebDAV:** a password typed anew for an existing account can take up to a minute longer to reach your other devices while the shortcut is active.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Mail and the AI:** words that are invisible only because other boxes cover them or cut them off can still reach the AI when it reads a mail.
- **Passwords between devices:** the three cases named in 0.9.0 still apply (a change right before or after a device's secure storage was cleared, an account with a different address per device, a device set back to 0.8.7).
- As in 0.9.0, an extremely large note can make the app crash on the phone.
- **Databases from Obsidian:** Plainva does not read `file.inFolder("…")` as a database's source yet (it reads `file.folder == "…"` and `file.hasTag("…")`). A database that names its folder only that way is not narrowed to it and shows every note of the vault.

These are specific corrections and improvements, not an independent security audit.

## [0.9.0] - 2026-11-21

Plainva 0.9.0 brings **Plainva AI (Beta)**, an assistant that reads, searches, drafts and answers inside your vault. It is **off on every device until you switch it on** under **Settings › AI**. It talks to a provider you set up yourself with your own key (Anthropic, OpenAI, Google Gemini, OpenRouter or your own OpenAI-compatible server), or to a model on this device. Plainva runs no server for it and receives nothing. Before the first request it shows what goes out; **Ask before every request** shows it every time, and **Fully local** lets only models on this device answer. The AI is experimental.

**Please update every device that uses the same vault.** An older version opens no `plainva://` links and creates no next task for a recurring task with a block link. If you use an encrypted workspace, update every desktop that syncs that folder. And: a device on 0.8.7 no longer receives a password through sync from an updated device. Until then, enter the password yourself on the device that is not yet updated.

### Plainva AI (Beta)

- **Beside the note** — on the desktop, the AI button, **Ctrl+J** (⌘J on macOS) or **Ask AI** opens the conversation in the right sidebar at its full height, and the calendar above it becomes the current week. **Pop out** makes it a small window; **Dock in the column** brings it back. On the phone, **Ask AI** opens the AI sheet over the note, and the **AI** area has a start page.
- **Where an answer comes from** — a calm line under every answer names the notes that went along and where the request went. Plainva warns only when an answer names a note as a source that was neither sent nor read.
- **Conversations about your vault** — the open note, a selection, search results and, if you allow it, your appointments, tasks and mail as context. Notes whose privacy rule keeps them off the cloud stay out.
- **Suggestions first** — changes to a passage, a property or a database cell wait as suggestions; a new note is a draft. **Apply directly** (per conversation) and the folder rule **Change without asking** let it write at once, and a version is kept before every write. Deleting, renaming and moving always ask.
- **Skills, routines and memory** — fourteen skills come with the app, and you can write, review and import your own. **Routines** run a skill at a set time while Plainva is open. The vault's **memory** holds what you accept from a conversation.
- **Search by meaning** — finds notes through related words, computed on this device with a model you download once, or with your provider if you choose so explicitly.
- **The internet, per vault** — reading pages and searching, switched on per vault and chosen per conversation.
- **External tools (MCP)** — connect MCP servers you trust; each call asks.
- **Desktop only: other AI apps and agents** — Plainva's own MCP server lets an AI app on the same computer read the folders you allow (no network port); external agents work in the vault's folder.
- **iPhone and iPad:** Siri and Shortcuts find notes by title; off by default.
- **Settings › AI** is arranged in groups, with the answering profile first; a vault's folder rules show as named columns.
- Every answer is marked as written by an AI; **Feedback on the AI (Beta)** is under **Settings › AI**.

### Links to a note, a heading or a block

**Copy link** and **Copy block link** give any place in a note an address (`plainva://open…`) that opens it from an event, a mail, a task, a bookmark or another app — in both shells.

### More new things

- **First start:** on the desktop, **Welcome to Plainva** leads with **Try it with the tour**, and **Open an existing folder** goes straight to your notes. On the phone, a new vault offers the tour first, and **I already have a vault** guides you to your folder or your cloud. A new vault that fails takes back only what it created.
- **On start**: open as you left it, or start fresh.
- **A default mailbox per vault**; on the phone, every mail row names its mailbox, and snoozed mail has its list.
- **Version history** for any file, images included.
- **Tasks:** a task with subtasks shows how many are done; the due date picker writes a time and a reminder for a checkbox task; a new task without a task database lands in today's daily note.
- **Phone:** Today jumps to any day from the date under its title; **About & diagnostics** shows why the app last ended.
- An embedded file that is not a note shows as a card with **Open**.
- **Spell checking on Linux**, with the system's dictionaries, in the AppImage too; the setting says when none is installed.
- **Rebuild index:** when a vault cannot open because its index database is damaged, the start screen of both shells offers to rebuild it — the old database is set aside and no note is deleted. When only the search index is damaged, the vault opens anyway and search offers the same way.

### Known limitations

- The AI is experimental. Encrypted workspaces stay experimental until an independent review.
- The AI texts in eight languages are translations that no native speaker has read yet.
- **Mail and the AI:** words that are invisible only because other boxes cover them or cut them off can still reach the AI when it reads a mail. Text that an element hides itself does not.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Passwords between devices:**
  - If you change a password on a device shortly before or shortly after its secure storage was cleared or restored from a backup, and that device does not sync in between, Plainva cannot tell the new password from the old one; it may then be replaced by the state of your other devices.
  - If an account has a different address on each device (for example the home-network address at home and the public one on the road) and you correct the address on one device, the other devices may lose their password for this account. Sign in there once again.
  - If you set a device back from 0.9.0 to 0.8.7, be aware: the passwords for calendar, mail and sync stored there may count as newly entered on other devices and be taken over there. That has always been so between devices on 0.8.7.
- **Desktop:** a dialog of the system keychain (to unlock it or to allow access) holds every Plainva window until you answer it — on Linux with a locked keyring, and on macOS at the first access.
- If a save or a sync hangs without an answer (on a network drive, for example), closing or switching a vault can hang; then the only way out is to quit the app and start it again.
- As in 0.8.7, an extremely large note can make the app crash on the phone.

### Security

- **No passwords or sign-in data in the settings file any more.** Until now, your saved passwords and sign-in data were also stored readably in Plainva's settings file, because the sync between your devices kept a note there of what it already knew. From 0.9.0 on, none of it is stored there; the credentials themselves stay where they were saved. Backups of the profile folder (on the phone: device backups) made before the update still contain this file with the passwords and sign-in data. If such backups have left your hands, change the passwords concerned.
- **A question before a password goes to an unconfirmed address.** If an account has an address in your home network or one without encryption (`http`), and its password came to a device through sync from another device, Plainva asks once on that device after the update before it sends the password there: under **Cloud accounts**, the account shows **Confirm address** with the address. If it is yours, choose **Confirm**, and the account carries on at once. If you entered the password on the device yourself, Plainva does not ask — unless it cannot tell for sure; then it would rather ask once too often.
- **One view per reader:** a reader with a narrower view (an AI app, an agent, a skill) searches, reads and changes a note only as it may see it — properties, backlinks, summaries and memory included.
- The path wall of Plainva's MCP server asks what the core asks.

### Fixes

- An error in one area shows in that area instead of taking the whole app down (both shells).
- A deletion happens only with a backup snapshot; without one, Plainva asks first — once for everything selected, not once per file.
- A second phone can join an encrypted vault.
- **Android:** the automatic ZIP backup of a large vault could close the app shortly after start, again on every opening (since 0.8.2); the backup now writes in parts. Files of 8 MB and more reach OneDrive (Dropbox: 150 MB and more), and a local model downloads. On-device calendar (experimental): deleting a single event no longer deletes the whole series, and events keep their time.
- **Phone, picked folder:** writes, deletions and renames keep their order, across folders too.
- **Sync:** a deletion or move goes out only against the version the device expects, so another device's change is no longer lost; an empty folder deleted outside the app stays deleted; a file in the Google Drive trash counts as deleted, and Plainva deletes there for good again; nothing unencrypted reaches a folder that holds an encrypted workspace; Google Drive files that stay unresolved are named.
- **Encrypted workspaces:** no text is lost when two devices change the same thing at once; another device's mass deletion is held as a question; a refused write is kept and reported; two devices that keep deleted files agree without a duplicate conflict copy.
- **Saving:** a failed save is tried again for about five minutes in both shells; the status bar says **Not saved — trying again**.
- **Desktop windows:** quitting waits until every window has saved, and the next start says when it ended earlier; an update waits for pending writes; an auxiliary window creates nothing twice.
- **Databases:** a change to a view is merged into the `.base` file instead of overwriting it, in the auxiliary window too; a hidden column of a board keeps its place.
- **Search index:** a file that changes during the index run is read again, and search shows the new text after quick saves.
- **Large tables:** a very large table no longer slows down the index and reading view; formulas in reading view look as before.
- **Calendar:** an all-day event on the device lies on its day west of UTC; an event ending at midnight keeps its end; a recurring CalDAV task with exceptions is one task; a fetch with nothing new no longer reloads an open view.
- **Pinboard:** the search in a database's header no longer takes cards out of a board's arrangement (since 0.8.4).
- Files with unusual names open, embed, import and serve as templates again.
- Issues of 14 November: the template dialog (#170), task lists that cannot reach their notes say why (#172), start on Home (#173), code blocks (#175).
- **iPhone and iPad:** Plainva's own files and databases no longer show in the Files app, the databases stay in the backup, and moving the drafts loses nothing.
- What opens while a session is being restored stays open (phone), and a note link that arrives during the restore keeps its tab (desktop).
- `{{vault}}` in a template is the vault's name in Plainva, on both shells; auxiliary windows follow the daily-note naming; on the phone, a deleted note leaves the navigation.
- **Mail:** subjects in several encoded parts or rare charsets read the same on both shells; a nameless attachment saves with its type; the phone lists every file of an IMAP message, as the desktop does; the AI reads exactly what the mail reader shows.
- **Accounts:** one Nextcloud stays one account on every device and every connect (#174); two connections at once no longer undo each other, and a calendar no longer takes the sign-in of an account being connected; two users whose names differ only in case stay two accounts with their own passwords; the guided repair offers duplicate rows of a password account; a password typed on one device reaches the others even after changes elsewhere; a sign-in that **Remove account** could not delete is deleted later.
- **Reading view:** links, formulas and tables read as the note writes them; a block ID on a line of its own no longer breaks it, and at the end of a line it is faint in the live preview.
- **Properties:** a date under `!!timestamp` keeps its tag when it changes; removing a `|+` entry no longer takes the indented comment behind it along; a value a YAML anchor refers to is refused with a readable hint instead of an unreadable block.
- **Templates:** a template with a placeholder title is indexed under its file name.
- **Sync:** when the app ends in the middle of a step, the next start takes over what sync had already removed or written instead of taking it for your change.
- **AI:** a request too large to send says so instead of reporting the device as offline.

The AI, encrypted workspaces, the on-device calendars, voice notes and the location stamp remain experimental. These are specific corrections and improvements, not an independent security audit.

## [0.8.7] - 2026-11-04

One account, one sign-in. This release brings together the changes since 0.8.6: every account signs in once for files, calendar and mail and has a page of its own, Plainva brings its own Google sign-in, one assistant connects every provider, the settings can be searched, `tasks` queries from Obsidian show as task lists, checkbox tasks with a time can remind you, and a long round of fixes for sync, mail, typed input, properties, `.base` files and the phone. Shared improvements apply to desktop and mobile.

If you use Plainva on more than one device, please update all of them (see *Accounts and sign-in* below).

### Accounts and sign-in

- **One sign-in per account.** Connecting a Google or Microsoft account, switching a service on at its card and **Sign in again** ask once for everything the account carries — files, calendar and mail — and each service then says whether it was granted. A service you left unticked on the provider's consent screen is named as such, instead of failing quietly. Connecting an account the vault already has extends it instead of adding a second card.
- **Plainva's own Google sign-in.** Google now works with the **Standard sign-in**: you enter nothing and need no Google project of your own. An **Own client ID** stays possible under **Sign-in on this device**, and the editor now says which client type each device needs (a Desktop-type client on the desktop, an iOS-type client on the phone) and explains “redirect_uri_mismatch”. Thanks for [#142](https://github.com/plainva/plainva/issues/142). Google has not verified Plainva's sign-in yet, so its consent screen can show a notice about an unverified app until it has.
- **A Google account connected through Plainva's earlier sign-in signs in once more.** Plainva's first Google project is retired, and Google refuses its clients. A device that used it — the built-in sign-in on Android, or a client from that project entered as your own — moves to the **Standard sign-in** the first time it reads the setting; the account then asks to be signed in again. A client of any other project stays your choice.
- **One account page for every provider** — Google, Microsoft, Dropbox, iCloud, WebDAV, S3, IMAP and the calendars on this device: one state with at most one button, a switch and a page per service (the cloud folder and interval, the calendars and task lists with their colours, the mail folders, senders and signature). **Check connection** asks each service with what this device holds and says what works, what lapsed and what was never allowed, with an action that helps. **Sign out on this device** removes this device's sign-in and leaves the account, its settings and your other devices alone; **Remove account** asks first and names what goes.
- **A service switched off reaches every device.** Switching files off for an account stops them for the vault on every device; the settings keep travelling, so switching back on reaches the others too. Removing a mailbox and connecting it again are now ordered across devices by a counter instead of by the clocks of the devices. A device on 0.8.6 does not know either, which is why every device should be updated.
- A calendar or mailbox that still signed in on its own hands its sign-in to its account when the vault opens; one that cannot keeps working as before and tries again next time.
- Desktop: a calendar connected together with files no longer fails with “the target account or vault changed”, and the calendar connects on the first sign-in. **Open an online vault** signs in like every other connection and ends with an account card.
- An account added again after a removal is no longer dropped on the next import, and merging duplicate account cards only happens where no mailbox or sign-in is lost; what cannot be merged is offered for repair.

### Connecting

- **One assistant for every provider.** Dropbox, Nextcloud, iCloud, WebDAV, S3 and the IMAP suites sign in through the same step as Google and Microsoft: it says which services it asks for, names each secret as the provider names it and links where to create it, and puts **Other sign-in** (own client ID, Dropbox app key, Gmail with an app password) in one place. Nextcloud has its own entry, and the provider list can be searched.
- **Every service reports its own result.** A failed service no longer stops the run: the others are set up, and each failure says who failed — this device, the provider, the network or Plainva — in one sentence, with the provider's own words underneath where a diagnosis needs them.
- **A step bar for the whole way** — sign in, folder, calendar, email. The folder step asks for the folder with **Choose folder**; every step can be skipped, **Stop** asks first and keeps the sign-in and everything already set up, and a summary ends the run.
- **A folder with notes keeps its own.** The starter notes of a new vault are not copied into a cloud folder that already holds files; an empty folder takes the whole vault.
- The Dropbox app key is a choice per device, in the same place as the Google and Microsoft client.

### Settings

- **Search over all settings**, at the top of the settings rail: a hit names page, card and row, opens the page and lights up the row.
- **Explanations behind the ⓘ.** General explanations moved behind a button at the end of a setting's label; steps and warnings that decide something stay visible. The visible text of the settings is less than half as long as before.
- **Newly ordered pages.** “Content & structure” became **Notes & filing** and **Daily notes & journal**; the OKF commands moved to **Maintenance**; **Updates** is a group of **About & diagnostics**; the **Sync** page carries the sync, with its diagnostics folded at the end; the danger zone of **Security & Sharing** stands at the end of the page. A new **Startup** card holds starting with the system, opening the last vault and restoring the window layout.
- Every on/off setting that acts at once is a switch, and **On this device only** marks a vault setting that does not travel with the vault.
- **The week start belongs to the vault** and travels with it; a vault without one keeps this device's choice.
- A folder or file setting can no longer point into `.plainva`, where notes are not indexed, not synced and get no versions.
- Desktop: the vault has a page of its own, as on the phone — rename it in Plainva (the folder keeps its name), export it as a ZIP, or delete it; a folder Plainva did not create is only forgotten.

### Tasks and calendar

- **Task queries from Obsidian.** A ` ```tasks ` block from Obsidian shows as a task list in the editor and in reading mode, also inside a quote or callout, with group headings, **Explanation**, rows you can tick and **Edit query**. Lines Plainva does not understand yet are named, not dropped in silence; nothing is ever written into the block.
- **Reminders for checkbox tasks.** A checkbox with a due date and a time — `- [ ] Call Bob 📅 2026-11-10 14:30` — reminds you once **Checkboxes with a time** is switched on for the vault (off by default); a date alone does not remind, and nothing is written into the note. A `tasks` query in Obsidian does not recognise the date of a line with a time after it; Plainva accepts that and says so at the switch.
- **Due dates with quick choices and a time**: Today, Tomorrow, This weekend, Next week and No date, then the month and a time row. “Next week” follows your week start, also when snoozing a mail.
- **A task row does the same everywhere**: a link in a task's title reads as its text and opens its note, subtasks stand under their task, and today's finished tasks fold under **Done (n)**.
- **Deleting an event works the first time.** After an edit the calendar kept the event's old version, so the next delete was refused as “changed remotely” and only a second delete a minute later went through. Every write now keeps the version it got back, and a refused delete looks again before it asks. Thanks for [#119](https://github.com/plainva/plainva/issues/119).
- A repeating Apple reminder ticked in Plainva comes back open with its next date, and its finished copy makes no second note. A write from Plainva no longer erases the notes of an Apple reminder or the description of a CalDAV task.
- An entry placed into a calendar follows its appointment on the phone too, and **All events** deletes a series in a calendar on this device.

### Sync

- **Fewer needless conflict copies.** The base the sync merges against is written in one step, so an app that ends in between no longer leaves it half written; a streamed upload no longer leaves the previous text behind; an image, a PDF or a `.csv` that only got a new stamp in the cloud stays your version and goes up; and a file in another encoding that another program turned back into UTF-8 writes without a copy.
- **“Same name, two files.”** Two files whose names differ only in how a letter is encoded — left in a cloud folder by older versions — are now shown with folder, size and date, and whether they are identical. **Remove duplicates** removes identical copies (their content stays in the version history); **Keep both** gives a differing one a free name such as “Name (2)”. Nothing is removed without your click.
- **Sync data belongs to the folder.** Removing an account no longer clears what the sync knows; connecting the same folder again compares against it instead of making a conflict copy of every changed file. A vault that has synced before never gets a new, empty cloud folder by itself.
- A file the provider refuses for good (Google Drive's “abusive” flag) is skipped and named instead of holding up the vault, and nothing is uploaded over it; your version goes up as a conflict copy, and the open editor follows it.
- A name this device's file system refuses no longer holds the first sync of a vault.
- Notes downloaded by the sync count by when they changed on the server, not by the download.
- Closing a conflict with **Keep both files** or **Delete conflict copy** tells the open editor, and a conflict copy is checked and settled in one step.

### Files and `.base`

- **A `.base` file saved without a change comes back unchanged.** Unknown keys, the keys of each view, view types Plainva does not know (a map, a board from Obsidian) and Obsidian's own `groupBy` are kept as written. A filter condition Plainva cannot read shows **Not applied** instead of silently showing more rows; `file.folder == ""` means the vault's root, and the `file.tags` column fills. The user guide has a complete `.base` reference.
- **Dot files** such as `.notes.md` or files in `.attachments/` are hidden from every surface — tree, search, graph, suggestions, tags, tasks, databases — the same in both shells and every vault location, and they keep syncing. A link to one still resolves.
- **Pins of the graph and recently opened notes are each device's own.** In a vault folder shared through Dropbox, iCloud or a network share, two devices no longer overwrite each other's pins and recent notes. Obsidian's bookmarks are taken over once each, so a bookmark you removed no longer comes back.
- A note with a pathological paragraph — a line of a hundred thousand brackets, say — no longer holds the app for minutes.
- A line that ends in a carriage return of its own (a note from a classic Mac) is a line for tasks too.

### Writing and editing

- **What you type is kept.** A dialog with typed text — a journal entry, an event, a new folder name, a wizard — asks **Discard your input?** before it closes over it, and so does closing the window or switching the vault.
- A draft is offered only at the note it belongs to: drafts of two notes with similar names, or of two vaults, could share one file and be restored into the wrong note.
- A second window's save that takes long is no longer reported as failed while it still lands, and the quick capture no longer writes its line twice.
- **The OKF conversion never damages its own backup**, converts a note once per run, and its undo puts a note back only while you have not changed it since.
- **List items with several spaces after the marker** keep one gap, and wrapped lines start under the text; a task with spaces before its box no longer draws a bullet too.
- A table cell being edited keeps the system's text menu: a right-click offers spelling and copy. Thanks for [#118](https://github.com/plainva/plainva/issues/118).
- The editor reads pictures, wiki links and the properties block as the reading view does: an encoded picture name such as `Zoom%20one.svg` shows its picture, `[[Note\|alias]]` in a table leads to “Note”, and a value in the properties block no longer unformats the rest of the note. A fence shown inside a code block no longer closes it, and a code block inside a quote or callout is code for every reader — ticking a task in reading view no longer writes into it.
- A task typed anew keeps its box in line with the tasks around it, and a Mermaid diagram in a callout is drawn in the live preview.
- A write you started that fails now says why — a new database, a tick, a template, an adopted overview, a `.base` that could not be saved.

### Links, properties, templates, overviews

- **Only web, mail and phone addresses leave the app.** A link opens outside Plainva only when it is `http`, `https`, `mailto` or `tel`; any other address, from a note, a database cell or a mail, is refused with a notice.
- Properties are read and written by one rule: a block that is not a map is refused by reader and writers alike with one sentence, an alias key is found under its name, and a value keeps its spelling. Keys a note took over from a template (`plainva.tasks: false`, `plainva.templateFor`) are listed in the task view and can be removed after a question.
- Templates: an escaped placeholder stays text, `{{daily}}` follows the day boundary, and **+ Entry** on the desktop follows the folder and type rules. A template assignment follows its database when it moves.
- **Overviews:** adopting a note as a folder's overview takes its bookmarks and open tabs along, counts a `[[#Heading]]` link on its own, and offers to keep links that name another overview only as `index` pointing where they led. Generating an overview offers the same, for one folder and for all at once.
- A new database entry made from an embedded database never replaces a link its host note already carries.

### Mail

- **Every row is its address.** An action — read, star, move, spam, delete, undo, a rule, a snooze — acts on the message it stands on: in a conversation, your reply from Sent could share its number with a message in the inbox, and the action hit that one. Outlook's “Deleted Items” is recognised as the trash in its languages.
- **Snoozing can be undone** from its notice, in **All inboxes** and every list.
- A Microsoft mailbox sends and saves files over 2.8 MB through an upload session.
- A second **File as note** fills a note that was filed without its text, and a picture from the web in a filed mail becomes a link, so opening the note no longer fetches it.
- A message reads the same on both shells: a plain-text mail has a text view on the desktop, other text types and digests open, **+ .eml** works on a note filed earlier, and a `mailto:` link opens Plainva's composer from the message's mailbox.
- The composer and the mail tab notice a mailbox connected or removed while they are open; a busy service says so in plain words; one notice counts every refused message; the desktop list shows each message's opening words.

### Desktop

- The main window starts where you left it instead of centred, and quitting from the tray keeps its place. Settings reach every window.
- A copy installed by a package manager can leave updates to it: with `PLAINVA_UPDATES_MANAGED_BY` set, Plainva does not ask the update feed, and **Updates** says who brings the next version. The Nix flake contributed in [#124](https://github.com/plainva/plainva/pull/124) uses it for its community-maintained `plainva-bin` package (x86_64 Linux) and offers a development shell.

### Phone

The phone has the same changes as above and its own release notes; on its own it gains one-handed writing, a calendar head like every other area, lists for **Recent** and **Bookmarks**, and opening a vault that shows what it is doing instead of a blank screen ([#143](https://github.com/plainva/plainva/issues/143)).

### Security

- Links leave the app only as web, mail or phone addresses (see above); before, the phone handed other schemes from a note to its web view.
- Pictures from the web in filed mails are no longer fetched when the note opens.
- Diagnostics record the address and parameter names of a sign-in answer, never their values.

Encrypted workspaces, the on-device calendar, voice notes and the location stamp remain experimental. These are specific corrections and improvements, not an independent security audit.

## [0.8.6] - 2026-10-23

Ticks from your provider arrive. This release brings together the changes since 0.8.5: tasks ticked at Google, Microsoft or over CalDAV that reach their note, a round of wishes from testers, among them a choice of how links look, Markdown links that lead to one place, an upload that writes only over the version it expects, and fixes for properties, templates, files in other encodings, mail and the index. Shared improvements apply to desktop and mobile.

If you sync a vault across devices, please update all of them (see *Sync* below).

### Tasks and calendar

- **A task ticked at the provider reaches its note.** Every task list is fetched on its own: a list that fails costs only that list, and its problem stands above the task view. A tick, a status or a due date the note cannot hold — no done column, no date column — is no longer recorded as agreed; the list says why, and the change arrives once the database can take it.
- In a status column the done option is the one named done, wherever it stands; a cancelled option counts as closed and never reopens the task at the provider. CalDAV reads `COMPLETED` and `PERCENT-COMPLETE:100` as done.
- Due dates are kept: a date column added later gets the provider's dates instead of clearing them at the provider, a time you put into a note survives a tick at Google, and a reminder's time from the phone is no longer sent back without it.
- **A saved event stays on screen.** On the desktop an event could disappear after saving and come back a moment later, when a refresh that had started before the save arrived. Thanks for [#119](https://github.com/plainva/plainva/issues/119). **All events** of a series can be deleted where only its occurrences were cached, and a deletion the provider refuses says “not deleted”.
- On the phone, **Show tasks** puts due tasks into every calendar view, and a database's entries show in the day, 3-day and week views too.

### Wishes from testers

- **Settings → App → Appearance** chooses how links look: **Links to notes** (wiki links and Markdown links into the vault) **Underlined** — the default, as before — **Tinted**, **Colour only** or **Subtle**, and **Links to the web** **Underlined** or **Colour only**. A link to a note that does not exist yet stays muted and dashed, and high contrast underlines every link.
- **Show week numbers** is one choice per device for every calendar — sidebar, calendar tab and phone — switched at the foot of each date picker. A time grid names its week in the title.
- On the phone the all-day row stays pinned above the hours, shows five rows and then “+ n more”, like the desktop.
- A new note opens to be written in, whatever the default view says.
- Task boxes in a note and in the journal grow under a finger. On the phone, **New task** and a database's date cell pick their day from the app's own calendar.
- Desktop: the main window comes back with its size, place and maximized state.
- Desktop: **Open new notes in a new tab** (**Settings → Editor & notes**, off by default). Thanks for [#135](https://github.com/plainva/plainva/issues/135) for both.
- Tabs with short file names no longer carry empty space.

### Writing and editing

- A click into an open table cell places the caret; the cell used to swallow every press and keep its text selected. Thanks for [#118](https://github.com/plainva/plainva/issues/118).
- macOS: with **Spell checking** on, misspelled words are marked again. The system setting the web view needs was never switched on; Plainva now sets it at start when nothing is stored. Thanks for [#135](https://github.com/plainva/plainva/issues/135).
- In a managed `index.md`, a long file name ends in “…” inside its tile, and the tooltip names it whole.
- A jump from the outline puts the heading at the top, in both shells.
- An embed in a code span, a comment or behind a backslash stays text instead of drawing a picture mid-sentence.
- A menu takes the keyboard when it opens and gives it back when it closes; a held Enter no longer picks an entry twice. Select lists, the property popovers, a database's cell editors, the date field and the graph's filters close on a press beside them, also on the title bar of a floating window.

### Links

- One rule says where a Markdown link `[text](target)` leads: from the linking note's folder first, as every Markdown reader reads it, and where nothing lies there, where the wiki link of the same text leads. It holds for the editor, reading mode, table cells, comments, the journal, database cells, the phone, the graph, backlinks, renames and the clean-up. Before, the editor could create a note named `My%20letter.md` beside the real one. Only web, mail and phone addresses are handed to the system.
- A wiki link is read before Markdown reads anything into it: `[[_private_]]`, `[[__init__]]` and an alias with emphasis or a code span are links for the index, backlinks, the graph and a rename, and the reading view shows a name as it is written. The index catches up in the background, reading only the notes concerned.
- Preparing a note adopted as a folder's overview no longer breaks the links to and from it, and the phone offers to prepare it too.
- **Remove text link(s)** in the graph works on Markdown links and embeds as well, and leaves the properties and code alone.

### Properties and templates

- **A note's properties are read field by field.** One value its field does not take — an empty `tags:`, a date under `timestamp`, a number under `title` — used to hide every property of the note: no tags in the index, “No properties” in the panel, every write refused. Such a value is now read as the text it is written with, and the panel says when a block cannot be read at all.
- Because more notes are now read, databases, filters, the tag tree, the graph and template rules by `type` can show notes they missed before. In an encrypted workspace, a slice rule by tag or property now also matches such a note, and it becomes visible to the slice's members with the next sync.
- A property write that fails is said, with its reason: a note's icon and colour, a rename of a property across a database — which now asks every note first and does not start where one refuses —, a removal, a relation added to a note, which now keeps the links it had.
- A note made from a template no longer keeps what is meant for the template alone: `plainva.tasks: false` (its tasks were missing from the task view), the database assignment and an old `okf_version`. Notes that exist are not rewritten.
- Every way a template is filled gets the same context: the week start and the clipboard reach the desktop's daily note and database entries, `{{daily}}` works in the phone's daily note, the mail composer asks a template's questions once, and an entry made in the background knows `{{folder}}` and `{{vault}}`.
- The caret of a database template arrives in the peek window where the entry opens.
- A new note gets the type the vault is set to, also from the phone's capture button, a link and the share sheet, and on the desktop for a task made from a mail or a comment.
- A published slice refuses a note whose properties block is no YAML map, and names that note, instead of dropping the block without a word.

### Files

- A file is text when its name says so and its bytes are UTF-8. A `.csv` in Windows-1252 opens as **This file is not text** and is never written over as text — before, its first save could replace characters for good. Text being edited when a file turned into another encoding is kept as a copy beside it.
- On the iPhone, a file in the app's own storage keeps its byte order mark when it is read; before, a save dropped it and the sync carried that on.
- A line that ends in a carriage return of its own — a file from a classic Mac — is a line for merges and everything that writes beside the editor. The first change to such a file turns its line endings and says so.

### Sync

**Please update every device that works with the same vault.** The upload check below runs on the device that uploads: a device on an older version can still write over a change another device made in between.

- **An upload writes only over the version it expects.** Every upload names the version it expects on the server, and with WebDAV, S3, OneDrive and Dropbox the server refuses the write when another device uploaded in between. Nothing is written then; the upload stays queued, and the next sync merges the other version in or keeps this device's version as a conflict copy. Before, the other device's change could be overwritten and then be gone on both devices, without a conflict copy. Google Drive keeps the check it already made before an upload.
- **A note's own text is kept beside an open conflict.** When another device contradicted a note with an open conflict before this device had uploaded it, only the draft was kept and the note's own text was lost. It now stays as a further conflict copy.
- **A file kept although the cloud deleted it goes up again.** A file deleted in the cloud while this device still had unsynced changes to it was kept — and then lived on this device only, while the notice about kept files came back in every cycle, without a name. It is now uploaded again, and the notice names up to three files, once. A file that differs from its last synced version only in its line endings or byte order mark follows a deletion made on another device.
- A bookmark can be set again after a settings profile brought one from another device, and pins and recent notes are saved in a vault folder that two devices write to. Before, the next bookmark failed with “Bookmarks could not be saved.”
- **Android: Google Drive keeps its access after Cloud accounts was opened.** A vault connected through Google's own sign-in sheet lost its Drive access once the account list had been opened: the list handed the sign-in to its account, and the files then looked for a kind of sign-in the sheet does not hold. Signing in again could not repair it. Since 0.8.3; the files, signing in again and the account repair now accept such a sign-in.
- Encrypted workspaces: what the worker brings from another device is no longer queued here again as a change of this device. The phone sent such a note back as a revision and could keep an older text.

### Index

- An index pass that meets a file it cannot read leaves it out and names it, instead of failing; a failed scan keeps the vault and says so. On the iPhone a picked folder is listed by the desktop's rules, and a link that points nowhere is named instead of stopping the index. Thanks for [#125](https://github.com/plainva/plainva/issues/125).
- A file the app moves during a full scan is no longer reported as deleted and new, and a moved file keeps its creation time. **Rebuild index** reads every file again on both shells.
- On the phone, database transactions take turns: a write that met a sync step, an index pass or the calendar cache could fail after the file had already changed and lose its place in the sync queue, and an editor then ended in a conflict copy.

### Mail

- In **All inboxes**, a message from another mailbox opens and stays open, and no list, search or flagged list still on its way lands under the next folder. On the phone, pull to refresh reaches the mail list.
- The phone reads mail as it is really built: a `=` inside base64 no longer costs the whole message and its attachments, a part without header lines keeps its first paragraph, and the list shows the first words of a nested message. On the desktop, a text file attached that way arrives whole.

### Phone

- Tasks due from ordinary notes (`- [ ] … 📅 YYYY-MM-DD`) now appear under **Due** on the phone's **Today** screen, among the tasks of both shells' calendars and in the home-screen widget, not only those from a task database.
- A vault switch that a calendar or file connection starts is offered instead of taken while unsaved input is on screen, and **New task** asked for from elsewhere waits until the question is answered.

### Security

- The desktop's TLS and archive libraries are updated: rustls 0.23.46 (RUSTSEC-2026-0346 to -0349), rustls-webpki 0.103.16 with webpki-roots 1.0.10 (RUSTSEC-2026-0381 to -0383, intermediates of the distrusted emSign roots) and zip 9 (RUSTSEC-2026-0367 to -0369).

Encrypted workspaces, the on-device calendar, voice notes and the location stamp remain experimental. These are specific corrections and improvements, not an independent security audit.

## [0.8.5] - 2026-10-13

Forward with attachments. This release brings together the changes since 0.8.4: mail that forwards the files of the original and answers from the right mailbox, calendar blockers that follow their event, spell checking as one switch, typing that no longer stutters on save — and a long list of fixes for sync, files and links. Shared improvements apply to desktop and mobile.

If you sync a vault across devices, please update all of them (see *Sync and files* below).

### Mail

- **Forward** brings the files of the original along. Each file says what is happening to it — loading, there, did not arrive, stays behind — and before a message goes out without one of the files shown, Plainva asks once. From a Microsoft mailbox every file up to 2.8 MB travels; on its own, Plainva brings along at most 18 MB per message when forwarding.
- A received attachment can be saved into the vault on the desktop too (**Save to vault**): next to the filed mail, under the name of the file, never over an existing one.
- A message the mail server refuses comes back into a compose window with the reason, instead of being lost behind one line of error text.
- A reply, a forward and a new message start from the mailbox they are written in, with its signature. The desktop composer used to take the first mailbox that is stored.
- **Each mailbox signs in as its own account.** With two Microsoft or two Gmail mailboxes in one vault, the second one read and sent with the sign-in of the first. That is fixed on both shells. An account that is connected twice with mail in the same vault asks for a sign-in once after the update.
- A Microsoft mailbox can send from the desktop composer.
- A message that is HTML only has a text for a reply, a forward and the filed note.
- The composer asks before a changed draft is discarded — when it is closed, when the vault is switched or closed, and when another message is started while it is open.
- A link in a message says where it leads before you follow it, and warns when its text names another address. In the spam folder no image loads on its own.

### Calendar

- Blockers follow their event. A blocker holds the time of an event free in another calendar; when the event is moved, changed or deleted, its blockers follow, and a blocker you move asks whether you meant the blocker or the event.
- An event or task shows the moment you save it, marked as on its way until the provider has answered; a dragged event stays where you drop it. Thanks for [#119](https://github.com/plainva/plainva/issues/119).
- The calendar no longer turns up empty after a failed refresh: a locked store is temporary, a problem with one calendar stays with that calendar, and a line above the calendar says what has not been synced and since when.
- The all-day row shows five rows and counts the rest.

### Writing and editing

- **Spell checking** is one switch per device (**Settings**), off until you turn it on. It underlines misspelled words in notes, table cells, emails, comments, journal entries and tasks, using the spell checker of your system; code, keys and passwords are never checked. On Linux the switch has no effect yet.
- Saving no longer holds up typing. On Windows every save used to trigger a walk through the whole vault; a changed folder now gets a shallow check, and the full scan runs outside the interface. Thanks for [#122](https://github.com/plainva/plainva/issues/122).
- A table cell is edited in a field as tall as its text. Thanks for [#118](https://github.com/plainva/plainva/issues/118).
- The right column is one row grid for properties, database fields and origin, and its headings no longer jump with the scrollbar.
- Every menu closes on Escape and on a press beside it, also when the press lands in a floating window; a dialog lies in front of floating windows.
- macOS: the shortcut for the global quick capture can be changed again. Thanks for [#123](https://github.com/plainva/plainva/issues/123).

### Tasks

- A task's date opens the date picker, **All to today** moves every overdue task in one step, the checkbox is larger, and the capture field completes `[[` links and `#` tags.
- Bookmarks can be reordered. A shared note is named after its title, without the id of the share.
- Voice notes are recorded as m4a where the system's web view supports it.

### Links and renaming

- One rule decides where a wiki link leads: the path, then the file name, last the `title` in the properties. It holds for click, tap, embeds, the graph, backlinks and relations, and the link pickers write the file name.
- Renaming a note changes the link target in the notes that link to it and nothing else — byte for byte, in the text and in the properties. No note is written back from its parsed form any more.

### Sync and files

**Please update every device that works with the same vault.** The fixes below take effect on each device only once it runs 0.8.5, and a device on an older version can still upload a damaged version of a text file that is not UTF-8. Updated devices then keep the original as a conflict copy.

- Two devices working on the same file could lose a change without a conflict being shown — for example when an upload did not go through between two edits, or, on the phone, after a change to a settings file, a table or a database. The sync now keeps the version it last agreed on with the server to itself, and nothing else writes over it.
- A text file that is not UTF-8 — a `.csv` from Excel in Windows-1252, a `.txt` in UTF-16 — travels byte for byte, without a merge and with a conflict copy when both sides changed it. Older versions could write such a file back damaged, and on the desktop a single such file could stop the vault from loading. A copy that an older version already pulled damaged gets the server's bytes back at the next sync, as long as the server still has the original.
- Every text file keeps its line endings and its byte order mark, a note included: editing changes the lines you edit, and a merge — on save, in the sync, when a conflict is resolved — keeps the file's shape. Notes that start with a byte order mark are read correctly by the journal, the outline and embedded sections.
- On the phone, everything that writes into an open vault takes the same path as the editor: a property set across a selection, a calendar anchor, templates and a voice note get their version, their conflict check and their place in the sync queue.
- Properties: removing the last property leaves no empty block behind, a property that cannot be written is reported and taken back, and a template's cursor mark stands where the template says, also with Windows line endings.
- A property, a ticked task or a journal entry written into a note with an open conflict no longer replaces your own text in that note.
- Changing one property leaves every other property as it was written: `01067` stays `01067`, and a phone number keeps its plus sign.
- A file whose details cannot be read for a moment is no longer treated as deleted, so such an error no longer reaches the sync as a deletion.

### Phone

- The command palette reaches twelve more commands.
- **Google on Android:** an account connected with a client ID of your own signs in through the browser again. Since 0.8.3 only the system dialog was used, which works with the built-in entry alone. Accounts already connected through the system dialog stay as they are, and a failed sign-in says why.
- A large pinboard shows its cards, the find panel in a note stands clear of the status bar, a held kanban card is either the menu or a move, and the Enter key that confirms a Japanese or Chinese composition no longer submits the field.
- Mail on the phone: a note sent as an attachment arrives with its file, the search keeps its hits, and the notice that offers **Undo** ends with its window.

Encrypted workspaces, the on-device calendar, voice notes and the location stamp remain experimental. These are specific corrections and improvements, not an independent security audit.

## [0.8.4] - 2026-09-30

A journal for your day. This release brings together the changes since 0.8.3: a journal in the daily note with capture from anywhere, a task planner, widgets on the phone, voice notes, search and writing for every script — and fixes for synced vaults, including notes lost after a move in 0.8.3. Shared improvements apply to desktop and mobile.

If you sync a vault across devices, please update all of them (see *Sync and files* below).

### Journal

- Entries with a time (`- 14:05 Text`) go into the daily note. Capture from anywhere: **Ctrl/Cmd+Shift+J**, the **＋** menu, the command palette, the tray, the share target and, on the phone, a launcher shortcut and iOS quick actions.
- The journal view lists every day, as a list or as a card wall. The day header carries your mood, and **The day ends at** lets a day run past midnight (up to 06:00).
- Two devices appending to the same day no longer create a conflict copy.
- Voice notes play in the editor, reading mode, on the pinboard and in the journal, and can be recorded into the attachments folder. An optional location stamp adds your approximate position; it is off by default and set per device. Both are experimental.
- On the desktop an optional global quick capture opens a small capture window from anywhere (off by default; not available under Wayland).

### Tasks

- The planner opens on **Today**, with **Upcoming**, **Inbox**, **All** and **Done** next to it.
- Quick capture reads one sentence in ten languages: date, time, rhythm, priority (`!`, `!!`, `!!!`) and tags, shown as removable parts before anything is saved.
- Tasks carry a priority, a time and a reminder; `[/]` marks a task in progress and `[-]` a cancelled one.
- **New task** is available from the Android launcher, the desktop tray and the share sheet; on the phone a reminder offers **In 1 hour** and **Tomorrow morning**.
- Mirrored provider tasks are named after their title; an offer cleans up older names that carried an ID.

### Phone

- Widgets on Android and iPhone: **Today** with appointments and tasks, **Quick capture** for a task or the journal, and on the iPhone two lock-screen widgets. A widget holds no note text or path, and a locked encrypted workspace shows an empty widget. Ticking a task off in a widget is applied the next time Plainva opens (iOS 17 or later).
- A new note is named in the language of the app. Thanks for [#105](https://github.com/plainva/plainva/issues/105).
- On the iPhone the rows in **Bars & areas** can be used, and the folder screen tells loading, unreadable and empty apart. Thanks for [#104](https://github.com/plainva/plainva/issues/104).
- The calendar swipes in both directions; text fields in the settings keep their cursor.

### Notes, databases and reading

- Arabic, Hebrew and Persian run right to left, paragraph by paragraph, in the editor, reading mode and cards; the interface stays as it is. Thanks for [#111](https://github.com/plainva/plainva/issues/111).
- Search finds Japanese, Chinese and Thai words in the middle of a sentence, and so do occurrences, graph mentions and **Link**. Search results and backlinks can be sorted.
- Every database view has a search field. Ratings are an input type of their own, `file.day` places daily notes in calendar and timeline, and kanban cards carry the note colour.
- Pinboard entries are written in the full editor. Tags show as pills that open the notes with that tag; **Colour tags** tints them. Callouts render as one card.
- The desktop tab bar moves overflowing tabs into a menu, empty views offer their next step, and the daily note shows as a ring in the calendar.

### Mail, calendar and accounts

- New mail accounts can be set up on the desktop again; accounts left without a password by the failed setup are offered for cleanup.
- Saving an account again keeps its calendar and task lists and their selection; a network error no longer takes an account offline until the next sign-in.
- Events with an online meeting show **Join** with the service's name. Meeting notes can start from a template of your own.

### Sync and files

**Please update every device that works with the same vault.** A device still on 0.8.3 can delete a synced note after it is moved or renamed there, and it mirrors deletions without asking. If a note went missing that way, the [FAQ](https://github.com/plainva/plainva/blob/main/docs/user/en/FAQ.md#a-note-disappeared-after-i-moved-or-renamed-it) shows where to find it: Plainva's backups in `.plainva/backups/`, **Restore deleted files…**, and the trash of your system and your server.

- Moving or renaming a synced note in Plainva no longer deletes it at the next sync (WebDAV and S3 on every move; Google Drive, Dropbox and OneDrive on a full sync). Unsaved text moves along with the note or holds the move until it is saved. Thanks for [#113](https://github.com/plainva/plainva/issues/113).
- The sync never deletes local files because of a listing alone: a sample check and a per-file check with the provider come first, your own deletions do not return as a question from the cloud, and the deletion log can be undone.
- Paths are compared as one name in every Unicode spelling (for example folders created in Finder). Plainva writes into the spelling that exists and renames nothing; a folder that really holds both spellings shows the card **Two spellings, one file**. New folders are created inside the vault instead of at the account root (Google Drive, OneDrive, Dropbox, S3). Thanks for [#112](https://github.com/plainva/plainva/issues/112).
- Files moved outside Plainva keep their place: open notes, databases and images follow their file, unsaved text included. System files such as `.DS_Store` stay out of the vault. Thanks for [#110](https://github.com/plainva/plainva/issues/110).
- The comment sync accepts both ETag forms that proxies such as Traefik send and otherwise reads the file in full; a lasting sync problem is reported once instead of in every cycle.
- On first start Plainva converts its internal paths once and updates the search index; only notes that need it are re-read.

### Security and diagnostics

- Text parsing in the editor, import and sync runs in linear time; a lint guard keeps new patterns from backtracking.
- The comment notifier stays silent while a workspace is locked.
- The diagnostics export is always written in English.

Encrypted workspaces, the on-device calendar, voice notes and the location stamp remain experimental. These are specific corrections and improvements, not an independent security audit.

### Downloads

[Desktop installers](https://github.com/plainva/plainva/releases/tag/v0.8.4) · [Android APK](https://github.com/plainva/plainva/releases/tag/mobile-v0.8.4) · [iOS TestFlight](https://testflight.apple.com/join/ZRSEfZBn)

On iOS, the native marketing version remains 1.0; the TestFlight build number identifies the new delivery.

## [0.8.3] - 2026-09-17

Keep your work in view. This release brings together the changes since 0.8.2: clearer conflict editing, more useful pinboards and databases, smoother account and import workflows, and stronger handling of outside content. Shared improvements apply to desktop and mobile.

### Notes, conflicts and navigation

- Continued edits stay in the same conflict copy during the editing session. The comparison includes surrounding text so you can review both versions before resolving the conflict.
- Task filters stay with each vault. Task metadata, completion and supported recurrence handling work consistently across the editor and task views.
- Section and block embeds display the selected part of a note. Missing targets are visible and recursive embeds are bounded.
- Search lists individual matches with their context, pages through larger result sets and restores your position when you return.
- Date navigation can open an existing daily note or create the missing one, separately from jumping in the calendar.
- Folder bookmarks are supported. Desktop window handoff retains the draft until the receiving window confirms it, and version comparisons can open separately.
- On mobile, reading controls hide on downward scroll by default; the behavior is configurable. Desktop retains its explicit focus mode. Images open in a larger, zoomable view, selection bars stay within the viewport, and iOS list indentation and collapsed-list interaction are more stable.

### Pinboards, databases and your design

- Pinboards reuse unchanged cached content when you return and load newly visible cards as needed. Search, missing-index states and sorting have received corrections.
- Database controls distinguish whole-note tags from a Tags property. Metadata filters, property suggestions, summaries and relations have been improved; derived relations stay out of generic list editing.
- Relation rollup export supports count, filled/empty and checked/unchecked values. Other aggregates can be exported as CSV values. A .base export carries the selected result rows and supported formulas; it does not promise identical external filters or layouts.
- “My theme” stores a light/dark pair. System mode uses that pair; a suggested counterpart is adopted only when chosen. Optional personal sync can transfer the design through a selected vault.
- Newly created vaults include an expanded tour. Existing vaults and your own templates are not supplemented or replaced.

### Accounts, sync, mail and imports

- Account setup and renewed sign-ins have clearer states. Interrupted account handovers can resume while retaining existing identities and credentials until transfer is confirmed.
- Microsoft mail and shared account controls have been extended. Google Drive uses an explicitly chosen destination folder.
- Android WebDAV connections support user-installed certificate authorities, with clearer certificate and connection diagnostics. Thanks for [#94](https://github.com/plainva/plainva/issues/94).
- Encrypted sync distinguishes retryable, sign-in and integrity failures more clearly, keeps pending work, and avoids unnecessary unchanged sideband downloads. Encrypted workspaces remain experimental.
- Mail bulk actions track confirmed results and partial failures. Attachment filtering and mobile hardware-keyboard handling have improved.
- Joplin JEX import preserves more source structure and attachments. Obsidian task metadata and supported recurrence data are retained more consistently.
- The mobile share inbox keeps incoming material ready for the chosen vault. iOS app and share-extension bundle metadata has been corrected for signed delivery.
- Publication feedback separates comments, suggestions and the owner's decision in the original vault. Moderation and interrupted acceptance are more robust.

### Input handling and compatibility

- HTML import and mail conversion use structural parsing with explicit output contexts. Excessively nested HTML is reported instead of being saved as a shortened note; other valid import files can continue.
- Mail headers and protocol arguments reject command separators and invalid control characters. IMAP quoting, MIME filenames and Google Drive query escaping preserve legitimate special characters.
- Graph state uses validated entries without inheriting object properties. New identifiers use cryptographic randomness, and recovery checks select distinct groups uniformly; existing identifiers remain unchanged.
- Text processing in notes, paths, templates, mail and diagnostics handles long or malformed input more efficiently without silently cutting off long notes.
- rustls includes the upstream handshake-validation correction. Mermaid stays on the 11.x line to preserve the existing Safari/iOS minimum version.

These are specific corrections and compatibility improvements, not an independent security audit. Encrypted workspaces and the native device-calendar provider remain experimental.

### Downloads

[Desktop installers](https://github.com/plainva/plainva/releases/tag/v0.8.3) · [Android APK](https://github.com/plainva/plainva/releases/tag/mobile-v0.8.3) · [iOS TestFlight](https://testflight.apple.com/join/ZRSEfZBn)

Update each device that works with the same vault to receive the shared improvements throughout. On iOS, the native marketing version remains 1.0; the TestFlight build number identifies the new delivery.

## [0.8.2] - 2026-09-11

More reliable saves, faster navigation. This release brings together the work since 0.8.1: stronger handling of interrupted saves and sync, comments that stay with their notes, and quicker ways to reach a date or a heading. These improvements cover desktop and mobile, with additional fixes for desktop windows and the mobile session.

### Your changes, through interruptions

- Incomplete or unexpected WebDAV, CalDAV and S3 inventory responses are rejected instead of being treated as an empty remote collection.
- A deletion confirmation applies to the specific operations it confirmed. It cannot approve newer queued work.
- Offline edits survive queued renames. A failed local read on mobile keeps the upload pending.
- Saves remain attached to the original note, vault and input revision when navigation or delayed writes overlap.
- Backup archives are published only after all required files have been read and written successfully.
- Failed Google Drive downloads remain eligible for retry. Transfer timeouts cover the entire response, while active, slow downloads can continue.
- Import name collisions preserve existing target files. Mobile ZIP imports enforce size limits while unpacking.

### Comments and suggestions

- Comments and suggestions work in ordinary vaults as well as workspaces. The first comment can ask for your name; otherwise the device label is used. Your own remarks are shown as **You**.
- Renamed or moved notes keep their comments, including comments that arrive later through sync.
- Each device writes its own comment file in a shared folder. Concurrent updates are merged, and unreadable comment files are reported rather than silently overwritten.
- Interrupted suggestion decisions can resume after a restart. Conflicting decisions remain visible, and accepting a suggestion also updates the editor on the phone.
- Desktop and mobile use the same signed workspace comment store. Imported comments retain their original author and date, with their import provenance shown separately.

### Find the right place

- **Anchor links:** `[[Note#Heading]]`, `[[#Heading]]`, `[text](#heading)` and `[text](other.md#heading)` jump to headings. Both GitHub-style slugs and literal heading text resolve. Typing `[[Note#` offers the note's headings. Thanks for [#92](https://github.com/plainva/plainva/issues/92).
- Backlinks list their individual locations with heading context and jump to the relevant line.
- Select the calendar title to jump to a date. This also works in database calendars and date fields, with the app's language and configured week start.
- Swipe to page the calendar on mobile; use a trackpad gesture on desktop. Long translated date-picker labels stay inside the panel.

### Everyday editing and accounts

- Obsidian image embeds resolve consistently across the editor, reading view and cards, including attachment folders and width suffixes.
- **Select all** reaches the whole note. The reading-view selection bar also offers **Edit**.
- Daily notes follow the configured date format, including formats with dots. Creating a database entry asks for a destination when the database has no folder source.
- The phone restores its navigation stacks, active tab and last database view after a restart.
- Signing in to Google again preserves the Gmail app password. Renewed tokens, granted permissions and returning sign-ins stay attached to the correct account and vault. Interrupted password changes can resume across affected services.
- Desktop secondary windows handle version history, conflict resolution, templates and other editor actions in the correct window. Mail-list arrow keys enter folded conversations.

Section embeds that display only part of another note are not included in this release. Encrypted workspaces and the native device-calendar provider remain experimental.

### Download

[Desktop installers](https://github.com/plainva/plainva/releases/tag/v0.8.2) · [Android APK](https://github.com/plainva/plainva/releases/tag/mobile-v0.8.2) · [iOS TestFlight](https://testflight.apple.com/join/ZRSEfZBn) · [Full story](https://plainva.com/blog/plainva-0-8-2)

Existing desktop installations can update through the app. If you use the same vault on several devices, update all of them to receive the new sync and comment handling throughout.

## [Unreleased]

## [0.8.1] — 2026-09-07

Four days after 0.8.0. On the day 0.8.0 shipped, three feature requests and one Fedora bug
report came in; they are all in here, together with what had been building on `main` since
the cut — a theme of your own, the device's calendars on the phone, and one correction in the
encrypted-workspace protocol that mattered more than its size.

**If you use an encrypted workspace on more than one device, update all of them.** A device
still on 0.8.0 judges a change under the newest policy version; this release judges it under
the version the change names. Until every device has updated, two of them can disagree about
the same operation, and the quarantine card on the older one will say so.

### Added

- **My theme, with guardrails.** A custom theme has its own page: mood (light/dark), a
  background from a bounded brightness range, a free accent, rounding, and "take from" any
  built-in theme. Text colours are derived, never chosen — an accent too pale for its
  background is lifted to at least 3:1 and the editor says so. Same controls on the phone.
- **Three font slots, on every theme.** The **Fonts** card sets interface, content and code
  separately (code offers monospace only), with the same preview catalog as before. A font
  saved in a custom theme moves into the interface slot on update. (#82)
- **Kanban: a note's checklist on its card.** The task lines of the note (`- [ ]`) show on the
  board card with a progress bar, tick directly there, and "Add subtask" writes into the note.
  `file.tasks` is a column you can show in any view. (#83)
- **WIP limits per column** — click the count in a column header, type the limit; `6/5` is
  shown in the warning tone. (#83)
- **Swimlanes** — a second grouping axis on the board from any property, lanes collapsible,
  the lane as a chip on the card. Dropping on a cell sets both properties. (#83)
- **Overdue means the same everywhere.** One rule for all eight views: a date chip on cards, in
  the timeline and the calendar, and an overdue chip in the warning tone. (#84)
- **Comment on a property from the table it is shown in.** The dot in a cell opens the thread;
  the context menu has "Comment on property". Both shells.
- **One "New…" catalog** in two groups, reached from the sidebar, the action bar, the palettes
  and the phone's FAB; an event or a task is created where it lives.
- **Empty states** on every list on the desktop — including the empty graph — say what the
  list expects and offer the first step.
- **The arrow keys walk the mail list**, and a long press on a mail row (phone) opens the sheet.
  One action list per row kind (mail, task, file) feeds the context menu, the selection bar,
  the sheet and the swipe, so they can no longer drift apart.
- **The quarantine card names its cause.** A cause code per entry, a cascade grouped as one,
  entries that validate later close themselves, and a **diagnostics export** for a report.
- **Compare local forks** of a note, and an unsent suggestion copy survives the app closing:
  a banner says "unsent suggestions found" and offers them back.
- **The folder of a folder slice is picked from the vault**, on both shells.
- **Colour, chosen the same way everywhere:** heading colour, icon tint, pen, event colour and
  three phone sheets share one swatch grid and popover.

### Changed

- **The desktop updater reads its manifest from a fixed location** first
  (`releases/download/updater/latest.json`) and only then from whichever release GitHub labels
  "Latest". Nothing to do; existing installs learn the new path with this update.
- **The default calendar travels with the profile** to your other devices, and the adoption
  notice remembers values, not names.
- **A timed event grows into the free lanes to its right**; a short event's minimum height
  grows only into free room, never into the next event.
- **The peek window's properties column has steps and a grip**, and three editors hold at
  every width.
- **The settings page reserves its scrollbar gutter**, so the theme gallery never reflows when
  a page starts to scroll.
- **"Not readable" instead of "0 backups"** when an archive folder cannot be listed.
- Android: platform requirements are on the record, a **16 KB page-size guard** runs before the
  Play upload, and the diagnostics show the system's exit reasons.

### Fixed

- **A window opened with "Open in new window" can be closed on macOS again** (#86). It was
  built without the traffic lights the central window keeps, the drawn window buttons exist
  on Windows and Linux only, and ⌘W closed a tab, never the window. Auxiliary windows now carry
  the central window's chrome, and ⌘W / Ctrl+W closes the window once its last tab is the
  active one — the composer window too.
- **The AppImage starts on Mesa 25 hosts** — Fedora 44 among them (#85). The bundler ships the
  build machine's `libwayland-client`; Mesa's EGL loaded against it and aborted with
  `EGL_BAD_PARAMETER`. The AppImage now preloads the host's own copy at start-up. The `.rpm`
  and `.deb` were never affected.
- **185 quarantine entries were a protocol error, not tampering.** An operation is now judged
  in the policy version it references, the device chain continues from what the workspace
  holds, applied work is not re-judged, and a revoked device is heard only as far as its
  revocation was witnessed. A device that joins later builds the vault completely.
- **A comment anchor never starts a block** — a commented list item keeps its bullet.
- **A suggestion picked in the text shows its card**, on both shells.
- **Markdown link targets survive `#`, `?` and parentheses** in file names.
- **Google accepts a blocked copy of a recurring event** (the time zone of the master).
- **The free colour disc carries the pick ring** when the value is no preset; the colour rows of
  "My theme" are one eight-slot grid.
- `head()` on a sync store asks for one object instead of listing everything.

## [0.8.0] — 2026-09-04

A note used to be something you wrote alone. This release is about what happens
when it is not: a comment can hang on a passage rather than on the file, a
suggestion is typed in a copy of the note instead of described beside it, and a
slice of the vault can be published to people who are not in it at all. None of
that puts the vault out of your hands — comments never enter the Markdown, only
an anchor does, and a publication is a workspace of its own with its own keys.
Publishing is experimental and its cryptography has not been independently
reviewed. This is a minor version because three product dimensions are new.

### Added

- **Comments anchored to a place.** An anchor is two things at once, because
  two kinds of edit work against each other: ours, where a marker in the
  Markdown is exact, and a foreign editor's, where the marker does not come
  back. A hard anchor (an HTML comment pair, `<!--pv#7f3a-->`) therefore travels
  with a soft one (the quote plus forty characters of context each side).
  Resolution walks four stages — marker, quote-in-context, nearest candidate,
  orphan — and **a comment without a place is kept, never dropped**.
- **Comment on things that are not prose.** An embedded image, a Mermaid
  diagram, a table cell and a database property each replace their Markdown
  with a widget, so there was no text to select. A picture can carry a
  **region** rather than the whole picture. A cell quotes *the cell*, is marked
  by a corner triangle rather than a frame over its borders, and is found again
  after a row is inserted above it.
- **A column beside the note**, replacing the collapsible list underneath,
  which could not say *which* sentence a comment was about. The card names its
  passage and the passage lights up when the card is active; where the passage
  has moved or is gone the card says so, and where it still fits it stays quiet.
  Two tabs, **Comments** and **Suggestions**, each with its open count.
- **A suggestion mode.** Beside Read, Live and Source there is now **Suggest**:
  you edit a copy while the file stays the base, and `@codemirror/merge` draws
  what went and what came in the app's two tones. Nothing is saved or journaled
  while the mode is on. A band counts the change blocks and takes a sentence for
  the round.
- **Proposal rounds.** One send stays together and offers **Apply all /
  Decline all** — applying resolves every block against the text as it stands,
  refuses when one has lost its place, and writes the note in one transaction,
  back to front. An insertion point (a proposal covering no character) is drawn
  as a widget at its place; it had nowhere to stand before.
- **@ a person and they see it first.** Typing @ offers the workspace's members
  and writes the name into the body as ordinary text — mentions are never a
  stored field, so renaming a member makes old comments follow the new name.
  Names are claims, not identities: where one name could mean two people, the
  notification reaches both.
- **One place that lists every open thread of the vault.** A to-do list, not an
  archive: resolved threads drop out.
- **Turn a comment into a task**, through the same path every other task takes.
  The link back is a reply, not an edit — the comment log is append-only — and
  the thread stays open, because promoting says "this became work", not "this is
  settled".
- **Publications.** A slice of the vault becomes a workspace of its own: own
  genesis, own policy, own group keys. Invite recipients, see what would leave
  the vault before it does, refresh it as the vault changes, withdraw a single
  recipient or the whole publication, and read what recipients wrote back in the
  same margin you write in. Frontmatter passes an **allowlist** now, not a
  denylist — two things Plainva itself writes defeated the old shape without
  containing any of its words.
- **A vault in a folder you pick, on the phone.** Beside the app container and a
  cloud folder there is a third way: a folder another app keeps, such as
  Syncthing or the Files app. Android uses the Storage Access Framework with a
  persisted tree grant; iOS a security-scoped bookmark with coordinated, atomic
  writes. Both answer "expired" and "not pickable" as states, not errors, and
  the delete path is fenced to the container by a test.
- **Sort a folder and search inside it**, on both shells — by title, last
  modified or created. A real vault put 640 notes in one folder, listed
  hard-sorted by title with no search box.
- **Find & replace shows before and after**, so a regex with `$1` in the
  replacement is a change you can check instead of guess. An invalid expression
  is named at the field with the engine's reason.
- **A font list with preview.** The content font was a text field where a typo
  simply changed nothing. Now a curated catalog per platform: each row previews
  itself in its own face and says, measured against the renderer, whether the
  device actually has it.
- **List items fold from their bullet**, on both shells. The source never
  changes.
- **Notifications for comments** on both shells, with a click that lands on the
  card. What a lock screen may show follows one rule with a test behind it.
- **A passphrase-sealed workspace can change its passphrase.** The old one is
  asked for rather than taken from the unlocked session: an unlocked machine
  left alone is exactly the case where a silent change would lock its owner out.

### Changed

- **One surface for versions and conflicts.** Comparing had grown in three
  places that did not know each other, and the file tree offered two exits that
  resolved a conflict without showing a difference. One rule now, pinned by a
  shared helper and by tests: **the left side is what the note holds right now.**
  The footer prices the decision in lines before it is taken.
- **A list's hanging indent is measured, not guessed.** It was a constant while
  the rendered prefix is not — a bullet, a checkbox, or `10.` in whatever font
  you chose — and the error grew with every level until a wrapped row sat left
  of its own bullet.
- **Only the table scrolls.** A wide table used to take the whole note sideways.
- **Task reminders have their own switch.** It only appeared once appointment
  reminders were on, so whoever never switched those on never learned task
  reminders exist. It now sits at the same level, still opt-in, and the
  diagnosis names the switched-off state instead of staying silent.
- **The compose box lost its "suggest a change" toggle.** A proposal comes from
  the suggestion mode now, where the change is typed *in* the text.
- **Deleting a comment is a retraction, not a deletion.** An append-only log
  cannot lose a line; it can carry one that takes it back.

### Fixed

- **WebDAV nested the server's folder chain into the vault**
  ([#78](https://github.com/plainva/plainva/issues/78)). `relativeHref()` decoded
  the href from the PROPFIND answer but compared it against the still-*encoded*
  path of the configured URL, so any vault below a folder with a space or an
  umlaut failed that prefix test — and a failed test returned the server's whole
  path as if it were vault-relative. Both sides are compared decoded now,
  segment by segment; writes escape per segment (`#` and `?` in a note name
  produced a URL whose fragment began mid-path); an href outside the vault
  aborts instead of guessing; and a redirect moves the base path with it.
- **Moving files on macOS**
  ([#77](https://github.com/plainva/plainva/issues/77)). The macOS config
  overlay replaces the whole window entry and had dropped
  `dragDropEnabled: false`, so Tauri's native drop handling swallowed every
  HTML5 drag. The tree also gains **Move to…** in its context menu, so a note
  can move without a drag at all; both paths share one implementation.
- **A deletion you confirmed no longer comes back.** It never reached the other
  devices as an *intent* — they only saw files missing from the remote listing,
  which is what a broken listing looks like. The sideband now carries a deletion
  journal every device merges before it reconciles, and the pull-side guard asks
  rather than deciding: delete here too, or keep the local copies.
- **A task list stays selected.** Four causes, every one of them touching tasks
  and never calendars, which is why it read as a bug in shared code.
- **Blocking a slot says why it failed.** The three adapters threw the HTTP
  status alone; the provider's own reason is read out now, and a 401/403 offers
  **Sign in again**, landing on the account.
- **Every connected provider can pick and create its cloud folder.**
- **The read view draws comment anchors** — tint, frames, marked picture regions
  — from the same offsets the editor uses.
- **Six small reports**, including the pinboard's "+" minting a `{Base}_{n}`
  note although the board's own capture card asks for a title, and "Settings
  adopted from another device" firing once per app start.
- **Four desktop reports**, including the maximize button of the frameless
  window and an auxiliary window's right-hand sidebar.
- **The database screen reserves the floating bar's strip** on the phone.

## [0.7.0] — 2026-08-24

A window was never the limit. The limit was that "the vault" was one thing.
Plainva now holds several windows open at once and — because the same
separation makes it possible — two vaults at the same time. One process, and
the central window keeps every background service and every write; auxiliary
windows read locally and delegate changes over a window bus, so the whole of
the sync hardening still works against exactly one writer. The load-bearing
rule is a negative one: a piece of content is open app-wide only once. This is
a minor version because two product dimensions are new, not because the commit
count is high.

### Added

- **Auxiliary windows.** Note, database, graph, tasks, calendar, mail and the
  message composer can each be opened in their own OS window — second monitor,
  its own taskbar tile, Alt+Tab — from a tab's context menu, a ribbon icon's
  right-click, or the command palette. Window positions and contents are
  restored on the next start. A **compose window is never restored**: what is
  in it lives in memory, and a window claiming to have kept your draft would be
  worse than no window at all.
- **A second window is a whole Plainva.** Sidebars, ribbon, search, status bar
  and the palette. It stays a client: settings, the index.md run, backup and
  switching vaults are **delegated** — the button brings the central window
  forward instead of sitting greyed out. Clocks belong to the central window,
  so a due event still notifies exactly once with two windows open.
- **Two vaults at the same time.** A window says which vault it shows, and that
  claim builds the runtime. `vault-changed` is gone: a second window no longer
  follows the first, which is the only reason it was open. Nested vaults are
  refused at every door with a named reason, including on restore — folders
  move between sessions. The **same vault twice is still allowed**.
- **One cloud sign-in across open vaults.** A refresh token belongs to a
  *grant* — a confirmed identity plus the OAuth client that issued it — not to
  a vault, and Microsoft and Dropbox rotate on every renewal. Renewal runs
  through a gate per grant (two windows in the same second share one round
  trip) and writes through to every other slot of that grant.
- **A window that closes a vault drains it.** Pending writes settle, then the
  cycle finishes. Opening the same vault again waits on that promise, so a fast
  close-and-open never leaves two runs on one vault.
- **The tablet navigator folds away.** The two-column layout gave the navigator
  no way out: a note on a 1024 px screen never got more than 70 % of it. The
  switch sits in the rail — the one surface that stands next to *every* work
  area — and the choice is device-local, because a layout decision belongs to
  the screen it is about.

### Changed

- **A vault's settings now travel unless you say otherwise.** The settings sync
  was opt-in, and a fresh vault wrote `undefined` into the switch — which meant
  "off". Daily-note format, template folder and backup rules stayed on each
  device separately. The rule is now `!== false`: **never asked means on,
  switched off stays off.** Sign-ins remain opt-in and are unaffected; both
  shells read the answer through one reader.
- **The boot watchdog stands down when the app does render.** It made a single
  claim — "nothing rendered after eight seconds" — and never revisited it. On a
  busy machine a slow start disproved it a moment later and the full-screen
  message stayed up, swallowing every click. The error branch is untouched and
  keeps its screen forever: there the premise was never disproved.
- **The module-init budget is down to the three entry points.** Nine files no
  longer read shared tables while a module loads — the shape that shipped a
  white window twice. An entry module is the start of the graph; there is no
  chunk order that puts it before itself.

### Fixed

- **A vault with hidden folders opens again** (contributed by
  [Pedro Algarvio](https://github.com/s0undt3ch),
  [#71](https://github.com/plainva/plainva/pull/71) and
  [#72](https://github.com/plainva/plainva/pull/72)). An Obsidian vault holding
  a Python venv and a linter cache could not be opened: `.attachments/.gitkeep`
  failed the fs capability scope (two dot segments in a row match no pattern
  while `require_literal_leading_dot` is on), and a symlinked directory was
  treated as a file because `readDir` does not resolve `isDirectory` through
  symlinks.
- **A developer's vault is not full of things to index.** The exclusion list
  knew neither `.venv` nor `__pycache__`, and it lived in the desktop shell —
  so the mobile walk indexed `node_modules/**/*.md`. The rule now lives in the
  shared core. Adding names alone would have looked like a mass deletion: the
  full scan reports every file that is in the index and missing on disk, so it
  now removes them from the index without reporting them to sync.
- **The same directory reached twice is not two directories.** The cycle guard
  held paths, and `lib64` looks like a different folder next to `lib` — so
  every note below it landed twice in the index, in search, in the tree and in
  the sync queue. `visited` now keys on directory identity (`dev`+`ino`), which
  costs no extra filesystem call: the `stat()` that yields the identity
  replaces the `exists()` that guarded the same spot. Windows reports neither,
  so the path guard and depth cap stay as the fallback there.
- **A fresh window no longer inherits a stranger's tabs.** Layouts are stored
  under a window's label, and the label counter restarts at 0 in every process
  while the layouts outlive it.
- **Mail shows messages in an auxiliary window.** The offline cache creates its
  tables on first use, but an auxiliary window attaches the index read-only —
  and the failure flew from a call *outside* the try, so loading aborted
  silently: folders visible, message list empty, no error.
- **A popped-out composer keeps its draft.**
- **The reminder scheduler no longer rides on the shown vault.** It hung in the
  shell, which only the vault a window *displays* renders — so a vault held
  open for another window would have had sync worker, indexer and watcher, and
  no clock.
- **Tasks and reminders catch up on the phone.** A phone runs no timer in the
  background, so the two-minute poll is dead while the app is away; returning
  ran the *file* sync but not the PIM cycle. Returning to the app and opening
  the calendar, tasks or calendar accounts now runs a cycle — with its own
  throttle — and reschedules the reminders with it.
- **"Only these calendars" opens again.** The list was empty *because* the
  cycle was missing, and the guard returned silently while the row looked
  usable. The row now names which empty state it is in.
- **The parity catalog no longer lists two gaps that were finished work.** Both
  entries were built; the catalog carried them anyway. What is left are 14
  entries, all of them decisions.
- **The Windows signature guard measures what is shipped.** It checked the raw
  build output, which Tauri never signs, and read the signer without a null
  guard — so it crashed before its two real assertions ran.

## [0.6.8] — 2026-08-22

Two of these touch your data and come first: connecting an account a second
time no longer creates a second account — which is what quietly duplicated
every mirrored task — and a large attachment no longer leaves a hundred copies
of itself in the version history. The rest is a wide release. Notes can now say
where they came from and who checked them, following OKF 0.2. The phone catches
up on four things the desktop had for a long time: vault-wide find and replace,
folder overviews, the importer, and OKF conversion. And the first external code
contribution shipped: base folder sources match their notes in either Unicode
form, which is what a Mac vault with accented folder names needs.

### Added

- **Trust signals (OKF 0.2).** A note can carry where it came from
  (`generated`, `sources`), who checked it (`verified`), whether it is a draft
  or deprecated (`status`), and when it goes stale (`stale_after`). Plainva
  stamps them **only where a machine writes** — import, mail capture, and the
  task reconcile on creation. The editor never touches a trust family, and
  existing notes are not stamped after the fact. A **Trust & provenance**
  section in the properties panel (desktop) and the context sheet (phone) shows
  the derived level; **Mark as reviewed** appends `human:<name>` to the list
  rather than replacing it, so a second reviewer never overwrites the first.
- **Upgrade a bundle to OKF 0.2.** A dialog (desktop: OKF & structure; phone:
  maintenance) lifts the version in the root `index.md` and optionally strips
  the legacy per-note `okf_version` field — dry run with counts first, a backup
  per file, and an undo.
- **The phone: vault-wide find and replace**, with a preview grouped by note
  and per-note opt-out.
- **The phone: folder overviews.** Generate and keep `index.md` files current,
  including renames.
- **The phone: import from 27 sources**, including Notion through its API. The
  Notion token goes to the credential store, never into the vault and never
  into settings sync.
- **The phone: convert a vault to OKF**, with a journal written before the
  first change and a recovery on next start that asks — resume or roll back —
  instead of acting.
- **The desktop: the same recovery.** A desktop process is not killed mid-run,
  but a power cut is exactly that case and leaves the same half-converted
  vault.
- **The desktop: scan a pairing code** instead of retyping it when joining an
  encrypted workspace.
- **Keep a single task out of the provider list.** The phone has asked since
  S17 when creating a task; the desktop now offers the same checkbox.
- **Reminders that explain themselves.** Events and tasks carry distinct icons,
  and a diagnostic line names what was scheduled — or why nothing was.
- **"Tasks without a time" is its own setting** (both shells), instead of
  borrowing the all-day rule. Default: on the due date at 09:00.
- **The tablet rail carries every area** and starts below the status bar. The
  rail read the phone bar's list and inherited its 3–5 cap, which left three
  icons next to an empty column.

### Changed

- **iOS now requires 16.4.** The bundle has required Safari 16.4 since the
  shared packages started using lookbehind; the Xcode project still declared
  15.0, so the App Store offered the app to devices where it could only ever
  stay white. Nothing that ever ran is lost. The phone also has the desktop's
  boot guard now — its fatal overlay lived inside the module graph, so it was
  dead in exactly the case it was written for.
- **New notes no longer carry `okf_version`.** The spec places the version
  once, in the bundle root; Plainva wrote it into every note and never read it.
  Existing fields are not an error.
- **A snapshot is capped at 5 MB.** Above that, a **write** keeps one snapshot
  instead of the full history — a write leaves the new version on disk, so
  history there is comfort. A **deletion** is still backed up in full: that is
  the case where the snapshot is the only thing that brings the file back.
- **A sync timeout is a wait, not a failure.** The settings sync reported every
  timeout as final, with an in-memory dedupe — so it reported again on every
  app start. It now waits, like the file sync has since 2026-08-15.
- **The connect wizard asks each thing once.** It carried the chosen provider
  only on the first hop; from step 2 every screen believed it had been opened
  directly.
- **A wide mail message is scaled, not wrapped.** The reader shows what was
  sent.
- **The context column is a remembered choice** on tablets, docked from
  1024 px.
- **34 security strings shipped in English** in eight languages. Translated,
  with a guard.

### Fixed

- **Connecting an account twice no longer creates a second one.**
  `pim_task_state` is the only thing linking a task note to its task: lose a
  row and the reconcile stops recognising the note, creates the task a second
  time, and stops reporting its deletion. Rows are now **reassigned**, and on a
  collision the **target** wins — its row carries the history. Adoption happens
  only on a **provider-confirmed identity**; a label is not an identity.
- **Base folder sources match paths in either Unicode form** (external
  contribution by **KDOJP**,
  [#65](https://github.com/plainva/plainva/pull/65)). macOS stores an accented
  folder name decomposed while a `.base` written by keyboard holds it composed;
  SQLite compares byte for byte, so the database rendered and stayed empty. The
  in-memory evaluator — which takes over for nested filter groups — was fixed
  in the same class.
- **A folder prefix is escaped in `LIKE`.** A source `A_B` also matched `AxB/`.
- **No horizontal scrolling on the phone.** Three columns were docked from
  840 px while the work surface could not shrink.
- **The pull-to-refresh indicator sits below the bar**, not behind the camera.
- **Two spellings of one file are one collision card**, with both names and a
  way out.
- **Notification action types are translated.** They were registered on module
  top-level, before i18n was ready — and Android caches them until the next
  start.
- **A guard against the module-init pattern that shipped a white window twice.**

## [0.6.7] — 2026-08-20

Two of these touch your data, and they come first: a task note no longer
imports itself a second time after every reconnect, and a confirmed deletion now
reaches the provider. Databases learned to work on several rows at once, and on
the phone the cloud folder, your drafts and a deleted vault's secrets all behave
the way you would assume they always did.

### Added

- **Several database entries at once.** A database could only ever do one row:
  twenty tasks meant twenty clicks, ten deletions meant ten questions. Rows now
  carry a checkbox column that appears on hover on the desktop and answer a
  press-and-hold on the phone; a selection can be deleted in one go or given one
  value for every row, with progress, cancel and an honest partial-failure
  report. Shift-click for a range is desktop-only on purpose — a finger has no
  modifier key. Tags, lists, multi-select and relations are deliberately not
  bulk-settable: there, "set all to X" would mean every existing value
  disappears.
- **Deleting a task note deletes the task at the provider.** Confirming the
  deletion removes it at Google, Microsoft or CalDAV as well, after an
  eight-second window with Undo in the notice. A merely missing file still
  deletes nothing. Desktop only: the phone can create a task at a provider but
  does not mirror them, so nothing changes there.
- **A label for the daily-note link.** `{{daily+1:Tomorrow}}` renders as a link
  with that text instead of the bare date.
- **Importing settings on the phone can be rolled back.** A journal is written
  before the first change; without it, nothing is imported at all. Being cleared
  from the background is the normal case on a phone, and what used to be left
  behind was half-overwritten.

### Changed

- **Dates in templates follow the app language.** `{{date:dddd, D. MMMM YYYY}}`
  wrote "Friday" into a German vault. Worth knowing: `dddd` and `MMMM` produce
  different words than before, `A`/`a` becomes "vorm./nachm." in German, and the
  `ww`/`w` week numbers follow the locale — the ISO variants `WW`/`W` do not
  move. The file name of a daily note is deliberately left in English, so notes
  written yesterday are still found today, and text you have already written is
  untouched.
- **The cloud folder belongs to the vault, not to the credentials**, and a
  newly created one says so instead of appearing in silence.
- **The legacy-credentials notice states the current finding** rather than the
  history, and stops outliving its own cause.

### Fixed

- **No more duplicated tasks.** A task note's anchor carried the *local* account
  id, and every reconnect hands out a new one; after that no anchor matched its
  task, and the reconciler asked only one question — "is there a state row?" —
  which answered "no" after a reconnect, on a second device and after any index
  rebuild alike. So it imported again. The anchor now carries what survives a
  reconnect (the provider plus the verified account identity), and the
  reconciler asks your notes first: a note that already holds a task is adopted,
  not duplicated. Existing duplicates are counted, not cleaned up.
- **Signing in to a calendar account on the phone holds.** It reported
  "sign-in expired" immediately afterwards, because the phone asked the shared
  account token first while the fresh grant had been written to the service
  slot — and Google cannot widen a grant on refresh. The guard has existed on
  the desktop since July and now lives in one place both shells call. A deleted
  account also stays deleted across devices, and duplicate calendar rows are
  named rather than quietly folded together.
- **A removed account no longer takes the cloud folder with it.** The newly
  connected one found nothing to adopt, fell back to its built-in default and
  created that folder, so the vault synced into a fresh, empty remote while the
  original sat untouched beside it. No data was lost in that state: the pull
  side holds deletions back as soon as more than ten and more than 20% of known
  files go missing from a listing.
- **A link to a PDF or an MP3 opens the file** in your system's default app
  instead of creating an `.mp3.md` beside it. Such links were sent down the wiki
  link path, whose miss branch correctly offers to create a missing note; editor
  and reading view now ask the same resolution rule (#61).
- **The importer's folder mode reads the folder.** It never worked, for any
  source: the wizard checked that you had picked a folder and displayed its
  path, but nothing ever read it (#61). Thanks to @davi-jorge-art for the report
  that carried both halves.
- **A crash no longer costs the keystrokes typed while a save was in flight**,
  and a confirmed save no longer deletes a newer draft on the phone.
- **Deleting a vault takes its secrets with it.** The service slots of every
  account, the drafts, the journals and the master-key cache used to stay behind.
- **An account this device cannot reach says so** instead of claiming to be
  connected, and the vault start ends in a named error rather than in "idle".
- `h2` 0.4.16 closes RUSTSEC-2026-0258, reachable through reqwest in the sync
  path.
- A status row carrying a provider sentence gets a line of its own instead of
  overlapping the next, and the selection bar wraps so its controls stay
  clickable in a narrow column.

## [0.6.6] — 2026-08-15

Repairs and polish. The one that touches your data is the first: a renamed note
produced a conflict copy the next time you edited it, instead of a merge. On the
phone, every settings surface now follows one grammar — a field is a row, rows
live in cards — and three sync annoyances that had nothing wrong behind them are
gone.

### Added

- **The mobile calendar's day columns carry the weekday and the date.** The time
  grid answered "at what time" and left "on what date" to the period label above
  it; readable for a single day, but with three columns side by side it meant
  counting. The desktop has carried a header row since it was built.
- **All-day appointments appear in the mobile time grid.** The grid positions
  timed blocks, so a whole-day event had nowhere to go and was simply invisible
  in this view. It gets the strip the desktop has, above the hours.
- **Retired account entries can be cleaned up from the phone.** Removing them
  existed only on the desktop, which is why the notice about them was permanent
  by construction here: it could be read on a phone and never acted on.
- **The meeting folder has a folder browser** instead of a text field you had to
  type a vault path into, matching the four folders under Content and structure.

### Fixed

- Renaming a note no longer costs it its merge base. `sync_state` is keyed by
  path exactly like the file index, but only the index moved when a path moved:
  the common ancestor stayed stranded under the old name, so a renamed note
  looked brand-new and was recorded with no base at all. The next time it
  differed from the server there was nothing to merge against, and the local
  version was preserved as a `.CONFLICT` copy instead of being merged (#48).
  Latent until a renamed note is also edited, and hidden on services that return
  an identifier for a move — which many WebDAV servers do not.
- Deleting a note whose folder had been renamed no longer leaves it behind in
  the tree and in search. De-indexing was keyed on a hash of the path, which is
  precisely the value a row loses when its folder moves; it now uses the path
  itself. The same change ends the opposite over-reach, where de-indexing an old
  path could remove a note that still exists under its new one.
- **The red warning triangle appears only for a sync that has actually stopped.**
  A phone in a pocket runs no timers, and the watchdog measured on the wall clock
  alone: twenty minutes of suspension read exactly like twenty minutes of a
  request nobody answered, so the first tick after waking abandoned a healthy
  cycle. The gap between two ticks now tells the watchdog how long it was not
  running. Three messages also raised a final error for something their own
  sentence called a retry — an unresponsive cycle, a cycle abandoned and
  retried, files that could not be pulled and will be next time. All three now
  report as retrying and follow the same three-strikes rule as every other
  transient failure.
- **An account deleted on this device stays deleted here.** The account import
  upserts every account the shared profile carries, and there was no tombstone:
  the list travels as one field, so a device that has not run the new version
  keeps publishing an account it still has, and the next cycle puts it back. The
  tombstone is deliberately local — removing an account for every device is a
  larger promise that needs the other devices to agree. Adding the account back
  lifts it, so nothing becomes unaddable.
- **The notice about retired account entries is said once**, not on every app
  start. Its debounce lived in a module-level map, which holds for a session —
  and a phone starts many sessions a day, while the condition never cleared
  itself.
- **The pencil on a mobile mail account opens a sheet.** It used to change a
  heading four hundred lines below the fold, so tapping it looked like nothing
  had happened at all. The form closes on success only, and a rejected password
  leaves what was typed in place.

### Changed

- The macOS requirement is **13.3 (Ventura)**, corrected from 12 (Monterey). On
  macOS an app draws its window with a system component that moves with OS
  updates and not with Safari, so the system version decides the engine after
  all — a Mac with a fully current Safari can still be below the bar. Reported
  twice from the same machine (#46), the second time with the measurement:
  Safari 17.6 installed, engine below Safari 16.4. The startup message no longer
  suggests updating Safari, which on macOS cannot move it.
- **Every mobile settings surface follows one grammar.** A field used to stand
  loose on the page and draw its own left edge, right beside the cards on the
  surfaces next to it. There are two edges now — the page's and the row's — and
  one rhythm per page instead of a stack of individual margins. Appearance,
  Editor, Content and structure, Backup, About, Security, the sync chain,
  diagnostics, the account, vault and cloud surfaces and mail rules.
- **"Recently opened" and Bookmarks sit above the view switch** in the desktop
  sidebar and stay visible when you switch to Tags or Databases; they used to
  live inside the Files branch and disappear with it. The switch now sits
  directly on top of the tree it switches, and icons and labels line up with the
  file tree below.

## [0.6.5] — 2026-08-14

Three open reports, and behind each of them something that had been built and
then never called. A 90 MB attachment froze the app because its bytes were
routed through a layer that was never meant to carry them. A folder rename
quietly broke the search index, and the error message said the opposite of what
had happened. And creating a task in Plainva never reached your provider —
although the capability to do it was finished in all three of them.

### Added

- **Tasks are created in your provider's list too.** A task database can name
  the list new tasks also go to — Google Tasks, the iCloud reminders, Microsoft
  To Do — with **None — stays a note** as the first option. All three ways a
  task comes into being (**+ New task**, a promoted checkbox, a mail captured as
  a task) go through one service, so it never depends on *where* a task was born
  whether it reaches the provider. On the phone a per-task switch keeps the one
  task that should stay in the vault.
- **Text files open and edit inside Plainva**: `.txt`, `.csv`, `.json`, `.yaml`
  and source code, with syntax highlighting resolved from the file name and a
  lean editor profile (line numbers, indentation, wrapping, find & replace). A
  vault may extend the list of extensions; it cannot shrink it.
- **Encrypted workspaces can be managed from the phone** (experimental):
  decommission, transfer ownership, revoke a device or a member — with the
  choice between "future only" and a full rekey, and the consequences of each
  stated before you confirm. Confirmation is typing the vault's name, not a tap.
- **Several services of one account connect in a single run** on mobile, with a
  "step 2 of 3" banner, and the **first** consent asks for the union of the
  scopes the whole run needs. A Microsoft account with three services costs two
  prompts instead of three; Google files plus calendar costs one instead of two.
- **The calendar pulls only what changed**, per calendar, where the provider
  offers a change feed (Microsoft, CalDAV). A cursor run never infers a deletion
  from something missing in a listing, and any failure drops the cursor so the
  next full refresh heals itself. Google keeps doing windowed full refreshes —
  its API cannot combine a time window with a sync token.
- **A command for the performance measurement** (`scripts/measure-performance.mjs`)
  that generates the test vaults, runs the benchmark over each size and rewrites
  its own block in the notes.

### Fixed

- **Large files reach the server.** Their bytes no longer pass through the app's
  web layer, where a request body became roughly 94 million boxed numbers for a
  90 MB file — over a gigabyte of peak memory, with the interface frozen for
  minutes. A native command streams the file straight to the service, so memory
  stays flat whatever the size. WebDAV, S3, OneDrive, Dropbox and Google Drive,
  on the desktop and on the phone. **Nothing is capped** — each service's own
  limit is the only ceiling left. One exception, stated rather than buried: in
  an **encrypted workspace** the old buffered path still applies, because
  sealing needs the plaintext bytes in hand.
  ([#48](https://github.com/plainva/plainva/issues/48))
- **A request timeout is a deadline, not a speed requirement.** A flat 30 s
  silently demanded 3 MB/s of any upload; the budget now grows with the payload.
  ([#48](https://github.com/plainva/plainva/issues/48))
- **A renamed folder no longer poisons the search index.** The index row kept an
  identity derived from the old path, so the next refresh collided on `UNIQUE
  constraint failed: files.path` — and because a full scan is written as one
  atomic batch, a single such row rolled the entire scan back while every caller
  swallowed the error. Deleting was where it surfaced, and the message was the
  opposite of the truth: the folder **had** been removed from disk. The index
  repairs itself on the next scan, without a migration. Renaming a folder whose
  name contains `%` or `_` no longer rewrites unrelated rows.
  ([#34](https://github.com/plainva/plainva/issues/34))
- **The start-up guard says which capability it found missing**, and prints the
  user agent with it, instead of naming a Safari version that may have nothing
  to do with the engine inside the app.
  ([#46](https://github.com/plainva/plainva/issues/46))
- **The provider you pick reaches the form it was picked for** (mobile). Picking
  Google and tapping "Files" landed on a WebDAV form; for the calendar it was
  quieter and worse, because that form pre-selected Google whichever tile you
  came from.
- **`http://` servers on a home network are reachable on Android** — the release
  build kept the platform default of https-only, so a self-hosted WebDAV server
  or a local MinIO could not be reached at all.
  ([#48](https://github.com/plainva/plainva/issues/48))
- **A dead calendar sign-in stops costing a network round per cycle.** An
  account whose last failure was an *answer* is skipped until you refresh
  manually or sign in again.
- **Mobile:** a conflict is a state on the note rather than a toast that fades ·
  a folder deletion says how much it removes and keeps a copy · imported notes
  sync (the import wrote past the adapter chain) · pending saves land before a
  path changes · a cell edit changes the note's property instead of adding a
  second one · holding a row means the same thing on every kind of row, and the
  task row gained both a sheet and a swipe · four actions that failed silently
  now say so.
- **Desktop:** six surfaces stopped reporting a failed query as "nothing here" ·
  the `.base` views offer their action when empty · the tag rename says how many
  notes it could not write · a mailbox this device never signed in to offers the
  sign-in where the empty list is, instead of a raw `missing mail credentials`.
- **A closed consent tab can be cancelled**, and the app says what happened
  instead of printing `oauth loopback timed out` after three minutes.

### Changed — please note

- **Text files open inside Plainva again.** 0.6.4 handed `.csv`, `.svg` and
  `.txt` to the operating system; they now open in the app's plain-text editor.
  The first bytes still have a veto: a file that does not decode cleanly is
  offered to the system app instead, because saving a lossy decode back would
  destroy it. Line endings and a byte-order mark are preserved exactly as found.
- **The repair for daily notes that inherited `plainva.tasks: false` is gone.**
  It was always transitional and its removal condition was met several times
  over. Already affected notes are **not** fixed by removing the button — the
  FAQ now describes the manual route.
- **Dropbox no longer needs a registration of your own.** The bundled app's user
  limit was raised; Plainva also asks for only the four scopes it actually uses.
- **The start-up guard is English only.** That screen is written to be pasted
  into a report, and a second language only made it longer.

## [0.6.4] — 2026-08-12

Getting a file into a note, and opening it again afterwards. Two reports made
the same point from opposite ends, and behind them sat a rule that existed in
exactly one place: attachments were handed to the operating system when you
clicked them in the file tree, and nowhere else.

### Fixed

- **Attachments open in the system's default program from every route**, not
  just the file tree — through a `[[link]]`, a bookmark, the recents list, the
  tag tree, backlinks, a split, the graph or a peek. Each of those went through
  the same tab-opening path, which loaded a PDF into the editor and failed. On
  the phone a tap on `[[Report.pdf]]` did not resolve at all and **created a new
  note `Report.pdf.md`** — the vault gained a file from merely looking at one.
  The decision now lives in one shared function that every renderer of a vault
  path asks, held together by a test that reads the source rather than a mock.
  ([#55](https://github.com/plainva/plainva/issues/55))
- **The attachments folder is honoured on mobile even when the note sits in the
  vault root.** An empty note folder made the resolver drop attachments beside
  the vault root instead of into the configured folder.
- **Dropping a file on the mobile editor** takes any file, not only images —
  the same rule the paste path uses.

### Added

- **Paste takes any file, not only an image** (`Ctrl+V`). The drop path already
  did; the rule was written twice and the two had drifted apart.
  ([#55](https://github.com/plainva/plainva/issues/55))
- **A file picker in both shells.** The slash command **Attach file…**, the same
  entry in the note's ⋮ menu, and on the phone the ＋ sheet. Images embed
  (`![[…]]`), everything else is linked (`[[…]]`).
  ([#56](https://github.com/plainva/plainva/issues/56))
- **`[[` suggests attachments too**, below the notes and under their own
  heading. The label is the full file name; what gets inserted is the **path** —
  an attachment carries no frontmatter title, and the bare stem would silently
  resolve to a note of the same name.
  ([#56](https://github.com/plainva/plainva/issues/56))

### Changed

- **Text-decodable attachments (`.csv`, `.svg`, `.txt`) now open externally**
  too. They used to load into the editor as a fully editable buffer — a route
  that was never advertised and could write a file Plainva does not own the
  format of. Opening more text formats *inside* Plainva is planned separately.

## [0.6.3] — 2026-08-11

Three days, three finished strands. The calendar and mail grew the things that
make them usable rather than merely present — reminders, rules, spam, an
out-of-office notice — and each of them runs where it takes effect rather than
where it was convenient to build. Databases learned to plan a project. And the
place your credentials live stopped being a write-only drawer.

### Added

- **Reminders on both devices.** Events announce themselves through the
  operating system's own notification centre, with four settings (default lead
  time, whether an event's own alarm wins, quiet hours, per-calendar). On the
  desktop Plainva can optionally keep running in the background so a reminder
  arrives with the window closed — autostart and tray icon, both off by default,
  offered when you switch reminders on. Both systems cap how many notifications
  an app may have pending; Plainva schedules up to that cap and says from which
  date on it can no longer promise one.
- **Mail rules that run on the server.** A rule model shared by both shells,
  translated into Sieve (`ManageSieve`) or Microsoft `messageRules` where the
  provider supports it, and executed locally — labelled as such — where it does
  not. Plainva owns a *section* of your Sieve script, never the file: a script
  it cannot safely read is reported, not overwritten.
- **Report spam and take it back**, an **out-of-office notice** over Sieve
  `vacation` or Graph, **snooze**, **templates in the composer**,
  **unsubscribe** via `List-Unsubscribe`, and **undo send**.
- **Google's status entries** (working location, focus time, out of office) are
  read and drawn as what they are, so a day with three of them and one meeting
  no longer looks like four meetings.
- **An event preview.** A click on an event shows it; editing is a step you
  take. The series question moved to the moment you save, where it has a
  consequence. Multi-day events draw as one bar instead of a chain of identical
  rows, and a task with a time sits in the day grid rather than above it.
- **Project planning in a database.** A **rollup column** computed from the
  notes on the other side of a relation (fifteen functions with a condition that
  uses the same operator grammar as the filters), **column footers** in
  Obsidian's own `summaries` format, **milestones** as a derivation rather than
  a property, **dependencies** in the RFC 9253 format an Obsidian plugin already
  writes, **effort** in minutes and **actual time** read from the calendar
  entries a task blocked. Plus a **project vault template** in all ten languages
  that shows every one of them in operation.
- **The calendar and databases, connected both ways.** Database entries appear
  in the calendar (desktop and phone), an entry can become a real appointment,
  and a `.base` gains a **calendar view** with month, week and day and a
  **timeline view** with periods and edges you can drag — on the phone with your
  finger.
- **A keychain you can see into.** A new surface lists what Plainva has stored
  for this vault, and "forget vault" now takes the account, calendar, mail and
  master-key slots with it. Keychain entries carry readable names
  (`plainva · wiki · Mail · fcb8f9ff`), migrated one at a time: write the new
  name, read it back, and only then delete the old one.
- **The desktop can say "not signed in here."** A mailbox whose password lives
  on another device gets a sign-in row that checks the password against the
  server before storing it; a Microsoft mailbox points at the cloud account
  where its token already is.
- **Your own Dropbox or OneDrive app key on the phone**, which the desktop has
  always accepted. Dropbox's bundled Plainva app has reached its user limit and
  takes no new sign-ins, so this is currently the only way in on mobile.
- **A startup guard.** If the window would otherwise stay blank, an overlay says
  what is missing, in German or English. It runs before the app's modules load,
  catches errors afterwards, and raises the alarm by itself after eight seconds.
- **Windows installers are code-signed** (Azure Trusted Signing).

### Changed

- **The supported floor has a number people can read**: macOS 12 (Monterey) or
  newer with Safari kept current — the requirement that actually decides is
  **Safari 16.4**, because on macOS the engine inside an app arrives with Safari
  rather than with the system. Written into the guide in all ten languages, held
  together across five places by a ratchet, and checked against the built bundle.
- Reading a message marks it read only while it stays open, on both shells.
- A recurring task no longer inherits its predecessor's dependency list, which
  would have left it blocked from birth.

### Fixed

- **A WebDAV server on a non-standard port is no longer refused.** The
  permission scope `http://**` looks like "any http URL" and is not: the pattern
  fills in placeholders for path, query and fragment but *not* for the port, so
  it matched only the default port. Self-hosted servers on `:8080`, `:8082` and
  the like were rejected with "url not allowed on the configured scope".
- **Adding a cloud account on the phone did nothing.** Since 0.6.1.2, and so
  throughout 0.6.2, tapping "Files", "Calendar" or "Mail" after choosing a
  provider opened the sign-in form and closed it again in the same breath: the
  wizard's handler closed itself and opened the target as two operations, and
  closing asks about unsaved input first, so it completed second and took the
  new screen with it. Reported as #47, reproduced on both platforms.
- **An error message that said "Reason:" and nothing else.** Errors crossing
  from the system layer arrive as plain strings; the code asked them for a
  `.message` they do not have, and an undefined value renders as nothing. Six
  places fixed, with a check that fails the build if it returns.
- **A credential is identified by what it is, not by where it was created.** The
  same password could end up in the shared document six times under six names —
  five of them tombstones — so every device thought the others' entries were
  vanished accounts.
- An empty credential slot no longer produces a tombstone that deletes a working
  password on every other device.
- A phone with no profile assignment no longer skips every candidate silently,
  contributing nothing and receiving nothing.
- The secrets transport no longer depends on the calendar runtime: a vault
  without a running calendar never carried a mail password.
- The legacy-format notice no longer blames an absent device for a document that
  belongs to this one.
- An account card without a display name can be merged by hand instead of being
  skipped by the review.
- Switching the settings sync on offers the credential transport instead of
  leaving "never asked" looking like "switched off".

## [0.6.2] — 2026-08-08

The release where the phone stops being a smaller, thinner Plainva. The mobile
app was rebuilt: twenty-four screens became three surfaces, and the twenty
functions that were desktop-only — the import, a calendar you can write to,
mail that can forward and attach, databases you can configure — are there now.
Alongside it, two sync repairs that belong to every device.

### Added

- **A rebuilt mobile app.** Navigator, work surface and context replace
  twenty-four screens and twenty-four sheets. One app bar with one meaning for
  ⋮, a navigation bar you compose from the same shared model as the desktop's
  three bars, one gesture per meaning — a tap opens, a swipe runs the row's
  action — and a command surface that makes the desktop's commands reachable
  without another chrome surface. On a tablet the adaptive layout is literally
  the desktop layout: navigator, work and context side by side.
- **A calendar you can write to on the phone.** Create, edit and delete events,
  recurrence with its rules, attendees and invitations with answers, meeting
  notes, a default calendar and task list selection — plus week and month views
  and one first day of the week shared with the desktop.
- **Mail on the phone, complete.** Reply all, forward, attachments that actually
  send, saving a draft, filtering by unread or flagged, capture as a task or
  `.eml`, and an undoable delete.
- **Import on the phone.** The wizard and all twenty-seven sources, using the
  same writer the desktop uses.
- **Databases you can configure on the phone.** Relations including target,
  cardinality and reverse column, sub-items that nest, a row context menu, the
  peek window, graph as a pickable view type, templates and storage folder, and
  the "this note" filter.
- **The graph, acting instead of only reading.** Pins, focus depth, the age
  heatmap, node and edge menus, the cleanup mode and the `.base` graph brought
  level with the desktop.
- **Attachments, an image viewer and file export on the phone,** so a photo
  pasted into a note is no longer invisible afterwards.
- **Workspace shares managed from the phone,** and the encryption wizards became
  a flow rather than a state.
- **Swipe actions across five kinds of row** — including all three shapes a mail
  row takes in conversation mode, where a swipe means the whole conversation —
  announced once per vault so the gesture is findable.
- **Ticking a task off in the calendar,** on both shells, in all three calendar
  surfaces. Tasks also get the inverse time treatment of events: an overdue task
  is emphasised, a future one dimmed, and a repeating task carries its symbol.

### Changed

- The two dead insert-menu entries on the phone (`/embedbase`, `/newbase`) do
  what they say. The selection toolbar and folding reached the phone as well.
- Pasting and dropping mean the same thing on both shells: an image on the
  clipboard becomes an attachment and an embed, a URL over a selection becomes a
  link.
- The settings on the phone are complete — the four missing areas and twelve
  missing fields are there.
- Sync reports a retry with the wall clock of the next attempt instead of
  turning red on the first failure; the third consecutive temporary failure
  becomes an error.

### Fixed

- **Two names that differ only in spelling no longer collide in Google Drive.**
  Drive resolves name queries case-insensitively, so a push could overwrite the
  other note's content and the following full listing would treat the twin as
  remotely deleted. Byte-exact matching only; ambiguity is reported rather than
  guessed.
- **A pulled note reaches the open editor.** The sync worker set `local_sha256`
  to what it had just written before reporting the paths, so the indexer
  compared equal, no event fired, and the editor's next save overwrote the
  version that had just arrived — and pushed it, without a conflict copy.
- The mobile production bundle mounts again: automatic chunking split
  react-dom's CommonJS wrapper and react-i18next's interop call across two
  chunks that reference each other. The chunk is pinned and a production smoke
  test now guards it.
- A link in the composer renders as a link and opens.
- The mobile navigation bar no longer shakes when you read to the bottom of a
  list, one view no longer shows through another during a change, Today carries
  content again, and Home leads home.

## [0.6.1] — 2026-07-31

### Fixed

- Account settings now converge across desktop and mobile without unchanged
  devices repeatedly uploading a different local representation.
- Google OAuth client registrations and grants stay local to each installation,
  so desktop, Android and iOS can use different clients for the same account.
- Legacy Google credential conflicts no longer block independent IMAP or CalDAV
  app passwords, and account/profile diagnostics report only real transfers.

## [0.6.0] — 2026-07-30

The release where mail stops being a list of individual messages: related
messages group into conversations across folder boundaries, one list can span
every inbox, and a folder you have opened before appears immediately instead of
after a round trip. Alongside it, a sample vault that explains itself, templates
that ask their questions, and the repair of three holes that made two cloud
accounts look incompatible.

### Added

- **Conversations in the mail list.** Messages group by their reference chain
  first, subject only as a fallback and only for a recognisable reply within 30
  days. A conversation reads Sent along with the inbox, so your own replies sit
  where they belong — on both shells.
- **One list across every inbox.** "All inboxes" spans the accounts you choose.
  Every row carries its origin — account and folder — instead of a bare id, and
  every action reads it back: marking, moving and deleting hit the message you
  meant. An IMAP uid is local to its folder *and* to its account; a list that
  forgets where a row came from does not fail loudly, it acts on the wrong
  message.
- **The Plainva tour.** A vault template with nine folders, seven databases and
  about forty linked notes, showing every view once in operation — pinboard,
  calendar, gallery, board, timeline, table and a tree with sub-items — plus
  seven note templates, folder rules, two attachments and a Markdown cheat
  sheet. In all ten languages, and recommended in the chooser.
- **One template engine, with every question in one dialog.** Moment tokens
  (`{{date:DD.MM.YYYY}}`), date arithmetic, `{{daily±N}}` as a wiki link,
  `{{weekday:next friday}}`, `{{selection}}`, `{{clipboard}}`,
  `{{prompt:…|Default}}`, `{{select:…}}` and `{{date_prompt:…}}`. Cancelling
  creates nothing, and an unknown token stays visible so a typo looks like a
  typo.
- **Templates without picking one.** Rule lists map a folder or a note type to a
  template; the longest path wins, a folder beats a type, and an explicit choice
  beats both. The rules live in the settings, travel with the profile, and apply
  on the phone.
- **A signature per sender address,** with the account signature as the default,
  swapped when you change sender — including between two aliases of the same
  account, which the old code did not do even for the account-wide signature.
- **Four calendar states, in every view of both shells.** Cancelled, tentative,
  unanswered and normal are drawn differently instead of looking alike.
- **About 400 curated icons** in ten categories, behind one picker surface that
  looks the same on the desktop and on the phone.
- **Draggable mail columns.** Folder rail, list and reader, with minimum widths
  so the reader cannot be squeezed away; the widths are remembered per vault.
- **A repair for daily notes that inherited their template's settings,** with a
  preview that shows every affected note before anything changes.

### Changed

- **Mail reads the local cache before the network,** not only when the network
  fails — and says "updating" until the server has answered rather than quietly
  implying the list is current.
- **One IMAP session per account instead of one login per command.** Opening a
  folder and reading three messages costs one sign-in instead of four. On the
  phone the session is released when the app goes to the background: a resumed
  connection is dead without saying so, and reusing it would hang the next
  action instead of failing fast.
- **The signature goes above the quoted original,** not inside it.
- **The vault templates demonstrate their method.** PARA grew from 6 to 19
  notes, GTD from 7 to 16, the Zettelkasten from 4 to 11, ACE from 4 to 7,
  Johnny.Decimal from 2 to 5 and the journal from 2 to 4 — boards that have
  cards in them, databases whose views open onto something.
- **A pinned tab stays pinned,** and the special views survive a restart.
- **The graph draws a note's icon** instead of writing its name.

### Fixed

- **A Google Drive vault came up local.** The readiness check demanded a
  per-service refresh token, which an account connected through the union
  consent deliberately keeps empty. Exactly those accounts were declared "not
  ready": no sync target was built, the file sync was silently off, and mail
  fell back to its offline copy.
- **A calendar could be handed another account's token.** The broker lookup
  asked for "a calendar token for this vault" rather than for which account.
  With one account that worked by accident; with two, the Microsoft calendar
  answered 401.
- **Adding an Outlook account broke the Google calendar.** The pending marker of
  a connect outlived it and then answered for everything in the vault, handing
  Google a Microsoft token — which reads exactly like a revoked sign-in and
  cannot be fixed by signing in again. Deleting the Outlook account made it work
  again, which is why the two looked incompatible.
- **The worker skipped accounts whose sign-in is the shared one,** every cycle,
  in silence: no target, no request, no error, and an empty calendar list that
  read like an account with nothing in it.
- **Google now records the scope it was granted** rather than the one that was
  asked for, so a partial grant is no longer invisible.
- **A cancelled Outlook event was dropped on import** and simply vanished from
  the calendar instead of showing up as cancelled.
- **Gallery covers stored in the vault** were never rendered — the view only
  handled `https://` URLs, which made it unusable with local images.
- **A daily note built from a template inherited the template's own frontmatter**
  and hid itself from the task overview.
- **Renaming or deleting a property left the per-view filters untouched.**
- **The settings sync no longer overwrites this device's accounts,** and the
  settings toast is shown once instead of on every exchange.
- **The mail cache lets go of messages that are gone,** and deleting a calendar
  account leaves nothing behind.

## [0.5.2] — 2026-07-29

The release that makes moving in possible: **27 apps** can now be imported
instead of six, attachments arrive at all, and dates come from the source
rather than from today. Alongside it, the sync stopped being a black box — one
catalog decides what travels, and both shells say what the last run did.

### Added

- **Import from 27 apps.** Notion (through the API and from a file export),
  Evernote, Google Keep, Logseq, Simplenote, a generic Markdown folder, ten
  more Markdown-family apps (Joplin, Bear, Notesnook, Capacities, Amplenote,
  Supernotes, Heptabase, UpNote, Craft, Anytype), Standard Notes, the OPML
  outliners (Workflowy, Dynalist), Trilium, Roam, Reflect, TiddlyWiki, Tana,
  RemNote — and an HTML folder importer that reads a Confluence space export
  and rewrites the links between its pages.
- **A native unpacker, so attachments can arrive at all.** The previous
  JavaScript unpacker read text extensions only and silently discarded every
  image, PDF and attachment in an archive. Unpacking now streams through Rust,
  with hard limits against zip bombs and symlink entries skipped.
- **Real timestamps.** Created and modified dates come from the export instead
  of "everything today", so recents, the heatmap and every date sort mean
  something after a move.
- **An import wizard.** It asks for the export first and decides beside the
  numbers: auto-detection of the source, one target as a radio group (a new
  vault or a subfolder of the open one — never both), per-source options, a
  running count and a cancel button. Reachable before a vault exists.
- **A welcome screen** that ends in a decision — open a vault, create one, or
  import — instead of a modal in front of the splash.
- **One folder for attachments,** set per vault under Content & structure,
  shared by drag & drop, paste and the camera. It travels with the settings
  sync.
- **An inbox folder on the desktop.** The folder is a property of the vault,
  and a vault is usually set up at a desk.
- **One catalog of syncable settings.** `PROFILE_FIELDS` decides for both
  shells what the settings sync carries; where a shell has no field for an
  entry it must say why, and a test fails on a missing reason.
- **The sync says what it did.** Both surfaces name the last run and which of
  the three silent states a device is in — not switched on, locked, or no
  provider. Bookmarks now travel too.
- **One sign-in per Google account.** Files, calendar and tasks share one token
  through the broker instead of a copy per service; one renewal brings all
  three back, and the union consent is available on the phone as well.
- **Tasks on the phone, at full parity** — both sections, filters, promotion,
  "+ New task", the status menu, repetition and blocking time.

### Changed

- **Attachments land in the configured folder.** For existing vaults this
  changes where new files go, deliberately and **without a migration**: files
  already filed stay where they are and keep working. Emptying the setting
  restores the old behaviour.
- **The app stopped explaining unprompted.** The one modal that appeared on its
  own is gone; a format violation now announces itself as a toast with a button
  that opens the setting.
- **In-app help links point at plainva.com** instead of GitHub — the guide now
  exists there in ten languages.
- **The calendar names the real reason** when an account stops working, and
  offers the fix, instead of failing quietly.

### Fixed

- **Mail on iPhone works at all again.** The socket plugin was the only one of
  five without a `CAPBridgedPlugin` contract, so the platform could not see it.
- **A second note for the same day.** The phone hard-coded the ISO filename of
  the daily note, so a vault using any other format got a duplicate as soon as
  the phone touched that day.
- **A contradicting second `type`.** The mobile note builder wrote `type` into
  OKF frontmatter unconditionally, including into templates that carried their
  own.
- **Notion attachments never arrived** — and the report claimed complete
  success, which was the one dishonest place in the system. They are downloaded
  now, the API is paced and no longer fetched twice, and CSV exports are read.
- **A broken entry no longer costs the whole run.** Import is fault-tolerant per
  entry, and the report is written even when something failed.
- **Google Keep no longer imports the trash** by default.
- The mail signature is composed in the editor that will send it.

### Documentation

- The user guide states correctly that Plainva does **not** renew Google tokens
  in the background: under the "Testing" consent status they expire with it.
  Corrected in all ten languages.
- plainva.com now carries the whole guide in ten languages — **220 pages**
  instead of 44 — plus the landing page, the legal pages and the switch pages.

## [0.5.1] — 2026-07-28

A consolidation release: **one sign-in per cloud account** instead of one per
service, **one place to arrange every bar and sidebar**, and a set of sync
repairs that put settings and accounts back on all your devices. Tasks learned
to repeat, mail learned signatures, and the phone gained a full mail client.

### Added

- **One sign-in per cloud account.** A Microsoft account consents **once**, and
  files, calendar and mail share that sign-in through a shared, audience-scoped
  token broker — it used to be three consents and three refresh tokens. Google
  covers files and calendar in one. A rotated app password (Nextcloud, Fastmail,
  mailbox.org …) is entered once under **Credentials** and reaches every service
  of the account. Existing accounts are offered a one-time **"one login for all
  services"** migration; the previous per-service path keeps working.
- **Bars and areas, arranged by you.** A new settings area orders all four bars —
  the action bar, both sidebars and the mobile navigation bar — one list each,
  visible above the line, hidden below. In the app you sort by **holding** an
  item rather than by a drag handle; right-click offers the same actions. Stored
  **per vault**, inheriting from a global default.
- **Pinned tabs and a sortable action bar.** Pinned tabs move to the front, carry
  a pin instead of a close button, and survive "close all". Two new action-bar
  entries: **New folder** and **New database**.
- **The Databases sidebar section is an entry inspector.** It renders the open
  note the way its database sees it — the columns of the first view, in order,
  with types and option colours, editable through the same cell layer as the
  table — plus its position ("12 / 34"), a step to the neighbour, and expandable
  sub-items.
- **Repeating tasks.** A task can carry a repeat rule in its own frontmatter
  (`plainva.repeat`); ticking it off creates the next one. Monthly arithmetic
  clamps to the end of the month, and mirrored provider tasks are not offered a
  repeat.
- **Block time for a task.** The calendar icon on a task row creates a linked
  event (date prefilled, duration 15/30/60/120 or custom) instead of teaching a
  deliberately day-granular task about clocks.
- **Mail signatures and sender addresses.** A signature per mailbox, swapped
  rather than stacked when the sender changes; the sender menu lists **addresses**
  across all accounts, as chips.
- **Mail offline.** The inbox writes its first page to a cache after every
  success and falls back to it on failure, with a banner saying it is a stored
  copy.
- **Row actions in database views.** Open, open in split, rename, duplicate and
  delete (through the cascade dialog) from any `.base` view, plus **+ New task**
  and cleanup of a storage folder the deletion just emptied.
- **Right-click in the pinned lists.** *Recently opened* and *Bookmarks* carry
  the file context menu, including *Reveal in file tree* and *Remove from list*.
- **Read the vault again.** A circular arrow in the file tree header, **F5**, the
  command palette and the folder context menu re-read the vault and report what
  was skipped.

### Changed

- **A narrow sidebar degrades in three named steps** instead of clipping; the
  right sidebar has a floor of 200 px.
- **The settings profile merges per field** with tombstones, and personal data —
  accounts, bookmarks, bars — lives per member rather than in the shared
  document. Two people in one vault no longer overwrite each other's settings.
- **Content & structure** is ordered the way it reads: templates folder, then
  daily notes with their template, then tasks.
- **Folders reached through a symlink or junction are now walked.** They could
  never be indexed before, which is why restarting never helped.

### Fixed

- **Settings and accounts converge again.** The profile sync had split into a
  plaintext and a sealed file that never saw each other: an unlocked device wrote
  `settings.enc` and deleted the plaintext one, a locked device wrote
  `settings.json`. A locked device now waits instead of writing a second truth,
  and a left-over plaintext file is read, merged and cleaned up.
- **A deleted folder stays deleted.** Since empty-folder sync landed, every full
  listing recreated any remote folder missing locally — including one whose
  deletion was still queued. (#34)
- **iCloud reminder lists are task lists.** A CalDAV collection holding only
  to-dos was treated as a calendar, so reminder lists appeared among the
  calendars and the **Task lists** section rendered empty; the check that should
  have caught it could never work, because the component names live in XML
  attributes the parser had been told to ignore. Account errors now show on the
  account. (#34)
- **A vanished file is a state, not a note.** The editor used to write the read
  error into the note buffer, from where autosave could have written it to disk.
- **Month cells open what you clicked** — an event row opens the dialog, a task
  row the note, empty space the day.
- **A Microsoft mailbox no longer stalls the account import.** An empty host is
  normal for Graph but failed the profile validator, which aborted the entire
  import every cycle, silently.
- The database create wizard is styled wherever it opens, and the handbook no
  longer claims that step 1 of sync setup needs a passphrase.

### Upgrade notes

- **If you use the sync passphrase, unlock every device once.** A locked device
  no longer writes to the shared profile — deliberate, and what stopped the two
  files from fighting. Afterwards `.plainva/sync/` holds only `keyfile.json` and
  `settings.enc`.
- **Encrypted workspaces remain experimental** and have not been independently
  reviewed. Keep backups.
- Bar arrangements from earlier versions migrate once; the two new action-bar
  buttons are inserted next to the action they belong to, so they arrive visible
  rather than hidden.

## [0.5.0] — 2026-07-25

The biggest release so far. It adds a way **in** — import your notes from Notion,
Evernote, Google Keep, Simplenote, Logseq or a Markdown folder — and a first,
**experimental** take on **encrypted workspaces** you can share across devices.
Deleting finally understands connections, calendar and email got the interaction
polish they were missing, and the mobile app can set up encryption on its own.
Still plain Markdown, still your files: existing vaults and `.base` files are
untouched.

### Added

- **Import from another app.** An import wizard (command palette, or right-click
  a folder in the file tree) brings notes into the vault you have open, in a
  subfolder you name. Six sources: **Notion**, **Evernote (ENEX)**, **Google Keep
  (Takeout)**, **Simplenote**, **Logseq** and any **Markdown folder or ZIP**.
  Nothing in the vault is ever overwritten — a colliding name is numbered instead.
  Every run writes an import report listing what came across, what arrived
  incompletely, and what the importer cannot carry over at all.
- **Notion in depth.** With an integration token Plainva walks the workspace:
  page hierarchy becomes folders, **databases become `.base` files** with one note
  per row, **relations become wiki links**, and 21 property types are mapped.
  Inline databases render as live `![[…]]` embeds, and table/board/calendar/list
  views are generated from the schema. A file-based path (ZIP export) works
  offline; it brings pages across, but not database contents.
- **Encrypted workspaces (experimental).** A vault can become an end-to-end
  encrypted workspace shared across your devices: QR pairing, a printed recovery
  code, device revocation, key rotation, published slices, and clean teardown
  ("lift encryption" re-uploads plaintext to the same cloud folder).
  **Not yet independently reviewed** — treat it as a preview and keep backups.
- **Settings sync (opt-in).** Per-vault settings — daily notes, templates, task
  database, backup retention — travel between your devices through a sideband
  file in the vault. No credentials and no device-specific paths are included.
- **Delete with its connections.** Deleting a note or a `.base` shows what hangs
  off it — assigned items, database entries, linked databases — and lets you
  decide group by group, with per-item control. Shared and multi-database entries
  are excluded by default, and references in surviving notes are cleaned up.
- **Calendar and email interaction.** Right-click menus on events (edit, colour,
  RSVP, block in other calendars, delete), right-click and **multi-select** in the
  mail list with bulk actions, an unread filter, and a **live-preview Markdown
  editor** for mail bodies and event descriptions.
- **Release highlights.** After an update, Plainva shows what changed; newcomers
  get a short welcome instead. Both can be reopened from Settings.

### Changed

- Multi-line selections now apply inline Markdown formatting per logical line,
  preserving headings, quotes, list markers and task checkboxes. Headings and
  tasks stay compatible block types instead of producing invalid hybrid syntax.
- The right sidebar remembers one global note preference while empty contextual
  sections and full-surface views close only temporarily.
- Opening an encrypted vault no longer blocks on re-hashing every file; an mtime
  probe cache skips files that have not changed.
- Mobile: per-vault isolation for folder and backup settings, readable system
  bars with edge-to-edge layout, safe-area insets, automatic keyboard handling,
  larger touch targets and translated accessibility labels.

### Fixed

- Checking a task in the Tasks overview now reindexes its source note before the
  list refreshes, so a completed task no longer disappears briefly and returns.
- Sync errors keep the original provider failure visible across automatic retries;
  successful recovery is shown explicitly and reconnect is suggested only for
  authentication failures. Google Drive HTTP failures now retain API details even
  when the WebView supplies an empty status text.
- Deleting a folder or file that is already gone remotely counts as success, so a
  stale row can be cleared from the tree.
- Unresolved `[[links]]` show a single dashed underline instead of two overlapping
  ones.
- The encryption area now reports the real state of a vault (local, unencrypted
  cloud, encrypted, or unknown) instead of claiming every vault is encrypted.
- Android: the camera permission was missing, so the QR scanner never received an
  image. The calendar tab no longer applies the safe-area inset twice, and the
  settings gear is reachable again.
- Mobile no longer fails to start when a Google Drive token has expired.

## [0.4.1] — 2026-07-21

Everything since 0.4.0 gathered up: all your cloud logins in one **Cloud accounts**
area, a much larger **mail provider catalog** (Apple/iCloud, mailbox.org, Fastmail,
Yahoo, Zoho, Yandex and ~46 more), sturdier mail plumbing, and a top-to-bottom
**design-language** pass that makes the whole app calmer and more consistent.
Calendar and email keep maturing but remain experimental. Still plain Markdown,
still your files — no format changes; existing vaults and `.base` files are
untouched.

### Added

- **Cloud accounts.** A new first Settings area gathers every cloud login for a
  vault in one place. A provider → services → sign-in wizard connects files,
  calendar and mail per provider, with per-service status and a clear files-only
  note. The service pages (Sync, Calendar, Email) become slim references to the
  account and only appear once a service is actually connected; the ribbon buttons
  gate the same way. Mobile gets the overview too.
- **Provider catalog for mail (and more).** 17 wizard tiles with search, plus
  dedicated app-password suites for **Apple/iCloud, mailbox.org, Fastmail, Yahoo,
  AOL, Zoho, Yandex, Mail.ru, Koofr and pCloud** — files, calendar and mail from a
  single form. ~46 verified international IMAP presets are auto-detected from your
  address, each with a setup hint and a link to the provider's own guide. The Apple
  tile sets up iCloud Mail and iCloud Calendar together; iCloud Drive stays out
  (Apple offers no third-party API for it, and the tile says so).
- **STARTTLS + Proton Bridge transport.** IMAP/SMTP can use STARTTLS on non-993
  ports, with a loopback-scoped certificate exception so the Proton Mail Bridge
  (127.0.0.1) works while every real server still verifies strictly.
- **Server-side mail search** returns matches from the whole mailbox, not just the
  messages already loaded.
- **Sidebar sections.** Bookmarks and recently-opened notes are now collapsible,
  reorderable sections above the file tree.
- **Copy / Save images.** Right-click an image in a note to copy it or save it — in
  both live preview and reading mode.

### Changed

- **One design language across the whole app.** A full sweep puts desktop, mobile
  and every theme on one governed set of tokens and primitives: consistent field and
  chip metrics, themed Select panels, clearer menus and selection states, and
  WCAG-AA contrast throughout.
- **Calendar polish.** Rich Markdown event descriptions (read from the full body),
  move a single event to another calendar, a default calendar for new events,
  standards-compliant HTML invitations, and faster, more autonomous background sync.
- **Delimiter-aware mail folders + SEARCH CHARSET**, so folders like
  "mailbox.org Rechnungen" stay whole and non-ASCII search works on strict servers.
- **macOS builds are now signed and notarized** (Developer ID). Windows installers
  stay unsigned for now (first run: "More info" → "Run anyway").

### Fixed

- All-day calendar labels no longer wrap mid-word; untitled events show a placeholder.
- The `plainva` frontmatter namespace no longer shows up in `.base` property settings.
- Pinboard card order is stable across re-index.
- Clearer Google Drive sync errors; throttled foreground sync and newest-first
  ordering on mobile.
- Microsoft mail: folders addressed by role rather than the literal name "INBOX",
  the mailbox bound to its account so a switch can't load a foreign folder, and
  calendar/mail token calls routed through the Origin-free relay.

## [0.4.0] — 2026-07-19

The biggest release since 0.3.0: a new view type (the **Pinboard**), a completely
reorganized **Settings** experience, and two large new areas — **Calendar** and
**Email** — that ship as **experimental**. Still plain Markdown, still your files,
no format changes; existing vaults and `.base` files are untouched.

### Added

- **Pinboard view.** An eighth `.base` view type, in the spirit of Google Keep.
  Cards show the rendered note (text, lists, clickable checkboxes, images) in
  masonry columns with **Pinned** and **Others** sections, drag to arrange, a
  **quick-capture** field (title becomes the file name and H1), **label chips**
  (from tags or a multi-select property), and a per-card colour driven by the
  note's header colour. Ticked properties appear on the cards. It stores as
  `type: table` + `views[i].plainva.render: "pinboard"`, so Obsidian opens it as
  a plain table. Desktop and mobile.
- **Standard task database + checkbox promotion.** Point Plainva at a default
  task database (pick an existing `.base` or create one in a click), then
  **promote** a checkbox from any note into a task note — carrying its status,
  due date, tags and a link back to where it came from — while the original line
  becomes a wiki link. The Tasks view gains a two-section overview.
- **Calendar (experimental).** A calendar tab with a proper time grid
  (Day / 3-day / Week / Month / Agenda), click-to-create and drag-for-duration,
  drag existing events to reschedule or resize, Outlook-style recurring events,
  attendee chips with RSVP, per-event colours, a default calendar, "busy" blocks
  in other calendars, and standards-compliant email invitations. Accounts:
  **CalDAV, Google and Microsoft**, two-way. There's a mobile calendar too
  (Day / 3-day / Agenda), and selected task lists sync into your task database.
- **Email (experimental).** A three-pane mail client. Read over **IMAP**
  (read-only capture) or **Microsoft via Graph** (direct sign-in), with folders,
  flags, move, delete and search; compose with labelled **From / To / Cc / Bcc**
  chip rows and send over SMTP or Graph; reply, reply-all and forward; turn a
  message into a note or a task, and email a note straight from its `⋮` menu.
  Remote content is blocked by default in a sandboxed viewer (images are opt-in).
- **Create a note from an unresolved wiki link.** A `[[link]]` to a note that
  doesn't exist yet shows dimmed and dashed (in both live preview and reading
  mode); clicking it creates the note (its title becomes the H1) and opens it —
  matching Obsidian. A new "ask before creating empty links" setting is optional.

### Changed

- **Redesigned settings.** On the desktop, each navigation entry now opens its
  own page built from named "quiet cards", with a vault identity card instead of
  a dropdown and one window sized to its tallest page. On mobile, the tab bar is
  three freely arrangeable tabs plus a fixed **More**, **＋** is a floating
  action button, **⋮** opens Settings directly, and Settings is a master–detail
  layout with its own Vaults screen.
- **Redesigned `.base` configuration menu.** The config panel is now a tabbed
  panel beside the live view — View / Columns / Filter / Sort / Data source, one
  area at a time — with an icon-tile view-type picker, a visible/hidden column
  split with type badges, readable filter chip-sentences, and the same
  quiet-card look. Mobile mirrors it as master–detail. Pure presentation; no
  `.base` format change, Obsidian compatibility untouched.
- **Type-appropriate `.base` selectors.** View-specific pickers now only offer
  properties of a fitting type (a date field offers date properties, board
  grouping offers select/status/multi-select/relation, a gallery cover offers
  text/URL). The graph "Properties" tab is disabled where it doesn't apply.
- **Empty folders sync in both directions.** A freshly created empty folder is
  now pushed to and pulled from the cloud (all five providers).
- **Browsable folder pickers everywhere.** Choosing a folder (data source,
  storage location, move target) browses the live file system instead of an
  index-backed dropdown — so a just-created empty folder is selectable too.
- **Signed macOS builds.** macOS installers are now signed with a Developer ID.
  (Notarization will follow separately; for now, right-click → Open on the first
  launch on macOS.)
- **Consistent mail & calendar design.** Address chips, view segments and the
  floating compose/preview windows now share the app's central primitives.

### Fixed

- Reading-mode wiki links with parentheses in the target render again.
- Note properties show in a `.base` regardless of the key's casing.

## [0.3.1] — 2026-07-17

A maintenance release: a new template-to-database workflow, a sync data-safety
fix that also benefits the desktop, and a batch of mobile polish. No format
changes; existing vaults and `.base` files are untouched.

### Added

- **Assign templates to databases.** A template can now say which databases it
  belongs to with `plainva.templateFor` in its frontmatter. Assigned templates
  appear directly in that database's **Entry** menu — with quick-assign and a
  **Target databases…** dialog to manage the links — while unassigned templates
  stay reachable under **Show all templates**. Renaming a `.base` carries its
  template assignments along with it (as it already does for body links and
  embeds). The marker lives in the file, so the assignment travels with the
  vault and stays visible in Obsidian.

### Fixed

- **No more spurious `.CONFLICT` files.** Sync could mistake one of its own
  echoed pushes for a remote change and write a `.CONFLICT` copy next to an
  otherwise untouched note; it no longer does (desktop and mobile).
- **Clearer virtual tabs.** The Graph and Tasks tabs now show their localized
  names and dedicated icons in the recents strip, the tab strips and the quick
  switcher, instead of a raw internal path.
- **Mobile sync is responsive again.** Syncing no longer freezes the app; it
  stays interactive throughout a cycle.
- **More native mobile editing.** Text selection uses the platform's own
  handles, and the virtual keyboard behaves more predictably while you edit.
- **Mobile note details.** A button in the note header opens the context sheet
  directly, and the bookmark icon is now consistent across the app.

## [0.3.0] — 2026-07-15

A feature release: a whole new Tasks view, a redesigned graph with a recursive
folder map, a big keyboard-shortcut expansion with a new F1 help window,
vault-wide find & replace, and creating a vault directly in the cloud — plus
fixes from user reports (#13). No format changes; existing vaults and `.base`
files are untouched.

### Added

- **Tasks view.** A virtual tab collects every checkbox across the whole vault,
  grouped by note, with status / text / folder / tag / due filters. The task
  text renders inline markdown, and a note (for example a template) can keep
  itself out of the list with `plainva.tasks: false` in its frontmatter — the
  marker lives in the file, not a hidden app registry.
- **A rebuilt keyboard-shortcut system and a new F1 help window.** A large set
  of new editor and global shortcuts — bold/italic/strikethrough/highlight,
  headings, new note, read/edit and source toggles, tab management, day note and
  more — plus an F1 window that lists them by area with search, mouse and gesture
  help, and automatic OS detection (⌘/⌥ vs Ctrl/Alt) (#13).
- **Vault-wide find & replace** (`Mod+Shift+F`) with a per-note preview and
  regex support, and **renaming a tag across the whole vault** from the Tags
  sidebar.
- **Create a new vault directly on a cloud provider** (Google Drive, OneDrive,
  Dropbox, S3 or WebDAV) with a structure template. The start screen now opens
  with two buttons (Open / New) and a place step, and the cloud folder pickers
  gained a "New folder" row.
- **Syntax highlighting in the reading view.** Fenced code blocks with a
  language are colorized in the reading view too — not just the live editor —
  with language-aware highlighting (CSS, HTML, JavaScript and many more), loaded
  on demand (#13).
- **Delete key in the file tree.** With one or more items selected, `Delete`
  moves the selection to the trash — macOS also honours `⌘`+Backspace — through
  the same confirmation as the right-click menu (#13).
- **Automation & scripting guide** in the user handbook, describing how scripts,
  the command line or AI agents can read and write a vault safely through plain
  files and the open format.

### Changed

- **The graph was redesigned** across the context graph, vault map and `.base`
  graph: an overlap-free layout, node sizes that reflect how connected each note
  is, focus bloom, curved flow edges with arrowheads and subtle motion. Alt+drag
  moves a node together with its linked neighbours, `index.md`/`log.md` are
  hidden by default (with a reveal toggle), and the vault map now packs folders
  recursively into nested circles — the camera follows the folder you open.
- **The update-install toast stays up** until the app relaunches (or an error),
  instead of disappearing after five seconds.
- **Faster cold indexing.** The initial vault index writes each chunk as a
  single atomic transactional batch instead of one statement per row.

### Fixed

- **Selecting a group of files and deleting works on macOS.** `Ctrl`+click was
  treated as a selection toggle on every platform, but on macOS it is the system
  right-click, so it changed the selection the moment the context menu opened and
  the bulk delete never acted on the whole group. The tree's multi-select toggle
  is now `⌘` on macOS and `Ctrl` on Windows/Linux (#13).
- **The vault find & replace dialog** is wider and no longer shows a stray
  divider above an empty result list.
- **Security hardening** (CodeQL): full Drive-query and SQL `LIKE` escaping, a
  gallery cover-image scheme guard, and safer hrefs and token-host checks.

### Mobile (unreleased test builds)

- **Note links are tappable again.** Links were resolved by mapping the tap
  coordinates back to a document offset, which mis-resolved most links on touch
  WebViews while the odd one worked; the target now rides on the link element
  and is read straight off the tap. Markdown relative links — including
  generated `index.md` listing links — resolve too, and external table/embed
  links open through the system browser.

## [0.2.3] — 2026-07-13

A follow-up release with sidebar and editor refinements, plus fixes from user
reports (#9, #11).

### Added

- **Recently opened notes.** A strip above the file tree keeps your last few
  notes one click away (#3).
- **Databases tab.** A fourth view in the left sidebar (next to Files, Tags and
  Bookmarks) lists every `.base` in the vault, grouped by folder — click one to
  open it.
- **Vault icon** next to the vault name in the file-tree header.
- **The update notice is actionable.** When an update is available, the toast
  now carries an **Install now & Restart** button that installs it directly.

### Changed

- **`index.md` sorts to the top of its folder** — below the sub-folders and
  above the other files — instead of alphabetically among them (#9).
- **Faster renames.** Renaming a file now reindexes only the affected paths
  instead of the whole vault, so the sidebar updates without the lag (#9).

### Fixed

- **Markdown links no longer over-reach in the live preview.** A `[…]` before a
  real `[text](url)` link on the same line — such as a footnote marker `[^1]` —
  is no longer pulled into the link; the styling and the click target now stop
  at the actual link. The reading view was already correct (#11).
- **No stray grey background** on the calendar day cells in dark mode.
- **Generated `index.md` sub-folder links** point at the sub-folder's own
  `index.md`, so opening one in Obsidian no longer creates an empty note (#9).

## [0.2.2] — 2026-07-12

A polish release: a batch of editor, sidebar and sync-settings refinements.

### Added

- **Rich-text copy.** Copying from the live preview now also places HTML on the
  clipboard, so pasting into Google Docs, Word or other rich-text targets keeps
  the formatting (bold, headings, lists, links, …); plain-text targets still get
  clean text (#1).
- **Daily-note template picker.** When a template folder is set, the daily-note
  template is chosen from a dropdown of that folder's files instead of typing the
  file name (#4).

### Changed

- **The sidebar remembers its shape.** The file tree keeps its expanded folders
  when you switch to the Tags or Bookmarks tab and back — no more collapsing and
  jumping around (#3).
- **The cloud folder is picker-only.** For a connected Google Drive / OneDrive /
  Dropbox vault, the sync folder is set through the folder picker and can no
  longer be changed by typing a path, so a synced vault can't be re-pointed by
  accident (#2).

### Fixed

- **Graph suggestions link live.** Accepting a link suggestion in the context
  graph now shows the `[[link]]` in the open note immediately, without reopening
  it (#6).
- **A narrow sidebar no longer squashes folder icons.** Folder rows keep their
  icon size when the sidebar is made very narrow; only the label truncates (#5).
- **The content font applies instantly.** A changed content font or size now
  takes effect the moment you pick it, even if saving the setting is slow (#7).

## [0.2.1] — 2026-07-11

A small follow-up to 0.2.0, driven by the first macOS user reports on the new
print path.

### Fixed

- **Print margins on macOS.** The native macOS print path produced pages with
  no margins at all, because it honours only CSS `@page` margins (unlike the
  Windows/Linux print dialog, which adds defaults). Printed pages and PDFs now
  have proper margins on every platform (#6).

### Added

- **Open in default app** in the editor's ⋮ menu: hands the current note to the
  app your system uses for Markdown files (Byword, MacDown, VS Code and so on).
  Since notes are plain `.md` files, this is a natural fit — and Plainva keeps
  watching the file, so edits made in the other editor flow back automatically
  (#6).

## [0.2.0] — 2026-07-11

The first big update after launch, driven by the first external user reports
(thank you!) and a deep review pass: crash-safe file writes, a sturdier sync
engine, a reorganized settings dialog and the most-requested customization
options. No format changes; existing vaults and `.base` files are untouched.

### Fixed

- **Printing on macOS.** `window.print()` is silently ignored by the macOS
  WebView, so *Print / Save as PDF* never worked there (#6). macOS now goes
  through a native print path; Windows and Linux are unchanged.
- The README no longer claims OneDrive and Dropbox need your own app
  registration — they work out of the box; only Google Drive is BYO.

### Added

- **Content font size and font family** (Settings → App → Editor & notes):
  scale the editor and reading view from 12–24 px and pick serif, sans-serif,
  monospace or any installed font — the interface itself stays unchanged (#5).
- **Interface zoom** (80–150 %): scales the whole window via
  `Ctrl/Cmd+Plus/Minus`, `Ctrl/Cmd+0` resets (#5).
- **Export as Markdown…** in the editor menu and command palette saves a copy
  of the note anywhere; PDF export continues via *Print / Save as PDF* (#6).
- **Create templates from the command palette**: *Create new template* and
  *Save current note as template* (#6).
- **Draft recovery.** While you type, Plainva journals the unsaved buffer;
  after a crash or failed save, reopening the note offers to restore the
  draft.
- **In-vault folder pickers** for the daily-notes and template folders: a
  folder button next to each field browses the vault instead of typing the
  path.
- **Pending-transfer view** (Settings → Vault → Sync) shows what is still
  queued for the cloud, and a **Rebuild index** button covers stale
  search/backlinks.
- **Focus mode** command collapses both sidebars and restores the layout on
  the next invocation. The right sidebar now remembers its visibility per
  view (notes, databases, vault map — the map starts collapsed), and the
  vault map's filters moved into a compact popover with an active-count badge.
- **Performance metrics** (Settings → About & diagnostics): local
  median/p95 timings of index, search and typing latency with a JSON export —
  nothing leaves the device.

### Changed

- **The settings dialog is reorganized into two worlds.** The left rail now
  shows the app-wide areas (Appearance, Editor & notes, Startup & behavior,
  Updates, About & diagnostics) and the vault areas (Sync, Content &
  structure, Backup & version history, Maintenance) at once, with a dropdown
  picking the vault — no more one nav row per vault. Three settings moved to
  where they belong: auto-open last vault (startup, not appearance), vault
  statistics (per vault, not global) and rebuild index (maintenance, not
  sync). Nothing was removed and no setting changed behavior.
- **Every note write is atomic now** (temp file + fsync + rename, desktop and
  Android): a crash, full disk or network-share drop can no longer leave a
  torn or half-written note.
- **Sync got tougher**: rate-limit (429) handling with Retry-After across all
  providers, token refreshes no longer stampede (single-flight; rotated
  OneDrive/Dropbox tokens are persisted before the cycle continues), and
  first syncs download several files in parallel within a memory budget while
  writes stay strictly ordered.
- Mobile (unreleased test builds): saves go through a coordinator that
  retries failures and survives leaving the editor; OAuth sign-ins survive
  Android killing the app mid-consent; the native HTTP bridge only talks to
  configured servers; Android backups now include the local vault but never
  credentials or rebuildable indexes.

## [0.1.2] — 2026-07-10

A maintenance release shaped by daily use against real, cloud-synced vaults:
sync data-safety fixes, a more capable graph, and small editor and file-tree
conveniences. No format changes; existing vaults and `.base` files are untouched.

### Added

- **Graph gestures and pin mode.** Pan with the middle mouse button or
  Ctrl/Cmd-drag (even over a node). On the vault map an empty-space drag draws a
  selection lasso, and dragging a selected node moves the whole selection. A pin
  needle in all three graph views toggles whether moved positions are remembered
  (on, the default) or the force layout takes over again (off).
- **Context-graph suggestions link the matching passage inline**, with a preview
  of the exact text that will be linked — instead of always appending the link
  at the end of the note.
- **"Reveal in file tree"** in the editor's ⋮ menu.
- **One-click "collapse / expand all folders"** toggle in the sidebar.
- **"Forget app data"** when removing a vault from the splash screen — clears the
  per-vault index, settings and stored sync credentials (your files stay).

### Fixed

- **No more spurious `.CONFLICT` files** from a race between autosave and the
  sync push.
- **In-app folder deletions now reach the cloud**, with a second confirmation
  when a deletion would remove a large share of your files.
- **Abandoning a browser OAuth login no longer freezes the app** (Google Drive,
  OneDrive, Dropbox); reconnecting works immediately afterward.
- **The context graph remembers moved node positions**, and the `.base` graph
  view no longer jumps when you drag a node.
- **Manually typed `[[links]]` update the graph and backlinks immediately** (no
  restart), and picking a link suggestion no longer inserts a doubled `]]`.
- **The first titlebar tab now lines up with the document surface.**

### Changed

- **Internal groundwork for the mobile app** — shared UI primitives, i18n,
  design tokens/themes and platform-neutral settings/secrets interfaces moved
  into a new `@plainva/ui` package. No change to desktop behavior.

## [0.1.1] — 2026-07-09

A follow-up release focused on sync data-safety and performance, from running
Plainva against real, cloud-synced vaults. No format changes; existing vaults
and `.base` files are untouched.

### Fixed

- **Sync no longer overwrites a newer remote file without a conflict copy.** A
  pending local write no longer short-circuits reconciliation; genuine conflicts
  are kept as `.CONFLICT`, and when a note is open in the editor the draft is
  saved as `.CONFLICT` while the newer external version is loaded.
- **`.plainva/` and `.CONFLICT` paths are never pulled** — protects the local
  index database from corruption when the same folder is also mirrored by a
  cloud desktop client.
- **The file tree updates after the first sync without a restart** — pull
  notifications are now chunked and loss-proof, and externally deleted folders
  are detected.
- **Copy in live preview yields plain text** (Markdown markers are stripped);
  the source view still copies raw.
- **Option colors are selectable again** — the column editor is seeded with the
  values already in use.

### Added

- **Mass-deletion guard** — if a sync would remove more than a small share of
  your synced files, Plainva pauses all remote deletions and asks you to confirm
  before anything is deleted in the cloud (writes and renames keep flowing).
- **Kanban column color mode** — tint the whole column with the status color, or
  keep just the chip (per view).
- **"Create missing index.md in all folders"** button, plus much faster bulk OKF
  conversion.
- **Live sync progress** ("Sync x/y") in the status bar and a one-time
  first-connect notice for large vaults.

### Performance

- **Incremental delta pull** for Google Drive, OneDrive and Dropbox — far fewer
  full listings per sync cycle.
- **Faster saves on network drives** — the index database now lives in app-data,
  and OKF conversion runs concurrently.
- **No app-wide re-render or file-tree rebuild on plain prose edits**, a
  parallelized startup directory walk, and a more robust index-database
  migration.

## [0.1.0] — Initial public release

Released 2026-07-08.

The first public build of Plainva — a local-first Markdown vault editor for
Windows, macOS and Linux. It opens existing Obsidian vaults without migration,
and every file it writes stays readable in any text editor.

> **Beta, pre-1.0.** Keep backups of irreplaceable vaults. Plainva also creates
> local per-file snapshots and daily ZIP backups by default.

### Added

- **Markdown editor** — live preview (Obsidian- or Notion-style syntax display),
  slash menu, tables with inline cell editing, callouts, wiki links with fuzzy
  autocomplete, block drag handles, math (KaTeX), Mermaid diagrams, footnotes,
  emoji via `/emoji` and `:name`, clickable task checkboxes in read mode, and
  print / PDF export.
- **Databases over plain notes (`.base`)** — table, list, card, board, gallery,
  calendar, timeline and graph views over your notes' frontmatter, including
  relations with computed reverse columns and per-view filters. The data is your
  notes; the `.base` format stays Obsidian-compatible.
- **Graph** — a context graph beside every note, a semantic-zoom vault map with
  cleanup tools (orphans, broken links, unlinked mentions) and time travel.
- **Sync through your own storage** — WebDAV/Nextcloud, S3-compatible object
  storage (R2, MinIO, B2, …), Google Drive, OneDrive and Dropbox. Offline queue,
  3-way merge, a visual conflict resolver; credentials live in the OS keychain
  and nothing ever leaves your chosen storage.
- **Versioning and backups** — every write is snapshotted locally; browse, diff
  and restore any version, recover deleted files, and daily ZIP backups with
  retention.
- **Search and performance** — SQLite/FTS5 full-text search as you type with
  operators, incremental indexing, tuned for large vaults.
- **Made yours** — 10 UI languages, 13+ themes, in-app signed auto-updates with
  an opt-out, no telemetry and no account.

### Security

- Content-Security-Policy enforced; the asset protocol is disabled (images load
  as blob URLs with a traversal guard).
- No telemetry, no mandatory cloud; see [`SECURITY.md`](SECURITY.md).

[Unreleased]: https://github.com/plainva/plainva/compare/v0.8.0...HEAD
[0.8.0]: https://github.com/plainva/plainva/compare/v0.7.0...v0.8.0
[0.1.1]: https://github.com/plainva/plainva/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/plainva/plainva/releases/tag/v0.1.0
