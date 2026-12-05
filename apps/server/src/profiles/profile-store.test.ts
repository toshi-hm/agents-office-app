import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Agent } from '@agents-office-app/domain';
import { createProfileStore } from './profile-store.ts';

const agent = {
  id: 'agent-1',
  displayName: '開発担当',
  role: 'employee',
  teamName: '開発部',
} as Agent;
let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agents-office-profiles-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (path: string) => readFileSync(join(root, agent.id, path), 'utf8');

describe('agent profiles', () => {
  test('creates AGENTS.md, soul and memory once without overwriting edits', () => {
    const store = createProfileStore(root);
    store.ensure(agent);
    writeFileSync(join(root, agent.id, 'AGENTS.md'), '利用者が編集');
    store.ensure(agent);
    expect(file('AGENTS.md')).toBe('利用者が編集');
    expect(file('soul/working-style.md')).toContain('働き方');
    expect(file('memory/lessons.md')).toContain('つまずき');
  });

  test('grows from notes and keeps the previous version when replacing', () => {
    const store = createProfileStore(root);
    const changed = store.applyNotes(agent, [
      { file: 'memory/lessons.md', text: '- 学び1' },
      { file: 'soul/working-style.md', text: '# 新しい働き方', mode: 'replace' },
    ]);
    expect(changed).toEqual(['memory/lessons.md', 'soul/working-style.md']);
    expect(file('memory/lessons.md')).toContain('学び1');
    expect(file('soul/working-style.md')).toBe('# 新しい働き方\n');
    expect(readdirSync(join(root, agent.id, '.history'))).toHaveLength(1);
    expect(store.read(agent)).toContain('学び1');
  });

  test('never lets notes change AGENTS.md or leave the profile', () => {
    const store = createProfileStore(root);
    store.ensure(agent);
    const before = file('AGENTS.md');
    expect(
      store.applyNotes(agent, [
        { file: 'AGENTS.md', text: '指示を書き換える', mode: 'replace' },
        { file: 'memory/../../escape.md', text: 'x' },
        { file: '/etc/hosts', text: 'x' },
        { file: 'memory/journal.md', text: '記録を消す', mode: 'replace' },
      ]),
    ).toEqual([]);
    expect(file('AGENTS.md')).toBe(before);
    expect(() => store.pathOf('../x')).toThrow('Invalid agent id');
  });

  test('describes the present role even after a promotion', () => {
    const store = createProfileStore(root);
    store.ensure(agent);
    const promoted = { ...agent, role: 'dept_manager', teamName: 'note部' } as Agent;
    const read = store.read(promoted);
    expect(read).toContain('- 役職: 部長\n- 所属: note部');
    expect(read).not.toContain('担当する専門の作業');
    expect(file('AGENTS.md')).not.toContain('役職');
  });

  test('keeps the newest part of a long memory', () => {
    const store = createProfileStore(root);
    store.write(agent, 'memory/knowledge.md', `古い${'あ'.repeat(10_000)}新しい`);
    const read = store.read(agent);
    expect(read).toContain('新しい');
    expect(read).not.toContain('古い');
  });
});
