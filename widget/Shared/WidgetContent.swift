import SwiftUI

enum FeedLayout {
    case summary, attention, full, agents, tasks([TaskFilter])

    var title: String {
        switch self {
        case .summary: "稼働概要"
        case .attention: "対応が必要な項目"
        case .full, .tasks: "タスク一覧"
        case .agents: "エージェント"
        }
    }
}

struct WidgetContent: View {
    let layout: FeedLayout
    let state: FeedState

    private static let timestampFormat = Date.VerbatimFormatStyle(
        format: "\(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits)",
        timeZone: .current,
        calendar: .current
    )

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            if case let .loaded(feed) = state {
                switch layout {
                case .summary: summary(feed)
                case .attention: attention(feed)
                case .full:
                    HStack(alignment: .top, spacing: 16) {
                        section(layout.title) { tasks(feed, statuses: Set(TaskStatus.allCases), limit: 8) }
                        Divider()
                        section("エージェントの稼働状況") {
                            agents(feed.orderedAgents, limit: 8, details: true)
                        }
                    }
                case .agents:
                    section(layout.title) {
                        let active = feed.activeAgentCount
                        Text("稼働中 \(active)人・停止中 \(feed.agents.count - active)人")
                            .font(.caption2.weight(.medium)).monospacedDigit().lineLimit(1)
                        agents(feed.orderedAgents, limit: 4)
                    }
                case let .tasks(filters):
                    section(layout.title) { tasks(feed, statuses: TaskFilter.statuses(for: filters), limit: 3) }
                }
            } else {
                section(layout.title) {
                    Label(state.message, systemImage: "info.circle")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
            }
            if let date = state.generatedAt {
                Text("\(date, format: Self.timestampFormat) 時点")
                    .font(.caption2).foregroundStyle(.secondary).monospacedDigit()
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.headline).lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private func summary(_ feed: WidgetFeed) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(layout.title).font(.headline).accessibilityAddTraits(.isHeader)
                Spacer()
                Text("実行枠 \(feed.slots.used)/\(feed.slots.total)")
                    .font(.subheadline.weight(.semibold)).monospacedDigit()
            }
            HStack(spacing: 12) {
                ForEach([TaskStatus.running, .queued, .waitingApproval], id: \.self) { status in
                    Text("\(status.label) \(feed.total(for: [status]))")
                        .font(.caption.weight(.medium)).monospacedDigit().lineLimit(1)
                }
            }
            Divider()
            if feed.agents.isEmpty {
                empty("エージェントがいません")
            } else {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 2), spacing: 3) {
                    ForEach(feed.orderedAgents.prefix(6)) { agent in agentRow(agent) }
                }
                overflow(total: feed.agents.count, shown: min(6, feed.agents.count))
            }
        }
    }

    private func attention(_ feed: WidgetFeed) -> some View {
        let failed = feed.orderedTasks(for: [.failed])
        let failedCount = feed.total(for: [.failed])
        let errors = feed.orderedAgents.filter { $0.activity == .error }
        return section(layout.title) {
            if feed.pendingApprovalCount + failedCount + errors.count == 0 {
                Label("対応が必要な項目はありません", systemImage: "checkmark.circle")
                    .font(.callout)
            }
            if feed.pendingApprovalCount > 0 {
                attentionGroup("承認待ち", total: feed.pendingApprovalCount, shown: min(2, feed.approvals.count)) {
                    ForEach(feed.approvals.prefix(2)) { approval in
                        row(approval.summary, detail: approval.agentName, icon: "clock", tint: .orange)
                    }
                }
            }
            if failedCount > 0 {
                attentionGroup("失敗したタスク", total: failedCount, shown: min(2, failed.count)) {
                    ForEach(failed.prefix(2)) { task in
                        row(task.title, detail: task.agentName, icon: "xmark.circle", tint: .red)
                    }
                }
            }
            if !errors.isEmpty {
                attentionGroup("エラー中のエージェント", total: errors.count, shown: min(2, errors.count)) {
                    ForEach(errors.prefix(2)) { agent in agentRow(agent) }
                }
            }
        }
    }

    private func attentionGroup<Content: View>(
        _ label: String, total: Int, shown: Int, @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(label).font(.caption.weight(.semibold))
                Spacer()
                overflow(total: total, shown: shown)
            }
            content()
        }
        .padding(.top, 3)
    }

    private func tasks(_ feed: WidgetFeed, statuses: Set<TaskStatus>, limit: Int) -> some View {
        let visible = feed.orderedTasks(for: statuses).prefix(limit)
        let total = feed.total(for: statuses)
        return VStack(alignment: .leading, spacing: 3) {
            if total == 0 {
                empty("該当するタスクはありません")
            }
            ForEach(visible) { task in
                row(task.title, detail: task.status.label, icon: task.status.symbol, tint: task.status.tint, stacked: true)
            }
            overflow(total: total, shown: visible.count)
        }
    }

    private func agents(_ agents: [FeedAgent], limit: Int, details: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if agents.isEmpty { empty("エージェントがいません") }
            ForEach(agents.prefix(limit)) { agent in
                VStack(alignment: .leading, spacing: 2) {
                    agentRow(agent)
                    if details, let title = agent.currentTaskTitle {
                        Text(title)
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            .padding(.leading, 17)
                    }
                }
            }
            overflow(total: agents.count, shown: min(limit, agents.count))
        }
    }

    private func agentRow(_ agent: FeedAgent) -> some View {
        // The president belongs to no team and arrives with an empty team name.
        let affiliation = agent.teamName.isEmpty ? agent.roleLabel : "\(agent.teamName)・\(agent.roleLabel)"
        return row(agent.displayName, detail: "\(affiliation)  \(agent.activity.label)",
            icon: agent.activity.symbol, tint: agent.activity.tint, stacked: true)
    }

    private func row(_ title: String, detail: String, icon: String, tint: Color, stacked: Bool = false) -> some View {
        HStack(alignment: stacked ? .top : .center, spacing: 5) {
            Image(systemName: icon).font(.caption2).foregroundStyle(tint)
                .frame(width: 12)
                .accessibilityHidden(true)
            if stacked {
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(.caption.weight(.medium)).lineLimit(1)
                    Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
            } else {
                Text(title).font(.caption.weight(.medium)).lineLimit(1)
                Spacer(minLength: 0)
                Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1).fixedSize()
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func empty(_ label: String) -> some View {
        Text(label).font(.caption).foregroundStyle(.secondary)
    }

    @ViewBuilder
    private func overflow(total: Int, shown: Int) -> some View {
        if total > shown {
            Text("他\(total - shown)件").font(.caption2).foregroundStyle(.secondary).monospacedDigit()
        }
    }
}

private extension TaskStatus {
    var symbol: String {
        switch self {
        case .queued: "circle"
        case .running: "play.circle.fill"
        case .waitingApproval: "clock"
        case .delegated: "person.2.circle"
        case .succeeded: "checkmark.circle"
        case .failed: "xmark.circle"
        case .cancelled: "stop.circle"
        }
    }

    var tint: Color {
        switch self {
        case .queued, .cancelled: .secondary
        case .running, .delegated: .blue
        case .waitingApproval: .orange
        case .succeeded: .green
        case .failed: .red
        }
    }
}

private extension AgentActivity {
    var symbol: String {
        switch self {
        case .idle: "pause.circle"
        case .starting: "arrow.clockwise.circle"
        case .working: "play.circle.fill"
        case .waitingApproval: "clock"
        case .error: "exclamationmark.circle"
        case .external: "arrow.up.right.circle"
        }
    }

    var tint: Color {
        switch self {
        case .idle: .secondary
        case .working, .starting, .external: .blue
        case .waitingApproval: .orange
        case .error: .red
        }
    }
}
