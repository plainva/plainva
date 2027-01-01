import { promises as fs } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { closeChains, device, KINDS, server, type Kind } from "../helpers/indexedDevices.js";

/**
 * The forms of the fourth review of abgleich-eigene-notiz-verloren
 * (abgleich-eigene-notiz-nachzug), held to what main did before the moves
 * after a refused move went as moves of an unknown file: no note of this
 * device or of another device is lost, and none comes back beside itself.
 *
 * F1 (forms L1, L2, L6, L7 of the review; 105 of 8 800 chains of the third
 * review's oracles): a synced note moved onto a name another device has just
 * written (the move retires, `replaceRefusedRename`), moved back onto its old
 * name and on to a third one before the next cycle. The remote never had the
 * note at the refused destination, so the move back moved nothing there, and
 * from the old name on the note is the one the remote holds. As moves of an
 * unknown file, the copy at the old name stayed at the remote and came back
 * beside the moved note, on the remote and on both devices. *
 * F6 (the review's mutants no test killed): `URM_NOSTOP` — a later move of
 * another note onto the name the retired move's note left keeps that note
 * out of the unknown names, or its move on is dropped and the note lost
 * (form of z3k 50083, Dropbox); `RODV_BINOFF` — an attachment deleted here
 * without a base hash and another one moved onto its name replaces the
 * version this device deleted, not the other way round.
 */

afterEach(closeChains);

type Dev = Awaited<ReturnType<typeof device>>;
const enc = new TextEncoder();

async function pair(kind: Kind, files: Record<string, string>) {
  const srv = server(kind);
  const A = await device(() => srv.target());
  const B = await device(() => srv.target());
  await A.first();
  for (const [p, c] of Object.entries(files)) {
    const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    if (dir && !(await A.app.exists(dir))) await A.app.createDir(dir);
    if (p.endsWith(".png")) await A.app.writeBinaryFile(p, enc.encode(c)); else await A.app.writeTextFile(p, c);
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
const del = async (d: Dev, p: string) => { await d.app.deleteItem(p, false, { confirmed: true } as never); await d.idx.removed(p); };
const put = async (d: Dev, p: string, c: string) => {
  if (p.endsWith(".png")) await d.app.writeBinaryFile(p, enc.encode(c)); else await d.app.writeTextFile(p, c);
  await d.idx.write(p);
};

describe("the forms of the fourth review (abgleich-eigene-notiz-nachzug)", () => {
  for (const kind of KINDS) {
    describe(kind, () => {
      for (const [name, ext, restart, early] of [
        ["L1", "md", true, false],
        ["L2", "md", false, false],
        ["L6", "md", true, true],
        ["L7", "png", true, false],
      ] as const) {
        it(`F1 ${name}: a note moved onto another device's new file${restart ? ", a restart" : ""}${early ? " (written before the move)" : ""}, back onto its name and on: no copy comes back at the old name`, async () => {
          const k2 = `S/k2.${ext}`, r1 = `S/r1.${ext}`, r2 = `S/r2.${ext}`;
          const mine = ext === "png" ? "PNG-S2" : "S2\n", theirs = ext === "png" ? "THEIRS" : "THEIRS\n";
          const { srv, A, B } = await pair(kind, { [k2]: mine, "x.md": "X\n" });
          if (early) await srv.put(r1, theirs);
          await mv(A, k2, r1);
          if (restart) await A.restart();
          if (!early) await srv.put(r1, theirs);
          await mv(A, r1, k2);
          await mv(A, k2, r2);
          await settle(A, B);
          const want = { [r1]: theirs, [r2]: mine, "x.md": "X\n" };
          expect(own(srv.files())).toEqual(want);
          expect(own(await A.files())).toEqual(want);
          expect(own(await B.files())).toEqual(want);
        }, 120_000);
      }

      for (const ext of ["md", "png"] as const) {
        it(`F1, the move arrived and its answer was lost (${ext}): back onto the old name, where another device has written since, and on: that note stays`, async () => {
          // The destination then holds the file's own bytes: the remote has
          // it there and nothing of it at the source (chains 40754 and 40864
          // of the third review's oracles).
          const k2 = `k2.${ext}`, r1 = `r1.${ext}`, r2 = `r2.${ext}`;
          const mine = ext === "png" ? "PNG-S2" : "S2\n", theirs = ext === "png" ? "THEIRS" : "THEIRS\n";
          const { srv, A, B } = await pair(kind, { [k2]: mine, "x.md": "X\n" });
          await mv(A, k2, r1);
          A.gate.failAfter = 0; A.gate.pushes = 0; A.gate.mode = "after";
          await A.cycle().catch(() => undefined);
          A.gate.failAfter = Infinity;
          await srv.put(k2, theirs);
          await mv(A, r1, k2);
          await mv(A, k2, r2);
          await settle(A, B);
          const server = own(srv.files());
          expect(server[k2]).toBe(theirs);
          expect(server[r2]).toBe(mine);
          expect(own(await A.files())[k2]).toBe(theirs);
          expect(own(await B.files())[k2]).toBe(theirs);
        }, 120_000);
      }

      it("F1, a row still to be compared (recheck): a note gone without the app, a new one under its name moved onto another device's file and back: the gone note's copy stays", async () => {
        // The row at the old name may then be the new file's, and the copy
        // at the source the gone note's only original (chain 50306 of the
        // third review's oracles; chains 50116 and 50190).
        const { srv, A, B } = await pair(kind, { "k1.md": "S1\n", "x.md": "X\n" });
        await A.db.execute("UPDATE sync_state SET recheck = 1 WHERE path = 'k1.md'");
        await srv.put("n1.md", "THEIRS\n");
        await fs.rm(path.join(A.root, "k1.md"));
        await A.restart();
        await put(A, "k1.md", "S8\n");
        await mv(A, "k1.md", "n1.md");
        await mv(A, "n1.md", "k1.md");
        await settle(A, B);
        const server = own(srv.files());
        expect(server["n1.md"]).toBe("THEIRS\n");
        expect(Object.values(server)).toContain("S1\n");
        expect(Object.values(own(await A.files()))).toContain("S8\n");
      }, 120_000);

      it("F1 L3: without another device's file the moves end as main's (no way back needed)", async () => {
        const { srv, A, B } = await pair(kind, { "S/k2.md": "S2\n", "x.md": "X\n" });
        await mv(A, "S/k2.md", "S/r1.md"); await A.restart();
        await mv(A, "S/r1.md", "S/k2.md"); await mv(A, "S/k2.md", "S/r2.md");
        await settle(A, B);
        const want = { "S/r2.md": "S2\n", "x.md": "X\n" };
        expect(own(srv.files())).toEqual(want);
        expect(own(await A.files())).toEqual(want);
      }, 120_000);

      it("F1 L4: moved on without coming back, the other device's note stays where it was written, and the note keeps a copy", async () => {
        // Better than main, which moved the other device's note on (rank 3):
        // the copy at the old name is the named limit that remains.
        const { srv, A, B } = await pair(kind, { "k2.md": "S2\n", "x.md": "X\n" });
        await mv(A, "k2.md", "r1.md"); await srv.put("r1.md", "THEIRS\n");
        await mv(A, "r1.md", "r2.md");
        await settle(A, B);
        const want = { "k2.md": "S2\n", "r1.md": "THEIRS\n", "r2.md": "S2\n", "x.md": "X\n" };
        expect(own(srv.files())).toEqual(want);
        expect(own(await A.files())).toEqual(want);
        expect(own(await B.files())).toEqual(want);
      }, 120_000);

      for (const dir of ["", "S/"]) {
        it(`F6 URM_NOSTOP${dir ? " (in a folder)" : ""}: another note moved onto the name the retired move's note left, and on, arrives there`, async () => {
          const k2 = `${dir}k2.md`, k3 = `${dir}k3.md`, r1 = `${dir}r1.md`, r2 = `${dir}r2.md`, r3 = `${dir}r3.md`;
          const { srv, A, B } = await pair(kind, { [k2]: "S2\n", [k3]: "S3\n", "x.md": "X\n" });
          await mv(A, k2, r1); await srv.put(r1, "THEIRS\n");
          await mv(A, r1, r2); await mv(A, k3, r1); await mv(A, r1, r3);
          await settle(A, B);
          // k2 stays beside r2 (the named limit of F1 L4); k3 stays at the
          // remote, as the moves of an unknown file leave it.
          const want = { [k2]: "S2\n", [k3]: "S3\n", [r1]: "THEIRS\n", [r2]: "S2\n", [r3]: "S3\n", "x.md": "X\n" };
          expect(own(srv.files())).toEqual(want);
          expect(own(await A.files())).toEqual(want);
          expect(own(await B.files())).toEqual(want);
        }, 120_000);
      }

      for (const synced of [false, true]) {
        it(`F6 RODV_BINOFF: an attachment deleted here and ${synced ? "a synced" : "a new"} one moved onto its name replaces the deleted version`, async () => {
          const { srv, A, B } = await pair(kind, { "P.png": "OLD", ...(synced ? { "Q.png": "NEW" } : {}), "x.md": "X\n" });
          await del(A, "P.png");
          if (!synced) await put(A, "Q.png", "NEW");
          await mv(A, "Q.png", "P.png");
          await settle(A, B);
          const want = { "P.png": "NEW", "x.md": "X\n" };
          expect(own(srv.files())).toEqual(want);
          expect(own(await A.files())).toEqual(want);
          expect(own(await B.files())).toEqual(want);
        }, 120_000);
      }
    });
  }
});
