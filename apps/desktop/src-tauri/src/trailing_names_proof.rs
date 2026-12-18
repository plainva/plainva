//! Proof only, never landed (branch `proof/windows-trailing-names`): which item an operation reaches on Windows
//! when a name ends in a dot or a space and its neighbour without them exists too. Every case is set up anew over
//! `\\?\` paths; the result is printed as table rows (`PROOF|…`), nothing is asserted.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const REAL: &str = "real";
const NEIGHBOUR: &str = "neighbour";

/// The two spellings of one place: as the web view builds it (`join` + `normalize`, no `\\?\`), and canonical.
#[derive(Clone, Copy, Debug)]
enum Kind {
    Js,
    Canonical,
}

fn spelled(verbatim_dir: &Path, kind: Kind) -> PathBuf {
    let s = verbatim_dir.to_string_lossy().to_string();
    match kind {
        Kind::Canonical => PathBuf::from(s),
        Kind::Js => PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()),
    }
}

/// What the folder holds: name -> content (a folder by the content of its `x.md`).
fn listing(dir: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for entry in fs::read_dir(dir).unwrap() {
        let entry = entry.unwrap();
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let content = if name.contains(':') {
            "stream?".into()
        } else if path.is_dir() {
            fs::read_to_string(path.join("x.md")).map(|c| format!("dir[{c}]")).unwrap_or_else(|_| "dir[]".into())
        } else {
            fs::read_to_string(&path).unwrap_or_else(|_| "?".into())
        };
        out.insert(format!("{name:?}"), content);
    }
    out
}

struct Case {
    _tmp: tempfile::TempDir,
    dir: PathBuf,
}

/// A fresh folder with `real` under the trailing name and `neighbour` under the plain one (files or folders).
fn case(trailing: &str, plain: &str, folders: bool, with_real: bool, with_neighbour: bool) -> Case {
    let tmp = tempfile::tempdir().unwrap();
    let dir = fs::canonicalize(tmp.path()).unwrap();
    assert!(dir.to_string_lossy().starts_with(r"\\?\"), "canonical is verbatim: {dir:?}");
    let put = |name: &str, content: &str| {
        let at = dir.join(name);
        if folders {
            fs::create_dir(&at).unwrap();
            fs::write(at.join("x.md"), content).unwrap();
        } else {
            fs::write(&at, content).unwrap();
        }
    };
    if with_real {
        put(trailing, REAL);
    }
    if with_neighbour {
        put(plain, NEIGHBOUR);
    }
    Case { _tmp: tmp, dir }
}

fn verdict(before: &BTreeMap<String, String>, after: &BTreeMap<String, String>, result: &Result<String, String>) -> String {
    let mut changed = Vec::new();
    for (name, content) in before {
        match after.get(name) {
            None => changed.push(format!("{name} gone")),
            Some(now) if now != content => changed.push(format!("{name} {content}->{now}")),
            _ => {}
        }
    }
    for (name, content) in after {
        if !before.contains_key(name) {
            changed.push(format!("{name} new={content}"));
        }
    }
    let result = match result {
        Ok(s) => format!("ok {s}"),
        Err(e) => format!("ERR {e}"),
    };
    format!("{result} | {}", if changed.is_empty() { "nothing changed".into() } else { changed.join("; ") })
}

fn row(op: &str, trailing: &str, kind: Kind, extra: &str, line: String) {
    println!("PROOF|{op}|{trailing:?}|{kind:?}|{extra}|{line}");
}

type Op = fn(&Path, &Path, &str) -> Result<String, String>;

/// Runs `op` on the trailing name, spelled as `kind`, in a fresh case, and prints what it reached.
fn run(op_name: &str, op: Op, trailing: &str, plain: &str, folders: bool, with_real: bool, with_neighbour: bool) {
    for kind in [Kind::Js, Kind::Canonical] {
        let c = case(trailing, plain, folders, with_real, with_neighbour);
        let root = spelled(&c.dir, kind);
        let target = root.join(trailing);
        let before = listing(&c.dir);
        // A device name can block (a console or a port read): every operation runs on its own thread, bounded.
        let (tx, rx) = std::sync::mpsc::channel();
        let (r, t, n) = (root.clone(), target.clone(), trailing.to_string());
        std::thread::spawn(move || {
            let _ = tx.send(op(&r, &t, &n));
        });
        let result = rx.recv_timeout(std::time::Duration::from_secs(15)).unwrap_or_else(|_| Err("HANG (15 s)".into()));
        let after = listing(&c.dir);
        let setup = format!("real={with_real} neighbour={with_neighbour}");
        row(op_name, trailing, kind, &setup, verdict(&before, &after, &result));
    }
}

fn e(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn op_exists(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::metadata(t).map(|m| format!("exists dir={}", m.is_dir())).map_err(e)
}
fn op_read(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::read_to_string(t).map(|c| format!("read {c:?}")).map_err(e)
}
fn op_write(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::write(t, "written").map(|_| String::new()).map_err(e)
}
fn op_write_atomic(root: &Path, _: &Path, rel: &str) -> Result<String, String> {
    crate::atomic_write::write_atomic_impl(root, rel, b"written").map(|_| String::new())
}
fn op_rename(root: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::rename(t, root.join("renamed")).map(|_| String::new()).map_err(e)
}
fn op_create_new(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    use std::io::Write;
    fs::OpenOptions::new().write(true).create_new(true).open(t).and_then(|mut f| f.write_all(b"created")).map(|_| String::new()).map_err(e)
}
fn op_create_dir(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::create_dir(t).map(|_| String::new()).map_err(e)
}
fn op_remove_file(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::remove_file(t).map(|_| String::new()).map_err(e)
}
fn op_remove_dir_all(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    fs::remove_dir_all(t).map(|_| String::new()).map_err(e)
}
fn op_trash(_: &Path, t: &Path, _: &str) -> Result<String, String> {
    trash::delete(t).map(|_| String::new()).map_err(e)
}

#[test]
fn proof_trailing_names() {
    let trash_version = std::env::var("PROOF_TRASH").unwrap_or_else(|_| "lock".into());
    println!("PROOF|trash version under test: {trash_version}");
    let files = [("a.md.", "a.md"), ("a.md ", "a.md")];
    let ops: [(&str, Op); 7] = [
        ("exists", op_exists),
        ("read", op_read),
        ("write direct", op_write),
        ("write atomic", op_write_atomic),
        ("rename", op_rename),
        ("remove_file", op_remove_file),
        ("trash::delete", op_trash),
    ];
    for (trailing, plain) in files {
        for (name, op) in ops {
            run(name, op, trailing, plain, false, true, true);
        }
        // Only the neighbour exists: what reaches it under the trailing name.
        for (name, op) in [("read", op_read as Op), ("write direct", op_write), ("write atomic", op_write_atomic), ("remove_file", op_remove_file), ("trash::delete", op_trash)] {
            run(name, op, trailing, plain, false, false, true);
        }
        // Creating under the trailing name: with the neighbour there, and with nothing there.
        run("create_new", op_create_new, trailing, plain, false, false, true);
        run("create_new", op_create_new, trailing, plain, false, false, false);
        run("write direct (new)", op_write, trailing, plain, false, false, false);
        run("write atomic (new)", op_write_atomic, trailing, plain, false, false, false);
    }
    for (trailing, plain) in [("P ", "P"), ("P.", "P")] {
        for (name, op) in [
            ("exists", op_exists as Op),
            ("remove_dir_all", op_remove_dir_all),
            ("trash::delete", op_trash),
            ("rename", op_rename),
        ] {
            run(name, op, trailing, plain, true, true, true);
        }
        run("create_dir", op_create_dir, trailing, plain, true, false, false);
        run("create_dir", op_create_dir, trailing, plain, true, false, true);
    }
}

/// Extension (coordination, 2026-12-18): reserved device names and characters Windows does not allow, as a vault
/// synced from macOS or Linux can bring them; and the system trash with a canonical path for an ordinary name.
#[test]
fn proof_reserved_and_invalid_names() {
    let trash_version = std::env::var("PROOF_TRASH").unwrap_or_else(|_| "lock".into());
    println!("PROOF|trash version under test: {trash_version}");
    // An ordinary name: the baseline for every operation, the trash included.
    for (name, op) in [
        ("read", op_read as Op),
        ("write direct", op_write),
        ("write atomic", op_write_atomic),
        ("remove_file", op_remove_file),
        ("trash::delete", op_trash),
    ] {
        run(name, op, "n.md", "n-other.md", false, true, true);
    }
    // Reserved device names, as files with an extension and bare.
    for reserved in ["aux.md", "nul.md", "con.md", "com1.md", "lpt1.md", "aux", "nul", "con", "com1", "lpt1"] {
        for (name, op) in [
            ("exists", op_exists as Op),
            ("read", op_read),
            ("write direct", op_write),
            ("write atomic", op_write_atomic),
            ("remove_file", op_remove_file),
            ("trash::delete", op_trash),
        ] {
            run(name, op, reserved, "unrelated.md", false, true, true);
        }
        run("create_new", op_create_new, reserved, "unrelated.md", false, false, true);
        run("write atomic (new)", op_write_atomic, reserved, "unrelated.md", false, false, true);
    }
    // Reserved names as folders.
    for reserved in ["aux", "nul", "con", "com1", "lpt1"] {
        for (name, op) in [("exists", op_exists as Op), ("remove_dir_all", op_remove_dir_all), ("trash::delete", op_trash)] {
            run(name, op, reserved, "unrelated", true, true, true);
        }
        run("create_dir", op_create_dir, reserved, "unrelated", true, false, true);
    }
    // Characters Windows does not allow in a name. Nothing can be set up under them; what does a write make,
    // with a file named like the part before the colon there and without it?
    for invalid in ["a:b.md", "a*b.md", "a?b.md", "a\"b.md", "a<b.md", "a>b.md", "a|b.md"] {
        for (with_plain, label) in [(true, "with a"), (false, "alone")] {
            for (name, op) in [
                ("write direct (new)", op_write as Op),
                ("write atomic (new)", op_write_atomic),
                ("create_new", op_create_new),
                ("read", op_read),
                ("exists", op_exists),
            ] {
                run(&format!("{name} {label}"), op, invalid, "a", false, false, with_plain);
            }
        }
    }
    // The colon without a drive prefix ("a:" alone is the drive A:, which join takes as a new root): a name
    // "ab:c.md" is an ordinary component, and NTFS may read it as the stream "c.md" of "ab"; "ab::$DATA" as "ab".
    for kind in [Kind::Js, Kind::Canonical] {
        for name in ["ab:c.md", "ab::$DATA", "sub/ab:c.md"] {
            let c = case("unused", "ab", false, false, true);
            fs::create_dir(c.dir.join("sub")).unwrap();
            fs::write(c.dir.join("sub").join("ab"), "neighbour").unwrap();
            // Component by component: a verbatim path takes no "/" as a separator.
            let at = name.split('/').fold(spelled(&c.dir, kind), |path, part| path.join(part));
            let before = fs::read_to_string(&at).map_err(e);
            let w = fs::write(&at, "stream content").map_err(e);
            let r = fs::read_to_string(&at).map_err(e);
            let plain = if name.starts_with("sub/") { c.dir.join("sub").join("ab") } else { c.dir.join("ab") };
            let now = fs::read_to_string(&plain).map_err(e);
            let size = fs::metadata(&plain).map(|m| m.len()).map_err(e);
            let rm = fs::remove_file(&at).map_err(e);
            let after = fs::read_to_string(&plain).map_err(e);
            row("colon stream", name, kind, "ab=neighbour", format!("read before {before:?} | write {w:?} read back {r:?} | ab now {now:?} size {size:?} | remove {rm:?}, ab after {after:?} | listing {:?}", listing(&c.dir)));
        }
    }
}
