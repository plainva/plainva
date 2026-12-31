import { readdirSync, readFileSync } from "node:fs";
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
/** The body of the first block whose head matches, braces counted; "" when there is none. */
const body = (source: string, head: RegExp) => {
  const match = head.exec(source);
  if (!match) return "";
  const open = source.indexOf("{", match.index + match[0].length - 1);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  return "";
};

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

  it("builds no open link by hand: the one place is widgetOpenURL", () => {
    // A link put together elsewhere (say `widget/open/<i>` without `?at=`) would
    // open whatever the index names on disk; the app resolves a link without a
    // stamp without comparing (review widget-action-stamp-1, F1).
    const folder = join(ios, "PlainvaWidgets");
    const sites = readdirSync(folder)
      .filter((name) => name.endsWith(".swift"))
      .flatMap((name) => [...code(read(folder, name)).matchAll(/widget\/open/g)].map(() => name));
    expect(sites).toEqual(["WidgetTimeline.swift"]);
    expect(code(read(ios, "PlainvaWidgets", "WidgetTimeline.swift"))).toMatch(/:\/\/widget\/open\/\\\(row\.index\)\?at=\\\(snapshot\.writtenAtMs\)"/);
  });

  it("takes the intent's stamp from its initializer and nowhere else (review widget-action-stamp-1, F3/F4)", () => {
    const intent = code(read(ios, "PlainvaWidgets", "TickTaskIntent.swift"));
    // An intent archived by an older app has no stamp: it decodes to 0, which records nothing.
    expect(intent).toMatch(/@Parameter\(title: "Snapshot", default: 0\)\s+var snapshotAt: Int\b/);
    // ...but a caller must still name one: no default in the initializer, and it is kept as given.
    expect(intent).toMatch(/init\(index: Int, snapshotAt: Int64\) \{\s*self\.index = index\s*self\.snapshotAt = Int\(snapshotAt\)\s*\}/);
    expect([...intent.matchAll(/\bsnapshotAt\s*=(?!=)/g)]).toHaveLength(1);
    expect(intent).not.toMatch(/\b(let|var)\s+snapshotAt\b(?!: Int\b)/);
    // `perform` passes the parameter on and reads no stamp of its own.
    const perform = body(intent, /func perform\(\)[^{]*\{/);
    expect(perform).toMatch(/store\.enqueue\(index: index, snapshotAt: Int64\(snapshotAt\), at:/);
    expect(perform).not.toMatch(/\b(let|var)\s+(snapshotAt|index)\b|snapshotWrittenAt|_writtenAt|writtenAt\(|readSnapshot/);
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

  it("sets the drawn stamp only where the rows are read, from the same snapshot (F3)", () => {
    // Rows and stamp come from ONE reading in onDataSetChanged; a second read
    // in getViewAt would pair rows of one snapshot with the stamp of another.
    const changed = body(service, /public void onDataSetChanged\(\)\s*\{/);
    expect(changed).toMatch(/WidgetSnapshot snapshot = WidgetSnapshot\.parse\(WidgetStore\.readSnapshot\(context\)\);/);
    const outside = service.replace(changed, "");
    expect([...changed.matchAll(/\bdrawnAt\s*=(?!=)/g)].map((m) => changed.slice(m.index!, changed.indexOf(";", m.index!)))).toEqual(["drawnAt = 0L", "drawnAt = snapshot.writtenAt"]);
    // Outside it only the field's own start value.
    expect([...outside.matchAll(/\bdrawnAt\s*=(?!=)[^;]*/g)].map((m) => m[0])).toEqual(["drawnAt = 0L"]);
    expect(service).not.toMatch(/snapshotWrittenAt/);
    expect([...service.matchAll(/WidgetStore\.readSnapshot\(/g)]).toHaveLength(1);
  });

  it("builds the one open link in the receiver, always with the drawn stamp", () => {
    const sites = readdirSync(android)
      .filter((name) => name.endsWith(".java"))
      .flatMap((name) => [...code(read(android, name)).matchAll(/widget\/open/g)].map(() => name));
    expect(sites).toEqual(["WidgetTapReceiver.java"]);
    expect(receiver).toMatch(/"\:\/\/widget\/open\/" \+ index \+ "\?at=" \+ at\)/);
  });

  it("never reads the stamp of a tap from the file", () => {
    expect(receiver).not.toMatch(/snapshotWrittenAt/);
    expect(receiver).toMatch(/long drawn = intent\.getLongExtra\(EXTRA_SNAPSHOT_AT, 0L\);/);
    expect(receiver).toMatch(/long at = drawn;/);
  });

  it("hands every tick to the decision the unit test drives, with the keyguard's own answer (F2)", () => {
    // The decision itself - locked or no keyguard: nothing recorded - is
    // WidgetTapReceiver.tick, run by WidgetTapReceiverTest. What no unit test
    // reaches is the wiring, so it is held here in full.
    const decision = body(receiver, /static long tick\(File dir, DeviceLock lock, int index, long drawn, long at\)\s*\{/);
    expect(decision.replace(/\s+/g, " ").trim()).toBe("if (lock == null || lock.isDeviceLocked()) return 0L; return WidgetStore.enqueue(dir, index, drawn, at);");
    const branch = body(receiver, /if \(TICK\.equals\(intent\.getStringExtra\(EXTRA_ACTION\)\)\)\s*\{/);
    expect(branch.replace(/\s+/g, " ").trim()).toBe(
      "KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE); " +
        "tick(WidgetStore.directory(context), keyguard == null ? null : keyguard::isDeviceLocked, index, drawn, System.currentTimeMillis()); " +
        "TodayWidgetProvider.refresh(context); return;",
    );
    // isDeviceLocked, not isKeyguardLocked: a swipe-only keyguard protects nothing (comment at tick).
    expect(receiver).not.toMatch(/isKeyguardLocked/);
    // The decision is the one way to an order; the open path is not gated, opening the app asks for the unlock on its own.
    expect([...receiver.matchAll(/enqueue\(/g)]).toHaveLength(1);
    expect([...receiver.matchAll(/\btick\(/g)]).toHaveLength(2);
  });

  it("records a tick only while the drawn snapshot is the one on disk, in the code the unit tests run", () => {
    // No Context variant: what WidgetStoreTest and WidgetTapReceiverTest drive is what a tap runs (F3).
    expect(store).not.toMatch(/enqueue\(Context/);
    expect(store).toMatch(/static long enqueue\(File dir, int index, long drawn, long at\)/);
    expect(store).toMatch(/if \(snapshotAt == 0L \|\| drawn != snapshotAt \|\| index < 0\) return 0L;/);
  });
});
