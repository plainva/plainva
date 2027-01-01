import { afterEach, describe, expect, it } from "vitest";
import { mergeText, type PimEventRow } from "@plainva/core";
import { instantText, readEntryEvents, runEntryEventSync, type EntryEventSyncDeps } from "@plainva/ui";

/**
 * The write-back judges the anchors the index has read, and writes into the note as it lies there now
 * (second review of anker-wanduhr-je-geraet, H1). The index can lag behind the text: a file cycle has just fetched
 * another device's version, and the index queue (desktop) or `reindexPaths` (phone) has not read it yet when the
 * held-back run starts at the end of that cycle. A verdict on the old anchor then must not land on the new one: it
 * is written only where the text carries the anchor with the start AND the `at` it was judged on.
 */

const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

const H = 3_600_000;
const T0 = Date.parse("2027-03-11T19:00:00Z");

const wall = (ts: number, zone: string) => {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(ts)) o[p.type] = p.value;
  return `${o.year}-${o.month}-${o.day} ${o.hour}:${o.minute}`;
};
const dateOf = (start: string) => start.replace(" ", "T");

type Form = "plain" | "crlf" | "two";
function note(form: Form, start: string, at: string | undefined, start2: string): string {
  const lines = ["---", `due: ${dateOf(start)}`, ...(form === "two" ? [`due2: ${dateOf(start2)}`] : []), "plainva:", "  events:", "    - uid: e1", "      account: g", "      calendar: c1", "      dateField: due", `      start: ${start}`, ...(at ? [`      at: ${at}`] : [])];
  if (form === "two") lines.push("    - uid: e2", "      account: g", "      calendar: c1", "      dateField: due2", `      start: ${start2}`);
  lines.push("---", "", "# Entry", "", "Body.", "");
  return lines.join(form === "crlf" ? "\r\n" : "\n");
}

const rowsAt = (ts: number): PimEventRow[] =>
  [
    { uid: "e1", accountId: "g", calendarId: "c1", allDay: false, start: { ts }, end: { ts: ts + H } },
    { uid: "e2", accountId: "g", calendarId: "c1", allDay: false, start: { ts: T0 }, end: { ts: T0 + H } },
  ] as unknown as PimEventRow[];

/** One device: the note as it lies there, what the index has read of it, and the merge base of its file sync. */
class Device {
  text = "";
  index = "";
  base = "";
  writes = 0;
  conflicts = 0;
  constructor(public zone: string) {}
  seed(text: string) {
    this.text = this.index = this.base = text;
    this.writes = this.conflicts = 0;
  }
  reindex() {
    this.index = this.text;
  }
  /** One run of the write-back (may write); its own write reaches its index, as `changedNotes` does in both shells. */
  async calendar(rows: PimEventRow[]): Promise<boolean> {
    process.env.TZ = this.zone;
    const before = this.text;
    const deps: EntryEventSyncDeps = {
      adapter: {
        readTextFile: async () => this.text,
        writeTextFile: async (_p: string, c: string) => {
          this.text = c;
        },
      } as never,
      db: { query: async () => [{ path: "a.md", value: JSON.stringify({ events: readEntryEvents(this.index) }) }] },
      cache: {
        listAccounts: async () => [{ id: "g", enabled: true, provider: "google" }],
        getEventByUid: async (_a: string, _c: string, uid: string) => rows.find((r) => r.uid === uid) ?? null,
        missingEventVerdict: async () => "asked",
      },
      window: { startDay: "2026-07-01", endDay: "2027-12-31" },
      zone: this.zone,
      yieldTurn: async () => {},
    } as unknown as EntryEventSyncDeps;
    const res = await runEntryEventSync(deps);
    expect(res.errors).toEqual([]);
    const wrote = this.text !== before;
    if (wrote) {
      this.writes++;
      this.index = this.text;
    }
    return wrote;
  }
  /** The worker's cycle: pull (three-way merge; on a conflict the remote text stays, the local one goes to a copy), push. */
  fileCycle(server: { text: string }) {
    if (server.text !== this.base) {
      if (this.text === this.base) this.text = server.text;
      else {
        const merged = mergeText(this.base, this.text, server.text);
        if (merged.hasConflicts) {
          this.conflicts++;
          this.text = server.text;
        } else this.text = merged.mergedText;
      }
      this.base = server.text;
    }
    if (this.text !== this.base) {
      server.text = this.text;
      this.base = this.text;
    }
  }
}

describe("a verdict on the anchor the index has read writes only where the note carries the same one (H1)", () => {
  it("the smallest form: an `at` filled in and a date set by hand on A; B judges the old anchor in London and writes nothing", async () => {
    expect.hasAssertions();
    const start = wall(T0, "Europe/Berlin");
    const old = note("plain", start, undefined, start);
    const fromA = note("plain", start, instantText(T0), start).replace(`due: ${dateOf(start)}`, "due: 2027-03-13T10:00");
    const b = new Device("Europe/London");
    b.seed(old);
    // The file cycle fetched A's version; the index has not read it yet.
    b.text = fromA;
    b.base = fromA;
    expect(await b.calendar(rowsAt(T0))).toBe(false);
    // Once it has, the anchor is judged by its `at`: the same instant, nothing to write.
    b.reindex();
    expect(await b.calendar(rowsAt(T0))).toBe(false);
    expect(b.text).toBe(fromA);
  });

  it("a move the index has read is still written where the note carries that anchor unchanged", async () => {
    expect.hasAssertions();
    const start = wall(T0, "Europe/Berlin");
    const text = note("plain", start, instantText(T0), start);
    const b = new Device("Europe/Berlin");
    b.seed(text);
    expect(await b.calendar(rowsAt(T0 + 2 * H))).toBe(true);
    expect(readEntryEvents(b.text)[0]).toMatchObject({ start: wall(T0 + 2 * H, "Europe/Berlin"), at: instantText(T0 + 2 * H) });
    expect(b.text).toContain(`due: ${dateOf(wall(T0 + 2 * H, "Europe/Berlin"))}`);
  });
});

describe("oracle: index behind against index caught up, over the forms of the second review", () => {
  const ZONES = ["Europe/Berlin", "Europe/London", "Asia/Tokyo", "America/New_York", "Pacific/Kiritimati"];
  const HAND_DATE = "due: 2027-03-13T10:00";
  const HAND_START = "      start: 2027-03-13 10:00";

  it("A fills in or moves, the person edits on A, B opens in another zone: no hand edit lost, no wrong end, no back and forth", async () => {
    expect.hasAssertions();
    const tally = { cases: 0, lost: 0, wrongEnd: 0, backAndForth: 0, lostAnchor: 0, conflicts: 0 };
    const failures: string[] = [];
    const a = new Device("Europe/Berlin");
    const b = new Device("Europe/Berlin");
    for (const hand of ["none", "date", "start"] as const)
      for (const form of ["plain", "crlf", "two"] as Form[])
        for (const anchorAt of ["none", "stale", "right"] as const)
          for (const mv of [0, 2 * H])
            for (const zA of ZONES)
              for (const zB of ZONES)
                for (const idx of ["caught-up", "behind"] as const) {
                  tally.cases++;
                  a.zone = zA;
                  b.zone = zB;
                  const start0 = wall(T0, "Europe/Berlin");
                  const at0 = anchorAt === "right" ? instantText(T0) : anchorAt === "stale" ? instantText(T0 - 3 * H) : undefined;
                  const text0 = note(form, start0, at0, start0);
                  const T = T0 + mv;
                  const rows = rowsAt(T);
                  const server = { text: text0 };
                  a.seed(text0);
                  b.seed(text0);
                  // A fills in (or moves); the person edits by hand on A; A uploads.
                  await a.calendar(rows);
                  if (hand !== "none") {
                    const nl = a.text.includes("\r\n") ? "\r\n" : "\n";
                    let done = false;
                    a.text = a.text
                      .split(nl)
                      .map((l) => (hand === "date" && l.startsWith("due: ") ? HAND_DATE : hand === "start" && !done && /^ {6}start: /.test(l) ? ((done = true), HAND_START) : l))
                      .join(nl);
                    a.reindex();
                  }
                  a.fileCycle(server);
                  // B opens later: its first run waits for the file cycle (the mark), then runs on the index as it is.
                  b.fileCycle(server);
                  if (idx === "caught-up") b.reindex();
                  await b.calendar(rows);
                  b.reindex();
                  b.fileCycle(server);
                  let later = 0;
                  for (let r = 0; r < 3; r++)
                    for (const d of [a, b]) {
                      d.fileCycle(server);
                      d.reindex();
                      if (await d.calendar(rows)) later++;
                      d.fileCycle(server);
                    }
                  const final = server.text;
                  const lines = final.split(/\r?\n/);
                  const an = readEntryEvents(final).find((x) => x.uid === "e1");
                  const due = lines.find((l) => l.startsWith("due: "));
                  const label = `${hand} ${form} at=${anchorAt} mv=${mv / H} ${zA}->${zB} ${idx}`;
                  const kept = hand === "none" || lines.includes(hand === "date" ? HAND_DATE : HAND_START);
                  if (!kept) {
                    tally.lost++;
                    failures.push(`lost: ${label}`);
                  }
                  if (readEntryEvents(final).length !== (form === "two" ? 2 : 1)) tally.lostAnchor++;
                  // Where nothing was changed by hand, the end is the appointment: `at` its instant, `start` its wall
                  // clock in a zone of the devices, the date the start.
                  if (hand === "none") {
                    const zones = [zA, zB, "Europe/Berlin"];
                    const right =
                      an !== undefined &&
                      (an.at === undefined || an.at === instantText(T)) &&
                      zones.some((z) => wall(T, z) === an.start) &&
                      due?.slice(5) === dateOf(an.start);
                    if (!right) {
                      tally.wrongEnd++;
                      failures.push(`wrong end: ${label}: ${lines.filter((l) => /^due: |^ {6}(start|at): /.test(l)).join(" | ")}`);
                    }
                  }
                  if (later > 0) {
                    tally.backAndForth++;
                    failures.push(`back and forth: ${label}`);
                  }
                  tally.conflicts += a.conflicts + b.conflicts;
                }
    expect(failures.slice(0, 10)).toEqual([]);
    expect(tally).toMatchObject({ cases: 2700, lost: 0, wrongEnd: 0, backAndForth: 0, lostAnchor: 0, conflicts: 0 });
  }, 240_000);
});
