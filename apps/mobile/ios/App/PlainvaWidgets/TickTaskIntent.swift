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

    init() {}

    init(index: Int, snapshotAt: Int64) {
        self.index = index
        self.snapshotAt = Int(snapshotAt)
    }

    func perform() async throws -> some IntentResult {
        // The order names the snapshot the row was drawn from, and `enqueue`
        // records it only while that is still the one on disk: a tap against a
        // snapshot the app has already replaced is refused where it is made,
        // and the redraw below shows the rows as they are now.
        if let store = try? WidgetStore() {
            store.enqueue(index: index, snapshotAt: Int64(snapshotAt), at: Int64(Date().timeIntervalSince1970 * 1000))
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
