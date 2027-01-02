import Foundation

/**
 * What the widget makes of the file the app left it (plan Widgets, W4).
 *
 * The counterpart of `WidgetSnapshot.java`, and the same arithmetic — which is
 * the part that has to keep being right while Plainva is closed. The widget
 * works out which day it is itself, so it turns the page at midnight without
 * the app having run; it follows that "overdue" is two numbers added together,
 * the count the app wrote plus the task rows that have slipped into the past
 * since.
 *
 * A file this reader cannot vouch for answers `nil`, and the widget then says
 * "open Plainva" rather than drawing a day it invented.
 */
struct WidgetSnapshot {
    static let version = 1

    struct Row: Identifiable {
        /// Position in this snapshot — what a tap sends back. Never a path.
        let index: Int
        let isTask: Bool
        /// Empty when the device asked for counters only.
        let title: String
        /// `YYYY-MM-DD`.
        let day: String
        /// Minutes after midnight, or nil for something with no time of day.
        let minutes: Int?
        /// 0 = none, 3 = highest.
        let priority: Int
        /// A task row's key: sixteen random hex digits the app keeps with the row for as long as its
        /// ref is unchanged. A tap sends it beside the index, so the app finds the row even after it
        /// has written a newer snapshot. Empty for an appointment and in a snapshot of an older app.
        var key = ""
        /// Ticked on the home screen, waiting for the app to redeem it.
        var pending = false

        var id: Int { index }
    }

    struct Labels {
        let today: String, overdue: String, empty: String, locked: String
        let pending: String, newTask: String, newJournal: String
        /// What a screen reader says for the box (#248); empty in a snapshot of an older app.
        let tick: String

        init(_ raw: [String: Any]) {
            func pick(_ key: String, _ fallback: String) -> String { (raw[key] as? String) ?? fallback }
            today = pick("today", "Today")
            overdue = pick("overdue", "Overdue")
            empty = pick("empty", "")
            locked = pick("locked", "")
            pending = pick("pending", "")
            newTask = pick("newTask", "")
            newJournal = pick("newJournal", "")
            tick = pick("tick", "")
        }
    }

    let writtenAt: Date?
    /// The same moment exactly as the app wrote it, in milliseconds: what a tap on a row of THIS
    /// snapshot names (an order, `?at=`), so it is compared with the file on disk as an integer.
    let writtenAtMs: Int64
    let vaultName: String
    let locked: Bool
    /**
     * Whether the device lets titles leave the app (the widget switch, E4).
     * Said outright rather than read from an empty title, because a task can
     * have an empty title too; a snapshot that does not say counts as "off".
     */
    let titles: Bool
    /// Tasks that were already overdue when the app wrote this.
    let overdueAtWrite: Int
    let rows: [Row]
    let labels: Labels

    static func parse(_ json: String?) -> WidgetSnapshot? {
        guard let json, let data = json.data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              (root["version"] as? Int) == version,
              let rawRows = root["rows"] as? [[String: Any]] else { return nil }

        var rows: [Row] = []
        for (position, raw) in rawRows.enumerated() {
            guard let day = raw["day"] as? String, day.count == 10 else { continue }
            rows.append(Row(
                index: (raw["index"] as? Int) ?? position,
                isTask: (raw["kind"] as? String) == "task",
                title: (raw["title"] as? String) ?? "",
                day: day,
                minutes: raw["minutes"] as? Int,
                priority: min(3, max(0, (raw["priority"] as? Int) ?? 0)),
                key: WidgetSnapshot.rowKey(raw["key"])
            ))
        }

        let written = (root["writtenAt"] as? NSNumber)?.doubleValue ?? 0
        return WidgetSnapshot(
            writtenAt: written > 0 ? Date(timeIntervalSince1970: written / 1000) : nil,
            writtenAtMs: max(0, (root["writtenAt"] as? NSNumber)?.int64Value ?? 0),
            vaultName: (root["vaultName"] as? String) ?? "",
            locked: (root["locked"] as? Bool) ?? false,
            titles: (root["titles"] as? Bool) ?? false,
            overdueAtWrite: max(0, (root["overdue"] as? Int) ?? 0),
            rows: rows,
            labels: Labels((root["labels"] as? [String: Any]) ?? [:])
        )
    }

    /// A key has one shape; anything else is no key, so a damaged file cannot make a tap name a row.
    static func rowKey(_ value: Any?) -> String {
        guard let text = value as? String, text.count == 16,
              text.unicodeScalars.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else { return "" }
        return text
    }

    /// The key of every row that has one, by index: what the store matches waiting orders against.
    var rowKeys: [Int: String] {
        var out: [Int: String] = [:]
        for row in rows where !row.key.isEmpty { out[row.index] = row.key }
        return out
    }

    // MARK: - what the widget works out for itself

    static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    static func dayKey(_ date: Date) -> String { dayFormatter.string(from: date) }

    /// The rows of one day, in the order the app sorted them.
    func rows(on day: String, pending: Set<Int>) -> [Row] {
        rows.filter { $0.day == day }.map { row in
            var copy = row
            copy.pending = pending.contains(row.index)
            return copy
        }
    }

    /**
     * How many tasks are overdue AS OF this day: what the app counted, plus the
     * task rows that have gone by since it ran. An appointment that has passed
     * is not overdue — it simply happened.
     */
    func overdue(on day: String) -> Int {
        overdueAtWrite + rows.filter { $0.isTask && $0.day < day }.count
    }

    /// True once the snapshot is from an earlier day — then the widget says when it is from.
    func isStale(on day: String) -> Bool {
        guard let writtenAt else { return false }
        return WidgetSnapshot.dayKey(writtenAt) < day
    }

    /// The next task with a day, for the lock screen's one line.
    func nextTask(from day: String) -> Row? {
        rows.first { $0.isTask && $0.day >= day }
    }

    /// The lock screen's task, with what it may offer.
    struct LockScreenTask {
        /// Its `pending` set when it has been ticked and waits for the app.
        let row: Row
        /// Whether the line carries a box to tick it off with.
        let tickable: Bool
    }

    /**
     * The rectangular lock-screen widget's task (issue #248; maintainer,
     * 2026-12-28), on two conditions:
     *
     * 1. The box is there only while titles are on. Ticking off something the
     *    screen does not name would be ticking off blind - and the switch is
     *    the device's answer to "may the lock screen say what I have to do?".
     * 2. A ticked task STAYS, with the line that it is applied when Plainva
     *    opens, instead of giving way to the next one at once: the note is
     *    unchanged until then, and a task that vanished would look done.
     *
     * The box records an order like the home screen's (TickTaskIntent); the
     * app redeems it on its next run through the same path as a tick in the
     * app, and an order of an older snapshot names nothing. A sealed vault has
     * no task to show.
     */
    func lockScreenTask(from day: String, pending: Set<Int>) -> LockScreenTask? {
        guard !locked, var next = nextTask(from: day) else { return nil }
        next.pending = pending.contains(next.index)
        return LockScreenTask(row: next, tickable: titles && !next.title.isEmpty)
    }
}
