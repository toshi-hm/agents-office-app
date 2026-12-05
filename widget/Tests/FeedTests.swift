import Foundation

@main
struct FeedTests {
    static func main() throws {
        let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
        let data = try Data(contentsOf: fixture)
        let feed = try FeedState.decode(data)

        precondition(TaskFilter.statuses(for: [.completed]) == [.succeeded])
        precondition(TaskFilter.statuses(for: [.inProgress]) == [.running, .waitingApproval, .delegated])
        precondition(TaskFilter.statuses(for: [.incomplete]) == [.queued, .running, .waitingApproval, .delegated])
        precondition(TaskFilter.statuses(for: [.failedOrCancelled]) == [.failed, .cancelled])
        precondition(TaskFilter.statuses(for: []) == TaskFilter.incomplete.statuses)
        let overlap = TaskFilter.statuses(for: [.inProgress, .incomplete, .inProgress])
        precondition(overlap == TaskFilter.incomplete.statuses)
        precondition(feed.total(for: overlap) == 4)
        precondition(TaskFilter.statuses(for: TaskFilter.allCases) == Set(TaskStatus.allCases))
        precondition(TaskFilter.selected(completed: true, inProgress: true, incomplete: false, failedOrCancelled: false)
            == [.completed, .inProgress])
        precondition(TaskFilter.selected(completed: false, inProgress: false, incomplete: false, failedOrCancelled: false)
            .isEmpty)

        precondition(feed.schemaVersion == 1 && feed.serverRunning)
        precondition(feed.slots.used == 2 && feed.slots.total == 4)
        precondition(feed.generatedAt == Date(timeIntervalSince1970: 1_795_847_400))
        precondition(feed.agents.count == 6 && feed.agents.first?.currentTaskTitle == nil)
        precondition(feed.tasks.count == 8 && feed.total(for: [.succeeded]) == 12)
        precondition(feed.tasks.contains { $0.status == .failed })
        precondition(feed.pendingApprovalCount == 1 && feed.approvals.first?.agentName == "開発社員")

        let recent = FeedState.loaded(feed).at(feed.expiresAt)
        let expired = FeedState.loaded(feed).at(feed.expiresAt.addingTimeInterval(1))
        guard case .loaded = recent, case .stopped(let generatedAt) = expired,
              generatedAt == feed.generatedAt, expired.staleUpdate == nil else {
            fatalError("The read must report a stopped feed once it is older than 120 seconds")
        }
        guard let update = recent.staleUpdate,
              update.date == feed.generatedAt.addingTimeInterval(30 * 60),
              case .stale(let timestamp) = update.state, timestamp == feed.generatedAt,
              update.state.message == "情報が古くなっています" else {
            fatalError("The cached feed must become stale after 30 minutes")
        }

        let expanded = expandedSample(from: feed)
        precondition(expanded.agents.count == 9)
        precondition(expanded.activeAgentCount == 5)
        precondition(expanded.agents.count - expanded.activeAgentCount == 4)
        precondition(expanded.orderedAgents.map(\.activity) == [
            .error, .waitingApproval, .working, .working, .starting, .external, .idle, .idle, .idle,
        ])
        let allTasks = expanded.orderedTasks(for: Set(TaskStatus.allCases))
        precondition(expanded.total(for: [.succeeded]) == 50)
        precondition(Array(allTasks.prefix(6).map(\.status)) == [
            .waitingApproval, .running, .failed, .queued, .queued, .succeeded,
        ])
        precondition(Array(allTasks.prefix(8).map(\.id)) == [
            "task-2", "task-1", "task-3", "task-4", "task-5", "completed-1", "completed-2", "completed-3",
        ])
        precondition(allTasks.last?.status == .cancelled)
        let incomplete = expanded.orderedTasks(for: TaskFilter.statuses(for: []))
        precondition(incomplete.map(\.id) == ["task-2", "task-1", "task-4", "task-5"])
        var stopped = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        stopped["serverRunning"] = false
        let stoppedFeed = try FeedState.decode(JSONSerialization.data(withJSONObject: stopped))
        guard case .stopped = FeedState.loaded(stoppedFeed).at(stoppedFeed.generatedAt) else {
            fatalError("A stopped server must never appear active")
        }

        do {
            _ = try FeedState.decode(Data(#"{"schemaVersion":2}"#.utf8))
            fatalError("Unsupported schema was accepted")
        } catch FeedState.incompatible {
            print("PASS: filters, fixture decoding, freshness, schema version, agent counts and task ordering")
        }
    }
}
