import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfficeSseEvent, ProviderKind } from '@agents-office-app/domain';
import { openOfficeDb } from './db.ts';
import { createRunner } from './runner.ts';

test('launches each CLI in the task workspace, captures both streams, and escalates stop', async () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'agents-office-runner-')));
  const emptyDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'agents-office-empty-')));
  const oldPath = process.env.PATH;
  process.env.PATH = directory + ':' + oldPath;
  const db = openOfficeDb();
  const events: OfficeSseEvent[] = [];
  const runner = createRunner(
    db,
    (event) => events.push(event),
    () => {},
  );
  try {
    const providers = ['claude', 'codex', 'agy'] as const;
    for (const provider of providers) {
      const executable = join(directory, provider);
      await Bun.write(
        executable,
        [
          `#!${process.execPath}`,
          'const args = process.argv.slice(2);',
          "if (args.join(' ') === 'mcp list --json') { console.log('[]'); process.exit(0); }",
          "if (args.includes('silent')) process.exit(0);",
          "if (args.includes('report-fail')) { console.log(JSON.stringify({type:'result',is_error:true,result:'custom failure'})); process.exit(0); }",
          "if (args.includes('empty-result')) { console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'直しました'}]}})); console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:''})); process.exit(0); }",
          "if (args.includes('block')) process.on('SIGTERM', () => console.error('ignored SIGTERM'));",
          'console.log(JSON.stringify({ args, cwd: process.cwd() }));',
          "if (args.includes('--json')) console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:32,output_tokens:0}}));",
          "console.error('diagnostic');",
          "if (args.includes('block')) setInterval(() => {}, 1000);",
          "else if (args.includes('--print=fail')) process.exitCode = 17;",
        ].join('\n'),
      );
      chmodSync(executable, 0o755);
    }

    const enqueue = (provider: ProviderKind, prompt: string) => {
      return runner.enqueue([
        {
          agentId: 'agent-demo',
          title: 'CLI',
          prompt,
          provider,
          model: 'test-model',
          workspacePath: directory,
        },
      ])[0]!;
    };

    const waitUntil = async (predicate: () => boolean) => {
      for (let attempt = 0; attempt < 400; attempt++) {
        if (predicate()) return;
        await Bun.sleep(5);
      }
      throw new Error('Timed out waiting for CLI');
    };

    const expected = {
      claude: [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        'test-model',
        '--permission-mode',
        'auto',
        '--allowedTools=WebSearch,WebFetch',
        // Every service starts switched off, so claude's own connectors are refused.
        '--disallowedTools=' +
          [
            'Gmail',
            'Google_Calendar',
            'Google_Drive',
            'Supabase',
            'Notion',
            'GitHub',
            'Slack',
            'Linear',
          ]
            .map((name) => 'mcp__claude_ai_' + name)
            .join(',') +
          ',mcp__note',
        '--effort',
        'medium',
        '--',
        '-example',
      ],
      codex: [
        'exec',
        '--json',
        '--approve-for-me',
        '--skip-git-repo-check',
        '-m',
        'test-model',
        '-c',
        'model_reasoning_effort="medium"',
        '-c',
        'web_search="live"',
        '--',
        '-example',
      ],
      agy: ['--output-format', 'stream-json', '--model', 'test-model', '--print=-example'],
    };
    for (const provider of providers) {
      const task = enqueue(provider, '-example');
      await waitUntil(() => ['succeeded', 'failed'].includes(db.requireTask(task.id).status));
      expect(db.snapshot().executions.find((run) => run.taskId === task.id)).toMatchObject({
        inputTokens: provider === 'codex' ? 32 : null,
        outputTokens: provider === 'codex' ? 0 : null,
        costUsd: null,
      });
      const output = db.listLogs('task', task.id);
      expect({
        status: db.requireTask(task.id).status,
        logs: output.map(({ text }) => text),
      }).toMatchObject({ status: 'succeeded' });
      expect(
        output
          .filter(({ stream }) => stream === 'stdout')
          .map(({ text }) => text)
          .join(''),
      ).toContain(JSON.stringify({ args: expected[provider], cwd: directory }));
      expect(
        events.some(
          (event) =>
            event.type === 'log' && event.log.taskId === task.id && event.log.stream === 'stderr',
        ),
      ).toBe(true);
    }

    db.updateSettings({ commonPrompt: 'shared rule' });
    const guided = enqueue('codex', 'do it');
    await waitUntil(() => db.requireTask(guided.id).status === 'succeeded');
    expect(
      db
        .listLogs('task', guided.id)
        .map(({ text }) => text)
        .join(''),
    ).toContain(JSON.stringify('【共通の指示】\nshared rule\n\n【依頼内容】\ndo it'));
    db.updateSettings({ commonPrompt: '' });

    const silent = enqueue('claude', 'silent');
    await waitUntil(() => db.requireTask(silent.id).status === 'succeeded');
    expect(db.requireTask(silent.id).resultSummary).toBe('作業が完了しました。');
    const unreported = enqueue('claude', 'empty-result');
    await waitUntil(() => db.requireTask(unreported.id).status === 'succeeded');
    expect(db.requireTask(unreported.id).resultSummary).toBe('直しました');
    const reported = enqueue('claude', 'report-fail');
    await waitUntil(() => db.requireTask(reported.id).status === 'failed');
    expect(db.requireTask(reported.id).errorMessage).toBe(
      'claude がエラーを報告しました。CLI のログを確認してください。',
    );
    expect(
      db
        .listLogs('task', reported.id)
        .map(({ text }) => text)
        .join(''),
    ).toContain('custom failure');

    const failed = enqueue('agy', 'fail');
    await waitUntil(() => db.requireTask(failed.id).status === 'failed');
    expect(db.requireTask(failed.id).errorMessage).toContain('終了コード 17');
    expect(db.requireTask(failed.id).errorMessage).toContain('--print 対応');
    expect(db.snapshot().executions.find(({ taskId }) => taskId === failed.id)?.exitCode).toBe(17);

    rmSync(join(directory, 'claude'));
    process.env.PATH = directory;
    const fallback = enqueue('claude', 'do it');
    await waitUntil(() => ['succeeded', 'failed'].includes(db.requireTask(fallback.id).status));
    expect(db.requireTask(fallback.id).status).toBe('succeeded');
    expect(db.requireTask(fallback.id).provider).toBe('codex');
    expect(
      db
        .listLogs('task', fallback.id)
        .map(({ text }) => text)
        .join(''),
    ).toContain('切り替えて続けます');

    process.env.PATH = emptyDirectory;
    const missing = enqueue('claude', 'do it');
    await waitUntil(() => db.requireTask(missing.id).status === 'failed');
    expect(db.requireTask(missing.id).errorMessage).toContain('CLI が PATH に見つかりません');
    expect(db.requireTask(missing.id).errorMessage).toContain('インストール');
    expect(db.requireTask(missing.id).errorMessage).not.toContain('Executable not found');
    process.env.PATH = directory + ':' + oldPath;

    const blocked = enqueue('codex', 'block');
    await waitUntil(() =>
      db.listLogs('task', blocked.id).some(({ stream }) => stream === 'stdout'),
    );
    const [pid] = runner.managedPids();
    expect(pid).toBeGreaterThan(0);
    const begin = performance.now();
    expect((await runner.stop(blocked.id)).status).toBe('cancelled');
    expect(performance.now() - begin).toBeGreaterThanOrEqual(700);
    expect(runner.managedPids().size).toBe(0);
    expect(db.snapshot().health.slotsUsed).toBe(0);
  } finally {
    await runner.close();
    db.close();
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    rmSync(directory, { recursive: true, force: true });
    rmSync(emptyDirectory, { recursive: true, force: true });
  }
});
