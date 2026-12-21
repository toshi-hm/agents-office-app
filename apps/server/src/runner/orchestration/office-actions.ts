import { PROVIDER_MODELS, COMMON_PROMPT_LIMIT } from '@agents-office-app/domain';
import type { Agent, CreateAgentInput, UpdateAgentInput } from '@agents-office-app/domain';
import type { OfficeDb } from '../../db/open-db.ts';
import { agentFields } from '../../http/parse-body.ts';
import { isProfileFile, type ProfileStore } from '../../profiles/profile-store.ts';
import type { OfficeAction } from './report.ts';

const ACTION_LIMIT = 40;
const CONTENT_LIMIT = 20_000;

export const OFFICE_ACTION_TYPES = {
  create_agent: 'create_agent',
  update_agent: 'update_agent',
  delete_agent: 'delete_agent',
  create_team: 'create_team',
  update_team: 'update_team',
  set_common_prompt: 'set_common_prompt',
  write_profile: 'write_profile',
} as const;

const text = (value: unknown, name: string, limit = CONTENT_LIMIT): string => {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
    throw new Error(`${name} が不正です`);
  }
  return value;
};

const TEAM_ID = /^team-[a-z0-9-]+$/;
/** Same #rrggbb form as the seeded departments. */
const DEFAULT_TEAM_COLOR = '#64748b';

const teamName = (value: unknown): string => {
  const name = text(value, 'name', 100);
  if (!name.trim()) throw new Error('name が必要です');
  return name;
};

const teamColor = (value: unknown): string => {
  if (!agentFields.avatarColor(value)) throw new Error('color が不正です');
  return value as string;
};

/** The same rules as the HTTP API, plus a model that exists for the provider. */
const agentInput = (fields: Record<string, unknown>): Record<string, unknown> => {
  for (const [name, value] of Object.entries(fields)) {
    const rule = (agentFields as Record<string, (v: unknown) => boolean>)[name];
    if (!Object.hasOwn(agentFields, name) || !rule?.(value))
      throw new Error(`項目 ${name} が不正です`);
  }
  return fields;
};

const requireKnownModel = ({ provider, model }: Pick<Agent, 'provider' | 'model'>) => {
  if (model && !PROVIDER_MODELS[provider].some((option) => option.value === model)) {
    throw new Error(`${provider} にモデル ${model} はありません`);
  }
};

/** An agent exists only together with its profile folder. */
export const createAgentWithProfile = (
  db: OfficeDb,
  profiles: ProfileStore | undefined,
  input: CreateAgentInput,
): Agent =>
  db.sql.transaction(() => {
    const agent = db.createAgent(input);
    profiles?.ensure(agent);
    return agent;
  })();

/** Everything the changes would write, so the user can judge them before allowing. */
export const describeOfficeActions = (db: OfficeDb, actions: readonly OfficeAction[]): string => {
  const names = new Map(db.snapshot().agents.map((agent) => [agent.id, agent.displayName]));
  return actions
    .map(({ type, agentId, text: prompt, content, ...rest }, index) => {
      const target = typeof agentId === 'string' ? ` ${names.get(agentId) ?? agentId}` : '';
      const fields = Object.keys(rest).length ? `\n${JSON.stringify(rest, null, 2)}` : '';
      const body = [prompt, content].filter((value) => typeof value === 'string').join('\n');
      return `${index + 1}. ${type}${target}${fields}${body ? `\n${body}` : ''}`;
    })
    .join('\n\n');
};

/** Applies the president's changes to the user's own office. Each action succeeds or fails alone. */
export const applyOfficeActions = (
  db: OfficeDb,
  profiles: ProfileStore | undefined,
  actions: readonly OfficeAction[],
) => {
  const applied: string[] = [];
  const errors: string[] = [];
  const presidents = () => db.snapshot().agents.filter((agent) => agent.role === 'president');

  const apply = ({ type, ...rest }: OfficeAction): string => {
    if (type === OFFICE_ACTION_TYPES.create_agent) {
      const input = agentInput(rest) as unknown as CreateAgentInput;
      for (const name of ['displayName', 'role', 'provider'] as const) {
        if (!input[name]) throw new Error(`${name} が必要です`);
      }
      if (input.role !== 'president' && !input.teamId) throw new Error('teamId が必要です');
      if (input.role === 'president' && presidents().length) throw new Error('社長は1人だけです');
      requireKnownModel({ provider: input.provider, model: input.model ?? '' });
      const agent = createAgentWithProfile(db, profiles, input);
      return `社員を追加: ${agent.displayName}（id: ${agent.id}）`;
    }
    if (type === OFFICE_ACTION_TYPES.create_team) {
      const id = text(rest.id, 'id', 100);
      if (!TEAM_ID.test(id)) throw new Error('id は team- で始まる英小文字・数字・ハイフンです');
      if (db.sql.query('SELECT 1 FROM teams WHERE id = ?').get(id))
        throw new Error(`部署 ${id} はすでにあります`);
      const name = teamName(rest.name);
      const color = rest.color === undefined ? DEFAULT_TEAM_COLOR : teamColor(rest.color);
      db.sql.run(
        `INSERT INTO teams (id, name, kind, color, sortOrder)
         VALUES (?, ?, 'department', ?, (SELECT COALESCE(MAX(sortOrder), -1) + 1 FROM teams))`,
        [id, name, color],
      );
      return `部署を追加: ${name}（id: ${id}）`;
    }
    if (type === OFFICE_ACTION_TYPES.update_team) {
      const id = text(rest.teamId, 'teamId', 100);
      const team = db.sql
        .query<{ name: string; color: string }, [string]>(
          'SELECT name, color FROM teams WHERE id = ?',
        )
        .get(id);
      if (!team) throw new Error(`部署 ${id} がありません`);
      const name = rest.name === undefined ? team.name : teamName(rest.name);
      const color = rest.color === undefined ? team.color : teamColor(rest.color);
      db.sql.run('UPDATE teams SET name = ?, color = ? WHERE id = ?', [name, color, id]);
      return `部署を更新: ${name}（id: ${id}）`;
    }
    if (type === OFFICE_ACTION_TYPES.set_common_prompt) {
      db.updateSettings({ commonPrompt: text(rest.text, 'text', COMMON_PROMPT_LIMIT) });
      return '共通の事前プロンプトを更新';
    }
    const agent = db.requireAgent(text(rest.agentId, 'agentId', 100));
    const { agentId: _, ...fields } = rest;
    if (type === OFFICE_ACTION_TYPES.update_agent) {
      const input = agentInput(fields) as UpdateAgentInput;
      const next = { ...agent, ...input };
      if (agent.role === 'president' && next.role !== 'president')
        throw new Error('社長の役職は変えられません');
      if (agent.role !== 'president' && next.role === 'president')
        throw new Error('社長は1人だけです');
      if (input.provider !== undefined || input.model !== undefined) requireKnownModel(next);
      return `社員を更新: ${db.updateAgent(agent.id, input).displayName}`;
    }
    if (type === OFFICE_ACTION_TYPES.delete_agent) {
      if (agent.role === 'president') throw new Error('社長は削除できません');
      db.deleteAgent(agent.id);
      return `社員を削除: ${agent.displayName}`;
    }
    if (type === OFFICE_ACTION_TYPES.write_profile) {
      if (!profiles) throw new Error('プロフィールの保存先がありません');
      const file = text(rest.file, 'file', 100);
      if (!isProfileFile(file)) throw new Error(`書き換えられないファイルです: ${file}`);
      profiles.write(agent, file, text(rest.content, 'content'));
      return `${agent.displayName} の ${file} を更新`;
    }
    throw new Error(`未対応の操作です: ${type}`);
  };

  for (const action of actions.slice(0, ACTION_LIMIT)) {
    try {
      applied.push(apply(action));
    } catch (error) {
      errors.push(`${action.type}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (actions.length > ACTION_LIMIT) errors.push(`操作は一度に${ACTION_LIMIT}件までです`);
  return { applied, errors };
};
