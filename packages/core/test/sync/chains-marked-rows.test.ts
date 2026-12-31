import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { closeChains, KINDS, playChain, folderFoldsCase, rankOf, worseThanMain, type Kind } from "../helpers/chainOracle.js";

/**
 * Chains over rows an older version left to be compared again
 * (`SyncState.recheck`, abgleich-eigene-notiz-verloren, U3): a synced note
 * carries the mark with even odds, and goes or moves with or without the
 * app. A note nobody compared is the only original where the remote holds
 * it: nothing this device did since may replace it unasked
 * (`SyncQueue.giveWay`).
 *
 * Held to main (`d35eed76b`, recorded in `fixtures/chainOracleMain.json`): in
 * no chain does a note or another device's file end worse than in main's run
 * of the same chain, where worse means lost, moved or a failure (`rankOf` 3
 * or more) above what main did to it (`worseThanMain`). A
 * deleted note that comes back, doubled or stale (rank 2) is compared over
 * thousands of seeds by the ranges below, not here: the engine meets
 * another device's note under a name with a condition where main deleted or
 * replaced it unasked, and a note deleted without the app, whose name
 * another note took before the app noticed, comes back instead of going
 * (abgleich-eigene-notiz-verloren). The fixture keeps main's verdicts from
 * rank 2, for that comparison. The seeds are those the oracle found, and
 * the first twenty; `KNOWN` names a chain that ends worse, with the reason.
 *
 * `MARKED_ORACLE_FROM` and `MARKED_ORACLE_SEEDS` play a range instead and print each end as
 * `R2 {…}`, for comparing two versions of the engine over thousands of
 * seeds; `MARKED_ORACLE_RECORD` prints the verdicts the fixture keeps.
 */

afterEach(closeChains);

const NAMED = [483, 548, 1910];
const KNOWN: Record<string, string> = {};
// Family A, a named limit (`giveWay` in `SyncQueue.ts`,
// `docs/engineering/Sync_Retry_And_Recovery.md`; the chains without the app
// name theirs in `chains-outside-the-app.test.ts`): only these chains may
// bring a note back that stays gone at main. Chain 483 (Drive, Dropbox): the
// marked note `K1.md` goes without the app, another note is moved onto its
// name before the app noticed, and that move is refused; the later moves at
// that name go as moves of a file this device did not know there
// (`unknownAfterRetiredMove`, review 3, N1), so they leave the vanished note
// at the remote, and it comes back. Main moved it on and replaced it there.
const FAMILY_A = new Set([7, 483]);
const MAIN = JSON.parse(readFileSync(new URL("../fixtures/chainOracleMain.json", import.meta.url), "utf8")) as Record<string, Record<string, string[]>>;

async function judged(kind: Kind, seed: number): Promise<{ v: string[]; line: string }> {
  try {
    const end = await playChain(kind, seed, 0.5);
    return { v: end.v, line: JSON.stringify({ kind, seed, ...end }) };
  } catch (e) {
    const crash = String((e as Error)?.stack ?? e).slice(0, 600);
    return { v: [`crash ${crash.split("\n")[0]}`], line: JSON.stringify({ kind, seed, crash }) };
  }
}

// Played only where main's endings were played: a folder that tells case apart (`folderFoldsCase`).
describe.skipIf(folderFoldsCase())("chains over rows marked to be compared again (oracle)", () => {
  const range = process.env.MARKED_ORACLE_SEEDS;
  const seeds = range
    ? Array.from({ length: Number(range) }, (_, i) => Number(process.env.MARKED_ORACLE_FROM ?? 1) + i)
    : [...NAMED, ...Array.from({ length: 20 }, (_, i) => i + 1)];
  for (const kind of KINDS) {
    it(`${kind}: no chain ends worse than on main`, async () => {
      expect.hasAssertions();
      const worse: string[] = [];
      for (const seed of seeds) {
        const { v, line } = await judged(kind, seed);
        if (range) { process.stdout.write(`R2 ${line}\n`); continue; }
        if (process.env.MARKED_ORACLE_RECORD) process.stdout.write(`MAIN marks ${kind}:${seed} ${JSON.stringify(v.filter((x) => x.startsWith("crash") || rankOf(x) >= 2))}\n`);
        const onMain = MAIN["marks"]?.[`${kind}:${seed}`] ?? [];
        if (!FAMILY_A.has(seed)) {
          const backAtMain = new Set(onMain.filter((x) => x.startsWith("resurrected")).map((x) => x.split(" ")[1]));
          for (const x of v) if (x.startsWith("resurrected") && !backAtMain.has(x.split(" ")[1])) worse.push(`seed ${seed}: ${x} (not family A)`);
        }
        if (KNOWN[`${kind}:${seed}`]) continue;
        for (const x of worseThanMain(v, onMain)) worse.push(`seed ${seed}: ${x}`);
      }
      expect(process.env.MARKED_ORACLE_RECORD || range ? [] : worse).toEqual([]);
    }, Number(process.env.MARKED_ORACLE_TIMEOUT ?? 120_000));
  }
});

// Chains 91 and 1018, which end clean on every service: with the upload of a
// move not naming the version this device deleted at the new name
// (`SyncQueue.movedOver`; mutant NOUPLOADOVER of the second review), a
// deleted note came back at Drive, Dropbox and WebDAV and a new note did not
// go up. Not a comparison with main: these chains hold that upload's
// condition, which no other test reaches.
describe.skipIf(folderFoldsCase())("chains over marked rows that end clean", () => {
  for (const kind of KINDS) {
    it(`${kind}: chains 91 and 1018 bring nothing back and leave nothing behind`, async () => {
      expect.hasAssertions();
      for (const seed of [91, 1018]) {
        const { v } = await judged(kind, seed);
        expect(v.filter((x) => rankOf(x) >= 2 || x.startsWith("own-not-on-server")), `seed ${seed}`).toEqual([]);
      }
    });
  }
});

// Chain 1056: with a row that a later move brought under a deleted note's
// name marked for that deletion all the same (`markOfMovedFile` in
// `SyncQueue.ts`, `broughtHere`; mutant NOBROUGHT of the second review),
// another device's r3.md went from the server at Dropbox, WebDAV and S3. This branch ends it without
// that loss on every service (the chain's other endings are main's as well).
describe.skipIf(folderFoldsCase())("a chain over marked rows that holds the deletion's wait", () => {
  for (const kind of KINDS) {
    it(`${kind}: chain 1056 takes no other device's note from the server`, async () => {
      expect.hasAssertions();
      const { v } = await judged(kind, 1056);
      expect(v.filter((x) => x.startsWith("foreign-lost"))).toEqual([]);
    });
  }
});
