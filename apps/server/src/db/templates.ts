import type { Database } from 'bun:sqlite';
import type { PromptTemplate, TemplateInput } from '@agents-office-app/domain';
import { OfficeError } from './error.ts';

export const createTemplateQueries = (sql: Database, requireAgent: (id: string) => unknown) => {
  const listTemplates = () =>
    sql
      .query<
        PromptTemplate,
        []
      >(`SELECT t.id,t.name,t.prompt,a.id AS agentId FROM prompt_templates t
LEFT JOIN agents a ON a.id=t.agentId AND a.deletedAt IS NULL ORDER BY t.name,t.rowid`)
      .all();
  const saveTemplate = (input: TemplateInput, id?: string) => {
    const { name, prompt, agentId = null } = input;
    if (agentId) requireAgent(agentId);
    const template = { id: id ?? crypto.randomUUID(), name: name.trim(), prompt, agentId };
    const args = [template.name, prompt, agentId, template.id];
    if (id === undefined)
      sql.run('INSERT INTO prompt_templates (name,prompt,agentId,id) VALUES (?,?,?,?)', args);
    else if (
      !sql.run('UPDATE prompt_templates SET name=?,prompt=?,agentId=? WHERE id=?', args).changes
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
