import { expect, test } from 'bun:test';
import { openOfficeDb } from './db.ts';
import { composePrompt } from './runner/compose-prompt.ts';
import { createIntegrationChecker } from './integrations/create-integration-checker.ts';
import { createOfficeServer } from './server.ts';

test('stores the common prompt and puts it in front of a task', () => {
  const db = openOfficeDb();
  try {
    expect(db.snapshot().settings).toEqual({
      commonPrompt: '',
      macFileAccess: false,
      integrations: [],
      logRetentionDays: 30,
      autoDeleteMergedWorktree: false,
      planApproval: false,
    });
    db.updateSettings({ commonPrompt: '  日本語で答える  ' });
    db.updateSettings({ commonPrompt: 'main に直接コミットしない' });
    db.updateSettings({ macFileAccess: true, planApproval: true });
    expect(db.snapshot().settings).toEqual({
      commonPrompt: 'main に直接コミットしない',
      macFileAccess: true,
      integrations: [],
      logRetentionDays: 30,
      autoDeleteMergedWorktree: false,
      planApproval: true,
    });
    expect(composePrompt('', db.getSettings().commonPrompt, '直して')).toBe(
      '【共通の指示】\nmain に直接コミットしない\n\n【依頼内容】\n直して',
    );
    expect(composePrompt('', '', '直して')).toBe('直して');
  } finally {
    db.close();
  }
});

test('updates the settings over HTTP with authentication and a length limit', async () => {
  const office = createOfficeServer({ token: 'secret', port: 0, dbPath: ':memory:' });
  const patch = (body: unknown, token = 'secret') =>
    fetch(new URL('/api/settings', office.baseUrl), {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    expect((await patch({ commonPrompt: 'x' }, 'wrong')).status).toBe(401);
    expect((await patch({})).status).toBe(400);
    const tooLong = await patch({ commonPrompt: 'a'.repeat(20_001) });
    expect(tooLong.status).toBe(400);
    expect(((await tooLong.json()) as { error: string }).error).toContain('20000');
    const saved = await patch({ commonPrompt: '丁寧に' });
    expect(await saved.json()).toEqual({
      settings: {
        commonPrompt: '丁寧に',
        macFileAccess: false,
        integrations: [],
        logRetentionDays: 30,
        autoDeleteMergedWorktree: false,
        planApproval: false,
      },
    });
    expect((await patch({ macFileAccess: 'yes' })).status).toBe(400);
    expect((await patch({ planApproval: 'yes' })).status).toBe(400);
    const switched = await patch({ macFileAccess: true, planApproval: true });
    expect(await switched.json()).toEqual({
      settings: {
        commonPrompt: '丁寧に',
        macFileAccess: true,
        integrations: [],
        logRetentionDays: 30,
        autoDeleteMergedWorktree: false,
        planApproval: true,
      },
    });
    expect((await patch({ autoDeleteMergedWorktree: 'yes' })).status).toBe(400);
    const autoDelete = await patch({ autoDeleteMergedWorktree: true });
    expect((await autoDelete.json()).settings.autoDeleteMergedWorktree).toBe(true);
    expect((await patch({ integrations: ['gmail', 'fax'] })).status).toBe(400);
    expect((await patch({ integrations: 'gmail' })).status).toBe(400);
    for (const invalid of [-1, 1.5, '30', null, Number.MAX_SAFE_INTEGER + 1]) {
      expect((await patch({ logRetentionDays: invalid })).status).toBe(400);
    }
    const retained = await patch({ logRetentionDays: 0 });
    expect(retained.status).toBe(200);
    expect((await retained.json()).settings).toEqual({
      commonPrompt: '丁寧に',
      macFileAccess: true,
      integrations: [],
      logRetentionDays: 0,
      autoDeleteMergedWorktree: true,
      planApproval: true,
    });
    const services = await patch({ integrations: ['notion', 'gmail', 'notion'] });
    const settings = (await services.json()).settings;
    expect(settings.integrations).toEqual(['gmail', 'notion']);
    expect(settings.logRetentionDays).toBe(0);
    const access = new URL('/api/system/file-access', office.baseUrl);
    expect((await fetch(access)).status).toBe(401);
  } finally {
    await office.close();
  }
});

test("reports the CLIs' services only after a check, which the runs then wait for", async () => {
  const office = createOfficeServer({
    token: 'secret',
    port: 0,
    dbPath: ':memory:',
    integrations: createIntegrationChecker({
      run: async (args) =>
        args[0] === 'claude'
          ? {
              exitCode: 0,
              stdout: 'claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected\n',
              stderr: '',
            }
          : { exitCode: 0, stdout: args[0] === 'codex' ? '[]' : '', stderr: '' },
    }),
  });
  const call = (method: string, path: string) =>
    fetch(new URL(path, office.baseUrl), { method, headers: { Authorization: 'Bearer secret' } });
  try {
    expect(await (await call('GET', '/api/integrations')).json()).toEqual({ report: null });
    const { report } = await (await call('POST', '/api/integrations/check')).json();
    expect(report.services.find((service: { id: string }) => service.id === 'gmail').links).toEqual(
      [{ provider: 'claude', kind: 'mcp', server: 'claude.ai Gmail', state: 'connected' }],
    );
    expect((await (await call('GET', '/api/integrations')).json()).report).toEqual(report);
    expect((await fetch(new URL('/api/integrations', office.baseUrl))).status).toBe(401);
  } finally {
    await office.close();
  }
});
