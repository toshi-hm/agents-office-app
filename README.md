# Agents Office (macOS App)

複数の AI エージェント（**Claude Code / Codex / Antigravity (`agy`) / デモシミュレーション**）を、Mac 上の**小さな 3D バーチャルオフィス**で可視化・管理するネイティブデスクトップアプリです。

`~/work/agents-office`（Web / WSL2 版）をベースに、**Tauri v2 + Bun** で macOS ネイティブアプリとして再設計しました（Node.js 不使用）。

---

## 技術選定: なぜ Electron ではなく Tauri v2 + Bun か

詳細は [デスクトップフレームワーク選定記録](docs/architecture/desktop-framework-decision.md) を参照してください。

| 観点 | Tauri v2 + Bun（採用） | Electron |
| --- | --- | --- |
| **Bun 中心の構成** | **Node.js ランタイム完全不使用**（フロントビルド・サーバー・SQLite・プロセス管理すべて Bun + Rust） | 内部に **Node.js を固定同梱**するため「Node.js ではなく Bun で」と構造的に矛盾 |
| **常駐メモリ / 軽量性** | macOS 標準 WKWebView（Metal WebGL2）で約 60〜150 MB 級。常駐ミニオフィスに最適 | Chromium + Node.js 同梱でベースライン 250〜500 MB+ |
| **SQLite / ネイティブ依存** | `bun:sqlite` をゼロビルドで利用可能 | `better-sqlite3` の Electron ABI リビルドが必要 |
| **配布サイズ** | コンパクト（`.app` / `.dmg`） | 約 180〜280 MB |
| **macOS ネイティブ体験** | Overlay タイトルバー、メニューバートレイ、Always-on-Top 小型 Mini Office ウィンドウ、ネイティブ通知 | すべて Chromium/Node ブリッジ経由 |

---

## 主な機能

- **小さな 3D バーチャルオフィス（Kenney CC0 素材）**:
  - 社長席と開発部・note部・YouTube部の 1 フロア箱庭オフィスに、各エージェントが着席・移動・作業中・承認待ち・エラー・外部稼働中として表示されます。
  - 3D キャラクターやデスクをクリックするとカメラ追従＆詳細インスペクターが開きます。
- **2 つのウィンドウモード**:
  - **通常オフィスモード（Full）**: 左（社員・仕事一覧）、中央（3D バーチャルオフィス）、右（エージェント詳細・ライブログ・承認・依頼パネル）の 3 ペイン構成。
  - **小さなオフィスモード（Mini Office / `Cmd+Shift+M`）**: 画面隅に常駐（Always-on-Top）できる小型フローティング 3D 箱庭ウィジェット。
- **macOS ネイティブ統合（Tauri v2 Rust シェル）**:
  - メニューバートレイ（稼働数・承認待ち数・エラー件数のライブタイトル表示、実行枠とタスク件数サマリー・進行中タスク一覧・全エージェント状態のメニュー表示、モード切替、新規依頼）。
  - 承認待ち・完了時の macOS ネイティブ通知。
  - デスクトップ / 通知センターのウィジェット（macOS 14 以降。詳細は「Mac ウィジェット」を参照）。
  - ワークスペースのフォルダ選択ダイアログ、Finder / Terminal で開くショートカット。
  - 起動時にランダムトークンを生成して Bun バックエンドを自動起動・終了時クリーン停止（手動ペアリングコード入力不要）。
- **純 Bun バックエンド（`apps/server`）**:
  - `bun:sqlite`（WAL モード）による永続化と初期組織シード。
  - `Bun.serve` によるローカル REST API + SSE リアルタイム更新。
  - 4 枠同時実行スロット制御（`SlotLedger`）と `Bun.spawn` による `claude` / `codex` / `agy` / `demo` 実行・プロセス停止。
  - macOS ローカルで稼働中の外部 `claude` / `codex` / `agy` プロセス観測。
- **社員への権限**: 依頼を受けた CLI は、コードの編集・テスト・Git の操作を実行できます。`claude` は `--permission-mode auto`、`codex` は `--approve-for-me` で、操作を CLI の自動審査にかけます（全許可は使いません）。`claude` は Web の検索と取得、`codex` は Web 検索も使えます。`agy` は追加の指定なしで実行します。確認した版は Claude Code 2.1.330、codex-cli 0.172.0、agy 1.5.18 です（`--approve-for-me` に対応していない古い codex は起動に失敗します）。
- **キーボードショートカット**: 主な操作をキーで呼び出せます。割り当てはタイトルバーのキーボードのボタン（または `Cmd+/`）から自由に変更でき、この Mac に保存されます。主な既定のキーは次のとおりです。
  - `/`（日本語入力の `・` も可）: 社長に依頼 / `Cmd+N`: 仕事を依頼 / `Cmd+Shift+N`: 社員を追加 / `Cmd+Shift+E`: 定期依頼
  - `Cmd+1` / `Cmd+2`: 社員・仕事の一覧 / `Cmd+F`: 仕事を検索 / `Cmd+]` / `Cmd+[`: 次・前の社員 / `Cmd+Shift+A`: 承認待ち
  - `Cmd+Shift+M`: 小さなオフィス / `Cmd+Shift+P`: 最前面に固定 / `Cmd+Shift+L`: テーマ / `Cmd+R`: 再読み込み / `Cmd+,`: 設定 / `Esc`: 閉じる・選択解除
- **音声入力**: 依頼と追加指示の入力欄にあるマイクのボタンを押して話します。話している間も、聞き取った文字が約1秒ごとに入力欄に入ります。もう一度押すと録音を終え、録音全体をもう一度読み取った結果で確定します（1回2分まで）。送信前に内容を直せます。音声認識は、この Mac で動く Qwen3-ASR 1.7B（Apache-2.0、無料）を使い、音声を外部に送りません。初めて押したときに、アプリの中で認識エンジンとモデル（約2.5 GB）をダウンロードします。ほかに入れるものはありません。
- **アプリの更新**: 新しいバージョンが公開されると、右下に案内が出ます。「アップデート」を押すとダウンロードして入れ替え、自動で再起動します。仕事の実行中は、終わるまで再起動を待ちます。
- **共通の事前プロンプト**: 「設定」で入力した指示を、すべての依頼の前に付けて CLI に渡します。
- **社長を起点にした分担**: 担当を指定しない依頼は社長に届き、社長が部長へ、部長が社員へ割り当てて、結果を確認してまとめます。社長に頼むと、承認を経て社員の追加や設定の変更もできます。
- **社員のプロフィール**: 社員ごとの `AGENTS.md`・`soul/`・`memory/` を実行前に読み込み、実行後に学びを追記します。
- **外部サービス連携**: Gmail、Google カレンダー、Google ドライブ、Supabase、Notion、GitHub、Slack、Linear、note を、各 CLI の MCP 接続を通して社員に使わせます。note は API がないため、ログイン済みの専用ブラウザを Playwright MCP で操作します。「設定」で使わせるサービスを選び、CLI ごとの接続状況を確認できます。詳細は [外部サービス連携](docs/architecture/integrations.md) を参照してください。
- **Mac のファイル操作**: 作業フォルダの外も操作できます。条件と macOS の許可は [Mac 全体のファイル操作](docs/architecture/mac-file-access.md) を参照してください。
- **仕事の検索**: 仕事一覧の検索欄で、題名・依頼文・結果・エラー・担当者名から絞り込めます。空白で区切ると、すべての語を含む仕事だけを表示します。全角と半角、大文字と小文字は区別しません。
- **実行ログの保持とバックアップ**: 「設定」で実行ログの保持日数を変更できます。初期値は 30 日です。データベースは起動時にバックアップします。詳細は [実行ログの保持とデータベースのバックアップ](docs/architecture/data-retention.md) を参照してください。
- **社員の実績**: 社員を選ぶと、完了・失敗・停止の件数、成功率、平均の実行時間、直近7日の完了数を表示します。アーカイブした仕事も数えます。追加指示で再開した仕事は、前回の完了も残したまま数えます。
- **定期依頼**: タイトルバーの「定期依頼」から、曜日と時刻を決めて社員へ同じ依頼を自動で送れます（例: 平日 9:00 に未読メールの確認）。アプリの起動中だけ動き、スリープなどで15分以上遅れた回は飛ばします。「今すぐ依頼」で予定外に送ることもできます。
- **モデルの切り替え**: 利用制限などで使えない場合は、別のモデルで続けます。詳細は [分担の仕組み](docs/architecture/orchestration.md) を参照してください。

---

## ディレクトリ構成

```text
├── docs/architecture/
│   ├── desktop-framework-decision.md  # Tauri v2 vs Electron 比較・採用根拠
│   ├── integrations.md                # 外部サービス連携（MCP）
│   └── api-contract.md                # REST / SSE / Tauri IPC 契約
├── packages/
│   ├── domain/                        # 共有型・4枠 SlotLedger・状態導出ロジック
│   └── office-scene/                  # Three.js / R3F 3D バーチャルオフィス + Kenney CC0 GLB
├── apps/
│   ├── server/                        # 純 Bun バックエンド (bun:sqlite + Bun.serve + Bun.spawn)
│   └── desktop/                       # React 19 + Vite デスクトップ UI + Tauri IPC ブリッジ
├── src-tauri/                         # Tauri v2 macOS ネイティブシェル (Rust)
├── scripts/                           # Bun 開発・Tauri 起動スクリプト (Nix Rust 自動補完)
└── flake.nix                          # Nix devShell (bun + rustc + cargo)
```

---

## 起動方法

### 1. 依存インストール（Bun）

```sh
bun install
```

Bun のバージョンは `package.json` の `packageManager` で固定しており、CI も同じ版を使います。Nix で Bun を更新したら、ここも合わせて更新します。

### 2. Mac ネイティブアプリとして起動（Tauri v2 + Bun）

```sh
bun run tauri:dev
```

> `cargo` / `rustc` が PATH にない場合でも、`scripts/tauri.ts` が Nix 経由で自動提供します。`nix develop` でシェルに入って実行することも可能です。

Tauri アプリの起動時に `AGENTS_OFFICE_DATA_DIR` を指定すると、Bun バックエンドはそのフォルダにデータを保存します。

### バックエンドのログ

アプリが起動した Bun バックエンドの標準エラー出力は、`~/Library/Logs/AgentsOffice/server.log` に追記されます。バックエンドの起動時（自動再起動を含む）に 5 MB を超えていれば、`server.log.1` に移して新しいログを作ります。保存する履歴は1世代です。

### このMacへの配置

```sh
bun run install:mac
```

ビルドして固定の証明書で署名し、`~/Applications` に配置します。ウィジェットも一緒に入ります。入れない場合は `bun run install:mac --no-widgets` を使います。証明書の作り方は [Mac 全体のファイル操作](docs/architecture/mac-file-access.md#macos-の権限) を参照してください。

### 配布と更新

配布するアプリは Apple Silicon の Mac 向けで、Bun を同梱しています。社員を動かす CLI（`claude` / `codex` / `agy`）は、使う人が各自で入れてサインインします。

新しいバージョンを公開する手順:

1. `package.json` の `version` を上げる PR を main にマージする。
2. main のそのコミットにタグ `v<version>` を付けて push する。GitHub Actions がビルドし、持ち主が承認すると署名して GitHub Releases に公開する。
3. このMacでは `bun run update:mac` で公開されたアプリに置き換える。キーチェーンの鍵は使わない。

手順と、持ち主がする準備（証明書とシークレットの登録）は [リリースの署名](docs/architecture/release-signing.md) を参照してください。このMacで署名して公開する `bun run release` も使えます（キーチェーンの確認が2回出るので「許可」を選ぶ）。

どちらの方法でも、ビルド、署名、GitHub Releases への公開までを行います。公開すると、インストール済みのアプリに更新の案内が出ます（起動時と6時間ごとに確認）。更新の配布物は、このMacのキーチェーンにある「Agents Office Updater Key」で署名し、アプリが検証します。**この鍵を失うと、配布済みのアプリを更新できなくなります**。キーチェーンアクセスで内容を表示し、安全な場所に控えておきます。

公証（Apple Developer Program への加入が必要）には未対応のため、ほかの人の Mac で初めて開くと macOS に止められます。Releases の `.app.tar.gz` を展開して「アプリケーション」に移し、一度開いたあと、「システム設定」→「プライバシーとセキュリティ」の「このまま開く」を選びます。2回目以降とアプリ内の更新では、この操作は要りません。

### 3. Mac アプリバンドル（`.app` / `.dmg`）のビルド

```sh
bun run tauri:build
```

### Mac ウィジェット

| ウィジェット | サイズ | 表示内容 |
| --- | --- | --- |
| 稼働概要 | 中 | 実行枠、タスク件数、エージェントの状態 |
| 稼働概要 | 大 | 承認待ち、失敗したタスク、エラー中のエージェント |
| 稼働概要 | 特大 | タスク一覧と稼働状況 |
| タスク一覧 | 小 | 選んだ状態のタスク（完了 / 進行中 / 未完了 / 失敗と停止済み、複数選択可） |
| エージェントの稼働状況 | 小 | 稼働中・停止中の人数と各エージェントの状態 |

ビルドには Xcode が必要です（`/Applications/Xcode.app` 以外にある場合は `DEVELOPER_DIR` を指定します）。XcodeGen は PATH になければ Nix 経由で実行します。

```sh
bun run tauri:build:widgets
```

生成された `src-tauri/target/release/bundle/macos/Agents Office.app` にウィジェットが組み込まれます。ad-hoc 署名はローカル利用向けです。このMacで使う場合は、固定の証明書で署名する `bun run install:mac` か、GitHub Actions で同じ証明書で署名したリリースを入れる `bun run update:mac` を使います。公証には未対応です。`.dmg` と `tauri:dev` にはウィジェットは含まれません。

データはアプリの Bun バックエンドが `~/Library/Application Support/jp.toshihm.agents-office/widget-feed.json` に書き出します（プロンプト、作業フォルダ、ログ、エラー詳細は含みません）。`bun run dev` や `bun run dev:server` で単独起動したサーバーのデータはウィジェットに反映されません。ウィジェットの更新時期は macOS が調整するため、表示が遅れることがあります。

ウィジェットはアプリの起動中だけ更新されます。ウィンドウを閉じてもアプリはメニューバーに残ります。終了するには、メニューバーの「Agents Office を終了」か ⌘Q を使います。メニューバーの「ログイン時に起動」をオンにすると、ログイン時にウィンドウを開かずに起動します。

### 4. ブラウザプレビュー（フロント＋Bun サーバーのみ）

```sh
bun run dev
```

### 5. テスト・型チェック・Lint / 整形

```sh
bun test
bun run typecheck
bun run lint
bun run fmt:check
```

コードを整形するときは `bun run fmt` を実行します。lint と整形の設定はリポジトリ直下の `vite.config.ts`（Vite+）で管理しています。
