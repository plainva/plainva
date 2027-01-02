# Release Gate Checklist

Last reviewed: 2026-12-08 (release forms: the weekly release has a blog post in ten languages and social posts on all six channels; only a hotfix goes without). Before: 2026-12-02 (release forms: the weekly release with its automated gate); 2026-11-16 (the Windows signature check as a script of its own; recovery of drafts older than that script); 2026-10-30 (the release gate replaces the per-platform unit run; recovery of Windows artifacts from an existing draft).

For every public release, record the actual automated test, native build, signature, artifact and publication results in the maintainer workspace's release protocol. Since 2026-09-07, the maintainer tests native scenarios freely and reports findings; new manual acceptance checklists are no longer required. The scenarios below remain historical reference material, rather than a blank checklist to copy.

The desktop workflow allocates one draft before starting its platform matrix and passes the resulting `releaseId` to every Tauri build. Runs for the same ref are serialized. `apps/desktop/scripts/prepare-release.mjs` reuses only an unambiguous draft for the exact commit and refuses published releases or different sources; manual build checks create no release. This prevents the concurrent draft creation seen during 0.8.2. Before publication, verify the full platform asset set and every updater URL/signature against the chosen release; green build jobs alone do not establish that all artifacts ended up together.

A release does not run the unit suite again. Its first job, `release-gate` (`apps/desktop/scripts/release-gate.mjs`, read-only token), resolves the tag's commit and stops the run unless that commit is on `main` and the four checks branch protection requires — "Checks", "WebKit editor regression", "Rust checks" and "Analyze (JavaScript/TypeScript)" — passed on exactly that commit; for each check the run that finished last decides, and while one is still running the gate waits up to 45 minutes. No draft is allocated and no platform leg or native smoke starts before the gate is green. Until 0.8.6 every platform leg repeated the full unit suite first (about 50 minutes on Windows, twice past the job's limit before the app was built), although `main` only takes a commit whose CI is green. Ordinary manual runs (`workflow_dispatch` without `rebuild_windows_tag`) release nothing and are the only runs that still execute the pre-flight — lint plus every unit-test suite sequentially with one worker per suite — on all three systems, which keeps the macOS FSEvents path checkable on demand; the existing optional AppImage test build remains separate.

To recover Windows artifacts after a release-workflow correction, explicitly dispatch `release.yml` with `rebuild_windows_tag=vX.Y.Z` from the corrected workflow revision. The prepare job checks out that tag separately, resolves its exact commit and verifies all product versions. Recovery requires an existing unpublished desktop draft with the same commit and release notes; it cannot allocate a new draft or overwrite a published release. The release gate holds the tag to the same rule (on `main`, required checks green). Only Windows runs, checks out the resolved source SHA, builds and signs its artifacts in that existing draft. Record both the workflow revision and the actual build source in the release protocol; a recovery run's `head_sha` identifies its workflow revision. Tags and already delivered platform builds remain unchanged. The original failed run stays part of the evidence, alongside the successful platform jobs and recovery run. A recovery builds from the tag's source but runs the steps of the corrected workflow revision: every script those steps call from the checked-out source must therefore exist at the tag. Since 2026-11-16 the Windows path calls `apps/desktop/scripts/expected-bundles-check.mjs` (every release file was built), `apps/desktop/scripts/verify-windows-signatures.ps1` (signature check) and `apps/desktop/scripts/check-package-entry.ps1` (the installers start the app), so a draft whose tag predates those scripts (any tag before 0.9.0) cannot be recovered with a newer workflow revision without first giving those steps back to that run — there is no such draft today. The same holds for any script a later step adds.

> Historical note: v0.1.0–v0.1.2 shipped before this process rule existed; their
> gates were exercised ad hoc (install smokes on Windows/Linux, updater
> round-trip verified via the public `latest.json`, macOS untested for lack of
> a device — which is exactly how the macOS print bug in issue #6 slipped
> through). Starting with the next release the filled-in copy is mandatory.

## Release forms

Since 0.9.1 (2026-12) releases run on a weekly to fortnightly train under `v0.9.x`: the train carries what is on `main` at the landing cut. There are three forms. Everything this checklist asks of a full release still applies to a full release; the weekly form only says which parts a weekly release may leave out. Since 2026-12-08 every release but a hotfix has a blog post and social posts: a release that nobody hears about does not reach anyone.

| | Weekly release (the regular case) | Full release | Hotfix |
|---|---|---|---|
| When | every one to two weeks, with what is on `main` | when a large feature ships and gets a blog post | out of turn, at once |
| What's New entry (section 8) | **required**, ten languages; without a new feature one general highlight | required | required (minimal-hotfix rule in section 8) |
| `blogUrl` and blog post | **required**: blog in ten languages, `blogUrl` and `blogLanguages` in the catalog entry, so the store notes carry the link | blog in ten languages, `blogUrl` must resolve | none; the entry carries `hotfix: true` and no `blogUrl` |
| Store notes, GitHub release notes | required (store notes from the catalog) | required | required |
| User guide | every user-visible change, all ten languages | same | same |
| Replies to reporters of fixed issues | required | required | as far as they apply |
| Social posts (section 10) | **required**, all six channels | required, all six channels | no |
| Landing page | where the release changes what it says | required | no |

**The gate of a weekly release is the automated part:** CI green on the release commit with every required check (section 7), the release run's `release-gate`, the native smoke, the updater manifest and its signatures, the AppImage on six distributions, the bundle and core performance gates, and the rehearsal of the release workflow (`release.yml` with `rehearsal`) on the candidate. The manual parts — install smoke (section 1), update round trip (2), sync round trip with real providers (3), backup and restore (4), the kill drill (5), OS dialogs (6), encrypted workspaces (9) and multiple windows (12) — are due only where the release touches that area; the release record names which areas were touched and which manual parts ran for them. A full release runs them as before.

**Stores:** a store review that is still waiting does not hold a release; the release goes out on every platform whose build is ready, and the store build follows with the same version. A platform whose build or publication fails does hold it: a release is one release for every platform, and a failed platform is fixed, never left behind while the rest ships.

## Prerequisites (one-time, before the first release)

- [x] Updater key pair generated (`pnpm tauri signer generate`, offline) and the PUBLIC key entered in `apps/desktop/src-tauri/tauri.conf.json` under `plugins.updater.pubkey` (replaces `UPDATE_ME`). *(Done for v0.1.0, 2026-07-08.)*
- [x] GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`) set; the private key is kept OFFLINE only. *(Done for v0.1.0.)*
- [x] `release.yml` builds signed artifacts including `latest.json`. *(Verified live: updater endpoint returns HTTP 200 since v0.1.0.)*
- [x] The updater reads the manifest from the fixed address `https://github.com/plainva/plainva/releases/download/updater/latest.json` first (permanent pre-release `updater`, rewritten by `updater-manifest.yml` on every published desktop release); the `latest` label path is only the fallback. *(C35, 2026-09-04. Guard: `apps/desktop/src/updaterEndpoint.test.ts`.)*
- [x] macOS OS code-signing (Developer ID) and notarization wired. *(Done for v0.4.1.)*
- [x] Windows OS code-signing via Azure Artifact Signing wired: certificate profile `plainva` (account `plainva-signing`, North Europe), secrets `AZURE_CLIENT_ID`/`AZURE_CLIENT_SECRET`/`AZURE_TENANT_ID`, `tauri.signing.conf.json` loaded on the Windows leg. *(Set up 2026-08-11; first signed build still unproven — see section 1.)*
- [ ] **Two expiry dates that fail this pipeline silently and late:** the Entra client secret (**2028-08-11**) and the identity validation behind the certificate profile (**2028-10-23**). Renew before, not after.

## 1. Install smoke test on three operating systems

Per OS: install the installer from the release build, start the app, open a test vault, create/edit/delete a note, quit the app and restart it (the last vault loads, or the splash screen appears, depending on the opt-in).

- [ ] Windows 10/11 (`.msi`/`.exe`; Start menu entry is named "Plainva", taskbar icon correct)
- [ ] Windows signature present: right-click the installer → **Properties → Digital Signatures** shows a valid entry for "Marco Kammradt", and the UAC prompt names Plainva rather than an unknown publisher. SmartScreen may still warn until download reputation builds — that is expected, not a failure. What the warning must show is the identity: **More info** names "Marco Kammradt" and offers **Run anyway**; "Unknown publisher" there means the signature is missing, not merely unproven.
- [ ] **The signature carries a timestamp** — measure it, do not assume it. On the downloaded file:
      `powershell -c "$s=Get-AuthenticodeSignature '<installer>'; $s.Status; $s.SignerCertificate.NotAfter; [bool]$s.TimeStamperCertificate"`
      Expect `Valid`, a `NotAfter` that may already be **in the past**, and `True` for the timestamp. Azure Trusted Signing issues short-lived certificates (days), so the timestamp is the only thing keeping the signature valid after they lapse — an untimestamped build passes a same-day check and breaks for every user a few days later. Verified this way for 0.6.6 on 2026-08-18: signer `CN=Marco Kammradt`, issuer `Microsoft ID Verified CS EOC CA 03`, certificate expired 2026-08-17 16:06, status still `Valid`.
      Since 0.6.7 the release workflow itself asserts this on the Windows leg ("Verify Windows signatures carry a timestamp"): every installer *and* the application binary must be `Valid` and timestamped, or the cut fails before anything is published. The manual measurement below stays — it is the only one that looks at the file a user actually downloads — but a forgotten check can no longer ship. Confirmed again for 0.6.7 on 2026-08-20: the signer expired **the day after the cut** (`NotAfter 2026-08-21 15:50`), and the signature is `Valid` solely because of the timestamp.
- [x] The **application binary is signed too**, not just the installer — this had been open since 0.6.6 and is now settled. Proven at 0.6.7 by extracting the NSIS archive (`7z x` — the file sits flat at the archive root, which is what the 2026-08-18 attempt got wrong) and measuring: `plainva-desktop.exe`, `Valid`, `CN=Marco Kammradt`, timestamped. The build log confirms the mechanism — Tauri signs the binary *before* packaging it into both the MSI and the NSIS installer, so the same signed bytes land on disk. Since 0.6.7 the release workflow asserts this on every build rather than leaving it to a post-hoc check.
- [x] The **installed** binary is signed as well — measured on a real 0.6.8 installation on 2026-08-24: `%LOCALAPPDATA%\Plainva\plainva-desktop.exe` and `uninstall.exe`, both `Valid`, `CN=Marco Kammradt`, both timestamped. This closes the last part that an archive extraction could not answer.
      Two names this list got wrong before, so nobody loses an hour to them again: the binary is **`plainva-desktop.exe`** (the Cargo bin name — `mainBinaryName` is not set, `productName` only affects the display name), and the install directory is **`$env:LOCALAPPDATA\Plainva`**, *not* `…\Programs\Plainva` as guessed here until 2026-08-24. Both errors produce "file not found", which reads exactly like "not signed". Take the path from the registry rather than assuming it:
      `powershell -c "(Get-ItemProperty HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\* | ? DisplayName -like '*lainva*').InstallLocation"`, then `Get-ChildItem <dir> -Filter *.exe | % { Get-AuthenticodeSignature $_.FullName }`. Renaming never invalidates an Authenticode signature — this is about finding the file, not about validity.
      The same run showed the certificate expiring **that very day** (`NotAfter 2026-08-24`), with the signature still `Valid`: the timestamp is what carries it. That is the rule above, observed on a shipped install rather than argued.
- [ ] If this is the first signed Windows release: the "not code-signed / SmartScreen" wording in `README.md`, on the website landing pages (all ten languages) and in the user guide is corrected in the same release. Until a signed build ships, those texts are still true and must stay.
- [ ] macOS (`.dmg`; signed and notarized, so a plain double-click must work; window title "Plainva")
- [ ] Linux (`.AppImage`/`.deb`; note the keychain fallback hint, ADR 0005)

### 1a. The supported floor still says what it does

The window is drawn by the system's web engine, so the engine sets the floor: **Safari 16.4 /
WebKitGTK 2.40**, declared as macOS **13.3** — on macOS the WebView is a system component and moves
with OS updates, not with Safari, so the system version decides the engine (issue #46 was reported
twice from the same Mac to establish that; Monterey stops at Safari 15.6.1 however current its
Safari is, and Ventura reached 16.4 at 13.3). Several places carry that number and a ratchet holds
them together — but the ratchet cannot check the outside world.

The phone carries the SAME bar, because it ships the same shared packages: **iOS 16.4**, which on
iOS is the whole answer — the engine ships with the system and no separately installable browser
can run ahead of it. Android has no version to declare: its WebView is an updatable component, so
the boot guard is the only thing that can tell a user below the floor, and the only fix it can name
is "update Android System WebView".

- [ ] `minimumSystemVersion` in `tauri.conf.json`, `build.target` in `vite.config.ts` and the
      requirements in README / website / user guide still name the same floor.
- [ ] `IPHONEOS_DEPLOYMENT_TARGET` in `apps/mobile/ios/App/App.xcodeproj/project.pbxproj` names the
      iOS floor in EVERY build configuration, and the mobile page of the user guide names it too. Both are ratcheted (`floorConsistency.test.ts`); the App Store listing is
      not — it takes the number from the deployment target, so check the listing once after a move.
- [ ] If the floor moved this release: BOTH boot guards (`apps/desktop/public/boot-guard.js`,
      `apps/mobile/public/boot-guard.js`) moved with it. They are the only thing a user below the
      floor ever sees.
- [ ] `pnpm --filter desktop build && node apps/desktop/scripts/scan-engine-floor.mjs` reports no
      fatal finding in the startup chain. It finds known violations from a hand-maintained list — a
      clean run means "nothing known is wrong", not "verified".
- [ ] Same scan for the phone: `pnpm --filter mobile build && node apps/desktop/scripts/scan-engine-floor.mjs mobile`.
      The phone ships the same shared packages, so it carries the same bar — and it is the shell
      where the bar bit: lookbehind sits in ITS startup chain, which is what iOS 16.4 enforces.
- [ ] Ideally, once per floor change: start the build on a machine at the floor. Issue #46 was a
      blank window for exactly as long as nobody did.

## 2. Update round trip

- [ ] **After publishing the release**, the **Updater manifest** workflow ran green and the fixed endpoint serves the new version: `curl -fsSL https://github.com/plainva/plainva/releases/download/updater/latest.json | jq .version`. Nothing else moves the manifest — a release that is published but never copied there updates nobody on ≥ 0.8.1. It waits for the signature counter-check below and fails when that is not green. (Repair: `gh workflow run updater-manifest.yml -f tag=vX.Y.Z`; for a tag without the check, add `-f without_signature_check=true -f reason="…"`.)
- [ ] Install version N, publish version N+1 as a release, wait/trigger it in the app: the update toast appears, Settings → Updates installs it, the app relaunches as N+1.
- [ ] Signature counter-check: in this release's **Native Smoke** run (called by `release.yml`; not for a `rebuild_windows_tag` run), both **updater signature** jobs (Linux, Windows) are green, and their `[updater-signature]` lines go into the release protocol: U2 ACCEPTED (positive control), U1, U3–U5, U7, U8 and every U9 line REFUSED, U6 NOT OFFERED. What that proves (stability plan R11): a **debug build** of this commit, given a throwaway test key and a local `latest.json`, downloads and verifies, and refuses before installing, a file with one byte changed, a file signed with a foreign key, the signature of another file, an older release announced as new and a signature without a version; it accepts the genuine file. Not covered: macOS, the release build itself, and the install step. Since 2026-11-17 the **Updater manifest** workflow moves the fixed `latest.json` only when both jobs are green in the release run started by the push of exactly this tag, for its commit (`apps/desktop/scripts/updater-signature-gate.mjs`, test `apps/desktop/src/updaterSignatureGate.test.ts`). Publishing the draft is not ordered after the smoke, so the workflow waits for jobs still queued or running (up to 90 minutes) and fails on a red, cancelled or missing one; a rehearsal or a Windows rebuild never counts. A red check therefore keeps every install on the previous version even after the draft is published — look before publishing anyway, since the release page is public at once. While the workflow waits (up to 90 minutes after publishing), no installed app sees the update either. The gate only works for a tag whose commit contains it: on a `release` event GitHub takes `updater-manifest.yml` from the tag's commit (the check script itself comes from the default branch), so a tag cut before this change copies without the wait. Manifest runs go one at a time (`concurrency: updater-manifest`); a run in progress always finishes, but of the runs queued behind it only the newest stays (GitHub cancels an older queued one), so start a repair only when no other manifest run is queued. A repair run may copy without the check only with `without_signature_check` and a `reason`, which it shows as a warning and in its summary (tags before 0.9.0 have no such jobs). Static side: `apps/desktop/src/updaterTrust.test.ts` (release key, `requireSignedVersion`, no `dangerous…` switch, https endpoints, no other configuration path) and the manifest check of `updater-manifest.yml` (`apps/desktop/scripts/updater-manifest-check.mjs`: version, platform set, every signature made with the app's key and bound to the version), which stops a bad manifest before the fixed address moves. Details: `docs/engineering/WebDriver_Smoke.md`, "Updater signature test".
- [ ] **Nix package:** `nix/plainva-bin.nix` points at the new `.deb` — `version` and `hash` moved together in a commit on `main` (the hash comes from the release asset's digest without Nix; see `nix/README.md`, "Updating the release hash"). The app does not update itself there, so until this moves every Nix user stays on the previous release; a version without its matching hash fails the download for all of them.

## 3. Sync round trip

Per provider, a file round trip (create → appears on device B → change on B → back on A) plus a provoked conflict (change the same file on both sides → `.CONFLICT` copy + merge UI):

- [ ] WebDAV/Nextcloud
- [ ] Google Drive (BYO credentials)
- [ ] OneDrive (central app registration, observe token rotation)
- [ ] Dropbox (central app registration, fixed loopback port 41953)
- [ ] S3-compatible (R2/MinIO, including folder rename)

## 4. Backup & Restore

- [ ] Auto-ZIP: after opening the vault, the status bar segment appears, the ZIP is in the target folder, rotation keeps 7.
- [ ] ZIP restore: unpack a ZIP and open it as a vault — contents complete, the index builds itself.
- [ ] Version history: change a file → restore an older version (the open editor picks it up) → "Restore deleted files…" with a deleted file.
- [ ] The trash stays empty after an editing session (rotation-spam fix).

## 5. Crash safety (atomic writes — hardening plan P2)

- [ ] Kill drill on Windows: run the documented write-loop + `taskkill` drill against a test vault — afterwards no 0-byte or partial files; every note is either the old or the new state.
- [ ] Same drill once against a network-share vault (SMB rename semantics differ).
- [ ] Draft recovery: kill the app mid-typing → on reopen the draft banner offers the unsaved revision.

## 6. OS-dialog smokes (manual on every platform — no WebDriver covers these)

- [ ] Print / save as PDF opens the OS dialog and produces correct pages (macOS goes through the native path — the issue #6 lesson; Windows/Linux use `window.print()`). The pages themselves are covered on macOS by the native smoke (P1, P2 in `WebDriver_Smoke.md`); the dialog, Windows and Linux only by hand — on macOS stay in the panel for over a minute before saving (issue #209).
- [ ] Keychain: connect a provider, restart, the secret is still there (macOS Keychain, Windows Credential Manager, Linux secret service or the documented fallback).
- [ ] OS trash: deleting a note lands in the recycle bin/trash.
- [ ] File watcher: an external edit shows up in the tree/editor within ~2 s.
- [ ] Focus behavior: modals trap Tab/Shift+Tab and close on Escape.

## 7. Automated coverage (run, do not skip)

- [ ] Full CI green on the release commit (lint + typecheck + unit + Playwright E2E incl. axe a11y checks at zero violations). The release run's `release-gate` job checks the four required checks on the tag's commit and that it is on `main`; record its result. `main` only accepts a commit whose CI is green; a `git push` no longer runs the suite locally — by hand it is `pnpm lint && pnpm typecheck && pnpm run test:all`. The required check "Checks" waits for every job of the CI run except "WebKit editor regression" and "Rust checks" (required checks of their own) and the macOS jobs (optional); since 2026-12-18 that includes "Rust test (Windows)", the only run of the desktop's Windows-specific Rust tests.
- [ ] WebDriver smoke: the job `native-smoke` of the release run (`.github/workflows/native-smoke.yml`, called from `release.yml`, parallel to the build legs) — the built app on Linux, Windows and macOS: start → vault opens → a typed note in the file → spell checking → quick capture shortcut → a second window writes. **Linux and Windows block:** red there turns the release run red. **macOS is on probation** until it has been green five runs in a row: it runs, its result goes into the release record, it does not stop the release. Every release leg also checks its binary for the smoke build's embedded WebDriver server (step "No embedded WebDriver server in the release binary"); that one always blocks. See `WebDriver_Smoke.md`.
- [ ] AppImage on six distributions: the step "The AppImage starts on the distributions" of the Linux leg (`apps/desktop/scripts/appimage-distros.sh`) — the built AppImage, in one container each on Debian stable, Ubuntu 24.04 LTS, Fedora, Arch Linux, openSUSE Tumbleweed and Debian without Enchant, under Xvfb: it starts, loads no language without a dictionary and `de_DE` with the distribution's Hunspell dictionary. **It blocks:** a red distribution turns the Linux leg and the release run red. The rehearsal runs the same, so it shows before the tag. The job summary records the image digest each floating tag resolved to; copy the table into the release record. It runs on the runner that built the AppImage — on the tag path the file stays in the draft until it is published. What it proves: WebKit reports the loaded language; that a misspelt word is underlined is not measured. Not covered: NixOS, Fedora Silverblue, dictionaries under `~/.local/share/hunspell`.
- [ ] AppImage licences: "Check the Linux AppImage" (`check-appimage.sh`) fails when a bundled library has no copyright file of its package under `usr/share/doc` or Enchant lacks its `COPYING.LIB`; a new library is added to `copyright_packages` in `build-appimage-enchant.sh`.
- [ ] ONNX Runtime from two sources: "Fetch ONNX Runtime" (`apps/desktop/scripts/fetch-onnxruntime.mjs`) names the source it used, GitHub or Microsoft's NuGet package. The library pins are the NuGet bytes that shipped in 0.9.0 and 0.9.1. A platform asks GitHub first only where its archive was shown to carry those bytes (`sameOnGithub: true`; measured 2026-12-09 for win32-x64, win32-arm64, linux-x64, linux-arm64 and darwin-x64), and NuGet first where it was not: darwin-arm64, whose GitHub library has the same size, load commands, UUID, code and data, and differs only inside its `LC_CODE_SIGNATURE` blob (347 504 bytes) — the same build, signed apart; its GitHub hash stays in the table as `githubSha256`, named in the error and never accepted. The second source is asked only when the first cannot deliver (HTTP 404, 5xx or no answer). If a source ever carries other bytes, the build stops at `checkLibrary`. The rehearsal shows that before the release, not the tag run. The pinned checksum is then decided anew, never widened silently.
- [ ] `cargo test` + `cargo clippy -- -D warnings` in `apps/desktop/src-tauri`.
- [ ] Bundle baseline recorded anew on the release commit (`pnpm perf:bundle --update`, then `pnpm perf:bundle --skip-build`: green, growth 0); the diff touches only `shells` and `recorded` in `scripts/perf/bundle-baseline.json`, and the release record notes the growth per shell since the previous baseline (start, shortly after, sum). See "When the baseline moves" in `Performance_Notes.md`.
- [ ] Performance: `node scripts/measure-performance.mjs` (one command — generates the vaults,
      measures, and rewrites its own block in `Performance_Notes.md`). It covers the harness
      paths only; the "Native measurements" table in that file still needs the running app, and
      the open 20k cold-index question (DoD 5) lives there.

## 8. Release notes the app itself shows

Two artefacts are part of the cut, not of the communication afterwards: without
them the release dialog announces the PREVIOUS release's highlights to everyone
who updates, in every language.

- [ ] `packages/ui/src/lib/whatsNew.ts`: a new catalog entry at the TOP with this
      version, its date, one `highlights` element per point (icon; `experimental`
      where it applies — the lead comes first) and the blog URL with its
      `blogLanguages` (every release but a hotfix; a hotfix carries
      `hotfix: true` instead, see "Release forms").
- [ ] `whatsNew.highlightNTitle` and `whatsNew.highlightN` in ALL ten locales,
      one headline and ONE sentence each; `localeParity.test.ts` fails if the
      catalog and the texts disagree.
- [ ] For every release but a hotfix, publish the release blog post in all ten
      languages (the `blogUrl` above must resolve once the website is
      deployed). The explicitly approved minimal-hotfix exception is documented
      below.
- [ ] For an explicitly approved minimal hotfix, the catalog entry and one
      concise translated highlight remain mandatory so the app cannot announce
      the previous release again; the entry carries `hotfix: true`, and
      `blogUrl`, blog and social material are omitted.
- [ ] **Does the landing page still tell the truth?** Only when the release adds
      or changes something user-visible. Docs and the blog are kept current by
      habit; the landing page is not, and it had drifted far enough that six
      shipped features — cloud accounts, calendar, tasks, email, the pinboard
      and the whole import — were missing from it. Check the feature grid, the
      second row, the "also built in" line and the landing FAQ, plus
      `/features`, in `plainva/website`.

### Coordinated app release

- [ ] A maintainer-triggered release covers every app variant unless an explicit
      exception says otherwise; do not cut a desktop-only release by default.
- [ ] Desktop and Android use the same three-part `X.Y.Z` version: desktop tag
      `vX.Y.Z`, Android tag `mobile-vX.Y.Z`, and both package manifests set to
      `X.Y.Z`.
- [ ] The coordinated cut includes a fresh iOS/TestFlight build. Keep the Apple
      marketing-version policy selected for that release and increase the build
      number monotonically.
- [ ] Both store builds carry the release note: Play "What's new" and TestFlight
      "What to Test" are generated from the What's New catalog by
      `apps/mobile/scripts/store-whatsnew.mjs` (every locale under 500 characters,
      pinned by `storeWhatsNew.test.ts`); the Android run shows the upload step with
      the directory, the iOS run shows one "what to test" line per locale.
- [ ] Android's `versionCode` is higher than every previously distributed build.
      Public Play/App Store production still requires its own explicit approval.

## 9. Encrypted workspace (P8-P11; hard blocker)

- [ ] Workspace unit, fuzz, provider-fault, desktop E2E, and mobile-background suites pass.
- [ ] Independent cryptographic review is attached with no open critical/high finding.
- [ ] Revocation is tested in future-only and full-rekey mode; a kill at every phase resumes without rollback.
- [ ] Sanitized publication contains no excluded property, link target, embed, attachment, catalog, or search metadata.
- [ ] Physical Android and iOS two-device runs reject revoked-device replay.
- [ ] Android internal and iOS TestFlight builds contain the tested security centre.

## 10. Social posts carry hashtags

Every release but a hotfix has social posts on all six channels (see "Release
forms"); they are posted after the release, on the maintainer's word.

Without hashtags a post is effectively invisible to anyone who does not already
follow the account — which is precisely the audience a release announcement
exists for. This is a checkbox because the practice eroded twice unnoticed:
Bluesky lost its tags from 0.6.0, all three English channels from 0.6.3, and no
decision to that effect was recorded anywhere.

- [ ] Every social post carries a hashtag line: Bluesky, X and Mastodon
      (Plainva, English), Instagram/Threads and the YouTube community post
      (Verklickt, German).
- [ ] Baseline English `#opensource #markdown`, plus `#pkm` on Bluesky and
      Mastodon; baseline German `#opensource #markdown #notizen`. Mastodon
      usually has room for `#foss` or `#selfhosted`.
- [ ] **When a character limit is tight, the prose gives way — never the
      hashtag line.**
- [ ] The length recorded in the communication file INCLUDES the hashtags, and
      is measured rather than estimated: count graphemes
      (`Intl.Segmenter`), not UTF-16 units, or the emoji in a Mastodon post are
      counted twice. Bluesky counts the full URL; X counts any link as 23.

## 11. Desktop/mobile parity of what shipped

Plainva is one product with two shells, and a release is the moment an
asymmetry becomes visible to users: the phone updates and its owner reads a
highlight about something the phone does not have. `featureParity.test.ts`
keeps the recorded differences honest, but it cannot notice a feature nobody
recorded — that is what this checkbox is for.

- [ ] Walk this release's highlights (`packages/ui/src/lib/whatsNew.ts`) and ask
      per point: does it work on BOTH shells? A point that is desktop-only needs
      either a mobile follow-up or a `featureParity.ts` entry — not silence.
- [ ] Every fix in this release reached both shells, or the one-sided ones are
      in the catalog with a reason.
- [ ] Re-read `PARITY_FEATURES`: entries whose gap closed in this cycle are
      DELETED, and the `verified` date is current for anything touched.
- [ ] Where a highlight is deliberately desktop-only, the release notes say so
      plainly rather than letting phone users hunt for it.

## 12. Multiple windows (desktop only)

Auxiliary windows are the one surface where the automated suites are blind by
construction: Playwright drives a single browser page, so it never sees a real
second OS window, a monitor that was unplugged, or a taskbar entry. Everything
below needs a human at a real desktop.

- [ ] Pop out a note (tab context menu, "Open in new window"): the tab LEAVES the
      main window, the new window carries its own title bar, and typing plus
      saving works there.
- [ ] Open the same note again from the main window: the existing window comes
      forward instead of a second editor appearing. Same check for a view
      (calendar/mail/graph/tasks) through the ribbon context menu.
- [ ] Command palette, "Open communications window": ONE window comes up already
      split, mail beside the calendar.
- [ ] The pin keeps a window above the main window while you work in the latter.
- [ ] Restart with two auxiliary windows open: both come back where they were
      (Settings → Startup & behavior → Windows, on by default). Turn the switch
      off, restart again: only the main window comes up.
- [ ] **Unplug the second monitor, then restart.** A window that used to live
      there must come up on a monitor you can actually reach, not off-screen.
- [ ] Pop out a composer with text in it, then close that window: the message is
      NOT restored on the next start — it lives in memory, and a window claiming
      to have kept it would be worse than no window.
- [ ] Send from a popped-out composer: the message leaves, the composer window
      closes, and the undo notice appears in the MAIN window.
- [ ] Close the main window while auxiliary windows are open: they close too, and
      no orphaned process stays behind in the task manager.
- [ ] Start the app a second time while it is running: the existing instance
      comes forward instead of a second process opening the same vault.

A **full second window** (command palette, "Open a second window") is the same
shell again, in client mode. What it adds is a surface where "who owns the
writes" becomes visible, so the checks below are about the seam rather than
about the widgets:

- [ ] Open a second window: it comes up with sidebars, ribbon, tabs and status
      bar — and with the SAME vault. Editing and saving a note there works.
- [ ] The status bar in the second window shows the sync state of the vault, not
      "local". Trigger "Sync now" there: the central window's worker runs.
- [ ] Click the gear in the second window: the CENTRAL window comes forward and
      opens settings there. Same for the import wizard.
- [ ] Delete a note in the second window: it is gone in both, and no
      mass-deletion warning appears in the central window.
- [ ] Collapse a sidebar in the second window: the central window keeps its own.
      Close the second window, open a new one — it starts clean rather than with
      the closed window's sidebar.
- [ ] Open a note that is already open in the other window: the window holding
      it comes forward, no second editor appears.

Stage D gives every window its own vault. The checks below need two windows and
two DISTINCT vault folders; the automated suites hold at most one runtime
because they hold at most one window.

- [ ] Switch the vault in the second window: the central window keeps its own.
      Tree, search and status bar in each window belong to that window's vault.
- [ ] Edit and save in both windows within the same minute: each note lands in
      its own vault, and neither status bar reports the other's sync.
- [ ] Two vaults on the SAME cloud account (both on OneDrive, say): both sync and
      neither signs the other out. Leave them open long enough for a real token
      renewal — an hour is the usual window.
- [ ] Try to open a vault that lies INSIDE an open one, and one that CONTAINS an
      open one: Plainva refuses both with a named reason instead of opening them.
      Repeat after a restart with the nesting already in place — the restore is
      the one door folders can move behind between sessions.
- [ ] Point the second window back at the central window's vault: both show it,
      nothing is torn down, and a note still only opens in one of them.
- [ ] Close the second window while it holds the ONLY view of vault B: the
      central window keeps working on A, and B's pending push arrives when B is
      opened again.
- [ ] A reminder due in vault B fires exactly ONCE while both are open, and the
      tray's "next" line names the vault it belongs to.
- [ ] Restart with two vaults open: both come back, each in its own window.
- [ ] Close the vault in the central window while the second window shows a
      different one: the second window keeps working.

## Results

| Date | Build/Tag | OS/Provider | Item | Result |
|---|---|---|---|---|
| | | | | |
