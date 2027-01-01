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
 * from and the row's key: the native store records a tick while that snapshot
 * is the one on disk or the key can find the row, and the app resolves both a
 * tick and an open through one rule (`widgetRefFor`): the index within its own
 * snapshot, else the key, else nothing.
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
    for (const args of ticks) expect(args).toMatch(/^index: (\w+)(?:\.row)?\.index, snapshotAt: snapshot\.writtenAtMs, key: \1(?:\.row)?\.key$/);
  });

  it("covers both boxes: the home screen's rows and the lock screen's next task", () => {
    // The lock screen's box (#248) is the second place that makes a tick; a
    // new box elsewhere falls under the test above as soon as it exists.
    for (const name of ["TodayWidget.swift", "LockScreenWidgets.swift"]) {
      const source = code(read(ios, "PlainvaWidgets", name));
      expect(source, name).toMatch(/Button\(intent: TickTaskIntent\(index: [\w.]+, snapshotAt: snapshot\.writtenAtMs, key: [\w.]+\)\)/);
    }
  });

  it("draws, ticks and opens from the entry's one reading: no view reads the disk (review widget-abhaken-2, S3/S6)", () => {
    // Read again in a view - even under the same name `snapshot` - the box
    // would pair a row of one snapshot with the stamp of another, or show a
    // row the entry never had. Only the timeline provider reads the file.
    const folder = join(ios, "PlainvaWidgets");
    const readers = readdirSync(folder)
      .filter((name) => name.endsWith(".swift"))
      .flatMap((name) => [...code(read(folder, name)).matchAll(/WidgetSnapshot\.parse\(|WidgetStore\(|readSnapshot\(|pendingIndexes\(/g)].map((m) => `${name}:${m[0]}`));
    expect(readers.sort()).toEqual([
      "TickTaskIntent.swift:WidgetStore(",
      "WidgetTimeline.swift:WidgetSnapshot.parse(",
      "WidgetTimeline.swift:WidgetSnapshot.parse(",
      "WidgetTimeline.swift:WidgetStore(",
      "WidgetTimeline.swift:WidgetStore(",
      "WidgetTimeline.swift:pendingIndexes(",
      "WidgetTimeline.swift:pendingIndexes(",
      "WidgetTimeline.swift:readSnapshot(",
      "WidgetTimeline.swift:readSnapshot(",
    ]);
    // ...and the provider asks for the marks of the snapshot it just read (F6).
    const timeline = code(read(folder, "WidgetTimeline.swift"));
    expect([...timeline.matchAll(/pendingIndexes\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["drawn: $0.writtenAtMs, keys: $0.rowKeys", "drawn: $0.writtenAtMs, keys: $0.rowKeys"]);
    expect([...timeline.matchAll(/snapshot\.map \{ store\?\.pendingIndexes/g)]).toHaveLength(2);
  });

  it("lets the lock screen's box and destination name the drawn task only (review widget-abhaken-2, D1)", () => {
    const lock = code(read(ios, "PlainvaWidgets", "LockScreenWidgets.swift"));
    const view = body(lock, /struct NextTaskView: View\s*\{/);
    expect(view).toMatch(/private var task: WidgetSnapshot\.LockScreenTask\? \{\s*entry\.snapshot\?\.lockScreenTask\(from: entry\.day, pending: entry\.pending\)\s*\}/);
    expect(body(view, /@ViewBuilder private var box: some View\s*\{/)).toMatch(/^\s*if let snapshot = entry\.snapshot, let task, task\.tickable \{/);
    expect(body(view, /private var destination: URL\s*\{/).replace(/\s+/g, " ").trim()).toBe(
      'if let snapshot = entry.snapshot, let next = task?.row, let url = widgetOpenURL(next, in: snapshot) { return url } return widgetShortcutURL("today") ?? widgetAppURL()',
    );
    // The view picks no task of its own: the one choice is `lockScreenTask`.
    expect(view).not.toMatch(/nextTask\(|\.rows\b/);
  });

  it("names the box for a screen reader with the word the app wrote (review widget-abhaken-2, L6/F3)", () => {
    for (const name of ["TodayWidget.swift", "LockScreenWidgets.swift"]) {
      const source = code(read(ios, "PlainvaWidgets", name));
      const boxes = [...source.matchAll(/Button\(intent: TickTaskIntent\(/g)].length;
      expect([...source.matchAll(/\.modifier\(TickLabel\(text: snapshot\.labels\.tick\)\)/g)], name).toHaveLength(boxes);
    }
    const label = body(code(read(ios, "PlainvaWidgets", "LockScreenWidgets.swift")), /struct TickLabel: ViewModifier\s*\{/);
    expect(label.replace(/\s+/g, " ").trim()).toBe(
      "let text: String func body(content: Content) -> some View { if text.isEmpty { content } else { content.accessibilityLabel(Text(text)) } }",
    );
  });

  it("builds every open link from the drawn snapshot", () => {
    const opens = [...widgets.matchAll(/widgetOpenURL\(([^)]*)\)/g)].map((match) => match[1]!.trim());
    expect(opens.length).toBeGreaterThan(0);
    for (const args of opens) expect(args).toMatch(/, in: \w+$|^_ row: WidgetSnapshot\.Row, in snapshot: WidgetSnapshot$/);
    expect(widgets).toMatch(/\?at=\\\(snapshot\.writtenAtMs\)\\\(key\)/);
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
    const timeline = code(read(ios, "PlainvaWidgets", "WidgetTimeline.swift"));
    expect(body(timeline, /func widgetOpenURL\(_ row: WidgetSnapshot\.Row, in snapshot: WidgetSnapshot\) -> URL\? \{/).replace(/\s+/g, " ").trim()).toBe(
      'let key = row.key.isEmpty ? "" : "&k=\\(row.key)" return URL(string: "\\(widgetURLScheme)://widget/open/\\(row.index)?at=\\(snapshot.writtenAtMs)\\(key)")',
    );
  });

  it("takes the intent's stamp from its initializer and nowhere else (review widget-action-stamp-1, F3/F4)", () => {
    const intent = code(read(ios, "PlainvaWidgets", "TickTaskIntent.swift"));
    // An intent archived by an older app has no stamp: it decodes to 0, which records nothing.
    expect(intent).toMatch(/@Parameter\(title: "Snapshot", default: 0\)\s+var snapshotAt: Int\b/);
    // ...but a caller must still name one: no default in the initializer, and it is kept as given.
    expect(intent).toMatch(/init\(index: Int, snapshotAt: Int64, key: String\) \{\s*self\.index = index\s*self\.snapshotAt = Int\(snapshotAt\)\s*self\.key = key\s*\}/);
    // An intent archived before keys travelled has none: then only its own snapshot takes it.
    expect(intent).toMatch(/@Parameter\(title: "Row key", default: ""\)\s+var key: String\b/);
    expect([...intent.matchAll(/\bsnapshotAt\s*=(?!=)/g)]).toHaveLength(1);
    expect(intent).not.toMatch(/\b(let|var)\s+snapshotAt\b(?!: Int\b)/);
    // `perform` passes the parameter on and reads no stamp of its own.
    const perform = body(intent, /func perform\(\)[^{]*\{/);
    expect(perform).toMatch(/store\.enqueue\(index: index, snapshotAt: Int64\(snapshotAt\), key: key, at:/);
    expect(perform).not.toMatch(/\b(let|var)\s+(snapshotAt|index)\b|snapshotWrittenAt|_writtenAt|writtenAt\(|readSnapshot/);
  });

  it("records a tick while the drawn snapshot is the one on disk, or with the row's key - and with the DRAWN stamp", () => {
    expect(store).toMatch(/func enqueue\(index: Int, snapshotAt drawn: Int64, key: String, at: Int64\)/);
    expect(store).toMatch(/let onDisk = _writtenAt\(\)\s*let rowKey = WidgetStore\.validKey\(key\)\s*guard onDisk != 0, drawn != 0, index >= 0, drawn == onDisk \|\| !rowKey\.isEmpty else \{ return 0 \}/);
    expect(store).toMatch(/"snapshotAt": NSNumber\(value: drawn\)/);
    expect(store).not.toMatch(/"snapshotAt": NSNumber\(value: onDisk\)/);
    expect(widgets).toMatch(/store\.enqueue\(index: index, snapshotAt: Int64\(snapshotAt\), key: key, at:/);
  });
});

describe("Android: a tap names the snapshot it was drawn from", () => {
  const service = code(read(android, "TodayWidgetService.java"));
  const receiver = code(read(android, "WidgetTapReceiver.java"));
  const store = code(read(android, "WidgetStore.java"));

  it("puts the drawn stamp on both targets of a row", () => {
    const fillIns = [...service.matchAll(/setOnClickFillInIntent\(R\.id\.(\w+), (\w+)\)/g)].map((match) => match[2]!);
    expect(fillIns.sort()).toEqual(["open", "tick"]);
    for (const name of fillIns) {
      expect(service).toContain(`${name}.putExtra(WidgetTapReceiver.EXTRA_SNAPSHOT_AT, drawnAt);`);
      expect(service).toContain(`${name}.putExtra(WidgetTapReceiver.EXTRA_KEY, row.key);`);
    }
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
    // The marks come from the same reading: the drawn stamp and the drawn rows' keys (F6).
    expect([...service.matchAll(/pendingIndexes\(([^)]*\)?)\)/g)].map((m) => m[1])).toEqual(["context, snapshot.writtenAt, snapshot.rowKeys()"]);
  });

  it("names the box for a screen reader with the word the app wrote (review widget-abhaken-2, L5/F3)", () => {
    const changed = body(service, /public void onDataSetChanged\(\)\s*\{/);
    expect([...changed.matchAll(/\btickLabel\s*=(?!=)[^;]*/g)].map((m) => m[0])).toEqual(['tickLabel = ""', "tickLabel = snapshot.labels.tick"]);
    expect(service).toMatch(/if \(row\.task\) \{[^}]*if \(!tickLabel\.isEmpty\(\)\) view\.setContentDescription\(R\.id\.row_check, tickLabel\);/);
  });

  it("builds the one open link in the receiver, always with the drawn stamp", () => {
    const sites = readdirSync(android)
      .filter((name) => name.endsWith(".java"))
      .flatMap((name) => [...code(read(android, name)).matchAll(/widget\/open/g)].map(() => name));
    expect(sites).toEqual(["WidgetTapReceiver.java"]);
    expect(body(receiver, /static String openLink\(String scheme, int index, long drawn, String key\)\s*\{/).replace(/\s+/g, " ").trim()).toBe(
      'String rowKey = WidgetSnapshot.rowKey(key); return scheme + "://widget/open/" + index + "?at=" + drawn + (rowKey.isEmpty() ? "" : "&k=" + rowKey);',
    );
    expect(receiver).toMatch(/Uri\.parse\(openLink\(context\.getPackageName\(\), index, drawn, key\)\)/);
  });

  it("never reads the stamp of a tap from the file", () => {
    expect(receiver).not.toMatch(/snapshotWrittenAt/);
    expect(receiver).toMatch(/long drawn = intent\.getLongExtra\(EXTRA_SNAPSHOT_AT, 0L\);/);
    expect(receiver).toMatch(/String key = intent\.getStringExtra\(EXTRA_KEY\);/);
    expect([...receiver.matchAll(/\bdrawn\s*=(?!=)/g)]).toHaveLength(1);
  });

  it("hands every tick to the decision the unit test drives, with the keyguard's own answer (F2)", () => {
    // The decision itself - locked or no keyguard: nothing recorded - is
    // WidgetTapReceiver.tick, run by WidgetTapReceiverTest. What no unit test
    // reaches is the wiring, so it is held here in full.
    const decision = body(receiver, /static long tick\(File dir, DeviceLock lock, int index, long drawn, String key, long at\)\s*\{/);
    expect(decision.replace(/\s+/g, " ").trim()).toBe("if (lock == null || lock.isDeviceLocked()) return 0L; return WidgetStore.enqueue(dir, index, drawn, key, at);");
    const branch = body(receiver, /if \(TICK\.equals\(intent\.getStringExtra\(EXTRA_ACTION\)\)\)\s*\{/);
    expect(branch.replace(/\s+/g, " ").trim()).toBe(
      "KeyguardManager keyguard = (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE); " +
        "tick(WidgetStore.directory(context), keyguard == null ? null : keyguard::isDeviceLocked, index, drawn, key, System.currentTimeMillis()); " +
        "TodayWidgetProvider.refresh(context); return;",
    );
    // isDeviceLocked, not isKeyguardLocked: a swipe-only keyguard protects nothing (comment at tick).
    expect(receiver).not.toMatch(/isKeyguardLocked/);
    // The decision is the one way to an order; the open path is not gated, opening the app asks for the unlock on its own.
    expect([...receiver.matchAll(/enqueue\(/g)]).toHaveLength(1);
    expect([...receiver.matchAll(/\btick\(/g)]).toHaveLength(2);
  });

  it("records a tick while the drawn snapshot is the one on disk, or with the row's key, in the code the unit tests run", () => {
    // No Context variant: what WidgetStoreTest and WidgetTapReceiverTest drive is what a tap runs (F3).
    expect(store).not.toMatch(/enqueue\(Context/);
    expect(store).toMatch(/static long enqueue\(File dir, int index, long drawn, String key, long at\)/);
    expect(store).toMatch(/if \(onDisk == 0L \|\| drawn == 0L \|\| index < 0 \|\| \(drawn != onDisk && rowKey\.isEmpty\(\)\)\) return 0L;/);
    expect(store).toMatch(/action\.put\("snapshotAt", drawn\);/);
  });
});
