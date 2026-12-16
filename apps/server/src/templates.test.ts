import { expect, test } from 'bun:test';
import type { PromptTemplate } from '@agents-office-app/domain';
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
      templates: [{ ...input, id: template.id, agentId: null }],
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
