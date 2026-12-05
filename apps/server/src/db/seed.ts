import type { Database } from 'bun:sqlite';
import type { Agent } from '@agents-office-app/domain';
import type { createAgentQueries } from './agents.ts';

export const seedDefaultOffice = (
  sql: Database,
  createAgent: ReturnType<typeof createAgentQueries>['createAgent'],
) => {
  sql
    .transaction(() => {
      if (sql.query('SELECT 1 FROM teams LIMIT 1').get()) return;
      const teams = [
        ['team-dev', '開発部', 'department', '#2563eb'],
        ['team-note', 'note部', 'department', '#059669'],
        ['team-youtube', 'YouTube部', 'department', '#dc2626'],
      ];
      teams.forEach((group, index) =>
        sql.run('INSERT INTO teams VALUES (?, ?, ?, ?, ?)', [...group, index]),
      );
      const defaults = [
        ['agent-president', 'AI社長', null, 'president', 'claude', 'claude-opus-5-5', 'high'],
        [
          'agent-dev-lead',
          '開発部長 (Codex)',
          'team-dev',
          'dept_manager',
          'codex',
          'gpt-6.1-terra',
          'high',
        ],
        [
          'agent-dev-claude',
          'Claude 開発担当',
          'team-dev',
          'employee',
          'claude',
          'claude-opus-5-5',
          'medium',
        ],
        [
          'agent-dev-agy',
          'Agy 設計・検証担当',
          'team-dev',
          'employee',
          'agy',
          'gemini-4-neon',
          'high',
        ],
        [
          'agent-note-lead',
          'note 編集長',
          'team-note',
          'dept_manager',
          'claude',
          'claude-opus-5-5',
          'medium',
        ],
        [
          'agent-yt-analyst',
          'YouTube 分析担当',
          'team-youtube',
          'dept_manager',
          'codex',
          'gpt-6.1-terra',
          'medium',
        ],
        ['agent-demo', 'デモ担当', 'team-dev', 'employee', 'demo', '', 'medium'],
      ] satisfies [
        string,
        string,
        string | null,
        Agent['role'],
        Agent['provider'],
        string,
        Agent['effort'],
      ][];
      for (const [id, displayName, teamId, role, provider, model, effort] of defaults) {
        createAgent({ displayName, teamId, role, provider, model, effort }, id);
      }
    })
    .immediate();
};
