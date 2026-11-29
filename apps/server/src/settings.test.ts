import { expect, test } from 'bun:test';
import { openOfficeDb } from './db.ts';
import { composePrompt } from './runner/compose-prompt.ts';
import { createOfficeServer } from './server.ts';

test('stores the common prompt and puts it in front of a task', () => {
  const db = openOfficeDb();
  try {
    expect(db.snapshot().settings).toEqual({ commonPrompt: '', macFileAccess: false });
    db.updateSettings({ commonPrompt: '  日本語で答える  ' });
    db.updateSettings({ commonPrompt: 'main に直接コミットしない' });
    db.updateSettings({ macFileAccess: true });
    expect(db.snapshot().settings).toEqual({ commonPrompt: 'main に直接コミットしない', macFileAccess: true });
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
    expect((await patch({ commonPrompt: 'a'.repeat(20_001) })).status).toBe(400);
    const saved = await patch({ commonPrompt: '丁寧に' });
    expect(await saved.json()).toEqual({ settings: { commonPrompt: '丁寧に', macFileAccess: false } });
    expect((await patch({ macFileAccess: 'yes' })).status).toBe(400);
    const switched = await patch({ macFileAccess: true });
    expect(await switched.json()).toEqual({ settings: { commonPrompt: '丁寧に', macFileAccess: true } });
    const access = new URL('/api/system/file-access', office.baseUrl);
    expect((await fetch(access)).status).toBe(401);
  } finally {
    await office.close();
  }
});
