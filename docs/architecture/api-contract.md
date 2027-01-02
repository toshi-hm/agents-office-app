# Agents Office Mac App API & IPC Contract

共有型はすべて `@agents-office-app/domain` (`packages/domain/src/types.ts`) を正本とする。

## 1. Bun Backend HTTP + SSE API (`apps/server`)

- Base URL: `http://127.0.0.1:<port>` (default `4318`, or `AGENTS_OFFICE_PORT=0` for ephemeral port)
- Auth: `Authorization: Bearer <token>` (or `?token=<token>` for `EventSource` on `/api/events`)
- Startup stdout handshake (JSON line):
  `{"type":"ready","port":4318,"baseUrl":"http://127.0.0.1:4318","pid":12345}`
  or, when another copy already uses the same data folder, `{"type":"fatal","message":"…"}` and exit code 1. The copy in use holds `office.lock` in the data folder; the OS releases it when the process ends (#274)
- Widget reload (stdout, after the handshake): `{"type":"widget-reload"}` when the data in `widget-feed.json` changed; the Tauri host asks WidgetKit to redraw (shape: `WidgetFeed` in `packages/domain`)
- CORS: allow `http://localhost:*`, `http://127.0.0.1:*`, `tauri://localhost`, `http://tauri.localhost`

スナップショットの `executions[]` には実行ごとの `inputTokens`、`outputTokens`、`costUsd`（各 `number | null`）と、CLI のセッション識別子 `sessionId`（`string | null`）を含める。Claude の `result` と Codex の `turn.completed` から入力と出力を記録する。Claude の入力は `usage.input_tokens`、`usage.cache_creation_input_tokens`、`usage.cache_read_input_tokens` の合計。Codex の入力はキャッシュ分を含む `usage.input_tokens` をそのまま使う。出力はともに `usage.output_tokens`。費用は Claude の `total_cost_usd`（米ドル）のみ。`sessionId` は Claude の `session_id`、Codex の `thread.started.thread_id`、Antigravity の `conversation_id` / `session_id` を受信時点で保存する。既存の実行や未取得の項目は `null` とし、実測値の 0 と区別する。 スナップショットの `costBudget` にはサーバーの現地時刻基準で集計した当日合計（`todayUsage`、`todayPartial`）、当月既知費用（`monthlyCostUsd`）、および `settings.costLimits`（1 日・月・社員別上限）を超えたときの一時停止理由（`officeReason`、`blockedAgents`）を含める。


スナップショットの `git`（`GitVersionStatus`、古いサーバーでは省略）には、サーバー起動時に `git --version` で確認した結果 `{ version: string | null, requiredVersion: string, supported: boolean }` を含める。`supported` が `false` の場合、設定画面に更新またはインストールの案内を表示する。

「内容を変えて依頼」は、完了・失敗・停止した親のない依頼を新規フォームに読み込むクライアント操作。アーカイブ済み・担当退職済みでも利用できる。送信時だけ既存の `POST /api/tasks` を呼び、元の依頼は更新しない。題名・依頼文・担当・provider/model/effort・projectId・workspacePath を引き継ぐ。自動生成された題名は空欄に戻す。担当変更時は workspacePath を維持し、provider/model/effort は新しい担当の既定値に合わせる。リレー・予約日時は引き継がない。担当・プロジェクトの存在とモデルの選択肢を確認し、無効なら送信を止めて選び直す。添付一覧は末尾の定型一覧のすべての項目が絶対パスの場合だけフォームの添付に分け、送信時に一度だけ付け直す（ファイルはコピーしない）。引き継いだ添付があれば元ファイルの確認を促す。通常フォームで担当未選択の場合には、再選択を求めるエラーを表示しない。

worktree を使う `POST /api/tasks` は、プロジェクトの先頭フォルダを実際の worktree に差し替えて `workspacePath` に保存し、作成した worktree の `target` 一覧をスナップショットの `Task.worktreeTargets` に返す。元のリポジトリの `top` と worktree の `target` の組も `Task.worktreeSources` として返す（旧サーバーでは省略）。「内容を変えて依頼」は worktree のある依頼の `workspacePath` を空にし、`projectId` だけを引き継ぐ。旧形式の `/.agents-office/worktrees/` を含む作業フォルダも `taskWorktreeTarget` で判定して空にする。添付が `target` 配下なら `top` の同じ相対パスへ戻し、元の場所が不明な worktree 添付は外して画面に表示する。削除済み worktree のパスを新規依頼の作業フォルダや添付に再使用しない。

### Endpoints

`scripts/ci/docs-drift.test.ts` compares this table with the `HTTP_ROUTES` dispatch table in
`handle-request.ts`. Update both when adding or removing an endpoint. Generic CORS `OPTIONS`
handling is not an endpoint. The check runs with `bun test scripts/ci` in the Docs & CI rules job,
including changes to either implementation file and docs-only changes.

サーバーは再起動時の `server_restarted` などの内部コードを実行の失敗理由として保持する。
会話と日報は `packages/domain` の `describeFailure` を通し、日本語の理由と再依頼の案内を表示する。
旧サーバーが保存した CLI の起動失敗・異常終了の定型文も表示時に変換する。
新しい CLI の起動・終了メッセージと API の固定エラー文は、サーバーが日本語で返す。
CLI 自身の出力や未知の診断文は翻訳せず、調査用のログに残す。

| Method | Path | Auth | Request / Query | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | No | - | `200 { ok: true, version: string, pid: number }` (`version` is the root `package.json` version) |
| `GET` | `/api/snapshot` | Yes | - | `200 OfficeSnapshot` |
| `GET` | `/api/events` | Yes (Header or `?token=`) | - | `200 text/event-stream` (`OfficeSseEvent` JSON) |
| `POST` | `/api/agents` | Yes | `CreateAgentInput` | `201 { agent: Agent }` |
| `PATCH` | `/api/agents/:id` | Yes | `UpdateAgentInput` | `200 { agent: Agent }` |
| `DELETE` | `/api/agents/:id` | Yes | - | `200 { ok: true }` / `409` if busy |
| `GET` | `/api/agents/:id/avatar` | Yes | - | `200` image bytes / `404` if none |
| `POST` | `/api/agents/:id/avatar` | Yes | PNG, JPEG or WebP bytes (≤ 512 KiB) | `200 { agent: Agent }` / `413` / `415` |
| `DELETE` | `/api/agents/:id/avatar` | Yes | - | `200 { agent: Agent }` |
| `PATCH` | `/api/settings` | Yes | `UpdateSettingsInput` (`commonPrompt` up to 20,000 characters, `macFileAccess`, `integrations`, `logRetentionDays`, `planApproval`, `costLimits`, `autoDeleteMergedWorktree`) | `200 { settings: OfficeSettings }` |
| `GET` | `/api/integrations` | Yes | - | `200 { report: IntegrationReport \| null }` (the last check; `null` before the first) |
| `POST` | `/api/integrations/check` | Yes | - | `200 { report: IntegrationReport }` (asks each CLI for its MCP servers; up to a minute) |
| `GET` | `/api/system/file-access` | Yes | - | `200 { areas: FileAccessArea[] }` (macOS may ask the user first) |
| `GET` | `/api/voice` | Yes | - | `200 { voice: VoiceStatus }` (whether speech recognition is downloaded) |
| `POST` | `/api/voice` | Yes | - | `200 { voice: VoiceStatus }` (starts or continues the download, about 2.5 GB) |
| `DELETE` | `/api/voice` | Yes | - | `200 { voice: VoiceStatus }` (stops the download, keeping what arrived) |
| `POST` | `/api/voice/transcribe` | Yes | WAV bytes (≤ 4 MiB) | `200 { text: string }` (empty when nothing was said) / `502` / `503` if speech recognition is not downloaded or does not start / `504` |
| `POST` | `/api/attachments` | Yes | `?name=<file name>`, file bytes (≤ 20 MiB) | `200 { path: string }` (kept in `attachments/` beside the database) / `413` |
| `POST` | `/api/tasks` | Yes | `CreateTaskInput` (`relay`: up to 5 `{ agentId, prompt }` to request in order after a success) | `201 { task: Task }` |
| `POST` | `/api/tasks/:id/archive` | Yes | - | `200 { task: Task }` (finished tasks) |
| `POST` | `/api/tasks/:id/restore` | Yes | - | `200 { task: Task }` |
| `POST` | `/api/tasks/:id/instruct` | Yes | `{ prompt: string }` | `200 { task: Task }` (same task ID) |
| `POST` | `/api/tasks/:id/stop` | Yes | - | `200 { task: Task }` |
| `POST` | `/api/tasks/:id/resume` | Yes | - | `200 { task: Task }` (same task ID) / `404` if missing / `409` if ineligible |
| `POST` | `/api/tasks/:id/retry` | Yes | - | `201 { task: Task }` / `404` if the original is missing / `409` if ineligible |
| `GET` | `/api/tasks/:id/logs` | Yes | `?limit=200` | `200 { logs: ExecutionLog[] }` |
| `GET` | `/api/tasks/:id/changes` | Yes | - | `200 ChangeSummary[]` (one per worktree; one that cannot be read carries `error` instead of hiding the others; merged worktrees include `canCleanup` only when the tree still matches the merged commit with no unmerged commits) / `409` unless the task succeeded |
| `POST` | `/api/tasks/:id/changes` | Yes | `ChangeAction` `{ action: "open" \| "diff" \| "preview" \| "merge" \| "discard" \| "cleanup", branch, version, file?, discardIgnored? }` | `200 ChangeSummary[]` (the acted-on worktree; `preview` adds the bounded inline diff described below; `cleanup` removes a merged worktree and its `agents-office/*` branch after re-verifying it matches the merged commit) / `404` if the worktree is missing / `409` unless the task succeeded, while another task uses the worktree, or while another change is in progress |
| `GET` | `/api/agents/:id/logs` | Yes | `?limit=200` | `200 { logs: ExecutionLog[] }` |
| `POST` | `/api/approvals/:id/decide` | Yes | `DecideApprovalInput` (`decision`, and optional `delegations` when allowing `delegation.plan`) | `200 { approval: ApprovalRequest }` |
| `GET` | `/api/templates` | Yes | - | `200 { templates: PromptTemplate[] }` (each template includes `relay: RelayStep[]`; steps whose agent was deleted are omitted) |
| `POST` | `/api/templates` | Yes | `{ name: string, prompt: string, agentId?: string \| null, relay?: RelayStep[] }` (`relay`: up to 5 `{ agentId, prompt }` steps; `{{...}}` placeholders are allowed in step prompts) | `201 { template: PromptTemplate }` |
| `PATCH` | `/api/templates/:id` | Yes | Same as POST (omitting `agentId` clears the default; omitting `relay` clears relay steps) | `200 { template: PromptTemplate }` |
| `DELETE` | `/api/templates/:id` | Yes | - | `200 { ok: true }` |
| `POST` | `/api/schedules` | Yes | `CreateScheduleInput` (`time`: `HH:MM`, `weekdays`: 0 = Sunday … 6) or `CreateReservationInput`; both take an optional `projectId` | `201 { schedule: TaskSchedule }` / `404` if the agent or project is missing |
| `PATCH` | `/api/schedules/:id` | Yes | `UpdateScheduleInput` (`projectId: null` clears the project) | `200 { schedule: TaskSchedule }` / `404` if the schedule, agent or project is missing |
| `DELETE` | `/api/schedules/:id` | Yes | - | `200 { ok: true }` |
| `POST` | `/api/schedules/:id/run` | Yes | - | `201 { task: Task }` (sends the request now; a project's worktrees are made first, which can take minutes) / `404` if the agent or project is gone / `400` if a project folder is missing / `409` if over cost budget, already being sent, cancelled meanwhile, or a worktree could not be made. A failed send leaves its reason in `TaskSchedule.lastError` |
| `POST` | `/api/projects` | Yes | `CreateProjectInput` (absolute folder paths, may be empty) | `201 { project: Project }` / `400` if a folder is missing |
| `PATCH` | `/api/projects/:id` | Yes | `UpdateProjectInput` | `200 { project: Project }` |
| `DELETE` | `/api/projects/:id` | Yes | - | `200 { ok: true }` |
| `GET` | `/api/projects/:id/worktrees` | Yes | - | `200 { worktrees: ProjectWorktree[] }` (git is queried asynchronously) |
| `POST` | `/api/projects/:id/worktrees` | Yes | `{ action: "open", target, app: "finder" \| "editor" }` or `{ action: "pr", target, title?, body?, draft? }` or `{ action: "cleanup", olderThanDays? }` (default 7) | `200 { ok: true }` / `200 WorktreePrResult` / `200 WorktreeBulkCleanupResult` (merged worktrees untouched for at least `olderThanDays` days that still match their merged commit; per-target failures are in `skipped`, not fatal) / `404` / `409` |
| `DELETE` | `/api/projects/:id/worktrees` | Yes | `?target=<path>` (or JSON `{ target }`), `&force=1` | `200 { ok: true }` / `404` / `409` if in use or busy, or without `force=1` when the worktree has uncommitted changes or unmerged commits, or, for a worktree whose original branch is unknown, commits that no other branch, remote or tag contains. `force=1` deletes them for good. When another branch is checked out in the worktree, that branch stays, and so does the `agents-office/*` branch if it alone holds commits |
| `POST` | `/api/demo/scenario` | Yes | `{ kind?: "kickoff" \| "approval" \| "stop_all" }` | `200 { ok: true, startedTaskIds: string[] }` |

`preview` は `diff` と同じ worktree・branch・version の検証を通し、前回のマージ
（なければ作成時の base）と現在のスナップショットを比較します。古い version は `409` です。
返す `ChangeSummary` の `preview` は `{ files: [{ file, patch, binary, truncated, undecodable }], truncated }`
です。最大 100 ファイル、`patch` は UTF-8 で 1 ファイル 32 KiB・合計 256 KiB まで返し、文字の途中では切りません。
合計を使い切った後のファイルも `patch: "", truncated: true` で名前を返します。
ファイル単位の `truncated` は本文の省略、全体の `truncated` は本文またはファイルの省略を示します。
バイナリは `binary: true, patch: ""` です。UTF-8 として読めないバイトを含む差分は `undecodable: true` で、
`patch` の該当箇所は置換文字になります。ファイル名を literal pathspec として渡し、
`--no-ext-diff --no-textconv --no-color --no-renames` で取得します。既存の `diff` は外部エディタを開きます。
`preview` は取得時の version にだけ対応する表示用データで、ほかの操作や GET には付けません。
クライアントは再取得・取得失敗・version 更新時と、マージ・破棄の開始時に古い表示を消します。
`open` と `diff` は、version が同じなら表示を残します。

Tasks handed over by another task carry `parentTaskId` (clients cannot set it). A task in status
`delegated` waits for those subtasks and holds no slot; stopping it stops them. Agents carry
`profilePath`. See [orchestration.md](orchestration.md).

`Task.relay` in snapshots includes `steps`, `nextTaskId`, and optional `rejected: true` when a
delegation plan or office change was refused. The task still finishes as `succeeded`, but its
unstarted relay stays paused across restarts. A later successful completion after a follow-up
instruction clears `rejected` and starts the next request once. A refusal in a subtask does not
pause its parent's relay, and an already-started relay keeps its history.

Projects (`OfficeSnapshot.projects`) group folders. Saving one checks each folder and records
whether it is in a git repository (`git`) with a GitHub remote (`github`). A task created with
`projectId` works in the project's first folder and passes the others to the CLI with `--add-dir`,
so changes inside them need no approval. With `useWorktree`, every git folder is replaced by a new
worktree under `~/.agents-office/worktrees` on branch `agents-office/<repo>-<id>`; it is not removed
afterwards and can be inspected, opened in Finder or an editor, pushed to create a GitHub PR, or
deleted (when unused) via `/api/projects/:id/worktrees`. Tasks with worktrees include `worktreeTargets`
in snapshots so the UI can jump directly to their worktree. A project without folders keeps the agent's
workspace and lets agy work outside it. Subtasks and retries keep the same folders.

Attached paths inside a repository are redirected to its task worktree only when the original
path has no changes reported by Git and the target exists. A file must also be the version the
worktree started from, last merged, or has committed; one committed to the original branch since then
keeps its original path. Uncommitted or untracked attachments, missing worktree files, and files whose Git status cannot be checked keep their original paths,
so the agent can read the attached content. These fallback paths refer to the original checkout;
edits to them affect that checkout.

`ProjectWorktree` includes the optional DB `resolved` and `mergedCommit` fields. For a resolved
merge with a recorded commit, `dirty` compares the current working tree (including untracked
files, but not ignored ones) with that commit's tree using a temporary index, leaving the real index and HEAD
unchanged. Equal trees are shown as merged and can be deleted without a loss warning when no
unmerged commits remain.
A follow-up instruction reopens a merged worktree: afterwards only changes since the last merge are
listed, and a worktree the follow-up left unchanged is still reported as merged (#220).
A merge that the original branch no longer holds (e.g. after `git reset --hard`) makes the worktree
unmerged again, and it can be merged once more (#273). A rebased merge still counts when the branch
holds the same changes, which needs git 2.38 or later.
Later edits, missing merge objects, or a failed comparison remain unsafe to delete without force.
PR creation still requires commits ahead of the original branch; an already merged snapshot is not
reported as an uncommitted-change blocker.

When `ahead` is `null` (the original branch is unknown or missing), `ProjectWorktree` includes
`unreachable: number | null` — the number of commits on the worktree's dedicated branch that no
other local branch, remote-tracking branch, or tag contains (`0` when the branch is not an
`agents-office/` branch, `null` if git cannot determine it). When `unreachable` is `0` and `dirty`
is `false`, the UI omits the loss warning and deletes without `force=1`; when `unreachable` is
greater than `0` or `null`, deletion warns and requires `force=1`.

Merged worktrees are cleaned up only after re-verifying that the current branch, repository, and
working tree (including untracked files) still match the recorded `mergedCommit` with
zero commits ahead of the original branch. Untracked files that Git ignores (`node_modules/`, `.env`)
are not part of the merge, so they are listed in `ignored` (on `ChangeSummary` and `ProjectWorktree`,
a wholly ignored folder as one entry) instead of counting as uncommitted changes: automatic and bulk
cleanup skip such a worktree, `cleanup` and `discard` need `discardIgnored: true` with a `version` that
covers the listed entries, and `DELETE` needs `force=1`. A merged `ChangeSummary` carries `canCleanup` (and a fresh `version`) only in that
state, so the UI offers one-click `cleanup`; when `settings.autoDeleteMergedWorktree` is on, a
successful `merge` deletes the worktree and its `agents-office/*` branch immediately if it is safe
(a failed auto-delete leaves the merge and the one-click option intact). `ProjectWorktree` carries
`lastActivityAt` (newest of linked task updates, HEAD commit time, and any file mtime under the
worktree, excluding `.git`) so the project screen can list
merged worktrees untouched for N days and delete them in bulk via `{ action: "cleanup" }`; in-use,
dirty, other-project, or otherwise unverified worktrees are never bulk-deleted.

A change card lists what merging would add: it starts from what is staged as well as the files (so
`git rm --cached` and `git add -f` count), and once the agent has merged a newer original branch,
changes from there are left out.

Git stores only a pointer to a repository nested in a worktree. `merge` returns `409` while the
changes add one that is not registered in `.gitmodules`. A nested repository or checked-out
submodule with uncommitted or ignored files, or with commits or stashes on none of its remotes,
makes the worktree unsafe to clean up and counts as `dirty` in `ProjectWorktree`. When nothing
would be lost, a worktree with checked-out submodules is deleted like any other.

Retry creates a task with a new ID and copies the original title, prompt, kind, assignee, project and
workspace path. The original task stays unchanged. Only root tasks in `failed` or `cancelled`
status can be retried. The endpoint returns `409` for a subtask, any other status, a deleted assignee,
or a deleted worktree (with a message advising the user to create a new request).

Resume (`POST /api/tasks/:id/resume`) reopens the same failed or cancelled root task in place
(archived tasks return `409`). When a prior execution on the same provider, model, and workspace
recorded a CLI `sessionId`, the runner continues that CLI session (`claude --resume`,
`codex exec ... resume --`, or `agy --resume`); if no `sessionId` is available or resuming fails,
it falls back to a fresh CLI run with the saved task context.

For a one-time request, post `title`, `prompt` (up to 4,000 characters), `agentId` and a future
`runAt` (ISO 8601 timestamp). Optional task fields are `kind`, `provider`, `model`, `effort`,
`workspacePath` and `relay`. Reservations appear in `OfficeSnapshot.schedules` with a UTC `runAt`, empty
`time` and `weekdays`, and the optional fields in `settings`. Weekly schedules have null `runAt`
and `settings`. DELETE cancels a reservation and PATCH returns 400. Sending automatically or via
`/run` removes it in the same transaction that creates the task. If the time passed before startup
or more than 15 minutes ago, `lastScheduledAt` marks it as waiting for explicit send or cancellation.

Weekly schedules (`OfficeSnapshot.schedules`) send their request to the agent at the given local time on the
chosen days, checked every 20 seconds while the backend runs. A time missed by more than 15 minutes
(the Mac was asleep, the app closed or the cost budget used up) is skipped, and a time that passed
before the schedule was last saved never counts. `missedAt` holds the latest skipped time and
`missedNoticedAt` when the backend noticed it; both stay after a later run, so a skipped time still
needs the user only while `lastRunAt` is earlier or `lastTaskId` is null.

## 2. Tauri v2 IPC Commands (`src-tauri` <-> `apps/desktop`)

| Command | Payload | Return |
| --- | --- | --- |
| `get_backend_config` | `{}` | `{ baseUrl: string, token: string, platform: "macos" }` |
| `set_window_mode` | `{ mode: "full" \| "mini" }` | `{ mode: "full" \| "mini" }` |
| `set_always_on_top` | `{ enabled: boolean }` | `{ enabled: boolean }` |
| `send_native_notification` | `{ title: string, body: string }` | `void` |
| `open_path_in_finder` | `{ path: string }` | `void` |
| `open_path_in_terminal` | `{ path: string }` | `void` |
| `open_pull_request` | `{ url: string }` | `void`（既定のブラウザで開く。`https://` のアドレスだけ） |
| `pick_workspace_directory` | `{ defaultPath?: string }` | `string \| null` |
| `pick_attachment_files` | `{}` | `string[]`（キャンセルで空） |
| `update_tray_state` | `{ state: TrayState }` | `void` |
| `check_for_update` | `{}` | `string \| null`（更新できるバージョン） |
| `install_update` | `{}` | `void`（ダウンロードして入れ替える。次の起動から新しくなる） |
| `restart_app` | `{}` | `void` |
| `set_menu_shortcuts` | `{ shortcuts: Record<ShortcutCommand, string \| null> }` | `void`（アプリのメニューに出すキー。`Cmd+Shift+M` の形。出せないキーは表示しない） |

`get_backend_config` は、起動完了を通知した最新のバックエンドの接続情報を返します。再起動待ちなどで接続先がない間は、コマンドがエラーを返します。

#### `TrayState` Payload

- `{ status: "loading" }`（起動直後・初回スナップショット未取得時）
- `{ status: "reconnecting" }` / `{ status: "offline" }`（サーバー未接続時）
- `{ status: "ready", summary, activeTasks, hiddenActiveTaskCount, agents }`
  - `summary`: `{ slotsUsed, slotsTotal, runningCount, pendingApprovals, errorCount, runningTasks, queuedTasks, waitingApprovalTasks }`
  - `activeTasks`: 最大 5 件の `{ agentName, title, statusLabel }`（`waiting_approval` 優先ののち `running`）
  - `hiddenActiveTaskCount`: 表示上限を超えた進行中タスクの件数
  - `agents`: 全員の `{ displayName, activityLabel }`（`ACTIVITY_LABELS` の文字列）

### Tauri Events (Rust -> WebView)
- `office:window-mode-changed`: payload `"full" | "mini"`
- `office:window-hidden`: payload なし（閉じるボタンでウィンドウを隠したとき。録音を止める）
- `office:update-progress`: payload `number`（更新のダウンロードの進み具合、％）
- `office:menu-command`: payload `ShortcutCommand`（アプリのメニューかメニューバーのアイコンで選んだ操作。キーボードショートカットと同じように実行する）
- `tauri://drag-drop`: payload `{ paths: string[], position: { x, y } }`（Tauri 標準。Finder からのファイルのドロップ。位置は物理ピクセル）
