# Dependency updates

Status: 2026-12-17. Dependabot (`.github/dependabot.yml`) opens one weekly
pull request per ecosystem for minor and patch updates. Six kinds of
dependency are held back from that routine; this page says why and how they
move instead.

## Tauri pairs: moved by hand, both halves in one commit

Every Tauri crate in `apps/desktop/src-tauri` has an npm half in
`apps/desktop/package.json`: `tauri` / `@tauri-apps/api`, and each
`tauri-plugin-<name>` / `@tauri-apps/plugin-<name>`. `tauri build` refuses a
pair whose major.minor differs ("Found version mismatched Tauri packages"),
and it does so only in the release workflow — the regular CI builds no
binary. The guard `apps/desktop/src/tauriVersionPairs.test.ts` reads both
lockfiles and turns such a tree red in every CI run.

Dependabot cuts along ecosystems, so its cargo and npm pull requests each
carry one half of the same pairs and each is red on its own (#114 and #115,
2026-09-30). Dependabot's multi-ecosystem groups (`multi-ecosystem-groups`)
are meant to join such halves, but an ecosystem/directory pair may appear only
once in the file, so the Tauri group would have to live in the same entries
that carry the weekly minor/patch groups, and how the two kinds of group share
one entry is not specified clearly enough to trust with a pair that blocks the
release build. Instead `dependabot.yml` ignores minor and patch updates of `tauri`,
`tauri-build`, `tauri-plugin-*` and `@tauri-apps/*`. Major versions still
arrive as pull requests and are a planned migration anyway.

Note that the ignore rules also suppress Dependabot security pull requests for
these packages; the security alert itself still appears under the repository's
Security tab and is handled with the procedure below, straight away.

**Once a month** (or when an advisory names a Tauri package):

1. See what is new: `cargo update --dry-run` in `apps/desktop/src-tauri` for
   the crates, `pnpm --filter desktop outdated "@tauri-apps/*"` for npm.
2. Crates: `cargo update -p tauri -p tauri-build -p tauri-plugin-<name> …`
   in `apps/desktop/src-tauri` (the `Cargo.toml` requirements are loose; the
   lockfile carries the versions). Raise a requirement in `Cargo.toml` only
   where the code needs a newer minimum.
3. npm: set each `@tauri-apps/*` half in `apps/desktop/package.json` to the
   `~X.Y.0` range of its crate's new major.minor (`~` keeps pnpm from running
   ahead of the crate into a minor that `tauri build` refuses), then
   `pnpm install`. `@tauri-apps/cli` does not move along: it has a section of
   its own below.
4. Run `npx vitest run src/tauriVersionPairs.test.ts src/editorSingletons.test.ts`
   in `apps/desktop`, then commit crates and npm halves together
   (`chore(deps): move the Tauri pairs to 2.X`). The CI's Rust job and the
   WebKit editor regression cover the rest.

## Tauri CLI: pinned, raised only through a rehearsal

`@tauri-apps/cli` is the one Tauri package that is not a pair: it bundles the
installers (NSIS, WiX, the DMG, the AppImage) and makes the updater
signatures, and every release is built with it — the tag through
tauri-action's `tauriScript`, the release rehearsal with the same command
(`.github/workflows/release.yml`). CI compiles with it every day, but its
smokes build with `--no-bundle`, so no CI run shows what a new CLI changes in
an installer. It therefore stands exactly, without a range, in
`apps/desktop/package.json`, and Dependabot leaves it alone like the other
`@tauri-apps/*` packages.

Pinned CLI: `2.12.4` — the version the last public release (0.8.7) was bundled with.

Raising it is a step of its own, never part of the pairs above:

1. Set the exact version in `apps/desktop/package.json`, `pnpm install`, and
   change the version on the "Pinned CLI" line above in the same commit
   (`apps/desktop/src/releaseCli.test.ts` holds the three together).
2. Start the release rehearsal on that commit (Actions → "Release",
   input `rehearsal`) and read its record: all three legs green, the CLI
   version it names.
3. Only then a release tag.

## Editor building blocks: one version each

CodeMirror requires a single instance of `@codemirror/state` and its
siblings; syntax trees from two copies of `@lezer/common` are different types.
`apps/desktop/src/editorSingletons.test.ts` demands one resolved version each
of `@codemirror/state`, `@codemirror/view`, `@codemirror/language`,
`@lezer/common`, `@lezer/highlight` and `@lezer/lr`. When a Dependabot pull
request turns it red, the fix is `pnpm dedupe` on top of that pull request
(or a matching range bump), never an exception in the guard.

## micromark: patched, moved only with the patch proven anew

The root `package.json` patches micromark 4.0.3 through pnpm's
`patchedDependencies` (`patches/micromark@4.0.3-r2.patch`, the second form of
the patch; see "A changed patch takes a new name" below). The patch changes
three places in both of its builds and nothing else: `resolveAllText` in
`lib/initialize/text.js` and `dev/lib/initialize/text.js`, and in
`lib/initialize/document.js` and `dev/lib/initialize/document.js` the moving
of exits and the check of a lazy line (below). It adds the original `document.js` of each build beside it as
`document.original.js`, the oracle of the test; nothing loads it at run time.
The oracle lies in the patch, not in the test folder, because it imports
micromark's other modules by relative paths and has to stand where it did:
copied into the repository it would be a second, unpatched copy of a part of
micromark to keep in step by hand, and the patch already proves on install
that it is micromark 4.0.3's own file. A guard follows the imports of both
builds from their entry points and holds that none reaches it, so no bundle
of the app can take it in.

*What and why.* The text initializer merges each run of adjacent `data` events
into one. 4.0.3 does it with an `events.splice` per run, and every splice moves
the whole rest of the event list. With GFM a paragraph's data is split at every
word start, so the merge is quadratic in the paragraph's lines: a quiet
paragraph of 40 000 lines took 13.6 s to parse (10 000 lines 0.31 s: the
quadratic part shows past some 20 000 lines), and a
note behind an unclosed `---` in its first line is read as one such paragraph.
The patch merges in one pass, moving the events that stay forward in place and
shortening the list once at the end: 0.66 s for the same 40 000 lines. Its
steps are the original's one for one, so on events no tokenizer makes today (a
`data` token with a child, an enter of `data` last) it does what the original
does and never throws there.
The events that come out are the same, in the same order: of a run, the first
enter and exit stay and the token's end is set to the run's end, as before.

*The document initializer.* Where a line closes containers (a quote or an item
ends) or a lazy line ends one, the document initializer moves the exits of
those containers back behind the last flow chunk. 4.0.3 does it with an
`EditMap`, whose `consume` copies the whole event list of the document every
time: quadratic in such lines. A note of 8 000 callouts (`> [!note] Title n`
and one line each) took 10.0 s to parse (4 000 2.4 s; `lib/`, no extensions),
and the note budget's block stage, which reads every note over the budget with
micromark's document tokenizer, allocated 630 MB of such copies on a note of
138 KB at its threshold — garbage that raised the least heap the app needed
over `main`'s. The patch moves the exits in place (`moveExitsBack`): only the
events between the flow chunk and the exits move, and the list comes out the
same, event for event. 8 000 callouts take 166 ms. The copies are garbage, so
they cost allocation and time more than memory at the peak: measured as the
most resident memory of a process (`lib/`, GFM, 2026-12-07), a list of 10 000
items nested up to six levels takes 399 MB before and 320 MB after, 8 000
callouts 549 MB and 404 MB.
For every lazy line the initializer also asks whether a token of the flow is
still open across the line's start, and 4.0.3 searches the flow's events
backwards for one: in a paragraph of lazy lines that token is the paragraph's
content, so the search went back to its start for every line — 40 000 lazy
lines in a quote took 15.7 s (20 000 3.9 s). The patch looks first at the event
the check before found (`lazyOpenAt`): where that
event is open across the line, the search would find one too and decides the
same; otherwise it searches as before. 40 000 such lines take 178 ms (`lib/`,
no extensions); the guard's pasted mail thread (85 messages, each quoting the
one before a level deeper, 46 KB with some 190 lazy lines) reads in the same
time with and without the patch (61.5 and 63.6 ms with GFM, within the noise):
the search costs only where one paragraph runs on lazily for thousands of
lines. The remembered place is not reset when a flow closes: it
is only a hint, asked anew each time, so an index of a closed flow can only
send the check to the search — a reset would change no event, and no test
could tell it from none.

*What the patch leaves as it was.* It takes out the two quadratic copies and
searches, not every cost that grows faster than a note. These forms take as
long with the patch as without it (`lib/`, GFM, measured 2026-12-07): one line
of 100 000 `>` (30 s), 3 000 lines that each quote a level deeper than the one
before (31 s, 7.7 GB at the peak), a quote of 20 000 pairs of `> xxx` and
`> ---` ended by a lazy line (55 s), and a list nested 3 000 levels deep (over
two minutes). They lie in other code of micromark and in no note we have seen;
the patch is "linear" only for the forms above.

*How it is proven.* `packages/core/test/micromark-text-patch.test.ts` keeps the
original function as an oracle. It builds a second micromark parser from the
installed package's own initializers whose text and string initializers run the
original merge first, and compares every event — kind, type, start and end —
with the patched parser: for the `lib/` build the app ships over the parser
corpus's forms (also as paragraphs of a hundred lines), 300 notes of the
generated fixture vault, the table corpus and 300 random notes of a fixed seed,
for the `dev/` build (the same code with its asserts) over the forms and 50
random notes, each in GFM with wiki links and in plain CommonMark. It feeds the
resolver the events no tokenizer makes today (a `data` token with a child, an
enter of `data` last) and holds it to the original there. A time test merges
50 000 runs of data events within half a second; the original merge takes about
2 s for them. The document initializer is proven the same way: a second parser
built with `document.original.js` reads the same corpus and, besides it, the
forms the note budget weighs (lists, quotes, callouts) and 400 random nests of quotes, items, lazy lines, tables,
fences and footnotes, every event compared; a note of 8 000 callouts is read
within 1.5 s (the original takes 10 s), and a paragraph of 40 000 lazy lines in a quote too (the original takes 15.7 s).
The document initializer's events are compared in every own field of a token
and its places and in which objects they are: the enter and exit of one token,
a context, a token's `previous`, `next`, `_tokenizer` or `_container`, so a
move that copied a token or left a field behind turns it red as well. The file
takes some 20 s here and up to a minute in CI.

*A changed patch takes a new name.* pnpm 10 calls an install up to date while
no `package.json` changed since the last one (`node_modules/.pnpm-workspace-state.json`):
it then looks neither at the lockfile nor at the patch. A patch changed under
the same file name would stay uninstalled in every existing `node_modules` after
`git pull && pnpm install` — the developer's, every worktree's — while CI and
the release install afresh and show nothing; the guard would then turn red on
the next commit that touches `packages/core`. So every change to the patch
gives its file the next number (`micromark@4.0.3-r2.patch`, then `-r3`), which
changes the root `package.json`, and pnpm installs it, going forward and going
back. The guard holds it: it knows the SHA-256 of every form the patch had
(`PATCH_REVISIONS`, pnpm's `patch_hash`), fails a patch whose content is not
the one recorded under its number, and fails where the installed micromark is
not the one the patch makes, saying to run `pnpm install` (and, where pnpm
answers "Already up to date", `pnpm install --force`).

*Hunks at a file's end.* micromark 4.0.3's `lib/initialize/document.js` ends
without a line break. The patch's last hunk on it marks that on both sides
(`\ No newline at end of file`), so `git apply --check` takes the whole patch
against an untouched micromark 4.0.3, and pnpm writes the file as it did
before the mark (without a final line break). A hunk edited by hand at a
file's end keeps such marks.

*Windows.* No CI job on Windows installs the JavaScript dependencies; the
patch is first applied on Windows in the release run. `.gitattributes` keeps
the patch file at LF line endings there.

*On a micromark update.* What happens depends on how the new version comes in.
Where it replaces 4.0.3, the patch is left without its version and pnpm refuses
the install (`ERR_PNPM_UNUSED_PATCH`). Where it comes in beside 4.0.3 — another
package asking for a micromark the patched one does not satisfy — pnpm installs
it unpatched and says nothing. The guard in the same test covers both: it reads
the micromark the app parses with (remark-parse, mdast-util-from-markdown,
micromark), checks its version, that both of its builds carry the one-pass
merge, and that the lockfile holds micromark in one version only. Then:

1. If the new version changed `resolveAllText`, or merges data linearly
   itself, compare with the patch; drop the patch if it is no longer needed.
2. Compare the new version's `lib/initialize/document.js` and
   `dev/lib/initialize/document.js` with 4.0.3's. Where they changed — the
   `EditMap` in `documentContinue` and `writeToChild`, the backwards search of
   a lazy line, or anything the two touch — carry the move and the look-up over
   to the new code by reading it, not by applying the old hunks; where the
   new version no longer copies or searches, drop that part of the patch.
3. Apply the patch to the new version (`pnpm patch micromark@<version>`,
   carry over the function, the move and the look-up, copy the new version's
   own `document.js` of each build to `document.original.js` before changing
   it — the guard then compares against the new version's original, not
   4.0.3's — `pnpm patch-commit`; set the patch's hash in the lockfile, the
   SHA-256 of the patch file, where `patch-commit` leaves the old one), and
   copy the new version's original function into the oracle in the test, word
   for word. The patch file takes the next number in its name, and its SHA-256
   goes into `PATCH_REVISIONS` (above, "A changed patch takes a new name").
4. Move `PATCHED_VERSION` in the test, run it, and commit the patch, the
   root `package.json`, the lockfile and the test together.

## ical.js: the expansion's work is counted on five methods

`expandIcsEvents` (`packages/core/src/pim/CalDavPimTarget.ts`) bounds the work
ical.js does for one CalDAV object; `meteredTs` does the same for one time
of a task (its `LAST-MODIFIED`). For the length of that call only
(`withMeteredIcal`) it wraps five methods on their prototypes and restores
them in a `finally`:

- `RecurIterator.prototype.check_contracting_rules`: once per candidate any
  search tests, the constructor's first search included.
- `RecurIterator.prototype.expand_year_days`: once per year the YEARLY search
  in `RecurIterator.init` steps.
- `RecurIterator.prototype.increment_monthday`: the days a rule steps between
  two candidates (`INTERVAL` for DAILY, seven times that for WEEKLY, the
  carry of a finer rule), one unit per four days, counted before it steps.
- `Time.prototype.adjust`: the days a time is moved by (a DURATION, a carry),
  past about four years one unit per 1 000 days, counted before it steps.
  It is the hottest call of ical.js: its wrapper does one sum and one
  comparison before it counts anything, and a test holds what the wrapping
  costs an ordinary expansion.
- `Timezone.prototype._ensureCoverage`: marks the work done while a
  `VTIMEZONE` is expanded. Each expansion has a smaller cap of its own, and
  where it works the zone out again it first counts the zone's RDATEs and the
  changes it sorts. After an expansion a zone with more than 200 changes
  close to one time is not worked out: `Timezone.utcOffset` walks those
  uncounted for every time it turns into UTC.

One budget per object, shared by every rule and zone, and once spent it stays
spent; no row worked out after it is spent is kept. None of the five is
public API. Where an update removes or renames one, no series is expanded and
a single event is mapped as before, said once in the diagnostics log, never
thrown.

Not counted, because it is linear in the size of the object (review of
21.12.): `ICAL.parse`, the RDATE and EXDATE lists of an event
(`RecurExpansion._extractDates`), the overrides of a series (the `Event`
constructor), long BY lists. Each of their times costs one turn into UTC, so
with the cap on close changes above they stay linear; 100 000 descending
RDATEs with a TZID took 7.6 s under load, and a cut is not made for that. Known not to be bounded by the
count: a YEARLY search counts 30 a year, so a rule begun more than about
1 600 years before the range may be cut where ical.js would have found its
occurrence (review of 21.12., F1). A cut loses the occurrence ical.js found
last, which can be one in the range (F9).

ical.js 2.2.1 does not catch the counter's throw: its only `catch` (the
`RecurIterator` constructor) passes on everything but
`InvalidRecurrenceRuleError`. A zone left half expanded by the throw is never
read again, because the parsed tree is dropped with the object. Were a later
ical.js to catch it and go on, the rows it worked out after are not kept (a
test holds that with a zone that swallows the throw).

At every ical.js update run `packages/core/test/caldav-expansion-bound.test.ts`:
it fails when one of the five methods is gone, when the counter counts
nothing (a known series has a fixed count), when a form that once froze is not
stopped, and when a new call in `CalDavPimTarget.ts` works out a time outside
the counted functions. Those forms run in child processes with their own time
limit (`spawnSync`), because a synchronous search cannot be stopped by the
suite's timeout. Then read whether the search loops and the `catch` above
still work as the comment above `EXPANSION_WORK_LIMIT` describes.

## imap-proto: ignored until imap moves

`imap` 2.4.1 depends on `imap-proto` 0.10 and brings its own copy. Moving the
direct `imap-proto` dependency alone (0.16, #107) puts two copies in the tree
whose types do not match (`expected BodyStructure<'_>, found
BodyStructure<'_>`). `dependabot.yml` ignores `imap-proto` until `imap` has a
stable release built on 0.16 (today only the 3.0 alpha); then both move
together by hand and the ignore rule goes.

## rmcp: `null` call fields refused since 3.13

Since `rmcp` 3.13.0 the MCP server refuses a `tools/call` with `-32602`
(invalid parameters) before Plainva sees the call when its `arguments`,
`inputResponses` or `requestState` is `null`, or when the call has no
`params` at all; 3.12.1 took a `null` as the field left out. An omitted
field and `{}` still go on. For `arguments`, only the tools that need no
argument (`get_recent`, `get_tasks`) could be called with `null` at all;
a tool with a required argument used to answer such a call with a tool
error (`isError: true`) from the main window, and now answers with the same
protocol error `-32602`. `plainva-mcp` passes the client's bytes on
unchanged, so such a client now gets the error. Accepted on purpose
(maintainer, 2026-12-18): Plainva does not turn `null` into `{}`. The test
`a_call_with_null_arguments_is_refused_and_an_omitted_or_empty_one_goes_on`
in `apps/desktop/src-tauri/src/mcp/mod.rs` holds all of this; if a later
`rmcp` accepts `null` again, it fails, and the choice is made anew. Which
tools need no argument is held on the manifests
(`apps/desktop/src/ai/mcpBridge.test.ts`).

## trash: 5.4.2, and the Shell never gets a name it reads as another

On Windows the system's trash goes through the Shell, which reads a name
that ends in a dot or a space without them, and a bare device name (`nul`,
`con`, `aux`, `com1` …) as the device, even from a verbatim `\\?\` path:
`trash` 5.4.0 moved the neighbour `a.md` into the trash for `a.md.`, and
5.4.2 refuses such a path. Plainva does not leave that to the crate:
`checked_move_to_trash` in `apps/desktop/src-tauri/src/checked_fs.rs`
takes the registered root and the vault path, and refuses before
`trash::delete` runs where any name on the whole path, the vault's own
folder and those above it included, ends in a dot or a space or names a
device (`shell_reads_another_path`; on Linux and macOS such a name is an
ordinary one and goes to the trash). A device name with an extension
(`aux.md`, `com1.txt`) counts as the device: on windows-latest (Server
2025) it reached the file itself, but older Windows, Windows 10 among
them, reads it as the device in an ordinary path, and that was not run;
such a file goes through the net below instead of the trash, and the
system does not open it. The deletion net then
takes over as for a share without a recycle bin: a snapshot of every file
that goes, then the permanent removal through the same canonical root,
and the hint `dialogs.trashUnavailableMsg`. The opener (open, reveal)
goes through the Shell too and asks the same rule first, with the very
path it would hand the Shell (`apps/desktop/src/services/vaultOpener.ts`).
A name with a colon is refused on Windows for every command, the write
included (`stream_segment` in `apps/desktop/src-tauri/src/atomic_write.rs`):
Windows itself refuses a colon in a name, but under the verbatim root
`ab:c.md` is the data stream `c.md` of the file `ab`, and `a.md::$DATA` is
`a.md` itself. The refusal says "invalid name", so the sync counts it as a
name this device does not store and skips that one file.

Every other access to an item of the vault goes through the canonical root
as well, never through a path the web view built (guard
`apps/desktop/src/vaultFilesystemGuard.test.ts`). 5.4.2 is the last release
of the crate (2026-12-13; the upstream repository `Byron/trash-rs` was
archived after it, read on 2026-12-18); a replacement is a follow-up.

## zbus: 5.19.1, and 4.4.0 is only in the lock

RUSTSEC-2026-0724: zbus stops reading from a connection at a message whose
header carries a field code or flag it does not know. Fixed in 6.9.0 and,
for the 5.x line, in 5.19.1 (z-galaxy/zbus#2267, released 2026-12-28;
advisory-db#3841 adds `^5.19.1` to the patched versions). The 5.x copy is
the one the desktop builds, on Linux only, for `tauri-plugin-single-instance`
(the one long-lived session-bus connection: it raises the window and hands
over deep links), `tauri-plugin-opener` and `notify-rust`. All three still
require zbus 5 in their latest 2.x releases, so the copy moves within 5.x;
the lock diff is only the zbus family (`zbus`, `zbus_macros`, `zbus_names`,
`zvariant`, `zvariant_derive`, `zvariant_utils`, the new `zcheapstr`) and the
three edges to it, checksums compared with crates.io.

zbus 4.4.0 (with `zvariant` 4, `zbus_names` 3 and the async
`secret-service` 4) was in `Cargo.lock` but never built: keyring 3 talks to
the Secret Service through `dbus-secret-service` (libdbus) under
`sync-secret-service`, and its `crypto-rust` feature names the weak edge
`secret-service?/crypto-rust`, which Cargo records in the lock although the
dependency stays off (`cargo tree --target all -i zbus@4.4.0` printed
nothing). Dropping keyring's `crypto-rust` is no way out: keyring reads that
feature itself and would then open a `Plain` session instead of `Dh`, so the
secret would cross the bus unencrypted. The edge goes through a patched
manifest instead (next section).

## keyring: patched manifest

`apps/desktop/src-tauri/patches/keyring-3.6.3/` is keyring 3.6.3 from
crates.io (archive `keyring-3.6.3.crate`, SHA-256
`eebcc3aff044e5944a8fbaf69eb277d11986064cba30c468730e8b9909fb551c`, the
checksum Cargo.lock carried for it), unpacked, with one line of its
`Cargo.toml` deleted and every other byte as published: the line
`"secret-service?/crypto-rust",` in the `crypto-rust` feature. The source
is untouched, so keyring still sees its own `crypto-rust` and opens a `Dh`
session; `dbus-secret-service` still gets its `crypto-rust`.
`[patch.crates-io]` in `apps/desktop/src-tauri/Cargo.toml` points at it.
What it changes: Cargo.lock loses `secret-service` 4.0.0, `zbus` 4.4.0,
`zbus_macros` 4.4.0, `zbus_names` 3.0.0, `zvariant` 4.2.0,
`zvariant_derive` 4.2.0, `zvariant_utils` 2.1.0, `nix` 0.29.0 and
`xdg-home` 1.3.0, none of which was ever built; `cargo tree -e
features,normal,build` for x86_64 Linux, x86_64 and aarch64 macOS, and
x86_64 and aarch64 Windows lists the same packages and features before and
after. As a path package keyring has no checksum in the lock and is not
looked up by `cargo audit`; it has no advisory of its own (2026-12-28).

To check the copy: download the archive, compare its SHA-256 with the one
above, unpack it, and `diff -r` against the folder; the one deleted line and the
crate's own `Cargo.lock`, which is not kept, are the only differences.
Everything else stays as published: `Cargo.toml.orig` and
`.cargo_vcs_info.json` tie the copy to the published manifest and to
upstream commit `315cbdf6c6a9153d8c9f88b56568f29862d3e39d`, and the
normalized `Cargo.toml` names the `examples/` and `tests/` targets by path.

A copied crate goes in without its lock file. Cargo never reads the lock
of a path dependency (only `apps/desktop/src-tauri/Cargo.lock` resolves
the build), but GitHub's dependency graph reads every `Cargo.lock` in the
repository: the copy's lock raised twelve Dependabot alerts and five
security pull requests (#233 to #237) against versions nobody builds
(2026-12-28). `apps/desktop/src/cratePatches.test.ts` fails a commit that
adds a lock file under `patches/`. `exclude-paths` in
`.github/dependabot.yml` would not help: it applies to version updates
only, and those already cover just `/apps/desktop/src-tauri`. The graph
still lists the copy's `Cargo.toml` as a manifest; if alerts come from it
alone, they are noise of the same kind.

The patch goes, folder and `[patch.crates-io]` entry
together, when keyring moves past 3.x (4.x splits the Secret Service
backend into its own crate) or a 3.x release drops the edge.

Nothing tells you on its own that this has happened. While the patch is
in place, keyring stays at 3.6.3: `cargo update` and Dependabot do not
move a path package, and `cargo audit` does not look it up, so neither a
newer 3.x nor an advisory against 3.6.3 shows up anywhere. So the
security check before each release looks at both by hand: the keyring
versions on crates.io (a 3.x newer than 3.6.3, a `crypto-rust` feature
without `secret-service?/crypto-rust`) and the RustSec advisories for
`keyring`. A newer 3.x that still has the edge means a new copy of that
release, made the same way; 4.x (4.2.0 is out, 2026-12-28) is
a major update and the maintainer's decision. When the edge is gone,
delete the folder and the `[patch.crates-io]` entry and check that
Cargo.lock still has no `zbus` 4.x and no `secret-service`.

## SQLite in the core: Node's own, no driver to install

The SDK's adapter for Node (`packages/core/src/db/SqliteDatabaseAdapter.ts`,
the subpath `@plainva/core/sqlite`) runs on `node:sqlite` since 2026-12-31.
Until then it took the `sqlite3` and `sqlite` packages as optional peers and
dev dependencies. `sqlite3` 6.0.1 builds through `node-gyp` 12 and unpacks
its binary with `tar` 7 (`tar.extract({ sync: true })`), and neither works
with `tar` 8, so every `tar` 7 advisory stayed open with no update to take
(TryGhost/node-sqlite3#1835). The core's tests and its performance gates had
run on `node:sqlite` for a long time already; the adapter was the one place
left on `sqlite3`, and no test reached it.

The package needs Node 22.16 or later within 22, or Node 24 or later
(`engines`: `^22.16.0 || >=24`). `node:sqlite` has needed no flag since 22.13,
but Node's SQLite carries FTS5 (the schema's full-text index) and the
constructor's `timeout` (the busy wait) only from 22.16 and 24.0 on
(`deps/sqlite/sqlite.gyp`); under 22.13 to 22.15 and in any Node 23 the schema
fails with "no such module: fts5". Node 22 prints an `ExperimentalWarning` on stderr the first
time the module loads; nothing in CI reads stderr for it. The adapter answers
as `sqlite3` did, so the core's recognisers read the same words: a failure of
SQLite is an `Error` with the primary result code's name before SQLite's
message (`SQLITE_CORRUPT: database disk image is malformed`), `code` that name,
`errno` that code (node:sqlite's extended `errcode` stays on it); values bind
as `sqlite3` bound them (an integer in 32 bits as INTEGER, any other number as
REAL, `true`/`false` as 1/0, a `Date` as its milliseconds, `undefined` and a
hole in a list as NULL, a typed array as its bytes); a statement waits a second
for another connection's lock (the constructor's `timeout`). It waits
synchronously, so one adapter per file and process: a second one in the same
process fails with `SQLITE_BUSY` while the first holds a transaction across an
`await`. What changed for users of the subpath (double-quoted literals refused,
a BLOB as `Uint8Array`, `bigint` bound) stands in `packages/core/README.md`. The adapter's own
test (`packages/core/test/sqlite-database-adapter.test.ts`) pins each of these
and runs the recognisers (`fullTextDamage.ts`, `isLocalStoreBusy`) against the
adapter's real failures. The package smoke indexes a note through the subpath
and checks that the default entry points reach no `node:sqlite`.

The apps are not affected: the desktop's index runs on `libsqlite3-sys`
through sqlx, the phone's on Capacitor SQLite, and neither imports the subpath.

## Capacitor: the generated native files move with it

`apps/mobile/ios/App/CapApp-SPM/Package.swift` and
`apps/mobile/android/capacitor.settings.gradle` are written by `cap sync` from
what is installed, and committed. The mobile workflows run `cap sync` before
every native build, so a stale copy never reaches a build, but a reader takes
it for the truth: before 8.7.2 the committed `Package.swift` still pinned
`capacitor-swift-pm` 8.5.0 while the app shipped 8.6.3.
`apps/mobile/src/capacitorNativeFiles.test.ts` compares both files with
`node_modules`: the iOS runtime pin, the Android runtime, and every plugin by
name, version and the `@capacitor/core` it was resolved against. An update of
`@capacitor/*` or a plugin, including a Dependabot PR, turns it red until
the files follow: run `pnpm --filter mobile sync` and commit the two files
with the update. This is a deliberate guard, not a flaky test.

Since 8.7 (GHSA-7h4g-wwcm-g79w) the iOS bridge drops a plugin call that
comes from any frame but the main one: nothing reaches the plugin, and the
promise in that frame never settles. Plainva calls plugins from the main frame only. The mail body and the
other `srcDoc` frames run no script (`sandbox` without `allow-scripts`), so
nothing changes for them. A new frame that needs a plugin must ask the main
frame through `postMessage`; it cannot call the bridge itself.
`apps/mobile/src/platform/bridgeMeterContract.test.ts` loads the installed
`native-bridge.js` of both platforms and checks that the bridge meter still
wraps `toNative` the way the bridge calls it.

## Nix inputs: moved by hand before a release

`flake.lock` pins the nixpkgs revision that the flake in `flake.nix` builds
with. Dependabot covers npm, cargo and the workflow actions only, so the
lockfile moves with `nix flake update`. Run it before a release, or when an
advisory names a package the flake pulls in.

## Security audits

The npm audit is `scripts/npm-audit.mjs`, not `pnpm audit`. pnpm 10 asks the
registry's legacy endpoint `-/npm/v1/security/audits`, which npm is retiring:
every answer carries "This endpoint is being retired", and from April to July
2026 it answered HTTP 410. A holding step on it would turn every branch red the
day it goes, with no finding behind it. The script reads `pnpm-lock.yaml`
(format 9.0) and asks the documented bulk endpoint
`-/npm/v1/security/advisories/bulk`. It reads the lockfile with the `yaml`
library the workspace packages already use and checks each version against
the advisory's `vulnerable_versions` itself (no `semver` is reachable from the
root). It proves or refuses: it reads only the five range forms the endpoint
returns (`<V`, `<=V`, `=V`, `>=V <V`, `>=V <=V`, with V a full version, joined
with `||`) and compares prereleases like semver's `includePrerelease`. A
version, in the lockfile or at a bound, is read only if every numeric part
is a safe integer without a leading zero (past 2^53 two different numbers
would compare equal) and no identifier is empty (`1.0.0-rc.`, `1.0.0-a..b`,
which semver does not read either); any other version and any
other form (tilde, caret, x- and hyphen ranges, `>`, partial versions, `*`,
commas, extra spaces) counts as matching and is named in the log. A table of
semver's own verdicts, made once and checked in
(`scripts/npm-audit-oracle.json`, from `scripts/npm-audit-oracle.mjs`, which
always includes every range the registry returned for this lockfile,
`scripts/npm-audit-registry-ranges.json`), holds that in the test; the test
pins the table's counts and SHA-256, raised only with a regeneration. An advisory severity it does not know holds like
"critical". A dependency that does not come from the registry (git, tarball,
`file:`) cannot be audited itself and is named as not audited, but what it
pulls in is read and audited like everything else; an entry the script finds
neither as a registry package nor in the lockfile's snapshots means the audit
did not run, and so does a lockfile with nothing to audit. Large queries go in
parts of 500 names; any part that fails, answers for a name it was not asked,
or is not advisory JSON (an advisory without severity or range included)
means the whole audit did not run. The endpoint lists only names with an
advisory for the versions asked, so a name missing from the answer means no
advisory is known for those versions. It is tested against a fake registry
(`scripts/npm-audit.test.mjs`, run in CI before the audit).

**The canary.** Because the endpoint answers only for names with an advisory,
an empty or cut answer looks exactly like "nothing known". So every part of
the query also asks for one package version with a known advisory, the canary
(`CANARY` in `scripts/npm-audit.mjs`, the one place it is named: package,
version and GHSA id; today `event-stream@3.3.6`, GHSA-mh6f-8j2x-4483, the
malware of 2018, which npm will not withdraw). Its advisory must come back in
every part, in range for its version, or the audit did not run (exit 2,
"the audit did not run: the canary event-stream@3.3.6 (GHSA-mh6f-8j2x-4483)
came back without its advisory in part N"); it is taken out of the answer
before anything is counted, so it is never a finding. What it proves, for
each part: the part was asked, and the registry answered it readably with
the advisories it holds for at least that one name. What it does not prove:
an answer that carries the canary and leaves out everything else would
still pass, so the canary catches an empty, cut or swapped answer, not one
that drops chosen names. The canary is no
package of the project and in no lockfile; should the project ever pull it
in, the audit refuses to run until it is swapped. If that line turns up on
every branch at once while the registry answers otherwise, npm has changed
or withdrawn that advisory: swap the canary for another package version with
an advisory that is not in the lockfile (name, a version inside the
advisory's range, its GHSA id), in `CANARY` and in this paragraph, in one
commit.

**Every morning on main.** CI skips a commit that is already verified, so on
`main` the audit ran only when some branch pushed, and an advisory published
overnight first showed up as a red step on whichever branch pushed next. The
workflow `npm audit (daily)` (`.github/workflows/npm-audit-daily.yml`) runs
the holding step alone on `main` every morning at 4:41 UTC, and by hand
(`workflow_dispatch`): the same command, Node version and step timeout, no
tests, no build. It is not a required check and holds no landing; it creates
nothing. A red run there is read like the step in CI (exit 2 "the audit did
not run", exit 1 "npm audit: FAILED"), by whoever lands on `main`, before
each landing: GitHub tells of a failed scheduled run only the person who
last changed its cron line, so nobody else hears of it. GitHub turns a
scheduled workflow off after 60 days without activity in the repository;
then it has to be turned on again under Actions.

CI runs it twice in the job "Lint, typecheck and scans" (`static`), which the
required check "Checks" waits for:

- **Shipped dependencies, holding:** `node scripts/npm-audit.mjs`. The shipped
  set is every workspace package's `dependencies` and `optionalDependencies`
  and everything they pull in. A high or critical advisory there fails the
  step. An audit that did not run fails it too, and says so apart from a
  finding ("the audit did not run: ..."): a 4xx answer other than 429 at
  once; a 429 or 5xx answer, a network error or no answer within 20 s after
  three attempts (about a minute per part; the shipped set is one part); the
  whole query after 100 s, which ends a running request or pause too
  ("audit exceeded 100 s", well inside the step's three minutes); a body that
  is not the advisory JSON, a lockfile it does not understand, a malformed
  exception table, or any error of the script itself, a `yaml` library it
  cannot load included (exit 2, never the 1 of a finding).
- **All dependencies, report only:** `node scripts/npm-audit.mjs --all
  --report` adds the dev dependencies (build and test tools). It never fails;
  it writes its count by severity into the job summary and a warning
  annotation while the count is above zero. The known findings there (the WebdriverIO 9
  and mocha 10 chain of the native smoke test, `glob` and `minimatch` under
  the lint and build tools) are a follow-up, not exceptions. Once the
  count is zero, drop `--report` so the step holds as well.
- `cargo audit` (job "Rust checks") holds, with each `--ignore` explained next
  to the step.

Evidence from 2026-12-17, while the legacy endpoint still answered (it will
not be repeatable once it is gone): on this repository's lockfile at 0.9.3 the
shipped set the script reads is the same 405 package versions that `pnpm ls
--prod -r --depth Infinity` lists, and the high and critical findings
(GHSA id, package, version) were identical to `pnpm audit --json`: none for
the shipped set, the same 25 for all dependencies. All dependencies at every
severity: the same 40 findings, plus one `pnpm audit` did not know (`katex`
0.16.47 through the test alias `katex-0.16`, low). The same held on seven
probe projects (high in `dependencies`, in `optionalDependencies`, in a
workspace package, only through a dev dependency, in a workspace package
linked only as a dev dependency), each with and without dev dependencies.
(The two probes that ship nothing at all now end in "did not run": an audit
of nothing is not a pass.)

The audit runs on pushes to `feature/**` and on pull requests, not on a
schedule: an advisory published against an unchanged lockfile shows up at the
next push of any branch, and holds that branch until a fix or an exception is
on `main`.

**Exceptions live in exactly one place: the table below.** One row per GHSA id
and package, every cell filled: the date it was added (not in the future), why
the vulnerable code does not run in the app, and what lifts the exception. The
script reads this table; a malformed row means the audit did not run. So
does a date that does not exist (`2026-02-30`), a Since after today (both
read in UTC: a row written between midnight and 1 a.m. CET with that day's
local date is still in the future there), and a row after a blank or indented line, which would
otherwise end the table and drop the rows below it.
`pnpm.auditConfig` (`ignoreGhsas`, `ignoreCves`, ...) in `package.json` or
`pnpm-workspace.yaml` is refused for the same reason, so no second route can
quietly silence a finding. Today the table is empty.

| GHSA | Package | Since | Why it does not apply | Lifted when |
|---|---|---|---|---|
