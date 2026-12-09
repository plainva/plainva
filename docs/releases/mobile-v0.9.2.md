# Plainva Mobile 0.9.2 — Today as one stream of the day

Plainva 0.9.2 shows Today as one stream of the day on the desktop and the phone, tells you in an AI conversation whether a failed request reached the provider, and lets the assistant read of a mail only what you see. On the phone, Plainva's actions over a selection now dock at the bottom.

## Today

- **One stream of the day:** **Today** shows the day's events, tasks with a time and journal entries in one stream, in the order they happen, with all-day events at the top. What is over steps back. On today a red dot with the time marks the place of now, and a long past (more than twelve lines) folds away behind **Show … earlier entries**.
- **Phone:** the selected day's **Daily note** stands at the top, below it **The day** as the same stream, then **No set time**, the notes **Edited on this day** and **Journal: all days**. The strip at the top runs two weeks back and two weeks ahead.

## Plainva AI (beta)

- **Failed requests:** when nothing left your device (no connection, no key, a check on the device), the notice says so and your question is back in the field. Any other failure may have reached the provider: **Send again** sends the same request once more, and **Leave out the image** sends it without the picture.
- **Broader questions:** the assistant can read up to ten notes in one call, so a question across the vault gets its answer before the run reaches its limit. A step reading them shows as **Reading several notes**. A model for which you entered a **Context window** in the AI settings reads one note per call, as before.
- **At the limit of a run:** a run that reaches its limit now answers from what it has read with every provider (in 0.9.1 a model offered tools again could end without an answer), and the notice under it says whether an answer came.
- **Mail:** the assistant reads of a mail only what the reader shows on screen. Words that other boxes cover or cut off, or that stand in a different order than on screen (in right-to-left text, for example), are left out, in the HTML part, the plain-text part, the subject, names and file names. Where the check cannot finish, the assistant reads nothing of what is left unchecked, and says so.

## Phone

- **Selection:** over a selection nothing of Plainva floats any more; the system's own menu stands there. In reading view, Plainva's actions (Copy, Select all, Comment, Edit, Suggest, AI) dock at the bottom and keep the selection in view. While editing, the docked toolbar also carries Inline code, Highlight, Link and the AI while something is selected.
- **Selection bar in one row:** in reading view the docked actions stand in one row, each as its symbol with a short word below.
- **Bookmarks on Home:** the chips have no X any more, so a tap no longer removes one by mistake. A long press opens the same sheet as in the bookmark list, with **Remove bookmark**.

## Journal

- **Daily note:** the daily note has a sign of its own, a calendar leaf: in the ribbon on the desktop and the navigation bar on the phone, the New menu and the command palette, the calendar's day menu and the journal, and on the phone also in the Recent and Bookmarks lists. **Today** keeps the sun.
- **Home-screen shortcut on the phone:** the shortcut that opens today's daily note is now named **Daily note** instead of **Today**, and on iPhone it shows a calendar instead of the sun.

## Faster

- **Long paragraphs:** a note with one very long paragraph (for example everything after an unclosed `---` in its first line) is read in one pass: 40,000 lines in under a second instead of about 14 seconds.

## Fixes

- **Phone, selection:** a selection in reading view no longer stays under the docked bar when the system does not report the end of a press; it moves above the bar at the latest three seconds after the last movement. Screen readers and voice control name each action by the word the bar shows.
- **Phone, bookmarks and Recent:** since 0.8.7, the bookmark list and **Recent** opened every file that is not a note as a database; adding or renaming a view there wrote database settings over the file (a picture, a PDF, a CSV file). Such files now open as what they are, and Plainva writes database settings only to `.base` files.
- **Databases, relations:** if Plainva cannot write the reverse column in the other database when you add or remove a relation, it now says so as a save error with the reason (**The database could not be saved: …**), on the desktop and the phone. Before, the desktop said nothing and the phone wrongly said the reverse relation already exists.
- **Phone, a session saved by 0.9.1:** a picture or text file that 0.9.1 had kept on the database screen comes back as a picture in the viewer or as a note; a PDF kept there is left out.
- **iPhone:** the camera permission text names both uses: photos for notes and journal entries, and scanning the QR code of an encrypted workspace.
- **Databases:** after a reload, a change from a column's footer could go to a new, empty view instead of the one shown (desktop); after deleting a view, the last remaining one is shown (phone).

## Maintenance

- Security updates in the desktop app: `serde_json` 1.0.157 (RUSTSEC-2026-0649, RUSTSEC-2026-0650), `rustix` 1.1.6 (RUSTSEC-2026-0486); moved off the yanked `async-executor` and `pin-project-lite`.
- Dependencies updated: `zip`, `rmcp` and `mail-parser` in the desktop app; Lucide icons 1.87 (a few symbols are redrawn with the same meaning) and further minor and patch versions.

## Known limitations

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
