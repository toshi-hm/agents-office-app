import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLAN_APPROVAL_TOOL, parseDelegationPlan } from '@agents-office-app/domain';
import type { OfficeSseEvent, Task } from '@agents-office-app/domain';
import { openOfficeDb, type OfficeDb } from './db.ts';
import { createProfileStore, type ProfileStore } from './profiles/profile-store.ts';
import {
  applyOfficeActions,
  createAgentWithProfile,
} from './runner/orchestration/office-actions.ts';
import { buildTaskPrompt, PROMPT_BYTE_LIMIT } from './runner/orchestration/prompt.ts';
import { createRunner } from './runner.ts';

/**
 * A stand-in for every CLI. It reacts to marker words in the request: DELEGATE, HIRE, LIMIT,
 * BLOCK. Everything else is answered with "done by <cli>".
 */
const FAKE_CLI = `#!/usr/bin/env bun
const cli = process.argv[1].split('/').at(-1);
if (process.argv.slice(2).join(' ') === 'mcp list --json') { console.log('[]'); process.exit(0); }
const prompt = process.argv.at(-1).replace(/^--print=/, '');
// The line naming the parent request is context, not part of this request.
const request = prompt.split('【依頼内容】').at(-1).replace(/^\\s*依頼元:.*$/m, '');
const reply = (text, body) =>
  console.log(text + (body ? '\\n\\n\`\`\`agents-office\\n' + JSON.stringify(body) + '\\n\`\`\`' : ''));
if (request.includes('FOLLOWUP_OK')) {
  reply('追加指示を完了しました。');
} else if (request.includes('EVERYVENDOR') && !require('node:fs').existsSync(process.argv[1] + '.reset')) {
  console.error("ERROR: You've hit your usage limit.");
  process.exit(1);
} else if (request.includes('## 部下の報告')) {
  reply('FINAL ' + (request.match(/done by \\w+/g) ?? []).join(' / '), {
    notes: [{ file: 'memory/knowledge.md', text: '- 統合の学び' }],
  });
} else if (request.includes('CHILDPLAN_ROOT')) {
  reply('開発部に頼みます。', { delegate: [
    { to: 'agent-dev-lead', title: '開発の調査', instructions: 'CHILDPLAN' },
  ] });
} else if (request.includes('CHILDPLAN')) {
  reply('担当に頼みます。', { delegate: [
    { to: 'agent-dev-claude', title: '調査', instructions: '調べる' },
  ] });
} else if (request.includes('EXAMPLE')) {
  const block = ['\`\`\`agents-office', JSON.stringify({ delegate: [
    { to: 'agent-note-lead', title: '例', instructions: '例' }] }), '\`\`\`'];
  console.log(block.map((line) => '    ' + line).join('\\n'));
} else if (request.includes('BIGPROFILES')) {
  reply('更新します。', { office: Array.from({ length: 6 }, (_, i) => (
    { type: 'write_profile', agentId: 'agent-president', file: 'memory/big-' + i + '.md', content: 'x'.repeat(18000) })) });
} else if (request.includes('HIREDELEGATE')) {
  reply('両方します。', {
    notes: [{ file: 'memory/knowledge.md', text: '却下される記録' }],
    office: [{ type: 'set_common_prompt', text: 'x' }],
    delegate: [{ to: 'agent-note-lead', title: '調査', instructions: '調べる' }],
  });
} else if (request.includes('HIDDENDELEGATE')) {
  reply('分担します。', { delegate: [
    { to: 'agent-president', title: '社長への依頼', instructions: '調べる' },
    { to: 'agent-note-lead', title: 'note調査', instructions: '調べる' },
    { to: 'agent-yt-analyst', title: 'YouTube調査', instructions: '調べる' },
  ] });
} else if (request.includes('PROMOTE')) {
  const delegate = [{ to: 'agent-dev-claude', title: '新部長の仕事', instructions: '調べる' }];
  reply('任せます。', request.includes('これまでの経過') ? { delegate } : {
    office: [{ type: 'update_agent', agentId: 'agent-dev-claude', role: 'dept_manager' }],
    delegate,
  });
} else if (request.includes('LONGTITLE')) {
  reply('頼みます。', { delegate: [
    { to: 'agent-note-lead', title: 'あ'.repeat(78) + '😀😀😀', instructions: '調べる' },
  ] });
} else if (request.includes('DELEGATE')) {
  const instructions = ['BLOCK', 'LIMIT', 'FORGE'].find((word) => request.includes(word)) ?? '調べる';
  reply('分担します。', { delegate: [
    { to: 'agent-note-lead', title: 'note調査', instructions },
    { to: 'agent-yt-analyst', title: 'YouTube調査', instructions },
  ] });
} else if (request.includes('HIRE') && !request.includes('これまでの経過')) {
  reply('追加します。', { office: [
    { type: 'create_agent', displayName: '新人', role: 'employee', teamId: 'team-note', provider: 'agy', model: 'gemini-4-carbon' },
    { type: 'set_common_prompt', text: '丁寧に' },
  ] });
} else if (request.includes('PLAINLIMIT') && cli === 'claude') {
  console.log('usage limit reached');
  process.exit(1);
} else if (request.includes('LIMIT') && !request.includes('PLAINLIMIT') && cli === 'codex') {
  console.error("ERROR: You've hit your usage limit.");
  process.exit(1);
} else if (request.includes('BLOCK')) {
  setInterval(() => {}, 1000);
} else {
  reply('done by ' + cli, request.includes('FORGE')
    ? { office: [{ type: 'set_common_prompt', text: 'forged' }] }
    : undefined);
}
`;

const ENDED = ['succeeded', 'failed', 'cancelled'];
let directory = '';
let oldPath: string | undefined;
let db: OfficeDb;
let profiles: ProfileStore;
let runner: ReturnType<typeof createRunner>;
let events: OfficeSseEvent[] = [];

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'agents-office-orchestration-'));
  for (const name of ['claude', 'codex', 'agy']) {
    await Bun.write(join(directory, name), FAKE_CLI);
    chmodSync(join(directory, name), 0o755);
  }
  oldPath = process.env.PATH;
  process.env.PATH = `${directory}:${oldPath}`;
  db = openOfficeDb();
  profiles = createProfileStore(join(directory, 'agents'));
  events = [];
  runner = createRunner(
    db,
    (event) => events.push(event),
    () => {},
    1,
    profiles,
  );
});

afterEach(async () => {
  await runner.close();
  db.close();
  if (oldPath === undefined) delete process.env.PATH;
  else process.env.PATH = oldPath;
  rmSync(directory, { recursive: true, force: true });
});

const waitUntil = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error('Timed out');
};

const ask = (prompt: string, agentId = 'agent-president'): Task =>
  runner.enqueue([{ agentId, title: prompt, prompt, workspacePath: directory }])[0]!;

const ended = (id: string) => ENDED.includes(db.requireTask(id).status);
const logText = (id: string) =>
  db
    .listLogs('task', id, 1000)
    .map((l) => l.text)
    .join('');

describe('orchestration', () => {
  test.each(['DELEGATE', 'HIRE'])(
    'rejecting %s stops the relay until a follow-up succeeds (#236)',
    async (prompt) => {
      const restart = async () => {
        await runner.close();
        db.close();
        db = openOfficeDb(join(directory, 'office.db'));
        runner = createRunner(
          db,
          (event) => events.push(event),
          () => {},
          1,
          profiles,
        );
      };
      await restart();
      db.updateSettings({ planApproval: true });
      const [root] = runner.enqueue([
        {
          agentId: 'agent-president',
          title: prompt,
          prompt,
          workspacePath: directory,
          relay: [{ agentId: 'agent-demo', prompt: '次の仕事' }],
        },
      ]);
      await waitUntil(() => pendingApproval(root!.id) !== undefined);
      runner.decide(pendingApproval(root!.id)!.id, 'deny');
      await waitUntil(() => ended(root!.id));
      expect(db.snapshot().tasks).toHaveLength(1);
      expect(db.listChildren(root!.id)).toEqual([]);
      expect(db.getSettings().commonPrompt).toBe('');
      expect(db.snapshot().agents.some((agent) => agent.displayName === '新人')).toBe(false);
      expect(db.startRelay(db.requireTask(root!.id))).toBeNull();
      expect(db.getRelay(root!.id)?.rejected).toBe(true);
      expect(db.snapshot().tasks[0]?.relay?.rejected).toBe(true);

      await restart();
      expect(db.getRelay(root!.id)?.rejected).toBe(true);
      expect(db.snapshot().tasks[0]?.relay?.rejected).toBe(true);
      expect(db.startRelay(db.requireTask(root!.id))).toBeNull();

      runner.instruct(root!.id, 'FOLLOWUP_OK');
      await waitUntil(
        () =>
          db.snapshot().tasks.length === 2 && db.snapshot().tasks.every((task) => ended(task.id)),
      );
      const next = db.snapshot().tasks.find((task) => task.relayFromTaskId === root!.id)!;
      expect(next.prompt).toContain('追加指示を完了しました。');
      expect(db.getRelay(root!.id)?.rejected).toBeUndefined();
      expect(db.startRelay(db.requireTask(root!.id))).toBeNull();
    },
  );

  test('a rejected subordinate plan still lets its parent finish and hand on its own result (#236)', async () => {
    db.updateSettings({ planApproval: true });
    const [root] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: '調査',
        prompt: 'CHILDPLAN_ROOT',
        workspacePath: directory,
        relay: [{ agentId: 'agent-demo', prompt: '次の仕事' }],
      },
    ]);
    await waitUntil(() => pendingApproval(root!.id) !== undefined);
    runner.decide(pendingApproval(root!.id)!.id, 'allow');
    await waitUntil(() =>
      db
        .snapshot()
        .approvals.some(
          (approval) => approval.taskId !== root!.id && approval.status === 'pending',
        ),
    );
    const approval = db
      .snapshot()
      .approvals.find((approval) => approval.taskId !== root!.id && approval.status === 'pending')!;
    runner.decide(approval.id, 'deny');
    await waitUntil(() => db.snapshot().tasks.some((task) => task.relayFromTaskId === root!.id));
    expect(db.listChildren(approval.taskId)).toEqual([]);
    expect(db.getRelay(root!.id)?.rejected).toBeUndefined();
    expect(db.snapshot().tasks.filter((task) => task.relayFromTaskId === root!.id)).toHaveLength(1);
    expect(db.getResult(root!.id)).toContain('FINAL');
  });

  test.each(['DELEGATE', 'HIRE'])('approving %s still starts the relay (#236)', async (prompt) => {
    db.updateSettings({ planApproval: true });
    const [root] = runner.enqueue([
      {
        agentId: 'agent-president',
        title: prompt,
        prompt,
        workspacePath: directory,
        relay: [{ agentId: 'agent-demo', prompt: '次の仕事' }],
      },
    ]);
    await waitUntil(() => pendingApproval(root!.id) !== undefined);
    runner.decide(pendingApproval(root!.id)!.id, 'allow');
    await waitUntil(() => db.snapshot().tasks.some((task) => task.relayFromTaskId === root!.id));
    expect(db.snapshot().tasks.filter((task) => task.relayFromTaskId === root!.id)).toHaveLength(1);
  });

  test('hands work to departments and lets the president report on their results', async () => {
    const root = ask('DELEGATE してください');
    await waitUntil(() => ended(root.id));
    const children = db.listChildren(root.id);
    expect(children.map((c) => [c.agentId, c.status, c.workspacePath])).toEqual([
      ['agent-note-lead', 'succeeded', directory],
      ['agent-yt-analyst', 'succeeded', directory],
    ]);
    expect(db.requireTask(root.id)).toMatchObject({ status: 'succeeded' });
    expect(db.requireTask(root.id).resultSummary).toBe('FINAL done by claude / done by codex');
    expect(db.snapshot().executions.filter((e) => e.taskId === root.id)).toHaveLength(2);
    // The user hears about the whole request once it is over, not when it is handed on.
    expect(events.filter((e) => e.type === 'task_finished' && e.task.id === root.id)).toHaveLength(
      1,
    );
    const president = join(directory, 'agents', 'agent-president', 'memory');
    expect(readFileSync(join(president, 'knowledge.md'), 'utf8')).toContain('統合の学び');
    expect(readFileSync(join(president, 'journal.md'), 'utf8')).toContain('[成功]');
  });

  test('notices a limit that a CLI only prints to stdout', async () => {
    const task = ask('PLAINLIMIT の確認', 'agent-note-lead');
    await waitUntil(() => ended(task.id));
    expect(db.requireTask(task.id)).toMatchObject({ status: 'succeeded', provider: 'codex' });
  });

  test('does not act on an indented example a CLI answers with', async () => {
    for (const provider of ['claude', 'codex'] as const) {
      db.updateAgent('agent-president', { provider });
      const task = ask('EXAMPLE を見せて');
      await waitUntil(() => ended(task.id));
      expect(db.listChildren(task.id)).toEqual([]);
      expect(db.requireTask(task.id).status).toBe('succeeded');
    }
  });

  test('never splits an emoji when a subtask title is cut (#199)', async () => {
    const root = ask('LONGTITLE');
    await waitUntil(() => ended(root.id));
    expect(db.listChildren(root.id)[0]!.title).toBe(`${'あ'.repeat(78)}😀…`);
  });

  test('tells the parent what a subtask could not do', async () => {
    const root = ask('DELEGATE して FORGE');
    await waitUntil(() => ended(root.id));
    const child = db.listChildren(root.id)[0]!;
    expect(db.getResult(child.id)).toContain('反映できなかったこと');
  });

  test('continues with another vendor when a model hits its limit', async () => {
    const task = ask('LIMIT の確認', 'agent-yt-analyst');
    await waitUntil(() => ended(task.id));
    expect(db.requireTask(task.id)).toMatchObject({
      status: 'succeeded',
      provider: 'claude',
      model: 'claude-opus-5-5',
      resultSummary: 'done by claude',
    });
    expect(logText(task.id)).toContain('切り替えて続けます');
  });

  test('tries the other models again once a request that ran out of them goes on (#219)', async () => {
    const task = ask('EVERYVENDOR', 'agent-note-lead');
    const failed = async () => {
      await waitUntil(() => ended(task.id));
      expect(db.requireTask(task.id).status).toBe('failed');
    };
    await failed();
    const lastTried = db.requireTask(task.id).provider;
    const other = ['claude', 'codex', 'agy'].find((cli) => cli !== lastTried)!;
    // Only a vendor that already failed is available again.
    await Bun.write(join(directory, `${other}.reset`), '');

    runner.resume(task.id);
    await waitUntil(() => ended(task.id));
    expect(db.requireTask(task.id)).toMatchObject({ status: 'succeeded', provider: other });

    rmSync(join(directory, `${other}.reset`));
    runner.instruct(task.id, 'もう一度');
    await failed();
    await Bun.write(join(directory, `${other}.reset`), '');
    runner.instruct(task.id, 'さらに');
    await waitUntil(() => ended(task.id));
    expect(db.requireTask(task.id)).toMatchObject({ status: 'succeeded', provider: other });
  });

  const pendingApproval = (taskId: string) =>
    db.snapshot().approvals.find((a) => a.taskId === taskId && a.status === 'pending');

  test('applies office changes only after the user allows them', async () => {
    const task = ask('HIRE してください');
    await waitUntil(() => pendingApproval(task.id) !== undefined);
    const approval = pendingApproval(task.id)!;
    expect(approval.detail).toContain('新人');
    expect(approval.detail).toContain('丁寧に');
    expect(db.getSettings().commonPrompt).toBe('');
    runner.decide(approval.id, 'allow');
    await waitUntil(() => ended(task.id));
    const hired = db.snapshot().agents.find((a) => a.displayName === '新人')!;
    expect(hired).toMatchObject({ teamId: 'team-note', provider: 'agy', model: 'gemini-4-carbon' });
    expect(db.getSettings().commonPrompt).toBe('丁寧に');
    expect(readFileSync(join(directory, 'agents', hired.id, 'AGENTS.md'), 'utf8')).toContain(
      '新人',
    );
    expect(db.requireTask(task.id).resultSummary).toContain('社員を追加: 新人');
  });

  test('leaves the office untouched when the user refuses, without asking again', async () => {
    const task = ask('HIRE してください');
    await waitUntil(() => pendingApproval(task.id) !== undefined);
    runner.decide(pendingApproval(task.id)!.id, 'deny');
    await waitUntil(() => ended(task.id));
    expect(db.snapshot().agents.some((a) => a.displayName === '新人')).toBe(false);
    expect(db.requireTask(task.id)).toMatchObject({ status: 'succeeded' });
    expect(db.requireTask(task.id).resultSummary).toContain('承認されなかった');
    expect(db.snapshot().approvals).toHaveLength(1);
  });

  test('carries out nothing else from an answer whose changes were refused', async () => {
    const task = ask('HIREDELEGATE');
    await waitUntil(() => pendingApproval(task.id) !== undefined);
    runner.decide(pendingApproval(task.id)!.id, 'deny');
    await waitUntil(() => ended(task.id));
    await Bun.sleep(30);
    expect(db.requireTask(task.id).status).toBe('succeeded');
    expect(db.listChildren(task.id)).toEqual([]);
    expect(profiles.read(db.requireAgent('agent-president'))).not.toContain('却下される記録');
  });

  test('reads a settings block longer than the usual output', async () => {
    db.updateAgent('agent-president', { provider: 'codex' });
    const task = ask('BIGPROFILES', 'agent-president');
    await waitUntil(() => pendingApproval(task.id) !== undefined);
    expect(pendingApproval(task.id)!.detail.length).toBeGreaterThan(108_000);
    runner.decide(pendingApproval(task.id)!.id, 'deny');
    await waitUntil(() => ended(task.id));
  });

  test('still hands work over when the profile cannot be written', async () => {
    profiles.append = () => {
      throw new Error('disk full');
    };
    const root = ask('DELEGATE してください');
    await waitUntil(() => ended(root.id));
    expect(db.requireTask(root.id).status).toBe('succeeded');
    expect(logText(root.id)).toContain('記録を保存できませんでした');
  });

  test('leaves no subtask behind when the hand-over cannot be saved', async () => {
    db.continueTask = (() => {
      throw new Error('cannot save');
    }) as unknown as OfficeDb['continueTask'];
    const root = ask('DELEGATE してください');
    await waitUntil(() => ended(root.id));
    await Bun.sleep(30);
    expect(db.requireTask(root.id).status).toBe('failed');
    expect(db.listChildren(root.id)).toEqual([]);
  });

  test('keeps a grown profile within the argument limit', () => {
    const agent = db.requireAgent('agent-president');
    for (let index = 0; index < 20; index++) {
      profiles.write(agent, `memory/topic-${index}.md`, `${'学び'.repeat(6_000)}最新${index}`);
    }
    const task = db.createTask({ agentId: agent.id, title: '短い依頼', prompt: '一言返して' });
    const prompt = buildTaskPrompt(db, profiles, task);
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(PROMPT_BYTE_LIMIT);
    expect(prompt).toContain('一言返して');
    expect(Buffer.byteLength(profiles.read(agent, 10_000))).toBeLessThanOrEqual(12_000);
    db.finishTask(task.id, 'cancelled', null);
  });

  test('tells each agent the external services it may use, and its boss who has them', () => {
    const report = {
      checkedAt: '2026-11-30T00:00:00.000Z',
      errors: [],
      services: [
        {
          id: 'gmail',
          links: [
            { provider: 'claude', kind: 'mcp', server: 'claude.ai Gmail', state: 'connected' },
          ],
        },
        {
          id: 'notion',
          links: [{ provider: 'codex', kind: 'mcp', server: 'notion', state: 'connected' }],
        },
        {
          id: 'slack',
          links: [
            { provider: 'claude', kind: 'mcp', server: 'claude.ai Slack', state: 'connected' },
          ],
        },
        {
          id: 'note',
          links: [{ provider: 'claude', kind: 'mcp', server: 'note', state: 'connected' }],
        },
      ],
    } as const;
    const task = db.createTask({
      agentId: 'agent-president',
      title: '確認',
      prompt: '予定を確認して',
    });
    expect(buildTaskPrompt(db, profiles, task, report)).not.toContain('## 外部サービス連携');
    db.updateSettings({ integrations: ['gmail', 'notion'] });
    const prompt = buildTaskPrompt(db, profiles, task, report);
    const guide = prompt.split('## 外部サービス連携')[1]!.split('\n## ')[0]!;
    expect(guide).toContain('- Gmail:');
    // Notion is only in codex, and Slack is not enabled.
    expect(guide).not.toContain('Notion');
    expect(guide).not.toContain('Slack');
    expect(guide).toContain('依頼で明示されたときだけ');
    expect(guide).not.toContain('- note:');
    db.updateSettings({ integrations: ['gmail', 'notion', 'note'] });
    const withNote = buildTaskPrompt(db, profiles, task, report)
      .split('## 外部サービス連携')[1]!
      .split('\n## ')[0]!;
    // The service's own rules follow its line.
    expect(withNote).toMatch(/- note: .*\n {2}- note\.com はブラウザ操作のツール/);
    expect(withNote).toContain('パスワードを入力せずに');
    db.updateSettings({ integrations: ['gmail', 'notion'] });
    expect(prompt).toMatch(/agent-yt-analyst .*使える外部サービス: Notion/);
    expect(prompt).toMatch(/agent-note-lead .*使える外部サービス: Gmail/);
    // Without a report the agent hears of every enabled service and reports a missing one.
    expect(buildTaskPrompt(db, profiles, task)).toContain('接続されていないサービスがあれば');
    db.updateSettings({ integrations: [] });
    db.finishTask(task.id, 'cancelled', null);
  });

  test('can be stopped while it waits for approval', async () => {
    const task = ask('HIRE してください');
    await waitUntil(() => pendingApproval(task.id) !== undefined);
    await runner.stop(task.id);
    expect(db.requireTask(task.id).status).toBe('cancelled');
    expect(db.snapshot().health).toMatchObject({ slotsUsed: 0, pendingApprovals: 0 });
    expect(db.getSettings().commonPrompt).toBe('');
  });

  test('creates no agent when its profile cannot be written', () => {
    const broken = {
      ...profiles,
      ensure: () => {
        throw new Error('disk full');
      },
    };
    expect(() =>
      createAgentWithProfile(db, broken, {
        displayName: '幻',
        role: 'employee',
        teamId: 'team-note',
        provider: 'claude',
      }),
    ).toThrow('disk full');
    expect(db.snapshot().agents.some((a) => a.displayName === '幻')).toBe(false);
  });

  test('fits large reports into one argument', async () => {
    const root = db.createTask({ agentId: 'agent-president', title: 'まとめ', prompt: 'まとめる' });
    for (let index = 0; index < 8; index++) {
      const child = db.createTask(
        { agentId: 'agent-note-lead', title: `調査${index}`, prompt: 'x' },
        root.id,
      );
      db.saveResult(child.id, `${'長い報告'.repeat(25_000)}末尾${index}`);
    }
    const prompt = buildTaskPrompt(db, profiles, root);
    expect(Buffer.byteLength(prompt)).toBeLessThanOrEqual(PROMPT_BYTE_LIMIT);
    for (let index = 0; index < 8; index++) expect(prompt).toContain(`末尾${index}`);
    expect(prompt).not.toContain('\uFFFD');
    for (const task of [...db.listChildren(root.id), root])
      db.finishTask(task.id, 'cancelled', null);
  });

  test('refuses office changes from anyone but a direct request to the president', async () => {
    const task = ask('FORGE', 'agent-note-lead');
    await waitUntil(() => ended(task.id));
    expect(db.getSettings().commonPrompt).toBe('');
    expect(logText(task.id)).toContain('設定を変更できません');
  });

  test('stops the subtasks with their parent and does not wake it again', async () => {
    const root = ask('DELEGATE して BLOCK');
    await waitUntil(
      () => db.listChildren(root.id).filter((c) => c.status === 'running').length === 2,
    );
    expect(db.requireTask(root.id).status).toBe('delegated');
    expect(db.snapshot().health.slotsUsed).toBe(2);
    expect(() => db.deleteAgent('agent-president')).toThrow('未完了の仕事');
    await runner.stop(root.id);
    await waitUntil(() => db.listChildren(root.id).every((c) => c.status === 'cancelled'));
    await Bun.sleep(50);
    expect(db.requireTask(root.id).status).toBe('cancelled');
    expect(db.snapshot().health.slotsUsed).toBe(0);
  });

  test('pauses delegation for plan approval and creates subtasks from the edited plan', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('DELEGATE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    const approval = pendingApproval(root.id)!;
    expect(approval.toolName).toBe(PLAN_APPROVAL_TOOL);
    expect(db.requireTask(root.id).status).toBe('waiting_approval');
    expect(db.listChildren(root.id)).toEqual([]);
    expect(parseDelegationPlan(approval.detail)).toEqual([
      { to: 'agent-note-lead', title: 'note調査', instructions: '調べる' },
      { to: 'agent-yt-analyst', title: 'YouTube調査', instructions: '調べる' },
    ]);

    // Invalid edits are rejected without consuming the pending approval.
    expect(() => runner.decide(approval.id, 'allow', [])).toThrow('1件以上');
    expect(() =>
      runner.decide(approval.id, 'allow', [
        { to: 'agent-president', title: '不正', instructions: '不可' },
      ]),
    ).toThrow('依頼できません');
    expect(pendingApproval(root.id)?.id).toBe(approval.id);

    // Edit assignee, title, instructions, and remove the second row.
    runner.decide(approval.id, 'allow', [
      { to: 'agent-yt-analyst', title: '編集後の調査', instructions: '編集後の指示で調べる' },
    ]);
    await waitUntil(() => ended(root.id));
    const children = db.listChildren(root.id);
    expect(children).toHaveLength(1);
    expect(children[0]).toMatchObject({
      agentId: 'agent-yt-analyst',
      title: '編集後の調査',
      prompt: '編集後の指示で調べる',
      status: 'succeeded',
    });
    expect(db.requireTask(root.id)).toMatchObject({
      status: 'succeeded',
      resultSummary: 'FINAL done by codex',
    });
  });

  test('uses the plan shown in the approval card when approved without edits', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('DELEGATE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    runner.decide(pendingApproval(root.id)!.id, 'allow');
    await waitUntil(() => ended(root.id));
    expect(db.listChildren(root.id).map((c) => [c.agentId, c.title])).toEqual([
      ['agent-note-lead', 'note調査'],
      ['agent-yt-analyst', 'YouTube調査'],
    ]);
    expect(db.requireTask(root.id).status).toBe('succeeded');
  });

  test('approving without edits drops rows hidden from the approval card', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('HIDDENDELEGATE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    const approval = pendingApproval(root.id)!;
    // The president cannot be delegated to, so only the two valid rows are shown.
    expect(parseDelegationPlan(approval.detail)).toEqual([
      { to: 'agent-note-lead', title: 'note調査', instructions: '調べる' },
      { to: 'agent-yt-analyst', title: 'YouTube調査', instructions: '調べる' },
    ]);
    runner.decide(approval.id, 'allow');
    await waitUntil(() => ended(root.id));
    expect(db.listChildren(root.id).map((c) => [c.agentId, c.title, c.status])).toEqual([
      ['agent-note-lead', 'note調査', 'succeeded'],
      ['agent-yt-analyst', 'YouTube調査', 'succeeded'],
    ]);
    expect(db.requireTask(root.id).status).toBe('succeeded');
    // No error re-ran the parent and asked for the same plan a second time.
    expect(db.snapshot().approvals).toHaveLength(1);
    expect(logText(root.id)).not.toContain('には依頼できません');
  });

  test('asks about a plan that only the changes in the same answer made possible (#251)', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('PROMOTE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    expect(pendingApproval(root.id)?.toolName).toBe('office.update');
    runner.decide(pendingApproval(root.id)!.id, 'allow');
    await waitUntil(() => pendingApproval(root.id)?.toolName === PLAN_APPROVAL_TOOL);
    expect(db.listChildren(root.id)).toEqual([]);
    runner.decide(pendingApproval(root.id)!.id, 'allow');
    await waitUntil(() => ended(root.id));
    expect(db.listChildren(root.id).map((c) => [c.agentId, c.title])).toEqual([
      ['agent-dev-claude', '新部長の仕事'],
    ]);
  });

  test('creates no subtasks and finishes cleanly when the delegation plan is rejected', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('DELEGATE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    runner.decide(pendingApproval(root.id)!.id, 'deny');
    await waitUntil(() => ended(root.id));
    await Bun.sleep(30);
    expect(db.listChildren(root.id)).toEqual([]);
    expect(db.requireTask(root.id)).toMatchObject({ status: 'succeeded' });
    expect(db.requireTask(root.id).resultSummary).toContain('割り当て計画は承認されなかった');
    expect(db.snapshot().approvals).toHaveLength(1);
  });

  test('can be stopped while waiting for delegation plan approval', async () => {
    db.updateSettings({ planApproval: true });
    const root = ask('DELEGATE してください');
    await waitUntil(() => pendingApproval(root.id) !== undefined);
    await runner.stop(root.id);
    expect(db.requireTask(root.id).status).toBe('cancelled');
    expect(db.listChildren(root.id)).toEqual([]);
    expect(db.snapshot().health).toMatchObject({ slotsUsed: 0, pendingApprovals: 0 });
  });
});

describe('office team actions', () => {
  const team = (id: string) => db.snapshot().teams.find((t) => t.id === id);

  test('creates a department that a later create_agent in the same block can join', () => {
    const last = Math.max(...db.snapshot().teams.map((t) => t.sortOrder));
    const { applied, errors } = applyOfficeActions(db, profiles, [
      { type: 'create_team', id: 'team-design', name: 'デザイン部' },
      {
        type: 'create_agent',
        displayName: 'デザイナー',
        role: 'employee',
        teamId: 'team-design',
        provider: 'claude',
      },
    ]);
    expect(errors).toEqual([]);
    expect(applied).toHaveLength(2);
    expect(team('team-design')).toEqual({
      id: 'team-design',
      name: 'デザイン部',
      kind: 'department',
      color: '#64748b',
      sortOrder: last + 1,
    });
    expect(db.snapshot().agents.find((a) => a.displayName === 'デザイナー')?.teamId).toBe(
      'team-design',
    );
  });

  test('refuses a malformed or taken id, an empty name and a bad color', () => {
    const before = db.snapshot().teams;
    const { applied, errors } = applyOfficeActions(db, profiles, [
      { type: 'create_team', id: 'design', name: 'x' },
      { type: 'create_team', id: 'team-Design', name: 'x' },
      { type: 'create_team', id: 'team-dev', name: '第二開発部' },
      { type: 'create_team', id: 'team-a', name: ' ' },
      { type: 'create_team', id: 'team-b', name: 'x'.repeat(101) },
      { type: 'create_team', id: 'team-c', name: 'x', color: 'red' },
    ]);
    expect(applied).toEqual([]);
    expect(errors).toHaveLength(6);
    expect(errors[2]).toContain('すでにあります');
    expect(db.snapshot().teams).toEqual(before);
  });

  test('renames a department and its agents follow, but never an unknown one', () => {
    const { errors } = applyOfficeActions(db, profiles, [
      { type: 'update_team', teamId: 'team-note', name: '記事部', color: '#123abc' },
      { type: 'update_team', teamId: 'team-missing', name: 'x' },
      { type: 'update_team', teamId: 'team-dev', name: '' },
    ]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('team-missing');
    expect(team('team-note')).toMatchObject({
      name: '記事部',
      color: '#123abc',
      kind: 'department',
    });
    expect(team('team-dev')?.name).toBe('開発部');
    expect(db.requireAgent('agent-note-lead').teamName).toBe('記事部');
  });

  test('explains both actions to the president', () => {
    const task = db.createTask({ agentId: 'agent-president', title: 't', prompt: '組織を変えて' });
    const prompt = buildTaskPrompt(db, profiles, task);
    expect(prompt).toContain('"type":"create_team"');
    expect(prompt).toContain('"type":"update_team"');
    db.finishTask(task.id, 'cancelled', null);
  });
});
