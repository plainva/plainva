import AppIntents
import WidgetKit

/**
 * Ticking a task off from the widget (plan Widgets, W4/E3).
 *
 * It records an ORDER and nothing more. Ticking a task off in Plainva means
 * setting a status by the database's completion model, carrying a recurrence
 * forward and syncing to a provider — none of which exists in Swift, and
 * rebuilding it here would be a second truth about what a checkbox does. So
 * the widget shows the tick at once and the app redeems it on its next run;
 * the row says so in the meantime.
 *
 * iOS 17 and up. Below that a widget cannot act at all, and the row opens the
 * task instead — a platform limit, stated in the plan.
 */
@available(iOS 17.0, *)
struct TickTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "Tick off"
    /// The app stays closed: the point of the whole mechanism.
    static var openAppWhenRun: Bool = false
    /// The order ends up in the vault: the app ticks the task off, dates it, carries a recurrence forward
    /// and syncs it, without asking. So it is taken only from somebody the device knows, as every intent
    /// that lands in the vault is (`PlainvaIntents.swift`), and not from any hand on a locked phone.
    /// Without this line the policy is `.alwaysAllowed`, which runs "including when the device is locked".
    static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Row")
    var index: Int

    /// `writtenAt` of the snapshot the row was DRAWN from. An index only means a row within that one
    /// snapshot; between the app writing a new one and WidgetKit redrawing, the same index names
    /// another task. 0 names no snapshot and records nothing; it is also the default, so an intent
    /// archived before the stamp travelled (drawn by an older app, tapped after the update) decodes to
    /// "record nothing" rather than to an undefined value. The initializer still demands a stamp.
    @Parameter(title: "Snapshot", default: 0)
    var snapshotAt: Int

    /// The row's key (`WidgetSnapshot.Row.key`): what lets the app find the row once it has
    /// replaced the snapshot the index belongs to. Empty by default, for an intent archived before
    /// keys travelled; such an order is then taken only while its snapshot is the one on disk.
    @Parameter(title: "Row key", default: "")
    var key: String

    init() {}

    init(index: Int, snapshotAt: Int64, key: String) {
        self.index = index
        self.snapshotAt = Int(snapshotAt)
        self.key = key
    }

    func perform() async throws -> some IntentResult {
        // The order names the snapshot the row was drawn from and the row's
        // key. `enqueue` takes it while that snapshot is the one on disk, or
        // when the key can find the row in whatever the app writes next; a
        // tap against a replaced snapshot without a key is refused where it
        // is made, and the redraw below shows the rows as they are now.
        if let store = try? WidgetStore() {
            store.enqueue(index: index, snapshotAt: Int64(snapshotAt), key: key, at: Int64(Date().timeIntervalSince1970 * 1000))
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
