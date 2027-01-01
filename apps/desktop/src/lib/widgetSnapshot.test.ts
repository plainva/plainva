import { describe, expect, it } from "vitest";
import {
  buildWidgetSnapshot,
  parseWidgetSnapshot,
  serializeWidgetSnapshot,
  usableWidgetActions,
  widgetDigest,
  widgetLineTick,
  widgetRefFor,
  widgetRowKey,
  WIDGET_SNAPSHOT_MAX_ROWS,
  WIDGET_SNAPSHOT_VERSION,
  type PlannerRow,
  type WidgetLabels,
  type WidgetRefTable,
  type WidgetSnapshotInput,
} from "@plainva/ui";

/**
 * What a home-screen widget gets to see (plan Widgets, W1/E2).
 *
 * A widget can compute nothing — there is no JavaScript running when the app
 * is closed — so everything it shows has to be written down while the app was
 * last open. These pin the three rules that follow from that: a week of
 * supply, no note text and no path, and locked means empty.
 */

const LABELS: WidgetLabels = {
  today: "Heute",
  overdue: "Überfällig",
  empty: "Nichts fällig",
  locked: "Gesperrt — in Plainva öffnen",
  pending: "wird beim Öffnen übernommen",
  newTask: "Aufgabe",
  newJournal: "Journal",
  tick: "Abhaken",
};

const NOW = new Date(2026, 8, 23, 10, 0); // 2026-09-23

function task(over: Partial<PlannerRow> & { due: string | null }): PlannerRow {
  return {
    id: `t:${over.due}:${over.title ?? ""}`,
    source: "database",
    path: `Aufgaben/${over.title ?? "Eine Aufgabe"}.md`,
    title: "Eine Aufgabe",
    state: "open",
    dueMinutes: null,
    priority: 0,
    tags: [],
    ...over,
  } as PlannerRow;
}

/** Keys in a fixed sequence, so a test can name them. */
function keys(start = 0): () => string {
  let n = start;
  return () => (n++).toString(16).padStart(16, "0");
}

const full = (over: Partial<WidgetSnapshotInput> = {}) =>
  buildWidgetSnapshot({ vaultName: "Notizen", labels: LABELS, now: NOW, newKey: keys(), ...over });
const build = (over: Partial<WidgetSnapshotInput> = {}) => full(over).snapshot;

describe("what travels", () => {
  it("carries a week of supply, so a phone left alone still says something true", () => {
    const snapshot = build({
      tasks: [
        task({ due: "2026-09-23", title: "Heute" }),
        task({ due: "2026-09-27", title: "In vier Tagen" }),
        task({ due: "2026-09-30", title: "In sieben Tagen" }),
        task({ due: "2026-10-01", title: "Zu weit" }),
      ],
    });
    expect(snapshot.rows.map((r) => r.title)).toEqual(["Heute", "In vier Tagen", "In sieben Tagen"]);
  });

  it("counts what is overdue and never lists it", () => {
    const snapshot = build({
      tasks: [
        task({ due: "2026-09-20", title: "Längst fällig" }),
        task({ due: "2026-09-22", title: "Gestern" }),
        task({ due: "2026-09-23", title: "Heute" }),
      ],
    });
    expect(snapshot.overdue).toBe(2);
    // A number, never a list: the overdue rows themselves stay out.
    expect(snapshot.rows.map((r) => r.title)).toEqual(["Heute"]);
  });

  it("leaves closed tasks and undated ones out entirely", () => {
    const snapshot = build({
      tasks: [
        task({ due: "2026-09-23", title: "Offen" }),
        task({ due: "2026-09-23", title: "Erledigt", state: "done" }),
        task({ due: "2026-09-23", title: "Verworfen", state: "cancelled" }),
        task({ due: null, title: "Ohne Datum" }),
      ],
    });
    expect(snapshot.rows.map((r) => r.title)).toEqual(["Offen"]);
  });

  it("carries no note text and no path — only an index a tap can name", () => {
    const snapshot = build({ tasks: [task({ due: "2026-09-23", title: "Miete überweisen" })] });
    const raw = serializeWidgetSnapshot(snapshot);
    expect(raw).not.toContain("Aufgaben/");
    expect(Object.keys(snapshot.rows[0])).toEqual(["kind", "title", "day", "minutes", "priority", "key", "index"]);
    expect(snapshot.rows[0].index).toBe(0);
    // The key is sixteen random hex digits: it names the row to the app and nothing to anybody else.
    expect(widgetRowKey(snapshot.rows[0].key)).toBe(snapshot.rows[0].key);
  });

  it("hands the paths back separately, aligned row for row", () => {
    // The app keeps these in its OWN storage, so a tap still reaches a note
    // without the widget's file ever having held one.
    const { snapshot, refs } = full({
      tasks: [task({ due: "2026-09-23", title: "Miete" })],
      events: [{ title: "Zahnarzt", day: "2026-09-23", minutes: 540 }],
    });
    expect(refs).toHaveLength(snapshot.rows.length);
    const taskRow = snapshot.rows.find((r) => r.kind === "task")!;
    const eventRow = snapshot.rows.find((r) => r.kind === "event")!;
    expect(refs[taskRow.index]).toEqual({ path: "Aufgaben/Miete.md", key: taskRow.key, shown: expect.any(String) });
    // An appointment lives at the provider, not in a note, and is ticked by nobody: no key.
    expect(refs[eventRow.index]).toBeNull();
    expect(eventRow.key).toBeUndefined();
  });

  it("carries a checkbox's ordinal, because its path alone names the note not the line", () => {
    const { refs } = full({ tasks: [task({ due: "2026-09-23", title: "Kasten", source: "note", ordinal: 4 })] });
    expect(refs[0]).toEqual({ path: "Aufgaben/Kasten.md", ordinal: 4, key: "0000000000000000", shown: expect.any(String) });
  });

  it("hands back no paths at all for a sealed vault", () => {
    const { refs } = full({ locked: true, tasks: [task({ due: "2026-09-23", title: "Geheim" })] });
    expect(refs).toEqual([]);
  });
});

describe("the order someone glancing at a home screen wants", () => {
  it("puts timed things before untimed, then priority, then tasks before appointments", () => {
    const snapshot = build({
      tasks: [
        task({ due: "2026-09-23", title: "Ohne Zeit, wichtig", priority: 3 }),
        task({ due: "2026-09-23", title: "Ohne Zeit", priority: 0 }),
        task({ due: "2026-09-23", title: "Um neun", dueMinutes: 540 }),
      ],
      events: [
        { title: "Termin um neun", day: "2026-09-23", minutes: 540 },
        { title: "Ganztägig", day: "2026-09-23", minutes: null },
      ],
    });
    expect(snapshot.rows.map((r) => r.title)).toEqual([
      "Um neun",          // timed, and a task beats an appointment at the same minute
      "Termin um neun",
      "Ohne Zeit, wichtig",
      "Ohne Zeit",
      "Ganztägig",
    ]);
  });

  it("sorts before it cuts, so the ceiling drops the far end of the week", () => {
    const many = Array.from({ length: 80 }, (_unused, i) =>
      task({ due: i < 40 ? "2026-09-29" : "2026-09-23", title: `Nr ${i}` }),
    );
    const snapshot = build({ tasks: many });
    expect(snapshot.rows).toHaveLength(WIDGET_SNAPSHOT_MAX_ROWS);
    // Today survived; the far day is what got cut.
    expect(snapshot.rows[0].day).toBe("2026-09-23");
    expect(snapshot.rows.filter((r) => r.day === "2026-09-23")).toHaveLength(40);
    // And the indices are still 0..n, because a tap names a position.
    expect(snapshot.rows.map((r) => r.index)).toEqual(snapshot.rows.map((_r, i) => i));
  });
});

describe("what a device may withhold", () => {
  it("says whether titles leave the app: the lock screen's box hangs on it (issue 248)", () => {
    expect(build({ tasks: [task({ due: "2026-09-23", title: "Miete" })] }).titles).toBe(true);
    expect(build({ tasks: [task({ due: "2026-09-23", title: "Miete" })], showTitles: true }).titles).toBe(true);
    expect(build({ tasks: [task({ due: "2026-09-23", title: "Miete" })], showTitles: false }).titles).toBe(false);
  });

  it("drops every title when the device asked for counters only", () => {
    const snapshot = build({
      tasks: [task({ due: "2026-09-23", title: "Arzttermin vorbereiten" })],
      showTitles: false,
    });
    expect(snapshot.rows[0].title).toBe("");
    // Said outright, so the lock screen offers no box to tick off blind (issue 248).
    expect(snapshot.titles).toBe(false);
    expect(serializeWidgetSnapshot(snapshot)).not.toContain("Arzttermin");
    // The row itself stays, so the widget can still say how many there are.
    expect(snapshot.rows).toHaveLength(1);
  });

  it("leaves appointments out when the device asked for tasks only", () => {
    const snapshot = build({
      tasks: [task({ due: "2026-09-23", title: "Aufgabe" })],
      events: [{ title: "Zahnarzt", day: "2026-09-23", minutes: 600 }],
      showEvents: false,
    });
    expect(snapshot.rows.map((r) => r.kind)).toEqual(["task"]);
    expect(serializeWidgetSnapshot(snapshot)).not.toContain("Zahnarzt");
  });

  it("writes an EMPTY snapshot when the workspace is locked, not a hidden one", () => {
    const snapshot = build({
      locked: true,
      tasks: [task({ due: "2026-09-23", title: "Geheim" })],
      events: [{ title: "Auch geheim", day: "2026-09-23", minutes: 600 }],
    });
    expect(snapshot.locked).toBe(true);
    expect(snapshot.titles).toBe(false);
    expect(snapshot.rows).toEqual([]);
    expect(snapshot.overdue).toBe(0);
    // A file that never held the titles cannot leak them.
    const raw = serializeWidgetSnapshot(snapshot);
    expect(raw).not.toContain("Geheim");
    expect(raw).not.toContain("Auch geheim");
  });
});

describe("reading it back", () => {
  it("survives the round trip", () => {
    const snapshot = build({ tasks: [task({ due: "2026-09-23", title: "Hin und zurück" })] });
    expect(parseWidgetSnapshot(serializeWidgetSnapshot(snapshot))).toEqual(snapshot);
  });

  it("refuses a file it does not understand, instead of guessing", () => {
    expect(parseWidgetSnapshot("nicht json")).toBeNull();
    expect(parseWidgetSnapshot("null")).toBeNull();
    expect(parseWidgetSnapshot(JSON.stringify({ version: WIDGET_SNAPSHOT_VERSION + 1, rows: [] }))).toBeNull();
    expect(parseWidgetSnapshot(JSON.stringify({ version: WIDGET_SNAPSHOT_VERSION }))).toBeNull();
  });
});

describe("a tick made on the home screen", () => {
  const { snapshot, refs } = full({
    tasks: [
      task({ due: "2026-09-23", title: "Erste" }),
      task({ due: "2026-09-23", title: "Zweite" }),
    ],
    events: [{ title: "Termin", day: "2026-09-23", minutes: 700 }],
  });
  const at = snapshot.writtenAt;
  // Read the positions off the snapshot rather than guessing them: the order
  // is the one a home screen wants, and the timed appointment sorts above the
  // two undated tasks.
  const taskIndex = snapshot.rows.find((r) => r.kind === "task")!.index;
  const eventIndex = snapshot.rows.find((r) => r.kind === "event")!.index;

  const table: WidgetRefTable = { writtenAt: at, refs };

  it("is applied when it names the snapshot it was made against", () => {
    const usable = usableWidgetActions([{ index: taskIndex, snapshotAt: at, at: at + 10 }], table);
    expect(usable.map(({ action }) => action.index)).toEqual([taskIndex]);
    expect(usable[0]!.ref.path).toBe("Aufgaben/Erste.md");
  });

  it("is dropped when the app has written a newer snapshot since, and the order carries no key", () => {
    // The index would now point at a different row, and ticking the wrong task
    // is worse than doing nothing.
    expect(usableWidgetActions([{ index: taskIndex, snapshotAt: at - 1, at }], table)).toEqual([]);
  });

  it("is dropped when it names an appointment, or no row at all", () => {
    // An appointment is not something one ticks off.
    expect(usableWidgetActions([{ index: eventIndex, snapshotAt: at, at }], table)).toEqual([]);
    expect(usableWidgetActions([{ index: 99, snapshotAt: at, at }], table)).toEqual([]);
  });

  it("counts a row tapped twice as one tick", () => {
    const twice = [
      { index: taskIndex, snapshotAt: at, at },
      { index: taskIndex, snapshotAt: at, at: at + 5 },
    ];
    expect(usableWidgetActions(twice, table)).toHaveLength(1);
  });

  it("has nothing to apply without a snapshot", () => {
    expect(usableWidgetActions([{ index: taskIndex, snapshotAt: at, at }], null)).toEqual([]);
    expect(usableWidgetActions([{ index: taskIndex, snapshotAt: at, at }], { writtenAt: 0, refs })).toEqual([]);
  });
});

describe("a row's key: the same row across snapshots, and only that row", () => {
  const first = full({ tasks: [task({ due: "2026-09-23", title: "Miete" }), task({ due: "2026-09-23", title: "Post" })] });
  const before: WidgetRefTable = { writtenAt: first.snapshot.writtenAt, refs: first.refs };
  const keyOf = (result: typeof first, title: string) => result.snapshot.rows.find((r) => r.title === title)!.key!;

  it("stays with a row whose ref is unchanged, and is fresh for every other", () => {
    // A new task above, "Post" changed to another note: "Miete" keeps its key.
    const next = full({
      now: new Date(NOW.getTime() + 60_000),
      previous: before,
      newKey: keys(0xf0),
      tasks: [task({ due: "2026-09-23", title: "Neu", priority: 3 }), task({ due: "2026-09-23", title: "Miete" }), task({ due: "2026-09-23", title: "Post", path: "Woanders/Post.md" })],
    });
    expect(keyOf(next, "Miete")).toBe(keyOf(first, "Miete"));
    expect(next.snapshot.rows.find((r) => r.title === "Miete")!.index).not.toBe(first.snapshot.rows.find((r) => r.title === "Miete")!.index);
    expect(keyOf(next, "Post")).not.toBe(keyOf(first, "Post"));
    expect(new Set(next.snapshot.rows.map((r) => r.key)).size).toBe(3);
  });

  it("is not inherited by another task made under the same path, unless it looks exactly alike", () => {
    // A database task is its note: deleted and another made under the same
    // name, the path alone cannot tell them apart. What the row shows can, and
    // a key stays only where both agree - so a late tap ticks a task that looks
    // exactly like the one tapped, or nothing.
    const one = full({ tasks: [task({ due: "2026-09-23", title: "Miete", path: "Aufgaben/Miete.md" })] });
    const key = one.snapshot.rows[0]!.key!;
    const previous: WidgetRefTable = { writtenAt: one.snapshot.writtenAt, refs: one.refs };
    const again = (over: Partial<PlannerRow>, showTitles = true) =>
      full({ previous, showTitles, newKey: keys(0x100), tasks: [task({ due: "2026-09-23", title: "Miete", path: "Aufgaben/Miete.md", ...over })] }).snapshot.rows[0]!.key;
    for (const over of [{ title: "Miete Garage" }, { due: "2026-09-24" }, { dueMinutes: 9 * 60 }, { priority: 2 }] as Partial<PlannerRow>[]) {
      expect(again(over), JSON.stringify(over)).not.toBe(key);
    }
    expect(again({})).toBe(key);
    // With titles off the title still counts, though the widget shows none.
    expect(again({ title: "Miete Garage" }, false)).not.toBe(key);
    expect(again({}, false)).toBe(key);
  });

  it("is not inherited by a checkbox whose line changed", () => {
    const line = (text: string) => task({ due: "2026-09-23", title: "Kasten", source: "note", ordinal: 2, line: { ordinal: 2, text } });
    const a = full({ tasks: [line("- [ ] Kasten")] });
    const b = full({ previous: { writtenAt: a.snapshot.writtenAt, refs: a.refs }, newKey: keys(0xaa), tasks: [line("- [ ] Kasten anders")] });
    expect(b.refs[0]!.key).toBe("00000000000000aa");
    expect(b.refs[0]!.key).not.toBe(a.refs[0]!.key);
  });

  it("finds the tapped row in a snapshot written after the tap, and no other", () => {
    const next = full({
      now: new Date(NOW.getTime() + 60_000),
      previous: before,
      newKey: keys(0xe0),
      tasks: [task({ due: "2026-09-23", title: "Neu", priority: 3 }), task({ due: "2026-09-23", title: "Miete" })],
    });
    const now: WidgetRefTable = { writtenAt: next.snapshot.writtenAt, refs: next.refs };
    const tapped = first.snapshot.rows.find((r) => r.title === "Miete")!;
    // The index of the tap now names "Neu"; the key names "Miete".
    expect(widgetRefFor({ index: tapped.index, snapshotAt: first.snapshot.writtenAt, key: tapped.key }, now)!.path).toBe("Aufgaben/Miete.md");
    expect(widgetRefFor({ index: tapped.index, snapshotAt: first.snapshot.writtenAt }, now)).toBeNull();
    // "Post" is gone from the new snapshot: its key finds nothing.
    const post = first.snapshot.rows.find((r) => r.title === "Post")!;
    expect(widgetRefFor({ index: post.index, snapshotAt: first.snapshot.writtenAt, key: post.key }, now)).toBeNull();
  });

  it("must match the row at the index when the stamp is the table's own", () => {
    const row = first.snapshot.rows[0]!;
    expect(widgetRefFor({ index: row.index, snapshotAt: before.writtenAt, key: row.key }, before)).not.toBeNull();
    expect(widgetRefFor({ index: row.index, snapshotAt: before.writtenAt, key: first.snapshot.rows[1]!.key }, before)).toBeNull();
    // A key of another shape is no key: then the index decides, as before keys.
    expect(widgetRefFor({ index: row.index, snapshotAt: before.writtenAt, key: "ZZ" }, before)).not.toBeNull();
  });

  it("names no row without a stamp, whatever the key", () => {
    const row = first.snapshot.rows[0]!;
    expect(widgetRefFor({ index: row.index, snapshotAt: null, key: row.key }, before)).toBeNull();
    expect(widgetRefFor({ index: row.index, snapshotAt: 0, key: row.key }, before)).toBeNull();
    expect(widgetRefFor({ index: row.index, snapshotAt: -before.writtenAt, key: row.key }, before)).toBeNull();
  });

  it("is two orders of one row counted once", () => {
    const row = first.snapshot.rows[0]!;
    const usable = usableWidgetActions(
      [
        { index: row.index, snapshotAt: before.writtenAt, at: 1 },
        { index: 7, snapshotAt: before.writtenAt - 5, at: 2, key: row.key },
      ],
      before,
    );
    expect(usable).toHaveLength(1);
  });

  it("stamps every snapshot above the one before, even with the clock gone back", () => {
    const later = full({ now: new Date(NOW.getTime() - 3_600_000), previous: before });
    expect(later.snapshot.writtenAt).toBe(before.writtenAt + 1);
    const floored = full({ previous: { writtenAt: 0, refs: [], floor: NOW.getTime() + 10 } });
    expect(floored.snapshot.writtenAt).toBe(NOW.getTime() + 11);
    expect(full({ previous: { writtenAt: 5, refs: [] } }).snapshot.writtenAt).toBe(NOW.getTime());
  });

  it("is not inherited by a checkbox that moved to another place in its note (review widget-stempel-nachzug-1, V2)", () => {
    // The same text one box further down: the redeeming write looks at the
    // ordinal, so a key that followed the text would name another line.
    const at = (ordinal: number) => task({ due: "2026-09-23", title: "Kasten", source: "note", ordinal, line: { ordinal, text: "Kasten" } });
    const a = full({ tasks: [at(2)] });
    const b = full({ previous: { writtenAt: a.snapshot.writtenAt, refs: a.refs }, newKey: keys(0xbb), tasks: [at(3)] });
    expect(b.refs[0]!.key).toBe("00000000000000bb");
    const c = full({ previous: { writtenAt: a.snapshot.writtenAt, refs: a.refs }, newKey: keys(0xcc), tasks: [at(2)] });
    expect(c.refs[0]!.key).toBe(a.refs[0]!.key);
  });

  it("is never handed to two rows, even by a damaged table that holds one key twice (U1)", () => {
    const damaged: WidgetRefTable = {
      writtenAt: first.snapshot.writtenAt,
      refs: first.refs.map((ref) => (ref ? { ...ref, key: "0000000000000abc" } : ref)),
    };
    const next = full({ now: new Date(NOW.getTime() + 60_000), previous: damaged, newKey: keys(0xd0), tasks: [task({ due: "2026-09-23", title: "Miete" }), task({ due: "2026-09-23", title: "Post" })] });
    expect(new Set(next.snapshot.rows.map((row) => row.key)).size).toBe(2);
  });

  it("finds nothing through a damaged ref: no path, or a key that is null (F3, F4)", () => {
    const other = before.writtenAt + 1_000;
    const noPath: WidgetRefTable = { writtenAt: other, refs: [{ path: "", key: "0000000000000001" }] };
    expect(widgetRefFor({ index: 0, snapshotAt: before.writtenAt, key: "0000000000000001" }, noPath)).toBeNull();
    const nullKey = { writtenAt: other, refs: [{ path: "Aufgaben/Miete.md", key: null as unknown as string }] } satisfies WidgetRefTable;
    expect(widgetRefFor({ index: 0, snapshotAt: before.writtenAt, key: null }, nullKey)).toBeNull();
    expect(widgetRefFor({ index: 0, snapshotAt: before.writtenAt }, nullKey)).toBeNull();
  });

  it("is random by default: sixteen hex digits, different every time", () => {
    const a = buildWidgetSnapshot({ vaultName: "Notizen", labels: LABELS, now: NOW, tasks: [task({ due: "2026-09-23", title: "Eins" })] });
    const b = buildWidgetSnapshot({ vaultName: "Notizen", labels: LABELS, now: NOW, tasks: [task({ due: "2026-09-23", title: "Eins" })] });
    expect(widgetRowKey(a.snapshot.rows[0]!.key)).not.toBeNull();
    expect(a.snapshot.rows[0]!.key).not.toBe(b.snapshot.rows[0]!.key);
  });
});

describe("a checkbox's line in the app's storage (review widget-stempel-nachzug-1, FP2)", () => {
  const ref = (text: string, over: Record<string, unknown> = {}) => ({ path: "Haushalt.md", ordinal: 1, textHash: widgetDigest(text), ...over });
  const note = "- [ ] Brot kaufen\n- [ ] Drucker einrichten 📅 2026-09-23\n";

  it("ticks the line whose text has the digest, as the box in the app would", () => {
    expect(widgetLineTick(ref("Drucker einrichten 📅 2026-09-23"))(note)).toMatch(/^- \[ \] Brot kaufen\n- \[x\] Drucker einrichten 📅 2026-09-23 ✅ \d{4}-\d{2}-\d{2}\n$/);
  });

  it("writes nothing where another line stands, or the ref has no digest", () => {
    expect(widgetLineTick(ref("Brot kaufen"))(note)).toBeNull();
    expect(widgetLineTick(ref("Drucker einrichten 📅 2026-09-23"))("- [ ] Drucker einrichten 📅 2026-09-23\n")).toBeNull();
    expect(widgetLineTick({ path: "Haushalt.md", ordinal: 1 })(note)).toBeNull();
    expect(widgetLineTick({ path: "Haushalt.md" })(note)).toBeNull();
  });

  it("finds a line with a Tasks-plugin id by its id, as `noteTaskTick` does", () => {
    const moved = "- [ ] Steuer 🆔 abc 📅 2026-09-18\n- [ ] Brot\n";
    expect(widgetLineTick(ref("Steuer 🆔 abc 📅 2026-09-18", { taskId: "abc" }))(moved)).toMatch(/^- \[x\] Steuer 🆔 abc 📅 2026-09-18 ✅ /);
  });
});
