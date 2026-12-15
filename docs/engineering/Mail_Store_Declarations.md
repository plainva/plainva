# Store declarations for the mobile mail client

Last reviewed: 2026-12-08 (Apple section revised to Apple's definition of "collect"; Play data safety re-read against the console export on 2026-12-04) · Status: **filed** — the maintainer submitted the mail and calendar
declarations in Google Play and App Store Connect on 2026-07-26. This file stays as the record of
what was answered and why, so a later change can be diffed against it rather than re-derived.

Shipping mail on mobile changes what data the app touches, so both stores needed their privacy
declarations updated **before the first public release that contains mail**. That is done; internal
test builds (Play internal testing, TestFlight) were never affected either way.

This file was the checklist that made filing a matter of ticking boxes rather than re-deriving the
reasoning under release pressure. It is now the record of what was declared — keep it in step with
the forms whenever the app starts touching different data.

## What does NOT change

- **No new OS permission.** Android already declares `INTERNET`; iOS needs no entitlement for
  outbound TCP/TLS.
- **`ITSAppUsesNonExemptEncryption` stays `false`.** Mail uses standard TLS/STARTTLS, which is
  exempt.
- **No new Google verification, no CASA**, as long as Gmail is connected the way the desktop does
  it: **app password over IMAP**. Only OAuth against `https://mail.google.com/` would be a
  restricted scope with annual CASA Tier 2 — deliberately avoided.
- **Microsoft Graph** needs publisher verification only (already the case for the sync app), no
  CASA.

## What DOES change

### 1. iOS — `NSLocalNetworkUsageDescription` (with G2, the native IMAP/SMTP plugin)

Since iOS 14, connecting to another device on the local network requires user consent. Loopback
(Proton Mail Bridge on `127.0.0.1`) is exempt, a self-hosted mail server at `192.168.x.x`
(Mailcow, Synology, a home server) is **not**. Without the key those users hit an unexplainable
failure.

File: `apps/mobile/ios/App/App/Info.plist`

```xml
<key>NSLocalNetworkUsageDescription</key>
<string>Plainva connects to the mail server you configure. If that server runs on your local network, iOS asks for this permission.</string>
```

### 2. Google Play — Data Safety form

Currently the app declares "no data collected". With mail that is no longer true under Google's
definition: **"collected" means the data leaves the device**, regardless of whether the developer
ever sees it. Plainva has no servers, but mail travels between the device and the user's own mail
provider, and captured mail syncs into the user's own cloud vault.

| Field | Answer |
|---|---|
| Data type 1 | **Emails** (category *Messages*) |
| Data type 2 | **Email address**, **Name** (category *Personal info*), **Contacts** — senders/recipients |
| Collected? | **Yes** |
| Shared? | **No** — no third parties, no sale, no advertising, no tracking |
| Purpose | **App functionality** (only) |
| Required or optional? | **Optional** — mail is an account the user adds; the app works without it |
| Encrypted in transit? | **Yes** — TLS/STARTTLS; no cleartext connections except loopback |
| Can the user request deletion? | **No** (as filed in the console, checked 2026-12-04) — Plainva holds no copy to delete; the data lives on the device and with the provider the user chose, and removing the account deletes credentials and local data |
| Free-text / privacy policy | Plainva runs no servers; the connection is between the device and the mail provider the user chose. |

### 3. Apple — App Privacy labels and `PrivacyInfo.xcprivacy`

Revised 2026-12-08: Apple's definition of "collect" differs from Google's, so the two stores get
different answers for the same behaviour.

- **Apple's definition** ([App privacy details](https://developer.apple.com/app-store/app-privacy-details/),
  "Data collection"): data is collected when it leaves the device in a way that lets **the developer
  and/or its third-party partners** access it for longer than needed to service the request in real
  time. Third-party partners are analytics tools, ad networks, third-party SDKs or other external
  vendors **whose code is added to the app**. Data processed only on the device is not collected.
- **What Plainva does:** mail, calendar, sync and the AI assistant talk directly from the device to
  a service the user chose and signed in to (their mail provider, their cloud storage, their AI
  provider with their own key). Plainva runs no servers, receives none of that data and ships no
  analytics, crash-reporting or provider SDK.
- **Therefore:** `apps/mobile/ios/App/App/PrivacyInfo.xcprivacy` declares an **empty**
  `NSPrivacyCollectedDataTypes` array, and the App Privacy answer in App Store Connect is
  **"Data Not Collected"**. The required-reason API entries (`NSPrivacyAccessedAPITypes`) are
  unaffected.
- **Before 2026-12-08** the manifest listed *Emails or Text Messages* and *Email Address* (linked,
  not tracking, App Functionality), and App Store Connect additionally listed *Contacts*. That
  followed Google's definition (section 2) and did not match Apple's; the app never read the
  address book.
- **Play is unchanged:** section 2 stays as filed, because Google counts data that leaves the
  device even when the developer never sees it.
- **Consent for AI** (App Review Guideline 5.1.2(i)) is not part of the label: the app asks before
  the first request of a session and names the provider and what is sent.

### 4. Release gate

`docs/engineering/Mobile_Release_Gate.md` lists "data-safety form" and "privacy nutrition labels"
as open checkboxes — this document is what ticks them.

## Ordering

1. G1–G4 ship to internal tracks under the current declarations.
2. Before the first public mail release: file sections 1–3, then release.
3. If mail ever gains a background fetch or notifications, revisit — that adds new categories.
