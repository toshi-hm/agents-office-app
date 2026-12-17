import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Execution } from '@agents-office-app/domain';
import { openOfficeDb } from './db.ts';
import { buildAgyFileSettings } from './runner/agy-file-access.ts';
import { buildCliCommand } from './runner/build-cli-command.ts';
import { applyOfficeActions } from './runner/orchestration/office-actions.ts';
import { buildTaskPrompt } from './runner/orchestration/prompt.ts';
import { checkFileAccess } from './system/file-access.ts';

let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agents-office-files-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const command = (provider: 'claude' | 'codex' | 'agy', macFileAccess: boolean) =>
  buildCliCommand({ provider, model: '', effort: 'low' } as Execution, 'p', { macFileAccess });

describe('Mac-wide file operations', () => {
  test('change only how agy is launched, and only when switched on', () => {
    expect(command('agy', false)).not.toContain('--settings');
    const args = command('agy', true);
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]!);
    expect(settings.allowNonWorkspaceAccess).toBe(true);
    for (const provider of ['claude', 'codex'] as const) {
      expect(command(provider, true)).toEqual(command(provider, false));
    }
  });

  test('never allow rm or a wildcard, and keep the rules the user saved', () => {
    const path = join(root, 'settings.json');
    writeFileSync(
      path,
      JSON.stringify({ permissions: { allow: ['command(ls)'], deny: ['command(curl)'] } }),
    );
    const { permissions } = JSON.parse(buildAgyFileSettings(path));
    expect(permissions.deny).toEqual(['command(curl)']);
    expect(permissions.allow).toContain('command(ls)');
    expect(permissions.allow).toContain('unsandboxed(mv)');
    expect(permissions.allow.join(' ')).not.toMatch(/\(rm\)|\*/);
    expect(
      JSON.parse(buildAgyFileSettings(join(root, 'missing.json'))).permissions.allow,
    ).toContain('command(cp)');
  });

  test('tell the agent how to handle files, and no agent action can switch them on', () => {
    const db = openOfficeDb();
    try {
      const task = db.createTask({ agentId: 'agent-president', title: 't', prompt: '整理して' });
      expect(buildTaskPrompt(db, undefined, task)).not.toContain('~/.Trash');
      const { errors } = applyOfficeActions(db, undefined, [
        { type: 'set_common_prompt', text: 'x', macFileAccess: true },
        { type: 'update_settings', macFileAccess: true },
      ]);
      expect(errors).toHaveLength(1);
      expect(db.getSettings().macFileAccess).toBe(false);
      db.updateSettings({ macFileAccess: true });
      expect(buildTaskPrompt(db, undefined, task)).toContain('~/.Trash');
    } finally {
      db.close();
    }
  });

  // root reads a folder whatever its mode, so a folder made unreadable cannot be made (#114).
  test.skipIf(process.getuid?.() === 0)('report which protected places can be read', async () => {
    mkdirSync(join(root, 'Desktop'));
    mkdirSync(join(root, 'Documents'), { mode: 0o000 });
    try {
      const areas = await checkFileAccess(root);
      expect(areas.map(({ id, readable }) => [id, readable])).toEqual([
        ['desktop', true],
        ['documents', false],
        ['downloads', null],
        ['fullDisk', null],
      ]);
    } finally {
      chmodSync(join(root, 'Documents'), 0o700);
    }
  });
});
