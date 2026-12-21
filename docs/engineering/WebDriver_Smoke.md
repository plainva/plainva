# Native WebDriver Smoke (hardening P8.2)

Last reviewed: 2026-10-29

The Playwright suites run against a mocked `__TAURI_INTERNALS__` and prove UI
logic, not the native app. The macOS print bug (issue #6) showed exactly what
that gap costs. This document describes the automated native smoke that
closes part of it.

## Tooling decision

**Use `@wdio/tauri-service` (WebdriverIO).** On **Windows and Linux** with its
`external` driver: the service starts a cargo-installed `tauri-driver` in front
of the platform's WebDriver (WebKitWebDriver on Linux, the Edge WebDriver on
Windows) and drives the unchanged debug binary. On **macOS** with its
`embedded` driver — a WebDriver server INSIDE the app
(`tauri-plugin-wdio-webdriver`), the only way to reach WKWebView. That server
is compiled in only by the cargo feature `webdriver-smoke` of the smoke build;
no release carries it (section "macOS" below). The first run of the
native-smoke workflow (2026-09-29) had asked for the embedded driver without
the plugin and failed; Linux and Windows have used the external driver since.

## Scope of the smoke (keep it small and boring)

One session, the cases in order, `apps/desktop/wdio/smoke.e2e.ts`:

1. **S1** — the binary starts and opens a prepared throwaway vault.
2. **S2** — a new note, a typed marker, the marker in the file on disk.
3. **S3** — spell checking: the editor is handed to the platform's checker
   (`spellcheck="true"` with the device switch on); on macOS also the
   WebView's own setting (issue #135).
4. **S4a** — the global quick capture is switched on and a shortcut recorded
   (issue #123). **S4b** (macOS) — the recorded shortcut, pressed with the
   Finder in front, opens the capture window three times in a row, each time
   visible and empty; a real click on its x (the driver standing on the main
   window) closes it for real. **S4c** (macOS) — the same with a tray icon
   registered (#210); S4b is its control. Both write a step log with the app's
   process id to the job log; on a failure the macOS job also keeps the app's
   standard error (`app-stderr.log`), crash reports and what launchd and
   RunningBoard said about the process's end. **S4d** (macOS) — with a tray
   icon, the main window closed into it, text typed in the capture window and
   Plainva hidden as a whole (Cmd+H): the next press brings the application
   and the same window back with the text, never an empty one, and the main
   window stays in the tray. Before #210 the press did nothing there: tao's
   `set_focus` acts only on a visible window (tao 0.37.1,
   `platform_impl/macos/window.rs:675-683`), and no window of a hidden
   application is visible.

   Once, in the first macOS run of S4c (run `50375145523`, 18.12.2026), the
   app's process ended without a trace when the capture window closed the
   second time; the driver stood on that window and clicked its x. It did not
   come back: not in 36 rounds of S4b and S4c with a real click (six runs:
   `50385943953`, `50390585505`, `50398007554`, `50398019684`, `50398032021`,
   `50415232591`; plus S4d once in the last), 5 rounds of the driver closing
   its own window with a pause (S9, `50390585505`) and 30 without one (S9b,
   ten in each of the three runs at `a070edfe0`), one process id per run
   throughout. S9 and S9b stay in the spec behind the
   `driver_close_probe` input of a manual dispatch (`paused`, `immediate`; off
   in every other run). Should it happen again, the artefacts above say how
   the process ended.
5. **S5** (Linux, macOS) — the note moves into a second window, which shows it
   and writes to the file (#86).
6. **P1, P2** (macOS; `apps/desktop/wdio/print.e2e.ts`) — print /
   save as PDF of a long note into a PDF file; see "Print / save as PDF"
   below.

The spec switches to the main window explicitly once at the start: without
that the service looks for the active window before every find and click,
through a helper plugin (`tauri-plugin-wdio`) this app does not carry, and
waits five seconds for it each time.

Together that exercises window creation, the real fs plugin, the atomic write
command, the SQLite index, the global-shortcut plugin and the multi-window
write path. The proof of a write is the FILE, read by the test process — not
the window after a restart (see "State on 2026-10-06"). OS dialogs (print,
keychain prompts, folder pickers) can NOT be driven by WebDriver — those stay
in the manual §6 of the Release Gate Checklist. Printing is covered up to the
panel itself: the smoke build prints to a file in its place (P1, P2).

## How to run it

From the repository root, build the app once, then run the smoke:

```bash
# Linux / Windows (Windows adds --config src-tauri/tauri.smoke.conf.json)
pnpm --filter desktop exec tauri build --debug --no-bundle
# macOS: the app bundle, with the embedded WebDriver server
pnpm --filter desktop exec tauri build --debug --bundles app --features webdriver-smoke,print-smoke --config src-tauri/tauri.smoke.macos.conf.json

pnpm --filter desktop test:native           # wdio run ./wdio.conf.ts
```

Files:
- `apps/desktop/wdio.conf.ts` — `@wdio/tauri-service`: `embedded` on macOS
  (the executable inside `Plainva.app`), `external` with
  `autoInstallTauriDriver` elsewhere; mocha; the binary path (override with
  `PLAINVA_TAURI_BINARY`; `PLAINVA_TAURI_PROFILE` picks debug/release).
  `onPrepare` creates a THROWAWAY vault and writes the Tauri store
  (`<appData>/plainva-settings.json` — the store plugin resolves against the
  app DATA dir, which on Linux is not the config dir) with `lastVaultPath`,
  `autoOpenLastVault: true` and the spell checking switch on, so the app opens
  the vault on launch without the OS folder picker; `onComplete` deletes the
  vault. A failed case leaves a screenshot and the page source in
  `wdio-logs/`, on macOS also the whole screen and the app's unified log.
- `apps/desktop/wdio/smoke.e2e.ts` — the cases above; `wdio/macos.ts` — real
  input on macOS.
- `.github/workflows/native-smoke.yml` — jobs `linux`, `windows`, `macos`
  (triggers in "macOS" below).
- `apps/desktop/scripts/check-webdriver-server.sh` — is the embedded server in
  a built binary.

Notes:
- `tauri-driver` is installed with cargo on first use (the workflow sets up
  Rust), the Edge WebDriver is managed by the service on Windows, Linux needs
  the WebKitGTK WebDriver: `webkit2gtk-driver` up to Ubuntu 24.04,
  `webkitgtk-webdriver` from 26.04 on (the workflow installs whichever the
  image offers).
- Not run in the mocked Vitest/Playwright harness (no native build there).

## Status

- [x] Tooling decided and documented (this file); checklist §7 references it.
- [x] Scaffold committed (B2): `wdio.conf.ts`, `wdio/smoke.e2e.ts`, `test:native`
  script, `@wdio/tauri-service` devDep, `native-smoke.yml` dispatch workflow.
- [x] First dispatch (2026-09-29): both jobs failed before the smoke itself —
  first on mismatched Tauri halves (`tauri-plugin-http` 2.7 vs
  `@tauri-apps/plugin-http` 2.6; fixed, and `tauriVersionPairs.test.ts` now
  compares every pair in the regular CI), then on the embedded driver the
  scaffold asked for without its plugin (now the external driver).
- [x] First green run on Windows and Linux (2026-10-06, below).
- [x] macOS: the embedded driver in a smoke-only build and a `macos-latest`
  job (2026-10-29, section "macOS").
- [ ] macOS probation: five green runs in a row, then the release blocks on
  it like on Linux and Windows (`macos_may_fail` out of `release.yml`).

## State on 2026-10-06: green on Linux and Windows

Run 37462811787 was the first in which both jobs passed. Six dispatches got there, and each one answered one question:

- **The spec addresses the ribbon by test id.** "New note" was the only ribbon entry without one and was searched by its label; it now carries `data-testid="ribbon-new"`.
- **A fresh profile opens with a dialog over the ribbon.** The click was intercepted; the spec closes dialogs with Escape before it starts.
- **"New note" asks for the name first**, in a field in the file tree. The spec names the note; before that no editor ever appeared.
- **On WebKitGTK, global key actions do not reach the editor.** The note file was created and stayed empty while the same steps passed on Windows. The marker is sent to the editor element (`addValue`).
- **The proof is the file on disk, not the window after a restart.** `browser.reloadSession()` never came back on the first run that reached it. The cause is not established — a second launch meeting the first one's single-instance lock is a suspicion. The spec asserts what only a native run can show, that the typed bytes are in the vault; session restore stays with the mocked suites.
- **Windows needs a smoke build.** `session not created: DevToolsActivePort file doesn't exist` had one cause, measured by starting the binary the way the driver does and printing the WebView's command line: the WebView library (wry) always sets the browser arguments itself, so the `--remote-debugging-port` the Edge driver passes through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` never reached the browser process (its user data folder, passed the same way, did). The Windows job therefore builds with `src-tauri/tauri.smoke.conf.json`, which puts the port into the window's `additionalBrowserArgs`. No release build uses that overlay, and it must stay that way: a release binary with an open debugging port would hand the WebView to any local process.

Still in the workflow: a step that starts the Windows binary on its own and reports what it finds (never fails the job), a screenshot and the page source of a failed step, and the driver log — all uploaded when a run fails.

**macOS:** not covered then. Only the embedded driver reaches WKWebView and it needs `tauri-plugin-wdio-webdriver` in the binary; decided on 2026-10-06 not to add that until this workflow had been green for a while — done on 2026-10-29, next section.

## macOS: the embedded driver in a smoke-only build (since 2026-10-29)

No external driver reaches WKWebView, so the macOS job uses the service's
**embedded** driver: a W3C WebDriver server inside the app,
`tauri-plugin-wdio-webdriver`, from the same repository as
`@wdio/tauri-service` and on the same version (1.5.1; both pinned exactly,
`src/tauriVersionPairs.test.ts` keeps them together).

That server is a full remote control of the app on `127.0.0.1:4445`, so it is
in exactly one build:

- **Cargo feature `webdriver-smoke`** (`src-tauri/Cargo.toml`): the crate is an
  optional dependency, and `lib.rs` registers the plugin under
  `#[cfg(feature = "webdriver-smoke")]` only — never under `debug_assertions`,
  so a developer build (`tauri:isolated`) opens no port.
- **Smoke build** (`native-smoke.yml`, job `macos`): `tauri build --debug
  --bundles app --features webdriver-smoke --config
  src-tauri/tauri.smoke.macos.conf.json`. The overlay empties the update
  sources and builds no updater artefacts; windows and identifier stay the
  release ones. The plugin needs no capability (it registers no commands).
- **The app bundle, not the bare binary**: only inside `Plainva.app` does the
  process run with the bundle identifier `com.plainva.desktop`, and with it
  the defaults domain the spell checking of issue #135 is stored in. The
  service starts the path it is given as a process, so `wdio.conf.ts` points
  it at `Plainva.app/Contents/MacOS/<binary>`.
- **Two locks**: `src/webdriverSmokeIsolation.test.ts` (runs with the desktop
  unit tests) fails a default feature, an ungated registration, a capability,
  a configuration or a release workflow that names the server.
  `scripts/check-webdriver-server.sh` reads what was built: every release leg
  runs it on the binary it ships and stops the release if it finds the
  server; the smoke build runs it with `--expect-present` as the positive
  control, the Linux and Windows smoke builds (no feature) as the negative one.

### Synthetic and real input

The embedded driver's input is **synthetic**: a click is `el.click()` followed
by `el.focus()`, keys are `KeyboardEvent`s handed to `dispatchEvent`, text goes
in through `execCommand('insertText')` or the native value setter. That proves
what the page does with an event — not that a person's event arrives. Issue
#123 (a clicked button gets no focus in WebKit on macOS, so the shortcut
recorder heard nothing) would have passed it unseen, and a system-wide
shortcut is no page event at all.

Where only a real event proves something, the spec goes through the system
(`wdio/macos.ts`, built into macOS, nothing installed): a mouse click posted as
a CoreGraphics HID event from JavaScript for Automation, keys and window order
through System Events. On GitHub's macOS runners `/usr/bin/osascript` holds the
Accessibility and Automation rights for that in the runner image; if an image
takes them away, the case fails with the system's words ("not allowed
assistive access") and a pointer here. The fallback would be Appium Mac2 — a
new dependency, decided separately.

### What the cases prove

| Case | Linux | Windows | macOS | Proves |
|---|---|---|---|---|
| S1 start, vault opens | yes | yes | yes | start, store, index |
| S2 note typed, marker in the file | yes | yes | yes (real Return and typing) | the write path down to the disk |
| S3 spell checking | attribute | attribute | attribute + `defaults read … WebContinuousSpellCheckingEnabled` = 1 | #135 at its cause, not at the attribute |
| S4a quick capture on, shortcut recorded | driver input | driver input | real click, real keys | #123 with real focus behaviour; the system accepts the key |
| S4b shortcut from the Finder opens the capture window, three times | — | — | yes | the system-wide key reaches the app; a really closed window comes back |
| S4c the shortcut again and again with a tray icon | — | — | yes | #210: only the central window hides on close; a reopened capture window is shown and empty |
| S4d shortcut after Cmd+H, text in the capture window, main window in the tray | — | — | yes | #210 review: a hidden app comes back with the same window and its text; the main window stays hidden |
| S5 note in a second window writes to the file | yes | — (see below) | yes (real typing) | #86, the second window's write path |

S5 does not run on Windows, and not because of the app: the Windows smoke
build gives the main window a WebView2 debugging port in its browser
arguments (`tauri.smoke.conf.json` — the Edge driver reaches the WebView no
other way), and WebView2 refuses a second WebView with different arguments in
the same data folder. A window opened at run time has the default arguments,
so in that build the second window is never created (measured 2026-10-29: the
app's own window list held `main` alone). Release builds give every window the
same arguments.

On macOS the embedded driver's synthetic input fell short twice more
(2026-10-29), so the spec uses real input there for every step a person's
keyboard decides: its Enter reaches a field's key handlers but never submits
the field's form (implicit submission is for trusted keys only), so S2 names
the new note with a real Return; and its text (`execCommand('insertText')`)
reached CodeMirror in one run and not in the next, so S2 and S5 click into the
editor, go to the end of the note with Cmd+Down and type through System
Events. What still goes through the driver on macOS — opening the settings,
the switch, the menu, reading the page — is page logic, not input behaviour.

Not proven: that WebKit actually draws the red line (only on a screenshot),
the print panel itself, keychain and folder picker (OS dialogs, §6 of the Release Gate
Checklist), macOS versions older than the runner's, and session restore after
a restart.

### When it runs, and what blocks

`native-smoke.yml` runs on demand, every Monday, on a push to `main` that
touches `src-tauri/`, `wdio/`, `wdio.conf.ts`, the binary check or the
workflow, and from `release.yml` for every release — parallel to the build
legs. A red Linux or Windows smoke turns the release run red. macOS is on
**probation** until it has been green five runs in a row: the release calls
it with `macos_may_fail`, the job runs and its result goes into the release
record, but it does not stop the release. It is not a required check for
`main`.

## Print / save as PDF (since 2026-12-19, issue #209)

On macOS "Print / Save as PDF…" could give one page of the app window instead
of the note. The page prints a CLONE of the read view in a body-level host
(`src/services/printView.ts`, print styles in `src/App.css`), and AppKit
renders the job a second time when the person clicks Save — from the page as
it is THEN (WebKit's `WKPrintingView`). The native command used to answer
when the panel opened, and the page removed the host 60 s later: whoever
stayed longer in the panel printed the app.

Since then the command answers when the operation has ended
(`src-tauri/src/print_native.rs`, AppKit's `didRunSelector`), the page keeps
the host exactly that long (no timer), and the print styles depend only on
the host being there, not on a flag or on what the window shows: every child
of `<body>` other than the host is hidden, the app's root as much as a portal
or a toast. A failed print raises `PrintFailed` and the menu path hands it to
the caller (`printFromMenu`); on macOS there is no fallback to the page's
`window.print()`, which WebKit ignores there.

A second print while one is pending asks the native side first
(`print_in_progress`) about the earlier print's ticket — every print carries
a fresh id from the page. The answer is "over" only when that is proven:
AppKit called the operation's `didRunSelector` (the answer never reached the
page), or AppKit released the operation without calling it (the delegate
holds a weak reference to it, read on the main thread only). Everything else
is "running": the panel open; the job rendering after the panel has closed,
when no print panel hangs at the window — the sheet decides nothing; a ticket
the native side has not seen yet (a second print right after the first); a
question that fails or is asked off the main thread. While the earlier print
runs, a second print starts nothing and touches no host: a job renders from
the page as it is then, and two hosts would both print. Only a print proven
over is let go — its host goes, a late answer from it changes nothing — and
the new print starts. The native side holds the same rule for every caller:
it refuses to start an operation at a window where one still runs, so two
jobs never render from one page (a page reloaded while a job renders gets an
error, not a second job). Known limit: an operation that AppKit keeps without
ever answering keeps the print running, and further prints do nothing until
the page reloads — as before 0.9.4.

Each print starts from a copy of the shared print settings, and what the
person chooses in the panel holds for that print only. Handing the choices
on with `NSPrintInfo.setSharedPrintInfo` after a successful run was tried:
the shared settings carried the chosen scale right after the run and were
back to the default at the next print (run `50698985174`), so it is not
built.

The smoke cannot drive the print panel. A build with the cargo feature
`print-smoke` (only the macOS job of `native-smoke.yml` builds it;
`src/printSmokeIsolation.test.ts` keeps it out of every other build, the
release and the Labs configs) has the command
`smoke_print_to_file(path, dwellMs, panel)`: the next print saves to `path`
— after `dwellMs`, which stands for the time a person spends in the panel;
with `panel` the real panel opens as a sheet and the hook ends it with OK
after `dwellMs`. `smoke_print_options(holdAnswer)` shapes the next operation
only: a held answer stands for a print whose answer never reaches the page — the operation has
ended natively (`smoke_print_release_held` ends the page's wait without an answer). Everything else is the real export: the menu path
(`plainva-print-active` → `printElement`), the host, its teardown, the
operation and its end.

- **P1** — a long note (120 sections) printed at once: the PDF has at least
  three pages, the note's first and last line, no text of the sidebar (a note
  named `print-decoy-sidebar`) and none of a toast-like element appended to
  `<body>` (`print-decoy-portal-3b8e`).
- **P2** — the same with 65 s in "the panel", past the old deadline. Before the fix P2 printed one page of the
  app (run `50408168863`); since then both print the 16 pages of the note.
- **P3** — a print whose answer is held (it ended natively, the page never
  hears), then a second print: the native side says nothing runs, the second
  prints the note, and the late end of the first changes nothing on the page.
- **P4** — the real panel as a sheet: while it is open the native side says
  a print is in progress, a second print is the same print and the host
  stays; when the sheet ends, the operation answers once and the host goes.
  Ending the sheet from outside (`endSheet:returnCode:` with OK) does not run
  the job — no PDF, the operation answers "not completed" (run
  `50679600809`) — so that the note prints whole after time in the real
  panel is not proven by the smoke; P2 stands in for that time.
- **P5** — a second print while the first job renders, with the progress
  panel on as in a real print (P1–P4 run without it, so they say nothing
  about a sheet while a job renders): the native side says the print is in
  progress before the first job answers, the second print is the same print
  — one operation, one host —, and the PDF is the whole note. The long
  note's job renders for about 2 s (P1's PDF is written about 2 s after the
  print); the page asks over and over from the moment the print starts, no
  clock decides, and a job that ended before the first question makes P5
  red, never silently green.
  The native log notes at each question whether a sheet hangs at the window.
- **P6** — a note of 1000 sections (136 855 characters), opened in the live
  view and printed, prints whole (its last paragraph is in the PDF) and once,
  after its read view is drawn; `print.json` also records how long that view
  took (`readerDrawnMs`), the number behind the print's deadline
  (`READER_WAIT_MS` in `apps/desktop/src/services/printWhenReady.ts`, 20 s;
  measured on 2026-12-21, run `50874748904`: 648 ms, print started after
  591 ms, PDF of 144 pages after 1.6 s). Until
  0.9.4 the print looked for the read view after two frames, and such a note
  silently printed nothing (runs `50810150394`, `50810170160`, `50825329753`).

The PDF is read with PDFKit; `wdio-logs/print.json` records pages, first and
last line, the page's view of the print and the native side's log
(`smoke_print_log`). Windows and Linux are not covered. WebView2 cannot print
a page's `window.print()` to a file without its dialog; that the call blocks
the page's script until Chromium's preview is done, and that the preview
draws from the live page rather than a copy, is read from Chromium's source
(whether WebView2 takes that path is unproven). On the Linux runner the page's
`window.print()` returns at once and WebKitGTK never raises its `print`
signal (runs of 2026-12-19, before and after the fix), so a print-to-file
hook there has nothing to catch; that a page's print is synchronous on a
Linux desktop is read from WebKitGTK, not proven here.

## Updater signature test (since 2026-11-11)

Does the app refuse an update that is not what the Plainva project signed?
Open since v0.1.0 (stability plan R11, finding S12), now a job of
`native-smoke.yml` (`updater-signature`, Linux and Windows) against a
**debug build** of the commit. `release.yml` calls the workflow for every
release (not for a `rebuild_windows_tag` run). The draft is published by
hand, and since 2026-11-17 `updater-manifest.yml` moves the fixed
`latest.json` only when both jobs are green in the release run of exactly
that tag; it waits for them while they run
(`apps/desktop/scripts/updater-signature-gate.mjs`). The release checklist
still asks to look at both jobs before publishing. Spec `apps/desktop/wdio/updater-signature.e2e.ts`, launcher
`apps/desktop/wdio.updater.conf.ts`, fixtures
`apps/desktop/scripts/updater-signature-fixtures.mjs`.

How it is built: the fixture script makes two minisign key pairs for this run
(`trusted`, `foreign`; never the release key, no secret anywhere), signs the
update files with the Tauri CLI (`tauri signer sign --app-version`, the signer
a release uses) and writes one manifest per case plus a build overlay with
the trusted public key and ONE endpoint, `http://127.0.0.1:1479/latest.json`.
The job builds the debug binary with that overlay; the launcher serves the
address before the app starts, and the spec picks the manifest per case. The
overlay carries no `dangerous…` flag: a debug build accepts a plain-http
endpoint with a warning; a release build refuses one when it reads its
configuration (tauri-plugin-updater `validate_endpoints`, read from its source,
not run here). The release configuration, and every configuration a workflow,
script or package script hands a build, is held to the project's key,
`requireSignedVersion`, https and no `dangerous…` switch by
`apps/desktop/src/updaterTrust.test.ts`. The fixture script empties only a
folder it made itself (a marker file), and the launcher refuses to run outside
CI on a machine where Plainva's settings exist: the test app carries the
release identifier, and the smoke's preparation writes those settings.

| Case | Offered | Expected |
|---|---|---|
| U1 | the start-up prompt; one byte of the file changed | refused through the app's own toast with **updateRefused**, app running, program file unchanged |
| U2 | the genuine file, signed with the trusted key for 9.9.9 | **accepted** — downloaded and verified (positive control) |
| U3 | one byte changed | refused: "The signature verification failed" |
| U4 | signed with the foreign key | refused: "…created with a different key…" |
| U5 | the signature of another file | refused: "The signature verification failed" |
| U6 | 0.0.1, and the running version | not offered |
| U7 | 9.9.9 announced, file signed for 9.9.8 | refused: signed version mismatch |
| U8 | a signature that names no version | refused (`requireSignedVersion`) |
| U9 | U3–U5, U7, U8 through Settings → About & diagnostics → Updates | refused after the download with **updateRefused**, install button gone; 0.0.1 shows "You are up to date." |

A refusal counts only after the app downloaded the file (the launcher
records every request), and in U3–U8 only for the plugin's own reason (the
spec checks its words); U1 and U9 check the sentence the person reads. U2–U8 call the plugin's commands `check` and `download` in
the app's window: `download_and_install`, which the app runs, is `download`
(where the signature is verified) followed by `install`. U2 stops before
`install`, because on the bare debug binary an install would write the
downloaded bytes over the running program. Each case prints one line
`[updater-signature] <case>: ACCEPTED|REFUSED|NOT OFFERED (…)`; the job
uploads two pictures of the refusal (`evidence-*.png`).

What holds per system: the check is the same code everywhere —
`Update::download` verifies the bytes against the configured key and the
signed version before any installer runs, and the installer formats (NSIS
`.exe`/`.msi` on Windows, `.app.tar.gz` on macOS, AppImage/`.deb`/`.rpm` on
Linux) only differ after it. Proven is the download and its verification in
a debug build on Linux and Windows; not run are macOS (its driver needs the
smoke feature build), the release build and the install step itself.

Run it locally (Windows adds the smoke overlay; the launcher refuses where
Plainva is set up):

```bash
node apps/desktop/scripts/updater-signature-fixtures.mjs /tmp/updater-test
pnpm --filter desktop build
pnpm --filter desktop exec tauri build --debug --no-bundle --config /tmp/updater-test/tauri.updater-test.conf.json
PLAINVA_UPDATER_TEST_DIR=/tmp/updater-test pnpm --filter desktop test:native:updater
```
