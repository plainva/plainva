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
 * beside the moved note, on the remote and on both devices. Not at S3, whose
 * move of a missing source reports success (`s3-zug-ohne-quelle`): there the
 * moves go as main's.
 *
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
        it(`F1 ${name}: a note moved onto another device's new file${restart ? ", a restart" : ""}${early ? " (written before the move)" : ""}, back onto its name and on: ${kind === "s3" ? "the moves go as on main" : "no copy comes back at the old name"}`, async () => {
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
          // At S3 a move of a missing source reports success without moving
          // anything (`s3-zug-ohne-quelle`): there the moves go as main's,
          // and the copy at the old name stays, as on main
          // (`ISyncTarget.movesReportMissingSource`).
          const want = { ...(kind === "s3" ? { [k2]: mine } : {}), [r1]: theirs, [r2]: mine, "x.md": "X\n" };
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

/**
 * The forms of the first review of abgleich-eigene-notiz-nachzug, held to
 * what they end with: at S3 as on main (the moves back are dropped only at a
 * target whose move of a missing source says so,
 * `ISyncTarget.movesReportMissingSource`; M7d lost the note's last copy
 * there), at the other three as at the head of that review (`7b734fde2`).
 * Some of these ends are limits of main, not goals: at WebDAV M7d and M9 end
 * with another program's or device's bytes only, and M22 at S3 leaves a
 * write of the old name waiting.
 *
 * P1 holds the bytes of an upload of this device whose answer never came as
 * the note's own (`pending_push_sha`, mutant `PENDING_OFF`), M22 the names
 * of the chain's moves out of the unknown ones once it came back
 * (`UNKNOWN_KEEP`), and the form of z3k 50130 the early return of
 * `unknownAfterRetiredMove` for a retired move of an unknown file
 * (`URM_NOSELF`).
 */
type End = { server: Record<string, string>; a: Record<string, string>; b: Record<string, string> };
const ENDS: Record<string, Record<Kind, End>> = {
  M7d: {
    drive: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    dropbox: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    webdav: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    s3: {server: {"S/r1.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r1.md": "THEIRS\n", "x.md": "X\n"}},
  },
  M9: {
    drive: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    dropbox: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    webdav: {server: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}, b: {"S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    s3: {server: {"S/r1.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r1.md": "THEIRS\n", "x.md": "X\n"}},
  },
  M9t: {
    drive: {server: {"r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"r2.md": "S2\n", "x.md": "X\n"}, b: {"r2.md": "THEIRS\n", "x.md": "X\n"}},
    dropbox: {server: {"r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"r2.md": "S2\n", "x.md": "X\n"}, b: {"r2.md": "THEIRS\n", "x.md": "X\n"}},
    webdav: {server: {"r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"r2.md": "THEIRS\n", "x.md": "X\n"}, b: {"r2.md": "THEIRS\n", "x.md": "X\n"}},
    s3: {server: {"r1.md": "THEIRS\n", "x.md": "X\n"}, a: {"r1.md": "THEIRS\n", "r2.md": "S2\n", "x.md": "X\n"}, b: {"r1.md": "THEIRS\n", "x.md": "X\n"}},
  },
  M17b: {
    drive: {server: {"S/r2.png": "THEIRS", "x.md": "X\n"}, a: {"S/r2.png": "PNG-S2", "x.md": "X\n"}, b: {"S/r2.png": "THEIRS", "x.md": "X\n"}},
    dropbox: {server: {"S/r2.png": "THEIRS", "x.md": "X\n"}, a: {"S/r2.png": "PNG-S2", "x.md": "X\n"}, b: {"S/r2.png": "THEIRS", "x.md": "X\n"}},
    webdav: {server: {"S/r2.png": "THEIRS", "x.md": "X\n"}, a: {"S/r2.png": "THEIRS", "x.md": "X\n"}, b: {"S/r2.png": "THEIRS", "x.md": "X\n"}},
    s3: {server: {"S/r1.png": "THEIRS", "x.md": "X\n"}, a: {"S/r1.png": "THEIRS", "S/r2.png": "PNG-S2", "x.md": "X\n"}, b: {"S/r1.png": "THEIRS", "x.md": "X\n"}},
  },
  M10: {
    drive: {server: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/q.md": "S2\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    dropbox: {server: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/q.md": "S2\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    webdav: {server: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}, b: {"S/q.md": "S2\n", "S/r2.md": "THEIRS\n", "x.md": "X\n"}},
    s3: {server: {"S/q.md": "S2\n", "S/r1.md": "THEIRS\n", "x.md": "X\n"}, a: {"S/q.md": "S2\n", "S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/q.md": "S2\n", "S/r1.md": "THEIRS\n", "x.md": "X\n"}},
  },
  M24: {
    drive: {server: {"S/r2.md": "S2\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r1.CONFLICT.md": "S2-B\n", "S/r2.md": "S2\n", "x.md": "X\n"}},
    dropbox: {server: {"S/r2.md": "S2-B\n", "x.md": "X\n"}, a: {"S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r2.md": "S2-B\n", "x.md": "X\n"}},
    webdav: {server: {"S/r2.md": "S2-B\n", "x.md": "X\n"}, a: {"S/r2.md": "S2-B\n", "x.md": "X\n"}, b: {"S/r2.md": "S2-B\n", "x.md": "X\n"}},
    s3: {server: {"S/r1.md": "S2-B\n", "x.md": "X\n"}, a: {"S/r1.md": "S2-B\n", "S/r2.md": "S2\n", "x.md": "X\n"}, b: {"S/r1.md": "S2-B\n", "x.md": "X\n"}},
  },
  M22: {
    drive: {server: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, b: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}},
    dropbox: {server: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, b: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}},
    webdav: {server: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, b: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}},
    s3: {server: {"S/k2.md": "S2\n", "S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, a: {"S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}, b: {"S/k2.md": "S2\n", "S/r1.md": "THEIRS\n", "S/r2.md": "S2\n", "S/x.md": "X\n"}},
  },
  P1: {
    drive: {server: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, a: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, b: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}},
    dropbox: {server: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, a: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, b: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}},
    webdav: {server: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, a: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, b: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}},
    s3: {server: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, a: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}, b: {"S/k2.md": "S2b\n", "S/r1.md": "S2b\n", "S/r2.md": "S2b\n", "x.md": "X\n"}},
  },
};
const noStamp = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/CONFLICT-[^.]*/, "CONFLICT"), v]).sort());
async function fail(d: Dev, at: number, mode: "before" | "after") {
  d.gate.failAfter = at; d.gate.pushes = 0; d.gate.mode = mode;
  await d.cycle().catch(() => undefined);
  d.gate.failAfter = Infinity;
}
async function refusedThenBack(kind: Kind, o: { top?: boolean; png?: boolean; after?: (A: Dev, B: Dev) => Promise<void> }) {
  const dir = o.top ? "" : "S/", ext = o.png ? "png" : "md";
  const k2 = `${dir}k2.${ext}`, r1 = `${dir}r1.${ext}`, r2 = `${dir}r2.${ext}`;
  const { srv, A, B } = await pair(kind, { [k2]: o.png ? "PNG-S2" : "S2\n", "x.md": "X\n" });
  await mv(A, k2, r1); await srv.put(r1, o.png ? "THEIRS" : "THEIRS\n");
  await mv(A, r1, k2); await mv(A, k2, r2);
  if (o.after) await o.after(A, B);
  return { srv, A, B };
}
const FORMS: Array<[string, string, (kind: Kind) => Promise<{ srv: ReturnType<typeof server>; A: Dev; B: Dev }>]> = [
  ["M7d", "the move's answer lost, another program writes over the moved note, back and on", async (kind) => {
    const { srv, A, B } = await pair(kind, { "S/k2.md": "S2\n", "x.md": "X\n" });
    await mv(A, "S/k2.md", "S/r1.md"); await fail(A, 0, "after"); await srv.put("S/r1.md", "THEIRS\n");
    await mv(A, "S/r1.md", "S/k2.md"); await mv(A, "S/k2.md", "S/r2.md");
    return { srv, A, B };
  }],
  ["M9", "as L2, and the other device deletes the old name", (kind) => refusedThenBack(kind, { after: async (_A, B) => { await del(B, "S/k2.md"); await B.cycle(); } })],
  ["M9t", "M9 at the top level", (kind) => refusedThenBack(kind, { top: true, after: async (_A, B) => { await del(B, "k2.md"); await B.cycle(); } })],
  ["M17b", "M9 with an attachment", (kind) => refusedThenBack(kind, { png: true, after: async (_A, B) => { await del(B, "S/k2.png"); await B.cycle(); } })],
  ["M10", "as L2, and the other device moves the old name away", (kind) => refusedThenBack(kind, { after: async (_A, B) => { await mv(B, "S/k2.md", "S/q.md"); await B.cycle(); } })],
  ["M24", "the move's answer lost, the other device edits the moved note, back and on", async (kind) => {
    const { srv, A, B } = await pair(kind, { "S/k2.md": "S2\n", "x.md": "X\n" });
    await mv(A, "S/k2.md", "S/r1.md"); await fail(A, 0, "after");
    await B.settle(1); await put(B, "S/r1.md", "S2-B\n"); await B.cycle();
    await mv(A, "S/r1.md", "S/k2.md"); await mv(A, "S/k2.md", "S/r2.md");
    return { srv, A, B };
  }],
  ["M22", "another note moved onto the old name meanwhile and away again, then back and on", async (kind) => {
    const { srv, A, B } = await pair(kind, { "S/k2.md": "S2\n", "S/x.md": "X\n" });
    await mv(A, "S/k2.md", "S/r1.md"); await srv.put("S/r1.md", "THEIRS\n");
    await mv(A, "S/x.md", "S/k2.md"); await mv(A, "S/k2.md", "S/x.md");
    await mv(A, "S/r1.md", "S/k2.md"); await mv(A, "S/k2.md", "S/r2.md");
    return { srv, A, B };
  }],
  ["P1", "an edit whose answer was lost, the same bytes put at the destination, moved there, back and on", async (kind) => {
    const { srv, A, B } = await pair(kind, { "S/k2.md": "S2\n", "x.md": "X\n" });
    await put(A, "S/k2.md", "S2b\n"); await fail(A, 0, "after"); await srv.put("S/r1.md", "S2b\n");
    await mv(A, "S/k2.md", "S/r1.md"); await mv(A, "S/r1.md", "S/k2.md"); await mv(A, "S/k2.md", "S/r2.md");
    return { srv, A, B };
  }],
];

describe("the forms of the first review of abgleich-eigene-notiz-nachzug", () => {
  it("only S3 leaves the moves back as queued: its move of a missing source reports no error", () => {
    for (const kind of KINDS) expect(server(kind).target().movesReportMissingSource === true).toBe(kind !== "s3");
  });

  for (const kind of KINDS) {
    describe(kind, () => {
      for (const [name, what, play] of FORMS) {
        it(`${name}: ${what}`, async () => {
          const { srv, A, B } = await play(kind);
          await settle(A, B);
          const want = ENDS[name]![kind];
          expect(noStamp(own(srv.files()))).toEqual(want.server);
          expect(noStamp(own(await A.files()))).toEqual(want.a);
          expect(noStamp(own(await B.files()))).toEqual(want.b);
        }, 120_000);
      }

      // At WebDAV and S3 the chain ends with the deleted k3 come back, on
      // main too: the case-only moves are two names there.
      it.runIf(kind === "drive" || kind === "dropbox")("z3k 50130: a retired move of a note this device never uploaded leaves the later moves as they were queued", async () => {
        const srv = server(kind);
        const d = await device(() => srv.target());
        await d.first();
        await d.app.createDir("S");
        const files: Array<[string, string]> = [["k1.md", "S1:v0\n"], ["S/k2.md", "S2:v0\n"], ["k3.md", "S3:v0\n"], ["S/k4.md", "S4:v0\n"], ["keep.md", "S5:v0\n"], ["S/keepS.md", "S6:v0\n"]];
        for (const [p, c] of files) { await d.app.writeTextFile(p, c); await d.idx.write(p); }
        await d.settle();
        await d.db.execute("UPDATE sync_state SET recheck = 1 WHERE path IN ('k1.md', 'S/k4.md')");
        for (const [p, c] of [["n1.md", "S7:v0\n"], ["n2.md", "S8:v0\n"]] as const) { await d.app.writeTextFile(p, c); await d.idx.write(p); }
        await put(d, "k3.md", "S3:v1\n");
        await del(d, "n2.md");
        await mv(d, "k3.md", "K3.md");
        await mv(d, "n1.md", "r1.md");
        await d.cycle();
        await srv.put("n1.md", "THEIRS-1 n1.md\n");
        await mv(d, "K3.md", "k3.md");
        await srv.put("n2.md", "THEIRS-2 n2.md\n");
        await mv(d, "r1.md", "n2.md");
        await fail(d, 1, "after");
        await del(d, "k3.md");
        await fail(d, 1, "before");
        await d.restart();
        await mv(d, "n2.md", "k3.md");
        await d.restart();
        await mv(d, "k3.md", "K3.md");
        await mv(d, "K3.md", "k3.md");
        for (let i = 0; i < 4; i++) {
          await d.db.execute(`UPDATE offline_queue SET next_retry_at = 0 WHERE COALESCE(requires_manual_intervention, 0) = 0`);
          await d.settle(3);
        }
        const want = {
          "S/k2.md": "S2:v0\n", "S/k4.md": "S4:v0\n", "S/keepS.md": "S6:v0\n", "k1.md": "S1:v0\n", "k3.md": "S7:v0\n",
          "keep.md": "S5:v0\n", "n1.md": "THEIRS-1 n1.md\n", "n2.md": "THEIRS-2 n2.md\n",
        };
        expect(own(srv.files())).toEqual(want);
        expect(own(await d.files())).toEqual(want);
      }, 120_000);
    });
  }
});
