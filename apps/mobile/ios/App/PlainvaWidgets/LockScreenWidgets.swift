import SwiftUI
import WidgetKit

/**
 * The two lock-screen widgets (plan Widgets, W4/E1).
 *
 * A lock screen is the most exposed surface Plainva can put anything on, and
 * that decides what each one may say. The circular one shows a NUMBER, which
 * carries no content at all. The rectangular one shows the next task's title —
 * so it obeys the same device switch as the home screen, and a sealed vault
 * shows neither. Since issue #248 it also carries the home screen's box to
 * tick that task off, while titles are on (WidgetSnapshot.lockScreenTask).
 *
 * These are `accessory` families, which means iOS 16 and up; the app's
 * deployment target is 16.4, so there is nothing to guard.
 */
struct DueCountWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PlainvaDueCount", provider: PlainvaProvider()) { entry in
            DueCountView(entry: entry).widgetSurface(Color.clear)
        }
        .configurationDisplayName("Plainva")
        .description(Text(verbatim: "Due today"))
        .supportedFamilies([.accessoryCircular])
    }
}

struct DueCountView: View {
    let entry: PlainvaEntry

    var body: some View {
        // A count and nothing else: the one thing that is safe on a lock screen
        // whatever the vault holds.
        let count = entry.snapshot.map { $0.locked ? 0 : $0.rows(on: entry.day, pending: []).count } ?? 0
        Link(destination: widgetShortcutURL("today") ?? widgetAppURL()) {
            VStack(spacing: 0) {
                Image(systemName: "checklist").font(.system(size: 11))
                Text("\(count)").font(.system(size: 17, weight: .semibold, design: .rounded))
            }
        }
    }
}

struct NextTaskWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "PlainvaNextTask", provider: PlainvaProvider()) { entry in
            NextTaskView(entry: entry).widgetSurface(Color.clear)
        }
        .configurationDisplayName("Plainva")
        .description(Text(verbatim: "Next task"))
        .supportedFamilies([.accessoryRectangular])
    }
}

struct NextTaskView: View {
    let entry: PlainvaEntry

    /// The task and what it may offer; nil while sealed, empty or unreadable.
    private var task: WidgetSnapshot.LockScreenTask? {
        entry.snapshot?.lockScreenTask(from: entry.day, pending: entry.pending)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 5) {
            box
            VStack(alignment: .leading, spacing: 1) {
                Text(entry.snapshot?.labels.today ?? "Plainva")
                    .font(.caption2)
                    .widgetAccentable()
                Text(line)
                    .font(.caption)
                    .lineLimit(showsPending ? 1 : 2)
                // A ticked task stays until the app has written it (#248,
                // condition 2), and says so: the note is unchanged until then.
                if showsPending {
                    Text(entry.snapshot?.labels.pending ?? "")
                        .font(.system(size: 10))
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // The whole widget opens the task; only the box acts in place. An
        // accessory widget takes its tap from `widgetURL` - a `Link` around a
        // button would leave the box nothing to answer.
        .widgetURL(destination)
    }

    /// The box, as on the home screen's Today widget (TodayRow.mark): iOS 17
    /// and up, a task with its title shown, and nothing else (#248, condition 1).
    @ViewBuilder private var box: some View {
        if let snapshot = entry.snapshot, let task, task.tickable {
            if #available(iOS 17.0, *) {
                // The stamp of the snapshot this line was drawn from, as on the
                // home screen: an order names a row only within that snapshot.
                Button(intent: TickTaskIntent(index: task.row.index, snapshotAt: snapshot.writtenAtMs, key: task.row.key)) {
                    Image(systemName: task.row.pending ? "checkmark.square.fill" : "square")
                        .font(.system(size: 15))
                        .widgetAccentable()
                }
                .buttonStyle(.plain)
                .modifier(TickLabel(text: snapshot.labels.tick))
            }
        }
    }

    private var showsPending: Bool {
        guard let task, task.row.pending else { return false }
        return !(entry.snapshot?.labels.pending ?? "").isEmpty
    }

    private var line: String {
        guard let snapshot = entry.snapshot else { return "Plainva" }
        // A sealed vault says it is sealed; it does not go quiet, which would
        // look like "nothing to do".
        if snapshot.locked { return snapshot.labels.locked }
        guard let next = task?.row else { return snapshot.labels.empty }
        // Titles off means titles off here too - the lock screen is not an
        // exception to the switch, it is the reason for it.
        return next.title.isEmpty ? snapshot.labels.today : next.title
    }

    private var destination: URL {
        if let snapshot = entry.snapshot, let next = task?.row,
           let url = widgetOpenURL(next, in: snapshot) {
            return url
        }
        return widgetShortcutURL("today") ?? widgetAppURL()
    }
}

/// What a screen reader says for a box; nothing added when the snapshot has no word for it.
struct TickLabel: ViewModifier {
    let text: String

    func body(content: Content) -> some View {
        if text.isEmpty {
            content
        } else {
            content.accessibilityLabel(Text(text))
        }
    }
}
