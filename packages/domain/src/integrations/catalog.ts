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
  /** Also reachable through a signed-in command line tool on every CLI's shell. */
  shellTool?: 'gh';
  setup: IntegrationSetup;
}>;

const CONNECTORS = 'https://claude.ai/settings/connectors';
const GOOGLE_NOTE = 'Codex と Antigravity から Google の公式サーバーへ接続する方法は、まだ用意していません。';

const remote = (name: string, url: string): readonly string[] => [
  `claude mcp add --scope user --transport http ${name} ${url}`,
  `codex mcp add ${name} --url ${url} && codex mcp login ${name}`,
];

/** The services the office knows how to find and hand to its agents. */
export const INTEGRATIONS: readonly IntegrationDefinition[] = [
  {
    id: 'gmail', label: 'Gmail', purpose: 'メールの検索・閲覧・下書き・送信',
    hosts: ['gmailmcp.googleapis.com'], namePattern: /gmail/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'googleCalendar', label: 'Google カレンダー', purpose: '予定の確認・作成・変更、空き時間の検索',
    hosts: ['calendarmcp.googleapis.com'], namePattern: /calendar/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'googleDrive', label: 'Google ドライブ', purpose: 'ファイルの検索・閲覧・作成',
    hosts: ['drivemcp.googleapis.com'], namePattern: /google.?drive/i,
    setup: { claudeConnector: CONNECTORS, commands: [], note: GOOGLE_NOTE },
  },
  {
    id: 'supabase', label: 'Supabase', purpose: 'プロジェクト・テーブル・SQL・ログ・Edge Functions',
    hosts: ['mcp.supabase.com'], namePattern: /supabase/i,
    setup: { claudeConnector: CONNECTORS, commands: remote('supabase', 'https://mcp.supabase.com/mcp') },
  },
  {
    id: 'notion', label: 'Notion', purpose: 'ページとデータベースの検索・閲覧・編集',
    hosts: ['mcp.notion.com'], namePattern: /notion/i,
    setup: { claudeConnector: CONNECTORS, commands: remote('notion', 'https://mcp.notion.com/mcp') },
  },
  {
    id: 'github', label: 'GitHub', purpose: 'リポジトリ・Issue・Pull Request・Actions',
    hosts: ['api.githubcopilot.com'], namePattern: /github/i, shellTool: 'gh',
    setup: {
      commands: ['gh auth login'],
      note: 'gh コマンドでサインインすると、3つの CLI すべてがシェルから使えます。',
    },
  },
  {
    id: 'slack', label: 'Slack', purpose: 'メッセージとチャンネルの検索・閲覧・投稿',
    hosts: ['mcp.slack.com'], namePattern: /slack/i,
    setup: {
      claudeConnector: CONNECTORS, commands: [],
      note: 'Slack の公式サーバーは事前に登録したアプリからだけ接続できるため、claude.ai のコネクタを使います。',
    },
  },
  {
    id: 'linear', label: 'Linear', purpose: 'Issue・プロジェクト・サイクルの確認と更新',
    hosts: ['mcp.linear.app'], namePattern: /linear/i,
    setup: { claudeConnector: CONNECTORS, commands: remote('linear', 'https://mcp.linear.app/mcp') },
  },
];

export const findIntegration = (id: IntegrationId): IntegrationDefinition =>
  INTEGRATIONS.find((entry) => entry.id === id)!;
