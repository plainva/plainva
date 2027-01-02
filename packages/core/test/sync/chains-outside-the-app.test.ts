import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { closeChains, KINDS, playChain, folderFoldsCase, rankOf, worseThanMain, type Kind } from "../helpers/chainOracle.js";

/**
 * Chains where notes go or move without the app — another program, a file
 * manager, another editor on the folder (abgleich-eigene-notiz-verloren):
 * the app finds it at its restart, as a deletion or a move nobody confirmed,
 * between moves, deletions and another device's files. No mark: the same
 * chains as `chains-marked-rows.test.ts`, without one.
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
 * `OUTSIDE_ORACLE_FROM` and `OUTSIDE_ORACLE_SEEDS` play a range instead and print each end as
 * `R2 {…}`, for comparing two versions of the engine over thousands of
 * seeds; `OUTSIDE_ORACLE_RECORD` prints the verdicts the fixture keeps.
 */

afterEach(closeChains);

const NAMED = [181, 190, 200, 326, 496, 518, 554, 888, 1090, 1705, 1896, 1974, 2038, 2168];
const KNOWN: Record<string, string> = {
  // Another device's note at the name this device's refused move aimed at
  // moves on with this device's next move at Drive, as main does at Dropbox,
  // S3 and WebDAV (folgestrang verschieben-nur-eigene-fassung).
  "drive:2038": "verschieben-nur-eigene-fassung",
};
// Family A, a named limit (`giveWay` in `SyncQueue.ts`,
// `docs/engineering/Sync_Retry_And_Recovery.md`): a note gone without the
// app, whose name another note took before the app noticed, comes back once
// where main deleted it unconditionally. Only these chains may bring a note
// back that stays gone at main; any other that does fails the test.
const FAMILY_A = new Set([7, 181, 200, 554, 1090, 1705, 1974, 2168]);
const MAIN = JSON.parse(readFileSync(new URL("../fixtures/chainOracleMain.json", import.meta.url), "utf8")) as Record<string, Record<string, string[]>>;

async function judged(kind: Kind, seed: number): Promise<{ v: string[]; line: string }> {
  try {
    const end = await playChain(kind, seed, 0);
    return { v: end.v, line: JSON.stringify({ kind, seed, ...end }) };
  } catch (e) {
    const crash = String((e as Error)?.stack ?? e).slice(0, 600);
    return { v: [`crash ${crash.split("\n")[0]}`], line: JSON.stringify({ kind, seed, crash }) };
  }
}

// Played only where main's endings were played: a folder that tells case apart (`folderFoldsCase`).
describe.skipIf(folderFoldsCase())("chains with notes gone or moved without the app (oracle)", () => {
  const range = process.env.OUTSIDE_ORACLE_SEEDS;
  const seeds = range
    ? Array.from({ length: Number(range) }, (_, i) => Number(process.env.OUTSIDE_ORACLE_FROM ?? 1) + i)
    : [...NAMED, ...Array.from({ length: 20 }, (_, i) => i + 1)];
  for (const kind of KINDS) {
    it(`${kind}: no chain ends worse than on main`, async () => {
      expect.hasAssertions();
      const worse: string[] = [];
      for (const seed of seeds) {
        const { v, line } = await judged(kind, seed);
        if (range) { process.stdout.write(`R2 ${line}\n`); continue; }
        if (process.env.OUTSIDE_ORACLE_RECORD) process.stdout.write(`MAIN outside ${kind}:${seed} ${JSON.stringify(v.filter((x) => x.startsWith("crash") || rankOf(x) >= 2))}\n`);
        const onMain = MAIN["outside"]?.[`${kind}:${seed}`] ?? [];
        if (!FAMILY_A.has(seed)) {
          const backAtMain = new Set(onMain.filter((x) => x.startsWith("resurrected")).map((x) => x.split(" ")[1]));
          for (const x of v) if (x.startsWith("resurrected") && !backAtMain.has(x.split(" ")[1])) worse.push(`seed ${seed}: ${x} (not family A)`);
        }
        if (KNOWN[`${kind}:${seed}`]) continue;
        for (const x of worseThanMain(v, onMain)) worse.push(`seed ${seed}: ${x}`);
      }
      expect(process.env.OUTSIDE_ORACLE_RECORD || range ? [] : worse).toEqual([]);
    }, Number(process.env.OUTSIDE_ORACLE_TIMEOUT ?? 120_000));
  }
});
