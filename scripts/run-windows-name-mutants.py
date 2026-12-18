"""Mutants of the canonical-root commands (follow-up windows-namen-am-ende): each puts the path a web view would
build (the verbatim prefix stripped) back into one command, or drops the trash's refusal. The Windows tests of
`checked_fs.rs` must turn red for every one; a mutant that stays green is a test that does not hold."""
import pathlib, subprocess, sys

SRC = pathlib.Path("apps/desktop/src-tauri/src/checked_fs.rs")
MANIFEST = "apps/desktop/src-tauri/Cargo.toml"
HELPER = '\nfn js(p: &Path) -> PathBuf {\n    PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\\\?\\").to_string())\n}\n'
MUTANTS = [
    ("read: JS path", "fs::read(path).map_err", "fs::read(js(path)).map_err", None),
    ("stat: JS path", 'fs::metadata(path).map_err(|error| format!("cannot inspect path', 'fs::metadata(js(path)).map_err(|error| format!("cannot inspect path', None),
    ("rename: JS paths", "fs::rename(from, to)", "fs::rename(js(from), js(to))", None),
    ("mkdir: JS path", "fs::create_dir_all(path)", "fs::create_dir_all(js(path))", None),
    ("remove: JS path", "    let metadata = fs::symlink_metadata(path)", "    let path = &js(path);\n    let metadata = fs::symlink_metadata(path)", None),
    ("trash: no refusal (trash 5.4.0)", "if shell_reads_another_path(path) {", "if false && shell_reads_another_path(path) {", "5.4.0"),
    ("trash: no refusal, JS path (trash 5.4.2)", "if shell_reads_another_path(path) {", "if false && shell_reads_another_path(path) {", None, ("    trash::delete(path).map_err", "    trash::delete(js(path)).map_err")),
    ("rule: the path inside the vault only", "if shell_reads_another_path(path) {", "if shell_reads_another_path(Path::new(relative)) {", None),
    ("rule: a bare device name only", "let stem = segment.split('.').next().unwrap_or(\"\").trim_end_matches(' ');", "let stem = segment;", None),
]

original = SRC.read_text(encoding="utf-8")
lock = pathlib.Path("apps/desktop/src-tauri/Cargo.lock")
lock_original = lock.read_text(encoding="utf-8")
rows, survived = [], 0
for name, old, new, trash, *more in MUTANTS:
    assert original.count(old) == 1, f"{name}: anchor not unique"
    text = original.replace(old, new)
    for old2, new2 in more:
        assert text.count(old2) == 1, f"{name}: second anchor not unique"
        text = text.replace(old2, new2)
    SRC.write_text(text + HELPER, encoding="utf-8")
    if trash:
        subprocess.run(["cargo", "update", "--manifest-path", MANIFEST, "-p", "trash", "--precise", trash], check=True)
    run = subprocess.run(["cargo", "test", "--manifest-path", MANIFEST, "--lib", "checked_fs::tests::trailing_names_on_windows", "--", "--test-threads=1"], capture_output=True, text=True)
    failed = [l for l in run.stdout.splitlines() if l.startswith("test ") and l.endswith("FAILED")]
    compiled = "error[" not in run.stderr
    killed = compiled and run.returncode != 0 and failed
    if not killed:
        survived += 1
    rows.append(f"MUTANT|{name}|{'red (killed)' if killed else 'GREEN (survived)' if compiled else 'did not compile'}|{'; '.join(f[5:-8] for f in failed)}")
    if not compiled:
        print(run.stderr[-3000:])
    SRC.write_text(original, encoding="utf-8")
    lock.write_text(lock_original, encoding="utf-8")
print("\n".join(rows))
sys.exit(1 if survived else 0)
