import AppIntents
import SwiftUI
import WidgetKit

struct TaskConfiguration: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "タスク一覧"
    static let description = IntentDescription("表示するタスクの状態を選びます。")

    // One switch per state. An array of AppEnum values reached the extension as nil on
    // macOS ("caseDisplayRepresentations entry ... not found"), so every choice was lost.
    @Parameter(title: "完了", default: false)
    var completed: Bool

    @Parameter(title: "進行中", default: false)
    var inProgress: Bool

    @Parameter(title: "未完了", default: true)
    var incomplete: Bool

    @Parameter(title: "失敗と停止済み", default: false)
    var failedOrCancelled: Bool

    var filters: [TaskFilter] {
        TaskFilter.selected(
            completed: completed, inProgress: inProgress,
            incomplete: incomplete, failedOrCancelled: failedOrCancelled
        )
    }
}

struct FeedEntry: TimelineEntry {
    let date: Date
    let state: FeedState
    var filters: [TaskFilter] = []

    static func current(filters: [TaskFilter] = []) -> Self {
        let state = FeedState.read()
        let now = Date()
        return Self(date: now, state: state.at(now), filters: filters)
    }

    static func timeline(filters: [TaskFilter] = []) -> Timeline<Self> {
        let entry = current(filters: filters)
        let refresh = entry.date.addingTimeInterval(300)
        var entries = [entry]
        if let update = entry.state.staleUpdate {
            entries.append(Self(date: update.date, state: update.state, filters: filters))
        }
        return Timeline(entries: entries, policy: .after(refresh))
    }
}

struct FeedProvider: TimelineProvider {
    func placeholder(in context: Context) -> FeedEntry { .init(date: Date(), state: .loading) }
    func getSnapshot(in context: Context, completion: @escaping (FeedEntry) -> Void) {
        completion(.current())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<FeedEntry>) -> Void) {
        completion(FeedEntry.timeline())
    }
}

struct TaskProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> FeedEntry { .init(date: Date(), state: .loading) }
    func snapshot(for configuration: TaskConfiguration, in context: Context) async -> FeedEntry {
        .current(filters: configuration.filters)
    }
    func timeline(for configuration: TaskConfiguration, in context: Context) async -> Timeline<FeedEntry> {
        FeedEntry.timeline(filters: configuration.filters)
    }
}

struct OverviewWidget: Widget {

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "office-overview", provider: FeedProvider()) { entry in
            OverviewContent(entry: entry)
        }
        .configurationDisplayName("稼働概要")
        .description("実行枠、対応が必要な項目、タスクとエージェントの状態を確認します。")
        .supportedFamilies([.systemMedium, .systemLarge, .systemExtraLarge])
    }
}

struct OverviewContent: View {
    @Environment(\.widgetFamily) private var family
    let entry: FeedEntry

    var body: some View {
        let layout: FeedLayout = switch family {
        case .systemLarge: .attention
        case .systemExtraLarge: .full
        default: .summary
        }
        WidgetContent(layout: layout, state: entry.state)
            .containerBackground(.background, for: .widget)
    }
}

struct TasksWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "office-tasks", intent: TaskConfiguration.self, provider: TaskProvider()) {
            WidgetContent(layout: .tasks($0.filters), state: $0.state)
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("タスク一覧")
        .description("選んだ状態のタスクを表示します。")
        .supportedFamilies([.systemSmall])
    }
}

struct AgentsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "office-agents", provider: FeedProvider()) {
            WidgetContent(layout: .agents, state: $0.state)
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("エージェントの稼働状況")
        .description("各エージェントの現在の状態を表示します。")
        .supportedFamilies([.systemSmall])
    }
}

@main
struct OfficeWidgets: WidgetBundle {
    var body: some Widget {
        OverviewWidget()
        TasksWidget()
        AgentsWidget()
    }
}
