# Secrets sync: what removes a password

The rules of `packages/ui/src/lib/secretsPort.ts` for every way an account or
its password leaves a device, in one place. They hold for both shells (both
run the shared port) and in fleets with devices on 0.9.0 and 0.8.7, whose
code is frozen in `packages/core/test/fixtures/secretsV090.ts` and
`secretsV087.ts`.

The five statements the rules exist for:

1. **No device loses a password that nobody removed** — not through a repaired
   address, a merge, a calendar runtime that is still starting, or a tombstone
   of an older device.
2. **An account removed on purpose stays removed everywhere**, and its
   password leaves the shared document.
3. **"Sign out on this device" stays signed out**: no password from another
   device signs the slot in again.
4. **A password held for an account goes out**: a device that holds a password
   for an account still on it publishes it.
5. **A password in the document reaches every device that has the account**
   and is not signed out there — with the one exception every version makes:
   a password typed on a device and never received there through the sync is
   not replaced from elsewhere.

## The one comparison

The shared document holds one entry per name (`canonicalSecretId`). Every
version of the app merges two entries the same way: the higher `entryRev`
wins, then the later `updatedAt`, then the higher `deviceId`. A writer always
writes one revision above the highest revision it knows of that name, so the
revision says what a writer had seen: an entry at a revision above another
was written with a version at least that recent in view.

**One decision of the port compares two times, and only one:** whether an
entry a device up to 0.8.7 wrote under the account's old name is newer than
the entry under its current name (`oldNameId`). The two names count their
revisions apart — a device on 0.8.7 never writes the current name, an updated
device never writes the old one — so only their times can order them; a
device on 0.8.7 whose clock runs behind loses a later change on updated
devices, one whose clock runs ahead covers an earlier one (named exceptions).
Every other decision is made by revisions: `updatedAt` only breaks a tie
between two entries of the same revision inside the merge; what a removal
beats is decided by revisions and by whether the remover has seen its own
tombstone in the document (below), and a value that wins a tie against a
removal tombstone is answered whatever its time.

A removal tombstone carries the moment the device registered "Remove
account". A value carries the moment the device registered the change: the
first round that finds the new password in the slot. The two differ for a
device that was offline when the password was typed; the only decision that
depends on it is which of two values of the same revision — typed on two
devices that never saw each other — the merge keeps.

## Kinds of entries

| Kind | Written by | Revision | Time |
|---|---|---|---|
| Value (a password) | the device whose slot holds it, at its next round | one above all it knows of the name, and above every revision its slot knew under a name it had before a repair (`floors`); above a tombstone of another device, the password the slot held when it met that tombstone and has not changed since goes one above the tombstone and what the device saw under the name, not above the floor (see "Above a tombstone of another device") | that round |
| Removal tombstone | "Remove account" on an updated device | one above all the device knew of the name when the account was removed (the revisions it saw and did not take, and the floor of a repair, included) | when the device registered the act |
| Taking-back tombstone | an updated device whose account was removed (on it, or elsewhere and brought by the profile), for an entry it wrote for that account itself (by its device id, above a tombstone too) or carried to a new name by a repair (`moved`) — under the account's name and under every earlier address of the same user that no account on it has any more; never for an entry it only received | one above its value | that round |
| Absence tombstone of an older device | 0.9.0 (current types) and 0.8.7 (old types), when an account is missing from their list | one above their record | that round |
| The same, once per kind, after an update | an updated device's first round on a record an older version wrote (see "Across an update"), as the tombstone of an absence that version wrote | as that version's tombstone | that round |

An updated device cannot tell a removal tombstone of another device from an
absence tombstone of a device on 0.9.0: they have the same shape. It
therefore never infers anything from a tombstone's origin.

There is no "held" tombstone any more: a tombstone for an account still on a
device never keeps that device's password back (statement 4).

### Above a tombstone of another device

A tombstone of another device for an account still listed here empties
nothing (the rule of 25.11.): the password the slot holds goes out above it
as this device's own. When that is the password the slot held when it met
the tombstone — found in the listed slot by an import (`slotMark`), or
brought onto the name unchanged by a repair (`keptMark`) — and it has not
changed since, it goes out one revision above the tombstone and above what
the device saw under that name and did not take, as on `main`; not above
the floor of another name. A password typed since, or typed in the save
that repaired the account onto the name, goes out above the floor as well
(rule R). Removal tombstones and absence tombstones look the same in the
document, so the rule is the same for both.

Such a kept password goes out with the time of the tombstone it answers, not
its own: it is no change, only the answer that the account is still here. At
the same revision a password typed elsewhere meanwhile is newer and wins. On
`main` every device wrote its value at each repair, and a password typed
after it went out a revision above; here the device that repaired and typed
and a device sending its unchanged password again only after the repair back
met at the same revision, and the later time of the unchanged one took the
place of the typed one (generator seed 98 of the fixed search block).

Why (search seed 106922, "M3" of the review rounds; the maintainer decided
on 2026-12-01 that it is fixed, not a named limit): a device on 0.9.0 writes
the tombstone of an absence under the name an account leaves at every
repair. With the floor, every updated device listing the account sent its
password one revision above the floor at each repair away and back — above
the revision a device away during both repairs comes back with. A password
typed on that device while it was away gave way to an older one, where on
`main` it ties and its later time wins. On `main` the device away keeps its
password exactly when the revision it comes back with reaches the highest
one the others wrote meanwhile; where it lies below (a fleet in which the
others wrote more, "the part main shares" below), it loses it on `main` as
well, and here too. Fixed cases: "M3" in
`apps/desktop/src/services/secretsRemovalCases.test.ts`, with and without a
device on 0.9.0, D2's key kept or lost, calendar and mailbox, against
`main`; "the part main shares" ends as on `main`.

The revision alone does not reach the rest of the situation. Where the
others wrote more than the device away comes back with (two repairs away
and back, or a fleet whose devices sent more), `main` does not win the
document either: the device away keeps its password on `main` because `main`
counts every password after a repair as typed there and takes nothing under
the new name. This branch carries "received" over a repair ("received
belongs to the slot"), and a password typed over a received one keeps
following a change made elsewhere. So a password typed over one whose
"received" only a repair carried here (`carriedReceived`, with the mark of
what the sync last left in the slot — the carried password, or one taken
there since) is typed here, as on `main`: it does not follow a change made
elsewhere. The slot still follows while nothing is typed over it, which
`main` does not. The mark is not set where the record under the old name is
a tombstone of another device (a device on 0.9.0 that repaired first): on
`main` that tombstone emptied the slot, which received its password anew
under the new name and follows a change made elsewhere after a password
typed over it (search seeds 101637 and 103443; fixed case "a slot under a
name a device on 0.9.0 left a tombstone of an absence under"). After a lost key such a slot is typed here too
(`baselineAfterLoss`): a password typed between the loss and the next round
cannot be told from the one held, and on `main` it stays. The cost, the
same as on `main`: with nothing typed after the loss, a password typed later
on another device no longer reaches that slot. The fixed case "the whole
situation" in `secretsRemovalCases.test.ts` runs a device on 0.9.0 at each
place of the fleet, two of them, one on 0.8.7 beside, one or two repairs
away and back, the password typed before, between and after them, over a
password typed or only received there, with no key lost, the key of the
device away or of another device lost, calendar and mailbox, each against
`main`: no device and not the document ends without the password where
`main` has it.

## What each act writes

| Act on a device | Its own slot | What the device writes into the document |
|---|---|---|
| A password is typed (or changes) | holds the password | a value, at its next round |
| "Remove account" | row and slot go, in the same line as the secrets rounds (`retireSecret`), and only once the removal is written for the secrets sync (`removeAfterSecretsNote`): a removal whose note cannot be written — the code that writes it did not load, the store refused — does not happen, and the dialog says so. The note counts once the account is gone (ninth round, M1): it is written as pending, and a removal that fails after it (the store refuses the list of mailboxes, the index refuses to delete the calendar account) takes it back; one a crash cut off is decided by the next export on a whole list: an account listed under the name counts as never removed, and the note goes without a tombstone — also when that account is one added again, or a second account of that user at that server (named limit: after such a crash the removed account's password is not tombstoned, where a removal that ran through tombstones it under a name listed again with an empty slot). Both shells delete the account before its sign-in, so a failed removal keeps account and password (H5); a crash between the two leaves the sign-in in the keychain under the id of an account that no longer exists, on the desktop and on the phone alike (named limit: no account lists it, so the sync never sends it) | a removal tombstone under the current name, and under the old name a device up to 0.8.7 holds it by when this device knows that name for this account and no other account here can mean it; if it knows nothing of the name, nothing yet (the removal is noted, see below); and taking-back tombstones for what it published under an earlier address |
| "Sign out on this device", or removing the stored password in Settings › Stored access for a vault still in use | the slot keeps the sign-out mark | nothing |
| An address repaired (same row, another server; here or by the profile) | unchanged | the password under the new name, with what the slot knew under the old one (see "A repair changes the name"); nothing under the old one — a repair made on 0.9.0 before the update gets that version's tombstone under the old one (see "Across an update") |
| Two rows merged or folded | the kept row keeps its slot | nothing |
| The settings profile takes the account away (removed elsewhere) | row and slot go (calendar and mailbox alike); the profile import says so to the secrets sync (`noteSecretLeftWithProfile`) — it is never read from a missing row | taking-back tombstones for what this device wrote for the account itself or carried by a repair; nothing for a password it only took from the sync (its publisher takes it back) |
| The account arrives through the profile (new, or added again) | empty, or as it was | nothing; an open removal of that name on this device ends |
| Removed and added again here before a round (or another account of the same user repaired onto the name) | the new account's slot: empty, it stays empty, as on 0.9.0, and a newer password from elsewhere reaches it; with a password, it goes out above all known under the name — no removed account's password reaches any slot (seventh and eighth round, H2, S2, S3) | with a password of its own, nothing (the removal ends); with an empty slot, the removal tombstone, as on `main`: the act's, and the slot listed here holds nothing it could take |
| A list of a kind of account that may not be whole (`accountsReady`: the calendar runtime starting, or missing) | unchanged | nothing is decided from what it leaves out: a removal waits and no tombstone is written; no floor and no note of a slot goes; no repair is carried, and the note of the slot waits with it; an entry of the document for no account on the list is neither remembered nor reported as waiting; the first round after an update waits (see "Across an update") |

## A repair changes the name, not the history

The slot of a repaired account keeps under its new name what it knew under
the name it was last listed under (`slotNames`, kept in the device's local
record of the secrets sync). Three things go along, each by its own rule:

- **Received or typed** belongs to the slot: whether its password came in
  through the sync is what it was under the old name, whatever this device
  knows of the new one — a password, a tombstone of another device, or an
  open removal of another account there (below) — unless the slot holds another password than the one
  the sync last left in it: that one was typed in the save that repaired it,
  and is typed here, as on `main`, which carried nothing (rule R, fifth and
  sixth review round; "R4edit", "Rtomb", "Rloss") — except onto the name of
  an account removed in the same gap whose password this device had received
  there: there it keeps that name's mark and follows a change made elsewhere,
  as on `main`, where "received" is the name's (eleventh round: without it a
  password typed later on another device reached every device but this one,
  where `main` gives it to all). Not where this device left that name itself
  with a repair and nothing newer came there since (`repairRevs`): on `main`
  that repair wrote the tombstone of an absence there, this device's own,
  without the mark, and the password typed back onto the name stayed
  (review of the eleventh round, B, search seed 704341; with the mark it
  followed an older password typed elsewhere before). A password typed later over one whose
  "received" a repair carried is typed here, as on `main`
  (`carriedReceived`, see "Above a tombstone of another device"). An entry
  under the old spelling of the name (one a device up to 0.8.7 writes) counts
  as received for such a slot only where its own name was received: on
  `main` the slot was written anew under the new name, typed there, and an
  older password a device on 0.8.7 sends under the old spelling after the
  repair does not replace it (twelfth round, class K4, search seeds 107057
  and 609137; fixed block "a device on 0.8.7 sends an older password under
  the old spelling of a repaired name"). The sync filling the empty slot of
  a second account of that user at that server marks that slot as received
  (`twinLeft`, with the mark of what it left there), not the name, while
  another account here holds a password under the name that was not
  received: that password stays typed here, as on `main`, which fills no
  second account, and the slot filled follows a change made elsewhere while
  it holds what the sync left in it (twelfth round, class K5, 15 search
  seeds, among them 501014 and 607346; fixed cells "a second account under a
  name a password typed here holds" in `secretsRepairCells.test.ts`; the
  block "the twin is a dimension" holds the other way). Received needs a proof
  (seventh and eighth round): a mark of what the sync itself put into the
  slot or sent from it, made with a key this device still has — the
  password it confirmed, sent or took in (`hash` of a settled record), the
  slot a tombstone of another device found (`slotMark`) — or the document.
  No record after a lost key is such a mark: the slot as it was when the
  loss was found (`sinceLoss`, `unconfirmed`) may hold what was typed since,
  and a conflict held (`held`) says the document had another password at
  that version ("HeldThenRepair"). For those, and for a mark of the lost key
  (a record not rebuilt, `baselineAfterLoss` leaves a name whose slot moved
  in the same gap; a tombstone whose mark of the slot is of the lost key),
  the export carries nothing for that slot, sends nothing for it and waits,
  and the import reads the document (`provenByDocument`): not typed only
  where another device's entry carries exactly the slot's password — under
  the old name at the record's revision ("RlossGap"), or under the new name
  (the cells "the slot's password"). A value this device sent itself proves
  nothing about having received it. Where there is no proof it does what
  `main` does by its rule, which carried nothing: typed here (named limit
  below). A tombstone remembered by a build before this rule, or while no
  listed slot held the name, has no mark either: typed here.
- **The floor**: every revision the slot knew under the old name (its entry,
  the revisions it saw there and did not take). A password typed after the
  repair, or a removal, goes out above it and above all the device knows of
  the new name (`floors`). Not a password the slot brings unchanged onto a
  tombstone of another device: it goes out one revision above that
  tombstone (`keptMark`, "Above a tombstone of another device" below). Not
  the tombstone of a removal this device made under the old name: the slot
  listed there was connected after it, and the revision is the removed
  account's; on `main` the slot's password goes out under the new name one
  above what it knew there (search seed 703806: above the removal, a
  password typed here climbed over one typed later on another device; the
  cells "old name: own removal" in `secretsRepairCells.test.ts`).
- **The version** (revision, time, device) of the entry the slot holds goes
  along only from a settled password: not a tombstone, not a record of a
  lost key, not held, not waiting to be confirmed. It goes nowhere the new
  name holds a tombstone (the password goes out above that one) or a record
  with the slot's own password (that record keeps its version). Unchanged,
  the password then goes out under the new name with the version it had;
  changed since, it goes out above the floor. A password only received with
  no version to carry never goes out as a new value (seventh round, M1,
  "StaleAbove"): it waits for the document like a slot after a lost key
  (`sinceLoss` at revision 0, keeping every revision the new name had seen
  as `heldRev`). The import takes what the document holds under the new
  name; with nothing there it goes out below every entry (`unconfirmed`,
  revision 0, a moment before its time). Typed meanwhile, it goes out above
  every revision seen there. What is typed here goes out as a new value
  above the floor, after the import decided it ("M1loss").

A removal takes the mark of having received the password under its name —
and only when no account listed on this device holds a password there any
more (ninth round, rule 1: received belongs to the slot; tenth round, S1).
Once per removal (`retired`: "Remove account" here, or the profile took the
account away), in the first round that finds its note on a whole list of its
kind and before anything else of that round, the mark goes
(`beginRemovedNames`, the note keeps `begun`). A second account of that user
at that server still listed with its password (the twin), or an account added
again whose password was typed here, keeps the mark and follows a change made
elsewhere, as on `main` (tenth round, S1 and H2: a password typed later on
another device reaches it). Kept with no such account left, the mark would
go with an account added again under the name and repaired onto another one
before its password came (`carryRepairedKnowledge`), and a password typed on
it after a lost key would give way to an older one (search seed 100655;
`main` carries nothing over a repair). Nothing else is
taken, then or later: what an import writes under the name afterwards — a
new account's password taken on a list that was not whole yet — is the new
account's, and an account repaired onto the name keeps its slot's own mark
of having received its password, as every repair does, and follows a change
made elsewhere as before. No version goes along onto such a name: the record
of the name keeps the removed account's version, so no entry of it — at or
below what this device knew — is taken, and what this device writes there
goes out above all it knew under either name (eighth round, S2, "H2onto").
A password received under the old name goes out there as received, not as
typed over (`typedOver` is not set while the removal is open). An entry
written above the removal by a device that did not know it yet is taken like
any newer one: "LagRepublishNewName" below. An empty slot new to a name — an account added again or
connected anew, an account repaired onto the name, and every slot on a
record a version without notes wrote — stays empty (`markNewEmptySlots`, S3):
the record of the name says the slot holds nothing, so the import does not
fill it from the document, and a newer password from elsewhere still reaches
it. Not while another account listed here holds a password under the name
(tenth round, rule 3): the record is then that slot's, and the mark of no
password would make its unchanged password a change — a new revision of this
device for nothing, which put the name above a password typed meanwhile on a
device that had not seen it (a second account of that user at that server,
connected on every device: on `main` the password typed later reached every
device, here none). The new slot stays empty, as on `main`, until a password
under the name changes. Only a
slot the sync knew under that name (its note), on a whole list, is filled
again when it was emptied outside the port — and only such a slot takes the
password of the version it knew after a lost key (round twelve), on a record
this version wrote; on one of a version without notes, as that version did.
A password typed here over one received keeps following a change made
elsewhere under the same name, as in every version since 0.8.7; a repair
carries it as typed (`typedOver`). Not over one whose "received" only a
repair carried here (`carriedReceived`): that one is typed here, as on
`main` ("Above a tombstone of another device", eleventh round) — also where
the record under the name is a tombstone of another device the carried slot
stood above, and together with the mark under the account's old name, where a
device on 0.8.7 wrote and this device read it (a repair here writes no value
under the new name; on `main` the repaired value stood above it). Fixed cases: "a name
with a removal open begins anew" and "received belongs to the slot" in
`apps/desktop/src/services/secretsRemovalCases.test.ts`; each runs the same
steps a second time on the port of `main` and fails where a device ends
worse than there (a password typed last that `main` delivers and the
branch does not, or the removed account's password anywhere). "Received
belongs to the slot" holds both ways: the removed account's password comes
back nowhere, and a password typed later — on the device that removed, on
one that only received, on one on 0.9.0, or after a round on a list that
was not whole — reaches every device that only received. Typed on a new
device before its first round, it goes out at revision one and stays below
the revision the name already has, on `main` too; it reaches the others
once it is typed again on a device that knows the name.

A carry waits for a whole list of its kind; it adds to what the device
learnt under the new name meanwhile and takes nothing away (seventh round,
S2, "LateCarry"). An import that writes the slot under its new name while
its carry waits makes the new name the slot's: the note follows the slot,
the floor of the old name still goes along (`noteCarriedFloor`), and
"received" stays as the import set it. Every other assignment of the carry
only adds: the floor is a maximum, the version goes nowhere the new name has
a tombstone or the slot's own password, and a version it carries keeps every
revision the new name had seen (`heldRev`).

| Old name (the record this device had) ↓ / new name → | nothing | the slot's password | another password | tombstone of another device | this device's removal (open or confirmed) |
|---|---|---|---|---|---|
| nothing (listed, nothing in any round) | typed; nothing else; a new value | typed; that record's version | typed; above all known | typed; above the tombstone | typed; above its tombstone, the removal ends |
| a password received | received; old version; floor | received; that record's version; floor | received; old version, the other one counts as seen; floor | received; above the tombstone, not the floor; typed in the save: above the floor too | received; above its tombstone and the floor, the removal ends |
| a password typed here | typed; old version; floor | typed; that record's version; floor | typed; old version, the other one counts as seen; floor | typed; above the tombstone, not the floor; typed in the save: above the floor too | typed; above its tombstone and the floor, the removal ends |
| a record of a lost key (or held, or waiting to be confirmed) | as it was; floor; received: waits for the document, typed: a new value above it | as it was; floor; received: waits for the document, typed: above all known | as it was; floor; received: waits for the document, typed: above all known | as it was; received, proven by the document: above the tombstone, not the floor; otherwise above the floor too | as it was; above its tombstone and the floor |
| a tombstone of another device (the account was still here) | as it was; floor; received: waits for the document, typed: a new value above it | as it was; that record's version | as it was; floor; received: waits for the document, typed: above all known | as it was; above the tombstone, not the floor; typed in the save: above the floor too | as it was; above its tombstone and the floor |
| this device's removal (the account came back) | typed; floor; a new value above it | typed; that record's version | typed; above all known | typed; above the tombstone and the floor | typed; above its tombstone and the floor |

"Received" means the slot follows a newer password from another device under
the new name; "typed", that it is not replaced from elsewhere. "Above all
known" is one revision above every revision the device knew under either
name. Every cell is a test, for a calendar account and a mailbox, in
`apps/desktop/src/services/secretsRepairCells.test.ts`, each checked by what
the device does: the first export after the repair, a newer password from
another device under the new name, and a password typed after the repair.
The row of the records after a lost key is a test for each of the three (a
lost key, held, waiting to be confirmed), the row of a typed password once
more with a newer password seen there and not taken; the chain of repairs
is a test of its own.

Every cell is also a test with a password typed in the save that repairs and
with nothing typed, each with the key of the marks kept and lost in the gap
(the export alone first, or a whole round). The measure is the rule: what is
typed stays on the device that typed it, and only what is provably received
follows the password typed last. Beside each cell the same steps run on the
port of `main` (89abe6ced carries the port of v0.9.0 unchanged,
`secretsV090.ts`), and a cell is red where the branch ends worse than
`main` — `main` keeps what was typed and the branch does not, or `main` lets
a received password follow and the branch keeps it — but for the decided
cells below. Measured so, per variant (108 cells each, the key kept, lost
with the export first, lost with a round): typed in the save that repairs,
`main` loses it in 90, the branch in none. Nothing typed, the branch follows
in 6 cells where `main` does not; `main` follows where the branch keeps the
password in 40 cells of a password typed here earlier, which `main`
overwrites, and in the decided cells: 6 with the key kept, 14 with it lost.

The decided cells — one named limit of 34 cells (coordination, 27.11.; the
44 cells of the seventh round less the 16 the document proves, and the 6 of
the eighth with the key kept, decided alike):
nothing typed, and the record under the old name proves nothing — a held
conflict with the key kept, in the cells whose new name holds a tombstone of
another device, another password, or this device's confirmed removal (3
cells for each kind, 6 in all); with the key lost in the gap, the same three
for a held conflict and, for a tombstone of another device, the cells whose
new name holds nothing, another password, a tombstone of another device or
the confirmed removal (7 for each kind and variant, 28 in all). 34 cells in
all. The slot counts as typed there; `main` follows, and in the same cells
with a password typed it loses that password in all but the cells whose new
name holds nothing — `main` does not tell the two apart. It follows because
it applies a tombstone of another device to a listed slot and empties it, or
reads "received" by name from the record of the account that had the new
name before. The cells whose new name carries the slot's very password, from
another device, are proven by the document and follow.

Nothing at all is carried from a name another account on the device had
already before this round (two rows, one name), from an alias, or without a
note of the slot. Two accounts of one user that move at once — A from a to c,
B from b to a — each carry their own: a is B's name now, but it was A's. What
each slot carries is read as the record stood before any of them moved. An
entry carried with its version is this device's to take back (`moved`) until
it takes a newer password under that name or one is typed there.

### The revisions of a repair

`main` writes, at a repair, the tombstone of an absence under the old name
(one above what the device knew there) and the slot's password under the new
name (one above what it knew there). This version writes neither — a repair
infers no removal (the rule of 25.11.), and an unchanged password keeps its
version — but it counts both revisions, so a password typed on this device
after a repair goes out as high as on `main` (eleventh round, "the device
that repaired types afterwards", search seeds 603901 and 600816):

- The old name keeps the revision of that tombstone (`repairRevs`): one above
  the record this device had there, where that record was a password, and
  one above the revision `main` gave the password there when an earlier
  repair brought the slot to that name (`repairValues`): `main` wrote it
  anew there, this version kept its version. Away and back more than once,
  each trip adds the two revisions `main` adds.
- Under the new name the floor is what this device knew there: the record
  there and its revisions seen. A password typed in the save that repairs, or
  written as a new value at the first export, goes out one above it. Where
  the password goes along unchanged (`moved`), or the record still there holds
  it (back on a name it left), `main` wrote it anew at that next revision, so
  the floor is that revision and the next password typed here goes above it.
- A device on 0.8.7 never reads the current spelling of a name. Moving an
  account away and back it writes its own, older password under the old
  spelling, later by time than a password this device carried with its
  version, which keeps the time it had. Old and current spelling are
  compared by time, so the older password took the carried one's place,
  also on the device that typed it; on `main` the repair wrote the slot's
  password anew at that moment. Here the carry notes its moment
  (`movedAt`). An entry under the old spelling written before that moment,
  with another password this device already knows under that old spelling
  (an older one sent again, not one typed in the save that repairs, search
  seed 502383), against a password of this device's own still at its carried
  version, is not taken, and the password goes out anew
  (`renew`): one revision above its version and with the time of the repair,
  as `main` wrote it then, never above a floor of the name, so a password
  typed elsewhere since stays newer (search seeds 711330, 710634, 710531,
  700294). A device that typed and never repairs follows the older password
  as before: on `main` only another device's repair saved it (search seed
  711408, a candidate for a named limit).
- Back on a name it left with a repair, the revision of the tombstone this
  device only counts there (`repairRevs`) is no floor for a carry back onto
  it (twelfth round, rank class, search seed 302278): `main` wrote that
  tombstone and every device saw it, so a password typed under the name
  meanwhile went out above it; here no device saw it, and a password typed
  there meanwhile went out above only what its device knew. Counted, the
  password typed in the save that repairs back climbed over a password typed
  later on a device that received the one typed meanwhile, where on `main` it
  stays. The counted revision still holds for a slot listed again there
  without a carry (`relistRepairedNames`, below).
- A tombstone of another device under the old name, of an account still
  listed here (it took nothing from the slot, the rule of 25.11.), is no
  floor under the new name for a password the slot brings and was not typed
  in that save (twelfth round, rank class, search seed 401783): on `main`
  that password keeps its version there. Counted, it went out again above the
  tombstone's revision and climbed over a password typed under the new name
  meanwhile. A tombstone this device wrote ("Remove account") still counts.
- A slot listed again under a name it left with a repair without a carry
  (another account of that user holds the name it came from) gets the
  revision of that tombstone as its floor (`relistRepairedNames`). An account
  connected anew there (its slot noted under no name yet) gets no floor from
  it (twelfth round, own tombstone on `main`, search seeds 109485 and
  606795): no other device saw that tombstone, so a password typed there
  later on a device that received the old one went out above only what that
  device knew, and gave way to the one typed into the new account, where on
  `main` it stays. Such an account also loses the mark of having received
  under that name: on `main` the record there is this device's own tombstone
  of the absence, so a password typed into it is typed here, not over one
  received (twelfth round, search seeds 109582 and 503018; fixed block "an
  account connected anew under a name another account left with a repair" in
  `secretsRemovalCases.test.ts`).
- A tombstone this device wrote on 0.8.7 under the old name of an address
  (the absence a repair left there, not a removal) is a floor for a password
  typed here since under that address's current name (twelfth round, own
  tombstone on `main`, search seed 300001): on `main` the update made that
  record this device's record under the current name, so the password went
  out above it and stayed. Without it the password went out at what this
  device knew under the current name only and gave way to an older one typed
  on another device. A tombstone of another device under the old name is no
  such floor (the rule above): on `main` that device's record stays its own.
- While a list is not whole, an entry for an account not listed decides
  nothing, but its revision is noted beside a password this device knows
  under that name (seen, not taken; twelfth round, own tombstone on `main`,
  search seed 401387). A password typed here meanwhile goes out above it once
  the list is whole. `main` remembers what it reads there, the tombstone of a
  repair's absence among it, and the password typed went out above that.
  Unnoted, it went out above only what this device knew before and gave way
  to an older password a device on 0.9.0 published again on the way back.
  The price is a named limit ("Typed while a list is not whole", below).
- A password typed in the save that brings a slot onto a name with a
  repair, over a tombstone this device wrote there itself (the absence a
  repair left, not a removal), is typed here, not received: the mark of
  having received under that name goes (twelfth round, own tombstone on
  `main`, search seed 601933). On `main` the record there was the tombstone
  another device wrote, without the mark, and the password stayed as this
  device's own (`local-secret-conflict`); with the mark it followed an older
  password from elsewhere. Without a note of the slot's name yet (the first
  round after the update), a record of this device for the same user at an
  address no account here lists any more says the slot came from there. A
  slot read empty once and back with the password it had received keeps the
  mark (U4b).
- A repair carries the mark of having received under the old name, except
  where the record there is a password typed on this device (`typed`): a
  device on 0.9.0 keeps that mark under a name after typing there, and on
  `main` the repair wrote the slot's password under the new name as this
  device's own (twelfth round, search seed 501322: updated, it repaired onto
  the address of a second account it removed in the same gap, and followed
  an older password another device carried there at the same revision).
  "Typed" is stored, never read from the device of the record: a record goes
  out as typed when the slot holds what this device had not sent or
  received; an import, a received password sent again (above another
  device's tombstone, after a key loss) and a repair never mark one, and the
  records of this device from before its update count as typed once, as on
  `main`, where they stayed the device's own (`typedNoted`). Read from the
  device of the record, a device that had sent a received password again
  above a tombstone, or had it put into a slot that took the name of the
  account that typed it, dropped the mark at the repair and never followed a
  later change again (review of the eleventh round, A; search seeds 107699,
  609965 and 404257). A record of this device whose mark an earlier repair
  carried keeps going as received.
- Onto the name of an account with a removal open (removed here, or taken
  away by the profile, in the same gap), the floor is what this device knew
  under that name only — the record there and its revisions seen — as `main`
  writes the slot's password there one above it. Counted above what it knew
  under the old name too, a password typed earlier on a device that got the
  repair with the profile climbed over the one typed later in the save that
  repaired, on the device that repaired (twelfth round, class K2, search
  seeds 103955, 605897 and 609089; fixed block "a repair onto the name of an
  account removed in the same gap, an older password on the other device").
- The password that left a name with a repair stays in the document there
  (no tombstone), where `main` has the tombstone of an absence above it. A
  device that carried the slot away notes the name (`leftPending`) and, at
  its first import after the carry, the revision that tombstone has at
  least: one above what the document holds there, or the revision of its own
  (`leftBelow`). An account connected anew under that name, empty, takes in
  no entry below it (`absentBelow`): on `main` the slot stays empty there.
  That holds for an entry under the old spelling of the name too (one a
  device up to 0.8.7 writes, read through the alias): on `main` the
  tombstone under the current spelling stayed above it (review of the
  eleventh round, B, search seed 703862: filled from that entry, the slot
  repaired onto the name later went out one revision too low there, and a
  password the device on 0.8.7 typed after it replaced it).
  Without it, the new account received the older password, and a password
  typed into it later on another device could give way to it (twelfth
  round, class K1, search seeds 302031, 304201, 400479 and 403090; fixed
  case "EarlierAddress", which now ends as on `main`). The note goes once the
  document holds an entry at or above it there, or the slot holds a password.
- No tombstone is written and nothing is taken from another device; a password
  sent unchanged above a tombstone of another device keeps the rule of
  "Above a tombstone of another device" (one above that tombstone, with that
  tombstone's time).

Without this, a device on 0.9.0 that wrote both revisions climbed above a
password typed on an updated device after the repair, before that device saw
the round of the device on 0.9.0, and the password gave way to an older one,
where on `main` it stays. Fixed cases: "the device that repaired types
afterwards" and "the revision a repair counts and the devices that never saw
it" in `apps/desktop/src/services/secretsRemovalCases.test.ts`.

The floor holds over a chain of repairs (c to a to b: what the slot knew
under c is a floor under b), and it stays while a removal of its name is
still to be written: "Remove account" right after a repair writes its
tombstone above it. It goes once the device's record under the name is at
or above it, or the name is listed no more, with every list whole and no
removal pending.

An edit of an account — its address repaired — is no act of the settings
profile: the profile orders only "removed" and "revived" (`laterAccountAct`),
and the row of a removed account does not come back with an edit made
elsewhere.

A device coming from 0.9.0 (or from a build of 0.9.x before this rule) has no
note of its slots. It reads its record as before; its first round writes the
note for every account listed then. A repair made before that first round
carries nothing: the device behaves as those versions did for that one repair
— it loses nothing, its password goes out under the new name as a new value
(revision 1 there), and the old address gets the tombstone of an absence
those versions wrote (rule U3, "Across an update").

## Across an update

0.9.0, and the builds of `main` before these rules, told a removal by
comparing lists: an account in their record and missing from their list got
a tombstone at their next round, and a mailbox removed there left no note.
The app may update between the removal and that round (remove, quit, the
desktop updates on the next start). So nothing such a version would have
written in its next round stays unwritten: the first round of this version on
a record that version wrote does that comparison once for each kind of
account (`inferPendingRemovals`), and it writes exactly what that version
would have written and has no consequence on the device that version would
not have had: the tombstone of an absence (one revision above the record,
this device, this round), the record kept "received", no removal of this
device's (`removedIds`, it answers nothing), nothing taken back elsewhere. A
conclusion from lists is no act of the person: listed again, the account
follows a change made elsewhere as before.

The conclusion departs from that version only where the device can prove it
(rule U3, sixth review round): lists and records alone cannot tell an
address repaired from an account removed and another one of that user
connected at another server — on the desktop of 0.9.0 the way a mailbox's
servers change. A wrong "repaired" would leave a password in the document
nobody takes back; a wrong "removed" is exactly the tombstone of 0.9.0, and
the slot keeps its password. So a record of 0.9.0 gets no exception for a
repair: the decision of 25.11. holds for repairs this version sees itself,
and its one proof here is the note of a slot (`slotNames` as the round
began) that names the listed account's slot under the old name — written by
an import of this version on a whole list before the kind was compared. The
same credential under another spelling (folded) stays no removal, as on
0.9.0. Compared over random pending states (removed, repaired, connected
anew, one to three accounts of one user, typed anywhere), the document after
the first round of this version is the one 0.9.0 writes in its next round,
row for row — with one difference that is no conclusion from lists: a
calendar account removed on purpose on 0.9.0 whose record holds a revision
seen and not taken (`heldRev`) gets its removal tombstone one above that
revision (r3 where 0.9.0 writes r2). A tombstone either way; the higher one
wins for sure rather than by the time.

The record says which it is, never a clock: every export of this version
marks it (`notesRemovals`) once every kind was compared; a kind compared
while another waits for a whole list is noted (`comparedKinds`) and not
compared again. A record without the mark was last written by a version
without notes; a round of such a version drops the mark again (it does not
know it), and the next round here compares again, as that version did in
between. A device whose record is empty (new) has nothing to infer.

| Pending at the update | 0.9.0 / `main` before, in its next round | This version, in its first round with a whole list of the kind |
|---|---|---|
| A mailbox removed on purpose, the only one of its user | an absence tombstone | the same tombstone |
| A mailbox removed on purpose while another mailbox of that user stays, at another server | an absence tombstone | the same tombstone: the other mailbox has a record of its own, so it is no repair ("U1") |
| A calendar account removed on purpose | a removal tombstone (its note, `retireSecret`) | the same note: a removal tombstone |
| An account the profile took away (removed elsewhere), mailbox or calendar | an absence tombstone | the same tombstone; the remover's own one is there as well |
| An account signed out (listed, no password) | none (listed) | none |
| The server of an account changed (same user), mailbox or calendar | an absence tombstone under the old address | the same tombstone (rule U3); the slot keeps its password under the new address ("R4upd counterpart") |
| A mailbox removed and another one of that user connected at another server (the desktop of 0.9.0 changes a mailbox's servers so) | an absence tombstone under the old address | the same tombstone ("S1b") |
| A repair this version saw itself: the slot noted under the old name by an import on a whole list, before the kind was compared | — | none: the note proves the repair |
| An address repaired on this device while the list of its kind is listed but not called whole | an absence tombstone under the old address | the same tombstone once the list is whole ("U2flaky") |
| The user of an account changed | an absence tombstone under the old name | the same tombstone ("U2"): another user is another name, not a repair |
| Two rows folded into one | none (the same credential still listed) | none |
| A list of a kind not whole (`accountsReady`), for one round or many — empty, or listed in full but not called whole | none (their guard) | that kind waits; the other kinds are compared, once ("U3", "U3c") |
| A calendar list read empty while the host calls it whole (an index rebuilt, a runtime starting during the read) | absence tombstones for every calendar account, every round | none where the host can tell (`pimAccountListWhole`, the read between two questions, "U4b order"); where it cannot, the same tombstones once, and the device still follows a change made elsewhere ("U4b") |
| Every list empty though accounts were known | none (their guard) | waits |
| A build of `main` before these rules, an account removed there | an absence tombstone | the same |
| Two devices updated at once | their tombstones | the same, settled |
| Back to 0.9.0, a mailbox removed there before any round, forward again | an absence tombstone | none: the record still carries this version's mark (named limit) |

Fixed cases: "R4upd", "U1"–"U5", "U3c", "U4b", "S1b", "U2flaky" and the
comparison over random pending states in
`apps/desktop/src/services/secretsRemovalCases.test.ts`; the search
(`secretsRemovalSearch.test.ts`) has the steps "connects anew" and
"updates".

### Where the list of accounts decides

Every use of what `candidates()` returns, export and import alike
(`packages/ui/src/lib/secretsPort.ts`). The port asks `accountsReady` before
and after it reads the list (`readCandidates`); a kind is whole only when
both answers say so. Both shells answer with `pimAccountListWhole`, the
answer of the account cards: no runtime, or an index rebuilt at the start
whose accounts are not back yet, is not whole; on the phone, a list read
through a runtime that went during the read is not whole either.

| Place | What "not listed" decides | Under the rule |
|---|---|---|
| `baselineAfterLoss` | the mark of no password after a lost key | waits for a whole list ("L1") |
| `carryRepairedKnowledge` | what a repair carries, and from which name | carries nothing on a list not whole |
| `noteSlotNames`, note of a slot | the name a slot is listed under | not updated on a list not whole |
| `noteSlotNames`, pruning notes and floors | a slot or name gone | only after a round with every list whole; a floor stays while a removal under it is due |
| `inferPendingRemovals` | the comparison after an update | per kind, once its list is whole |
| the loop over `retired` (`tombstone`, `restore`) | a removal written | waits |
| `importBundle`, an entry no listed account matches | remembered, or reported as an account unknown here | neither on a list not whole; the import is not settled |
| `importBundle`, a listed account of a kind not whole whose slot is noted under another name | its carry waits | the import is not settled ("FlakyRepair", rule L3) |
| `oldNameId` (in `carryOldKnowledge` and `importBundle`) | an old name meant by one account only, no twin listed | no old name on a list not whole: nothing carried from it |
| `importBundle`, an entry of 0.8.7 or one whose old name the document holds (`foldMatches`, the twin rule) | which of two accounts that differ only in case an old name means | waits on a list not whole; the import is not settled |
| `oldFree` in `tombstone()` | an old name no other account here goes by | runs only inside the loop over `retired`, which waits for a whole list |
| `openRemovedIds`, `reopenOldNames`, the tombstones published again | only what is listed | decides from "listed", never from "missing" |
| `settledKey` | the mark of a settled import | taken from the list as read; whatever waits for a whole list (an entry, a carry, an old name) leaves the import open |

## What arrives

| What the document brings | Account on this device | Account not on this device |
|---|---|---|
| A value the device cannot place (no account here for it) | — | not reported as waiting when this device knew the name, removed an account of that user, or has a record of the same user and service under another address; otherwise reported as waiting for its account |
| A newer value | written into the slot, unless the slot holds a password typed on this device and never received through the sync (it stays, as in every version since 0.8.7; a password typed here later goes out above the newer entry) or the slot is signed out here | remembered only when this device knew the name (not reported as waiting); written into the slot when the account arrives |
| The value this device knows, while its slot is empty | written into the slot again when the slot was emptied outside the secrets sync (its keychain entry deleted; Settings › Stored access of a vault no longer listed, opened again) and is not signed out | — |
| A tombstone | **never applied**: the slot stays; the tombstone is remembered, and this device's password goes out above it, as its own entry | remembered, and published again as it came |

An account leaves a device only through an act on that device or through the
settings profile; a tombstone alone never empties a slot.

A slot new and empty for its name (`markNewEmptySlots`) takes no entry this
device saw under the name and did not take, nor one that is not newer than
it: seen is an entry, not a revision (ninth round, rule 2). What the import
leaves (a held conflict, a password beside one typed here, one beside a slot
signed out here) it remembers by revision, time and device (`heldSeen`,
never the password); an entry of the same revision this device never saw —
typed on a new device, or on 0.9.0, before its first round — is news and
reaches the new account ("HeldThenNew": an account repaired away and
removed, a new one connected under its earlier address; fixed cases "seen
is an entry, not a revision", each against the port of `main`). A record
written before this rule has no `heldSeen` and takes such an entry, as
`main` does.

Devices on 0.9.0 and 0.8.7 publish a tombstone they already know unchanged —
same revision, time and device — and keep no record of a value for an
account they do not have. A value an updated device puts above their absence
tombstone therefore ends the exchange: they never write above it again.

## An open removal (on the device that removed the account)

`T` is the removal tombstone this device wrote, `D` the document's entry under
the same name at an import.

| `D` | Decision |
|---|---|
| a tombstone at or above `T` | the removal is **confirmed** |
| a value at the revision of `T` (it won the tie) | its writer had not seen `T`: **answered**, `T` goes out one revision above it |
| a value above `T`, before the removal was confirmed | it was written while `T` was not in the document: **answered** |
| a value above `T`, after the removal was confirmed | its writer had `T` in view (the account was added again, or kept on purpose): the removal **yields** |
| an account of that name is in this device's list again (the account added again, or another account of the same user on the same server, which is the same sign-in) | the removal ends; a removal not yet written is not written |

A removal of a name this device knew nothing of answers the first value it
finds under that name, at whichever import finds it, for as long as the
account is not on this device again; it forces no read and costs nothing
while the document has none. While its own tombstone is not confirmed, the
port reads the document every round (`awaitsDocument`); afterwards it never
forces a read.

## The outcomes of a settings cycle

The settings cycle of both shells runs the profile step before the secrets
step (`apps/desktop/src/settingsSyncStepOrder.test.ts`). Its outcomes:

| Outcome | Profile | Secrets |
|---|---|---|
| everything goes through | pushed and read in | run |
| the secrets step fails (caught; the cycle goes on) | pushed and read in | not run |
| the profile is read in, its upload fails (the error ends the cycle) | read in, not pushed | not run |
| the profile step fails at the start (the error ends the cycle) | — | not run |
| an act lands after this cycle's profile step | read in; the act's change goes out with the next cycle | run |

A failing profile step never lets the secrets step run. A device that has
received a removal through the profile therefore never publishes that
account's password afterwards.

## Named exceptions

Each stands with its steps as a fixed case in
`apps/desktop/src/services/secretsRemovalSearch.test.ts` or
`apps/desktop/src/services/secretsRemovalCases.test.ts`.

- Devices on 0.9.0 and 0.8.7 follow their own rules. One that holds the
  account as its only one, with a password typed there, publishes it again
  above a removal tombstone before its profile takes the account; its list is
  then empty, and an empty list writes no tombstone in those versions (their
  guard against a list still loading). The password stays in the document.
- A device on 0.9.0 applies a removal tombstone to an account added again on
  it meanwhile — its mark of an import is not cleared by typing — and loses
  that password.
- Devices on 0.9.0 and 0.8.7 know "received through the sync" by name. After
  a repair there (on the device, or brought by the profile) a password it had
  received counts as typed there: it does not follow a change made elsewhere
  until a newer one comes under the new name that it takes, and two such
  devices can each keep their own (statement 5 by their rule).
- Two devices on 0.9.0 lose a password to each other's absence tombstones
  after a repair; an updated device in the fleet publishes it again
  (statement 4), which gives it back to them.
- A device on 0.9.0 or 0.8.7 that removed an account itself while another
  device removed it and added it again (the profile's "revived" outranks this
  device's removal) gets the account back without its password: its record
  matches the document, so it reads nothing in. The user sees the account
  asking for its password and types it again.
- The old place of a removed account stays where the remover did not know the
  old name. An account that later gets that name — another account of the
  same user repaired onto that server — reads the password a device on 0.8.7
  left there, and publishes it under the current name.
- A device whose profile never brings the removal keeps account and password,
  and publishes the password (statement 4 over statement 2).
- A password a device published (above a tombstone too, or carried by a
  repair) stays in the document when that device leaves the fleet before the
  removal reaches it: the vault forgotten there, the device never used again.
- An entry a device up to 0.8.7 writes under the old name and the entry under
  the current name are ordered by their times (the one comparison of two
  times, above). A device on 0.8.7 whose clock runs behind loses a change it
  makes later than one made on an updated device: updated devices that
  received their password keep the earlier one. One whose clock runs ahead
  covers a later change made on an updated device for the devices on 0.8.7
  and the updated ones that received their password.
- A mailbox removed and added again in turn on two updated devices, with a
  device on 0.9.0 in the fleet: the device on 0.9.0 keeps the slot of a
  mailbox the profile took away, gets the row back with the account added
  again, and publishes its old password above the tombstone at the revision
  the new password went out with; the later time wins that tie. The device
  that typed the new password keeps it; the others, the device on 0.9.0 and
  the document hold the old one. The user sees the mailbox fail to sign in
  on those devices and types the password there again. Calendar accounts,
  and fleets without a device on 0.9.0, end on the new password.

- The 34 decided cells of the repair table (see "A repair changes the
  name"): nothing typed in the save that repairs, and the record under the
  old name proves nothing received — a held conflict, or a tombstone of
  another device with the key lost. The slot counts as typed and does not
  follow where `main` follows; in the same cells with a password typed,
  `main` loses that password in all but the ones whose new name holds
  nothing, so it does not tell the two apart. Without a proof the device
  cannot tell them apart either and does for both what keeps a typed
  password; one password typed on the device heals either.
- A repair after a lost key, nothing typed, and nothing to prove the
  password received: the document no longer carries the value under the
  old name (a device on 0.9.0 or `main` that repaired first wrote its
  tombstone of an absence there), carries it at another revision than the
  record knew, or only as this device's own; the record under the old name
  is a held conflict, or a tombstone of another device whose mark of the
  slot is of the lost key; and the document under the new name does not
  carry the slot's password from another device. The password counts as
  typed here, as on `main` by its rule. Once the import decided, it goes
  out as this device's own value above all it knew under the new name —
  where the import left a record there that says what it saw (a password
  seen and not taken is noted only on a record; with none under the new
  name, the device sends at the revision it has, and an entry of the same
  revision there is ordered by time: "RlossGap" with a peer on 0.9.0 and
  nothing typed ends on the older password, as on `main`, H1 of the ninth
  round) — so a newer one
  typed on 0.9.0 or `main` at the repair, at a lower revision, yields to it,
  and the devices that only received hold the older password, as on `main`
  ("M1loss") — and it does not follow a newer one from elsewhere until the
  person types it again. The decided cells (34) are listed under "A repair
  changes the name" ("RlossGap", "Rloss", the cells "key lost" and "held").
- A device that goes back to 0.9.0, removes a mailbox there before 0.9.0
  ran a round, and comes forward again: its record still carries the mark of
  this version (0.9.0 never wrote it), so nothing tells that removal from a
  list. Telling it would need a comparison of lists in every round — the
  very thing these rules ended. The mailbox's password stays in the
  document; typed on that device, for good. The updater never goes back; a
  device goes back only by hand (an older installer on the desktop, an older
  build in TestFlight). With one round on 0.9.0 in between, that round drops
  the mark and the next one here writes the tombstone ("U5").
- A device that goes back to 0.9.0 runs the rules of 0.9.0 on the record
  this version left — also on a record this version made by carrying a
  repaired slot to its new name (`moved`), which 0.9.0 would never have
  made. Comparing its lists, 0.9.0 then writes the tombstone of an absence
  under a name an account of another device still has (ninth round, H4,
  search seed 103616): the document loses that password until the device
  that holds it, updated, publishes it again above the tombstone. The same
  holds for a mailbox removal (above); both need a return by hand.
- A chain of repairs with the password typed in turn on two devices
  ("R4ch2", ninth round, H6): a password typed on N1 over one it had
  received follows a change made elsewhere under the same name; once a
  repair carries it, it counts as typed (`typedOver`), so N1 keeps P4 when
  N2 types P5 after the next repair. `main` ends with P4 too (it carries
  nothing over a repair, so every password there counts as typed after one).

## Checks that decide nothing on their own

Thirteen checks in `packages/ui/src/lib/secretsPort.ts` no test can tell from
their absence; each is a second guard of a rule another place already holds,
kept so the rule does not hang on the order of the code. The last six are the
mutations of the ninth review round that no test kills (rule 4); every other
mutation of that round has a case in
`apps/desktop/src/services/secretsRemovalCases.test.ts` that fails with it.

- **The kind of the record a repair carries from** (`carryRepairedKnowledge`,
  `known.binding.secretType`). A slot is a calendar slot (`pimSecretKey`) or a
  mailbox slot (`mailSecretKey`) in both shells, and each kind has one
  shareable type: the name a slot was noted under is of its own type.
- **An open removal at the start of an export** (`waiting`). The export asks
  again at its end; in between only an account listed again
  (`openRemovedIds`) closes a removal, and a removal closed so needs no
  reading of the document.
- **A slot signed out here among the slots emptied outside the port** (the
  refill in `importBundle`). Not refilled there, it reaches the signed-out
  branch below, which takes nothing either; only the reason in the result
  differs.
- **The kind of an account listed elsewhere that keeps a record of 0.9.0**
  (`inferPendingRemovals`, `secretType`). The match of the bindings compares
  the service first (`bindingMatchesExceptFamily`), and each service has one
  shareable type: a calendar account of the same user never matches a
  mailbox.
- **An old name read for an account** (`alias`, in `inferPendingRemovals`).
  Such a record is only ever written under an old type, which the check of
  the type before it already leaves out.
- **A record of none** (`inferPendingRemovals`, `prior`). An empty record
  has nothing to compare; the mark is only set sooner.
- **A carry that waits for the document asks for an import**
  (`exportBundle`, `forDocument`). The export carries nothing for that slot
  and publishes nothing for it, so the merged document holds an entry the
  export lacks — the old name's, the one proof — and the round imports
  (`SecretsSyncStep`: an import whenever the merged entries differ from the
  export's); with no entry under the old name there is nothing to prove.
- **The empty slot in the guard of a new slot** (`importBundle`, "HeldThenNew":
  `!byId.get(logicalId)?.secret`). The guard also asks for the mark of no
  password in the record; a record carries it while its slot holds a
  password only between a password typed and the next export, and every
  settings round exports before it imports (`SecretsSyncStep`), rewriting the
  record of a slot that changed.
- **A tombstone in the guard of a new slot** (`!entry.tombstone`). The shared
  document holds one entry per name and only ever a newer one
  (`mergeSecretsBundles`): an entry not newer than one this device saw there
  is that very entry, a value, never a tombstone.
- **What a held conflict after a lost key notes as seen** (`seenNotTaken` in
  the branch "the same version with another password"). That entry has the
  version of the record itself; an entry of the record's own version reaches
  a new empty slot only through the refill of a slot emptied outside the
  port, which asks for the note of the slot under the name — a new slot has
  none.
- **The revisions of the name itself in the floor of a slot repaired onto a
  name with a removal open** (`carryRepairedKnowledge`, `there`). The record of
  that name is what the export writes above (`previous.entryRev`,
  `previous.heldRev`); the floor adds the old name's revisions, which the
  record does not have.
- **The note of the slot in the refill of a slot emptied outside the port**
  (`meta.slotNames?.[here.slot] === logicalId`, mutation `emptiedAnySlot`,
  tenth round). `noteSlotNames` runs earlier in the same import and notes
  every slot of a whole list under the name it is listed under now; on a
  whole list the condition is always true there, and on a list not whole the
  refill is not reached (`ready`).

One choice no test can tell either: **an absence tombstone never goes above
a revision seen and held** (`heldRev`, H1 of the fifth review round); it goes
out at the record's revision plus one, as 0.9.0 wrote it (that "plus one",
its device and the closing of the old name are tested). A held revision is
only written by an import of this version for an account on the list
(`signedOutHere`, a password typed here, a slot as it was at a lost key). A
record carrying one reaches the inference only when its account left the
list without a note while its kind waited — an address repaired on a list
listed but not whole — or after a return to 0.9.0; in both, 0.9.0 writes the
same revision in the same state.

## Limits outside these rules

- **A note to the secrets sync that the store refuses, when the profile
  takes a mailbox away.** The profile import removes the row first and then
  tells the secrets sync (`noteSecretLeftWithProfile`); should that write
  fail, no later application tries again, since the row is gone. What this
  device itself put into the document for the mailbox (its own entry, or one
  carried by a repair) stays there. The calendar takes the same way.
- **A removal older than 180 days.** The settings profile forgets a
  "removed" after 180 days (`REMOVED_ACCOUNT_TTL_DAYS`). A device that was
  offline longer still has the account, brings its row back to the profile,
  and publishes its password above the confirmed tombstone; the remover
  yields. Account and password are back on every device.
- **An end of the app between writing a slot and writing the record.** An
  import writes the slot first and the record after it. Should the app end in
  between, the slot holds a password received through the sync with no record
  of it; the next export publishes it as a change made here, and from then on
  it counts as typed here: it no longer follows a change made elsewhere.

## Findings outside these rules

- **A password typed on a device that lagged yields to a higher revision it
  never saw (review 2026-11-26, fourth round, M3; on `main` in every version
  since 0.8.7, not a decision of this branch).** A value
  goes out one revision above all its device knew; a device that missed P2
  and P3 and types NEW writes it at revision 2, and P3 at revision 3 wins
  everywhere, on the device that typed NEW too. Every version since 0.8.7
  decides so under one name ("R4editCtl"). Typed in the save that repairs the
  address, NEW is typed here and stays on that device, as on 0.9.0 (rule R,
  "R4edit"); the other devices keep P3. The same holds for a device away
  while an account is repaired away and back, where the others wrote more
  than it comes back with ("the part main shares" of "M3", see "Above a
  tombstone of another device"): it ends as on `main`. Fixed cases in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`.
- **Typed while a list is not whole (twelfth round, rule 4; a named limit,
  decided by the maintainer on 2026-12-18: variant A, "as built").** Steps: a
  device's calendar list is not whole for a while (an index rebuilt); the
  person types a password there, and shortly after a newer one is typed for
  the same account on another device. The device notes the revision of the
  newer one it sees meanwhile (the rule above, search seed 401387), and once
  the list is whole its password goes out above it: every device ends with
  the password typed first, where on `main` the newer one stays. Typing the
  newer one again ends it. The device cannot tell the two orders apart: while
  the list is not whole it cannot read the slot, so it does not know whether
  the password was typed before or after the one it saw. Not built: variant
  B (note nothing while the list is not whole) loses search seeds 302501 and
  401387 instead — a password typed there gives way to an older one a device
  on an older version sends again on the way back from a repair; the
  reviewer's variant C (note only a tombstone seen) behaves as B, and
  "HeldRevOnly" (note only a revision held) as this version, losing search
  seed 105554.
  Fixed case "named limit (search seed 105554 …)" in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`, with today's
  outcome against `main`.
- **Two passwords typed one after the other, the first on a device away
  (search seed 601499; a named limit, decided by the maintainer on
  2026-12-18).** Steps: two devices type a new password for one account
  shortly one after the other; the first is away from the network and sends
  its password only later. Both went out one revision above what each knew,
  so they meet at the same revision, and the later export wins: every device
  ends with the password of the device that sent last, though it was typed
  first. Typing the wanted one again ends it. Every version decides so; on
  `main` the later typed one stays in the search case only because a device
  signed out of the account writes its slot at a repair there ("signed in
  again", a fault of `main`), which lifts it one revision. Not built: a time
  of typing in each entry (0.9.0 stamps an entry at its export), or a slot
  signed out writing (against "Sign out on this device stays signed out").
  Fixed case "named limit (search seed 601499) …" in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`, the same on
  `main` and here (probe OFFTIE of the eleventh review round).
- **Two accounts with one name on a device (on `main` as well).** Two rows of
  one mailbox under different ids — connected twice, or a user changed on
  another device onto an address this device already has — are two
  candidates with one name: every version writes both under that name, the
  record follows whichever went last, and the device sends every round until
  the person folds them (the account repair shows each such group,
  `mailboxDuplicates.ts`).

- **A change made on 0.8.7, taken by an updated device (round eight).** Steps:
  a device on 0.8.7 (D1) has the password m1 it typed; an updated device (D0)
  and one on 0.9.0 (D2) received it. D0 types m2, D1 types m3 (neither has
  seen the other), D0 runs a round (m2 goes out), D0 types m4. Afterwards
  every device holds m3, the change made on 0.8.7, which D0 took under the
  old name; under the current name the document keeps m4, the password typed
  last on D0, at a higher revision, and no device holds it. The user who
  typed m4 on D0 finds m3 there again; a device that joins later, or one on
  0.9.0 that takes the current name, gets m4. Statement 5 counts the value
  under the old name for updated devices; the case stands as a fixed case
  with today's outcome in `apps/desktop/src/services/secretsRemovalSearch.test.ts`.
- **The name taken again while a device lags on the profile (ninth round;
  a named limit, decided by the maintainer on 2026-12-01: no way below is
  built).** In short: an account created again without a password gets the
  old password on the other devices and keeps it until someone types a new
  one, where on `main` it stays empty; a new password typed on a device set
  up fresh, before its first round, does not arrive on the other devices,
  where on `main` it does; typed on a device that already took part, it
  arrives everywhere. The limit is exactly that wide: a case of the search
  counted here is shown by a switch that takes away its cause, and anything
  wider is a fault, not this limit. Steps: an account X with password P1 on three devices;
  N1 removes X and, in the same gap, adds an account of that user at that
  server (or repairs another one onto it); D2's profile brings both, D3's
  not yet. D3 still lists X, so the removal tombstone does not empty its slot
  (the rule of 25.11.): it publishes P1 above the tombstone as its own. N1
  and D2 list the new account under that name, and P1 is a newer value for
  it: the removed account's password reaches the new account there; D3 ends
  empty once its profile arrives. On `main` D3 applies the tombstone instead,
  so the case does not arise there — at the price the rule of 25.11. was
  made against (a listed account emptied by another device's tombstone). The
  device cannot tell D3's entry from a password typed on D3 for the new
  account. What follows (probe SPLIT of the tenth review round,
  `how=lagRepublish`): with nothing typed later, N1 and D2 end with P1 for
  the new account, where on `main` it stays empty; a password typed for it on
  a new device before that device's first round stays on that device alone,
  and the document keeps P1, where on `main` it reaches every device; one typed on a
  device that already took part arrives everywhere. Ways that were
  considered and are not built: (a) a tombstone that marks an
  act of the person ("removed on purpose") empties the slot of a device
  still listing the account when that slot holds no password typed there
  since; (b) a name taken again in the gap of a removal begins anew on every
  device whose profile brings both changes: it takes nothing published above
  that tombstone until a password is typed for it somewhere. The search of
  the ninth round finds the class where a device's profile lags or comes
  before the remover's round. Fixed cases with today's outcome
  ("LagRepublishNewName", with a password typed later on a new device and on
  one that took part, each against `main`) in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`.
  The search of the tenth round finds a variant where the republish is a
  carry (seed 302422): D0 holds a password it typed after a lost key; in the
  round after another device repaired the account onto a name whose removal
  D0 had noted, D0 carries it there through the branch for a name with a
  removal open (`carryRepairedKnowledge`, `removalNoted`), above a floor of
  the old name's and the name's own revisions (revision 3). In the same gap
  the remover, whose calendar list was not whole, knew revision 1 of that
  name, removed the account and added it again with a typed password, which
  went out at revision 2. The higher revision wins; the remover keeps its
  typed password beside it (`local-secret-conflict`: the case on `main`
  above), and the devices that only received get the removed account's
  password for the new one. The floor does not decide it (review of the
  tenth round): without it the two entries meet at one revision, and D0's
  clock, three hours ahead, wins the tie. On `main` the same seed ends with
  no finding (search of the eleventh round, run on the port of `main`).

- **An account connected at an earlier address of a removed account (ninth
  round; a named limit, decided by the maintainer on 2026-12-01: no way below
  is built).** In short: an account connected again without a password gets,
  on another device, the password that last held there; on `main` it stays
  empty. Steps: an account N at server A with password P
  typed on D0; N repaired to server B (the entry under A stays in the
  document — a repair infers no removal, decision of 25.11.); then N removed,
  and in the same gap an account of the same user connected at A (on the
  remover, or a second account of that user there). The remover takes back
  what it wrote under earlier addresses only where no account on it has that
  address; here one has. Another device that lists the new account at A
  reads P there, as the import reads the old entry of any repaired address
  once an account here has it (`address-changed-here`). On `main` the repair
  writes an absence tombstone under A, so the case does not arise there. The
  search of the ninth round finds 11 seeds of this class without another
  limit. Ways that were considered and are not built: (a) the take-back of a removal
  also covers an earlier address where the only account is one new and
  empty for that name (connected after the removal); a device whose profile
  brought the new account first and took P keeps it under the rule of 25.11.
  above; (b) as now: same user, same server, so probably the same password —
  the account reads it. Narrowed in the twelfth round (class K1, see "The
  revisions of a repair"): a device that carried the slot away from A with
  the repair takes nothing below the tombstone `main` has there into an
  empty account connected anew at A, so the steps above end as on `main`
  (fixed case "EarlierAddress", and the same steps on `main`, in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`). The limit stays
  for a device that never held N at A: it has nothing to count and reads P
  there.

- **Connected anew at an address a repair left, two devices type (twelfth
  round, rule 4; the decision is open).** An account N at A repaired to B and
  removed; an account of that user connected anew at A on two devices; D1
  types a password, then D0 types a newer one. On `main` D1 follows the newer
  one only where the repair of another device reached the document first (D1
  then read that device's tombstone of the absence under A as received);
  where its own repair came first, it keeps its own, typed there. This
  version writes nothing at a repair and cannot tell the two orders apart; it
  takes the second: D1 keeps the password it typed first until one is typed
  there anew. Keeping the mark of having received instead (way "K1E") ends
  the steps as on `main`, but brings back search seeds 109582 and 503018
  (typed into an account connected anew, it followed an older password sent
  again) and fails the fixed block "scenarios 1–300". Fixed block "connected
  anew at an address a repair left (twelfth round, K1)" in
  `apps/desktop/src/services/secretsRemovalCases.test.ts`, with today's
  outcome.
