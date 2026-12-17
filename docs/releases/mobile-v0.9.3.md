# Plainva Mobile 0.9.3 — very large notes with heavy parts as text, Today's tasks as on the desktop

Plainva 0.9.3 reads the heaviest parts of very large notes as text so that the note opens, shows the tasks under **No set time** on Today in the desktop's rows, moves **Conversations** into a **View** menu in the mail list, and reads notes with many quotes, callouts or nested lists much faster.

## Very large notes

- A note too large to read with its formatting (a table of thousands of rows, a list of tens of thousands of items, megabytes of text in one paragraph) now opens: Plainva reads its heaviest parts as plain text. Above the note, **This note is very large. Part of it is shown as text.** says so; the ⓘ beside it explains what that means, and **Go to that part** jumps to the first such part in the editor. The limit on the computer is about four times the phone's.
- In those parts only the formatting is missing. Search finds the text, its links appear in backlinks and the graph, its tags and tasks are found, and renaming a note rewrites its links there too. Where Plainva cannot read a part even piece by piece, the notice says **Part of this note is shown as text, and its links are not read.**, and renaming a note says when it leaves links there.
- **About & diagnostics** has **Measure memory**: it reads generated notes of growing size and puts the largest this device could read into the diagnostics export, without the content of any note.

## Today

- **Phone:** the tasks under **No set time** now stand in the desktop's rows: the box, the title and, only for what is late, **since** with its date, which opens the date sheet. A task you tick there leaves the list, as on the desktop; the tasks view's **Done** list keeps it and takes it back. The fold of what was finished on the day and the row leading to the tasks view are gone from Today on the phone.

## Mail

- **Conversations** moves into a **View** menu at the head of the message list, on the desktop and the phone (on the phone: **View** at the top right, a sheet with a switch). Where your choice is kept does not change.
- Switching **Conversations** clears the selection, as switching to all inboxes does on the desktop.
- **Phone:** at narrow widths the mailbox line no longer runs over the filters: the account gives way first, then the folder's name shortens; the count stays whole.

## Faster

- Notes with many quotes, callouts, nested lists or journal days are read much faster: a note of 8,000 callouts in about 0.6 s instead of 10.5 s, a nested list of 10,000 items in about 0.4 s instead of 2.3 s (measured on a computer).

## Fixes

- **Databases:** a database setting meant for a file that is not a `.base` is refused with a message in the app's language (**This file is not a database (.base). Plainva writes no database settings into it; the file stays unchanged.**); before, the message was in English.
- **Databases, relations:** if only the reverse column in the other database cannot be updated, the message now says your own column is saved and names the other database and the reason (**The column is saved; its reverse column in “…” could not be updated: …**). Before, it said the database could not be saved.
- **Phone, sheets:** a sheet closed with the keyboard gives the focus back to where it was, never to a field that opens the keyboard.

## Maintenance

- Dependencies updated: `rmcp`, `sha2`, `rustls` 0.23.49, `tokio`, `mail-parser` and `serde` 1.0.230 in the desktop app; Lucide icons 1.91 and further minor and patch versions; development and test tools updated as well.

## Known limitations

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
