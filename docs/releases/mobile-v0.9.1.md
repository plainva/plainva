# Plainva Mobile 0.9.1 — a faster start

Plainva 0.9.1 starts with about half as much code, finds tasks in large vaults faster, and syncs over WebDAV with fewer full listings. It also closes two of the known limitations of 0.9.0: closing or switching a vault no longer hangs on a stuck save or sync, and a keychain dialog on the desktop no longer holds every window.

## Faster

- **A smaller start, both shells:** Plainva loads about half as much code at start as 0.9.0 (desktop 7.8 → 3.9 MB, phone 7.9 → 4.1 MB); everything else loads when you first need it. A part that fails or takes too long to load says so in its own area, and nothing you write waits for it.
- **Tasks in large vaults:** the tasks view, reminders, widgets and task queries read your tasks from the index instead of reading every note again. Nothing changes in your files, and the index format stays the same.
- **Opening a large vault:** the first full read of a vault reads ahead, and the desktop reads several files in one call.

## Sync

- **WebDAV with fewer full listings:** with a server that marks every change below its folders, Plainva asks only for the vault folder's tag between two full listings, which saves data. Anything to write still starts from a full listing. A server that contradicts itself once turns the shortcut off for good; a server without these marks is listed in full as before. It does not apply to a sync interval of one minute or longer, nor to vaults with the old sync encryption by passphrase.
- Settings, accounts and comments written on this device go out with the next cycle on the WebDAV shortcut too.
- A full WebDAV listing asks only for the three properties the sync reads.

## Phone

- The vault name at the top of **Notes** opens the vault list.
- **Note details** shows the note's word count beside its title (text only, without properties).

## Dates and times

- Dates and times appear in the app's language and in one style across calendar, tasks, notices and lists; mail and the AI conversation follow later.
- A due date in another year shows the full year (`09.11.2027`, not `09.11.27`).
- Times in notices and lists drop the seconds (logs keep them).
- In Japanese, the 12-hour clock counts from 0 (`午前0:05`).

## Fixes

- **Closing, switching and reloading a vault** wait within one deadline. If a save or a sync does not answer (on a network drive, for example), Plainva gives up on it, ends that vault cleanly and opens the next one, instead of hanging until you quit the app. Owed changes stay queued.
- **Phone, steps on a vault** (decommission, lift, sign-in steps) hold the vault's sync for their whole length; an interrupted step is offered again and says what it left.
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

## Maintenance

- Dependencies updated: 22 minor and patch versions, among them Capacitor 8.6.3, DOMPurify 3.5.0, several CodeMirror packages and Vite.

## Known limitations

- The AI is experimental. Encrypted workspaces stay experimental until an independent review. The AI texts in eight languages are translations that no native speaker has read yet.
- **WebDAV:** a password typed anew for an existing account can take up to a minute longer to reach your other devices while the shortcut is active.
- **Locking an encrypted workspace** applies to Plainva's MCP server. The assistant and routines keep working while the vault is open.
- **Mail and the AI:** words that are invisible only because other boxes cover them or cut them off can still reach the AI when it reads a mail.
- **Passwords between devices:** the three cases named in 0.9.0 still apply (a change right before or after a device's secure storage was cleared, an account with a different address per device, a device set back to 0.8.7).
- As in 0.9.0, an extremely large note can make the app crash on the phone.
- **Databases from Obsidian:** Plainva does not read `file.inFolder("…")` as a database's source yet (it reads `file.folder == "…"` and `file.hasTag("…")`). A database that names its folder only that way is not narrowed to it and shows every note of the vault.

These are specific corrections and improvements, not an independent security audit.
