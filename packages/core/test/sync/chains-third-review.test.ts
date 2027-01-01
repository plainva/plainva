import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { closeChains, device, KINDS, server, type Kind } from "../helpers/indexedDevices.js";

/**
 * The forms of the third review of abgleich-eigene-notiz-verloren, held to
 * what main does with them: no note of this device and no note of another
 * device is lost, on the remote or here.
 *
 * N2 (chain 50475): a note renamed outside the app, the cycle's pushes
 * arriving with their answers lost, another device writing the old name, and
 * the app moving the note back onto it. The deletion of the old name had
 * arrived; the version it meant (`moved_over`) no longer lay there. Its hash
 * as the moved note's base made the note — with the deleted version's bytes —
 * count as unchanged, and the other device's version replaced it here, with
 * no conflict copy. Now the record is the upload's expectation alone and
 * holds only while the remote shows that version (`SyncWorker`,
 * `replacesOwnDeletedVersion`): the other device's version stays, this
 * device's note is kept as a conflict copy, as on main.
 *
 * N1 (chain 40354): a move whose source the other device had deleted
 * retires (`replaceRefusedRename`); the moves queued after it out of its
 * destination knew the remote there only through its rows. As known, the
 * last of them moved another device's note that lay at its source, and the
 * upload after it replaced that note. Now they go as moves of what this
 * device never had at the remote (`unknownAfterRetiredMove`).
 */

afterEach(closeChains);

const CONFIRMED = { confirmed: true } as never;
type Dev = Awaited<ReturnType<typeof device>>;

async function pair(kind: Kind, files: Record<string, string>) {
  const srv = server(kind);
  const A = await device(() => srv.target());
  const B = await device(() => srv.target());
  await A.first();
  for (const [p, c] of Object.entries(files)) {
    const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    if (dir && !(await A.app.exists(dir))) await A.app.createDir(dir);
    await A.app.writeTextFile(p, c);
    await A.idx.write(p);
  }
  await A.settle();
  await B.first(); await B.settle();
  return { srv, A, B };
}
const own = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith(".plainva")));
async function settle(A: Dev, B: Dev) {
  for (let i = 0; i < 3; i++) {
    for (const d of [A, B]) await d.db.execute(`UPDATE offline_queue SET next_retry_at = 0 WHERE COALESCE(requires_manual_intervention, 0) = 0`);
    await A.settle(2); await B.settle(2);
  }
}
const mv = async (d: Dev, from: string, to: string) => { await d.app.renameItem(from, to); await d.idx.moved(from, to); };
async function failingCycle(d: Dev, at: number, mode: "before" | "after" | "none") {
  if (at >= 0) { d.gate.failAfter = at; d.gate.pushes = 0; d.gate.mode = mode as "before" | "after"; }
  try { await d.cycle(); } catch { /* broken off */ }
  d.gate.failAfter = Infinity;
}

describe("the forms of the third review (abgleich-eigene-notiz-verloren)", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      // N2, chain 50475 and the forms around it: renamed outside the app or
      // in it; the cycle's pushes failing after the remote applied them,
      // before, or not at all.
      for (const [name, how, at, mode] of [["K1", "outside the app", 0, "after"], ["K2", "outside the app", -1, "none"], ["K3", "outside the app", 0, "before"], ["K4", "in the app", 0, "after"], ["K5", "in the app", -1, "none"], ["K6", "outside the app", 1, "after"]] as const) {
        it(`${name}: a synced note renamed ${how}, a cycle (push ${at} fails ${mode}), another device writes the old name, the app moves the note back: both versions stay`, async () => {
          const { srv, A, B } = await pair(kind, { "k3.md": "S3\n", "n1.md": "N\n", "x.md": "X\n" });
          if (how === "outside the app") { await fs.rename(path.join(A.root, "k3.md"), path.join(A.root, "r1.md")); await A.restart(); }
          else await mv(A, "k3.md", "r1.md");
          await failingCycle(A, at, mode);
          await srv.put("k3.md", "THEIRS\n");
          await mv(A, "r1.md", "k3.md");
          await settle(A, B);
          const there = srv.files();
          const here = own(await A.files());
          expect(there["k3.md"]).toBe("THEIRS\n");
          expect([...Object.values(there), ...Object.values(here)]).toContain("S3\n");
          expect(Object.values(here)).toContain("S3\n");
        }, 60_000);
      }

      // N1, chain 40354: the other device deletes S/k; this one moves it to
      // T/r1 and syncs (its pushes failing as above); a third device writes
      // S/r5; this one moves T/r1 onto S/r5 and back. S3 loses S2 here as
      // main does (a move refused by its destination's absence there,
      // follow-up `s3-zug-ohne-quelle`).
      for (const [name, at, mode] of [["H7a", 0, "before"], ["H7b", 1, "before"], ["H7c", 0, "after"], ["H7d", -1, "none"]] as const) {
        (kind === "s3" ? it.fails : it)(`${name}: a move whose source went, moves on from its destination and back: another device's note at the name stays${kind === "s3" ? " (not on S3, as on main)" : ""}`, async () => {
          const { srv, A, B } = await pair(kind, { "S/k.md": "S2\n", "x.md": "X\n" });
          await B.app.deleteItem("S/k.md", false, CONFIRMED); await B.idx.removed("S/k.md"); await B.cycle();
          await A.app.createDir("T"); await mv(A, "S/k.md", "T/r1.md");
          await failingCycle(A, at, mode);
          await srv.put("S/r5.md", "THEIRS\n");
          await mv(A, "T/r1.md", "S/r5.md"); await mv(A, "S/r5.md", "T/r1.md");
          await settle(A, B);
          const there = srv.files();
          const here = own(await A.files());
          expect(there["S/r5.md"]).toBe("THEIRS\n");
          expect(there["T/r1.md"]).toBe("S2\n");
          expect(here["S/r5.md"]).toBe("THEIRS\n");
          expect(here["T/r1.md"]).toBe("S2\n");
        }, 60_000);
      }

      // N1 at the rows that moved on (chains 40883 and 1056 of the oracles):
      // this device moves a synced note onto a name where another device's
      // note lies, unseen here, and on from there. The first move retires,
      // the second goes as one of a file the remote never had from here; the
      // row that moved on with the note describes the copy at its first name.
      // Left with its base, the upload expected that copy at the new name and
      // the reconcile then removed the note here. A deletion of the note
      // queued after the moves went without a condition and took the other
      // device's note. The copy at the first name may stay at the remote and
      // come back here (`unknownAfterRetiredMove` in `SyncQueue`).
      for (const [name, deleted] of [["H8a", false], ["H8b", true]] as const) {
        it(`${name}: a note moved onto another device's note and on${deleted ? ", then deleted" : ""}: that note stays${deleted ? "" : ", and this one at its new name"}`, async () => {
          const { srv, A } = await pair(kind, { "S/r2.md": "S2\n", "x.md": "X\n" });
          await srv.put("S/r3.md", "THEIRS\n");
          await mv(A, "S/r2.md", "S/r3.md"); await mv(A, "S/r3.md", "S/r4.md");
          if (deleted) { await A.app.deleteItem("S/r4.md", false, CONFIRMED); await A.idx.removed("S/r4.md"); }
          await settle(A, A);
          const there = srv.files();
          const here = own(await A.files());
          expect(there["S/r3.md"]).toBe("THEIRS\n");
          expect(here["S/r3.md"]).toBe("THEIRS\n");
          expect(there["S/r4.md"]).toBe(deleted ? undefined : "S2\n");
          expect(here["S/r4.md"]).toBe(deleted ? undefined : "S2\n");
          // Whatever stays of this note at its first name is its own version.
          for (const at of [there, here]) expect([undefined, "S2\n"]).toContain(at["S/r2.md"]);
        }, 60_000);
      }
    });
  }
});
