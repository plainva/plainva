import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A tap on a widget row names the snapshot the row was DRAWN from (review
 * widget-abhaken-1, F1).
 *
 * A row travels as an index, and an index only means a row within one
 * snapshot. Between the app writing a new snapshot and the system redrawing
 * the widget, the widget still shows the old rows; a tap there, stamped with
 * the snapshot on disk, ticked off or opened whatever task now sits at the same
 * index. Since the fix every tap carries the stamp of the snapshot it was drawn
 * from, the native store records a tick only while that is still the one on
 * disk, and the app opens a row only for its own stamp (`routeWidgetOpen`).
 *
 * The decision itself is tested where it runs: `WidgetStoreTests.swift` (the
 * iOS workflow), `widgetService.test.ts` (what the app redeems and opens). This
 * guard holds the wiring that no unit test reaches: every place that makes a
 * tap, in both native languages, passes the drawn stamp, and no tap reads the
 * stamp from the file.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ios = resolve(here, "..", "ios", "App");
const android = resolve(here, "..", "android", "app", "src", "main", "java", "com", "plainva", "app");
const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");
/** Comments out; a line comment starts a line or follows a space, so the `//` of a URL in a string stays. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[ \t])\/\/[^\n]*/gm, "$1");

describe("iOS: a tap names the snapshot it was drawn from", () => {
  const widgets = ["TodayWidget.swift", "LockScreenWidgets.swift", "WidgetTimeline.swift", "TickTaskIntent.swift"].map((name) => code(read(ios, "PlainvaWidgets", name))).join("\n");
  const store = code(read(ios, "Shared", "WidgetStore.swift"));

  it("builds every tick with the drawn snapshot's stamp", () => {
    const ticks = [...widgets.matchAll(/TickTaskIntent\(([^)]*)\)/g)].map((match) => match[1]!.trim()).filter((args) => args !== "");
    expect(ticks.length).toBeGreaterThan(0);
    for (const args of ticks) expect(args).toMatch(/snapshotAt:\s*\w+(\.\w+)*\.writtenAtMs$/);
  });

  it("covers both boxes: the home screen's rows and the lock screen's next task", () => {
    // The lock screen's box (#248) is the second place that makes a tick; a
    // new box elsewhere falls under the test above as soon as it exists.
    for (const name of ["TodayWidget.swift", "LockScreenWidgets.swift"]) {
      const source = code(read(ios, "PlainvaWidgets", name));
      expect(source, name).toMatch(/Button\(intent: TickTaskIntent\(index: [\w.]+, snapshotAt: snapshot\.writtenAtMs\)\)/);
    }
  });

  it("builds every open link from the drawn snapshot", () => {
    const opens = [...widgets.matchAll(/widgetOpenURL\(([^)]*)\)/g)].map((match) => match[1]!.trim());
    expect(opens.length).toBeGreaterThan(0);
    for (const args of opens) expect(args).toMatch(/, in: \w+$|^_ row: WidgetSnapshot\.Row, in snapshot: WidgetSnapshot$/);
    expect(widgets).toMatch(/\?at=\\\(snapshot\.writtenAtMs\)/);
  });

  it("records a tick only while the drawn snapshot is the one on disk", () => {
    expect(store).toMatch(/func enqueue\(index: Int, snapshotAt drawn: Int64, at: Int64\)/);
    expect(store).toMatch(/guard snapshotAt != 0, drawn == snapshotAt, index >= 0 else \{ return 0 \}/);
    expect(widgets).toMatch(/store\.enqueue\(index: index, snapshotAt: Int64\(snapshotAt\), at:/);
  });
});

describe("Android: a tap names the snapshot it was drawn from", () => {
  const service = code(read(android, "TodayWidgetService.java"));
  const receiver = code(read(android, "WidgetTapReceiver.java"));
  const store = code(read(android, "WidgetStore.java"));

  it("puts the drawn stamp on both targets of a row", () => {
    const fillIns = [...service.matchAll(/setOnClickFillInIntent\(R\.id\.(\w+), (\w+)\)/g)].map((match) => match[2]!);
    expect(fillIns.sort()).toEqual(["open", "tick"]);
    for (const name of fillIns) expect(service).toContain(`${name}.putExtra(WidgetTapReceiver.EXTRA_SNAPSHOT_AT, drawnAt);`);
    expect(service).toMatch(/drawnAt = snapshot\.writtenAt;/);
  });

  it("never reads the stamp of a tap from the file", () => {
    expect(receiver).not.toMatch(/snapshotWrittenAt/);
    expect(receiver).toMatch(/long drawn = intent\.getLongExtra\(EXTRA_SNAPSHOT_AT, 0L\);/);
    expect(receiver).toMatch(/WidgetStore\.enqueue\(context, index, drawn, /);
    expect(receiver).toMatch(/long at = drawn;/);
  });

  it("records no tick while the device is locked behind a credential, as iOS asks for authentication", () => {
    // isDeviceLocked, not isKeyguardLocked: a swipe-only keyguard protects nothing (comment in the receiver).
    expect(receiver).toMatch(/keyguard == null \|\| keyguard\.isDeviceLocked\(\)/);
    expect(receiver).not.toMatch(/isKeyguardLocked\(/);
    const tick = receiver.indexOf("if (TICK.equals(");
    const gate = receiver.indexOf("if (lockedForTicks(context))", tick);
    const enqueue = receiver.indexOf("WidgetStore.enqueue(", tick);
    expect(tick).toBeGreaterThan(0);
    expect(gate).toBeGreaterThan(tick);
    expect(enqueue).toBeGreaterThan(gate);
    // The open path is not gated: opening the app asks for the unlock on its own.
    expect(receiver.slice(0, tick)).not.toMatch(/lockedForTicks\(context\)\)/);
  });

  it("records a tick only while the drawn snapshot is the one on disk", () => {
    expect(store).toMatch(/public static long enqueue\(Context context, int index, long drawn, long at\)/);
    expect(store).toMatch(/if \(snapshotAt == 0L \|\| drawn != snapshotAt \|\| index < 0\) return 0L;/);
  });
});
