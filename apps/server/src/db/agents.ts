import { existsSync } from 'node:fs';
import type { Database } from 'bun:sqlite';
import type { Agent, CreateAgentInput, Team, UpdateAgentInput } from '@agents-office-app/domain';
import { OfficeError, now } from './error.ts';
import { publicAgent, type AgentRow } from './mappers.ts';

const resolveDefaultWorkspace = (): string => {
  const home = process.env.HOME;
  if (!home) return '/tmp';
  const workDir = `${home}/work`;
  return existsSync(workDir) ? workDir : home;
};

/** Face colour of a president created without one: they have no team colour to inherit. */
const PRESIDENT_COLOR = '#d97706';

export const defaultWorkspace = resolveDefaultWorkspace();
export const agentQuery = `SELECT agents.*, teams.name AS teamName, agent_avatars.updatedAt AS avatarUpdatedAt
  FROM agents LEFT JOIN teams ON teams.id = agents.teamId LEFT JOIN agent_avatars ON agent_avatars.agentId = agents.id`;

/** Image types accepted for a face picture, recognized by their first bytes. */
const AVATAR_SIGNATURES: readonly (readonly [string, (bytes: Uint8Array) => boolean])[] = [
  ['image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  [
    'image/webp',
    (b) =>
      String.fromCharCode(...b.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...b.slice(8, 12)) === 'WEBP',
  ],
];
export const AVATAR_MAX_BYTES = 512 * 1024;

export type AgentAvatar = Readonly<{ mime: string; data: Uint8Array; updatedAt: string }>;

export const createAgentQueries = (sql: Database) => {
  const team = (id: string) =>
    sql.query<Team, [string]>('SELECT * FROM teams WHERE id = ?').get(id);
  const agent = (id: string) =>
    sql
      .query<AgentRow, [string]>(agentQuery + ' WHERE agents.id = ? AND deletedAt IS NULL')
      .get(id);
  const requireAgent = (id: string) => {
    const row = agent(id);
    if (!row) throw new OfficeError(404, 'Agent not found');
    return publicAgent(row);
  };

  /** The president belongs to no department; everyone else needs an existing one. */
  const resolveTeam = (role: Agent['role'], teamId: string | null | undefined): Team | null => {
    if (role === 'president') return null;
    if (!teamId) throw new OfficeError(400, 'Team is required');
    const group = team(teamId);
    if (!group) throw new OfficeError(404, 'Team not found');
    return group;
  };

  const createAgent = (input: CreateAgentInput, id = crypto.randomUUID() as string): Agent => {
    const group = resolveTeam(input.role, input.teamId);
    const timestamp = now();
    sql.run(
      `INSERT INTO agents (id, displayName, role, teamId, provider, model, effort, workspacePath,
      avatarColor, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.displayName,
        input.role,
        group?.id ?? null,
        input.provider,
        input.model ?? '',
        input.effort ?? 'medium',
        input.workspacePath ?? defaultWorkspace,
        input.avatarColor ?? group?.color ?? PRESIDENT_COLOR,
        timestamp,
        timestamp,
      ],
    );
    return requireAgent(id);
  };

  const updateAgent = (id: string, input: UpdateAgentInput): Agent => {
    const current = requireAgent(id);
    const next = { ...current, ...input };
    const group = resolveTeam(next.role, next.teamId);
    sql.run(
      `UPDATE agents SET displayName = ?, role = ?, teamId = ?, provider = ?, model = ?, effort = ?,
      workspacePath = ?, avatarColor = ?, statusNote = ?, updatedAt = ? WHERE id = ?`,
      [
        next.displayName,
        next.role,
        group?.id ?? null,
        next.provider,
        next.model,
        next.effort,
        next.workspacePath,
        next.avatarColor,
        next.statusNote,
        now(),
        id,
      ],
    );
    return requireAgent(id);
  };

  const deleteAgent = (id: string) => {
    requireAgent(id);
    if (
      sql
        .query(
          `SELECT 1 FROM tasks WHERE agentId = ? AND status IN ('queued', 'running', 'waiting_approval', 'delegated')`,
        )
        .get(id)
    ) {
      throw new OfficeError(409, 'Agent has unfinished tasks');
    }
    sql.run('UPDATE agents SET deletedAt = ? WHERE id = ?', [now(), id]);
  };

  const setAgentAvatar = (id: string, data: Uint8Array): Agent => {
    requireAgent(id);
    if (data.byteLength === 0 || data.byteLength > AVATAR_MAX_BYTES) {
      throw new OfficeError(413, 'Avatar image is too large');
    }
    const mime = AVATAR_SIGNATURES.find(([, matches]) => matches(data))?.[0];
    if (!mime) throw new OfficeError(415, 'Avatar must be a PNG, JPEG or WebP image');
    sql.run(
      `INSERT INTO agent_avatars (agentId, mime, data, updatedAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(agentId) DO UPDATE SET mime = excluded.mime, data = excluded.data, updatedAt = excluded.updatedAt`,
      [id, mime, data, now()],
    );
    return requireAgent(id);
  };

  const clearAgentAvatar = (id: string): Agent => {
    requireAgent(id);
    sql.run('DELETE FROM agent_avatars WHERE agentId = ?', [id]);
    return requireAgent(id);
  };

  const getAgentAvatar = (id: string): AgentAvatar => {
    requireAgent(id);
    const row = sql
      .query<AgentAvatar, [string]>(
        'SELECT mime, data, updatedAt FROM agent_avatars WHERE agentId = ?',
      )
      .get(id);
    if (!row) throw new OfficeError(404, 'Avatar not found');
    return row;
  };

  return {
    createAgent,
    updateAgent,
    deleteAgent,
    requireAgent,
    setAgentAvatar,
    clearAgentAvatar,
    getAgentAvatar,
  };
};
