# Backing up a vault with Git

Last reviewed: 2026-12-19

Plainva has no built-in Git. You can still back up your vault with Git yourself on your computer: a vault may be a Git repository, and Plainva leaves the `.git` folder alone. It does not appear in the file tree or in search, Plainva does not sync it, the ZIP backup leaves it out, and the assistant does not see it. Git adds to Plainva's **Backup & version history** (see [Backups & Version History](Backups_and_Versioning.md)); it does not replace it.

## Before you start

Git is installed on the computer (`git --version` in a terminal prints a version), and you know the path of your vault folder.

## In five steps

1. **Create the repository:** in a terminal, go to the vault folder and set up Git:

   ```bash
   cd "/path/to/your/vault"
   git init
   ```

2. **Add a `.gitignore`:** a file `.gitignore` in the vault folder with this content (why, see below):

   ```gitignore
   # Plainva: this device's index, version history, sync state and accounts
   .plainva/
   .plainva-tmp-*
   # Obsidian, if you also open the vault there: its trash and per-device layout
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # operating system
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **First backup:**

   ```bash
   git add -A
   git commit -m "First backup"
   ```

4. **Optionally send it to a service:** create a **private** repository with a Git service and connect it:

   ```bash
   git branch -M main
   git remote add origin <address of your repository>
   git push -u origin main
   ```

5. **Back up regularly:** `git add -A`, `git commit -m "Backup"` and, if connected, `git push`. You can do it by hand or as a scheduled task of the system (cron, launchd, Task Scheduler).

To get an old state back, `git log -- "Folder/Note.md"` lists a note's backups, and `git restore --source <commit> -- "Folder/Note.md"` writes the state from one of them back.

## Good to know

- **Git is a backup, not a sync.** Plainva does not sync through Git and makes no commits itself. On the phone, Plainva has no Git. If you use Plainva's sync, changes from the phone reach the computer and go into the next backup.
- **One repository, one computer.** Plainva's sync leaves `.git` out, so other devices get the notes without the repository. Do not bring changes from a second computer into a vault that Plainva syncs (`git pull`, `git merge`). A merge conflict writes markers such as `<<<<<<<` into the note, and the sync carries the note to every device as it is. Resolve a conflict before Plainva sees the file.
- **Restoring is a change like any other.** Plainva takes over what Git writes into the vault and syncs it. It does not keep the state before in the **Version history**, which holds only what Plainva itself wrote. So make a commit first. If a note is open with unsaved changes when Git changes it, your text stays beside it as a conflict copy (`.CONFLICT`) where it cannot be merged.
- **No second sync program on `.git`.** If another program syncs the same folder including `.git` (the Drive, OneDrive or Dropbox client of the system, say, or Syncthing), it can damage the repository. Exclude `.git` there, or keep the repository out of such a folder.
- **Git forgets nothing.** A deleted note stays in the history, and so does every attachment; large attachments make the repository large for good. What you send to a service stays there. The assistant's privacy rules (`cloud: deny`) do not apply to Git.
- **`.agent/` stays in.** The assistant's rules, skills and memory belong to the vault, and Plainva's sync carries them too. Plainva follows a file there that is new or changed on a device only once you have approved it on that device. If the memory should not go to a service, add `.agent/` to the `.gitignore`; then the rules do not travel either.
- **Comments without a workspace** live under `.plainva/sync/` and are not backed up with the `.gitignore` above. To back them up too, replace the line `.plainva/` with these four:

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  Leave the rest of `.plainva/sync/` out: it also holds your accounts and, encrypted, passwords.
