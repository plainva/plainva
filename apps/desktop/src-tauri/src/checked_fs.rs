//! Checked filesystem access shared by vault adapters and recovery journals.
//! Only NotFound means absence; directory iterator and metadata errors survive.
//!
//! Every access to vault content goes through the registered, canonical root
//! (`registered_path`; `\\?\` on Windows), never through an absolute path the
//! web view built. Windows reads a path that is not verbatim by its own rules:
//! a name that ends in a dot or a space loses them, so `a.md.` names its
//! neighbour `a.md` — a read, a write, a rename or a removal reached the other
//! file (proof on windows-latest). The verbatim path names exactly
//! the item the vault holds.

use std::fs::{self, DirEntry, Metadata};
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::atomic_write::{validate_rel_path, WriteRoots};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckedDirEntry {
    name: String,
    is_file: bool,
    is_directory: bool,
    is_symlink: bool,
    /// A directory snapshot carries regular-file metadata in the same IPC.
    /// Links stay unresolved here; the walker applies its identity/cycle guard.
    metadata: Option<EntryMetadata>,
    /// Set when THIS entry could not be inspected (a name that is not UTF-8,
    /// a failing file type or metadata call). The walker protects exactly this
    /// entry; the rest of the listing stays trustworthy (issue #110, E8). It
    /// used to fail the whole directory, and the index then refused every
    /// deletion under it — one odd name kept every moved file in the tree.
    #[serde(skip_serializing_if = "Option::is_none")]
    unreadable: Option<String>,
}

fn unreadable_entry(name: String, reason: String) -> CheckedDirEntry {
    CheckedDirEntry {
        name,
        is_file: false,
        is_directory: false,
        is_symlink: false,
        metadata: None,
        unreadable: Some(reason),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryMetadata {
    size: u64,
    mtime: Option<i64>,
    ctime: Option<i64>,
}

/// Milliseconds since 1970, negative before it (the fs plugin gave a time before 1970 as its distance from 1970,
/// a date after it; a `None` here would have read as "now").
fn timestamp_ms(value: io::Result<std::time::SystemTime>) -> Option<i64> {
    match value.ok()?.duration_since(std::time::UNIX_EPOCH) {
        Ok(after) => after.as_millis().try_into().ok(),
        Err(before) => i64::try_from(before.duration().as_millis()).ok().map(|ms| -ms),
    }
}

pub(crate) fn registered_path(roots: &WriteRoots, root_id: &str, relative: &str) -> Result<PathBuf, String> {
    let root = roots
        .0
        .lock()
        .map_err(|_| "read root registry unavailable".to_string())?
        .get(root_id)
        .cloned()
        .ok_or_else(|| "unknown read root".to_string())?;
    if relative.is_empty() {
        return Ok(root);
    }
    // Like the existing reader, this follows mounted folders within the vault.
    // The caller cannot spell an absolute path or escape with a parent segment.
    Ok(root.join(validate_rel_path(relative)?))
}

fn exists_result(result: io::Result<Metadata>) -> Result<bool, String> {
    match result {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("cannot inspect path: {error}")),
    }
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("cannot read text file: {error}")),
    }
}

/// An iterator error carries no name, so nothing narrower than the whole
/// directory can be protected: it still fails the listing. Everything that
/// fails for ONE named entry is reported on that entry instead.
fn collect_entries(
    entries: impl Iterator<Item = io::Result<DirEntry>>,
) -> Result<Vec<CheckedDirEntry>, String> {
    entries
        .map(|entry| {
            let entry = entry.map_err(|error| format!("cannot read directory entry: {error}"))?;
            Ok(inspect_entry(entry.file_name(), entry.file_type(), || entry.metadata()))
        })
        .collect()
}

fn inspect_entry(
    raw_name: std::ffi::OsString,
    kind: io::Result<fs::FileType>,
    metadata: impl FnOnce() -> io::Result<Metadata>,
) -> CheckedDirEntry {
    let name = match raw_name.into_string() {
        Ok(name) => name,
        Err(raw) => {
            return unreadable_entry(raw.to_string_lossy().into_owned(), "directory entry has an invalid filename".into())
        }
    };
    let kind = match kind {
        Ok(kind) => kind,
        Err(error) => return unreadable_entry(name, format!("cannot inspect directory entry: {error}")),
    };
    let metadata = if kind.is_file() {
        match metadata() {
            Ok(value) => Some(EntryMetadata {
                size: value.len(),
                mtime: timestamp_ms(value.modified()),
                ctime: timestamp_ms(value.created()),
            }),
            Err(error) => return unreadable_entry(name, format!("cannot inspect file metadata: {error}")),
        }
    } else {
        None
    };
    CheckedDirEntry {
        name,
        is_file: kind.is_file(),
        is_directory: kind.is_dir(),
        is_symlink: kind.is_symlink(),
        metadata,
        unreadable: None,
    }
}

fn read_directory(path: &Path) -> Result<Option<Vec<CheckedDirEntry>>, String> {
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("cannot read directory: {error}")),
    };
    collect_entries(entries).map(Some)
}

/// Tauri runs a synchronous command on the main thread, where a slow disk (a network share, a cloud placeholder)
/// would hold every window; every command here that touches the disk is `async` and does its work in the blocking
/// pool (held by `every_command_that_touches_the_disk_runs_off_the_main_thread`).
async fn off_the_main_thread<T: Send + 'static>(
    what: &str,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| format!("{what} failed: {error}"))?
}

#[tauri::command]
pub async fn checked_path_exists(
    root_id: String,
    rel_path: String,
    state: tauri::State<'_, WriteRoots>,
) -> Result<bool, String> {
    let path = registered_path(&state, &root_id, &rel_path)?;
    off_the_main_thread("exists", move || exists_result(fs::metadata(&path))).await
}

#[tauri::command]
pub async fn checked_read_text_file(
    root_id: String,
    rel_path: String,
    state: tauri::State<'_, WriteRoots>,
) -> Result<Option<String>, String> {
    let path = registered_path(&state, &root_id, &rel_path)?;
    off_the_main_thread("text read", move || read_text(&path)).await
}

#[tauri::command]
pub async fn checked_read_dir(
    root_id: String,
    rel_path: String,
    state: tauri::State<'_, WriteRoots>,
) -> Result<Option<Vec<CheckedDirEntry>>, String> {
    let path = registered_path(&state, &root_id, &rel_path)?;
    off_the_main_thread("directory read", move || read_directory(&path)).await
}

/// The root itself is never an item: an empty relative path is refused by every command that changes something.
fn vault_item(roots: &WriteRoots, root_id: &str, relative: &str) -> Result<PathBuf, String> {
    if relative.is_empty() {
        return Err("the vault root is not an item".into());
    }
    registered_path(roots, root_id, relative)
}

fn read_binary(path: &Path) -> Result<Vec<u8>, String> {
    fs::read(path).map_err(|error| format!("cannot read file: {error}"))
}

/// What the adapter needs of a `stat`: the fields of the fs plugin's answer it reads, in milliseconds.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckedStat {
    is_file: bool,
    is_directory: bool,
    is_symlink: bool,
    size: u64,
    mtime: Option<i64>,
    birthtime: Option<i64>,
    /// Unix only: the walk's identity guard (dev + ino). None on Windows, as in the fs plugin.
    dev: Option<u64>,
    ino: Option<u64>,
}

/// Follows a link, like the fs plugin's `stat`.
fn stat_of(path: &Path) -> Result<CheckedStat, String> {
    let metadata = fs::metadata(path).map_err(|error| format!("cannot inspect path: {error}"))?;
    #[cfg(unix)]
    let (dev, ino) = {
        use std::os::unix::fs::MetadataExt;
        (Some(metadata.dev()), Some(metadata.ino()))
    };
    #[cfg(not(unix))]
    let (dev, ino) = (None, None);
    Ok(CheckedStat {
        is_file: metadata.is_file(),
        is_directory: metadata.is_dir(),
        is_symlink: metadata.file_type().is_symlink(),
        size: metadata.len(),
        mtime: timestamp_ms(metadata.modified()),
        birthtime: timestamp_ms(metadata.created()),
        dev,
        ino,
    })
}

fn rename_item(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to).map_err(|error| format!("cannot rename: {error}"))
}

fn make_dir(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|error| format!("cannot create folder: {error}"))
}

/// As the fs plugin's `remove` decides it: a file (or a link, on Unix) is removed as one; a folder only when
/// `recursive` says so or it is empty; a link to a folder on Windows is removed as a folder, never followed.
fn remove_item(path: &Path, recursive: bool) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| format!("cannot inspect path: {error}"))?;
    let kind = metadata.file_type();
    let result = if kind.is_file() {
        fs::remove_file(path)
    } else if recursive {
        fs::remove_dir_all(path)
    } else if kind.is_symlink() {
        #[cfg(unix)]
        {
            fs::remove_file(path)
        }
        #[cfg(not(unix))]
        {
            use std::os::windows::fs::MetadataExt;
            const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
            if metadata.file_attributes() & FILE_ATTRIBUTE_DIRECTORY != 0 {
                fs::remove_dir(path)
            } else {
                fs::remove_file(path)
            }
        }
    } else if kind.is_dir() {
        fs::remove_dir(path)
    } else {
        fs::remove_file(path)
    };
    result.map_err(|error| format!("cannot remove: {error}"))
}

/// True where the Windows Shell would take another item than `path` names. The system's trash and the opener
/// (open, reveal) go through the Shell, and the Shell reads a segment that ends in a dot or a space without them
/// even from a verbatim path: for `a.md.`, `trash` 5.4.0 moved the neighbour `a.md` into the trash and 5.4.2
/// refuses (proof on windows-latest). Every segment of the path counts, the vault's own folder and those above it
/// included. Elsewhere such a name is an ordinary one and goes to the trash like every other.
pub(crate) fn shell_reads_another_path(path: &Path) -> bool {
    cfg!(windows) && path_names_another(path)
}

/// `shell_names_another` over the named segments of a path; the drive or share prefix and the root are no names.
fn path_names_another(path: &Path) -> bool {
    path.components().any(|component| match component {
        std::path::Component::Normal(name) => shell_names_another(&name.to_string_lossy()),
        _ => false,
    })
}

/// A segment the Shell reads as another item (a separate function so every platform tests it): one that ends in a
/// dot or a space (read without them), or one whose part before the first dot is a device name (`nul`, `con`,
/// `aux.md`, `com1.txt` …: the Shell may name the device, never the file; through the canonical root the file
/// itself is read, written and removed). `aux.md` reached the file itself on windows-latest (Server 2025), but
/// older Windows, Windows 10 among them, reads it as the device in an ordinary path, and that was not run: the
/// rule takes the safe side, and such a file goes past the trash through the deletion net and is not opened.
fn shell_names_another(relative: &str) -> bool {
    relative.split(['/', '\\']).any(|segment| segment.ends_with('.') || segment.ends_with(' ') || is_device_name(segment))
}

/// Whether a segment names a device for Win32: its part before the first dot, blanks at its end cut, is one.
fn is_device_name(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or("").trim_end_matches(' ');
    let lower = stem.to_lowercase();
    if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$") {
        return true;
    }
    let mut chars = lower.chars();
    let prefix: String = chars.by_ref().take(3).collect();
    let rest: String = chars.collect();
    (prefix == "com" || prefix == "lpt") && matches!(rest.as_str(), "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "\u{b9}" | "\u{b2}" | "\u{b3}")
}

fn trash_item(path: &Path, relative: &str) -> Result<(), String> {
    if shell_reads_another_path(path) {
        // Nothing has moved; the caller's net takes over (a snapshot, then a removal through the canonical root).
        return Err(format!(
            "the system trash cannot take {relative:?} safely: a name on its path ends in a dot or a space, or names a device"
        ));
    }
    trash::delete(path).map_err(|error| error.to_string())
}

/// The bytes go back raw (`tauri::ipc::Response`), never as a JSON array of numbers.
#[tauri::command]
pub async fn checked_read_binary_file(
    root_id: String,
    rel_path: String,
    state: tauri::State<'_, WriteRoots>,
) -> Result<tauri::ipc::Response, String> {
    let path = vault_item(&state, &root_id, &rel_path)?;
    off_the_main_thread("binary read", move || read_binary(&path)).await.map(tauri::ipc::Response::new)
}

/// An empty `rel_path` is the root itself (the fs plugin's `stat` of the vault folder).
#[tauri::command]
pub async fn checked_stat(root_id: String, rel_path: String, state: tauri::State<'_, WriteRoots>) -> Result<CheckedStat, String> {
    let path = registered_path(&state, &root_id, &rel_path)?;
    off_the_main_thread("stat", move || stat_of(&path)).await
}

#[tauri::command]
pub async fn checked_rename(
    root_id: String,
    from_rel_path: String,
    to_rel_path: String,
    state: tauri::State<'_, WriteRoots>,
) -> Result<(), String> {
    let from = vault_item(&state, &root_id, &from_rel_path)?;
    let to = vault_item(&state, &root_id, &to_rel_path)?;
    off_the_main_thread("rename", move || rename_item(&from, &to)).await
}

#[tauri::command]
pub async fn checked_mkdir(root_id: String, rel_path: String, state: tauri::State<'_, WriteRoots>) -> Result<(), String> {
    let path = vault_item(&state, &root_id, &rel_path)?;
    off_the_main_thread("mkdir", move || make_dir(&path)).await
}

#[tauri::command]
pub async fn checked_remove(
    root_id: String,
    rel_path: String,
    recursive: bool,
    state: tauri::State<'_, WriteRoots>,
) -> Result<(), String> {
    let path = vault_item(&state, &root_id, &rel_path)?;
    off_the_main_thread("remove", move || remove_item(&path, recursive)).await
}

/// The system's trash for an item of the vault. Refused, with nothing moved, where it would take another item.
#[tauri::command]
pub async fn checked_move_to_trash(root_id: String, rel_path: String, state: tauri::State<'_, WriteRoots>) -> Result<(), String> {
    let path = vault_item(&state, &root_id, &rel_path)?;
    off_the_main_thread("trash", move || trash_item(&path, &rel_path)).await
}

/// Whether the Shell would reach another item than `path` names: the opener asks with the very path it is about to
/// hand the Shell (the vault's folder and the item's path in it) before it opens or reveals.
#[tauri::command]
pub fn checked_shell_reads_another_path(path: String) -> bool {
    shell_reads_another_path(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_before_1970_is_negative() {
        let before = std::time::UNIX_EPOCH - std::time::Duration::from_millis(86_400_000);
        let after = std::time::UNIX_EPOCH + std::time::Duration::from_millis(1_500);
        assert_eq!(timestamp_ms(Ok(before)), Some(-86_400_000));
        assert_eq!(timestamp_ms(Ok(after)), Some(1_500));
        assert_eq!(timestamp_ms(Err(io::Error::from(io::ErrorKind::Unsupported))), None);
    }

    #[test]
    fn a_segment_with_a_colon_is_named_as_a_data_stream() {
        use crate::atomic_write::stream_segment;
        assert_eq!(stream_segment("ab:c.md"), Some("ab:c.md"));
        assert_eq!(stream_segment("x/a.md::$DATA"), Some("a.md::$DATA"));
        assert_eq!(stream_segment("x\\b:y/c.md"), Some("b:y"));
        assert_eq!(stream_segment("notes/a.md"), None);
        assert_eq!(stream_segment("a.md."), None);
    }

    #[test]
    fn every_command_that_touches_the_disk_runs_off_the_main_thread() {
        // The one synchronous command reads a path's text and nothing on disk.
        const NO_DISK: &[&str] = &["checked_shell_reads_another_path"];
        let source = include_str!("checked_fs.rs");
        let tests_start = source.find("#[cfg(test)]").unwrap();
        let commands: Vec<&str> = source[..tests_start].split("#[tauri::command]").skip(1).collect();
        assert!(commands.len() >= 10, "{} commands", commands.len());
        for command in commands {
            let signature = command.trim_start().lines().next().unwrap();
            let name = signature.split("fn ").nth(1).unwrap().split('(').next().unwrap();
            let whole = &command[..command.find("\n}\n").unwrap_or(command.len())];
            // The code alone: a comment naming the helper proves nothing.
            let body: String = whole.lines().map(|line| line.split("//").next().unwrap_or("")).collect::<Vec<_>>().join("\n");
            if NO_DISK.contains(&name) {
                assert!(signature.starts_with("pub fn "), "{name}");
                assert!(!body.contains("fs::") && !body.contains("trash::"), "{name} touches the disk");
            } else {
                assert!(signature.starts_with("pub async fn "), "{name} is synchronous and touches the disk");
                assert!(body.contains("off_the_main_thread(\"") && body.contains("\", move ||"), "{name} does its work on the calling thread");
                // Outside the closure it handed on, a command only resolves the path: no file system call of its own.
                let before = &body[..body.find("off_the_main_thread(").unwrap()];
                assert!(!before.contains("fs::") && !before.contains("trash::"), "{name} touches the disk before the pool");
            }
        }
    }

    #[test]
    fn only_not_found_is_absence() {
        assert!(!exists_result(Err(io::Error::from(io::ErrorKind::NotFound))).unwrap());
        for kind in [
            io::ErrorKind::PermissionDenied,
            io::ErrorKind::Interrupted,
            io::ErrorKind::Other,
        ] {
            assert!(exists_result(Err(io::Error::from(kind))).is_err());
        }
    }

    #[test]
    fn complete_files_and_missing_entries_remain_distinguishable() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("Note.md");
        fs::write(&note, "The whole note.\n").unwrap();
        assert!(exists_result(fs::metadata(&note)).unwrap());
        assert_eq!(
            read_text(&note).unwrap().as_deref(),
            Some("The whole note.\n")
        );
        assert_eq!(read_text(&dir.path().join("missing.md")).unwrap(), None);
        assert!(read_directory(&dir.path().join("missing"))
            .unwrap()
            .is_none());
        let entries = read_directory(dir.path()).unwrap().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "Note.md");
        assert!(entries[0].is_file);
        let metadata = entries[0].metadata.as_ref().unwrap();
        assert_eq!(metadata.size, "The whole note.\n".len() as u64);
        assert_eq!(metadata.mtime, timestamp_ms(fs::metadata(&note).unwrap().modified()));
        assert!(read_directory(&note).is_err());
        assert!(read_text(dir.path()).is_err());
    }

    #[test]
    fn a_failed_iterator_entry_cannot_turn_into_a_partial_listing() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("visible.md"), "kept").unwrap();
        let entry = fs::read_dir(dir.path()).unwrap().next().unwrap().unwrap();
        let broken = vec![
            Ok(entry),
            Err(io::Error::from(io::ErrorKind::PermissionDenied)),
        ];
        assert!(collect_entries(broken.into_iter()).is_err());
    }

    #[test]
    fn one_uninspectable_entry_is_reported_on_that_entry_only() {
        // Issue #110: one entry the walker cannot inspect used to fail the whole
        // directory, and the index then kept every row under it forever.
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("visible.md"), "kept").unwrap();
        let file_type = fs::metadata(dir.path().join("visible.md")).unwrap().file_type();

        let broken_type = inspect_entry("odd.md".into(), Err(io::Error::from(io::ErrorKind::PermissionDenied)), || {
            fs::metadata(dir.path().join("visible.md"))
        });
        assert_eq!(broken_type.name, "odd.md");
        assert!(broken_type.unreadable.is_some());
        assert!(!broken_type.is_file && !broken_type.is_directory && !broken_type.is_symlink);

        let broken_metadata = inspect_entry("odd.md".into(), Ok(file_type), || {
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        });
        assert!(broken_metadata.unreadable.is_some());

        let fine = inspect_entry("visible.md".into(), Ok(file_type), || fs::metadata(dir.path().join("visible.md")));
        assert!(fine.unreadable.is_none());
        assert!(fine.is_file);
        assert_eq!(fine.metadata.as_ref().unwrap().size, 4);
    }

    #[cfg(unix)]
    #[test]
    fn a_name_that_is_not_utf8_is_reported_not_fatal() {
        use std::os::unix::ffi::OsStringExt;
        let raw = std::ffi::OsString::from_vec(vec![b'n', 0xff, b'.', b'm', b'd']);
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.md"), "x").unwrap();
        let file_type = fs::metadata(dir.path().join("a.md")).unwrap().file_type();
        let entry = inspect_entry(raw, Ok(file_type), || fs::metadata(dir.path().join("a.md")));
        assert!(entry.unreadable.is_some());
        assert!(entry.name.starts_with('n'));
    }

    #[test]
    fn a_healthy_listing_carries_no_unreadable_marker_on_the_wire() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("Note.md"), "x").unwrap();
        let entries = read_directory(dir.path()).unwrap().unwrap();
        let json = serde_json::to_string(&entries).unwrap();
        assert!(!json.contains("unreadable"), "{json}");
    }

    #[test]
    fn invalid_text_is_an_error_not_a_missing_journal() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("journal.json");
        fs::write(&file, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_text(&file).is_err());
    }

    #[test]
    fn readers_stay_within_the_registered_lexical_root() {
        let dir = tempfile::tempdir().unwrap();
        let roots = WriteRoots::default();
        roots
            .0
            .lock()
            .unwrap()
            .insert("vault".into(), dir.path().to_path_buf());
        assert_eq!(registered_path(&roots, "vault", "").unwrap(), dir.path());
        assert!(registered_path(&roots, "unknown", "note.md").is_err());
        assert!(registered_path(&roots, "vault", "../outside.md").is_err());
        assert!(registered_path(&roots, "vault", "/outside.md").is_err());
    }

    fn roots_at(dir: &Path) -> WriteRoots {
        let roots = WriteRoots::default();
        roots.0.lock().unwrap().insert("vault".into(), fs::canonicalize(dir).unwrap());
        roots
    }

    #[test]
    fn the_shell_rule_holds_trailing_dots_spaces_and_device_names_only_on_windows() {
        let named = |rel: &str| shell_reads_another_path(&Path::new("/vault").join(rel));
        for rel in ["a.md.", "a.md ", "P /a.md", "P./a.md", "Folder/Sub./x.md", "x\\y ."] {
            assert!(shell_names_another(rel), "{rel:?}");
            // On Linux and macOS such a name is an ordinary one: it still goes to the trash.
            assert_eq!(named(rel), cfg!(windows), "{rel:?}");
        }
        for rel in ["nul", "AUX", "Con", "com1", "LPT9", "com\u{b9}", "conin$", "Folder/nul/x.md"] {
            assert!(shell_names_another(rel), "{rel:?}");
            assert_eq!(named(rel), cfg!(windows), "{rel:?}");
        }
        for rel in ["a.md", ".hidden", "P/a.md", ".plainva/backups/a.md", "a. b.md", "x.y/z", "com10", "com", "lpt", "console", "auxiliary", "aux_notes.md", "nullable.md"] {
            assert!(!shell_names_another(rel), "{rel:?}");
            assert!(!named(rel), "{rel:?}");
        }
    }

    /// A device name with an extension, or with blanks before the dot: the safe side, since older Windows reads it
    /// as the device in an ordinary path (Windows 10 was not run).
    #[test]
    fn a_device_name_with_an_extension_counts_as_the_device() {
        for rel in ["aux.md", "nul.md", "NUL.txt", "con.tar.gz", "com1.md", "lpt9.png", "conout$.log", "aux .md", "Notes/prn.md/x.md"] {
            assert!(shell_names_another(rel), "{rel:?}");
            assert_eq!(shell_reads_another_path(&Path::new("/vault").join(rel)), cfg!(windows), "{rel:?}");
        }
    }

    /// The vault's own folder, and every one above it, counts as well as the path in the vault.
    #[test]
    fn a_name_above_the_vault_counts_too() {
        for root in ["/home/u/Notes.", "/home/u/Notes ", "/srv/aux/vault", "/data/Archive./vault"] {
            assert!(path_names_another(&Path::new(root).join("a.md")), "{root:?}");
            assert_eq!(shell_reads_another_path(&Path::new(root).join("a.md")), cfg!(windows), "{root:?}");
        }
        assert!(!path_names_another(Path::new("/home/u/Notes/a.md")));
        #[cfg(windows)]
        {
            // The drive and a verbatim or share prefix are no names.
            for path in [r"\\?\C:\Users\u\Notes\a.md", r"C:\Notes\a.md", r"\\server\share\Notes\a.md"] {
                assert!(!path_names_another(Path::new(path)), "{path:?}");
            }
            assert!(path_names_another(Path::new(r"\\?\C:\Users\u\Notes.\a.md")));
        }
    }

    #[test]
    fn the_root_itself_is_no_item_to_change() {
        let dir = tempfile::tempdir().unwrap();
        let roots = roots_at(dir.path());
        assert!(vault_item(&roots, "vault", "").is_err());
        assert!(vault_item(&roots, "vault", "../x").is_err());
        assert!(vault_item(&roots, "unknown", "x").is_err());
        assert_eq!(vault_item(&roots, "vault", "a/b.md").unwrap(), fs::canonicalize(dir.path()).unwrap().join("a").join("b.md"));
    }

    #[test]
    fn the_commands_do_what_the_fs_plugin_did() {
        let dir = tempfile::tempdir().unwrap();
        let roots = roots_at(dir.path());
        let at = |rel: &str| vault_item(&roots, "vault", rel).unwrap();
        fs::write(dir.path().join("note.md"), [0u8, 1, 2, 255]).unwrap();
        assert_eq!(read_binary(&at("note.md")).unwrap(), vec![0u8, 1, 2, 255]);
        assert!(read_binary(&at("missing.md")).is_err());
        let info = stat_of(&at("note.md")).unwrap();
        assert!(info.is_file && !info.is_directory && !info.is_symlink);
        assert_eq!(info.size, 4);
        assert_eq!(info.mtime, timestamp_ms(fs::metadata(dir.path().join("note.md")).unwrap().modified()));
        assert_eq!(info.dev.is_some(), cfg!(unix));
        assert!(stat_of(&at("missing.md")).is_err());
        assert!(stat_of(&registered_path(&roots, "vault", "").unwrap()).unwrap().is_directory);

        make_dir(&at("A/B")).unwrap();
        make_dir(&at("A/B")).unwrap(); // recursive: an existing folder is no error
        assert!(dir.path().join("A/B").is_dir());
        rename_item(&at("note.md"), &at("A/moved.md")).unwrap();
        assert!(!dir.path().join("note.md").exists());
        assert_eq!(fs::read(dir.path().join("A/moved.md")).unwrap(), vec![0u8, 1, 2, 255]);
        assert!(rename_item(&at("note.md"), &at("again.md")).is_err());

        // A folder that holds something goes only when asked to; an empty one goes without.
        assert!(remove_item(&at("A"), false).is_err());
        assert!(dir.path().join("A/moved.md").exists());
        remove_item(&at("A/moved.md"), false).unwrap();
        remove_item(&at("A/B"), false).unwrap();
        fs::write(dir.path().join("A/x.md"), "x").unwrap();
        remove_item(&at("A"), true).unwrap();
        assert!(!dir.path().join("A").exists());
        assert!(remove_item(&at("A"), true).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_a_folder_is_removed_as_a_link_and_its_target_stays() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept.md"), "kept").unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        let roots = roots_at(dir.path());
        for recursive in [false, true] {
            if !dir.path().join("link").exists() {
                std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
            }
            remove_item(&vault_item(&roots, "vault", "link").unwrap(), recursive).unwrap();
            assert!(fs::symlink_metadata(dir.path().join("link")).is_err());
            assert_eq!(fs::read_to_string(outside.path().join("kept.md")).unwrap(), "kept");
        }
    }

    /// The class on the platform that has it: next to `a.md.` (or `a.md `, or a folder `P `) lies its
    /// neighbour without the trailing character. Every command reaches the item it names, and the neighbour stays
    /// byte for byte; a path the web view would have built reached the neighbour instead.
    #[cfg(windows)]
    mod trailing_names_on_windows {
        use super::*;

        /// Without the refusal, `ab:c.md` under the verbatim root is the stream `c.md` of the file `ab`, and
        /// `ab::$DATA` is `ab` itself; no command reaches `ab` by such a name.
        #[test]
        fn a_name_with_a_colon_never_reaches_another_file() {
            let tmp = tempfile::tempdir().unwrap();
            let dir = fs::canonicalize(tmp.path()).unwrap();
            fs::write(dir.join("ab"), REAL).unwrap();
            let roots = WriteRoots::default();
            roots.0.lock().unwrap().insert("vault".into(), dir.clone());
            for name in ["ab:c.md", "ab::$DATA", "x/ab:c.md"] {
                let refused = registered_path(&roots, "vault", name).unwrap_err();
                assert!(refused.contains("invalid name"), "{name}: {refused}");
                assert!(crate::atomic_write::write_atomic_impl(&dir, name, b"x").is_err(), "{name}");
            }
            assert_eq!(fs::read(dir.join("ab")).unwrap(), REAL);
            assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        }

        const REAL: &[u8] = b"the real item, longer than its neighbour";
        const NEIGHBOUR: &[u8] = b"neighbour";

        struct Pair {
            _tmp: tempfile::TempDir,
            dir: PathBuf,
            roots: WriteRoots,
        }

        fn pair(trailing: &str, plain: &str, folders: bool, real: bool) -> Pair {
            let tmp = tempfile::tempdir().unwrap();
            let dir = fs::canonicalize(tmp.path()).unwrap();
            assert!(dir.to_string_lossy().starts_with(r"\\?\"), "{dir:?}");
            let put = |name: &str, bytes: &[u8]| {
                if folders {
                    fs::create_dir(dir.join(name)).unwrap();
                    fs::write(dir.join(name).join("x.md"), bytes).unwrap();
                } else {
                    fs::write(dir.join(name), bytes).unwrap();
                }
            };
            if real {
                put(trailing, REAL);
            }
            put(plain, NEIGHBOUR);
            let roots = WriteRoots::default();
            roots.0.lock().unwrap().insert("vault".into(), dir.clone());
            Pair { _tmp: tmp, dir, roots }
        }

        fn neighbour_kept(p: &Pair, plain: &str, folders: bool) {
            let at = if folders { p.dir.join(plain).join("x.md") } else { p.dir.join(plain) };
            assert_eq!(fs::read(at).unwrap(), NEIGHBOUR, "the neighbour {plain:?} stays byte for byte");
        }

        const FILES: [(&str, &str); 2] = [("a.md.", "a.md"), ("a.md ", "a.md")];
        const FOLDERS: [(&str, &str); 2] = [("P ", "P"), ("P.", "P")];

        #[test]
        fn read_and_stat_reach_the_real_file() {
            for (trailing, plain) in FILES {
                let p = pair(trailing, plain, false, true);
                let at = vault_item(&p.roots, "vault", trailing).unwrap();
                assert_eq!(read_binary(&at).unwrap(), REAL, "{trailing:?}");
                assert_eq!(stat_of(&at).unwrap().size, REAL.len() as u64, "{trailing:?}");
                neighbour_kept(&p, plain, false);
                // Without the real one, nothing is read: not the neighbour.
                let p = pair(trailing, plain, false, false);
                let at = vault_item(&p.roots, "vault", trailing).unwrap();
                assert!(read_binary(&at).is_err(), "{trailing:?}");
                assert!(stat_of(&at).is_err(), "{trailing:?}");
            }
        }

        #[test]
        fn rename_moves_the_real_item() {
            for (trailing, plain, folders) in FILES.iter().map(|(t, p)| (*t, *p, false)).chain(FOLDERS.iter().map(|(t, p)| (*t, *p, true))) {
                let p = pair(trailing, plain, folders, true);
                rename_item(&vault_item(&p.roots, "vault", trailing).unwrap(), &vault_item(&p.roots, "vault", "renamed").unwrap()).unwrap();
                assert!(fs::symlink_metadata(p.dir.join(trailing)).is_err(), "{trailing:?} moved");
                let moved = if folders { p.dir.join("renamed").join("x.md") } else { p.dir.join("renamed") };
                assert_eq!(fs::read(moved).unwrap(), REAL, "{trailing:?}");
                neighbour_kept(&p, plain, folders);
            }
        }

        #[test]
        fn remove_takes_the_real_item_and_only_it() {
            for (trailing, plain) in FILES {
                let p = pair(trailing, plain, false, true);
                remove_item(&vault_item(&p.roots, "vault", trailing).unwrap(), false).unwrap();
                assert!(fs::symlink_metadata(p.dir.join(trailing)).is_err(), "{trailing:?} removed");
                neighbour_kept(&p, plain, false);
                // Gone already: an error, and the neighbour is not taken in its place.
                assert!(remove_item(&vault_item(&p.roots, "vault", trailing).unwrap(), false).is_err());
                neighbour_kept(&p, plain, false);
            }
            for (trailing, plain) in FOLDERS {
                let p = pair(trailing, plain, true, true);
                remove_item(&vault_item(&p.roots, "vault", trailing).unwrap(), true).unwrap();
                assert!(fs::symlink_metadata(p.dir.join(trailing)).is_err(), "{trailing:?} removed");
                neighbour_kept(&p, plain, true);
            }
        }

        #[test]
        fn a_folder_is_made_under_its_own_name() {
            for (trailing, plain) in FOLDERS {
                // With the neighbour there, and without it (the empty folder a sync brings, `SyncWorker` createDir).
                for with_neighbour in [true, false] {
                    let p = pair(trailing, plain, true, false);
                    if !with_neighbour {
                        fs::remove_dir_all(p.dir.join(plain)).unwrap();
                    }
                    make_dir(&vault_item(&p.roots, "vault", trailing).unwrap()).unwrap();
                    assert!(fs::metadata(p.dir.join(trailing)).unwrap().is_dir(), "{trailing:?}");
                    if with_neighbour {
                        neighbour_kept(&p, plain, true);
                    } else {
                        assert!(fs::symlink_metadata(p.dir.join(plain)).is_err(), "{trailing:?} made no {plain:?}");
                    }
                }
            }
        }

        #[test]
        fn the_trash_refuses_and_nothing_moves() {
            for (trailing, plain, folders) in FILES.iter().map(|(t, p)| (*t, *p, false)).chain(FOLDERS.iter().map(|(t, p)| (*t, *p, true))) {
                let p = pair(trailing, plain, folders, true);
                assert!(trash_item(&vault_item(&p.roots, "vault", trailing).unwrap(), trailing).is_err(), "{trailing:?}");
                assert!(fs::symlink_metadata(p.dir.join(trailing)).is_ok(), "{trailing:?} stays");
                neighbour_kept(&p, plain, folders);
            }
        }

        /// A bare device name: through a path that is not verbatim, a write to `nul` went to the device and was lost,
        /// a read gave nothing; through the canonical root the file itself is read, written and removed, and the
        /// trash (the Shell) is not asked.
        #[test]
        fn a_device_name_is_the_file_itself() {
            for name in ["nul", "con", "aux", "com1", "lpt1"] {
                let p = pair("unused.", "n.md", false, false);
                fs::write(p.dir.join(name), REAL).unwrap();
                let at = vault_item(&p.roots, "vault", name).unwrap();
                assert_eq!(read_binary(&at).unwrap(), REAL, "{name:?}");
                assert!(stat_of(&at).unwrap().is_file, "{name:?}");
                assert!(trash_item(&at, name).is_err(), "{name:?}");
                assert_eq!(fs::read(p.dir.join(name)).unwrap(), REAL, "{name:?} stays after the refused trash");
                rename_item(&at, &vault_item(&p.roots, "vault", "moved").unwrap()).unwrap();
                rename_item(&vault_item(&p.roots, "vault", "moved").unwrap(), &at).unwrap();
                remove_item(&at, false).unwrap();
                assert!(fs::symlink_metadata(p.dir.join(name)).is_err(), "{name:?} removed");
                make_dir(&at).unwrap();
                assert!(fs::metadata(p.dir.join(name)).unwrap().is_dir(), "{name:?} made as a folder");
                remove_item(&at, true).unwrap();
                neighbour_kept(&p, "n.md", false);
            }
        }

        /// A device name with an extension is the file itself through the canonical root; the trash is not asked for it.
        #[test]
        fn a_device_name_with_an_extension_stays_out_of_the_trash() {
            for name in ["aux.md", "nul.md", "com1.md", "con .md"] {
                let p = pair("unused.", "n.md", false, false);
                fs::write(p.dir.join(name), REAL).unwrap();
                let at = vault_item(&p.roots, "vault", name).unwrap();
                assert_eq!(read_binary(&at).unwrap(), REAL, "{name:?}");
                assert!(trash_item(&at, name).is_err(), "{name:?}");
                assert_eq!(fs::read(p.dir.join(name)).unwrap(), REAL, "{name:?} stays after the refused trash");
                remove_item(&at, false).unwrap();
                assert!(fs::symlink_metadata(p.dir.join(name)).is_err(), "{name:?} removed through the root");
                neighbour_kept(&p, "n.md", false);
            }
        }

        /// The vault's own folder ends in a dot: the trash refuses an ordinary note in it, and nothing moves.
        #[test]
        fn a_vault_folder_with_a_trailing_dot_keeps_its_notes_out_of_the_trash() {
            let tmp = tempfile::tempdir().unwrap();
            let base = fs::canonicalize(tmp.path()).unwrap();
            fs::create_dir(base.join("Notes.")).unwrap();
            fs::create_dir(base.join("Notes")).unwrap();
            fs::write(base.join("Notes.").join("a.md"), REAL).unwrap();
            fs::write(base.join("Notes").join("a.md"), NEIGHBOUR).unwrap();
            let roots = roots_at(&base.join("Notes."));
            let at = vault_item(&roots, "vault", "a.md").unwrap();
            assert!(trash_item(&at, "a.md").is_err());
            assert_eq!(fs::read(base.join("Notes.").join("a.md")).unwrap(), REAL);
            assert_eq!(fs::read(base.join("Notes").join("a.md")).unwrap(), NEIGHBOUR);
            assert!(checked_shell_reads_another_path(base.join("Notes.").join("a.md").to_string_lossy().into_owned()));
        }

        #[test]
        fn an_ordinary_name_still_goes_to_the_trash() {
            let p = pair("unused.", "n.md", false, false);
            trash_item(&vault_item(&p.roots, "vault", "n.md").unwrap(), "n.md").unwrap();
            assert!(fs::symlink_metadata(p.dir.join("n.md")).is_err());
        }
    }
}
