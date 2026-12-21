import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import type { Agent, OfficeSnapshot, PromptTemplate } from '@agents-office-app/domain';
import { initializeSchema } from './db/schema.ts';
import { createOfficeServer } from './server.ts';

test('templates validate input, preserve placeholders and support editing and deletion', async () => {
  const office = createOfficeServer({
    port: 0,
    token: 'secret',
    dbPath: ':memory:',
    observer: { readProcesses: async () => '' },
  });
  const api = (method: string, id = '', input?: unknown) =>
    fetch(office.baseUrl + '/api/templates' + (id ? '/' + id : ''), {
      method,
      headers: { Authorization: 'Bearer secret', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  try {
    const input = { name: 'レビュー', prompt: '{{URL}} を確認' };
    expect((await api('POST', '', { ...input, name: ' ' })).status).toBe(400);
    expect((await api('POST', '', { ...input, agentId: 'unknown' })).status).toBe(404);
    const response = await api('POST', '', input);
    expect(response.status).toBe(201);
    const { template } = (await response.json()) as { template: PromptTemplate };
    expect(await (await api('GET')).json()).toEqual({
      templates: [{ ...input, id: template.id, agentId: null, relay: [] }],
    });
    const updated = await api('PATCH', template.id, { ...input, name: '変更' });
    expect(await updated.json()).toEqual({ template: { ...template, name: '変更' } });
    expect((await api('DELETE', template.id)).status).toBe(200);
    expect(await (await api('GET')).json()).toEqual({ templates: [] });
    expect((await api('PATCH', template.id, input)).status).toBe(404);
  } finally {
    await office.close();
  }
});

test('templates save relay steps with placeholders, validate them, and drop deleted agents on load', async () => {
  const office = createOfficeServer({
    port: 0,
    token: 'secret',
    dbPath: ':memory:',
    observer: { readProcesses: async () => '' },
  });
  const headers = { Authorization: 'Bearer secret', 'Content-Type': 'application/json' };
  const req = (method: string, path: string, input?: unknown) =>
    fetch(office.baseUrl + path, {
      method,
      headers,
      ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
    });
  try {
    const snap = (await (await req('GET', '/api/snapshot')).json()) as OfficeSnapshot;
    const teamId = snap.teams[0]!.id;
    const createEmployee = async (displayName: string) => {
      const res = await req('POST', '/api/agents', {
        displayName,
        role: 'employee',
        teamId,
        provider: 'demo',
        model: '',
        effort: 'medium',
        workspacePath: '/tmp',
        avatarColor: '#3b82f6',
      });
      expect(res.status).toBe(201);
      return ((await res.json()) as { agent: Agent }).agent;
    };
    const researcher = await createEmployee('調査担当');
    const writer = await createEmployee('執筆担当');
    const reviewer = await createEmployee('レビュー担当');

    // Validation: bad relay shapes and unknown agents are rejected.
    expect(
      (
        await req('POST', '/api/templates', {
          name: '不正なリレー',
          prompt: '調査して',
          relay: [{ agentId: writer.id, prompt: '   ' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('POST', '/api/templates', {
          name: '多すぎるリレー',
          prompt: '調査して',
          relay: Array.from({ length: 6 }, () => ({ agentId: writer.id, prompt: '書いて' })),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req('POST', '/api/templates', {
          name: '不明な社員',
          prompt: '調査して',
          relay: [{ agentId: 'missing-agent', prompt: '書いて' }],
        })
      ).status,
    ).toBe(404);

    // Save a workflow template with placeholders in both the main prompt and relay steps.
    const createdRes = await req('POST', '/api/templates', {
      name: '記事制作フロー',
      prompt: '{{テーマ}} を調査してください',
      agentId: researcher.id,
      relay: [
        { agentId: writer.id, prompt: '{{テーマ}} の記事を {{文字数}} 字で執筆' },
        { agentId: reviewer.id, prompt: '{{テーマ}} の記事をレビュー' },
      ],
    });
    expect(createdRes.status).toBe(201);
    const { template } = (await createdRes.json()) as { template: PromptTemplate };
    expect(template.relay).toEqual([
      { agentId: writer.id, prompt: '{{テーマ}} の記事を {{文字数}} 字で執筆' },
      { agentId: reviewer.id, prompt: '{{テーマ}} の記事をレビュー' },
    ]);

    // Delete the middle agent: loading templates filters out that relay step (#158, like #135).
    expect((await req('DELETE', `/api/agents/${writer.id}`)).status).toBe(200);
    const { templates } = (await (await req('GET', '/api/templates')).json()) as {
      templates: PromptTemplate[];
    };
    expect(templates).toEqual([
      {
        id: template.id,
        name: '記事制作フロー',
        prompt: '{{テーマ}} を調査してください',
        agentId: researcher.id,
        relay: [{ agentId: reviewer.id, prompt: '{{テーマ}} の記事をレビュー' }],
      },
    ]);

    // PATCH without relay clears relay steps.
    const clearedRes = await req('PATCH', `/api/templates/${template.id}`, {
      name: '単発に変更',
      prompt: '{{テーマ}} を調査してください',
      agentId: researcher.id,
    });
    expect(clearedRes.status).toBe(200);
    expect(((await clearedRes.json()) as { template: PromptTemplate }).template.relay).toEqual([]);
  } finally {
    await office.close();
  }
});

test('initializeSchema adds relay column to existing prompt_templates tables', () => {
  const sql = new Database(':memory:');
  try {
    sql.exec(`
      CREATE TABLE prompt_templates (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, agentId TEXT
      );
      INSERT INTO prompt_templates (id, name, prompt, agentId) VALUES ('t1', '既存', '本文', NULL);
    `);
    initializeSchema(sql);
    const columns = sql.query<{ name: string }, []>('PRAGMA table_info(prompt_templates)').all();
    expect(columns.some(({ name }) => name === 'relay')).toBe(true);
    const row = sql
      .query<{ id: string; relay: string | null }, []>(
        'SELECT id, relay FROM prompt_templates WHERE id = "t1"',
      )
      .get();
    expect(row).toEqual({ id: 't1', relay: null });
  } finally {
    sql.close();
  }
});
