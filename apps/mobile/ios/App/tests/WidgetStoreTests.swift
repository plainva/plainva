import Foundation

/**
 * The widget's two files and what the widget makes of them (plan Widgets, W4).
 *
 * A standalone `swiftc` run, like the share queue's, and for the same reason:
 * the Swift here carries real rules — which day it is, how much is overdue by
 * now, whether an order still names a row — and none of it would otherwise be
 * exercised anywhere. The unit tests on the JavaScript side prove the snapshot
 * the app WRITES; this proves what the widget READS.
 *
 * `WidgetStore` takes a root, so the test runs against a temporary directory
 * instead of an App Group container; `WidgetSnapshot` needs nothing at all.
 */
@main
struct WidgetStoreTests {
    static func require(_ condition: @autoclosure () -> Bool, _ message: String) throws {
        if !condition() { throw NSError(domain: message, code: 1) }
    }

    static func snapshot(writtenAt: Int64, locked: Bool = false, titles: Bool? = true, overdue: Int = 0, rows: [String] = []) -> String {
        let titlesField = titles.map { "\"titles\":\($0)," } ?? ""
        return """
        {"version":1,"writtenAt":\(writtenAt),"vaultName":"Notizen","locked":\(locked),\(titlesField)"overdue":\(overdue),\
        "rows":[\(rows.joined(separator: ","))],\
        "labels":{"today":"Heute","overdue":"Überfällig","empty":"Nichts fällig","locked":"Gesperrt",\
        "pending":"wird übernommen","newTask":"Aufgabe","newJournal":"Journal","tick":"Abhaken"}}
        """
    }

    static func row(_ index: Int, _ kind: String, _ title: String, _ day: String, _ minutes: String = "null", _ priority: Int = 0, key: String? = nil) -> String {
        let keyField = key.map { ",\"key\":\"\($0)\"" } ?? ""
        return "{\"index\":\(index),\"kind\":\"\(kind)\",\"title\":\"\(title)\",\"day\":\"\(day)\",\"minutes\":\(minutes),\"priority\":\(priority)\(keyField)}"
    }

    static func main() throws {
        let fm = FileManager.default
        let scratch = fm.temporaryDirectory.appendingPathComponent("plainva-widget-tests-" + UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: scratch) }
        let store = try WidgetStore(root: scratch.appendingPathComponent("widget"))

        // --- the model -----------------------------------------------------

        let at: Int64 = 1_758_400_000_000
        let parsed = WidgetSnapshot.parse(snapshot(writtenAt: at, overdue: 2, rows: [
            row(0, "event", "Zahnarzt", "2026-09-21", "540"),
            row(1, "task", "Montag", "2026-09-21"),
            row(2, "task", "Mittwoch", "2026-09-23", "null", 2),
        ]))
        try require(parsed != nil, "a well-formed snapshot parses")
        let s = parsed!
        try require(s.rows(on: "2026-09-21", pending: []).count == 2, "one day's rows")
        try require(s.rows(on: "2026-09-23", pending: [2]).first?.pending == true, "a pending tick marks its row")
        // What the app counted, plus the task that has gone by since. The
        // appointment on Monday is not overdue on Wednesday - it happened.
        try require(s.overdue(on: "2026-09-21") == 2, "overdue as written")
        try require(s.overdue(on: "2026-09-23") == 3, "overdue grows with the day, and only for tasks")
        try require(s.nextTask(from: "2026-09-22")?.title == "Mittwoch", "the next task the lock screen shows")
        try require(s.writtenAtMs == at, "the stamp a tap names is the app's, to the millisecond")

        // A row's key: read only in its one shape, so a damaged file cannot make a tap name a row.
        let keyA = "0123456789abcdef", keyB = "fedcba9876543210"
        let keyed = WidgetSnapshot.parse(snapshot(writtenAt: at, rows: [
            row(0, "task", "Eins", "2026-09-23", key: keyA),
            row(1, "task", "Zwei", "2026-09-23", key: "0123456789ABCDEF"),
            row(2, "task", "Drei", "2026-09-23", key: "0123"),
            row(3, "task", "Vier", "2026-09-23"),
        ]))
        try require(keyed?.rows.map { $0.key } == [keyA, "", "", ""], "a key in its one shape, and no key otherwise")
        try require(keyed?.rowKeys == [0: keyA], "the keys by index, only where there is one")

        // The lock screen's task (#248): the box only while titles are on, and a
        // ticked task stays with its pending line instead of giving way.
        let lock = s.lockScreenTask(from: "2026-09-22", pending: [])
        try require(lock?.row.title == "Mittwoch" && lock?.tickable == true && lock?.row.pending == false, "the next task, with a box")
        let ticked = s.lockScreenTask(from: "2026-09-22", pending: [2])
        try require(ticked?.row.index == 2 && ticked?.row.pending == true, "a ticked task stays, marked pending")
        try require(s.labels.tick == "Abhaken", "the word for the box travels with the labels")
        let blind = WidgetSnapshot.parse(snapshot(writtenAt: at, titles: false, rows: [row(0, "task", "", "2026-09-23")]))
        try require(blind?.lockScreenTask(from: "2026-09-22", pending: [])?.tickable == false, "titles off: no box")
        let older = WidgetSnapshot.parse(snapshot(writtenAt: at, titles: nil, rows: [row(0, "task", "Alt", "2026-09-23")]))
        try require(older?.titles == false && older?.lockScreenTask(from: "2026-09-22", pending: [])?.tickable == false,
                    "a snapshot that does not say whether titles are on offers no box")
        let untitled = WidgetSnapshot.parse(snapshot(writtenAt: at, rows: [row(0, "task", "", "2026-09-23")]))
        try require(untitled?.lockScreenTask(from: "2026-09-22", pending: [])?.tickable == false, "a task without a title: no box")
        let sealed = WidgetSnapshot.parse(snapshot(writtenAt: at, locked: true, rows: []))
        try require(sealed?.lockScreenTask(from: "2026-09-22", pending: []) == nil, "a sealed vault has no task to tick")

        // Anything this reader cannot vouch for answers the same way.
        try require(WidgetSnapshot.parse(nil) == nil, "no file")
        try require(WidgetSnapshot.parse("nicht json") == nil, "not json")
        try require(WidgetSnapshot.parse("{\"version\":2,\"rows\":[]}") == nil, "a newer version is refused, not half-read")
        try require(WidgetSnapshot.parse("{\"version\":1}") == nil, "no rows at all")
        let broken = WidgetSnapshot.parse(snapshot(writtenAt: at, rows: [row(0, "task", "Gut", "2026-09-23"), row(1, "task", "Kaputt", "23.09.")]))
        try require(broken?.rows.count == 1, "a row without a usable day is dropped")

        // --- the store -----------------------------------------------------

        try require(store.readSnapshot() == nil, "nothing on disk yet")
        try require(store.enqueue(index: 0, snapshotAt: at, key: "", at: at) == 0, "an order needs a snapshot to name")
        try require(store.enqueue(index: 0, snapshotAt: at, key: keyA, at: at) == 0, "...a key or no key")

        try store.writeSnapshot(snapshot(writtenAt: at, rows: [row(0, "task", "Eine", "2026-09-23", key: keyA), row(1, "task", "Zwei", "2026-09-23", key: keyB)]))
        try require(store.snapshotWrittenAt() == at, "the snapshot's own stamp")

        let first = store.enqueue(index: 0, snapshotAt: at, key: keyA, at: at + 10)
        try require(first > 0, "a tick is recorded")
        try require(store.pendingActions().first?["key"] as? String == keyA, "with the row's key")
        // The same row tapped twice is one tick, not two.
        try require(store.enqueue(index: 0, snapshotAt: at, key: keyA, at: at + 20) == first, "a second tap on the same row is the same order")
        _ = store.enqueue(index: 1, snapshotAt: at, key: "", at: at + 30)
        try require(store.pendingIndexes(drawn: at, keys: [0: keyA, 1: keyB]) == [0, 1], "both rows show their tick at once")
        try require(store.pendingActions().last?["key"] == nil, "an order without a key stores none")

        // A store opened afresh reads the same file - the widget is its own
        // process on iOS, so this is the case that actually happens.
        let reopened = try WidgetStore(root: scratch.appendingPathComponent("widget"))
        try require(reopened.pendingActions().count == 2, "the queue survives the process")
        reopened.clearActions(ids: [first])
        try require(reopened.pendingActions().count == 1, "clearing by id leaves the others")
        try require(reopened.pendingIndexes(drawn: at, keys: [0: keyA, 1: keyB]) == [1], "...and the widget stops showing that tick")
        try require(reopened.pendingIndexes(drawn: 0, keys: [1: keyB]).isEmpty, "a drawing of no snapshot marks nothing")

        // A newer snapshot: the orders of the old one name its rows, not these.
        // Marked here is only what the drawn snapshot's own stamp or keys name -
        // never a row of the new one by an index of the old (F6).
        try reopened.writeSnapshot(snapshot(writtenAt: at + 1000, rows: [row(0, "task", "Neu", "2026-09-23", key: keyB)]))
        try require(reopened.pendingIndexes(drawn: at + 1000, keys: [:]).isEmpty, "orders of an older snapshot mark no row by index")
        try require(reopened.pendingIndexes(drawn: at, keys: [1: keyB]) == [1], "the old drawing still marks its own row while it is shown")

        // The widget still draws the old snapshot until WidgetKit redraws it; a
        // tap there names the old rows. Stamped with the file on disk, index 0
        // would tick "Neu" off - a task nobody tapped. Without a key it records
        // nothing; with the row's key the app finds the row by the key.
        let before = reopened.pendingActions().count
        try require(reopened.enqueue(index: 0, snapshotAt: at, key: "", at: at + 1100) == 0, "a tap on a row of the replaced snapshot without a key records nothing")
        try require(reopened.enqueue(index: 0, snapshotAt: 0, key: keyA, at: at + 1100) == 0, "a tap that names no snapshot records nothing")
        try require(reopened.enqueue(index: 0, snapshotAt: at, key: "ABCDEF0123456789", at: at + 1100) == 0, "a key of another shape is no key")
        try require(reopened.pendingActions().count == before, "...and leaves the queue as it was")
        let late = reopened.enqueue(index: 0, snapshotAt: at, key: keyA, at: at + 1150)
        try require(late > 0, "a tap on the replaced snapshot with its row's key is recorded")
        let stored = reopened.pendingActions().last
        try require((stored?["snapshotAt"] as? NSNumber)?.int64Value == at && (stored?["index"] as? NSNumber)?.intValue == 0,
                    "...naming the snapshot and row it was DRAWN from, never the disk's")
        try require(reopened.pendingIndexes(drawn: at + 1000, keys: [0: keyB]).isEmpty, "...and marks no row of the new snapshot by its old index")
        try require(reopened.pendingIndexes(drawn: at + 1000, keys: [0: keyA]) == [0], "...but the row that carries its key, wherever it stands now")
        try require(reopened.enqueue(index: 0, snapshotAt: at + 1000, key: keyB, at: at + 1200) > 0, "a tap on the snapshot drawn now is taken")
        try require(reopened.enqueue(index: 0, snapshotAt: at + 1000, key: keyB, at: at + 1210) == reopened.enqueue(index: 3, snapshotAt: at, key: keyB, at: at + 1220),
                    "two taps that carry the same key are one order")

        reopened.clearSnapshot()
        try require(reopened.readSnapshot() == nil, "locking empties the file")

        print("WidgetStore and WidgetSnapshot verified.")
    }
}
