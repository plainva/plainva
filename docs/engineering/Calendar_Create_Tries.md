# Creating a calendar event or task: tries

Issue 119. How a create reaches a CalDAV server, and what a later try of the same create does. The code is `createObject` / `putNewObject` / `settleLaterTry` in `packages/core/src/pim/CalDavPimTarget.ts`; the uid and the versions a create's tries sent are kept by `createTryFor` / `formCreateTries` in `packages/ui/src/pim/createUids.ts`. Tests: `packages/core/test/pim-create-readback.test.ts` ("later try - …"), `apps/desktop/src/services/pim/laterTryTaskSync.test.ts` (two syncs after a later try), `apps/desktop/src/services/pim/laterTryVersions.test.ts` (the memory of versions).

## The rule

A later try writes over what stands at its address only where that is provably the create's own: what this try sends, or one of the versions its earlier tries sent. Anything else - changed elsewhere since, not readable yet, changed between the read and the write - is left as it stands, and the create is made anew under a uid of its own, exactly as before this change (a duplicate, never a loss). The rule is about everything the app does afterwards on its own, not only the call at the adapter: every caller anchors to, and every follower works on, the uid the adapter answers with. That object is the person's draft and nothing else, so a sync that takes the provider's state for the note's (the task sync's adoption) can never write the person's note over a change made elsewhere.

## One try

- Every create names its uid (`createAs`, a UUID made once per create of the person). The address is `<uid>.ics` in the calendar.
- Every send of a new object carries `If-None-Match: *`: nothing that stands at the address is written over blindly.
- One send per call for the object at this address. An object the server accepted (2xx) is held from then on, shown or not: it is never sent again in the same call, and never reported as refused. Where a read at the address still answers 404 after the read-back's patience, the calendar is asked for the UID only to find an address of the server's own (a hit that carries the UID and lies in the calendar).
- A `412` on a first try is an object that is not this create's: an error, as before this change.

## A later try

A later try ("Try again" on a form, on the lost-event message, or a create keyed by `createTryFor` that failed before) carries every version its earlier tries sent or set out to send (`createSent`): a try that failed may still have landed, so what stands can be any of them. Its first send is the same `If-None-Match: *` PUT.

| At the provider | Sent | Result (uid) | At the provider afterwards |
|---|---|---|---|
| nothing (no earlier try landed) | PUT `If-None-Match: *` → 2xx | the create's uid | this try's draft |
| this try's draft | PUT → 412, GET | the create's uid | unchanged |
| one of the earlier versions | PUT → 412, GET, PUT `If-Match: <read etag>` | the create's uid | this try's draft |
| one of the earlier versions, the read names no etag | PUT → 412, GET, PUT without a precondition (as an ordinary change, `readModifyPutObject`) | the create's uid | this try's draft |
| changed elsewhere since (any line but the server's stamps) | PUT → 412, GET, PUT `If-None-Match: *` at a new uid | a new uid | the changed object, untouched, and this try's draft |
| changed elsewhere, the read names no etag | as above: never written without the comparison | a new uid | as above |
| not readable yet (404 after patience) | PUT → 412, GET … 404, PUT at a new uid | a new uid | the earlier object, untouched, and this try's draft |
| an earlier version, changed between the GET and the write | PUT → 412, GET, PUT `If-Match` → 412, PUT at a new uid | a new uid | the other writer's version, and this try's draft |
| the read fails (network, 5xx, sign-in) | PUT → 412, GET fails | an error, as a failed send | unchanged |

Nothing is said in any row: every result is a create that landed, and the next sync agrees with it.

"Provably the create's own" is compared by content, strictly: the only lines left out are the stamps a server sets on every store (`DTSTAMP`, `CREATED`, `LAST-MODIFIED`), and `SEQUENCE:0` counts as no `SEQUENCE`. Every other line counts with its parameters and values - titles, times, rules, removed and moved occurrences, attendees with their answers, roles and names, status and completion, alarms with their content, and `X-` extras (another Plainva device keeps its blockers in `X-PLAINVA-BLOCKS`). The calendar's own envelope (`PRODID`, `VERSION`, `VTIMEZONE`) is not part of an event. Anything that cannot be read counts as changed. A server that rewrites what it stores therefore makes its own object look changed: the later try then creates anew - the price is a duplicate, as before this change.

## Each caller, through the next two syncs

| Caller | Key of its tries | Anchored to | Next sync and the one after | The person reads |
|---|---|---|---|---|
| A saved event form (both shells) | one form; the draft never changes between its tries | the overlay row under the answered uid | the cache lists that uid; the overlay ends; nothing is written | saved |
| "Try again" on the lost-event message | the lost draft | as the form | as the form | saved |
| A task sent to a list (`createProviderTask`) | vault, account, list, note, title; the due date may change between tries | the note, to the answered uid | adoption takes that task's state as the base; it is the note's draft, so no push and no pull follow (`laterTryTaskSync.test.ts`). Where the earlier task was changed elsewhere, it stays at the provider and is pulled as a task of its own, as before this change | created |
| A time block (`createTaskTimeBlock`) | vault, calendar, whole draft | the note's `plainva.blocks`, to the answered uid | the block follows the event of that uid; the event changed elsewhere is not followed | created |
| An appointment from a note (`createEntryEvent`) | vault, calendar, note, whole draft | the note's entry anchor, to the answered uid | as the time block | created |
| A blocker (`runCalendarBlocks`) | calendar, whole draft | the source's block list, to the answered uid | `blockFollow` moves the blocker of that uid | created |
| The copy a move makes | source event, destination, whole draft | the overlay, to the answered uid; then the source is deleted | as the form | moved |

Where a key holds the whole draft, a changed draft is a new create with a new uid: the "earlier version" rows occur only for the task sent to a list.

The memory of a create (`createTryFor`) lives for a day and only in the running app; a note-bound create belongs to its vault (the vault's adapter is part of the key), so the same note path and title in another vault is another create.

Google and Microsoft name their own ids and ignore `createAs`/`createSent`: a later try after a lost answer may leave a second event there, as before this change.

## After a write: what ends what the screen lays over the cache

Report of 7 Dec (created, deleted, created again: the deleted event stood beside the new one for a moment). A delete, a change and an etag stamp are laid over the cached rows until the cache agrees (`unsettledEventWrites` in `packages/ui/src/pim/pendingEventWrites.ts`). They used to end after three minutes whatever the cache said; a provider that lists its own writes late (iCloud) still listed the deleted event then, and the next look at the cache - creating the same event is one - drew it again. Now they end on evidence:

An etag only speaks about the object it belongs to. On CalDAV a series and all its occurrences are one object (one `href`, one etag); Google and Microsoft give every occurrence its own id and etag; the device's own calendars give occurrences no address, and may give no etag. The desktop's day grid holds only occurrences, never a series' own row; the phone reconciles with every row the cache holds under the event's id, the series' row included. So a row judges a write by its etag only where it is the event's own row or shares its object (`sameObject`).

| The cache lists the event | Delete | Change | Stamp |
|---|---|---|---|
| at an etag a settled write of it was sent against (the state before the write) | hidden | laid over | laid over |
| at another etag, in the same object | hidden until the provider is asked; shown again where it holds it | ends: the cache has the newer word | ends |
| only as occurrences with etags of their own (a whole series at Google or Microsoft, or on the device) | the same | laid over until an occurrence carries what the change said about all of them, at most `UNLISTED_WRITE_HOLD_MS` | - |
| not at all | waits `UNLISTED_WRITE_HOLD_MS` (the clock of `NOT_SHOWN_YET_MS`) for a late listing, then ends | the same | the same |

The provider is asked about a deleted event by `settleDeletedEvents` in `packages/ui/src/pim/createdEventWatch.ts`: at once, then at most every three minutes after an answer; at every address the cache lists the event under (a server may lay it back under an address of its own); each at that address alone (`eventExists(ref, { afterDelete: true })` - on CalDAV a GET, never the UID query, which lags like the listing; an auxiliary desktop window passes the option on to the central one). Held at any address: shown again. Held at none: hidden until the cache drops it. No answer (offline, refused, timed out, no access, a provider that cannot be asked such as the device's own calendars): asked again every round, and once it has gone unanswered for three minutes - before the first answer counted from the delete, as the old rule hid it - what the cache lists is shown again; every miss is written to the diagnostics log.

A delete of one occurrence of a series is not asked about (the series stays); at another etag it ends, and sent without an etag it keeps the three-minute clock. A change sent without an etag keeps the three-minute clock. A created event is still settled by `watchCreatedEvents` alone; hidden calendars and switched-off accounts draw nothing from the overlay, as before.

Tasks (`packages/ui/src/pim/taskSync.ts`), same class. What identifies a version: CalDAV the object's etag (a new one per write where the server counts SEQUENCE or LAST-MODIFIED, a hash of the content on some servers), Google Tasks `etag`, Microsoft To Do `@odata.etag`, the device's reminders `m<lastModified ms>` (`m0` where none is given). None of them is trusted to never come again:

- A task this device deleted at the provider leaves a tombstone with the etag it was deleted at (`deletedAt`) and the time (`deletedOn`), so a late listing does not bring it back as a new note. Listed at another etag, or still listed `NOT_SHOWN_YET_MS` after the delete (restored unchanged from a trash bin, a provider without etags), the tombstone goes and the task is taken in again.
- A push remembers the etags it wrote the task away from (`pushedOver`) and when (`pushedOn`); a listing at one of them within `NOT_SHOWN_YET_MS` of the push is the state before the push and is not merged into the note. Earlier pushes' etags are kept only while the listing is at what this device last wrote; an etag the push answered with is never kept (a version that does not move, a hash back at an earlier value).

Named limits (review of the branch, rounds 1 and 2):

- A provider that lists a deleted task more than `NOT_SHOWN_YET_MS` late: the tombstone has ended by then, and the task comes back as a new note (as it did at once before). With the deletion journal the unchanged note follows the delete again once the listing catches up.
- An event restored at the provider with the very etag it was deleted at (a trash bin that puts the object back unchanged) cannot be told from a late listing: it stays hidden until the app restarts or the vault is left. Tasks have a clock for this (`deletedOn`); events do not.
- A second writer changes the same series at Google or Microsoft within `UNLISTED_WRITE_HOLD_MS` of a "change all" here: the occurrences' etags are their own, so the other writer's value is not taken as the newer word, and this device's overtaken value stands until the hold ends.
- A provider that gives a series-wide field back other than it was sent (normalised text, attendees filled in): no occurrence ever carries the change, and it is laid over for the whole hold.
- The holds of tasks (`deletedOn`, `pushedOn`) count by the device's wall clock. A clock set back lengthens them by the jump (a tombstone still ends at another etag and once unlisted); a clock set forward ends them early, which is how it was before.
- No etag at all (some device calendars): there is no evidence, and the three-minute clock applies as before.

Tests: `apps/desktop/src/readdOverlay.test.ts`, `readdReview.test.ts`, `readdWatchWiring.test.ts`, `services/pim/lateTaskListing.test.ts`, `services/pim/lateTaskListingKinds.test.ts`.
