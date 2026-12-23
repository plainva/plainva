# Plainva Mobile 0.9.4 — the AI conversation as cards, tables in quotes and lists

Plainva 0.9.4 shows every answer of the AI conversation as a card, draws tables in quotes, callouts and list items in **Live Preview**, syncs, fetches calendars and opens the mail list faster, and lets the conversation answer within a model's **Context window** instead of stopping.

## Plainva AI (beta)

- **The conversation as cards:** every answer is a card. Its head names **Plainva AI**, the profile and the time; one line above the text sums up what the assistant did ("3 notes read · 1 search") and opens into the list of steps; its foot carries the sources as chips (up to five, then **+N**) and **Copy**, **Keep as a note** and **More actions**. **Copy code** sits on a code block, **Copy table as Markdown** below a table. Provider and cost are under **Details**. After **Send again**, the new answer stands below its own card.
- **Answers within the context window:** if you stated a **Context window** for a model, the conversation answers from what fits instead of stopping, and says under the answer when it rests on only part of what was read.
- **Send again where you asked:** if the first answer to a mention of the AI in a comment thread, or to an action on a selection, failed, **Send again** now answers there: in the same thread, or as a round of suggestions on the note. It does so only where the place is provably the same (the thread open and unchanged); otherwise the answer stays in the conversation and a line below it says why. The notice of such a failure says **You can send it again in the AI conversation.** with **Open**.
- **Send again checks your settings again:** before a failed question goes out again, **Send again** checks it against your settings as they are now: the rules of every note it carries (for example a `cloud: deny` set in the meantime), the sources you have set to be redacted in this conversation since (also in another window), and the property that counts as the mood. If something changed or cannot be checked, nothing is sent, and it says why.

## Editor

- **Tables in quotes, callouts and list items:** **Live Preview** now draws a table inside a quote, a callout or a list item as a table, and you edit it there like any other table. Its menu and the cell field write it in its place; lines you did not change stay byte for byte as they were.
- **An open cell keeps what you type:** if the table under an open cell is redrawn by a change from elsewhere (sync, another program, a comment, another window), what you typed is kept. Where Plainva cannot tell for certain where it belongs, it writes nothing and keeps the text in a notice.

## Sync, calendar and mail

- **Sync:** the phone now fetches four files at once, as the desktop does. Google Drive reads up to eight folders at once during a full sync, in the same order as before. After the first sync, no files are left waiting to upload that have nothing to send. WebDAV creates a missing folder before the first upload instead of waiting for an error. When a service slows things down, all requests of the same account wait together instead of the sync giving up after three failures; a 503 holds the account only when the service asks for it (`Retry-After`, or S3's `SlowDown`).
- **Calendar:** Google calendars load their recurring events in one go instead of one request per series. When Google or Microsoft slows things down, a refresh waits at most 30 seconds per account instead of hanging for minutes.
- **Mail:** the mail list shows at once what the device already has, then reads on. An IMAP page now comes in one request instead of going over all numbers of the folder. Requests to one Microsoft mailbox go out at most four at a time. The open list reads again when the app comes back to the front on the phone, and on the desktop when the window comes back from the tray or after being minimised. Reading a folder again, also with **Refresh now**, keeps the rows **Load more** added (up to 500) and your place in the list, and **Load more** shows no mail twice. A removed mailbox takes its remembered folder along.
- **Sign in again** turns up wrongly less often, for every kind of account: a stored sign-in that cannot be read is named as such instead of counting as refused. For calendar, task and mail accounts, old failures kept from before the computer slept no longer count, an account whose sign-in was refused is no longer asked again on every refresh but only after an hour, six hours and a day (or when you ask), and the verdict is now kept with the error instead of being read again from its text. A manual refresh that comes during a running fetch is no longer lost.
- **Sync with files switched off:** a vault that syncs only its settings no longer asks the server again at every sync interval after a refused sign-in (at the default 15 seconds, a wrong password came to 5 760 sign-ins a day). It asks again after an hour, six hours and a day, or when you ask; after any other failure it waits a pause that grows up to five minutes. The plan starts anew each time the vault is opened.

## Fixes

- **Calendar events:** a deleted or changed event no longer comes back from a late list of the provider, one you created never stands twice, and a changed series no longer jumps back with Google and Microsoft; the same holds for tasks (issue #119). CalDAV calendars (iCloud, Nextcloud): deleting or changing a single event of a series with a time zone now affects exactly that event.
- **CalDAV calendars:** calendar events whose repeat rule or time zone would take endless work to compute no longer freeze CalDAV sync: they are shortened or skipped.
- **Tasks:** a task whose note you deleted in Plainva, with the deletion confirmed, is now also deleted at the provider when Plainva was closed, or the account could not be reached, right after the undo window: the deletion is kept on the device for up to 30 days and goes out as soon as the account answers. If the note is back by then, or the task was changed at the provider, nothing is deleted.
- **Mail:** replies go to the address a message names under Reply-To, otherwise to the sender as before, also when the sender or Reply-To field is written in an unusual way. Both shells and the desktop's sending part now read an address field the same way; a recipient field with a line break is refused. A message without a visible sender is called **Unknown sender**, also for the assistant, and a rule on the sender no longer applies to it. A header the desktop cannot read (`undisclosed-recipients:;`) stands as written instead of empty, as on the phone. On the phone a reply keeps the sender's name.
- **Journal in very large daily notes:** the journal now also writes under headings with a wiki link where it refused before. Reading very large notes with many footnotes is corrected.
- **Folder pickers:** on the desktop the folder picker of the settings takes the folder you chose instead of quietly taking the vault's root. On the phone the attachment picker keeps its rows with their folder, and a list that fails says so. A list of your own vault or device folders that cannot be read says **This folder can't be read.**, on the desktop and the phone. On the phone, **Change cloud folder** lists the folders of a OneDrive account behind the shared Microsoft sign-in again; before, that list could not be read.

## Security

- A damaged stored sign-in entry could put an excerpt of its content into an error message and the diagnostics log. Such an error now carries a fixed text, on the desktop and the phone. Error texts already stored in the vault's index are cleaned up when a vault opens; a stored status of an encrypted workspace is shown cut and is cleaned the next time it is saved. The same holds for the error screen at start-up, whose **Copy details** no longer takes such an excerpt along.
- **Mail:** a message could be written so that Plainva showed a different sender than the one the mail server had checked, or sent a reply to a different address than other mail programs would; the phone and the desktop could also read the same message differently. Both now read mail headers by one rule, and where the sender is not certain, Plainva shows **Unknown sender**. A message fetched before the update keeps the sender it showed until its folder or the message has been opened once with a connection; the assistant reads a stored message from its copy and sees the old sender until the message has been opened in the reader with a connection or is no longer among the 200 most recently stored.
- **Mail:** when a mail server renumbers a folder, an action on a selected, searched or open message can no longer reach a different message that now has the same number.

## User guide

- New page **Backing up a vault with Git**, in all ten languages, with links from backups, automation and comments.
- Tables in quotes, callouts and list items; where the actions of a reminder appear on the iPhone and on Android.

## Maintenance

- Dependencies updated in the desktop app: `rmcp` 3.15.0 (Plainva's MCP server now refuses a tool call whose `arguments` is `null` as invalid parameters, `-32602`; a client leaves the field out or sends `{}`), `trash` 5.4.2, `mail-parser` 1.0.5, `mail-builder` 2.0.2 (long subjects are now folded between words) and `objc2` 0.6.5 (fixes a crash known from other Tauri apps; Plainva's print path did not use the affected pattern). The CI again stops at security advisories for shipped packages.
- `es-toolkit` 1.53.1, a package the diagram renderer Mermaid brings along: closes a security advisory for its `template` function (GHSA-mc5p-3gj7-h877). Mermaid's build does not import that function.

## Known limitations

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
