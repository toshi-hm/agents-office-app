import type { Database } from 'bun:sqlite';
import type { PromptTemplate, RelayStep, TemplateInput } from '@agents-office-app/domain';
import { OfficeError } from './error.ts';

type TemplateRow = {
  id: string;
  name: string;
  prompt: string;
  agentId: string | null;
  relay: string | null;
};

const parseRelay = (raw: string | null, activeAgentIds: ReadonlySet<string>): RelayStep[] => {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Steps whose agent was deleted since are dropped when loading (#158, same as #135).
    return (parsed as RelayStep[]).filter(
      (step) =>
        typeof step?.agentId === 'string' &&
        typeof step?.prompt === 'string' &&
        activeAgentIds.has(step.agentId),
    );
  } catch {
    return [];
  }
};

export const createTemplateQueries = (sql: Database, requireAgent: (id: string) => unknown) => {
  const listTemplates = (): PromptTemplate[] => {
    const activeAgentIds = new Set(
      sql
        .query<{ id: string }, []>('SELECT id FROM agents WHERE deletedAt IS NULL')
        .all()
        .map(({ id }) => id),
    );
    return sql
      .query<TemplateRow, []>(
        `SELECT t.id,t.name,t.prompt,a.id AS agentId,t.relay FROM prompt_templates t
LEFT JOIN agents a ON a.id=t.agentId AND a.deletedAt IS NULL ORDER BY t.name,t.rowid`,
      )
      .all()
      .map(({ relay, ...row }) => ({ ...row, relay: parseRelay(relay, activeAgentIds) }));
  };
  const saveTemplate = (input: TemplateInput, id?: string): PromptTemplate => {
    const { name, prompt, agentId = null } = input;
    const relay: RelayStep[] = (input.relay ?? []).map((step) => ({
      agentId: step.agentId,
      prompt: step.prompt,
    }));
    if (agentId) requireAgent(agentId);
    for (const step of relay) requireAgent(step.agentId);
    const template: PromptTemplate = {
      id: id ?? crypto.randomUUID(),
      name: name.trim(),
      prompt,
      agentId,
      relay,
    };
    const relayJson = relay.length ? JSON.stringify(relay) : null;
    const args = [template.name, prompt, agentId, relayJson, template.id];
    if (id === undefined)
      sql.run(
        'INSERT INTO prompt_templates (name,prompt,agentId,relay,id) VALUES (?,?,?,?,?)',
        args,
      );
    else if (
      !sql.run('UPDATE prompt_templates SET name=?,prompt=?,agentId=?,relay=? WHERE id=?', args)
        .changes
    )
      throw new OfficeError(404, 'Template not found');
    return template;
  };
  const deleteTemplate = (id: string) => {
    if (!sql.run('DELETE FROM prompt_templates WHERE id=?', [id]).changes)
      throw new OfficeError(404, 'Template not found');
  };
  return { listTemplates, saveTemplate, deleteTemplate };
};
