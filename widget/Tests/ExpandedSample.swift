import Foundation

func expandedSample(from feed: WidgetFeed) -> WidgetFeed {
    let additionalAgents = [
        FeedAgent(id: "agent-7", displayName: "設計担当", teamName: "開発部", roleLabel: "社員", activity: .idle, currentTaskTitle: nil),
        FeedAgent(id: "agent-8", displayName: "広報担当", teamName: "広報部", roleLabel: "社員", activity: .working,
                  currentTaskTitle: "公開前の案内を確認する"),
        FeedAgent(id: "agent-9", displayName: "運用担当", teamName: "運用部", roleLabel: "社員", activity: .idle, currentTaskTitle: nil),
    ]
    let completed = (1...12).map { index in
        FeedTask(id: "completed-\(index)", title: "動作確認 \(index)", status: .succeeded,
                 agentName: "開発部長", updatedAt: feed.generatedAt.addingTimeInterval(-Double(index)))
    }
    var totals = feed.taskTotals
    totals[TaskStatus.succeeded.rawValue] = 50
    return WidgetFeed(
        schemaVersion: feed.schemaVersion, generatedAt: feed.generatedAt, serverRunning: feed.serverRunning,
        slots: feed.slots, taskTotals: totals, agents: feed.agents + additionalAgents,
        tasks: completed.reversed() + feed.tasks.reversed(), approvals: feed.approvals,
        pendingApprovalCount: feed.pendingApprovalCount
    )
}
