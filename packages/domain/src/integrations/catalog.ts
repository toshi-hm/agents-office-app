import type { IntegrationId } from '../types/integrations.ts';

export type IntegrationSetup = Readonly<{
  /** Where the user connects it for Claude Code, when claude.ai offers a connector. */
  claudeConnector?: string;
  /** Commands the user runs once; each CLI keeps its own sign-in. */
  commands: readonly string[];
  note?: string;
}>;

export type IntegrationDefinition = Readonly<{
  id: IntegrationId;
  label: string;
  /** What the agents can do with it, shown to the user and to the agents. */
  purpose: string;
  /** Hosts of MCP servers that provide it. */
  hosts: readonly string[];
  /** A server name matching this also counts, for servers run locally. */
  namePattern: RegExp;
  /** The server name of its claude.ai connector, switched off even before any check. */
  claudeConnectorName?: string;
  /** Also reachable through a signed-in command line tool on every CLI's shell. */
  shellTool?: 'gh';
  /**
   * The name its setup commands register. claude is told to refuse that name too, so a server
   * added after the last check never runs while the service is off.
   */
  serverName?: string;
  /** Extra rules told to the agents that may use it. */
  rules?: readonly string[];
  setup: IntegrationSetup;
}>;

const CONNECTORS = 'https://claude.ai/settings/connectors';
const GOOGLE_NOTE =
  'Codex と Antigravity から Google の公式サーバーへ接続する方法は、まだ用意していません。';

/**
 * note has no public API, so the agents drive a browser through Playwright MCP. Its profile keeps
 * the sign-in the user makes once; the default of the nix package is a fresh profile every run.
 *
 * Users sign in from a dedicated Chrome profile. The manual launch uses the same keychain and
 * password-store options as Playwright so that Chrome can read the saved cookies in both modes.
 * Keep Chrome headed: note rejected the draft-creation preflight in headless Chrome.
 */
const NOTE_BROWSER_PROFILE = '"$HOME/Library/Application Support/AgentsOffice/note-browser"';
const CHROME = '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"';
// An hour without a tool call before the browser closes, so a pause for approval before saving
// does not lose an edit. Agents close it themselves once the draft is saved and checked.
const NOTE_SERVER = `-- playwright-mcp --browser chrome --idle-timeout 3600000`;

const remote = (name: string, url: string): readonly string[] => [
  `claude mcp add --scope user --transport http ${name} ${url}`,
  `codex mcp add ${name} --url ${url} && codex mcp login ${name}`,
];

/** The services the office knows how to find and hand to its agents. */
export const INTEGRATIONS: readonly IntegrationDefinition[] = [
  {
    id: 'gmail',
    claudeConnectorName: 'claude.ai Gmail',
    label: 'Gmail',
    purpose: 'メールの検索・閲覧・下書き・送信',
    hosts: ['gmailmcp.googleapis.com'],
    namePattern: /gmail/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'googleCalendar',
    claudeConnectorName: 'claude.ai Google Calendar',
    label: 'Google カレンダー',
    purpose: '予定の確認・作成・変更、空き時間の検索',
    hosts: ['calendarmcp.googleapis.com'],
    namePattern: /calendar/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'googleDrive',
    claudeConnectorName: 'claude.ai Google Drive',
    label: 'Google ドライブ',
    purpose: 'ファイルの検索・閲覧・作成',
    hosts: ['drivemcp.googleapis.com'],
    namePattern: /google.?drive/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'supabase',
    claudeConnectorName: 'claude.ai Supabase',
    label: 'Supabase',
    purpose: 'プロジェクト・テーブル・SQL・ログ・Edge Functions',
    hosts: ['mcp.supabase.com'],
    namePattern: /supabase/i,
    setup: {
      claudeConnector: CONNECTORS,
      commands: remote('supabase', 'https://mcp.supabase.com/mcp'),
    },
  },
  {
    id: 'notion',
    claudeConnectorName: 'claude.ai Notion',
    label: 'Notion',
    purpose: 'ページとデータベースの検索・閲覧・編集',
    hosts: ['mcp.notion.com'],
    namePattern: /notion/i,
    setup: {
      claudeConnector: CONNECTORS,
      commands: remote('notion', 'https://mcp.notion.com/mcp'),
    },
  },
  {
    id: 'github',
    claudeConnectorName: 'claude.ai GitHub',
    label: 'GitHub',
    purpose: 'リポジトリ・Issue・Pull Request・Actions',
    hosts: ['api.githubcopilot.com'],
    namePattern: /github/i,
    shellTool: 'gh',
    setup: {
      commands: ['gh auth login'],
      note: 'gh コマンドでサインインすると、3つの CLI すべてがシェルから使えます。',
    },
  },
  {
    id: 'slack',
    claudeConnectorName: 'claude.ai Slack',
    label: 'Slack',
    purpose: 'メッセージとチャンネルの検索・閲覧・投稿',
    hosts: ['mcp.slack.com'],
    namePattern: /slack/i,
    setup: {
      claudeConnector: CONNECTORS,
      commands: [],
      note: 'Slack の公式サーバーは事前に登録したアプリからだけ接続できるため、claude.ai のコネクタを使います。',
    },
  },
  {
    id: 'linear',
    claudeConnectorName: 'claude.ai Linear',
    label: 'Linear',
    purpose: 'Issue・プロジェクト・サイクルの確認と更新',
    hosts: ['mcp.linear.app'],
    namePattern: /linear/i,
    setup: {
      claudeConnector: CONNECTORS,
      commands: remote('linear', 'https://mcp.linear.app/mcp'),
    },
  },
  {
    id: 'note',
    label: 'note',
    purpose: 'ログイン済みの専用ブラウザで、note.com の記事を下書き・編集・公開する',
    hosts: [],
    namePattern: /^note$/i,
    serverName: 'note',
    rules: [
      'note.com はブラウザ操作のツール（サーバー名 note）で扱う。記事は editor.note.com で書き、既定は「下書き保存」にする',
      'ログイン画面が出たら、ID やパスワードを入力せずに、ログインが必要だと報告する',
      'note.com 以外のサイトで、ログインが必要な操作をしない。Google などのアカウントのページを開かない',
      '専用ブラウザは同時に1つの仕事しか使えない。使用中で開けないときは、少し待って再試行し、それでも開けなければ報告する',
      '本文はキーボードでカーソルを動かすと意図しない位置に入ることがある。保存したら新しいタブで編集画面を開き直し、タイトルと本文が意図どおりか確かめてから報告する',
      '保存したあとにページを移ると「変更が保存されていない」確認が出ることがある。そのときは移動をやめ、新しいタブで内容を確かめる',
      '依頼で保存してよいとされている編集は、承認待ちなどで手を止める前に下書き保存しておく。保存の前に確認を求められている編集は note に書き込まず、変更案として報告で示す（既存の下書きも上書きしない）',
      '仕事を終えたらブラウザを閉じ（browser_close）、ほかの仕事が使えるようにする',
    ],
    setup: {
      commands: [
        `${CHROME} --user-data-dir=${NOTE_BROWSER_PROFILE} --use-mock-keychain --password-store=basic --no-first-run --no-default-browser-check https://note.com/login`,
        `claude mcp add --scope user note -e PLAYWRIGHT_MCP_USER_DATA_DIR=${NOTE_BROWSER_PROFILE} ${NOTE_SERVER}`,
        `codex mcp add note --env PLAYWRIGHT_MCP_USER_DATA_DIR=${NOTE_BROWSER_PROFILE} ${NOTE_SERVER}`,
      ],
      note:
        'note には公開の API がないため、社員は専用ブラウザを操作します。このブラウザは note.com 以外のサイトも開けるので、オンにすると一般的なブラウザ操作も許可することになります。' +
        '先に Google Chrome を入れ、nixpkgs の playwright-mcp を PATH に置きます（例: home-manager の home.packages に追加）。' +
        '1行目で開く専用の Chrome で、note のメールアドレスとパスワードを使ってログインします。Chrome を終了（⌘Q）してから使います。ログインが切れたら1行目をやり直します。' +
        'ログインのとき、Chrome のパスワード保存は「使用しない」を選びます。' +
        'このプロファイルで他のサービスにログインすると、社員もそのログイン状態を使えます。Google などの外部アカウントでのログインは避けてください。すでに使った場合は、専用 Chrome の設定で該当サービスのサイトデータと保存済みのパスワード（設定 › パスワードマネージャー）を削除してから連携を有効にします。' +
        '以前の手順で登録した note サーバーは、claude mcp remove --scope user note と codex mcp remove note で消してから登録し直します。' +
        '社員が note を操作すると Chrome のウィンドウが開きます。操作の途中で閉じないでください。ログイン用の Chrome を開いている間は、社員は同じプロファイルを使えません。',
    },
  },
];

export const findIntegration = (id: IntegrationId): IntegrationDefinition =>
  INTEGRATIONS.find((entry) => entry.id === id)!;
