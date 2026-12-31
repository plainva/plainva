import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { folderFoldsCase, rankOf, worseThanMain } from "../helpers/chainOracle.js";
import { closeReviewChains, ORACLES, playReviewChain, type Kind, type OracleName } from "../helpers/reviewChains.js";

/**
 * The chain oracles of the second review of abgleich-eigene-notiz-verloren
 * (`helpers/reviewChains.ts`), at the chains that review found and those
 * around them: H1 (`orr` 51988), H3 (`orr` 52034), H4 (`ore` 41063), the
 * chains where the reviewed head ended worse than main (rank 3 or more),
 * 41482 and 40545 (`orx`, B5 and B11), and the chains of this branch's own
 * runs of the same generators (`orc` 107, 392, 600; `orx` 392 to 1140;
 * `ore` 208 to 1148).
 *
 * Held to main (`d35eed76b`, recorded in `fixtures/chainOracleMainReview.json`
 * with this branch's test helpers): in no chain does a note or another
 * device's file end worse than in main's run of the same chain (lost, moved
 * or a failure, `rankOf` 3 or more, above what main did to it:
 * `worseThanMain`). `KNOWN` names a chain that ends worse, with the reason.
 *
 * `REVIEW_ORACLE` with `REVIEW_ORACLE_FROM` and `REVIEW_ORACLE_SEEDS` plays a
 * range of one oracle instead and prints each end as `R2 {…}`;
 * `REVIEW_ORACLE_RECORD` prints the verdicts the fixture keeps.
 */

afterEach(closeReviewChains);

const KINDS: Kind[] = ["drive", "dropbox", "webdav", "s3"];
const NAMED: Record<OracleName, number[]> = {
  orc: [107, 392, 600, 41003, 41065],
  orx: [392, 449, 508, 856, 1140, 40109, 40286, 40545, 41248, 41299, 41482, 41570, 41932, 42486, 42811, 42962],
  ore: [208, 600, 810, 1121, 1148, 40024, 40143, 40633, 41063],
  ory: [40002, 40043, 40221],
  orr: [50039, 51178, 51187, 51774, 51988, 52034, 52093],
};
// What a chain may end with worse than main, by the verdict's start, and why;
// any other verdict worse than main still fails it.
const B1 = { verdict: "foreign-moved", why: "B1: another device's note moved by a move without an expectation (folgestrang fremd-verschoben-ohne-erwartung); it stays on the server" };
const B5 = { verdict: "foreign-lost-server", why: "B5: renames only in case at a service that does not tell case apart (folgestrang, case)" };
const B5ONTO = { verdict: "own-lost", why: "B5: a rename only in case onto another file of this device: the test's adapter replaces that file here, which the app refuses (folgestrang, case); with an adapter that refuses, main and this branch end alike" };
const B11 = { verdict: "own-lost-device", why: "B11: the note stays on the server under an old name, not here (folgestrang); nothing goes from the server" };
// Chain 40109 ends this way at main too, by the order in which the cycles
// meet the app's operations: under load, at main 3 of 72 runs, here 4 of 72
// (drive and dropbox, 36 each); the rest end clean here and with a deleted
// note back at main.
const TIMING = { verdict: "foreign-moved S/r1.md -> S/r3.md", why: "chain 40109 reaches this at main too, by timing (main 3 of 72 runs under load, this branch 4 of 72)" };
// Chains that end as badly as on main, by a cause this branch does not
// touch, with its follow-up's name. Each still ends so here: when the
// follow-up lands, the chain no longer does, this test says so, and the entry
// goes. Chain 449 (`orx`, Drive and Dropbox): an upload queued for a name
// goes out over another device's file that later moves of this device
// carried there without a condition (folgestrang hochladen-behaelt-erwartung).
const LIKE_MAIN: Record<string, { verdict: string; why: string }> = {
  "orx:drive:449": { verdict: "foreign-lost-server S/k3.md", why: "hochladen-behaelt-erwartung" },
  "orx:dropbox:449": { verdict: "foreign-lost-server S/k3.md", why: "hochladen-behaelt-erwartung" },
};
const KNOWN: Record<string, ReadonlyArray<{ verdict: string; why: string }>> = {
  "orx:drive:40109": [TIMING],
  "orx:dropbox:40109": [TIMING],
  "orx:s3:392": [B5ONTO],
  "orx:webdav:508": [B1],
  "orx:s3:508": [B1],
  "orx:drive:856": [B1],
  "orx:dropbox:856": [B1],
  "orx:webdav:856": [B1],
  "orx:s3:856": [B1],
  "orx:drive:1140": [B11],
  "orx:dropbox:1140": [B11],
  "orx:drive:40286": [B1],
  "orx:dropbox:40286": [B1],
  "orx:webdav:40286": [B1],
  "orx:s3:40286": [B1],
  "orx:drive:40545": [B11],
  "orx:dropbox:40545": [B11],
  "orx:drive:41248": [B1],
  "orx:dropbox:41248": [B1],
  "orx:webdav:41248": [B1],
  "orx:s3:41248": [B1],
  "orx:drive:41299": [B1],
  "orx:dropbox:41482": [B5],
  "orx:drive:41570": [B1],
  "orx:dropbox:41570": [B1],
  "orx:webdav:41570": [B1],
  "orx:s3:41570": [B1],
  "orx:drive:41932": [B1],
  "orx:drive:42486": [B1],
  "orx:dropbox:42486": [B1],
  "orx:webdav:42486": [B1],
  "orx:s3:42486": [B1],
  "orx:drive:42811": [B1],
  "orx:drive:42962": [B1],
  "ore:drive:208": [B1],
  "ore:drive:1121": [B1],
  "ore:dropbox:1121": [B1],
  "ore:webdav:1121": [B1],
  "ore:s3:1121": [B1],
  "ore:drive:40024": [B1],
  "ore:dropbox:40024": [B1],
  "ore:webdav:40024": [B1],
  "ore:webdav:40143": [B1],
  "ore:drive:40633": [B1],
  "ore:dropbox:40633": [B1],
  "ore:webdav:40633": [B1],
  "ore:s3:40633": [B1],
  "orr:drive:51178": [B1],
  "orr:dropbox:51178": [B1],
  "orr:webdav:51178": [B1],
  "orr:s3:51178": [B1],
  "orr:drive:51187": [B1],
  "orr:dropbox:51187": [B1],
  "orr:webdav:51187": [B1],
  "orr:s3:51187": [B1],
  "orr:drive:52093": [B1],
};
const MAIN = JSON.parse(readFileSync(new URL("../fixtures/chainOracleMainReview.json", import.meta.url), "utf8")) as Record<string, Record<string, string[]>>;

async function judged(name: OracleName, kind: Kind, seed: number): Promise<{ v: string[]; line: string }> {
  try {
    const end = await playReviewChain(name, kind, seed);
    return { v: end.v, line: JSON.stringify({ oracle: name, kind, seed, ...end }) };
  } catch (e) {
    const crash = String((e as Error)?.stack ?? e).slice(0, 600);
    return { v: [`crash ${crash.split("\n")[0]}`], line: JSON.stringify({ oracle: name, kind, seed, crash }) };
  } finally {
    await closeReviewChains();
  }
}

// Played only where main's endings were played: a folder that tells case apart (`folderFoldsCase`).
describe.skipIf(folderFoldsCase())("the chains of the second review (oracle)", () => {
  const only = process.env.REVIEW_ORACLE as OracleName | undefined;
  const range = process.env.REVIEW_ORACLE_SEEDS;
  for (const name of Object.keys(ORACLES) as OracleName[]) {
    if (only && only !== name) continue;
    const seeds = range
      ? Array.from({ length: Number(range) }, (_, i) => Number(process.env.REVIEW_ORACLE_FROM ?? 40001) + i)
      : NAMED[name];
    for (const kind of KINDS) {
      it(`${name}, ${kind}: no chain ends worse than on main`, async () => {
        expect.hasAssertions();
        const worse: string[] = [];
        for (const seed of seeds) {
          const { v, line } = await judged(name, kind, seed);
          if (range) { process.stdout.write(`R2 ${line}\n`); continue; }
          if (process.env.REVIEW_ORACLE_RECORD) process.stdout.write(`MAIN ${name} ${kind}:${seed} ${JSON.stringify(v.filter((x) => x.startsWith("crash") || rankOf(x) >= 2))}\n`);
          const alike = LIKE_MAIN[`${name}:${kind}:${seed}`];
          if (alike && !v.includes(alike.verdict)) worse.push(`seed ${seed}: no longer "${alike.verdict}" (${alike.why} landed? take it from LIKE_MAIN)`);
          const allowed = KNOWN[`${name}:${kind}:${seed}`];
          for (const x of worseThanMain(v, MAIN[name]?.[`${kind}:${seed}`] ?? [])) {
            if (process.env.REVIEW_ORACLE_SHOW) process.stdout.write(`WORSE ${name}:${kind}:${seed} ${x}\n`);
            if (!allowed?.some((k) => x.startsWith(k.verdict))) worse.push(`seed ${seed}: ${x}`);
          }
        }
        expect(process.env.REVIEW_ORACLE_RECORD || range ? [] : worse).toEqual([]);
      }, Number(process.env.REVIEW_ORACLE_TIMEOUT ?? 120_000));
    }
  }
});
