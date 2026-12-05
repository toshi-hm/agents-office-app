import Foundation
import Darwin

enum TaskStatus: String, CaseIterable, Decodable {
    case queued, running, waitingApproval = "waiting_approval", delegated, succeeded, failed, cancelled

    var displayPriority: Int {
        switch self {
        case .waitingApproval: 0
        case .running: 1
        case .failed: 2
        case .delegated: 3
        case .queued: 4
        case .succeeded: 5
        case .cancelled: 6
        }
    }

    var label: String {
        switch self {
        case .queued: "待機中"
        case .running: "実行中"
        case .waitingApproval: "承認待ち"
        case .delegated: "部下の作業待ち"
        case .succeeded: "完了"
        case .failed: "失敗"
        case .cancelled: "停止済み"
        }
    }
}

enum TaskFilter: String, CaseIterable, Sendable {
    case completed, inProgress, incomplete, failedOrCancelled

    var statuses: Set<TaskStatus> {
        switch self {
        case .completed: [.succeeded]
        case .inProgress: [.running, .waitingApproval, .delegated]
        case .incomplete: [.queued, .running, .waitingApproval, .delegated]
        case .failedOrCancelled: [.failed, .cancelled]
        }
    }

    /// The filters switched on in the widget settings, in a fixed order.
    static func selected(completed: Bool, inProgress: Bool, incomplete: Bool, failedOrCancelled: Bool) -> [Self] {
        [(Self.completed, completed), (.inProgress, inProgress), (.incomplete, incomplete),
         (.failedOrCancelled, failedOrCancelled)].compactMap { $0.1 ? $0.0 : nil }
    }

    static func statuses(for filters: [Self]) -> Set<TaskStatus> {
        (filters.isEmpty ? [.incomplete] : filters).reduce(into: []) {
            $0.formUnion($1.statuses)
        }
    }
}

enum AgentActivity: String, Decodable {
    case idle, starting, working, waitingApproval = "waiting_approval", error, external

    var displayPriority: Int {
        switch self {
        case .error: 0
        case .waitingApproval: 1
        case .working: 2
        case .starting: 3
        case .external: 4
        case .idle: 5
        }
    }

    var isActive: Bool {
        switch self {
        case .waitingApproval, .working, .starting, .external: true
        case .idle, .error: false
        }
    }

    var label: String {
        switch self {
        case .idle: "待機中"
        case .starting: "起動中"
        case .working: "作業中"
        case .waitingApproval: "承認待ち"
        case .error: "エラー"
        case .external: "外部稼働中"
        }
    }
}

struct FeedAgent: Identifiable, Decodable {
    let id: String
    let displayName: String
    let teamName: String
    let roleLabel: String
    let activity: AgentActivity
    let currentTaskTitle: String?
}

struct FeedTask: Identifiable, Decodable {
    let id: String
    let title: String
    let status: TaskStatus
    let agentName: String
    let updatedAt: Date
}

struct FeedApproval: Identifiable, Decodable {
    let id: String
    let agentName: String
    let summary: String
    let createdAt: Date
}

struct WidgetFeed: Decodable {
    struct Slots: Decodable {
        let used: Int
        let total: Int
    }

    let schemaVersion: Int
    let generatedAt: Date
    let serverRunning: Bool
    let slots: Slots
    let taskTotals: [String: Int]
    let agents: [FeedAgent]
    let tasks: [FeedTask]
    let approvals: [FeedApproval]
    let pendingApprovalCount: Int

    var expiresAt: Date { generatedAt.addingTimeInterval(120) }
    var staleAt: Date { generatedAt.addingTimeInterval(30 * 60) }

    var orderedAgents: [FeedAgent] {
        agents.sorted { $0.activity.displayPriority < $1.activity.displayPriority }
    }

    var activeAgentCount: Int { agents.filter { $0.activity.isActive }.count }

    func orderedTasks(for statuses: Set<TaskStatus>) -> [FeedTask] {
        tasks.filter { statuses.contains($0.status) }.sorted {
            if $0.status == $1.status { return $0.updatedAt > $1.updatedAt }
            return $0.status.displayPriority < $1.status.displayPriority
        }
    }

    func total(for statuses: Set<TaskStatus>) -> Int {
        statuses.reduce(0) { $0 + taskTotals[$1.rawValue, default: 0] }
    }
}

enum FeedState: Error {
    case loaded(WidgetFeed)
    case stopped(Date), stale(Date)
    case missing, unreadable, incompatible, loading

    var generatedAt: Date? {
        switch self {
        case let .loaded(feed): feed.generatedAt
        case let .stopped(date), let .stale(date): date
        default: nil
        }
    }

    var staleUpdate: (date: Date, state: Self)? {
        guard case let .loaded(feed) = self else { return nil }
        return (feed.staleAt, .stale(feed.generatedAt))
    }

    var message: String {
        switch self {
        case .missing: "ウィジェットデータがありません"
        case .unreadable: "ウィジェットデータを読み込めません"
        case .incompatible: "ウィジェットデータの形式が対応外です"
        case .stopped: "アプリ停止中"
        case .stale: "情報が古くなっています"
        case .loading: "読み込み中"
        case .loaded: ""
        }
    }

    func at(_ date: Date) -> Self {
        guard case let .loaded(feed) = self else { return self }
        return feed.serverRunning && date <= feed.expiresAt ? self : .stopped(feed.generatedAt)
    }

    static func decode(_ data: Data) throws -> WidgetFeed {
        struct Header: Decodable { let schemaVersion: Int }
        let decoder = JSONDecoder()
        guard try decoder.decode(Header.self, from: data).schemaVersion == 1 else {
            throw Self.incompatible
        }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let value = try container.decode(String.self)
            if let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value) {
                return date
            }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid ISO 8601 date")
        }
        return try decoder.decode(WidgetFeed.self, from: data)
    }

    static func read() -> Self {
        guard let home = realHome() else { return .unreadable }
        let url = URL(fileURLWithPath: home, isDirectory: true)
            .appendingPathComponent("Library/Application Support/jp.toshihm.agents-office/widget-feed.json")
        do {
            return .loaded(try decode(Data(contentsOf: url)))
        } catch Self.incompatible {
            return .incompatible
        } catch CocoaError.fileReadNoSuchFile, CocoaError.fileNoSuchFile {
            return .missing
        } catch {
            return .unreadable
        }
    }

    private static func realHome() -> String? {
        var size = max(sysconf(_SC_GETPW_R_SIZE_MAX), 1024)
        while size <= 1024 * 1024 {
            var record = passwd()
            var result: UnsafeMutablePointer<passwd>?
            var buffer = [CChar](repeating: 0, count: size)
            let (status, home) = buffer.withUnsafeMutableBufferPointer { storage -> (Int32, String?) in
                let status = getpwuid_r(getuid(), &record, storage.baseAddress!, storage.count, &result)
                guard status == 0, result != nil, let directory = record.pw_dir else { return (status, nil) }
                return (status, String(cString: directory))
            }
            if status != ERANGE { return home }
            size *= 2
        }
        return nil
    }
}
